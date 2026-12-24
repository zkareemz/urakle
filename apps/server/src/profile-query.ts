import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ProfileQuery } from "@urakle/adapters";
import { run, type RunExit } from "@urakle/runner";
import { maskSecrets } from "./mask-secrets.ts";
import { protectedFolderProblem } from "./working-folder.ts";

const defaultTimeoutMs = 15_000;
const maxDetailLength = 200;

export const unreadableAnswer = "its answer could not be read";

export type QueryProblem = { reason: string; detail?: string };

export type QueryOutcome<Result> = { result: Result; problem?: undefined } | { result?: undefined; problem: QueryProblem };

export type QueryOptions = { protectedFolders: string[]; workingFolder?: string; timeoutMs?: number };

export async function runProfileQuery<Result extends object>(
  query: ProfileQuery<Result>,
  { protectedFolders, workingFolder, timeoutMs = defaultTimeoutMs }: QueryOptions,
): Promise<QueryOutcome<Result> | undefined> {
  let temporaryFolder: string | undefined;
  try {
    const cwd = workingFolder ?? (temporaryFolder = mkdtempSync(join(tmpdir(), "urakle-query-")));
    const reason = protectedFolderProblem(cwd, protectedFolders);
    return reason === undefined ? await runQuery(query, cwd, timeoutMs) : { problem: { reason } };
  } catch (error) {
    return { problem: { reason: error instanceof Error ? error.message : String(error) } };
  } finally {
    if (temporaryFolder !== undefined) rmSync(temporaryFolder, { force: true, recursive: true });
  }
}

async function runQuery<Result extends object>(
  query: ProfileQuery<Result>,
  cwd: string,
  timeoutMs: number,
): Promise<QueryOutcome<Result> | undefined> {
  const { command, args, env, initialInput } = query;
  const handle = run({ command, args, env, cwd, pipeStdin: initialInput !== undefined, maxLineLength: 1024 * 1024 });
  let stopReason: string | undefined;
  const stopBecause = (reason: string) => {
    stopReason ??= reason;
    void handle.stop();
  };
  const timer = setTimeout(() => stopBecause(`it did not finish within ${timeoutMs / 1000} seconds`), timeoutMs);
  let result: Result | undefined;
  const acceptLater = (answer: Result) => {
    result ??= answer;
    handle.endInput();
  };
  const endWithoutAnswer = () => handle.endInput();
  handle.onLine((line) => {
    if (result) return;
    try {
      const response = query.read(line);
      if (!response) return;
      if (response instanceof Promise) return void response.then(acceptLater, endWithoutAnswer);
      if ("input" in response) return handle.writeInput(response.input + "\n");
      result = response;
      handle.endInput();
    } catch {
      stopBecause(unreadableAnswer);
    }
  });
  if (initialInput !== undefined) handle.writeInput(initialInput + "\n");
  const exit = await new Promise<RunExit>((resolve) => handle.onExit(resolve));
  clearTimeout(timer);
  if (stopReason === undefined && exit.stoppedByUser) return undefined;
  const reason = stopReason ?? exitProblem(exit)?.replaceAll(command, basename(command));
  if (reason !== undefined) {
    const isOwnFailure = stopReason === undefined && exit.code !== null;
    const answer = isOwnFailure ? query.readFailure?.(exit.stderrTail) : undefined;
    return answer ? { result: answer } : { problem: { reason, detail: detailOf(exit, env) } };
  }
  const answer = result ?? query.finish?.();
  return answer ? { result: answer } : { problem: { reason: unreadableAnswer, detail: detailOf(exit, env) } };
}

function exitProblem({ code, signal, spawnError }: RunExit): string | undefined {
  if (spawnError !== null) return spawnError;
  if (signal !== null) return `it was ended by signal ${signal}`;
  return code === 0 ? undefined : `it ended with exit code ${code}`;
}

function detailOf({ stderrTail }: RunExit, env: Record<string, string>): string | undefined {
  const masked = maskSecrets(stderrTail, { ...process.env, ...env });
  const line = stripVTControlCharacters(masked).replace(/\s+/g, " ").trim();
  if (line === "") return undefined;
  return line.length <= maxDetailLength ? line : `${line.slice(0, maxDetailLength).replace(/[\uD800-\uDBFF]$/, "")}…`;
}
