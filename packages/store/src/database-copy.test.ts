import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { DatabaseDamagedError, openSqliteStore } from "./index.ts";
import { migrate, migrations, schemaVersion } from "./migrations.ts";

const pageSize = 4096;
const releasedSchemas = { "0.1.0": 1, "0.2.0": 2, "0.3.0": 2, "0.4.0": 4 };
const olderSchemas = migrations.map((_, index) => index + 1).slice(0, -1);

let folder: string;
let dbPath: string;
let copyPath: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-copy-"));
  dbPath = join(folder, "urakle.sqlite");
  copyPath = `${dbPath}.backup`;
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function createDatabase(version: number): void {
  const db = new DatabaseSync(dbPath);
  migrate(db, migrations.slice(0, version));
  db.exec(`
    INSERT INTO chats (id, title, profile_id, working_folder, status, created_at)
      VALUES ('old', 'Old chat', 'p', '/work', 'idle', 1);
    INSERT INTO events VALUES ('old', 1, 0, 'user', '{"type":"user","prompt":"hi"}');
    INSERT INTO events VALUES ('old', 2, 0, 'turn-end', '{"type":"turn-end","reason":"completed","exitCode":0}');
  `);
  db.close();
}

function inspect(path: string): { version: number; titles: unknown[]; eventCount: unknown } {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      version: schemaVersion(db),
      titles: db.prepare("SELECT title FROM chats").all().map(({ title }) => title),
      eventCount: db.prepare("SELECT COUNT(*) AS count FROM events").get()?.["count"],
    };
  } finally {
    db.close();
  }
}

function openInOtherProcess(): string {
  const script = `import { DatabaseSync } from "node:sqlite";
try {
  new DatabaseSync(${JSON.stringify(dbPath)}).exec("BEGIN EXCLUSIVE");
  console.log("opened");
} catch (error) {
  console.log(error.message);
}`;
  return spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" }).stdout.trim();
}

for (const [release, version] of Object.entries(releasedSchemas)) {
  test(`a database from ${release} opens with its chats, and is copied first if its schema changes`, () => {
    createDatabase(version);
    const store = openSqliteStore(dbPath);
    assert.deepEqual(store.listChats().map(({ title }) => title), ["Old chat"]);
    assert.equal(store.listEventPage("old", 0, { maxEvents: 10, maxBytes: 10_000 }).events.length, 2);
    store.close();
    assert.equal(inspect(dbPath).version, migrations.length);
    assert.equal(existsSync(copyPath), version < migrations.length);
  });
}

test("the copy has the old schema and everything in it, and is the only file added", () => {
  for (const version of olderSchemas) {
    rmSync(dbPath, { force: true });
    createDatabase(version);
    openSqliteStore(dbPath).close();
    assert.deepEqual(inspect(copyPath), { version, titles: ["Old chat"], eventCount: 2 });
    assert.deepEqual(readdirSync(folder).sort(), [basename(dbPath), basename(copyPath)]);
  }
});

test("the copy is readable only by the user", { skip: process.platform === "win32" && "Windows has no POSIX file modes" }, () => {
  createDatabase(1);
  openSqliteStore(dbPath).close();
  assert.equal(statSync(copyPath).mode & 0o777, 0o600);
});

test("a new or current database is not copied, and an earlier copy stays", () => {
  openSqliteStore(dbPath).close();
  openSqliteStore(dbPath).close();
  assert.deepEqual(readdirSync(folder), [basename(dbPath)]);
  writeFileSync(copyPath, "earlier copy");
  openSqliteStore(dbPath).close();
  assert.equal(readFileSync(copyPath, "utf8"), "earlier copy");
});

test("an upgrade replaces an earlier copy and an unfinished one", () => {
  createDatabase(1);
  writeFileSync(copyPath, "earlier copy");
  writeFileSync(`${copyPath}.new`, "unfinished copy");
  openSqliteStore(dbPath).close();
  assert.equal(inspect(copyPath).version, 1);
  assert.equal(existsSync(`${copyPath}.new`), false);
});

test("no other process can open the database while it is open after an upgrade", () => {
  createDatabase(1);
  const store = openSqliteStore(dbPath);
  try {
    assert.equal(openInOtherProcess(), "database is locked");
  } finally {
    store.close();
  }
  assert.equal(openInOtherProcess(), "opened");
});

test("a database that cannot be copied is not upgraded, and the earlier copy stays", () => {
  createDatabase(1);
  writeFileSync(copyPath, "earlier copy");
  mkdirSync(`${copyPath}.new`);
  assert.throws(() => openSqliteStore(dbPath), /was not upgraded, because it could not be copied first: .+ Nothing was changed\.$/);
  assert.equal(inspect(dbPath).version, 1);
  assert.equal(readFileSync(copyPath, "utf8"), "earlier copy");
});

test("a damaged database is reported with its copy, if there is one, and left as it is", () => {
  const damages: Record<string, () => void> = {
    "not a database": () => writeFileSync(dbPath, "not a database ".repeat(1000)),
    "damaged pages, current schema": () => damagePages(migrations.length),
    "damaged pages, older schema": () => damagePages(1),
  };
  for (const [name, damage] of Object.entries(damages)) {
    for (const copy of [undefined, copyPath]) {
      rmSync(dbPath, { force: true });
      rmSync(copyPath, { force: true });
      damage();
      if (copy !== undefined) writeFileSync(copy, "earlier copy");
      const before = readFileSync(dbPath);
      assert.throws(
        () => openSqliteStore(dbPath),
        (error) => error instanceof DatabaseDamagedError && error.copyPath === copy && error.message.includes(dbPath),
        name,
      );
      assert.ok(readFileSync(dbPath).equals(before), `${name}: the file changed`);
      assert.deepEqual(readdirSync(folder).length, copy === undefined ? 1 : 2, name);
    }
  }
});

function damagePages(version: number): void {
  createDatabase(version);
  const bytes = readFileSync(dbPath);
  writeFileSync(dbPath, bytes.fill(0xff, pageSize));
}
