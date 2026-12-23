import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { agyAdapter } from "./agy-adapter.ts";

const profile: Profile = { id: "agy", label: "agy", agent: "agy", binaryPath: "/bin/agy" };
const sessionId = "00000000-0000-4000-8000-000000000001";
const fixedArgs = ["--output-format", "stream-json", "--dangerously-skip-permissions"];
const followUpArgs = [...fixedArgs, "--conversation", sessionId];

test("a first turn runs the profile's binary with the prompt as its input", () => {
  assert.deepEqual(agyAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/agy",
    args: fixedArgs,
    env: {},
    input: "hello there",
  });
});

test("a follow-up turn resumes the conversation with the same fixed options", () => {
  const { args, input } = agyAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual([args, input], [followUpArgs, "and now?"]);
});

test("every prompt is passed on unchanged and never as an argument", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "-", "/help", "resume", "two\n--lines \"é\" $HOME"]) {
    const first = agyAdapter.buildCommand({ profile, prompt });
    const followUp = agyAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual([first.args, first.input], [fixedArgs, prompt]);
    assert.deepEqual([followUp.args, followUp.input], [followUpArgs, prompt]);
  }
});

test("images are named by their paths after the prompt", () => {
  const images = ["/images/a.png", "/images/b.jpg"].map((path) => ({ path, mediaType: "image/png" }));
  const input = "look\n\nImages attached to this message, as files. Open them to see them:\n/images/a.png\n/images/b.jpg";
  const first = agyAdapter.buildCommand({ profile, prompt: "look", images });
  const followUp = agyAdapter.buildCommand({ profile, prompt: "look", images, sessionId });
  assert.deepEqual([first.args, first.input], [fixedArgs, input]);
  assert.deepEqual([followUp.args, followUp.input], [followUpArgs, input]);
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
  assert.deepEqual(first.args, [...fixedArgs, "--model", "some-model", "--add-dir"]);
  assert.deepEqual(followUp.args, [...followUpArgs, "--model", "some-model", "--add-dir"]);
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
