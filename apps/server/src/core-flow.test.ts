import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  protocolVersion,
  webSocketPath,
  type ChatEvent,
  type ClientMessage,
  type ServerMessage,
  type StoredEvent,
} from "@urakle/protocol";

const waitLimitMs = 20_000;
const onWindows = process.platform === "win32";
const mainPath = join(import.meta.dirname, "main.ts");
const profileId = "stand-in";
const sessionId = "00000000-0000-4000-8000-000000000001";

const standInAgent = `
import { spawn } from "node:child_process";
import { text as readAll } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
const args = process.argv.slice(2);
if (args.includes("--input-format")) process.exit(0);
const print = (message) => console.log(JSON.stringify(message));
const prompt = await readAll(process.stdin);
const resumed = args.includes("--resume") ? args[args.indexOf("--resume") + 1] : "nothing";
print({ type: "system", subtype: "init", session_id: ${JSON.stringify(sessionId)} });
if (prompt === "wait") {
  const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { stdio: "ignore" });
  print({ type: "assistant", message: { content: [{ type: "text", text: JSON.stringify([process.pid, helper.pid]) }] } });
  setTimeout(() => {}, 60_000);
} else {
  const parts = ["Resumed " + resumed, " and got: ", prompt];
  for (const text of parts) {
    print({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
    await delay(50);
  }
  print({ type: "assistant", message: { content: [{ type: "text", text: parts.join("") }] } });
  print({ type: "result", subtype: "success", is_error: false, result: parts.join("") });
}
`;

let folder: string;
let appDataFolder: string;
let workingFolder: string;
let running: ChildProcess | undefined;
let sockets: WebSocket[];
let agentPids: number[];

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-core-flow-")));
  appDataFolder = join(folder, "app-data");
  workingFolder = join(folder, "work");
  for (const path of [appDataFolder, workingFolder, join(folder, "no-agents")]) mkdirSync(path, { mode: 0o700 });
  const profile = { id: profileId, label: "Stand-in", agent: "claude", binaryPath: installStandInAgent() };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
  running = undefined;
  sockets = [];
  agentPids = [];
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  await end(running);
  for (const pid of agentPids) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function installStandInAgent(): string {
  writeFileSync(join(folder, "agent.mjs"), standInAgent);
  const launcher = join(folder, onWindows ? "agent.cmd" : "agent");
  const script = `exec "${process.execPath}" "${join(folder, "agent.mjs")}" "$@"`;
  writeFileSync(launcher, onWindows ? '@node "%~dp0\\agent.mjs" %*\r\n' : `#!/bin/sh\n${script}\n`);
  chmodSync(launcher, 0o755);
  return launcher;
}

async function startUrakle(): Promise<string> {
  const systemFolders = onWindows ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] : [];
  const child = spawn(process.execPath, ["--conditions=development", mainPath, "--no-open"], {
    env: { ...process.env, URAKLE_HOME: appDataFolder, PATH: [join(folder, "no-agents"), ...systemFolders].join(delimiter) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running = child;
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => (output += text));
  return until(() => {
    assert.equal(child.exitCode, null, `urakle ended early: ${output}`);
    return /listening on (http:\/\/\S+)/.exec(output)?.[1];
  }, () => `urakle did not start: ${output}`);
}

async function end(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await exited;
}

type Page = {
  messages: ServerMessage[];
  events: ChatEvent[];
  send(message: ClientMessage): void;
  next<Kind extends ServerMessage["type"]>(kind: Kind): Promise<Extract<ServerMessage, { type: Kind }>>;
  turn(chatId: string, prompt: string): Promise<ChatEvent[]>;
};

async function openPage(url: string): Promise<Page> {
  const socket = new WebSocket(`${url.replace("http", "ws")}${webSocketPath}`);
  sockets.push(socket);
  const messages: ServerMessage[] = [];
  const events: ChatEvent[] = [];
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    messages.push(message);
    if (message.type === "event") events.push(message.event);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const page: Page = {
    messages,
    events,
    send: (message) => socket.send(JSON.stringify(message)),
    next: (kind) => until(
      () => messages.find((message): message is Extract<ServerMessage, { type: typeof kind }> => message.type === kind),
      () => `no ${kind} message in ${JSON.stringify(messages)}`,
    ),
    async turn(chatId, prompt) {
      const first = events.length;
      page.send({ type: "send", requestId: prompt, chatId, prompt });
      return until(
        () => (events.at(-1)?.type === "turn-end" && events.length > first ? events.slice(first) : undefined),
        () => `the turn "${prompt}" did not end: ${JSON.stringify(events.slice(first))}`,
      );
    },
  };
  page.send({ type: "hello", version: protocolVersion });
  await page.next("init");
  return page;
}

async function until<T>(read: () => T | undefined, problem: () => string): Promise<T> {
  const deadline = performance.now() + waitLimitMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    assert.ok(performance.now() < deadline, problem());
    await delay(20);
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function textOf(events: ChatEvent[]): string[] {
  return events.flatMap((event) => (event.type === "text" ? [event.text] : []));
}

function isStored(event: ChatEvent): event is StoredEvent {
  return event.type !== "text-delta" && event.type !== "status";
}

test("a chat starts, streams, stops with everything the agent started, resumes and survives a restart", { timeout: 90_000 }, async () => {
  const page = await openPage(await startUrakle());
  page.send({ type: "create-chat", requestId: "create", profileId, workingFolder });
  const { chatId } = await page.next("chat-created");

  const first = await page.turn(chatId, "hello");
  assert.deepEqual(
    first.map(({ type }) => type),
    ["user", "session", "text-delta", "text-delta", "text-delta", "text", "turn-end"],
  );
  assert.deepEqual(textOf(first), ["Resumed nothing and got: hello"]);

  const beforeStop = page.events.length;
  page.send({ type: "send", requestId: "wait", chatId, prompt: "wait" });
  const [pids = "[]"] = await until(
    () => (textOf(page.events.slice(beforeStop)).length > 0 ? textOf(page.events.slice(beforeStop)) : undefined),
    () => "the agent did not start waiting",
  );
  agentPids = JSON.parse(pids) as number[];
  assert.deepEqual(agentPids.map(isAlive), [true, true]);
  page.send({ type: "stop", chatId });
  const stopped = await until(
    () => page.events.slice(beforeStop).find((event) => event.type === "turn-end"),
    () => "the turn did not stop",
  );
  assert.equal(stopped.reason, "stopped");
  await until(() => (agentPids.some(isAlive) ? undefined : true), () => `still running after Stop: ${agentPids.filter(isAlive)}`);

  assert.deepEqual(textOf(await page.turn(chatId, "again")), [`Resumed ${sessionId} and got: again`]);

  await end(running);
  const reopened = await openPage(await startUrakle());
  reopened.send({ type: "open-chat", chatId });
  const history = await reopened.next("history");
  assert.deepEqual(history.events, page.events.filter(isStored));
  assert.deepEqual(textOf(await reopened.turn(chatId, "after a restart")), [`Resumed ${sessionId} and got: after a restart`]);
});
