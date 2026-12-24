import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { JsonValue } from "@urakle/protocol";
import type { AgentOutput } from "./adapter.ts";
import { createOpenCodeParser } from "./opencode-parser.ts";

const fixtureFolder = join(import.meta.dirname, "../fixtures/opencode");

function placeholder(kind: string, number: number): string {
  return `${kind}_${String(number).padStart(12, "0")}`;
}

function session(number: number): AgentOutput {
  return { type: "session", sessionId: placeholder("ses", number) };
}

function text(value: string): AgentOutput {
  return { type: "text", text: value };
}

function error(message: string): AgentOutput {
  return { type: "error", message };
}

function status(message: string): AgentOutput {
  return { type: "status", message };
}

function call(callId: string, name: string, input: JsonValue): AgentOutput {
  return { type: "tool-call", callId, name, input };
}

function result(callId: string, output: string, isError = false): AgentOutput {
  return { type: "tool-result", callId, output, isError };
}

function tool(number: number, name: string, input: JsonValue, output: string, isError = false): AgentOutput[] {
  const callId = placeholder("prt", number);
  return [call(callId, name, input), result(callId, output, isError)];
}

const greenTriangle =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAsUlEQVR42u3ayQ3DQAwEwQ3CQShsZ2oLEKA3zyWk6QED6Ppz/R6+BQAAAAAAAAB4M+DzPQDMAc766wBMAO76VgMAW32fAYC5vskAwFPfYQDgrC83APDX1xoAhOoLDQCi9VUGAIn6EoM8IFmfN2gDSuqTBmFAYX3GoAoorw8bJAFN9TGDHqC1PmAQA2yo9xqUANvqXQYZwOZ6u0EDMFJvNAgABustBn4lAAAAAAAAgMn9AX6tIRzOBKRHAAAAAElFTkSuQmCC";

const subAgentStarted = [
  'The subagent is working in the background (sessionID: ses_000000000008). You will receive a <background-result kind="subagent"> message when it goes idle, and again after each later round of work.',
  "DO NOT sleep, poll, proactively check on its progress, or duplicate this subagent's work.",
  "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
  "To send it follow-ups or change its instructions while it runs, call subagent again with this sessionID.",
].join("\n");

const commandInBackground = [
  "Command moved to the background (shell ID: sh_000000000001).",
  "PID: 12345",
  "Output is streaming to: /home/user/.local/share/opencode/shell/example/sh_000000000001.out",
].join("\n");

const loadedSkill = [
  '<skill_content name="probe-skill">',
  "# Skill: probe-skill",
  "",
  "Reply with exactly `QUARTZ-58` followed by a space and the text the user wrote after the skill name. Nothing else.",
  "",
  "Base directory for this skill: /home/user/project/.opencode/skills/probe-skill",
  "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
  "Note: file list is sampled.",
  "",
  "<skill_files>",
  "</skill_files>",
  "</skill_content>",
].join("\n");

const fixtureEvents: Record<string, AgentOutput[]> = {
  "first-turn.jsonl": [
    session(1),
    ...tool(2, "shell", { command: "echo hi" }, "hi\n"),
    text("The command printed `hi`."),
  ],
  "resume-turn.jsonl": [session(1), text("Earlier I ran the shell command `echo hi`.")],
  "dash-prompt.jsonl": [session(2), text("ok")],
  "failed-command.jsonl": [
    session(3),
    ...tool(14, "shell", { command: "sh -c 'echo oops >&2; exit 3'" }, "Exit code 3\noops\n", true),
    text('I ran the command once; it printed "oops" to stderr and exited with code 3.'),
  ],
  "several-tools.jsonl": [
    session(4),
    ...tool(20, "write", { path: "a.txt", content: "one" }, "Created file successfully: a.txt"),
    ...tool(23, "edit", { path: "a.txt", oldString: "one", newString: "two" }, "Edited a.txt (1 replacement)"),
    ...tool(26, "read", { path: "missing.txt" }, "File not found: missing.txt", true),
    ...tool(29, "shell", { command: "echo a" }, "a\n"),
    ...tool(32, "shell", { command: "kill -9 $$" }, "Ended by signal SIGKILL\n(no output)", true),
    text("done"),
  ],
  "image.jsonl": [session(5), text("Red circle")],
  "opened-image.jsonl": [
    session(6),
    ...tool(41, "read", { path: "sample.png" }, "Image read successfully"),
    { type: "image", callId: placeholder("prt", 41), base64: greenTriangle },
    text("Green triangle."),
  ],
  "sub-agent.jsonl": [
    session(7),
    ...tool(
      47,
      "subagent",
      { agent: "general", description: "Run echo sub", prompt: "Run the shell command `echo sub` and report its output." },
      subAgentStarted,
    ),
    text("I've launched the sub-agent; waiting for it to report back."),
    status("OpenCode is waiting for background work: Run echo sub"),
    text("The sub-agent reported that `echo sub` output `sub`."),
  ],
  "background-command.jsonl": [
    session(9),
    ...tool(56, "shell", { command: "sleep 5; echo oops; exit 3", background: true }, commandInBackground),
    text("I've started the command in the background."),
    status("OpenCode is waiting for background work: sleep 5; echo oops; exit 3"),
    text('It printed "oops" and exited with code 3.'),
  ],
  "unknown-model.jsonl": [session(10), error("Model unavailable: example-provider/no-such-model")],
  "unknown-session.jsonl": [session(11), text("ok")],
  "stopped-turn.jsonl": [session(12), text("Starting now.")],
  "skill.jsonl": [session(13), ...tool(70, "skill", { id: "probe-skill" }, loadedSkill), text("QUARTZ-58 hello")],
};

function fixtureLines(name: string): string[] {
  return readFileSync(join(fixtureFolder, name), "utf8").trimEnd().split("\n");
}

function pushAndFlush(lines: string[]) {
  const parser = createOpenCodeParser();
  const pushed = lines.flatMap((line) => parser.push(line));
  return { pushed, flushed: parser.flush?.() ?? [] };
}

function parse(lines: string[]): AgentOutput[] {
  const { pushed, flushed } = pushAndFlush(lines);
  return [...pushed, ...flushed];
}

function parseMessages(...messages: unknown[]): AgentOutput[] {
  return parse(messages.map((message) => JSON.stringify(message)));
}

function shell(metadata: unknown, output: unknown = "out\n") {
  const state = { status: "completed", input: { command: "ls" }, output, metadata: { metadata } };
  return { type: "tool_use", part: { partID: "one", type: "tool", tool: "shell", state } };
}

const reply = { type: "text", part: { type: "text", text: "Done." } };
const notUnderstood = error("urakle did not understand any of OpenCode's output. Its output format may have changed.");
const notUnderstoodReply = error("urakle did not understand OpenCode's reply. Its output format may have changed.");

for (const [name, events] of Object.entries(fixtureEvents)) {
  test(`fixture: ${name}`, () => assert.deepEqual(parse(fixtureLines(name)), events));
}

test("every fixture has its expected events", () => {
  assert.deepEqual(readdirSync(fixtureFolder).sort(), Object.keys(fixtureEvents).sort());
});

test("parsers fed in turns do not affect each other", () => {
  const runs = Object.keys(fixtureEvents).map((name) => ({
    name,
    parser: createOpenCodeParser(),
    lines: fixtureLines(name),
    events: [] as AgentOutput[],
  }));
  const longest = Math.max(...runs.map(({ lines }) => lines.length));
  for (let index = 0; index < longest; index++) {
    for (const { parser, lines, events } of runs) events.push(...parser.push(lines[index] ?? ""));
  }
  for (const { name, parser, events } of runs) {
    events.push(...(parser.flush?.() ?? []));
    assert.deepEqual(events, fixtureEvents[name], name);
  }
});

test("a fixture cut off at any point gives the first part of the same events", () => {
  const events = fixtureEvents["failed-command.jsonl"] ?? [];
  const output = fixtureLines("failed-command.jsonl").join("\n");
  for (let length = output.indexOf("\n"); length < output.length; length += 37) {
    const { pushed, flushed } = pushAndFlush(output.slice(0, length).split("\n"));
    assert.deepEqual(pushed, events.slice(0, pushed.length));
    assert.deepEqual(flushed, []);
  }
});

test("the session is given once, by the first line that has a usable id", () => {
  const start = (sessionID: unknown) => ({ type: "step_start", sessionID, part: {} });
  const ids = [undefined, null, 7, "", "--continue", "ses_1", "ses_1", "ses_2"];
  assert.deepEqual(parseMessages(...ids.map(start)), [{ type: "session", sessionId: "ses_1" }]);
  assert.deepEqual(parseMessages({ type: "new_line", sessionID: "ses_1" }, reply), [
    { type: "session", sessionId: "ses_1" },
    text("Done."),
  ]);
});

test("an error before there is a session gives only the error", () => {
  const early = { type: "error", sessionID: "", error: { type: "unknown", message: "You must provide a message" } };
  assert.deepEqual(parseMessages(early), [error("You must provide a message")]);
});

test("an error without a message says there are no details", () => {
  for (const value of [undefined, null, "text", {}, { message: "" }]) {
    assert.deepEqual(parseMessages({ type: "error", error: value }), [
      error("OpenCode ended the turn with an error (no details given)"),
    ]);
  }
});

test("not captured: a retry is a status with its reason and number", () => {
  const retry = { type: "retry", attempt: 2, error: { type: "provider", message: "Overloaded" } };
  assert.deepEqual(parseMessages(retry, reply), [
    status("OpenCode's request failed (Overloaded). Retry 2."),
    text("Done."),
  ]);
  assert.deepEqual(parseMessages({ type: "retry" }), [status("OpenCode's request failed. Retrying.")]);
});

test("waiting for background work is a status, whatever its jobs look like", () => {
  const wait = (jobs: unknown) => parseMessages({ type: "background_wait", jobs });
  const titled = [{ id: "a", kind: "shell", title: "sleep 5" }, null, { title: 7 }, { title: "Check docs" }];
  assert.deepEqual(wait(titled), [status("OpenCode is waiting for background work: sleep 5, Check docs")]);
  for (const jobs of [undefined, null, "text", [], [{}]]) {
    assert.deepEqual(wait(jobs), [status("OpenCode is waiting for background work")]);
  }
});

test("a command counts as failed only by its exit code, its signal or being killed", () => {
  const outcome = (metadata: unknown, output?: unknown) => parseMessages(shell(metadata, output))[1];
  assert.deepEqual(outcome({ exit: 0 }), result("one", "out\n"));
  assert.deepEqual(outcome({ status: "running" }), result("one", "out\n"));
  assert.deepEqual(outcome({ exit: 2 }), result("one", "Exit code 2\nout\n", true));
  assert.deepEqual(outcome({ exit: 2 }, ""), result("one", "Exit code 2", true));
  assert.deepEqual(outcome({ signal: "SIGTERM" }), result("one", "Ended by signal SIGTERM\nout\n", true));
  assert.deepEqual(outcome({ killed: true }), result("one", "The command was killed\nout\n", true));
});

test("the exit code of another tool does not make it a failed command", () => {
  const { part } = shell({ exit: 2 });
  assert.deepEqual(parseMessages({ type: "tool_use", part: { ...part, tool: "sample_lookup" } })[1], result("one", "out\n"));
});

test("only images with their data in a tool's content are shown", () => {
  const image = { type: "file", uri: "data:image/png;base64,AAAA", mime: "image/png" };
  const others = [
    null, "text", { type: "text", text: "a" }, { ...image, type: "image" }, { ...image, uri: "https://example.com/a.png" },
    { ...image, uri: "data:application/pdf;base64,AAAA" }, { ...image, uri: "data:image/png,AAAA" },
    { ...image, uri: "data:image/png;base64," }, { ...image, uri: 7 },
  ];
  const images = (content: unknown) => {
    const state = { status: "completed", input: {}, output: "", metadata: { content } };
    return parseMessages({ type: "tool_use", part: { partID: "one", tool: "sample_image", state } }).slice(2);
  };
  assert.deepEqual(images([...others, image]), [{ type: "image", callId: "one", base64: "AAAA" }]);
  for (const content of [undefined, null, "text", {}]) assert.deepEqual(images(content), []);
});

test("output with only unknown line types or plain text is one error without that output", () => {
  const unknown = JSON.stringify({ type: "new_line", text: "secret" });
  for (const lines of [[unknown], [unknown, unknown], ["secret plain text"], ["[]", "null"], ['{"type":"tex']]) {
    assert.deepEqual(parse(lines), [notUnderstood]);
  }
});

test("the help text that comes with a refused command line is left out without an error", () => {
  const help = [
    "DESCRIPTION", "  Run OpenCode with a message", "",
    "USAGE", "  opencode run [flags] [<message...>]", "",
    "ARGUMENTS", "  message... string    Message to send (optional)", "",
    "FLAGS", "  --auto                    Auto-approve permissions that are not explicitly denied",
  ];
  assert.deepEqual(parse(help), []);
  assert.deepEqual(parse(help.filter((line) => !line.includes("opencode run"))), [notUnderstood]);
});

test("a turn that showed nothing because its reply was not recognized is an error", () => {
  const renamedType = fixtureLines("resume-turn.jsonl").map((line) => line.replace('"type":"text"', '"type":"message"'));
  const renamedField = fixtureLines("resume-turn.jsonl").map((line) => line.replace('"text":', '"body":'));
  for (const lines of [renamedType, renamedField]) assert.deepEqual(parse(lines), [session(1), notUnderstoodReply]);
});

test("a turn that showed something is not an error, whatever else it had", () => {
  const unknown = { type: "new_line" };
  assert.deepEqual(parseMessages(unknown, reply, unknown), [text("Done.")]);
  assert.deepEqual(parseMessages(unknown, shell({ exit: 0 })).map(({ type }) => type), ["tool-call", "tool-result"]);
});

test("a turn with only lines that are left out on purpose is not an error", () => {
  for (const type of ["step_start", "step_finish", "reasoning"]) {
    assert.deepEqual(parseMessages({ type, part: { type, text: "x" } }), []);
  }
  for (const blank of ["", " \n"]) assert.deepEqual(parseMessages({ type: "text", part: { text: blank } }), []);
});

test("a turn the user stopped does not complain about unrecognized output", () => {
  const parser = createOpenCodeParser();
  parser.push(JSON.stringify({ type: "new_line", sessionID: "ses_1" }));
  assert.deepEqual(parser.flush?.({ stoppedByUser: true }), []);
});

test("a turn without output adds nothing", () => {
  assert.deepEqual(parse([]), []);
  assert.deepEqual(parse(["", "  ", "\r"]), []);
});

test("a text or tool line with missing fields or wrong types is not understood", () => {
  const state = { status: "completed" };
  const parts = [
    undefined, null, 7, "text", [], {}, { text: 7 }, { partID: "one", tool: "shell" }, { partID: "one", tool: "", state },
    { partID: "", tool: "shell", state }, { tool: "shell", state },
  ];
  for (const part of parts) {
    for (const type of ["text", "tool_use"]) assert.deepEqual(parseMessages({ type, part }), [notUnderstood]);
  }
});

test("a tool part with wrong field types still gives a call and a result", () => {
  for (const value of [undefined, null, 7, [], {}]) {
    for (const name of ["shell", "read"]) {
      for (const status of ["completed", "error", value]) {
        const state = { status, input: value, output: value, error: value, metadata: { metadata: value, content: value } };
        const events = parseMessages({ type: "tool_use", part: { partID: "one", tool: name, state } });
        assert.deepEqual(events.map(({ type }) => type), ["tool-call", "tool-result"]);
      }
    }
  }
});
