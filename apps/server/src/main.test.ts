import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { protocolVersion, webSocketPath, type ClientMessage, type ServerMessage, type StoredEvent } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { serverName } from "./index.ts";

function listEvents(store: Store, chatId: string): StoredEvent[] {
  return store.listEventPage(chatId, 0, { maxEvents: Number.MAX_SAFE_INTEGER, maxBytes: Infinity }).events;
}

const waitLimitMs = 20_000;
const testLimitMs = 60_000;
const onWindows = process.platform === "win32";
const limited = { timeout: testLimitMs };
const skipOnWindows = (reason: string) => ({ ...limited, skip: onWindows && reason });
const sendsSignals = skipOnWindows("Windows cannot send Ctrl+C or a signal to another process");
const blocksLookup = skipOnWindows("blocks the program check with a named pipe, which Windows does not have as a file");
const mainPath = join(import.meta.dirname, "main.ts");
const devPath = join(import.meta.dirname, "dev.ts");
const fixturePath = join(import.meta.dirname, "../../../packages/adapters/fixtures/claude/first-turn.jsonl");

let folder: string;
let agentPidPath: string;
let server: ChildProcess | undefined;
let busyPort: Server | undefined;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-main-")));
  agentPidPath = join(folder, "agent.pid");
  server = undefined;
  busyPort = undefined;
});

afterEach(async () => {
  server?.kill("SIGKILL");
  busyPort?.close();
  const agentPid = readAgentPid();
  if (agentPid !== undefined && isAlive(agentPid)) process.kill(agentPid, "SIGKILL");
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function writeStubbornAgent(): string {
  const script = join(folder, "stubborn-agent.mjs");
  const binary = join(folder, onWindows ? "stubborn-agent.cmd" : "stubborn-agent");
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from "node:fs";
if (process.argv.includes("--input-format")) process.exit(0);
process.on("SIGTERM", () => {});
writeFileSync(${JSON.stringify(agentPidPath)}, String(process.pid));
console.log(readFileSync(${JSON.stringify(fixturePath)}, "utf8").split("\\n")[0]);
setInterval(() => {}, 1000);
`,
  );
  const shellScript = `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`;
  writeFileSync(binary, onWindows ? '@node "%~dp0\\stubborn-agent.mjs" %*\r\n' : shellScript);
  chmodSync(binary, 0o755);
  return binary;
}

function readAgentPid(): number | undefined {
  try {
    return Number(readFileSync(agentPidPath, "utf8"));
  } catch {
    return undefined;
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

type StartedServer = { child: ChildProcess; output(): string; waitFor(pattern: RegExp): Promise<string> };

function startEntry(
  entryPath: string,
  args: string[],
  appDataFolder: string,
  pathFolder: string,
  nodeArgs: string[] = [],
): StartedServer {
  const child = spawn(process.execPath, ["--conditions=development", ...nodeArgs, entryPath, ...args], {
    env: { ...process.env, URAKLE_HOME: appDataFolder, PATH: pathFolder },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let exited = false;
  child.stdout?.setEncoding("utf8").on("data", (text: string) => (output += text));
  child.stderr?.setEncoding("utf8").on("data", (text: string) => (output += text));
  child.once("exit", () => (exited = true));
  const waitFor = (pattern: RegExp) =>
    until(() => {
      const match = pattern.exec(output);
      if (match?.[1] !== undefined) return match[1];
      if (exited) throw new Error(`The server exited early: ${output}`);
      return undefined;
    });
  return { child, output: () => output, waitFor };
}

function startMain(appDataFolder: string, pathFolder: string, args: string[] = ["--no-open"]): StartedServer {
  return startEntry(mainPath, args, appDataFolder, pathFolder);
}

type LookupGate = { nodeArgs: string[]; open(): void; reached(): boolean; reset(): void };

function writeLookupGate(binary: string): LookupGate {
  const script = join(folder, "lookup-gate.mjs");
  const reachedPath = join(folder, "lookup-reached");
  const openPath = join(folder, "lookup-open");
  writeFileSync(
    script,
    `import { existsSync, writeFileSync } from "node:fs";
import promises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
const { access } = promises;
promises.access = async (path, mode) => {
  if (path === ${JSON.stringify(binary)}) {
    writeFileSync(${JSON.stringify(reachedPath)}, "");
    while (!existsSync(${JSON.stringify(openPath)})) await delay(20);
  }
  return access(path, mode);
};
syncBuiltinESMExports();
`,
  );
  return {
    nodeArgs: ["--import", pathToFileURL(script).href],
    open: () => writeFileSync(openPath, ""),
    reached: () => existsSync(reachedPath),
    reset: () => rmSync(reachedPath),
  };
}

function writeEndlessLookup(binary: string, onceReached = ""): { nodeArgs: string[]; reached(): boolean } {
  const script = join(folder, "endless-lookup.mjs");
  const reachedPath = join(folder, "lookup-reached");
  const pipePath = join(folder, "never-written-pipe");
  execFileSync("mkfifo", [pipePath]);
  writeFileSync(
    script,
    `import { writeFileSync } from "node:fs";
import promises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const { access, open } = promises;
promises.access = async (path, mode) => {
  if (path !== ${JSON.stringify(binary)}) return access(path, mode);
  const blocked = open(${JSON.stringify(pipePath)}, "r");
  writeFileSync(${JSON.stringify(reachedPath)}, "");
  ${onceReached}
  await blocked;
};
syncBuiltinESMExports();
`,
  );
  return { nodeArgs: ["--import", pathToFileURL(script).href], reached: () => existsSync(reachedPath) };
}

function denyGroupSignals(): string[] {
  const script = join(folder, "deny-group-signals.mjs");
  writeFileSync(
    script,
    `const kill = process.kill.bind(process);
process.kill = (pid, signal) => {
  if (pid < 0 && signal !== 0) throw Object.assign(new Error("denied"), { code: "EPERM" });
  return kill(pid, signal);
};
`,
  );
  return ["--import", pathToFileURL(script).href];
}

function writeHangingAgent(pathFolder: string): string {
  const binary = join(pathFolder, onWindows ? "claude.cmd" : "claude");
  const shellScript = `#!/bin/sh\necho $$ > "${agentPidPath}"\nexec /bin/sleep 30\n`;
  writeFileSync(binary, onWindows ? `@echo 1 > "${agentPidPath}"\r\n` : shellScript);
  chmodSync(binary, 0o755);
  return binary;
}

function serverUrl(started: StartedServer): Promise<string> {
  return started.waitFor(/listening on (http:\/\/\S+)/);
}

function writeFakeOpeners(pathFolder: string, openedLog: string): void {
  for (const opener of ["open", "xdg-open"]) {
    const binary = join(pathFolder, opener);
    writeFileSync(binary, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(openedLog)}\n`);
    chmodSync(binary, 0o755);
  }
}

async function holdBusyPort(): Promise<number> {
  const holder = createServer();
  busyPort = holder;
  await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve));
  const address = holder.address();
  assert.ok(address !== null && typeof address === "object");
  return address.port;
}

function readOpened(openedLog: string): string | undefined {
  try {
    return readFileSync(openedLog, "utf8") || undefined;
  } catch {
    return undefined;
  }
}

function stillStoppingMessages(started: StartedServer): number {
  return started.output().split("\n").filter((line) => line.endsWith("still stopping the agents")).length;
}

function makeFolder(name: string): string {
  const path = join(folder, name);
  mkdirSync(path, { mode: 0o700 });
  return path;
}

type Page = { messages: ServerMessage[]; send(message: ClientMessage): void };

async function openPage(url: string): Promise<Page> {
  const socket = new WebSocket(`${url.replace("http", "ws")}${webSocketPath}`);
  const messages: ServerMessage[] = [];
  socket.addEventListener("message", (event) => messages.push(JSON.parse(String(event.data)) as ServerMessage));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  return { messages, send: (message) => socket.send(JSON.stringify(message)) };
}

async function startWaitingTurn(url: string, workFolder: string): Promise<void> {
  const { messages, send } = await openPage(url);
  send({ type: "create-chat", requestId: "request", profileId: "stubborn", workingFolder: workFolder });
  const chatId = await until(() => messages.find((message) => message.type === "chat")?.chat.id);
  send({ type: "send", requestId: "prompt", chatId, prompt: "wait" });
  await until(() => messages.find((message) => message.type === "event" && message.event.type === "session"));
}

async function withinLimit<T>(promise: Promise<T>, problem: string): Promise<T> {
  const controller = new AbortController();
  const timeout = delay(waitLimitMs, undefined, { signal: controller.signal }).then(() => {
    throw new Error(problem);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    controller.abort();
    timeout.catch(() => {});
  }
}

async function until<T>(read: () => T | undefined): Promise<T> {
  const deadline = Date.now() + waitLimitMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("Timed out");
    await delay(20);
  }
}

test("a second Ctrl+C during shutdown still waits until the agents are killed", sendsSignals, async () => {
  const appDataFolder = join(folder, "app-data");
  const workFolder = join(folder, "work");
  const emptyPathFolder = join(folder, "empty-path");
  for (const path of [appDataFolder, workFolder, emptyPathFolder]) mkdirSync(path);
  const profile = { id: "stubborn", label: "Stubborn agent", agent: "claude", binaryPath: writeStubbornAgent() };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));

  const started = startMain(appDataFolder, emptyPathFolder);
  server = started.child;
  const exited = new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  await startWaitingTurn(await serverUrl(started), workFolder);
  const agentPid = await until(readAgentPid);
  assert.ok(isAlive(agentPid));

  started.child.kill("SIGINT");
  await delay(100);
  started.child.kill("SIGINT");
  await delay(1200);
  assert.equal(stillStoppingMessages(started), 0, "a repeat right after the first Ctrl+C is taken as the same Ctrl+C");
  started.child.kill("SIGINT");
  await delay(100);
  started.child.kill("SIGINT");
  await delay(300);
  assert.ok(isAlive(agentPid), "the agent ignores SIGTERM, so it is still running here");
  assert.equal(stillStoppingMessages(started), 1, "a later Ctrl+C and its echo give one message");

  assert.equal(await withinLimit(exited, "The server did not exit after Ctrl+C"), 0);
  assert.equal(isAlive(agentPid), false);
});

test("shutdown ends with a message and exit code 1 when an agent could not be stopped", sendsSignals, async () => {
  const appDataFolder = makeFolder("app-data");
  const workFolder = makeFolder("work");
  const profile = { id: "stubborn", label: "Stubborn agent", agent: "claude", binaryPath: writeStubbornAgent() };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
  const started = startEntry(mainPath, ["--no-open"], appDataFolder, makeFolder("empty-path"), denyGroupSignals());
  server = started.child;
  const exited = new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  await startWaitingTurn(await serverUrl(started), workFolder);
  const agentPid = await until(readAgentPid);

  started.child.kill("SIGINT");
  assert.equal(await withinLimit(exited, "The server did not exit after Ctrl+C"), 1);
  assert.ok(isAlive(agentPid));
  const [line, ...others] = started.output().split("\n").filter((text) => text.includes("Could not stop"));
  assert.ok(line);
  assert.ok(line.startsWith(`${serverName}: Could not stop everything started by ${profile.binaryPath}. `));
  assert.match(line, new RegExp(`till running: process (group )?${agentPid}$`));
  assert.deepEqual(others, []);

  const store = openSqliteStore(join(appDataFolder, "urakle.sqlite"));
  const [chat] = store.listChats();
  assert.deepEqual(listEvents(store, chat?.id ?? "").map(({ type }) => type), ["user", "session", "error", "turn-end"]);
  store.close();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`${signal} while agents are being looked up ends startup before the server listens`, sendsSignals, async () => {
    const pathFolder = makeFolder("path");
    const lookup = writeLookupGate(writeHangingAgent(pathFolder));
    const started = startEntry(mainPath, ["--no-open"], makeFolder("app-data"), pathFolder, lookup.nodeArgs);
    server = started.child;
    const exited = new Promise<number | null>((resolve) => started.child.once("close", resolve));
    await until(() => lookup.reached() || undefined);
    started.child.kill(signal);
    await started.waitFor(/(stopping the agents)/);
    lookup.open();
    assert.equal(await withinLimit(exited, "The server did not exit"), 0);
    assert.doesNotMatch(started.output(), /listening on/);
    assert.equal(readAgentPid(), undefined);
  });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  for (const place of ["on PATH", "in the config"] as const) {
    test(`${signal} ends urakle while the check of a program ${place} never completes`, blocksLookup, async () => {
      const appDataFolder = makeFolder("app-data");
      const pathFolder = makeFolder("path");
      const binaryPath = writeHangingAgent(place === "on PATH" ? pathFolder : makeFolder("elsewhere"));
      const work = { id: "work", label: "Work", agent: "claude" };
      const profile = place === "on PATH" ? work : { ...work, binaryPath };
      writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
      const lookup = writeEndlessLookup(binaryPath);
      const started = startEntry(mainPath, ["--no-open"], appDataFolder, pathFolder, lookup.nodeArgs);
      server = started.child;
      const exited = new Promise<string | null>((resolve) => started.child.once("close", (_code, by) => resolve(by)));
      await until(() => lookup.reached() || undefined);
      started.child.kill(signal);
      assert.equal(await withinLimit(exited, "The server did not exit"), "SIGTERM");
      assert.equal(started.output().replace(/^.*(ExperimentalWarning|--trace-warnings).*\n/gm, ""), `${serverName}: stopping the agents\n`);
      assert.equal(readAgentPid(), undefined);
    });
  }
}

test("says that it is still looking when the check of a program takes long", blocksLookup, async () => {
  const appDataFolder = makeFolder("app-data");
  const binaryPath = writeHangingAgent(makeFolder("elsewhere"));
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [{ id: "work", label: "Work", agent: "claude", binaryPath }] }));
  const lookup = writeEndlessLookup(binaryPath);
  const started = startEntry(mainPath, ["--no-open"], appDataFolder, makeFolder("path"), lookup.nodeArgs);
  server = started.child;
  const exited = new Promise<string | null>((resolve) => started.child.once("close", (_code, by) => resolve(by)));
  assert.equal(await started.waitFor(/(still looking for the agents' programs)/), "still looking for the agents' programs");
  started.child.kill("SIGINT");
  await withinLimit(exited, "The server did not exit");
  assert.doesNotMatch(started.output(), /listening on/);
});

test("a crash ends urakle while the check of a program never completes", blocksLookup, async () => {
  const pathFolder = makeFolder("path");
  const crash = 'setImmediate(() => { throw new Error("test crash"); });';
  const lookup = writeEndlessLookup(writeHangingAgent(pathFolder), crash);
  const started = startEntry(mainPath, ["--no-open"], makeFolder("app-data"), pathFolder, lookup.nodeArgs);
  server = started.child;
  const exited = new Promise<string | null>((resolve) => started.child.once("close", (_code, by) => resolve(by)));
  assert.equal(await withinLimit(exited, "The server did not exit"), "SIGKILL");
  assert.match(started.output(), /crashed: Error: test crash/);
  assert.match(started.output(), /a file access is still stuck after the crash, so urakle ends with SIGKILL/);
  assert.doesNotMatch(started.output(), /Looking for|not offered/);
});

test("a crash while a file access is pending exits with code 1 once that access completes", blocksLookup, async () => {
  const pathFolder = makeFolder("path");
  const crash = 'setImmediate(() => { throw new Error("test crash"); });';
  const lookup = writeEndlessLookup(writeHangingAgent(pathFolder), crash);
  const started = startEntry(mainPath, ["--no-open"], makeFolder("app-data"), pathFolder, lookup.nodeArgs);
  server = started.child;
  const exited = new Promise<number | null>((resolve) => started.child.once("close", resolve));
  await started.waitFor(/(crashed)/);
  const writer = await open(join(folder, "never-written-pipe"), constants.O_WRONLY | constants.O_NONBLOCK);
  try {
    assert.equal(await withinLimit(exited, "The server did not exit"), 1);
  } finally {
    await writer.close();
  }
  assert.doesNotMatch(started.output(), /SIGKILL/);
});

test("a second start with the same data folder names the running urakle and exits while the first keeps its chat running", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("empty-path");
  const profile = { id: "stubborn", label: "Stubborn agent", agent: "claude", binaryPath: writeStubbornAgent() };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
  const first = startMain(appDataFolder, pathFolder);
  server = first.child;
  const url = await serverUrl(first);
  await startWaitingTurn(url, makeFolder("work"));

  const second = startMain(appDataFolder, pathFolder);
  try {
    const exited = new Promise<number | null>((resolve) => second.child.once("close", resolve));
    assert.equal(await withinLimit(exited, "The second start did not exit"), 0);
  } finally {
    second.child.kill("SIGKILL");
  }
  assert.equal(
    second.output().replace(/^.*(ExperimentalWarning|--trace-warnings).*\n/gm, ""),
    `urakle is already running on ${url}\n`,
  );

  assert.equal(first.child.exitCode, null);
  const { messages, send } = await openPage(url);
  send({ type: "hello", version: protocolVersion });
  const init = await until(() => messages.find((message) => message.type === "init"));
  assert.deepEqual(init.chats.map(({ status }) => status), ["running"]);
});

test("a damaged database stops startup with the steps to recover, and is left as it is", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("empty-path");
  const dbPath = join(appDataFolder, "urakle.sqlite");
  const damaged = "not a database ".repeat(1000);
  const startAndExit = async () => {
    const started = startMain(appDataFolder, pathFolder);
    server = started.child;
    const exited = new Promise<number | null>((resolve) => started.child.once("close", resolve));
    assert.equal(await withinLimit(exited, "The server did not exit"), 1);
    return started.output();
  };
  writeFileSync(dbPath, damaged);
  const withoutCopy = await startAndExit();
  assert.ok(withoutCopy.includes(`${serverName}: The database ${dbPath}, which holds the chat history, is damaged`), withoutCopy);
  assert.match(withoutCopy, /move urakle\.sqlite \(and urakle\.sqlite-journal, if it is there\) to another folder/);
  assert.doesNotMatch(withoutCopy, /urakle\.sqlite\.backup/);

  writeFileSync(`${dbPath}.backup`, "earlier copy");
  assert.match(await startAndExit(), /rename urakle\.sqlite\.backup to urakle\.sqlite/);
  assert.equal(readFileSync(dbPath, "utf8"), damaged);
  assert.equal(readFileSync(`${dbPath}.backup`, "utf8"), "earlier copy");
});

test("starts without launching an installed agent", limited, async () => {
  const pathFolder = makeFolder("path");
  writeHangingAgent(pathFolder);
  const started = startMain(makeFolder("app-data"), pathFolder);
  server = started.child;
  await serverUrl(started);
  assert.equal(readAgentPid(), undefined);
});

test("says at startup why a configured profile is not offered", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const binaryPath = join(folder, "missing-agent");
  const profile = { id: "work", label: "Work", agent: "claude", binaryPath };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
  const started = startMain(appDataFolder, makeFolder("empty-path"));
  server = started.child;
  await serverUrl(started);
  const reason = await started.waitFor(/Profile "work" is not offered: (.+)/);
  assert.ok(reason.endsWith(binaryPath), reason);
});

test("a typo in the agent of a replaced default offers neither, and its chats stay readable", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("path");
  const workingFolder = makeFolder("work");
  writeHangingAgent(pathFolder);
  const profile = { id: "claude", label: "Mine", agent: "cluade", binaryPath: writeStubbornAgent() };
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ profiles: [profile] }));
  const store = openSqliteStore(join(appDataFolder, "urakle.sqlite"));
  const chat = store.createChat({ profileId: "claude", workingFolder });
  const events = [
    store.appendEvent(chat.id, { type: "user", prompt: "hello", requestId: "earlier" }),
    store.appendEvent(chat.id, { type: "text", text: "Hi." }),
    store.appendEvent(chat.id, { type: "turn-end", reason: "completed", exitCode: 0 }),
  ];
  store.close();

  const started = startMain(appDataFolder, pathFolder);
  server = started.child;
  const { messages, send } = await openPage(await serverUrl(started));
  await started.waitFor(/(Profile .+)\n/);
  assert.deepEqual(started.output().match(/Profile .+/g), [
    'Profile "claude" is not offered: urakle does not support the agent "cluade"',
  ]);

  send({ type: "hello", version: protocolVersion });
  const init = await until(() => messages.find((message) => message.type === "init"));
  assert.deepEqual({ profiles: init.profiles, chats: init.chats }, { profiles: [], chats: [chat] });

  send({ type: "open-chat", chatId: chat.id });
  const history = await until(() => messages.find((message) => message.type === "history"));
  assert.deepEqual(history.events, events);

  const message = 'The profile "claude" is not available.';
  send({ type: "send", requestId: "prompt", chatId: chat.id, prompt: "again" });
  const refusedPrompt = await until(() => messages.find((message) => message.type === "error"));
  assert.deepEqual(refusedPrompt, { type: "error", message, chatId: chat.id, requestId: "prompt" });
  send({ type: "create-chat", requestId: "request", profileId: "claude", workingFolder });
  const refusedChat = await until(() => messages.filter((message) => message.type === "error")[1]);
  assert.deepEqual(refusedChat, { type: "error", message });
  send({ type: "open-chat", chatId: chat.id });
  const unchanged = await until(() => messages.filter((message) => message.type === "history")[1]);
  assert.deepEqual(unchanged.events, events);
  assert.equal(readAgentPid(), undefined);
});

test("a config link whose target is missing stops startup before agents are detected", skipOnWindows("observes the program check in a way that only works for POSIX programs"), async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("path");
  const lookup = writeLookupGate(writeHangingAgent(pathFolder));
  lookup.open();
  const target = join(folder, "shared-config.json");
  const configPath = join(appDataFolder, "config.json");
  writeFileSync(target, "{}");
  symlinkSync(target, configPath);

  const working = startEntry(mainPath, ["--no-open"], appDataFolder, pathFolder, lookup.nodeArgs);
  server = working.child;
  await serverUrl(working);
  assert.ok(lookup.reached(), "a working config link lets detection look for the agent");
  const stopped = new Promise((resolve) => working.child.once("exit", resolve));
  working.child.kill("SIGINT");
  await withinLimit(stopped, "The server did not exit after Ctrl+C");

  lookup.reset();
  rmSync(target);
  const filesBefore = readdirSync(appDataFolder);
  const broken = startEntry(mainPath, ["--no-open"], appDataFolder, pathFolder, lookup.nodeArgs);
  server = broken.child;
  const exited = new Promise<number | null>((resolve) => broken.child.once("close", resolve));
  assert.equal(await withinLimit(exited, "The server did not exit"), 1);
  assert.ok(broken.output().includes(`Could not read config ${configPath}: the target of the link ${configPath} is missing.`));
  assert.equal(lookup.reached(), false);
  assert.deepEqual(readdirSync(appDataFolder), filesBefore);
});

test("warns at startup about an app-data folder and database that other users can read, and keeps them as they are", skipOnWindows("Windows has no POSIX file modes"), async () => {
  const appDataFolder = makeFolder("app-data");
  chmodSync(appDataFolder, 0o755);
  const dbPath = join(appDataFolder, "urakle.sqlite");
  openSqliteStore(dbPath).close();
  chmodSync(dbPath, 0o644);
  const started = startMain(appDataFolder, makeFolder("empty-path"));
  server = started.child;
  await serverUrl(started);
  await started.waitFor(/(The database .+)/);
  const warnings = started.output().split("\n").filter((line) => line.includes("can be read or changed by other users"));
  const fix = "can be read or changed by other users. To make it private, run: chmod go-rwx";
  assert.deepEqual(warnings, [
    `${serverName}: The folder ${appDataFolder}, which holds the chat history, ${fix} '${appDataFolder}'`,
    `${serverName}: The database ${dbPath}, which holds the chat history, ${fix} '${dbPath}'`,
  ]);
  assert.deepEqual([statSync(appDataFolder).mode & 0o777, statSync(dbPath).mode & 0o777], [0o755, 0o644]);
});

test("opens the browser at the port the server really uses", skipOnWindows("the program that opens the browser cannot be replaced on Windows"), async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("path");
  const openedLog = join(folder, "opened.txt");
  writeFakeOpeners(pathFolder, openedLog);
  const configuredPort = await holdBusyPort();
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ port: configuredPort }));

  const started = startMain(appDataFolder, pathFolder, []);
  server = started.child;
  const url = await serverUrl(started);
  assert.notEqual(new URL(url).port, String(configuredPort));
  assert.equal(await until(() => readOpened(openedLog)), url);
});

test("a second start opens the browser at the running urakle, at the port it really uses", skipOnWindows("the program that opens the browser cannot be replaced on Windows"), async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("path");
  const openedLog = join(folder, "opened.txt");
  writeFakeOpeners(pathFolder, openedLog);
  writeFileSync(join(appDataFolder, "config.json"), JSON.stringify({ port: await holdBusyPort() }));
  const first = startMain(appDataFolder, pathFolder);
  server = first.child;
  const url = await serverUrl(first);

  const second = startMain(appDataFolder, pathFolder, []);
  try {
    const exited = new Promise<number | null>((resolve) => second.child.once("close", resolve));
    assert.equal(await withinLimit(exited, "The second start did not exit"), 0);
  } finally {
    second.child.kill("SIGKILL");
  }
  assert.equal(await until(() => readOpened(openedLog)), url);
});

test("a second start says so when the saved address is missing, outdated, not urakle's or without a page", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const pathFolder = makeFolder("empty-path");
  const addressPath = join(appDataFolder, "server-address");
  const store = openSqliteStore(join(appDataFolder, "urakle.sqlite"));
  const other = createHttpServer((_request, response) => response.end("other"));
  const withoutPage = createHttpServer((_request, response) => response.writeHead(404, { server: "urakle" }).end());
  const addressOf = async (started: typeof other) => {
    await new Promise<void>((resolve) => started.listen(0, "127.0.0.1", resolve));
    const address = started.address();
    assert.ok(address !== null && typeof address === "object");
    return `http://127.0.0.1:${address.port}`;
  };
  try {
    const answering = [await addressOf(other), await addressOf(withoutPage)];
    for (const saved of [undefined, "", "http://127.0.0.1:1", ...answering, "https://example.com"]) {
      if (saved !== undefined) writeFileSync(addressPath, saved);
      const second = startMain(appDataFolder, pathFolder, []);
      server = second.child;
      const exited = new Promise<number | null>((resolve) => second.child.once("close", resolve));
      assert.equal(await withinLimit(exited, "The second start did not exit"), 1, saved);
      assert.match(second.output(), /already running with the data folder .+, but it does not answer\. .+try again in a few seconds/);
    }
  } finally {
    other.close();
    withoutPage.close();
    store.close();
  }
});

test("the saved address is private and is removed when urakle stops", sendsSignals, async () => {
  const appDataFolder = makeFolder("app-data");
  const addressPath = join(appDataFolder, "server-address");
  writeFileSync(addressPath, "http://127.0.0.1:1", { mode: 0o644 });
  const started = startMain(appDataFolder, makeFolder("empty-path"));
  server = started.child;
  const url = await serverUrl(started);
  assert.equal(readFileSync(addressPath, "utf8"), url);
  assert.equal(statSync(addressPath).mode & 0o777, 0o600);
  const exited = new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  started.child.kill("SIGINT");
  assert.equal(await withinLimit(exited, "The server did not exit"), 0);
  assert.equal(existsSync(addressPath), false);
});

test("keeps running and shows the address when no browser opener exists", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const emptyPathFolder = makeFolder("empty-path");
  const started = startMain(appDataFolder, emptyPathFolder, []);
  server = started.child;
  const url = await serverUrl(started);
  await started.waitFor(/(could not open a browser)/);
  assert.ok(started.output().includes(`open ${url} yourself`));
  assert.ok([200, 404].includes((await fetch(url)).status));
  assert.equal(started.child.exitCode, null);
});

test("refuses unknown options", limited, async () => {
  const appDataFolder = makeFolder("app-data");
  const emptyPathFolder = makeFolder("empty-path");
  const started = startMain(appDataFolder, emptyPathFolder, ["--bogus"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 2);
  assert.match(started.output(), /--no-open/);
});

test("refuses unknown commands", limited, async () => {
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["upgrade"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 2);
  assert.match(started.output(), /Unknown command: upgrade\nUsage: urakle/);
});

test("update leaves a source checkout alone and says how to update it", limited, async () => {
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["update"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 1);
  assert.match(started.output(), /runs from its source code.+git pull/);
});

test("prints version and exits without starting the server", limited, async () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../../package.json"), "utf8")) as {
    version: string;
  };
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["--version"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 0);
  assert.equal(started.output().trim(), manifest.version);
});

test("prints usage on --help and exits without starting the server", limited, async () => {
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["--help"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 0);
  assert.match(started.output(), /^Usage: urakle/);
});

function delayLaterListens(delayMs: number): string[] {
  const script = join(folder, "delay-later-listens.mjs");
  writeFileSync(
    script,
    `import { Server } from "node:net";
const listen = Server.prototype.listen;
let calls = 0;
Server.prototype.listen = function (...args) {
  calls += 1;
  if (calls === 1) return listen.apply(this, args);
  setTimeout(() => listen.apply(this, args), ${delayMs});
  return this;
};
`,
  );
  return ["--import", pathToFileURL(script).href];
}

test("dev mode closes the web dev server that is still starting on Ctrl+C before it exits", sendsSignals, async () => {
  const started = startEntry(devPath, [], makeFolder("app-data"), makeFolder("empty-path"), delayLaterListens(600));
  server = started.child;
  const exited = new Promise<[number | null, string | null]>((resolve) =>
    started.child.once("exit", (code, signal) => resolve([code, signal])),
  );
  await serverUrl(started);
  started.child.kill("SIGINT");
  assert.deepEqual(await withinLimit(exited, "dev mode did not exit after Ctrl+C"), [0, null]);
  assert.doesNotMatch(started.output(), /hot reload on/);
});

test("dev mode stops the server and the web dev server on Ctrl+C", sendsSignals, async () => {
  const appDataFolder = makeFolder("app-data");
  const emptyPathFolder = makeFolder("empty-path");
  const started = startEntry(devPath, [], appDataFolder, emptyPathFolder);
  server = started.child;
  const exited = new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  const url = await serverUrl(started);
  const webDevUrl = await started.waitFor(/hot reload on (http:\/\/\S+)/);
  assert.equal((await fetch(webDevUrl)).status, 200);

  started.child.kill("SIGINT");
  assert.equal(await withinLimit(exited, "dev mode did not exit after Ctrl+C"), 0);
  await assert.rejects(fetch(url));
  await assert.rejects(fetch(webDevUrl));
});
