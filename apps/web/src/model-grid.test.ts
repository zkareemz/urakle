import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentModel } from "@urakle/protocol";
import { effortScale, gridRows, moveInGrid } from "./model-grid.ts";

const models: AgentModel[] = [
  { id: "large", label: "Large", effortLevels: ["high", "low", "medium"], defaultEffort: "medium", isDefault: true },
  { id: "small", label: "Small", effortLevels: ["low"] },
  { id: "plain", label: "Plain", effortLevels: [] },
  { id: "unknown", label: "Unknown" },
];

test("effort levels are ordered from least to most, with unusual ones last", () => {
  const levels = effortScale([{ id: "a", label: "A", effortLevels: ["max", "turbo", "xhigh"] }, ...models]);
  assert.deepEqual(levels.map(({ id }) => id), ["low", "medium", "high", "xhigh", "max", "turbo"]);
  assert.equal(levels[3]?.label, "Extra high");
});

test("without a choice, the reported defaults are chosen", () => {
  const rows = gridRows(models, {});
  assert.deepEqual(rows.map(({ model, chosen, chosenLevel }) => [model, chosen, chosenLevel]), [
    ["large", true, "medium"],
    ["small", false, undefined],
    ["plain", false, undefined],
    ["unknown", false, undefined],
  ]);
  assert.deepEqual(rows[0]?.levels, ["low", "medium", "high"]);
});

test("a model without levels says whether it has none or did not report any", () => {
  const rows = gridRows(models, {});
  assert.equal(rows[0]?.note, undefined);
  assert.equal(rows[2]?.note, "No effort levels");
  assert.equal(rows[3]?.note, "Default effort");
});

test("without a default model or any models, the profile's own default can be chosen", () => {
  assert.deepEqual(gridRows(undefined, {}).map(({ label, chosen }) => [label, chosen]), [["Default model", true]]);
  const rows = gridRows([models[1]!], { model: "small", effort: "low" });
  assert.deepEqual(rows.map(({ label, chosen }) => [label, chosen]), [["Default model", false], ["Small", true]]);
});

test("a saved model and effort that are not offered at the moment stay chosen", () => {
  const row = gridRows(models, { model: "gone", effort: "high" }).at(-1);
  assert.equal(row?.label, "gone (not available right now)");
  assert.equal(row?.chosen, true);
  assert.deepEqual(row?.levels, ["high"]);
  assert.equal(row?.chosenLevel, "high");
});

test("up and down change the model and keep the effort if the model offers it", () => {
  assert.deepEqual(moveInGrid(gridRows(models, { model: "large", effort: "low" }), "down"), { model: "small", effort: "low" });
  assert.deepEqual(moveInGrid(gridRows(models, { model: "large", effort: "high" }), "down"), { model: "small", effort: undefined });
  assert.equal(moveInGrid(gridRows(models, { model: "large" }), "up"), undefined);
  assert.equal(moveInGrid(gridRows(models, { model: "unknown" }), "down"), undefined);
});

test("left and right change the effort of the chosen model", () => {
  assert.deepEqual(moveInGrid(gridRows(models, {}), "right"), { model: "large", effort: "high" });
  assert.deepEqual(moveInGrid(gridRows(models, {}), "left"), { model: "large", effort: "low" });
  assert.equal(moveInGrid(gridRows(models, { model: "large", effort: "high" }), "right"), undefined);
  assert.deepEqual(moveInGrid(gridRows(models, { model: "small" }), "right"), { model: "small", effort: "low" });
  assert.equal(moveInGrid(gridRows(models, { model: "plain" }), "right"), undefined);
});
