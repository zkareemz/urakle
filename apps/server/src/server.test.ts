import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { request, createServer, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { getAdapter, registerAdapter, type AgentAdapter, type AgentParser } from "@urakle/adapters";
import {
  webSocketPath,
  type AgentEventBody,
  type ChatEvent,
  type ClientMessage,
  type Profile,
  type ServerMessage,
  type StoredEvent,
} from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { installFolder } from "./app-folders.ts";
import { createImages } from "./images.ts";
import { maxConnections, serverHeader } from "./server.ts";
import { startServer, type RunningServer, type ServerOptions } from "./index.ts";

function listEvents(store: Store, chatId: string): StoredEvent[] {
  return store.listEventPage(chatId, 0, { maxEvents: Number.MAX_SAFE_INTEGER, maxBytes: Infinity }).events;
}

const waitLimitMs = 15_000;
const onWindows = process.platform === "win32";
const fixturePath = join(import.meta.dirname, "../../../packages/adapters/fixtures/claude/first-turn.jsonl");
const fixtureSession = "00000000-0000-4000-8000-000000000001";
const webPage = "<!doctype html><title>test page</title>";

const brokenParts = ["createParser", "push", "flush"] as const;
type BrokenPart = (typeof brokenParts)[number];

for (const part of brokenParts) registerAdapter(brokenAdapter(part));

const toolCall = { type: "tool-call", callId: "call", name: "Tool" } as const;
const toolCalls: AgentEventBody[] = [
  toolCall,
  ...[null, false, 0, "", { path: null, lines: [0, false, { deep: [""] }] }].map((input) => ({ ...toolCall, input })),
];
const unsupportedToolCall = { ...toolCall, input: { path: undefined } } as unknown as AgentEventBody;

registerAdapter(adapterSending("tool-calls", { push: toolCalls }));
registerAdapter(adapterSending("unsupported-push", { push: [unsupportedToolCall] }));
registerAdapter(adapterSending("unsupported-flush", { flush: [unsupportedToolCall] }));

type SentEvents = { push?: AgentEventBody[]; flush?: AgentEventBody[] };

function adapterSending(kind: string, { push = [], flush = [] }: SentEvents): AgentAdapter {
  const realAdapter = getAdapter("claude");
  assert.ok(realAdapter);
  return {
    ...realAdapter,
    kind,
    createParser() {
      let isFirstLine = true;
      return {
        push() {
          const events = isFirstLine ? push : [];
          isFirstLine = false;
          return events;
        },
        flush: () => flush,
      };
    },
  };
}

function brokenAdapter(part: BrokenPart): AgentAdapter {
  const realAdapter = getAdapter("claude");
  assert.ok(realAdapter);
  const fail = (): never => {
    throw new Error(`${part} failed`);
  };
  return {
    ...realAdapter,
    kind: `broken-${part}`,
    createParser(): AgentParser {
      if (part === "createParser") return fail();
      const parser = realAdapter.createParser();
      return {
        push: (line) => (part === "push" ? fail() : parser.push(line)),
        flush: (outcome) => (part === "flush" ? fail() : (parser.flush?.(outcome) ?? [])),
      };
    },
  };
}

let folder: string;
let appDataFolder: string;
let workFolder: string;
let webFolder: string;
let argsLog: string;
let fakeAgent: Profile;
let missingAgent: Profile;
let store: Store;
let server: RunningServer;
let clients: TestClient[];
let printedProblems: string[];

beforeEach(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-server-")));
  appDataFolder = join(folder, "app-data");
  workFolder = join(folder, "work");
  webFolder = join(folder, "web");
  argsLog = join(folder, "args.jsonl");
  for (const path of [appDataFolder, workFolder, webFolder, join(folder, "bin")]) mkdirSync(path);
  writeFileSync(join(webFolder, "index.html"), webPage);
  fakeAgent = { id: "fake", label: "Fake agent", agent: "claude", binaryPath: writeFakeAgent() };
  missingAgent = { id: "missing", label: "Missing agent", agent: "claude", binaryPath: join(folder, "bin", "nothing") };
  store = openSqliteStore(join(appDataFolder, "urakle.sqlite"));
  printedProblems = [];
  server = await start();
  clients = [];
});

afterEach(async () => {
  for (const client of clients) client.close();
  await server.close();
  store.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function start(options: Partial<ServerOptions> = {}): Promise<RunningServer> {
  return startServer({
    store,
    profiles: [fakeAgent, missingAgent],
    port: 0,
    webFolder,
    imagesFolder: join(appDataFolder, "images"),
    resultsFolder: join(appDataFolder, "results"),
    protectedFolders: [appDataFolder, installFolder],
    defaultWorkingFolder: workFolder,
    printProblem: (message) => void printedProblems.push(message),
    ...options,
  });
}

async function restart(options: Partial<ServerOptions>): Promise<void> {
  await server.close();
  server = await start(options);
}

function brokenProfile(part: BrokenPart): Profile {
  return { ...fakeAgent, id: `broken-${part}`, agent: `broken-${part}` };
}

async function expectFailedTurn(profileId: string, prompt: string, errorText: RegExp): Promise<ChatEvent[]> {
  const client = await connect();
  const chatId = await createChat(client, profileId);
  sendPrompt(client, chatId, prompt);
  const events = await client.eventsUntilTurnEnd(chatId);
  const end = events.at(-1);
  assert.equal(end?.type === "turn-end" && end.reason, "failed", JSON.stringify(end));
  assert.match(end?.type === "turn-end" && end.reason === "failed" ? end.errorText : "", errorText);
  const idle = await client.next((message) => message.type === "chat" && message.chat.id === chatId);
  assert.equal(idle.type === "chat" && idle.chat.status, "idle");
  assert.equal(store.getChat(chatId)?.status, "idle");
  return events;
}

function writeFakeAgent(): string {
  return installAgent(
    "fake-agent",
    `import { appendFileSync, readFileSync } from "node:fs";
import { text as readAll } from "node:stream/consumers";
const args = process.argv.slice(2);
const prompt = await readAll(process.stdin);
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify([...args, prompt]) + "\\n");
const lines = readFileSync(${JSON.stringify(fixturePath)}, "utf8").split("\\n").filter(Boolean);
if (prompt === "wait") {
  console.log(lines[0]);
  setInterval(() => {}, 1000);
} else if (prompt === "half a line") {
  process.stdout.write(lines[0].slice(0, 20), () => appendFileSync(${JSON.stringify(argsLog)}, '["written"]\\n'));
  setInterval(() => {}, 1000);
} else if (prompt === "retry") {
  const reply = { id: "item_0", type: "agent_message", text: "Done." };
  for (const line of [
    { type: "error", message: "Reconnecting... 2/5" },
    { type: "item.completed", item: reply },
    { type: "turn.completed" },
  ]) console.log(JSON.stringify(line));
} else if (prompt === "unknown session" || prompt === "no reason") {
  if (prompt === "unknown session") console.error("Error: no such session");
  process.exit(1);
} else if (prompt === "forgotten" && args.includes("--resume")) {
  const error = "No conversation found with session ID: " + args[args.indexOf("--resume") + 1];
  console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: [error] }));
  process.exit(1);
} else if (prompt === "crash") {
  console.error("something broke");
  process.exit(2);
} else if (prompt === "leak") {
  console.error("Refused key " + process.env.SAMPLE_API_KEY);
  process.exit(2);
} else if (prompt === "reported error") {
  console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", errors: ["No such session"] }));
  console.error("No such session, and more noise");
  process.exit(1);
} else if (prompt === "not understood") {
  console.log("Starting up");
  console.error("the real reason");
  process.exit(1);
} else if (prompt === "huge reply") {
  process.stdout.write([lines[0], "x".repeat(33 * 1024 * 1024), ""].join("\\n"));
} else {
  process.stdout.write(lines.join("\\n") + "\\n");
}
`,
  );
}

function installAgent(name: string, code: string): string {
  const script = join(folder, "bin", `${name}.mjs`);
  const binary = join(folder, "bin", onWindows ? `${name}.cmd` : name);
  const shellScript = `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`;
  writeFileSync(script, code);
  writeFileSync(binary, onWindows ? `@node "%~dp0\\${name}.mjs" %*\r\n` : shellScript);
  chmodSync(binary, 0o755);
  return binary;
}

type TestClient = {
  send(message: ClientMessage): void;
  next(predicate: (message: ServerMessage) => boolean, limitMs?: number): Promise<ServerMessage>;
  nextEvent(predicate: (event: ChatEvent) => boolean): Promise<ChatEvent>;
  eventsUntilTurnEnd(chatId: string): Promise<ChatEvent[]>;
  close(): void;
};

async function connect(): Promise<TestClient> {
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}${webSocketPath}`);
  const received: ServerMessage[] = [];
  let cursor = 0;
  let wake = () => {};
  socket.addEventListener("message", (event) => {
    received.push(JSON.parse(String(event.data)) as ServerMessage);
    wake();
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  async function next(
    predicate: (message: ServerMessage) => boolean,
    limitMs: number = waitLimitMs,
  ): Promise<ServerMessage> {
    const deadline = Date.now() + limitMs;
    for (;;) {
      const index = received.findIndex((message, position) => position >= cursor && predicate(message));
      if (index !== -1) {
        cursor = index + 1;
        return received[index]!;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`No matching message; received ${JSON.stringify(received.slice(cursor))}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, remaining);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  async function nextEvent(predicate: (event: ChatEvent) => boolean): Promise<ChatEvent> {
    const message = await next((message) => message.type === "event" && predicate(message.event));
    return (message as Extract<ServerMessage, { type: "event" }>).event;
  }

  const client: TestClient = {
    send: (message) => socket.send(JSON.stringify(message)),
    next,
    nextEvent,
    async eventsUntilTurnEnd(chatId) {
      const events: ChatEvent[] = [];
      for (;;) {
        const event = await nextEvent((event) => event.chatId === chatId);
        events.push(event);
        if (event.type === "turn-end") return events;
      }
    },
    close: () => socket.close(),
  };
  clients.push(client);
  return client;
}

async function createChat(client: TestClient, profileId = fakeAgent.id): Promise<string> {
  client.send({ type: "create-chat", requestId: randomUUID(), profileId, workingFolder: workFolder });
  const message = await client.next((message) => message.type === "chat" || message.type === "error");
  assert.equal(message.type, "chat", JSON.stringify(message));
  return message.chat.id;
}

function sendPrompt(client: TestClient, chatId: string, prompt: string, requestId: string = randomUUID()): void {
  client.send({ type: "send", requestId, chatId, prompt });
}

async function history(client: TestClient, chatId: string): Promise<ChatEvent[]> {
  client.send({ type: "open-chat", chatId });
  const events: ChatEvent[] = [];
  for (;;) {
    const message = await client.next((message) => message.type === "history");
    assert.equal(message.type, "history");
    assert.equal(message.chatId, chatId);
    events.push(...message.events);
    if (!message.more) return events;
  }
}

async function eventually(isReached: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + waitLimitMs;
  while (!(await isReached())) {
    assert.ok(Date.now() < deadline, "The expected state was not reached in time");
    await delay(20);
  }
}

function errorFor(client: TestClient) {
  return client.next((message) => message.type === "error");
}

function loggedArgs(): string[][] {
  return readFileSync(argsLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
}

function httpGet(path: string, headers: Record<string, string> = {}): Promise<IncomingMessage & { body: string }> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port: server.port, path, headers }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (text: string) => (body += text));
      response.on("end", () => resolve(Object.assign(response, { body })));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

function disconnectWhileSending(message: ClientMessage): Promise<void> {
  const payload = Buffer.from(JSON.stringify(message));
  const mask = Buffer.alloc(4);
  const length = Buffer.from([0x81, 0xfe, payload.length >> 8, payload.length & 0xff]);
  const frame = Buffer.concat([length, mask, payload]);
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1",
      port: server.port,
      path: webSocketPath,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    outgoing.on("upgrade", (_response, socket) => {
      socket.on("close", () => resolve());
      socket.resume();
      socket.end(frame.subarray(0, -1));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

function promptIds(events: ChatEvent[]): (string | undefined)[] {
  return events.flatMap((event) => (event.type === "user" ? [event.requestId] : []));
}

function upgradeStatus(headers: Record<string, string>): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1",
      port: server.port,
      path: webSocketPath,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
        ...headers,
      },
    });
    outgoing.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("deletion reaches every tab and leaves the working folder intact", async () => {
  const client = await connect();
  const observer = await connect();
  const chatId = await createChat(client);
  const file = join(workFolder, "keep.txt");
  writeFileSync(file, "keep");
  store.appendEvent(chatId, { type: "text", text: "sample" });
  client.send({ type: "delete-chat", chatId });
  for (const tab of [client, observer]) {
    const deleted = await tab.next((message) => message.type === "chat-deleted");
    assert.deepEqual(deleted, { type: "chat-deleted", chatId });
  }
  assert.equal(readFileSync(file, "utf8"), "keep");
  observer.send({ type: "open-chat", chatId });
  const error = await errorFor(observer);
  assert.ok(error.type === "error" && error.chatId === chatId);
  const reconnected = await connect();
  reconnected.send({ type: "hello", version: 4 });
  const init = await reconnected.next(() => true);
  assert.deepEqual(init.type === "init" && init.chats, []);
});

test("answers hello with profile summaries, chats and the default working folder", async () => {
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  const init = await client.next(() => true);
  assert.equal(init.type, "init");
  assert.ok(init.serverStartedAt && init.serverStartedAt <= Date.now());
  const reconnected = await connect();
  reconnected.send({ type: "hello", version: 4 });
  const next = await reconnected.next(() => true);
  assert.equal(next.type, "init");
  assert.equal(next.serverStartedAt, init.serverStartedAt);
  assert.deepEqual(init, {
    type: "init",
    serverStartedAt: init.serverStartedAt,
    folderPicker: true,
    version: 4,
    profiles: [
      { id: "fake", label: "Fake agent", agent: "claude", checkingModels: true },
      { id: "missing", label: "Missing agent", agent: "claude", checkingModels: true },
    ],
    chats: [],
    agents: [],
    customProfiles: [],
    supportedAgents: [
      { kind: "claude", label: "Claude Code", takesConfigFolder: true },
      { kind: "codex", label: "Codex", takesConfigFolder: true },
      { kind: "agy", label: "agy" },
      { kind: "opencode", label: "OpenCode" },
    ],
    defaultWorkingFolder: workFolder,
  });
});

test("an available update reaches open pages and every page that opens later", async () => {
  const update = { version: "1.3.0", currentVersion: "1.2.4", command: "urakle update" };
  const isUpdate = (message: ServerMessage) => message.type === "update-available";
  const open = await connect();
  server.announceUpdate(update);
  assert.deepEqual(await open.next(isUpdate), { type: "update-available", update });
  const later = await connect();
  later.send({ type: "hello", version: 4 });
  await later.next((message) => message.type === "init");
  assert.deepEqual(await later.next(isUpdate), { type: "update-available", update });
});

test("only the requesting tab receives the chosen folder, cancellation or manual fallback", async () => {
  let picks = 0;
  await restart({
    chooseFolder: async () => {
      if (++picks === 1) return workFolder;
      if (picks === 2) return undefined;
      throw new Error("No desktop");
    },
  });
  const first = await connect();
  const second = await connect();
  for (const response of [{ folder: workFolder }, {}, { unavailable: true }]) {
    const requestId = randomUUID();
    first.send({ type: "pick-folder", requestId });
    assert.deepEqual(await first.next(() => true), { type: "folder-picked", requestId, ...response });
  }
  second.send({ type: "hello", version: 4 });
  const init = await second.next(() => true);
  assert.deepEqual(init.type === "init" && init.chats, []);
});

test("a page of another version is asked to reload, gets no init or updates and cannot send", async () => {
  const current = await connect();
  const chatId = await createChat(current);
  for (const hello of [{ type: "hello" }, { type: "hello", version: 3 }, { type: "hello", version: 5 }]) {
    const other = await connect();
    other.send(hello as unknown as ClientMessage);
    const answer = await other.next(() => true);
    assert.equal(answer.type === "error" && answer.reload, true);
    assert.match(answer.type === "error" ? answer.message : "", /reload the page/);

    await createChat(current);
    other.send({ type: "send", chatId, prompt: "hello" } as unknown as ClientMessage);
    assert.deepEqual(await other.next(() => true), answer);
    sendPrompt(other, chatId, "hello");
    assert.deepEqual(await other.next(() => true), answer);
  }
  assert.deepEqual(listEvents(store, chatId), []);
  current.send({ type: "hello", version: 4 });
  await current.next((message) => message.type === "init");
});

test("model discovery and limits use each profile environment and share results across tabs and reconnects", async () => {
  const script = join(folder, "bin", "fake-agent.mjs");
  const fixture = join(import.meta.dirname, "../../../packages/adapters/fixtures/limits/codex.json");
  writeFileSync(script, `
    import { appendFileSync, readFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const methods = [];
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method } = JSON.parse(line);
      methods.push(method);
      if (id === 1) console.log(JSON.stringify({ id, result: {} }));
      if (method === "model/list") {
        const model = "example-" + process.env.URAKLE_TEST_USAGE;
        const data = [{ model, supportedReasoningEfforts: [{ reasoningEffort: "low" }], extra: "private" }];
        console.log(JSON.stringify({ id, result: { data, nextCursor: null } }));
      }
      if (method === "account/rateLimits/read") {
        const data = JSON.parse(readFileSync(${JSON.stringify(fixture)}, "utf8"));
        data.result.rateLimitsByLimitId.codex.primary.usedPercent = Number(process.env.URAKLE_TEST_USAGE);
        data.result.extra = "private";
        console.log(JSON.stringify(data));
      }
    }
    appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify([process.cwd(), ...process.argv.slice(2), ...methods]) + "\\n");
  `);
  const profiles = ["12", "57"].map((usage) => ({
    ...fakeAgent, agent: "codex", id: usage, env: { URAKLE_TEST_USAGE: usage }, extraArgs: ["private"],
  }));
  await restart({ profiles: [...profiles, missingAgent] });
  const expected = profiles.map(({ id }) => [{ id: "example-" + id, label: "example-" + id, effortLevels: ["low"] }]);
  const tabs = [await connect(), await connect()];
  for (const client of tabs) client.send({ type: "hello", version: 4 });
  for (const client of tabs) {
    const init = await client.next((message) => message.type === "init");
    assert.equal(init.type, "init");
    assert.deepEqual(init.chats, []);
    assert.ok(!JSON.stringify(init.profiles).includes("private"));
    const checked = init.profiles.filter(({ checkingModels }) => !checkingModels);
    const models = new Map<string, unknown>(checked.map((profile) => [profile.id, profile.models]));
    const usage = new Map<string, number | undefined>();
    while (models.size < 3 || usage.size < 2) {
      const message = await client.next(({ type }) => type === "models" || type === "limits");
      assert.ok(!JSON.stringify(message).includes("private"));
      if (message.type === "models") models.set(message.profileId, message.models);
      if (message.type !== "limits") continue;
      assert.ok(message.limits.reportedAt);
      usage.set(message.profileId, message.limits.hourly?.usedPercent);
    }
    assert.deepEqual(["12", "57", missingAgent.id].map((id) => models.get(id)), [...expected, undefined]);
    assert.deepEqual(usage, new Map([["12", 12], ["57", 57]]));
  }
  const reloaded = await connect();
  reloaded.send({ type: "hello", version: 4 });
  const init = await reloaded.next(() => true);
  assert.equal(init.type, "init");
  assert.deepEqual(init.profiles.map((profile) => profile.limits?.hourly?.usedPercent), [12, 57, undefined]);
  assert.deepEqual(store.listChats(), []);
  const runs = loggedArgs();
  assert.deepEqual(init.profiles.map((profile) => profile.models), [...expected, undefined]);
  assert.deepEqual(runs.map((args) => args.at(-1)).sort(), [
    "account/rateLimits/read", "account/rateLimits/read", "model/list", "model/list",
  ]);
  for (const [cwd, ...args] of runs) {
    assert.ok(cwd && !existsSync(cwd));
    assert.deepEqual(args.slice(0, -1), ["app-server", "--listen", "stdio://", "initialize", "initialized"]);
  }
});

test("skills are listed for the asking tab from the chat's working folder", async () => {
  const script = join(folder, "bin", "fake-agent.mjs");
  const fixture = join(import.meta.dirname, "../../../packages/adapters/fixtures/skills/claude.json");
  writeFileSync(script, `
    import { appendFileSync, readFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    for await (const line of createInterface({ input: process.stdin })) {
      const reply = JSON.parse(readFileSync(${JSON.stringify(fixture)}, "utf8"));
      reply.response.request_id = JSON.parse(line).request_id;
      console.log(JSON.stringify(reply));
    }
    appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify([process.cwd(), ...process.argv.slice(2)]) + "\\n");
  `);
  const tabs = [await connect(), await connect()];
  for (const client of tabs) {
    client.send({ type: "hello", version: 4 });
    await client.next((message) => message.type === "init");
  }
  const chatId = await createChat(tabs[0]!);
  tabs[0]!.send({ type: "list-skills", chatId });
  const message = await tabs[0]!.next((message) => message.type === "skills");
  assert.deepEqual(message.type === "skills" && message.skills.map(({ name }) => name), [
    "example-plugin:example-skill", "probe-command", "probe-skill",
  ]);
  const queries = loggedArgs().filter((args) => args.includes("--no-session-persistence"));
  const skillQueries = queries.filter((args) => !args.includes("--safe-mode"));
  assert.deepEqual(skillQueries.map(([cwd]) => cwd), [workFolder]);
  assert.ok(queries.filter((args) => args.includes("--safe-mode")).every(([cwd]) => cwd !== workFolder));
  tabs[1]!.send({ type: "hello", version: 4 });
  const next = await tabs[1]!.next((message) => message.type === "init" || message.type === "skills");
  assert.equal(next.type, "init");
});

test("files are listed for the asking tab relative to the chat's working folder", async () => {
  mkdirSync(join(workFolder, "notes"), { recursive: true });
  writeFileSync(join(workFolder, "notes", "todo.md"), "");
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  await client.next((message) => message.type === "init");
  const chatId = await createChat(client);
  client.send({ type: "list-files", chatId, folder: "notes/" });
  assert.deepEqual(await client.next((message) => message.type === "files"), {
    type: "files", chatId, folder: "notes/", entries: [{ name: "todo.md", kind: "file" }],
  });
  client.send({ type: "list-files", chatId, folder: "../" });
  const parent = await client.next((message) => message.type === "files");
  assert.ok(parent.type === "files" && parent.entries.some(({ name, kind }) => kind === "folder" && workFolder.endsWith(name)));
});

test("files are listed for a new chat in the folder it would use, and refused elsewhere", async () => {
  mkdirSync(join(workFolder, "notes"), { recursive: true });
  writeFileSync(join(workFolder, "notes", "todo.md"), "");
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  await client.next((message) => message.type === "init");
  client.send({ type: "list-new-chat-files", workingFolder: workFolder, folder: "notes/" });
  assert.deepEqual(await client.next((message) => message.type === "new-chat-files"), {
    type: "new-chat-files", workingFolder: workFolder, folder: "notes/", entries: [{ name: "todo.md", kind: "file" }],
  });
  for (const workingFolder of [join(workFolder, "missing"), "."]) {
    client.send({ type: "list-new-chat-files", workingFolder, folder: "" });
    const refused = await client.next((message) => message.type === "new-chat-files");
    assert.ok(refused.type === "new-chat-files" && refused.entries.length === 0);
    assert.match(refused.unavailable ?? "", /^The working folder /);
  }
});

test("a failed model listing is discarded, explained and not repeated for the next page", async () => {
  const script = join(folder, "bin", "fake-agent.mjs");
  writeFileSync(script, `
    import { appendFileSync } from "node:fs";
    if (process.argv[2] !== "models") process.exit(0);
    const id = process.env.URAKLE_TEST_PROFILE;
    appendFileSync(${JSON.stringify(join(folder, "attempt-"))} + id, "x");
    console.log("sample-high\\tSample (High)");
    console.log("sample-low\\tSample (Low)");
    if (id === "failed") process.exitCode = 1;
  `);
  const profiles = ["ready", "failed"].map((id) => ({
    ...fakeAgent, agent: "agy", id, env: { URAKLE_TEST_PROFILE: id },
  }));
  await restart({ profiles });
  const ready = { models: [{ id: "sample", label: "Sample", effortLevels: ["high", "low"] }] };
  const failed = { modelsProblem: "it ended with exit code 1" };
  const first = await connect();
  first.send({ type: "hello", version: 4 });
  const answers = new Map<string, ServerMessage>();
  while (answers.size < 2) {
    const message = await first.next(({ type }) => type === "models", 5000);
    if (message.type === "models") answers.set(message.profileId, message);
  }
  assert.deepEqual(answers.get("ready"), { type: "models", profileId: "ready", ...ready });
  assert.deepEqual(answers.get("failed"), { type: "models", profileId: "failed", ...failed });
  const second = await connect();
  second.send({ type: "hello", version: 4 });
  const init = await second.next((message) => message.type === "init");
  const expected = [["ready", ready], ["failed", failed]] as const;
  assert.deepEqual(init.type === "init" && init.profiles, expected.map(([id, listing]) => ({ id, label: fakeAgent.label, agent: "agy", ...listing })));
  for (const { id } of profiles) assert.equal(readFileSync(join(folder, `attempt-${id}`), "utf8"), "x");
});

test("an agent CLI that ends with an error is explained once in the terminal and on the page, without secrets", async () => {
  const secret = "example-secret-value";
  const binaryPath = installAgent("signed-out-agent", `
    console.error("Please sign in with key " + process.env.SAMPLE_API_KEY);
    process.exitCode = 1;
  `);
  const signedOut = { id: "signed-out", label: "Signed out", agent: "claude", binaryPath, env: { SAMPLE_API_KEY: secret } };
  await restart({ profiles: [signedOut] });
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  const reason = "it ended with exit code 1: Please sign in with key [hidden]";
  assert.deepEqual(await client.next(({ type }) => type === "models"), { type: "models", profileId: "signed-out", modelsProblem: reason });
  const chatId = await createChat(client, "signed-out");
  client.send({ type: "list-skills", chatId });
  assert.deepEqual(await client.next(({ type }) => type === "skills"), { type: "skills", chatId, skills: [], unavailable: true });
  assert.equal(printedProblems.length, 1);
  assert.match(printedProblems[0] ?? "", /^could not check the (login|models|limits) of "Signed out": /);
  assert.ok(printedProblems[0]?.endsWith(reason));
});

test("a signed-out agent is listed but takes no new chat until it is signed in", async () => {
  const loginFile = join(folder, "signed-in");
  const binaryPath = installAgent("account-agent", `
    import { existsSync } from "node:fs";
    if (process.argv[2] !== "auth") process.exit(0);
    const loggedIn = existsSync(${JSON.stringify(loginFile)});
    console.log(JSON.stringify({ loggedIn }, null, 2));
    process.exitCode = loggedIn ? 0 : 1;
  `);
  await restart({ profiles: [{ id: "account", label: "Account", agent: "claude", binaryPath }] });
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  assert.deepEqual(await client.next(({ type }) => type === "login"), { type: "login", profileId: "account", signedOut: true });
  client.send({ type: "create-chat", requestId: "one", profileId: "account", workingFolder: workFolder });
  const refused = await errorFor(client);
  assert.equal(refused.type === "error" && refused.message, '"Account" is not signed in. Sign in with its CLI first.');
  writeFileSync(loginFile, "");
  const reloaded = await connect();
  reloaded.send({ type: "hello", version: 4 });
  const init = await reloaded.next(({ type }) => type === "init");
  assert.equal(init.type === "init" && init.profiles[0]?.signedOut, true);
  assert.deepEqual(await reloaded.next(({ type }) => type === "login"), { type: "login", profileId: "account" });
  const again = await reloaded.next(({ type }) => type === "profiles");
  assert.deepEqual(again.type === "profiles" && again.profiles, [{ id: "account", label: "Account", agent: "claude", checkingModels: true }]);
  await createChat(client, "account");
  assert.ok(!printedProblems.some((message) => message.includes("login")), printedProblems.join());
});

test("a changed custom profile is checked again with its new config folder", async () => {
  const folders = ["first", "second"].map((name) => join(folder, name));
  for (const path of folders) mkdirSync(path);
  const binaryPath = installAgent("folder-agent", `
    import { basename } from "node:path";
    import { createInterface } from "node:readline";
    const name = basename(process.env.CLAUDE_CONFIG_DIR);
    if (process.argv[2] === "auth") {
      console.log(JSON.stringify({ loggedIn: name === "second" }));
      process.exit(0);
    }
    for await (const line of createInterface({ input: process.stdin })) {
      const { request_id, request } = JSON.parse(line);
      const usage = { rate_limits_available: true, rate_limits: { seven_day: { utilization: name === "first" ? 91 : 12 } } };
      const models = { models: [{ value: name, displayName: name }] };
      const response = { subtype: "success", request_id, response: request.subtype === "get_usage" ? usage : models };
      console.log(JSON.stringify({ type: "control_response", response }));
    }
  `);
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  const seen = async (weekly: number, model: string) => {
    const missing = new Set(["limits", "models"]);
    while (missing.size > 0) {
      const message = await client.next(({ type }) => type === "limits" || type === "models");
      if (!("profileId" in message) || message.profileId !== "claude-mine") continue;
      if (message.type === "limits") assert.equal(message.limits.weekly?.usedPercent, weekly);
      if (message.type === "models") assert.deepEqual(message.models?.map(({ id }) => id), [model]);
      missing.delete(message.type);
    }
  };
  const profile = { label: "Mine", agent: "claude", binaryPath, configFolder: folders[0] };
  client.send({ type: "save-profile", requestId: "one", profile });
  await seen(91, "first");
  client.send({ type: "save-profile", requestId: "two", profile: { ...profile, id: "claude-mine", label: "Yours", configFolder: folders[1] } });
  const changed = await client.next((message) => message.type === "profiles" && message.customProfiles[0]?.label === "Yours");
  const summary = changed.type === "profiles" ? changed.profiles.find(({ id }) => id === "claude-mine") : undefined;
  assert.deepEqual(summary, { id: "claude-mine", label: "Yours", agent: "claude", checkingModels: true });
  await seen(12, "second");
});

test("a custom profile reaches every tab, works without a restart and can be changed and deleted", async () => {
  const accountFolder = join(folder, "account-b");
  mkdirSync(accountFolder);
  const [client, observer] = [await connect(), await connect()];
  const profile = { label: "Claude B", agent: "claude", binaryPath: fakeAgent.binaryPath, configFolder: accountFolder };
  client.send({ type: "save-profile", requestId: "one", profile });
  for (const tab of [client, observer]) {
    const listed = await tab.next(({ type }) => type === "profiles");
    assert.ok(listed.type === "profiles");
    assert.deepEqual(listed.customProfiles, [{ id: "claude-b", ...profile }]);
    assert.deepEqual(listed.profiles.map(({ id }) => id), ["fake", "missing", "claude-b"]);
    assert.ok(!JSON.stringify(listed.profiles).includes(accountFolder));
  }
  assert.deepEqual(await client.next(() => true), { type: "profile-saved", requestId: "one" });
  const chatId = await createChat(client, "claude-b");
  sendPrompt(client, chatId, "hello");
  const end = (await client.eventsUntilTurnEnd(chatId)).at(-1);
  assert.equal(end?.type === "turn-end" && end.reason, "completed");

  client.send({ type: "save-profile", requestId: "two", profile: { ...profile, id: "claude-b", binaryPath: join(folder, "gone") } });
  const refused = await errorFor(client);
  assert.ok(refused.type === "error" && refused.requestId === "two" && /was not saved: its program is missing/.test(refused.message));

  client.send({ type: "delete-profile", requestId: "three", profileId: "claude-b" });
  const left = await observer.next(({ type }) => type === "profiles");
  assert.deepEqual(left.type === "profiles" && left.customProfiles, []);
  sendPrompt(client, chatId, "again");
  const unavailable = await errorFor(client);
  assert.equal(unavailable.type === "error" && unavailable.message, 'The profile "claude-b" is not available.');
});

async function restartWithSilentAgent(): Promise<void> {
  const binaryPath = installAgent("silent-agent", "setInterval(() => {}, 1000);");
  await restart({ profiles: [fakeAgent, { id: "silent", label: "Silent agent", agent: "claude", binaryPath }] });
}

test("a page is ready within a second while an agent CLI never answers, and other agents work", async () => {
  await restartWithSilentAgent();
  const client = await connect();
  client.send({ type: "hello", version: 4 });
  await client.next((message) => message.type === "init", 1000);
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");
  const end = (await client.eventsUntilTurnEnd(chatId)).at(-1);
  assert.equal(end?.type === "turn-end" && end.reason, "completed");
  await server.close();
  assert.deepEqual(printedProblems.filter((message) => message.includes("Silent agent")), []);
});

test("Stop works right after a reconnect while an agent CLI never answers", async () => {
  await restartWithSilentAgent();
  const observer = await connect();
  const chatId = await createChat(observer);
  sendPrompt(observer, chatId, "wait");
  await observer.nextEvent(({ type }) => type === "session");
  const reconnected = await connect();
  reconnected.send({ type: "hello", version: 4 });
  reconnected.send({ type: "stop", chatId });
  const end = await observer.next((message) => message.type === "event" && message.event.type === "turn-end", 3000);
  assert.equal(end.type === "event" && end.event.type === "turn-end" && end.event.reason, "stopped");
});

test("limits reach other clients and reconnects only for the reporting profile", async () => {
  const client = await connect();
  const observer = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");
  const message = await observer.next((message) => message.type === "limits");
  assert.equal(message.type, "limits");
  assert.equal(message.profileId, fakeAgent.id);
  assert.equal(message.limits.hourly?.usedPercent, 50);
  assert.equal(message.limits.weekly?.usedPercent, 50);
  await client.eventsUntilTurnEnd(chatId);
  const reloaded = await connect();
  reloaded.send({ type: "hello", version: 4 });
  const init = await reloaded.next((message) => message.type === "init");
  assert.equal(init.type, "init");
  const latest = init.profiles[0]?.limits;
  assert.ok(latest?.reportedAt && message.limits.reportedAt);
  assert.ok(latest.reportedAt >= message.limits.reportedAt);
  assert.deepEqual(latest, { ...message.limits, reportedAt: latest.reportedAt });
  assert.equal(init.profiles[1]?.limits, undefined);
});

test("runs a turn, streams its events and keeps the history", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");

  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.map(({ type }) => type),
    ["user", "session", "tool-call", "tool-result", "text-delta", "text-delta", "text-delta", "text", "turn-end"],
  );
  assert.deepEqual(events.at(-1), { ...events.at(-1), type: "turn-end", reason: "completed", exitCode: 0 });
  const deltas = events.filter(({ type }) => type === "text-delta");
  const toolResult = events.find(({ type }) => type === "tool-result");
  assert.ok(deltas.every(({ seq }) => seq === toolResult?.seq));
  assert.ok(events.every((event) => event.chatId === chatId && typeof event.timestamp === "number"));

  const stored = events.filter(({ type }) => type !== "text-delta");
  assert.deepEqual(await history(client, chatId), stored);
  assert.deepEqual(
    stored.map(({ seq }) => seq),
    [1, 2, 3, 4, 5, 6],
  );

  const reloaded = await connect();
  assert.deepEqual(await history(reloaded, chatId), stored);
  assert.equal(store.getChat(chatId)?.sessionId, fixtureSession);
  assert.equal(store.getChat(chatId)?.status, "idle");
});

test("marks the chat running during a turn and idle after it", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");
  const running = await client.next((message) => message.type === "chat");
  assert.equal(running.type === "chat" && running.chat.status, "running");
  await client.nextEvent(({ type }) => type === "turn-end");
  const idle = await client.next((message) => message.type === "chat");
  assert.equal(idle.type === "chat" && idle.chat.status, "idle");
});

test("sends an agent's status live but does not store it", async () => {
  await restart({ profiles: [{ ...fakeAgent, agent: "codex" }] });
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "retry");
  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.map((event) => (event.type === "status" ? event.message : event.type)),
    ["user", "Reconnecting... 2/5", "text", "turn-end"],
  );
  assert.deepEqual(
    (await history(client, chatId)).map(({ type }) => type),
    ["user", "text", "turn-end"],
  );
});

test("resumes the agent session on the next turn", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "first");
  await client.nextEvent(({ type }) => type === "turn-end");
  sendPrompt(client, chatId, "second");
  await client.nextEvent(({ type }) => type === "turn-end");

  const [first, second] = loggedArgs();
  assert.ok(first && !first.includes("--resume"));
  assert.ok(second);
  assert.equal(second[second.indexOf("--resume") + 1], fixtureSession);
  assert.equal(second.at(-1), "second");
});

test("starts a new session after the agent lost the old one, and says so", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");
  await client.eventsUntilTurnEnd(chatId);
  sendPrompt(client, chatId, "forgotten");
  const events = await client.eventsUntilTurnEnd(chatId);
  const errors = events.flatMap((event) => (event.type === "error" ? event.message : []));
  assert.equal(errors.length, 2);
  assert.match(errors[1] ?? "", /no longer has this conversation/);
  assert.equal(store.getChat(chatId)?.sessionId, undefined);

  sendPrompt(client, chatId, "hello again");
  await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    loggedArgs().map((args) => args.includes("--resume")),
    [false, true, false],
  );
  assert.equal(store.getChat(chatId)?.sessionId, fixtureSession);
});

test("keeps the session when a follow-up turn fails for another reason", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  for (const prompt of ["hello", "crash"]) {
    sendPrompt(client, chatId, prompt);
    await client.eventsUntilTurnEnd(chatId);
  }
  assert.equal(store.getChat(chatId)?.sessionId, fixtureSession);
});

test("stops a running turn and holds the message that was queued meanwhile", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "wait");
  await client.nextEvent(({ type }) => type === "session");

  sendPrompt(client, chatId, "again", "queued");
  await client.next((message) => message.type === "chat" && message.chat.queue?.[0]?.held === undefined && message.chat.queue?.length === 1);

  client.send({ type: "stop", chatId });
  const end = await client.nextEvent(({ type }) => type === "turn-end");
  assert.equal(end.type === "turn-end" && end.reason, "stopped");
  assert.equal(store.getChat(chatId)?.status, "idle");
  assert.deepEqual(
    (await history(client, chatId)).map(({ type }) => type),
    ["user", "session", "turn-end"],
  );
  assert.equal(loggedArgs().length, 1);
  assert.deepEqual(store.getChat(chatId)?.queue, [{ requestId: "queued", prompt: "again", held: true }]);
});

test("a message from a second tab is queued while the first tab's turn runs, and runs once however often it is sent", async () => {
  const [first, second] = [await connect(), await connect()];
  const chatId = await createChat(first);
  sendPrompt(first, chatId, "wait", "from-first");
  sendPrompt(second, chatId, "hello", "from-second");
  sendPrompt(second, chatId, "hello", "from-second");
  await first.next((message) => message.type === "chat" && message.chat.queue !== undefined);
  assert.deepEqual(promptIds(listEvents(store, chatId)), ["from-first"]);

  first.send({ type: "stop", chatId });
  await second.nextEvent(({ type }) => type === "turn-end");
  first.send({ type: "send-queued", chatId, requestId: "from-second" });
  await second.eventsUntilTurnEnd(chatId);
  assert.equal(store.getChat(chatId)?.queue, undefined);
  assert.deepEqual(promptIds(listEvents(store, chatId)), ["from-first", "from-second"]);
});

test("a prompt cut off by a disconnect is not in the history and runs once when sent again", async () => {
  const chatId = await createChat(await connect());
  const prompt = "hello ".repeat(30);
  await disconnectWhileSending({ type: "send", requestId: "cut-off", chatId, prompt });

  const reconnected = await connect();
  assert.deepEqual(await history(reconnected, chatId), []);
  sendPrompt(reconnected, chatId, prompt, "cut-off");
  await reconnected.eventsUntilTurnEnd(chatId);
  assert.deepEqual(promptIds(listEvents(store, chatId)), ["cut-off"]);
  assert.equal(loggedArgs().length, 1);
});

test("a prompt accepted before a disconnect is in the history and never runs again, also after a restart", async () => {
  const observer = await connect();
  const sender = await connect();
  const chatId = await createChat(observer);
  sendPrompt(sender, chatId, "wait", "accepted");
  await observer.nextEvent(({ type }) => type === "session");
  sender.close();

  const reconnected = await connect();
  assert.deepEqual(promptIds(await history(reconnected, chatId)), ["accepted"]);
  sendPrompt(reconnected, chatId, "wait", "accepted");
  const whileRunning = await reconnected.next(({ type }) => type === "history" || type === "error");
  assert.deepEqual(whileRunning.type === "history" && promptIds(whileRunning.events), ["accepted"]);

  await server.close();
  store.close();
  store = openSqliteStore(join(appDataFolder, "urakle.sqlite"));
  server = await start();
  const afterRestart = await connect();
  sendPrompt(afterRestart, chatId, "wait", "accepted");
  const answer = await afterRestart.next(() => true);
  assert.deepEqual(answer, { type: "history", chatId, events: listEvents(store, chatId) });
  assert.deepEqual(promptIds(listEvents(store, chatId)), ["accepted"]);
  assert.equal(loggedArgs().length, 1);
});

test("two prompts with the same text and different ids both run", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  for (const requestId of ["one", "two"]) {
    sendPrompt(client, chatId, "hello", requestId);
    await client.eventsUntilTurnEnd(chatId);
  }
  assert.deepEqual(promptIds(listEvents(store, chatId)), ["one", "two"]);
  assert.deepEqual(loggedArgs().map((args) => args.at(-1)), ["hello", "hello"]);
});

test("a prompt that could not be saved is rejected with its id and starts no agent", async () => {
  const failingStore: Store = {
    ...store,
    beginTurn: () => {
      throw new Error("disk full");
    },
  };
  await restart({ store: failingStore });
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello", "unsaved");
  assert.deepEqual(await errorFor(client), { type: "error", message: "disk full", chatId, requestId: "unsaved" });
  assert.equal(existsSync(argsLog), false);
});

test("stopping a turn while its first line is half written adds no error", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "half a line");
  await client.nextEvent(({ type }) => type === "user");
  const deadline = Date.now() + waitLimitMs;
  while (!existsSync(argsLog) || loggedArgs().at(-1)?.[0] !== "written") {
    assert.ok(Date.now() < deadline, "the agent wrote nothing");
    await delay(20);
  }
  client.send({ type: "stop", chatId });
  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.map((event) => (event.type === "turn-end" ? event.reason : event.type)),
    ["stopped"],
  );
});

test("fails the turn with a readable message when the profile's binary is missing", async () => {
  const client = await connect();
  const chatId = await createChat(client, missingAgent.id);
  sendPrompt(client, chatId, "hello");
  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.map(({ type }) => type),
    ["user", "turn-end"],
  );
  const end = events.at(-1);
  assert.equal(end?.type === "turn-end" && end.reason, "failed");
  assert.equal(end?.type === "turn-end" && end.exitCode, null);
  assert.equal(end?.type === "turn-end" && end.reason === "failed" && end.errorText, `Command not found: ${missingAgent.binaryPath}`);
  assert.equal(store.getChat(chatId)?.status, "idle");
});

test("fails the turn with the exit code and stderr when the agent exits with an error", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "crash");
  const end = await client.nextEvent(({ type }) => type === "turn-end");
  assert.deepEqual(
    { reason: end.type === "turn-end" && end.reason, exitCode: end.type === "turn-end" && end.exitCode },
    { reason: "failed", exitCode: 2 },
  );
  assert.match(end.type === "turn-end" && end.reason === "failed" ? end.errorText : "", /something broke/);
});

test("masks a profile's secrets in the stderr of a failed turn", async () => {
  const secret = "sample-secret-value";
  await restart({ profiles: [{ ...fakeAgent, env: { SAMPLE_API_KEY: secret } }] });
  const events = await expectFailedTurn(fakeAgent.id, "leak", /^Refused key \[hidden\]$/);
  assert.ok(!JSON.stringify(events).includes(secret));
});

test("leaves out stderr when the agent already reported why it failed", async () => {
  const events = await expectFailedTurn(fakeAgent.id, "reported error", /^$/);
  assert.deepEqual(
    events.map((event) => (event.type === "error" ? event.message : event.type)),
    ["user", "No such session", "turn-end"],
  );
});

test("keeps stderr when the only error is that the output was not understood", async () => {
  const events = await expectFailedTurn(fakeAgent.id, "not understood", /^the real reason$/);
  assert.deepEqual(
    events.map(({ type }) => type),
    ["user", "error", "turn-end"],
  );
});

test("leaves out stderr lines that the adapter knows never explain a failure", async () => {
  await restart({ profiles: [{ ...fakeAgent, agent: "codex" }] });
  await expectFailedTurn(fakeAgent.id, "unknown session", /^Error: no such session$/);
  await expectFailedTurn(fakeAgent.id, "no reason", /^$/);
});

test("shows an error in place of an output line that is too long to read", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "huge reply");
  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.map(({ type }) => type),
    ["user", "session", "error", "turn-end"],
  );
  const error = events.find((event) => event.type === "error");
  assert.match(error?.message ?? "", /too long/);
  assert.deepEqual(await history(client, chatId), events);
});

test("stops running agents when the server closes", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "wait");
  await client.nextEvent(({ type }) => type === "session");
  await server.close();
  const end = listEvents(store, chatId).at(-1);
  assert.equal(end?.type === "turn-end" && end.reason, "stopped");
  assert.equal(store.getChat(chatId)?.status, "idle");
});

test("refuses working folders that are protected, relative or missing", async () => {
  const client = await connect();
  const insideAppData = join(appDataFolder, "inside");
  mkdirSync(insideAppData);
  const cases = [
    { folder: appDataFolder, problem: /app-data folder/ },
    { folder: insideAppData, problem: /app-data folder/ },
    { folder: join(workFolder, "..", "app-data"), problem: /app-data folder/ },
    { folder: "relative/folder", problem: /absolute path/ },
    { folder: join(folder, "absent"), problem: /does not exist/ },
  ];
  for (const { folder: workingFolder, problem } of cases) {
    client.send({ type: "create-chat", requestId: "request", profileId: fakeAgent.id, workingFolder });
    const message = await errorFor(client);
    assert.match(message.type === "error" ? message.message : "", problem);
  }
  assert.deepEqual(store.listChats(), []);
});

test("reports unknown profiles, chats and messages", async () => {
  const client = await connect();
  client.send({ type: "create-chat", requestId: "request", profileId: "nobody", workingFolder: workFolder });
  assert.match(JSON.stringify(await errorFor(client)), /profile \\"nobody\\" is not available/);
  client.send({ type: "open-chat", chatId: "nothing" });
  assert.deepEqual(await errorFor(client), { type: "error", message: 'Unknown chat "nothing".', chatId: "nothing" });
  client.send({ type: "stop", chatId: await createChat(client) });
  assert.match(JSON.stringify(await errorFor(client)), /not running/);
  client.send({ type: "send" } as unknown as ClientMessage);
  assert.deepEqual(await errorFor(client), { type: "error", message: "Unrecognized message." });
});

test("carries messages larger than 64 KiB both ways", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  const prompt = "€".repeat(25_000);
  sendPrompt(client, chatId, prompt);
  const user = await client.nextEvent(({ type }) => type === "user");
  assert.equal(user.type === "user" && user.prompt, prompt);
  await client.nextEvent(({ type }) => type === "turn-end");
});

test("tells only the client that asked which chat is its own, also when two ask for the same", async () => {
  const [first, second] = [await connect(), await connect()];
  const request = { type: "create-chat", profileId: fakeAgent.id, workingFolder: workFolder } as const;
  first.send({ ...request, requestId: "from-first" });
  second.send({ ...request, requestId: "from-second" });
  const answers = await Promise.all([first, second].map((client) => client.next(({ type }) => type === "chat-created")));
  const chatIds = answers.map((answer) => answer.type === "chat-created" && answer.chatId);
  assert.deepEqual(
    answers.map((answer) => answer.type === "chat-created" && answer.requestId),
    ["from-first", "from-second"],
  );
  assert.deepEqual(new Set(chatIds), new Set(store.listChats().map(({ id }) => id)));
  assert.equal(new Set(chatIds).size, 2);
});

test("lists chats newest first", async () => {
  const client = await connect();
  const first = await createChat(client);
  const second = await createChat(client);
  client.send({ type: "hello", version: 4 });
  const message = await client.next((message) => message.type === "init");
  assert.deepEqual(message.type === "init" && message.chats.map(({ id }) => id), [second, first]);
});

test("refuses WebSocket connections from other origins or hosts", async () => {
  const host = `127.0.0.1:${server.port}`;
  assert.equal(await upgradeStatus({ Origin: `http://${host}` }), 101);
  assert.equal(await upgradeStatus({ Origin: "http://example.com" }), 403);
  assert.equal(await upgradeStatus({ Host: `example.com:${server.port}`, Origin: `http://example.com:${server.port}` }), 403);
});

test("serves the web app with a fallback to its index page", async () => {
  writeFileSync(join(webFolder, "app.js"), "export {};");
  const index = await httpGet("/");
  assert.equal(index.statusCode, 200);
  assert.equal(index.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(index.body, webPage);
  assert.equal((await httpGet("/chats/123")).body, webPage);
  const script = await httpGet("/app.js");
  assert.equal(script.headers["content-type"], "text/javascript; charset=utf-8");
  assert.equal(script.body, "export {};");
  assert.equal((await httpGet("/missing.js")).statusCode, 404);
  writeFileSync(join(folder, "secret.txt"), "secret");
  const escaped = await httpGet("/..%2fsecret.txt");
  assert.notEqual(escaped.body, "secret");
  assert.equal(escaped.statusCode, 404);
});

test("no page, file or error answer can be framed by a website or load anything from one", async () => {
  writeFileSync(join(webFolder, "app.js"), "export {};");
  for (const [path, statusCode] of [["/", 200], ["/chats/123", 200], ["/app.js", 200], ["/missing.js", 404]] as const) {
    const { statusCode: actualStatus, headers } = await httpGet(path);
    assert.equal(actualStatus, statusCode, path);
    assert.equal(headers["x-frame-options"], "DENY", path);
    assert.equal(headers["x-content-type-options"], "nosniff", path);
    const policy = String(headers["content-security-policy"]).split("; ");
    assert.ok(policy.includes("default-src 'self'") && policy.includes("frame-ancestors 'none'"), path);
  }
});

test("falls back to a free port when the configured one is busy", async () => {
  const blocker = createServer();
  await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const busyPort = (blocker.address() as AddressInfo).port;
  const other = await start({ port: busyPort });
  try {
    assert.notEqual(other.port, busyPort);
    assert.ok(other.port > 0);
  } finally {
    await other.close();
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test("fails the turn and stops the agent when the parser throws on a line", async () => {
  await restart({ profiles: [brokenProfile("push")] });
  await expectFailedTurn("broken-push", "wait", /internal error: push failed/);
});

test("fails the turn when the parser throws at the end of the output", async () => {
  await restart({ profiles: [brokenProfile("flush")] });
  const events = await expectFailedTurn("broken-flush", "hello", /internal error: flush failed/);
  assert.ok(events.some(({ type }) => type === "text"));
});

test("tool-call inputs reach the page the same live and in the history", async () => {
  await restart({ profiles: [{ ...fakeAgent, agent: "tool-calls" }] });
  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "hello");
  const events = await client.eventsUntilTurnEnd(chatId);
  assert.deepEqual(
    events.slice(1, -1).map(({ chatId, seq, timestamp, ...body }) => body),
    toolCalls,
  );
  assert.deepEqual(await history(client, chatId), events);
});

test("a tool-call input that cannot be saved fails the turn, stops the agent and leaves the chat usable", async () => {
  await restart({
    profiles: ["push", "flush"].map((part) => ({ ...fakeAgent, id: part, agent: `unsupported-${part}` })),
  });
  for (const [part, prompt] of [["push", "wait"], ["flush", "hello"]] as const) {
    const events = await expectFailedTurn(part, prompt, /internal error: The input of the tool call "Tool" cannot be saved/);
    assert.deepEqual(events.map(({ type }) => type), ["user", "turn-end"]);
    const chatId = events[0]!.chatId;
    const client = await connect();
    assert.deepEqual(await history(client, chatId), events);
    sendPrompt(client, chatId, prompt);
    assert.equal((await client.eventsUntilTurnEnd(chatId)).length, 2);
  }
});

test("fails the turn when the adapter cannot create a parser", async () => {
  await restart({ profiles: [brokenProfile("createParser")] });
  const events = await expectFailedTurn("broken-createParser", "hello", /^createParser failed$/);
  assert.deepEqual(
    events.map(({ type }) => type),
    ["user", "turn-end"],
  );
  assert.equal(existsSync(argsLog), false);
});

test("fails the turn and stops the agent when saving an event fails", async () => {
  const failingStore: Store = {
    ...store,
    saveSession: () => {
      throw new Error("disk full");
    },
  };
  await restart({ store: failingStore });
  await expectFailedTurn(fakeAgent.id, "wait", /internal error: disk full/);
});

test("refuses the install folder and symlinks into protected folders", async () => {
  const client = await connect();
  const link = join(folder, "link-to-app-data");
  symlinkSync(appDataFolder, link, "junction");
  for (const workingFolder of [installFolder, join(installFolder, "apps"), link]) {
    client.send({ type: "create-chat", requestId: "request", profileId: fakeAgent.id, workingFolder });
    const message = await errorFor(client);
    assert.match(message.type === "error" ? message.message : "", /app-data folder/);
  }
  assert.deepEqual(store.listChats(), []);
});

test("refuses to send in a chat whose working folder is protected", async () => {
  const client = await connect();
  const chat = store.createChat({ profileId: fakeAgent.id, workingFolder: appDataFolder });
  sendPrompt(client, chat.id, "hello");
  const message = await errorFor(client);
  assert.equal(message.type === "error" && message.chatId, chat.id);
  assert.match(message.type === "error" ? message.message : "", /app-data folder/);
  assert.deepEqual(listEvents(store, chat.id), []);
  assert.equal(store.getChat(chat.id)?.status, "idle");
});

test("answers 500 when a web app file cannot be read", { skip: onWindows ? "Windows has no POSIX file modes" : process.getuid?.() === 0 }, async () => {
  const locked = join(webFolder, "locked.js");
  writeFileSync(locked, "export {};");
  chmodSync(locked, 0o000);
  assert.equal((await httpGet("/locked.js")).statusCode, 500);
});

const mebibyte = 1024 * 1024;
const pageByteLimit = mebibyte;

function countingReads(counts: { events: number }): Store {
  return {
    ...store,
    listEventPage(...args) {
      const page = store.listEventPage(...args);
      counts.events += page.events.length;
      return page;
    },
  };
}

async function seedTexts(count: number, text: string): Promise<string> {
  const dbPath = join(appDataFolder, "urakle.sqlite");
  const chatId = store.createChat({ profileId: fakeAgent.id, workingFolder: workFolder }).id;
  await server.close();
  store.close();
  const db = new DatabaseSync(dbPath);
  try {
    const insert = db.prepare("INSERT INTO events (chat_id, seq, timestamp, type, body) VALUES (?, ?, ?, 'text', ?)");
    db.exec("BEGIN");
    for (let seq = 1; seq <= count; seq++) insert.run(chatId, seq, seq, JSON.stringify({ type: "text", text }));
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  store = openSqliteStore(dbPath);
  server = await start();
  return chatId;
}

function serverMessages(socket: Socket): () => ServerMessage[] {
  let received = Buffer.alloc(0);
  const messages: ServerMessage[] = [];
  socket.on("data", (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
    for (;;) {
      const shortLength = received[1];
      if (shortLength === undefined) return;
      const headerSize = shortLength === 127 ? 10 : shortLength === 126 ? 4 : 2;
      if (received.length < headerSize) return;
      const length =
        shortLength === 127 ? Number(received.readBigUInt64BE(2)) : shortLength === 126 ? received.readUInt16BE(2) : shortLength;
      if (received.length < headerSize + length) return;
      messages.push(JSON.parse(received.subarray(headerSize, headerSize + length).toString("utf8")) as ServerMessage);
      received = received.subarray(headerSize + length);
    }
  });
  return () => messages;
}

function connectWithoutReading(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1",
      port: server.port,
      path: webSocketPath,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    outgoing.on("upgrade", (_response, socket) => resolve(socket));
    outgoing.on("error", reject);
    outgoing.end();
  });
}

function maskedFrame(message: ClientMessage): Buffer {
  const payload = Buffer.from(JSON.stringify(message));
  return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), Buffer.alloc(4), payload]);
}

test("a large history is sent in pages of bounded size, with other work running between them", async (context) => {
  const chatId = await seedTexts(10_000, "x".repeat(1024));

  let started = performance.now();
  const fullText = JSON.stringify({ type: "history", chatId, events: listEvents(store, chatId) });
  const fullMs = performance.now() - started;
  let longestPageMs = 0;
  for (let page = { lastSeq: 0, more: true }; page.more; ) {
    started = performance.now();
    const read = store.listEventPage(chatId, page.lastSeq, { maxEvents: 1000, maxBytes: pageByteLimit });
    JSON.stringify({ type: "history", chatId, events: read.events, more: true });
    longestPageMs = Math.max(longestPageMs, performance.now() - started);
    page = read;
  }

  const socket = new WebSocket(`ws://127.0.0.1:${server.port}${webSocketPath}`);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  const frameSizes: number[] = [];
  const events: ChatEvent[] = [];
  let ticksDuringReplay = 0;
  let longestBlockMs = 0;
  let lastTick = performance.now();
  const ticker = setInterval(() => {
    const now = performance.now();
    longestBlockMs = Math.max(longestBlockMs, now - lastTick);
    lastTick = now;
    if (frameSizes.length > 0) ticksDuringReplay++;
  }, 1);
  started = performance.now();
  const replayed = new Promise<void>((resolve) => {
    socket.addEventListener("message", ({ data }) => {
      const text = String(data);
      const message = JSON.parse(text) as ServerMessage;
      if (message.type !== "history") return;
      frameSizes.push(Buffer.byteLength(text));
      events.push(...message.events);
      if (!message.more) resolve();
    });
  });
  socket.send(JSON.stringify({ type: "open-chat", chatId } satisfies ClientMessage));
  await replayed;
  const replayMs = performance.now() - started;
  clearInterval(ticker);
  socket.close();

  context.diagnostic(
    `full read and serialize: ${fullMs.toFixed(1)} ms for ${Buffer.byteLength(fullText)} bytes; ` +
      `longest page read and serialize: ${longestPageMs.toFixed(1)} ms; replay over the socket: ${replayMs.toFixed(0)} ms ` +
      `in ${frameSizes.length} frames of at most ${Math.max(...frameSizes)} bytes; ` +
      `longest event-loop block during replay (server and test client): ${longestBlockMs.toFixed(1)} ms`,
  );
  assert.ok(frameSizes.length >= 10, String(frameSizes.length));
  assert.ok(Math.max(...frameSizes) < pageByteLimit * 1.25, String(Math.max(...frameSizes)));
  assert.ok(ticksDuringReplay > 0);
  assert.deepEqual(events, listEvents(store, chatId));
});

test("a page that does not read holds back its history, while another chat streams and stops, then gets all of it in order", async (context) => {
  const bigChatId = await seedTexts(600, "y".repeat(100 * 1024));
  const reads = { events: 0 };
  await restart({ store: countingReads(reads) });

  const slow = await connectWithoutReading();
  slow.write(maskedFrame({ type: "open-chat", chatId: bigChatId }));
  await delay(300);
  const readWhileStalled = reads.events;

  const client = await connect();
  const chatId = await createChat(client);
  sendPrompt(client, chatId, "wait");
  await client.nextEvent(({ type }) => type === "session");
  const stopped = performance.now();
  client.send({ type: "stop", chatId });
  const end = await client.nextEvent(({ type }) => type === "turn-end");
  const stopMs = performance.now() - stopped;
  assert.equal(end.type === "turn-end" && end.reason, "stopped");
  context.diagnostic(`events read while the page did not read: ${readWhileStalled} of 600; stop took ${stopMs.toFixed(0)} ms`);
  assert.ok(readWhileStalled < 300, `${readWhileStalled} of 600 events read while the page did not read`);
  assert.equal(reads.events, readWhileStalled);

  const messages = serverMessages(slow);
  const deadline = Date.now() + waitLimitMs;
  const isLastPage = (message: ServerMessage) => message.type === "history" && !message.more;
  while (!messages().some(isLastPage) && Date.now() < deadline) await delay(20);
  slow.destroy();
  const pages = messages().filter((message) => message.type === "history");
  const seqs = pages.flatMap((message) => (message.type === "history" ? message.events.map(({ seq }) => seq) : []));
  assert.deepEqual(seqs, Array.from({ length: 600 }, (_, index) => index + 1));
  assert.ok(pages.length > 1);
  assert.ok(stopMs < 5_000, `${stopMs} ms`);
});

const png = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");

async function upload(body: Buffer, headers: Record<string, string> = {}): Promise<{ status: number; answer: { name?: string; error?: string } }> {
  const response = await fetch(`${server.url}/images`, { method: "POST", body: new Uint8Array(body), headers });
  return { status: response.status, answer: (await response.json()) as { name?: string; error?: string } };
}

test("an uploaded image can be read back under its name, and only by urakle's own pages", async () => {
  const { status, answer } = await upload(png, { Origin: server.url });
  assert.equal(status, 201);
  const response = await fetch(`${server.url}/images/${answer.name}`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal((await upload(png, { Origin: "http://example.com" })).status, 403);
  const foreign = await httpGet(`/images/${answer.name}`, { Host: `example.com:${server.port}` });
  assert.equal(foreign.statusCode, 403);
});

test("an SVG drawing from an agent is served so that nothing in it can run or load", async () => {
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  const kept = await createImages(join(appDataFolder, "images")).keep("chat", Buffer.from(drawing));
  const response = await fetch(`${server.url}/images/${kept?.name}`);
  assert.equal(response.headers.get("content-type"), "image/svg+xml");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const policy = (response.headers.get("content-security-policy") ?? "").split("; ");
  assert.ok(policy.includes("default-src 'none'") && policy.includes("sandbox"));
  assert.ok(!policy.some((rule) => rule.startsWith("script-src") || rule.includes("allow-")));
  assert.equal(await response.text(), drawing);
});

test("an upload that is not an image or is too large is answered with the reason", async () => {
  assert.deepEqual(await upload(Buffer.from("<svg/>")), {
    status: 400,
    answer: { error: "This is not a PNG, JPEG, GIF or WebP image." },
  });
  const tooLarge = await upload(Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]));
  assert.deepEqual(tooLarge, { status: 400, answer: { error: "The image is larger than 3.75 MB." } });
});

test("requests for other names or with other methods get no file", async () => {
  for (const path of ["/images/", "/images/nothing.png", "/images/..%2furakle.sqlite", "/images/../urakle.sqlite"]) {
    const { statusCode, body } = await httpGet(path);
    assert.equal(statusCode, 404, path);
    assert.doesNotMatch(body, /SQLite/);
  }
  assert.equal((await httpGet("/images")).statusCode, 405);
  assert.equal((await fetch(`${server.url}/images/nothing.png`, { method: "DELETE" })).status, 405);
});

test("a repeated request to create a chat gets the same chat while it is unused, also on another connection", async () => {
  const wanted = { type: "create-chat", requestId: "mine", profileId: fakeAgent.id, workingFolder: workFolder } as const;
  const ask = async (change: { model?: string } = {}) => {
    const client = await connect();
    client.send({ ...wanted, ...change });
    const answer = await client.next(({ type }) => type === "chat-created");
    return { client, chatId: answer.type === "chat-created" ? answer.chatId : "" };
  };
  const first = await ask();
  const again = await ask();
  assert.equal(again.chatId, first.chatId);
  assert.equal(store.listChats().length, 1);
  sendPrompt(again.client, again.chatId, "hello");
  await again.client.nextEvent(({ type }) => type === "turn-end");
  assert.notEqual((await ask()).chatId, first.chatId);
});

test("while a folder dialog is open, another tab is told so and can use it afterwards", async () => {
  const dialogs: ((folder: string) => void)[] = [];
  await restart({ chooseFolder: () => new Promise((resolve) => dialogs.push(resolve)) });
  const [first, second] = [await connect(), await connect()];
  first.send({ type: "pick-folder", requestId: "one" });
  await eventually(() => dialogs.length === 1);
  second.send({ type: "pick-folder", requestId: "two" });
  assert.deepEqual(await second.next(() => true), { type: "folder-picked", requestId: "two", busy: true });
  dialogs[0]?.(workFolder);
  assert.deepEqual(await first.next(() => true), { type: "folder-picked", requestId: "one", folder: workFolder });
  second.send({ type: "pick-folder", requestId: "three" });
  await eventually(() => dialogs.length === 2);
  dialogs[1]?.(workFolder);
  assert.deepEqual(await second.next(() => true), { type: "folder-picked", requestId: "three", folder: workFolder });
});

test("refuses more connections than the limit and takes new ones when some are closed", async () => {
  const headers = { Origin: `http://127.0.0.1:${server.port}` };
  await Promise.all(Array.from({ length: maxConnections }, connect));
  assert.equal(await upgradeStatus(headers), 503);
  clients.pop()?.close();
  await eventually(async () => (await upgradeStatus(headers)) === 101);
});

test("every answer says that it is from urakle", async () => {
  for (const path of ["/", "/missing.js", "/images/none.png"]) {
    assert.equal((await httpGet(path)).headers[serverHeader.name], serverHeader.value, path);
  }
});
