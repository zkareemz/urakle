import type { AgentSkill } from "@urakle/protocol";

export type SkillToken = { query: string; end: number };

const tokenPattern = /^\/(\S*)/;

export function skillToken(text: string, cursor: number): SkillToken | undefined {
  const match = tokenPattern.exec(text);
  if (!match) return undefined;
  const end = match[0].length;
  if (cursor < 1 || cursor > end) return undefined;
  return { query: match[1] ?? "", end };
}

export function matchingSkills(skills: AgentSkill[], query: string): AgentSkill[] {
  const wanted = query.toLowerCase();
  const starts: AgentSkill[] = [];
  const contains: AgentSkill[] = [];
  for (const skill of skills) {
    const name = skill.name.toLowerCase();
    if (name.startsWith(wanted)) starts.push(skill);
    else if (name.includes(wanted)) contains.push(skill);
  }
  return [...starts, ...contains];
}

export function insertSkill(text: string, token: SkillToken, skill: AgentSkill): { text: string; cursor: number } {
  const rest = text.slice(token.end);
  const after = skill.invocation.endsWith(" ") && rest.startsWith(" ") ? rest.slice(1) : rest;
  return { text: skill.invocation + after, cursor: skill.invocation.length };
}
