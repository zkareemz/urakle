import type { AgentEventBody } from "@urakle/protocol";
import type { AgentOutput, AgentParser, ParserOptions } from "./adapter.ts";
import { codexImageFolder } from "./codex-image-folder.ts";
import { readCodexToolImages, readCodexToolItem, type CodexToolItem } from "./codex-tool-item.ts";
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

const imageGenerationTool = "image_generation";

export function createCodexParser({ env }: ParserOptions = {}): AgentParser {
  const openCallIds = new Set<string>();
  let errorAwaitingTurnEnd: string | undefined;
  let imageFolder: string | undefined;
  let hasGeneratedImages = false;
  let hasShownSomething = false;
  let hasUnrecognizedOutput = false;

  const lineParser = createLineParser("Codex", (line) => {
    const event = parseJsonObject(line);
    switch (event?.type) {
      case "thread.started":
        imageFolder = codexImageFolder(event.thread_id, env);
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
        return [...readGeneratedImages(), ...readTurnCompletion()];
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
      if (events.some(isVisible)) hasShownSomething = true;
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

  function readItem({ item }: JsonObject, read: (item: JsonObject) => AgentOutput[]): AgentOutput[] {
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

  function readCompletedItem(item: JsonObject): AgentOutput[] {
    const { id: callId, type, text } = item;
    if (type === "tool_call" && item.tool === imageGenerationTool) {
      hasGeneratedImages = true;
      return readGeneratedImages();
    }
    if (itemTypesNotShown.has(type) || (type === "agent_message" && text === "")) return [];
    if (type === "agent_message" && isNonEmptyString(text)) return [{ type: "text", text }];
    const tool = readCodexToolItem(item);
    if (tool === undefined || !isNonEmptyString(callId)) return readUnrecognizedItem();
    const result: AgentEventBody = { type: "tool-result", callId, output: tool.output, isError: tool.isError };
    const wasCallSent = openCallIds.delete(callId);
    const outputs = [result, ...readCodexToolImages(callId, item)];
    return wasCallSent ? outputs : [toolCall(callId, tool), ...outputs];
  }

  function readGeneratedImages(): AgentOutput[] {
    return hasGeneratedImages && imageFolder !== undefined ? [{ type: "image", folder: imageFolder }] : [];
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

function isVisible({ type }: AgentOutput): boolean {
  return type !== "session" && type !== "status" && type !== "image";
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
