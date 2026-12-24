import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentSkill, Chat, NamedAgentInput, ServerMessage, StoredEvent } from "@urakle/protocol";
import type { RunExit, RunHandle } from "@urakle/runner";
import { openSqliteStore, type Store } from "@urakle/store";
import { createChatService, maxAutomaticTurns, pausedMessage, type ChatMessage, type ChatService } from "./chat-service.ts";
import { createImages } from "./images.ts";
import { createLimitsMonitor } from "./limits.ts";
import { createProfiles } from "./profiles.ts";
import { createResultFiles } from "./result-files.ts";
import { sizeInTerminal } from "./task-result.ts";

const onWindows = process.platform === "win32";
const maxBytesWithResults = 120_000;
const cutNotice = /\n\[Cut here\. The whole answer has [\d,]+ characters\. Read it in this file: (.+)\]/g;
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
    profiles: createProfiles([
      profile("agent"),
      profile("other"),
      profile("small-output", "agy"),
      { ...profile("no-commands", "codex"), env: { CODEX_HOME: join(folder, "second-account") } },
    ]),
    models: new Map([["agent", { models: [{ id: "big", label: "Big", effortLevels: ["high"] }] }]]),
    limits: {
      ...createLimitsMonitor(createProfiles([]), broadcast, async () => undefined),
      refresh: async ({ id }) => void steps.push(`limits of ${id} checked`),
    },
    images: createImages(join(folder, "images")),
    resultFiles: createResultFiles(join(folder, "results")),
    skills: { cached: () => skills, refresh: async () => skills },
    protectedFolders: [join(folder, "own")],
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

function send(prompt: string, chatId = main.id, images?: string[]): FakeRun {
  assert.deepEqual(handle({ type: "send", chatId, prompt, images, requestId: crypto.randomUUID() }), []);
  const run = runs.at(-1)!;
  run.line(JSON.parse(sessionLine));
  return run;
}

function give(agent: string, task = "Check it", fresh = false, continues?: string, images?: string[]): { id: string; run: FakeRun } {
  const id = service.tasks.run({ chatId: main.id, agent, task, fresh, continues, images });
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
  assert.match(await waiting, /#review failed\.[^]*\nError: signed out\nIt gave no answer\.\n\nTask \w+ of #fix finished\.[^]*\nFixed\.$/);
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
  const paths = [...prompt.matchAll(cutNotice)].map(([, path]) => path!);
  assert.equal(paths.length, 7);
  for (const path of paths) assert.equal(readFileSync(path, "utf8"), "é".repeat(19_000));
});

test("a wait shows a long result as far as the main agent's shell does, and names the file with all of it", async () => {
  const mainRun = send("Use #review");
  const { id, run } = give("review");
  const answer = Array.from({ length: 900 }, (_, index) => `Line ${index}: ${"é".repeat(40)}`).join("\n");
  run.answer(answer);
  run.end();
  const output = await service.tasks.wait(main.id, [id]);
  assert.ok(sizeInTerminal(output) <= 30_000);
  assert.ok(sizeInTerminal(output) > 29_000);
  assert.ok(output.includes(`The whole answer has ${answer.length.toLocaleString("en-US")} characters.`));
  const [[, path = ""] = []] = [...output.matchAll(cutNotice)];
  assert.equal(readFileSync(path, "utf8"), answer);
  if (!onWindows) assert.deepEqual([statSync(path).mode & 0o777, statSync(dirname(path)).mode & 0o777], [0o600, 0o700]);
  showOutput(mainRun, output);
  mainRun.end();
  assert.equal(runs.length, 2);
  assert.deepEqual(handle({ type: "delete-chat", chatId: main.id }), []);
  assert.ok(!existsSync(dirname(path)));
});

test("a result that the main agent's shell shows whole is neither cut nor kept as a file", async () => {
  send("Use #review");
  const { id, run } = give("review");
  run.answer("x".repeat(29_500));
  run.end();
  assert.match(await service.tasks.wait(main.id, [id]), /\nx{29500}$/);
  assert.ok(!existsSync(join(folder, "results")));
});

test("several long results share what the main agent's shell shows, and a short one stays whole", async () => {
  const mainRun = send("Use many");
  const tasks = Array.from({ length: 3 }, () => give("fix", "Part", true));
  tasks.forEach(({ run }, index) => {
    run.answer(index === 1 ? "Short." : "x".repeat(20_000));
    run.end();
  });
  const output = await service.tasks.wait(main.id, tasks.map(({ id }) => id));
  assert.ok(sizeInTerminal(output) <= 30_000);
  assert.match(output, /Its answer:\nShort\.\n\n/);
  assert.equal([...output.matchAll(cutNotice)].length, 2);
  showOutput(mainRun, output);
  mainRun.end();
  assert.equal(runs.length, 4);
});

test("line ends that a terminal makes longer still fit, and results without room are named", async () => {
  main = store.createChat({ profileId: "small-output", workingFolder: folder });
  send("Use many");
  const ids: string[] = [];
  for (let index = 0; index < 24; index++) {
    const { id, run } = give("fix", "Part", true);
    run.answer("a\n".repeat(6000));
    run.end({ code: 1, stderrTail: "e".repeat(300) });
    ids.push(id);
  }
  const running = give("review").id;
  const seen: string[] = [];
  let next = ids;
  while (next.length > 0) {
    const output = await service.tasks.wait(main.id, [...next, running]);
    assert.ok(sizeInTerminal(output) <= 10_000);
    assert.match(output, new RegExp(`Still running: ${running} \\(#review\\)\\.[^\n]*$`));
    seen.push(...[...output.matchAll(/^Task (\w+) of #fix failed/gm)].map(([, id]) => id!));
    next = /^Not shown yet[^\n]* wait ([\w ]+)$/m.exec(output)?.[1]?.split(" ") ?? [];
  }
  assert.deepEqual(seen, ids);
});

test("the reason why a task failed is shown also after a long text, in a wait and in a prompt", async () => {
  const mainRun = send("Use many");
  const tasks = Array.from({ length: 8 }, () => give("fix", "Part", true));
  for (const { run } of tasks) {
    run.answer("x".repeat(50_000));
    run.end({ code: 1, stderrTail: `signed out ${"-".repeat(5000)} for good` });
  }
  const reasons = (text: string) => text.match(/^Error: signed out -+ … -+ for good$/gm)?.length;
  assert.equal(reasons(await service.tasks.wait(main.id, tasks.map(({ id }) => id))), 8);
  mainRun.end({ code: 1 });
  assert.equal(reasons(send("Go on").prompt), 8);
});

test("a long result is still given when its file cannot be saved", async () => {
  writeFileSync(join(folder, "results"), "in the way");
  send("Use #review");
  const { id, run } = give("review");
  run.answer("x".repeat(40_000));
  run.end();
  assert.match(await service.tasks.wait(main.id, [id]), /\[Cut here\. The whole answer has 40,000 characters\. The user can read it in urakle\.\]$/);
  assert.equal(broadcasts.at(-1)?.type, "error");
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

function saveImage(content: string): Promise<string> {
  return createImages(join(folder, "images")).save(Buffer.from(`GIF89a${content}`));
}

function received({ prompt }: FakeRun): { images: string[]; text: string } {
  const { content } = (JSON.parse(prompt) as { message: { content: { text: string; source: { data: string } }[] } }).message;
  const images = content.slice(0, -1).map(({ source }) => Buffer.from(source.data, "base64").toString().slice(6));
  return { images, text: content.at(-1)!.text };
}

test("the main agent learns the names of a message's images and gives one image itself to a named agent", async () => {
  const [photo, chart] = [await saveImage("photo"), await saveImage("chart")];
  const mainRun = send("Ask #review for five tags of the photo", main.id, [photo, chart]);
  assert.deepEqual(received(mainRun).images, ["photo", "chart"]);
  assert.match(received(mainRun).text, new RegExp(`<urakle-images>[^]*in order: ${photo}, ${chart}\n[^]*</urakle-images>$`));
  const { run } = give("review", "Give five tags", false, undefined, [photo, photo]);
  assert.deepEqual(received(run).images, ["photo"]);
  assert.match(received(run).text, /\n\nGive five tags$/);
  const [subChat] = subChats();
  assert.deepEqual(promptsOf(subChat!.id).map(({ prompt, images }) => [prompt, images]), [["Give five tags", [photo]]]);
  const started = eventsOf(main.id).find((event) => event.type === "task-started");
  assert.deepEqual(started?.images, [photo]);
});

test("images can go to several agents at once, and an earlier image or a new one with follow-up work after a restart", async () => {
  const photo = await saveImage("photo");
  const mainRun = send("Ask both about it", main.id, [photo]);
  const [review, fix] = ["review", "fix"].map((name) => give(name, "Look", false, undefined, [photo]));
  assert.deepEqual([review, fix].map((task) => received(task!.run).images), [["photo"], ["photo"]]);
  for (const task of [review, fix]) task!.run.end();
  mainRun.end();
  restart();
  const answer = await saveImage("answer");
  send("Here is what #review asked for", main.id, [answer]);
  const followUp = give("review", "Compare them", false, review!.id, [photo, answer]);
  assert.deepEqual(received(followUp.run), { images: ["photo", "answer"], text: "Compare them" });
  assert.ok(followUp.run.args.includes("--resume"));
});

test("the images of a chat are listed with their messages, also for an agent that was added later", async () => {
  for (const { id } of store.listAgents()) store.deleteAgent(id);
  const photo = await saveImage("photo");
  const withoutAgents = send("Look at this\nplease", main.id, [photo]);
  assert.equal(received(withoutAgents).text, "Look at this\nplease");
  withoutAgents.end();
  store.saveAgent({ name: "tags", profileId: "agent" });
  const later = send("Ask #tags about the photo");
  assert.match(later.prompt, /<urakle-agents>[^]*names of all images in this chat/);
  assert.ok(!later.prompt.includes("<urakle-images>"));
  assert.equal(service.tasks.list(main.id), `#tags\n\nImages in this chat, newest last:\n${photo}: sent with "Look at this"`);
  assert.deepEqual(received(give("tags", "Look", false, undefined, [photo]).run).images, ["photo"]);
});

async function until(isTrue: () => boolean, problem: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!isTrue()) {
    assert.ok(Date.now() < deadline, problem);
    await sleep(1);
  }
}

const finished = (chatId: string) =>
  until(() => eventsOf(chatId).some(({ type }) => type === "turn-end"), "The turn did not end.");

const imagesIn = (chatId: string) => eventsOf(chatId).flatMap((event) => (event.type === "images" ? [event] : []));

test("images a named agent made are shown in its sub-chat and with its task, once, and deleted with the chat", async () => {
  const mainRun = send("Ask #review for a logo");
  const { run } = give("review", "Make a logo");
  const [subChat] = subChats();
  writeFileSync(join(folder, "logo.gif"), "GIF89alogo");
  useTool(run, "shot", "Screenshot", {});
  const screenshot = { type: "image", source: { type: "base64", data: Buffer.from("GIF89ashot").toString("base64") } };
  run.line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "shot", content: [screenshot] }] } });
  run.answer("The logo is in `logo.gif`.");
  run.end();
  await finished(subChat!.id);
  const [toolImages, replyImages] = imagesIn(subChat!.id);
  assert.equal(toolImages?.callId, "shot");
  const taskEnd = eventsOf(main.id).find((event) => event.type === "task-ended");
  assert.deepEqual([taskEnd?.images, taskEnd?.reason], [replyImages?.images, "completed"]);
  mainRun.answer("#review made logo.gif.");
  mainRun.end();
  await finished(main.id);
  assert.deepEqual(imagesIn(main.id), []);
  assert.match(runs.at(-1)!.prompt, /The logo is in `logo\.gif`/);
  runs.at(-1)!.end();

  const other = store.createChat({ profileId: "agent", workingFolder: folder });
  const otherRun = send("Hello", other.id);
  otherRun.answer("![logo](logo.gif)");
  otherRun.end();
  await finished(other.id);
  const images = createImages(join(folder, "images"));
  const shown = [toolImages, replyImages, ...imagesIn(other.id)].flatMap((event) => event!.images);
  assert.deepEqual(shown.map((name) => images.find(name) !== undefined), [true, true, true]);
  assert.deepEqual(handle({ type: "delete-chat", chatId: main.id }), []);
  assert.deepEqual(shown.map((name) => images.find(name) !== undefined), [false, false, true]);
});

test("an image is stored with the place of its text, and goes when the agent takes that text back", async () => {
  send("Ask #review for a logo");
  const { run } = give("review", "Make a logo");
  const [subChat] = subChats();
  for (const name of ["draft", "logo"]) writeFileSync(join(folder, `${name}.gif`), `GIF89a${name}`);
  const say = (uuid: string, text: string, supersedes?: string[]) =>
    run.line({ type: "assistant", uuid, supersedes, message: { content: [{ type: "text", text }] } });
  say("old", "Saved draft.gif and logo.gif");
  await until(() => imagesIn(subChat!.id).length === 2, "The images were not shown.");
  say("new", "Saved logo.gif", ["old"]);
  run.end();
  await finished(subChat!.id);
  const seqOf = (messageId: string) =>
    eventsOf(subChat!.id).find((event) => event.type === "text" && event.messageId === messageId)?.seq;
  const shown = imagesIn(subChat!.id);
  assert.deepEqual(shown.map(({ afterSeq }) => afterSeq), [seqOf("old"), seqOf("old"), seqOf("new")]);
  const taskEnd = eventsOf(main.id).find((event) => event.type === "task-ended");
  assert.deepEqual(taskEnd?.images, shown[2]?.images);
});

test("files in urakle's own folders are never shown", async () => {
  mkdirSync(join(folder, "own"));
  writeFileSync(join(folder, "own", "photo.gif"), "GIF89aown");
  writeFileSync(join(folder, "photo.gif"), "GIF89aphoto");
  const run = send("Show both");
  run.answer(`![own](${join(folder, "own", "photo.gif")}) and ![photo](photo.gif)`);
  run.end();
  await finished(main.id);
  assert.equal(imagesIn(main.id).length, 1);
});

test("generated images are taken from the folder of the chat's own account", async () => {
  const chat = store.createChat({ profileId: "no-commands", workingFolder: folder });
  const generated = join(folder, "second-account", "generated_images", "thread-1");
  mkdirSync(generated, { recursive: true });
  const run = send("Draw", chat.id);
  run.line({ type: "thread.started", thread_id: "thread-1" });
  writeFileSync(join(generated, "one.gif"), "GIF89aone");
  run.line({ type: "item.completed", item: { id: "item_0", type: "tool_call", tool: "image_generation" } });
  run.end();
  await finished(chat.id);
  assert.equal(imagesIn(chat.id).length, 1);
});

test("Stop still shows the images made before it", async () => {
  const run = send("Make a chart");
  writeFileSync(join(folder, "chart.gif"), "GIF89achart");
  run.answer("Saved chart.gif, now the next one.");
  assert.deepEqual(handle({ type: "stop", chatId: main.id }), []);
  await finished(main.id);
  assert.deepEqual(eventsOf(main.id).slice(-3).map(({ type }) => type), ["text", "images", "turn-end"]);
});

test("image names go with every message that has images, except with commands that are not skills", async () => {
  const photo = await saveImage("photo");
  skills = [{ name: "tag", invocation: "/tag " }];
  const textFor = (prompt: string) => {
    const run = send(prompt, main.id, [photo]);
    run.end();
    return received(run).text;
  };
  assert.match(textFor("Hello"), /^Hello\n\n<urakle-agents>[^]*<urakle-images>/);
  assert.match(textFor("And this"), /^And this\n\n<urakle-images>/);
  assert.match(textFor("/tag it"), /^\/tag it\n\n<urakle-images>/);
  assert.equal(textFor("/compact now"), "/compact now");
});

test("only images that were sent in the chat are given, and a refused task leaves nothing behind", async () => {
  const [photo, elsewhere, waiting] = [await saveImage("photo"), await saveImage("elsewhere"), await saveImage("waiting")];
  const other = store.createChat({ profileId: "agent", workingFolder: folder });
  send("Other chat", other.id, [elsewhere]);
  send("Look", main.id, [photo]);
  assert.deepEqual(handle({ type: "send", chatId: main.id, prompt: "Next", images: [waiting], requestId: "next" }), []);
  for (const name of [elsewhere, waiting, "../urakle.sqlite", "photo.png"]) {
    assert.throws(() => give("review", "Look", false, undefined, [photo, name]), {
      message: new RegExp(`^There is no image ${name.replaceAll(".", "\\.")} in this chat\\. .* list\n.*its full path in the task`),
    });
  }
  createImages(join(folder, "images")).remove([photo]);
  assert.throws(() => give("review", "Look", false, undefined, [photo]), /no longer available/);
  assert.deepEqual(subChats(), []);
  assert.ok(!eventsOf(main.id).some(({ type }) => type === "task-started"));
});

test("an agent that hands out a task in every automatic turn is paused at the limit, and your next message starts the count again", () => {
  const delegateUntilPaused = (mainRun: FakeRun): FakeRun => {
    for (let round = 0; round <= 2 * maxAutomaticTurns; round++) {
      const { run } = give("review", `Round ${runs.length}`);
      mainRun.end();
      const before = runs.length;
      run.answer(`Result ${before}`);
      run.end();
      if (runs.length === before) return run;
      mainRun = runs.at(-1)!;
      mainRun.line(JSON.parse(sessionLine));
    }
    return assert.fail("The automatic turns were not paused");
  };
  const automatic = () => promptsOf(main.id).filter(({ origin }) => origin === "task-results").length;
  const pauses = () => eventsOf(main.id).filter((event) => event.type === "error" && event.message === pausedMessage).length;

  delegateUntilPaused(send("Use #review"));
  assert.deepEqual([automatic(), pauses()], [maxAutomaticTurns, 1]);
  assert.equal(store.getChat(main.id)?.status, "idle");
  assert.ok(broadcasts.some((message) => message.type === "event" && message.event.type === "error"));
  const lastResult = `Result ${runs.length}`;

  const next = send("Go on");
  assert.ok(next.prompt.includes(lastResult));
  delegateUntilPaused(next);
  assert.deepEqual([automatic(), pauses()], [2 * maxAutomaticTurns, 2]);

  const kept = `Result ${runs.length}`;
  const command = send("/compact");
  assert.equal(command.prompt, "/compact");
  command.end();
  assert.deepEqual([automatic(), pauses()], [2 * maxAutomaticTurns, 2]);
  assert.ok(send("Go on").prompt.includes(kept));
});

test("saving a new agent again exactly as it was saved counts as saved, and any difference is refused", () => {
  const agent = { name: "docs", profileId: "agent", model: "big", effort: "high", description: " Writes docs " };
  const save = (change: object = {}) => handle({ type: "save-agent", requestId: "one", agent: { ...agent, ...change } })[0]?.type;
  assert.deepEqual([save(), save()], ["agent-saved", "agent-saved"]);
  assert.equal(store.listAgents().filter(({ name }) => name === "docs").length, 1);
  for (const change of [{ description: "Other" }, { model: undefined, effort: undefined }, { instructions: "More" }]) {
    assert.equal(save(change), "error", JSON.stringify(change));
  }
});
