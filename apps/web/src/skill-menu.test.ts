import assert from "node:assert/strict";
import { test } from "node:test";
import { chipMark, promptOf, type Chip } from "./message-draft.ts";
import { insertSkill, matchingSkills, skillToken } from "./skill-menu.ts";

const skill = (name: string, prefix = "/") => ({ name, invocation: `${prefix}${name} ` });

test("a skill token is a slash at the very start of the message, with the cursor inside it", () => {
  assert.deepEqual(skillToken("/", 1), { query: "", end: 1 });
  assert.deepEqual(skillToken("/rev", 4), { query: "rev", end: 4 });
  assert.deepEqual(skillToken("/rev more text", 2), { query: "rev", end: 4 });
  assert.equal(skillToken("/rev more", 5), undefined);
  assert.equal(skillToken("/rev", 0), undefined);
  assert.equal(skillToken(" /rev", 5), undefined);
  assert.equal(skillToken("text /rev", 9), undefined);
  assert.equal(skillToken("", 0), undefined);
  assert.equal(skillToken("/rev\nnext", 4)?.query, "rev");
  assert.deepEqual(skillToken("/rev\uFFFCnext", 2), { query: "rev", end: 4 });
});

test("matching puts names that start with the query first, then names that contain it, ignoring case", () => {
  const skills = ["code-review", "Review", "pdf", "reviewer"].map((name) => skill(name));
  assert.deepEqual(matchingSkills(skills, "").map(({ name }) => name), ["code-review", "Review", "pdf", "reviewer"]);
  assert.deepEqual(matchingSkills(skills, "REV").map(({ name }) => name), ["Review", "reviewer", "code-review"]);
  assert.deepEqual(matchingSkills(skills, "zzz"), []);
});

test("inserting a skill replaces the token with a chip, keeps the rest and puts the cursor after the space", () => {
  const insert = (text: string, prefix?: string, chips: Chip[] = []) =>
    insertSkill({ text, chips }, { query: "re", end: 3 }, skill("review", prefix));
  const review: Chip = { kind: "skill", value: "/review" };
  const file: Chip = { kind: "file", value: "a.ts" };
  assert.deepEqual(insert("/re"), { draft: { text: `${chipMark} `, chips: [review] }, cursor: 2 });
  assert.deepEqual(insert(`/re the ${chipMark}`, "$", [file]), {
    draft: { text: `${chipMark} the ${chipMark}`, chips: [{ kind: "skill", value: "$review" }, file] },
    cursor: 2,
  });
  assert.deepEqual(insert("/re\nnext"), { draft: { text: `${chipMark} \nnext`, chips: [review] }, cursor: 2 });
  assert.equal(promptOf(insert("/re the diff").draft), "/review the diff");
});
