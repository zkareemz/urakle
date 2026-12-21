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

test("keeps a line of exactly the maximum length with either line ending", () => {
  assert.deepEqual(splitWithLimit(3, "abc\n"), ["abc"]);
  assert.deepEqual(splitWithLimit(3, "abc\r\n"), ["abc"]);
  assert.deepEqual(splitWithLimit(3, "abc\r", "\n"), ["abc"]);
  assert.deepEqual(splitWithLimit(3, "abc\r\nabc\r", "\nabc"), ["abc", "abc", "abc"]);
});

test("skips a line one character over the maximum length once and keeps the next line", () => {
  assert.deepEqual(splitWithLimit(3, "abcd\nabc\n"), [skipped, "abc"]);
  assert.deepEqual(splitWithLimit(3, "abcd\r\nabc\r\n"), [skipped, "abc"]);
  assert.deepEqual(splitWithLimit(3, "ab", "cd", "\r", "\nabc"), [skipped, "abc"]);
  assert.deepEqual(splitWithLimit(3, "abc\r", "d\nabc\n"), [skipped, "abc"]);
});

test("keeps a carriage return that ends the output without a newline", () => {
  assert.deepEqual(split("ab\r"), ["ab\r"]);
  assert.deepEqual(split("a\nab", "\r"), ["a", "ab\r"]);
  assert.deepEqual(split("\r"), ["\r"]);
  assert.deepEqual(splitWithLimit(3, "ab\r"), ["ab\r"]);
});

test("keeps a carriage return inside a line when it is split over chunks", () => {
  assert.deepEqual(split("a\r", "b\n"), ["a\rb"]);
  assert.deepEqual(split("a\r", "\r\n"), ["a\r"]);
  assert.deepEqual(splitWithLimit(2, "a\r", "b\n"), [skipped]);
});

test("counts characters, not bytes, and keeps multi-byte characters next to a carriage return", () => {
  const bytes = Buffer.from("é€\r\n😀\r\n");
  for (let position = 0; position <= bytes.length; position++) {
    assert.deepEqual(splitWithLimit(2, bytes.subarray(0, position), bytes.subarray(position)), ["é€", "😀"]);
  }
});
