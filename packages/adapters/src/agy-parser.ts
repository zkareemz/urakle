import type { AgentEventBody } from "@urakle/protocol";
import type { AgentOutput, AgentParser } from "./adapter.ts";
import { readAgyToolStep, type AgyToolStep } from "./agy-tool-step.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject, type JsonObject } from "./json.ts";
import { createLineParser } from "./line-parser.ts";
import { isUsableSessionId } from "./session-id.ts";

const stepTypesNotShown = new Set<unknown>(["user_input", "system_message", "checkpoint"]);
const problemStatus = "agy reported a problem and is still working.";

export function createAgyParser(): AgentParser {
  const openCallIds = new Set<string>();
  const unfinishedTexts = new Map<unknown, string>();
  let sentText = "";
  let hasShownSomething = false;
  let hasUnrecognizedOutput = false;
  let hasResult = false;
  let commandData: unknown;

  const lineParser = createLineParser("agy", (line) => {
    const message = parseJsonObject(line);
    switch (message?.event) {
      case "init":
        return readSession(message);
      case "step_update":
        return readStep(message.step_update);
      case "command_result":
        return readCommandResult(message.command);
      case "result":
        return readResult(isJsonObject(message.result) ? message.result : {});
      default:
        if (message !== undefined) hasUnrecognizedOutput = true;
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
      const events = [...finishAllTexts(), ...(lineParser.flush?.(outcome) ?? [])];
      return events.length > 0 || hasResult || outcome?.stoppedByUser ? events : readMissingReply();
    },
  };

  function readStep(step: unknown): AgentOutput[] {
    if (!isJsonObject(step)) return readUnrecognized();
    const { step_type: type } = step;
    if (type === "agent_response") return readTextStep(step);
    if (type === "tool" || type === "subagent") return readToolStep(step);
    if (type === "error_message") return [{ type: "status", message: problemStatus }];
    return stepTypesNotShown.has(type) ? [] : readUnrecognized();
  }

  function readTextStep({ step_index: stepIndex, state, text_delta: delta }: JsonObject): AgentEventBody[] {
    if (delta !== undefined && typeof delta !== "string") return readUnrecognized();
    const deltaEvents: AgentEventBody[] = isNonEmptyString(delta) ? [{ type: "text-delta", text: delta }] : [];
    unfinishedTexts.set(stepIndex, (unfinishedTexts.get(stepIndex) ?? "") + (delta ?? ""));
    return state === "ACTIVE" ? deltaEvents : [...deltaEvents, ...finishText(stepIndex)];
  }

  function finishText(stepIndex: unknown): AgentEventBody[] {
    const text = unfinishedTexts.get(stepIndex);
    unfinishedTexts.delete(stepIndex);
    return sendText(text);
  }

  function finishAllTexts(): AgentEventBody[] {
    return [...unfinishedTexts.keys()].flatMap(finishText);
  }

  function sendText(text: string | undefined): AgentEventBody[] {
    if (!isNonEmptyString(text)) return [];
    sentText += text;
    return text.trim() === "" ? [] : [{ type: "text", text }];
  }

  function readToolStep(step: JsonObject): AgentOutput[] {
    const tool = readAgyToolStep(step);
    if (tool === undefined) return readUnrecognized();
    const { callId, output, isError, images } = tool;
    const call = openCallIds.has(callId) ? [] : [toolCall(tool)];
    if (step.state !== "DONE" && step.state !== "ERROR") {
      openCallIds.add(callId);
      return call;
    }
    openCallIds.delete(callId);
    return [...call, { type: "tool-result", callId, output, isError }, ...images];
  }

  function readResult(result: JsonObject): AgentEventBody[] {
    hasResult = true;
    const texts = [...finishAllTexts(), ...readUnsentText(result)];
    if (isInterrupted(result)) return texts;
    if (isFailed(result)) return [...texts, { type: "error", message: failureMessage(result) }];
    return texts.length > 0 ? texts : [...readCommandData(), ...readMissingReply()];
  }

  function readUnsentText({ response }: JsonObject): AgentEventBody[] {
    if (typeof response !== "string") return readUnrecognized();
    return response.startsWith(sentText) ? sendText(response.slice(sentText.length)) : [];
  }

  function readCommandResult(command: unknown): AgentEventBody[] {
    if (!isJsonObject(command)) return readUnrecognized();
    commandData = command.data;
    return [];
  }

  function readCommandData(): AgentEventBody[] {
    if (hasShownSomething || isEmptyData(commandData)) return [];
    hasShownSomething = true;
    return [{ type: "text", text: JSON.stringify(commandData, null, 2) }];
  }

  function readMissingReply(): AgentEventBody[] {
    if (hasShownSomething || !hasUnrecognizedOutput) return [];
    hasUnrecognizedOutput = false;
    return [{ type: "error", message: "urakle did not understand agy's reply. Its output format may have changed." }];
  }

  function readUnrecognized(): AgentEventBody[] {
    hasUnrecognizedOutput = true;
    return [];
  }
}

function isEmptyData(data: unknown): boolean {
  if (data === undefined || data === null || data === "") return true;
  return typeof data === "object" && Object.keys(data).length === 0;
}

function isVisible(event: AgentOutput): boolean {
  if (event.type === "session" || event.type === "status") return false;
  return event.type !== "text-delta" || event.text.trim() !== "";
}

function readSession({ conversation_id: sessionId }: JsonObject): AgentEventBody[] {
  return isUsableSessionId(sessionId) ? [{ type: "session", sessionId }] : [];
}

function toolCall({ callId, name, input }: AgyToolStep): AgentEventBody {
  return { type: "tool-call", callId, name, input };
}

function isInterrupted({ status, finished_reason: finishedReason }: JsonObject): boolean {
  return status === "INTERRUPTED" || finishedReason === "interrupted";
}

function isFailed({ status, error }: JsonObject): boolean {
  return status === undefined ? isNonEmptyString(error) : status !== "SUCCESS";
}

function failureMessage({ status, error }: JsonObject): string {
  if (isNonEmptyString(error)) return error;
  return `agy ended the turn with an error (${isNonEmptyString(status) ? status : "no details given"})`;
}
