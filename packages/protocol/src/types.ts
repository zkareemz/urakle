export type AgentKind = string;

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
} & ModelListing & { limits?: AgentLimits; signedOut?: true };

export type SupportedAgent = { kind: AgentKind; label: string; takesConfigFolder?: true };

export type CustomProfile = {
  id: string;
  label: string;
  agent: AgentKind;
  binaryPath?: string;
  configFolder?: string;
};

export type CustomProfileInput = Omit<CustomProfile, "id"> & { id?: string };

export type ListedCustomProfile = CustomProfile & { problem?: string };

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

export type TaskEndBody = { type: "task-ended"; taskId: string; images?: string[] } & (
  | { reason: "completed" | "stopped" }
  | { reason: "failed"; errorText: string }
);

export type TaskStartBody = {
  type: "task-started";
  taskId: string;
  agentName: string;
  subChatId: string;
  task: string;
  images?: string[];
};

export type TaskEventBody = TaskStartBody | TaskEndBody;

export type ChatEventBody =
  | AgentEventBody
  | TaskEventBody
  | { type: "images"; images: string[]; callId?: string; afterSeq?: number }
  | ({ type: "user"; prompt: string; images?: string[]; requestId?: string; origin?: PromptOrigin } & ModelSelection)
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

export type QueuedMessage = { requestId: string; prompt: string; images?: string[]; held?: true };

export type ParentChat = { chatId: string; agentName: string };

export type NamedAgent = ModelSelection & {
  id: string;
  name: string;
  profileId: string;
  description?: string;
  instructions?: string;
};

export type NamedAgentInput = Omit<NamedAgent, "id"> & { id?: string };

export type AvailableUpdate = { version: string; currentVersion: string; command: string };

export type SkillListing = { skills: AgentSkill[]; unavailable?: true };

export type FolderListing = { entries: FolderEntry[]; truncated?: true; unavailable?: string };

export type ProtocolVersion = 4;

export type ClientMessage =
  | { type: "hello"; version: ProtocolVersion }
  | { type: "pick-folder"; requestId: string }
  | ({ type: "create-chat"; requestId: string; profileId: string; workingFolder: string } & ModelSelection)
  | { type: "open-chat"; chatId: string }
  | { type: "delete-chat"; chatId: string }
  | { type: "list-skills"; chatId: string }
  | { type: "list-files"; chatId: string; folder: string }
  | { type: "list-new-chat-skills"; profileId: string; workingFolder: string }
  | { type: "list-new-chat-files"; workingFolder: string; folder: string }
  | { type: "send"; requestId: string; chatId: string; prompt: string; images?: string[] }
  | { type: "send-queued"; chatId: string; requestId: string }
  | { type: "remove-queued"; chatId: string; requestId: string }
  | { type: "stop"; chatId: string }
  | { type: "save-agent"; requestId: string; agent: NamedAgentInput }
  | { type: "delete-agent"; requestId: string; agentId: string }
  | { type: "save-profile"; requestId: string; profile: CustomProfileInput }
  | { type: "delete-profile"; requestId: string; profileId: string };

export type ServerMessage =
  | {
      type: "init";
      version: ProtocolVersion;
      profiles: ProfileSummary[];
      chats: Chat[];
      agents: NamedAgent[];
      customProfiles: ListedCustomProfile[];
      supportedAgents: SupportedAgent[];
      defaultWorkingFolder?: string;
      serverStartedAt?: number;
      folderPicker?: true;
    }
  | { type: "folder-picked"; requestId: string; folder?: string; unavailable?: true; busy?: true }
  | { type: "update-available"; update: AvailableUpdate }
  | { type: "agents"; agents: NamedAgent[] }
  | { type: "agent-saved"; requestId: string }
  | { type: "profiles"; profiles: ProfileSummary[]; customProfiles: ListedCustomProfile[] }
  | { type: "profile-saved"; requestId: string }
  | { type: "login"; profileId: string; signedOut?: true }
  | { type: "limits"; profileId: string; limits: AgentLimits }
  | ({ type: "models"; profileId: string } & ModelListing)
  | { type: "chat"; chat: Chat }
  | { type: "chat-created"; requestId: string; chatId: string }
  | { type: "chat-deleted"; chatId: string }
  | ({ type: "skills"; chatId: string } & SkillListing)
  | ({ type: "files"; chatId: string; folder: string } & FolderListing)
  | ({ type: "new-chat-skills"; profileId: string; workingFolder: string } & SkillListing)
  | ({ type: "new-chat-files"; workingFolder: string; folder: string } & FolderListing)
  | { type: "history"; chatId: string; events: StoredEvent[]; continues?: true; more?: true }
  | { type: "event"; event: ChatEvent }
  | { type: "error"; message: string; chatId?: string; requestId?: string; reload?: true };
