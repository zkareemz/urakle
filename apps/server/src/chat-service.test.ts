import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { protocolVersion, type Chat, type ServerMessage, type StoredEvent } from "@urakle/protocol";
import type { RunExit, RunHandle } from "@urakle/runner";
import { openSqliteStore, type PageLimits, type Store } from "@urakle/store";
import { createChatService, type ChatMessage, type ChatService, type Client } from "./chat-service.ts";
import { createImages } from "./images.ts";
import { createLimitsMonitor } from "./limits.ts";
import { createProfiles } from "./profiles.ts";
import { createResultFiles } from "./result-files.ts";
import { maxRunningTurns } from "./running-turns.ts";

function listEvents(store: Store, chatId: string): StoredEvent[] {
  return store.listEventPage(chatId, 0, { maxEvents: Number.MAX_SAFE_INTEGER, maxBytes: Infinity }).events;
}

const stopProblem = "Could not stop everything started by agent. Still running: process 10";
const fixturePath = join(import.meta.dirname, "../../../packages/adapters/fixtures/claude/first-turn.jsonl");
const [sessionLine = ""] = readFileSync(fixturePath, "utf8").split("\n");
const fixtureSession = "00000000-0000-4000-8000-000000000001";
const interruptedText = "The turn was interrupted: urakle stopped before it ended.";
const injectedError = "injected write failure";

type FakeRun = RunHandle & {
  stops: number;
  survives: boolean;
  input: string;
  isInputEnded: boolean;
  line(text: string): void;
  exit(exit: Partial<RunExit>): void;
};

let folder: string;
let dbPath: string;
let store: Store;
let service: ChatService;
let runs: FakeRun[];
let commands: string[][];
let broadcasts: ServerMessage[];
let chatId: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-chats-")));
  dbPath = join(folder, "urakle.sqlite");
  openSqliteStore(dbPath).close();
  addFailureSwitches();
  store = openSqliteStore(dbPath);
  runs = [];
  commands = [];
  startService();
  chatId = store.createChat({ profileId: "agent", workingFolder: folder }).id;
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function startService(historyPage?: PageLimits, usedStore: Store = store): void {
  broadcasts = [];
  const broadcast = (message: ServerMessage) => void broadcasts.push(message);
  service = createChatService({
    historyPage,
    store: usedStore,
    profiles: createProfiles([
      { id: "agent", label: "Agent", agent: "claude", binaryPath: join(folder, "agent") },
      { id: "small", label: "Small", agent: "agy", binaryPath: join(folder, "agent") },
    ]),
    models: new Map([["agent", { models: [
      { id: "custom", label: "Custom", effortLevels: ["medium", "high"] },
      { id: "fixed", label: "Fixed" },
    ] }]]),
    limits: createLimitsMonitor(createProfiles([]), broadcast, async () => undefined),
    images: createImages(imagesFolder()),
    resultFiles: createResultFiles(join(folder, "results")),
    protectedFolders: [],
    broadcast,
    runCommand: ({ args }) => {
      commands.push(args);
      const started = fakeRun();
      runs.push(started);
      return started;
    },
  });
}

const imagesFolder = () => join(folder, "images");

function withDatabase(work: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(dbPath);
  try {
    work(db);
  } finally {
    db.close();
  }
}

function addFailureSwitches(): void {
  const fail = `BEGIN SELECT RAISE(ABORT, '${injectedError}'); END;`;
  withDatabase((db) =>
    db.exec(`
      CREATE TRIGGER fail_event BEFORE INSERT ON events
        WHEN (SELECT title FROM chats WHERE id = NEW.chat_id) = 'fail:' || NEW.type ${fail}
      CREATE TRIGGER fail_status BEFORE UPDATE OF status ON chats
        WHEN NEW.title = 'fail:' || NEW.status ${fail}
      CREATE TRIGGER fail_session_id BEFORE UPDATE OF session_id ON chats
        WHEN NEW.title = 'fail:session-id' ${fail}
    `),
  );
}

function failWrite(write: string): void {
  store.setTitle(chatId, `fail:${write}`);
}

function restart(): void {
  store.close();
  const triggers = ["fail_event", "fail_status", "fail_session_id"];
  withDatabase((db) => db.exec(triggers.map((name) => `DROP TRIGGER IF EXISTS ${name};`).join("\n")));
  store = openSqliteStore(dbPath);
  startService();
}

function fakeRun(): FakeRun {
  let onExit = (_exit: RunExit) => {};
  let onLine = (_line: string) => {};
  const fake: FakeRun = {
    stops: 0,
    survives: false,
    input: "",
    isInputEnded: false,
    writeInput: (text) => void (fake.input += text),
    endInput: () => void (fake.isInputEnded = true),
    onLine: (handler) => void (onLine = handler),
    onSkippedLine() {},
    onExit: (handler) => void (onExit = handler),
    async stop() {
      fake.stops++;
      return fake.survives ? stopProblem : null;
    },
    survivedStop: () => fake.survives,
    line: (text) => onLine(text),
    exit: (exit) => onExit({ code: null, signal: null, stoppedByUser: true, spawnError: null, stderrTail: "", ...exit }),
  };
  return fake;
}

function collectingClient(replies: ServerMessage[]): Client {
  return { reply: (message) => void replies.push(message), drained: () => Promise.resolve(true) };
}

test("creation rejects unavailable models, unsupported combinations and effort without a model", () => {
  const before = store.listChats();
  for (const selection of [{ model: "other" }, { model: "custom", effort: "low" }, { model: "fixed", effort: "high" }, { effort: "medium" }]) {
    const replies: ServerMessage[] = [];
    service.handle({
      type: "create-chat", profileId: "agent", workingFolder: folder, requestId: "new", ...selection,
    }, collectingClient(replies));
    assert.equal(replies[0]?.type, "error");
  }
  assert.deepEqual(store.listChats(), before);
  assert.deepEqual(broadcasts, []);
});

test("selection follows the chat into the event log, history and resumed command after restart", () => {
  const replies: ServerMessage[] = [];
  const selection = { model: "custom", effort: "high" };
  service.handle({
    type: "create-chat", profileId: "agent", workingFolder: folder, requestId: "new", ...selection,
  }, collectingClient(replies));
  const created = replies[0];
  assert.ok(created?.type === "chat-created");
  chatId = created.chatId;
  for (const requestId of ["one", "two"]) {
    assert.deepEqual(send(requestId), []);
    const run = runs.at(-1)!;
    run.line(sessionLine);
    run.exit({ code: 0, stoppedByUser: false });
    const user = broadcasts.find((message) => message.type === "event" && message.event.type === "user");
    assert.ok(user?.type === "event" && user.event.type === "user");
    assert.equal(user.event.model, selection.model);
    assert.equal(user.event.effort, selection.effort);
    restart();
  }
  assert.equal(commands.length, 2);
  assert.ok(commands[1]?.includes("--resume"));
  for (const args of commands) {
    assert.deepEqual(args.slice(-4), ["--model", "custom", "--effort", "high"]);
  }
  assert.deepEqual(bodies(reconnectedView().events.filter((event) => event.type === "user")), [
    { type: "user", prompt: "hello", requestId: "one", ...selection },
    { type: "user", prompt: "hello", requestId: "two", ...selection },
  ]);
});

function send(requestId: string, prompt = "hello"): ServerMessage[] {
  return handle({ type: "send", chatId, requestId, prompt });
}

function sendQueued(requestId: string): ServerMessage[] {
  return handle({ type: "send-queued", chatId, requestId });
}

function handle(message: ChatMessage): ServerMessage[] {
  const replies: ServerMessage[] = [];
  service.handle(message, collectingClient(replies));
  return replies;
}

function queued(): [string, boolean][] {
  return (store.getChat(chatId)?.queue ?? []).map(({ requestId, held }) => [requestId, held === true]);
}

function sentIds(): (string | undefined)[] {
  return listEvents(store, chatId).flatMap((event) => (event.type === "user" ? [event.requestId] : []));
}

const completed = { code: 0, stoppedByUser: false };

function stop(): ServerMessage[] {
  const replies: ServerMessage[] = [];
  service.handle({ type: "stop", chatId }, collectingClient(replies));
  return replies;
}

function latestEvents(count: number): Partial<StoredEvent>[] {
  return bodies(listEvents(store, chatId).slice(-count));
}

function bodies(events: StoredEvent[]): Partial<StoredEvent>[] {
  return events.map(({ chatId: _chatId, seq: _seq, timestamp: _timestamp, ...body }) => body);
}

type View = { status: Chat["status"] | undefined; sessionId: string | undefined; events: StoredEvent[] };

function liveView(start: Chat): View {
  const view: View = { status: start.status, sessionId: start.sessionId, events: [] };
  for (const message of broadcasts) {
    if (message.type === "chat" && message.chat.id === chatId) {
      view.status = message.chat.status;
      view.sessionId = message.chat.sessionId;
    }
    if (message.type !== "event" || message.event.chatId !== chatId) continue;
    const { event } = message;
    if (event.type === "text-delta" || event.type === "status") continue;
    if (event.seq > (view.events.at(-1)?.seq ?? 0)) view.events.push(event);
    if (event.type === "turn-end") view.status = "idle";
  }
  return view;
}

function reconnectedView(): View {
  const replies: ServerMessage[] = [];
  service.handle({ type: "hello", version: protocolVersion }, collectingClient(replies));
  service.handle({ type: "open-chat", chatId }, collectingClient(replies));
  const [init, history] = replies;
  assert.ok(init?.type === "init" && history?.type === "history");
  const chat = init.chats.find(({ id }) => id === chatId);
  return { status: chat?.status, sessionId: chat?.sessionId, events: history.events };
}

function endsPerPrompt(events: StoredEvent[]): number[] {
  const counts: number[] = [];
  for (const { type } of events) {
    if (type === "user") counts.push(0);
    if (type === "turn-end") counts.push((counts.pop() ?? 0) + 1);
  }
  return counts;
}

function lastSessionId(events: StoredEvent[]): string | undefined {
  return events.flatMap((event) => (event.type === "session" ? [event.sessionId] : [])).at(-1);
}

function reportsInjectedError(messages: ServerMessage[]): boolean {
  return messages.some(
    (message) =>
      (message.type === "error" && message.message.includes(injectedError)) ||
      (message.type === "event" &&
        message.event.type === "turn-end" &&
        message.event.reason === "failed" &&
        message.event.errorText.includes(injectedError)),
  );
}

const interruptedEnd = { type: "turn-end", reason: "failed", exitCode: null, errorText: interruptedText } as const;

test("a stop that left the agent running is shown in the chat, which takes no message until the agent is gone", () => {
  send("first");
  const [first] = runs;
  assert.ok(first);
  stop();
  first.survives = true;
  first.exit({ spawnError: stopProblem });
  assert.deepEqual(latestEvents(2), [
    { type: "error", message: stopProblem },
    { type: "turn-end", reason: "stopped", exitCode: null },
  ]);
  assert.equal(store.getChat(chatId)?.status, "idle");

  const [refusal] = send("second");
  assert.ok(refusal?.type === "error");
  assert.equal(refusal.requestId, "second");
  assert.match(refusal.message, /^Your message was not sent: .* still running/);
  assert.equal(first.stops, 2);
  assert.deepEqual(stop(), []);
  assert.equal(first.stops, 3);
  assert.equal(runs.length, 1);
  assert.equal(store.hasPrompt(chatId, "second"), false);

  first.survives = false;
  assert.deepEqual(send("second"), []);
  assert.equal(runs.length, 2);
  assert.equal(first.stops, 3);
});

test("deletion is refused while the turn or a surviving agent is running", () => {
  const replies: ServerMessage[] = [];
  const remove = () => service.handle({ type: "delete-chat", chatId }, collectingClient(replies));
  send("first");
  remove();
  const first = runs[0]!;
  assert.equal(first.stops, 0);
  stop();
  first.survives = true;
  first.exit({ spawnError: stopProblem });
  remove();
  assert.equal(replies.length, 2);
  assert.ok(replies.every((reply) => reply.type === "error" && reply.chatId === chatId));
  assert.ok(!broadcasts.some((reply) => reply.type === "chat-deleted"));
  assert.ok(store.getChat(chatId));
  first.survives = false;
  remove();
  assert.deepEqual(broadcasts.at(-1), { type: "chat-deleted", chatId });
});

test("a failed deletion reports the problem without announcing a deletion", () => {
  store.close();
  withDatabase((db) => db.exec("CREATE TRIGGER fail_delete BEFORE DELETE ON chats BEGIN SELECT RAISE(ABORT, 'failed'); END;"));
  store = openSqliteStore(dbPath);
  startService();
  const replies: ServerMessage[] = [];
  service.handle({ type: "delete-chat", chatId }, collectingClient(replies));
  assert.equal(replies[0]?.type, "error");
  assert.ok(store.getChat(chatId));
  assert.deepEqual(broadcasts, []);
});

test("a complete stop adds no error, and a second stop finds nothing running", () => {
  send("first");
  stop();
  runs[0]?.exit({});
  assert.deepEqual(latestEvents(2).map(({ type }) => type), ["user", "turn-end"]);
  const [refusal] = stop();
  assert.equal(refusal?.type === "error" && refusal.message, "This chat is not running.");
  assert.equal(runs[0]?.stops, 1);
});

test("a turn that failed with its agent still running also blocks the chat, and its error is not repeated", () => {
  send("first");
  const [first] = runs;
  assert.ok(first);
  first.survives = true;
  first.exit({ stoppedByUser: false, spawnError: `No watchdog. ${stopProblem}` });
  const [prompt, end] = latestEvents(2);
  assert.equal(prompt?.type, "user");
  assert.deepEqual(end, { type: "turn-end", reason: "failed", exitCode: null, errorText: `No watchdog. ${stopProblem}` });
  assert.equal(send("second")[0]?.type, "error");
});

for (const write of ["user", "running", "session", "session-id", "turn-end", "idle"]) {
  test(`a failed ${write} write is reported and keeps events and chat in step, live, reconnected and restarted`, () => {
    failWrite(write);
    const start = store.getChat(chatId);
    assert.ok(start);
    const replies = send("first");
    runs[0]?.line(sessionLine);
    runs[0]?.exit({ stoppedByUser: false, code: 0 });
    assert.ok(reportsInjectedError([...replies, ...broadcasts]), JSON.stringify([...replies, ...broadcasts]));

    const reconnected = reconnectedView();
    assert.deepEqual(liveView(start), reconnected);
    assert.equal(reconnected.sessionId, lastSessionId(reconnected.events));

    restart();
    restart();
    const restarted = reconnectedView();
    const recovered = reconnected.status === "running" ? [interruptedEnd] : [];
    assert.deepEqual(bodies(restarted.events), [...bodies(reconnected.events), ...recovered]);
    assert.equal(restarted.status, "idle");
    assert.equal(restarted.sessionId, lastSessionId(restarted.events));
    assert.deepEqual(
      endsPerPrompt(restarted.events),
      restarted.events.filter(({ type }) => type === "user").map(() => 1),
    );
  });
}

test("a turn whose end could not be saved keeps its chat running and its queue waiting until Stop saves the end", () => {
  send("first");
  const [first] = runs;
  assert.ok(first);
  failWrite("idle");
  stop();
  first.survives = true;
  first.exit({ spawnError: stopProblem });
  assert.deepEqual(latestEvents(1), [{ type: "error", message: stopProblem }]);
  assert.equal(store.getChat(chatId)?.status, "running");
  const notice = broadcasts.find((message) => message.type === "error" && message.message.includes(injectedError));
  assert.deepEqual(notice, {
    type: "error",
    chatId,
    message: `Could not save how this turn ended: ${injectedError}. The chat stays running until it is saved; press Stop to try again.`,
  });

  assert.deepEqual(send("second"), []);
  stop();
  assert.equal(store.getChat(chatId)?.status, "running");
  assert.equal(runs.length, 1);

  store.setTitle(chatId, "");
  stop();
  assert.deepEqual(latestEvents(2), [
    { type: "error", message: stopProblem },
    { type: "turn-end", reason: "stopped", exitCode: null },
  ]);
  assert.equal(store.getChat(chatId)?.status, "idle");
  assert.equal(endsPerPrompt(listEvents(store, chatId)).join(), "1");

  const [survivorRefusal] = sendQueued("second");
  assert.match(survivorRefusal?.type === "error" ? survivorRefusal.message : "", /still running/);
  first.survives = false;
  assert.deepEqual(sendQueued("second"), []);
  assert.equal(runs.length, 2);
});

test("a turn cut off by a crash gets one failed turn-end on the next start and no more on later ones", () => {
  send("first");
  runs[0]?.line(sessionLine);
  restart();
  restart();
  assert.deepEqual(latestEvents(3), [
    { type: "user", prompt: "hello", requestId: "first" },
    { type: "session", sessionId: fixtureSession },
    interruptedEnd,
  ]);
  assert.deepEqual(
    { status: store.getChat(chatId)?.status, sessionId: store.getChat(chatId)?.sessionId },
    { status: "idle", sessionId: fixtureSession },
  );

  const [answer] = send("first");
  assert.equal(answer?.type, "history");
  assert.equal(runs.length, 1);
});

test("a chat with damaged events opens, is closed if interrupted, and still takes messages", () => {
  send("first");
  runs[0]?.exit({ stoppedByUser: false, code: 0 });
  store.close();
  withDatabase((db) => {
    const insert = db.prepare("INSERT INTO events (chat_id, seq, timestamp, type, body) VALUES (?, ?, 0, ?, ?)");
    insert.run(chatId, 3, "user", "{not json");
    insert.run(chatId, 4, "text", JSON.stringify({ type: "error", message: "type differs from its column" }));
  });
  store = openSqliteStore(dbPath);
  startService();

  const unreadable = (seq: number) => ({
    type: "error",
    message: `Part of this chat (event ${seq}) could not be read from the database. It is left unchanged there.`,
  });
  const opened = reconnectedView();
  assert.deepEqual(bodies(opened.events), [
    { type: "user", prompt: "hello", requestId: "first" },
    { type: "turn-end", reason: "completed", exitCode: 0 },
    unreadable(3),
    unreadable(4),
    interruptedEnd,
  ]);
  assert.deepEqual(opened.events.map(({ seq }) => seq), [1, 2, 3, 4, 5]);
  assert.equal(opened.status, "idle");

  const [answer] = send("first");
  assert.deepEqual(answer, { type: "history", chatId, events: opened.events });
  assert.deepEqual(send("second"), []);
  assert.equal(runs.length, 2);
  assert.deepEqual(latestEvents(1), [{ type: "user", prompt: "hello", requestId: "second" }]);
});

type PagedClient = Client & { replies: ServerMessage[]; waiting(): number; release(drained?: boolean): Promise<void> };

function pagedClient(record: (message: ServerMessage) => void = () => {}): PagedClient {
  const replies: ServerMessage[] = [];
  const waiters: ((drained: boolean) => void)[] = [];
  return {
    replies,
    reply(message) {
      replies.push(message);
      record(message);
    },
    drained: () => new Promise((resolve) => waiters.push(resolve)),
    waiting: () => waiters.length,
    async release(drained = true) {
      for (const resolve of waiters.splice(0)) resolve(drained);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function pages(messages: ServerMessage[]) {
  return messages.flatMap((message) => {
    if (message.type !== "history") return [];
    const { events, continues, more } = message;
    return [{ seqs: events.map(({ seq }) => seq), ...(continues && { continues }), ...(more && { more }) }];
  });
}

function appendTexts(count: number): void {
  for (let index = 1; index <= count; index++) store.appendEvent(chatId, { type: "text", text: `part ${index}` });
}

test("deletion stops pending history pages in another tab", async () => {
  startService({ maxEvents: 1, maxBytes: 1024 });
  appendTexts(3);
  const client = pagedClient();
  service.handle({ type: "open-chat", chatId }, client);
  assert.equal(client.waiting(), 1);
  service.handle({ type: "delete-chat", chatId }, collectingClient([]));
  await client.release();
  assert.equal(client.replies.length, 1);
  assert.equal(client.waiting(), 0);
});

test("a long history is sent in pages, each only after the page before it has been written out", async () => {
  startService({ maxEvents: 2, maxBytes: 1024 * 1024 });
  appendTexts(5);
  const client = pagedClient();

  service.handle({ type: "open-chat", chatId }, client);
  assert.deepEqual(pages(client.replies), [{ seqs: [1, 2], more: true }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(client.replies.length, 1);
  await client.release();
  await client.release();
  assert.deepEqual(pages(client.replies), [
    { seqs: [1, 2], more: true },
    { seqs: [3, 4], continues: true, more: true },
    { seqs: [5], continues: true },
  ]);
  assert.equal(client.waiting(), 0);
  const events = client.replies.flatMap((message) => (message.type === "history" ? message.events : []));
  assert.deepEqual(events, listEvents(store, chatId));
});

test("events saved while a history is sent are in a later page or arrive live after the last one, each once", async () => {
  startService({ maxEvents: 2, maxBytes: 1024 * 1024 });
  appendTexts(3);
  const client = pagedClient((message) => broadcasts.push(message));

  service.handle({ type: "open-chat", chatId }, client);
  send("first");
  await client.release();
  runs[0]?.line(sessionLine);
  await client.release();
  runs[0]?.exit({ stoppedByUser: false, code: 0 });

  const lastPage = broadcasts.findLastIndex((message) => message.type === "history");
  let loaded: StoredEvent[] = [];
  for (const message of broadcasts.slice(0, lastPage + 1)) if (message.type === "history") loaded.push(...message.events);
  const liveBefore = broadcasts.slice(0, lastPage).flatMap((message) => (message.type === "event" ? [message.event] : []));
  assert.deepEqual(liveBefore.map(({ type }) => type), ["user", "session"]);
  for (const event of liveBefore) assert.ok(loaded.some(({ seq }) => seq === event.seq), `event ${event.seq}`);
  for (const message of broadcasts.slice(lastPage + 1)) {
    if (message.type === "event" && message.event.seq > (loaded.at(-1)?.seq ?? 0)) {
      loaded = [...loaded, message.event as StoredEvent];
    }
  }
  assert.deepEqual(pages(client.replies).map(({ seqs }) => seqs), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(loaded.map(({ type }) => type), ["text", "text", "text", "user", "session", "turn-end"]);
  assert.deepEqual(loaded, listEvents(store, chatId));
});

test("opening a chat again stops the earlier copy of its history for that page, and a closed page gets no more", async () => {
  startService({ maxEvents: 2, maxBytes: 1024 * 1024 });
  appendTexts(5);
  const client = pagedClient();

  service.handle({ type: "open-chat", chatId }, client);
  service.handle({ type: "open-chat", chatId }, client);
  assert.equal(client.waiting(), 2);
  await client.release();
  assert.equal(client.waiting(), 1);
  await client.release();
  assert.deepEqual(pages(client.replies), [
    { seqs: [1, 2], more: true },
    { seqs: [1, 2], more: true },
    { seqs: [3, 4], continues: true, more: true },
    { seqs: [5], continues: true },
  ]);

  const closing = pagedClient();
  service.handle({ type: "open-chat", chatId }, closing);
  await closing.release(false);
  assert.deepEqual(pages(closing.replies), [{ seqs: [1, 2], more: true }]);
  assert.equal(closing.waiting(), 0);
});

test("a later page that cannot be read is reported for its chat", async () => {
  appendTexts(3);
  let reads = 0;
  const failingStore: Store = {
    ...store,
    listEventPage(...args) {
      if (reads++ > 0) throw new Error("disk read failed");
      return store.listEventPage(...args);
    },
  };
  const failing = createChatService({
    store: failingStore,
    profiles: createProfiles([]),
    limits: createLimitsMonitor(createProfiles([]), () => {}, async () => undefined),
    images: createImages(imagesFolder()),
    resultFiles: createResultFiles(join(folder, "results")),
    protectedFolders: [],
    broadcast: () => {},
    historyPage: { maxEvents: 2, maxBytes: 1024 * 1024 },
  });
  const client = pagedClient();
  failing.handle({ type: "open-chat", chatId }, client);
  await client.release();
  assert.deepEqual(client.replies.at(-1), { type: "error", message: "disk read failed", chatId });
  assert.equal(client.waiting(), 0);
});

test("messages sent during a turn are queued and sent in order, one per completed turn", () => {
  send("first");
  assert.deepEqual([send("second", "two"), send("third", "three")], [[], []]);
  assert.deepEqual(queued(), [["second", false], ["third", false]]);
  const latest = broadcasts.at(-1);
  assert.deepEqual(latest?.type === "chat" && latest.chat.queue, store.getChat(chatId)?.queue);
  assert.equal(runs.length, 1);
  runs[0]!.exit(completed);
  assert.deepEqual([runs[1]?.input, queued()], ["two", [["third", false]]]);
  runs[1]!.exit(completed);
  assert.equal(runs[2]?.input, "three");
  runs[2]!.exit(completed);
  assert.deepEqual([sentIds(), queued(), runs.length], [["first", "second", "third"], [], 3]);
});

const endings: [string, () => void][] = [
  ["Stop", () => {
    stop();
    runs[0]!.exit({});
  }],
  ["a Stop that the agent beat by finishing", () => {
    stop();
    runs[0]!.exit(completed);
  }],
  ["a failed turn", () => runs[0]!.exit({ code: 1, stoppedByUser: false })],
  ["a restart", restart],
];

for (const [name, end] of endings) {
  test(`after ${name}, queued messages wait until they are sent or removed`, () => {
    send("first");
    for (const id of ["second", "third", "fourth"]) send(id, id);
    end();
    assert.deepEqual([runs.length, queued()], [1, [["second", true], ["third", true], ["fourth", true]]]);

    assert.deepEqual(handle({ type: "remove-queued", chatId, requestId: "third" }), []);
    assert.equal(handle({ type: "remove-queued", chatId, requestId: "third" })[0]?.type, "error");
    assert.deepEqual(sendQueued("fourth"), []);
    assert.equal(runs[1]?.input, "fourth");
    assert.deepEqual(queued(), [["second", true]]);
    runs[1]!.exit(completed);
    assert.equal(runs.length, 2);
    send("fifth", "five");
    assert.deepEqual(sendQueued("second"), []);
    assert.deepEqual(queued(), [["second", false]]);
    runs[2]!.exit(completed);
    assert.equal(runs[3]?.input, "second");
    assert.deepEqual(sentIds(), ["first", "fourth", "fifth", "second"]);
  });
}

test("a message is queued and sent only once, also when its page sends it again", () => {
  send("first");
  send("second");
  const chat = store.getChat(chatId);
  assert.deepEqual(send("second"), [{ type: "chat", chat }]);
  assert.deepEqual(queued(), [["second", false]]);
  runs[0]!.exit(completed);
  assert.equal(send("second")[0]?.type, "history");
  assert.deepEqual([runs.length, queued()], [2, []]);
});

test("an empty message is not queued, and a queued message that cannot start is held with an error", () => {
  send("first");
  assert.equal(send("empty", "  ")[0]?.type, "error");
  send("second");
  failWrite("user");
  runs[0]!.exit(completed);
  assert.deepEqual([runs.length, queued(), store.getChat(chatId)?.status], [1, [["second", true]], "idle"]);
  assert.ok(broadcasts.some((message) => message.type === "error" && message.message.includes(injectedError)));
  store.setTitle(chatId, "");
  assert.deepEqual(sendQueued("second"), []);
  assert.equal(runs.length, 2);
});

test("a message that is too long is refused before it is saved or queued", () => {
  const tooLong = "x".repeat(1_000_000);
  for (const requestId of ["at rest", "during a turn"]) {
    const before = [listEvents(store, chatId), store.getChat(chatId)];
    const [refusal] = send(requestId, tooLong);
    assert.ok(refusal?.type === "error");
    assert.deepEqual([refusal.requestId, refusal.chatId], [requestId, chatId]);
    assert.match(refusal.message, /^The message is too long to send: 1,000,000 /);
    assert.deepEqual([listEvents(store, chatId), store.getChat(chatId)], before);
    if (runs.length === 0) send("first");
  }
  assert.equal(runs.length, 1);
});

test("each agent has its own limit for the length of a message", () => {
  const prompt = "x".repeat(200_000);
  const small = store.createChat({ profileId: "small", workingFolder: folder });
  const [refusal] = handle({ type: "send", chatId: small.id, requestId: "one", prompt });
  assert.match(refusal?.type === "error" ? refusal.message : "", /200,000 bytes.* accepts 180,000\./);
  assert.deepEqual(send("two", prompt), []);
  assert.equal(runs.length, 1);
});

test("the agent gets the message as its input, which is then closed, and never as an argument", () => {
  send("one", "hello");
  assert.deepEqual([runs[0]?.input, runs[0]?.isInputEnded], ["hello", true]);
  assert.ok(!commands[0]?.some((arg) => arg.includes("hello")));
});

test("a chat is named after the first line of its first message, once", () => {
  send("first", "\n  Fix the login page  \nIt fails on Safari.");
  assert.equal(store.getChat(chatId)?.title, "Fix the login page");
  assert.ok(broadcasts.some((message) => message.type === "chat" && message.chat.title === "Fix the login page"));
  runs[0]!.exit(completed);
  send("second", "Now the tests");
  assert.equal(store.getChat(chatId)?.title, "Fix the login page");
  const other = store.createChat({ profileId: "agent", workingFolder: folder });
  service.handle({ type: "send", chatId: other.id, requestId: "third", prompt: "x".repeat(200) }, collectingClient([]));
  assert.equal(store.getChat(other.id)?.title, `${"x".repeat(79)}…`);
});

test("a chat that cannot be read after a turn is reported, and its queue waits", () => {
  let isBroken = false;
  const failingStore: Store = {
    ...store,
    getChat(id) {
      if (isBroken) throw new Error("disk read failed");
      return store.getChat(id);
    },
  };
  startService(undefined, failingStore);
  send("first");
  send("second");
  isBroken = true;
  runs[0]!.exit(completed);
  isBroken = false;
  assert.deepEqual(broadcasts.at(-1), { type: "error", message: "disk read failed", chatId });
  assert.deepEqual([runs.length, queued(), store.getChat(chatId)?.status], [1, [["second", true]], "idle"]);
  assert.deepEqual(sendQueued("second"), []);
  assert.equal(runs.length, 2);
});

test("messages stay queued while urakle stops, and go away with their chat", () => {
  send("first");
  service.refuseNewTurns();
  assert.deepEqual(send("second"), []);
  runs[0]!.exit(completed);
  assert.deepEqual([runs.length, queued()], [1, [["second", true]]]);
  assert.deepEqual(handle({ type: "delete-chat", chatId }), []);
  store.close();
  withDatabase((db) => assert.equal(db.prepare("SELECT COUNT(*) AS count FROM queued_messages").get()?.["count"], 0));
  store = openSqliteStore(dbPath);
});

const png = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");
const sendImages = (requestId: string, images: string[]) =>
  handle({ type: "send", chatId, requestId, prompt: "look", images });

test("images go to the agent with their message and stay with it in the history", async () => {
  const name = await createImages(imagesFolder()).save(png);
  assert.deepEqual(sendImages("first", [name]), []);
  assert.ok(commands[0]?.includes("--input-format"));
  assert.ok(runs[0]?.input.includes(png.toString("base64")));
  assert.deepEqual(latestEvents(1), [{ type: "user", prompt: "look", images: [name], requestId: "first" }]);
  sendImages("second", [name]);
  send("third");
  assert.deepEqual(store.getChat(chatId)?.queue?.map(({ images }) => images), [[name], undefined]);
  runs[0]!.exit(completed);
  assert.ok(runs[1]?.input.includes(png.toString("base64")));
  runs[1]!.exit(completed);
  assert.equal(runs[2]?.input, "hello");
});

test("a message with an image that is gone is refused before it is saved or queued, and held if it was queued", async () => {
  const images = createImages(imagesFolder());
  const name = await images.save(png);
  const gone = "00000000-0000-4000-8000-000000000001.png";
  for (const requestId of ["at rest", "during a turn"]) {
    const before = [listEvents(store, chatId), store.getChat(chatId)];
    const [refusal] = sendImages(requestId, [gone]);
    assert.ok(refusal?.type === "error");
    assert.deepEqual([refusal.requestId, refusal.chatId], [requestId, chatId]);
    assert.match(refusal.message, /no longer available/);
    assert.deepEqual([listEvents(store, chatId), store.getChat(chatId)], before);
    if (runs.length === 0) send("first");
  }
  sendImages("second", [name]);
  images.remove([name]);
  runs[0]!.exit(completed);
  assert.deepEqual([runs.length, queued(), store.getChat(chatId)?.status], [1, [["second", true]], "idle"]);
});

test("deleting a chat deletes the images of its sent and queued messages, and no others", async () => {
  const images = createImages(imagesFolder());
  const names = [await images.save(png), await images.save(png), await images.save(png)] as const;
  sendImages("first", [names[0]]);
  sendImages("second", [names[1]]);
  stop();
  runs[0]!.exit({});
  assert.deepEqual(handle({ type: "delete-chat", chatId }), []);
  assert.deepEqual(names.map((name) => images.find(name) !== undefined), [false, false, true]);
});

test("no more turns than the limit run at the same time, and a chat can start once one has ended", () => {
  const chats = Array.from({ length: maxRunningTurns + 1 }, () => store.createChat({ profileId: "agent", workingFolder: folder }).id);
  const last = chats.at(-1)!;
  const start = (id: string) => {
    const replies: ServerMessage[] = [];
    service.handle({ type: "send", requestId: `to-${id}`, chatId: id, prompt: "hello" }, { reply: (message) => replies.push(message), drained: async () => true });
    return replies;
  };
  for (const id of chats.slice(0, -1)) assert.deepEqual(start(id), []);
  const [refusal] = start(last);
  assert.ok(refusal?.type === "error" && refusal.chatId === last && refusal.requestId === `to-${last}`);
  assert.match(refusal.message, /50 agents are already working/);
  runs[0]?.line(sessionLine);
  runs[0]?.exit({});
  assert.deepEqual(start(last), []);
  assert.equal(runs.length, maxRunningTurns + 1);
});
