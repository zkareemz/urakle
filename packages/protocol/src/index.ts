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

export type ProfileSummary = Pick<Profile, ProfileSummaryField> & {
  [Field in Exclude<keyof Profile, ProfileSummaryField>]?: never;
} & { limits?: AgentLimits };

export type AgentEventBody =
  | { type: "session"; sessionId: string }
  | { type: "text-delta"; text: string }
  | { type: "status"; message: string }
  | { type: "text"; text: string; messageId?: string }
  | { type: "text-replaced"; messageIds: string[] }
  | { type: "tool-call"; callId: string; name: string; input: unknown }
  | { type: "tool-result"; callId: string; output: string; isError: boolean }
  | { type: "error"; message: string };

export type ChatEventBody =
  | AgentEventBody
  | { type: "user"; prompt: string }
  | { type: "turn-end"; reason: "completed" | "stopped"; exitCode: number | null }
  | { type: "turn-end"; reason: "failed"; exitCode: number | null; errorText: string };

export type LiveEventType = "text-delta" | "status";

export type ChatEvent = ChatEventBody & {
  chatId: string;
  seq: number;
  timestamp: number;
};

export type Chat = {
  id: string;
  title: string;
  profileId: string;
  workingFolder: string;
  sessionId?: string;
  status: "idle" | "running";
};

export type ClientMessage =
  | { type: "hello" }
  | { type: "list-chats" }
  | { type: "create-chat"; requestId: string; profileId: string; workingFolder: string }
  | { type: "open-chat"; chatId: string }
  | { type: "send"; chatId: string; prompt: string }
  | { type: "stop"; chatId: string };

export type ServerMessage =
  | {
      type: "init";
      profiles: ProfileSummary[];
      chats: Chat[];
      defaultWorkingFolder?: string;
    }
  | { type: "chats"; chats: Chat[] }
  | { type: "limits"; profileId: string; limits: AgentLimits }
  | { type: "chat"; chat: Chat }
  | { type: "chat-created"; requestId: string; chatId: string }
  | { type: "history"; chatId: string; events: ChatEvent[] }
  | { type: "event"; event: ChatEvent }
  | { type: "error"; message: string; chatId?: string };
