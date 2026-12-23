import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

const privateFileMode = 0o600;

export function existingCopyOf(dbPath: string): string | undefined {
  const path = copyPathOf(dbPath);
  return existsSync(path) ? path : undefined;
}

export function replaceCopy(db: DatabaseSync, dbPath: string): void {
  const unfinished = `${copyPathOf(dbPath)}.new`;
  rmSync(unfinished, { force: true });
  try {
    writeFileSync(unfinished, "", { flag: "wx", mode: privateFileMode });
    db.prepare("VACUUM INTO ?").run(unfinished);
    writeOutToDisk(unfinished);
    renameSync(unfinished, copyPathOf(dbPath));
  } catch (error) {
    rmSync(unfinished, { force: true });
    throw error;
  }
}

function copyPathOf(dbPath: string): string {
  return `${dbPath}.backup`;
}

function writeOutToDisk(path: string): void {
  const file = openSync(path, "r+");
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}
