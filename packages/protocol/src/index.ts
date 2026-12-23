export type AgentKind = string;

export type AgentCapabilities = {
  resume: boolean;
  liveTokens: boolean;
  skipPermissions: boolean;
};

export type Profile = {
  id: string;
  label: string;
  agent: AgentKind;
  binaryPath?: string;
  env?: Record<string, string>;
  extraArgs?: string[];
};

type ProfileSummaryField = "id" | "label" | "agent";

export type UsageWindow = { usedPercent: number; resetsAt?: number };

export type LimitWindows = {
  hourly?: UsageWindow & { hours: number };
  weekly?: UsageWindow;
};

export type AgentLimits = LimitWindows & {
  groups?: (LimitWindows & { name: string })[];
  reportedAt?: number;
  refreshFailed?: boolean;
};

export type AgentModel = {
  id: string;
  label: string;
  resolvedModel?: string;
  effortLevels?: string[];
  defaultEffort?: string;
  isDefault?: boolean;
};

export type AgentSkill = {
  name: string;
  description?: string;
  invocation: string;
};

export type FolderEntry = {
  name: string;
  kind: "file" | "folder";
};

export type ProfileSummary = Pick<Profile, ProfileSummaryField> & {
  [Field in Exclude<keyof Profile, ProfileSummaryField>]?: never;
} & ModelListing & { limits?: AgentLimits };

export type ModelListing = {
  models?: AgentModel[];
  checkingModels?: true;
  modelsProblem?: string;
};

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type AgentEventBody =
  | { type: "session"; sessionId: string }
  | { type: "text-delta"; text: string }
  | { type: "status"; message: string }
  | { type: "text"; text: string; messageId?: string }
  | { type: "text-replaced"; messageIds: string[] }
  | { type: "tool-call"; callId: string; name: string; input?: JsonValue; delegation?: true }
  | { type: "tool-result"; callId: string; output: string; isError: boolean; interrupted?: true }
  | { type: "error"; message: string };

export type PromptOrigin = "main-agent" | "task-results";

export type TaskEndBody =
  | { type: "task-ended"; taskId: string; reason: "completed" | "stopped" }
  | { type: "task-ended"; taskId: string; reason: "failed"; errorText: string };

export type TaskStartBody = {
  type: "task-started";
  taskId: string;
  agentName: string;
  subChatId: string;
  task: string;
};

export type TaskEventBody = TaskStartBody | TaskEndBody;

export type ChatEventBody =
  | AgentEventBody
  | TaskEventBody
  | ({ type: "user"; prompt: string; requestId?: string; origin?: PromptOrigin } & ModelSelection)
  | { type: "turn-end"; reason: "completed" | "stopped"; exitCode: number | null }
  | { type: "turn-end"; reason: "failed"; exitCode: number | null; errorText: string };

export type LiveEventType = "text-delta" | "status";

export type StoredEventBody = Exclude<ChatEventBody, { type: LiveEventType }>;

type EventStamp = {
  chatId: string;
  seq: number;
  timestamp: number;
};

export type ChatEvent = ChatEventBody & EventStamp;

export type StoredEvent = StoredEventBody & EventStamp;

export type ModelSelection = {
  model?: string;
  effort?: string;
};

export type Chat = ModelSelection & {
  id: string;
  title: string;
  profileId: string;
  workingFolder: string;
  sessionId?: string;
  status: "idle" | "running";
  parent?: ParentChat;
  queue?: QueuedMessage[];
};

export type QueuedMessage = { requestId: string; prompt: string; held?: true };

export type ParentChat = { chatId: string; agentName: string };

export type NamedAgent = ModelSelection & {
  id: string;
  name: string;
  profileId: string;
  description?: string;
  instructions?: string;
};

export type NamedAgentInput = Omit<NamedAgent, "id"> & { id?: string };

export type ProtocolVersion = 3;

export type ClientMessage =
  | { type: "hello"; version: ProtocolVersion }
  | { type: "list-chats" }
  | { type: "pick-folder"; requestId: string }
  | ({ type: "create-chat"; requestId: string; profileId: string; workingFolder: string } & ModelSelection)
  | { type: "open-chat"; chatId: string }
  | { type: "delete-chat"; chatId: string }
  | { type: "list-skills"; chatId: string }
  | { type: "list-files"; chatId: string; folder: string }
  | { type: "send"; requestId: string; chatId: string; prompt: string }
  | { type: "send-queued"; chatId: string; requestId: string }
  | { type: "remove-queued"; chatId: string; requestId: string }
  | { type: "stop"; chatId: string }
  | { type: "save-agent"; requestId: string; agent: NamedAgentInput }
  | { type: "delete-agent"; requestId: string; agentId: string };

export type ServerMessage =
  | {
      type: "init";
      version: ProtocolVersion;
      profiles: ProfileSummary[];
      chats: Chat[];
      agents: NamedAgent[];
      defaultWorkingFolder?: string;
      serverStartedAt?: number;
      folderPicker?: true;
    }
  | { type: "folder-picked"; requestId: string; folder?: string; unavailable?: true }
  | { type: "chats"; chats: Chat[] }
  | { type: "agents"; agents: NamedAgent[] }
  | { type: "agent-saved"; requestId: string }
  | { type: "limits"; profileId: string; limits: AgentLimits }
  | ({ type: "models"; profileId: string } & ModelListing)
  | { type: "chat"; chat: Chat }
  | { type: "chat-created"; requestId: string; chatId: string }
  | { type: "chat-deleted"; chatId: string }
  | { type: "skills"; chatId: string; skills: AgentSkill[]; unavailable?: true }
  | { type: "files"; chatId: string; folder: string; entries: FolderEntry[]; truncated?: true; unavailable?: string }
  | { type: "history"; chatId: string; events: StoredEvent[]; continues?: true; more?: true }
  | { type: "event"; event: ChatEvent }
  | { type: "error"; message: string; chatId?: string; requestId?: string; reload?: true };
