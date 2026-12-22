import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

const workingFolder = "/home/user/project";

function fixture(file: string) {
  return readFileSync(join(import.meta.dirname, "../fixtures/skills", file), "utf8");
}

function queryFor(agent: string) {
  const profile = {
    id: "secondary", label: "Secondary", agent, binaryPath: "custom",
    env: { URAKLE_TEST_PROFILE: "secondary" }, extraArgs: ["--model", "private"],
  };
  const query = getAdapter(agent)?.createSkillsQuery?.(profile, workingFolder);
  assert.ok(query);
  assert.equal(query.command, profile.binaryPath);
  assert.deepEqual(query.env, profile.env);
  assert.ok(!query.args.includes("private"));
  assert.equal(query.read("invalid"), undefined);
  assert.equal(query.read("{}"), undefined);
  return query;
}

test("Claude lists skills and custom commands from the working folder, leaving built-in commands out", () => {
  const query = queryFor("claude");
  assert.equal(query.runsIn, "working-folder");
  assert.ok(!query.args.includes("--safe-mode"));
  for (const arg of ["--no-session-persistence", "--strict-mcp-config"]) assert.ok(query.args.includes(arg));
  assert.deepEqual(JSON.parse(query.initialInput!), {
    type: "control_request", request_id: "skills", request: { subtype: "initialize" },
  });
  assert.equal(query.read(fixture("claude.json").replace('"skills"', '"other"')), undefined);
  assert.deepEqual(query.read(fixture("claude.json")), { skills: [
    { name: "example-plugin:example-skill", description: "An example skill from a plugin.", invocation: "/example-plugin:example-skill " },
    { name: "probe-command", description: "A custom command probe.", invocation: "/probe-command " },
    { name: "probe-skill", description: "Replies with QUARTZ-58 and the text after the name.", invocation: "/probe-skill " },
  ] });
});

test("Claude skips broken entries and reports a failed request as unavailable", () => {
  const query = queryFor("claude");
  const reply = JSON.parse(fixture("claude.json"));
  reply.response.response.commands = [null, {}, { name: "" }, { name: "two words" }, { name: "plain", description: 3 },
    { name: "plain", description: "duplicate" }, { name: "kept", description: "  Text (project)", descriptionEnding: " (user)" }];
  assert.deepEqual(query.read(JSON.stringify(reply)), { skills: [
    { name: "kept", description: "Text (project)", invocation: "/kept " },
    { name: "plain", invocation: "/plain " },
  ] });
  delete reply.response.response.commands;
  assert.deepEqual(query.read(JSON.stringify(reply)), { skills: undefined });
  reply.response.subtype = "error";
  assert.deepEqual(query.read(JSON.stringify(reply)), { skills: undefined });
});

test("Codex asks for the working folder's skills from a temporary folder and calls them with $", () => {
  const query = queryFor("codex");
  assert.equal(query.runsIn, "temporary-folder");
  assert.deepEqual(query.args, ["app-server", "--listen", "stdio://"]);
  assert.equal(query.read(fixture("codex.json")), undefined);
  const ready = query.read('{"id":1,"result":{}}');
  assert.ok(ready && "input" in ready);
  assert.deepEqual(ready.input.split("\n").map((line) => JSON.parse(line)), [
    { method: "initialized" }, { method: "skills/list", id: 2, params: { cwds: [workingFolder] } },
  ]);
  const reply = JSON.parse(fixture("codex.json"));
  reply.result.data[0].skills.push({ name: "off", enabled: false }, { name: "probe-skill", description: "again" }, null);
  reply.result.data.push(null, { skills: "none" });
  assert.deepEqual(query.read(JSON.stringify(reply)), { skills: [
    { name: "example-plugin:example-template", description: "Create a spreadsheet using an example template.", invocation: "$example-plugin:example-template " },
    { name: "example-skill", description: "An example user skill.", invocation: "$example-skill " },
    { name: "example-system", description: "An example skill that ships with Codex.", invocation: "$example-system " },
    { name: "probe-codex", description: "Codex folder skill probe.", invocation: "$probe-codex " },
    { name: "probe-skill", description: "Replies with QUARTZ-58 and the text after the name.", invocation: "$probe-skill " },
  ] });
});

test("Codex reports an error reply as unavailable", () => {
  const query = queryFor("codex");
  query.read('{"id":1,"result":{}}');
  assert.deepEqual(query.read('{"id":2,"error":{"message":"unknown method"}}'), { skills: undefined });
});

test("agy lists bundled, user and folder skills from its /skills answer", () => {
  const query = queryFor("agy");
  assert.equal(query.runsIn, "working-folder");
  assert.deepEqual(query.args, ["--output-format", "stream-json", "-p", "/skills"]);
  assert.equal(query.initialInput, undefined);
  const [commandResult, result] = fixture("agy.jsonl").trim().split("\n");
  assert.equal(query.read(result!), undefined);
  assert.equal(query.read('{"event":"command_result","command":{"name":"help","data":{}}}'), undefined);
  assert.deepEqual(query.read(commandResult!), { skills: [
    { name: "example-builtin", description: "An example skill that ships with agy.", invocation: "/example-builtin " },
    { name: "example-skill", description: "An example user skill.", invocation: "/example-skill " },
    { name: "probe-skill", description: "Replies with QUARTZ-58 and the text after the name.", invocation: "/probe-skill " },
  ] });
  assert.deepEqual(query.read('{"event":"command_result","command":{"name":"skills","data":null}}'), { skills: undefined });
});
