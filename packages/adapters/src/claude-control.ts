import type { Profile } from "@urakle/protocol";
import type { ProfileQuery } from "./adapter.ts";
import { isJsonObject, parseJsonObject, type JsonObject } from "./json.ts";

export function claudeControl<Result>(
  profile: Profile,
  requestId: string,
  request: JsonObject,
  parse: (response: JsonObject | undefined) => Result,
  settings: "safe-mode" | "working-folder" = "safe-mode",
): ProfileQuery<Result> {
  return {
    command: profile.binaryPath ?? "claude",
    args: [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
      "--no-session-persistence", ...(settings === "safe-mode" ? ["--safe-mode"] : []),
      "--strict-mcp-config", "--settings", '{"disableAllHooks":true}',
    ],
    env: { ...profile.env },
    initialInput: JSON.stringify({ type: "control_request", request_id: requestId, request }),
    read(line) {
      const message = parseJsonObject(line);
      if (message?.type !== "control_response" || !isJsonObject(message.response)) return;
      const { request_id, subtype, response } = message.response;
      if (request_id !== requestId) return;
      return parse(subtype === "success" && isJsonObject(response) ? response : undefined);
    },
  };
}
