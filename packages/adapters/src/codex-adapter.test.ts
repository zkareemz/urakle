import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { codexAdapter } from "./codex-adapter.ts";

const profile: Profile = { id: "codex", label: "Codex", agent: "codex", binaryPath: "/bin/codex" };
const sessionId = "00000000-0000-4000-8000-000000000001";
const skipChecksArgs = ["--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"];
const firstTurnArgs = ["--json", ...skipChecksArgs];
const followUpArgs = ["--json", "resume", ...skipChecksArgs, sessionId];

test("declares resume and skip-permissions, but no live tokens", () => {
  assert.deepEqual(codexAdapter.capabilities, { resume: true, liveTokens: false, skipPermissions: true });
});

test("only the line about stdin never explains a failure", () => {
  const stderr = [
    "Reading additional input from stdin. Close stdin to start the turn.",
    "Error: thread/resume: thread/resume failed: no rollout found for thread id x (code -32600)",
    "No prompt provided via stdin.",
  ];
  const isIrrelevant = (line: string) => codexAdapter.irrelevantStderrLines?.some((pattern) => pattern.test(line));
  assert.deepEqual(stderr.map(isIrrelevant), [true, false, false]);
});

test("a first turn runs the profile's binary with the prompt last", () => {
  assert.deepEqual(codexAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/codex",
    args: ["exec", ...firstTurnArgs, "--", "hello there"],
    env: {},
  });
});

test("a follow-up turn resumes the session with the same fixed options", () => {
  const { args } = codexAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual(args, ["exec", ...followUpArgs, "--", "and now?"]);
});

test("a prompt that looks like an option stays the prompt, on first and follow-up turns", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "resume"]) {
    const first = codexAdapter.buildCommand({ profile, prompt });
    const followUp = codexAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual(first.args, ["exec", ...firstTurnArgs, "--", prompt]);
    assert.deepEqual(followUp.args, ["exec", ...followUpArgs, "--", prompt]);
  }
});

test("a prompt of only a dash gets a leading space, so Codex does not read stdin instead", () => {
  assert.equal(codexAdapter.buildCommand({ profile, prompt: "-" }).args.at(-1), " -");
  assert.equal(codexAdapter.buildCommand({ profile, prompt: "-", sessionId }).args.at(-1), " -");
});

test("a session id that could be read as an option, or is empty, is refused", () => {
  for (const invalidId of ["--last", "-c", ""]) {
    assert.throws(() => codexAdapter.buildCommand({ profile, prompt: "hi", sessionId: invalidId }), {
      message: `Cannot resume Codex: invalid session id "${invalidId}"`,
    });
  }
});

test("extra args come before resume, which accepts fewer options than exec, and a flag keeps them apart", () => {
  const extraArgs = ["--add-dir", "/shared", "--image", "a.png"];
  const work: Profile = { ...profile, extraArgs };
  const first = codexAdapter.buildCommand({ profile: work, prompt: "hi" });
  const followUp = codexAdapter.buildCommand({ profile: work, prompt: "hi", sessionId });
  assert.deepEqual(first.args, ["exec", ...extraArgs, ...firstTurnArgs, "--", "hi"]);
  assert.deepEqual(followUp.args, ["exec", ...extraArgs, ...followUpArgs, "--", "hi"]);
});

test("env comes from the profile, which is left unchanged", () => {
  const work: Profile = { ...profile, env: { CODEX_HOME: "/work" }, extraArgs: ["--model", "some-model"] };
  const before = structuredClone(work);
  const { args, env } = codexAdapter.buildCommand({ profile: work, prompt: "hi" });
  assert.deepEqual(env, { CODEX_HOME: "/work" });
  args.push("changed");
  Object.assign(env, { CHANGED: "yes" });
  assert.deepEqual(work, before);
});

test("a profile without a binary path runs codex from PATH", () => {
  const { binaryPath, ...withoutBinary } = profile;
  assert.equal(codexAdapter.buildCommand({ profile: withoutBinary, prompt: "hi" }).command, "codex");
});

test("recognizes that a session no longer exists, but only the one that was asked for", () => {
  const message = (id: string) => `Error: thread/resume: thread/resume failed: no rollout found for thread id ${id} (code -32600)`;
  assert.equal(codexAdapter.isSessionNotFound?.(message("session-1"), "session-1"), true);
  assert.equal(codexAdapter.isSessionNotFound?.(message("session-2"), "session-1"), false);
  assert.equal(codexAdapter.isSessionNotFound?.("Connection lost", "session-1"), false);
});
