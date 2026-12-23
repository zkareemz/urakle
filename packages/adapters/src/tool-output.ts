import type { AgentImage } from "./adapter.ts";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";

export function toolImages(callId: string, content: unknown): AgentImage[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: unknown): AgentImage[] => {
    const base64 = isJsonObject(block) && block.type === "image" ? imageData(block) : undefined;
    return isNonEmptyString(base64) ? [{ type: "image", callId, base64 }] : [];
  });
}

function imageData({ source, data }: JsonObject): unknown {
  return isJsonObject(source) ? source.data : data;
}

export function toolOutputText(content: unknown): string {
  if (content === undefined || content === null) return "";
  return Array.isArray(content) ? content.map(blockText).join("\n") : blockText(content);
}

function blockText(block: unknown): string {
  if (typeof block === "string") return block;
  if (isJsonObject(block)) {
    if (block.type === "text" && typeof block.text === "string") return block.text;
    if (block.type === "image" || block.type === "document") return `[${block.type}]`;
  }
  return jsonText(block);
}

function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "[unreadable output]";
  }
}
