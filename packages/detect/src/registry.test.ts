import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Detector } from "./detector.ts";
import { createDetectorRegistry } from "./registry.ts";

function detector(kind: string, detect: Detector["detect"]): Detector {
  return { kind, label: kind.toUpperCase(), detect };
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
