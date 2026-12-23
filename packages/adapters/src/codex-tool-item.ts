import type { JsonValue } from "@urakle/protocol";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";
import type { AgentImage } from "./adapter.ts";
import { toolImages, toolOutputText } from "./tool-output.ts";

export type CodexToolItem = {
  name: string;
  input: JsonValue;
  isInputKnownAtStart: boolean;
  output: string;
  isError: boolean;
};

export function readCodexToolItem(item: JsonObject): CodexToolItem | undefined {
  const isError = isNonEmptyString(item.status) && item.status !== "completed";
  const common = { isError, isInputKnownAtStart: true };
  switch (item.type) {
    case "command_execution":
      return { ...common, name: item.type, input: knownField("command", item.command), output: commandOutput(item) };
    case "file_change":
      return { ...common, name: item.type, input: knownField("changes", item.changes), output: "" };
    case "mcp_tool_call":
      return { ...common, name: mcpToolName(item), input: item.arguments ?? {}, output: mcpOutput(item) };
    case "collab_tool_call":
      return { ...common, name: collabToolName(item), input: collabInput(item), output: "" };
    case "web_search":
      return {
        ...common,
        name: item.type,
        input: item.action ?? {},
        isInputKnownAtStart: false,
        output: searchOutput(item),
      };
    default:
      return undefined;
  }
}

export function readCodexToolImages(callId: string, { type, result }: JsonObject): AgentImage[] {
  return type === "mcp_tool_call" && isJsonObject(result) ? toolImages(callId, result.content) : [];
}

function knownField(name: string, value: JsonValue | undefined): JsonObject {
  return value === undefined ? {} : { [name]: value };
}

function commandOutput({ aggregated_output: aggregatedOutput, exit_code: exitCode }: JsonObject): string {
  const output = typeof aggregatedOutput === "string" ? aggregatedOutput : "";
  return typeof exitCode === "number" && exitCode !== 0 ? `Exit code ${exitCode}\n${output}` : output;
}

function mcpToolName({ server, tool }: JsonObject): string {
  return [server, tool].filter(isNonEmptyString).join(".") || "mcp_tool_call";
}

function mcpOutput({ result, error }: JsonObject): string {
  if (isJsonObject(error) && isNonEmptyString(error.message)) return error.message;
  return isJsonObject(result) ? toolOutputText(result.content) : "";
}

function collabToolName({ tool }: JsonObject): string {
  return isNonEmptyString(tool) ? tool : "collab_tool_call";
}

function collabInput({ prompt }: JsonObject): JsonObject {
  return isNonEmptyString(prompt) ? { prompt } : {};
}

function searchOutput({ results }: JsonObject): string {
  if (!Array.isArray(results)) return "";
  return results
    .filter(isJsonObject)
    .map(({ title, url }) => [title, url].filter(isNonEmptyString).join("\n"))
    .filter(isNonEmptyString)
    .join("\n\n");
}
