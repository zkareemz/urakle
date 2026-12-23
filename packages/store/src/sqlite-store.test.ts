import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { ChatEventBody, JsonValue, StoredEventBody } from "@urakle/protocol";
import { openSqliteStore, type EventPage, type PageLimits, type Store } from "./index.ts";
import { migrate, migrations, schemaVersion } from "./migrations.ts";

let folder: string;
let dbPath: string;
const openStores: Store[] = [];
const children: ChildProcess[] = [];
const storeEntry = pathToFileURL(join(import.meta.dirname, "index.ts")).href;

function open(): Store {
  const store = openSqliteStore(dbPath);
  openStores.push(store);
  return store;
}

function close(store: Store): void {
  store.close();
  openStores.splice(openStores.indexOf(store), 1);
}

function reopen(store: Store): Store {
  close(store);
  return open();
}

function listEvents(store: Store, chatId: string) {
  return store.listEventPage(chatId, 0, { maxEvents: Number.MAX_SAFE_INTEGER, maxBytes: Infinity }).events;
}

function markRunning(chatId: string): void {
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE chats SET status = 'running' WHERE id = ?").run(chatId);
  db.close();
}

function inUse(path: string) {
  return { name: "DatabaseInUseError", message: `The database ${path} is already open elsewhere` };
}

type ChildOpener = { child: ChildProcess; result: Promise<string> };

function openInChild(path: string): ChildOpener {
  const script = `import { openSqliteStore } from ${JSON.stringify(storeEntry)};
let result;
try {
  const store = openSqliteStore(${JSON.stringify(path)});
  const chat = store.createChat({ profileId: "some-profile", workingFolder: "/work/folder" });
  store.beginTurn(chat.id, { type: "user", prompt: "hello" });
  setInterval(() => store.getChat(chat.id), 1000);
  result = "owner " + chat.id;
} catch (error) {
  setInterval(() => {}, 1000);
  result = "refused " + error.message;
}
console.log(result);`;
  const child = spawn(process.execPath, ["--conditions=development", "--input-type=module", "--eval", script], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  children.push(child);
  const result = new Promise<string>((resolve, reject) => {
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (text: string) => {
      output += text;
      if (output.endsWith("\n")) resolve(output.trim());
    });
    child.once("exit", () => reject(new Error(`The child process ended early: ${output}`)));
  });
  return { child, result };
}

async function forceKill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-store-"));
  dbPath = join(folder, "data", "nested", "urakle.sqlite");
});

afterEach(async () => {
  openStores.splice(0).forEach((store) => store.close());
  await Promise.all(children.splice(0).map(forceKill));
  rmSync(folder, { recursive: true, force: true });
});

const newChat = { profileId: "some-profile", workingFolder: "/work/folder" };

test("deleting an idle chat removes its events and preserves other chats across restart", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const other = store.createChat(newChat);
  const kept = store.appendEvent(other.id, { type: "text", text: "keep" });
  store.beginTurn(chat.id, { type: "user", prompt: "hello", requestId: "one" });
  assert.throws(() => store.deleteChat(chat.id), /running/);
  assert.ok(store.hasPrompt(chat.id, "one"));
  store.saveSession(chat.id, { type: "session", sessionId: "sample" });
  store.endTurn(chat.id, { type: "turn-end", reason: "completed", exitCode: 0 });
  store.deleteChat(chat.id);
  assert.throws(() => store.deleteChat(chat.id), /Unknown chat/);
  const next = reopen(store);
  assert.equal(next.getChat(chat.id), undefined);
  assert.deepEqual(listEvents(next, chat.id), []);
  assert.deepEqual(next.listChats(), [other]);
  assert.deepEqual(listEvents(next, other.id), [kept]);
});

test("upgrades chats without model settings and retains new settings across restarts", () => {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  migrate(db, migrations.slice(0, 1));
  db.exec("INSERT INTO chats VALUES ('old', 'Older chat', 'p', '/work', 'session', 'idle', 0)");
  db.close();
  const store = open();
  const old = store.getChat("old");
  assert.deepEqual(old, {
    id: "old", title: "Older chat", profileId: "p", workingFolder: "/work", sessionId: "session", status: "idle",
  });
  const chat = store.createChat({ ...newChat, model: "custom", effort: "medium" });
  const modelOnly = store.createChat({ ...newChat, model: "fixed" });
  const next = reopen(store);
  assert.deepEqual(next.listChats(), [modelOnly, chat, old]);
  assert.equal(next.getChat(chat.id)?.effort, "medium");
  assert.equal(next.getChat(modelOnly.id)?.model, "fixed");
});

test("creates the parent folder of the database", () => {
  open();
  assert.ok(existsSync(dbPath));
});

const posixModes = { skip: process.platform === "win32" ? "Windows has no POSIX file modes" : false };

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

function withUmask<T>(mask: number, action: () => T): T {
  const previous = process.umask(mask);
  try {
    return action();
  } finally {
    process.umask(previous);
  }
}

test("creates new folders, the database and its journal for the owner only, under any umask", posixModes, () => {
  for (const mask of [0o000, 0o022, 0o077]) {
    const path = join(folder, `umask-${mask.toString(8)}`, "nested", "urakle.sqlite");
    const modes = withUmask(mask, () => {
      const store = openSqliteStore(path);
      openStores.push(store);
      store.beginTurn(store.createChat(newChat).id, { type: "user", prompt: "hello" });
      return [dirname(dirname(path)), dirname(path), path, `${path}-journal`].map(modeOf);
    });
    assert.deepEqual(modes, [0o700, 0o700, 0o600, 0o600], `umask ${mask.toString(8)}`);
  }
});

test("SQLite gives a write-ahead log and its shared memory file the database's owner-only mode", posixModes, () => {
  openSqliteStore(dbPath).close();
  withUmask(0o000, () => {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("CREATE TABLE probe (value)");
      assert.deepEqual([modeOf(`${dbPath}-wal`), modeOf(`${dbPath}-shm`)], [0o600, 0o600]);
    } finally {
      db.close();
    }
  });
});

test("leaves the modes of an existing folder and database as they are", posixModes, () => {
  mkdirSync(dirname(dbPath), { recursive: true });
  chmodSync(dirname(dbPath), 0o755);
  openSqliteStore(dbPath).close();
  chmodSync(dbPath, 0o644);
  open();
  assert.deepEqual([modeOf(dirname(dbPath)), modeOf(dbPath)], [0o755, 0o644]);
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
  store.beginTurn(chat.id, { type: "user", prompt: "hello" });
  assert.deepEqual(store.getChat(chat.id), {
    ...chat,
    sessionId: "session-1",
    title: "Renamed",
    status: "running",
  });
  store.setSessionId(chat.id, undefined);
  assert.equal(store.getChat(chat.id)?.sessionId, undefined);
});

test("a turn gives its chat a title only if it has none, and only if the turn is saved", () => {
  const store = open();
  const prompt = { type: "user", prompt: "hello" } as const;
  const chat = store.createChat(newChat);
  assert.throws(() => store.beginTurn(chat.id, { ...prompt, prompt: 1n as unknown as string }, "Lost"));
  assert.equal(store.getChat(chat.id)?.title, "");
  assert.equal(store.beginTurn(chat.id, prompt).chat.title, "");
  assert.equal(store.beginTurn(chat.id, prompt, "First").chat.title, "First");
  assert.equal(store.beginTurn(chat.id, prompt, "Second").chat.title, "First");
});

test("updating an unknown chat is an error", () => {
  const store = open();
  const expected = { message: 'Unknown chat "missing"' };
  assert.throws(() => store.setSessionId("missing", "session"), expected);
  assert.throws(() => store.setTitle("missing", "title"), expected);
  assert.throws(() => store.beginTurn("missing", { type: "user", prompt: "hi" }), expected);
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
  store.appendEvent(other.id, { type: "text", text: "elsewhere" });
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
  const reloaded = listEvents(store, chat.id);
  assert.deepEqual(reloaded, appended);
  assert.deepEqual(
    reloaded.map(({ chatId, seq, timestamp, ...body }) => body),
    turn,
  );
  assert.deepEqual(listEvents(store, other.id).map(({ seq }) => seq), [1]);
  assert.deepEqual(listEvents(store, "missing"), []);
});

test("tool-call inputs are the same when appended, reloaded and sent as JSON", () => {
  let store = open();
  const chat = store.createChat(newChat);
  const call = { type: "tool-call", callId: "call-1", name: "Ping" } as const;
  const inputs: JsonValue[] = [null, false, 0, "", [], {}, { path: null, lines: [0, false, { deep: [null, ""] }] }];
  const bodies: StoredEventBody[] = [call, ...inputs.map((input) => ({ ...call, input }))];
  const appended = bodies.map((body) => store.appendEvent(chat.id, body));
  const withUndefined = store.appendEvent(chat.id, { ...call, input: undefined });

  store = reopen(store);
  const reloaded = listEvents(store, chat.id);
  assert.deepEqual(reloaded, [...appended, withUndefined]);
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded)), reloaded);
  assert.deepEqual(
    reloaded.map(({ chatId, seq, timestamp, ...body }) => body),
    [...bodies, call],
  );
});

test("refuses tool-call inputs that JSON cannot hold and stores nothing", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const cycle: Record<string, unknown> = {};
  cycle.list = [cycle];
  const unsupported = [
    { path: undefined },
    [1, undefined],
    new Array(1),
    () => {},
    { run: () => {} },
    Symbol("s"),
    1n,
    { size: 1n },
    NaN,
    { size: Infinity },
    [-Infinity],
    new Date(0),
    new Map([["a", 1]]),
    cycle,
  ];
  for (const input of unsupported) {
    const body = { type: "tool-call", callId: "call-1", name: "Ping", input } as StoredEventBody;
    assert.throws(() => store.appendEvent(chat.id, body), {
      message: 'The input of the tool call "Ping" cannot be saved as JSON',
    });
  }
  assert.deepEqual(listEvents(store, chat.id), []);
});

test("stores a tool-call input that holds the same object twice", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const shared = { line: 1 };
  store.appendEvent(chat.id, { type: "tool-call", callId: "call-1", name: "Ping", input: [shared, shared] });
  const [event] = listEvents(store, chat.id);
  assert.deepEqual(event?.type === "tool-call" && event.input, [{ line: 1 }, { line: 1 }]);
});

test("finds a stored prompt by chat and request id after reopening", () => {
  let store = open();
  const chat = store.createChat(newChat);
  const other = store.createChat(newChat);
  store.appendEvent(chat.id, { type: "user", prompt: "hello", requestId: "request-1" });

  store = reopen(store);
  assert.equal(store.hasPrompt(chat.id, "request-1"), true);
  assert.equal(store.hasPrompt(chat.id, "request-2"), false);
  assert.equal(store.hasPrompt(other.id, "request-1"), false);
});

test("loads prompts that were stored without a request id", () => {
  let store = open();
  const chat = store.createChat(newChat);
  store.appendEvent(chat.id, { type: "user", prompt: "old" });

  store = reopen(store);
  const [old] = listEvents(store, chat.id);
  assert.deepEqual(old, { type: "user", prompt: "old", chatId: chat.id, seq: 1, timestamp: old?.timestamp });
  assert.equal(store.hasPrompt(chat.id, "request-1"), false);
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
  assert.deepEqual(listEvents(store, chat.id), []);
});

test("resets chats left running to idle on reopen", () => {
  let store = open();
  const running = store.createChat(newChat);
  const idle = store.createChat(newChat);
  store.setSessionId(running.id, "session-1");
  store.beginTurn(running.id, { type: "user", prompt: "hello" });

  store = reopen(store);
  assert.deepEqual(store.getChat(running.id), { ...running, sessionId: "session-1", status: "idle" });
  assert.deepEqual(store.getChat(idle.id), idle);
});

const interruptedEnd = {
  type: "turn-end",
  reason: "failed",
  exitCode: null,
  errorText: "The turn was interrupted: urakle stopped before it ended.",
} as const;
const injectedError = "injected write failure";

function bodies(store: Store, chatId: string) {
  return listEvents(store, chatId).map(({ chatId: _chatId, seq: _seq, timestamp: _timestamp, ...body }) => body);
}

function openWithFailureSwitches(): Store {
  openSqliteStore(dbPath).close();
  const db = new DatabaseSync(dbPath);
  const fail = `BEGIN SELECT RAISE(ABORT, '${injectedError}'); END;`;
  db.exec(`
    CREATE TRIGGER fail_event BEFORE INSERT ON events
      WHEN (SELECT title FROM chats WHERE id = NEW.chat_id) = 'fail:' || NEW.type ${fail}
    CREATE TRIGGER fail_status BEFORE UPDATE OF status ON chats
      WHEN NEW.title = 'fail:' || NEW.status ${fail}
    CREATE TRIGGER fail_session_id BEFORE UPDATE OF session_id ON chats
      WHEN NEW.title = 'fail:session-id' ${fail}
  `);
  db.close();
  return open();
}

test("begins a turn, saves its session and ends it, each together with its chat change", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const prompt = store.beginTurn(chat.id, { type: "user", prompt: "hello", requestId: "request-1" });
  assert.deepEqual(prompt, {
    event: {
      type: "user",
      prompt: "hello",
      requestId: "request-1",
      chatId: chat.id,
      seq: 1,
      timestamp: prompt.event.timestamp,
    },
    chat: { ...chat, status: "running" },
  });
  const session = store.saveSession(chat.id, { type: "session", sessionId: "session-1" });
  assert.deepEqual(session.chat, { ...chat, status: "running", sessionId: "session-1" });
  assert.equal(session.event.seq, 2);
  const end = store.endTurn(chat.id, { type: "turn-end", reason: "completed", exitCode: 0 });
  assert.deepEqual(end.chat, { ...chat, status: "idle", sessionId: "session-1" });
  assert.deepEqual(listEvents(store, chat.id), [prompt.event, session.event, end.event]);
  assert.deepEqual(store.getChat(chat.id), end.chat);
});

test("a failed write in a turn's paired changes saves neither part", () => {
  const store = openWithFailureSwitches();
  const chat = store.createChat(newChat);
  const operations = {
    user: () => store.beginTurn(chat.id, { type: "user", prompt: "hello" }),
    running: () => store.beginTurn(chat.id, { type: "user", prompt: "hello" }),
    session: () => store.saveSession(chat.id, { type: "session", sessionId: "session-1" }),
    "session-id": () => store.saveSession(chat.id, { type: "session", sessionId: "session-1" }),
    "turn-end": () => store.endTurn(chat.id, { type: "turn-end", reason: "completed", exitCode: 0 }),
    idle: () => store.endTurn(chat.id, { type: "turn-end", reason: "completed", exitCode: 0 }),
  };
  for (const [write, operation] of Object.entries(operations)) {
    if (write === "session") store.beginTurn(chat.id, { type: "user", prompt: "hello" });
    store.setTitle(chat.id, `fail:${write}`);
    const before = { chat: store.getChat(chat.id), events: listEvents(store, chat.id) };
    assert.throws(operation, { message: injectedError }, write);
    assert.deepEqual({ chat: store.getChat(chat.id), events: listEvents(store, chat.id) }, before, write);
    store.setTitle(chat.id, "");
  }
});

test("the paired changes refuse an unknown chat", () => {
  const store = open();
  const expected = { message: 'Unknown chat "missing"' };
  assert.throws(() => store.beginTurn("missing", { type: "user", prompt: "hi" }), expected);
  assert.throws(() => store.saveSession("missing", { type: "session", sessionId: "session-1" }), expected);
  assert.throws(() => store.endTurn("missing", { type: "turn-end", reason: "completed", exitCode: 0 }), expected);
});

test("closes each interrupted turn once on open, with a failed turn-end, and sets its chat idle", () => {
  let store = open();
  const running = store.createChat(newChat);
  store.beginTurn(running.id, { type: "user", prompt: "hello", requestId: "request-1" });
  store.saveSession(running.id, { type: "session", sessionId: "session-1" });
  const unmarked = store.createChat(newChat);
  store.appendEvent(unmarked.id, { type: "user", prompt: "saved by an older version" });
  const finished = store.createChat(newChat);
  store.beginTurn(finished.id, { type: "user", prompt: "hello" });
  store.endTurn(finished.id, { type: "turn-end", reason: "completed", exitCode: 0 });
  const finishedEvents = listEvents(store, finished.id);
  const empty = store.createChat(newChat);
  close(store);
  markRunning(empty.id);

  store = open();
  assert.deepEqual(bodies(store, running.id), [
    { type: "user", prompt: "hello", requestId: "request-1" },
    { type: "session", sessionId: "session-1" },
    interruptedEnd,
  ]);
  assert.deepEqual(bodies(store, unmarked.id), [{ type: "user", prompt: "saved by an older version" }, interruptedEnd]);
  assert.deepEqual(listEvents(store, finished.id), finishedEvents);
  assert.deepEqual(listEvents(store, empty.id), []);
  assert.deepEqual(
    store.listChats().map(({ status, sessionId }) => [status, sessionId]),
    [["idle", undefined], ["idle", undefined], ["idle", undefined], ["idle", "session-1"]],
  );

  const afterFirstOpen = store.listChats().map(({ id }) => listEvents(store, id));
  store = reopen(store);
  assert.deepEqual(store.listChats().map(({ id }) => listEvents(store, id)), afterFirstOpen);
});

test("refuses a second store on the same database and leaves its running chats running", () => {
  const owner = open();
  const chat = owner.createChat(newChat);
  owner.beginTurn(chat.id, { type: "user", prompt: "hello" });

  assert.throws(() => openSqliteStore(dbPath), inUse(dbPath));
  assert.equal(owner.getChat(chat.id)?.status, "running");
  owner.setTitle(chat.id, "Still writable");
});

test("refuses the same database through a linked folder or another spelling of its path", () => {
  open();
  const linked = join(folder, "linked");
  symlinkSync(join(folder, "data"), linked, "junction");
  const aliases = [
    join(linked, "nested", "urakle.sqlite"),
    [folder, "data", "nested", "..", "nested", "urakle.sqlite"].join(sep),
  ];
  for (const alias of aliases) {
    assert.throws(() => openSqliteStore(alias), inUse(alias));
  }
});

test("stores on different databases do not block each other", () => {
  const first = open();
  const second = openSqliteStore(join(folder, "other", "urakle.sqlite"));
  openStores.push(second);
  first.createChat(newChat);
  second.createChat(newChat);
  assert.equal(first.listChats().length, 1);
  assert.equal(second.listChats().length, 1);
});

test("only one of several processes that open the database at once gets it", async () => {
  const results = await Promise.all(Array.from({ length: 4 }, () => openInChild(dbPath).result));
  const owners = results.filter((result) => result.startsWith("owner "));
  assert.equal(owners.length, 1, results.join("\n"));
  assert.deepEqual(
    results.filter((result) => !result.startsWith("owner ")),
    Array(3).fill(`refused ${inUse(dbPath).message}`),
  );
});

test("takes over the database after its owner is force-killed and resets its running chats", async () => {
  const owner = openInChild(dbPath);
  const [role, chatId = ""] = (await owner.result).split(" ");
  assert.equal(role, "owner");
  assert.throws(() => openSqliteStore(dbPath), inUse(dbPath));

  await forceKill(owner.child);
  const store = open();
  assert.equal(store.getChat(chatId)?.status, "idle");
});

test("migrates a new database to the latest schema version and keeps it on reopen", () => {
  let store = open();
  store.createChat(newChat);
  store = reopen(store);
  assert.equal(store.listChats().length, 1);
  close(store);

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

type RawRow = { seq: number; type: string; body: string };

function insertRawRows(chatId: string, rows: RawRow[]): void {
  const db = new DatabaseSync(dbPath);
  try {
    const insert = db.prepare("INSERT INTO events (chat_id, seq, timestamp, type, body) VALUES (?, ?, ?, ?, ?)");
    for (const { seq, type, body } of rows) insert.run(chatId, seq, seq * 10, type, body);
  } finally {
    db.close();
  }
}

function rawRows(chatId: string): RawRow[] {
  const db = new DatabaseSync(dbPath);
  try {
    return db
      .prepare("SELECT seq, type, body FROM events WHERE chat_id = ? ORDER BY seq")
      .all(chatId)
      .map((row) => ({ seq: Number(row["seq"]), type: String(row["type"]), body: String(row["body"]) }));
  } finally {
    db.close();
  }
}

function unreadable(chatId: string, seq: number) {
  return {
    type: "error",
    message: `Part of this chat (event ${seq}) could not be read from the database. It is left unchanged there.`,
    chatId,
    seq,
    timestamp: seq * 10,
  };
}

function rowsOf(bodies: Record<string, unknown>[], firstSeq: number): RawRow[] {
  return bodies.map((body, index) => ({ seq: firstSeq + index, type: String(body.type), body: JSON.stringify(body) }));
}

test("flags each damaged event at its seq, keeps the events around it in order and leaves the rows as they are", () => {
  let store = open();
  const chat = store.createChat(newChat);
  close(store);
  const damaged: RawRow[] = [
    { seq: 2, type: "text", body: "{not json" },
    { seq: 3, type: "text", body: JSON.stringify({ type: "error", message: "type differs from its column" }) },
    { seq: 4, type: "text", body: JSON.stringify({ type: "text" }) },
    { seq: 5, type: "tool-result", body: JSON.stringify({ type: "tool-result", callId: "call-1", output: "" }) },
    { seq: 6, type: "turn-end", body: JSON.stringify({ type: "turn-end", reason: "failed", exitCode: 1 }) },
    { seq: 7, type: "user", body: JSON.stringify({ type: "user", prompt: 1 }) },
    { seq: 8, type: "text", body: "[]" },
    { seq: 9, type: "text", body: "null" },
    { seq: 10, type: "text", body: '"text"' },
  ];
  const good = [
    { type: "user", prompt: "hello", requestId: "request-1" },
    { type: "text", text: "Hi there" },
    { type: "turn-end", reason: "completed", exitCode: 0 },
  ];
  const rows = [...rowsOf(good.slice(0, 1), 1), ...damaged, ...rowsOf(good.slice(1), 11)];
  insertRawRows(chat.id, rows);

  store = open();
  const stamped = (body: Record<string, unknown>, seq: number) => ({ ...body, chatId: chat.id, seq, timestamp: seq * 10 });
  assert.deepEqual(listEvents(store, chat.id), [
    stamped(good[0] ?? {}, 1),
    ...damaged.map(({ seq }) => unreadable(chat.id, seq)),
    stamped(good[1] ?? {}, 11),
    stamped(good[2] ?? {}, 12),
  ]);
  close(store);
  assert.deepEqual(rawRows(chat.id), rows);
});

test("leaves out events of a kind this version does not know and live-only events found in the database", () => {
  let store = open();
  const chat = store.createChat(newChat);
  close(store);
  insertRawRows(chat.id, [
    ...rowsOf([{ type: "user", prompt: "hello" }], 1),
    ...rowsOf([{ type: "future-event", detail: { added: "later" } }, { type: "future-event" }], 2),
    ...rowsOf([{ type: "text-delta", text: "Hi" }, { type: "status", message: "Reconnecting" }, { type: "status" }], 4),
    ...rowsOf([{ type: "text", text: "Hi there" }, { type: "turn-end", reason: "completed", exitCode: 0 }], 7),
  ]);

  store = open();
  assert.deepEqual(
    listEvents(store, chat.id).map(({ seq, type }) => [seq, type]),
    [[1, "user"], [7, "text"], [8, "turn-end"]],
  );
});

test("a damaged prompt does not stop the search for a request id", () => {
  let store = open();
  const chat = store.createChat(newChat);
  store.appendEvent(chat.id, { type: "user", prompt: "hello", requestId: "request-1" });
  close(store);
  insertRawRows(chat.id, [
    { seq: 2, type: "user", body: "{not json" },
    { seq: 3, type: "user", body: "[]" },
    { seq: 4, type: "turn-end", body: JSON.stringify({ type: "turn-end", reason: "completed", exitCode: 0 }) },
  ]);

  store = open();
  assert.equal(store.hasPrompt(chat.id, "request-1"), true);
  assert.equal(store.hasPrompt(chat.id, "request-2"), false);
});

test("closes an interrupted turn on open when its rows are damaged", () => {
  let store = open();
  const damagedPrompt = store.createChat(newChat);
  const damagedReply = store.createChat(newChat);
  store.beginTurn(damagedReply.id, { type: "user", prompt: "hello" });
  close(store);
  insertRawRows(damagedPrompt.id, [{ seq: 1, type: "user", body: "{not json" }]);
  insertRawRows(damagedReply.id, [
    { seq: 2, type: "text", body: "{not json" },
    { seq: 3, type: "future-event", body: JSON.stringify({ type: "future-event" }) },
  ]);

  store = open();
  assert.deepEqual(listEvents(store, damagedPrompt.id).map(({ seq, type }) => [seq, type]), [[1, "error"], [2, "turn-end"]]);
  assert.deepEqual(bodies(store, damagedPrompt.id).at(-1), interruptedEnd);
  assert.deepEqual(listEvents(store, damagedReply.id).map(({ seq, type }) => [seq, type]), [
    [1, "user"],
    [2, "error"],
    [4, "turn-end"],
  ]);
  assert.deepEqual(bodies(store, damagedReply.id).at(-1), interruptedEnd);
  assert.deepEqual(store.listChats().map(({ status }) => status), ["idle", "idle"]);
});

function readAllPages(store: Store, chatId: string, limits: PageLimits, betweenPages = () => {}): EventPage[] {
  const pages = [store.listEventPage(chatId, 0, limits)];
  for (let page = pages[0]; page?.more; ) {
    betweenPages();
    page = store.listEventPage(chatId, page.lastSeq, limits);
    pages.push(page);
  }
  return pages;
}

function pageShape(pages: EventPage[]) {
  return pages.map(({ events, lastSeq, more }) => ({ seqs: events.map(({ seq }) => seq), lastSeq, more }));
}

test("reads events in pages by seq, at most a number of events each, the same as reading them all", () => {
  const store = open();
  const chat = store.createChat(newChat);
  for (let index = 1; index <= 7; index++) store.appendEvent(chat.id, { type: "text", text: `part ${index}` });

  const pages = readAllPages(store, chat.id, { maxEvents: 3, maxBytes: 1024 * 1024 });
  assert.deepEqual(pageShape(pages), [
    { seqs: [1, 2, 3], lastSeq: 3, more: true },
    { seqs: [4, 5, 6], lastSeq: 6, more: true },
    { seqs: [7], lastSeq: 7, more: false },
  ]);
  assert.deepEqual(pages.flatMap(({ events }) => events), listEvents(store, chat.id));
  assert.deepEqual(pageShape(readAllPages(store, chat.id, { maxEvents: 7, maxBytes: 1024 * 1024 })), [
    { seqs: [1, 2, 3, 4, 5, 6, 7], lastSeq: 7, more: true },
    { seqs: [], lastSeq: 7, more: false },
  ]);
  assert.deepEqual(store.listEventPage(store.createChat(newChat).id, 0, { maxEvents: 3, maxBytes: 1024 }), {
    events: [],
    lastSeq: 0,
    more: false,
  });
});

test("a page ends with the event that reaches its byte limit, and an event larger than the limit is read once", () => {
  const store = open();
  const chat = store.createChat(newChat);
  const maxBytes = 1000;
  for (const length of [300, 300, 300, 300, 10 * maxBytes, 300]) {
    store.appendEvent(chat.id, { type: "text", text: "é".repeat(length / 2) });
  }

  const pages = readAllPages(store, chat.id, { maxEvents: 100, maxBytes });
  assert.deepEqual(pageShape(pages), [
    { seqs: [1, 2, 3, 4], lastSeq: 4, more: true },
    { seqs: [5], lastSeq: 5, more: true },
    { seqs: [6], lastSeq: 6, more: false },
  ]);
  assert.deepEqual(pages.flatMap(({ events }) => events), listEvents(store, chat.id));
  for (const { events } of pages) {
    const sizes = events.map(({ chatId: _chatId, seq: _seq, timestamp: _timestamp, ...body }) =>
      Buffer.byteLength(JSON.stringify(body)),
    );
    assert.ok(sizes.slice(0, -1).reduce((sum, size) => sum + size, 0) < maxBytes, String(sizes));
  }
});

test("events appended between pages are read once each, in order, with no gaps", () => {
  const store = open();
  const chat = store.createChat(newChat);
  for (let index = 1; index <= 4; index++) store.appendEvent(chat.id, { type: "text", text: `before ${index}` });

  let added = 0;
  const pages = readAllPages(store, chat.id, { maxEvents: 2, maxBytes: 1024 * 1024 }, () => {
    if (added++ < 3) store.appendEvent(chat.id, { type: "text", text: `during ${added}` });
  });
  const seqs = pages.flatMap(({ events }) => events.map(({ seq }) => seq));
  assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pages.flatMap(({ events }) => events), listEvents(store, chat.id));
});

test("pages flag damaged events and skip unknown kinds without stopping early", () => {
  let store = open();
  const chat = store.createChat(newChat);
  close(store);
  insertRawRows(chat.id, [
    ...rowsOf([{ type: "text", text: "Hello" }], 1),
    ...rowsOf([{ type: "future-event" }, { type: "future-event" }, { type: "future-event" }], 2),
    { seq: 5, type: "text", body: "{not json" },
    ...rowsOf([{ type: "text", text: "Hi there" }], 6),
  ]);

  store = open();
  const pages = readAllPages(store, chat.id, { maxEvents: 2, maxBytes: 1024 * 1024 });
  assert.deepEqual(pageShape(pages), [
    { seqs: [1], lastSeq: 2, more: true },
    { seqs: [], lastSeq: 4, more: true },
    { seqs: [5, 6], lastSeq: 6, more: true },
    { seqs: [], lastSeq: 6, more: false },
  ]);
  assert.deepEqual(pages.flatMap(({ events }) => events), listEvents(store, chat.id));
  assert.deepEqual(pages[2]?.events[0], unreadable(chat.id, 5));
});

test("images are kept with sent and queued messages and listed per chat or for all, without damaged events", () => {
  const store = open();
  const [first, second] = [store.createChat(newChat).id, store.createChat(newChat).id];
  store.beginTurn(first, { type: "user", prompt: "look", images: ["a.png", "b.png"], requestId: "one" });
  store.queueMessage(first, { requestId: "two", prompt: "and this", images: ["c.png"] });
  store.beginTurn(second, { type: "user", prompt: "look", images: ["d.png"] });
  store.appendEvent(second, { type: "user", prompt: "no images" });
  close(store);
  const db = new DatabaseSync(dbPath);
  const insert = db.prepare("INSERT INTO events VALUES (?, ?, 0, 'user', ?)");
  insert.run(second, 98, "not json");
  insert.run(second, 99, '{"type":"user","prompt":"x","images":"d.png"}');
  db.close();

  const next = open();
  assert.deepEqual(next.getChat(first)?.queue, [{ requestId: "two", prompt: "and this", images: ["c.png"], held: true }]);
  assert.deepEqual(listEvents(next, first)[0], { ...listEvents(next, first)[0], images: ["a.png", "b.png"] });
  assert.deepEqual(next.listImages(first).sort(), ["a.png", "b.png", "c.png"]);
  assert.deepEqual(next.listImages(second), ["d.png"]);
  assert.deepEqual(next.listImages().sort(), ["a.png", "b.png", "c.png", "d.png"]);
  next.appendEvent(first, { type: "images", images: ["made.svg"] });
  next.appendEvent(first, { type: "images", images: ["tool.png"], callId: "call" });
  assert.deepEqual(next.listImages(first).sort(), ["a.png", "b.png", "c.png", "made.svg", "tool.png"]);
  assert.deepEqual(next.listMessagesWithImages(first), [{ prompt: "look", images: ["a.png", "b.png"] }]);
  assert.deepEqual(next.listMessagesWithImages(second), [{ prompt: "look", images: ["d.png"] }]);
  next.deleteChat(first);
  assert.deepEqual(next.listImages(), ["d.png"]);
});

test("the text of a deleted chat is gone from the database and its journal at once", () => {
  const store = open();
  const secret = "text-of-the-deleted-chat";
  const kept = store.createChat(newChat);
  const chat = store.createChat(newChat);
  for (const { id } of [kept, chat]) {
    store.beginTurn(id, { type: "user", prompt: id === chat.id ? secret : "kept" });
    for (let count = 0; count < 200; count++) {
      store.appendEvent(id, { type: "text", text: `${id === chat.id ? secret : "kept"} ${count} `.repeat(40) });
    }
    store.endTurn(id, { type: "turn-end", reason: "completed", exitCode: 0 });
  }
  const files = [dbPath, `${dbPath}-journal`];
  const holdsSecret = () => files.some((path) => existsSync(path) && readFileSync(path).includes(secret));
  assert.ok(holdsSecret());
  store.deleteChat(chat.id);
  assert.equal(holdsSecret(), false);
  assert.equal(listEvents(store, kept.id).length, 202);
});
