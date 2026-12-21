import assert from "node:assert/strict";
import { test } from "node:test";
import type { Profile } from "@urakle/protocol";
import { claudeAdapter } from "./claude-adapter.ts";

const profile: Profile = { id: "claude", label: "Claude Code", agent: "claude", binaryPath: "/bin/claude" };
const sessionId = "00000000-0000-4000-8000-000000000001";
const fixedArgs = [
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--dangerously-skip-permissions",
];

test("declares resume, live tokens and skip-permissions", () => {
  assert.deepEqual(claudeAdapter.capabilities, { resume: true, liveTokens: true, skipPermissions: true });
});

test("a first turn runs the profile's binary with the prompt last", () => {
  assert.deepEqual(claudeAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/claude",
    args: [...fixedArgs, "--", "hello there"],
    env: {},
  });
});

test("a follow-up turn resumes the session", () => {
  const { args } = claudeAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual(args, [...fixedArgs, "--resume", sessionId, "--", "and now?"]);
});

test("a prompt that looks like an option stays the prompt, on first and follow-up turns", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "-"]) {
    const first = claudeAdapter.buildCommand({ profile, prompt });
    const followUp = claudeAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual(first.args, [...fixedArgs, "--", prompt]);
    assert.deepEqual(followUp.args, [...fixedArgs, "--resume", sessionId, "--", prompt]);
  }
});

test("a session id that could be read as an option, or is empty, is refused", () => {
  for (const invalidId of ["--version", "-c", ""]) {
    assert.throws(() => claudeAdapter.buildCommand({ profile, prompt: "hi", sessionId: invalidId }), {
      message: `Cannot resume Claude Code: invalid session id "${invalidId}"`,
    });
  }
});

test("extra args and env come from the profile, which is left unchanged", () => {
  const extraArgs = ["--model", "some-model"];
  const work: Profile = { ...profile, env: { CLAUDE_CONFIG_DIR: "/work", EMPTY: "" }, extraArgs };
  const before = structuredClone(work);
  const { args, env } = claudeAdapter.buildCommand({ profile: work, prompt: "hi", sessionId });
  assert.deepEqual(args, [...fixedArgs, "--resume", sessionId, "--model", "some-model", "--", "hi"]);
  assert.deepEqual(env, { CLAUDE_CONFIG_DIR: "/work", EMPTY: "" });

  args.push("changed");
  Object.assign(env, { CHANGED: "yes" });
  assert.deepEqual(work, before);
  assert.deepEqual(claudeAdapter.buildCommand({ profile, prompt: "hi" }).args, [...fixedArgs, "--", "hi"]);
});

test("a profile without a binary path runs claude from PATH", () => {
  const { binaryPath, ...withoutBinary } = profile;
  assert.equal(claudeAdapter.buildCommand({ profile: withoutBinary, prompt: "hi" }).command, "claude");
});

test("recognizes that a session no longer exists, but only the one that was asked for", () => {
  const message = (id: string) => `No conversation found with session ID: ${id}`;
  assert.equal(claudeAdapter.isSessionNotFound?.(message("session-1"), "session-1"), true);
  assert.equal(claudeAdapter.isSessionNotFound?.(message("session-2"), "session-1"), false);
  assert.equal(claudeAdapter.isSessionNotFound?.("Connection lost", "session-1"), false);
});
