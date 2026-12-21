import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const listTimeoutMs = 2000;
const maxListBytes = 16 * 1024 * 1024;

export type ProcessEntry = { pid: number; parentPid: number; groupId: number };

export async function listProcesses(): Promise<ProcessEntry[]> {
  try {
    return process.platform === "linux" ? readProcFolder("/proc") : parsePsOutput(await psOutput());
  } catch {
    return [];
  }
}

export function groupsStartedFrom(groupIds: Iterable<number>, processes: ProcessEntry[]): Set<number> {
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
  return output.split("\n").flatMap((line) => toEntry(line.trim().split(/\s+/)));
}

export function readProcFolder(folder: string): ProcessEntry[] {
  return readdirSync(folder)
    .filter((name) => /^\d+$/.test(name))
    .flatMap((pid) => {
      const stat = readIfPresent(join(folder, pid, "stat"));
      const [, parentPid, groupId] = stat.slice(stat.lastIndexOf(")") + 1).trim().split(" ");
      return toEntry([pid, parentPid, groupId]);
    });
}

function toEntry(fields: (string | undefined)[]): ProcessEntry[] {
  const [pid = NaN, parentPid = NaN, groupId = NaN] = fields.map(Number);
  const isUsable = Number.isInteger(pid) && Number.isInteger(parentPid) && Number.isInteger(groupId) && groupId > 1;
  return isUsable ? [{ pid, parentPid, groupId }] : [];
}

function readIfPresent(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function psOutput(): Promise<string> {
  const args = ["-A", "-o", "pid=", "-o", "ppid=", "-o", "pgid="];
  const options = { timeout: listTimeoutMs, killSignal: "SIGKILL", maxBuffer: maxListBytes } as const;
  return new Promise((resolve, reject) => {
    execFile("ps", args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}
