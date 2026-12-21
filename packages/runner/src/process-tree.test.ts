import assert from "node:assert/strict";
import { test } from "node:test";
import { createProcessTree } from "./process-tree.ts";
import { resolveSpawnTarget } from "./windows-command.ts";

test("Windows process tree terminates a running leader with taskkill and stops polling once gone", async () => {
  let alive = true;
  const killedPids: number[] = [];
  const tree = createProcessTree(4242, {
    platform: "win32",
    isProcessAlive: () => alive,
    killWindowsTree: async (pid) => {
      killedPids.push(pid);
      alive = false;
    },
  });

  assert.equal(tree.exists(), true);
  await tree.terminate(1000);
  assert.deepEqual(killedPids, [4242]);
  assert.equal(tree.exists(), false);

  await tree.terminate(1000);
  assert.deepEqual(killedPids, [4242]);
});

test("Windows process tree skips taskkill when the leader has already exited", async () => {
  const killedPids: number[] = [];
  const tree = createProcessTree(9999, {
    platform: "win32",
    isProcessAlive: () => false,
    killWindowsTree: async (pid) => {
      killedPids.push(pid);
    },
  });

  assert.equal(tree.exists(), false);
  await tree.terminate(1000);
  assert.deepEqual(killedPids, []);
});

test("Windows runner wraps .bat and .cmd targets for cmd.exe and leaves .exe direct", () => {
  const bat = resolveSpawnTarget("C:\\Agents\\run.bat", ["-p", "hello & world"], "win32", {
    COMSPEC: "C:\\Windows\\System32\\cmd.exe",
  });
  assert.equal(bat.command, "C:\\Windows\\System32\\cmd.exe");
  assert.equal(bat.windowsVerbatimArguments, true);

  const exe = resolveSpawnTarget("C:\\Agents\\run.exe", ["-p", "hello"], "win32", {});
  assert.equal(exe.command, "C:\\Agents\\run.exe");
  assert.equal(exe.windowsVerbatimArguments, false);
});
