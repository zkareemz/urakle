import type { Cleanup } from "./process-tree.ts";

const scanFailure =
  "The process list could not be read, so processes it started in other process groups may still be running";

export function describeCleanup({ survivors, unverified, scanFailed }: Cleanup, command: string): string | null {
  const seen = survivors.flatMap(({ pids }) => pids);
  const unseen = survivors.filter(({ pids }) => pids.length === 0).map(({ groupId }) => groupId);
  const leftAlone = unverified.flatMap(({ groupId, pids }) => (pids.length > 0 ? pids : [groupId]));
  const parts = [
    list("Still running: process", seen),
    list("Possibly still running: process group", unseen),
    list("Left alone, because it may belong to another program by now: process", leftAlone),
    scanFailed ? scanFailure : null,
  ].filter((part) => part !== null);
  if (parts.length === 0) return null;
  const nothingKnownIsLeft = survivors.length + unverified.length === 0;
  const outcome = nothingKnownIsLeft ? "Could not check everything" : "Could not stop everything";
  return `${outcome} started by ${command}. ${parts.join(". ")}`;
}

function list(label: string, ids: number[]): string | null {
  return ids.length === 0 ? null : `${label} ${ids.join(", ")}`;
}
