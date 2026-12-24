import type { AgentEventBody } from "@urakle/protocol";
import type { AgentOutput, AgentParser } from "./adapter.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject, type JsonObject } from "./json.ts";
import { createLineParser } from "./line-parser.ts";
import { readOpenCodeToolPart } from "./opencode-tool-part.ts";
import { isUsableSessionId } from "./session-id.ts";

const lineTypesNotShown = new Set<unknown>(["step_start", "step_finish", "reasoning"]);

export function createOpenCodeParser(): AgentParser {
  let hasSession = false;
  let hasShownSomething = false;
  let hasUnrecognizedOutput = false;

  const lineParser = createLineParser("OpenCode", (line) => {
    const message = parseJsonObject(line);
    if (message === undefined) return isUsageOfHelpText(line) ? [] : undefined;
    const session = readSession(message);
    const outputs = readMessage(message);
    if (outputs !== undefined) return [...session, ...outputs];
    hasUnrecognizedOutput = true;
    return session.length > 0 ? session : undefined;
  });

  return {
    push(line) {
      const events = lineParser.push(line);
      if (events.some(isVisible)) hasShownSomething = true;
      return events;
    },
    flush(outcome) {
      const events = lineParser.flush?.(outcome) ?? [];
      return events.length > 0 || outcome?.stoppedByUser ? events : readMissingReply();
    },
  };

  function readSession({ sessionID: sessionId }: JsonObject): AgentEventBody[] {
    if (hasSession || !isUsableSessionId(sessionId)) return [];
    hasSession = true;
    return [{ type: "session", sessionId }];
  }

  function readMissingReply(): AgentEventBody[] {
    if (hasShownSomething || !hasUnrecognizedOutput) return [];
    hasUnrecognizedOutput = false;
    return [{ type: "error", message: "urakle did not understand OpenCode's reply. Its output format may have changed." }];
  }
}

function isUsageOfHelpText(line: string): boolean {
  return line.trim().startsWith("opencode run [flags]");
}

function isVisible({ type }: AgentOutput): boolean {
  return type !== "session" && type !== "status";
}

function readMessage(message: JsonObject): AgentOutput[] | undefined {
  switch (message.type) {
    case "text":
      return readText(message.part);
    case "tool_use":
      return readToolUse(message.part);
    case "retry":
      return [{ type: "status", message: retryMessage(message) }];
    case "background_wait":
      return [{ type: "status", message: backgroundMessage(message.jobs) }];
    case "error":
      return [{ type: "error", message: errorMessage(message) ?? "OpenCode ended the turn with an error (no details given)" }];
    default:
      return lineTypesNotShown.has(message.type) ? [] : undefined;
  }
}

function readText(part: unknown): AgentEventBody[] | undefined {
  if (!isJsonObject(part) || typeof part.text !== "string") return undefined;
  const { text } = part;
  return text.trim() === "" ? [] : [{ type: "text", text }];
}

function readToolUse(part: unknown): AgentOutput[] | undefined {
  const tool = readOpenCodeToolPart(part);
  if (tool === undefined) return undefined;
  const { callId, name, input, output, isError, images } = tool;
  return [{ type: "tool-call", callId, name, input }, { type: "tool-result", callId, output, isError }, ...images];
}

function retryMessage(retry: JsonObject): string {
  const reason = errorMessage(retry);
  const failure = `OpenCode's request failed${reason === undefined ? "" : ` (${reason})`}.`;
  return Number.isInteger(retry.attempt) ? `${failure} Retry ${retry.attempt}.` : `${failure} Retrying.`;
}

function backgroundMessage(jobs: unknown): string {
  const titles = Array.isArray(jobs) ? jobs.filter(isJsonObject).map(({ title }) => title) : [];
  const named = titles.filter(isNonEmptyString).join(", ");
  return `OpenCode is waiting for background work${named === "" ? "" : `: ${named}`}`;
}

function errorMessage({ error }: JsonObject): string | undefined {
  return isJsonObject(error) && isNonEmptyString(error.message) ? error.message : undefined;
}
