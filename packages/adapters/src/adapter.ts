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

export type TurnRequest = ModelSelection & {
  profile: Profile;
  prompt: string;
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
  read(line: string): { input: string } | Result | undefined;
  finish?(): Result | undefined;
};

export type LimitsQuery = ProfileQuery<{ limits: AgentLimits }>;
export type ModelsQuery = ProfileQuery<{ models: AgentModel[] | undefined }>;
export type SkillsQuery = ProfileQuery<{ skills: AgentSkill[] | undefined }> & {
  runsIn: "working-folder" | "temporary-folder";
};

export type AgentParser = {
  push(line: string): AgentEventBody[];
  flush?(outcome?: TurnOutcome): AgentEventBody[];
};

export type AgentAdapter = {
  kind: AgentKind;
  maxPromptBytes: number;
  buildCommand(request: TurnRequest): TurnCommand;
  createLimitsQuery?(profile: Profile): LimitsQuery;
  createModelsQuery?(profile: Profile): ModelsQuery;
  createSkillsQuery?(profile: Profile, workingFolder: string): SkillsQuery;
  createParser(onLimits?: (limits: AgentLimits) => void): AgentParser;
  leadingCommand?(prompt: string): string | undefined;
  shellCommand?(call: ToolCall): string | undefined;
  isSessionNotFound?(failureText: string, sessionId: string): boolean;
};
