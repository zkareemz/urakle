import type { ProcessEntry } from "./process-list.ts";

export const onlyCheckExistence = 0;
const maxUnobservedMs = 3000;

export type GroupSignal = NodeJS.Signals | typeof onlyCheckExistence;
export type GroupState = "running" | "ended" | "unverified";
export type ProcessScan = { startedAt: number; processes: ProcessEntry[] };

export type ProcessGroupOptions = {
  ownsLeader?: boolean;
  leaderHasExited?: boolean;
  signalGroup?: (groupId: number, signal: GroupSignal) => void;
  now?: () => number;
};

export type ProcessGroup = {
  signalUnlessGone(signal: GroupSignal): boolean;
  inspect(scan: ProcessScan): GroupState;
  livePids(): number[];
  mayBeSignaled(): boolean;
  leaderExited(): void;
};

export function createProcessGroup(groupId: number, options: ProcessGroupOptions = {}): ProcessGroup {
  const { signalGroup = sendSignal, now = monotonicNow } = options;
  const knownProcesses = new Set<string>();
  const { leaderHasExited = false } = options;
  let ownsLeader = (options.ownsLeader ?? false) && !leaderHasExited;
  let leaderExitedAt = leaderHasExited ? -Infinity : Infinity;
  let observedAt = now();
  let isVerified = !leaderHasExited;
  let gone = false;
  let livePids: number[] = [];

  function noteObservation() {
    const previouslyObservedAt = observedAt;
    observedAt = now();
    if (!ownsLeader && observedAt - previouslyObservedAt > maxUnobservedMs) isVerified = false;
  }

  return {
    livePids: () => livePids,
    mayBeSignaled: () => isVerified,
    signalUnlessGone(signal) {
      if (gone) return false;
      noteObservation();
      try {
        signalGroup(groupId, isVerified ? signal : onlyCheckExistence);
      } catch (error) {
        gone = (error as NodeJS.ErrnoException).code === "ESRCH";
      }
      return !gone;
    },
    inspect({ startedAt, processes }) {
      const members = processes.filter((entry) => entry.groupId === groupId);
      const leader = processes.find(({ pid }) => pid === groupId);
      const identities = (leader ? [...members, leader] : members).map(identityOf);
      const isRecognized = identities.some((identity) => knownProcesses.has(identity));
      const isFirstListingAfterLeader = leaderHasExited && knownProcesses.size === 0 && members.length > 0;
      livePids = members.filter(({ isZombie }) => !isZombie).map(({ pid }) => pid);

      const firstLeaderIsOver = knownProcesses.size > 0 || leaderExitedAt < startedAt;
      const idWasReused = leader !== undefined && firstLeaderIsOver && !knownProcesses.has(identityOf(leader));
      const onlyZombiesLeft = members.length > 0 && livePids.length === 0;
      if (!ownsLeader && (idWasReused || onlyZombiesLeft)) {
        gone = true;
        return "ended";
      }
      if (!isVerified && !isRecognized && !isFirstListingAfterLeader) return "unverified";
      if (!isVerified) observedAt = startedAt;
      isVerified = true;
      for (const identity of identities) knownProcesses.add(identity);
      return "running";
    },
    leaderExited() {
      ownsLeader = false;
      leaderExitedAt = observedAt = now();
    },
  };
}

function identityOf({ pid, startedAt }: ProcessEntry): string {
  return `${pid} ${startedAt}`;
}

function sendSignal(groupId: number, signal: GroupSignal): void {
  process.kill(-groupId, signal);
}

export function monotonicNow(): number {
  return performance.now();
}
