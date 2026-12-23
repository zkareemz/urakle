import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentModel, ServerMessage } from "@urakle/protocol";
import { createModelDiscovery, type ModelsAnswer } from "./models.ts";
import { createProfiles } from "./profiles.ts";

const profileOf = (id: string) => ({ id, agent: "claude", label: id, binaryPath: id });
const modelsOf = (id: string): AgentModel[] => [{ id, label: id }];
const settled = () => new Promise((resolve) => setImmediate(resolve));

test("every profile is published when it answers, and one that never answers holds back no other", async () => {
  const published: ServerMessage[] = [];
  const calls: string[] = [];
  const discovery = createModelDiscovery(createProfiles(["silent", "ready"].map(profileOf)), (message) => published.push(message), ({ command }) => {
    calls.push(command);
    return command === "silent" ? new Promise<ModelsAnswer>(() => {}) : Promise.resolve({ models: modelsOf(command) });
  });
  assert.equal(discovery.get("ready"), undefined);
  discovery.load();
  discovery.load();
  assert.deepEqual(calls, ["silent", "ready"]);
  assert.deepEqual(discovery.get("ready"), { checkingModels: true });
  await settled();
  assert.deepEqual(published, [{ type: "models", profileId: "ready", models: modelsOf("ready") }]);
  assert.deepEqual(discovery.get("ready"), { models: modelsOf("ready") });
  assert.deepEqual(discovery.get("silent"), { checkingModels: true });
});

test("a failed check is repeated only after a while, and one that succeeded never", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const published: ServerMessage[] = [];
  const calls: string[] = [];
  const discovery = createModelDiscovery(createProfiles(["ready", "failed", "broken"].map(profileOf)), (message) => published.push(message), async ({ command }) => {
    calls.push(command);
    if (calls.length > 3) return { models: modelsOf(command) };
    if (command === "broken") throw new Error("broken");
    return command === "ready" ? { models: modelsOf(command) } : { problem: "offline" };
  });
  discovery.load();
  await settled();
  assert.deepEqual(discovery.get("failed"), { modelsProblem: "offline" });
  assert.deepEqual(discovery.get("broken"), { modelsProblem: "broken" });
  t.mock.timers.tick(29_999);
  discovery.load();
  assert.deepEqual(calls, ["ready", "failed", "broken"]);
  t.mock.timers.tick(1);
  discovery.load();
  assert.deepEqual(discovery.get("failed"), { checkingModels: true });
  await settled();
  assert.deepEqual(calls, ["ready", "failed", "broken", "failed", "broken"]);
  assert.deepEqual(discovery.get("failed"), { models: modelsOf("failed") });
  assert.deepEqual(published.at(-1), { type: "models", profileId: "broken", models: modelsOf("broken") });
});

test("a check that was cut off is neither published nor counted as failed", async () => {
  const published: ServerMessage[] = [];
  let calls = 0;
  const discovery = createModelDiscovery(createProfiles([profileOf("a")]), (message) => published.push(message), async () => {
    calls++;
    return {};
  });
  discovery.load();
  await settled();
  assert.deepEqual([published, discovery.get("a")], [[], undefined]);
  discovery.load();
  assert.equal(calls, 2);
});

test("forgetting a profile drops the check that is running and allows a new one at once", async () => {
  const published: ServerMessage[] = [];
  const answers: ((answer: ModelsAnswer) => void)[] = [];
  const discovery = createModelDiscovery(createProfiles([profileOf("a")]), (message) => published.push(message), () =>
    new Promise<ModelsAnswer>((resolve) => { answers.push(resolve); }));
  discovery.load();
  discovery.forget("a");
  discovery.load();
  assert.equal(answers.length, 2);
  answers[0]?.({ models: modelsOf("old") });
  await settled();
  assert.deepEqual([published, discovery.get("a")], [[], { checkingModels: true }]);
  answers[1]?.({ models: modelsOf("new") });
  await settled();
  assert.deepEqual(published, [{ type: "models", profileId: "a", models: modelsOf("new") }]);
});
