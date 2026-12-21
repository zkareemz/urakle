import type { AgentLimits, LimitWindows, Profile } from "@urakle/protocol";
import type { LimitsQuery } from "./adapter.ts";
import { codexQuery } from "./codex-query.ts";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";
import { usageWindow } from "./usage-window.ts";

export function codexLimitsQuery(profile: Profile): LimitsQuery {
  return codexQuery(profile, "account/rateLimits/read", (result) => ({
    limits: result ? readLimits(result) : {},
  }));
}

function readLimits({ rateLimits, rateLimitsByLimitId }: JsonObject): AgentLimits {
  const groups = isJsonObject(rateLimitsByLimitId) ? Object.entries(rateLimitsByLimitId) : [];
  if (groups.length <= 1) return readWindows(groups[0]?.[1] ?? rateLimits);
  return {
    groups: groups.flatMap(([id, value]) => {
      const windows = readWindows(value);
      if (!windows.hourly && !windows.weekly) return [];
      const name = isJsonObject(value) && isNonEmptyString(value.limitName) ? value.limitName : id;
      return [{ name, ...windows }];
    }),
  };
}

function readWindows(value: unknown): LimitWindows {
  const windows: LimitWindows = {};
  if (!isJsonObject(value)) return windows;
  for (const candidate of [value.primary, value.secondary]) {
    if (!isJsonObject(candidate)) continue;
    const { usedPercent, resetsAt, windowDurationMins: minutes } = candidate;
    const usage = usageWindow(usedPercent, resetsAt);
    if (!usage || typeof minutes !== "number" || !Number.isInteger(minutes)) continue;
    if (minutes === 7 * 24 * 60) windows.weekly = usage;
    else if (minutes > 0 && minutes < 24 * 60) windows.hourly = { hours: minutes / 60, ...usage };
  }
  return windows;
}
