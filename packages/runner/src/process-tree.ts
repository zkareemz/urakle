import { execFile } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createProcessGroup, onlyCheckExistence, type GroupSignal, type ProcessGroup } from "./process-group.ts";
import { groupsStartedFrom, listProcesses } from "./process-list.ts";

export const defaultStopTimeoutMs = 5000;
const goneCheckIntervalMs = 20;
const killTimeoutMs = 2000;

export type ProcessTree = {
  exists(): boolean;
  terminate(timeoutMs: number): Promise<void>;
};

export type ProcessTreeOptions = {
  platform?: NodeJS.Platform;
  isProcessAlive?: (pid: number) => boolean;
  killWindowsTree?: (leaderPid: number) => Promise<void>;
};

export function createProcessTree(leaderPid: number, options: ProcessTreeOptions = {}): ProcessTree {
  const platform = options.platform ?? process.platform;
  if (platform === "win32") return createWindowsProcessTree(leaderPid, options);
  return createPosixProcessTree(leaderPid);
}

function createWindowsProcessTree(leaderPid: number, options: ProcessTreeOptions): ProcessTree {
  const checkAlive = options.isProcessAlive ?? isPidAlive;
  const runTaskkill = options.killWindowsTree ?? taskkillTree;
  let gone = false;

  function exists(): boolean {
    if (gone) return false;
    gone = !checkAlive(leaderPid);
    return !gone;
  }

  return {
    exists,
    async terminate() {
      if (!exists()) return;
      await runTaskkill(leaderPid);
      const deadline = performance.now() + killTimeoutMs;
      while (exists()) {
        const remainingMs = deadline - performance.now();
        if (remainingMs <= 0) break;
        await delay(Math.min(goneCheckIntervalMs, remainingMs));
      }
      gone = true;
    },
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
      { timeout: killTimeoutMs, windowsHide: true },
      () => resolve(),
    );
  });
}

function createPosixProcessTree(leaderPid: number): ProcessTree {
  const groups = new Map<number, ProcessGroup>([[leaderPid, createProcessGroup(leaderPid)]]);

  function signalUnlessGone(signal: GroupSignal): boolean {
    for (const [groupId, group] of groups) {
      if (!group.signalUnlessGone(signal)) groups.delete(groupId);
    }
    return groups.size > 0;
  }

  async function addGroupsOfDescendants(): Promise<void> {
    for (const groupId of groupsStartedFrom(groups.keys(), await listProcesses())) {
      if (!groups.has(groupId)) groups.set(groupId, createProcessGroup(groupId));
    }
  }

  async function goneWithin(timeoutMs: number, repeatedSignal: GroupSignal): Promise<boolean> {
    const deadline = performance.now() + timeoutMs;
    while (signalUnlessGone(repeatedSignal)) {
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) return false;
      await delay(Math.min(goneCheckIntervalMs, remainingMs));
    }
    return true;
  }

  return {
    exists: () => signalUnlessGone(onlyCheckExistence),
    async terminate(timeoutMs) {
      if (!signalUnlessGone(onlyCheckExistence)) return;
      await addGroupsOfDescendants();
      signalUnlessGone("SIGTERM");
      if (await goneWithin(timeoutMs, onlyCheckExistence)) return;
      await addGroupsOfDescendants();
      await goneWithin(killTimeoutMs, "SIGKILL");
      groups.clear();
    },
  };
}
