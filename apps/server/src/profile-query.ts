import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProfileQuery } from "@urakle/adapters";
import { run, type RunExit } from "@urakle/runner";
import { protectedFolderProblem } from "./working-folder.ts";

const timeoutMs = 15_000;

export async function runProfileQuery<Result extends object>(
  query: ProfileQuery<Result>,
  protectedFolders: string[],
  workingFolder?: string,
) {
  if (workingFolder !== undefined) {
    if (protectedFolderProblem(workingFolder, protectedFolders)) return;
    return await runQuery(query, workingFolder);
  }
  const cwd = mkdtempSync(join(tmpdir(), "urakle-query-"));
  try {
    if (protectedFolderProblem(cwd, protectedFolders)) return;
    return await runQuery(query, cwd);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

async function runQuery<Result extends object>(query: ProfileQuery<Result>, cwd: string) {
  const { command, args, env, initialInput } = query;
  const handle = run({ command, args, env, cwd, pipeStdin: initialInput !== undefined, maxLineLength: 1024 * 1024 });
  const timer = setTimeout(() => void handle.stop(), timeoutMs);
  let result: Result | undefined;
  handle.onLine((line) => {
    if (result) return;
    try {
      const response = query.read(line);
      if (!response) return;
      if ("input" in response) return handle.writeInput(response.input + "\n");
      result = response;
      handle.endInput();
    } catch {
      void handle.stop();
    }
  });
  if (initialInput !== undefined) handle.writeInput(initialInput + "\n");
  const exit = await new Promise<RunExit>((resolve) => handle.onExit(resolve));
  clearTimeout(timer);
  if (exit.code === 0 && !exit.stoppedByUser) return result ?? query.finish?.();
}
