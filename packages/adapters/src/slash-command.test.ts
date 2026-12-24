import assert from "node:assert/strict";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

const prompts: Record<string, string | undefined> = {
  "/review": "/review",
  "/review this file": "/review",
  "/plugin:review\nthis": "/plugin:review",
  "/tmp/log is full": undefined,
  "/": undefined,
  "// a comment": undefined,
  " /review": undefined,
  "run /review": undefined,
};

for (const kind of ["claude", "agy"]) {
  test(`${kind} runs a leading /word as a command, but not a path`, () => {
    for (const [prompt, command] of Object.entries(prompts)) {
      assert.equal(getAdapter(kind)?.leadingCommand?.(prompt), command, prompt);
    }
  });
}

for (const kind of ["codex", "opencode"]) {
  test(`${kind} has no commands in a prompt`, () => {
    for (const prompt of Object.keys(prompts)) assert.equal(getAdapter(kind)?.leadingCommand?.(prompt), undefined, prompt);
  });
}
