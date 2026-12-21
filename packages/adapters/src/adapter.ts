import type { AgentCapabilities, AgentEventBody, AgentKind, AgentLimits, Profile } from "@urakle/protocol";

export type TurnRequest = {
  profile: Profile;
  prompt: string;
  sessionId?: string;
};

export type AgentCommand = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

export type TurnOutcome = { stoppedByUser: boolean };

export type LimitsQuery = AgentCommand & {
  initialInput?: string;
  read(line: string): { input: string } | { limits: AgentLimits } | undefined;
};

export type AgentParser = {
  push(line: string): AgentEventBody[];
  flush?(outcome?: TurnOutcome): AgentEventBody[];
};

export type AgentAdapter = {
  kind: AgentKind;
  capabilities: AgentCapabilities;
  irrelevantStderrLines?: readonly RegExp[];
  buildCommand(request: TurnRequest): AgentCommand;
  createLimitsQuery?(profile: Profile): LimitsQuery;
  createParser(onLimits?: (limits: AgentLimits) => void): AgentParser;
  isSessionNotFound?(failureText: string, sessionId: string): boolean;
};
