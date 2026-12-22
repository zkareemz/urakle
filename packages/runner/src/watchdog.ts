import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { Socket } from "node:net";
import { extname, parse } from "node:path";
import { fileURLToPath } from "node:url";

const watchdogEntry = new URL(`./watchdog-process${extname(import.meta.url)}`, import.meta.url);

export type Watchdog = {
  watch(leaderPid: number): Promise<void>;
  leaderExited(leaderPid: number): void;
  unwatch(leaderPid: number): void;
};

export type WatchedLeader = { pid: number; leaderExited: boolean };

export type RestartPolicy = {
  delaysMs: readonly number[];
  stableAfterMs: number;
  report(message: string): void;
};

export const recoveredMessage = "The watchdog is running again.";

const neverRestart: RestartPolicy = { delaysMs: [], stableAfterMs: 0, report() {} };
const messageHandlers: ((message: string) => void)[] = [];

export const sharedWatchdog = createWatchdog(startWatchdogProcess, {
  delaysMs: [100, 1000, 5000, 30_000],
  stableAfterMs: 10_000,
  report: (message) => messageHandlers.forEach((handler) => handler(message)),
});

export function onWatchdogMessage(handler: (message: string) => void): void {
  messageHandlers.push(handler);
}

export function failingMessage(reason: string): string {
  return (
    `The watchdog keeps failing (${reason}), so running commands would be left behind if urakle were force-killed. ` +
    "urakle keeps trying to restart it; stopping urakle normally still stops them."
  );
}

export function createWatchdog(
  startProcess: () => ChildProcess = startWatchdogProcess,
  restarts: RestartPolicy = neverRestart,
): Watchdog {
  const watchedPids = new Set<number>();
  const exitedLeaders = new Set<number>();
  let current: ChildProcess | undefined;
  let restartTimer: NodeJS.Timeout | undefined;
  let failures = 0;
  let reported = false;

  return {
    async watch(leaderPid) {
      watchedPids.add(leaderPid);
      cancelRestart();
      const running = current;
      if (running === undefined) return sendWatchedLeaders((current = start()));
      try {
        await sendWatchedLeaders(running);
      } catch (error) {
        if (running.pid === undefined) throw error;
        cancelRestart();
        current ??= start();
        await sendWatchedLeaders(current);
      }
    },
    leaderExited(leaderPid) {
      if (watchedPids.has(leaderPid)) exitedLeaders.add(leaderPid);
    },
    unwatch(leaderPid) {
      exitedLeaders.delete(leaderPid);
      if (!watchedPids.delete(leaderPid)) return;
      if (watchedPids.size === 0) stopRestarting();
      if (current) sendWatchedLeaders(current).catch(ignoreLostWatchdog);
    },
  };

  function start(): ChildProcess {
    let started: ChildProcess;
    try {
      started = startProcess();
    } catch (error) {
      failed(describeError(error));
      throw error;
    }
    started.on("error", (error) => lose(started, describeError(error)));
    started.once("exit", (code, signal) => lose(started, code === null ? `${signal}` : `exit code ${code}`));
    started.stdin?.on("error", (error) => lose(started, describeError(error)));
    started.unref();
    if (started.stdin instanceof Socket) started.stdin.unref();
    if (failures > 0 || reported) setTimeout(markStable, restarts.stableAfterMs, started).unref();
    return started;
  }

  function restart(): void {
    restartTimer = undefined;
    if (current || watchedPids.size === 0) return;
    try {
      current = start();
    } catch {
      return;
    }
    sendWatchedLeaders(current).catch(ignoreLostWatchdog);
  }

  async function sendWatchedLeaders(receiver: ChildProcess): Promise<void> {
    if (receiver.pid === undefined) {
      const [spawnError] = await once(receiver, "error");
      throw spawnError;
    }
    const leaders: WatchedLeader[] = [...watchedPids].map((pid) => ({ pid, leaderExited: exitedLeaders.has(pid) }));
    try {
      await writeLine(receiver, JSON.stringify(leaders));
    } catch (error) {
      lose(receiver, describeError(error));
      throw error;
    }
  }

  function lose(lost: ChildProcess, reason: string): void {
    if (current !== lost) return;
    current = undefined;
    lost.kill("SIGKILL");
    failed(reason);
  }

  function failed(reason: string): void {
    cancelRestart();
    const { delaysMs } = restarts;
    if (watchedPids.size === 0 || delaysMs.length === 0) return stopRestarting();
    failures++;
    if (failures === delaysMs.length && !reported) {
      reported = true;
      restarts.report(failingMessage(reason));
    }
    restartTimer = setTimeout(restart, delaysMs[Math.min(failures, delaysMs.length) - 1]).unref();
  }

  function markStable(started: ChildProcess): void {
    if (current !== started) return;
    failures = 0;
    if (!reported) return;
    reported = false;
    restarts.report(recoveredMessage);
  }

  function cancelRestart(): void {
    clearTimeout(restartTimer);
    restartTimer = undefined;
  }

  function stopRestarting(): void {
    cancelRestart();
    failures = 0;
  }
}

function writeLine({ stdin }: ChildProcess, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!stdin) return reject(new Error("no input pipe"));
    stdin.write(`${line}\n`, (error) => (error ? reject(error) : resolve()));
  });
}

function describeError(error: unknown): string {
  const { code, message } = error as NodeJS.ErrnoException;
  return code ?? message;
}

function ignoreLostWatchdog() {}

function startWatchdogProcess(): ChildProcess {
  const entryPath = fileURLToPath(watchdogEntry);
  return spawn(process.execPath, [entryPath], {
    cwd: parse(entryPath).root,
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
  });
}
