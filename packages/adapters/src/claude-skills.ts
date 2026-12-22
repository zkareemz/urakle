import type { AgentSkill, Profile } from "@urakle/protocol";
import type { SkillsQuery } from "./adapter.ts";
import { claudeControl } from "./claude-control.ts";
import { isJsonObject, isNonEmptyString } from "./json.ts";
import { isSkillName, skill, skillList } from "./skill-list.ts";

export function claudeSkillsQuery(profile: Profile): SkillsQuery {
  const query = claudeControl(profile, "skills", { subtype: "initialize" }, (response) => ({
    skills: Array.isArray(response?.commands) ? skillList(response.commands.flatMap(readSkill)) : undefined,
  }), "working-folder");
  return { ...query, runsIn: "working-folder" };
}

function readSkill(value: unknown): AgentSkill[] {
  if (!isJsonObject(value) || value.builtin === true || !isSkillName(value.name)) return [];
  const { name, description, descriptionEnding } = value;
  const ending = isNonEmptyString(descriptionEnding) ? descriptionEnding : "";
  const text = typeof description === "string" && ending && description.endsWith(ending)
    ? description.slice(0, -ending.length)
    : description;
  return [skill(name, "/", text)];
}
