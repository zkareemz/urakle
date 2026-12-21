import assert from "node:assert/strict";
import { test } from "node:test";
import { createOutputTail } from "./output-tail.ts";

test("keeps everything up to the limit", () => {
  const tail = createOutputTail(6);
  tail.push(Buffer.from("abc"));
  tail.push(Buffer.from("def"));
  assert.equal(tail.text(), "abcdef");
});

test("keeps only the last bytes past the limit", () => {
  const tail = createOutputTail(4);
  tail.push(Buffer.from("abc"));
  tail.push(Buffer.from("defghi"));
  tail.push(Buffer.from("j"));
  assert.equal(tail.text(), "ghij");
});

test("does not start with half a character", () => {
  const tail = createOutputTail(5);
  tail.push(Buffer.from("😀😀"));
  assert.equal(tail.text(), "😀");
});

test("can keep nothing", () => {
  const tail = createOutputTail(0);
  tail.push(Buffer.from("abc"));
  assert.equal(tail.text(), "");
});
