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
  `
  CREATE TABLE named_agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    profile_id TEXT NOT NULL,
    model TEXT,
    effort TEXT,
    description TEXT,
    instructions TEXT
  ) STRICT;
  ALTER TABLE chats ADD COLUMN parent_id TEXT REFERENCES chats (id) ON DELETE CASCADE;
  ALTER TABLE chats ADD COLUMN agent_name TEXT;
  ALTER TABLE chats ADD COLUMN note_hash TEXT;
  CREATE INDEX chats_by_parent ON chats (parent_id);
  `,
  `
  CREATE TABLE queued_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    held INTEGER NOT NULL CHECK (held IN (0, 1)),
    UNIQUE (chat_id, request_id)
  ) STRICT;
  `,
  `
  ALTER TABLE queued_messages ADD COLUMN images TEXT;
  `,
  `
  CREATE TABLE custom_profiles (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    agent TEXT NOT NULL,
    binary_path TEXT,
    config_folder TEXT
  ) STRICT;
  `,
];

export function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get();
  return Number(row?.["user_version"] ?? 0);
}

export function needsUpgrade(db: DatabaseSync): boolean {
  const version = schemaVersion(db);
  return version > 0 && version < migrations.length;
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
