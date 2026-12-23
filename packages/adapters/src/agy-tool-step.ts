import type { JsonValue } from "@urakle/protocol";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";
import type { AgentImage } from "./adapter.ts";
import { toolImages, toolOutputText } from "./tool-output.ts";

const commandToolName = "run_command";
const openFileToolName = "read_file";
const imageFile = /\.(?:png|jpe?g|gif|webp)$/i;
const failedCommandOutput = /^(?:Duration: [^\r\n]+\r?\n)?Command exited with code (?!0\.)-?\d+\.\r?\n\r?\n(?:Command output:|No output from the command\.)/;

export type AgyToolStep = {
  callId: string;
  name: string;
  input: JsonValue;
  output: string;
  isError: boolean;
  images: AgentImage[];
};

export function readAgyToolStep(step: JsonObject): AgyToolStep | undefined {
  const { step_index: stepIndex, state, tool_info: toolInfo, subagent_info: subAgentInfo } = step;
  const info = isJsonObject(toolInfo) ? toolInfo : {};
  const name = [info.name, step.tool_name].find(isNonEmptyString);
  if (!Number.isInteger(stepIndex) || name === undefined) return undefined;
  const commandFailed = name === commandToolName && hasFailedCommandOutput(info.output);
  const callId = `step_${stepIndex}`;
  return {
    callId,
    name,
    input: info.parameters ?? subAgentInfo ?? {},
    output: [errorText(info), toolOutputText(info.output)].filter(isNonEmptyString).join("\n"),
    isError: state === "ERROR" || isJsonObject(info.error) || commandFailed,
    images: [...toolImages(callId, info.output), ...(name === openFileToolName ? openedImage(callId, info) : [])],
  };
}

function openedImage(callId: string, { parameters, error }: JsonObject): AgentImage[] {
  const path = isJsonObject(parameters) ? parameters.Path : undefined;
  if (isJsonObject(error) || !isNonEmptyString(path) || !imageFile.test(path)) return [];
  return [{ type: "image", callId, path }];
}

function hasFailedCommandOutput(output: unknown): boolean {
  return typeof output === "string" && failedCommandOutput.test(output);
}

function errorText({ error }: JsonObject): string {
  return isJsonObject(error) && isNonEmptyString(error.message) ? error.message : "";
}
