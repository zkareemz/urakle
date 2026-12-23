import type { AgentAdapter } from "./adapter.ts";
import { codexLimitsQuery } from "./codex-limits.ts";
import { codexModelsQuery } from "./codex-models.ts";
import { codexSkillsQuery } from "./codex-skills.ts";
import { createCodexParser } from "./codex-parser.ts";
import { withoutShellWrapper } from "./codex-shell-command.ts";
import { modelArgs } from "./model-args.ts";
import { isUsableSessionId } from "./session-id.ts";
import { shellCommandReader } from "./shell-command.ts";

const binaryName = "codex";
const jsonOutputArg = "--json";
const skipChecksArgs = ["--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"];
const readFromStdinPrompt = "-";

export const codexAdapter: AgentAdapter = {
  kind: "codex",
  capabilities: { resume: true, liveTokens: false, skipPermissions: true },
  irrelevantStderrLines: [/^Reading additional input from stdin\b/],
  createLimitsQuery: codexLimitsQuery,
  createModelsQuery: codexModelsQuery,
  createSkillsQuery: codexSkillsQuery,
  buildCommand(request) {
    const { profile, prompt, sessionId } = request;
    const { options: selection, extra } = modelArgs(request, "codex");
    const extraArgsEndedByOwnFlag = [...extra, ...selection, jsonOutputArg];
    const turnArgs = sessionId === undefined ? skipChecksArgs : ["resume", ...skipChecksArgs, resumableId(sessionId)];
    return {
      command: profile.binaryPath ?? binaryName,
      args: ["exec", ...extraArgsEndedByOwnFlag, ...turnArgs, "--", literalPrompt(prompt)],
      env: { ...profile.env },
    };
  },
  createParser: createCodexParser,
  shellCommand: shellCommandReader("command_execution", "command", withoutShellWrapper),
  isSessionNotFound: (failureText, sessionId) => failureText.includes(`no rollout found for thread id ${sessionId}`),
};

function resumableId(sessionId: string): string {
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume Codex: invalid session id "${sessionId}"`);
  return sessionId;
}

function literalPrompt(prompt: string): string {
  return prompt === readFromStdinPrompt ? ` ${prompt}` : prompt;
}
