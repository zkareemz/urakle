import assert from "node:assert/strict";
import { test } from "node:test";
import type { StoredEventBody } from "@urakle/protocol";
import { replyBlocks, transcript } from "./transcript.ts";

function read(...bodies: StoredEventBody[]) {
  return transcript(bodies.map((event, index) => ({ ...event, chatId: "a", seq: index + 1, timestamp: 0 })));
}

const user: StoredEventBody = { type: "user", prompt: "Check changes" };
const call: StoredEventBody = { type: "tool-call", name: "Run", input: "test", callId: "a" };
const result: StoredEventBody = { type: "tool-result", output: "Failed", callId: "a", isError: true };

test("an adjacent matching result stays with its call, including an error", () => {
  const turns = read(user, call, result, { type: "turn-end", reason: "failed", exitCode: 1, errorText: "Failed" });
  assert.equal(turns.length, 1);
  const reply = turns[0]?.reply;
  assert.deepEqual(reply?.map(({ event }) => event.type), ["tool-call", "turn-end"]);
  assert.equal(reply?.[0]?.result?.output, "Failed");
  assert.equal(reply?.[0]?.result?.isError, true);
});

test("interleaved results, separate calls and reused ids stay in order and in their own turn", () => {
  const turns = read(user, call, { ...call, callId: "b" }, result, { ...result, callId: "b" }, call, user, result);
  assert.deepEqual(turns.map(({ reply }) => reply.map(({ event }) => event.seq)), [[2, 3, 4, 5, 6], [8]]);
});

test("hidden events leave no empty agent replies and completed turns keep their visible text", () => {
  const turns = read(
    user,
    { type: "session", sessionId: "s" },
    { type: "text", text: "Draft", messageId: "old" },
    { type: "text-replaced", messageIds: ["old"] },
    { type: "text", text: "Final" },
    { type: "turn-end", reason: "completed", exitCode: 0 },
    user,
  );
  assert.deepEqual(turns.map(({ reply }) => reply.map(({ event }) => event.seq)), [[5], []]);
});

test("events from a partial history can be shown without a preceding user message", () => {
  const turns = read(result, { type: "turn-end", reason: "stopped", exitCode: null });
  assert.deepEqual(turns[0]?.reply.map(({ event }) => event.type), ["tool-result", "turn-end"]);
});

test("consecutive tool calls and results form one block, broken by any other event", () => {
  const turns = read(user, call, result, { ...call, callId: "b" }, { type: "text", text: "Done" }, { ...result, callId: "c" });
  const blocks = replyBlocks(turns[0]?.reply ?? []);
  assert.deepEqual(
    blocks.map((block) => block.kind === "tools" ? block.items.map(({ event }) => event.seq) : block.item.event.seq),
    [[2, 4], 5, [6]],
  );
});

const task: StoredEventBody = { type: "task-started", taskId: "t", agentName: "review", subChatId: "s", task: "Check" };

test("a task folds its end into its line, also when it ends after the turn or in a later one", () => {
  const end: StoredEventBody = { type: "task-ended", taskId: "t", reason: "completed" };
  const later = read(user, task, { type: "turn-end", reason: "completed", exitCode: 0 }, user, end);
  assert.deepEqual(later.map(({ reply }) => reply.map(({ taskEnd }) => taskEnd?.seq)), [[5], []]);
  assert.equal(read(user, task)[0]?.reply[0]?.taskEnd, undefined);
  assert.deepEqual(read(end)[0]?.reply ?? [], []);
});

test("commands that hand out tasks are hidden unless they fail, wherever their result arrives", () => {
  const hidden = { ...call, delegation: true } as StoredEventBody;
  const passed = { ...result, isError: false } as StoredEventBody;
  const other: StoredEventBody = { ...call, callId: "b" } as StoredEventBody;
  assert.deepEqual(read(user, hidden, task, passed)[0]?.reply.map(({ event }) => event.seq), [3]);
  assert.deepEqual(read(user, hidden)[0]?.reply, []);
  const failed = read(user, hidden, other, result)[0]?.reply;
  assert.deepEqual(failed?.map((item) => [item.event.seq, item.result?.seq]), [[3, undefined], [2, 4]]);
  assert.equal(replyBlocks(read(user, task, other)[0]?.reply ?? []).length, 1);
});

test("Stop hides only the task command it broke off", () => {
  const hidden = { ...call, delegation: true } as StoredEventBody;
  const interrupted = { ...result, interrupted: true } as StoredEventBody;
  const stopped: StoredEventBody = { type: "turn-end", reason: "stopped", exitCode: null };
  assert.deepEqual(read(user, hidden, task, interrupted, stopped)[0]?.reply.map(({ event }) => event.type), ["task-started", "turn-end"]);
  assert.deepEqual(read(user, hidden, result, stopped)[0]?.reply.map(({ event }) => event.type), ["tool-call", "turn-end"]);
});
