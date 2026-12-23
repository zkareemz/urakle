import assert from "node:assert/strict";
import { test } from "node:test";
import { promptSizeProblem } from "./prompt-size.ts";

test("a prompt up to the limit passes, and a longer one is refused with both sizes", () => {
  assert.equal(promptSizeProblem("x".repeat(180_000), 180_000), undefined);
  assert.match(promptSizeProblem("x".repeat(180_001), 180_000) ?? "", /180,001 bytes.* accepts 180,000\./);
});

test("the size counts bytes, not characters", () => {
  assert.equal(promptSizeProblem("é".repeat(50), 100), undefined);
  assert.match(promptSizeProblem("é".repeat(51), 100) ?? "", /102 bytes/);
});
