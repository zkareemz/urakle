import type {
  Chat,
  CustomProfile,
  ModelSelection,
  NamedAgent,
  NamedAgentInput,
  ParentChat,
  QueuedMessage,
  StoredEvent,
  StoredEventBody,
  TaskStartBody,
} from "@urakle/protocol";

export type NewChat = ModelSelection & {
  profileId: string;
  workingFolder: string;
  title?: string;
  parent?: ParentChat;
};

export type PromptBody = Extract<StoredEventBody, { type: "user" }>;
export type SessionBody = Extract<StoredEventBody, { type: "session" }>;
export type TurnEndBody = Extract<StoredEventBody, { type: "turn-end" }>;

export type SavedChange = { event: StoredEvent; chat: Chat };

export type PageLimits = { maxEvents: number; maxBytes: number };

export type EventPage = { events: StoredEvent[]; lastSeq: number; more: boolean };

export type MessageWithImages = { prompt: string; images: string[] };

export type Store = {
  createChat(chat: NewChat): Chat;
  deleteChat(chatId: string): void;
  listChats(): Chat[];
  getChat(chatId: string): Chat | undefined;
  setSessionId(chatId: string, sessionId: string | undefined): void;
  setTitle(chatId: string, title: string): void;
  appendEvent(chatId: string, body: StoredEventBody): StoredEvent;
  beginTurn(chatId: string, prompt: PromptBody, titleIfNone?: string): SavedChange;
  saveSession(chatId: string, session: SessionBody): SavedChange;
  endTurn(chatId: string, end: TurnEndBody): SavedChange;
  listEventPage(chatId: string, afterSeq: number, limits: PageLimits): EventPage;
  hasPrompt(chatId: string, requestId: string): boolean;
  listImages(chatId?: string): string[];
  listMessagesWithImages(chatId: string): MessageWithImages[];
  queueMessage(chatId: string, message: QueuedMessage): Chat;
  holdQueue(chatId: string): Chat | undefined;
  releaseQueued(chatId: string, requestId: string): Chat | undefined;
  removeQueued(chatId: string, requestId: string): Chat | undefined;
  listTasks(chatId: string): TaskStartBody[];
  getNoteHash(chatId: string): string | undefined;
  setNoteHash(chatId: string, hash: string): void;
  listAgents(): NamedAgent[];
  saveAgent(agent: NamedAgentInput): NamedAgent;
  deleteAgent(agentId: string): void;
  listCustomProfiles(): CustomProfile[];
  saveCustomProfile(profile: CustomProfile): void;
  deleteCustomProfile(profileId: string): void;
  close(): void;
};
