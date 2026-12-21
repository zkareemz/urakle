import type { JsonValue } from "@urakle/protocol";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";
import { toolOutputText } from "./tool-output.ts";

const commandToolName = "run_command";
const failedCommandOutput = /^(?:Duration: [^\r\n]+\r?\n)?Command exited with code (?!0\.)-?\d+\.\r?\n\r?\n(?:Command output:|No output from the command\.)/;

export type AgyToolStep = {
  callId: string;
  name: string;
  input: JsonValue;
  output: string;
  isError: boolean;
};

export function readAgyToolStep(step: JsonObject): AgyToolStep | undefined {
  const { step_index: stepIndex, state, tool_info: toolInfo, subagent_info: subAgentInfo } = step;
  const info = isJsonObject(toolInfo) ? toolInfo : {};
  const name = [info.name, step.tool_name].find(isNonEmptyString);
  if (!Number.isInteger(stepIndex) || name === undefined) return undefined;
  const commandFailed = name === commandToolName && hasFailedCommandOutput(info.output);
  return {
    callId: `step_${stepIndex}`,
    name,
    input: info.parameters ?? subAgentInfo ?? {},
    output: [errorText(info), toolOutputText(info.output)].filter(isNonEmptyString).join("\n"),
    isError: state === "ERROR" || isJsonObject(info.error) || commandFailed,
  };
}

function hasFailedCommandOutput(output: unknown): boolean {
  return typeof output === "string" && failedCommandOutput.test(output);
}

function errorText({ error }: JsonObject): string {
  return isJsonObject(error) && isNonEmptyString(error.message) ? error.message : "";
}
