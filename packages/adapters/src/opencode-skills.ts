import type { AgentSkill, JsonValue, Profile } from "@urakle/protocol";
import type { SkillsQuery } from "./adapter.ts";
import { isJsonObject } from "./json.ts";
import { openCodeQuery } from "./opencode-query.ts";
import { isSkillName, skill, skillList } from "./skill-list.ts";

export function openCodeSkillsQuery(profile: Profile): SkillsQuery {
  const query = openCodeQuery<{ skills: AgentSkill[] | undefined }>(profile, "/api/skill", (entries) => ({
    skills: entries && skillList(entries.flatMap(readSkill)),
  }));
  return { ...query, runsIn: "working-folder" };
}

function readSkill(value: JsonValue): AgentSkill[] {
  if (!isJsonObject(value) || !isSkillName(value.id)) return [];
  return [skill(value.id, "/", value.description)];
}
