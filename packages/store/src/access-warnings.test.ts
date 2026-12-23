import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { accessWarnings } from "./index.ts";

const posixModes = { skip: process.platform === "win32" ? "Windows has no POSIX file modes" : false };

let folder: string;
let dataFolder: string;
let dbPath: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-access-"));
  dataFolder = join(folder, "data");
  dbPath = join(dataFolder, "urakle.sqlite");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function createLocation(folderMode: number, dbMode: number): void {
  mkdirSync(dataFolder, { mode: folderMode });
  chmodSync(dataFolder, folderMode);
  writeFileSync(dbPath, "", { mode: dbMode });
  chmodSync(dbPath, dbMode);
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

function folderWarning(path: string): string {
  return `The folder ${path}, which holds the chat history, can be read or changed by other users. To make it private, run: chmod go-rwx '${path}'`;
}

function databaseWarning(path: string): string {
  return `The database ${path}, which holds the chat history, can be read or changed by other users. To make it private, run: chmod go-rwx '${path}'`;
}

function withUserId<T>(getuid: typeof process.getuid, action: () => T): T {
  const previous = process.getuid;
  process.getuid = getuid;
  try {
    return action();
  } finally {
    process.getuid = previous;
  }
}

function messagesFor(path: string): string[] {
  return accessWarnings(path).map(({ message }) => message);
}

test("no warnings for a private folder and database", posixModes, () => {
  createLocation(0o700, 0o600);
  assert.deepEqual(messagesFor(dbPath), []);
});

test("no warnings before the folder and database exist", () => {
  assert.deepEqual(messagesFor(dbPath), []);
});

test("warns once about a folder that others can read or write, and leaves it as it is", posixModes, () => {
  for (const mode of [0o755, 0o750, 0o704, 0o720, 0o702]) {
    createLocation(mode, 0o600);
    assert.deepEqual(messagesFor(dbPath), [folderWarning(dataFolder)], mode.toString(8));
    assert.equal(modeOf(dataFolder), mode);
    rmSync(dataFolder, { recursive: true });
  }
});

test("no warning for a folder that others can only pass through", posixModes, () => {
  createLocation(0o711, 0o600);
  assert.deepEqual(messagesFor(dbPath), []);
});

test("warns once about a database that others can read or write, and leaves it as it is", posixModes, () => {
  for (const mode of [0o644, 0o640, 0o604, 0o620, 0o602]) {
    createLocation(0o700, mode);
    assert.deepEqual(messagesFor(dbPath), [databaseWarning(dbPath)], mode.toString(8));
    assert.equal(modeOf(dbPath), mode);
    rmSync(dataFolder, { recursive: true });
  }
});

test("warns about the folder first, then the database", posixModes, () => {
  createLocation(0o755, 0o644);
  assert.deepEqual(messagesFor(dbPath), [folderWarning(dataFolder), databaseWarning(dbPath)]);
});

test("checks the target of a linked folder and names the link", posixModes, () => {
  createLocation(0o700, 0o600);
  const linked = join(folder, "linked");
  symlinkSync(dataFolder, linked);
  const linkedDb = join(linked, "urakle.sqlite");
  assert.deepEqual(messagesFor(linkedDb), []);

  chmodSync(dataFolder, 0o755);
  assert.deepEqual(messagesFor(linkedDb), [folderWarning(linked)]);
  assert.equal(modeOf(dataFolder), 0o755);
});

test("quotes the path in the command for the shell", posixModes, () => {
  dataFolder = join(folder, "it's here");
  dbPath = join(dataFolder, "urakle.sqlite");
  createLocation(0o755, 0o600);
  assert.deepEqual(messagesFor(dbPath), [
    `The folder ${dataFolder}, which holds the chat history, can be read or changed by other users. To make it private, run: chmod go-rwx '${folder}/it'\\''s here'`,
  ]);
  assert.deepEqual(accessWarnings(dbPath).map(({ quotedPath }) => quotedPath), [`'${folder}/it'\\''s here'`]);
});

test("no warnings about locations owned by another user", posixModes, () => {
  createLocation(0o755, 0o644);
  const owner = statSync(dbPath).uid;
  assert.deepEqual(
    withUserId(() => owner + 1, () => messagesFor(dbPath)),
    [],
  );
});

test("no warnings where the system has no POSIX owners, as on Windows", () => {
  createLocation(0o755, 0o644);
  assert.deepEqual(
    withUserId(undefined, () => messagesFor(dbPath)),
    [],
  );
});
