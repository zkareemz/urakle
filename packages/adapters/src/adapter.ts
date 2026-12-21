import type { AgentCapabilities, AgentEventBody, AgentKind, Profile } from "@urakle/protocol";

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

export type AgentParser = {
  push(line: string): AgentEventBody[];
  flush?(outcome?: TurnOutcome): AgentEventBody[];
};

export type AgentAdapter = {
  kind: AgentKind;
  capabilities: AgentCapabilities;
  irrelevantStderrLines?: readonly RegExp[];
  buildCommand(request: TurnRequest): AgentCommand;
  createParser(): AgentParser;
  isSessionNotFound?(failureText: string, sessionId: string): boolean;
};
