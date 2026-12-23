import { getAdapter, type ModelsQuery } from "@urakle/adapters";
import type { AgentModel, ModelListing, Profile, ServerMessage } from "@urakle/protocol";

const retryGapMs = 30_000;

export type ModelsAnswer = { models?: AgentModel[]; problem?: string };

export type ModelDiscovery = {
  get(profileId: string): ModelListing | undefined;
  load(): void;
};

export function createModelDiscovery(
  profiles: Profile[],
  publish: (message: ServerMessage) => void,
  read: (query: ModelsQuery, profile: Profile) => Promise<ModelsAnswer>,
): ModelDiscovery {
  const listings = new Map<string, ModelListing>();
  const failedAt = new Map<string, number>();

  async function discover(profile: Profile) {
    const { id } = profile;
    const listing = listings.get(id);
    if (listing?.models || listing?.checkingModels || Date.now() - (failedAt.get(id) ?? -Infinity) < retryGapMs) return;
    let answer: ModelsAnswer;
    try {
      const query = getAdapter(profile.agent)?.createModelsQuery?.(profile);
      if (!query) return;
      listings.set(id, { checkingModels: true });
      answer = await read(query, profile);
    } catch (error) {
      answer = { problem: error instanceof Error ? error.message : String(error) };
    }
    const { models, problem } = answer;
    if (!models && problem === undefined) return void listings.delete(id);
    if (!models) failedAt.set(id, Date.now());
    const found: ModelListing = models ? { models } : { modelsProblem: problem };
    listings.set(id, found);
    publish({ type: "models", profileId: id, ...found });
  }

  return {
    get: (profileId) => listings.get(profileId),
    load() {
      for (const profile of profiles) void discover(profile);
    },
  };
}
