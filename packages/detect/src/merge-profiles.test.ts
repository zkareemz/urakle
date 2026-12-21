import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Profile } from "@urakle/protocol";
import type { DetectedAgent } from "./detector.ts";
import { mergeProfiles, needsBinaryFromPath } from "./merge-profiles.ts";

const executable = process.execPath;
const missing = join(import.meta.dirname, "missing-binary");
const alpha: DetectedAgent = { kind: "alpha", label: "Alpha", found: true, binaryPath: "/bin/alpha", version: "1.0.0" };
const beta: DetectedAgent = { kind: "beta", label: "Beta", found: true, binaryPath: "/bin/beta", version: undefined };
const absent: DetectedAgent = { kind: "absent", label: "Absent", found: false };
const defaultAlpha = { id: "alpha", label: "Alpha", agent: "alpha", binaryPath: "/bin/alpha" };
const defaultBeta = { id: "beta", label: "Beta", agent: "beta", binaryPath: "/bin/beta" };

async function offered(agents: DetectedAgent[], userProfiles: Profile[]): Promise<Profile[]> {
  return (await mergeProfiles(agents, userProfiles)).profiles;
}

test("gives one default profile per detected agent, also when its version is unknown", async () => {
  assert.deepEqual(await offered([alpha, absent, beta], []), [defaultAlpha, defaultBeta]);
});

test("adds user profiles after the default ones, in their own order", async () => {
  const second = { id: "second", label: "Second", agent: "alpha", binaryPath: executable, extraArgs: ["--x"] };
  const first = { id: "first", label: "First", agent: "beta", binaryPath: executable };
  assert.deepEqual(await offered([alpha], [second, first]), [defaultAlpha, second, first]);
});

test("a user profile without binaryPath gets its agent's detected binary", async () => {
  const work = { id: "work", label: "Work", agent: "alpha", env: { DIR: "/work" } };
  assert.deepEqual(await offered([alpha], [work]), [defaultAlpha, { ...work, binaryPath: "/bin/alpha" }]);
});

test("a user profile without binaryPath is left out when its agent is not detected or has no detector", async () => {
  const profiles = ["absent", "unknown"].map((agent) => ({ id: `my-${agent}`, label: "Mine", agent }));
  assert.deepEqual(await offered([absent], profiles), []);
});

test("a user profile with its own binary does not need its agent to be detected", async () => {
  const profiles = ["absent", "unknown"].map((agent) => ({
    id: `my-${agent}`,
    label: "Mine",
    agent,
    binaryPath: executable,
  }));
  assert.deepEqual(await offered([absent], profiles), profiles);
});

test("a user profile whose own binary is missing or not an executable file is left out", async () => {
  const profiles = [missing, tmpdir(), import.meta.filename].map((binaryPath, index) => ({
    id: `broken-${index}`,
    label: "Broken",
    agent: "alpha",
    binaryPath,
  }));
  assert.deepEqual(await offered([alpha], profiles), [defaultAlpha]);
});

test("a user profile replaces the default one with the same id", async () => {
  const mine = { id: "alpha", label: "Mine", agent: "alpha", binaryPath: executable };
  assert.deepEqual(await offered([alpha, beta], [mine]), [defaultBeta, mine]);
});

test("an unavailable user profile does not bring back the default one with the same id", async () => {
  const mine = { id: "alpha", label: "Mine", agent: "alpha", binaryPath: missing };
  assert.deepEqual(await offered([alpha, beta], [mine]), [defaultBeta]);
});

test("says why each user profile is left out, and passes on problems from detection", async () => {
  const failing: DetectedAgent = { kind: "failing", label: "Failing", found: false, problem: "Looking for Failing failed" };
  const userProfiles = [
    { id: "works", label: "Works", agent: "alpha" },
    { id: "broken-path", label: "Broken", agent: "alpha", binaryPath: missing },
    { id: "not-installed", label: "Not installed", agent: "absent" },
    { id: "typo", label: "Typo", agent: "alhpa" },
  ];
  assert.deepEqual((await mergeProfiles([alpha, absent, failing], userProfiles)).problems, [
    "Looking for Failing failed",
    `Profile "broken-path" is not offered: its program is missing or is not an executable file: ${missing}`,
    'Profile "not-installed" is not offered: Absent was not found on PATH',
    'Profile "typo" is not offered: urakle cannot look for the agent "alhpa"',
  ]);
});

test("an agent that is not installed is no problem when no profile needs it", async () => {
  assert.deepEqual((await mergeProfiles([alpha, absent], [])).problems, []);
});

test("an agent's binary is looked up unless its default is replaced and no profile relies on it", () => {
  const replacement = { id: "alpha", label: "Mine", agent: "alpha", binaryPath: executable };
  const work = { id: "work", label: "Work", agent: "alpha" };
  const otherAgent = { id: "alpha", label: "Mine", agent: "beta" };
  const cases: [Profile[], boolean][] = [
    [[], true],
    [[{ ...work, binaryPath: executable }], true],
    [[replacement], false],
    [[{ ...replacement, binaryPath: missing }], false],
    [[otherAgent], false],
    [[{ id: "alpha", label: "Mine", agent: "alpha" }], true],
    [[replacement, work], true],
  ];
  for (const [userProfiles, needed] of cases) {
    assert.equal(needsBinaryFromPath("alpha", userProfiles), needed, JSON.stringify(userProfiles));
  }
});

const slowDrive = "(a drive may be slow or disconnected; restart urakle to try again)";

test("a stuck check of a configured binary leaves out only its own profile, whatever it answers later", async () => {
  const stuck = { id: "stuck", label: "Stuck", agent: "alpha", binaryPath: "/stuck/agent" };
  const alsoStuck = { ...stuck, id: "also-stuck", binaryPath: "/stuck/other" };
  const works = { id: "works", label: "Works", agent: "alpha", binaryPath: "/works/agent" };
  let completeLate = (_executable: boolean) => {};
  let rejectLate = (_error: Error) => {};
  const answers = new Map([
    [stuck.binaryPath, new Promise<boolean>((resolve) => (completeLate = resolve))],
    [alsoStuck.binaryPath, new Promise<boolean>((_resolve, reject) => (rejectLate = reject))],
  ]);
  const checkExecutable = async (path: string) => answers.get(path) ?? true;
  const merged = await mergeProfiles([alpha], [stuck, alsoStuck, works], { checkExecutable, timeLimitMs: 50 });
  const expected = {
    profiles: [defaultAlpha, works],
    problems: [
      `Profile "stuck" is not offered: checking its program /stuck/agent failed: no answer after 0.05 seconds ${slowDrive}`,
      `Profile "also-stuck" is not offered: checking its program /stuck/other failed: no answer after 0.05 seconds ${slowDrive}`,
    ],
  };
  assert.deepEqual(merged, expected);
  completeLate(true);
  rejectLate(new Error("too late"));
  await delay(20);
  assert.deepEqual(merged, expected);
});

test("cancelling a stuck check of a configured binary ends the wait without calling the program missing", async () => {
  const cancellation = new AbortController();
  const profile = { id: "stuck", label: "Stuck", agent: "alpha", binaryPath: "/stuck/agent" };
  const checkExecutable = () => new Promise<boolean>(() => {});
  const merging = mergeProfiles([alpha], [profile], { checkExecutable, timeLimitMs: 60_000, cancelled: cancellation.signal });
  cancellation.abort();
  await assert.rejects(merging, { name: "AbortError" });
});

test("a profile whose agent could not be looked up is not told that the agent is missing", async () => {
  const failing: DetectedAgent = { kind: "failing", label: "Failing", found: false, problem: "Looking for Failing failed: x" };
  const work = { id: "work", label: "Work", agent: "failing" };
  assert.deepEqual(await mergeProfiles([failing], [work]), {
    profiles: [],
    problems: ["Looking for Failing failed: x", 'Profile "work" is not offered: looking for Failing failed'],
  });
});
