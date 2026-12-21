import { spawn, type ChildProcess } from "node:child_process";
import { Socket } from "node:net";
import { extname, parse } from "node:path";
import { fileURLToPath } from "node:url";

const watchdogEntry = new URL(`./watchdog-process${extname(import.meta.url)}`, import.meta.url);

const watchedPids = new Set<number>();
let watchdog: ChildProcess | undefined;

export function watch(leaderPid: number): void {
  watchedPids.add(leaderPid);
  watchdog ??= startWatchdog();
  sendWatchedPids();
}

export function unwatch(leaderPid: number): void {
  if (watchedPids.delete(leaderPid)) sendWatchedPids();
}

function sendWatchedPids(): void {
  if (watchdog?.stdin?.writable) watchdog.stdin.write(`${JSON.stringify([...watchedPids])}\n`);
}

function startWatchdog(): ChildProcess {
  const entryPath = fileURLToPath(watchdogEntry);
  const started = spawn(process.execPath, [entryPath], {
    cwd: parse(entryPath).root,
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
  });
  const forget = () => {
    if (watchdog === started) watchdog = undefined;
  };
  started.once("error", forget).once("exit", forget);
  started.stdin.on("error", forget);
  started.unref();
  if (started.stdin instanceof Socket) started.stdin.unref();
  return started;
}
