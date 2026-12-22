import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { listFolder, maxFolderEntries } from "./folder-listing.ts";

let root: string;
let workingFolder: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "urakle-folder-listing-")));
  workingFolder = join(root, "project");
  mkdirSync(join(workingFolder, "src", "components"), { recursive: true });
  mkdirSync(join(workingFolder, "Docs"));
  for (const name of ["b.ts", "A.md", ".env", "file10.txt", "file9.txt"]) writeFileSync(join(workingFolder, name), "");
  writeFileSync(join(workingFolder, "src", "index.ts"), "");
  writeFileSync(join(root, "sibling.txt"), "");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test("lists folders first, then files, by name ignoring case and with numbers in order", async () => {
  assert.deepEqual(await listFolder(workingFolder, "", []), {
    entries: [
      { name: "Docs", kind: "folder" },
      { name: "src", kind: "folder" },
      { name: ".env", kind: "file" },
      { name: "A.md", kind: "file" },
      { name: "b.ts", kind: "file" },
      { name: "file9.txt", kind: "file" },
      { name: "file10.txt", kind: "file" },
    ],
  });
});

test("lists folders below and above the working folder", async () => {
  assert.deepEqual((await listFolder(workingFolder, "src/", [])).entries, [
    { name: "components", kind: "folder" },
    { name: "index.ts", kind: "file" },
  ]);
  assert.deepEqual((await listFolder(workingFolder, "../", [])).entries, [
    { name: "project", kind: "folder" },
    { name: "sibling.txt", kind: "file" },
  ]);
  assert.deepEqual((await listFolder(workingFolder, "../project/src/components/", [])).entries, []);
});

test("a link to a folder counts as a folder, a broken link as a file", async () => {
  symlinkSync(join(workingFolder, "src"), join(workingFolder, "linked"), "dir");
  symlinkSync(join(workingFolder, "missing"), join(workingFolder, "broken"));
  const { entries } = await listFolder(workingFolder, "", []);
  assert.deepEqual(entries.find(({ name }) => name === "linked"), { name: "linked", kind: "folder" });
  assert.deepEqual(entries.find(({ name }) => name === "broken"), { name: "broken", kind: "file" });
});

test("missing folders, files, absolute paths and protected folders are not listed", async () => {
  assert.deepEqual(await listFolder(workingFolder, "missing/", []), { entries: [], unavailable: "This folder does not exist." });
  assert.deepEqual(await listFolder(workingFolder, "b.ts/", []), { entries: [], unavailable: "This is not a folder." });
  assert.match((await listFolder(workingFolder, root, [])).unavailable ?? "", /relative/);
  assert.match((await listFolder(workingFolder, "a\0b/", [])).unavailable ?? "", /relative/);
  const appData = join(root, "app-data");
  mkdirSync(appData);
  assert.match((await listFolder(workingFolder, "../app-data/", [appData])).unavailable ?? "", /is not listed/);
  assert.equal((await listFolder(workingFolder, "../", [appData])).unavailable, undefined);
});

test("long folders are cut at the limit and say so", async () => {
  const big = join(workingFolder, "big");
  mkdirSync(big);
  for (let i = 0; i <= maxFolderEntries; i++) writeFileSync(join(big, `f${i}`), "");
  const listing = await listFolder(workingFolder, "big", []);
  assert.equal(listing.entries.length, maxFolderEntries);
  assert.equal(listing.truncated, true);
});
