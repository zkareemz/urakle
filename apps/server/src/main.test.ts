import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { ServerMessage } from "@urakle/protocol";
import { webSocketPath } from "./index.ts";

const waitLimitMs = 20_000;
const testLimitMs = 60_000;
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

afterEach(() => {
  server?.kill("SIGKILL");
  busyPort?.close();
  const agentPid = readAgentPid();
  if (agentPid !== undefined && isAlive(agentPid)) process.kill(agentPid, "SIGKILL");
  rmSync(folder, { recursive: true, force: true });
});

function writeStubbornAgent(): string {
  const script = join(folder, "stubborn-agent.mjs");
  const binary = join(folder, "stubborn-agent");
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from "node:fs";
process.on("SIGTERM", () => {});
writeFileSync(${JSON.stringify(agentPidPath)}, String(process.pid));
console.log(readFileSync(${JSON.stringify(fixturePath)}, "utf8").split("\\n")[0]);
setInterval(() => {}, 1000);
`,
  );
  writeFileSync(binary, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`);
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

function startEntry(entryPath: string, args: string[], appDataFolder: string, pathFolder: string): StartedServer {
  const child = spawn(process.execPath, ["--conditions=development", entryPath, ...args], {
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
  mkdirSync(path);
  return path;
}

async function startWaitingTurn(url: string, workFolder: string): Promise<void> {
  const socket = new WebSocket(`${url.replace("http", "ws")}${webSocketPath}`);
  const messages: ServerMessage[] = [];
  socket.addEventListener("message", (event) => messages.push(JSON.parse(String(event.data)) as ServerMessage));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.send(JSON.stringify({ type: "create-chat", requestId: "request", profileId: "stubborn", workingFolder: workFolder }));
  const chatId = await until(() => messages.find((message) => message.type === "chat")?.chat.id);
  socket.send(JSON.stringify({ type: "send", chatId, prompt: "wait" }));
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

test("a second Ctrl+C during shutdown still waits until the agents are killed", { timeout: testLimitMs }, async () => {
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

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`${signal} during startup also ends an agent that hangs on its version check`, { timeout: testLimitMs }, async () => {
    const pathFolder = makeFolder("path");
    const binary = join(pathFolder, "claude");
    const pidDraft = `${agentPidPath}.draft`;
    writeFileSync(binary, `#!/bin/sh\necho $$ > "${pidDraft}"\n/bin/mv "${pidDraft}" "${agentPidPath}"\nexec /bin/sleep 30\n`);
    chmodSync(binary, 0o755);

    const started = startMain(makeFolder("app-data"), pathFolder);
    server = started.child;
    const exited = new Promise<number | null>((resolve) => started.child.once("exit", resolve));
    const agentPid = await until(readAgentPid);
    started.child.kill(signal);
    assert.equal(await withinLimit(exited, "The server did not exit"), 0);
    await until(() => (isAlive(agentPid) ? undefined : true));
    assert.doesNotMatch(started.output(), /listening on/);
  });
}

test("says at startup why a configured profile is not offered", { timeout: testLimitMs }, async () => {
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

test("opens the browser at the port the server really uses", { timeout: testLimitMs }, async () => {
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

test("keeps running and shows the address when no browser opener exists", { timeout: testLimitMs }, async () => {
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

test("refuses unknown options", { timeout: testLimitMs }, async () => {
  const appDataFolder = makeFolder("app-data");
  const emptyPathFolder = makeFolder("empty-path");
  const started = startMain(appDataFolder, emptyPathFolder, ["--bogus"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 2);
  assert.match(started.output(), /--no-open/);
});

test("prints version and exits without starting the server", { timeout: testLimitMs }, async () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../../package.json"), "utf8")) as {
    version: string;
  };
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["--version"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 0);
  assert.equal(started.output().trim(), manifest.version);
});

test("prints usage on --help and exits without starting the server", { timeout: testLimitMs }, async () => {
  const started = startMain(makeFolder("app-data"), makeFolder("empty-path"), ["--help"]);
  server = started.child;
  const code = await new Promise<number | null>((resolve) => started.child.once("exit", resolve));
  assert.equal(code, 0);
  assert.match(started.output(), /^Usage: urakle/);
});

test("dev mode stops the server and the web dev server on Ctrl+C", { timeout: testLimitMs }, async () => {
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
