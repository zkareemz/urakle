import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { isStoredEventBody, parseServerMessage, type StoredEvent } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";

function listEvents(store: Store, chatId: string): StoredEvent[] {
  return store.listEventPage(chatId, 0, { maxEvents: Number.MAX_SAFE_INTEGER, maxBytes: Infinity }).events;
}

const readable: Record<string, unknown>[] = [
  { type: "user", prompt: "hi" },
  { type: "user", prompt: "hi", model: "custom", effort: "high" },
  { type: "user", prompt: "", requestId: "mine" },
  { type: "user", prompt: "hi", origin: "main-agent" },
  { type: "user", prompt: "hi", origin: "task-results" },
  { type: "task-started", taskId: "t", agentName: "review", subChatId: "s", task: "" },
  { type: "task-ended", taskId: "t", reason: "completed" },
  { type: "task-ended", taskId: "t", reason: "failed", errorText: "" },
  { type: "task-ended", taskId: "t", reason: "completed", images: ["a.png"] },
  { type: "task-ended", taskId: "t", reason: "failed", errorText: "", images: [] },
  { type: "images", images: ["a.png", "b.svg"] },
  { type: "images", images: ["a.png"], callId: "call" },
  { type: "images", images: ["a.png"], afterSeq: 2 },
  { type: "tool-call", callId: "call", name: "Run", delegation: true },
  { type: "session", sessionId: "session" },
  { type: "text", text: "Hello" },
  { type: "text", text: "", messageId: "first" },
  { type: "text-replaced", messageIds: [] },
  { type: "text-replaced", messageIds: ["first", "second"] },
  { type: "tool-call", callId: "call", name: "Read" },
  ...[null, false, 0, "", [], {}, { path: null, lines: [0, false] }].map((input) => ({
    type: "tool-call",
    callId: "call",
    name: "Read",
    input,
  })),
  { type: "tool-result", callId: "call", output: "", isError: false },
  { type: "tool-result", callId: "call", output: "boom", isError: true },
  { type: "tool-result", callId: "call", output: "", isError: true, interrupted: true },
  { type: "error", message: "" },
  { type: "turn-end", reason: "completed", exitCode: 0 },
  { type: "turn-end", reason: "stopped", exitCode: null },
  { type: "turn-end", reason: "failed", exitCode: 1, errorText: "" },
  { type: "text", text: "Hello", addedLater: true },
];

const unreadable: Record<string, unknown>[] = [
  {},
  { type: 1 },
  { type: "toString" },
  { type: "future-event" },
  { type: "text-delta", text: "Hi" },
  { type: "status", message: "Reconnecting" },
  { type: "user" },
  { type: "user", prompt: 1 },
  { type: "user", prompt: "hi", requestId: null },
  { type: "user", prompt: "hi", model: null },
  { type: "user", prompt: "hi", effort: 2 },
  { type: "user", prompt: "hi", origin: "someone" },
  { type: "task-started", taskId: "t", agentName: "review", subChatId: "s" },
  { type: "task-ended", taskId: "t", reason: "failed" },
  { type: "task-ended", taskId: "t", reason: "unknown" },
  { type: "task-ended", taskId: "t", reason: "completed", images: "a.png" },
  { type: "images" },
  { type: "images", images: [1] },
  { type: "images", images: ["a.png"], callId: 1 },
  { type: "tool-call", callId: "call", name: "Run", delegation: false },
  { type: "session" },
  { type: "text" },
  { type: "text", text: "Hello", messageId: 1 },
  { type: "images", images: ["a.png"], afterSeq: "2" },
  { type: "text-replaced", messageIds: "first" },
  { type: "text-replaced", messageIds: [1] },
  { type: "tool-call", callId: "call" },
  { type: "tool-call", name: "Read" },
  { type: "tool-result", callId: "call", output: "" },
  { type: "tool-result", callId: "call", output: 1, isError: false },
  { type: "tool-result", callId: "call", output: "", isError: "no" },
  { type: "tool-result", callId: "call", output: "", isError: true, interrupted: "no" },
  { type: "error" },
  { type: "turn-end", reason: "completed" },
  { type: "turn-end", reason: "completed", exitCode: "0" },
  { type: "turn-end", reason: "failed", exitCode: 1 },
  { type: "turn-end", reason: "unknown", exitCode: 0 },
];

function shownByBrowser(body: unknown): boolean {
  const event = { ...(body as object), chatId: "a", seq: 1, timestamp: 0 };
  const parsed = parseServerMessage(JSON.stringify({ type: "history", chatId: "a", events: [event] }));
  assert.ok(typeof parsed === "object" && parsed.type === "history");
  return parsed.events.length === 1;
}

test("the store and the browser accept the same stored events", () => {
  for (const body of readable) {
    assert.deepEqual([isStoredEventBody(body), shownByBrowser(body)], [true, true], JSON.stringify(body));
  }
  for (const body of unreadable) {
    assert.deepEqual([isStoredEventBody(body), shownByBrowser(body)], [false, false], JSON.stringify(body));
  }
});

test("the browser shows every event the store reads from a damaged chat, including the flagged ones", () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-agreement-"));
  try {
    const dbPath = join(folder, "urakle.sqlite");
    let store = openSqliteStore(dbPath);
    const chat = store.createChat({ profileId: "agent", workingFolder: folder });
    store.close();
    const db = new DatabaseSync(dbPath);
    const insert = db.prepare("INSERT INTO events (chat_id, seq, timestamp, type, body) VALUES (?, ?, 0, ?, ?)");
    [...readable, ...unreadable].forEach((body, index) => {
      const type = typeof body.type === "string" ? body.type : "text";
      insert.run(chat.id, index + 1, type, JSON.stringify(body));
    });
    insert.run(chat.id, readable.length + unreadable.length + 1, "text", "{not json");
    db.close();

    store = openSqliteStore(dbPath);
    const events = listEvents(store, chat.id);
    store.close();
    const history = { type: "history", chatId: chat.id, events };
    assert.deepEqual(parseServerMessage(JSON.stringify(history)), JSON.parse(JSON.stringify(history)));
    const rows = [...readable, ...unreadable];
    const unshownKinds = ["toString", "future-event", "text-delta", "status"];
    const shownSeqs = [...rows.keys(), rows.length]
      .filter((index) => !unshownKinds.includes(String(rows[index]?.type)))
      .map((index) => index + 1);
    assert.deepEqual(events.map(({ seq }) => seq), shownSeqs);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
