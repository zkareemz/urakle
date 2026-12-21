import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, ChatEvent, ChatEventBody, ServerMessage } from "@urakle/protocol";
import {
  chatName,
  initialState,
  profileLabel,
  reduce,
  selectedChat,
  visibleNotice,
  withoutReplacedTexts,
  type AppState,
} from "./chat-state.ts";

const profiles = [
  { id: "first", label: "First agent", agent: "kind-a" },
  { id: "second", label: "Second agent", agent: "kind-b" },
];

function chat(id: string, status: Chat["status"] = "idle"): Chat {
  return { id, title: "", profileId: "first", workingFolder: `/work/${id}`, status };
}

function event(chatId: string, seq: number, body: ChatEventBody): ChatEvent {
  return { ...body, chatId, seq, timestamp: 0 } as ChatEvent;
}

function apply(state: AppState, ...messages: ServerMessage[]): AppState {
  return messages.reduce((current, message) => reduce(current, { type: "server", message }), state);
}

function connected(selectedChatId?: string, chats: Chat[] = [chat("a"), chat("b")]): AppState {
  const opened = reduce(initialState(selectedChatId), { type: "connection", status: "open" });
  return apply(opened, { type: "init", profiles, chats, defaultWorkingFolder: "/work" });
}

test("init fills profiles, chats and the default working folder", () => {
  const state = connected();
  assert.equal(state.ready, true);
  assert.equal(state.initCount, 1);
  assert.deepEqual(state.profiles, profiles);
  assert.deepEqual(state.chats.map(({ id }) => id), ["a", "b"]);
  assert.equal(state.defaultWorkingFolder, "/work");
});

test("profile limits update independently of the selected chat and reset on init", () => {
  const before = connected("a");
  const limits = { weekly: { usedPercent: 0 } };
  const after = apply(before, { type: "limits", profileId: "second", limits });
  assert.equal(after.profiles[0]?.limits, undefined);
  assert.deepEqual(after.profiles[1]?.limits, limits);
  assert.equal(after.selectedChatId, "a");
  assert.equal(after.histories, before.histories);
  const reloaded = apply(after, { type: "init", profiles, chats: before.chats });
  assert.equal(reloaded.profiles[1]?.limits, undefined);
});

test("init keeps the chat selected from the page address only if it exists", () => {
  assert.equal(connected("b").selectedChatId, "b");
  assert.equal(connected("gone").selectedChatId, undefined);
});

test("losing the connection clears readiness until the next init", () => {
  const closed = reduce(connected("a"), { type: "connection", status: "closed" });
  assert.equal(closed.ready, false);
  const reopened = reduce(closed, { type: "connection", status: "open" });
  assert.equal(reopened.ready, false);
  const again = apply(reopened, { type: "init", profiles, chats: [chat("a")] });
  assert.equal(again.ready, true);
  assert.equal(again.initCount, 2);
  assert.equal(again.defaultWorkingFolder, undefined);
});

test("a new init drops loaded histories so they are reloaded", () => {
  const loaded = apply(connected("a"), { type: "history", chatId: "a", events: [event("a", 1, { type: "user", prompt: "hi" })] });
  assert.ok(loaded.histories.a);
  const reinit = apply(loaded, { type: "init", profiles, chats: [chat("a")] });
  assert.equal(reinit.histories.a, undefined);
});

test("the chat this client asked for is added on top and selected", () => {
  const asked = reduce(connected("a"), { type: "create-chat-sent", requestId: "mine" });
  const added = apply(asked, { type: "chat", chat: chat("c") });
  assert.equal(added.selectedChatId, "a");
  const created = apply(added, { type: "chat-created", requestId: "mine", chatId: "c" });
  assert.deepEqual(created.chats.map(({ id }) => id), ["c", "a", "b"]);
  assert.equal(created.selectedChatId, "c");
  assert.equal(created.pendingRequestId, undefined);
});

test("an identical chat created elsewhere while this client waits for its own is not selected", () => {
  const asked = reduce(connected("a"), { type: "create-chat-sent", requestId: "mine" });
  const twin = apply(asked, { type: "chat", chat: { ...chat("mine"), id: "twin" } });
  assert.equal(twin.selectedChatId, "a");
  assert.equal(twin.pendingRequestId, "mine");
  const mine = apply(
    twin,
    { type: "chat", chat: chat("mine") },
    { type: "chat-created", requestId: "mine", chatId: "mine" },
  );
  assert.equal(mine.selectedChatId, "mine");
});

test("the answer to a request this client no longer waits for selects nothing", () => {
  const late = apply(connected("a"), { type: "chat-created", requestId: "old", chatId: "b" });
  assert.equal(late.selectedChatId, "a");
});

test("a chat created by another client is listed but not selected", () => {
  const created = apply(connected("a"), { type: "chat", chat: chat("c") });
  assert.deepEqual(created.chats.map(({ id }) => id), ["c", "a", "b"]);
  assert.equal(created.selectedChatId, "a");
});

test("a chat update replaces the chat in place", () => {
  const updated = apply(connected("a"), { type: "chat", chat: chat("b", "running") });
  assert.deepEqual(updated.chats.map(({ id, status }) => [id, status]), [["a", "idle"], ["b", "running"]]);
});

test("an error without a chat ends a pending chat creation and is shown", () => {
  const asked = reduce(connected(), { type: "create-chat-sent", requestId: "mine" });
  const failed = apply(asked, { type: "error", message: "Bad folder" });
  assert.equal(failed.pendingRequestId, undefined);
  assert.deepEqual(visibleNotice(failed), { message: "Bad folder" });
  assert.equal(reduce(failed, { type: "dismiss-notice" }).notice, undefined);
});

test("an error about a chat is shown only while that chat is selected", () => {
  const failed = apply(connected("a"), { type: "error", message: "Already running", chatId: "b" });
  assert.equal(visibleNotice(failed), undefined);
  assert.deepEqual(visibleNotice(reduce(failed, { type: "select-chat", chatId: "b" })), {
    message: "Already running",
    chatId: "b",
  });
});

test("history is stored per chat and live events are appended once", () => {
  const user = event("a", 1, { type: "user", prompt: "hi" });
  const text = event("a", 2, { type: "text", text: "hello" });
  const state = apply(
    connected("a"),
    { type: "history", chatId: "a", events: [user] },
    { type: "event", event: text },
    { type: "event", event: text },
  );
  assert.deepEqual(state.histories.a, [user, text]);
});

test("stored events for a chat whose history is not loaded are not kept", () => {
  const state = apply(connected("a"), { type: "event", event: event("b", 1, { type: "user", prompt: "hi" }) });
  assert.equal(state.histories.b, undefined);
});

test("text deltas are joined in arrival order and replaced by the full text", () => {
  const deltas = apply(
    connected("a"),
    { type: "history", chatId: "a", events: [] },
    { type: "event", event: event("a", 1, { type: "user", prompt: "hi" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "Hel" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "lo" }) },
  );
  assert.equal(deltas.liveTexts.a, "Hello");
  assert.equal(deltas.histories.a?.length, 1);

  const full = apply(deltas, { type: "event", event: event("a", 2, { type: "text", text: "Hello." }) });
  assert.equal(full.liveTexts.a, undefined);
  assert.deepEqual(
    full.histories.a?.map((stored) => stored.type),
    ["user", "text"],
  );
});

test("deltas are joined across stored events that come before the full text", () => {
  const state = apply(
    connected("a"),
    { type: "event", event: event("a", 3, { type: "user", prompt: "hi" }) },
    { type: "event", event: event("a", 3, { type: "text-delta", text: "one " }) },
    { type: "event", event: event("a", 4, { type: "tool-call", callId: "c", name: "tool", input: {} }) },
    { type: "event", event: event("a", 4, { type: "text-delta", text: "two" }) },
  );
  assert.equal(state.liveTexts.a, "one two");
});

test("deltas whose start this connection missed are ignored", () => {
  const joinedLate = apply(
    connected("a"),
    { type: "history", chatId: "a", events: [event("a", 1, { type: "user", prompt: "hi" })] },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "middle of a sentence" }) },
  );
  assert.equal(joinedLate.liveTexts.a, undefined);
});

test("a new connection forgets live text from the previous one", () => {
  const streaming = apply(
    connected("a"),
    { type: "event", event: event("a", 1, { type: "user", prompt: "hi" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "Hel" }) },
  );
  const reinit = apply(streaming, { type: "init", profiles, chats: [chat("a", "running")] });
  assert.equal(reinit.liveTexts.a, undefined);
  const delta = apply(reinit, { type: "event", event: event("a", 1, { type: "text-delta", text: "lo" }) });
  assert.equal(delta.liveTexts.a, undefined);
});

test("turn-end ends the running state and drops unfinished live text", () => {
  const running = apply(
    connected("a", [chat("a", "running")]),
    { type: "history", chatId: "a", events: [] },
    { type: "event", event: event("a", 1, { type: "user", prompt: "hi" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "partial" }) },
  );
  assert.equal(selectedChat(running)?.status, "running");
  const ended = apply(running, {
    type: "event",
    event: event("a", 2, { type: "turn-end", reason: "failed", exitCode: 2, errorText: "boom" }),
  });
  assert.equal(selectedChat(ended)?.status, "idle");
  assert.equal(ended.liveTexts.a, undefined);
  assert.equal(ended.histories.a?.at(-1)?.type, "turn-end");
});

test("a replaced text is left out, live and from history, but tool calls and other texts stay", () => {
  const events = [
    event("a", 1, { type: "user", prompt: "hi" }),
    event("a", 2, { type: "text", text: "Half an ans", messageId: "m1" }),
    event("a", 3, { type: "tool-call", callId: "c", name: "tool", input: {} }),
    event("a", 4, { type: "text", text: "without an id" }),
    event("a", 5, { type: "text-replaced", messageIds: ["m1", "c"] }),
    event("a", 6, { type: "text", text: "The answer", messageId: "m2" }),
  ];
  const reloaded = apply(connected("a"), { type: "history", chatId: "a", events });
  const live = apply(
    connected("a"),
    { type: "history", chatId: "a", events: [] },
    ...events.map((event): ServerMessage => ({ type: "event", event })),
  );
  for (const { histories } of [reloaded, live]) {
    assert.deepEqual(
      withoutReplacedTexts(histories.a ?? []).map(({ seq }) => seq),
      [1, 3, 4, 5, 6],
    );
  }
});

test("a replaced text that was still being written disappears", () => {
  const state = apply(
    connected("a"),
    { type: "event", event: event("a", 1, { type: "user", prompt: "hi" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "Half" }) },
    { type: "event", event: event("a", 2, { type: "text-replaced", messageIds: ["m1"] }) },
  );
  assert.equal(state.liveTexts.a, undefined);
});

test("a status is shown until the agent makes progress or the turn ends, and is not kept", () => {
  const waiting = apply(
    connected("a"),
    { type: "history", chatId: "a", events: [event("a", 1, { type: "user", prompt: "hi" })] },
    { type: "event", event: event("a", 1, { type: "status", message: "Reconnecting... 2/5" }) },
    { type: "event", event: event("a", 1, { type: "status", message: "Reconnecting... 3/5" }) },
  );
  assert.deepEqual(waiting.statuses, { a: "Reconnecting... 3/5" });
  assert.equal(waiting.histories.a?.length, 1);
  const progress: ChatEvent[] = [
    event("a", 1, { type: "text-delta", text: "Hel" }),
    event("a", 2, { type: "text", text: "Hello" }),
    event("a", 2, { type: "turn-end", reason: "stopped", exitCode: null }),
  ];
  for (const next of progress) assert.deepEqual(apply(waiting, { type: "event", event: next }).statuses, {});
  assert.deepEqual(apply(waiting, { type: "event", event: event("b", 1, { type: "user", prompt: "hi" }) }).statuses, waiting.statuses);
  assert.deepEqual(apply(waiting, { type: "init", profiles, chats: [chat("a", "running")] }).statuses, {});
});

test("chats are named by title, else by their working folder's name", () => {
  assert.equal(chatName({ ...chat("a"), title: "Fix the build" }), "Fix the build");
  assert.equal(chatName({ ...chat("a"), workingFolder: "/work/project/" }), "project");
  assert.equal(chatName({ ...chat("a"), workingFolder: "C:\\work\\project" }), "project");
});

test("profile labels come from init, falling back to the profile id", () => {
  const state = connected();
  assert.equal(profileLabel(state, "second"), "Second agent");
  assert.equal(profileLabel(state, "removed"), "removed");
});
