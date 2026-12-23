import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { JsonValue } from "@urakle/protocol";
import type { AgentOutput } from "./adapter.ts";
import { createCodexParser } from "./codex-parser.ts";

const fixtureFolder = join(import.meta.dirname, "../fixtures/codex");

function session(number: number): AgentOutput {
  return { type: "session", sessionId: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}` };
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

const codexHome = join("/home/user", ".codex");
const blueSquare =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAMElEQVR4nGP4T2PAMGrBqAU0skDE5g55aNSCUQtGLRi1YNSCUQtGlgVUBKMWjAALAFBYZM9675K9AAAAAElFTkSuQmCC";

function generatedImages(number: number): AgentOutput {
  return { type: "image", folder: join(codexHome, "generated_images", `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`) };
}

const failedCommand = "/bin/zsh -c \"sh -c 'echo oops >&2; exit 3'\"";
const changes = [
  { path: "/home/user/project/b.txt", kind: "update" },
  { path: "/home/user/project/c.txt", kind: "delete" },
  { path: "/home/user/project/d.txt", kind: "add" },
];
const mcpError = "tool call error: tool call failed for `sample/lookup`\n\nCaused by:\n    Mcp error: -32000: lookup is down";

const fixtureEvents: Record<string, AgentOutput[]> = {
  "first-turn.jsonl": [
    session(1),
    text("I’ll run `echo hi` now."),
    call("item_2", "command_execution", { command: "/bin/zsh -lc 'echo hi'" }),
    result("item_2", "hi\n"),
    text("The command printed `hi`."),
  ],
  "resume-turn.jsonl": [session(1), text("I ran `echo hi`.")],
  "dash-prompt.jsonl": [session(2), text("ok")],
  "dash-prompt-resume.jsonl": [session(2), text("ok")],
  "image.jsonl": [session(13), text("Red circle.")],
  "generated-image.jsonl": [
    session(14),
    text("I’ll use the imagegen skill once and leave the picture where it’s generated."),
    call("item_2", "command_execution", {
      command: "/bin/zsh -lc 'cat /home/user/.codex/skills/.system/imagegen/SKILL.md'",
    }),
    result("item_2", '---\nname: "imagegen"\n---\n'),
    generatedImages(14),
    text("Here’s your green triangle on a white background."),
    generatedImages(14),
  ],
  "tool-images.jsonl": [
    session(15),
    text("I’ll view `sample.png` first, then call `sample_image`."),
    ...["item_4", "item_6"].flatMap((callId): AgentOutput[] => [
      call(callId, "sample.sample_image", {}),
      result(callId, "Screenshot taken\n[image]"),
      { type: "image", callId, base64: blueSquare },
    ]),
    text("The first image shows a red circle, and the second shows a blue square."),
  ],
  "failed-command.jsonl": [
    session(3),
    text("I’ll run it once."),
    call("item_2", "command_execution", { command: failedCommand }),
    result("item_2", "Exit code 3\noops\n", true),
    text("The command printed `oops` to stderr and exited with code 3."),
  ],
  "failed-turn.jsonl": [
    session(4),
    status("The 'no-such-model' model is not supported when using Codex with a ChatGPT account."),
    error("The 'no-such-model' model is not supported when using Codex with a ChatGPT account."),
  ],
  "file-change.jsonl": [
    session(5),
    text("I’ll apply all three changes in one patch."),
    call("item_2", "file_change", { changes }),
    result("item_2", ""),
    text("done"),
  ],
  "mcp-tools.jsonl": [
    session(6),
    text("I’ll call `lookup` first, then `broken` once."),
    call("item_3", "sample.lookup", { word: "one" }),
    result("item_3", "found one"),
    call("item_4", "sample.broken", { word: "two" }),
    result("item_4", "it broke", true),
    text("done"),
  ],
  "mcp-error.jsonl": [
    session(7),
    text("I’ll call `sample lookup` once and won’t retry."),
    call("item_3", "sample.lookup", {}),
    result("item_3", mcpError, true),
    text("done"),
  ],
  "several-tools.jsonl": [
    session(8),
    text("I’ll check for the plan tool, then search the web and run both commands in parallel."),
    call("item_3", "web_search", { type: "search", query: "example domain iana" }),
    result(
      "item_3",
      "IANA-managed Reserved Domains\nhttps://www.iana.org/domains/reserved\n\nExample Domains\nhttps://www.iana.org/help/example-domains?a=b",
    ),
    call("item_5", "command_execution", { command: "/bin/zsh -lc 'echo a'" }),
    result("item_5", "a\n"),
    call("item_6", "command_execution", { command: "/bin/zsh -lc 'echo b'" }),
    result("item_6", "b\n"),
    text(
      "The plan tool was unavailable, but I created a two-step checklist, found [IANA](https://www.iana.org/domains/reserved), and ran both commands in parallel successfully.",
    ),
  ],
  "sub-agent.jsonl": [
    session(10),
    text("I’ll start one sub-agent and wait for its output."),
    call("item_1", "spawn_agent", {}),
    result("item_1", ""),
    call("item_2", "wait", {}),
    result("item_2", ""),
    text("The sub-agent reported `sub`."),
  ],
  "no-network.jsonl": [
    session(12),
    ...[2, 3, 4, 5].map((attempt) =>
      status(
        `Reconnecting... ${attempt}/5 (stream disconnected before completion: Connection refused (os error 61))`,
      ),
    ),
    ...Array.from({ length: 5 }, () =>
      status("Reconnecting... waiting for network (Connection failed: error sending request)"),
    ),
    error("Reconnecting... waiting for network (Connection failed: error sending request)"),
  ],
};

function fixtureLines(name: string): string[] {
  return readFileSync(join(fixtureFolder, name), "utf8").trimEnd().split("\n");
}

function pushAndFlush(lines: string[]) {
  const parser = createCodexParser({ env: { CODEX_HOME: codexHome } });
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

function started(item: unknown) {
  return { type: "item.started", item };
}

function completed(item: unknown) {
  return { type: "item.completed", item };
}

const retry = { type: "error", message: "Reconnecting... 2/5" };
const retryStatus = status("Reconnecting... 2/5");
const reply = completed({ id: "item_0", type: "agent_message", text: "Done." });
const notUnderstood = error("urakle did not understand any of Codex's output. Its output format may have changed.");

for (const [name, events] of Object.entries(fixtureEvents)) {
  test(`fixture: ${name}`, () => assert.deepEqual(parse(fixtureLines(name)), events));
}

test("generated images are looked for in the profile's own Codex folder, and never for an unusual session id", () => {
  const folderFor = (env: Record<string, string>, sessionId = "abc-1") => {
    const parser = createCodexParser({ env });
    parser.push(JSON.stringify({ type: "thread.started", thread_id: sessionId }));
    return parser.push(JSON.stringify(completed({ id: "item_0", type: "tool_call", tool: "image_generation" })));
  };
  const inFolder = (folder: string) => [{ type: "image", folder: join(folder, "generated_images", "abc-1") }];
  assert.deepEqual(folderFor({ CODEX_HOME: "/work/codex" }), inFolder("/work/codex"));
  assert.deepEqual(folderFor({ CODEX_HOME: "", HOME: "/work" }), inFolder(join("/work", ".codex")));
  assert.deepEqual(folderFor({ CODEX_HOME: "" }), inFolder(join(homedir(), ".codex")));
  for (const sessionId of ["../other", "a/b", "..", ""]) assert.deepEqual(folderFor({}, sessionId), []);
});

test("every fixture has its expected events", () => {
  assert.deepEqual(readdirSync(fixtureFolder).sort(), Object.keys(fixtureEvents).sort());
});

test("parsers fed in turns do not affect each other", () => {
  const runs = Object.keys(fixtureEvents).map((name) => ({
    name,
    parser: createCodexParser({ env: { CODEX_HOME: codexHome } }),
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

test("a retry that recovers is only a status", () => {
  assert.deepEqual(parseMessages(retry, reply, { type: "turn.completed" }), [retryStatus, text("Done.")]);
  assert.deepEqual(parseMessages(retry, reply), [retryStatus, text("Done.")]);
  assert.deepEqual(parseMessages(retry, { type: "turn.completed" }), [retryStatus]);
});

test("a retry does not count as a reply when the real one was not understood", () => {
  const events = parseMessages(retry, { type: "item.done" }, { type: "turn.completed" });
  assert.deepEqual(events.map(({ type }) => type), ["status", "error"]);
});

test("an error without an end of the turn is given once, by flush", () => {
  const parser = createCodexParser();
  assert.deepEqual(parser.push(JSON.stringify(retry)), [retryStatus]);
  assert.deepEqual(parser.flush?.(), [error("Reconnecting... 2/5")]);
  assert.deepEqual(parser.flush?.(), []);
});

test("a failed turn without its own message uses the last error, or says there are no details", () => {
  for (const value of [undefined, null, "text", {}, { message: "" }]) {
    const failed = { type: "turn.failed", error: value };
    assert.deepEqual(parseMessages(retry, failed), [retryStatus, error("Reconnecting... 2/5")]);
    assert.deepEqual(parseMessages(failed), [error("Codex ended the turn with an error (no details given)")]);
  }
});

test("an error item is shown unless it is a warning", () => {
  const item = { id: "item_0", type: "error", message: "Something broke" };
  assert.deepEqual(parseMessages(completed(item)), [error("Something broke")]);
  assert.deepEqual(parseMessages(completed({ ...item, severity: "warning" })), []);
});

test("a completed tool that was never started still gets its call before its result", () => {
  const item = { id: "item_1", type: "command_execution", command: "ls", aggregated_output: "a\n", exit_code: 0 };
  assert.deepEqual(parseMessages(completed(item)), [
    call("item_1", "command_execution", { command: "ls" }),
    result("item_1", "a\n"),
  ]);
});

test("a tool item without its command or changes gives an empty input", () => {
  for (const type of ["command_execution", "file_change"]) {
    const [toolCall] = parseMessages(completed({ id: "item_1", type }));
    assert.deepEqual(toolCall, call("item_1", type, {}));
  }
});

test("a declined command is a failed tool result", () => {
  const item = { id: "item_1", type: "command_execution", command: "ls", exit_code: null, status: "declined" };
  assert.deepEqual(parseMessages(started(item), completed(item)), [
    call("item_1", "command_execution", { command: "ls" }),
    result("item_1", "", true),
  ]);
});

test("output with only unknown event types or plain text is one error without that output", () => {
  const unknown = JSON.stringify({ type: "new_event", text: "secret" });
  for (const lines of [[unknown], [unknown, unknown], ["secret plain text"], ["[]", "null"], ['{"type":"thre']]) {
    assert.deepEqual(parse(lines), [notUnderstood]);
  }
});

const notUnderstoodReply = error("urakle did not understand Codex's reply. Its output format may have changed.");
const turnCompleted = { type: "turn.completed" };

test("a completed turn that showed nothing because its reply was not recognized is an error", () => {
  const renamedType = fixtureLines("resume-turn.jsonl").map((line) => line.replace("agent_message", "new_message"));
  const renamedEvent = fixtureLines("resume-turn.jsonl").map((line) => line.replace("item.completed", "item.done"));
  const renamedField = fixtureLines("resume-turn.jsonl").map((line) => line.replace('"text":', '"body":'));
  for (const lines of [renamedType, renamedEvent, renamedField]) {
    assert.deepEqual(parse(lines), [session(1), notUnderstoodReply]);
  }
});

test("a completed turn that showed something is not an error, whatever else it had", () => {
  const unknown = completed({ id: "item_1", type: "new_item" });
  assert.deepEqual(parseMessages(unknown, reply, unknown, turnCompleted), [text("Done.")]);
  const command = { id: "item_2", type: "command_execution", command: "ls", aggregated_output: "", exit_code: 0 };
  assert.deepEqual(
    parseMessages(unknown, completed(command), turnCompleted).map(({ type }) => type),
    ["tool-call", "tool-result"],
  );
});

test("a completed turn with only items that are left out on purpose is not an error", () => {
  const types = ["tool_call", "sub_agent_activity", "reasoning", "todo_list", "function_call_output", "hook_prompt"];
  const items = [
    ...types.map((type) => ({ id: "one", type })),
    { id: "one", type: "error", message: "Careful", severity: "warning" },
    { id: "one", type: "agent_message", text: "" },
  ];
  for (const item of items) assert.deepEqual(parseMessages(started(item), completed(item), turnCompleted), []);
  assert.deepEqual(parseMessages(turnCompleted), []);
});

test("a turn that was cut off or failed does not also complain about unrecognized items", () => {
  const unknown = completed({ id: "item_1", type: "new_item" });
  const begin = { type: "thread.started", thread_id: "one" };
  assert.deepEqual(parseMessages(begin, unknown), [{ type: "session", sessionId: "one" }]);
  assert.deepEqual(parseMessages(unknown, { type: "turn.failed", error: { message: "Refused" } }), [error("Refused")]);
});

test("a turn without output adds nothing", () => {
  assert.deepEqual(parse([]), []);
  assert.deepEqual(parse(["", "  ", "\r"]), []);
});

test("unknown items, missing fields and wrong types are ignored", () => {
  const wrongValues = [undefined, null, 7, "text", true, [], {}, [null], { type: 7 }, { type: "new_item", id: "one" }];
  const messages = [
    ...wrongValues.flatMap((value) => [started(value), completed(value)]),
    ...[undefined, null, 7, "", {}].flatMap((value) => [
      { type: "thread.started", thread_id: value },
      { type: "error", message: value },
      completed({ id: "one", type: "agent_message", text: value }),
      completed({ id: value, type: "command_execution", command: "ls" }),
      completed({ id: "one", type: "error", message: value }),
    ]),
    { type: "thread.started", thread_id: "--last" },
    completed({ id: "one", type: "reasoning", text: "x" }),
  ];
  for (const message of messages) assert.deepEqual(parseMessages(message), [], JSON.stringify(message));
});

test("a tool item with wrong field types still gives a call and a result", () => {
  for (const type of ["command_execution", "file_change", "mcp_tool_call", "web_search", "collab_tool_call"]) {
    for (const value of [undefined, null, 7, [], {}]) {
      const item = { id: "one", type, aggregated_output: value, result: value, error: value, results: value, tool: value };
      assert.deepEqual(
        parseMessages(completed(item)).map((event) => event.type),
        ["tool-call", "tool-result"],
      );
    }
  }
});

test("not captured: a turn the user stopped still says why it was stuck", () => {
  const parser = createCodexParser();
  parser.push(JSON.stringify({ type: "error", message: "Reconnecting... 2/5" }));
  assert.deepEqual(parser.flush?.({ stoppedByUser: true }), [{ type: "error", message: "Reconnecting... 2/5" }]);
});

test("an image alone does not hide that the rest of the reply was not understood", () => {
  const parser = createCodexParser({ env: { CODEX_HOME: codexHome } });
  const push = (event: object) => parser.push(JSON.stringify(event));
  push({ type: "thread.started", thread_id: "abc-1" });
  push(completed({ id: "item_0", type: "tool_call", tool: "image_generation" }));
  push(completed({ id: "item_1", type: "new_kind_of_message", content: "Hello" }));
  assert.deepEqual(push({ type: "turn.completed" }).map(({ type }) => type), ["image", "error"]);
});
