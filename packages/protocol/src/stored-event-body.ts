import type { StoredEventBody } from "./types.ts";
import {
  isBoolean,
  isKnownType,
  isListOf,
  isNumber,
  isObject,
  isOptional,
  isString,
  isTrue,
  type FieldsCheck,
} from "./value-checks.ts";

const bodyChecks: Record<StoredEventBody["type"], FieldsCheck> = {
  session: ({ sessionId }) => isString(sessionId),
  text: ({ text, messageId }) => isString(text) && isOptional(messageId, isString),
  "text-replaced": ({ messageIds }) => isListOf(messageIds, isString),
  "tool-call": ({ callId, name, delegation }) =>
    isString(callId) && isString(name) && isOptional(delegation, isTrue),
  "tool-result": ({ callId, output, isError, interrupted }) =>
    isString(callId) && isString(output) && isBoolean(isError) && isOptional(interrupted, isTrue),
  error: ({ message }) => isString(message),
  "task-started": ({ taskId, agentName, subChatId, task }) =>
    [taskId, agentName, subChatId, task].every(isString),
  "task-ended": ({ taskId, reason, errorText }) =>
    isString(taskId) &&
    (reason === "completed" || reason === "stopped" || (reason === "failed" && isString(errorText))),
  user: ({ prompt, requestId, model, effort, origin }) =>
    isString(prompt) &&
    isOptional(requestId, isString) &&
    isOptional(model, isString) &&
    isOptional(effort, isString) &&
    isOptional(origin, (value) => value === "main-agent" || value === "task-results"),
  "turn-end": ({ reason, exitCode, errorText }) =>
    (exitCode === null || isNumber(exitCode)) &&
    (reason === "completed" || reason === "stopped" || (reason === "failed" && isString(errorText))),
};

export function isStoredEventBody(value: unknown): value is StoredEventBody {
  return isObject(value) && isStoredEventType(value.type) && bodyChecks[value.type](value);
}

export function isStoredEventType(type: unknown): type is StoredEventBody["type"] {
  return isKnownType(bodyChecks, type);
}
