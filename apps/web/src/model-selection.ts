import type { AgentModel, ModelSelection } from "@urakle/protocol";

type SelectionOption = { id: string; label: string; resolvedModel?: string };

export function modelSelection(models: AgentModel[] = [], choice: ModelSelection = {}) {
  const option = models.find(({ id, isDefault }) => (choice.model === undefined ? isDefault : id === choice.model));
  const levels = option?.effortLevels ?? [];
  const defaultEffort = levels.find((level) => level === option?.defaultEffort);
  const model = choice.model ?? option?.id;
  const effort = choice.effort ?? defaultEffort;
  return {
    model,
    effort,
    modelOptions: withKept(models, model),
    hasDefaultModel: models.some(({ isDefault }) => isDefault),
  };
}

function withKept(options: SelectionOption[], keptId: string | undefined) {
  if (keptId === undefined || options.some(({ id }) => id === keptId)) return options;
  return [...options, { id: keptId, label: `${keptId} (not available right now)` }];
}

export function effortLabel(level: string) {
  if (level === "xhigh") return "Extra high";
  return level.charAt(0).toUpperCase() + level.slice(1);
}

export function selectionLabel({ model, effort }: ModelSelection, models?: AgentModel[]) {
  const label = modelLabel({ model }, models);
  return effort ? `${label} ${effortLabel(effort).toLowerCase()}` : `${label}, default effort`;
}

export function modelLabel({ model }: ModelSelection, models?: AgentModel[]) {
  return models?.find(({ id }) => id === model)?.label ?? model ?? "Default model";
}
