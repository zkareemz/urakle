import { homedir } from "node:os";
import { posix, win32, type PlatformPath } from "node:path";

export type System = {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  homeFolder: string | undefined;
};

export function currentSystem(): System {
  return { platform: process.platform, env: process.env, homeFolder: findHomeFolder() };
}

export function pathStyle(system: System): PlatformPath {
  return system.platform === "win32" ? win32 : posix;
}

export function requireHomeFolder(system: System, createError: (problem: string) => Error): string {
  const { homeFolder } = system;
  if (homeFolder && pathStyle(system).isAbsolute(homeFolder)) return homeFolder;
  const variable = system.platform === "win32" ? "USERPROFILE" : "HOME";
  throw createError(`the home folder (${variable}) is missing or not an absolute path`);
}

function findHomeFolder(): string | undefined {
  try {
    return homedir();
  } catch {
    return undefined;
  }
}
