import type { AgentAdapter, TurnRequest } from "./adapter.ts";
import { claudeLimitsQuery } from "./claude-limits.ts";
import { createClaudeParser } from "./claude-parser.ts";
import { isUsableSessionId } from "./session-id.ts";

const binaryName = "claude";
const headlessArgs = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
const skipPermissionsArg = "--dangerously-skip-permissions";

export const claudeAdapter: AgentAdapter = {
  kind: "claude",
  capabilities: { resume: true, liveTokens: true, skipPermissions: true },
  createLimitsQuery: claudeLimitsQuery,
  buildCommand({ profile, prompt, sessionId }) {
    const options = [...headlessArgs, skipPermissionsArg, ...resumeArgs(sessionId), ...(profile.extraArgs ?? [])];
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...options, "--", prompt],
      env: { ...profile.env },
    };
  },
  createParser: createClaudeParser,
  isSessionNotFound: (failureText, sessionId) =>
    failureText.includes(`No conversation found with session ID: ${sessionId}`),
};

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume Claude Code: invalid session id "${sessionId}"`);
  return ["--resume", sessionId];
}
