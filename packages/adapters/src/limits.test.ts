import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getAdapter } from "./index.ts";

const hourlyReset = Date.UTC(2026, 0, 1);
const weekly = { usedPercent: 50, resetsAt: Date.UTC(2026, 0, 7) };

function fixture(agent: string) {
  return readFileSync(join(import.meta.dirname, "../fixtures/limits", agent + ".json"), "utf8");
}

function queryFor(agent: string) {
  const profile = {
    id: "secondary", label: "Secondary", agent, binaryPath: "/bin/example",
    env: { URAKLE_TEST_PROFILE: "secondary" }, extraArgs: ["--model", "example"],
  };
  const query = getAdapter(agent)?.createLimitsQuery?.(profile);
  assert.ok(query);
  assert.equal(query.command, profile.binaryPath);
  assert.deepEqual(query.env, profile.env);
  assert.ok(!query.args.includes("--model"));
  assert.equal(query.read("invalid"), undefined);
  assert.equal(query.read("{}"), undefined);
  return query;
}

test("Claude asks for plan limits without a user message or transcript scan and receives percentages", () => {
  const query = queryFor("claude");
  assert.ok(query.args.includes("--safe-mode"));
  assert.ok(query.args.includes("--no-session-persistence"));
  assert.deepEqual(JSON.parse(query.initialInput!), {
    type: "control_request", request_id: "limits", request: { subtype: "get_usage", skip_behaviors: true },
  });
  assert.equal(query.read(fixture("claude").replace('"limits"', '"other"')), undefined);
  assert.deepEqual(query.read(fixture("claude")), {
    limits: { hourly: { hours: 5, usedPercent: 1, resetsAt: hourlyReset }, weekly },
  });
});

test("Claude skips malformed or missing windows independently", () => {
  const query = queryFor("claude");
  const input = JSON.parse(fixture("claude"));
  const body = input.response.response;
  body.rate_limits.five_hour.utilization = 101;
  assert.deepEqual(query.read(JSON.stringify(input)), { limits: { weekly } });
  body.rate_limits_available = false;
  assert.deepEqual(query.read(JSON.stringify(input)), { limits: {} });
});

test("Codex waits for initialization and reads only account limits", () => {
  const query = queryFor("codex");
  assert.deepEqual(query.args, ["app-server", "--listen", "stdio://"]);
  assert.equal(JSON.parse(query.initialInput!).method, "initialize");
  assert.equal(query.read(fixture("codex")), undefined);
  const ready = '{"id":1,"result":{}}';
  const reply = query.read(ready);
  assert.ok(reply && "input" in reply);
  assert.deepEqual(reply.input.split("\n").map((line) => JSON.parse(line)), [
    { method: "initialized" }, { method: "account/rateLimits/read", id: 2 },
  ]);
  assert.equal(query.read(ready), undefined);
  assert.deepEqual(query.read(fixture("codex")), {
    limits: { hourly: { hours: 5, usedPercent: 0, resetsAt: hourlyReset }, weekly },
  });
});

test("Codex identifies windows by duration, ignoring invalid values and unrelated periods", () => {
  const query = queryFor("codex");
  query.read('{"id":1,"result":{}}');
  const rateLimitsByLimitId = {
    first: { primary: { windowDurationMins: 10080, usedPercent: 100 }, secondary: { windowDurationMins: 60, usedPercent: 25 } },
    second: { primary: { windowDurationMins: 15, usedPercent: 10 }, secondary: { windowDurationMins: 1440, usedPercent: 30 } },
    broken: { primary: { windowDurationMins: 300, usedPercent: -1 } },
  };
  assert.deepEqual(query.read(JSON.stringify({ id: 2, result: { rateLimitsByLimitId } })), {
    limits: { groups: [
      { name: "first", hourly: { hours: 1, usedPercent: 25 }, weekly: { usedPercent: 100 } },
      { name: "second", hourly: { hours: 0.25, usedPercent: 10 } },
    ] },
  });
});

test("agy uses the usage subcommand and converts remaining fractions separately for each model group", () => {
  const query = queryFor("agy");
  assert.deepEqual(query.args, ["usage", "--json"]);
  assert.equal(query.initialInput, undefined);
  assert.deepEqual(query.read(fixture("agy")), {
    limits: { groups: [
      { name: "Gemini Models", hourly: { hours: 5, usedPercent: 25, resetsAt: hourlyReset }, weekly },
      { name: "Claude and GPT models", hourly: { hours: 5, usedPercent: 0 }, weekly: { usedPercent: 0 } },
    ] },
  });
});

test("agy rejects invalid fractions and reset dates without inventing zero usage", () => {
  const query = queryFor("agy");
  const input = JSON.parse(fixture("agy"));
  const groups = input.command.data.groups;
  groups.length = 1;
  groups[0].buckets[0].remaining_fraction = 2;
  groups[0].buckets[1].reset_time = "invalid";
  assert.deepEqual(query.read(JSON.stringify(input)), { limits: { groups: [] } });
  input.status = "ERROR";
  assert.equal(query.read(JSON.stringify(input)), undefined);
});
