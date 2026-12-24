import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEventBody, StoredEventBody } from "./types.ts";
import { parseServerMessage } from "./server-message.ts";

const chat = { id: "a", title: "", profileId: "first", workingFolder: "/work", status: "idle" };
const profile = { id: "first", label: "First agent", agent: "kind-a" };
const init = { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles: [profile], chats: [chat] };

function parse(message: unknown) {
  return parseServerMessage(JSON.stringify(message));
}

function event(body: Record<string, unknown>, seq = 1) {
  return { ...body, chatId: "a", seq, timestamp: 0 };
}

test("text that is not a message, unknown messages and unknown events are skipped", () => {
  for (const data of [undefined, new ArrayBuffer(1), "not json", "null", "[]", "{}", '{"type":1}']) {
    assert.equal(parseServerMessage(data), undefined);
  }
  for (const type of ["future-message", "toString", "constructor"]) {
    assert.equal(parse({ type }), undefined);
    assert.equal(parse({ type: "event", event: event({ type }) }), undefined);
  }
});

test("a complete init is accepted, also with limits, a session and fields this page does not know", () => {
  const limits = {
    hourly: { hours: 5, usedPercent: 10, resetsAt: 1 },
    groups: [{ name: "Models", weekly: { usedPercent: 0 } }],
    reportedAt: 1,
    refreshFailed: true,
  };
  const full = {
    ...init,
    profiles: [{ ...profile, limits }],
    chats: [{ ...chat, sessionId: "session", status: "running" }],
    defaultWorkingFolder: "/work",
    addedLater: true,
  };
  assert.deepEqual(parse(init), init);
  assert.deepEqual(parse(full), full);
});

test("limits are validated", () => {
  const message = { type: "limits", profileId: "first", limits: { weekly: { usedPercent: 1 }, refreshFailed: false } };
  assert.deepEqual(parse(message), message);
  for (const broken of [{ refreshFailed: "yes" }, { reportedAt: "now" }, { weekly: {} }, { hourly: { usedPercent: 1 } }, { groups: [{}] }]) {
    assert.equal(parse({ ...message, limits: broken }), "incompatible", JSON.stringify(broken));
  }
});

test("init accepts model metadata with optional effort levels and rejects malformed entries", () => {
  const model = { id: "sample", label: "Sample" };
  const models = [model, { ...model, id: "other", effortLevels: ["low"], defaultEffort: "low", isDefault: true }];
  const message = { ...init, profiles: [{ ...profile, models }] };
  assert.deepEqual(parse(message), message);
  for (const invalid of [{}, { ...model, effortLevels: [2] }, { ...model, isDefault: "yes" }]) {
    assert.equal(parse({ ...init, profiles: [{ ...profile, models: [invalid] }] }), "incompatible");
  }
});

test("an init that is incomplete or has no or another version is incompatible", () => {
  for (const field of ["version", "profiles", "chats", "agents", "customProfiles", "supportedAgents"]) assert.equal(parse({ ...init, [field]: undefined }), "incompatible", field);
  for (const version of [3, 5, "4", null]) assert.equal(parse({ ...init, version }), "incompatible");
  for (const field of ["id", "title", "profileId", "workingFolder", "status"]) {
    assert.equal(parse({ ...init, chats: [{ ...chat, [field]: undefined }] }), "incompatible", field);
  }
  for (const field of ["id", "label", "agent"]) {
    assert.equal(parse({ ...init, profiles: [{ ...profile, [field]: undefined }] }), "incompatible", field);
  }
});

test("folder choices and server startup information are validated", () => {
  const full = { ...init, serverStartedAt: 123, folderPicker: true };
  assert.deepEqual(parse(full), full);
  assert.equal(parse({ ...full, serverStartedAt: "yesterday" }), "incompatible");
  const picked = { type: "folder-picked", requestId: "pick", folder: "/work" };
  assert.deepEqual(parse(picked), picked);
  assert.equal(parse({ ...picked, folder: 42 }), "incompatible");
  assert.equal(parse({ ...picked, requestId: undefined }), "incompatible");
});

test("an available update is validated", () => {
  const update = { version: "1.2.0", currentVersion: "1.1.0", command: "urakle update" };
  const message = { type: "update-available", update };
  assert.deepEqual(parse(message), message);
  for (const field of Object.keys(update)) {
    assert.equal(parse({ ...message, update: { ...update, [field]: 1 } }), "incompatible", field);
  }
});

test("known messages without their required fields are incompatible", () => {
  for (const type of ["update-available", "agents", "profiles", "profile-saved", "login", "limits", "models", "chat", "chat-created", "chat-deleted", "skills", "files", "new-chat-skills", "new-chat-files", "history", "event", "error"]) {
    assert.equal(parse({ type }), "incompatible", type);
  }
  assert.equal(parse({ type: "event", event: event({ type: "text" }) }), "incompatible");
  assert.equal(parse({ type: "event", event: { type: "text", text: "hi", chatId: "a" } }), "incompatible");
  assert.equal(parse({ type: "error", message: "Reload the page.", reload: true }), "incompatible");
});

test("custom profiles, supported agents and logins are validated", () => {
  const custom = { id: "mine", label: "Mine", agent: "kind-a", binaryPath: "/bin/agent", configFolder: "/work", problem: "missing" };
  const message = { type: "profiles", profiles: [{ ...profile, signedOut: true }], customProfiles: [custom] };
  assert.deepEqual(parse(message), message);
  const full = { ...init, customProfiles: [custom], supportedAgents: [{ kind: "kind-a", label: "A", takesConfigFolder: true }] };
  assert.deepEqual(parse(full), full);
  for (const field of Object.keys(custom)) {
    assert.equal(parse({ ...message, customProfiles: [{ ...custom, [field]: 1 }] }), "incompatible", field);
  }
  assert.equal(parse({ ...message, profiles: [{ ...profile, signedOut: false }] }), "incompatible");
  assert.equal(parse({ ...full, supportedAgents: [{ kind: "kind-a" }] }), "incompatible");
  for (const login of [{ type: "login", profileId: "first" }, { type: "login", profileId: "first", signedOut: true }]) {
    assert.deepEqual(parse(login), login);
  }
  assert.equal(parse({ type: "login", profileId: "first", signedOut: false }), "incompatible");
});

test("a models message lists a profile's models, or says that they are being checked or why the check failed", () => {
  const message = { type: "models", profileId: "first" };
  for (const listing of [{ models: [{ id: "a", label: "A" }] }, { checkingModels: true }, { modelsProblem: "offline" }]) {
    assert.deepEqual(parse({ ...message, ...listing }), { ...message, ...listing });
    const summary = { ...init, profiles: [{ ...profile, ...listing }] };
    assert.deepEqual(parse(summary), summary);
  }
  for (const broken of [{ models: [{}] }, { checkingModels: "yes" }, { modelsProblem: 1 }]) {
    assert.equal(parse({ ...message, ...broken }), "incompatible", JSON.stringify(broken));
  }
});

test("a skills list carries a name and invocation per skill and may say it is unavailable", () => {
  const skills = { type: "skills", chatId: "a", skills: [{ name: "review", invocation: "/review ", description: "Reviews" }] };
  assert.deepEqual(parse(skills), skills);
  assert.deepEqual(parse({ type: "skills", chatId: "a", skills: [], unavailable: true }), { type: "skills", chatId: "a", skills: [], unavailable: true });
  assert.equal(parse({ ...skills, unavailable: false }), "incompatible");
  for (const broken of [{ invocation: "/x " }, { name: "x" }, { name: "x", invocation: "/x ", description: 2 }]) {
    assert.equal(parse({ ...skills, skills: [broken] }), "incompatible", JSON.stringify(broken));
  }
});

test("lists for a new chat name its working folder, and skills their profile too", () => {
  const skills = { type: "new-chat-skills", profileId: "first", workingFolder: "/work", skills: [{ name: "review", invocation: "/review " }] };
  const files = { type: "new-chat-files", workingFolder: "/work", folder: "", entries: [{ name: "a.ts", kind: "file" }] };
  for (const message of [skills, { ...skills, skills: [], unavailable: true }, files, { ...files, entries: [], unavailable: "Missing." }]) {
    assert.deepEqual(parse(message), message);
  }
  for (const field of ["profileId", "workingFolder", "skills"]) assert.equal(parse({ ...skills, [field]: 1 }), "incompatible", field);
  for (const field of ["workingFolder", "folder", "entries"]) assert.equal(parse({ ...files, [field]: 1 }), "incompatible", field);
});

test("a file listing carries a folder and entries and may be cut short or unavailable", () => {
  const files = { type: "files", chatId: "a", folder: "src/", entries: [{ name: "lib", kind: "folder" }, { name: "a.ts", kind: "file" }] };
  assert.deepEqual(parse(files), files);
  assert.deepEqual(parse({ ...files, truncated: true }), { ...files, truncated: true });
  assert.deepEqual(parse({ ...files, entries: [], unavailable: "Missing." }), { ...files, entries: [], unavailable: "Missing." });
  assert.equal(parse({ ...files, truncated: false }), "incompatible");
  assert.equal(parse({ ...files, unavailable: true }), "incompatible");
  assert.equal(parse({ ...files, folder: undefined }), "incompatible");
  for (const broken of [{ name: "x" }, { kind: "file" }, { name: "x", kind: "link" }]) {
    assert.equal(parse({ ...files, entries: [broken] }), "incompatible", JSON.stringify(broken));
  }
});

test("a history page says whether it continues an earlier page and whether more follow", () => {
  const page = { type: "history", chatId: "a", events: [], continues: true, more: true };
  assert.deepEqual(parse(page), page);
  for (const flag of ["continues", "more"]) {
    for (const value of [false, "yes", 1, null]) assert.equal(parse({ ...page, [flag]: value }), "incompatible", `${flag} ${value}`);
  }
});

test("every kind of stored event passes live and in a history, including ones saved by older versions", () => {
  const bodies: StoredEventBody[] = [
    { type: "user", prompt: "hi" },
    { type: "user", prompt: "hi", requestId: "mine" },
    { type: "session", sessionId: "session" },
    { type: "text", text: "Hello" },
    { type: "text", text: "Hello", messageId: "first" },
    { type: "text-replaced", messageIds: ["first"] },
    { type: "tool-call", callId: "call", name: "Read" },
    ...[null, false, 0, "", { path: null, lines: [0, false] }].map(
      (input) => ({ type: "tool-call", callId: "call", name: "Read", input }) as const,
    ),
    { type: "tool-result", callId: "call", output: "", isError: false },
    { type: "error", message: "" },
    { type: "turn-end", reason: "completed", exitCode: 0 },
    { type: "turn-end", reason: "stopped", exitCode: null },
    { type: "turn-end", reason: "failed", exitCode: null, errorText: "" },
  ];
  const events = bodies.map((body, index) => JSON.parse(JSON.stringify(event(body, index + 1))) as unknown);
  assert.deepEqual(parse({ type: "history", chatId: "a", events }), { type: "history", chatId: "a", events });
  for (const sent of events) assert.deepEqual(parse({ type: "event", event: sent }), { type: "event", event: sent });
});

test("text deltas and statuses pass live but are left out of a history", () => {
  const bodies: ChatEventBody[] = [
    { type: "text-delta", text: "" },
    { type: "status", message: "Retrying" },
  ];
  const live = bodies.map((body) => event(body, 1));
  for (const sent of live) assert.deepEqual(parse({ type: "event", event: sent }), { type: "event", event: sent });
  const stored = [event({ type: "user", prompt: "hi" }, 1), event({ type: "text", text: "Hello" }, 2)];
  const events = [stored[0], ...live, stored[1]];
  assert.deepEqual(parse({ type: "history", chatId: "a", events }), { type: "history", chatId: "a", events: stored });
});

test("a history leaves out events this page cannot read and keeps the rest", () => {
  const readable = [event({ type: "user", prompt: "hi" }, 1), event({ type: "text", text: "Hello" }, 4)];
  const events = [readable[0], event({ type: "future-event" }, 2), event({ type: "text" }, 3), readable[1]];
  assert.deepEqual(parse({ type: "history", chatId: "a", events }), { type: "history", chatId: "a", events: readable });
});

test("named agents, sub-chats and agent answers are validated", () => {
  const agent = { id: "one", name: "review", profileId: "first" };
  const subChat = { ...chat, id: "b", parent: { chatId: "a", agentName: "review" } };
  const full = { ...init, agents: [{ ...agent, model: "m", effort: "high", description: "d", instructions: "i" }], chats: [chat, subChat] };
  assert.deepEqual(parse(full), full);
  for (const invalid of [{ ...agent, name: 1 }, { ...agent, profileId: undefined }, { ...agent, instructions: null }]) {
    assert.equal(parse({ type: "agents", agents: [invalid] }), "incompatible");
  }
  assert.equal(parse({ ...init, chats: [{ ...subChat, parent: { chatId: "a" } }] }), "incompatible");
  assert.equal(parse({ type: "agent-saved" }), "incompatible");
});

test("queued messages of a chat are validated", () => {
  const queue = [{ requestId: "one", prompt: "Hi" }, { requestId: "two", prompt: "", held: true }];
  const message = { type: "chat", chat: { ...chat, queue } };
  assert.deepEqual(parse(message), message);
  for (const invalid of [{}, { requestId: "one" }, { requestId: "one", prompt: "Hi", held: "yes" }]) {
    assert.equal(parse({ ...message, chat: { ...chat, queue: [invalid] } }), "incompatible");
  }
});

test("images of a sent or queued message are lists of names", () => {
  const sent = (images: unknown) => ({ type: "event", event: event({ type: "user", prompt: "look", images }) });
  const queued = (images: unknown) => ({ type: "chat", chat: { ...chat, queue: [{ requestId: "r", prompt: "look", images }] } });
  for (const message of [sent, queued]) {
    assert.deepEqual(parse(message(["one.png"])), message(["one.png"]));
    for (const images of [null, "one.png", [1]]) assert.equal(parse(message(images)), "incompatible", JSON.stringify(images));
  }
});

test("a task may carry images", () => {
  const started = (images: unknown) =>
    ({ type: "event", event: event({ type: "task-started", taskId: "t", agentName: "a", subChatId: "s", task: "Check", images }) });
  assert.deepEqual(parse(started(["one.png"])), started(["one.png"]));
  assert.equal(parse(started("one.png")), "incompatible");
});
