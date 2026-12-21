import type { AgentLimits, Profile } from "@urakle/protocol";
import type { LimitsQuery } from "./adapter.ts";
import { isJsonObject, parseJsonObject } from "./json.ts";
import { usageWindow } from "./usage-window.ts";

export function claudeLimitsQuery(profile: Profile): LimitsQuery {
  const request = { subtype: "get_usage", skip_behaviors: true };
  return {
    command: profile.binaryPath ?? "claude",
    args: [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
      "--no-session-persistence", "--safe-mode", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}',
    ],
    env: { ...profile.env },
    initialInput: JSON.stringify({ type: "control_request", request_id: "limits", request }),
    read(line) {
      const message = parseJsonObject(line);
      if (message?.type !== "control_response" || !isJsonObject(message.response)) return;
      const { request_id, subtype, response } = message.response;
      if (request_id !== "limits") return;
      const limits: AgentLimits = {};
      if (subtype === "success" && isJsonObject(response) && response.rate_limits_available === true
        && isJsonObject(response.rate_limits)) {
        const { five_hour, seven_day } = response.rate_limits;
        const hourly = readWindow(five_hour);
        const weekly = readWindow(seven_day);
        if (hourly) limits.hourly = { hours: 5, ...hourly };
        if (weekly) limits.weekly = weekly;
      }
      return { limits };
    },
  };
}

function readWindow(value: unknown) {
  if (isJsonObject(value)) return usageWindow(value.utilization, value.resets_at);
}
