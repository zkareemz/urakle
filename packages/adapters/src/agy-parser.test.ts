import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { JsonValue } from "@urakle/protocol";
import type { AgentOutput } from "./adapter.ts";
import { createAgyParser } from "./agy-parser.ts";

const fixtureFolder = join(import.meta.dirname, "../fixtures/agy");

function session(number: number): AgentOutput {
  return { type: "session", sessionId: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}` };
}

function text(value: string): AgentOutput {
  return { type: "text", text: value };
}

function delta(value: string): AgentOutput {
  return { type: "text-delta", text: value };
}

function streamed(...pieces: string[]): AgentOutput[] {
  return [...pieces.map(delta), text(pieces.join(""))];
}

function error(message: string): AgentOutput {
  return { type: "error", message };
}

function call(callId: string, name: string, input: JsonValue): AgentOutput {
  return { type: "tool-call", callId, name, input };
}

function result(callId: string, output: string, isError = false): AgentOutput {
  return { type: "tool-result", callId, output, isError };
}

function openedImage(callId: string, path: string): AgentOutput {
  return { type: "image", callId, path };
}

function command(callId: string, commandLine: string, output: string, isError = false): AgentOutput[] {
  return [call(callId, "run_command", { CommandLine: commandLine }), result(callId, output, isError)];
}

const subAgent = {
  type_name: "self",
  role: "Echo Command Runner",
  initial_prompt:
    "Run the shell command `echo sub` once using run_command and report its output. Do nothing else.",
};

const helpText = [
  "/agents\tInspect subagents and list custom agents",
  "/changelog\tShow release notes and changes",
  "/config (settings)\tOpen settings panel",
  "/credits\tShow remaining G1 credits and purchase link",
  "/effort\tSet the reasoning effort",
  "/help\tShow available commands and keybindings",
  "/hooks\tManage hook configurations for tool events",
  "/model\tSet a model, or run a single prompt on another model",
  "/permissions\tManage tool permissions",
  "/plugin\tManage, discover, install, uninstall, enable, and disable plugins",
  "/skills\tList available skills",
  "/usage (quota)\tView model quota usage\n",
].join("\n");

const problem: AgentOutput = { type: "status", message: "agy reported a problem and is still working." };

const generatedImage =
  "/home/user/.gemini/antigravity-cli/brain/00000000-0000-4000-8000-000000000092/green_triangle_1.jpg";

const fixtureEvents: Record<string, AgentOutput[]> = {
  "first-turn.jsonl": [
    session(1),
    ...command("step_2", "echo hi", "Command exited with code 0.\n\nCommand output:\nhi\r\n"),
    ...streamed("The command ", "executed suc", "cessfully and printed", " `hi`.", "\n"),
  ],
  "resume-turn.jsonl": [
    session(1),
    ...streamed("Earlier in t", "his conversation, I ran the command ", "`echo hi`.\n"),
  ],
  "dash-prompt.jsonl": [session(2), ...streamed("ok", "\n")],
  "image.jsonl": [
    session(91),
    call("step_2", "read_file", { Path: "/home/user/app-data/images/11111111-1111-4111-8111-111111111111.png" }),
    result("step_2", ""),
    openedImage("step_2", "/home/user/app-data/images/11111111-1111-4111-8111-111111111111.png"),
    ...streamed("A red circle", ".", "\n"),
  ],
  "opened-image.jsonl": [
    session(94),
    call("step_2", "read_file", { Path: "/home/user/project/sample.png" }),
    result("step_2", ""),
    openedImage("step_2", "/home/user/project/sample.png"),
    ...streamed(
      "[sample.png](f",
      "ile:///home/us",
      "er/project/sam",
      "ple.png) shows",
      " a pixelated r",
      "ed circle cent",
      "ered on a whit",
      "e background.",
      "\n",
    ),
  ],
  "generated-image.jsonl": [
    session(92),
    call("step_2", "invoke_subagent", {
      subagents: [
        {
          type_name: "image-generator",
          role: "Image Generator",
          initial_prompt:
            "Use your image generation tool once to generate one simple picture: a green triangle on a white background. Do not copy or move the generated file. Reply with the exact absolute file path where the image was saved.",
        },
      ],
    }),
    result("step_2", ""),
    problem,
    ...streamed("Generating", " image...", "\n"),
    call("step_8", "read_file", { ImageOptions: { MediaResolution: "low" }, Path: generatedImage }),
    result("step_8", ""),
    openedImage("step_8", generatedImage),
    ...streamed(
      "Here is a green ",
      "triangle on a wh",
      "ite background.\n",
      "\n![Green triangl",
      "e on a white bac",
      "kground](/home/u",
      "ser/.gemini/anti",
      "gravity-cli/brai",
      "n/00000000-0000-",
      "4000-8000-000000",
      "000092/green_tri",
      "angle_1.jpg)",
      "\n",
    ),
  ],
  "failed-command.jsonl": [
    session(3),
    ...command(
      "step_2",
      "sh -c 'echo oops >&2; exit 3'",
      "Command exited with code 3.\n\nCommand output:\noops\r\n",
      true,
    ),
    ...streamed("The command ", "printed `oop", "s` to standard error and exited with code 3.", "\n"),
  ],
  "several-tools.jsonl": [
    session(4),
    call("step_2", "write_file", { Path: "/home/user/project/a.txt" }),
    result("step_2", ""),
    call("step_4", "edit_file", { Path: "/home/user/project/a.txt" }),
    result("step_4", ""),
    call("step_6", "read_file", { Path: "/home/user/project/missing.txt" }),
    result("step_6", "file does not exist", true),
    ...command(
      "step_8",
      'echo a; echo "Command exited with code 5."',
      "Command exited with code 0.\n\nCommand output:\na\r\nCommand exited with code 5.\r\n",
    ),
    ...command("step_9", "kill -9 $$", "Command exited with code 137.\n\nNo output from the command.", true),
    call("step_11", "invoke_subagent", { subagents: [subAgent] }),
    result("step_11", ""),
    problem,
    ...streamed("Waiting for ", "subagent...", "\n"),
    ...streamed("done", "\n"),
  ],
  "failed-turn.jsonl": [
    session(6),
    problem,
    error("failed to construct executor: plan model not specified; you must specify a valid model"),
  ],
  "unknown-session.jsonl": [error('conversation "00000000-0000-4000-8000-000000000090" not found')],
  "stopped-turn.jsonl": [session(7), call("step_2", "run_command", { CommandLine: "sleep 97.31" })],
  "slash-command.jsonl": [text(helpText)],
  "refused-command.jsonl": [
    error(
      "/clear is not available in print mode (every print-mode run already starts a new conversation unless --continue or --conversation is passed); pass --disable-slash-commands to send /clear to the model as literal text",
    ),
  ],
  "background-command.jsonl": [
    session(9),
    ...command(
      "step_2",
      "sleep 8; echo oops; exit 3",
      "Duration: 8s\nCommand exited with code 3.\n\nCommand output:\noops\r\n",
      true,
    ),
    ...streamed("I have started the command in the background.\n"),
    ...streamed(
      "The background command f",
      "inished after",
      " 8 seconds w",
      "ith output `oops` and ex",
      "it code `3`.",
      "\n",
    ),
  ],
  "failed-text.jsonl": [
    session(11),
    ...streamed("For eighty-", "seven years, the granite", " tower on Marrow’s Rea"),
    ...Array.from({ length: 9 }, () => problem),
    error("There was a network issue connecting to the server, please try again."),
  ],
  "stopped-text.jsonl": [
    session(10),
    ...streamed("For eighty", "-three years, the granit", "e spine of Marrow Point "),
  ],
  "skill.jsonl": [session(8), ...streamed("QUARTZ-58 hello", "\n")],
  "unknown-model.jsonl": [
    error(
      'invalid model selection (--model "no-such-model" --effort ""): model no-such-model is not recognized as a known model or custom model in settings\nAvailable models:\n  Sample Model',
    ),
  ],
};

function fixtureLines(name: string): string[] {
  return readFileSync(join(fixtureFolder, name), "utf8").trimEnd().split("\n");
}

function pushAndFlush(lines: string[]) {
  const parser = createAgyParser();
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

function step(fields: object) {
  return { event: "step_update", step_update: fields };
}

function response(stepIndex: number, state: string, textDelta?: unknown) {
  return step({ step_index: stepIndex, state, step_type: "agent_response", text_delta: textDelta });
}

function runCommand(state: string, info: object) {
  return step({ step_index: 1, state, step_type: "tool", tool_info: { name: "run_command", ...info } });
}

function ended(fields: object) {
  return { event: "result", result: { status: "SUCCESS", response: "", ...fields } };
}

const init = { event: "init", conversation_id: "one" };
const unknownStep = step({ step_index: 1, state: "DONE", step_type: "new_step" });
const notUnderstood = error("urakle did not understand any of agy's output. Its output format may have changed.");
const notUnderstoodReply = error("urakle did not understand agy's reply. Its output format may have changed.");

for (const [name, events] of Object.entries(fixtureEvents)) {
  test(`fixture: ${name}`, () => assert.deepEqual(parse(fixtureLines(name)), events));
}

test("every fixture has its expected events", () => {
  assert.deepEqual(readdirSync(fixtureFolder).sort(), Object.keys(fixtureEvents).sort());
});

test("parsers fed in turns do not affect each other", () => {
  const runs = Object.keys(fixtureEvents).map((name) => ({
    name,
    parser: createAgyParser(),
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
  const events = fixtureEvents["several-tools.jsonl"] ?? [];
  const output = fixtureLines("several-tools.jsonl").join("\n");
  for (let length = output.indexOf("\n"); length < output.length; length += 37) {
    const { pushed, flushed } = pushAndFlush(output.slice(0, length).split("\n"));
    assert.deepEqual(pushed, events.slice(0, pushed.length));
    const lastFinished = pushed.findLastIndex(({ type }) => type !== "text-delta");
    const heldText = pushed.slice(lastFinished + 1).map((event) => (event.type === "text-delta" ? event.text : ""));
    assert.deepEqual(flushed, heldText.length === 0 ? [] : [text(heldText.join(""))]);
  }
});

test("a reported problem is only a status and does not count as a reply", () => {
  const reported = step({ step_index: 1, state: "DONE", step_type: "error_message" });
  assert.deepEqual(parseMessages(reported, ended({})), [problem]);
  const events = parseMessages(reported, step({ step_index: 2, state: "DONE", step_type: "new_step" }), ended({}));
  assert.deepEqual(events.map(({ type }) => type), ["status", "error"]);
});

test("a command counts as failed only when agy's own report at the start says so", () => {
  const failed = [
    "Command exited with code 1.\n\nCommand output:\nno\r\n",
    "Command exited with code 127.\n\nNo output from the command.",
    "Command exited with code -1.\r\n\r\nCommand output:\r\n",
    "Duration: 1m 5s\r\nCommand exited with code 2.\r\n\r\nNo output from the command.",
  ];
  const notFailed = [
    "Command exited with code 0.\n\nCommand output:\nCommand exited with code 3.\n\nCommand output:\n",
    "Command exited with code 0.\n\nNo output from the command.",
    "Command exited with code 3.\r\n",
    "Duration: 20s\nCommand exited with code 0.\n\nCommand output:\nfinished\r\n",
    "Duration: 20s\nCommand exited with code 0.\n\nCommand output:\nDuration: 1s\nCommand exited with code 3.\n\nCommand output:\n",
    "Duration: 20s\n\nCommand exited with code 3.\n\nCommand output:\n",
    "The log says: Command exited with code 3.\n\nCommand output:\n",
    "hi\r\n",
    "",
  ];
  for (const output of [...failed, ...notFailed]) {
    assert.deepEqual(parseMessages(runCommand("DONE", { output })).at(-1), result("step_1", output, failed.includes(output)));
  }
});

test("another tool that returns the same words did not fail", () => {
  const output = "Command exited with code 3.\n\nCommand output:\noops";
  const info = { step_index: 1, state: "DONE", step_type: "tool", tool_info: { name: "read_file", output } };
  assert.deepEqual(parseMessages(step(info)).at(-1), result("step_1", output));
});

test("a failed tool shows its error next to its output", () => {
  const info = { output: "partial", error: { type: "TOOL_ERROR", message: "it broke" } };
  assert.deepEqual(parseMessages(runCommand("ERROR", info)).at(-1), result("step_1", "it broke\npartial", true));
  assert.deepEqual(parseMessages(runCommand("ERROR", {})).at(-1), result("step_1", "", true));
});

test("a call is sent once, before its result, also when its start was not seen", () => {
  const start = runCommand("ACTIVE", { parameters: {} });
  const end = runCommand("DONE", { parameters: {}, output: "hi" });
  const events = [call("step_1", "run_command", {}), result("step_1", "hi")];
  assert.deepEqual(parseMessages(start, start, end), events);
  assert.deepEqual(parseMessages(end), events);
});

test("text that was streamed but never finished is kept when the turn ends", () => {
  const cutOff = [response(1, "ACTIVE", "Half a "), response(1, "ACTIVE", "reply")];
  const failed = { status: "ERROR", error: "model error", finished_reason: "error" };
  const stopped = { status: "ERROR", error: "interrupted", finished_reason: "interrupted" };
  assert.deepEqual(parseMessages(...cutOff, ended(failed)), [...streamed("Half a ", "reply"), error("model error")]);
  for (const reply of ["", "Half a reply"]) {
    assert.deepEqual(parseMessages(...cutOff, ended({ ...stopped, response: reply })), streamed("Half a ", "reply"));
  }
});

test("text that was streamed but never finished is kept once when the output ends without a result", () => {
  const parser = createAgyParser();
  const messages = [init, unknownStep, response(2, "DONE", "One."), response(3, "ACTIVE", "Half a "), response(3, "ACTIVE", "reply")];
  for (const message of messages) parser.push(JSON.stringify(message));
  assert.deepEqual(parser.flush?.(), [text("Half a reply")]);
  assert.deepEqual(parser.flush?.(), []);
});

test("text that was kept by the result is not repeated when the output ends", () => {
  for (const fields of [{ response: "Half" }, { status: "ERROR", error: "interrupted", finished_reason: "interrupted" }]) {
    const { pushed, flushed } = pushAndFlush([response(1, "ACTIVE", "Half"), ended(fields)].map((line) => JSON.stringify(line)));
    assert.deepEqual(pushed, streamed("Half"));
    assert.deepEqual(flushed, []);
  }
});

test("the part of the final response that was not shown as steps is shown", () => {
  assert.deepEqual(parseMessages(init, unknownStep, ended({ response: "Done." })), [
    { type: "session", sessionId: "one" },
    text("Done."),
  ]);
  assert.deepEqual(parseMessages(response(1, "DONE", "One.\n"), unknownStep, ended({ response: "One.\nTwo.\n" })), [
    ...streamed("One.\n"),
    text("Two.\n"),
  ]);
  assert.deepEqual(parseMessages(response(1, "DONE", "One."), ended({ response: "Other." })), streamed("One."));
});

test("a slash command that agy answers without text shows its data, and is never misunderstood", () => {
  const answered = { event: "command_result", command: { name: "some-command", data: { entries: [] } } };
  const withoutData = { event: "command_result", command: { name: "some-command" } };
  assert.deepEqual(parseMessages(answered, ended({})), [text('{\n  "entries": []\n}')]);
  assert.deepEqual(parseMessages(answered, ended({ response: "None.\n" })), [text("None.\n")]);
  assert.deepEqual(parseMessages(answered, ended({ status: "ERROR", error: "Refused" })), [error("Refused")]);
  assert.deepEqual(parseMessages(withoutData, ended({})), []);
  assert.deepEqual(parseMessages({ event: "command_result", command: 7 }, ended({})), [notUnderstoodReply]);
});

test("a slash command that agy answers with nothing to show stays blank, without an error", () => {
  for (const data of [undefined, null, "", {}, []]) {
    const answered = { event: "command_result", command: { name: "some-command", data } };
    assert.deepEqual(parseMessages(answered, ended({})), [], JSON.stringify(data));
    assert.deepEqual(parseMessages(answered, ended({ response: "None." })), [text("None.")]);
  }
  for (const data of [0, false]) {
    const answered = { event: "command_result", command: { name: "some-command", data } };
    assert.deepEqual(parseMessages(answered, ended({})), [text(String(data))]);
  }
});

test("a failed turn without a message says what is known", () => {
  assert.deepEqual(parseMessages(ended({ status: "INVALID" })), [error("agy ended the turn with an error (INVALID)")]);
  assert.deepEqual(parseMessages(ended({ status: null })), [
    error("agy ended the turn with an error (no details given)"),
  ]);
});

test("a completed turn that showed nothing because its reply was not recognized is an error", () => {
  const lines = fixtureLines("resume-turn.jsonl").map((line) => line.replace('"response":', '"reply":'));
  const renamedType = lines.map((line) => line.replace("agent_response", "new_response"));
  const renamedField = lines.map((line) => line.replace('"text_delta":', '"delta":'));
  const renamedSteps = lines.map((line) => line.replace('"event":"step_update"', '"event":"step"'));
  const renamedResult = renamedType.map((line) => line.replace('"result":{', '"outcome":{'));
  const renamedEnd = renamedType.map((line) => line.replace('"event":"result"', '"event":"end"'));
  for (const changed of [renamedType, renamedField, renamedSteps, renamedResult, renamedEnd]) {
    assert.deepEqual(parse(changed), [session(1), notUnderstoodReply]);
  }
});

test("a completed turn that showed something is not an error, whatever else it had", () => {
  assert.deepEqual(parseMessages(unknownStep, response(2, "DONE", "Done."), ended({ response: 7 })), streamed("Done."));
  assert.deepEqual(
    parseMessages(unknownStep, runCommand("DONE", {}), ended({})).map(({ type }) => type),
    ["tool-call", "tool-result"],
  );
});

test("a completed turn with only steps that are left out on purpose is not an error", () => {
  for (const type of ["user_input", "system_message", "checkpoint", "agent_response"]) {
    assert.deepEqual(parseMessages(step({ step_index: 1, state: "DONE", step_type: type }), ended({})), []);
  }
  assert.deepEqual(parseMessages(ended({})), []);
});

test("a turn that was stopped or failed does not also complain about unrecognized steps", () => {
  const stopped = ended({ status: "ERROR", error: "interrupted", finished_reason: "interrupted" });
  assert.deepEqual(parseMessages(unknownStep, stopped), []);
  assert.deepEqual(parseMessages(unknownStep, ended({ status: "INTERRUPTED" })), []);
  assert.deepEqual(parseMessages(unknownStep, ended({ status: "ERROR", error: "Refused" })), [error("Refused")]);
});

test("output with only unknown events or plain text is one error without that output", () => {
  const unknown = JSON.stringify({ event: "new_event", text: "secret" });
  for (const lines of [[unknown], [unknown, unknown], ["secret plain text"], ["[]", "null"], ['{"event":"in']]) {
    assert.deepEqual(parse(lines), [notUnderstood]);
  }
});

test("a turn without output adds nothing", () => {
  assert.deepEqual(parse([]), []);
  assert.deepEqual(parse(["", "  ", "\r"]), []);
});

test("missing fields and wrong types never throw and show nothing wrong", () => {
  const visible = { event: "step_update", step_update: { step_index: 0, state: "DONE", step_type: "agent_response", text_delta: "x" } };
  for (const value of [undefined, null, 7.5, "", true, [], {}, [null]]) {
    const messages = [
      { event: "init", conversation_id: value },
      { event: "step_update", step_update: value },
      response(1, "ACTIVE", value),
      step({ step_index: value, state: "ACTIVE", step_type: "tool", tool_name: "run_command" }),
      step({ step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: value, tool_info: value }),
      step({ step_index: 1, state: "DONE", step_type: value }),
      { event: "result", result: value },
    ];
    for (const message of messages) {
      const shown = parseMessages(visible, message);
      assert.deepEqual(shown, streamed("x"), JSON.stringify(message));
    }
  }
  assert.deepEqual(parseMessages(visible, { event: "init", conversation_id: "--continue" }), streamed("x"));
});

test("a tool step with wrong field types still gives a call and a result", () => {
  for (const type of ["tool", "subagent"]) {
    for (const value of [undefined, null, 7, [], {}]) {
      const info = { name: value, parameters: value, output: value, error: value };
      const fields = { step_index: 1, state: "DONE", step_type: type, tool_name: "some_tool" };
      for (const toolInfo of [info, value]) {
        assert.deepEqual(
          parseMessages(step({ ...fields, tool_info: toolInfo, subagent_info: value })).map((event) => event.type),
          ["tool-call", "tool-result"],
        );
      }
    }
  }
});

test("only image files that were opened without an error are images", () => {
  const read = (path: unknown, more: object = {}) =>
    parseMessages(step({ step_index: 1, state: "DONE", step_type: "tool", tool_info: { name: "read_file", parameters: { Path: path }, ...more } }))
      .filter(({ type }) => type === "image");
  for (const path of ["/a/b.PNG", "/a/b c.jpeg", "/a/b.gif", "/a/b.webp"]) assert.deepEqual(read(path), [openedImage("step_1", path)]);
  for (const path of ["/a/notes.txt", "/a/png", "/a/drawing.svg", 7, null]) assert.deepEqual(read(path), []);
  assert.deepEqual(read("/a/b.png", { error: { message: "missing" } }), []);
});

test("not captured: a turn the user stopped keeps its unfinished text and is not called misunderstood", () => {
  const step = (fields: object) => JSON.stringify({ event: "step_update", step_update: { step_index: 1, ...fields } });
  const writing = createAgyParser();
  writing.push(step({ step_type: "agent_response", state: "ACTIVE", text_delta: "Half an ans" }));
  assert.deepEqual(writing.flush?.({ stoppedByUser: true }), [{ type: "text", text: "Half an ans" }]);
  const unknown = createAgyParser();
  unknown.push(step({ step_type: "new_step", state: "ACTIVE" }));
  assert.deepEqual(unknown.flush?.({ stoppedByUser: true }), []);
});
