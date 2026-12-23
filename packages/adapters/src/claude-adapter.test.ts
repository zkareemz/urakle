import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("a first turn runs the profile's binary with the prompt as its input", () => {
  assert.deepEqual(claudeAdapter.buildCommand({ profile, prompt: "hello there" }), {
    command: "/bin/claude",
    args: fixedArgs,
    env: {},
    input: "hello there",
  });
});

test("a follow-up turn resumes the session", () => {
  const { args, input } = claudeAdapter.buildCommand({ profile, prompt: "and now?", sessionId });
  assert.deepEqual([args, input], [[...fixedArgs, "--resume", sessionId], "and now?"]);
});

test("every prompt is passed on unchanged and never as an argument", () => {
  for (const prompt of ["- reply with the single word ok", "--version", "--", "-", "/help", "resume", "two\n--lines \"é\" $HOME"]) {
    const first = claudeAdapter.buildCommand({ profile, prompt });
    const followUp = claudeAdapter.buildCommand({ profile, prompt, sessionId });
    assert.deepEqual([first.args, first.input], [fixedArgs, prompt]);
    assert.deepEqual([followUp.args, followUp.input], [[...fixedArgs, "--resume", sessionId], prompt]);
  }
});

test("images go into a JSON message on stdin, before the text, so that a skill at its start still runs", () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-claude-images-"));
  try {
    const path = join(folder, "a.png");
    writeFileSync(path, "image bytes");
    const request = { profile, prompt: "/review this", images: [{ path, mediaType: "image/png" }] };
    const first = claudeAdapter.buildCommand(request);
    const followUp = claudeAdapter.buildCommand({ ...request, sessionId });
    const jsonArgs = [...fixedArgs, "--input-format", "stream-json"];
    assert.deepEqual([first.args, followUp.args], [jsonArgs, [...jsonArgs, "--resume", sessionId]]);
    assert.equal(followUp.input, first.input);
    assert.match(first.input, /^[^\n]+\n$/);
    const data = Buffer.from("image bytes").toString("base64");
    assert.deepEqual(JSON.parse(first.input), {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data } },
          { type: "text", text: "/review this" },
        ],
      },
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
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
  assert.deepEqual(args, [...fixedArgs, "--resume", sessionId, "--model", "some-model"]);
  assert.deepEqual(env, { CLAUDE_CONFIG_DIR: "/work", EMPTY: "" });

  args.push("changed");
  Object.assign(env, { CHANGED: "yes" });
  assert.deepEqual(work, before);
  assert.deepEqual(claudeAdapter.buildCommand({ profile, prompt: "hi" }).args, fixedArgs);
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
