import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  isStoredEventBody,
  isStoredEventType,
  type Chat,
  type ChatEventBody,
  type StoredEvent,
  type StoredEventBody,
  type TaskEndBody,
} from "@urakle/protocol";
import { createCustomProfiles } from "./custom-profiles.ts";
import { existingCopyOf, replaceCopy } from "./database-copy.ts";
import { isJsonValue } from "./json-value.ts";
import { createMessageQueue } from "./message-queue.ts";
import { migrate, needsUpgrade } from "./migrations.ts";
import { createNamedAgents } from "./named-agents.ts";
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
  parent_id: string | null;
  agent_name: string | null;
  status: Chat["status"];
};

type AppendedRow = {
  chat_id: string;
  seq: number;
  timestamp: number;
  body: string;
};

type EventRow = AppendedRow & { type: string };

const chatColumns = "id, title, profile_id, working_folder, session_id, status, model, effort, parent_id, agent_name";
const insertEventSql = `INSERT INTO events (chat_id, seq, timestamp, type, body)
  SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ? FROM events WHERE chat_id = ?
  RETURNING chat_id, seq, timestamp, body`;
const selectImagesSql = `SELECT image.value AS name FROM (
    SELECT chat_id, CASE WHEN json_valid(body) THEN
      CASE json_type(body, '$.images') WHEN 'array' THEN json_extract(body, '$.images') END
    END AS images FROM events WHERE type IN ('user', 'images')
    UNION ALL
    SELECT chat_id, images FROM queued_messages
  ) AS message, json_each(message.images) AS image`;
const selectImagePromptsSql = `SELECT body FROM events
  WHERE chat_id = ? AND type = 'user' AND CASE WHEN json_valid(body) THEN json_type(body, '$.images') END = 'array'
  ORDER BY seq`;
const interruptedEnd: TurnEndBody = {
  type: "turn-end",
  reason: "failed",
  exitCode: null,
  errorText: "The turn was interrupted: urakle stopped before it ended.",
};
const interruptedTask = "The task was interrupted: urakle stopped before it ended.";
const ownershipWaitMs = 200;
const privateFolderMode = 0o700;
const privateFileMode = 0o600;
const sqliteBusy = 5;
const sqliteCorrupt = 11;
const sqliteNotADatabase = 26;

export class DatabaseInUseError extends Error {
  constructor(dbPath: string) {
    super(`The database ${dbPath} is already open elsewhere`);
    this.name = "DatabaseInUseError";
  }
}

export class DatabaseDamagedError extends Error {
  readonly copyPath: string | undefined;

  constructor(dbPath: string, copyPath: string | undefined, cause: unknown) {
    super(`The database ${dbPath} is damaged`, { cause });
    this.name = "DatabaseDamagedError";
    this.copyPath = copyPath;
  }
}

export function openSqliteStore(dbPath: string): Store {
  mkdirSync(dirname(dbPath), { recursive: true, mode: privateFolderMode });
  createPrivateFileIfMissing(dbPath);
  const db = new DatabaseSync(dbPath, { timeout: ownershipWaitMs });
  try {
    takeOwnership(db, dbPath);
    if (needsUpgrade(db)) copyBeforeUpgrade(db, dbPath);
    migrate(db);
    closeInterruptedTurns(db);
  } catch (error) {
    db.close();
    throw isDamage(error) ? new DatabaseDamagedError(dbPath, existingCopyOf(dbPath), error) : error;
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
  db.exec("PRAGMA journal_mode = TRUNCATE");
  db.exec("PRAGMA secure_delete = ON");
}

function copyBeforeUpgrade(db: DatabaseSync, dbPath: string): void {
  try {
    replaceCopy(db, dbPath);
  } catch (error) {
    if (isDamage(error)) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The database ${dbPath} was not upgraded, because it could not be copied first: ${reason}. Nothing was changed.`,
      { cause: error },
    );
  }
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
    const openTasks = db.prepare(
      `WITH tasks AS (
         SELECT chat_id, type, CASE WHEN json_valid(body) THEN json_extract(body, '$.taskId') END AS task_id
         FROM events WHERE type IN ('task-started', 'task-ended')
       )
       SELECT chat_id, task_id FROM tasks WHERE task_id IS NOT NULL
       GROUP BY chat_id, task_id HAVING SUM(type = 'task-ended') = 0`,
    );
    for (const row of openTasks.all()) {
      const chatId = String(row["chat_id"]);
      const taskId = String(row["task_id"]);
      const end: TaskEndBody = { type: "task-ended", taskId, reason: "failed", errorText: interruptedTask };
      insertEvent.run(chatId, Date.now(), end.type, JSON.stringify(end), chatId);
    }
    db.exec("UPDATE chats SET status = 'idle' WHERE status = 'running'");
    db.exec("UPDATE queued_messages SET held = 1");
  });
}

function isBusy(error: unknown): boolean {
  return sqliteCode(error) === sqliteBusy;
}

function isDamage(error: unknown): boolean {
  const code = sqliteCode(error);
  return code === sqliteCorrupt || code === sqliteNotADatabase;
}

function sqliteCode(error: unknown): number | undefined {
  const code = (error as { errcode?: unknown } | undefined)?.errcode;
  return typeof code === "number" ? code % 256 : undefined;
}

function createSqliteStore(db: DatabaseSync): Store {
  const insertChat = db.prepare(
    `INSERT INTO chats (${chatColumns}, created_at) VALUES (?, ?, ?, ?, NULL, 'idle', ?, ?, ?, ?, ?) RETURNING ${chatColumns}`,
  );
  const selectChats = db.prepare(`SELECT ${chatColumns} FROM chats ORDER BY created_at DESC, rowid DESC`);
  const selectChat = db.prepare(`SELECT ${chatColumns} FROM chats WHERE id = ?`);
  const deleteIdleChat = db.prepare("DELETE FROM chats WHERE id = ? AND status = 'idle'");
  const clearSession = db.prepare("UPDATE chats SET session_id = NULL, note_hash = NULL WHERE id = ?");
  const selectNoteHash = db.prepare("SELECT note_hash FROM chats WHERE id = ?");
  const updateNoteHash = db.prepare("UPDATE chats SET note_hash = ? WHERE id = ?");
  const agents = createNamedAgents(db);
  const customProfiles = createCustomProfiles(db);
  const queue = createMessageQueue(db);
  const updateSessionId = db.prepare("UPDATE chats SET session_id = ? WHERE id = ?");
  const updateTitle = db.prepare("UPDATE chats SET title = ? WHERE id = ?");
  const updateMissingTitle = db.prepare("UPDATE chats SET title = ? WHERE id = ? AND title = ''");
  const updateStatus = db.prepare("UPDATE chats SET status = ? WHERE id = ?");
  const insertEvent = db.prepare(insertEventSql);
  const selectEventPage = db.prepare(
    "SELECT chat_id, seq, timestamp, type, body FROM events WHERE chat_id = ? AND seq > ? ORDER BY seq LIMIT ?",
  );
  const selectPrompt = db.prepare(
    `SELECT 1 FROM events WHERE chat_id = ? AND type = 'user'
     AND CASE WHEN json_valid(body) THEN json_extract(body, '$.requestId') END = ?`,
  );

  const selectImages = db.prepare(selectImagesSql);
  const selectChatImages = db.prepare(`${selectImagesSql} WHERE message.chat_id = ?`);
  const selectImagePrompts = db.prepare(selectImagePromptsSql);
  const selectTasks = db.prepare("SELECT body FROM events WHERE chat_id = ? AND type = 'task-started' ORDER BY seq");

  const readChat = (row: ChatRow): Chat => {
    const messages = queue.list(row.id);
    return messages.length === 0 ? toChat(row) : { ...toChat(row), queue: messages };
  };

  const getChat = (chatId: string): Chat | undefined => {
    const row = selectChat.get(chatId);
    return row ? readChat(row as ChatRow) : undefined;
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
    createChat({ profileId, workingFolder, model, effort, title = "", parent }) {
      const row = insertChat.get(
        randomUUID(),
        title,
        profileId,
        workingFolder,
        model ?? null,
        effort ?? null,
        parent?.chatId ?? null,
        parent?.agentName ?? null,
        Date.now(),
      );
      return toChat(row as ChatRow);
    },
    listChats: () => selectChats.all().map((row) => readChat(row as ChatRow)),
    getChat,
    deleteChat(chatId) {
      if (deleteIdleChat.run(chatId).changes) return;
      if (!getChat(chatId)) throw unknownChat(chatId);
      throw new Error("Stop the running chat before deleting it.");
    },
    setSessionId(chatId, sessionId) {
      const { changes } = sessionId === undefined ? clearSession.run(chatId) : updateSessionId.run(sessionId, chatId);
      requireChanged(changes, chatId);
    },
    setTitle(chatId, title) {
      requireChanged(updateTitle.run(title, chatId).changes, chatId);
    },
    appendEvent,
    beginTurn: (chatId, prompt, titleIfNone) =>
      appendWithChange(chatId, prompt, () => {
        if (titleIfNone !== undefined) updateMissingTitle.run(titleIfNone, chatId);
        if (prompt.requestId !== undefined) queue.remove(chatId, prompt.requestId);
        return updateStatus.run("running", chatId).changes;
      }),
    saveSession: (chatId, session) =>
      appendWithChange(chatId, session, () => updateSessionId.run(session.sessionId, chatId).changes),
    endTurn: (chatId, end) => appendWithChange(chatId, end, () => updateStatus.run("idle", chatId).changes),
    listEventPage,
    hasPrompt: (chatId, requestId) => selectPrompt.get(chatId, requestId) !== undefined,
    listImages(chatId) {
      const rows = chatId === undefined ? selectImages.all() : selectChatImages.all(chatId);
      return rows.map((row) => String(row["name"]));
    },
    listMessagesWithImages: (chatId) =>
      selectImagePrompts.all(chatId).flatMap((row) => {
        const body = parseJson(String(row["body"]));
        if (!isStoredEventBody(body) || body.type !== "user" || body.images === undefined) return [];
        return [{ prompt: body.prompt, images: body.images }];
      }),
    queueMessage(chatId, message) {
      const chat = getChat(chatId);
      if (!chat) throw unknownChat(chatId);
      queue.add(chatId, message);
      return { ...chat, queue: queue.list(chatId) };
    },
    holdQueue: (chatId) => (queue.hold(chatId) ? getChat(chatId) : undefined),
    releaseQueued: (chatId, requestId) => (queue.release(chatId, requestId) ? getChat(chatId) : undefined),
    removeQueued: (chatId, requestId) => (queue.remove(chatId, requestId) ? getChat(chatId) : undefined),
    listTasks: (chatId) =>
      selectTasks.all(chatId).flatMap((row) => {
        const body = parseJson(String(row["body"]));
        return isStoredEventBody(body) && body.type === "task-started" ? [body] : [];
      }),
    getNoteHash(chatId) {
      const hash = selectNoteHash.get(chatId)?.["note_hash"];
      return typeof hash === "string" ? hash : undefined;
    },
    setNoteHash(chatId, hash) {
      requireChanged(updateNoteHash.run(hash, chatId).changes, chatId);
    },
    listAgents: agents.list,
    saveAgent: agents.save,
    deleteAgent: agents.remove,
    listCustomProfiles: customProfiles.list,
    saveCustomProfile: customProfiles.save,
    deleteCustomProfile: customProfiles.remove,
    close() {
      try {
        db.exec("PRAGMA journal_mode = DELETE");
      } finally {
        db.close();
      }
    },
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
  if (row.parent_id !== null) chat.parent = { chatId: row.parent_id, agentName: row.agent_name ?? "" };
  return chat;
}

function readEvent(row: EventRow): StoredEvent[] {
  const body = parseJson(row.body);
  if (isStoredEventBody(body) && body.type === row.type) return [toStoredEvent(row, body)];
  const isUnshownKind = isOfType(body, row.type) && !isStoredEventType(row.type);
  return isUnshownKind ? [] : [toStoredEvent(row, unreadableEvent(row.seq))];
}

function isOfType(body: unknown, type: string): boolean {
  return typeof body === "object" && body !== null && "type" in body && body.type === type;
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
