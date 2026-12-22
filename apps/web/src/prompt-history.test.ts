import assert from "node:assert/strict";
import { test } from "node:test";
import { recallPrompt } from "./prompt-history.ts";

const prompts = ["first", "second"];

test("going back starts at the latest prompt and stops at the oldest", () => {
  assert.deepEqual(recallPrompt(prompts, undefined, -1), { index: 1, prompt: "second" });
  assert.deepEqual(recallPrompt(prompts, 1, -1), { index: 0, prompt: "first" });
  assert.equal(recallPrompt(prompts, 0, -1), undefined);
});

test("going forward past the latest prompt returns to an empty draft", () => {
  assert.deepEqual(recallPrompt(prompts, 0, 1), { index: 1, prompt: "second" });
  assert.deepEqual(recallPrompt(prompts, 1, 1), { index: 2, prompt: "" });
  assert.equal(recallPrompt(prompts, undefined, 1), undefined);
});

test("nothing is recalled when no prompt was sent", () => {
  assert.equal(recallPrompt([], undefined, -1), undefined);
});
