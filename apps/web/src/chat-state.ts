import type { Chat, ChatEvent, LiveEventType, ProfileSummary, ServerMessage } from "@urakle/protocol";

export type ConnectionStatus = "connecting" | "open" | "closed";

export type StoredEvent = Exclude<ChatEvent, { type: LiveEventType }>;

export type Notice = { message: string; chatId?: string };

export type AppState = {
  connection: ConnectionStatus;
  ready: boolean;
  initCount: number;
  profiles: ProfileSummary[];
  defaultWorkingFolder: string | undefined;
  chats: Chat[];
  selectedChatId: string | undefined;
  pendingRequestId: string | undefined;
  histories: Record<string, StoredEvent[]>;
  lastLiveSeqs: Record<string, number>;
  liveTexts: Record<string, string>;
  statuses: Record<string, string>;
  notice: Notice | undefined;
};

export type Action =
  | { type: "connection"; status: ConnectionStatus }
  | { type: "server"; message: ServerMessage }
  | { type: "select-chat"; chatId: string | undefined }
  | { type: "create-chat-sent"; requestId: string }
  | { type: "dismiss-notice" };

export function initialState(selectedChatId?: string): AppState {
  return {
    connection: "connecting",
    ready: false,
    initCount: 0,
    profiles: [],
    defaultWorkingFolder: undefined,
    chats: [],
    selectedChatId,
    pendingRequestId: undefined,
    histories: {},
    lastLiveSeqs: {},
    liveTexts: {},
    statuses: {},
    notice: undefined,
  };
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "connection":
      return {
        ...state,
        connection: action.status,
        ready: action.status === "open" && state.ready,
        pendingRequestId: action.status === "open" ? state.pendingRequestId : undefined,
      };
    case "server":
      return applyServerMessage(state, action.message);
    case "select-chat":
      return { ...state, selectedChatId: action.chatId };
    case "create-chat-sent":
      return { ...state, pendingRequestId: action.requestId, notice: undefined };
    case "dismiss-notice":
      return { ...state, notice: undefined };
  }
}

function applyServerMessage(state: AppState, message: ServerMessage): AppState {
  switch (message.type) {
    case "init":
      return {
        ...state,
        ready: true,
        initCount: state.initCount + 1,
        profiles: message.profiles,
        defaultWorkingFolder: message.defaultWorkingFolder,
        chats: message.chats,
        selectedChatId: message.chats.some(({ id }) => id === state.selectedChatId) ? state.selectedChatId : undefined,
        pendingRequestId: undefined,
        histories: {},
        lastLiveSeqs: {},
        liveTexts: {},
        statuses: {},
      };
    case "chats":
      return { ...state, chats: message.chats };
    case "limits":
      return {
        ...state,
        profiles: state.profiles.map((profile) =>
          profile.id === message.profileId ? { ...profile, limits: message.limits } : profile,
        ),
      };
    case "chat":
      return applyChat(state, message.chat);
    case "chat-created":
      if (message.requestId !== state.pendingRequestId) return state;
      return { ...state, selectedChatId: message.chatId, pendingRequestId: undefined };
    case "history":
      return { ...state, histories: { ...state.histories, [message.chatId]: storedEvents(message.events) } };
    case "event":
      return applyEvent(state, message.event);
    case "error": {
      const notice = message.chatId === undefined ? { message: message.message } : { message: message.message, chatId: message.chatId };
      return { ...state, notice, pendingRequestId: message.chatId === undefined ? undefined : state.pendingRequestId };
    }
  }
}

function applyChat(state: AppState, chat: Chat): AppState {
  const known = state.chats.some(({ id }) => id === chat.id);
  if (known) return { ...state, chats: state.chats.map((existing) => (existing.id === chat.id ? chat : existing)) };
  return { ...state, chats: [chat, ...state.chats] };
}

function applyEvent(state: AppState, event: ChatEvent): AppState {
  const { chatId } = event;
  if (event.type === "status") return { ...state, statuses: { ...state.statuses, [chatId]: event.message } };
  return applyProgress({ ...state, statuses: without(state.statuses, chatId) }, event);
}

function applyProgress(state: AppState, event: Exclude<ChatEvent, { type: "status" }>): AppState {
  const { chatId } = event;
  if (event.type === "text-delta") {
    if (state.lastLiveSeqs[chatId] !== event.seq) return state;
    return { ...state, liveTexts: { ...state.liveTexts, [chatId]: (state.liveTexts[chatId] ?? "") + event.text } };
  }
  const history = state.histories[chatId];
  const lastSeq = history?.at(-1)?.seq;
  const histories =
    history === undefined || (lastSeq !== undefined && event.seq <= lastSeq)
      ? state.histories
      : { ...state.histories, [chatId]: [...history, event] };
  const endsLiveText = event.type === "text" || event.type === "text-replaced" || event.type === "turn-end";
  return {
    ...state,
    histories,
    lastLiveSeqs: { ...state.lastLiveSeqs, [chatId]: event.seq },
    liveTexts: endsLiveText ? without(state.liveTexts, chatId) : state.liveTexts,
    chats: event.type === "turn-end" ? markIdle(state.chats, chatId) : state.chats,
  };
}

function storedEvents(events: ChatEvent[]): StoredEvent[] {
  return events.filter((event): event is StoredEvent => event.type !== "text-delta" && event.type !== "status");
}

function markIdle(chats: Chat[], chatId: string): Chat[] {
  return chats.map((chat) => (chat.id === chatId && chat.status !== "idle" ? { ...chat, status: "idle" } : chat));
}

function without(record: Record<string, string>, key: string): Record<string, string> {
  if (!(key in record)) return record;
  const rest = { ...record };
  delete rest[key];
  return rest;
}

export function withoutReplacedTexts(events: StoredEvent[]): StoredEvent[] {
  const replacedIds = new Set(events.flatMap((event) => (event.type === "text-replaced" ? event.messageIds : [])));
  if (replacedIds.size === 0) return events;
  return events.filter(
    (event) => event.type !== "text" || event.messageId === undefined || !replacedIds.has(event.messageId),
  );
}

export function selectedChat(state: AppState): Chat | undefined {
  return state.chats.find(({ id }) => id === state.selectedChatId);
}

export function profileLabel(state: AppState, profileId: string): string {
  return state.profiles.find(({ id }) => id === profileId)?.label ?? profileId;
}

export function chatName(chat: Chat): string {
  if (chat.title.trim() !== "") return chat.title;
  return chat.workingFolder.split(/[\\/]/).filter(Boolean).at(-1) ?? chat.workingFolder;
}

export function visibleNotice(state: AppState): Notice | undefined {
  const { notice } = state;
  if (notice?.chatId === undefined || notice.chatId === state.selectedChatId) return notice;
  return undefined;
}
