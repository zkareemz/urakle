import type { AgentKind, NamedAgent, ProfileSummary } from "@urakle/protocol";
import { chipMark, replaceRange, type Draft } from "./message-draft.ts";
import { selectionLabel } from "./model-selection.ts";
import { matchByName } from "./name-match.ts";

export type AgentToken = { start: number; end: number; query: string };

export type AgentSetup = { profile?: { label: string; agent: AgentKind }; selection: string };

const boundary = new RegExp(`[\\s${chipMark}]`);
const nameStart = /^#(?:[a-z][a-z0-9_-]*)?(?!\w)/i;

export function agentToken(text: string, cursor: number, agents: readonly NamedAgent[]): AgentToken | undefined {
  let start = cursor;
  while (start > 0 && !boundary.test(text[start - 1]!)) start--;
  const [mention = ""] = nameStart.exec(text.slice(start)) ?? [];
  const end = start + mention.length;
  if (cursor <= start || cursor > end) return undefined;
  const query = mention.slice(1);
  return matchByName(agents, query).length > 0 ? { start, end, query } : undefined;
}

export function agentSetup(agent: NamedAgent, profiles: readonly ProfileSummary[]): AgentSetup {
  const profile = profiles.find(({ id }) => id === agent.profileId);
  if (!profile) return { selection: `The profile “${agent.profileId}” is not available` };
  return { profile: { label: profile.label, agent: profile.agent }, selection: selectionLabel(agent, profile.models) };
}

export function insertAgent(draft: Draft, token: AgentToken, { name }: NamedAgent): { draft: Draft; cursor: number } {
  const next = draft.text.charAt(token.end);
  const isPunctuated = /[.,;:!?)]/.test(next);
  const text = isPunctuated || next === " " ? chipMark : `${chipMark} `;
  const cursor = token.start + (isPunctuated ? 1 : 2);
  return { draft: replaceRange(draft, token.start, token.end, text, [{ kind: "agent", value: name }]), cursor };
}
