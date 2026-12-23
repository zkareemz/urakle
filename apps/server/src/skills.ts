import { getAdapter, type SkillsQuery } from "@urakle/adapters";
import type { AgentSkill, Profile } from "@urakle/protocol";

export type SkillDiscovery = {
  cached(profile: Profile, workingFolder: string): AgentSkill[] | undefined;
  refresh(profile: Profile, workingFolder: string): Promise<AgentSkill[] | undefined>;
};

type SkillCache = {
  results: Map<string, AgentSkill[]>;
  pending: Map<string, Promise<AgentSkill[] | undefined>>;
};

export function createSkillDiscovery(
  read: (query: SkillsQuery, workingFolder: string, profile: Profile) => Promise<AgentSkill[] | undefined>,
): SkillDiscovery {
  const caches = new WeakMap<Profile, SkillCache>();

  function cacheOf(profile: Profile): SkillCache {
    const cache = caches.get(profile) ?? { results: new Map(), pending: new Map() };
    caches.set(profile, cache);
    return cache;
  }

  async function discover(profile: Profile, workingFolder: string) {
    const query = getAdapter(profile.agent)?.createSkillsQuery?.(profile, workingFolder);
    if (!query) return undefined;
    const skills = await read(query, workingFolder, profile);
    if (skills) cacheOf(profile).results.set(workingFolder, skills);
    return skills;
  }

  return {
    cached: (profile, workingFolder) => cacheOf(profile).results.get(workingFolder),
    refresh(profile, workingFolder) {
      const { pending } = cacheOf(profile);
      const running = pending.get(workingFolder);
      if (running) return running;
      const discovery = discover(profile, workingFolder)
        .catch(() => undefined)
        .finally(() => pending.delete(workingFolder));
      pending.set(workingFolder, discovery);
      return discovery;
    },
  };
}
