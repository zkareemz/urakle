import type { AgentModel, ModelSelection } from "@urakle/protocol";

export function modelSelection(models: AgentModel[] = [], modelId?: string, effortId?: string) {
  const selected = models.find(({ id }) => id === modelId);
  const model = selected ?? models.find(({ isDefault }) => isDefault);
  const levels = model?.effortLevels ?? [];
  const requested = modelId === undefined || selected ? effortId : undefined;
  const effort = [requested, model?.defaultEffort].find((level) => level !== undefined && levels.includes(level));
  return { model, levels, effort };
}

export function effortLabel(level: string) {
  if (level === "xhigh") return "Extra high";
  return level.charAt(0).toUpperCase() + level.slice(1);
}

export function selectionLabel({ model, effort }: ModelSelection, models?: AgentModel[]) {
  const label = models?.find(({ id }) => id === model)?.label;
  return [label ?? model ?? "Default model", effort ? effortLabel(effort) : "Default effort"].join(" · ");
}
