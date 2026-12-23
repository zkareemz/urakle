import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { maxAgentImageBytes } from "./images.ts";
import { isInProtectedFolder } from "./working-folder.ts";

export type ImageFiles = {
  read(paths: string[], changedSince?: number): Promise<Buffer[]>;
  readNewIn(folder: string, changedSince: number): Promise<Buffer[]>;
};

type FoundFile = { path: string; changedAt: number };

const maxNewFiles = 10;

export function createImageFiles(protectedFolders: string[]): ImageFiles {
  return {
    async read(paths, changedSince = 0) {
      for (const path of paths) {
        const file = await find(path);
        if (file !== undefined) return file.changedAt >= changedSince ? [await readFile(file.path)] : [];
      }
      return [];
    },
    async readNewIn(folder, changedSince) {
      const names = await readdir(folder);
      const files = await Promise.all(names.map((name) => find(join(folder, name))));
      const newest = files
        .flatMap((file) => (file !== undefined && file.changedAt >= changedSince ? [file] : []))
        .sort((first, second) => first.changedAt - second.changedAt)
        .slice(-maxNewFiles);
      const contents: Buffer[] = [];
      for (const { path } of newest) contents.push(await readFile(path));
      return contents;
    },
  };

  async function find(path: string): Promise<FoundFile | undefined> {
    try {
      const realPath = await realpath(path);
      const stats = await stat(realPath);
      if (!stats.isFile() || stats.size > maxAgentImageBytes) return undefined;
      if (isInProtectedFolder(realPath, protectedFolders)) return undefined;
      return { path: realPath, changedAt: Math.max(stats.mtimeMs, stats.ctimeMs, stats.birthtimeMs) };
    } catch {
      return undefined;
    }
  }
}
