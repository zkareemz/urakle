import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { run, stopAll, type RunExit } from "./index.ts";
import { resolveSpawnTarget } from "./windows-command.ts";

const waitLimitMs = 15_000;
const prompt = ["-p", "hello"];
const trickyPrompt = [
  "first line",
  'say "hi" & echo injected > injected.txt & rem',
  '" & echo injected > injected.txt & "',
  "%PATH% ^caret^ !bang! (round) <in> | out",
  'ends with a quote and a backslash "\\',
].join("\r\n\n");

const npmHead = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
];

function batchFile(lines: string[]): string {
  return lines.map((line) => `${line}\r\n`).join("");
}

function npmProgramLauncher(target: string): string {
  return batchFile([...npmHead, `"%dp0%\\${target}"   %*`]);
}

function npmScriptLauncher(target: string, { interpreter = "node", options = "" } = {}): string {
  return batchFile([
    ...npmHead,
    "",
    `IF EXIST "%dp0%\\${interpreter}.exe" (`,
    `  SET "_prog=%dp0%\\${interpreter}.exe"`,
    ") ELSE (",
    `  SET "_prog=${interpreter}"`,
    "  SET PATHEXT=%PATHEXT:;.JS;=;%",
    ")",
    "",
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" ${options} "%dp0%\\${target}" %*`,
  ]);
}

const oldNpmScriptLauncher = batchFile([
  "@ECHO off",
  "SETLOCAL",
  "CALL :find_dp0",
  "",
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ") ELSE (",
  '  SET "_prog=node"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%",
  ")",
  "",
  '"%_prog%"  "%dp0%\\node_modules\\agent\\cli.js" %*',
  "ENDLOCAL",
  "EXIT /b %errorlevel%",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
]);

const newestNpmScriptLauncher = npmScriptLauncher("node_modules\\agent\\cli.js")
  .replace("  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n", "")
  .replace('title %COMSPEC% & "%_prog%"', 'title %COMSPEC% & set PATHEXT=%PATHEXT:;.JS;=;% & "%_prog%"');

const pnpmHead = [
  "@SETLOCAL",
  "@IF NOT DEFINED NODE_PATH (",
  '  @SET "NODE_PATH=C:\\pnpm\\store\\node_modules"',
  ") ELSE (",
  '  @SET "NODE_PATH=C:\\pnpm\\store\\node_modules;%NODE_PATH%"',
  ")",
];

function pnpmProgramLauncher(target: string): string {
  return batchFile([...pnpmHead, `@"%~dp0\\${target}"   %*`]);
}

function pnpmScriptLauncher(target: string, options = ""): string {
  return batchFile([
    ...pnpmHead,
    '@IF EXIST "%~dp0\\node.exe" (',
    `  "%~dp0\\node.exe" ${options} "%~dp0\\${target}" %*`,
    ") ELSE (",
    "  @SET PATHEXT=%PATHEXT:;.JS;=;%",
    `  node ${options} "%~dp0\\${target}" %*`,
    ")",
  ]);
}

const program = "node_modules\\agent\\bin\\agent.exe";
const script = "node_modules\\agent\\cli.js";

function resolveLauncher(content: string, targets = [program, script]) {
  const installed = new Set(targets.map((target) => `C:\\npm\\${target}`));
  return resolveSpawnTarget("C:\\npm\\agent.cmd", prompt, "win32", {
    read: (path) => (path === "C:\\npm\\agent.cmd" ? content : undefined),
    isFile: (path) => installed.has(path),
  });
}

const programTarget = { command: `C:\\npm\\${program}`, args: prompt };
const scriptTarget = { command: process.execPath, args: [`C:\\npm\\${script}`, ...prompt] };
const options = "--no-warnings --max-old-space-size=4096";
const scriptTargetWithOptions = {
  command: process.execPath,
  args: ["--no-warnings", "--max-old-space-size=4096", `C:\\npm\\${script}`, ...prompt],
};

const knownLaunchers = {
  "npm launcher for an .exe": [npmProgramLauncher(program), programTarget],
  "npm launcher for a Node script": [npmScriptLauncher(script), scriptTarget],
  "npm launcher for a Node script with Node options": [npmScriptLauncher(script, { options }), scriptTargetWithOptions],
  "launcher of older npm versions for a Node script": [oldNpmScriptLauncher, scriptTarget],
  "launcher of newer npm versions for a Node script": [newestNpmScriptLauncher, scriptTarget],
  "pnpm launcher for an .exe": [pnpmProgramLauncher(program), programTarget],
  "pnpm launcher for a Node script": [pnpmScriptLauncher(script), scriptTarget],
  "pnpm launcher for a Node script with Node options": [pnpmScriptLauncher(script, options), scriptTargetWithOptions],
} as const;

for (const [name, [content, target]] of Object.entries(knownLaunchers)) {
  test(`Windows starts what the ${name} points to, without the launcher`, () => {
    assert.deepEqual(resolveLauncher(content), target);
  });
}

const refusedLaunchers = {
  "a wrapper that sets a variable": batchFile(["@echo off", "set AGENT_HOME=C:\\work", `"%~dp0\\${program}" %*`]),
  "a wrapper that adds an argument": batchFile(["@echo off", `"%~dp0\\${program}" --verbose %*`]),
  "a wrapper that runs something else too": batchFile([`@"%~dp0\\${program}" %*`, "@call cleanup.bat"]),
  "a launcher for another interpreter": npmScriptLauncher(script, { interpreter: "python" }),
  "a launcher for another batch file": npmProgramLauncher("node_modules\\agent\\agent.cmd"),
  "a launcher whose branches start different files": pnpmScriptLauncher(script).replace("cli.js", "other.js"),
  "a launcher whose program is missing": npmProgramLauncher("node_modules\\agent\\bin\\missing.exe"),
  "an empty file": "",
};

for (const [name, content] of Object.entries(refusedLaunchers)) {
  test(`Windows refuses ${name} and names binaryPath`, () => {
    const others = ["agent.cmd", "other.js"].map((file) => `node_modules\\agent\\${file}`);
    const { problem, command } = resolveLauncher(content, [program, script, ...others]);
    assert.equal(command, undefined);
    assert.match(problem ?? "", /C:\\npm\\agent\.cmd.*"binaryPath"/);
  });
}

test("Windows says so when the batch file itself is missing", () => {
  const target = resolveSpawnTarget("C:\\npm\\gone.cmd", prompt, "win32", { read: () => undefined, isFile: () => false });
  assert.deepEqual(target, { problem: "Command not found: C:\\npm\\gone.cmd" });
});

test("programs, and batch files on other systems, are started as they are", () => {
  const untouched = { read: () => assert.fail("read a file"), isFile: () => assert.fail("checked a file") };
  for (const [command, platform] of [["C:\\Agents\\run.exe", "win32"], ["/opt/agent.cmd", "linux"]] as const) {
    assert.deepEqual(resolveSpawnTarget(command, prompt, platform, untouched), { command, args: prompt });
  }
});

const standInAgent = `
  const { spawn } = require("node:child_process");
  console.log(JSON.stringify(process.argv.slice(2)));
  if (process.argv.at(-1) === "wait") {
    const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
    console.log(JSON.stringify([process.pid, helper.pid]));
    setTimeout(() => {}, 30000);
  }
`;

let folder: string;
let agentScript: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-launch-")));
  mkdirSync(join(folder, "node_modules", "agent", "bin"), { recursive: true });
  agentScript = join(folder, "node_modules", "agent", "cli.js");
  writeFileSync(agentScript, standInAgent);
});

afterEach(async () => {
  await stopAll();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function writeLauncher(content: string): string {
  const path = join(folder, "agent.cmd");
  writeFileSync(path, content);
  return path;
}

function programBehind(launcher: (target: string) => string) {
  return () => {
    copyFileSync(process.execPath, join(folder, "node_modules", "agent", "bin", "agent.exe"));
    return { command: writeLauncher(launcher(program)), args: [agentScript] };
  };
}

function scriptBehind(launcher: (target: string) => string) {
  return () => ({ command: writeLauncher(launcher(script)), args: [] });
}

const onlyOnWindows = { skip: process.platform !== "win32" };
const waysToStart = [
  ["a program", {}, () => ({ command: process.execPath, args: [agentScript] })],
  ["an npm launcher for an .exe", onlyOnWindows, programBehind(npmProgramLauncher)],
  ["an npm launcher for a Node script", onlyOnWindows, scriptBehind(npmScriptLauncher)],
  ["a pnpm launcher for an .exe", onlyOnWindows, programBehind(pnpmProgramLauncher)],
  ["a pnpm launcher for a Node script", onlyOnWindows, scriptBehind(pnpmScriptLauncher)],
] as const;

for (const [name, testOptions, install] of waysToStart) {
  test(`${name} gets a prompt with line breaks and shell characters unchanged`, testOptions, async () => {
    const { command, args } = install();
    const agent = start(command, [...args, "-p", trickyPrompt]);
    const exit = await agent.exited;
    assert.equal(exit.spawnError, null);
    assert.equal(exit.code, 0, exit.stderrTail);
    assert.deepEqual(agent.lines.map((line) => JSON.parse(line)), [["-p", trickyPrompt]]);
    assert.ok(!existsSync(join(folder, "injected.txt")), "a part of the prompt ran as a command");
  });

  test(`Stop ends ${name} and what it started`, testOptions, async () => {
    const { command, args } = install();
    const agent = start(command, [...args, "wait"]);
    await waitUntil(() => agent.lines.length === 2, "the agent did not start");
    const pids: number[] = JSON.parse(agent.lines[1] ?? "[]");
    assert.equal(pids.length, 2);
    assert.equal(await agent.stop(), null);
    assert.equal((await agent.exited).stoppedByUser, true);
    for (const pid of pids) await waitUntil(() => !isAlive(pid), `process ${pid} is still running`);
  });
}

test("a batch file that urakle cannot resolve is not run and says why", onlyOnWindows, async () => {
  const command = writeLauncher(batchFile(["@echo ran > ran.txt", `@"%~dp0\\${script}" %*`]));
  const { exited } = start(command, prompt);
  assert.match((await exited).spawnError ?? "", /"binaryPath"/);
  assert.ok(!existsSync(join(folder, "ran.txt")));
});

function start(command: string, args: string[]) {
  const handle = run({ command, args, cwd: folder });
  const lines: string[] = [];
  handle.onLine((line) => lines.push(line));
  const exited = new Promise<RunExit>((resolve) => handle.onExit(resolve));
  return { lines, exited, stop: () => handle.stop() };
}

async function waitUntil(isDone: () => boolean, problem: string): Promise<void> {
  const deadline = performance.now() + waitLimitMs;
  while (!isDone()) {
    assert.ok(performance.now() < deadline, problem);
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
