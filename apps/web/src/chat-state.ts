import type {
  AgentSkill,
  AvailableUpdate,
  Chat,
  ChatEvent,
  FolderListing,
  ListedCustomProfile,
  NamedAgent,
  ProfileSummary,
  ServerMessage,
  SkillListing,
  StoredEvent,
  SupportedAgent,
} from "@urakle/protocol";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { folderName } from "./recent-folders.ts";

export type ConnectionStatus = "connecting" | "open" | "closed";

export type Submission = OutgoingMessage & {
  requestId: string;
  status: "ready" | "sending" | "unconfirmed" | "not-sent";
};

export type ChatSkills = { list: AgentSkill[]; unavailable?: true; loading?: true };

export const loadingSkills: ChatSkills = { list: [], loading: true };
const unavailableSkills: ChatSkills = { list: [], unavailable: true };

export type ChatFolders = Record<string, FolderListing>;

export type SettingsRequest = { requestId: string; status: "saving" | "saved" | "failed" };

export type AppState = {
  connection: ConnectionStatus;
  incompatible: boolean;
  ready: boolean;
  initCount: number;
  serverStartedAt?: number;
  availableUpdate?: AvailableUpdate;
  folderPicker?: boolean;
  folderResult?: Extract<ServerMessage, { type: "folder-picked" }>;
  profiles: ProfileSummary[];
  defaultWorkingFolder: string | undefined;
  chats: Chat[];
  agents: NamedAgent[];
  customProfiles: ListedCustomProfile[];
  supportedAgents: SupportedAgent[];
  settingsRequest: SettingsRequest | undefined;
  selectedChatId: string | undefined;
  openSubChatId: string | undefined;
  firstMessage: Submission | undefined;
  createRequestId: string | undefined;
  histories: Record<string, StoredEvent[]>;
  loadingHistories: Record<string, StoredEvent[]>;
  lastLiveSeqs: Record<string, number>;
  liveTexts: Record<string, string>;
  statuses: Record<string, string>;
  submissions: Record<string, Submission>;
  skills: Record<string, ChatSkills>;
  files: Record<string, ChatFolders>;
  newChatSkills: Record<string, Record<string, ChatSkills>>;
  newChatFiles: Record<string, ChatFolders>;
  notice: string | undefined;
  chatNotices: Record<string, string>;
};

export type Action =
  | { type: "connection"; status: ConnectionStatus }
  | { type: "server"; message: ServerMessage }
  | { type: "incompatible" }
  | { type: "select-chat"; chatId: string | undefined }
  | { type: "open-sub-chat"; chatId: string | undefined }
  | { type: "settings-sent"; requestId: string }
  | ({ type: "create-chat-sent"; requestId: string } & OutgoingMessage)
  | { type: "discard-first-message" }
  | ({ type: "prompt-sent"; chatId: string; requestId: string } & OutgoingMessage)
  | { type: "discard-submission"; chatId: string }
  | { type: "dismiss-notice"; chatId?: string };

const lostPromptMessage = "The connection was lost before your message reached the agent. Send it again if you still want to.";

export function initialState(selectedChatId?: string, submissions: Record<string, Submission> = {}): AppState {
  return {
    connection: "connecting",
    incompatible: false,
    ready: false,
    initCount: 0,
    profiles: [],
    defaultWorkingFolder: undefined,
    chats: [],
    agents: [],
    customProfiles: [],
    supportedAgents: [],
    settingsRequest: undefined,
    selectedChatId,
    openSubChatId: undefined,
    firstMessage: undefined,
    createRequestId: undefined,
    histories: {},
    loadingHistories: {},
    lastLiveSeqs: {},
    liveTexts: {},
    statuses: {},
    submissions,
    skills: {},
    files: {},
    newChatSkills: {},
    newChatFiles: {},
    notice: undefined,
    chatNotices: {},
  };
}

export function reduce(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "connection": {
      const losesFirstMessage = action.status !== "open" && state.firstMessage?.status === "sending";
      return {
        ...state,
        connection: action.status,
        ready: action.status === "open" && state.ready,
        settingsRequest: action.status === "open" ? state.settingsRequest : undefined,
        firstMessage: action.status === "open" ? state.firstMessage : notSent(state.firstMessage),
        submissions: action.status === "open" ? state.submissions : unconfirmed(state.submissions),
        notice: losesFirstMessage ? lostPromptMessage : state.notice,
      };
    }
    case "server":
      return applyServerMessage(state, action.message);
    case "incompatible":
      return { ...state, incompatible: true, ready: false, firstMessage: notSent(state.firstMessage) };
    case "select-chat":
      return { ...state, selectedChatId: action.chatId, openSubChatId: undefined };
    case "open-sub-chat":
      return { ...state, openSubChatId: action.chatId };
    case "settings-sent":
      return { ...state, settingsRequest: { requestId: action.requestId, status: "saving" }, notice: undefined };
    case "create-chat-sent":
      return { ...state, firstMessage: sending(action), createRequestId: action.requestId, notice: undefined };
    case "discard-first-message":
      return { ...state, firstMessage: undefined };
    case "prompt-sent":
      return withSubmission(state, action.chatId, sending(action));
    case "discard-submission":
      return { ...state, submissions: without(state.submissions, action.chatId) };
    case "dismiss-notice":
      if (action.chatId === undefined) return { ...state, notice: undefined };
      return { ...state, chatNotices: without(state.chatNotices, action.chatId) };
  }
}

function applyServerMessage(state: AppState, message: ServerMessage): AppState {
  switch (message.type) {
    case "init": {
      const chatIds = new Set(message.chats.map(({ id }) => id));
      const linkedChat = message.chats.find(({ id }) => id === state.selectedChatId);
      const openSubChat = message.chats.find(({ id }) => id === state.openSubChatId);
      const { submissions, chatNotices } = message.chats.reduce(acceptQueued, state);
      const ofKnownChats = <Value>(record: Record<string, Value>) =>
        Object.fromEntries(Object.entries(record).filter(([id]) => chatIds.has(id)));
      return {
        ...state,
        incompatible: false,
        ready: true,
        initCount: state.initCount + 1,
        serverStartedAt: message.serverStartedAt,
        availableUpdate: undefined,
        folderPicker: message.folderPicker,
        folderResult: undefined,
        profiles: message.profiles,
        defaultWorkingFolder: message.defaultWorkingFolder,
        chats: message.chats,
        agents: message.agents,
        customProfiles: message.customProfiles,
        supportedAgents: message.supportedAgents,
        settingsRequest: undefined,
        selectedChatId: linkedChat?.parent?.chatId ?? linkedChat?.id,
        openSubChatId: linkedChat?.parent ? linkedChat.id : openSubChat?.id,
        submissions: ofKnownChats(submissions),
        chatNotices: ofKnownChats(chatNotices),
        firstMessage: notSent(state.firstMessage),
        histories: {},
        loadingHistories: {},
        lastLiveSeqs: {},
        liveTexts: {},
        statuses: {},
        skills: {},
        files: {},
        newChatSkills: {},
        newChatFiles: {},
      };
    }
    case "folder-picked":
      return { ...state, folderResult: message };
    case "update-available":
      return { ...state, availableUpdate: message.update };
    case "agents":
      return { ...state, agents: message.agents };
    case "profiles":
      return { ...state, profiles: message.profiles, customProfiles: message.customProfiles, newChatSkills: {} };
    case "login":
      return withProfile(state, message.profileId, { signedOut: message.signedOut });
    case "agent-saved":
    case "profile-saved":
      if (message.requestId !== state.settingsRequest?.requestId) return state;
      return { ...state, settingsRequest: { ...state.settingsRequest, status: "saved" } };
    case "limits":
      return withProfile(state, message.profileId, { limits: message.limits });
    case "models": {
      const { profileId, models, checkingModels, modelsProblem } = message;
      return withProfile(state, profileId, { models, checkingModels, modelsProblem });
    }
    case "chat":
      return applyChat(acceptQueued(state, message.chat), message.chat);
    case "chat-created": {
      const { firstMessage } = state;
      if (firstMessage?.status !== "sending" || message.requestId !== firstMessage.requestId) return state;
      return {
        ...withSubmission(state, message.chatId, { ...firstMessage, status: "ready" }),
        selectedChatId: message.chatId,
        openSubChatId: undefined,
        firstMessage: undefined,
        createRequestId: undefined,
      };
    }
    case "chat-deleted": {
      const { chatId } = message;
      return {
        ...state,
        chats: state.chats.filter(({ id }) => id !== chatId),
        selectedChatId: state.selectedChatId === chatId ? undefined : state.selectedChatId,
        openSubChatId: state.openSubChatId === chatId ? undefined : state.openSubChatId,
        histories: without(state.histories, chatId),
        loadingHistories: without(state.loadingHistories, chatId),
        lastLiveSeqs: without(state.lastLiveSeqs, chatId),
        liveTexts: without(state.liveTexts, chatId),
        statuses: without(state.statuses, chatId),
        submissions: without(state.submissions, chatId),
        skills: without(state.skills, chatId),
        files: without(state.files, chatId),
        chatNotices: without(state.chatNotices, chatId),
      };
    }
    case "skills": {
      const { chatId } = message;
      if (!state.chats.some(({ id }) => id === chatId)) return state;
      return { ...state, skills: { ...state.skills, [chatId]: skillsFrom(message) } };
    }
    case "new-chat-skills": {
      const { profileId, workingFolder } = message;
      const ofProfile = { ...state.newChatSkills[profileId], [workingFolder]: skillsFrom(message) };
      return { ...state, newChatSkills: { ...state.newChatSkills, [profileId]: ofProfile } };
    }
    case "files": {
      const { chatId, folder } = message;
      if (!state.chats.some(({ id }) => id === chatId)) return state;
      const folders = { ...state.files[chatId], [folder]: listingFrom(message) };
      return { ...state, files: { ...state.files, [chatId]: folders } };
    }
    case "new-chat-files": {
      const { workingFolder, folder } = message;
      const folders = { ...state.newChatFiles[workingFolder], [folder]: listingFrom(message) };
      return { ...state, newChatFiles: { ...state.newChatFiles, [workingFolder]: folders } };
    }
    case "history":
      return applyHistoryPage(state, message);
    case "event":
      return applyEvent(acceptSubmission(state, message.event), message.event);
    case "error": {
      const firstMessage = message.chatId === undefined ? notSent(state.firstMessage) : state.firstMessage;
      const { settingsRequest } = state;
      const isSettingsRefused = settingsRequest !== undefined && settingsRequest.requestId === message.requestId;
      return {
        ...withNotice(rejectSubmission(state, message.chatId, message.requestId), message.message, message.chatId),
        firstMessage,
        settingsRequest: isSettingsRefused ? { ...settingsRequest, status: "failed" } : settingsRequest,
      };
    }
  }
}

function skillsFrom({ skills: list, unavailable }: SkillListing): ChatSkills {
  return { list, ...(unavailable && { unavailable }) };
}

function listingFrom({ entries, truncated, unavailable }: FolderListing): FolderListing {
  return { entries, ...(truncated && { truncated }), ...(unavailable !== undefined && { unavailable }) };
}

function withProfile(state: AppState, profileId: string, change: Partial<ProfileSummary>): AppState {
  return {
    ...state,
    profiles: state.profiles.map((profile) => (profile.id === profileId ? { ...profile, ...change } : profile)),
  };
}

function applyHistoryPage(state: AppState, page: Extract<ServerMessage, { type: "history" }>): AppState {
  const { chatId } = page;
  const earlierPages = page.continues ? state.loadingHistories[chatId] : [];
  if (earlierPages === undefined) return state;
  const events = earlierPages.length === 0 ? page.events : [...earlierPages, ...page.events];
  if (page.more) return { ...state, loadingHistories: { ...state.loadingHistories, [chatId]: events } };
  const loaded = {
    ...state,
    histories: { ...state.histories, [chatId]: events },
    loadingHistories: without(state.loadingHistories, chatId),
  };
  return reconcileSubmission(loaded, chatId, events);
}

function withNotice(state: AppState, message: string, chatId?: string): AppState {
  if (chatId === undefined) return { ...state, notice: message };
  return { ...state, chatNotices: { ...state.chatNotices, [chatId]: message } };
}

function withSubmission(state: AppState, chatId: string, submission: Submission): AppState {
  return { ...state, submissions: { ...state.submissions, [chatId]: submission } };
}

function sending({ requestId, prompt, images }: { requestId: string } & OutgoingMessage): Submission {
  return { requestId, prompt, ...(images && { images }), status: "sending" };
}

function notSent(submission: Submission | undefined): Submission | undefined {
  return submission && { ...submission, status: "not-sent" };
}

function unconfirmed(submissions: Record<string, Submission>): Record<string, Submission> {
  return Object.fromEntries(
    Object.entries(submissions).map(([chatId, submission]) => [
      chatId,
      submission.status === "not-sent" ? submission : { ...submission, status: "unconfirmed" },
    ]),
  );
}

function acceptSubmission(state: AppState, event: ChatEvent): AppState {
  return event.type === "user" ? acceptRequest(state, event.chatId, event.requestId) : state;
}

function acceptQueued(state: AppState, { id, queue = [] }: Chat): AppState {
  return queue.reduce((accepted, { requestId }) => acceptRequest(accepted, id, requestId), state);
}

function acceptRequest(state: AppState, chatId: string, requestId: string | undefined): AppState {
  const submission = state.submissions[chatId];
  if (submission === undefined || requestId !== submission.requestId) return state;
  return {
    ...state,
    submissions: without(state.submissions, chatId),
    chatNotices: without(state.chatNotices, chatId),
  };
}

function rejectSubmission(state: AppState, chatId: string | undefined, requestId: string | undefined): AppState {
  const submission = chatId === undefined ? undefined : state.submissions[chatId];
  if (chatId === undefined || submission === undefined || submission.requestId !== requestId) return state;
  return withSubmission(state, chatId, { ...submission, status: "not-sent" });
}

function reconcileSubmission(state: AppState, chatId: string, events: StoredEvent[]): AppState {
  const accepted = events.reduce(acceptSubmission, state);
  const submission = accepted.submissions[chatId];
  if (submission?.status !== "unconfirmed") return accepted;
  return withNotice(
    withSubmission(accepted, chatId, { ...submission, status: "not-sent" }), lostPromptMessage, chatId,
  );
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

function markIdle(chats: Chat[], chatId: string): Chat[] {
  return chats.map((chat) => (chat.id === chatId && chat.status !== "idle" ? { ...chat, status: "idle" } : chat));
}

function without<Value>(record: Record<string, Value>, key: string): Record<string, Value> {
  if (!(key in record)) return record;
  const rest = { ...record };
  delete rest[key];
  return rest;
}

export function withoutReplacedTexts(events: StoredEvent[]): StoredEvent[] {
  const replacedIds = new Set(events.flatMap((event) => (event.type === "text-replaced" ? event.messageIds : [])));
  if (replacedIds.size === 0) return events;
  const isReplaced = (event: StoredEvent) =>
    event.type === "text" && event.messageId !== undefined && replacedIds.has(event.messageId);
  const replacedSeqs = new Set(events.filter(isReplaced).map(({ seq }) => seq));
  return events.filter((event) =>
    event.type === "images" ? !replacedSeqs.has(event.afterSeq ?? 0) : !replacedSeqs.has(event.seq),
  );
}

export function isConnected({ connection, ready }: AppState): boolean {
  return connection === "open" && ready;
}

export function profileOf(state: Pick<AppState, "profiles">, { profileId }: Pick<Chat, "profileId">): ProfileSummary | undefined {
  return state.profiles.find(({ id }) => id === profileId);
}

export function skillsOf(state: AppState, chat: Chat): ChatSkills {
  return state.skills[chat.id] ?? (profileOf(state, chat) ? loadingSkills : unavailableSkills);
}

export type SidebarData = Pick<
  AppState,
  "ready" | "serverStartedAt" | "availableUpdate" | "profiles" | "chats" | "selectedChatId" | "openSubChatId" | "chatNotices"
> & { connected: boolean };

export function sidebarData(state: AppState): SidebarData {
  const { ready, serverStartedAt, availableUpdate, profiles, chats, selectedChatId, openSubChatId, chatNotices } = state;
  const connected = isConnected(state);
  return { ready, serverStartedAt, availableUpdate, profiles, chats, selectedChatId, openSubChatId, chatNotices, connected };
}

export function selectedChat(state: AppState): Chat | undefined {
  return state.chats.find(({ id }) => id === state.selectedChatId);
}

export function openSubChat(state: AppState): Chat | undefined {
  return state.chats.find(({ id }) => id === state.openSubChatId);
}

export function subChatsOf(state: Pick<AppState, "chats">, chatId: string): Chat[] {
  return state.chats.filter(({ parent }) => parent?.chatId === chatId).reverse();
}

export function profileLabel(state: Pick<AppState, "profiles">, profileId: string): string {
  return profileOf(state, { profileId })?.label ?? profileId;
}

export function chatName(chat: Chat): string {
  return chat.title.trim() === "" ? folderName(chat.workingFolder) : chat.title;
}

export function visibleNotices(state: AppState): { message: string; chatId?: string }[] {
  const general = state.notice === undefined ? [] : [{ message: state.notice }];
  const ofChats = [state.selectedChatId, state.openSubChatId].flatMap((chatId) => {
    const message = chatId === undefined ? undefined : state.chatNotices[chatId];
    return message === undefined ? [] : [{ message, chatId }];
  });
  return [...general, ...ofChats];
}
