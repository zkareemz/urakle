import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration, formatToolInput, previewOf, turnEndText } from "./event-text.ts";

const stamp = { chatId: "a", seq: 1, timestamp: 0 };

test("describes how a turn ended, with the failure reason", () => {
  assert.equal(turnEndText({ ...stamp, type: "turn-end", reason: "completed", exitCode: 0 }), undefined);
  assert.equal(turnEndText({ ...stamp, type: "turn-end", reason: "stopped", exitCode: null }), "Stopped.");
  assert.equal(
    turnEndText({ ...stamp, type: "turn-end", reason: "failed", exitCode: 2, errorText: "something broke" }),
    "Failed (exit code 2): something broke",
  );
  assert.equal(
    turnEndText({ ...stamp, type: "turn-end", reason: "failed", exitCode: 2, errorText: "" }),
    "Failed (exit code 2).",
  );
  assert.equal(
    turnEndText({ ...stamp, type: "turn-end", reason: "failed", exitCode: null, errorText: "not found" }),
    "Failed: not found",
  );
});

test("shows tool input as readable text", () => {
  assert.equal(formatToolInput("ls"), "ls");
  assert.equal(formatToolInput({ command: "ls" }), '{\n  "command": "ls"\n}');
  assert.equal(formatToolInput(undefined), "undefined");
  for (const input of [null, false, 0]) assert.equal(formatToolInput(input), String(input));
});

test("a short error is previewed as it is", () => {
  for (const text of ["", "one line", "1\n2\n3\n4\n5", "x".repeat(600)]) assert.equal(previewOf(text), text);
});

test("a long error is previewed by its first lines or characters", () => {
  assert.equal(previewOf(`no such model\nAvailable models:\n${"  some model\n".repeat(50)}`).split("\n").length, 5);
  assert.equal(previewOf("x".repeat(601)), "x".repeat(600));
  assert.equal(previewOf(`${"x".repeat(599)}😀`), "x".repeat(599));
});

test("durations use the two largest units", () => {
  assert.deepEqual([-5, 400, 59_400, 61_000, 3_725_000].map(formatDuration), ["0s", "0s", "59s", "1m 1s", "1h 2m"]);
});
