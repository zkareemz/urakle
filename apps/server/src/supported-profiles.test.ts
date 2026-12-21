import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { getAdapter, registerAdapter } from "@urakle/adapters";
import { availableProfiles } from "@urakle/detect";
import { supportedProfiles } from "./supported-profiles.ts";

const binaryPath = process.execPath;
const missing = join(import.meta.dirname, "missing-binary");
process.env.PATH = join(import.meta.dirname, "missing-folder");

test("a profile whose agent kind has no adapter is left out with one reason", async () => {
  const works = { id: "works", label: "Works", agent: "claude", binaryPath };
  const typo = { id: "typo", label: "Typo", agent: "cluade", binaryPath };
  const typoWithoutBinary = { id: "typo-without-binary", label: "Typo", agent: "cluade" };
  const typoWithMissingBinary = { ...typo, id: "typo-with-missing-binary", binaryPath: missing };

  const userProfiles = [works, typo, typoWithoutBinary, typoWithMissingBinary];
  const { profiles, problems } = supportedProfiles(await availableProfiles(userProfiles));

  assert.deepEqual(profiles, [works]);
  assert.deepEqual(problems, [
    'Profile "typo-without-binary" is not offered: urakle cannot look for the agent "cluade"',
    `Profile "typo-with-missing-binary" is not offered: its program is missing or is not an executable file: ${missing}`,
    'Profile "typo" is not offered: urakle does not support the agent "cluade"',
  ]);
});

test("a profile with its own binary is offered when its agent has an adapter but no detector", async () => {
  const claudeAdapter = getAdapter("claude");
  assert.ok(claudeAdapter);
  registerAdapter({ ...claudeAdapter, kind: "adapter-only" });
  const profile = { id: "mine", label: "Mine", agent: "adapter-only", binaryPath };

  assert.deepEqual(supportedProfiles(await availableProfiles([profile])), { profiles: [profile], problems: [] });
});
