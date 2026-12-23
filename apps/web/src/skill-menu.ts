import type { AgentSkill } from "@urakle/protocol";
import { chipMark, replaceRange, type Draft } from "./message-draft.ts";
import { matchByName } from "./name-match.ts";

export type SkillToken = { query: string; end: number };

const tokenPattern = new RegExp(`^/([^\\s${chipMark}]*)`);

export function skillToken(text: string, cursor: number): SkillToken | undefined {
  const match = tokenPattern.exec(text);
  if (!match) return undefined;
  const end = match[0].length;
  if (cursor < 1 || cursor > end) return undefined;
  return { query: match[1] ?? "", end };
}

export function matchingSkills(skills: AgentSkill[], query: string): AgentSkill[] {
  return matchByName(skills, query);
}

export function insertSkill(draft: Draft, token: SkillToken, { invocation }: AgentSkill): { draft: Draft; cursor: number } {
  const value = invocation.trimEnd();
  const space = invocation.slice(value.length);
  const end = draft.text.startsWith(space, token.end) ? token.end + space.length : token.end;
  const text = chipMark + space;
  return { draft: replaceRange(draft, 0, end, text, [{ kind: "skill", value }]), cursor: text.length };
}
