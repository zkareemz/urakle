import type { AgentAdapter, TurnRequest } from "./adapter.ts";
import { claudeLimitsQuery } from "./claude-limits.ts";
import { claudeModelsQuery } from "./claude-models.ts";
import { claudeSkillsQuery } from "./claude-skills.ts";
import { createClaudeParser } from "./claude-parser.ts";
import { modelArgs } from "./model-args.ts";
import { isUsableSessionId } from "./session-id.ts";
import { shellCommandReader } from "./shell-command.ts";
import { leadingSlashCommand } from "./slash-command.ts";

const binaryName = "claude";
const headlessArgs = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
const skipPermissionsArg = "--dangerously-skip-permissions";

export const claudeAdapter: AgentAdapter = {
  kind: "claude",
  maxPromptBytes: 900_000,
  createLimitsQuery: claudeLimitsQuery,
  createModelsQuery: claudeModelsQuery,
  createSkillsQuery: claudeSkillsQuery,
  buildCommand(request) {
    const { profile, prompt, sessionId } = request;
    const { options: selection, extra } = modelArgs(request);
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...headlessArgs, skipPermissionsArg, ...resumeArgs(sessionId), ...selection, ...extra],
      env: { ...profile.env },
      input: prompt,
    };
  },
  createParser: createClaudeParser,
  leadingCommand: leadingSlashCommand,
  shellCommand: shellCommandReader("Bash", "command"),
  isSessionNotFound: (failureText, sessionId) =>
    failureText.includes(`No conversation found with session ID: ${sessionId}`),
};

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume Claude Code: invalid session id "${sessionId}"`);
  return ["--resume", sessionId];
}
