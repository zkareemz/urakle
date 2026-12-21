import assert from "node:assert/strict";
import { test } from "node:test";
import { createLineParser } from "./line-parser.ts";

const known = { type: "text", text: "known" } as const;
const notUnderstood = {
  type: "error",
  message: "urakle did not understand any of Some Agent's output. Its output format may have changed.",
};

function createParser() {
  return createLineParser("Some Agent", (line) => {
    if (line === "known") return [known];
    return line === "known but silent" ? [] : undefined;
  });
}

function flushAfter(...lines: string[]) {
  const parser = createParser();
  for (const line of lines) parser.push(line);
  return parser.flush?.();
}

test("passes on the events of a recognized line and ignores other lines", () => {
  const parser = createParser();
  assert.deepEqual(["known", "known but silent", "other", ""].map(parser.push), [[known], [], [], []]);
});

test("output without any recognized line is one error, which does not repeat the output", () => {
  assert.deepEqual(flushAfter("secret-1", "secret-2"), [notUnderstood]);
});

test("one recognized line is enough, wherever it is and even if it gives no event", () => {
  assert.deepEqual(flushAfter("known"), []);
  assert.deepEqual(flushAfter("known but silent", "other"), []);
  assert.deepEqual(flushAfter("other", "known but silent"), []);
});

test("no output, or only blank lines, is not an error", () => {
  assert.deepEqual(flushAfter(), []);
  assert.deepEqual(flushAfter("", "  ", "\t", "\r"), []);
});

test("a turn the user stopped before any recognized line is not an error", () => {
  const parser = createParser();
  parser.push("half a li");
  assert.deepEqual(parser.flush?.({ stoppedByUser: true }), []);
});

test("the error is given at most once, also when more lines follow", () => {
  const parser = createParser();
  parser.push("other");
  assert.deepEqual(parser.flush?.(), [notUnderstood]);
  assert.deepEqual(parser.flush?.(), []);
  parser.push("other");
  assert.deepEqual(parser.flush?.(), []);
});

test("two live parsers do not share what they recognized or reported", () => {
  const [first, second, third] = [createParser(), createParser(), createParser()];
  first.push("known");
  second.push("other");
  third.push("other");
  assert.deepEqual([first.flush?.(), second.flush?.(), third.flush?.()], [[], [notUnderstood], [notUnderstood]]);
});
