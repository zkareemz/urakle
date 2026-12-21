import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const listTimeoutMs = 2000;
const maxListBytes = 16 * 1024 * 1024;
const threadCountIndex = 17;
const startTimeIndex = 19;

const psArgs = ["-A", "-o", "pid=", "-o", "ppid=", "-o", "pgid=", "-o", "stat=", "-o", "lstart="];

export type ProcessLinks = { pid: number; parentPid: number; groupId: number };
export type ProcessEntry = ProcessLinks & { startedAt: string; isZombie: boolean };
export type ProcessSource = { platform: NodeJS.Platform; procFolder: string; psOutput: () => Promise<string> };

const systemProcesses: ProcessSource = {
  platform: process.platform,
  procFolder: "/proc",
  psOutput: () => commandOutput("/bin/ps", psArgs, listTimeoutMs),
};

export async function listProcesses(source: ProcessSource = systemProcesses): Promise<ProcessEntry[]> {
  const processes =
    source.platform === "linux" ? readProcFolder(source.procFolder) : parsePsOutput(await source.psOutput());
  if (processes.length === 0) throw new Error("The process list has no usable entry");
  return processes;
}

export function groupsStartedFrom(groupIds: Iterable<number>, processes: ProcessLinks[]): Set<number> {
  const groups = new Set(groupIds);
  const members = new Set<number>();
  let sizeBefore: number;
  do {
    sizeBefore = members.size;
    for (const { pid, parentPid, groupId } of processes) {
      if (!groups.has(groupId) && !members.has(parentPid)) continue;
      members.add(pid);
      groups.add(groupId);
    }
  } while (members.size > sizeBefore);
  return groups;
}

export function parsePsOutput(output: string): ProcessEntry[] {
  return output.split("\n").flatMap((line) => {
    const [pid, parentPid, groupId, state = "", ...startedAt] = line.trim().split(/\s+/);
    return toEntry([pid, parentPid, groupId], startedAt.join(" "), state.startsWith("Z"));
  });
}

export function readProcFolder(folder: string): ProcessEntry[] {
  return readdirSync(folder)
    .filter((name) => /^\d+$/.test(name))
    .flatMap((pid) => {
      const stat = readIfPresent(join(folder, pid, "stat"));
      const fields = stat.slice(stat.lastIndexOf(")") + 1).trim().split(" ");
      const [state, parentPid, groupId] = fields;
      const hasOtherThreads = Number(fields[threadCountIndex]) > 1;
      return toEntry([pid, parentPid, groupId], fields[startTimeIndex] ?? "", state === "Z" && !hasOtherThreads);
    });
}

function toEntry(ids: (string | undefined)[], startedAt: string, isZombie: boolean): ProcessEntry[] {
  const [pid = NaN, parentPid = NaN, groupId = NaN] = ids.map(Number);
  const isUsable = Number.isInteger(pid) && Number.isInteger(parentPid) && Number.isInteger(groupId) && groupId > 1;
  return isUsable ? [{ pid, parentPid, groupId, startedAt, isZombie }] : [];
}

function readIfPresent(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

export function commandOutput(command: string, args: string[], timeoutMs: number): Promise<string> {
  const env = { ...process.env, LC_ALL: "C", TZ: "UTC" };
  const options = { env, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: maxListBytes } as const;
  return new Promise((resolve, reject) => {
    execFile(command, args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}
