import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { groupsStartedFrom, listProcesses, parsePsOutput, readProcFolder } from "./process-list.ts";

test("lists the current process", async () => {
  const current = (await listProcesses()).find(({ pid }) => pid === process.pid);
  assert.equal(current?.parentPid, process.ppid);
});

test("reads ps output and skips lines without a usable process group", () => {
  assert.deepEqual(parsePsOutput("    1     0     1\n  300   200   250\n    2     0     0\nnoise\n\n"), [
    { pid: 300, parentPid: 200, groupId: 250 },
  ]);
});

test("reads a /proc folder, also when a program name contains spaces and parentheses", () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-proc-"));
  try {
    const stats = { "300": "300 (a) b (c) S 200 250 250 0 -1", "301": "301 (sh) S 300 301 301 0 -1", self: "ignored" };
    for (const [name, stat] of Object.entries(stats)) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, "stat"), stat);
    }
    mkdirSync(join(folder, "302"));
    assert.deepEqual(readProcFolder(folder), [
      { pid: 300, parentPid: 200, groupId: 250 },
      { pid: 301, parentPid: 300, groupId: 301 },
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("follows parents and group members, in any order, and leaves other processes out", () => {
  const processes = [
    { pid: 60, parentPid: 50, groupId: 60 },
    { pid: 50, parentPid: 1, groupId: 40 },
    { pid: 40, parentPid: 11, groupId: 40 },
    { pid: 11, parentPid: 10, groupId: 10 },
    { pid: 10, parentPid: 5, groupId: 10 },
    { pid: 5, parentPid: 1, groupId: 5 },
    { pid: 70, parentPid: 5, groupId: 70 },
  ];
  assert.deepEqual([...groupsStartedFrom([10], processes)].sort(), [10, 40, 60]);
});
