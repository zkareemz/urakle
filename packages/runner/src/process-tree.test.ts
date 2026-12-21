import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { GroupSignal } from "./process-group.ts";
import type { ProcessEntry } from "./process-list.ts";
import { createProcessTree, type ProcessTreeOptions } from "./process-tree.ts";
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
  assert.deepEqual(await tree.terminate(1000), { survivors: [], unverified: [], scanFailed: false });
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

test("Windows process tree reports and keeps a leader that taskkill could not end, and forgets it once it exits", async () => {
  let taskkillRuns = 0;
  const tree = createProcessTree(4242, {
    platform: "win32",
    killTimeoutMs: 50,
    isProcessAlive: () => true,
    killWindowsTree: async () => void taskkillRuns++,
  });

  assert.deepEqual(await tree.terminate(1000), { survivors: [{ groupId: 4242, pids: [4242] }], unverified: [], scanFailed: false });
  assert.equal(tree.exists(), true);
  await tree.terminate(1000);
  assert.equal(taskkillRuns, 2);

  tree.leaderExited();
  assert.equal(tree.exists(), false);
  assert.deepEqual(await tree.terminate(1000), { survivors: [], unverified: [], scanFailed: false });
  assert.equal(taskkillRuns, 2);
});

test("Windows process tree for a leader known to have exited sends no taskkill, even if its id is in use", async () => {
  const killedPids: number[] = [];
  const tree = createProcessTree(4242, {
    platform: "win32",
    leaderHasExited: true,
    isProcessAlive: () => true,
    killWindowsTree: async (pid) => void killedPids.push(pid),
  });
  assert.equal(tree.exists(), false);
  assert.deepEqual(await tree.terminate(1000), { survivors: [], unverified: [], scanFailed: false });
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

const nothingLeft = { survivors: [], unverified: [], scanFailed: false };
const longGapMs = 60_000;
const neverReachedMs = 60_000;

type FakeSystem = {
  processes: ProcessEntry[];
  signals: [number, GroupSignal][];
  react(groupId: number, signal: GroupSignal): void;
  clockMs: number;
  options: ProcessTreeOptions;
};

function fakeSystem(processes: ProcessEntry[]): FakeSystem {
  const system: FakeSystem = {
    processes,
    signals: [],
    react() {},
    clockMs: 0,
    options: {
      platform: "linux",
      killTimeoutMs: 300,
      now: () => system.clockMs,
      scanProcesses: async () => {
        const listed = [...system.processes];
        system.clockMs++;
        return listed;
      },
      signalGroup(groupId, signal) {
        if (!system.processes.some((entry) => entry.groupId === groupId)) throw failure("ESRCH");
        if (signal === 0) return;
        system.signals.push([groupId, signal]);
        system.react(groupId, signal);
      },
    },
  };
  return system;
}

function failure(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function processEntry(pid: number, groupId: number, overrides: Partial<ProcessEntry> = {}): ProcessEntry {
  return { pid, groupId, parentPid: 1, startedAt: "first", isZombie: false, ...overrides };
}

function endGroup(system: FakeSystem, endedId: number): void {
  system.processes = system.processes.filter(({ groupId }) => groupId !== endedId);
}

test("terminate reports nothing left once the group has disappeared", async () => {
  const system = fakeSystem([processEntry(10, 10), processEntry(11, 10)]);
  system.react = (groupId) => endGroup(system, groupId);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true });
  assert.deepEqual(await tree.terminate(neverReachedMs), nothingLeft);
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
  assert.equal(tree.exists(), false);
});

test("terminate gives up on a group that may not be signaled, keeps it and tries again when asked", async () => {
  const system = fakeSystem([processEntry(10, 10), processEntry(11, 10)]);
  system.react = () => {
    throw failure("EPERM");
  };
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true });
  assert.deepEqual(await tree.terminate(50), { survivors: [{ groupId: 10, pids: [10, 11] }], unverified: [], scanFailed: false });
  assert.equal(tree.exists(), true);
  assert.ok(system.signals.length < 10, "the retries are bounded");

  system.react = (groupId) => endGroup(system, groupId);
  assert.deepEqual(await tree.terminate(50), nothingLeft);
  assert.equal(tree.exists(), false);
});

test("terminate keeps only the groups that survive SIGKILL", async () => {
  const system = fakeSystem([processEntry(10, 10), processEntry(20, 20, { parentPid: 10 })]);
  system.react = (groupId) => {
    if (groupId === 10) endGroup(system, 10);
  };
  const tree = createProcessTree(10, system.options);
  assert.deepEqual(await tree.terminate(50), { survivors: [{ groupId: 20, pids: [20] }], unverified: [], scanFailed: false });
  assert.ok(system.signals.some(([groupId, signal]) => groupId === 20 && signal === "SIGKILL"));
  assert.equal(tree.exists(), true);
  endGroup(system, 20);
  assert.equal(tree.exists(), false);
});

for (const { answer, react } of [
  { answer: "accepts signals", react: () => {} },
  {
    answer: "denies signals",
    react: () => {
      throw failure("EPERM");
    },
  },
]) {
  test(`a group of zombies that ${answer} counts as ended, before and after SIGTERM`, async () => {
    const zombies = [processEntry(10, 10, { isZombie: true }), processEntry(11, 10, { isZombie: true })];
    const before = fakeSystem(zombies);
    before.react = react;
    const endedTree = createProcessTree(10, before.options);
    assert.deepEqual(await endedTree.terminate(neverReachedMs), nothingLeft);
    assert.deepEqual(before.signals, []);
    assert.equal(endedTree.exists(), false);

    const after = fakeSystem([processEntry(10, 10), processEntry(11, 10)]);
    after.react = () => {
      after.processes = zombies;
      react();
    };
    const tree = createProcessTree(10, after.options);
    assert.deepEqual(await tree.terminate(neverReachedMs), nothingLeft);
    assert.deepEqual(after.signals, [[10, "SIGTERM"]]);
    assert.equal(tree.exists(), false);
  });
}

test("a group with a zombie and a running process has not ended", async () => {
  const system = fakeSystem([processEntry(10, 10, { isZombie: true }), processEntry(11, 10)]);
  const tree = createProcessTree(10, system.options);
  assert.deepEqual(await tree.terminate(50), { survivors: [{ groupId: 10, pids: [11] }], unverified: [], scanFailed: false });
});

test("a new process with the id of the exited leader is not signaled", async () => {
  const system = fakeSystem([processEntry(10, 10)]);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true });
  tree.leaderExited();
  system.clockMs++;
  system.processes = [processEntry(10, 10, { startedAt: "later" })];
  assert.deepEqual(await tree.terminate(50), nothingLeft);
  assert.deepEqual(system.signals, []);
  assert.equal(tree.exists(), false);
});

test("a group id that is reused after SIGTERM gets no SIGKILL", async () => {
  const system = fakeSystem([processEntry(10, 10), processEntry(20, 20, { parentPid: 10 })]);
  system.react = (groupId) => {
    system.processes = system.processes.map((entry) =>
      entry.groupId === groupId ? processEntry(groupId, groupId, { startedAt: "later" }) : entry,
    );
  };
  const tree = createProcessTree(10, system.options);
  assert.deepEqual(await tree.terminate(50), nothingLeft);
  assert.deepEqual(system.signals, [
    [10, "SIGTERM"],
    [20, "SIGTERM"],
  ]);
});

test("after a long gap, a group of unknown processes is left alone, reported and forgotten", async () => {
  const system = fakeSystem([processEntry(10, 10), processEntry(11, 10)]);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true });
  tree.leaderExited();
  await tree.rememberProcesses();
  system.clockMs += longGapMs;
  system.processes = [processEntry(12, 10, { startedAt: "later" })];
  assert.equal(tree.exists(), true);
  assert.deepEqual(await tree.terminate(50), { survivors: [], unverified: [{ groupId: 10, pids: [12] }], scanFailed: false });
  assert.deepEqual(system.signals, []);
  assert.equal(tree.exists(), false);
});

test("after a long gap, a group with a remembered process is still stopped", async () => {
  const system = fakeSystem([processEntry(11, 10)]);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true });
  tree.leaderExited();
  await tree.rememberProcesses();
  system.clockMs += longGapMs;
  system.processes = [processEntry(11, 10), processEntry(12, 10, { startedAt: "later" })];
  system.react = (groupId) => endGroup(system, groupId);
  assert.deepEqual(await tree.terminate(50), nothingLeft);
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
});

test("a leader that was not collected yet needs no other proof after a long gap, even if the scan finds nothing", async () => {
  const system = fakeSystem([processEntry(10, 10)]);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true, scanProcesses: async () => [] });
  system.clockMs += longGapMs;
  assert.deepEqual(await tree.terminate(50), { survivors: [{ groupId: 10, pids: [] }], unverified: [], scanFailed: true });
  assert.deepEqual(system.signals.slice(0, 2), [
    [10, "SIGTERM"],
    [10, "SIGKILL"],
  ]);
});

test("no signal is sent on the word of a scan that has become old", async () => {
  const system = fakeSystem([processEntry(11, 10)]);
  const { scanProcesses } = system.options;
  let scans = 0;
  const tree = createProcessTree(10, {
    ...system.options,
    scanProcesses: async () => {
      const listed = await scanProcesses!();
      if (++scans === 1) system.clockMs += longGapMs;
      return listed;
    },
  });
  await tree.terminate(50);
  assert.ok(system.signals.length > 0);
  assert.ok(system.signals.every(([, signal]) => signal === "SIGKILL"), "SIGTERM would have relied on the old scan");
});

test("a tree for a leader known to have exited leaves a new process with its id alone", async () => {
  const system = fakeSystem([processEntry(10, 10, { startedAt: "later" })]);
  const tree = createProcessTree(10, { ...system.options, ownsLeader: true, leaderHasExited: true });
  await tree.rememberProcesses();
  assert.deepEqual(await tree.terminate(50), nothingLeft);
  assert.deepEqual(system.signals, []);
  assert.equal(tree.exists(), false);
});

test("a tree for a leader known to have exited still stops what is left of its group", async () => {
  const system = fakeSystem([processEntry(11, 10)]);
  system.react = (groupId) => endGroup(system, groupId);
  const tree = createProcessTree(10, { ...system.options, leaderHasExited: true });
  await tree.rememberProcesses();
  assert.deepEqual(await tree.terminate(neverReachedMs), nothingLeft);
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
});

function startedHelper(system: FakeSystem): void {
  system.processes = [processEntry(10, 10), processEntry(20, 20, { parentPid: 10 })];
  system.react = (groupId) => {
    endGroup(system, groupId);
    if (groupId === 10) system.processes = system.processes.map((entry) => ({ ...entry, parentPid: 1 }));
  };
}

type FailingScans = { options: ProcessTreeOptions; attempts(): number; signalsBeforeRecovery(): number | undefined };

function failingScans(system: FakeSystem, failures: number, fail: () => Promise<ProcessEntry[]>): FailingScans {
  const { scanProcesses } = system.options;
  let attempts = 0;
  let signalsBeforeRecovery: number | undefined;
  const options: ProcessTreeOptions = {
    ...system.options,
    scanProcesses: async () => {
      if (++attempts <= failures) return fail();
      signalsBeforeRecovery ??= system.signals.length;
      return scanProcesses!();
    },
  };
  return { options, attempts: () => attempts, signalsBeforeRecovery: () => signalsBeforeRecovery };
}

const scanFailures = [
  { kind: "fails", fail: async () => Promise.reject(failure("ENOENT")) },
  { kind: "times out", fail: () => delay(30).then(() => Promise.reject(failure("ETIMEDOUT"))) },
  { kind: "leaves out the running leader", fail: async () => [processEntry(20, 20, { parentPid: 10 })] },
];

for (const { kind, fail } of scanFailures) {
  test(`a scan that ${kind} is retried before the first signal, so a helper in another group is still found`, async () => {
    const system = fakeSystem([]);
    startedHelper(system);
    const scans = failingScans(system, 2, fail);
    const tree = createProcessTree(10, { ...scans.options, ownsLeader: true });
    assert.deepEqual(await tree.terminate(neverReachedMs), nothingLeft);
    assert.equal(scans.signalsBeforeRecovery(), 0);
    assert.deepEqual(system.signals, [
      [10, "SIGTERM"],
      [20, "SIGTERM"],
    ]);
    assert.equal(scans.attempts(), 3);
  });
}

test("a scan that never recovers is retried only within the stop time limit, and the outcome says so", async () => {
  const system = fakeSystem([]);
  startedHelper(system);
  const scans = failingScans(system, Infinity, async () => Promise.reject(failure("ENOENT")));
  const tree = createProcessTree(10, { ...scans.options, ownsLeader: true });
  const startedAt = performance.now();
  assert.deepEqual(await tree.terminate(400), { survivors: [], unverified: [], scanFailed: true });
  assert.ok(performance.now() - startedAt < 400, "the retries used more than half of the time limit");
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
  const attempts = scans.attempts();
  assert.ok(attempts >= 2 && attempts <= 4, `${attempts} attempts`);
  await delay(150);
  assert.equal(scans.attempts(), attempts);
});

test("a scan that never recovers still lets Stop end a group known from the leader it started", async () => {
  const system = fakeSystem([processEntry(11, 10)]);
  system.react = (groupId) => endGroup(system, groupId);
  const scans = failingScans(system, Infinity, async () => Promise.reject(failure("ENOENT")));
  const tree = createProcessTree(10, { ...scans.options, ownsLeader: true });
  tree.leaderExited();
  await tree.rememberProcesses();
  assert.deepEqual(await tree.terminate(50), { survivors: [], unverified: [], scanFailed: true });
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
});

for (const { processes, owner } of [
  { processes: [processEntry(10, 10, { startedAt: "later" })], owner: "another program" },
  { processes: [processEntry(11, 10)], owner: "the exited leader" },
]) {
  test(`a tree for a leader known to have exited sends no signal without a scan, even to a group of ${owner}`, async () => {
    const system = fakeSystem(processes);
    const scans = failingScans(system, Infinity, async () => Promise.reject(failure("ENOENT")));
    const tree = createProcessTree(10, { ...scans.options, leaderHasExited: true });
    await tree.rememberProcesses();
    assert.equal(tree.exists(), true);
    const startedAt = performance.now();
    assert.deepEqual(await tree.terminate(400), {
      survivors: [],
      unverified: [{ groupId: 10, pids: [] }],
      scanFailed: true,
    });
    assert.ok(performance.now() - startedAt < 400, "the group was not given up once the retries ended");
    assert.deepEqual(system.signals, []);
    assert.equal(tree.exists(), false);
  });
}

test("a tree for a leader known to have exited stops what is left of its group once a scan recovers", async () => {
  const system = fakeSystem([processEntry(11, 10)]);
  system.react = (groupId) => endGroup(system, groupId);
  const scans = failingScans(system, 2, async () => Promise.reject(failure("ENOENT")));
  const tree = createProcessTree(10, { ...scans.options, leaderHasExited: true });
  await tree.rememberProcesses();
  assert.deepEqual(await tree.terminate(neverReachedMs), nothingLeft);
  assert.equal(scans.signalsBeforeRecovery(), 0);
  assert.deepEqual(system.signals, [[10, "SIGTERM"]]);
});
