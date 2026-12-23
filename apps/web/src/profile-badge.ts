import type { ProfileSummary } from "@urakle/protocol";

export function profileBadge({ agent, label }: ProfileSummary, profiles: readonly ProfileSummary[]): string | undefined {
  if (profiles.filter((profile) => profile.agent === agent).length < 2) return undefined;
  const words = label.match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters = words.length > 1 ? words[0]!.charAt(0) + words.at(-1)!.charAt(0) : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || undefined;
}
