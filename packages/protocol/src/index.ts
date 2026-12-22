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
} & { limits?: AgentLimits; models?: AgentModel[] };

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type AgentEventBody =
  | { type: "session"; sessionId: string }
  | { type: "text-delta"; text: string }
  | { type: "status"; message: string }
  | { type: "text"; text: string; messageId?: string }
  | { type: "text-replaced"; messageIds: string[] }
  | { type: "tool-call"; callId: string; name: string; input?: JsonValue }
  | { type: "tool-result"; callId: string; output: string; isError: boolean }
  | { type: "error"; message: string };

export type ChatEventBody =
  | AgentEventBody
  | ({ type: "user"; prompt: string; requestId?: string } & ModelSelection)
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
};

export type ProtocolVersion = 2;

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
  | { type: "stop"; chatId: string };

export type ServerMessage =
  | {
      type: "init";
      version: ProtocolVersion;
      profiles: ProfileSummary[];
      chats: Chat[];
      defaultWorkingFolder?: string;
      serverStartedAt?: number;
      folderPicker?: true;
    }
  | { type: "folder-picked"; requestId: string; folder?: string; unavailable?: true }
  | { type: "chats"; chats: Chat[] }
  | { type: "limits"; profileId: string; limits: AgentLimits }
  | { type: "chat"; chat: Chat }
  | { type: "chat-created"; requestId: string; chatId: string }
  | { type: "chat-deleted"; chatId: string }
  | { type: "skills"; chatId: string; skills: AgentSkill[]; unavailable?: true }
  | { type: "files"; chatId: string; folder: string; entries: FolderEntry[]; truncated?: true; unavailable?: string }
  | { type: "history"; chatId: string; events: StoredEvent[]; continues?: true; more?: true }
  | { type: "event"; event: ChatEvent }
  | { type: "error"; message: string; chatId?: string; requestId?: string; reload?: true };
