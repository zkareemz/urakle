import type { AgentLimits, Profile } from "@urakle/protocol";
import type { LimitsQuery } from "./adapter.ts";
import { claudeControl } from "./claude-control.ts";
import { isJsonObject } from "./json.ts";
import { usageWindow } from "./usage-window.ts";

export function claudeLimitsQuery(profile: Profile): LimitsQuery {
  const request = { subtype: "get_usage", skip_behaviors: true };
  return claudeControl(profile, "limits", request, (response) => {
    const limits: AgentLimits = {};
    if (response?.rate_limits_available === true && isJsonObject(response.rate_limits)) {
      const { five_hour, seven_day } = response.rate_limits;
      const hourly = readWindow(five_hour);
      const weekly = readWindow(seven_day);
      if (hourly) limits.hourly = { hours: 5, ...hourly };
      if (weekly) limits.weekly = weekly;
    }
    return { limits };
  });
}

function readWindow(value: unknown) {
  if (isJsonObject(value)) return usageWindow(value.utilization, value.resets_at);
}
