import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { ProfileQuery } from "@urakle/adapters";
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

test("a check that is cut off because urakle stops has no outcome", async () => {
  const pending = runProfileQuery(queryOf("setInterval(() => {}, 1000)"), { protectedFolders: [] });
  await stopAll();
  assert.equal(await pending, undefined);
});
