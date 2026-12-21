import { createInterface } from "node:readline";
import { createProcessTree, defaultStopTimeoutMs } from "./process-tree.ts";

let watchedPids: number[] = [];
for await (const line of createInterface({ input: process.stdin })) watchedPids = JSON.parse(line);
await Promise.all(watchedPids.map((pid) => createProcessTree(pid).terminate(defaultStopTimeoutMs)));
