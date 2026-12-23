import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentLimits } from "@urakle/protocol";
import type { AgentOutput } from "./adapter.ts";
import { createClaudeParser } from "./claude-parser.ts";

const fixtureFolder = join(import.meta.dirname, "../fixtures/claude");
const firstSession = "00000000-0000-4000-8000-000000000001";

const firstTurnEvents: AgentOutput[] = [
  { type: "session", sessionId: firstSession },
  {
    type: "tool-call",
    callId: "toolu_0001",
    name: "Bash",
    input: { command: "echo hi", description: "Print a greeting" },
  },
  { type: "tool-result", callId: "toolu_0001", output: "hi", isError: false },
  { type: "text-delta", text: "The command ran success" },
  { type: "text-delta", text: "fully and printed `hi" },
  { type: "text-delta", text: "`." },
  { type: "text", text: "The command ran successfully and printed `hi`.", messageId: "00000000-0000-4000-8000-000000000023" },
];

const failedCommandEvents: AgentOutput[] = [
  { type: "session", sessionId: "00000000-0000-4000-8000-000000000053" },
  {
    type: "tool-call",
    callId: "toolu_0002",
    name: "Bash",
    input: {
      command: "sh -c 'echo oops >&2; exit 3'",
      description: 'Print "oops" to stderr and exit with code 3',
    },
  },
  { type: "tool-result", callId: "toolu_0002", output: "Exit code 3\noops", isError: true },
  { type: "text-delta", text: "The command printed `oops`" },
  { type: "text-delta", text: " to stderr and exited with" },
  { type: "text-delta", text: " code 3, as expected." },
  {
    type: "text",
    text: "The command printed `oops` to stderr and exited with code 3, as expected.",
    messageId: "00000000-0000-4000-8000-000000000078",
  },
];

function fixtureLines(name: string): string[] {
  return readFileSync(join(fixtureFolder, name), "utf8").trimEnd().split("\n");
}

test("usage reports contain only the two limit windows, separate from chat events", () => {
  const updates: AgentLimits[] = [];
  const parser = createClaudeParser({ onLimits: (limits) => updates.push(limits) });
  const events = fixtureLines("first-turn.jsonl").flatMap((line) => parser.push(line));
  assert.deepEqual(events, firstTurnEvents);
  assert.ok(updates.length > 0);
  assert.deepEqual(updates[0], {
    hourly: { hours: 5, usedPercent: 50, resetsAt: 1767225600000 },
    weekly: { usedPercent: 50, resetsAt: 1767225600000 },
  });
});

test("invalid limits are ignored without losing a valid window or treating zero as missing", () => {
  const updates: AgentLimits[] = [];
  const parser = createClaudeParser({ onLimits: (limits) => updates.push(limits) });
  function report(unifiedWindows: unknown) {
    parser.push(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows } }));
  }
  report(null);
  report({ five_hour: { utilization: 2, resetsAt: 10 }, seven_day: { utilization: 0.1 } });
  report({ five_hour: { utilization: 0, resetsAt: 10 }, seven_day: { utilization: -1, resetsAt: 20 } });
  report({ seven_day: { utilization: 1, resetsAt: 20 } });
  assert.deepEqual(updates, [
    { hourly: { hours: 5, usedPercent: 0, resetsAt: 10000 } },
    { weekly: { usedPercent: 100, resetsAt: 20000 } },
  ]);
});

function pushAndFlush(lines: string[]) {
  const parser = createClaudeParser();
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

function init(sessionId: unknown) {
  return { type: "system", subtype: "init", session_id: sessionId };
}

function assistant(content: unknown, parentCallId: string | null = null) {
  return { type: "assistant", message: { role: "assistant", content }, parent_tool_use_id: parentCallId };
}

function user(content: unknown, parentCallId: string | null = null) {
  return { type: "user", message: { role: "user", content }, parent_tool_use_id: parentCallId };
}

function textDelta(text: unknown, parentCallId: string | null = null) {
  const event = { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } };
  return { type: "stream_event", event, parent_tool_use_id: parentCallId };
}

function success(result: unknown) {
  return { type: "result", subtype: "success", is_error: false, result };
}

function failure(fields: object) {
  return { type: "result", subtype: "success", is_error: true, ...fields };
}

function failedAssistant(content: unknown, parentCallId: string | null = null) {
  return { ...assistant(content, parentCallId), error: "authentication_failed" };
}

function text(value: string) {
  return { type: "text", text: value };
}

function error(message: string) {
  return { type: "error", message };
}

function status(message: string) {
  return { type: "status", message };
}

const notUnderstood = error(
  "urakle did not understand any of Claude Code's output. Its output format may have changed.",
);
const notUnderstoodReply = error(
  "urakle did not understand Claude Code's reply. Its output format may have changed.",
);
const withoutDetails = "Claude Code ended the turn with an error (no details given)";

test("fixture: a first turn with a command", () => {
  assert.deepEqual(parse(fixtureLines("first-turn.jsonl")), firstTurnEvents);
});

test("fixture: a failed command is a failed tool result, not a failed turn", () => {
  assert.deepEqual(parse(fixtureLines("failed-command.jsonl")), failedCommandEvents);
});

test("fixture: a resumed turn reports its session again", () => {
  assert.deepEqual(parse(fixtureLines("resume-turn.jsonl")), [
    { type: "session", sessionId: firstSession },
    { type: "text-delta", text: "I ran `echo hi" },
    { type: "text-delta", text: "`." },
    { type: "text", text: "I ran `echo hi`.", messageId: "00000000-0000-4000-8000-000000000035" },
  ]);
});

test("a skill run with an image gives its reply like any other turn", () => {
  const pieces = ["SKIL", "LRAN. The image sh", "ows a solid red circle on", " a white background."];
  assert.deepEqual(parse(fixtureLines("image.jsonl")), [
    { type: "session", sessionId: "00000000-0000-4000-8000-000000000160" },
    ...pieces.map((text) => ({ type: "text-delta", text })),
    { type: "text", text: pieces.join(""), messageId: "00000000-0000-4000-8000-000000000177" },
  ]);
});

test("fixture: images that tools return follow the results they came with", () => {
  const events = parse(fixtureLines("tool-images.jsonl"));
  const images = events.flatMap((event, index) => (event.type === "image" ? [{ event, previous: events[index - 1] }] : []));
  assert.deepEqual(images.map(({ event }) => event.callId), ["toolu_0006", "toolu_0008"]);
  for (const { event, previous } of images) {
    assert.ok("base64" in event && Buffer.from(event.base64, "base64").toString("latin1").startsWith("\x89PNG"));
    assert.ok(previous?.type === "tool-result" && previous.callId === event.callId && previous.output.includes("[image]"));
  }
  assert.match(events.flatMap((event) => (event.type === "text" ? [event.text] : [])).join(""), /`drawing\.svg`/);
});

test("image blocks without usable data are left out", () => {
  const content = [{ type: "image" }, { type: "image", source: { type: "url", url: "https://example.com/a.png" } }, { type: "image", source: { data: "" } }, { type: "image", source: null, data: 7 }];
  const message = { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "call", content }] } };
  assert.deepEqual(parseMessages(message).map(({ type }) => type), ["tool-result"]);
});

test("fixture: a prompt that starts with a dash gets a normal reply", () => {
  assert.deepEqual(parse(fixtureLines("dash-prompt.jsonl")), [
    { type: "session", sessionId: "00000000-0000-4000-8000-000000000041" },
    { type: "text-delta", text: "ok" },
    { type: "text", text: "ok", messageId: "00000000-0000-4000-8000-000000000047" },
  ]);
});

test("fixture: a turn without being signed in is one error", () => {
  assert.deepEqual(parse(fixtureLines("failed-turn.jsonl")), [
    { type: "session", sessionId: "00000000-0000-4000-8000-000000000084" },
    error("Not logged in · Please run /login"),
  ]);
});

test("fixture: resuming an unknown session is one error", () => {
  assert.deepEqual(parse(fixtureLines("unknown-session.jsonl")), [
    error("No conversation found with session ID: 00000000-0000-4000-8000-000000000090"),
  ]);
});

test("fixture: a sub-agent's tool calls are shown between its start and its report", () => {
  const events = parse(fixtureLines("sub-agent.jsonl"));
  const reports = events.filter((event) => event.type === "tool-result" && event.callId === "toolu_0003");
  assert.match(reports.map((event) => ("output" in event ? event.output : "")).join(), /I ran `echo sub` once\./);
  assert.deepEqual(
    events.filter((event) => !reports.includes(event)),
    [
      { type: "session", sessionId: "00000000-0000-4000-8000-000000000092" },
      {
        type: "tool-call",
        callId: "toolu_0003",
        name: "Agent",
        input: {
          description: "Run echo sub",
          prompt:
            "Run the shell command `echo sub` exactly once using the Bash tool, then report its output. Do nothing else.",
          subagent_type: "general-purpose",
          run_in_background: false,
        },
      },
      {
        type: "tool-call",
        callId: "toolu_0004",
        name: "Bash",
        input: { command: "echo sub", description: 'Print the word "sub"' },
      },
      { type: "tool-result", callId: "toolu_0004", output: "sub", isError: false },
      { type: "text-delta", text: "The sub-agent ran" },
      { type: "text-delta", text: " `echo sub` once," },
      { type: "text-delta", text: " and it" },
      { type: "text-delta", text: " printed `sub`." },
      {
        type: "text",
        text: "The sub-agent ran `echo sub` once, and it printed `sub`.",
        messageId: "00000000-0000-4000-8000-000000000132",
      },
    ],
  );
  assert.equal(events.findIndex((event) => reports.includes(event)), 4);
});

test("two parsers fed in turns do not affect each other", () => {
  const runs = [
    { parser: createClaudeParser(), lines: fixtureLines("first-turn.jsonl"), events: [] as AgentOutput[] },
    { parser: createClaudeParser(), lines: fixtureLines("failed-command.jsonl"), events: [] as AgentOutput[] },
    { parser: createClaudeParser(), lines: fixtureLines("first-turn.jsonl"), events: [] as AgentOutput[] },
  ];
  const longest = Math.max(...runs.map(({ lines }) => lines.length));
  for (let index = 0; index < longest; index++) {
    for (const { parser, lines, events } of runs) events.push(...parser.push(lines[index] ?? ""));
  }
  for (const { parser, events } of runs) events.push(...(parser.flush?.() ?? []));
  assert.deepEqual(
    runs.map(({ events }) => events),
    [firstTurnEvents, failedCommandEvents, firstTurnEvents],
  );
});

test("not captured: two live parsers both keep a text that only their result has", () => {
  const [first, second] = [createClaudeParser(), createClaudeParser()];
  const line = JSON.stringify(success("Done."));
  assert.deepEqual([first.push(line), second.push(line)], [[text("Done.")], [text("Done.")]]);
});

test("not captured: two live parsers both report the same session id", () => {
  const [first, second] = [createClaudeParser(), createClaudeParser()];
  const line = JSON.stringify(init("same"));
  const session = { type: "session", sessionId: "same" };
  assert.deepEqual([first.push(line), second.push(line)], [[session], [session]]);
});

test("not captured: two live parsers both report the same error", () => {
  const [first, second] = [createClaudeParser(), createClaudeParser()];
  const line = JSON.stringify(failure({ result: "Not logged in" }));
  assert.deepEqual([first.push(line), second.push(line)], [[error("Not logged in")], [error("Not logged in")]]);
});

test("not captured: an error waiting for its result in one parser does not hide a failure in another", () => {
  const [first, second] = [createClaudeParser(), createClaudeParser()];
  first.push(JSON.stringify(failedAssistant([{ type: "text", text: "Not logged in" }])));
  assert.deepEqual(second.push(JSON.stringify(failure({ result: "" }))), [error(withoutDetails)]);
});

test("a fixture cut off at any point gives the first part of the same events", () => {
  const output = fixtureLines("first-turn.jsonl").join("\n");
  const initLength = output.indexOf("\n");
  for (let length = 0; length < output.length; length += 97) {
    const { pushed, flushed } = pushAndFlush(output.slice(0, length).split("\n"));
    assert.deepEqual(pushed, firstTurnEvents.slice(0, pushed.length));
    if (length < initLength) continue;
    const lastFinished = pushed.findLastIndex(({ type }) => type !== "text-delta");
    const heldText = pushed.slice(lastFinished + 1).map((event) => (event.type === "text-delta" ? event.text : ""));
    assert.deepEqual(flushed, heldText.length === 0 ? [] : [{ type: "text", text: heldText.join("") }]);
  }
});

test("fixtures: flush adds nothing after a whole turn, and after any single line of one only a piece of text", () => {
  const names = readdirSync(fixtureFolder);
  assert.ok(names.length > 0);
  for (const lines of names.map(fixtureLines)) {
    assert.deepEqual(pushAndFlush(lines).flushed, []);
    for (const line of lines) {
      const { pushed, flushed } = pushAndFlush([line]);
      const pieces = pushed.flatMap((event) => (event.type === "text-delta" ? [{ type: "text", text: event.text }] : []));
      assert.deepEqual(flushed, pieces, line);
    }
  }
});

test("flush on a turn without output, or with only blank lines, adds nothing", () => {
  assert.deepEqual(parse([]), []);
  assert.deepEqual(parse(["", "   ", "\r"]), []);
});

test("not captured: output with only unknown event types or plain text is one error without that output", () => {
  const unknown = JSON.stringify({ type: "new_event", text: "secret" });
  for (const lines of [[unknown], [unknown, unknown], ["secret plain text"], ["[]", "null"], ['{"type":"assist']]) {
    assert.deepEqual(parse(lines), [notUnderstood]);
  }
});

test("not captured: unknown output next to a known event type is not an error", () => {
  const status = JSON.stringify({ type: "system", subtype: "status" });
  assert.deepEqual(parse(["a plain text warning", status, '{"type":"new_event"}']), []);
});

function renameInFixture(name: string, renames: Record<string, string>): string[] {
  const renamed = (value: string) => renames[value] ?? value;
  return fixtureLines(name).map((line) => {
    const message = JSON.parse(line, (_key, value: unknown) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
      return Object.fromEntries(Object.entries(value).map(([key, field]) => [renamed(key), field]));
    });
    return JSON.stringify({ ...message, type: renamed(message.type) });
  });
}

const renamedOutputs: Record<string, Record<string, string>> = {
  "the message types": { assistant: "assistant_v2", result: "result_v2", stream_event: "stream_event_v2" },
  "the message types except the live pieces": { assistant: "assistant_v2", result: "result_v2" },
  "the text and result fields": { text: "text_v2", result: "result_v2" },
  "the content field and the result type": { content: "content_v2", result: "result_v2" },
};

for (const [name, renames] of Object.entries(renamedOutputs)) {
  test(`not captured: a reply with other names for ${name} is one error at the end, unless the user stopped it, after any live text`, () => {
    const lines = renameInFixture("resume-turn.jsonl", renames);
    const { pushed, flushed } = pushAndFlush(lines);
    assert.deepEqual(
      pushed.filter(({ type }) => type !== "text-delta"),
      [{ type: "session", sessionId: firstSession }],
    );
    const liveText = pushed.flatMap((event) => (event.type === "text-delta" ? [event.text] : [])).join("");
    const kept = liveText === "" ? [] : [{ type: "text", text: liveText }];
    assert.deepEqual(flushed, [...kept, notUnderstoodReply]);
    const stopped = createClaudeParser();
    for (const line of lines) stopped.push(line);
    assert.deepEqual(stopped.flush?.({ stoppedByUser: true }), kept);
  });
}

test("not captured: one kind of message or field that is still understood is enough to show the reply", () => {
  const cases: Record<string, string>[] = [{ assistant: "assistant_v2" }, { result: "result_v2" }, { text: "text_v2" }];
  for (const renames of cases) {
    const events = parse(renameInFixture("resume-turn.jsonl", renames));
    const shown = events.filter(({ type }) => type === "text" || type === "error");
    assert.deepEqual(shown.map((event) => ("text" in event ? event.text : event)), ["I ran `echo hi`."]);
  }
});

test("not captured: a reply of only unknown or incomplete blocks is an error", () => {
  const blocks = [{ type: "new_block", text: "x" }, { type: "text" }, { type: "tool_use", name: "Bash", input: {} }];
  for (const block of blocks) {
    assert.deepEqual(parseMessages(assistant([block]), success("")), [notUnderstoodReply], JSON.stringify(block));
  }
});

test("not captured: a turn whose only reply is a result without its text field is an error", () => {
  const session = { type: "session", sessionId: "a" };
  assert.deepEqual(parseMessages(init("a"), { ...success(undefined), result_v2: "Done." }), [session, notUnderstoodReply]);
});

test("not captured: a turn that already showed an error gets no second one for unknown output", () => {
  const session = { type: "session", sessionId: "a" };
  const unknown = { type: "new_event" };
  assert.deepEqual(parseMessages(init("a"), unknown, failure({ result: "Server error" })), [
    session,
    error("Server error"),
  ]);
  const failed = failedAssistant([{ type: "new_block" }, { type: "text", text: "Not logged in" }]);
  assert.deepEqual(parseMessages(init("a"), failed, unknown), [session, error("Not logged in")]);
});

test("not captured: a turn with only content that is left out on purpose is not an error", () => {
  const messages = [
    init("a"),
    { type: "system", subtype: "new_subtype" },
    { type: "rate_limit_event" },
    assistant([{ type: "thinking", thinking: "x" }, { type: "redacted_thinking", data: "x" }]),
    assistant([{ type: "text", text: "sub-agent text" }], "call-agent"),
    assistant([{ type: "new_block" }], "call-agent"),
    success(""),
  ];
  assert.deepEqual(parseMessages(...messages), [{ type: "session", sessionId: "a" }]);
});

test("not captured: a turn that is really empty is not an error", () => {
  const session = { type: "session", sessionId: "a" };
  for (const messages of [[], [success("")], [assistant([]), success("")], [assistant([text("")]), success("")]]) {
    assert.deepEqual(parseMessages(init("a"), ...messages), [session]);
  }
});

test("not captured: text that only the result has is kept, once", () => {
  assert.deepEqual(parseMessages(success("only here"), success("only here")), [text("only here")]);
  assert.deepEqual(parseMessages(assistant([{ type: "text", text: "earlier" }]), success("later")), [
    text("earlier"),
    text("later"),
  ]);
});

test("not captured: a reply that says the same thing twice keeps both texts", () => {
  const done = assistant([{ type: "text", text: "Done." }]);
  assert.deepEqual(parseMessages(done, done, success("Done.")), [text("Done."), text("Done.")]);
});

function replyWithId(uuid: string, reply: string, supersedes?: unknown) {
  return { ...assistant([{ type: "text", text: reply }]), uuid, supersedes };
}

test("not captured: a message that replaces earlier ones says so before its own text", () => {
  const messages = [replyWithId("m1", "Half an ans"), replyWithId("m2", "The answer", ["m1", "tool-result", 7, ""])];
  assert.deepEqual(parseMessages(...messages, success("The answer")), [
    { ...text("Half an ans"), messageId: "m1" },
    { type: "text-replaced", messageIds: ["m1", "tool-result"] },
    { ...text("The answer"), messageId: "m2" },
  ]);
});

test("not captured: a list of replaced messages that is empty or not a list is ignored", () => {
  for (const supersedes of [undefined, null, [], [7], "m1"]) {
    assert.deepEqual(parseMessages(replyWithId("m2", "Hi", supersedes)), [{ ...text("Hi"), messageId: "m2" }]);
  }
});

test("not captured: a replaced text that is still the result is sent again, one that was repeated is not", () => {
  const call = { type: "tool_use", id: "call", name: "Read", input: {} };
  const replacedByCall = { ...assistant([call]), uuid: "m2", supersedes: ["m1"] };
  const resent = parseMessages(replyWithId("m1", "Done."), replacedByCall, success("Done."));
  assert.deepEqual(resent.at(-1), text("Done."));
  const repeated = parseMessages(replyWithId("m1", "Done."), replyWithId("m2", "Done.", ["m1"]), success("Done."));
  assert.deepEqual(repeated.at(-1), { ...text("Done."), messageId: "m2" });
});

test("not captured: several results in one run each keep their own text", () => {
  const first = assistant([{ type: "text", text: "Started." }]);
  const second = assistant([{ type: "text", text: "Finished." }]);
  assert.deepEqual(parseMessages(init("a"), first, success("Started."), init("a"), second, success("Finished.")), [
    { type: "session", sessionId: "a" },
    text("Started."),
    text("Finished."),
  ]);
});

test("not captured: several blocks in one message keep their order", () => {
  const call = (id: string) => ({ type: "tool_use", id, name: "Read", input: { path: id } });
  const result = (id: string) => ({ type: "tool_result", tool_use_id: id, content: `content of ${id}` });
  const content = [{ type: "text", text: "Reading." }, call("one"), call("two")];
  assert.deepEqual(parseMessages(assistant(content), user([result("two"), result("one")])), [
    text("Reading."),
    { type: "tool-call", callId: "one", name: "Read", input: { path: "one" } },
    { type: "tool-call", callId: "two", name: "Read", input: { path: "two" } },
    { type: "tool-result", callId: "two", output: "content of two", isError: false },
    { type: "tool-result", callId: "one", output: "content of one", isError: false },
  ]);
});

test("not captured: a changed session id is reported, one that could be read as an option is not", () => {
  assert.deepEqual(parseMessages(init("a"), init("a"), init("b"), init("--version"), init(""), init(7)), [
    { type: "session", sessionId: "a" },
    { type: "session", sessionId: "b" },
  ]);
});

test("not captured: only the init message gives the session id", () => {
  const hook = { type: "system", subtype: "hook_started", session_id: "other" };
  const failure = { type: "result", subtype: "success", is_error: false, session_id: "other", result: "" };
  assert.deepEqual(parseMessages(hook, failure), []);
});

test("not captured: a sub-agent's tool calls are shown, its text is not", () => {
  const parent = "call-agent";
  const messages = [
    user([{ type: "text", text: "the sub-agent's prompt" }], parent),
    textDelta("sub-agent piece", parent),
    assistant([{ type: "text", text: "sub-agent text" }], parent),
    assistant([{ type: "tool_use", id: "inner", name: "Bash", input: { command: "ls" } }], parent),
    user([{ type: "tool_result", tool_use_id: "inner", content: "a.txt" }], parent),
  ];
  const toolEvents = [
    { type: "tool-call", callId: "inner", name: "Bash", input: { command: "ls" } },
    { type: "tool-result", callId: "inner", output: "a.txt", isError: false },
  ];
  assert.deepEqual(parseMessages(...messages), toolEvents);
  assert.deepEqual(parseMessages(...messages, success("sub-agent text")), [...toolEvents, text("sub-agent text")]);
});

const failedResults = {
  "an API error, which Claude reports with subtype success": {
    result: { subtype: "success", is_error: true, result: "Not signed in" },
    message: "Not signed in",
  },
  "an error subtype with a list of errors": {
    result: { subtype: "error_during_execution", is_error: true, errors: ["first", 7, "second"] },
    message: "first\nsecond",
  },
  "an error subtype without is_error": {
    result: { subtype: "error_max_turns" },
    message: "Claude Code ended the turn with an error (error_max_turns)",
  },
  "an error without any text": {
    result: { subtype: "success", is_error: true, result: "", errors: "wrong type" },
    message: "Claude Code ended the turn with an error (no details given)",
  },
};

for (const [name, { result, message }] of Object.entries(failedResults)) {
  test(`not captured: ${name} is an error event`, () => {
    assert.deepEqual(parseMessages({ type: "result", ...result }), [{ type: "error", message }]);
  });
}

const notLoggedIn = failedAssistant([{ type: "text", text: "Not logged in" }]);

test("not captured: text of an assistant message with an error field is an error, also without a result", () => {
  assert.deepEqual(parseMessages(notLoggedIn), [error("Not logged in")]);
});

test("not captured: a result that only repeats an error already sent adds nothing", () => {
  const results = [
    failure({ result: "Not logged in" }),
    failure({ result: "" }),
    failure({ subtype: "error_during_execution", errors: ["Not logged in"] }),
    success("Not logged in"),
  ];
  for (const result of results) assert.deepEqual(parseMessages(notLoggedIn, result), [error("Not logged in")]);
});

test("not captured: a failed result with something new after an error is still reported", () => {
  const cases: [result: unknown, message: string][] = [
    [failure({ result: "Server error" }), "Server error"],
    [failure({ subtype: "error_during_execution", errors: ["Not logged in", "Crashed"] }), "Crashed"],
    [{ type: "result", subtype: "error_max_turns" }, "Claude Code ended the turn with an error (error_max_turns)"],
  ];
  for (const [result, message] of cases) {
    assert.deepEqual(parseMessages(notLoggedIn, result), [error("Not logged in"), error(message)]);
  }
});

test("not captured: an error from before an earlier result does not hide a later failure without details", () => {
  const messages = [notLoggedIn, success("Recovered."), failure({ result: "" })];
  assert.deepEqual(parseMessages(...messages), [error("Not logged in"), text("Recovered."), error(withoutDetails)]);
});

test("not captured: a failure after a normal reply is reported, even if an earlier error was the same", () => {
  const fine = assistant([{ type: "text", text: "Fine." }]);
  for (const [result, message] of [["", withoutDetails], ["Not logged in", "Not logged in"]] as const) {
    assert.deepEqual(parseMessages(notLoggedIn, fine, failure({ result })), [
      error("Not logged in"),
      text("Fine."),
      error(message),
    ]);
  }
});

test("not captured: a failure after an earlier result is reported, even if an earlier error was the same", () => {
  const failed = failure({ result: "Not logged in" });
  const recovered = assistant([{ type: "text", text: "Recovered" }]);
  assert.deepEqual(parseMessages(notLoggedIn, failed, recovered, success("Recovered"), failed), [
    error("Not logged in"),
    text("Recovered"),
    error("Not logged in"),
  ]);
  assert.deepEqual(parseMessages(notLoggedIn, failed, failed), [error("Not logged in"), error("Not logged in")]);
  const joined = failure({ result: undefined, errors: ["a", "b"] });
  assert.deepEqual(parseMessages(joined, failure({ result: "a" })), [error("a\nb"), error("a")]);
});

test("not captured: a sub-agent message between an error and its result changes nothing", () => {
  const messages = [
    assistant([{ type: "text", text: "sub-agent text" }], "call-agent"),
    failedAssistant([{ type: "text", text: "sub-agent error" }], "call-agent"),
  ];
  for (const message of messages) {
    for (const result of ["Not logged in", ""]) {
      assert.deepEqual(parseMessages(notLoggedIn, message, failure({ result })), [error("Not logged in")]);
    }
    assert.deepEqual(parseMessages(message, failure({ result: "" })), [error(withoutDetails)]);
  }
});

test("not captured: an assistant error keeps the reply before it, and its own tool calls", () => {
  const reply = assistant([{ type: "text", text: "Half a reply" }]);
  const call = { type: "tool_use", id: "one", name: "Bash", input: {} };
  const cutOff = failedAssistant([call, { type: "text", text: "Connection lost" }]);
  assert.deepEqual(parseMessages(reply, cutOff, failure({ result: "Connection lost" })), [
    text("Half a reply"),
    { type: "tool-call", callId: "one", name: "Bash", input: {} },
    error("Connection lost"),
  ]);
});

test("not captured: an assistant error without text names the kind of error", () => {
  for (const content of [undefined, [], [{ type: "text", text: "" }]]) {
    assert.deepEqual(parseMessages(failedAssistant(content)), [
      error("Claude Code reported an error (authentication_failed)"),
    ]);
  }
});

test("not captured: without a usable error field, text stays text and a failed result is still an error", () => {
  const sameText = [{ type: "text", text: "Not logged in" }];
  for (const value of [undefined, null, "", 7, {}]) {
    const message = { ...assistant(sameText), error: value };
    assert.deepEqual(parseMessages(message, failure({ result: "Not logged in" })), [
      text("Not logged in"),
      error("Not logged in"),
    ]);
  }
});

test("not captured: a sub-agent's error text is not an error of the turn", () => {
  assert.deepEqual(parseMessages(failedAssistant([{ type: "text", text: "Not logged in" }], "call-agent")), []);
});

test("fixture: retries of an overloaded service are statuses before the reply", () => {
  assert.deepEqual(parse(fixtureLines("retry.jsonl")), [
    { type: "session", sessionId: "00000000-0000-4000-8000-000000000137" },
    status("Claude Code's request failed (overloaded, HTTP 529). Retry 1."),
    status("Claude Code's request failed (overloaded, HTTP 529). Retry 2."),
    { type: "text-delta", text: "ok" },
    { type: "text", text: "ok", messageId: "00000000-0000-4000-8000-000000000145" },
  ]);
});

test("fixture: retries without a network are statuses, not errors", () => {
  const retries = [1, 2, 3, 4, 5, 6, 7].map((attempt) =>
    status(`Claude Code's request failed (no response). Retry ${attempt}.`),
  );
  const [session, ...events] = parse(fixtureLines("no-network.jsonl"));
  assert.equal(session?.type, "session");
  assert.deepEqual(events, retries);
});

const retryMessages: [name: string, fields: object, message: string][] = [
  ["a category and a status", { error: "rate_limit", error_status: 429 }, "failed (rate limit, HTTP 429). Retrying."],
  ["an unknown category", { error: "unknown", error_status: 500 }, "failed (HTTP 500). Retrying."],
  ["a category but no response", { error: "server_error", error_status: null }, "failed (server error). Retrying."],
  ["no fields", {}, "failed. Retrying."],
  ["wrong types", { error: 7, error_status: "x", attempt: "1" }, "failed. Retrying."],
  ["only a count", { attempt: 1 }, "failed. Retry 1."],
];

for (const [name, fields, message] of retryMessages) {
  test(`not captured: a retry with ${name} is a status`, () => {
    const retry = { type: "system", subtype: "api_retry", ...fields };
    assert.deepEqual(parseMessages(retry), [status(`Claude Code's request ${message}`)]);
  });
}

test("not captured: a retry does not count as a reply", () => {
  const retry = { type: "system", subtype: "api_retry" };
  const events = parseMessages(init("a"), retry, { type: "new_event" });
  assert.deepEqual(events.at(-1), notUnderstoodReply);
});

test("not captured: a rate limit event is not an error", () => {
  const rateLimit = { type: "rate_limit_event", rate_limit_info: { status: "rejected" } };
  assert.deepEqual(parseMessages(rateLimit), []);
});

const deepBlock = `${"[".repeat(100_000)}{"1":1}${"]".repeat(100_000)}`;
const toolOutputs: [name: string, content: string | undefined, output: string][] = [
  ["a string", '"plain"', "plain"],
  ["an empty string", '""', ""],
  ["nothing", undefined, ""],
  ["null", "null", ""],
  ["an empty list", "[]", ""],
  ["text blocks", '[{"type":"text","text":"one"},{"type":"text","text":"two"}]', "one\ntwo"],
  ["a single text block", '{"type":"text","text":"one"}', "one"],
  ["an image", '[{"type":"image","source":{"type":"base64","data":"AAAA"}}]', "[image]"],
  ["a document", '[{"type":"document","source":{"type":"base64","data":"AAAA"}}]', "[document]"],
  ["an unknown block", '[{"type":"new","value":1}]', '{"type":"new","value":1}'],
  ["a text block without text", '[{"type":"text"}]', '{"type":"text"}'],
  ["mixed values", '["one",2,null,true,[3]]', "one\n2\nnull\ntrue\n[3]"],
  ["a number", "7", "7"],
  ["a block nested too deep to print", `[${deepBlock}]`, "[unreadable output]"],
];

for (const [name, content, output] of toolOutputs) {
  test(`not captured: a tool result with ${name} becomes text`, () => {
    const contentField = content === undefined ? "" : `,"content":${content}`;
    const line = `{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"one"${contentField}}]}}`;
    const events = parse([line]).filter(({ type }) => type !== "image");
    assert.deepEqual(events, [{ type: "tool-result", callId: "one", output, isError: false }]);
  });
}

test("not captured: a tool call without input gets an empty one", () => {
  assert.deepEqual(parseMessages(assistant([{ type: "tool_use", id: "one", name: "Stop" }])), [
    { type: "tool-call", callId: "one", name: "Stop", input: {} },
  ]);
});

test("not captured: lines that are not a JSON object are ignored", () => {
  const lines = ["", "   ", "\r", "plain text", "null", "7", '"text"', "[]", "{}", '{"type":"assist', "\u0000", "}{"];
  assert.deepEqual(pushAndFlush(lines).pushed, []);
});

test("not captured: unknown types, missing fields and wrong types are ignored", () => {
  const wrongValues = [undefined, null, 7, "text", true, [], {}, [null], [[]], ["text"], [{}], [{ type: 7 }]];
  const messages = [
    { type: "new_event", text: "x" },
    { type: "constructor" },
    { type: 7 },
    { type: "system" },
    { type: "result" },
    { type: "stream_event" },
    ...["system", "stream_event", "assistant", "user"].flatMap((type) =>
      wrongValues.map((value) => ({ type, subtype: value, event: value, message: value, session_id: value })),
    ),
    ...wrongValues.flatMap((value) => [assistant(value), user(value)]),
    ...[null, 7, "", {}].flatMap((value) => [
      init(value),
      textDelta(value),
      success(value),
      assistant([{ type: "text", text: value }]),
      assistant([{ type: "tool_use", id: value, name: "Bash", input: {} }]),
      assistant([{ type: "tool_use", id: "one", name: value, input: {} }]),
      user([{ type: "tool_result", tool_use_id: value, content: "x" }]),
    ]),
    { type: "stream_event", event: { type: "content_block_delta" } },
    { type: "stream_event", event: { type: "content_block_delta", delta: { type: "input_json_delta", text: "x" } } },
    { type: "stream_event", event: { type: "new_event", delta: { type: "text_delta", text: "x" } } },
    assistant([{ type: "thinking", thinking: "x" }, { type: "new_block", text: "x" }]),
  ];
  for (const line of messages.map((message) => JSON.stringify(message))) {
    assert.deepEqual(pushAndFlush([line]).pushed, [], line);
  }
});

const messageStart = JSON.stringify({ type: "stream_event", event: { type: "message_start" } });
const piece = (text: string, parent: string | null = null) =>
  JSON.stringify({
    type: "stream_event",
    parent_tool_use_id: parent,
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  });
const wholeText = (text: string) => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } });
const result = (text: string) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: text });

const endingsAfterStop: Record<string, { lines: string[]; shown: string[] }> = {
  "nothing more": { lines: [], shown: ["Half an"] },
  "the whole text": { lines: [wholeText("Half an")], shown: ["Half an"] },
  "a longer whole text": { lines: [wholeText("Half an answer")], shown: ["Half an answer"] },
  "the whole text and a result": { lines: [wholeText("Half an"), result("Half an")], shown: ["Half an"] },
  "only a result": { lines: [result("Half an")], shown: ["Half an"] },
};

for (const [name, { lines, shown }] of Object.entries(endingsAfterStop)) {
  test(`not captured: a text that Stop cut off is kept once when Claude then prints ${name}`, () => {
    const parser = createClaudeParser();
    const events = [messageStart, piece("Half "), piece("an"), ...lines].flatMap((line) => parser.push(line));
    events.push(...(parser.flush?.({ stoppedByUser: true }) ?? []));
    assert.deepEqual(events.flatMap((event) => (event.type === "text" ? [event.text] : [])), shown);
    assert.ok(events.every(({ type }) => type !== "error"));
  });
}

test("not captured: an unfinished text comes before the error that ended it", () => {
  const failed = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Overloaded"] });
  const { pushed, flushed } = pushAndFlush([messageStart, piece("Half"), failed]);
  assert.deepEqual([...pushed, ...flushed].map(({ type }) => type), ["text-delta", "text", "error"]);
});

test("not captured: a message that starts again replaces the unfinished one, and blank or sub-agent text is not kept", () => {
  const textsOf = (lines: string[]) =>
    pushAndFlush(lines).flushed.flatMap((event) => (event.type === "text" ? [event.text] : []));
  assert.deepEqual(textsOf([messageStart, piece("First"), messageStart, piece("Second")]), ["Second"]);
  assert.deepEqual(textsOf([messageStart, piece("First"), messageStart]), ["First"]);
  assert.deepEqual(textsOf([messageStart, piece(" \n")]), []);
  assert.deepEqual(textsOf([messageStart, piece("Inner", "toolu_1")]), []);
});
