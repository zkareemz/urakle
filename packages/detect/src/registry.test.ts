import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Detector } from "./detector.ts";
import { createDetectorRegistry, type DetectorRegistry } from "./registry.ts";

const neverAsked = async (): Promise<never> => {
  throw new Error("asked for something that was not needed");
};

function finder(kind: string, findBinary: Detector["findBinary"]): Detector {
  return { ...detector(kind, neverAsked), findBinary };
}

function detector(kind: string, detect: Detector["detect"]): Detector {
  return { kind, label: kind.toUpperCase(), detect, findBinary: neverAsked };
}

const present = { found: true, binaryPath: "/bin/agent", version: "1.0.0" } as const;

test("an empty registry detects nothing", async () => {
  assert.deepEqual(await createDetectorRegistry().detectAll(), []);
});

test("a failing detector counts as not found and does not affect the others", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(
    detector("throws", () => {
      throw new Error("broken");
    }),
  );
  registry.registerDetector(detector("rejects", () => Promise.reject(new Error("broken"))));
  registry.registerDetector(detector("works", async () => present));
  assert.deepEqual(await registry.detectAll(), [
    { kind: "throws", label: "THROWS", found: false, problem: "Looking for THROWS failed: broken" },
    { kind: "rejects", label: "REJECTS", found: false, problem: "Looking for REJECTS failed: broken" },
    { kind: "works", label: "WORKS", ...present },
  ]);
});

test("results keep the registration order, whichever detector finishes first", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(detector("slow", () => delay(30, present)));
  registry.registerDetector(detector("fast", async () => present));
  assert.deepEqual(
    (await registry.detectAll()).map(({ kind }) => kind),
    ["slow", "fast"],
  );
});

test("registering the same kind twice is an error and keeps the first detector", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(detector("twice", async () => present));
  assert.throws(() => registry.registerDetector(detector("twice", async () => ({ found: false }))), {
    message: 'A detector for agent kind "twice" is already registered',
  });
  assert.deepEqual(await registry.detectAll(), [{ kind: "twice", label: "TWICE", ...present }]);
});

test("finding binaries asks only the needed detectors, never for a version, and survives a failing one", async () => {
  const registry = createDetectorRegistry();
  registry.registerDetector(finder("skipped", neverAsked));
  registry.registerDetector(
    finder("throws", () => {
      throw new Error("broken");
    }),
  );
  registry.registerDetector(finder("works", async () => ({ found: true, binaryPath: "/bin/agent" })));
  registry.registerDetector(finder("absent", async () => ({ found: false })));
  assert.deepEqual(await registry.findBinaries((kind) => kind !== "skipped"), [
    { kind: "throws", label: "THROWS", found: false, problem: "Looking for THROWS failed: broken" },
    { kind: "works", label: "WORKS", found: true, binaryPath: "/bin/agent" },
    { kind: "absent", label: "ABSENT", found: false },
  ]);
});

type Look = (registry: DetectorRegistry, cancelled?: AbortSignal) => Promise<{ kind: string; found: boolean; problem?: string }[]>;

const waysToLook: [string, Look, (kind: string, look: (cancelled?: AbortSignal) => Promise<typeof present>) => Detector][] = [
  ["detectAll", (registry, cancelled) => registry.detectAll(cancelled), detector],
  ["findBinaries", (registry, cancelled) => registry.findBinaries(() => true, cancelled), finder],
];

for (const [name, look, createDetector] of waysToLook) {
  test(`${name} gives up on stuck detectors, tells them to stop and ignores what they answer later`, async () => {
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
        createDetector(kind, (cancelled) => {
          signals.push(cancelled);
          return answer;
        }),
      );
    }
    registry.registerDetector(createDetector("works", async () => present));
    const agents = await look(registry);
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

  test(`cancelling ${name} ends the wait at once and tells the detector to stop`, async () => {
    const registry = createDetectorRegistry(60_000);
    const cancellation = new AbortController();
    let received: AbortSignal | undefined;
    registry.registerDetector(
      createDetector("stuck", (cancelled) => {
        received = cancelled;
        return new Promise(() => {});
      }),
    );
    const looking = look(registry, cancellation.signal);
    cancellation.abort();
    await assert.rejects(looking, { name: "AbortError" });
    assert.equal(received?.aborted, true);
  });

  test(`${name} asks no detector when it is already cancelled`, async () => {
    const registry = createDetectorRegistry();
    let asked = false;
    registry.registerDetector(
      createDetector("unasked", async () => {
        asked = true;
        return present;
      }),
    );
    await assert.rejects(look(registry, AbortSignal.abort()), { name: "AbortError" });
    assert.equal(asked, false);
  });

  test(`${name} leaves no timer behind`, async () => {
    const registry = createDetectorRegistry(60_000);
    registry.registerDetector(createDetector("works", async () => present));
    const timers = () => process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
    const timersBefore = timers();
    await look(registry);
    assert.equal(timers(), timersBefore);
  });
}
