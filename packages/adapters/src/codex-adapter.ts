import type { AgentAdapter, TurnImage } from "./adapter.ts";
import { codexLimitsQuery } from "./codex-limits.ts";
import { codexLoginQuery } from "./codex-login.ts";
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
const promptFromStdin = "-";

export const codexAdapter: AgentAdapter = {
  kind: "codex",
  maxPromptBytes: 900_000,
  maxShellOutputBytes: 40_000,
  configFolderVariable: "CODEX_HOME",
  createLoginQuery: codexLoginQuery,
  createLimitsQuery: codexLimitsQuery,
  createModelsQuery: codexModelsQuery,
  createSkillsQuery: codexSkillsQuery,
  buildCommand(request) {
    const { profile, prompt, images = [], sessionId } = request;
    const { options: selection, extra } = modelArgs(request, "codex");
    const extraArgsEndedByOwnFlag = [...extra, ...selection, jsonOutputArg];
    const imagesEndedByOwnFlag = [...images.flatMap(imageArgs), ...skipChecksArgs];
    const turnArgs =
      sessionId === undefined ? imagesEndedByOwnFlag : ["resume", ...imagesEndedByOwnFlag, resumableId(sessionId)];
    return {
      command: profile.binaryPath ?? binaryName,
      args: ["exec", ...extraArgsEndedByOwnFlag, ...turnArgs, promptFromStdin],
      env: { ...profile.env },
      input: prompt,
    };
  },
  createParser: createCodexParser,
  shellCommand: shellCommandReader("command_execution", "command", withoutShellWrapper),
  isSessionNotFound: (failureText, sessionId) => failureText.includes(`no rollout found for thread id ${sessionId}`),
};

function imageArgs({ path }: TurnImage): string[] {
  if (path.includes(",")) throw new Error(`Codex cannot open an image whose path contains a comma: ${path}`);
  return ["--image", path];
}

function resumableId(sessionId: string): string {
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume Codex: invalid session id "${sessionId}"`);
  return sessionId;
}
