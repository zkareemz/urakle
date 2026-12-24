import type { JsonValue } from "@urakle/protocol";
import type { AgentImage } from "./adapter.ts";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";

const shellToolName = "shell";
const base64Mark = ";base64,";

export type OpenCodeToolPart = {
  callId: string;
  name: string;
  input: JsonValue;
  output: string;
  isError: boolean;
  images: AgentImage[];
};

export function readOpenCodeToolPart(part: unknown): OpenCodeToolPart | undefined {
  if (!isJsonObject(part)) return undefined;
  const { partID: callId, tool: name, state } = part;
  if (!isNonEmptyString(callId) || !isNonEmptyString(name) || !isJsonObject(state)) return undefined;
  const metadata = isJsonObject(state.metadata) ? state.metadata : {};
  const failure = name === shellToolName ? commandFailure(metadata.metadata) : undefined;
  return {
    callId,
    name,
    input: state.input ?? {},
    output: [failure, outputText(state)].filter(isNonEmptyString).join("\n"),
    isError: state.status === "error" || failure !== undefined,
    images: toolFileImages(callId, metadata.content),
  };
}

function commandFailure(result: unknown): string | undefined {
  if (!isJsonObject(result)) return undefined;
  const { exit, signal, killed } = result;
  if (typeof exit === "number" && exit !== 0) return `Exit code ${exit}`;
  if (isNonEmptyString(signal)) return `Ended by signal ${signal}`;
  return killed === true ? "The command was killed" : undefined;
}

function outputText({ status, output, error }: JsonObject): string {
  const text = status === "error" ? error : output;
  return typeof text === "string" ? text : "";
}

function toolFileImages(callId: string, content: unknown): AgentImage[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((entry: unknown): AgentImage[] => {
    const base64 = isJsonObject(entry) && entry.type === "file" ? imageData(entry) : undefined;
    return isNonEmptyString(base64) ? [{ type: "image", callId, base64 }] : [];
  });
}

function imageData({ uri }: JsonObject): string | undefined {
  if (typeof uri !== "string" || !uri.startsWith("data:image/")) return undefined;
  const mark = uri.indexOf(base64Mark);
  return mark === -1 ? undefined : uri.slice(mark + base64Mark.length);
}
