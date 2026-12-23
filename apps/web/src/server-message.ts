import type { ChatEvent, ProtocolVersion, ServerMessage, StoredEvent } from "@urakle/protocol";

type Fields = Record<string, unknown>;
type FieldsCheck = (fields: Fields) => boolean;

export const protocolVersion: ProtocolVersion = 3;

const messageChecks: Record<ServerMessage["type"], FieldsCheck> = {
  init: ({ version, profiles, chats, agents, defaultWorkingFolder, serverStartedAt, folderPicker }) =>
    version === protocolVersion &&
    isListOf(profiles, isProfile) &&
    isListOf(chats, isChat) &&
    isListOf(agents, isNamedAgent) &&
    isOptional(folderPicker, isTrue) &&
    isOptional(serverStartedAt, isNumber) &&
    isOptional(defaultWorkingFolder, isString),
  "folder-picked": ({ requestId, folder, unavailable }) =>
    isString(requestId) && isOptional(folder, isString) && isOptional(unavailable, isTrue),
  chats: ({ chats }) => isListOf(chats, isChat),
  agents: ({ agents }) => isListOf(agents, isNamedAgent),
  "agent-saved": ({ requestId }) => isString(requestId),
  limits: ({ profileId, limits }) => isString(profileId) && isLimits(limits),
  models: (message) => isString(message.profileId) && isModelListing(message),
  chat: ({ chat }) => isChat(chat),
  "chat-created": ({ requestId, chatId }) => isString(requestId) && isString(chatId),
  "chat-deleted": ({ chatId }) => isString(chatId),
  skills: ({ chatId, skills, unavailable }) =>
    isString(chatId) && isListOf(skills, isSkill) && isOptional(unavailable, isTrue),
  files: ({ chatId, folder, entries, truncated, unavailable }) =>
    isString(chatId) &&
    isString(folder) &&
    isListOf(entries, isFolderEntry) &&
    isOptional(truncated, isTrue) &&
    isOptional(unavailable, isString),
  history: ({ chatId, events, continues, more }) =>
    isString(chatId) && Array.isArray(events) && isOptional(continues, isTrue) && isOptional(more, isTrue),
  event: ({ event }) => isChatEvent(event),
  error: ({ message, chatId, requestId }) =>
    isString(message) && isOptional(chatId, isString) && isOptional(requestId, isString),
};

const storedEventChecks: Record<StoredEvent["type"], FieldsCheck> = {
  session: ({ sessionId }) => isString(sessionId),
  text: ({ text, messageId }) => isString(text) && isOptional(messageId, isString),
  "text-replaced": ({ messageIds }) => isListOf(messageIds, isString),
  "tool-call": ({ callId, name, delegation }) =>
    isString(callId) && isString(name) && isOptional(delegation, isTrue),
  "tool-result": ({ callId, output, isError, interrupted }) =>
    isString(callId) && isString(output) && typeof isError === "boolean" && isOptional(interrupted, isTrue),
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

const eventChecks: Record<ChatEvent["type"], FieldsCheck> = {
  ...storedEventChecks,
  "text-delta": ({ text }) => isString(text),
  status: ({ message }) => isString(message),
};

export function parseServerMessage(data: unknown): ServerMessage | "incompatible" | undefined {
  const fields = parseJson(data);
  if (!isObject(fields) || !isKnownType(messageChecks, fields.type)) return undefined;
  if (fields.type === "event" && isUnknownEvent(fields.event)) return undefined;
  if (fields.reload === true || !messageChecks[fields.type](fields)) return "incompatible";
  const message = fields as ServerMessage;
  return message.type === "history" ? { ...message, events: message.events.filter(isStoredEvent) } : message;
}

function isUnknownEvent(value: unknown): boolean {
  return isObject(value) && isString(value.type) && !isKnownType(eventChecks, value.type);
}

function isChatEvent(value: unknown): boolean {
  return isEvent(value, eventChecks);
}

function isStoredEvent(value: unknown): boolean {
  return isEvent(value, storedEventChecks);
}

function isEvent<Type extends string>(value: unknown, checks: Record<Type, FieldsCheck>): boolean {
  return (
    isObject(value) &&
    isString(value.chatId) &&
    isNumber(value.seq) &&
    isNumber(value.timestamp) &&
    isKnownType(checks, value.type) &&
    checks[value.type](value)
  );
}

function isChat(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.title) &&
    isString(value.profileId) &&
    isString(value.workingFolder) &&
    isOptional(value.model, isString) &&
    isOptional(value.effort, isString) &&
    isOptional(value.sessionId, isString) &&
    isOptional(value.parent, (parent) => isObject(parent) && isString(parent.chatId) && isString(parent.agentName)) &&
    isOptional(value.queue, (queue) => isListOf(queue, isQueuedMessage)) &&
    (value.status === "idle" || value.status === "running")
  );
}

function isQueuedMessage(value: unknown): boolean {
  return isObject(value) && isString(value.requestId) && isString(value.prompt) && isOptional(value.held, isTrue);
}

function isNamedAgent(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.profileId) &&
    isOptional(value.model, isString) &&
    isOptional(value.effort, isString) &&
    isOptional(value.description, isString) &&
    isOptional(value.instructions, isString)
  );
}

function isProfile(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.label) &&
    isString(value.agent) &&
    isOptional(value.limits, isLimits) &&
    isModelListing(value)
  );
}

function isModelListing({ models, checkingModels, modelsProblem }: Fields): boolean {
  return (
    isOptional(models, (list) => isListOf(list, isModel)) &&
    isOptional(checkingModels, isTrue) &&
    isOptional(modelsProblem, isString)
  );
}

function isModel(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.label) &&
    isOptional(value.resolvedModel, isString) &&
    isOptional(value.effortLevels, (levels) => isListOf(levels, isString)) &&
    isOptional(value.defaultEffort, isString) &&
    isOptional(value.isDefault, (flag) => typeof flag === "boolean")
  );
}

function isSkill(value: unknown): boolean {
  return isObject(value) && isString(value.name) && isString(value.invocation) && isOptional(value.description, isString);
}

function isFolderEntry(value: unknown): boolean {
  return isObject(value) && isString(value.name) && (value.kind === "file" || value.kind === "folder");
}

function isLimits(value: unknown): boolean {
  return (
    isLimitWindows(value) &&
    isOptional(value.groups, (groups) => isListOf(groups, (group) => isLimitWindows(group) && isString(group.name))) &&
    isOptional(value.reportedAt, isNumber)
  );
}

function isLimitWindows(value: unknown): value is Fields {
  return (
    isObject(value) &&
    isOptional(value.hourly, (hourly) => isUsageWindow(hourly) && isNumber(hourly.hours)) &&
    isOptional(value.weekly, isUsageWindow)
  );
}

function isUsageWindow(value: unknown): value is Fields {
  return isObject(value) && isNumber(value.usedPercent) && isOptional(value.resetsAt, isNumber);
}

function isKnownType<Type extends string>(checks: Record<Type, FieldsCheck>, type: unknown): type is Type {
  return isString(type) && Object.hasOwn(checks, type);
}

function isListOf(value: unknown, isItem: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(isItem);
}

function isOptional(value: unknown, isPresent: (value: unknown) => boolean): boolean {
  return value === undefined || isPresent(value);
}

function parseJson(data: unknown): unknown {
  if (!isString(data)) return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isTrue(value: unknown): value is true {
  return value === true;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}
