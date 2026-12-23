import type { AgentModel, ModelSelection } from "@urakle/protocol";
import { effortLabel, modelSelection } from "./model-selection.ts";

export type EffortLevel = { id: string; label: string };

export type GridRow = {
  model: string | undefined;
  label: string;
  resolvedModel?: string;
  chosen: boolean;
  levels: string[];
  chosenLevel?: string;
  note?: string;
};

export type Direction = "up" | "down" | "left" | "right";

const usualOrder = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

export function effortScale(models: readonly AgentModel[], kept?: string): EffortLevel[] {
  const reported = [...new Set([...models.flatMap(({ effortLevels = [] }) => effortLevels), ...(kept ? [kept] : [])])];
  const known = usualOrder.filter((id) => reported.includes(id));
  const others = reported.filter((id) => !usualOrder.includes(id));
  return [...known, ...others].map((id) => ({ id, label: effortLabel(id) }));
}

export function gridRows(models: readonly AgentModel[] | undefined, choice: ModelSelection): GridRow[] {
  const { model, effort, modelOptions, hasDefaultModel } = modelSelection([...(models ?? [])], choice);
  const rows = modelOptions.map(({ id, label, resolvedModel }): GridRow => {
    const chosen = id === model;
    const reported = models?.find((option) => option.id === id)?.effortLevels;
    const keepsLevel = chosen && effort !== undefined && !reported?.includes(effort);
    const levels = effortScale([{ id, label, effortLevels: reported }], keepsLevel ? effort : undefined);
    return {
      model: id,
      label,
      ...(resolvedModel !== undefined && { resolvedModel }),
      chosen,
      levels: levels.map((level) => level.id),
      ...(chosen && effort !== undefined && { chosenLevel: effort }),
      ...(levels.length === 0 && { note: reported ? "No effort levels" : "Default effort" }),
    };
  });
  if (hasDefaultModel) return rows;
  return [{ model: undefined, label: "Default model", chosen: model === undefined, levels: [], note: "Default effort" }, ...rows];
}

export function moveInGrid(rows: readonly GridRow[], direction: Direction): ModelSelection | undefined {
  const index = rows.findIndex(({ chosen }) => chosen);
  const row = rows[index];
  if (direction === "up" || direction === "down") {
    const next = rows[index + (direction === "up" ? -1 : 1)];
    if (!next) return undefined;
    const level = row?.chosenLevel;
    return { model: next.model, effort: level !== undefined && next.levels.includes(level) ? level : undefined };
  }
  if (!row) return undefined;
  const at = row.chosenLevel === undefined ? -1 : row.levels.indexOf(row.chosenLevel);
  const effort = row.levels[direction === "left" ? at - 1 : at + 1];
  return effort === undefined ? undefined : { model: row.model, effort };
}
