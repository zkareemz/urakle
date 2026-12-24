import { readFileSync } from "node:fs";
import type { AgentAdapter, TurnImage, TurnRequest } from "./adapter.ts";
import { claudeLimitsQuery } from "./claude-limits.ts";
import { claudeLoginQuery } from "./claude-login.ts";
import { claudeModelsQuery } from "./claude-models.ts";
import { claudeSkillsQuery } from "./claude-skills.ts";
import { createClaudeParser } from "./claude-parser.ts";
import { modelArgs } from "./model-args.ts";
import { isUsableSessionId } from "./session-id.ts";
import { shellCommandReader } from "./shell-command.ts";
import { leadingSlashCommand } from "./slash-command.ts";

const binaryName = "claude";
const headlessArgs = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
const jsonInputArgs = ["--input-format", "stream-json"];
const skipPermissionsArg = "--dangerously-skip-permissions";

export const claudeAdapter: AgentAdapter = {
  kind: "claude",
  maxPromptBytes: 900_000,
  maxShellOutputBytes: 30_000,
  configFolderVariable: "CLAUDE_CONFIG_DIR",
  createLoginQuery: claudeLoginQuery,
  createLimitsQuery: claudeLimitsQuery,
  createModelsQuery: claudeModelsQuery,
  createSkillsQuery: claudeSkillsQuery,
  buildCommand(request) {
    const { profile, prompt, images = [], sessionId } = request;
    const { options: selection, extra } = modelArgs(request);
    const inputArgs = images.length > 0 ? jsonInputArgs : [];
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...headlessArgs, skipPermissionsArg, ...inputArgs, ...resumeArgs(sessionId), ...selection, ...extra],
      env: { ...profile.env },
      input: images.length > 0 ? messageWithImages(prompt, images) : prompt,
    };
  },
  createParser: createClaudeParser,
  leadingCommand: leadingSlashCommand,
  shellCommand: shellCommandReader("Bash", "command"),
  isSessionNotFound: (failureText, sessionId) =>
    failureText.includes(`No conversation found with session ID: ${sessionId}`),
};

function messageWithImages(prompt: string, images: TurnImage[]): string {
  const imageBlocks = images.map(({ path, mediaType }) => ({
    type: "image",
    source: { type: "base64", media_type: mediaType, data: readFileSync(path, "base64") },
  }));
  const content = [...imageBlocks, { type: "text", text: prompt }];
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume Claude Code: invalid session id "${sessionId}"`);
  return ["--resume", sessionId];
}
