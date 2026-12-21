import type { AgentAdapter, TurnRequest } from "./adapter.ts";
import { agyLimitsQuery } from "./agy-limits.ts";
import { createAgyParser } from "./agy-parser.ts";
import { isUsableSessionId } from "./session-id.ts";

const binaryName = "agy";
const headlessArgs = ["--output-format", "stream-json"];
const skipPermissionsArg = "--dangerously-skip-permissions";
const looksLikeOption = /^-\S/;

export const agyAdapter: AgentAdapter = {
  kind: "agy",
  capabilities: { resume: true, liveTokens: true, skipPermissions: true },
  createLimitsQuery: agyLimitsQuery,
  buildCommand({ profile, prompt, sessionId }) {
    const options = [...headlessArgs, skipPermissionsArg, ...resumeArgs(sessionId)];
    return {
      command: profile.binaryPath ?? binaryName,
      args: [...options, "-p", literalPrompt(prompt), ...(profile.extraArgs ?? [])],
      env: { ...profile.env },
    };
  },
  createParser: createAgyParser,
  isSessionNotFound: (failureText, sessionId) => failureText.includes(`conversation "${sessionId}" not found`),
};

function resumeArgs(sessionId: TurnRequest["sessionId"]): string[] {
  if (sessionId === undefined) return [];
  if (!isUsableSessionId(sessionId)) throw new Error(`Cannot resume agy: invalid session id "${sessionId}"`);
  return ["--conversation", sessionId];
}

function literalPrompt(prompt: string): string {
  return looksLikeOption.test(prompt) ? ` ${prompt}` : prompt;
}
