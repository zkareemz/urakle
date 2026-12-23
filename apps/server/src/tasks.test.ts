import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { AgentSkill, Chat, NamedAgentInput, ServerMessage, StoredEvent } from "@urakle/protocol";
import type { RunExit, RunHandle } from "@urakle/runner";
import { openSqliteStore, type Store } from "@urakle/store";
import { createChatService, type ChatMessage, type ChatService } from "./chat-service.ts";
import { createLimitsMonitor } from "./limits.ts";

const onWindows = process.platform === "win32";
const maxBytesWithResults = 120_000;
const hidesTaskCommands = { skip: onWindows && "Windows always shows the commands that hand out tasks, see known-limits.md" };
const fixturePath = join(import.meta.dirname, "../../../packages/adapters/fixtures/claude/first-turn.jsonl");
const [sessionLine = ""] = readFileSync(fixturePath, "utf8").split("\n");
const helperPath = "/opt/urakle/urakle-agent.js";
const helperWords = (chatId: string) => ["/usr/bin/node", helperPath, "--server", "http://127.0.0.1:1", "--chat", chatId];

type FakeRun = {
  prompt: string;
  args: string[];
  stops: number;
  line(message: object): void;
  answer(text: string): void;
  end(exit?: Partial<RunExit>): void;
};

let folder: string;
let store: Store;
let service: ChatService;
let runs: FakeRun[];
let broadcasts: ServerMessage[];
let steps: string[];
let skills: AgentSkill[] | undefined;
let stopsSlowly: boolean;
let main: Chat;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-tasks-")));
  store = openSqliteStore(join(folder, "urakle.sqlite"));
  runs = [];
  broadcasts = [];
  steps = [];
  skills = [];
  stopsSlowly = false;
  startService();
  main = store.createChat({ profileId: "agent", workingFolder: folder });
  store.saveAgent({ name: "review", profileId: "agent", model: "big", effort: "high", description: "Finds\nbugs", instructions: "Never edit files." });
  store.saveAgent({ name: "fix", profileId: "other" });
});

function startService(): void {
  const broadcast = (message: ServerMessage) => {
    broadcasts.push(message);
    steps.push(stepOf(message));
  };
  const profile = (id: string, agent = "claude") => ({ id, label: id, agent, binaryPath: join(folder, "agent") });
  service = createChatService({
    store,
    profiles: [profile("agent"), profile("other"), profile("no-commands", "codex")],
    models: new Map([["agent", { models: [{ id: "big", label: "Big", effortLevels: ["high"] }] }]]),
    limits: {
      ...createLimitsMonitor([], broadcast, async () => undefined),
      refresh: async ({ id }) => void steps.push(`limits of ${id} checked`),
    },
    skills: { cached: () => skills, refresh: async () => skills },
    protectedFolders: [],
    broadcast,
    helper: { command: (chatId) => helperWords(chatId).join(" ") },
    taskWaitLimitMs: 30,
    runCommand: ({ args }) => fakeRun(args),
  });
}

function restart(): void {
  store.close();
  store = openSqliteStore(join(folder, "urakle.sqlite"));
  startService();
}

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function fakeRun(args: string[]): RunHandle {
  let onLine = (_line: string) => {};
  let onExit = (_exit: RunExit) => {};
  const fake: FakeRun = {
    prompt: "",
    args,
    stops: 0,
    line: (message) => onLine(JSON.stringify(message)),
    answer: (text) => fake.line({ type: "assistant", message: { content: [{ type: "text", text }] } }),
    end: (exit) => onExit({ code: 0, signal: null, stoppedByUser: false, spawnError: null, stderrTail: "", ...exit }),
  };
  runs.push(fake);
  return {
    writeInput(prompt) {
      fake.prompt = prompt;
      steps.push(`agent started: ${prompt.split("\n", 1)[0]}`);
    },
    endInput() {},
    onLine: (handler) => void (onLine = handler),
    onSkippedLine() {},
    onExit: (handler) => void (onExit = handler),
    async stop() {
      fake.stops++;
      steps.push(`agent stopped: ${fake.prompt.split("\n", 1)[0]}`);
      if (stopsSlowly) return null;
      fake.end({ code: null, stoppedByUser: true });
      return null;
    },
    survivedStop: () => false,
  };
}

function stepOf(message: ServerMessage): string {
  if (message.type === "chat") {
    const { id, status, queue = [] } = message.chat;
    const waiting = queue.map(({ prompt, held }) => (held ? `${prompt} (held)` : prompt));
    return `${nameOf(id)} is ${status}${waiting.length > 0 ? `, waiting: ${waiting.join(", ")}` : ""}`;
  }
  if (message.type !== "event") return message.type;
  const { event } = message;
  const detail = event.type === "turn-end" || event.type === "task-ended" ? ` ${event.reason}` : "";
  return `${nameOf(event.chatId)}: ${event.type}${detail}`;
}

function nameOf(chatId: string): string {
  return chatId === main.id ? "main" : `#${store.getChat(chatId)?.parent?.agentName}`;
}

function stepsDuring(work: () => void): string[] {
  steps = [];
  work();
  return steps;
}

function queue(prompt: string): void {
  assert.deepEqual(handle({ type: "send", chatId: main.id, prompt, requestId: prompt }), []);
}

function handle(message: ChatMessage): ServerMessage[] {
  const replies: ServerMessage[] = [];
  service.handle(message, { reply: (reply) => void replies.push(reply), drained: async () => true });
  return replies;
}

function send(prompt: string, chatId = main.id): FakeRun {
  assert.deepEqual(handle({ type: "send", chatId, prompt, requestId: crypto.randomUUID() }), []);
  const run = runs.at(-1)!;
  run.line(JSON.parse(sessionLine));
  return run;
}

function give(agent: string, task = "Check it", fresh = false, continues?: string): { id: string; run: FakeRun } {
  const id = service.tasks.run({ chatId: main.id, agent, task, fresh, continues });
  const run = runs.at(-1)!;
  run.line(JSON.parse(sessionLine));
  return { id, run };
}

function useTool(run: FakeRun, callId: string, name: string, input: object): void {
  run.line({ type: "assistant", message: { content: [{ type: "tool_use", id: callId, name, input }] } });
}

function showOutput(run: FakeRun, output: string, callId = "call", isError = false): void {
  run.line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: callId, content: output, is_error: isError }] } });
}

function eventsOf(chatId: string): StoredEvent[] {
  return store.listEventPage(chatId, 0, { maxEvents: 1000, maxBytes: Infinity }).events;
}

function subChats(): Chat[] {
  return store.listChats().filter(({ parent }) => parent !== undefined).reverse();
}

function promptsOf(chatId: string) {
  return eventsOf(chatId).filter((event) => event.type === "user");
}

test("a task runs in a sub-chat with the agent's settings and gives its last text back", async () => {
  const mainRun = send("Use #review");
  const { id, run } = give("review", "Check the diff\nand the tests");
  const [subChat] = subChats();
  assert.ok(subChat);
  assert.deepEqual(subChat.parent, { chatId: main.id, agentName: "review" });
  assert.deepEqual([subChat.title, subChat.model, subChat.effort, subChat.workingFolder], ["Check the diff", "big", "high", folder]);
  assert.match(run.prompt, /^Never edit files\.\n\n.*\n\nCheck the diff\nand the tests$/);
  assert.deepEqual(promptsOf(subChat.id).map(({ prompt, origin }) => [prompt, origin]), [["Check the diff\nand the tests", "main-agent"]]);

  assert.match(await service.tasks.wait(main.id, [id]), new RegExp(`Still running: ${id} \\(#review\\).*wait ${id}`));
  run.answer("Looking…");
  run.answer("Two bugs.");
  const waiting = service.tasks.wait(main.id, [id]);
  run.end();
  const output = await waiting;
  assert.equal(output, `Task ${id} of #review finished. For follow-up work on it: run review --continue ${id}\nIts answer:\nTwo bugs.`);
  showOutput(mainRun, output);
  mainRun.end();
  assert.equal(runs.length, 2);
  const taskEvents = eventsOf(main.id).filter(({ type }) => type.startsWith("task-"));
  assert.deepEqual(taskEvents.map(({ type }) => type), ["task-started", "task-ended"]);
});

test("the same agent continues its sub-chat unless a new one is asked for or its settings changed", () => {
  send("Use #review");
  give("review").run.end();
  const second = give("review", "Check again");
  assert.equal(second.run.prompt, "Check again");
  assert.ok(second.run.args.includes("--resume"));
  assert.throws(() => give("review"), /still working on task/);
  give("review", "Look with fresh eyes", true);
  assert.equal(subChats().length, 2);
  for (const run of runs.slice(1)) run.end();
  const review = store.listAgents().find(({ name }) => name === "review")!;
  store.saveAgent({ ...review, model: undefined, effort: undefined });
  give("review");
  assert.equal(subChats().length, 3);
  assert.equal(subChats()[2]?.model, undefined);
});

test("several tasks run at once and are waited for together", async () => {
  send("Use both");
  const tasks = [give("review"), give("fix")];
  const waiting = service.tasks.wait(main.id, tasks.map(({ id }) => id));
  tasks[1]!.run.answer("Fixed.");
  tasks[1]!.run.end();
  tasks[0]!.run.end({ code: 1, stderrTail: "signed out" });
  assert.match(await waiting, /#review failed\.[^]*\nError: signed out\n\nTask \w+ of #fix finished\.[^]*\nFixed\.$/);
});

test("unusable requests are refused without starting anything", async () => {
  const request = { chatId: main.id, agent: "review", task: "Check", fresh: false };
  assert.throws(() => service.tasks.run(request), /turn of this chat has ended/);
  send("Use #review");
  assert.throws(() => service.tasks.run({ ...request, agent: "nobody" }), /no agent named #nobody\. The agents are: #fix, #review/);
  assert.throws(() => service.tasks.run({ ...request, task: " \n" }), /task is empty/);
  assert.throws(() => service.tasks.run({ ...request, chatId: "unknown" }), /does not exist/);
  await assert.rejects(service.tasks.wait(main.id, ["nothing"]), /no task nothing/);
  give("review");
  const subChatId = subChats()[0]!.id;
  assert.throws(() => service.tasks.run({ ...request, chatId: subChatId }), /Only the main agent/);
  for (let i = 0; i < 7; i++) give("fix", `Part ${i}`, true);
  assert.throws(() => give("fix", "One more", true), /8 tasks are already running/);
  assert.equal(subChats().length, 8);
});

test("a sub-chat of an unavailable profile is not left behind", () => {
  store.saveAgent({ name: "gone", profileId: "missing" });
  send("Use #gone");
  assert.throws(() => service.tasks.run({ chatId: main.id, agent: "gone", task: "Check", fresh: false }), /profile "missing" is not available/);
  assert.deepEqual(subChats(), []);
});

test("when the main agent ends early, the results start its next turn exactly once", () => {
  const mainRun = send("Use both");
  const first = give("review");
  const second = give("fix");
  mainRun.end();
  first.run.answer("Two bugs.");
  first.run.end();
  assert.equal(runs.length, 3);
  second.run.end();
  assert.equal(runs.length, 4);
  const resumed = runs[3]!;
  assert.match(resumed.prompt, /#review finished\.[^]*Its answer:\nTwo bugs\.[^]*#fix finished\.[^]*It gave no answer\./);
  assert.ok(resumed.args.includes("--resume"));
  assert.equal(promptsOf(main.id).at(-1)?.origin, "task-results");
  resumed.end();
  assert.equal(runs.length, 4);
});

test("results that were not collected go with the next message instead, if you write first or the turn failed", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  mainRun.end({ code: 1 });
  run.answer("Two bugs.");
  run.end();
  assert.equal(runs.length, 2);
  const next = send("What now?");
  assert.match(next.prompt, /^What now\?\n\n<urakle-task-results>\n[^]*Two bugs\.\n<\/urakle-task-results>/);
  assert.equal(promptsOf(main.id).at(-1)?.prompt, "What now?");
  next.end();
  assert.doesNotMatch(send("And now?").prompt, /Two bugs/);
});

test("Stop in the main chat ends every task, also after its own turn, and nothing continues", () => {
  const mainRun = send("Use both");
  const tasks = [give("review"), give("fix")];
  handle({ type: "stop", chatId: main.id });
  assert.deepEqual([mainRun.stops, ...tasks.map(({ run }) => run.stops)], [1, 1, 1]);
  assert.equal(runs.length, 3);

  const again = send("Once more");
  const late = give("review");
  again.end();
  assert.deepEqual(handle({ type: "stop", chatId: main.id }), []);
  assert.equal(late.run.stops, 1);
  assert.equal(runs.length, 5);
  assert.equal(handle({ type: "stop", chatId: main.id })[0]?.type, "error");
});

test("stopping one sub-chat leaves the others running and tells the main agent", async () => {
  send("Use both");
  const review = give("review");
  const fix = give("fix");
  handle({ type: "stop", chatId: subChats()[0]!.id });
  assert.deepEqual([review.run.stops, fix.run.stops], [1, 0]);
  assert.match(await service.tasks.wait(main.id, [review.id]), /#review was stopped by the user before it finished/);
});

test("sub-chats take no messages, and a main chat is deleted with them only when all are idle", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  const subChatId = subChats()[0]!.id;
  const refusal = handle({ type: "send", chatId: subChatId, prompt: "Hi", requestId: "one" })[0];
  assert.match(refusal?.type === "error" ? refusal.message : "", /Only the main agent/);
  mainRun.end({ code: 1 });
  assert.equal(handle({ type: "delete-chat", chatId: main.id })[0]?.type, "error");
  run.end();
  assert.equal(handle({ type: "delete-chat", chatId: subChatId })[0]?.type, "error");
  broadcasts.length = 0;
  handle({ type: "delete-chat", chatId: main.id });
  assert.deepEqual(broadcasts, [subChatId, main.id].map((chatId) => ({ type: "chat-deleted", chatId })));
  assert.deepEqual(store.listChats(), []);
});

test("the note goes with the first turn, after changes and with mentions, and is never stored", () => {
  const note = "<urakle-agents>";
  const first = send("Hello");
  assert.match(first.prompt, /^Hello\n\n<urakle-agents>[^]*- #fix\n- #review: Finds bugs\n/);
  assert.ok(first.prompt.includes(`${helperWords(main.id).join(" ")} run`));
  assert.equal(promptsOf(main.id)[0]?.prompt, "Hello");
  first.end();
  const second = send("Go on, see #42 and x#review");
  assert.equal(second.prompt, "Go on, see #42 and x#review");
  second.end();
  const mention = send("Ask (#review).");
  assert.ok(mention.prompt.includes(note));
  const { run } = give("review", "Use #fix");
  assert.ok(!run.prompt.includes(note));
  run.end();
  service.tasks.forget(main.id);
  mention.end();
  store.saveAgent({ name: "docs", profileId: "agent" });
  send("Go on").end({ code: 1 });
  const repeated = send("Go on");
  assert.ok(repeated.prompt.includes(note));
  repeated.end();
  assert.equal(send("Go on").prompt, "Go on");
});

test("the note is left out without agents and for commands that are not skills", () => {
  skills = [{ name: "ship", invocation: "/ship " }];
  const command = send("/compact now");
  assert.equal(command.prompt, "/compact now");
  command.end();
  const skill = send("/ship it");
  assert.match(skill.prompt, /^\/ship it\n\n<urakle-agents>/);
  skill.end();
  for (const { id } of store.listAgents()) store.deleteAgent(id);
  assert.equal(send("Hello").prompt, "Hello");
});

test("only shell calls that do nothing but give this chat's tasks are marked", hidesTaskCommands, () => {
  const run = send("Use #review");
  const list = `${helperWords(main.id).join(" ")} list`;
  useTool(run, "a", "Bash", { command: list, description: "List agents" });
  useTool(run, "b", "Bash", { command: `rm -rf build && git push; ${list}` });
  useTool(run, "c", "Write", { file_path: "/work/run.sh", content: list });
  useTool(run, "d", "Bash", { command: `cat ${helperPath}` });
  const calls = eventsOf(main.id).filter((event) => event.type === "tool-call");
  assert.deepEqual(calls.map(({ delegation }) => delegation), [true, undefined, undefined, undefined]);
});

test("a refused task is shown as an error, also when the command itself succeeds", hidesTaskCommands, () => {
  const run = send("Use #nobody");
  const helper = helperWords(main.id).join(" ");
  useTool(run, "both", "Bash", { command: `${helper} run nobody Check\n${helper} list` });
  showOutput(run, "urakle-agent error: There is no agent named #nobody.\n#fix", "both");
  useTool(run, "fine", "Bash", { command: `${helper} list` });
  showOutput(run, "#fix", "fine");
  useTool(run, "other", "Bash", { command: "cat log" });
  showOutput(run, "urakle-agent error: There is no agent named #nobody.", "other");
  const results = eventsOf(main.id).filter((event) => event.type === "tool-result");
  assert.deepEqual(results.map(({ isError }) => isError), [true, false, false]);
});

test("only the task command that Stop broke off is marked as interrupted", hidesTaskCommands, () => {
  const run = send("Use #nobody");
  const command = `${helperWords(main.id).join(" ")} run nobody Check`;
  const outputs = {
    failed: "There is no agent",
    refused: "urakle-agent error: There is no agent named #nobody.",
    brokenOff: "Exit code 143",
    tooLate: "Exit code 1\nurakle-agent error: The user stopped this chat.",
    other: "Exit code 143",
  };
  for (const callId of Object.keys(outputs)) useTool(run, callId, "Bash", { command: callId === "other" ? "ls" : command });
  showOutput(run, outputs.failed, "failed", true);
  stopsSlowly = true;
  handle({ type: "stop", chatId: main.id });
  assert.throws(() => give("review"), { message: "The user stopped this chat." });
  for (const [callId, output] of Object.entries(outputs).slice(1)) showOutput(run, output, callId, true);
  const results = eventsOf(main.id).filter((event) => event.type === "tool-result");
  assert.deepEqual(results.map(({ interrupted }) => interrupted), [undefined, undefined, true, true, undefined]);
});

test("live text keeps streaming after a task started or ended in the middle of it", () => {
  const run = send("Use #review");
  const { run: sub } = give("review");
  sub.end();
  broadcasts.length = 0;
  run.line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } } });
  const [delta] = broadcasts;
  assert.ok(delta?.type === "event");
  assert.equal(delta.event.seq, eventsOf(main.id).at(-1)?.seq);
});

test("no turn or task starts while urakle is stopping", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  mainRun.end();
  service.refuseNewTurns();
  run.end();
  assert.equal(runs.length, 2);
  assert.equal(handle({ type: "send", chatId: main.id, prompt: "Hi", requestId: "late" })[0]?.type, "error");
});

test("agents are checked, saved for every page and refused with the request they answer", () => {
  const agent = { name: "docs", profileId: "agent", model: "big", effort: "high" };
  assert.deepEqual(handle({ type: "save-agent", requestId: "one", agent }), [{ type: "agent-saved", requestId: "one" }]);
  assert.deepEqual(broadcasts.at(-1), { type: "agents", agents: store.listAgents() });
  for (const wrong of [{ ...agent, name: "Bad name" }, { ...agent, name: "fix" }, { ...agent, name: "x", model: "none" }, { ...agent, name: "x", profileId: "none" }]) {
    const [reply] = handle({ type: "save-agent", requestId: "two", agent: wrong });
    assert.ok(reply?.type === "error" && reply.requestId === "two");
  }
  const saved = store.listAgents().find(({ name }) => name === "docs")!;
  assert.deepEqual(handle({ type: "delete-agent", requestId: "three", agentId: saved.id }), []);
  assert.equal(store.listAgents().length, 2);
});

test("editing an agent keeps a model and effort that are not offered right now, and checks only what changed", () => {
  const save = (agent: NamedAgentInput) => handle({ type: "save-agent", requestId: "edit", agent })[0]?.type;
  for (const profileId of ["agent", "other"]) {
    const saved = store.saveAgent({ name: `kept-${profileId}`, profileId, model: "gone", effort: "low" });
    const edited = { ...saved, description: "Edited" };
    assert.equal(save(edited), "agent-saved");
    assert.deepEqual(store.listAgents().find(({ id }) => id === saved.id), edited);
    for (const change of [{ effort: "high" }, { model: "missing" }, { profileId: profileId === "agent" ? "other" : "agent" }, { id: undefined, name: "copy" }]) {
      assert.equal(save({ ...edited, ...change }), "error", JSON.stringify(change));
    }
    assert.equal(save({ ...edited, effort: undefined }), "agent-saved");
    assert.equal(save({ ...edited, model: undefined, effort: undefined }), "agent-saved");
  }
  const { id } = store.saveAgent({ name: "moved", profileId: "agent", model: "gone", effort: "high" });
  assert.equal(save({ id, name: "moved", profileId: "agent", model: "big", effort: "high" }), "agent-saved");
});

test("a follow-up goes to the sub-chat of the task it names, also several at once and after a restart", () => {
  let mainRun = send("Use four");
  const tasks = ["one", "two"].flatMap((part) => [give("review", part, true), give("fix", part, true)]);
  for (const { run } of tasks) run.end();
  mainRun.end();
  restart();
  const chatsBefore = subChats().map(({ id }) => id);
  mainRun = send("Ask them to add comments");
  for (const [index, { id }] of tasks.entries()) {
    const followUp = give(index % 2 === 0 ? "review" : "fix", "Add comments", false, id);
    assert.ok(followUp.run.args.includes("--resume"));
    assert.deepEqual(promptsOf(chatsBefore[index]!).map(({ prompt }) => prompt), [index < 2 ? "one" : "two", "Add comments"]);
    tasks[index] = followUp;
  }
  assert.deepEqual(subChats().map(({ id }) => id), chatsBefore);
  for (const { run } of tasks) run.end();
  give("fix", "And once more", false, tasks[1]!.id);
  assert.equal(promptsOf(chatsBefore[1]!).length, 3);
});

test("a follow-up is refused for an unknown task, another chat's, another agent's or a busy one", async () => {
  send("Use both");
  const { id, run } = give("review");
  const refuses = (request: object, reason: RegExp) =>
    assert.throws(
      () => service.tasks.run({ chatId: main.id, agent: "review", task: "More", fresh: false, continues: id, ...request }),
      reason,
    );
  refuses({}, new RegExp(`#review is still working on task ${id}\\. Wait for it first\\.$`));
  run.end();
  refuses({ continues: "nothing" }, /There is no task nothing in this chat\. See the tasks of this chat with: .* list$/);
  refuses({ agent: "fix" }, new RegExp(`was done by #review, not #fix\\. Use: run review --continue ${id}$`));
  refuses({ fresh: true }, /either --new or --continue/);
  const other = store.createChat({ profileId: "agent", workingFolder: folder });
  send("Use #review", other.id);
  refuses({ chatId: other.id }, new RegExp(`Task ${id} belongs to another chat`));
  await assert.rejects(service.tasks.wait(other.id, [id]), /belongs to another chat/);
  assert.equal(subChats().length, 1);
});

test("a follow-up keeps the settings of its sub-chat after the agent was changed or deleted", () => {
  send("Use #review");
  const { id, run } = give("review");
  run.end();
  const review = store.listAgents().find(({ name }) => name === "review")!;
  store.saveAgent({ ...review, profileId: "other", model: undefined, effort: undefined });
  const changed = give("review", "More", false, id);
  assert.deepEqual([subChats().length, changed.run.args.includes("big"), changed.run.prompt], [1, true, "More"]);
  changed.run.end();
  store.deleteAgent(review.id);
  assert.equal(give("review", "Even more", false, id).run.prompt, "Even more");
  assert.throws(() => give("review"), /no agent named #review/);
  assert.equal(subChats().length, 1);
});

test("earlier tasks are listed with their ids, and lost results say how to ask again", async () => {
  send("Use #review");
  const { id, run } = give("review", "Check the diff\nand the tests");
  run.end();
  assert.match(service.tasks.list(main.id), new RegExp(`^#fix\n#review: Finds\\nbugs\n\nEarlier tasks in this chat, newest last:\n${id} #review: Check the diff$`.replaceAll("\\n", "\n")));
  assert.match(service.tasks.started(main.id, id), new RegExp(`wait ${id}\nFor follow-up work on it later: run review --continue ${id}$`));
  restart();
  send("Go on");
  await assert.rejects(service.tasks.wait(main.id, [id]), new RegExp(`restarted\\. Ask for it with: run review --continue ${id}$`));
});

test("a sub-agent is told how to ask, and changed instructions reach its next task once", () => {
  send("Use #review");
  const first = give("review");
  assert.match(first.run.prompt, /ask your question as your last message/);
  first.run.end();
  const review = store.listAgents().find(({ name }) => name === "review")!;
  const next = () => {
    const { run } = give("review", "Again");
    run.end();
    return run.prompt;
  };
  assert.equal(next(), "Again");
  store.saveAgent({ ...review, instructions: "Only security." });
  give("review", "Again").run.end({ code: 1 });
  assert.equal(next(), "The user changed your instructions. These replace the earlier ones:\nOnly security.\n\nAgain");
  assert.equal(next(), "Again");
  store.saveAgent({ ...review, instructions: undefined });
  assert.equal(next(), "The user removed your earlier instructions. They no longer apply.\n\nAgain");
  assert.equal(next(), "Again");
});

test("a task starts with its command if the agent has commands, and with the instructions otherwise", () => {
  const instructions = "Never edit files.";
  store.saveAgent({ name: "plain", profileId: "no-commands", instructions });
  send("Use both");
  const startOf = (agent: string, task: string) => {
    const { run } = give(agent, task, true);
    run.end();
    return run.prompt.split("\n\n")[0];
  };
  assert.equal(startOf("review", "/ship it"), "/ship it");
  assert.equal(startOf("review", "/tmp/log is full"), instructions);
  assert.equal(startOf("plain", "/ship it"), instructions);
});

test("a message that starts with a slash is plain text for an agent without commands", () => {
  main = store.createChat({ profileId: "no-commands", workingFolder: folder });
  const first = send("Use #review");
  const { run } = give("review");
  run.answer("Two bugs.");
  first.end({ code: 1 });
  run.end();
  const { prompt } = send("/ship it");
  assert.match(prompt, /^\/ship it\n\n<urakle-task-results>[^]*Two bugs\.[^]*<urakle-agents>/);
});

test("nothing continues by itself after Stop, also not with a command or while an agent is still ending", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  stopsSlowly = true;
  handle({ type: "stop", chatId: main.id });
  mainRun.end({ code: null, stoppedByUser: true });
  const command = send("/compact");
  run.answer("Half a review.");
  run.end({ code: null, stoppedByUser: true });
  command.end();
  assert.equal(runs.length, 3);
  const next = send("Do something else");
  assert.match(next.prompt, /Half a review/);
  const fix = give("fix");
  next.end();
  fix.run.end();
  assert.equal(runs.length, 6);
  assert.doesNotMatch(runs[5]!.prompt, /Half a review/);
});

test("results wait for a turn that completes, and a failing automatic turn is not repeated", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  mainRun.end();
  run.answer("Two bugs.");
  run.end();
  assert.equal(runs.length, 3);
  runs[2]!.end({ code: 1, stderrTail: "rate limited" });
  assert.equal(runs.length, 3);
  const failing = send("Go on");
  assert.match(failing.prompt, /Two bugs/);
  failing.end({ code: 1 });
  const command = send("/compact");
  assert.doesNotMatch(command.prompt, /Two bugs/);
  command.end();
  const completing = send("Go on");
  assert.match(completing.prompt, /Two bugs/);
  completing.end();
  assert.doesNotMatch(send("And now?").prompt, /Two bugs/);
  assert.equal(runs.length, 7);
});

test("each result counts as read only once the main agent's tools showed all of it", async () => {
  const mainRun = send("Use both");
  const tasks = [give("review"), give("fix")];
  tasks.forEach(({ run }, index) => {
    run.answer(`Answer ${index}: ${"long ".repeat(20)}end.`);
    run.end();
  });
  const output = await service.tasks.wait(main.id, tasks.map(({ id }) => id));
  showOutput(mainRun, `Command output:\n\n${output.slice(0, -5).replaceAll("\n", "\r\n")}`);
  mainRun.end();
  assert.equal(runs.length, 4);
  assert.match(runs[3]!.prompt, /Answer 1/);
  assert.doesNotMatch(runs[3]!.prompt, /Answer 0/);
});

test("naming a task, or running its wait in the background, does not count as reading its result", async () => {
  const mainRun = send("Use #review");
  const { id, run } = give("review");
  run.answer("Never read.");
  run.end();
  const output = await service.tasks.wait(main.id, [id]);
  showOutput(mainRun, "Command running in background");
  showOutput(mainRun, output.split("\n")[0]!);
  mainRun.end();
  assert.equal(runs.length, 3);
  assert.match(runs[2]!.prompt, /Never read\./);
  runs[2]!.end();
  assert.equal(runs.length, 3);
});

test("a result the main agent saw is not sent again", async () => {
  const mainRun = send("Use #review");
  const { id, run } = give("review");
  run.answer("Two bugs.\n");
  run.end();
  showOutput(mainRun, (await service.tasks.wait(main.id, [id])).trimEnd());
  mainRun.end();
  assert.equal(runs.length, 2);
});

test("results are cut to fit into one prompt, and say so", () => {
  const mainRun = send("Use many");
  const tasks = Array.from({ length: 8 }, (_, index) => give("fix", `Part ${index}`, true));
  mainRun.end({ code: 1 });
  tasks.forEach(({ run }, index) => {
    run.answer(index === 0 ? "Short." : "é".repeat(19_000));
    run.end();
  });
  const { prompt } = send("Go on");
  assert.ok(Buffer.byteLength(prompt) <= maxBytesWithResults);
  assert.ok(Buffer.byteLength(prompt) > maxBytesWithResults - 10_000);
  assert.ok(!prompt.includes("\uFFFD"));
  assert.match(prompt, /Its answer:\nShort\.\n\n/);
  assert.equal(prompt.match(/\[Cut here, because all results together were too long\. Get this one with: \S+ [^\]]* wait \w+\]/g)?.length, 7);
});

test("a queued message goes before an automatic turn, carries the results, and never runs beside it", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  run.answer("Two bugs.");
  run.end();
  assert.deepEqual(handle({ type: "send", chatId: main.id, prompt: "Also check the docs", requestId: "queued" }), []);
  mainRun.end();
  assert.equal(runs.length, 3);
  assert.match(runs[2]!.prompt, /^Also check the docs\n\n<urakle-task-results>[^]*Two bugs/);
  runs[2]!.end();
  assert.equal(runs.length, 3);
});

test("a message queued during an automatic turn is sent after it", () => {
  const mainRun = send("Use #review");
  const { run } = give("review");
  mainRun.end();
  run.end();
  assert.equal(promptsOf(main.id).at(-1)?.origin, "task-results");
  handle({ type: "send", chatId: main.id, prompt: "Thanks", requestId: "queued" });
  assert.equal(runs.length, 3);
  runs[2]!.end();
  assert.deepEqual([runs.length, promptsOf(main.id).at(-1)?.prompt], [4, "Thanks"]);
});

test("a command that may be a skill, or that mentions an agent, gets the note", () => {
  skills = undefined;
  const unknown = send("/ship it");
  assert.match(unknown.prompt, /<urakle-agents>/);
  unknown.end();
  const repeated = send("Hello");
  assert.match(repeated.prompt, /<urakle-agents>/);
  repeated.end();
  skills = [];
  const mentioning = send("/ship then ask #review");
  assert.match(mentioning.prompt, /<urakle-agents>/);
  mentioning.end();
  assert.equal(send("/compact").prompt, "/compact");
});

test("a completed turn is saved before its queued message starts, and before an automatic turn", () => {
  const first = send("Use #review");
  const { run } = give("review");
  run.answer("Two bugs.");
  run.end();
  queue("Next");
  assert.deepEqual(stepsDuring(() => first.end()), [
    "main: turn-end completed",
    "main is idle, waiting: Next",
    "limits of agent checked",
    "main: user",
    "main is running",
    "agent started: Next",
  ]);

  const second = runs.at(-1)!;
  const { run: late } = give("fix");
  assert.deepEqual(stepsDuring(() => second.end()), [
    "main: turn-end completed",
    "main is idle",
    "limits of agent checked",
  ]);
  assert.deepEqual(stepsDuring(() => late.end()), [
    "#fix: turn-end completed",
    "#fix is idle",
    "limits of other checked",
    "main: task-ended completed",
    "main: user",
    "main is running",
    "agent started: The agents you gave tasks to have finished after your last reply. These are their results:",
  ]);
});

test("a stopped or failed turn holds its queue, and nothing starts after it", () => {
  const stopped = send("Use #review");
  give("review");
  queue("Next");
  assert.deepEqual(stepsDuring(() => handle({ type: "stop", chatId: main.id })), [
    "main is running, waiting: Next (held)",
    "agent stopped: Never edit files.",
    "#review: turn-end stopped",
    "#review is idle",
    "limits of agent checked",
    "main: task-ended stopped",
    "agent stopped: Use #review",
    "main: turn-end stopped",
    "main is idle, waiting: Next (held)",
    "limits of agent checked",
  ]);
  assert.equal(stopped.stops, 1);

  const failing = send("Use #fix");
  const { run } = give("fix");
  run.end();
  queue("Later");
  assert.deepEqual(stepsDuring(() => failing.end({ code: 1 })), [
    "main: turn-end failed",
    "main is idle, waiting: Next (held), Later",
    "limits of agent checked",
    "main is idle, waiting: Next (held), Later (held)",
  ]);
});
