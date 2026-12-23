import type { AgentEventBody, AgentLimits, UsageWindow } from "@urakle/protocol";
import type { AgentOutput, AgentParser, ParserOptions } from "./adapter.ts";
import { claudeRetryMessage } from "./claude-retry.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject, type JsonObject } from "./json.ts";
import { createLineParser } from "./line-parser.ts";
import { isUsableSessionId } from "./session-id.ts";
import { toolImages, toolOutputText } from "./tool-output.ts";

const blockTypesNotShown = new Set<unknown>(["thinking", "redacted_thinking"]);

function usageWindow(value: unknown): UsageWindow | undefined {
  if (!isJsonObject(value)) return;
  const { utilization, resetsAt } = value;
  if (typeof utilization !== "number" || !Number.isFinite(utilization) || utilization < 0 || utilization > 1) return;
  if (typeof resetsAt !== "number" || !Number.isSafeInteger(resetsAt) || resetsAt <= 0) return;
  return { usedPercent: utilization * 100, resetsAt: resetsAt * 1000 };
}

function readLimits(info: unknown): AgentLimits | undefined {
  if (!isJsonObject(info) || !isJsonObject(info.unifiedWindows)) return;
  const hourly = usageWindow(info.unifiedWindows.five_hour);
  const weekly = usageWindow(info.unifiedWindows.seven_day);
  if (!hourly && !weekly) return;
  const limits: AgentLimits = {};
  if (hourly) limits.hourly = { ...hourly, hours: 5 };
  if (weekly) limits.weekly = weekly;
  return limits;
}

export function createClaudeParser({ onLimits }: ParserOptions = {}): AgentParser {
  const sentTexts = new Map<string, string | undefined>();
  let sentSessionId: string | undefined;
  let errorsAwaitingResult: string[] = [];
  let hasTurnStarted = false;
  let hasShownSomething = false;
  let hasUnrecognizedReply = false;
  let unfinishedText = "";
  let isNewMessage = false;

  const lineParser = createLineParser("Claude Code", (line) => {
    const message = parseJsonObject(line);
    switch (message?.type) {
      case "system":
        return readSystemMessage(message);
      case "stream_event":
        return isFromSubAgent(message) ? [] : readStreamEvent(message);
      case "assistant":
        return isFromSubAgent(message) ? readToolCalls(message) : readAssistant(message);
      case "user":
        return contentBlocks(message).flatMap(readToolResult);
      case "result":
        return readResult(message);
      case "rate_limit_event": {
        const limits = readLimits(message.rate_limit_info);
        if (limits) onLimits?.(limits);
        return [];
      }
      default:
        if (message !== undefined && hasTurnStarted) hasUnrecognizedReply = true;
        return undefined;
    }
  });

  return {
    push(line) {
      const events = lineParser.push(line);
      if (events.some(isVisible)) hasShownSomething = true;
      return events.some(({ type }) => type === "error") ? [...finishText(), ...events] : events;
    },
    flush(outcome) {
      const events = [...finishText(), ...(lineParser.flush?.(outcome) ?? [])];
      return outcome?.stoppedByUser ? events : [...events, ...readMissingReply()];
    },
  };

  function readStreamEvent({ event }: JsonObject): AgentEventBody[] {
    if (!isJsonObject(event)) return [];
    if (event.type === "message_start") isNewMessage = true;
    const text = event.type === "content_block_delta" ? textDeltaOf(event.delta) : undefined;
    if (text === undefined) return [];
    unfinishedText = isNewMessage ? text : unfinishedText + text;
    isNewMessage = false;
    return [{ type: "text-delta", text }];
  }

  function finishText(): AgentEventBody[] {
    return unfinishedText.trim() === "" ? [] : sendText(unfinishedText);
  }

  function readMissingReply(): AgentEventBody[] {
    if (hasShownSomething || !hasUnrecognizedReply) return [];
    hasUnrecognizedReply = false;
    const message = "urakle did not understand Claude Code's reply. Its output format may have changed.";
    return [{ type: "error", message }];
  }

  function readSystemMessage(message: JsonObject): AgentEventBody[] {
    if (message.subtype === "api_retry") return [{ type: "status", message: claudeRetryMessage(message) }];
    return message.subtype === "init" ? readSession(message) : [];
  }

  function readSession({ session_id: sessionId }: JsonObject): AgentEventBody[] {
    hasTurnStarted = true;
    if (!isUsableSessionId(sessionId) || sessionId === sentSessionId) return [];
    sentSessionId = sessionId;
    return [{ type: "session", sessionId }];
  }

  function readAssistant(message: JsonObject): AgentEventBody[] {
    const { error, uuid } = message;
    if (!isContentRecognized(message)) hasUnrecognizedReply = true;
    const replaced = readReplacedMessages(message);
    if (!isNonEmptyString(error)) {
      errorsAwaitingResult = [];
      const messageId = isNonEmptyString(uuid) ? uuid : undefined;
      return [...replaced, ...readBlocks(message, (text) => sendText(text, messageId))];
    }
    const events = [...replaced, ...readBlocks(message, sendAssistantError)];
    const isDescribed = events.some(({ type }) => type === "error");
    return isDescribed ? events : [...events, ...sendAssistantError(`Claude Code reported an error (${error})`)];
  }

  function readReplacedMessages({ supersedes }: JsonObject): AgentEventBody[] {
    const messageIds = Array.isArray(supersedes) ? supersedes.filter(isNonEmptyString) : [];
    if (messageIds.length === 0) return [];
    for (const [text, messageId] of sentTexts) {
      if (messageId !== undefined && messageIds.includes(messageId)) sentTexts.delete(text);
    }
    return [{ type: "text-replaced", messageIds }];
  }

  function readResult(message: JsonObject): AgentEventBody[] {
    const reportedErrors = errorsAwaitingResult;
    errorsAwaitingResult = [];
    return isFailedResult(message) ? readFailure(message, reportedErrors) : readResultText(message, reportedErrors);
  }

  function readResultText({ result }: JsonObject, reportedErrors: string[]): AgentEventBody[] {
    if (typeof result !== "string") hasUnrecognizedReply = true;
    if (!isNonEmptyString(result) || sentTexts.has(result) || reportedErrors.includes(result)) return [];
    return sendText(result);
  }

  function sendText(text: string, messageId?: string): AgentEventBody[] {
    unfinishedText = "";
    sentTexts.set(text, messageId);
    return [messageId === undefined ? { type: "text", text } : { type: "text", text, messageId }];
  }

  function sendAssistantError(message: string): AgentEventBody[] {
    errorsAwaitingResult.push(message);
    return [{ type: "error", message }];
  }
}

function isVisible({ type }: AgentOutput): boolean {
  return type === "text" || type === "tool-call" || type === "tool-result" || type === "error";
}

function isContentRecognized({ message }: JsonObject): boolean {
  const content = isJsonObject(message) ? message.content : undefined;
  return Array.isArray(content) && content.every((block) => isJsonObject(block) && isBlockRecognized(block));
}

function isBlockRecognized(block: JsonObject): boolean {
  if (block.type === "text") return typeof block.text === "string";
  if (block.type === "tool_use") return readToolCall(block).length > 0;
  return blockTypesNotShown.has(block.type);
}

function readFailure(message: JsonObject, reportedErrors: string[]): AgentEventBody[] {
  const details = failureDetails(message);
  const subtype = errorSubtype(message);
  const newDetails = details.filter((detail) => !reportedErrors.includes(detail));
  if (newDetails.length > 0) return [{ type: "error", message: newDetails.join("\n") }];
  const isRepeated = reportedErrors.length > 0 && (details.length > 0 || subtype === undefined);
  if (isRepeated) return [];
  return [{ type: "error", message: `Claude Code ended the turn with an error (${subtype ?? "no details given"})` }];
}

function readBlocks(message: JsonObject, readText: (text: string) => AgentEventBody[]): AgentEventBody[] {
  return contentBlocks(message).flatMap((block) => {
    if (block.type === "tool_use") return readToolCall(block);
    return block.type === "text" && isNonEmptyString(block.text) ? readText(block.text) : [];
  });
}

function readToolCalls(message: JsonObject): AgentEventBody[] {
  return readBlocks(message, () => []);
}

function textDeltaOf(delta: unknown): string | undefined {
  if (!isJsonObject(delta) || delta.type !== "text_delta" || !isNonEmptyString(delta.text)) return undefined;
  return delta.text;
}

function readToolCall({ id: callId, name, input }: JsonObject): AgentEventBody[] {
  if (!isNonEmptyString(callId) || !isNonEmptyString(name)) return [];
  return [{ type: "tool-call", callId, name, input: input ?? {} }];
}

function readToolResult(block: JsonObject): AgentOutput[] {
  const { type, tool_use_id: callId, content, is_error: isError } = block;
  if (type !== "tool_result" || !isNonEmptyString(callId)) return [];
  const result = { type: "tool-result", callId, output: toolOutputText(content), isError: isError === true } as const;
  return [result, ...toolImages(callId, content)];
}

function isFailedResult(message: JsonObject): boolean {
  return message.is_error === true || errorSubtype(message) !== undefined;
}

function failureDetails({ result, errors }: JsonObject): string[] {
  return [result, ...(Array.isArray(errors) ? errors : [])].filter(isNonEmptyString);
}

function errorSubtype({ subtype }: JsonObject): string | undefined {
  return typeof subtype === "string" && subtype.startsWith("error") ? subtype : undefined;
}

function contentBlocks({ message }: JsonObject): JsonObject[] {
  const content = isJsonObject(message) ? message.content : undefined;
  return Array.isArray(content) ? content.filter(isJsonObject) : [];
}

function isFromSubAgent({ parent_tool_use_id: parentCallId }: JsonObject): boolean {
  return isNonEmptyString(parentCallId);
}
