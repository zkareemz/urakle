import type { DatabaseSync } from "node:sqlite";
import type { QueuedMessage } from "@urakle/protocol";

type QueuedRow = { request_id: string; prompt: string; images: string | null; held: number };

export type MessageQueue = {
  list(chatId: string): QueuedMessage[];
  add(chatId: string, message: QueuedMessage): void;
  hold(chatId: string): boolean;
  release(chatId: string, requestId: string): boolean;
  remove(chatId: string, requestId: string): boolean;
};

export function createMessageQueue(db: DatabaseSync): MessageQueue {
  const selectMessages = db.prepare(
    "SELECT request_id, prompt, images, held FROM queued_messages WHERE chat_id = ? ORDER BY id",
  );
  const insertMessage = db.prepare(
    "INSERT INTO queued_messages (chat_id, request_id, prompt, images, held) VALUES (?, ?, ?, ?, ?)",
  );
  const holdMessages = db.prepare("UPDATE queued_messages SET held = 1 WHERE chat_id = ? AND held = 0");
  const releaseMessage = db.prepare("UPDATE queued_messages SET held = 0 WHERE chat_id = ? AND request_id = ?");
  const deleteMessage = db.prepare("DELETE FROM queued_messages WHERE chat_id = ? AND request_id = ?");

  return {
    list: (chatId) => selectMessages.all(chatId).map((row) => toMessage(row as QueuedRow)),
    add: (chatId, { requestId, prompt, images, held }) =>
      void insertMessage.run(chatId, requestId, prompt, images ? JSON.stringify(images) : null, held ? 1 : 0),
    hold: (chatId) => Number(holdMessages.run(chatId).changes) > 0,
    release: (chatId, requestId) => Number(releaseMessage.run(chatId, requestId).changes) > 0,
    remove: (chatId, requestId) => Number(deleteMessage.run(chatId, requestId).changes) > 0,
  };
}

function toMessage({ request_id, prompt, images, held }: QueuedRow): QueuedMessage {
  return {
    requestId: request_id,
    prompt,
    ...(images !== null && { images: JSON.parse(images) as string[] }),
    ...(held === 1 && { held: true }),
  };
}
