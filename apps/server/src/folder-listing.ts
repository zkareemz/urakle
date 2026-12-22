import { readdir, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { appName } from "@urakle/config";
import type { FolderEntry } from "@urakle/protocol";
import { protectedFolderProblem } from "./working-folder.ts";

export type FolderListing = { entries: FolderEntry[]; truncated?: true; unavailable?: string };

export const maxFolderEntries = 1000;

const problems: Record<string, string> = {
  ENOENT: "This folder does not exist.",
  ENOTDIR: "This is not a folder.",
  EACCES: "This folder cannot be read.",
  EPERM: "This folder cannot be read.",
};

export async function listFolder(workingFolder: string, folder: string, protectedFolders: string[]): Promise<FolderListing> {
  if (isAbsolute(folder) || folder.includes("\0")) return unavailable("Use a path relative to the working folder.");
  const target = resolve(workingFolder, folder);
  if (protectedFolderProblem(target, protectedFolders)) return unavailable(`This folder belongs to ${appName} and is not listed.`);
  let found: Dirent[];
  try {
    found = await readdir(target, { withFileTypes: true });
  } catch (error) {
    return unavailable(problems[errorCode(error)] ?? "This folder cannot be listed.");
  }
  const entries = await Promise.all(found.map((entry) => folderEntry(target, entry)));
  entries.sort(byKindThenName);
  return entries.length > maxFolderEntries
    ? { entries: entries.slice(0, maxFolderEntries), truncated: true }
    : { entries };
}

async function folderEntry(parent: string, entry: Dirent): Promise<FolderEntry> {
  const isFolder = entry.isDirectory() || (entry.isSymbolicLink() && (await pointsToFolder(join(parent, entry.name))));
  return { name: entry.name, kind: isFolder ? "folder" : "file" };
}

async function pointsToFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function byKindThenName(a: FolderEntry, b: FolderEntry): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || (a.name < b.name ? -1 : 1);
}

function unavailable(reason: string): FolderListing {
  return { entries: [], unavailable: reason };
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "";
}
