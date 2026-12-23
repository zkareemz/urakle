import type { StoredEvent } from "@urakle/protocol";

const maxPreviewLines = 5;
const maxPreviewLength = 600;

type TurnEnd = Extract<StoredEvent, { type: "turn-end" }>;

export function turnEndText(event: TurnEnd): string | undefined {
  switch (event.reason) {
    case "completed":
      return undefined;
    case "stopped":
      return "Stopped.";
    case "failed": {
      const exit = event.exitCode === null ? "" : ` (exit code ${event.exitCode})`;
      return event.errorText === "" ? `Failed${exit}.` : `Failed${exit}: ${event.errorText}`;
    }
  }
}

export function previewOf(text: string): string {
  const firstLines = text.split("\n", maxPreviewLines).join("\n");
  if (firstLines.length <= maxPreviewLength) return firstLines;
  return firstLines.slice(0, maxPreviewLength).replace(/[\uD800-\uDBFF]$/, "");
}

export function formatToolInput(input: unknown): string {
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input, null, 2) ?? String(input);
  } catch {
    return String(input);
  }
}

export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
