import type { LimitWindows, Profile } from "@urakle/protocol";
import type { LimitsQuery } from "./adapter.ts";
import { isJsonObject, isNonEmptyString, parseJsonObject } from "./json.ts";
import { usageWindow } from "./usage-window.ts";

export function agyLimitsQuery(profile: Profile): LimitsQuery {
  return {
    command: profile.binaryPath ?? "agy",
    args: ["usage", "--json"],
    env: { ...profile.env },
    read(line) {
      const message = parseJsonObject(line);
      if (message?.status !== "SUCCESS" || !isJsonObject(message.command)) return;
      const { name, data } = message.command;
      if (name !== "usage" || !isJsonObject(data) || !Array.isArray(data.groups)) return;
      return { limits: { groups: data.groups.flatMap(readGroup) } };
    },
  };
}

function readGroup(group: unknown) {
  if (!isJsonObject(group) || !isNonEmptyString(group.name) || !Array.isArray(group.buckets)) return [];
  const windows: LimitWindows = {};
  for (const bucket of group.buckets) {
    if (!isJsonObject(bucket) || typeof bucket.remaining_fraction !== "number") continue;
    const usage = usageWindow(100 - bucket.remaining_fraction * 100, bucket.reset_time);
    if (!usage) continue;
    if (bucket.window === "5h") windows.hourly = { hours: 5, ...usage };
    if (bucket.window === "weekly") windows.weekly = usage;
  }
  return windows.hourly || windows.weekly ? [{ name: group.name, ...windows }] : [];
}
