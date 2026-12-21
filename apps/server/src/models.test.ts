import assert from "node:assert/strict";
import { test } from "node:test";
import { createModelDiscovery } from "./models.ts";

test("concurrent initializations share parallel discovery and retry only unavailable results", async () => {
  const profiles = ["available", "failed", "empty"].map((id) => ({
    id, agent: "claude", label: id, binaryPath: id,
  }));
  const calls: string[] = [];
  const discovery = createModelDiscovery(profiles, async ({ command }) => {
    calls.push(command);
    if (calls.length <= profiles.length) {
      if (command === "failed") throw new Error("failed");
      if (command === "empty") return [];
    }
    return [{ id: command, label: command }];
  });
  const first = discovery.load();
  assert.equal(first, discovery.load());
  assert.deepEqual(calls, ["available", "failed", "empty"]);
  await first;
  assert.deepEqual([...discovery.results.keys()], ["available"]);
  await discovery.load();
  await discovery.load();
  assert.deepEqual(calls, ["available", "failed", "empty", "failed", "empty"]);
  assert.deepEqual([...discovery.results.keys()], ["available", "failed", "empty"]);
});
