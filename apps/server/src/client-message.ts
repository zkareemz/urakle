import type { ClientMessage, ProtocolVersion } from "@urakle/protocol";

type Fields = Record<string, unknown>;

export const protocolVersion: ProtocolVersion = 2;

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
    default:
      return undefined;
  }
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

function isString(value: unknown): value is string {
  return typeof value === "string";
}
