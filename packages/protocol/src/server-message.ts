import { protocolVersion } from "./constants.ts";
import { isStoredEventBody, isStoredEventType } from "./stored-event-body.ts";
import type { LiveEventType, ServerMessage } from "./types.ts";
import {
  isBoolean,
  isKnownType,
  isListOf,
  isNumber,
  isObject,
  isOptional,
  isString,
  isStringList,
  isTrue,
  parseJson,
  type Fields,
  type FieldsCheck,
} from "./value-checks.ts";

const messageChecks: Record<ServerMessage["type"], FieldsCheck> = {
  init: ({ version, profiles, chats, agents, customProfiles, supportedAgents, ...optional }) =>
    version === protocolVersion &&
    isListOf(profiles, isProfile) &&
    isListOf(chats, isChat) &&
    isListOf(agents, isNamedAgent) &&
    isListOf(customProfiles, isCustomProfile) &&
    isListOf(supportedAgents, isSupportedAgent) &&
    isOptional(optional.folderPicker, isTrue) &&
    isOptional(optional.serverStartedAt, isNumber) &&
    isOptional(optional.defaultWorkingFolder, isString),
  "folder-picked": ({ requestId, folder, unavailable, busy }) =>
    isString(requestId) && isOptional(folder, isString) && isOptional(unavailable, isTrue) && isOptional(busy, isTrue),
  "update-available": ({ update }) =>
    isObject(update) && isString(update.version) && isString(update.currentVersion) && isString(update.command),
  agents: ({ agents }) => isListOf(agents, isNamedAgent),
  "agent-saved": ({ requestId }) => isString(requestId),
  profiles: ({ profiles, customProfiles }) => isListOf(profiles, isProfile) && isListOf(customProfiles, isCustomProfile),
  "profile-saved": ({ requestId }) => isString(requestId),
  login: ({ profileId, signedOut }) => isString(profileId) && isOptional(signedOut, isTrue),
  limits: ({ profileId, limits }) => isString(profileId) && isLimits(limits),
  models: (message) => isString(message.profileId) && isModelListing(message),
  chat: ({ chat }) => isChat(chat),
  "chat-created": ({ requestId, chatId }) => isString(requestId) && isString(chatId),
  "chat-deleted": ({ chatId }) => isString(chatId),
  skills: (message) => isString(message.chatId) && isSkillListing(message),
  files: (message) => isString(message.chatId) && isString(message.folder) && isFolderListing(message),
  "new-chat-skills": (message) =>
    isString(message.profileId) && isString(message.workingFolder) && isSkillListing(message),
  "new-chat-files": (message) =>
    isString(message.workingFolder) && isString(message.folder) && isFolderListing(message),
  history: ({ chatId, events, continues, more }) =>
    isString(chatId) && Array.isArray(events) && isOptional(continues, isTrue) && isOptional(more, isTrue),
  event: ({ event }) => isChatEvent(event),
  error: ({ message, chatId, requestId }) =>
    isString(message) && isOptional(chatId, isString) && isOptional(requestId, isString),
};

const liveEventChecks: Record<LiveEventType, FieldsCheck> = {
  "text-delta": ({ text }) => isString(text),
  status: ({ message }) => isString(message),
};

export function parseServerMessage(data: unknown): ServerMessage | "incompatible" | undefined {
  const fields = isString(data) ? parseJson(data) : undefined;
  if (!isObject(fields) || !isKnownType(messageChecks, fields.type)) return undefined;
  if (fields.type === "event" && isUnknownEvent(fields.event)) return undefined;
  if (fields.reload === true || !messageChecks[fields.type](fields)) return "incompatible";
  const message = fields as ServerMessage;
  return message.type === "history" ? { ...message, events: message.events.filter(isStoredEvent) } : message;
}

function isUnknownEvent(value: unknown): boolean {
  if (!isObject(value) || !isString(value.type)) return false;
  return !isStoredEventType(value.type) && !isKnownType(liveEventChecks, value.type);
}

function isChatEvent(value: unknown): boolean {
  return isStamped(value) && (isStoredEventBody(value) || isLiveEventBody(value));
}

function isStoredEvent(value: unknown): boolean {
  return isStamped(value) && isStoredEventBody(value);
}

function isLiveEventBody(value: Fields): boolean {
  return isKnownType(liveEventChecks, value.type) && liveEventChecks[value.type](value);
}

function isStamped(value: unknown): value is Fields {
  return isObject(value) && isString(value.chatId) && isNumber(value.seq) && isNumber(value.timestamp);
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
  return (
    isObject(value) &&
    isString(value.requestId) &&
    isString(value.prompt) &&
    isOptional(value.images, isStringList) &&
    isOptional(value.held, isTrue)
  );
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
    isOptional(value.signedOut, isTrue) &&
    isModelListing(value)
  );
}

function isCustomProfile(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.label) &&
    isString(value.agent) &&
    isOptional(value.binaryPath, isString) &&
    isOptional(value.configFolder, isString) &&
    isOptional(value.problem, isString)
  );
}

function isSupportedAgent(value: unknown): boolean {
  return (
    isObject(value) &&
    isString(value.kind) &&
    isString(value.label) &&
    isOptional(value.takesConfigFolder, isTrue)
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
    isOptional(value.effortLevels, isStringList) &&
    isOptional(value.defaultEffort, isString) &&
    isOptional(value.isDefault, isBoolean)
  );
}

function isSkillListing({ skills, unavailable }: Fields): boolean {
  return isListOf(skills, isSkill) && isOptional(unavailable, isTrue);
}

function isFolderListing({ entries, truncated, unavailable }: Fields): boolean {
  return isListOf(entries, isFolderEntry) && isOptional(truncated, isTrue) && isOptional(unavailable, isString);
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
    isOptional(value.reportedAt, isNumber) &&
    isOptional(value.refreshFailed, isBoolean)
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
