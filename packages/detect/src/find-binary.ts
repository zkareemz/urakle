import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { posix } from "node:path";
import type { System } from "./system.ts";

export async function findOnPath(binaryName: string, { platform, env }: System): Promise<string | undefined> {
  if (!isPathSearchSupported(platform)) return undefined;
  const folders = (env.PATH ?? "").split(posix.delimiter).filter((folder) => posix.isAbsolute(folder));
  for (const folder of folders) {
    const candidate = posix.join(folder, binaryName);
    if (await isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

export async function isExecutableFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

function isPathSearchSupported(platform: NodeJS.Platform): boolean {
  return platform !== "win32";
}
