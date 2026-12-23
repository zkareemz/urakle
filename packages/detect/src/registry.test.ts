import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Detector } from "./detector.ts";
import { createDetectorRegistry, type DetectorRegistry } from "./registry.ts";

function finder(kind: string, findBinary: Detector["findBinary"]): Detector {
  return { kind, label: kind.toUpperCase(), findBinary };
}

function findAll(registry: DetectorRegistry, cancelled?: AbortSignal) {
  return registry.findBinaries(() => true, cancelled);
}

const present = { found: true, binaryPath: "/bin/agent" } as const;

test("an empty registry finds nothing", async () => {
  assert.deepEqual(await findAll(createDetectorRegistry()), []);
});

test("a failing detector counts as not found and does not affect the others", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(
    finder("throws", () => {
      throw new Error("broken");
    }),
  );
  registry.registerDetector(finder("rejects", () => Promise.reject(new Error("broken"))));
  registry.registerDetector(finder("works", async () => present));
  assert.deepEqual(await findAll(registry), [
    { kind: "throws", label: "THROWS", found: false, problem: "Looking for THROWS failed: broken" },
    { kind: "rejects", label: "REJECTS", found: false, problem: "Looking for REJECTS failed: broken" },
    { kind: "works", label: "WORKS", ...present },
  ]);
});

test("results keep the registration order, whichever detector finishes first", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(finder("slow", () => delay(30, present)));
  registry.registerDetector(finder("fast", async () => present));
  assert.deepEqual(
    (await findAll(registry)).map(({ kind }) => kind),
    ["slow", "fast"],
  );
});

test("registering the same kind twice is an error and keeps the first detector", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(finder("twice", async () => present));
  assert.throws(() => registry.registerDetector(finder("twice", async () => ({ found: false }))), {
    message: 'A detector for agent kind "twice" is already registered',
  });
  assert.deepEqual(await findAll(registry), [{ kind: "twice", label: "TWICE", ...present }]);
});

test("asks only the needed detectors and reports a missing program without a problem", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(finder("skipped", () => assert.fail("asked for something that was not needed")));
  registry.registerDetector(finder("works", async () => present));
  registry.registerDetector(finder("absent", async () => ({ found: false })));
  assert.deepEqual(await registry.findBinaries((kind) => kind !== "skipped"), [
    { kind: "works", label: "WORKS", ...present },
    { kind: "absent", label: "ABSENT", found: false },
  ]);
});

test("gives up on stuck detectors, tells them to stop and ignores what they answer later", async () => {
  const registry = createDetectorRegistry(50);
  const signals: (AbortSignal | undefined)[] = [];
  let completeLate = (_agent: typeof present) => {};
  let rejectLate = (_error: Error) => {};
  const answers = {
    completes: new Promise<typeof present>((resolve) => (completeLate = resolve)),
    rejects: new Promise<typeof present>((_resolve, reject) => (rejectLate = reject)),
  };
  for (const [kind, answer] of Object.entries(answers)) {
    registry.registerDetector(
      finder(kind, (cancelled) => {
        signals.push(cancelled);
        return answer;
      }),
    );
  }
  registry.registerDetector(finder("works", async () => present));
  const agents = await findAll(registry);
  const reason = "failed: no answer after 0.05 seconds (a drive may be slow or disconnected; restart urakle to try again)";
  const expected = [
    { kind: "completes", label: "COMPLETES", found: false, problem: `Looking for COMPLETES ${reason}` },
    { kind: "rejects", label: "REJECTS", found: false, problem: `Looking for REJECTS ${reason}` },
    { kind: "works", label: "WORKS", ...present },
  ];
  assert.deepEqual(agents, expected);
  assert.deepEqual(signals.map((signal) => signal?.aborted), [true, true]);
  completeLate(present);
  rejectLate(new Error("too late"));
  await delay(20);
  assert.deepEqual(agents, expected);
});

test("cancelling ends the wait at once and tells the detector to stop", async () => {
  const registry = createDetectorRegistry(60_000);
  const cancellation = new AbortController();
  let received: AbortSignal | undefined;
  registry.registerDetector(
    finder("stuck", (cancelled) => {
      received = cancelled;
      return new Promise(() => {});
    }),
  );
  const looking = findAll(registry, cancellation.signal);
  cancellation.abort();
  await assert.rejects(looking, { name: "AbortError" });
  assert.equal(received?.aborted, true);
});

test("asks no detector when it is already cancelled", async () => {
  const registry = createDetectorRegistry();
  let asked = false;
  registry.registerDetector(
    finder("unasked", async () => {
      asked = true;
      return present;
    }),
  );
  await assert.rejects(findAll(registry, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(asked, false);
});

test("leaves no timer behind", async () => {
  const registry = createDetectorRegistry(60_000);
  registry.registerDetector(finder("works", async () => present));
  const timers = () => process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
  const timersBefore = timers();
  await findAll(registry);
  assert.equal(timers(), timersBefore);
});
