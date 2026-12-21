import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import type { ChatEventBody } from "@urakle/protocol";
import { openSqliteStore, type Store, type StoredEventBody } from "./index.ts";
import { migrations, schemaVersion } from "./migrations.ts";

let folder: string;
let dbPath: string;
const openStores: Store[] = [];

function open(): Store {
  const store = openSqliteStore(dbPath);
  openStores.push(store);
  return store;
}

function reopen(store: Store): Store {
  store.close();
  openStores.splice(openStores.indexOf(store), 1);
  return open();
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-store-"));
  dbPath = join(folder, "data", "nested", "urakle.sqlite");
});

afterEach(() => {
  openStores.splice(0).forEach((store) => store.close());
  rmSync(folder, { recursive: true, force: true });
});

const newChat = { profileId: "some-profile", workingFolder: "/work/folder" };

test("creates the parent folder of the database", () => {
  open();
  assert.ok(existsSync(dbPath));
});

test("creates, gets and lists chats, newest first", () => {
  const store = open();
  const first = store.createChat(newChat);
  const second = store.createChat({ ...newChat, title: "Second" });
  assert.deepEqual(first, { id: first.id, title: "", ...newChat, status: "idle" });
  assert.equal(second.title, "Second");
  assert.notEqual(first.id, second.id);
  assert.deepEqual(store.getChat(first.id), first);
  assert.deepEqual(store.listChats(), [second, first]);
  assert.equal(store.getChat("missing"), undefined);
});

test("sets session id, title and status", () => {
  const store = open();
  const chat = store.createChat(newChat);
  store.setSessionId(chat.id, "session-1");
  store.setTitle(chat.id, "Renamed");
  store.setStatus(chat.id, "running");
  assert.deepEqual(store.getChat(chat.id), {
    ...chat,
    sessionId: "session-1",
    title: "Renamed",
    status: "running",
  });
  store.setSessionId(chat.id, undefined);
  assert.equal(store.getChat(chat.id)?.sessionId, undefined);
});

test("updating an unknown chat is an error", () => {
  const store = open();
  const expected = { message: 'Unknown chat "missing"' };
  assert.throws(() => store.setSessionId("missing", "session"), expected);
  assert.throws(() => store.setTitle("missing", "title"), expected);
  assert.throws(() => store.setStatus("missing", "idle"), expected);
  assert.throws(() => store.appendEvent("missing", { type: "user", prompt: "hi" }), expected);
});

const turn: StoredEventBody[] = [
  { type: "user", prompt: "hello" },
  { type: "session", sessionId: "session-1" },
  { type: "text", text: "Hi there" },
  { type: "text", text: "Half an ans", messageId: "message-1" },
  { type: "text-replaced", messageIds: ["message-1"] },
  { type: "tool-call", callId: "call-1", name: "Read", input: { path: "a.txt", lines: [1, 2] } },
  { type: "tool-result", callId: "call-1", output: "contents", isError: false },
  { type: "error", message: "something went wrong" },
  { type: "turn-end", reason: "completed", exitCode: 0 },
  { type: "turn-end", reason: "failed", exitCode: 1, errorText: "boom" },
];

test("appends events and reloads them in order after reopening", () => {
  let store = open();
  const chat = store.createChat(newChat);
  const other = store.createChat(newChat);
  store.appendEvent(other.id, { type: "user", prompt: "elsewhere" });
  const appended = turn.map((body) => store.appendEvent(chat.id, body));

  assert.deepEqual(
    appended.map(({ seq }) => seq),
    turn.map((_, index) => index + 1),
  );
  appended.forEach((event, index) => {
    assert.equal(event.chatId, chat.id);
    assert.equal(typeof event.timestamp, "number");
    assert.ok(event.timestamp >= (appended[index - 1]?.timestamp ?? 0));
  });

  store = reopen(store);
  const reloaded = store.listEvents(chat.id);
  assert.deepEqual(reloaded, appended);
  assert.deepEqual(
    reloaded.map(({ chatId, seq, timestamp, ...body }) => body),
    turn,
  );
  assert.deepEqual(store.listEvents(other.id).map(({ seq }) => seq), [1]);
  assert.deepEqual(store.listEvents("missing"), []);
});

test("keeps an undefined tool-call input after reopening", () => {
  let store = open();
  const chat = store.createChat(newChat);
  const body: StoredEventBody = { type: "tool-call", callId: "call-1", name: "Ping", input: undefined };
  const appended = store.appendEvent(chat.id, body);
  assert.ok("input" in appended);

  store = reopen(store);
  const [reloaded] = store.listEvents(chat.id);
  assert.deepEqual(reloaded, appended);
  assert.ok(reloaded && "input" in reloaded);
  const { chatId, seq, timestamp, ...reloadedBody } = reloaded;
  assert.deepEqual(reloadedBody, body);
});

test("never stores text deltas", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const liveEvents: ChatEventBody[] = [
    { type: "text-delta", text: "Hi" },
    { type: "status", message: "Reconnecting" },
  ];
  for (const event of liveEvents) {
    assert.throws(() => store.appendEvent(chat.id, event as StoredEventBody), {
      message: "Text deltas and statuses are sent live and never stored",
    });
  }
  assert.deepEqual(store.listEvents(chat.id), []);
});

test("resets chats left running to idle on reopen", () => {
  let store = open();
  const running = store.createChat(newChat);
  const idle = store.createChat(newChat);
  store.setSessionId(running.id, "session-1");
  store.setStatus(running.id, "running");

  store = reopen(store);
  assert.deepEqual(store.getChat(running.id), { ...running, sessionId: "session-1", status: "idle" });
  assert.deepEqual(store.getChat(idle.id), idle);
});

test("migrates a new database to the latest schema version and keeps it on reopen", () => {
  let store = open();
  store.createChat(newChat);
  store = reopen(store);
  assert.equal(store.listChats().length, 1);

  const db = new DatabaseSync(dbPath);
  try {
    assert.equal(schemaVersion(db), migrations.length);
  } finally {
    db.close();
  }
});

test("refuses a database from a newer version", () => {
  openSqliteStore(dbPath).close();
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA user_version = ${migrations.length + 1}`);
  db.close();
  assert.throws(() => openSqliteStore(dbPath), {
    message: `The database schema version ${migrations.length + 1} is newer than this version of urakle supports (${migrations.length})`,
  });
});
