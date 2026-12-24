import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { availableProfiles, registerDetector } from "./index.ts";

const onWindows = process.platform === "win32";
const previousPath = process.env.PATH;
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-detect-"));
  process.env.PATH = folder;
});

afterEach(() => {
  if (previousPath === undefined) delete process.env.PATH;
  else process.env.PATH = previousPath;
  rmSync(folder, { recursive: true, force: true });
});

function writeProgram(name: string, commands: string[] = []): string {
  const binaryPath = join(folder, onWindows ? `${name}.cmd` : name);
  writeFileSync(binaryPath, [onWindows ? "@echo off" : "#!/bin/sh", ...commands, ""].join("\n"));
  chmodSync(binaryPath, 0o755);
  return binaryPath;
}

async function claudeProfiles(userProfiles: Profile[]) {
  return (await availableProfiles(userProfiles)).profiles.filter(({ agent }) => agent === "claude");
}

test("finds Claude and offers it next to the user's profiles", async () => {
  const binaryPath = writeProgram("claude");
  const work = { id: "claude-work", label: "Claude (work)", agent: "claude", env: { CLAUDE_CONFIG_DIR: "/work" } };

  assert.deepEqual(await claudeProfiles([work]), [
    { id: "claude", label: "Claude Code", agent: "claude", binaryPath },
    { ...work, binaryPath },
  ]);
});

test("offers nothing when Claude is not installed", async () => {
  assert.deepEqual(await claudeProfiles([]), []);
});

test("finds Codex and offers it", async () => {
  assert.deepEqual((await availableProfiles([])).profiles, []);
  const binaryPath = writeProgram("codex");
  assert.deepEqual((await availableProfiles([])).profiles, [{ id: "codex", label: "Codex", agent: "codex", binaryPath }]);
});

test("finds agy and offers it", async () => {
  assert.deepEqual((await availableProfiles([])).profiles, []);
  const binaryPath = writeProgram("agy");
  assert.deepEqual((await availableProfiles([])).profiles, [{ id: "agy", label: "agy", agent: "agy", binaryPath }]);
});

test("finds OpenCode and offers it", async () => {
  assert.deepEqual((await availableProfiles([])).profiles, []);
  const binaryPath = writeProgram("opencode");
  assert.deepEqual((await availableProfiles([])).profiles, [
    { id: "opencode", label: "OpenCode", agent: "opencode", binaryPath },
  ]);
});

test("a cancelled listing is rejected instead of reporting missing programs", async () => {
  const mine = { id: "mine", label: "Mine", agent: "claude" };
  await assert.rejects(availableProfiles([mine], AbortSignal.abort()), { name: "AbortError" });
});

test("Claude already has a detector", () => {
  const notFound = async () => ({ found: false }) as const;
  const detector = { kind: "claude", label: "Other", findBinary: notFound };
  assert.throws(() => registerDetector(detector), /"claude" is already registered/);
});

function writeRecordingAgent(name: string): { binaryPath: string; wasLaunched(): boolean } {
  const recordPath = join(folder, `${name}.launched`);
  const binaryPath = writeProgram(name, [`echo ran > "${recordPath}"`]);
  return { binaryPath, wasLaunched: () => existsSync(recordPath) };
}

test("listing the available profiles launches no agent", async () => {
  const agents = ["claude", "codex", "agy", "opencode"].map((kind) => ({ kind, ...writeRecordingAgent(kind) }));
  assert.deepEqual(
    (await availableProfiles([])).profiles.map(({ id, binaryPath }) => ({ id, binaryPath })),
    agents.map(({ kind, binaryPath }) => ({ id: kind, binaryPath })),
  );
  assert.deepEqual(agents.map(({ wasLaunched }) => wasLaunched()), agents.map(() => false));
});

test("a replaced default is looked up only for another profile that relies on the same agent", async () => {
  const onPath = writeRecordingAgent("counted");
  const own = writeRecordingAgent("own-program");
  let lookups = 0;
  registerDetector({
    kind: "counted",
    label: "Counted",
    findBinary: async () => {
      lookups += 1;
      return { found: true, binaryPath: onPath.binaryPath };
    },
  });
  const replacement = { id: "counted", label: "Mine", agent: "counted", binaryPath: own.binaryPath };
  const work = { id: "work", label: "Work", agent: "counted" };

  assert.deepEqual(await availableProfiles([replacement]), { profiles: [replacement], problems: [] });
  assert.equal(lookups, 0);
  assert.deepEqual(await availableProfiles([replacement, work]), {
    profiles: [replacement, { ...work, binaryPath: onPath.binaryPath }],
    problems: [],
  });
  assert.equal(lookups, 1);
  assert.deepEqual([onPath.wasLaunched(), own.wasLaunched()], [false, false]);
});
