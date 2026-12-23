import type { ToolCall } from "./adapter.ts";
import { isJsonObject } from "./json.ts";

export function shellCommandReader(
  toolName: string,
  field: string,
  read: (command: string) => string | undefined = (command) => command,
): (call: ToolCall) => string | undefined {
  return ({ name, input }) => {
    const command = name === toolName && isJsonObject(input) ? input[field] : undefined;
    return typeof command === "string" ? read(command) : undefined;
  };
}
