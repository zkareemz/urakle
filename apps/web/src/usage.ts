import type { AgentLimits, LimitWindows, UsageWindow } from "@urakle/protocol";

export const highUsage = 80;

export function limitGroups(limits?: AgentLimits): (LimitWindows & { name?: string })[] {
  return limits?.groups?.length ? limits.groups : [limits ?? {}];
}

export function currentPercent(usage: UsageWindow | undefined, now: number): number | undefined {
  if (!usage || (usage.resetsAt !== undefined && usage.resetsAt <= now)) return undefined;
  return Math.round(usage.usedPercent);
}

export function shortTermPercent(limits: AgentLimits | undefined, now: number): number | undefined {
  const known = limitGroups(limits).flatMap(({ hourly }) => currentPercent(hourly, now) ?? []);
  return known.length === 0 ? undefined : Math.max(...known);
}

export function usageSentences(limits: AgentLimits | undefined, now: number): string[] {
  return limitGroups(limits).flatMap(({ name, hourly, weekly }) => {
    const short = currentPercent(hourly, now);
    const week = currentPercent(weekly, now);
    const parts = [
      ...(short === undefined || !hourly ? [] : [`${short}% of the ${periodName(hourly.hours)} limit used`]),
      ...(week === undefined ? [] : [short === undefined ? `${week}% of the weekly limit used` : `${week}% of the week`]),
    ];
    if (parts.length === 0) return [];
    return [`${name ? `${name}: ` : ""}${parts.join(", ")}`];
  });
}

export function periodLabel(hours?: number): string {
  if (!hours) return "Short-term";
  if (hours === 1) return "1 hour";
  return Number.isInteger(hours) ? `${hours} hours` : `${Math.round(hours * 60)} minutes`;
}

export function periodName(hours?: number): string {
  if (!hours) return "short-term";
  if (hours === 1) return "hourly";
  return Number.isInteger(hours) ? `${hours}-hour` : `${Math.round(hours * 60)}-minute`;
}
