import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { availableProfiles, detectAll, registerDetector } from "./index.ts";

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

async function detectedClaude() {
  return (await detectAll()).find(({ kind }) => kind === "claude");
}

async function detectedCodex() {
  return (await detectAll()).find(({ kind }) => kind === "codex");
}

async function detectedAgy() {
  return (await detectAll()).find(({ kind }) => kind === "agy");
}

async function claudeProfiles(userProfiles: Profile[]) {
  return (await availableProfiles(userProfiles)).profiles.filter(({ agent }) => agent === "claude");
}

test("detects Claude and offers it next to the user's profiles", async () => {
  const binaryPath = join(folder, "claude");
  writeFileSync(binaryPath, '#!/bin/sh\necho "2.1.352 (Claude Code)"\n');
  chmodSync(binaryPath, 0o755);
  const claude = { kind: "claude", label: "Claude Code", found: true, binaryPath, version: "2.1.352" };
  const work = { id: "claude-work", label: "Claude (work)", agent: "claude", env: { CLAUDE_CONFIG_DIR: "/work" } };

  assert.deepEqual(await detectedClaude(), claude);
  assert.deepEqual(await claudeProfiles([work]), [
    { id: "claude", label: "Claude Code", agent: "claude", binaryPath },
    { ...work, binaryPath },
  ]);
});

test("offers nothing when Claude is not installed", async () => {
  assert.deepEqual(await detectedClaude(), { kind: "claude", label: "Claude Code", found: false });
  assert.deepEqual(await claudeProfiles([]), []);
});

test("detects Codex and offers it", async () => {
  const binaryPath = join(folder, "codex");
  assert.deepEqual(await detectedCodex(), { kind: "codex", label: "Codex", found: false });
  writeFileSync(binaryPath, '#!/bin/sh\necho "codex-cli 0.179.0"\n');
  chmodSync(binaryPath, 0o755);
  const codex = { kind: "codex", label: "Codex", found: true, binaryPath, version: "0.179.0" };
  assert.deepEqual(await detectedCodex(), codex);
  assert.deepEqual((await availableProfiles([])).profiles, [{ id: "codex", label: "Codex", agent: "codex", binaryPath }]);
});

test("detects agy and offers it", async () => {
  const binaryPath = join(folder, "agy");
  assert.deepEqual(await detectedAgy(), { kind: "agy", label: "agy", found: false });
  writeFileSync(binaryPath, "#!/bin/sh\necho 1.6.1\n");
  chmodSync(binaryPath, 0o755);
  assert.deepEqual(await detectedAgy(), { kind: "agy", label: "agy", found: true, binaryPath, version: "1.6.1" });
  assert.deepEqual((await availableProfiles([])).profiles, [{ id: "agy", label: "agy", agent: "agy", binaryPath }]);
});

test("Claude already has a detector", () => {
  const detector = { kind: "claude", label: "Other", detect: async () => ({ found: false }) as const };
  assert.throws(() => registerDetector(detector), /"claude" is already registered/);
});
