import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

function fixture(file: string) {
  return readFileSync(join(import.meta.dirname, "../fixtures/models", file), "utf8");
}

function queryFor(agent: string) {
  const profile = {
    id: "secondary", label: "Secondary", agent, binaryPath: "custom",
    env: { URAKLE_TEST_PROFILE: "secondary" }, extraArgs: ["--model", "private"],
  };
  const query = getAdapter(agent)?.createModelsQuery?.(profile);
  assert.ok(query);
  assert.equal(query.command, profile.binaryPath);
  assert.deepEqual(query.env, profile.env);
  assert.ok(!query.args.includes("private"));
  assert.equal(query.read("invalid"), undefined);
  assert.equal(query.read("{}"), undefined);
  return query;
}

test("Claude initialization preserves separate aliases and only returns model metadata", () => {
  const query = queryFor("claude");
  assert.ok(query.args.includes("--safe-mode"));
  assert.ok(query.args.includes("--no-session-persistence"));
  assert.deepEqual(JSON.parse(query.initialInput!), {
    type: "control_request", request_id: "models", request: { subtype: "initialize" },
  });
  const reply = JSON.parse(fixture("claude.json"));
  reply.response.response.account = { name: "private" };
  assert.equal(query.read(fixture("claude.json").replace('"models"', '"other"')), undefined);
  const effortLevels = ["low", "medium", "high", "xhigh", "max"];
  assert.deepEqual(query.read(JSON.stringify(reply)), { models: [
    { id: "default", label: "Default (recommended)", resolvedModel: "claude-opus-5-5", isDefault: true, effortLevels },
    { id: "opus", label: "Opus", resolvedModel: "claude-opus-5-5", effortLevels },
  ] });
});

test("Claude distinguishes missing effort metadata from unsupported effort", () => {
  const query = queryFor("claude");
  const reply = JSON.parse(fixture("claude.json"));
  reply.response.response.models = [null, {}, { value: "unknown", supportsEffort: true },
    { value: "fixed", supportsEffort: false }, { value: "custom", supportedEffortLevels: [2, "new", "new"] }];
  assert.deepEqual(query.read(JSON.stringify(reply)), { models: [
    { id: "unknown", label: "unknown" }, { id: "fixed", label: "fixed", effortLevels: [] },
    { id: "custom", label: "custom", effortLevels: ["new"] },
  ] });
  reply.response.subtype = "error";
  assert.deepEqual(query.read(JSON.stringify(reply)), { models: undefined });
});

function initializedCodex() {
  const query = queryFor("codex");
  assert.deepEqual(query.args, ["app-server", "--listen", "stdio://"]);
  assert.equal(JSON.parse(query.initialInput!).method, "initialize");
  assert.equal(query.read(fixture("codex.json")), undefined);
  const ready = query.read('{"id":1,"result":{}}');
  assert.ok(ready && "input" in ready);
  assert.deepEqual(ready.input.split("\n").map((line) => JSON.parse(line)), [
    { method: "initialized" }, { method: "model/list", id: 2, params: {} },
  ]);
  return query;
}

test("Codex reads picker-visible models and per-model efforts across pages without starting a thread", () => {
  const query = initializedCodex();
  const first = JSON.parse(fixture("codex.json"));
  first.result.nextCursor = "page";
  const next = query.read(JSON.stringify(first));
  assert.ok(next && "input" in next);
  assert.deepEqual(JSON.parse(next.input), { method: "model/list", id: 3, params: { cursor: "page" } });
  assert.equal(query.read(fixture("codex.json")), undefined);
  const data = [null, {}, { model: "hidden", hidden: true },
    { model: "custom", supportedReasoningEfforts: [null, {}, { reasoningEffort: "other" }] }];
  assert.deepEqual(query.read(JSON.stringify({ id: 3, result: { data, nextCursor: null } })), { models: [
    { id: "gpt-6.3-astra", label: "GPT-6.3-Astra", isDefault: true, defaultEffort: "low",
      effortLevels: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"] },
    { id: "custom", label: "custom", effortLevels: ["other"] },
  ] });
});

test("Codex discards incomplete lists on errors and repeated cursors", () => {
  for (const response of [{ error: {} }, { result: { data: [], nextCursor: "again" } }]) {
    const query = initializedCodex();
    query.read('{"id":2,"result":{"data":[{"model":"a"}],"nextCursor":"again"}}');
    assert.deepEqual(query.read(JSON.stringify({ id: 3, ...response })), { models: undefined });
  }
});

test("agy reads all rows, grouping only matching effort variants and preserving separate planners", () => {
  const query = queryFor("agy");
  assert.deepEqual(query.args, ["models"]);
  assert.equal(query.initialInput, undefined);
  assert.equal(query.finish?.(), undefined);
  const lines = fixture("agy.txt").split("\n");
  for (const line of [...lines, ...lines, "custom-high\tCustom (Low)", "plain\tPlain (High)"]) {
    assert.equal(query.read(line), undefined);
  }
  assert.deepEqual(query.finish?.(), { models: [
    { id: "gemini-4-neon", label: "Gemini Neon", effortLevels: ["high", "xhigh", "medium", "low"] },
    { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
    { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", effortLevels: ["low", "medium", "high"] },
    { id: "custom-high", label: "Custom (Low)" }, { id: "plain", label: "Plain (High)" },
  ] });
});
