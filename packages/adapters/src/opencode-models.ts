import type { AgentModel, JsonValue, Profile } from "@urakle/protocol";
import type { ModelsQuery } from "./adapter.ts";
import { isJsonObject, isNonEmptyString } from "./json.ts";
import { openCodeQuery } from "./opencode-query.ts";

type ProviderModel = { providerId: string; model: AgentModel };

export function openCodeModelsQuery(profile: Profile): ModelsQuery {
  return openCodeQuery<{ models: AgentModel[] | undefined }>(profile, "/api/model", (entries) => {
    if (entries === undefined) return { models: undefined };
    const found = entries.flatMap(readModel);
    const hasSeveralProviders = new Set(found.map(({ providerId }) => providerId)).size > 1;
    const models = found.map(({ providerId, model }) =>
      hasSeveralProviders ? { ...model, label: `${model.label} (${providerId})` } : model,
    );
    return { models };
  });
}

function readModel(entry: JsonValue): ProviderModel[] {
  if (!isJsonObject(entry) || !isNonEmptyString(entry.id) || !isNonEmptyString(entry.providerID)) return [];
  const { id, providerID: providerId, name, variants } = entry;
  const model: AgentModel = { id: `${providerId}/${id}`, label: isNonEmptyString(name) ? name : id };
  if (Array.isArray(variants)) {
    const levels = variants.filter(isJsonObject).map((variant) => variant.id);
    model.effortLevels = [...new Set(levels.filter(isNonEmptyString))];
  }
  return [{ providerId, model }];
}
