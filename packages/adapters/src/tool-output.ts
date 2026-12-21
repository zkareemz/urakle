import { isJsonObject } from "./json.ts";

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
