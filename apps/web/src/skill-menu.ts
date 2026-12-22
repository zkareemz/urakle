import type { AgentSkill } from "@urakle/protocol";
import { chipMark } from "./message-draft.ts";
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

export function insertSkill(text: string, token: SkillToken, skill: AgentSkill): { text: string; cursor: number } {
  const rest = text.slice(token.end);
  const after = skill.invocation.endsWith(" ") && rest.startsWith(" ") ? rest.slice(1) : rest;
  return { text: skill.invocation + after, cursor: skill.invocation.length };
}
