import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { getAdapter, type ProfileQuery } from "@urakle/adapters";
import { stopAll } from "@urakle/runner";
import { runProfileQuery } from "./profile-query.ts";

type Line = { line: string };

let folder: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-query-test-")));
});

afterEach(async () => {
  await stopAll();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function queryOf(code: string, env: Record<string, string> = {}): ProfileQuery<Line> {
  return {
    command: process.execPath,
    args: ["-e", code],
    env,
    read: (line) => {
      if (line === "malformed") throw new Error("cannot read this");
      return line === "noise" ? undefined : { line };
    },
  };
}

test("an answer counts only if the program also ends well", async () => {
  assert.deepEqual(await runProfileQuery(queryOf("console.log('noise'); console.log('ok')"), { protectedFolders: [] }), { result: { line: "ok" } });
  const failed = await runProfileQuery(queryOf("console.log('ok'); process.exitCode = 3"), { protectedFolders: [] });
  assert.deepEqual(failed, { problem: { reason: "it ended with exit code 3", detail: undefined } });
});

test("an answer that is missing or malformed is named as unreadable", async () => {
  for (const code of ["", "console.log('noise')", "console.log('malformed'); setInterval(() => {}, 1000)"]) {
    const outcome = await runProfileQuery(queryOf(code), { protectedFolders: [] });
    assert.equal(outcome?.problem?.reason, "its answer could not be read", code);
  }
});

test("what the program wrote to stderr is one short line without secrets or terminal codes", async () => {
  const secret = "example-secret-value";
  const code = `console.error("\\u001b[31mRefused\\u001b[0m\\n  key " + process.env.SAMPLE_API_KEY); process.exitCode = 1;`;
  const outcome = await runProfileQuery(queryOf(code, { SAMPLE_API_KEY: secret }), { protectedFolders: [] });
  assert.deepEqual(outcome, { problem: { reason: "it ended with exit code 1", detail: "Refused key [hidden]" } });
  const long = await runProfileQuery(queryOf("console.error('x'.repeat(5000)); process.exitCode = 1"), { protectedFolders: [] });
  assert.equal(long?.problem?.detail?.length, 201);
});

test("a program that does not answer in time or cannot start is named as such", async () => {
  const slow = await runProfileQuery(queryOf("setInterval(() => {}, 1000)"), { protectedFolders: [], timeoutMs: 500 });
  assert.equal(slow?.problem?.reason, "it did not finish within 0.5 seconds");
  const missing = { ...queryOf(""), command: join(folder, "nothing") };
  assert.deepEqual(await runProfileQuery(missing, { protectedFolders: [] }), {
    problem: { reason: "Command not found: nothing", detail: undefined },
  });
});

const waitForInputToEnd = "console.log('first'); console.log('second'); process.stdin.resume()";

function laterQueryOf(read: ProfileQuery<Line>["read"], code = waitForInputToEnd): ProfileQuery<Line> {
  return { ...queryOf(code), initialInput: "", read };
}

test("an answer that takes time is waited for, and the first one ends the program's input", async () => {
  const code = `${waitForInputToEnd}.on('end', () => setTimeout(() => {}, 500))`;
  const delays: Record<string, number> = { first: 100, second: 10 };
  const query = laterQueryOf(async (line) => {
    await delay(delays[line]);
    return { line };
  }, code);
  assert.deepEqual(await runProfileQuery(query, { protectedFolders: [] }), { result: { line: "second" } });
});

test("a later answer also counts only if the program ends well", async () => {
  const code = "console.log('ok'); process.stdin.resume().on('end', () => process.exit(3))";
  const query = laterQueryOf(async (line) => ({ line }), code);
  assert.equal((await runProfileQuery(query, { protectedFolders: [] }))?.problem?.reason, "it ended with exit code 3");
});

test("an answer that fails is unreadable, unless another one came first", async () => {
  const failing = laterQueryOf(() => Promise.reject(new Error("cannot read this")));
  assert.equal((await runProfileQuery(failing, { protectedFolders: [] }))?.problem?.reason, "its answer could not be read");
  const failingLater = laterQueryOf(async (line) => {
    if (line === "first") return { line };
    await delay(10);
    throw new Error("cannot read this");
  });
  assert.deepEqual(await runProfileQuery(failingLater, { protectedFolders: [] }), { result: { line: "first" } });
});

test("an answer that never comes ends with the time limit, and its late failure is harmless", async () => {
  let fail = (_reason: Error) => {};
  const answer = new Promise<Line>((_resolve, reject) => (fail = reject));
  const outcome = await runProfileQuery(laterQueryOf(() => answer), { protectedFolders: [], timeoutMs: 500 });
  assert.equal(outcome?.problem?.reason, "it did not finish within 0.5 seconds");
  fail(new Error("the program is gone"));
  await delay(10);
});

test("models are read from a program that serves them over HTTP until its input ends", async () => {
  const code = `
    const { OPENCODE_PASSWORD: password } = process.env;
    const authorization = "Basic " + Buffer.from("opencode:" + password).toString("base64");
    const lists = {
      "/api/plugin": [{ id: "example-plugin" }],
      "/api/model": [{ id: "example-model", providerID: "example-provider", name: "Example Model" }],
    };
    const server = require("node:http").createServer(({ url, headers }, response) => {
      const data = headers.authorization === authorization ? lists[url] : undefined;
      response.writeHead(data ? 200 : 401).end(JSON.stringify({ data }));
    });
    server.listen(0, "127.0.0.1", () => console.log(JSON.stringify({ url: "http://127.0.0.1:" + server.address().port })));
    process.stdin.resume().on("end", () => process.exit(0));
  `;
  const query = getAdapter("opencode")?.createModelsQuery?.({ id: "example", label: "Example", agent: "opencode", env: {}, extraArgs: [] });
  assert.ok(query);
  const outcome = await runProfileQuery({ ...query, command: process.execPath, args: ["-e", code] }, { protectedFolders: [] });
  assert.deepEqual(outcome, { result: { models: [{ id: "example-provider/example-model", label: "Example Model" }] } });
});

test("a check that is cut off because urakle stops has no outcome", async () => {
  const pending = runProfileQuery(queryOf("setInterval(() => {}, 1000)"), { protectedFolders: [] });
  await stopAll();
  assert.equal(await pending, undefined);
});

test("a check that is cut off while its answer is read has no outcome, also when that reading then fails", async () => {
  let reportStart = () => {};
  const started = new Promise<void>((resolve) => (reportStart = resolve));
  let fail = (_reason: Error) => {};
  const query = laterQueryOf(() => {
    reportStart();
    return new Promise((_resolve, reject) => (fail = reject));
  });
  const pending = runProfileQuery(query, { protectedFolders: [] });
  await started;
  const stopped = stopAll();
  fail(new Error("the program is gone"));
  await stopped;
  assert.equal(await pending, undefined);
});
