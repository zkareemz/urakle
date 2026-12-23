import type { StoredEventBody } from "@urakle/protocol";

type Fields = Record<string, unknown>;
type FieldsCheck = (fields: Fields) => boolean;

const bodyChecks: Record<StoredEventBody["type"], FieldsCheck> = {
  session: ({ sessionId }) => isString(sessionId),
  text: ({ text, messageId }) => isString(text) && isOptional(messageId, isString),
  "text-replaced": ({ messageIds }) => Array.isArray(messageIds) && messageIds.every(isString),
  "tool-call": ({ callId, name, delegation }) =>
    isString(callId) && isString(name) && (delegation === undefined || delegation === true),
  "tool-result": ({ callId, output, isError, interrupted }) =>
    isString(callId) &&
    isString(output) &&
    typeof isError === "boolean" &&
    (interrupted === undefined || interrupted === true),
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
    (origin === undefined || origin === "main-agent" || origin === "task-results"),
  "turn-end": ({ reason, exitCode, errorText }) =>
    (exitCode === null || typeof exitCode === "number") &&
    (reason === "completed" || reason === "stopped" || (reason === "failed" && isString(errorText))),
};

export function isStoredEventBody(value: unknown): value is StoredEventBody {
  return isObject(value) && isStoredEventType(value.type) && bodyChecks[value.type](value);
}

export function isStoredEventType(type: unknown): type is StoredEventBody["type"] {
  return isString(type) && Object.hasOwn(bodyChecks, type);
}

export function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptional(value: unknown, isPresent: (value: unknown) => boolean): boolean {
  return value === undefined || isPresent(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
