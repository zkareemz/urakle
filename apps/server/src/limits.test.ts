import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentLimits, ServerMessage } from "@urakle/protocol";
import { createLimitsMonitor } from "./limits.ts";

const profile = { id: "sample", label: "Sample", agent: "claude" };

test("refreshes are shared, rate limited, retried after failure and paused without clients", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100_000 });
  const messages: ServerMessage[] = [];
  let checks = 0;
  const monitor = createLimitsMonitor([profile], (message) => messages.push(message), async () => {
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
  const monitor = createLimitsMonitor([profile], (message) => messages.push(message), () => response);
  monitor.start();
  monitor.update(profile.id, { weekly: { usedPercent: 38 } });
  answer({ weekly: { usedPercent: 20 } });
  await response;
  monitor.pause();
  assert.equal(monitor.get(profile.id)?.weekly?.usedPercent, 38);
  assert.equal(messages.length, 1);
});
