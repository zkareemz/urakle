import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  commandOutput,
  groupsStartedFrom,
  listProcesses,
  parsePsOutput,
  readProcFolder,
  type ProcessSource,
} from "./process-list.ts";

const readsProcesses = { skip: process.platform === "win32" && "urakle lists no processes on Windows" };

test("lists the current process", readsProcesses, async () => {
  const current = (await listProcesses()).find(({ pid }) => pid === process.pid);
  assert.equal(current?.parentPid, process.ppid);
  assert.equal(current?.isZombie, false);
  assert.ok(current?.startedAt);
  const again = (await listProcesses()).find(({ pid }) => pid === process.pid);
  assert.equal(again?.startedAt, current?.startedAt);
});

test("recognizes an ended process that its parent did not collect", readsProcesses, async () => {
  const parent = spawn("/bin/sh", ["-c", "sleep 0.3 & exec sleep 30"], { stdio: "ignore" });
  try {
    const deadline = Date.now() + 15_000;
    let child;
    do {
      await delay(20);
      child = (await listProcesses()).find(({ parentPid }) => parentPid === parent.pid);
    } while (!child?.isZombie && Date.now() < deadline);
    assert.equal(child?.isZombie, true);
  } finally {
    parent.kill("SIGKILL");
  }
});

test("reads ps output and skips lines without a usable process group", () => {
  assert.deepEqual(parsePsOutput(`
    1     0     1 Ss   Sat Dec 19 18:26:26 2026
  300   200   250 S+   Mon Dec 21 09:05:01 2026
  301   300   250 Z    Mon Dec 21 09:05:02 2026
    2     0     0 S    Sat Dec 19 18:26:26 2026
noise

`), [
    { pid: 300, parentPid: 200, groupId: 250, startedAt: "Mon Dec 21 09:05:01 2026", isZombie: false },
    { pid: 301, parentPid: 300, groupId: 250, startedAt: "Mon Dec 21 09:05:02 2026", isZombie: true },
  ]);
});

test("reads a /proc folder, also when a program name contains spaces and parentheses", () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-proc-"));
  try {
    const rest = (threads: number, startTime: number) => `250 0 -1 0 0 0 0 0 0 0 0 0 20 0 ${threads} 0 ${startTime} 0`;
    const stats = {
      "300": `300 (a) b (c) S 200 250 ${rest(1, 7001)}`,
      "301": `301 (sh) Z 300 301 ${rest(1, 7002)}`,
      "303": `303 (sh) Z 300 303 ${rest(2, 7003)}`,
      self: "ignored",
    };
    for (const [name, stat] of Object.entries(stats)) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, "stat"), stat);
    }
    mkdirSync(join(folder, "302"));
    assert.deepEqual(readProcFolder(folder), [
      { pid: 300, parentPid: 200, groupId: 250, startedAt: "7001", isZombie: false },
      { pid: 301, parentPid: 300, groupId: 301, startedAt: "7002", isZombie: true },
      { pid: 303, parentPid: 300, groupId: 303, startedAt: "7003", isZombie: false },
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

function fromPs(psOutput: () => Promise<string>): ProcessSource {
  return { platform: "darwin", procFolder: "/proc", psOutput };
}

test("a ps that is missing, fails, times out or lists nothing usable fails the scan instead of listing nothing", async () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-ps-"));
  try {
    const missing = fromPs(() => commandOutput(join(folder, "missing-ps"), [], 1000));
    await assert.rejects(listProcesses(missing), { code: "ENOENT" });
    const failing = fromPs(() => commandOutput(process.execPath, ["-e", "process.exit(1)"], 1000));
    await assert.rejects(listProcesses(failing), { code: 1 });
    const hanging = fromPs(() => commandOutput(process.execPath, ["-e", "setInterval(() => {}, 1000)"], 100));
    const startedAt = performance.now();
    await assert.rejects(listProcesses(hanging), { killed: true, signal: "SIGKILL" });
    assert.ok(performance.now() - startedAt < 2000);
    await assert.rejects(listProcesses(fromPs(async () => "ps: illegal option\n")), /no usable entry/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("a /proc folder that cannot be read or lists no process fails the scan", async () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-proc-"));
  const fromProc = (procFolder: string): ProcessSource => ({ ...fromPs(async () => ""), platform: "linux", procFolder });
  try {
    await assert.rejects(listProcesses(fromProc(join(folder, "missing"))), { code: "ENOENT" });
    await assert.rejects(listProcesses(fromProc(folder)), /no usable entry/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
