import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Chat, ChatEvent, ChatEventBody } from "@urakle/protocol";
import { migrate } from "./migrations.ts";
import type { NewChat, Store, StoredEventBody } from "./store.ts";

type ChatRow = {
  id: string;
  title: string;
  profile_id: string;
  working_folder: string;
  session_id: string | null;
  status: Chat["status"];
};

type EventRow = {
  chat_id: string;
  seq: number;
  timestamp: number;
  body: string;
};

const chatColumns = "id, title, profile_id, working_folder, session_id, status";

export function openSqliteStore(dbPath: string): Store {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    migrate(db);
    db.exec("UPDATE chats SET status = 'idle' WHERE status = 'running'");
  } catch (error) {
    db.close();
    throw error;
  }
  return createSqliteStore(db);
}

function createSqliteStore(db: DatabaseSync): Store {
  const insertChat = db.prepare(
    `INSERT INTO chats (${chatColumns}, created_at) VALUES (?, ?, ?, ?, NULL, 'idle', ?)`,
  );
  const selectChats = db.prepare(`SELECT ${chatColumns} FROM chats ORDER BY created_at DESC, rowid DESC`);
  const selectChat = db.prepare(`SELECT ${chatColumns} FROM chats WHERE id = ?`);
  const updateSessionId = db.prepare("UPDATE chats SET session_id = ? WHERE id = ?");
  const updateTitle = db.prepare("UPDATE chats SET title = ? WHERE id = ?");
  const updateStatus = db.prepare("UPDATE chats SET status = ? WHERE id = ?");
  const insertEvent = db.prepare(
    `INSERT INTO events (chat_id, seq, timestamp, type, body)
     SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ? FROM events WHERE chat_id = ?
     RETURNING chat_id, seq, timestamp, body`,
  );
  const selectEvents = db.prepare(
    "SELECT chat_id, seq, timestamp, body FROM events WHERE chat_id = ? ORDER BY seq",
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

  return {
    createChat({ profileId, workingFolder, title = "" }) {
      const id = randomUUID();
      insertChat.run(id, title, profileId, workingFolder, Date.now());
      return { id, title, profileId, workingFolder, status: "idle" };
    },
    listChats: () => selectChats.all().map((row) => toChat(row as ChatRow)),
    getChat,
    setSessionId(chatId, sessionId) {
      requireChanged(updateSessionId.run(sessionId ?? null, chatId).changes, chatId);
    },
    setTitle(chatId, title) {
      requireChanged(updateTitle.run(title, chatId).changes, chatId);
    },
    setStatus(chatId, status) {
      requireChanged(updateStatus.run(status, chatId).changes, chatId);
    },
    appendEvent(chatId, body) {
      assertStorable(body);
      if (!getChat(chatId)) {
        throw unknownChat(chatId);
      }
      const row = insertEvent.get(chatId, Date.now(), body.type, JSON.stringify(body), chatId);
      return toChatEvent(row as EventRow);
    },
    listEvents: (chatId) => selectEvents.all(chatId).map((row) => toChatEvent(row as EventRow)),
    close: () => db.close(),
  };
}

function assertStorable(body: ChatEventBody): asserts body is StoredEventBody {
  if (body.type === "text-delta" || body.type === "status") {
    throw new Error("Text deltas and statuses are sent live and never stored");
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
  return row.session_id === null ? chat : { ...chat, sessionId: row.session_id };
}

function toChatEvent(row: EventRow): ChatEvent {
  const body = withRequiredKeys(JSON.parse(row.body) as StoredEventBody);
  return { ...body, chatId: row.chat_id, seq: row.seq, timestamp: row.timestamp };
}

function withRequiredKeys(body: StoredEventBody): StoredEventBody {
  if (body.type === "tool-call") {
    return { ...body, input: body.input };
  }
  return body;
}
