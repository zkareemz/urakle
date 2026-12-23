import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

delete process.env.CODEX_API_KEY;

function fixture(name: string) {
  return readFileSync(join(import.meta.dirname, "../fixtures/login", name), "utf8");
}

function queryFor(agent: string, env: Record<string, string> = { URAKLE_TEST_PROFILE: "second" }) {
  const profile = { id: "second", label: "Second", agent, binaryPath: "/bin/example", env, extraArgs: ["--model", "example"] };
  const query = getAdapter(agent)?.createLoginQuery?.(profile);
  assert.ok(query);
  assert.equal(query.command, profile.binaryPath);
  assert.deepEqual(query.env, env);
  assert.ok(!query.args.includes("--model"));
  return query;
}

function claudeAnswer(output: string) {
  const query = queryFor("claude");
  for (const line of output.split("\n")) assert.equal(query.read(line), undefined);
  assert.deepEqual(query.finish?.(), query.readFailure?.(""));
  return query.finish?.();
}

function codexAnswer(output: string, env?: Record<string, string>) {
  const query = queryFor("codex", env);
  const request = query.read('{"id":1,"result":{}}');
  assert.ok(request && "input" in request);
  assert.deepEqual(JSON.parse(request.input.split("\n")[1] ?? ""), {
    method: "account/read", id: 2, params: { refreshToken: false },
  });
  return query.read(output.trim());
}

test("Claude reports its login as JSON over several lines, also when it exits with an error", () => {
  assert.deepEqual(queryFor("claude").args, ["auth", "status", "--json"]);
  assert.deepEqual(claudeAnswer(fixture("claude-signed-in.txt")), { login: "signed-in" });
  assert.deepEqual(claudeAnswer(fixture("claude-signed-out.txt")), { login: "signed-out" });
  for (const output of ["", "error: unknown option '--json'", "{}", '{"loggedIn":"no"}']) {
    assert.equal(claudeAnswer(output), undefined, output);
  }
});

test("Codex is signed out only without an account that it needs", () => {
  assert.deepEqual(codexAnswer(fixture("codex-signed-in.json")), { login: "signed-in" });
  assert.deepEqual(codexAnswer(fixture("codex-signed-out.json")), { login: "signed-out" });
  const answer = (result: unknown) => codexAnswer(JSON.stringify({ id: 2, result }));
  assert.deepEqual(answer({ account: null, requiresOpenaiAuth: false }), { login: "signed-in" });
  assert.deepEqual(answer({}), { login: undefined });
  assert.deepEqual(codexAnswer('{"id":2,"error":{"message":"unknown method"}}'), { login: undefined });
});

test("Codex with an API key in its environment counts as signed in", () => {
  assert.deepEqual(codexAnswer(fixture("codex-signed-out.json"), { CODEX_API_KEY: "example" }), { login: "signed-in" });
});

test("agy is signed out only when it says so", () => {
  const query = queryFor("agy");
  assert.deepEqual(query.args, ["login", "--status"]);
  assert.equal(query.read("Signed in as user@example.com (Google OAuth)."), undefined);
  assert.deepEqual(query.finish?.(), { login: "signed-in" });
  assert.deepEqual(query.readFailure?.(fixture("agy-signed-out.txt")), { login: "signed-out" });
  assert.equal(query.readFailure?.("flag provided but not defined: -status"), undefined);
});
