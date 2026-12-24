import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { openCodeAdapter } from "./opencode-adapter.ts";

const profile: Profile = { id: "opencode", label: "OpenCode", agent: "opencode", binaryPath: "/bin/opencode" };
const sessionId = "ses_000000000001";
const fixedArgs = ["run", "--format", "json", "--auto", "--standalone"];
const followUpArgs = [...fixedArgs, "--session", sessionId];

test("a first turn runs the profile's binary with a private server and the prompt as its input", () => {
  assert.deepEqual(openCodeAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/opencode",
    args: fixedArgs,
    env: {},
    input: "hello there",
  });
});

test("a follow-up turn resumes the session with the same fixed options", () => {
  const { args, input } = openCodeAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual([args, input], [followUpArgs, "and now?"]);
});

test("every prompt is passed on unchanged and never as an argument", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "-", "/help", "run", "two\n--lines \"é\" $HOME"]) {
    const first = openCodeAdapter.buildCommand({ profile, prompt });
    const followUp = openCodeAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual([first.args, first.input], [fixedArgs, prompt]);
    assert.deepEqual([followUp.args, followUp.input], [followUpArgs, prompt]);
  }
});

test("images are passed as files, also on a follow-up and with a comma in the path", () => {
  const images = ["/images/a, b.png", "/images/c.jpg"].map((path) => ({ path, mediaType: "image/png" }));
  const imageArgs = ["--file", "/images/a, b.png", "--file", "/images/c.jpg"];
  const first = openCodeAdapter.buildCommand({ profile, prompt: "look", images });
  const followUp = openCodeAdapter.buildCommand({ profile, prompt: "look", images, sessionId });
  assert.deepEqual([first.args, first.input], [[...fixedArgs, ...imageArgs], "look"]);
  assert.deepEqual([followUp.args, followUp.input], [[...followUpArgs, ...imageArgs], "look"]);
});

test("a session id that could be read as an option, or is empty, is refused", () => {
  for (const invalidId of ["--continue", "-c", ""]) {
    assert.throws(() => openCodeAdapter.buildCommand({ profile, prompt: "hi", sessionId: invalidId }), {
      message: `Cannot resume OpenCode: invalid session id "${invalidId}"`,
    });
  }
});

test("extra args come last and are passed on unchanged", () => {
  const extraArgs = ["--model", "some/model", "--agent"];
  const work: Profile = { ...profile, extraArgs };
  const first = openCodeAdapter.buildCommand({ profile: work, prompt: "hi" });
  const followUp = openCodeAdapter.buildCommand({ profile: work, prompt: "hi", sessionId });
  assert.deepEqual(first.args, [...fixedArgs, ...extraArgs]);
  assert.deepEqual(followUp.args, [...followUpArgs, ...extraArgs]);
});

test("env comes from the profile, which is left unchanged", () => {
  const work: Profile = { ...profile, env: { SOME_SETTING: "/work" }, extraArgs: ["--model", "some/model"] };
  const before = structuredClone(work);
  const { args, env } = openCodeAdapter.buildCommand({ profile: work, prompt: "hi" });
  assert.deepEqual(env, { SOME_SETTING: "/work" });
  args.push("changed");
  Object.assign(env, { CHANGED: "yes" });
  assert.deepEqual(work, before);
});

test("a profile without a binary path runs opencode from PATH", () => {
  const { binaryPath, ...withoutBinary } = profile;
  assert.equal(openCodeAdapter.buildCommand({ profile: withoutBinary, prompt: "hi" }).command, "opencode");
});

test("what OpenCode does not offer is left out of the adapter", () => {
  const { createLoginQuery, createLimitsQuery, configFolderVariable, leadingCommand, isSessionNotFound } = openCodeAdapter;
  const missing = [createLoginQuery, createLimitsQuery, configFolderVariable, leadingCommand, isSessionNotFound];
  assert.deepEqual(missing, missing.map(() => undefined));
});
