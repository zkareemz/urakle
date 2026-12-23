import { getAdapter, type SkillsQuery } from "@urakle/adapters";
import type { AgentSkill, Profile } from "@urakle/protocol";

export type SkillDiscovery = {
  cached(profile: Profile, workingFolder: string): AgentSkill[] | undefined;
  refresh(profile: Profile, workingFolder: string): Promise<AgentSkill[] | undefined>;
};

export function createSkillDiscovery(
  read: (query: SkillsQuery, workingFolder: string, profile: Profile) => Promise<AgentSkill[] | undefined>,
): SkillDiscovery {
  const results = new Map<string, AgentSkill[]>();
  const pending = new Map<string, Promise<AgentSkill[] | undefined>>();

  async function discover(key: string, profile: Profile, workingFolder: string) {
    const query = getAdapter(profile.agent)?.createSkillsQuery?.(profile, workingFolder);
    if (!query) return undefined;
    const skills = await read(query, workingFolder, profile);
    if (skills) results.set(key, skills);
    return skills;
  }

  return {
    cached: (profile, workingFolder) => results.get(keyOf(profile, workingFolder)),
    refresh(profile, workingFolder) {
      const key = keyOf(profile, workingFolder);
      const running = pending.get(key);
      if (running) return running;
      const discovery = discover(key, profile, workingFolder)
        .catch(() => undefined)
        .finally(() => pending.delete(key));
      pending.set(key, discovery);
      return discovery;
    },
  };
}

function keyOf(profile: Profile, workingFolder: string) {
  return JSON.stringify([profile.id, workingFolder]);
}
