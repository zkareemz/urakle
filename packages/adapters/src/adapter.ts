import type {
  AgentEventBody,
  AgentKind,
  AgentLimits,
  AgentModel,
  AgentSkill,
  JsonValue,
  ModelSelection,
  Profile,
} from "@urakle/protocol";

export type TurnImage = { path: string; mediaType: string };

export type TurnRequest = ModelSelection & {
  profile: Profile;
  prompt: string;
  images?: TurnImage[];
  sessionId?: string;
};

export type AgentCommand = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

export type TurnCommand = AgentCommand & { input: string };

export type ToolCall = { name: string; input?: JsonValue };

export type TurnOutcome = { stoppedByUser: boolean };

export type ProfileQuery<Result> = AgentCommand & {
  initialInput?: string;
  read(line: string): { input: string } | Result | Promise<Result> | undefined;
  finish?(): Result | undefined;
  readFailure?(errorOutput: string): Result | undefined;
};

export type LoginState = "signed-in" | "signed-out";

export type LoginQuery = ProfileQuery<{ login: LoginState | undefined }>;
export type LimitsQuery = ProfileQuery<{ limits: AgentLimits }>;
export type ModelsQuery = ProfileQuery<{ models: AgentModel[] | undefined }>;
export type SkillsQuery = ProfileQuery<{ skills: AgentSkill[] | undefined }> & {
  runsIn: "working-folder" | "temporary-folder";
};

export type AgentImage = { type: "image"; callId?: string } & (
  | { base64: string }
  | { path: string }
  | { folder: string }
);

export type AgentOutput = AgentEventBody | AgentImage;

export type AgentParser = {
  push(line: string): AgentOutput[];
  flush?(outcome?: TurnOutcome): AgentOutput[];
};

export type ParserOptions = {
  env?: Record<string, string>;
  onLimits?(limits: AgentLimits): void;
};

export type AgentAdapter = {
  kind: AgentKind;
  maxPromptBytes: number;
  maxShellOutputBytes: number;
  configFolderVariable?: string;
  buildCommand(request: TurnRequest): TurnCommand;
  createLoginQuery?(profile: Profile): LoginQuery;
  createLimitsQuery?(profile: Profile): LimitsQuery;
  createModelsQuery?(profile: Profile): ModelsQuery;
  createSkillsQuery?(profile: Profile, workingFolder: string): SkillsQuery;
  createParser(options?: ParserOptions): AgentParser;
  leadingCommand?(prompt: string): string | undefined;
  shellCommand?(call: ToolCall): string | undefined;
  isSessionNotFound?(failureText: string, sessionId: string): boolean;
};
