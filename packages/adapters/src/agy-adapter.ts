import type { AgentAdapter, TurnRequest } from "./adapter.ts";
import { agyLimitsQuery } from "./agy-limits.ts";
import { agyModelsQuery } from "./agy-models.ts";
import { agySkillsQuery } from "./agy-skills.ts";
import { createAgyParser } from "./agy-parser.ts";
import { modelArgs } from "./model-args.ts";
import { isUsableSessionId } from "./session-id.ts";
import { shellCommandReader } from "./shell-command.ts";
import { leadingSlashCommand } from "./slash-command.ts";

const binaryName = "agy";
const headlessArgs = ["--output-format", "stream-json"];
const skipPermissionsArg = "--dangerously-skip-permissions";
const cutMark = "…";

export const agyAdapter: AgentAdapter = {
  kind: "agy",
  maxPromptBytes: 180_000,
  createLimitsQuery: agyLimitsQuery,
  createModelsQuery: agyModelsQuery,
  createSkillsQuery: agySkillsQuery,
  buildCommand(request) {
    const { profile, prompt, sessionId } = request;
    const { options: selection, extra } = modelArgs(request, "go");
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...headlessArgs, skipPermissionsArg, ...resumeArgs(sessionId), ...selection, ...extra],
      env: { ...profile.env },
      input: prompt,
    };
  },
  createParser: createAgyParser,
  leadingCommand: leadingSlashCommand,
  shellCommand: shellCommandReader("run_command", "CommandLine", completeCommand),
  isSessionNotFound: (failureText, sessionId) => failureText.includes(`conversation "${sessionId}" not found`),
};

function completeCommand(command: string): string | undefined {
  return command.endsWith(cutMark) ? undefined : command;
}

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume agy: invalid session id "${sessionId}"`);
  return ["--conversation", sessionId];
}
