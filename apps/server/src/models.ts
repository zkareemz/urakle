import { getAdapter, type ModelsQuery } from "@urakle/adapters";
import type { AgentModel, ModelListing, Profile, ServerMessage } from "@urakle/protocol";
import type { Profiles } from "./profiles.ts";

const retryGapMs = 30_000;

export type ModelsAnswer = { models?: AgentModel[]; problem?: string };

export type ModelDiscovery = {
  get(profileId: string): ModelListing | undefined;
  load(): void;
  forget(profileId: string): void;
};

export function createModelDiscovery(
  profiles: Pick<Profiles, "list">,
  publish: (message: ServerMessage) => void,
  read: (query: ModelsQuery, profile: Profile) => Promise<ModelsAnswer>,
): ModelDiscovery {
  const listings = new Map<string, ModelListing>();
  const failedAt = new Map<string, number>();

  async function discover(profile: Profile) {
    const { id } = profile;
    const listing = listings.get(id);
    if (listing?.models || listing?.checkingModels || Date.now() - (failedAt.get(id) ?? -Infinity) < retryGapMs) return;
    const createQuery = getAdapter(profile.agent)?.createModelsQuery;
    if (!createQuery) return;
    const checking: ModelListing = { checkingModels: true };
    listings.set(id, checking);
    let answer: ModelsAnswer;
    try {
      answer = await read(createQuery(profile), profile);
    } catch (error) {
      answer = { problem: error instanceof Error ? error.message : String(error) };
    }
    if (listings.get(id) !== checking) return;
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
      for (const profile of profiles.list()) void discover(profile);
    },
    forget(profileId) {
      listings.delete(profileId);
      failedAt.delete(profileId);
    },
  };
}
