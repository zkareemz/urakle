import type { AgentSkill, Profile } from "@urakle/protocol";
import type { SkillsQuery } from "./adapter.ts";
import { codexQuery } from "./codex-query.ts";
import { isJsonObject } from "./json.ts";
import { isSkillName, skill, skillList } from "./skill-list.ts";

export function codexSkillsQuery(profile: Profile, workingFolder: string): SkillsQuery {
  const query = codexQuery<{ skills: AgentSkill[] | undefined }>(profile, "skills/list", (result) => {
    if (!Array.isArray(result?.data)) return { skills: undefined };
    const entries = result.data.filter(isJsonObject).flatMap(({ skills }) => Array.isArray(skills) ? skills : []);
    return { skills: skillList(entries.flatMap(readSkill)) };
  }, () => ({ cwds: [workingFolder] }));
  return { ...query, runsIn: "temporary-folder" };
}

function readSkill(value: unknown): AgentSkill[] {
  if (!isJsonObject(value) || value.enabled === false || !isSkillName(value.name)) return [];
  return [skill(value.name, "$", value.description)];
}
