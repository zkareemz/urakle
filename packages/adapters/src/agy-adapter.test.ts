import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { agyAdapter } from "./agy-adapter.ts";

const profile: Profile = { id: "agy", label: "agy", agent: "agy", binaryPath: "/bin/agy" };
const sessionId = "00000000-0000-4000-8000-000000000001";
const fixedArgs = ["--output-format", "stream-json", "--dangerously-skip-permissions"];
const followUpArgs = [...fixedArgs, "--conversation", sessionId];

test("declares resume, live tokens and skip-permissions", () => {
  assert.deepEqual(agyAdapter.capabilities, { resume: true, liveTokens: true, skipPermissions: true });
});

test("a first turn runs the profile's binary with the prompt as the value of -p", () => {
  assert.deepEqual(agyAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/agy",
    args: [...fixedArgs, "-p", "hello there"],
    env: {},
  });
});

test("a follow-up turn resumes the conversation with the same fixed options", () => {
  const { args } = agyAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual(args, [...followUpArgs, "-p", "and now?"]);
});

test("a prompt that looks like an option gets a leading space, because agy refuses it otherwise", () => {
  for (const prompt of ["--version", "--help", "-c", "--model=some-model please", "--"]) {
    const first = agyAdapter.buildCommand({ profile, prompt });
    const followUp = agyAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual(first.args, [...fixedArgs, "-p", ` ${prompt}`]);
    assert.deepEqual(followUp.args, [...followUpArgs, "-p", ` ${prompt}`]);
  }
});

test("other prompts, slash commands included, are passed on unchanged", () => {
  for (const prompt of ["- reply with the single word ok", "-", "/help", "/some-skill do it", "!ls", "help", "two\n--lines"]) {
    assert.deepEqual(agyAdapter.buildCommand({ profile, prompt }).args, [...fixedArgs, "-p", prompt]);
    assert.deepEqual(agyAdapter.buildCommand({ profile, prompt, sessionId }).args, [...followUpArgs, "-p", prompt]);
  }
});

test("a session id that could be read as an option, or is empty, is refused", () => {
  for (const invalidId of ["--continue", "-c", ""]) {
    assert.throws(() => agyAdapter.buildCommand({ profile, prompt: "hi", sessionId: invalidId }), {
      message: `Cannot resume agy: invalid session id "${invalidId}"`,
    });
  }
});

test("extra args come last, so they cannot take the place of our own", () => {
  const work: Profile = { ...profile, extraArgs: ["--model", "some-model", "--add-dir"] };
  const first = agyAdapter.buildCommand({ profile: work, prompt: "hi" });
  const followUp = agyAdapter.buildCommand({ profile: work, prompt: "hi", sessionId });
  assert.deepEqual(first.args, [...fixedArgs, "-p", "hi", "--model", "some-model", "--add-dir"]);
  assert.deepEqual(followUp.args, [...followUpArgs, "-p", "hi", "--model", "some-model", "--add-dir"]);
});

test("env comes from the profile, which is left unchanged", () => {
  const work: Profile = { ...profile, env: { SOME_SETTING: "/work" }, extraArgs: ["--model", "some-model"] };
  const before = structuredClone(work);
  const { args, env } = agyAdapter.buildCommand({ profile: work, prompt: "hi" });
  assert.deepEqual(env, { SOME_SETTING: "/work" });
  args.push("changed");
  Object.assign(env, { CHANGED: "yes" });
  assert.deepEqual(work, before);
});

test("a profile without a binary path runs agy from PATH", () => {
  const { binaryPath, ...withoutBinary } = profile;
  assert.equal(agyAdapter.buildCommand({ profile: withoutBinary, prompt: "hi" }).command, "agy");
});

test("recognizes that a session no longer exists, but only the one that was asked for", () => {
  const message = (id: string) => `conversation "${id}" not found`;
  assert.equal(agyAdapter.isSessionNotFound?.(message("session-1"), "session-1"), true);
  assert.equal(agyAdapter.isSessionNotFound?.(message("session-2"), "session-1"), false);
  assert.equal(agyAdapter.isSessionNotFound?.("Connection lost", "session-1"), false);
});
