import { spawn, type ChildProcess } from "node:child_process";
import { parse } from "node:path";
import type { System } from "./system.ts";
import { resolveSpawnTarget } from "./windows-command.ts";

const maxOutputLength = 16 * 1024;
const versionPattern = /\d+(?:\.\d+)+(?:[-+][\w.+-]+)?/;

export type VersionOptions = {
  env: System["env"];
  timeLimitMs: number;
  cancelled?: AbortSignal | undefined;
};

export async function readVersion(
  binaryPath: string,
  options: VersionOptions,
): Promise<string | undefined> {
  try {
    const output = await outputOf(binaryPath, ["--version"], options);
    return output?.match(versionPattern)?.[0];
  } catch {
    return undefined;
  }
}

function outputOf(
  command: string,
  args: string[],
  { env, timeLimitMs, cancelled }: VersionOptions,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    if (cancelled?.aborted) return resolve(undefined);
    const target = resolveSpawnTarget(command, args, process.platform, env);
    const child = spawn(target.command, target.args, {
      cwd: parse(command).root || undefined,
      env,
      stdio: ["ignore", "pipe", "ignore"],
      detached: process.platform !== "win32",
      windowsHide: true,
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    child.on("error", () => resolve(undefined));
    if (child.pid === undefined) return resolve(undefined);

    const timer = setTimeout(finish, timeLimitMs);
    cancelled?.addEventListener("abort", finish);
    let output = "";

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      if (output.length < maxOutputLength) output += text;
    });
    child.stdout.on("error", finish);
    child.on("close", finish);

    function finish() {
      clearTimeout(timer);
      cancelled?.removeEventListener("abort", finish);
      killIfRunning(child);
      child.stdout.destroy();
      resolve(child.exitCode === 0 ? output : undefined);
    }
  });
}

function killIfRunning(child: ChildProcess) {
  const { pid, exitCode, signalCode } = child;
  if (pid === undefined || exitCode !== null || signalCode !== null) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true }).unref();
    } catch {
      child.kill();
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    return;
  }
}
