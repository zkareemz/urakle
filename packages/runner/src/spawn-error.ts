import { statSync } from "node:fs";

export function workingFolderError(folder: string): string | undefined {
  return isFolder(folder) ? undefined : `Working folder not found or not a folder: ${folder}`;
}

export function describeSpawnError(error: unknown, command: string): string {
  const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
  switch (code) {
    case "ENOENT":
      return `Command not found: ${command}`;
    case "EACCES":
      return `No permission to run the command or open its working folder: ${command}`;
    case "E2BIG":
    case "ENAMETOOLONG":
      return `Arguments and environment are too long to start the command: ${command}`;
    case "ERR_INVALID_ARG_VALUE":
    case "ERR_INVALID_ARG_TYPE":
      return "Could not start the command: its path, arguments or environment contain an invalid value";
    default:
      return `Could not start the command (${code}): ${command}`;
  }
}

export function describeWatchdogError(error: unknown): string {
  const { code, message } = error as NodeJS.ErrnoException;
  return `The command was stopped: urakle could not start the watchdog that would end it after a crash (${code ?? message})`;
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
