import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./transaction.ts";

export const migrations: readonly string[] = [
  `
  CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    working_folder TEXT NOT NULL,
    session_id TEXT,
    status TEXT NOT NULL CHECK (status IN ('idle', 'running')),
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE events (
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    timestamp INTEGER NOT NULL,
    type TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (chat_id, seq)
  ) STRICT;
  `,
  `
  ALTER TABLE chats ADD COLUMN model TEXT;
  ALTER TABLE chats ADD COLUMN effort TEXT;
  `,
];

export function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get();
  return Number(row?.["user_version"] ?? 0);
}

export function migrate(db: DatabaseSync, steps: readonly string[] = migrations): void {
  const version = schemaVersion(db);
  if (version > steps.length) {
    throw new Error(
      `The database schema version ${version} is newer than this version of urakle supports (${steps.length})`,
    );
  }
  steps.slice(version).forEach((sql, index) => {
    inTransaction(db, () => {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version + index + 1}`);
    });
  });
}
