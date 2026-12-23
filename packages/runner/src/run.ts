import { spawn, type ChildProcess } from "node:child_process";
import { Socket } from "node:net";
import { StringDecoder } from "node:string_decoder";
import { setImmediate as nextLoopTurn } from "node:timers/promises";
import { childEnv } from "./child-env.ts";
import { describeCleanup } from "./describe-cleanup.ts";
import { createLineSplitter } from "./line-splitter.ts";
import { createOutputTail } from "./output-tail.ts";
import { createProcessTree, defaultStopTimeoutMs, type ProcessTree } from "./process-tree.ts";
import { describeSpawnError, describeWatchdogError, workingFolderError } from "./spawn-error.ts";
import { sharedWatchdog, type Watchdog } from "./watchdog.ts";
import { resolveSpawnTarget } from "./windows-command.ts";

const defaultOutputDrainMs = 1000;
const defaultStderrTailBytes = 16 * 1024;
const defaultMaxLineLength = 32 * 1024 * 1024;
const leftoverCheckIntervalMs = 1000;

export type RunOptions = {
  command: string;
  args: string[];
  cwd: string;
  pipeStdin?: boolean;
  env?: Record<string, string | undefined>;
  stopTimeoutMs?: number;
  outputDrainMs?: number;
  stderrTailBytes?: number;
  maxLineLength?: number;
};

export type RunExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stoppedByUser: boolean;
  spawnError: string | null;
  stderrTail: string;
};

export type RunHandle = {
  writeInput(text: string): void;
  endInput(): void;
  onLine(handler: (line: string) => void): void;
  onSkippedLine(handler: () => void): void;
  onStderr(handler: (text: string) => void): void;
  onExit(handler: (exit: RunExit) => void): void;
  stop(): Promise<string | null>;
  survivedStop(): boolean;
};

type RunningChild = { child: ChildProcess; pid: number; tree: ProcessTree };

const activeRuns = new Set<RunHandle>();

export async function stopAll(): Promise<string[]> {
  const attempted = new Set<RunHandle>();
  const problems: string[] = [];
  for (;;) {
    const handles = [...activeRuns].filter((handle) => !attempted.has(handle));
    if (handles.length === 0) return problems;
    for (const handle of handles) attempted.add(handle);
    const results = await Promise.all(handles.map((handle) => handle.stop()));
    problems.push(...results.filter((problem) => problem !== null));
  }
}

export function run(
  options: RunOptions,
  watchdog: Watchdog = sharedWatchdog,
  createTree: typeof createProcessTree = createProcessTree,
): RunHandle {
  const { stopTimeoutMs = defaultStopTimeoutMs, outputDrainMs = defaultOutputDrainMs } = options;
  const lineHandlers: ((line: string) => void)[] = [];
  const skippedLineHandlers: (() => void)[] = [];
  const stderrHandlers: ((text: string) => void)[] = [];
  const exitHandlers: ((exit: RunExit) => void)[] = [];
  const stdoutLines = createLineSplitter(options.maxLineLength ?? defaultMaxLineLength, {
    onLine: (line) => emit(lineHandlers, line),
    onSkippedLine: () => emit(skippedLineHandlers, undefined),
  });
  const stderrDecoder = new StringDecoder("utf8");
  const stderrTail = createOutputTail(options.stderrTailBytes ?? defaultStderrTailBytes);
  const stopRequest = createSignal();
  const exitReport = createSignal();

  let exit: RunExit | undefined;
  let stopping: Promise<string | null> | undefined;
  let termination: Promise<string | null> | undefined;
  let stopProblem: string | null = null;
  let failure: string | null = null;

  const handle: RunHandle = {
    writeInput: (text) => void running?.child.stdin?.write(text),
    endInput: () => void running?.child.stdin?.end(),
    onLine: (handler) => void lineHandlers.push(handler),
    onSkippedLine: (handler) => void skippedLineHandlers.push(handler),
    onStderr: (handler) => void stderrHandlers.push(handler),
    onExit(handler) {
      if (exit) queueMicrotask(handler.bind(undefined, exit));
      else exitHandlers.push(handler);
    },
    stop: () => (stopping ??= stop()),
    survivedStop: () => stopProblem !== null && running !== undefined && running.tree.exists(),
  };

  const running = startChild(options, reportSpawnError, createTree);
  if (running) {
    activeRuns.add(handle);
    void supervise(running);
    void protect(running);
  }
  return handle;

  async function stop(): Promise<string | null> {
    if (running) {
      termination = terminate(running.tree);
      stopRequest.fire();
      await termination;
    }
    await exitReport.fired;
    if (running?.tree.exists()) stopping = undefined;
    else forget();
    return stopProblem;
  }

  async function terminate(tree: ProcessTree): Promise<string | null> {
    stopProblem = describeCleanup(await tree.terminate(stopTimeoutMs), options.command);
    return stopProblem;
  }

  async function protect({ child, pid }: RunningChild) {
    try {
      await watchdog.watch(pid);
    } catch (error) {
      const exitedByItself = child.exitCode !== null || child.signalCode !== null;
      if (!exitedByItself) abort(describeWatchdogError(error));
    }
  }

  function abort(reason: string) {
    if (stopping || exit) return;
    failure = reason;
    void handle.stop();
  }

  async function supervise({ child, pid, tree }: RunningChild) {
    let code: number | null = null;
    let signal: NodeJS.Signals | null = null;
    const outputClosed = new Promise<void>((resolve) => child.once("close", () => resolve()));
    const exited = new Promise<void>((resolve) => {
      child.once("exit", (exitCode, exitSignal) => {
        code = exitCode;
        signal = exitSignal;
        tree.leaderExited();
        watchdog.leaderExited(pid);
        if (tree.exists()) void tree.rememberProcesses();
        resolve();
      });
    });
    child.on("error", (error) => abort(describeSpawnError(error, options.command)));
    child.stdout?.on("error", ignorePipeError).on("data", (chunk: Buffer) => {
      if (!exit) stdoutLines.push(chunk);
    });
    child.stderr?.on("error", ignorePipeError).on("data", (chunk: Buffer) => {
      if (exit) return;
      stderrTail.push(chunk);
      emitStderr(stderrDecoder.write(chunk));
    });

    const drained = exited.then(() => settledWithin(outputClosed, outputDrainMs));
    await Promise.race([drained, stopRequest.fired]);
    if (termination) {
      await termination;
      await settledWithin(outputClosed, outputDrainMs);
    }

    stdoutLines.flush();
    emitStderr(stderrDecoder.end());
    const stoppedByUser = termination !== undefined && failure === null;
    const problems = [failure, stopProblem].filter((problem) => problem !== null);
    report({ code, signal, stoppedByUser, spawnError: problems.join(". ") || null });
    letLeftoversRunOn(child);
    forgetOnceGone(tree);
  }

  function reportSpawnError(spawnError: string) {
    report({ code: null, signal: null, stoppedByUser: false, spawnError });
  }

  function report(result: Omit<RunExit, "stderrTail">) {
    exit = { ...result, stderrTail: stderrTail.text() };
    emit(exitHandlers, exit);
    exitReport.fire();
  }

  function emitStderr(text: string) {
    if (text) emit(stderrHandlers, text);
  }

  function forgetOnceGone(tree: ProcessTree) {
    if (tree.exists()) setTimeout(forgetOnceGone, leftoverCheckIntervalMs, tree).unref();
    else forget();
  }

  function forget() {
    activeRuns.delete(handle);
    if (running) watchdog.unwatch(running.pid);
  }
}

function startChild(
  { command, args, cwd, env, pipeStdin }: RunOptions,
  onSpawnError: (spawnError: string) => void,
  createTree: typeof createProcessTree,
): RunningChild | undefined {
  const knownProblem = workingFolderError(cwd);
  if (knownProblem) {
    queueMicrotask(() => onSpawnError(knownProblem));
    return undefined;
  }
  const mergedEnv = childEnv(process.env, env);
  const target = resolveSpawnTarget(command, args);
  if (target.problem !== undefined) {
    queueMicrotask(() => onSpawnError(target.problem));
    return undefined;
  }
  try {
    const child = spawn(target.command, target.args, {
      cwd,
      env: mergedEnv,
      stdio: [pipeStdin ? "pipe" : "ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    child.stdin?.on("error", ignorePipeError);
    if (child.pid !== undefined) return { child, pid: child.pid, tree: createTree(child.pid, { ownsLeader: true }) };
    child.once("error", (error) => onSpawnError(describeSpawnError(error, command)));
  } catch (error) {
    queueMicrotask(() => onSpawnError(describeSpawnError(error, command)));
  }
  return undefined;
}

function ignorePipeError() {}

function letLeftoversRunOn(child: ChildProcess) {
  child.unref();
  for (const stream of [child.stdout, child.stderr]) {
    if (stream instanceof Socket) stream.unref();
  }
}

async function settledWithin(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => resolve(nextLoopTurn()), timeoutMs).unref();
  });
  await Promise.race([promise, timeout]);
  clearTimeout(timer);
}

function createSignal(): { fired: Promise<void>; fire: () => void } {
  let fire = () => {};
  const fired = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { fired, fire };
}

function emit<T>(handlers: ((value: T) => void)[], value: T) {
  for (const handler of [...handlers]) {
    try {
      handler(value);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}
