import assert from "node:assert/strict";
import { test } from "node:test";
import type { FolderEntry } from "@urakle/protocol";
import { fileToken, insertEntry, matchingEntries } from "./file-menu.ts";
import { chipMark as chip, type Draft } from "./message-draft.ts";

const file = (name: string): FolderEntry => ({ name, kind: "file" });
const folder = (name: string): FolderEntry => ({ name, kind: "folder" });

test("a file token is an @ at the start or after whitespace, with the cursor inside it", () => {
  assert.deepEqual(fileToken("@", 1), { start: 0, end: 1, folder: "", filter: "" });
  assert.deepEqual(fileToken("see @src/ma now", 10), { start: 4, end: 11, folder: "src/", filter: "ma" });
  assert.deepEqual(fileToken("see @src/ma", 6), { start: 4, end: 11, folder: "src/", filter: "ma" });
  assert.deepEqual(fileToken("line\n@../../x/", 14), { start: 5, end: 14, folder: "../../x/", filter: "" });
  assert.deepEqual(fileToken("@..", 3), { start: 0, end: 3, folder: "", filter: ".." });
  assert.equal(fileToken("@src", 0), undefined);
  assert.equal(fileToken("@src more", 6), undefined);
  assert.equal(fileToken("mail a@b.com", 9), undefined);
  assert.equal(fileToken("", 0), undefined);
  assert.equal(fileToken("no token", 3), undefined);
  assert.deepEqual(fileToken(`${chip}@a${chip}`, 3), { start: 1, end: 3, folder: "", filter: "a" });
});

test("a quoted file token may hold spaces and ends at its closing quote, a newline, a chip or the cursor", () => {
  assert.deepEqual(fileToken('see @"my docs/re', 16), { start: 4, end: 16, folder: "my docs/", filter: "re", quoted: true });
  assert.deepEqual(fileToken('@"my docs/re" next', 7), { start: 0, end: 13, folder: "my docs/", filter: "re", quoted: true });
  assert.deepEqual(fileToken('@"my docs/re more', 11), { start: 0, end: 11, folder: "my docs/", filter: "r", quoted: true });
  assert.deepEqual(fileToken('@"', 2), { start: 0, end: 2, folder: "", filter: "", quoted: true });
  assert.deepEqual(fileToken(`@"a b\n@"c d/`, 12), { start: 6, end: 12, folder: "c d/", filter: "", quoted: true });
  assert.equal(fileToken('@"a b" next', 6), undefined);
  assert.equal(fileToken('@"a b" next', 11), undefined);
  assert.equal(fileToken('x@"a b', 6), undefined);
  assert.equal(fileToken(`@"a${chip}b`, 5), undefined);
});

test("matching hides dot entries unless the filter starts with a dot, and keeps the starts-with order", () => {
  const entries = [folder("src"), folder(".git"), file(".env"), file("README.md"), file("main.ts"), file("domain.ts")];
  assert.deepEqual(matchingEntries(entries, "").map(({ name }) => name), ["src", "README.md", "main.ts", "domain.ts"]);
  assert.deepEqual(matchingEntries(entries, "MAIN").map(({ name }) => name), ["main.ts", "domain.ts"]);
  assert.deepEqual(matchingEntries(entries, ".").map(({ name }) => name), [".git", ".env", "README.md", "main.ts", "domain.ts"]);
  assert.deepEqual(matchingEntries(entries, ".e").map(({ name }) => name), [".env"]);
});

test("picking a folder opens it as text, picking a file turns the mention into a chip followed by a space", () => {
  const token = { start: 6, end: 11, folder: "s/", filter: "c" };
  const draft = (text: string, files: string[] = ["one"]): Draft => ({
    text, chips: files.map((value) => ({ kind: "file", value })),
  });
  assert.deepEqual(insertEntry(draft(`${chip} see @s/c`), { ...token, end: 10 }, folder("components")), {
    draft: draft(`${chip} see @s/components/`), cursor: 20,
  });
  assert.deepEqual(insertEntry(draft(`${chip} see @s/ca next ${chip}`, ["one", "two"]), token, file("a b.ts")), {
    draft: draft(`${chip} see ${chip} next ${chip}`, ["one", "s/a b.ts", "two"]), cursor: 8,
  });
  assert.deepEqual(insertEntry(draft(`${chip} see @s/ca`), token, file("a.ts")), {
    draft: draft(`${chip} see ${chip} `, ["one", "s/a.ts"]), cursor: 8,
  });
  assert.deepEqual(insertEntry(draft(`${chip} see @s/c`), { ...token, end: 10 }, folder("my docs")), {
    draft: draft(`${chip} see @"s/my docs/`), cursor: 18,
  });
  const quotedText = `${chip} see @"my docs/" ok`;
  const quoted = fileToken(quotedText, 16)!;
  assert.deepEqual(quoted, { start: 6, end: 17, folder: "my docs/", filter: "", quoted: true });
  assert.deepEqual(insertEntry(draft(quotedText), quoted, folder("src")), {
    draft: draft(`${chip} see @"my docs/src/ ok`), cursor: 20,
  });
  assert.deepEqual(insertEntry(draft(quotedText), quoted, file("a b.md")), {
    draft: draft(`${chip} see ${chip} ok`, ["one", "my docs/a b.md"]), cursor: 8,
  });
  assert.deepEqual(insertEntry(draft(`${chip} see @s/ca\nnext`), token, file("a.ts")), {
    draft: draft(`${chip} see ${chip} \nnext`, ["one", "s/a.ts"]), cursor: 8,
  });
});
