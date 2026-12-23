import type { ClientMessage, NamedAgentInput, ProtocolVersion } from "@urakle/protocol";

type Fields = Record<string, unknown>;

export const protocolVersion: ProtocolVersion = 3;

export function parseClientMessage(text: string): ClientMessage | "incompatible" | undefined {
  const value = parseJson(text);
  if (!isObject(value)) return undefined;
  switch (value.type) {
    case "hello":
      return value.version === protocolVersion ? { type: value.type, version: protocolVersion } : "incompatible";
    case "list-chats":
      return { type: value.type };
    case "pick-folder":
      return isString(value.requestId) ? { type: value.type, requestId: value.requestId } : undefined;
    case "create-chat":
      if (value.model !== undefined && !isString(value.model)) return;
      if (value.effort !== undefined && !isString(value.effort)) return;
      return isString(value.requestId) && isString(value.profileId) && isString(value.workingFolder)
        ? {
            type: value.type,
            requestId: value.requestId,
            profileId: value.profileId,
            workingFolder: value.workingFolder,
            model: value.model,
            effort: value.effort,
          }
        : undefined;
    case "open-chat":
    case "delete-chat":
    case "list-skills":
    case "stop":
      return isString(value.chatId) ? { type: value.type, chatId: value.chatId } : undefined;
    case "list-files":
      return isString(value.chatId) && isString(value.folder)
        ? { type: value.type, chatId: value.chatId, folder: value.folder }
        : undefined;
    case "send":
      return isString(value.requestId) && isString(value.chatId) && isString(value.prompt)
        ? { type: value.type, requestId: value.requestId, chatId: value.chatId, prompt: value.prompt }
        : undefined;
    case "send-queued":
    case "remove-queued":
      return isString(value.chatId) && isString(value.requestId)
        ? { type: value.type, chatId: value.chatId, requestId: value.requestId }
        : undefined;
    case "save-agent": {
      const agent = readAgent(value.agent);
      return isString(value.requestId) && agent ? { type: value.type, requestId: value.requestId, agent } : undefined;
    }
    case "delete-agent":
      return isString(value.requestId) && isString(value.agentId)
        ? { type: value.type, requestId: value.requestId, agentId: value.agentId }
        : undefined;
    default:
      return undefined;
  }
}

function readAgent(value: unknown): NamedAgentInput | undefined {
  if (!isObject(value)) return undefined;
  const { id, name, profileId, model, effort, description, instructions } = value;
  if (!isString(name) || !isString(profileId)) return undefined;
  if (!isOptionalString(id) || !isOptionalString(model) || !isOptionalString(effort)) return undefined;
  if (!isOptionalString(description) || !isOptionalString(instructions)) return undefined;
  return { id, name, profileId, model, effort, description, instructions };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || isString(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}
