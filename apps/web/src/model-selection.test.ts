import assert from "node:assert/strict";
import { test } from "node:test";
import { modelSelection, selectionLabel } from "./model-selection.ts";

const models = [
  { id: "first", label: "First", effortLevels: ["low", "high"] },
  { id: "second", label: "Second", isDefault: true, effortLevels: ["medium", "high"], defaultEffort: "medium" },
  { id: "fixed", label: "Fixed" },
];

const chosen = (...args: Parameters<typeof modelSelection>) => {
  const { model, effort } = modelSelection(...args);
  return { model, effort };
};

test("preselects only reported defaults and offers the effort levels of the chosen model", () => {
  const preselected = modelSelection(models);
  assert.deepEqual(chosen(models), { model: "second", effort: "medium" });
  assert.deepEqual(preselected.modelOptions, models);
  assert.deepEqual(preselected.effortOptions, [{ id: "medium", label: "Medium" }, { id: "high", label: "High" }]);
  assert.deepEqual([preselected.hasDefaultModel, preselected.hasDefaultEffort], [true, true]);
  assert.deepEqual(chosen(models, { model: "first", effort: "high" }), { model: "first", effort: "high" });
  assert.deepEqual(chosen(models, { model: "first" }), { model: "first", effort: undefined });
  assert.deepEqual(modelSelection(models, { model: "fixed" }).effortOptions, []);
  assert.deepEqual(chosen(models.slice(0, 1)), { model: undefined, effort: undefined });
  assert.deepEqual(chosen(), { model: undefined, effort: undefined });
  assert.deepEqual(modelSelection().modelOptions, []);
});

test("a chosen model and effort are kept and marked while the list is missing or lacks them", () => {
  const choice = { model: "gone", effort: "xhigh" };
  const mark = "(not available right now)";
  for (const list of [undefined, [], models]) {
    const { model, effort, modelOptions, effortOptions } = modelSelection(list, choice);
    assert.deepEqual({ model, effort }, choice);
    assert.deepEqual(modelOptions, [...(list ?? []), { id: "gone", label: `gone ${mark}` }]);
    assert.deepEqual(effortOptions, [{ id: "xhigh", label: `Extra high ${mark}` }]);
  }
  assert.deepEqual(chosen(models, { model: "first", effort: "medium" }), { model: "first", effort: "medium" });
});

test("saved choices remain readable without a current profile or model list", () => {
  const selected = { model: "first", effort: "high" };
  assert.equal(selectionLabel(selected, models), "First · High");
  assert.equal(selectionLabel(selected), "first · High");
  assert.equal(selectionLabel({}, models), "Default model · Default effort");
});
