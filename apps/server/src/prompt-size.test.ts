import assert from "node:assert/strict";
import { test } from "node:test";
import { promptSizeProblem } from "./prompt-size.ts";

test("a prompt up to the limit of the system passes, and a longer one is refused with both sizes", () => {
  for (const [platform, max] of [["linux", 128_000], ["darwin", 900_000], ["win32", 30_000]] as const) {
    assert.equal(promptSizeProblem("x".repeat(max), platform), undefined);
    const problem = promptSizeProblem("x".repeat(max + 1), platform) ?? "";
    assert.ok(problem.includes((max + 1).toLocaleString("en-US")) && problem.includes(max.toLocaleString("en-US")), problem);
  }
});

test("Linux and macOS count bytes, Windows counts characters", () => {
  const text = "é".repeat(20_000);
  assert.equal(promptSizeProblem(text, "win32"), undefined);
  assert.equal(promptSizeProblem("é".repeat(64_000), "linux"), undefined);
  assert.match(promptSizeProblem("é".repeat(64_001), "linux") ?? "", /128,002 bytes/);
});

test("on Windows, quotes and the backslashes before them count twice", () => {
  assert.equal(promptSizeProblem('"'.repeat(15_000), "win32"), undefined);
  assert.match(promptSizeProblem('"'.repeat(15_001), "win32") ?? "", /30,002 characters/);
  assert.match(promptSizeProblem(`${"x".repeat(29_996)}\\\\"`, "win32") ?? "", /30,002 characters/);
  assert.match(promptSizeProblem(`${"x".repeat(29_998)}\\\\`, "win32") ?? "", /30,002 characters/);
  assert.equal(promptSizeProblem("\\x".repeat(15_000), "win32"), undefined);
});
