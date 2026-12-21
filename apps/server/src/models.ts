import { getAdapter, type ModelsQuery } from "@urakle/adapters";
import type { AgentModel, Profile } from "@urakle/protocol";

export function createModelDiscovery(
  profiles: Profile[],
  read: (query: ModelsQuery) => Promise<AgentModel[] | undefined>,
) {
  const results = new Map<string, AgentModel[]>();
  let pending: Promise<void> | undefined;

  async function discover(profile: Profile) {
    if (results.has(profile.id)) return;
    const query = getAdapter(profile.agent)?.createModelsQuery?.(profile);
    if (!query) return;
    const models = await read(query);
    if (models?.length) results.set(profile.id, models);
  }

  return {
    results,
    load() {
      return pending ??= Promise.allSettled(profiles.map(discover)).then(() => {
        pending = undefined;
      });
    },
  };
}
