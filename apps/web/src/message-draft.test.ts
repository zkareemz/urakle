import assert from "node:assert/strict";
import { test } from "node:test";
import { chipMark as chip, draftFromPrompt, promptOf, replaceRange, sameDraft, sliceDraft, type Chip } from "./message-draft.ts";

const files = (...paths: string[]): Chip[] => paths.map((value) => ({ kind: "file", value }));

test("a chip is sent as @path, quoted only when the path has whitespace", () => {
  assert.equal(promptOf({ text: `read ${chip} and ${chip}`, chips: files("src/a.ts", "docs/my notes.md") }),
    'read @src/a.ts and @"docs/my notes.md"');
  assert.equal(promptOf({ text: "no chips", chips: [] }), "no chips");
});

test("quoted mentions in a prompt become chips again; plain text and stray chip marks do not", () => {
  assert.deepEqual(draftFromPrompt('@"a b.md" @"c d" x@"no" @src/a.ts'), {
    text: `${chip} ${chip} x@"no" @src/a.ts`, chips: files("a b.md", "c d"),
  });
  assert.deepEqual(draftFromPrompt(`odd${chip}text`), { text: "oddtext", chips: [] });
  const draft = { text: `see ${chip}\n${chip}`, chips: files("my file.ts", "two words") };
  assert.deepEqual(draftFromPrompt(promptOf(draft)), draft);
});

test("replacing a range keeps the paths of the chips outside it in order", () => {
  const draft = { text: `${chip}a${chip}b${chip}`, chips: files("one", "two", "three") };
  assert.deepEqual(replaceRange(draft, 1, 4, `x${chip}`, files("new")), { text: `${chip}x${chip}${chip}`, chips: files("one", "new", "three") });
  assert.deepEqual(replaceRange(draft, 0, 1, ""), { text: `a${chip}b${chip}`, chips: files("two", "three") });
  assert.deepEqual(replaceRange(draft, 5, 5, "\n"), { text: `${chip}a${chip}b${chip}\n`, chips: files("one", "two", "three") });
});

test("a slice keeps only the paths of its own chips, so copying sends the same text", () => {
  const draft = { text: `${chip}a${chip}b${chip}`, chips: files("one", "my two", "three") };
  assert.deepEqual(sliceDraft(draft, 1, 4), { text: `a${chip}b`, chips: files("my two") });
  assert.equal(promptOf(sliceDraft(draft, 1, 4)), 'a@"my two"b');
  assert.deepEqual(sliceDraft(draft, 1, 2), { text: "a", chips: [] });
});

test("drafts are the same when text and paths match", () => {
  assert.ok(sameDraft({ text: chip, chips: files("a") }, { text: chip, chips: files("a") }));
  assert.ok(!sameDraft({ text: chip, chips: files("a") }, { text: chip, chips: files("b") }));
  assert.ok(!sameDraft({ text: "a", chips: [] }, { text: "b", chips: [] }));
});

test("an agent chip is sent as #name and differs from a file chip with the same text", () => {
  const draft = { text: `ask ${chip} about ${chip}`, chips: [{ kind: "agent", value: "review" } as const, ...files("a.ts")] };
  assert.equal(promptOf(draft), "ask #review about @a.ts");
  assert.ok(!sameDraft({ text: chip, chips: [{ kind: "agent", value: "a" }] }, { text: chip, chips: files("a") }));
});
