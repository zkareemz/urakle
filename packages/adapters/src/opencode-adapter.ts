import type { AgentAdapter, TurnImage, TurnRequest } from "./adapter.ts";
import { modelArgs } from "./model-args.ts";
import { openCodeModelsQuery } from "./opencode-models.ts";
import { createOpenCodeParser } from "./opencode-parser.ts";
import { openCodeSkillsQuery } from "./opencode-skills.ts";
import { isUsableSessionId } from "./session-id.ts";
import { shellCommandReader } from "./shell-command.ts";

const binaryName = "opencode";
const headlessArgs = ["run", "--format", "json"];
const skipPermissionsArg = "--auto";
const privateServerArg = "--standalone";

export const openCodeAdapter: AgentAdapter = {
  kind: "opencode",
  maxPromptBytes: 900_000,
  maxShellOutputBytes: 51_200,
  createModelsQuery: openCodeModelsQuery,
  createSkillsQuery: openCodeSkillsQuery,
  buildCommand(request) {
    const { profile, prompt, images = [], sessionId } = request;
    const { options: selection, extra } = modelArgs(request, "opencode");
    const fixedArgs = [...headlessArgs, skipPermissionsArg, privateServerArg];
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...fixedArgs, ...resumeArgs(sessionId), ...selection, ...images.flatMap(imageArgs), ...extra],
      env: { ...profile.env },
      input: prompt,
    };
  },
  createParser: createOpenCodeParser,
  shellCommand: shellCommandReader("shell", "command"),
};

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume OpenCode: invalid session id "${sessionId}"`);
  return ["--session", sessionId];
}

function imageArgs({ path }: TurnImage): string[] {
  return ["--file", path];
}
