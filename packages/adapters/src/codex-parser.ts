import type { AgentEventBody } from "@urakle/protocol";
import type { AgentParser } from "./adapter.ts";
import { readCodexToolItem, type CodexToolItem } from "./codex-tool-item.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject, type JsonObject } from "./json.ts";
import { createLineParser } from "./line-parser.ts";
import { isUsableSessionId } from "./session-id.ts";

const itemTypesNotShown = new Set<unknown>([
  "tool_call",
  "sub_agent_activity",
  "reasoning",
  "todo_list",
  "function_call_output",
  "hook_prompt",
]);

export function createCodexParser(): AgentParser {
  const openCallIds = new Set<string>();
  let errorAwaitingTurnEnd: string | undefined;
  let hasShownSomething = false;
  let hasUnrecognizedOutput = false;

  const lineParser = createLineParser("Codex", (line) => {
    const event = parseJsonObject(line);
    switch (event?.type) {
      case "thread.started":
        return readSession(event);
      case "item.started":
        return readItem(event, readStartedItem);
      case "item.completed":
        return readItem(event, readCompletedItem);
      case "error":
        return readPossibleRetry(event);
      case "turn.failed":
        return readTurnFailure(event);
      case "turn.completed":
        return readTurnCompletion();
      case "turn.started":
      case "item.updated":
        return [];
      default:
        if (event !== undefined) hasUnrecognizedOutput = true;
        return undefined;
    }
  });

  return {
    push(line) {
      const events = lineParser.push(line);
      if (events.some(({ type }) => type !== "session" && type !== "status")) hasShownSomething = true;
      return events;
    },
    flush(outcome) {
      const unfinishedTurnError = errorAwaitingTurnEnd;
      errorAwaitingTurnEnd = undefined;
      const events = lineParser.flush?.(outcome) ?? [];
      return unfinishedTurnError === undefined ? events : [...events, { type: "error", message: unfinishedTurnError }];
    },
  };

  function readPossibleRetry(event: JsonObject): AgentEventBody[] {
    const message = errorMessage(event);
    if (message === undefined) return [];
    errorAwaitingTurnEnd = message;
    return [{ type: "status", message }];
  }

  function readItem({ item }: JsonObject, read: (item: JsonObject) => AgentEventBody[]): AgentEventBody[] {
    if (!isJsonObject(item)) return readUnrecognizedItem();
    if (item.type === "error") return readErrorItem(item);
    errorAwaitingTurnEnd = undefined;
    return read(item);
  }

  function readStartedItem(item: JsonObject): AgentEventBody[] {
    const { id: callId } = item;
    const tool = readCodexToolItem(item);
    if (tool === undefined || !tool.isInputKnownAtStart || !isNonEmptyString(callId)) return [];
    openCallIds.add(callId);
    return [toolCall(callId, tool)];
  }

  function readCompletedItem(item: JsonObject): AgentEventBody[] {
    const { id: callId, type, text } = item;
    if (itemTypesNotShown.has(type) || (type === "agent_message" && text === "")) return [];
    if (type === "agent_message" && isNonEmptyString(text)) return [{ type: "text", text }];
    const tool = readCodexToolItem(item);
    if (tool === undefined || !isNonEmptyString(callId)) return readUnrecognizedItem();
    const result: AgentEventBody = { type: "tool-result", callId, output: tool.output, isError: tool.isError };
    const wasCallSent = openCallIds.delete(callId);
    return wasCallSent ? [result] : [toolCall(callId, tool), result];
  }

  function readUnrecognizedItem(): AgentEventBody[] {
    hasUnrecognizedOutput = true;
    return [];
  }

  function readTurnCompletion(): AgentEventBody[] {
    errorAwaitingTurnEnd = undefined;
    if (hasShownSomething || !hasUnrecognizedOutput) return [];
    return [{ type: "error", message: "urakle did not understand Codex's reply. Its output format may have changed." }];
  }

  function readTurnFailure({ error }: JsonObject): AgentEventBody[] {
    const reported = isJsonObject(error) ? errorMessage(error) : undefined;
    const message = reported ?? errorAwaitingTurnEnd ?? "Codex ended the turn with an error (no details given)";
    errorAwaitingTurnEnd = undefined;
    return [{ type: "error", message }];
  }
}

function readSession({ thread_id: sessionId }: JsonObject): AgentEventBody[] {
  return isUsableSessionId(sessionId) ? [{ type: "session", sessionId }] : [];
}

function toolCall(callId: string, { name, input }: CodexToolItem): AgentEventBody {
  return { type: "tool-call", callId, name, input };
}

function readErrorItem(item: JsonObject): AgentEventBody[] {
  const message = errorMessage(item);
  return message === undefined || item.severity === "warning" ? [] : [{ type: "error", message }];
}

function errorMessage({ message }: JsonObject): string | undefined {
  return isNonEmptyString(message) ? message : undefined;
}
