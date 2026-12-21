import assert from "node:assert/strict";
import { test } from "node:test";
import { modelSelection, selectionLabel } from "./model-selection.ts";

const models = [
  { id: "first", label: "First", effortLevels: ["low", "high"] },
  { id: "second", label: "Second", isDefault: true, effortLevels: ["medium", "high"], defaultEffort: "medium" },
  { id: "fixed", label: "Fixed" },
];

test("preselects only reported defaults and limits effort to the chosen model", () => {
  assert.deepEqual(modelSelection(models), { model: models[1], levels: ["medium", "high"], effort: "medium" });
  assert.equal(modelSelection(models, "first", "high").effort, "high");
  assert.equal(modelSelection(models, "first", "medium").effort, undefined);
  assert.equal(modelSelection(models, "fixed", "high").effort, undefined);
  assert.equal(modelSelection(models.slice(0, 1)).model, undefined);
  assert.deepEqual(modelSelection(), { model: undefined, levels: [], effort: undefined });
});

test("saved choices remain readable without a current profile or model list", () => {
  const selected = { model: "first", effort: "high" };
  assert.equal(selectionLabel(selected, models), "First · High");
  assert.equal(selectionLabel(selected), "first · High");
  assert.equal(selectionLabel({}, models), "Default model · Default effort");
});
