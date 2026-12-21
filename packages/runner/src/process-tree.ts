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

export function processTreeUnsupportedReason(platform: NodeJS.Platform): string | undefined {
  if (platform !== "win32") return undefined;
  return "TODO: running commands on Windows needs a process-tree kill, which is not implemented yet";
}

export function createProcessTree(leaderPid: number): ProcessTree {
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
