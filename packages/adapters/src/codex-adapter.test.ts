import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { codexAdapter } from "./codex-adapter.ts";

const profile: Profile = { id: "codex", label: "Codex", agent: "codex", binaryPath: "/bin/codex" };
const sessionId = "00000000-0000-4000-8000-000000000001";
const skipChecksArgs = ["--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"];
const firstTurnArgs = ["--json", ...skipChecksArgs, "-"];
const followUpArgs = ["--json", "resume", ...skipChecksArgs, sessionId, "-"];

test("a first turn runs the profile's binary, which reads the prompt from its input", () => {
  assert.deepEqual(codexAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/codex",
    args: ["exec", ...firstTurnArgs],
    env: {},
    input: "hello there",
  });
});

test("a follow-up turn resumes the session with the same fixed options", () => {
  const { args, input } = codexAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual([args, input], [["exec", ...followUpArgs], "and now?"]);
});

test("every prompt is passed on unchanged and never as an argument", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "-", "/help", "resume", "two\n--lines \"é\" $HOME"]) {
    const first = codexAdapter.buildCommand({ profile, prompt });
    const followUp = codexAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual([first.args, first.input], [["exec", ...firstTurnArgs], prompt]);
    assert.deepEqual([followUp.args, followUp.input], [["exec", ...followUpArgs], prompt]);
  }
});

test("images are passed as files, with one of our own flags after them, also on a follow-up", () => {
  const images = ["/images/a b.png", "/images/c.jpg"].map((path) => ({ path, mediaType: "image/png" }));
  const imageArgs = ["--image", "/images/a b.png", "--image", "/images/c.jpg"];
  const first = codexAdapter.buildCommand({ profile, prompt: "look", images });
  const followUp = codexAdapter.buildCommand({ profile, prompt: "look", images, sessionId });
  assert.deepEqual(first.args, ["exec", "--json", ...imageArgs, ...skipChecksArgs, "-"]);
  assert.deepEqual(followUp.args, ["exec", "--json", "resume", ...imageArgs, ...skipChecksArgs, sessionId, "-"]);
  assert.deepEqual([first.input, followUp.input], ["look", "look"]);
});

test("an image path with a comma is refused, because Codex would read it as two files", () => {
  const images = [{ path: "/Doe, Jo/a.png", mediaType: "image/png" }];
  assert.throws(() => codexAdapter.buildCommand({ profile, prompt: "look", images }), /contains a comma: \/Doe, Jo\/a\.png/);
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
  assert.deepEqual(first.args, ["exec", ...extraArgs, ...firstTurnArgs]);
  assert.deepEqual(followUp.args, ["exec", ...extraArgs, ...followUpArgs]);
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
