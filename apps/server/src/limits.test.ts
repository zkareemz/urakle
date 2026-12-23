import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentLimits, ServerMessage } from "@urakle/protocol";
import { createLimitsMonitor } from "./limits.ts";
import { createProfiles } from "./profiles.ts";

const profile = { id: "sample", label: "Sample", agent: "claude" };

test("refreshes are shared, rate limited, retried after failure and paused without clients", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100_000 });
  const messages: ServerMessage[] = [];
  let checks = 0;
  const monitor = createLimitsMonitor(createProfiles([profile]), (message) => messages.push(message), async () => {
    checks++;
    if (checks !== 2) throw new Error("offline");
    return { weekly: { usedPercent: 0 } };
  });
  t.after(() => monitor.pause());
  monitor.start();
  monitor.start();
  await monitor.refresh(profile);
  assert.equal(checks, 1);
  assert.deepEqual(messages, []);
  t.mock.timers.tick(119_999);
  assert.equal(checks, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(checks, 2);
  assert.deepEqual(messages, [
    { type: "limits", profileId: profile.id, limits: { weekly: { usedPercent: 0 }, reportedAt: 220_000 } },
  ]);
  t.mock.timers.tick(120_000);
  await Promise.resolve();
  assert.deepEqual(monitor.get(profile.id), { weekly: { usedPercent: 0 }, reportedAt: 220_000, refreshFailed: true });
  monitor.pause();
  t.mock.timers.tick(120_000);
  await monitor.refresh(profile);
  assert.equal(checks, 3);
});

test("a delayed account response cannot replace a live turn update", async () => {
  let answer!: (limits: AgentLimits) => void;
  const response = new Promise<AgentLimits>((resolve) => { answer = resolve; });
  const messages: ServerMessage[] = [];
  const monitor = createLimitsMonitor(createProfiles([profile]), (message) => messages.push(message), () => response);
  monitor.start();
  monitor.update(profile, { weekly: { usedPercent: 38 } });
  answer({ weekly: { usedPercent: 20 } });
  await response;
  monitor.pause();
  assert.equal(monitor.get(profile.id)?.weekly?.usedPercent, 38);
  assert.equal(messages.length, 1);
});

test("forgetting a profile drops the check that is running and allows a new one at once", async (t) => {
  const answers: ((limits: AgentLimits) => void)[] = [];
  const messages: ServerMessage[] = [];
  const monitor = createLimitsMonitor(createProfiles([profile]), (message) => messages.push(message), () =>
    new Promise<AgentLimits>((resolve) => { answers.push(resolve); }));
  t.after(() => monitor.pause());
  monitor.update(profile, { weekly: { usedPercent: 91 } });
  monitor.forget(profile.id);
  monitor.start();
  monitor.forget(profile.id);
  const second = monitor.refresh(profile);
  assert.equal(answers.length, 2);
  answers[0]?.({ weekly: { usedPercent: 91 } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(monitor.get(profile.id), undefined);
  answers[1]?.({ weekly: { usedPercent: 12 } });
  await second;
  assert.equal(monitor.get(profile.id)?.weekly?.usedPercent, 12);
  assert.equal(messages.length, 2);
});

test("a turn that started before its profile was changed or deleted reports no limits for it", () => {
  const messages: ServerMessage[] = [];
  const monitor = createLimitsMonitor(createProfiles([profile]), (message) => messages.push(message), async () => undefined);
  monitor.update({ ...profile }, { weekly: { usedPercent: 91 } });
  monitor.update({ ...profile, id: "deleted" }, { weekly: { usedPercent: 91 } });
  assert.deepEqual([messages, monitor.get(profile.id)], [[], undefined]);
});
