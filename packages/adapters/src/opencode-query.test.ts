import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ProfileQuery } from "./adapter.ts";
import { getAdapter } from "./index.ts";

type Answer = { status?: number; body: unknown };

const profile = {
  id: "secondary", label: "Secondary", agent: "opencode", binaryPath: "custom",
  env: { URAKLE_TEST_PROFILE: "secondary" }, extraArgs: ["--model", "private"],
};
const loadedPlugins = { body: { data: [{ id: "example-plugin" }] } };

let server: Server;
let answers: Record<string, (() => Answer) | undefined>;
let requests: { path: string; authorization?: string }[];

beforeEach(async () => {
  requests = [];
  answers = { "/api/plugin": () => loadedPlugins };
  server = createServer(({ url = "", headers }, response) => {
    requests.push({ path: url, authorization: headers.authorization });
    const { status = 200, body } = answers[url]?.() ?? { status: 404, body: {} };
    response.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

function fixture(file: string): { data: unknown[] } {
  return JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures", file), "utf8"));
}

function modelsQuery() {
  const query = getAdapter("opencode")?.createModelsQuery?.(profile);
  assert.ok(query);
  return query;
}

function skillsQuery() {
  const query = getAdapter("opencode")?.createSkillsQuery?.(profile, "/home/user/project");
  assert.ok(query);
  return query;
}

function ask<Result>(query: ProfileQuery<Result>) {
  const { port } = server.address() as AddressInfo;
  const answer = query.read(JSON.stringify({ url: `http://127.0.0.1:${port}` }));
  assert.ok(answer instanceof Promise);
  return answer;
}

function askModels(data: unknown) {
  answers["/api/model"] = () => ({ body: { data } });
  return ask(modelsQuery());
}

function askSkills(data: unknown) {
  answers["/api/skill"] = () => ({ body: { data } });
  return ask(skillsQuery());
}

test("both queries start a private server that only they can use, without the profile's extra arguments", async () => {
  answers["/api/model"] = () => ({ body: fixture("models/opencode.json") });
  const passwords = [modelsQuery(), modelsQuery(), skillsQuery()].map((query) => {
    const { OPENCODE_PASSWORD: password, ...env } = query.env;
    assert.ok(password);
    assert.deepEqual([query.command, query.args], ["custom", ["serve", "--stdio", "--port", "0"]]);
    assert.deepEqual([env, query.initialInput], [profile.env, ""]);
    return password;
  });
  assert.equal(new Set(passwords).size, passwords.length);

  const query = modelsQuery();
  await ask(query);
  const authorization = `Basic ${Buffer.from(`opencode:${query.env.OPENCODE_PASSWORD}`).toString("base64")}`;
  assert.deepEqual(requests, ["/api/plugin", "/api/model"].map((path) => ({ path, authorization })));
});

test("a line without the server's address is not an answer", () => {
  for (const line of ["", "invalid", "{}", "[]", '{"url":""}', '{"url":7}']) assert.equal(modelsQuery().read(line), undefined);
});

test("models have their provider in the id, in the label if there are several, and variants as effort levels", async () => {
  const { data } = fixture("models/opencode.json");
  assert.deepEqual(await askModels(data), { models: [
    { id: "opencode/muse-ember-1.1-free", label: "Muse Ember 1.1 Free (opencode)",
      effortLevels: ["minimal", "low", "medium", "high", "xhigh", "max"] },
    { id: "example-provider/example-model", label: "Example Model (example-provider)", effortLevels: ["none", "low", "high", "max"] },
    { id: "opencode/big-pickle", label: "Big Pickle (opencode)", effortLevels: [] },
  ] });
  assert.deepEqual(await askModels(data.slice(2)), { models: [
    { id: "opencode/big-pickle", label: "Big Pickle", effortLevels: [] },
  ] });
});

test("broken model entries are skipped, and missing variants stay unspecified", async () => {
  const entries = [null, "text", {}, { id: "a" }, { providerID: "one" }, { id: "", providerID: "one" }, { id: "plain", providerID: "one" },
    { id: "nested/name", providerID: "one", name: "Nested", variants: [null, {}, { id: 7 }, { id: "high" }, { id: "high" }] }];
  assert.deepEqual(await askModels(entries), { models: [
    { id: "one/plain", label: "plain" },
    { id: "one/nested/name", label: "Nested", effortLevels: ["high"] },
  ] });
});

test("a list without usable models is empty, and a missing list is not an empty one", async () => {
  for (const data of [[], [{}]]) assert.deepEqual(await askModels(data), { models: [] });
  for (const data of [undefined, null, {}]) assert.deepEqual(await askModels(data), { models: undefined });
});

test("skills come from the working folder and are called by their id", async () => {
  assert.equal(skillsQuery().runsIn, "working-folder");
  assert.deepEqual(await askSkills(fixture("skills/opencode.json").data), { skills: [
    { name: "example-builtin", description: "An example skill that ships with OpenCode.", invocation: "/example-builtin " },
    { name: "example-skill", description: "An example user skill.", invocation: "/example-skill " },
    { name: "probe-skill", description: "Replies with QUARTZ-58 and the text after the name.", invocation: "/probe-skill " },
  ] });
});

test("broken skill entries are skipped, and a missing list is not an empty one", async () => {
  const entries = [null, {}, { name: "only a name" }, { id: "two words" }, { id: "a/b" }, { id: "plain", description: 3 }];
  assert.deepEqual(await askSkills(entries), { skills: [{ name: "plain", invocation: "/plain " }] });
  assert.deepEqual(await askSkills([]), { skills: [] });
  for (const data of [undefined, null, {}]) assert.deepEqual(await askSkills(data), { skills: undefined });
});

test("the list is read only once the plugins are loaded", async () => {
  let checks = 0;
  answers["/api/plugin"] = () => (++checks < 4 ? { body: { data: [] } } : loadedPlugins);
  await askModels(fixture("models/opencode.json").data);
  assert.deepEqual(requests.map(({ path }) => path), [...Array.from({ length: 4 }, () => "/api/plugin"), "/api/model"]);
});

test("the list is read after five seconds even if no plugins load", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: 0 });
  let checks = 0;
  answers["/api/plugin"] = () => {
    context.mock.timers.setTime(++checks * 1_000);
    return { body: { data: [] } };
  };
  assert.deepEqual(await askSkills([{ id: "plain" }]), { skills: [{ name: "plain", invocation: "/plain " }] });
  assert.equal(checks, 5);
});

test("a refused request, an answer that is not JSON and a server that is gone are failures", async () => {
  answers["/api/model"] = () => ({ status: 500, body: {} });
  await assert.rejects(ask(modelsQuery()), /\/api\/model with HTTP 500/);
  answers["/api/model"] = () => ({ body: "<html>" });
  await assert.rejects(ask(modelsQuery()));
  answers["/api/plugin"] = () => ({ status: 401, body: {} });
  await assert.rejects(ask(modelsQuery()), /\/api\/plugin with HTTP 401/);
  await assert.rejects(async () => modelsQuery().read('{"url":"http://127.0.0.1:1"}'));
});
