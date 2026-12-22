import type { AgentSkill, Profile } from "@urakle/protocol";
import type { SkillsQuery } from "./adapter.ts";
import { isJsonObject, parseJsonObject } from "./json.ts";
import { isSkillName, skill, skillList } from "./skill-list.ts";

export function agySkillsQuery(profile: Profile): SkillsQuery {
  return {
    command: profile.binaryPath ?? "agy",
    args: ["--output-format", "stream-json", "-p", "/skills"],
    env: { ...profile.env },
    runsIn: "working-folder",
    read(line) {
      const message = parseJsonObject(line);
      if (message?.event !== "command_result" || !isJsonObject(message.command)) return;
      const { name, data } = message.command;
      if (name !== "skills") return;
      const skills = isJsonObject(data) && Array.isArray(data.skills) ? data.skills : undefined;
      return { skills: skills && skillList(skills.flatMap(readSkill)) };
    },
  };
}

function readSkill(value: unknown): AgentSkill[] {
  if (!isJsonObject(value) || !isSkillName(value.name)) return [];
  return [skill(value.name, "/", value.description)];
}
