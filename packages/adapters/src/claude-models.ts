import type { AgentModel, Profile } from "@urakle/protocol";
import type { ModelsQuery } from "./adapter.ts";
import { claudeControl } from "./claude-control.ts";
import { isJsonObject, isNonEmptyString } from "./json.ts";

export function claudeModelsQuery(profile: Profile): ModelsQuery {
  return claudeControl(profile, "models", { subtype: "initialize" }, (response) => ({
    models: Array.isArray(response?.models) ? response.models.flatMap(readModel) : undefined,
  }));
}

function readModel(value: unknown): AgentModel[] {
  if (!isJsonObject(value) || !isNonEmptyString(value.value)) return [];
  const { value: id, displayName, resolvedModel, supportsEffort, supportedEffortLevels } = value;
  const model: AgentModel = { id, label: isNonEmptyString(displayName) ? displayName : id };
  if (isNonEmptyString(resolvedModel)) model.resolvedModel = resolvedModel;
  if (id === "default") model.isDefault = true;
  if (supportsEffort === false) model.effortLevels = [];
  else if (Array.isArray(supportedEffortLevels)) {
    model.effortLevels = [...new Set(supportedEffortLevels.filter(isNonEmptyString))];
  }
  return [model];
}
