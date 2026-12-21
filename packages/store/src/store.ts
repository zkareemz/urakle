import type { Chat, ModelSelection, StoredEvent, StoredEventBody } from "@urakle/protocol";

export type NewChat = ModelSelection & {
  profileId: string;
  workingFolder: string;
  title?: string;
};

export type PromptBody = Extract<StoredEventBody, { type: "user" }>;
export type SessionBody = Extract<StoredEventBody, { type: "session" }>;
export type TurnEndBody = Extract<StoredEventBody, { type: "turn-end" }>;

export type SavedChange = { event: StoredEvent; chat: Chat };

export type PageLimits = { maxEvents: number; maxBytes: number };

export type EventPage = { events: StoredEvent[]; lastSeq: number; more: boolean };

export type Store = {
  createChat(chat: NewChat): Chat;
  deleteChat(chatId: string): void;
  listChats(): Chat[];
  getChat(chatId: string): Chat | undefined;
  setSessionId(chatId: string, sessionId: string | undefined): void;
  setTitle(chatId: string, title: string): void;
  setStatus(chatId: string, status: Chat["status"]): void;
  appendEvent(chatId: string, body: StoredEventBody): StoredEvent;
  beginTurn(chatId: string, prompt: PromptBody): SavedChange;
  saveSession(chatId: string, session: SessionBody): SavedChange;
  endTurn(chatId: string, end: TurnEndBody): SavedChange;
  listEvents(chatId: string): StoredEvent[];
  listEventPage(chatId: string, afterSeq: number, limits: PageLimits): EventPage;
  hasPrompt(chatId: string, requestId: string): boolean;
  close(): void;
};
