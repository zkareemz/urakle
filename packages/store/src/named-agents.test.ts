import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { openSqliteStore, type Store } from "./index.ts";
import { migrations } from "./migrations.ts";

let folder: string;
let dbPath: string;
let store: Store;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-agents-"));
  dbPath = join(folder, "urakle.sqlite");
  store = openSqliteStore(dbPath);
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function reopen(): void {
  store.close();
  store = openSqliteStore(dbPath);
}

function eventsOf(chatId: string) {
  return store.listEventPage(chatId, 0, { maxEvents: 100, maxBytes: Infinity }).events;
}

test("agents are saved, changed, listed by name and deleted", () => {
  const review = store.saveAgent({ name: "review", profileId: "p", model: "m", effort: "high", description: " Finds bugs ", instructions: " " });
  assert.deepEqual(review, { id: review.id, name: "review", profileId: "p", model: "m", effort: "high", description: "Finds bugs" });
  const fix = store.saveAgent({ name: "fix", profileId: "p" });
  reopen();
  assert.deepEqual(store.listAgents(), [fix, review]);
  const renamed = store.saveAgent({ id: review.id, name: "check", profileId: "q" });
  assert.deepEqual(store.listAgents(), [renamed, fix]);
  store.deleteAgent(fix.id);
  assert.deepEqual(store.listAgents(), [{ id: review.id, name: "check", profileId: "q" }]);
  assert.throws(() => store.deleteAgent(fix.id), /no longer exists/);
  assert.throws(() => store.saveAgent({ id: fix.id, name: "fix", profileId: "p" }), /no longer exists/);
});

test("names must be unique and usable as #name", () => {
  const first = store.saveAgent({ name: "a-1_b", profileId: "p" });
  store.saveAgent({ name: "x".repeat(40), profileId: "p" });
  assert.throws(() => store.saveAgent({ name: "a-1_b", profileId: "p" }), /already exists/);
  assert.equal(store.saveAgent({ ...first, effort: "low" }).effort, "low");
  for (const name of ["", "1a", "-a", "Review", "a b", "a.b", "#a", "a\n", "x".repeat(41)]) {
    assert.throws(() => store.saveAgent({ name, profileId: "p" }), /Choose a name/, JSON.stringify(name));
  }
});

test("sub-chats keep their parent and are deleted with the main chat only", () => {
  const main = store.createChat({ profileId: "p", workingFolder: folder });
  const other = store.createChat({ profileId: "p", workingFolder: folder });
  const parent = { chatId: main.id, agentName: "review" };
  const sub = store.createChat({ profileId: "p", workingFolder: folder, title: "Check", parent });
  store.appendEvent(sub.id, { type: "text", text: "hi" });
  reopen();
  assert.deepEqual(store.getChat(sub.id)?.parent, parent);
  assert.equal(store.getChat(main.id)?.parent, undefined);
  store.deleteChat(main.id);
  assert.deepEqual(store.listChats().map(({ id }) => id), [other.id]);
});

test("the note hash lasts until the session is forgotten", () => {
  const { id } = store.createChat({ profileId: "p", workingFolder: folder });
  assert.equal(store.getNoteHash(id), undefined);
  store.setNoteHash(id, "hash");
  store.setSessionId(id, "session");
  reopen();
  assert.equal(store.getNoteHash(id), "hash");
  store.setSessionId(id, undefined);
  assert.equal(store.getNoteHash(id), undefined);
});

test("tasks left open are ended as failed once, and finished ones are left alone", () => {
  const { id } = store.createChat({ profileId: "p", workingFolder: folder });
  const start = { type: "task-started", agentName: "review", subChatId: "s", task: "Check" } as const;
  store.appendEvent(id, { ...start, taskId: "done" });
  store.appendEvent(id, { type: "task-ended", taskId: "done", reason: "completed" });
  store.appendEvent(id, { ...start, taskId: "open" });
  store.close();
  const db = new DatabaseSync(dbPath);
  db.prepare("INSERT INTO events VALUES (?, 9, 0, 'task-started', '{broken')").run(id);
  db.close();
  store = openSqliteStore(dbPath);
  reopen();
  const ends = eventsOf(id).filter((event) => event.type === "task-ended");
  assert.deepEqual(ends.map(({ taskId, reason }) => [taskId, reason]), [["done", "completed"], ["open", "failed"]]);
});

function createDatabase(version: number, sql: string): void {
  store.close();
  rmSync(dbPath);
  const db = new DatabaseSync(dbPath);
  for (const step of migrations.slice(0, version)) db.exec(step);
  db.exec(`PRAGMA user_version = ${version}; ${sql}`);
  db.close();
  store = openSqliteStore(dbPath);
}

test("a database from before named agents is upgraded with its chats", () => {
  createDatabase(2, "INSERT INTO chats VALUES ('old', 'Old chat', 'p', '/work', 'session', 'idle', 1, 'm', NULL)");
  assert.deepEqual(store.listChats(), [
    { id: "old", title: "Old chat", profileId: "p", workingFolder: "/work", status: "idle", model: "m", sessionId: "session" },
  ]);
  assert.deepEqual(store.listAgents(), []);
  assert.equal(store.queueMessage("old", { requestId: "one", prompt: "Hi" }).queue?.length, 1);
});

test("a database from before queued messages keeps its agents, sub-chats and tasks", () => {
  const task = { type: "task-started", taskId: "t1", agentName: "review", subChatId: "sub", task: "Check" };
  createDatabase(3, `
    INSERT INTO named_agents VALUES ('a', 'review', 'p', 'm', 'high', 'Finds bugs', 'Never edit');
    INSERT INTO chats VALUES ('main', '', 'p', '/work', 's1', 'idle', 1, NULL, NULL, NULL, NULL, 'note');
    INSERT INTO chats VALUES ('sub', 'Check', 'p', '/work', 's2', 'idle', 2, 'm', 'high', 'main', 'review', NULL);
    INSERT INTO events VALUES ('main', 1, 0, 'user', '{"type":"user","prompt":"Use #review"}');
    INSERT INTO events VALUES ('main', 2, 0, 'task-started', '${JSON.stringify(task)}');
    INSERT INTO events VALUES ('main', 3, 0, 'task-ended', '{"type":"task-ended","taskId":"t1","reason":"completed"}');
    INSERT INTO events VALUES ('main', 4, 0, 'turn-end', '{"type":"turn-end","reason":"completed","exitCode":0}');
  `);
  assert.deepEqual(store.listAgents().map(({ name, instructions }) => [name, instructions]), [["review", "Never edit"]]);
  assert.deepEqual(store.getChat("sub")?.parent, { chatId: "main", agentName: "review" });
  assert.equal(store.getNoteHash("main"), "note");
  assert.deepEqual(store.listTasks("main"), [task]);
  assert.equal(eventsOf("main").length, 4);
  assert.equal(store.getChat("main")?.queue, undefined);
});

test("a database from before images keeps its queued messages, held as after any restart", () => {
  createDatabase(4, `
    INSERT INTO chats VALUES ('main', '', 'p', '/work', 's1', 'idle', 1, NULL, NULL, NULL, NULL, NULL);
    INSERT INTO queued_messages (chat_id, request_id, prompt, held) VALUES ('main', 'one', 'Hi', 0);
  `);
  assert.deepEqual(store.getChat("main")?.queue, [{ requestId: "one", prompt: "Hi", held: true }]);
  assert.deepEqual(store.listImages(), []);
});

test("tasks are listed per chat, oldest first, without damaged ones", () => {
  const [first, second] = [1, 2].map(() => store.createChat({ profileId: "p", workingFolder: folder }).id) as [string, string];
  const task = (taskId: string) => ({ type: "task-started", taskId, agentName: "review", subChatId: "s", task: "Check" }) as const;
  store.appendEvent(first, task("one"));
  store.appendEvent(second, task("elsewhere"));
  store.appendEvent(first, task("two"));
  store.close();
  const db = new DatabaseSync(dbPath);
  db.prepare("INSERT INTO events VALUES (?, 9, 0, 'task-started', '{broken')").run(first);
  db.close();
  store = openSqliteStore(dbPath);
  assert.deepEqual(store.listTasks(first), [task("one"), task("two")]);
});
