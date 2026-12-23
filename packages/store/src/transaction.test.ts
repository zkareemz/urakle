import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { inTransaction } from "./transaction.ts";

test("a full disk is reported as such, although SQLite has already undone the transaction", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE notes (text TEXT); PRAGMA max_page_count = 4;");
  const save = (text: string) => inTransaction(db, () => db.prepare("INSERT INTO notes VALUES (?)").run(text));
  assert.throws(() => save("x".repeat(100_000)), /database or disk is full/);
  save("short");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM notes").get()?.["count"], 1);
});

test("a failure in the work is rethrown and undone", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE notes (text TEXT)");
  assert.throws(() => inTransaction(db, () => {
    db.exec("INSERT INTO notes VALUES ('a')");
    throw new Error("sample failure");
  }), /sample failure/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM notes").get()?.["count"], 0);
});
