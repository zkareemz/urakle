import assert from "node:assert/strict";
import { test } from "node:test";
import { chipMark as chip, promptOf, type Chip } from "./message-draft.ts";
import { mentionsIn } from "./sent-mentions.ts";

const skills = [{ name: "review", invocation: "/review " }, { name: "pdf", invocation: "$pdf " }];
const agents = [{ id: "one", name: "reviewer", profileId: "p" }, { id: "two", name: "docs-writer", profileId: "p" }];
const mentions = (prompt: string) => mentionsIn(prompt, skills, agents);
const file = (value: string): Chip => ({ kind: "file", value });
const agent = (value: string): Chip => ({ kind: "agent", value });
const skill = (value: string): Chip => ({ kind: "skill", value });

test("skills, files and agents in a sent message become chips, and the message stays the same", () => {
  const prompt = '/review @src/a.ts and @"my notes.md" with #reviewer,\nthen (#docs-writer)';
  const found = mentions(prompt);
  assert.deepEqual(found, {
    text: `${chip} ${chip} and ${chip} with ${chip},\nthen (${chip})`,
    chips: [skill("/review"), file("src/a.ts"), file("my notes.md"), agent("reviewer"), agent("docs-writer")],
  });
  assert.equal(promptOf(found), prompt);
});

test("a skill is known by its exact call and only at the start", () => {
  assert.deepEqual(mentions("$pdf").chips, [skill("$pdf")]);
  assert.deepEqual(mentions("/review\nthis").chips, [skill("/review")]);
  for (const prompt of ["/reviews", "/pdf", " /review", "run /review", ""]) {
    assert.deepEqual(mentions(prompt), { text: prompt, chips: [] });
  }
  assert.deepEqual(mentionsIn("/review").chips, []);
});

test("an unquoted path is a file only if its name has an extension; punctuation after it stays text", () => {
  assert.deepEqual(mentions("see @../b/.env. Or @a.test.ts?)"), {
    text: `see ${chip}. Or ${chip}?)`,
    chips: [file("../b/.env"), file("a.test.ts")],
  });
  for (const prompt of ["@media", "@src/", "@types/node", "@../", "@v1/lib", "react @19.3.1", "me@example.com", "@", "@..."]) {
    assert.deepEqual(mentions(prompt), { text: prompt, chips: [] });
  }
});

test("only names of existing agents become chips", () => {
  for (const prompt of ["#reviewers", "#1", "##reviewer", "a#reviewer", "#Reviewer", "#gone"]) {
    assert.deepEqual(mentions(prompt), { text: prompt, chips: [] });
  }
});

test("chip marks in a message are left out", () => {
  assert.deepEqual(mentions(`a${chip}b #reviewer`), { text: `ab ${chip}`, chips: [agent("reviewer")] });
});

test("a very long message is read quickly", () => {
  const started = performance.now();
  for (const piece of ["@", ".", "a.", "a/", "#a", '@"', ' @"', " @a.", "@..."]) mentions(`@${piece.repeat(900_000 / piece.length)}/`);
  assert.ok(performance.now() - started < 3000);
});
