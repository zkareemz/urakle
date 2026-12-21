import assert from "node:assert/strict";
import { test } from "node:test";
import { createLineSplitter } from "./line-splitter.ts";

const skipped = "(skipped)";

function split(...chunks: (string | Buffer)[]): string[] {
  return splitWithLimit(1000, ...chunks);
}

function splitWithLimit(maxLineLength: number, ...chunks: (string | Buffer)[]): string[] {
  const lines: string[] = [];
  const splitter = createLineSplitter(maxLineLength, {
    onLine: (line) => lines.push(line),
    onSkippedLine: () => lines.push(skipped),
  });
  for (const chunk of chunks) splitter.push(Buffer.from(chunk));
  splitter.flush();
  return lines;
}

test("splits several lines in one chunk and keeps empty lines", () => {
  assert.deepEqual(split("a\n\nb\n"), ["a", "", "b"]);
});

test("joins a line spread over several chunks", () => {
  assert.deepEqual(split("on", "e l", "ine\ntw", "o\n"), ["one line", "two"]);
});

test("flushes a last line without newline, and nothing when there is none", () => {
  assert.deepEqual(split("a\nb"), ["a", "b"]);
  assert.deepEqual(split("a\n"), ["a"]);
  assert.deepEqual(split(), []);
});

test("removes the carriage return of CRLF line ends, also when split over chunks", () => {
  assert.deepEqual(split("a\r\nb\r", "\nc\r\n"), ["a", "b", "c"]);
});

test("splits only on newlines", () => {
  assert.deepEqual(split("a\rb\u2028c\u2029d\n"), ["a\rb\u2028c\u2029d"]);
});

test("keeps multi-byte characters intact at every split position", () => {
  const text = "é€😀\n";
  const bytes = Buffer.from(text);
  for (let position = 0; position <= bytes.length; position++) {
    assert.deepEqual(split(bytes.subarray(0, position), bytes.subarray(position)), ["é€😀"]);
  }
});

test("skips a line that is too long, reports it once and continues with the next line", () => {
  assert.deepEqual(splitWithLimit(4, "abcdefgh\nnext\n"), [skipped, "next"]);
  assert.deepEqual(splitWithLimit(4, "abc", "de", "fgh", "ij\nne", "xt"), [skipped, "next"]);
  assert.deepEqual(splitWithLimit(4, "abcde\r\n\nabcde\n"), [skipped, "", skipped]);
});

test("skips a last line that is too long and has no newline", () => {
  assert.deepEqual(splitWithLimit(5, "first\n", "abc", "def", "ghi"), ["first", skipped]);
});

test("keeps a line of exactly the maximum length", () => {
  assert.deepEqual(splitWithLimit(4, "abcd\nabcd\nabcd"), ["abcd", "abcd", "abcd"]);
});
