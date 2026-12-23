import { protocolVersion } from "./constants.ts";
import type { ClientMessage, NamedAgentInput } from "./types.ts";
import { isObject, isOptional, isString, isStringList, parseJson } from "./value-checks.ts";

export function parseClientMessage(text: string): ClientMessage | "incompatible" | undefined {
  const value = parseJson(text);
  if (!isObject(value)) return undefined;
  switch (value.type) {
    case "hello":
      return value.version === protocolVersion ? { type: value.type, version: protocolVersion } : "incompatible";
    case "pick-folder":
      return isString(value.requestId) ? { type: value.type, requestId: value.requestId } : undefined;
    case "create-chat":
      if (!isOptional(value.model, isString) || !isOptional(value.effort, isString)) return undefined;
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
      if (!isOptional(value.images, isStringList)) return undefined;
      return isString(value.requestId) && isString(value.chatId) && isString(value.prompt)
        ? {
            type: value.type,
            requestId: value.requestId,
            chatId: value.chatId,
            prompt: value.prompt,
            images: value.images,
          }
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
  if (!isOptional(id, isString) || !isOptional(model, isString) || !isOptional(effort, isString)) return undefined;
  if (!isOptional(description, isString) || !isOptional(instructions, isString)) return undefined;
  return { id, name, profileId, model, effort, description, instructions };
}
