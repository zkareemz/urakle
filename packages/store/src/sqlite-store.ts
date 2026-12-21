import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Chat, ChatEventBody, StoredEvent, StoredEventBody } from "@urakle/protocol";
import { isJsonValue } from "./json-value.ts";
import { migrate } from "./migrations.ts";
import { isObject, isStoredEventBody, isStoredEventType } from "./stored-event-body.ts";
import type { EventPage, NewChat, PageLimits, SavedChange, Store, TurnEndBody } from "./store.ts";
import { inTransaction } from "./transaction.ts";

type ChatRow = {
  id: string;
  title: string;
  profile_id: string;
  working_folder: string;
  session_id: string | null;
  model: string | null;
  effort: string | null;
  status: Chat["status"];
};

type AppendedRow = {
  chat_id: string;
  seq: number;
  timestamp: number;
  body: string;
};

type EventRow = AppendedRow & { type: string };

const chatColumns = "id, title, profile_id, working_folder, session_id, status, model, effort";
const insertEventSql = `INSERT INTO events (chat_id, seq, timestamp, type, body)
  SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ? FROM events WHERE chat_id = ?
  RETURNING chat_id, seq, timestamp, body`;
const interruptedEnd: TurnEndBody = {
  type: "turn-end",
  reason: "failed",
  exitCode: null,
  errorText: "The turn was interrupted: urakle stopped before it ended.",
};
const ownershipWaitMs = 200;
const privateFolderMode = 0o700;
const privateFileMode = 0o600;
const sqliteBusy = 5;

export class DatabaseInUseError extends Error {
  constructor(dbPath: string) {
    super(`The database ${dbPath} is already open elsewhere`);
    this.name = "DatabaseInUseError";
  }
}

export function openSqliteStore(dbPath: string): Store {
  mkdirSync(dirname(dbPath), { recursive: true, mode: privateFolderMode });
  createPrivateFileIfMissing(dbPath);
  const db = new DatabaseSync(dbPath, { timeout: ownershipWaitMs });
  try {
    takeOwnership(db, dbPath);
    migrate(db);
    closeInterruptedTurns(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return createSqliteStore(db);
}

function createPrivateFileIfMissing(path: string): void {
  try {
    writeFileSync(path, "", { flag: "wx", mode: privateFileMode });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code !== "EEXIST") throw error;
  }
}

function takeOwnership(db: DatabaseSync, dbPath: string): void {
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    throw isBusy(error) ? new DatabaseInUseError(dbPath) : error;
  }
  db.exec("PRAGMA locking_mode = EXCLUSIVE");
  db.exec("COMMIT");
}

function closeInterruptedTurns(db: DatabaseSync): void {
  inTransaction(db, () => {
    const openTurns = db.prepare(
      `SELECT chat_id FROM events WHERE type IN ('user', 'turn-end') GROUP BY chat_id
       HAVING MAX(CASE WHEN type = 'user' THEN seq END) > COALESCE(MAX(CASE WHEN type = 'turn-end' THEN seq END), 0)`,
    );
    const insertEvent = db.prepare(insertEventSql);
    for (const row of openTurns.all()) {
      const chatId = String(row["chat_id"]);
      insertEvent.run(chatId, Date.now(), interruptedEnd.type, JSON.stringify(interruptedEnd), chatId);
    }
    db.exec("UPDATE chats SET status = 'idle' WHERE status = 'running'");
  });
}

function isBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | undefined)?.errcode;
  return typeof code === "number" && code % 256 === sqliteBusy;
}

function createSqliteStore(db: DatabaseSync): Store {
  const insertChat = db.prepare(
    `INSERT INTO chats (${chatColumns}, created_at) VALUES (?, ?, ?, ?, NULL, 'idle', ?, ?, ?) RETURNING ${chatColumns}`,
  );
  const selectChats = db.prepare(`SELECT ${chatColumns} FROM chats ORDER BY created_at DESC, rowid DESC`);
  const selectChat = db.prepare(`SELECT ${chatColumns} FROM chats WHERE id = ?`);
  const deleteIdleChat = db.prepare("DELETE FROM chats WHERE id = ? AND status = 'idle'");
  const updateSessionId = db.prepare("UPDATE chats SET session_id = ? WHERE id = ?");
  const updateTitle = db.prepare("UPDATE chats SET title = ? WHERE id = ?");
  const updateStatus = db.prepare("UPDATE chats SET status = ? WHERE id = ?");
  const insertEvent = db.prepare(insertEventSql);
  const selectEvents = db.prepare(
    "SELECT chat_id, seq, timestamp, type, body FROM events WHERE chat_id = ? ORDER BY seq",
  );
  const selectEventPage = db.prepare(
    "SELECT chat_id, seq, timestamp, type, body FROM events WHERE chat_id = ? AND seq > ? ORDER BY seq LIMIT ?",
  );
  const selectPrompt = db.prepare(
    `SELECT 1 FROM events WHERE chat_id = ? AND type = 'user'
     AND CASE WHEN json_valid(body) THEN json_extract(body, '$.requestId') END = ?`,
  );

  const getChat = (chatId: string): Chat | undefined => {
    const row = selectChat.get(chatId);
    return row ? toChat(row as ChatRow) : undefined;
  };

  const requireChanged = (changes: number | bigint, chatId: string): void => {
    if (Number(changes) === 0) {
      throw unknownChat(chatId);
    }
  };

  const appendEvent = (chatId: string, body: ChatEventBody): StoredEvent => {
    assertStorable(body);
    if (!getChat(chatId)) {
      throw unknownChat(chatId);
    }
    const row = insertEvent.get(chatId, Date.now(), body.type, JSON.stringify(body), chatId) as AppendedRow;
    return toStoredEvent(row, JSON.parse(row.body) as StoredEventBody);
  };

  const listEventPage = (chatId: string, afterSeq: number, { maxEvents, maxBytes }: PageLimits): EventPage => {
    const events: StoredEvent[] = [];
    let lastSeq = afterSeq;
    let rowCount = 0;
    let byteCount = 0;
    for (const row of selectEventPage.iterate(chatId, afterSeq, maxEvents)) {
      const eventRow = row as EventRow;
      events.push(...readEvent(eventRow));
      lastSeq = eventRow.seq;
      rowCount++;
      byteCount += Buffer.byteLength(eventRow.body);
      if (byteCount >= maxBytes) return { events, lastSeq, more: true };
    }
    return { events, lastSeq, more: rowCount === maxEvents };
  };

  const appendWithChange = (chatId: string, body: StoredEventBody, change: () => number | bigint): SavedChange =>
    inTransaction(db, () => {
      const event = appendEvent(chatId, body);
      requireChanged(change(), chatId);
      const chat = getChat(chatId);
      if (!chat) {
        throw unknownChat(chatId);
      }
      return { event, chat };
    });

  return {
    createChat({ profileId, workingFolder, model, effort, title = "" }) {
      const row = insertChat.get(randomUUID(), title, profileId, workingFolder, model ?? null, effort ?? null, Date.now());
      return toChat(row as ChatRow);
    },
    listChats: () => selectChats.all().map((row) => toChat(row as ChatRow)),
    getChat,
    deleteChat(chatId) {
      if (deleteIdleChat.run(chatId).changes) return;
      if (!getChat(chatId)) throw unknownChat(chatId);
      throw new Error("Stop the running chat before deleting it.");
    },
    setSessionId(chatId, sessionId) {
      requireChanged(updateSessionId.run(sessionId ?? null, chatId).changes, chatId);
    },
    setTitle(chatId, title) {
      requireChanged(updateTitle.run(title, chatId).changes, chatId);
    },
    setStatus(chatId, status) {
      requireChanged(updateStatus.run(status, chatId).changes, chatId);
    },
    appendEvent,
    beginTurn: (chatId, prompt) => appendWithChange(chatId, prompt, () => updateStatus.run("running", chatId).changes),
    saveSession: (chatId, session) =>
      appendWithChange(chatId, session, () => updateSessionId.run(session.sessionId, chatId).changes),
    endTurn: (chatId, end) => appendWithChange(chatId, end, () => updateStatus.run("idle", chatId).changes),
    listEvents: (chatId) => selectEvents.all(chatId).flatMap((row) => readEvent(row as EventRow)),
    listEventPage,
    hasPrompt: (chatId, requestId) => selectPrompt.get(chatId, requestId) !== undefined,
    close: () => db.close(),
  };
}

function assertStorable(body: ChatEventBody): asserts body is StoredEventBody {
  if (body.type === "text-delta" || body.type === "status") {
    throw new Error("Text deltas and statuses are sent live and never stored");
  }
  if (body.type === "tool-call" && body.input !== undefined && !isJsonValue(body.input)) {
    throw new Error(`The input of the tool call "${body.name}" cannot be saved as JSON`);
  }
}

function unknownChat(chatId: string): Error {
  return new Error(`Unknown chat "${chatId}"`);
}

function toChat(row: ChatRow): Chat {
  const chat: Chat = {
    id: row.id,
    title: row.title,
    profileId: row.profile_id,
    workingFolder: row.working_folder,
    status: row.status,
  };
  if (row.model !== null) chat.model = row.model;
  if (row.effort !== null) chat.effort = row.effort;
  if (row.session_id !== null) chat.sessionId = row.session_id;
  return chat;
}

function readEvent(row: EventRow): StoredEvent[] {
  const body = parseJson(row.body);
  if (isStoredEventBody(body) && body.type === row.type) return [toStoredEvent(row, body)];
  const isUnshownKind = isObject(body) && body.type === row.type && !isStoredEventType(row.type);
  return isUnshownKind ? [] : [toStoredEvent(row, unreadableEvent(row.seq))];
}

function unreadableEvent(seq: number): StoredEventBody {
  return {
    type: "error",
    message: `Part of this chat (event ${seq}) could not be read from the database. It is left unchanged there.`,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toStoredEvent(row: AppendedRow, body: StoredEventBody): StoredEvent {
  return { ...body, chatId: row.chat_id, seq: row.seq, timestamp: row.timestamp };
}
