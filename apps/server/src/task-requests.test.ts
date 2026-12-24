import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { webSocketPath, type ClientMessage, type StoredEvent } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { agentHelper } from "./agent-note.ts";
import { agentHelperPath, installFolder } from "./app-folders.ts";
import { startServer, type RunningServer } from "./index.ts";
import { chatStoppedMessage, helperErrorPrefix, reportsRefusal } from "./task-command.ts";
import { taskRequestPath } from "./task-requests.ts";

const session = "00000000-0000-4000-8000-000000000001";
const waitLimitMs = 15_000;
const onWindows = process.platform === "win32";

let folder: string;
let store: Store;
let server: RunningServer;
let socket: WebSocket;
let chatId: string;

beforeEach(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-requests-")));
  for (const name of ["app-data", "work", "web"]) mkdirSync(join(folder, name));
  store = openSqliteStore(join(folder, "app-data", "urakle.sqlite"));
  server = await startServer({
    store,
    profiles: [{ id: "fake", label: "Fake", agent: "claude", binaryPath: writeFakeAgent() }],
    port: 0,
    webFolder: join(folder, "web"),
    imagesFolder: join(folder, "app-data", "images"),
    resultsFolder: join(folder, "app-data", "results"),
    protectedFolders: [join(folder, "app-data"), installFolder],
    printProblem: () => {},
  });
  store.saveAgent({ name: "review", profileId: "fake", description: "Finds bugs" });
  chatId = store.createChat({ profileId: "fake", workingFolder: join(folder, "work") }).id;
  socket = new WebSocket(`${server.url.replace("http", "ws")}${webSocketPath}`);
  await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
  send({ type: "hello", version: 4 });
});

afterEach(async () => {
  socket.close();
  await server.close();
  store.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function writeFakeAgent(): string {
  const script = join(folder, "agent.mjs");
  const binary = join(folder, onWindows ? "agent.cmd" : "agent");
  writeFileSync(
    script,
    `import { text as readAll } from "node:stream/consumers";
const input = await readAll(process.stdin);
const prompt = process.argv.includes("--input-format") ? JSON.parse(input).message.content.at(-1).text : input;
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: ${JSON.stringify(session)} }));
if (prompt.startsWith("shell ")) {
  const call = { type: "tool_use", id: "call", name: "Bash", input: { command: prompt.split("\\n\\n")[0].slice(6) } };
  console.log(JSON.stringify({ type: "assistant", message: { content: [call] } }));
}
if (prompt.startsWith("hold") || prompt.startsWith("shell ")) setInterval(() => {}, 1000);
else {
  const text = "Answer to " + JSON.stringify(prompt.split("\\n\\n").at(-1));
  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] } }));
}
`,
  );
  const shellScript = `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`;
  writeFileSync(binary, onWindows ? '@node "%~dp0\\agent.mjs" %*\r\n' : shellScript);
  chmodSync(binary, 0o755);
  return binary;
}

function send(message: ClientMessage): void {
  socket.send(JSON.stringify(message));
}

async function startMainTurn(): Promise<void> {
  send({ type: "send", chatId, requestId: "one", prompt: "hold" });
  await until(() => store.getChat(chatId)?.sessionId !== undefined);
}

async function until(isReached: () => boolean): Promise<void> {
  const deadline = Date.now() + waitLimitMs;
  while (!isReached()) {
    assert.ok(Date.now() < deadline, "Timed out");
    await delay(10);
  }
}

function eventsOf(id: string): StoredEvent[] {
  return store.listEventPage(id, 0, { maxEvents: 1000, maxBytes: Infinity }).events;
}

type Outcome = { code: number | null; output: string; problem: string };

function runHelper(args: string[], input = "", chat = chatId, serverUrl = server.url): Promise<Outcome> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [agentHelperPath, "--server", serverUrl, "--chat", chat, ...args]);
    let output = "";
    let problem = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (output += text));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (problem += text));
    child.on("close", (code) => resolve({ code, output, problem }));
    child.stdin.end(input);
  });
}

function post(headers: Record<string, string>, body: string, method = "POST"): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const call = request(`${server.url}${taskRequestPath}`, { method, headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    call.on("error", reject);
    call.end(body);
  });
}

test("the helper lists agents, runs a task from standard input exactly as given and prints the answer", async () => {
  await startMainTurn();
  assert.equal((await runHelper(["list"])).output, "#review: Finds bugs\n");
  const task = `it's a "quoted" $HOME\nsecond line`;
  const { code, output } = await runHelper(["run", "#review"], task);
  assert.equal(code, 0);
  assert.match(output, /^Task \w+ of #review finished\..*\nIts answer:\n/);
  assert.ok(output.includes(JSON.stringify(task)));
  const subChat = store.listChats().find(({ parent }) => parent?.chatId === chatId);
  assert.ok(subChat);
  const prompt = eventsOf(subChat.id).find((event) => event.type === "user");
  assert.equal(prompt?.type === "user" && prompt.prompt, task);
});

test("a task started with --no-wait is collected with wait, and problems are reported on stderr", async () => {
  const early = await runHelper(["run", "review", "Check"]);
  assert.deepEqual([early.code, early.output], [1, ""]);
  assert.match(early.problem, /turn of this chat has ended/);
  await startMainTurn();
  const started = await runHelper(["run", "review", "--new", "--no-wait", "Check", "this"]);
  const taskId = /^Task (\w+) was given/.exec(started.output)?.[1] ?? "";
  assert.match((await runHelper(["wait", taskId])).output, /Answer to "Check this"/);
  const followUp = ["run", "review", "--continue", taskId];
  assert.match((await runHelper([...followUp, "--no-wait"], "Go on")).output, /was given to #review/);
  assert.equal(store.listChats().length, 2);
  assert.match((await runHelper([...followUp, "--new", "Go on"])).problem, /not both/);
  assert.match((await runHelper(["run", "review", "--continue"])).problem, /^urakle-agent error: Usage:/);
  assert.match((await runHelper(["list"])).output, new RegExp(`Earlier tasks[^]*${taskId} #review: Check this\n`));
  assert.match((await runHelper(["run", "nobody", "Check"])).problem, /^urakle-agent error: There is no agent named #nobody/);
  assert.match((await runHelper(["dance"])).problem, /^urakle-agent error: Usage:/);
  assert.match((await runHelper(["wait", taskId], "", "other")).problem, /does not exist/);
});

test("a refusal that the helper prints is recognized as one, except when the user stopped the chat", async () => {
  let error = "";
  const refusing = createServer((_request, response) => response.writeHead(400).end(JSON.stringify({ error })));
  await new Promise<void>((resolve) => refusing.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = refusing.address() as AddressInfo;
    for (const [reason, isRefusal] of [["There is no agent named #nobody.", true], [chatStoppedMessage, false]] as const) {
      error = reason;
      const { problem } = await runHelper(["list"], "", chatId, `http://127.0.0.1:${port}`);
      assert.equal(problem, `${helperErrorPrefix}${reason}\n`);
      assert.equal(reportsRefusal(`Exit code 1\n${problem}`), isRefusal, reason);
    }
  } finally {
    await new Promise((resolve) => refusing.close(resolve));
  }
});

test("a task keeps running when its waiting helper goes away, until Stop", async () => {
  await startMainTurn();
  const child = spawn(process.execPath, [agentHelperPath, "--server", server.url, "--chat", chatId, "run", "review", "hold"]);
  const subChat = () => store.listChats().find(({ parent }) => parent !== undefined);
  await until(() => subChat()?.status === "running");
  child.kill("SIGKILL");
  assert.equal(subChat()?.status, "running");
  send({ type: "stop", chatId });
  await until(() => store.listChats().every(({ status }) => status === "idle"));
  const end = eventsOf(chatId).find((event) => event.type === "task-ended");
  assert.equal(end?.type === "task-ended" && end.reason, "stopped");
});

test("requests from web pages, other hosts, other methods and unreadable ones are refused", async () => {
  const body = JSON.stringify({ action: "list", chatId });
  assert.equal(await post({ origin: server.url }, body), 403);
  assert.equal(await post({ origin: "https://example.com" }, body), 403);
  assert.equal(await post({ host: "example.com" }, body), 403);
  assert.equal(await post({}, "", "GET"), 405);
  assert.equal(await post({}, "{"), 400);
  assert.equal(await post({}, JSON.stringify({ action: "wait", chatId, taskIds: [] })), 400);
  assert.equal(await post({}, " ".repeat(1024 * 1024 + 1)), 400);
});

test("the command in the note is quoted for the shell when a path needs it", () => {
  const command = (path: string, platform: NodeJS.Platform) =>
    agentHelper(path, () => "http://127.0.0.1:1", platform).command("a-b").replace(/^\S+ /, "");
  assert.equal(command("/a/b.js", "linux"), "/a/b.js --server http://127.0.0.1:1 --chat a-b");
  assert.equal(command("/it's a/b.js", "darwin"), `'/it'\\''s a/b.js' --server http://127.0.0.1:1 --chat a-b`);
  assert.equal(command("C:\\My Apps\\b.js", "win32"), `"C:\\My Apps\\b.js" --server http://127.0.0.1:1 --chat a-b`);
});

test("a tool call with unusual whitespace is shown, and the server still answers", async () => {
  const command = "ls Screenshot\\ 2026-12-23\\ at\\ 3.14.05\u202fPM.png \u00a0\u3000\f";
  send({ type: "send", chatId, requestId: "one", prompt: `shell ${command}` });
  await until(() => eventsOf(chatId).some(({ type }) => type === "tool-call"));
  const call = eventsOf(chatId).find((event) => event.type === "tool-call");
  assert.deepEqual([call?.input, call?.delegation], [{ command }, undefined]);
  assert.equal((await runHelper(["list"])).output, "#review: Finds bugs\n");
});

test("the helper gives images by name, together with its other options", async () => {
  const upload = async () => {
    const response = await fetch(`${server.url}/images`, { method: "POST", body: "GIF89a" });
    return ((await response.json()) as { name: string }).name;
  };
  const names = [await upload(), await upload()] as const;
  send({ type: "send", chatId, requestId: "one", prompt: "hold", images: [...names] });
  await until(() => store.getChat(chatId)?.sessionId !== undefined);
  assert.match((await runHelper(["list"])).output, new RegExp(`Images in this chat, newest last:\n${names.join(", ")}: sent with "hold"\n$`));
  const options = ["--image", names[0], "--new", "--image", names[1]];
  assert.equal((await runHelper(["run", "review", ...options], "Compare")).code, 0);
  const subChat = store.listChats().find(({ parent }) => parent?.chatId === chatId);
  const prompt = eventsOf(subChat!.id).find((event) => event.type === "user");
  assert.deepEqual([prompt?.prompt, prompt?.images], ["Compare", names]);
  assert.match((await runHelper(["run", "review", "--image"])).problem, /^urakle-agent error: Usage:/);
  assert.match((await runHelper(["run", "review", "--image", "photo.png", "Look"])).problem, /error: There is no image photo\.png in this chat/);
  assert.equal(await post({}, JSON.stringify({ action: "run", chatId, agent: "review", task: "Look", images: "a.png" })), 400);
});
