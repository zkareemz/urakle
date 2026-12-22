import type { AgentSkill } from "@urakle/protocol";
import { isNonEmptyString } from "./json.ts";

const skillName = /^[^\s/$]+$/;

export function isSkillName(value: unknown): value is string {
  return isNonEmptyString(value) && skillName.test(value);
}

export function skillList(skills: AgentSkill[]): AgentSkill[] {
  const byName = new Map<string, AgentSkill>();
  for (const skill of skills) if (!byName.has(skill.name)) byName.set(skill.name, skill);
  return [...byName.values()].sort((first, second) => first.name.localeCompare(second.name));
}

export function skill(name: string, prefix: string, description: unknown): AgentSkill {
  const text = typeof description === "string" ? description.trim() : "";
  return { name, invocation: `${prefix}${name} `, ...(text && { description: text }) };
}
