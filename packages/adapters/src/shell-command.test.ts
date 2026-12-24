import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { withoutShellWrapper } from "./codex-shell-command.ts";
import { getAdapter } from "./index.ts";

const fixtures = [
  { agent: "claude", file: "failed-command.jsonl", tool: "Bash" },
  { agent: "codex", file: "failed-command.jsonl", tool: "command_execution" },
  { agent: "agy", file: "background-command.jsonl", tool: "run_command" },
  { agent: "opencode", file: "failed-command.jsonl", tool: "shell" },
];

for (const { agent, file, tool } of fixtures) {
  test(`the ${agent} adapter finds the command only in calls of its shell tool`, () => {
    const adapter = getAdapter(agent);
    assert.ok(adapter?.shellCommand);
    const parser = adapter.createParser();
    const lines = readFileSync(join(import.meta.dirname, "../fixtures", agent, file), "utf8").split("\n");
    const calls = lines.flatMap((line) => parser.push(line)).filter((event) => event.type === "tool-call");
    const call = calls.find(({ name }) => name === tool);
    assert.ok(call);
    assert.match(adapter.shellCommand(call) ?? "", /\S/);
    assert.equal(adapter.shellCommand({ ...call, name: "Write" }), undefined);
    assert.equal(adapter.shellCommand({ name: tool, input: "text" }), undefined);
    assert.equal(adapter.shellCommand({ name: tool }), undefined);
  });
}

test("a command that agy cut is not taken for the whole command", () => {
  const read = (CommandLine: string) => getAdapter("agy")?.shellCommand?.({ name: "run_command", input: { CommandLine } });
  assert.equal(read("ls"), "ls");
  assert.equal(read(`${"x".repeat(512)}…`), undefined);
});

test("the shell that Codex wraps around a command is removed", () => {
  const wrapped = {
    "/bin/zsh -lc 'echo a'": "echo a",
    "/usr/bin/bash -lc ls": "ls",
    [`/bin/zsh -lc "run <<'TASK'\nRun \"'\`sleep 1\` for $HOME\nTASK'`]: "run <<'TASK'\nRun `sleep 1` for $HOME\nTASK",
  };
  for (const [command, script] of Object.entries(wrapped)) assert.equal(withoutShellWrapper(command), script);
});

test("a wrapper that is not exactly the one Codex adds is left alone", () => {
  const commands = [
    "ls", "/bin/zsh", "/bin/zsh -xc 'ls'", "/tmp/bin/zsh -lc 'ls'", "bash -c 'ls'", "/bin/zsh -lc 'ls' x", "/bin/zsh -lc 'ls",
    '/bin/zsh -lc "ls $X"', '/bin/zsh -lc "`ls`"', "/bin/zsh -lc 'ls'; rm x", "/bin/zsh -lc a\u202fb", '/bin/zsh -lc "a\\"b"',
  ];
  for (const command of commands) assert.equal(withoutShellWrapper(command), command);
});
