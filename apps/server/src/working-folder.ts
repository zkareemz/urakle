import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { appName } from "@urakle/config";

export function newWorkingFolderProblem(folder: string, protectedFolders: string[]): string | undefined {
  if (!isAbsolute(folder)) return `The working folder must be an absolute path: ${folder}`;
  if (!isFolder(folder)) return `The working folder does not exist or is not a folder: ${folder}`;
  return protectedFolderProblem(folder, protectedFolders);
}

export function protectedFolderProblem(folder: string, protectedFolders: string[]): string | undefined {
  const target = realOrResolved(folder);
  const isProtected = protectedFolders.some((protectedFolder) => isSameOrInside(target, realOrResolved(protectedFolder)));
  return isProtected
    ? `The working folder cannot be ${appName}'s own folder or its app-data folder, or a folder inside them: ${folder}`
    : undefined;
}

function isSameOrInside(folder: string, parent: string): boolean {
  const path = relative(parent, folder);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function realOrResolved(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return resolve(folder);
  }
}

function isFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}
