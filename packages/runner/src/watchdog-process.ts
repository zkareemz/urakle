import { createInterface } from "node:readline";
import { createProcessTree, defaultStopTimeoutMs, type ProcessTree } from "./process-tree.ts";
import type { WatchedLeader } from "./watchdog.ts";

const existenceCheckIntervalMs = 1000;

const trees = new Map<number, ProcessTree>();
const existenceChecks = setInterval(() => trees.forEach((tree) => tree.exists()), existenceCheckIntervalMs);
for await (const line of createInterface({ input: process.stdin })) watchOnly(JSON.parse(line));
clearInterval(existenceChecks);
await Promise.all([...trees.values()].map((tree) => tree.terminate(defaultStopTimeoutMs)));

function watchOnly(leaders: WatchedLeader[]): void {
  const leaderPids = new Set(leaders.map(({ pid }) => pid));
  for (const pid of trees.keys()) if (!leaderPids.has(pid)) trees.delete(pid);
  for (const { pid, leaderExited } of leaders) {
    if (!trees.has(pid)) trees.set(pid, createProcessTree(pid, { leaderHasExited: leaderExited }));
  }
  for (const tree of trees.values()) void tree.rememberProcesses();
}
