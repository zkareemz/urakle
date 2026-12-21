import { statSync } from "node:fs";
import { dirname } from "node:path";

const groupOrOthersReadWrite = 0o066;

export function accessWarnings(dbPath: string): string[] {
  const userId = process.getuid?.();
  if (userId === undefined) return [];
  const locations = [
    { kind: "folder", path: dirname(dbPath) },
    { kind: "database", path: dbPath },
  ];
  return locations
    .filter(({ path }) => isOpenToOthers(path, userId))
    .map(
      ({ kind, path }) =>
        `The ${kind} ${path}, which holds the chat history, can be read or changed by other users. To make it private, run: chmod go-rwx ${shellQuoted(path)}`,
    );
}

function isOpenToOthers(path: string, userId: number): boolean {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats !== undefined && stats.uid === userId && (stats.mode & groupOrOthersReadWrite) !== 0;
}

function shellQuoted(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`;
}
