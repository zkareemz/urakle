import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import {
  createProcessGroup,
  monotonicNow,
  onlyCheckExistence,
  type GroupSignal,
  type ProcessGroup,
  type ProcessGroupOptions,
  type ProcessScan,
} from "./process-group.ts";
import { groupsStartedFrom, listProcesses, type ProcessEntry } from "./process-list.ts";

export const defaultStopTimeoutMs = 5000;
const goneCheckIntervalMs = 20;
const scanIntervalMs = 250;
const scanRetryIntervalMs = 100;
const defaultKillTimeoutMs = 2000;

export type RemainingGroup = { groupId: number; pids: number[] };
export type Cleanup = { survivors: RemainingGroup[]; unverified: RemainingGroup[]; scanFailed: boolean };

export type ProcessTree = {
  exists(): boolean;
  terminate(timeoutMs: number): Promise<Cleanup>;
  leaderExited(): void;
  rememberProcesses(): Promise<void>;
};

export type ProcessTreeOptions = ProcessGroupOptions & {
  platform?: NodeJS.Platform;
  killTimeoutMs?: number;
  scanProcesses?: () => Promise<ProcessEntry[]>;
  isProcessAlive?: (pid: number) => boolean;
  killWindowsTree?: (leaderPid: number) => Promise<void>;
};

export function createProcessTree(leaderPid: number, options: ProcessTreeOptions = {}): ProcessTree {
  const platform = options.platform ?? process.platform;
  if (platform === "win32") return createWindowsProcessTree(leaderPid, options);
  return createPosixProcessTree(leaderPid, options);
}

function createWindowsProcessTree(leaderPid: number, options: ProcessTreeOptions): ProcessTree {
  const checkAlive = options.isProcessAlive ?? isPidAlive;
  const runTaskkill = options.killWindowsTree ?? taskkillTree;
  const killTimeoutMs = options.killTimeoutMs ?? defaultKillTimeoutMs;
  let gone = options.leaderHasExited ?? false;

  function exists(): boolean {
    if (gone) return false;
    gone = !checkAlive(leaderPid);
    return !gone;
  }

  return {
    exists,
    async terminate() {
      if (!exists()) return { survivors: [], unverified: [], scanFailed: false };
      await runTaskkill(leaderPid);
      const deadline = performance.now() + killTimeoutMs;
      while (exists()) {
        const remainingMs = deadline - performance.now();
        if (remainingMs <= 0) break;
        await delay(Math.min(goneCheckIntervalMs, remainingMs));
      }
      const survivors = exists() ? [{ groupId: leaderPid, pids: [leaderPid] }] : [];
      return { survivors, unverified: [], scanFailed: false };
    },
    leaderExited() {
      gone = true;
    },
    async rememberProcesses() {},
  };
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function taskkillTree(leaderPid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/T", "/F", "/PID", String(leaderPid)],
      { timeout: defaultKillTimeoutMs, windowsHide: true },
      () => resolve(),
    );
  });
}

function createPosixProcessTree(leaderPid: number, options: ProcessTreeOptions): ProcessTree {
  const { ownsLeader, leaderHasExited, signalGroup, now = monotonicNow } = options;
  const { scanProcesses = listProcesses, killTimeoutMs = defaultKillTimeoutMs } = options;
  const groups = new Map<number, ProcessGroup>();
  groups.set(leaderPid, createProcessGroup(leaderPid, { ownsLeader, leaderHasExited, signalGroup, now }));
  let leaderIsOwned = (ownsLeader ?? false) && !(leaderHasExited ?? false);

  function signalUnlessGone(signal: GroupSignal): boolean {
    for (const [groupId, group] of groups) {
      if (!group.signalUnlessGone(signal)) groups.delete(groupId);
    }
    return groups.size > 0;
  }

  async function scan(): Promise<ProcessScan | null> {
    const startedAt = now();
    try {
      const processes = await scanProcesses();
      const missesLeader = leaderIsOwned && !processes.some(({ pid }) => pid === leaderPid);
      return missesLeader ? null : { startedAt, processes };
    } catch {
      return null;
    }
  }

  async function refreshGroups(): Promise<RemainingGroup[] | null> {
    const latest = await scan();
    if (!latest) return null;
    const unverified: RemainingGroup[] = [];
    for (const [groupId, group] of groups) {
      const state = group.inspect(latest);
      if (state !== "running") groups.delete(groupId);
      if (state === "unverified") unverified.push({ groupId, pids: group.livePids() });
    }
    for (const groupId of groupsStartedFrom(groups.keys(), latest.processes)) {
      if (groups.has(groupId)) continue;
      const group = createProcessGroup(groupId, { signalGroup, now });
      if (group.inspect(latest) === "running") groups.set(groupId, group);
    }
    return unverified;
  }

  function leaveUnverifiedAlone(): RemainingGroup[] {
    const leftAlone: RemainingGroup[] = [];
    for (const [groupId, group] of groups) {
      if (group.mayBeSignaled()) continue;
      groups.delete(groupId);
      leftAlone.push({ groupId, pids: group.livePids() });
    }
    return leftAlone;
  }

  async function goneWithin(timeoutMs: number): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (signalUnlessGone(onlyCheckExistence)) {
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) return false;
      await delay(Math.min(goneCheckIntervalMs, remainingMs));
    }
    return true;
  }

  return {
    exists: () => signalUnlessGone(onlyCheckExistence),
    async terminate(timeoutMs) {
      const unverified: RemainingGroup[] = [];
      let scanFailed = false;
      const refresh = async () => {
        const found = await refreshGroups();
        if (found) unverified.push(...found);
        return found !== null;
      };
      const retryScanUntil = async (deadline: number) => {
        while (performance.now() < deadline) {
          if (await goneWithin(Math.min(scanRetryIntervalMs, deadline - performance.now()))) return false;
          if (await refresh()) return true;
        }
        return false;
      };
      const signalUntil = async (deadline: number, signal: GroupSignal) => {
        while (groups.size > 0 && performance.now() < deadline) {
          await refresh();
          signalUnlessGone(signal);
          await goneWithin(Math.min(scanIntervalMs, deadline - performance.now()));
        }
      };

      if (signalUnlessGone(onlyCheckExistence)) {
        const scanned = await refresh();
        const deadline = performance.now() + timeoutMs;
        scanFailed = !scanned && !(await retryScanUntil(deadline - timeoutMs / 2));
        unverified.push(...leaveUnverifiedAlone());
        signalUnlessGone("SIGTERM");
        await goneWithin(Math.min(scanIntervalMs, deadline - performance.now()));
        await signalUntil(deadline, onlyCheckExistence);
        await signalUntil(performance.now() + killTimeoutMs, "SIGKILL");
        if (groups.size > 0) await refresh();
      }
      const survivors = [...groups].map(([groupId, group]) => ({ groupId, pids: group.livePids() }));
      return { survivors, unverified, scanFailed };
    },
    leaderExited() {
      leaderIsOwned = false;
      groups.get(leaderPid)?.leaderExited();
    },
    async rememberProcesses() {
      const latest = await scan();
      if (!latest) return;
      for (const [groupId, group] of groups) {
        if (group.inspect(latest) === "ended") groups.delete(groupId);
      }
    },
  };
}
