import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ResultFiles = {
  save(chatId: string, taskId: string, text: string): string;
  remove(chatId: string): void;
  removeUnused(chatIds: string[]): void;
};

const chatFolderName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const privateFolderMode = 0o700;
const privateFileMode = 0o600;

export function createResultFiles(folder: string): ResultFiles {
  return {
    save(chatId, taskId, text) {
      const chatFolder = join(folder, chatId);
      const path = join(chatFolder, `${taskId}.md`);
      mkdirSync(chatFolder, { recursive: true, mode: privateFolderMode });
      writeFileSync(path, text, { mode: privateFileMode });
      return path;
    },
    remove,
    removeUnused(chatIds) {
      if (!existsSync(folder)) return;
      const used = new Set(chatIds);
      for (const name of readdirSync(folder)) if (!used.has(name)) remove(name);
    },
  };

  function remove(chatId: string) {
    if (!chatFolderName.test(chatId)) return;
    try {
      rmSync(join(folder, chatId), { recursive: true, force: true });
    } catch {
      return;
    }
  }
}
