import assert from "node:assert/strict";
import { test } from "node:test";
import { chipMark as chip, draftFromPrompt, promptOf, replaceRange, sameDraft, sliceDraft } from "./message-draft.ts";

test("a chip is sent as @path, quoted only when the path has whitespace", () => {
  assert.equal(promptOf({ text: `read ${chip} and ${chip}`, files: ["src/a.ts", "docs/my notes.md"] }),
    'read @src/a.ts and @"docs/my notes.md"');
  assert.equal(promptOf({ text: "no chips", files: [] }), "no chips");
});

test("quoted mentions in a prompt become chips again; plain text and stray chip marks do not", () => {
  assert.deepEqual(draftFromPrompt('@"a b.md" @"c d" x@"no" @src/a.ts'), {
    text: `${chip} ${chip} x@"no" @src/a.ts`, files: ["a b.md", "c d"],
  });
  assert.deepEqual(draftFromPrompt(`odd${chip}text`), { text: "oddtext", files: [] });
  const draft = { text: `see ${chip}\n${chip}`, files: ["my file.ts", "two words"] };
  assert.deepEqual(draftFromPrompt(promptOf(draft)), draft);
});

test("replacing a range keeps the paths of the chips outside it in order", () => {
  const draft = { text: `${chip}a${chip}b${chip}`, files: ["one", "two", "three"] };
  assert.deepEqual(replaceRange(draft, 1, 4, `x${chip}`, ["new"]), { text: `${chip}x${chip}${chip}`, files: ["one", "new", "three"] });
  assert.deepEqual(replaceRange(draft, 0, 1, ""), { text: `a${chip}b${chip}`, files: ["two", "three"] });
  assert.deepEqual(replaceRange(draft, 5, 5, "\n"), { text: `${chip}a${chip}b${chip}\n`, files: ["one", "two", "three"] });
});

test("a slice keeps only the paths of its own chips, so copying sends the same text", () => {
  const draft = { text: `${chip}a${chip}b${chip}`, files: ["one", "my two", "three"] };
  assert.deepEqual(sliceDraft(draft, 1, 4), { text: `a${chip}b`, files: ["my two"] });
  assert.equal(promptOf(sliceDraft(draft, 1, 4)), 'a@"my two"b');
  assert.deepEqual(sliceDraft(draft, 1, 2), { text: "a", files: [] });
});

test("drafts are the same when text and paths match", () => {
  assert.ok(sameDraft({ text: chip, files: ["a"] }, { text: chip, files: ["a"] }));
  assert.ok(!sameDraft({ text: chip, files: ["a"] }, { text: chip, files: ["b"] }));
  assert.ok(!sameDraft({ text: "a", files: [] }, { text: "b", files: [] }));
});
