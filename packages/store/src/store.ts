import type { Chat, ChatEvent, ChatEventBody, LiveEventType } from "@urakle/protocol";

export type StoredEventBody = Exclude<ChatEventBody, { type: LiveEventType }>;

export type NewChat = {
  profileId: string;
  workingFolder: string;
  title?: string;
};

export type Store = {
  createChat(chat: NewChat): Chat;
  listChats(): Chat[];
  getChat(chatId: string): Chat | undefined;
  setSessionId(chatId: string, sessionId: string | undefined): void;
  setTitle(chatId: string, title: string): void;
  setStatus(chatId: string, status: Chat["status"]): void;
  appendEvent(chatId: string, body: StoredEventBody): ChatEvent;
  listEvents(chatId: string): ChatEvent[];
  close(): void;
};
