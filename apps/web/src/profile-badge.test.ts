import assert from "node:assert/strict";
import { test } from "node:test";
import { profileBadge } from "./profile-badge.ts";

const profile = (label: string, agent = "claude") => ({ id: label, label, agent });

test("profiles of the same agent get the initials of their label", () => {
  const profiles = [profile("Claude Code"), profile("claude-a"), profile("Work"), profile("Codex", "codex")];
  assert.deepEqual(profiles.map((entry) => profileBadge(entry, profiles)), ["CC", "CA", "WO", undefined]);
});

test("a label without letters or digits has no badge", () => {
  const profiles = [profile("***"), profile("Claude")];
  assert.equal(profileBadge(profiles[0]!, profiles), undefined);
});
