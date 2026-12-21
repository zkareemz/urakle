import type { UsageWindow } from "@urakle/protocol";

export function usageWindow(percent: unknown, reset: unknown): UsageWindow | undefined {
  if (typeof percent !== "number" || !(percent >= 0 && percent <= 100)) return;
  if (reset == null || reset === "") return { usedPercent: percent };
  const resetsAt = typeof reset === "string" ? Date.parse(reset)
    : typeof reset === "number" ? reset * 1000 : NaN;
  if (!Number.isSafeInteger(resetsAt) || resetsAt <= 0 || resetsAt > 8.64e15) return;
  return { usedPercent: percent, resetsAt };
}
