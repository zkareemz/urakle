import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, ChatEvent, ChatEventBody, ServerMessage } from "@urakle/protocol";
import {
  chatName,
  initialState,
  isConnected,
  openSubChat,
  profileLabel,
  profileOf,
  reduce,
  selectedChat,
  skillsOf,
  subChatsOf,
  visibleNotices,
  sidebarData,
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

function event<Body extends ChatEventBody>(chatId: string, seq: number, body: Body) {
  return { ...body, chatId, seq, timestamp: 0 };
}

function apply(state: AppState, ...messages: ServerMessage[]): AppState {
  return messages.reduce((current, message) => reduce(current, { type: "server", message }), state);
}

function connected(selectedChatId?: string, chats: Chat[] = [chat("a"), chat("b")]): AppState {
  const opened = reduce(initialState(selectedChatId), { type: "connection", status: "open" });
  return apply(opened, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats, defaultWorkingFolder: "/work" });
}

test("init fills profiles, chats and the default working folder", () => {
  const state = connected();
  assert.equal(state.ready, true);
  assert.equal(state.initCount, 1);
  assert.deepEqual(state.profiles, profiles);
  assert.deepEqual(state.chats.map(({ id }) => id), ["a", "b"]);
  assert.equal(state.defaultWorkingFolder, "/work");
});

test("reconnecting replaces the server start time and clears the previous folder response", () => {
  const init: ServerMessage = { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [], serverStartedAt: 123, folderPicker: true };
  const picked = { type: "folder-picked", requestId: "one", folder: "/work" } as const;
  const state = apply(connected(), init, picked);
  assert.equal(state.serverStartedAt, 123);
  assert.equal(state.folderResult, picked);
  const restarted = apply(state, { ...init, serverStartedAt: 456 });
  assert.equal(restarted.serverStartedAt, 456);
  assert.equal(restarted.folderResult, undefined);
});

test("an available update is shown until the server starts again", () => {
  const update = { version: "1.3.0", currentVersion: "1.2.4", command: "urakle update" };
  const state = apply(connected(), { type: "update-available", update });
  assert.equal(state.availableUpdate, update);
  const init: ServerMessage = { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [] };
  assert.equal(apply(state, init).availableUpdate, undefined);
});

test("profile limits update independently of the selected chat and reset on init", () => {
  const before = connected("a");
  const limits = { weekly: { usedPercent: 0 } };
  const after = apply(before, { type: "limits", profileId: "second", limits });
  assert.equal(after.profiles[0]?.limits, undefined);
  assert.deepEqual(after.profiles[1]?.limits, limits);
  assert.equal(after.selectedChatId, "a");
  assert.equal(after.histories, before.histories);
  const reloaded = apply(after, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: before.chats });
  assert.equal(reloaded.profiles[1]?.limits, undefined);
});

test("models that arrive after init replace the note that they are being checked, for their profile only", () => {
  const checking = profiles.map((profile) => ({ ...profile, checkingModels: true as const }));
  const before = apply(connected("a"), { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles: checking, chats: connected("a").chats });
  const models = [{ id: "sample", label: "Sample" }];
  const listed = apply(before, { type: "models", profileId: "second", models });
  assert.equal(listed.profiles[0]?.checkingModels, true);
  assert.deepEqual([listed.profiles[1]?.models, listed.profiles[1]?.checkingModels], [models, undefined]);
  const failed = apply(before, { type: "models", profileId: "second", modelsProblem: "offline" });
  assert.deepEqual([failed.profiles[1]?.modelsProblem, failed.profiles[1]?.checkingModels], ["offline", undefined]);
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
  const again = apply(reopened, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] });
  assert.equal(again.ready, true);
  assert.equal(again.initCount, 2);
  assert.equal(again.defaultWorkingFolder, undefined);
});

test("a new init drops loaded histories so they are reloaded", () => {
  const loaded = apply(connected("a"), { type: "history", chatId: "a", events: [event("a", 1, { type: "user", prompt: "hi" })] });
  assert.ok(loaded.histories.a);
  const reinit = apply(loaded, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] });
  assert.equal(reinit.histories.a, undefined);
});

test("deletion clears the selected chat and its cached data without disturbing another chat", () => {
  const before = apply(
    sent(connected("a")),
    { type: "history", chatId: "a", events: [] },
    { type: "history", chatId: "b", events: [] },
    { type: "history", chatId: "a", events: [], more: true },
    { type: "event", event: event("a", 1, { type: "text", text: "hello" }) },
    { type: "event", event: event("a", 1, { type: "text-delta", text: "partial" }) },
    { type: "event", event: event("a", 1, { type: "status", message: "retrying" }) },
    { type: "error", chatId: "a", message: "error" },
  );
  const removed = apply(before, { type: "chat-deleted", chatId: "a" });
  assert.deepEqual(removed, { ...connected(undefined, [chat("b")]), histories: { b: [] } });
  const other = apply(before, { type: "chat-deleted", chatId: "b" });
  assert.equal(other.selectedChatId, "a");
  assert.deepEqual(other.histories.a, before.histories.a);
  assert.deepEqual(other.submissions, before.submissions);
});

test("skills are kept per known chat and dropped on deletion and on a new init", () => {
  const skills = [{ name: "review", invocation: "/review " }];
  const state = apply(connected("a"),
    { type: "skills", chatId: "a", skills },
    { type: "skills", chatId: "b", skills: [], unavailable: true },
    { type: "skills", chatId: "missing", skills });
  assert.deepEqual(state.skills, { a: { list: skills }, b: { list: [], unavailable: true } });
  assert.deepEqual(apply(state, { type: "chat-deleted", chatId: "a" }).skills, { b: { list: [], unavailable: true } });
  assert.deepEqual(apply(state, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] }).skills, {});
});

test("file listings are kept per known chat and folder and dropped on deletion and on a new init", () => {
  const entries = [{ name: "src", kind: "folder" }, { name: "a.ts", kind: "file" }] as const;
  const state = apply(connected("a"),
    { type: "files", chatId: "a", folder: "", entries: [...entries], truncated: true },
    { type: "files", chatId: "a", folder: "../", entries: [], unavailable: "This folder cannot be read." },
    { type: "files", chatId: "a", folder: "", entries: [entries[1]] },
    { type: "files", chatId: "missing", folder: "", entries: [] });
  assert.deepEqual(state.files, {
    a: { "": { entries: [entries[1]] }, "../": { entries: [], unavailable: "This folder cannot be read." } },
  });
  assert.deepEqual(apply(state, { type: "chat-deleted", chatId: "a" }).files, {});
  assert.deepEqual(apply(state, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] }).files, {});
});

test("a chat's skills are loading until they are listed, and unavailable without its profile", () => {
  const state = connected("a");
  assert.deepEqual(skillsOf(state, chat("a")), { list: [], loading: true });
  assert.deepEqual(skillsOf({ ...state, profiles: [] }, chat("a")), { list: [], unavailable: true });
  const skills = [{ name: "review", invocation: "/review " }];
  assert.deepEqual(skillsOf(apply(state, { type: "skills", chatId: "a", skills }), chat("a")), { list: skills });
});

test("lists for a new chat are kept per folder, skills also per profile, until they may be outdated", () => {
  const skills = [{ name: "review", invocation: "/review " }];
  const entries = [{ name: "a.ts", kind: "file" as const }];
  const state = apply(connected(),
    { type: "new-chat-skills", profileId: "first", workingFolder: "/work", skills },
    { type: "new-chat-skills", profileId: "first", workingFolder: "/other", skills: [], unavailable: true },
    { type: "new-chat-skills", profileId: "second", workingFolder: "/work", skills: [] },
    { type: "new-chat-files", workingFolder: "/work", folder: "", entries },
    { type: "new-chat-files", workingFolder: "/work", folder: "src/", entries: [], truncated: true });
  assert.deepEqual(state.newChatSkills, {
    first: { "/work": { list: skills }, "/other": { list: [], unavailable: true } },
    second: { "/work": { list: [] } },
  });
  assert.deepEqual(state.newChatFiles, { "/work": { "": { entries }, "src/": { entries: [], truncated: true } } });
  assert.deepEqual([state.skills, state.files], [{}, {}]);
  assert.deepEqual(apply(state, { type: "profiles", profiles, customProfiles: [] }).newChatSkills, {});
  const again = apply(state, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [] });
  assert.deepEqual([again.newChatSkills, again.newChatFiles], [{}, {}]);
});

test("reconnecting after deletion elsewhere clears the selection, prompt and notice", () => {
  const before = apply(sent(connected("a")), { type: "error", chatId: "a", message: "error" });
  const next = apply(before, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [] });
  assert.equal(next.selectedChatId, undefined);
  assert.deepEqual(next.submissions, {});
  assert.deepEqual([next.notice, next.chatNotices], [undefined, {}]);
});

test("the chat this client asked for is added on top and selected", () => {
  const asked = reduce(connected("a"), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const added = apply(asked, { type: "chat", chat: chat("c") });
  assert.equal(added.selectedChatId, "a");
  const created = apply(added, { type: "chat-created", requestId: "mine", chatId: "c" });
  assert.deepEqual(created.chats.map(({ id }) => id), ["c", "a", "b"]);
  assert.equal(created.selectedChatId, "c");
  assert.equal(created.firstMessage, undefined);
  assert.deepEqual(created.submissions.c, { requestId: "mine", prompt: "hello", status: "ready" });
});

test("a first message stays in the new chat when the chat could not be created", () => {
  const asked = reduce(connected(), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const unsent = { requestId: "mine", prompt: "hello", status: "not-sent" };
  const failures = [
    apply(asked, { type: "error", message: "Bad folder" }),
    reduce(asked, { type: "connection", status: "closed" }),
    reduce(asked, { type: "incompatible" }),
    reconnected(asked),
  ];
  for (const failed of failures) {
    assert.deepEqual(failed.firstMessage, unsent);
    const late = apply(failed, { type: "chat-created", requestId: "mine", chatId: "b" });
    assert.equal(late.selectedChatId, undefined);
  }
  assert.match(visibleNotices(failures[1]!)[0]?.message ?? "", /connection was lost before your message/);
  assert.equal(reduce(failures[0]!, { type: "discard-first-message" }).firstMessage, undefined);
});

test("a first message whose connection is lost before it leaves is reported as not sent", () => {
  const asked = reduce(connected(), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const created = apply(asked, { type: "chat-created", requestId: "mine", chatId: "a" });
  const closed = reduce(created, { type: "connection", status: "closed" });
  assert.equal(closed.submissions.a?.status, "unconfirmed");
  const back = apply(reconnected(closed), { type: "history", chatId: "a", events: [] });
  assert.equal(back.submissions.a?.status, "not-sent");
  assert.equal(back.submissions.a?.prompt, "hello");
  assert.equal(visibleNotices(back)[0]?.chatId, "a");
});

test("an identical chat created elsewhere while this client waits for its own is not selected", () => {
  const asked = reduce(connected("a"), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const twin = apply(asked, { type: "chat", chat: { ...chat("mine"), id: "twin" } });
  assert.equal(twin.selectedChatId, "a");
  assert.equal(twin.firstMessage?.requestId, "mine");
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
  const asked = reduce(connected(), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const failed = apply(asked, { type: "error", message: "Bad folder" });
  assert.equal(failed.firstMessage?.status, "not-sent");
  assert.deepEqual(visibleNotices(failed), [{ message: "Bad folder" }]);
  assert.equal(reduce(failed, { type: "dismiss-notice" }).notice, undefined);
});

test("an error about a chat is shown only while that chat is selected", () => {
  const failed = apply(connected("a"), { type: "error", message: "Already running", chatId: "b" });
  assert.deepEqual(visibleNotices(failed), []);
  assert.deepEqual(visibleNotices(reduce(failed, { type: "select-chat", chatId: "b" })), [
    { message: "Already running", chatId: "b" },
  ]);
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
  const reinit = apply(streaming, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a", "running")] });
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
  assert.deepEqual(apply(waiting, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a", "running")] }).statuses, {});
});

function sent(state: AppState, requestId = "mine", prompt = "hello"): AppState {
  return reduce(state, { type: "prompt-sent", chatId: "a", requestId, prompt });
}

function reconnected(state: AppState): AppState {
  const closed = reduce(state, { type: "connection", status: "closed" });
  const reopened = reduce(closed, { type: "connection", status: "open" });
  return apply(reopened, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: state.chats });
}

test("a sent prompt is kept until the server saved that very prompt", () => {
  const waiting = sent(connected("a"));
  assert.deepEqual(waiting.submissions.a, { requestId: "mine", prompt: "hello", status: "sending" });
  const fromOtherTab = apply(waiting, {
    type: "event",
    event: event("a", 1, { type: "user", prompt: "hello", requestId: "theirs" }),
  });
  assert.deepEqual(fromOtherTab.submissions, waiting.submissions);
  const accepted = apply(waiting, {
    type: "event",
    event: event("a", 1, { type: "user", prompt: "hello", requestId: "mine" }),
  });
  assert.deepEqual(accepted.submissions, {});
});

test("a rejected prompt stays available, also when another chat is open, and can be discarded", () => {
  const elsewhere = reduce(sent(connected("a")), { type: "select-chat", chatId: "b" });
  const unrelated = apply(elsewhere, { type: "error", message: "This chat is not running.", chatId: "a" });
  assert.equal(unrelated.submissions.a?.status, "sending");
  const rejected = apply(elsewhere, { type: "error", message: "Already running", chatId: "a", requestId: "mine" });
  assert.deepEqual(rejected.submissions.a, { requestId: "mine", prompt: "hello", status: "not-sent" });
  assert.equal(visibleNotices(reduce(rejected, { type: "select-chat", chatId: "a" }))[0]?.message, "Already running");
  assert.deepEqual(reduce(rejected, { type: "discard-submission", chatId: "a" }).submissions, {});
});

test("after a reconnect, a prompt the server saved is cleared", () => {
  const state = reconnected(sent(connected("a")));
  assert.equal(state.submissions.a?.status, "unconfirmed");
  const events = [event("a", 1, { type: "user", prompt: "hello", requestId: "mine" })];
  const settled = apply(state, { type: "history", chatId: "a", events });
  assert.deepEqual(settled.submissions, {});
  assert.deepEqual([settled.notice, settled.chatNotices], [undefined, {}]);
});

test("after a reconnect, a prompt the server never saved is kept and reported until it is accepted", () => {
  const events = [event("a", 1, { type: "user", prompt: "hello" })];
  const lost = apply(reconnected(sent(connected("a"))), { type: "history", chatId: "a", events });
  assert.deepEqual(lost.submissions.a, { requestId: "mine", prompt: "hello", status: "not-sent" });
  assert.match(visibleNotices(lost)[0]?.message ?? "", /connection was lost/);

  const accepted = apply(sent(lost), {
    type: "event",
    event: event("a", 2, { type: "user", prompt: "hello", requestId: "mine" }),
  });
  assert.deepEqual(accepted.submissions, {});
  assert.deepEqual([accepted.notice, accepted.chatNotices], [undefined, {}]);
});

test("a history that was requested before the prompt was sent does not mark it as lost", () => {
  const state = apply(sent(connected("a")), { type: "history", chatId: "a", events: [] });
  assert.equal(state.submissions.a?.status, "sending");
  assert.deepEqual([state.notice, state.chatNotices], [undefined, {}]);
});

test("an incompatible server blocks sending but keeps chats and prompts until a compatible init", () => {
  const before = sent(reduce(connected("a"), { type: "create-chat-sent", requestId: "new", prompt: "hello" }));
  const blocked = reduce(before, { type: "incompatible" });
  assert.deepEqual(blocked, {
    ...before,
    incompatible: true,
    ready: false,
    firstMessage: { requestId: "new", prompt: "hello", status: "not-sent" },
  });
  const recovered = reconnected(blocked);
  assert.equal(recovered.incompatible, false);
  assert.equal(recovered.ready, true);
  assert.equal(recovered.submissions.a?.prompt, "hello");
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

function texts(chatId: string, firstSeq: number, count: number) {
  return Array.from({ length: count }, (_, index) => event(chatId, firstSeq + index, { type: "text", text: `part ${index}` }));
}

test("a history in pages is shown once its last page arrives, and live events meanwhile are neither lost nor doubled", () => {
  const [one, two, three, four, five, six] = texts("a", 1, 6);
  assert.ok(one && two && three && four && five && six);
  const firstPage = apply(connected("a"), { type: "history", chatId: "a", events: [one, two], more: true });
  assert.equal(firstPage.histories.a, undefined);
  const during = apply(
    firstPage,
    { type: "event", event: five },
    { type: "history", chatId: "a", events: [three, four, five], continues: true, more: true },
  );
  assert.equal(during.histories.a, undefined);
  const loaded = apply(during, { type: "history", chatId: "a", events: [], continues: true });
  assert.deepEqual(loaded.histories.a, [one, two, three, four, five]);
  assert.deepEqual(loaded.loadingHistories, {});
  const after = apply(loaded, { type: "event", event: five }, { type: "event", event: six });
  assert.deepEqual(after.histories.a, [one, two, three, four, five, six]);
});

test("while a loaded history is sent again in pages, the loaded one stays and takes live events", () => {
  const [one, two] = texts("a", 1, 2);
  assert.ok(one && two);
  const loaded = apply(connected("a"), { type: "history", chatId: "a", events: [one] });
  const reloading = apply(
    loaded,
    { type: "history", chatId: "a", events: [one], more: true },
    { type: "event", event: two },
  );
  assert.deepEqual(reloading.histories.a, [one, two]);
  const reloaded = apply(reloading, { type: "history", chatId: "a", events: [two], continues: true });
  assert.deepEqual(reloaded.histories.a, [one, two]);
});

test("a page that continues no started history is ignored, a first page starts over, and init drops unfinished ones", () => {
  const [one, two] = texts("a", 1, 2);
  assert.ok(one && two);
  const state = connected("a");
  assert.equal(apply(state, { type: "history", chatId: "a", events: [two], continues: true }), state);
  const restarted = apply(
    state,
    { type: "history", chatId: "a", events: [one, two], more: true },
    { type: "history", chatId: "a", events: [one], more: true },
    { type: "history", chatId: "a", events: [two], continues: true },
  );
  assert.deepEqual(restarted.histories.a, [one, two]);
  const unfinished = apply(state, { type: "history", chatId: "a", events: [one], more: true });
  const reinit = apply(unfinished, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] });
  assert.deepEqual(reinit.loadingHistories, {});
  assert.equal(apply(reinit, { type: "history", chatId: "a", events: [two], continues: true }).histories.a, undefined);
});

test("a text replaced on a later page than the text itself is still left out", () => {
  const state = apply(
    connected("a"),
    {
      type: "history",
      chatId: "a",
      events: [event("a", 1, { type: "user", prompt: "hi" }), event("a", 2, { type: "text", text: "Half", messageId: "m1" })],
      more: true,
    },
    {
      type: "history",
      chatId: "a",
      events: [
        event("a", 3, { type: "text-replaced", messageIds: ["m1"] }),
        event("a", 4, { type: "text", text: "The answer", messageId: "m2" }),
      ],
      continues: true,
    },
  );
  assert.deepEqual(
    withoutReplacedTexts(state.histories.a ?? []).map(({ seq }) => seq),
    [1, 3, 4],
  );
});

test("after a reconnect, a prompt on a page that has not arrived yet is not marked as lost", () => {
  const waiting = reconnected(sent(connected("a")));
  const firstPage = apply(waiting, {
    type: "history",
    chatId: "a",
    events: [event("a", 1, { type: "user", prompt: "earlier", requestId: "other" })],
    more: true,
  });
  assert.equal(firstPage.submissions.a?.status, "unconfirmed");
  assert.deepEqual([firstPage.notice, firstPage.chatNotices], [undefined, {}]);

  const mine = event("a", 2, { type: "user", prompt: "hello", requestId: "mine" });
  const accepted = apply(firstPage, { type: "history", chatId: "a", events: [mine], continues: true });
  assert.deepEqual(accepted.submissions, {});
  assert.deepEqual([accepted.notice, accepted.chatNotices], [undefined, {}]);

  const lost = apply(firstPage, { type: "history", chatId: "a", events: [], continues: true });
  assert.equal(lost.submissions.a?.status, "not-sent");
  assert.match(visibleNotices(lost)[0]?.message ?? "", /connection was lost/);
});

const subChat = (id: string, parentId: string): Chat => ({ ...chat(id), parent: { chatId: parentId, agentName: "review" } });

test("a sub-chat opens over its main chat and closes when another chat is chosen or it is deleted", () => {
  const start = connected("a", [chat("a"), subChat("newer", "a"), subChat("older", "a"), chat("b")]);
  assert.deepEqual(subChatsOf(start, "a").map(({ id }) => id), ["older", "newer"]);
  const opened = reduce(start, { type: "open-sub-chat", chatId: "older" });
  assert.equal(openSubChat(opened)?.id, "older");
  assert.equal(opened.selectedChatId, "a");
  assert.equal(reduce(opened, { type: "select-chat", chatId: "b" }).openSubChatId, undefined);
  assert.equal(apply(opened, { type: "chat-deleted", chatId: "older" }).openSubChatId, undefined);
  const problem = apply(opened, { type: "error", message: "Not running", chatId: "older" });
  assert.equal(visibleNotices(problem)[0]?.message, "Not running");
});

test("a reconnect keeps the open sub-chat, and a link to a sub-chat opens it over its main chat", () => {
  const chats = [chat("a"), subChat("sub", "a")];
  const linked = connected("sub", chats);
  assert.deepEqual([linked.selectedChatId, linked.openSubChatId], ["a", "sub"]);
  const again = apply(linked, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats });
  assert.deepEqual([again.selectedChatId, again.openSubChatId], ["a", "sub"]);
  assert.equal(apply(linked, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [chat("a")] }).openSubChatId, undefined);
});

test("the page is connected once the connection is open and the server has sent its state", () => {
  const opened = reduce(initialState(), { type: "connection", status: "open" });
  assert.equal(isConnected(opened), false);
  const ready = apply(opened, { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [] });
  assert.equal(isConnected(ready), true);
  assert.equal(isConnected(reduce(ready, { type: "connection", status: "closed" })), false);
});

test("a chat has the profile with its id, or none when that profile is gone", () => {
  const state = connected("a");
  assert.equal(profileOf(state, chat("a"))?.label, "First agent");
  assert.equal(profileOf(state, { ...chat("a"), profileId: "gone" }), undefined);
});

test("saving an agent is confirmed or refused by its own answer only", () => {
  const saving = reduce(connected(), { type: "settings-sent", requestId: "one" });
  assert.equal(apply(saving, { type: "agent-saved", requestId: "other" }).settingsRequest?.status, "saving");
  assert.equal(apply(saving, { type: "agent-saved", requestId: "one" }).settingsRequest?.status, "saved");
  const refused = apply(saving, { type: "error", message: "Taken", requestId: "one" });
  assert.equal(refused.settingsRequest?.status, "failed");
  assert.equal(refused.notice, "Taken");
  const agents = [{ id: "x", name: "review", profileId: "first" }];
  assert.deepEqual(apply(saving, { type: "agents", agents }).agents, agents);
  assert.equal(reduce(saving, { type: "connection", status: "closed" }).settingsRequest, undefined);
});

test("custom profiles, the agents they can use and logins follow the server", () => {
  const custom = { id: "mine", label: "Mine", agent: "kind-a" };
  const supported = [{ kind: "kind-a", label: "A" }];
  const state = apply(connected(), { type: "init", version: 4, agents: [], customProfiles: [custom], supportedAgents: supported, profiles, chats: [] });
  assert.deepEqual([state.customProfiles, state.supportedAgents], [[custom], supported]);
  const out = apply(state, { type: "login", profileId: "first", signedOut: true });
  assert.deepEqual(out.profiles.map(({ signedOut }) => signedOut), [true, undefined]);
  assert.equal(apply(out, { type: "login", profileId: "first" }).profiles[0]?.signedOut, undefined);
  const left = apply(state, { type: "profiles", profiles: [custom], customProfiles: [] });
  assert.deepEqual([left.profiles, left.customProfiles], [[custom], []]);
  const saving = reduce(state, { type: "settings-sent", requestId: "one" });
  assert.equal(apply(saving, { type: "profile-saved", requestId: "one" }).settingsRequest?.status, "saved");
});

test("a message counts as accepted once it is queued, live or after reconnecting", () => {
  const sent = reduce(connected("a"), { type: "prompt-sent", chatId: "a", requestId: "mine", prompt: "hello" });
  const queue = (requestId: string): Chat => ({ ...chat("a", "running"), queue: [{ requestId, prompt: "hello" }] });
  assert.ok(apply(sent, { type: "chat", chat: queue("other") }).submissions.a);
  const live = apply(sent, { type: "chat", chat: queue("mine") });
  assert.deepEqual([live.submissions, live.chats[0]?.queue?.length], [{}, 1]);

  const lost = reduce(sent, { type: "connection", status: "closed" });
  assert.equal(lost.submissions.a?.status, "unconfirmed");
  const init: ServerMessage = { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles, chats: [queue("mine")] };
  const back = apply(reduce(lost, { type: "connection", status: "open" }), init, { type: "history", chatId: "a", events: [] });
  assert.deepEqual([back.submissions, back.notice, back.chatNotices], [{}, undefined, {}]);
});

test("each chat keeps its own notice next to the general one, and dismissing one leaves the others", () => {
  const failed = apply(
    connected("a"),
    { type: "error", message: "Of a", chatId: "a" },
    { type: "error", message: "Of b", chatId: "b" },
    { type: "error", message: "General" },
  );
  assert.deepEqual(visibleNotices(failed), [{ message: "General" }, { message: "Of a", chatId: "a" }]);
  const dismissed = reduce(reduce(failed, { type: "dismiss-notice" }), { type: "dismiss-notice", chatId: "a" });
  assert.deepEqual([dismissed.notice, dismissed.chatNotices], [undefined, { b: "Of b" }]);
  assert.deepEqual(apply(dismissed, { type: "chat-deleted", chatId: "b" }).chatNotices, {});
});

test("creating a chat keeps its request id until the server has answered it", () => {
  const asked = reduce(connected(), { type: "create-chat-sent", requestId: "mine", prompt: "hello" });
  const edited = reduce(reduce(asked, { type: "connection", status: "closed" }), { type: "discard-first-message" });
  assert.equal(edited.createRequestId, "mine");
  const retried = reduce(reconnected(edited), { type: "create-chat-sent", requestId: "mine", prompt: "hello you" });
  assert.equal(apply(retried, { type: "chat-created", requestId: "other", chatId: "b" }).createRequestId, "mine");
  assert.equal(apply(retried, { type: "chat-created", requestId: "mine", chatId: "a" }).createRequestId, undefined);
});

test("streamed text changes nothing that the sidebar gets", () => {
  const before = apply(connected("a"), { type: "event", event: event("a", 1, { type: "user", prompt: "hi" }) });
  const after = apply(before, { type: "event", event: event("a", 1, { type: "text-delta", text: "Hel" }) });
  assert.equal(after.liveTexts.a, "Hel");
  const earlier = sidebarData(before);
  for (const [name, value] of Object.entries(sidebarData(after))) {
    assert.equal(value, earlier[name as keyof typeof earlier], name);
  }
});
