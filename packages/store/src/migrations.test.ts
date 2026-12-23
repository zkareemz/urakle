import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { migrate, schemaVersion } from "./migrations.ts";

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
});

afterEach(() => {
  db.close();
});

function tableNames(): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(row["name"]));
}

const steps = ["CREATE TABLE first (id INTEGER) STRICT", "CREATE TABLE second (id INTEGER) STRICT"];

test("runs each migration once, in order", () => {
  migrate(db, steps);
  migrate(db, steps);
  assert.equal(schemaVersion(db), 2);
  assert.deepEqual(tableNames(), ["first", "second"]);
});

test("runs only the migrations added since the last run", () => {
  migrate(db, steps.slice(0, 1));
  assert.equal(schemaVersion(db), 1);
  migrate(db, steps);
  assert.equal(schemaVersion(db), 2);
  assert.deepEqual(tableNames(), ["first", "second"]);
});

test("a failing migration leaves the schema at the last good version", () => {
  assert.throws(() => migrate(db, [steps[0] ?? "", "CREATE TABLE broken ("]));
  assert.equal(schemaVersion(db), 1);
  assert.deepEqual(tableNames(), ["first"]);
});

test("the default migrations create the tables", () => {
  migrate(db);
  assert.deepEqual(tableNames(), ["chats", "custom_profiles", "events", "named_agents", "queued_messages"]);
});
