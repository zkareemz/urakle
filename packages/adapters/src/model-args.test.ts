import assert from "node:assert/strict";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

function command(agent: string, extraArgs: string[], effort?: string, sessionId?: string) {
  const profile = { id: "profile", label: "Profile", agent, extraArgs };
  const adapter = getAdapter(agent);
  assert.ok(adapter);
  const original = [...extraArgs];
  const { args } = adapter.buildCommand({ profile, prompt: "--help", model: "selected", effort, sessionId });
  assert.deepEqual(extraArgs, original);
  return args;
}

for (const agent of ["claude", "agy"]) {
  test(`${agent} applies chat options without replacing unrelated profile arguments on first and resumed turns`, () => {
    for (const session of [undefined, "session"]) {
      const args = command(agent, ["--model", "old", "--effort=low", "--add-dir", "folder"], "high", session);
      const flag = agent === "claude" ? "--resume" : "--conversation";
      assert.equal(args.includes(flag), !!session);
      assert.equal(args.includes("old"), false);
      assert.equal(args.includes("--effort=low"), false);
      assert.deepEqual(args.slice(args.indexOf("--model"), args.indexOf("--model") + 4), ["--model", "selected", "--effort", "high"]);
      assert.deepEqual(args.slice(args.indexOf("--add-dir"), args.indexOf("--add-dir") + 2), ["--add-dir", "folder"]);
      assert.ok(args.includes(agent === "claude" ? "--help" : " --help"));
    }
    const modelOnly = command(agent, ["--model=old", "--effort", "medium"]);
    assert.ok(modelOnly.includes("medium"));
    assert.ok(!modelOnly.includes("--model=old"));
  });
}

test("Codex removes conflicting flags and config entries and applies selections before resume", () => {
  for (const session of [undefined, "session"]) {
    const args = command("codex", [
      "-m", "old", "--model=other", "-c", 'model="old"', "--config=model_reasoning_effort=low",
      "--config", "another.key=true", "--add-dir", "folder",
    ], "xhigh", session);
    assert.deepEqual(args, [
      "exec", "--config", "another.key=true", "--add-dir", "folder",
      "--model", "selected", "-c", 'model_reasoning_effort="xhigh"', "--json",
      ...(session ? ["resume"] : []), "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox",
      ...(session ? [session] : []), "--", "--help",
    ]);
  }
  const args = command("codex", ["-mold", "-c", "model_reasoning_effort=low"]);
  assert.ok(args.includes("model_reasoning_effort=low"));
  assert.ok(!args.includes("-mold"));
});
