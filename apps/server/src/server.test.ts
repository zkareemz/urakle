import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request, createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { getAdapter, registerAdapter, type AgentAdapter, type AgentParser } from "@urakle/adapters";
import type { ChatEvent, ClientMessage, Profile, ServerMessage } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { installFolder } from "./app-folders.ts";
import { startServer, webSocketPath, type RunningServer, type ServerOptions } from "./index.ts";

const waitLimitMs = 15_000;
const fixturePath = join(import.meta.dirname, "../../../packages/adapters/fixtures/claude/first-turn.jsonl");
const fixtureSession = "00000000-0000-4000-8000-000000000001";
const webPage = "<!doctype html><title>test page</title>";

const brokenParts = ["createParser", "push", "flush"] as const;
type BrokenPart = (typeof brokenParts)[number];

for (const part of brokenParts) registerAdapter(brokenAdapter(part));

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
  server = await start();
  clients = [];
});

afterEach(async () => {
  for (const client of clients) client.close();
  await server.close();
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function start(options: Partial<ServerOptions> = {}): Promise<RunningServer> {
  return startServer({
    store,
    profiles: [fakeAgent, missingAgent],
    port: 0,
    webFolder,
    protectedFolders: [appDataFolder, installFolder],
    defaultWorkingFolder: workFolder,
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
  client.send({ type: "send", chatId, prompt });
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
  const script = join(folder, "bin", "fake-agent.mjs");
  const binary = join(folder, "bin", "fake-agent");
  writeFileSync(
    script,
    `import { appendFileSync, readFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + "\\n");
const lines = readFileSync(${JSON.stringify(fixturePath)}, "utf8").split("\\n").filter(Boolean);
const prompt = args.at(-1);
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
  console.error("Reading additional input from stdin. Close stdin to start the turn.");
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
  writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`);
  chmodSync(binary, 0o755);
  return binary;
}

type TestClient = {
  send(message: ClientMessage): void;
  next(predicate: (message: ServerMessage) => boolean): Promise<ServerMessage>;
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

  async function next(predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
    const deadline = Date.now() + waitLimitMs;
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
  client.send({ type: "create-chat", requestId: "request", profileId, workingFolder: workFolder });
  const message = await client.next((message) => message.type === "chat" || message.type === "error");
  assert.equal(message.type, "chat", JSON.stringify(message));
  return message.chat.id;
}

async function history(client: TestClient, chatId: string): Promise<ChatEvent[]> {
  client.send({ type: "open-chat", chatId });
  const message = await client.next((message) => message.type === "history");
  assert.equal(message.type, "history");
  assert.equal(message.chatId, chatId);
  return message.events;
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

test("answers hello with profile summaries, chats and the default working folder", async () => {
  const client = await connect();
  client.send({ type: "hello" });
  assert.deepEqual(await client.next(() => true), {
    type: "init",
    profiles: [
      { id: "fake", label: "Fake agent", agent: "claude" },
      { id: "missing", label: "Missing agent", agent: "claude" },
    ],
    chats: [],
    defaultWorkingFolder: workFolder,
  });
});

test("an idle limits check uses the profile environment and shares the result with both tabs and reconnects", async () => {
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
      if (id === 2) {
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
  const tabs = [await connect(), await connect()];
  for (const client of tabs) client.send({ type: "hello" });
  for (const client of tabs) {
    const init = await client.next(() => true);
    assert.equal(init.type, "init");
    assert.deepEqual(init.chats, []);
    const seen = new Set<string>();
    for (let i = 0; i < profiles.length; i++) {
      const message = await client.next(() => true);
      assert.equal(message.type, "limits");
      assert.equal(message.limits.hourly?.usedPercent, Number(message.profileId));
      assert.ok(message.limits.reportedAt);
      assert.ok(!JSON.stringify(message).includes("private"));
      seen.add(message.profileId);
    }
    assert.deepEqual(seen, new Set(["12", "57"]));
  }
  const reloaded = await connect();
  reloaded.send({ type: "hello" });
  const init = await reloaded.next(() => true);
  assert.equal(init.type, "init");
  assert.deepEqual(init.profiles.map((profile) => profile.limits?.hourly?.usedPercent), [12, 57, undefined]);
  assert.deepEqual(store.listChats(), []);
  const runs = loggedArgs();
  assert.equal(runs.length, 2);
  for (const [cwd, ...args] of runs) {
    assert.ok(cwd && !existsSync(cwd));
    assert.deepEqual(args, ["app-server", "--listen", "stdio://", "initialize", "initialized", "account/rateLimits/read"]);
  }
});

test("limits reach other clients and reconnects only for the reporting profile", async () => {
  const client = await connect();
  const observer = await connect();
  const chatId = await createChat(client);
  client.send({ type: "send", chatId, prompt: "hello" });
  const message = await observer.next((message) => message.type === "limits");
  assert.equal(message.type, "limits");
  assert.equal(message.profileId, fakeAgent.id);
  assert.equal(message.limits.hourly?.usedPercent, 50);
  assert.equal(message.limits.weekly?.usedPercent, 50);
  await client.eventsUntilTurnEnd(chatId);
  const reloaded = await connect();
  reloaded.send({ type: "hello" });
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
  client.send({ type: "send", chatId, prompt: "hello" });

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
  client.send({ type: "send", chatId, prompt: "hello" });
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
  client.send({ type: "send", chatId, prompt: "retry" });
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
  client.send({ type: "send", chatId, prompt: "first" });
  await client.nextEvent(({ type }) => type === "turn-end");
  client.send({ type: "send", chatId, prompt: "second" });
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
  client.send({ type: "send", chatId, prompt: "hello" });
  await client.eventsUntilTurnEnd(chatId);
  client.send({ type: "send", chatId, prompt: "forgotten" });
  const events = await client.eventsUntilTurnEnd(chatId);
  const errors = events.flatMap((event) => (event.type === "error" ? event.message : []));
  assert.equal(errors.length, 2);
  assert.match(errors[1] ?? "", /no longer has this conversation/);
  assert.equal(store.getChat(chatId)?.sessionId, undefined);

  client.send({ type: "send", chatId, prompt: "hello again" });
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
    client.send({ type: "send", chatId, prompt });
    await client.eventsUntilTurnEnd(chatId);
  }
  assert.equal(store.getChat(chatId)?.sessionId, fixtureSession);
});

test("stops a running turn and rejects a second send meanwhile", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  client.send({ type: "send", chatId, prompt: "wait" });
  await client.nextEvent(({ type }) => type === "session");

  client.send({ type: "send", chatId, prompt: "again" });
  const rejected = await errorFor(client);
  assert.equal(rejected.type === "error" && rejected.chatId, chatId);
  assert.match(rejected.type === "error" ? rejected.message : "", /already running/);

  client.send({ type: "stop", chatId });
  const end = await client.nextEvent(({ type }) => type === "turn-end");
  assert.equal(end.type === "turn-end" && end.reason, "stopped");
  assert.equal(store.getChat(chatId)?.status, "idle");
  assert.deepEqual(
    (await history(client, chatId)).map(({ type }) => type),
    ["user", "session", "turn-end"],
  );
  assert.equal(loggedArgs().length, 1);
});

test("stopping a turn while its first line is half written adds no error", async () => {
  const client = await connect();
  const chatId = await createChat(client);
  client.send({ type: "send", chatId, prompt: "half a line" });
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
  client.send({ type: "send", chatId, prompt: "hello" });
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
  client.send({ type: "send", chatId, prompt: "crash" });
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
  client.send({ type: "send", chatId, prompt: "huge reply" });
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
  client.send({ type: "send", chatId, prompt: "wait" });
  await client.nextEvent(({ type }) => type === "session");
  await server.close();
  const end = store.listEvents(chatId).at(-1);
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
  const prompt = "x".repeat(70_000);
  client.send({ type: "send", chatId, prompt });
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
  client.send({ type: "list-chats" });
  const message = await client.next((message) => message.type === "chats");
  assert.deepEqual(message.type === "chats" && message.chats.map(({ id }) => id), [second, first]);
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
    appendEvent: (chatId, body) => {
      if (body.type === "session") throw new Error("disk full");
      return store.appendEvent(chatId, body);
    },
  };
  await restart({ store: failingStore });
  await expectFailedTurn(fakeAgent.id, "wait", /internal error: disk full/);
});

test("refuses the install folder and symlinks into protected folders", async () => {
  const client = await connect();
  const link = join(folder, "link-to-app-data");
  symlinkSync(appDataFolder, link);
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
  client.send({ type: "send", chatId: chat.id, prompt: "hello" });
  const message = await errorFor(client);
  assert.equal(message.type === "error" && message.chatId, chat.id);
  assert.match(message.type === "error" ? message.message : "", /app-data folder/);
  assert.deepEqual(store.listEvents(chat.id), []);
  assert.equal(store.getChat(chat.id)?.status, "idle");
});

test("answers 500 when a web app file cannot be read", { skip: process.getuid?.() === 0 }, async () => {
  const locked = join(webFolder, "locked.js");
  writeFileSync(locked, "export {};");
  chmodSync(locked, 0o000);
  assert.equal((await httpGet("/locked.js")).statusCode, 500);
});
