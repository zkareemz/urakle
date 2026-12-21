import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { currentSystem, type System } from "./system.ts";

const defaultWindowsPathext = ".COM;.EXE;.BAT;.CMD";

export type ExecutableCheck = (candidate: string, system: System) => Promise<boolean>;

export async function findOnPath(
  binaryName: string,
  system: System,
  checkExecutable: ExecutableCheck = isExecutableFile,
  cancelled?: AbortSignal,
): Promise<string | undefined> {
  if (system.platform === "win32") return findOnWindowsPath(binaryName, system, checkExecutable, cancelled);
  const folders = (system.env.PATH ?? "").split(posix.delimiter).filter((folder) => posix.isAbsolute(folder));
  for (const folder of folders) {
    const candidate = folder.endsWith(posix.sep) ? `${folder}${binaryName}` : `${folder}${posix.sep}${binaryName}`;
    cancelled?.throwIfAborted();
    if (await checkExecutable(candidate, system)) return candidate;
  }
  return undefined;
}

export async function isExecutableFile(path: string, system: System = currentSystem()): Promise<boolean> {
  if (system.platform === "win32") {
    const extension = win32.extname(path).toLowerCase();
    if (!extension || !windowsExtensions(system.env).includes(extension)) return false;
    try {
      return (await stat(path)).isFile();
    } catch {
      return false;
    }
  }
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function findOnWindowsPath(
  binaryName: string,
  system: System,
  checkExecutable: ExecutableCheck,
  cancelled: AbortSignal | undefined,
): Promise<string | undefined> {
  const rawPath = readWindowsEnv(system.env, "PATH") ?? "";
  const folders = rawPath
    .split(win32.delimiter)
    .map(stripSurroundingQuotes)
    .filter(isWindowsAbsolute);
  const extensions = candidateExtensions(binaryName, system.env);
  for (const folder of folders) {
    for (const extension of extensions) {
      const candidate = win32.join(folder, `${binaryName}${extension}`);
      cancelled?.throwIfAborted();
      if (await checkExecutable(candidate, system)) return candidate;
    }
  }
  return undefined;
}

function candidateExtensions(binaryName: string, env: System["env"]): string[] {
  const extensions = windowsExtensions(env);
  return win32.extname(binaryName) ? ["", ...extensions] : extensions;
}

function windowsExtensions(env: System["env"]): string[] {
  const raw = readWindowsEnv(env, "PATHEXT") || defaultWindowsPathext;
  const parsed = raw
    .split(win32.delimiter)
    .map((ext) => ext.trim().toLowerCase())
    .filter((ext) => ext.startsWith(".") && ext.length > 1);
  return parsed.length > 0 ? [...new Set(parsed)] : [".com", ".exe", ".bat", ".cmd"];
}

function readWindowsEnv(env: System["env"], name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const target = name.toUpperCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === target) return value;
  }
  return undefined;
}

function stripSurroundingQuotes(entry: string): string {
  const trimmed = entry.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed;
}

function isWindowsAbsolute(folder: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+)/.test(folder);
}
