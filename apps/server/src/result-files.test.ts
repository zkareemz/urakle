import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createResultFiles } from "./result-files.ts";

const kept = "00000000-0000-4000-8000-000000000001";
const deleted = "00000000-0000-4000-8000-000000000002";
let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-results-"));
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

test("results of chats that no longer exist are removed, and nothing else", () => {
  const files = createResultFiles(folder);
  const paths = [files.save(kept, "a", "Kept"), files.save(deleted, "a", "Old")];
  mkdirSync(join(folder, "notes"));
  files.removeUnused([kept]);
  assert.deepEqual(paths.map((path) => existsSync(path)), [true, false]);
  assert.equal(readFileSync(paths[0]!, "utf8"), "Kept");
  assert.ok(existsSync(join(folder, "notes")));
});

test("only the folder of a chat can be removed, and a missing folder is no problem", () => {
  const files = createResultFiles(join(folder, "results"));
  files.removeUnused([]);
  const path = files.save(kept, "a", "Kept");
  for (const name of ["", ".", "..", deleted]) files.remove(name);
  assert.ok(existsSync(path));
  files.remove(kept);
  assert.ok(!existsSync(path));
});
