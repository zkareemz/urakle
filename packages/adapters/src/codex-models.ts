import type { AgentModel, Profile } from "@urakle/protocol";
import type { ModelsQuery } from "./adapter.ts";
import { codexQuery } from "./codex-query.ts";
import { isJsonObject, isNonEmptyString, type JsonObject } from "./json.ts";

export function codexModelsQuery(profile: Profile): ModelsQuery {
  const models = new Map<string, AgentModel>();
  const cursors = new Set<string>();
  return codexQuery<{ models: AgentModel[] | undefined }>(profile, "model/list", (result) => {
    if (!Array.isArray(result?.data)) return { models: undefined };
    for (const entry of result.data) {
      const model = readModel(entry);
      if (model) models.set(model.id, model);
    }
    const cursor = result.nextCursor;
    if (cursor == null) return { models: [...models.values()] };
    if (!isNonEmptyString(cursor) || cursors.has(cursor)) return { models: undefined };
    cursors.add(cursor);
    return { cursor };
  }, (cursor): JsonObject => cursor === undefined ? {} : { cursor });
}

function readModel(entry: unknown): AgentModel | undefined {
  if (!isJsonObject(entry) || entry.hidden === true || !isNonEmptyString(entry.model)) return;
  const { model: id, displayName, supportedReasoningEfforts, defaultReasoningEffort, isDefault } = entry;
  const model: AgentModel = { id, label: isNonEmptyString(displayName) ? displayName : id };
  if (isDefault === true) model.isDefault = true;
  if (Array.isArray(supportedReasoningEfforts)) {
    const levels = supportedReasoningEfforts.filter(isJsonObject).map((effort) => effort.reasoningEffort);
    model.effortLevels = [...new Set(levels.filter(isNonEmptyString))];
    if (isNonEmptyString(defaultReasoningEffort) && model.effortLevels.includes(defaultReasoningEffort)) {
      model.defaultEffort = defaultReasoningEffort;
    }
  }
  return model;
}
