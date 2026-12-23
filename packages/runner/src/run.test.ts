import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { run, stopAll, type RunExit, type RunHandle, type RunOptions } from "./index.ts";
import { listProcesses, type ProcessEntry } from "./process-list.ts";
import { createProcessTree } from "./process-tree.ts";
import { createWatchdog, failingMessage, recoveredMessage, type RestartPolicy, type Watchdog } from "./watchdog.ts";

const waitLimitMs = 15_000;
const neverReachedMs = 60_000;
const selfDestruct = `setTimeout(() => process.exit(99), 30_000);`;
const ignoreSigterm = `process.on("SIGTERM", () => {});`;
const onWindows = process.platform === "win32";
const skipOnWindows = (reason: string) => ({ skip: onWindows && reason });
const readsPs = skipOnWindows("reads the process list with ps");
const usesProcessGroups = skipOnWindows("Windows has no process groups");
const followsParentIds = skipOnWindows("the parent id of a process does not change on Windows when the parent ends");
const stopsHelperLeftBehind = skipOnWindows("Windows does not notice a helper that outlives its command, see known-limits.md");
const stopsDetachedHelper = skipOnWindows("a detached helper outlives a force-killed urakle on Windows, see known-limits.md");
const closesInputPipe = skipOnWindows("closing its input does not break the pipe for the other side on Windows");

let folder: string;
let startedPids: number[];

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-runner-")));
  startedPids = [];
});

afterEach(async () => {
  for (const pid of startedPids) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await stopAll();
  await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

type Recording = {
  handle: RunHandle;
  lines: string[];
  exits: RunExit[];
  exited: Promise<RunExit>;
};

function record(options: Partial<RunOptions>, watchdog?: Watchdog, createTree?: typeof createProcessTree): Recording {
  const defaults = { command: process.execPath, args: [], cwd: folder, stopTimeoutMs: 200 };
  const handle = run({ ...defaults, ...options }, watchdog, createTree);
  const lines: string[] = [];
  const exits: RunExit[] = [];
  handle.onLine((line) => {
    assert.equal(exits.length, 0, "a line arrived after the exit");
    lines.push(line);
  });
  const exited = new Promise<RunExit>((resolve) => {
    handle.onExit((exit) => {
      exits.push(exit);
      resolve(exit);
    });
  });
  return { handle, lines, exits, exited };
}

function runScript(script: string, options: Partial<RunOptions> = {}, watchdog?: Watchdog): Recording {
  return record({ args: ["--input-type=module", "-e", `${selfDestruct}\n${script}`], ...options }, watchdog);
}

function startsHelper(helperScript: string, spawnOptions: object = { stdio: "inherit" }): string {
  const args = ["-e", `${selfDestruct}\n${helperScript}`];
  return `
    const { spawn } = await import("node:child_process");
    const helper = spawn(process.execPath, ${JSON.stringify(args)}, ${JSON.stringify(spawnOptions)});
  `;
}

function printsPidWhenReady(name: string): string {
  return `process.stdout.write("${name} " + process.pid + "\\n");`;
}

async function announcedPid({ lines }: { lines: string[] }, name: string): Promise<number> {
  const prefix = `${name} `;
  await waitUntil(() => lines.some((line) => line.startsWith(prefix)), `${name} to start`);
  const pid = Number(lines.find((line) => line.startsWith(prefix))?.slice(prefix.length));
  assert.ok(Number.isInteger(pid) && pid > 1);
  startedPids.push(pid);
  return pid;
}

async function waitUntil(condition: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + waitLimitMs;
  while (!condition()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${description}`);
    await delay(10);
  }
}

function killedBy(signal: NodeJS.Signals): { code: number | null; signal: NodeJS.Signals | null } {
  return onWindows ? { code: 1, signal: null } : { code: null, signal };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function fileHasText(path: string): boolean {
  try {
    return readFileSync(path, "utf8").length > 0;
  } catch {
    return false;
  }
}

async function runHost(body: string): Promise<{ code: number | null; lines: string[] }> {
  const hostPath = join(folder, "host.ts");
  const runnerUrl = new URL("./index.ts", import.meta.url).href;
  writeFileSync(hostPath, `import { run, stopAll } from ${JSON.stringify(runnerUrl)};\n${body}`);
  const host = spawn(process.execPath, [hostPath], { stdio: ["ignore", "pipe", "inherit"] });
  const killTimer = setTimeout(() => host.kill("SIGKILL"), waitLimitMs);
  let output = "";
  host.stdout.on("data", (chunk) => (output += chunk));
  const code = await new Promise<number | null>((resolve) => host.once("close", resolve));
  clearTimeout(killTimer);
  return { code, lines: output.split("\n").filter(Boolean) };
}

test("delivers all lines in order before the exit", async () => {
  const { lines, exits, exited } = runScript(`
    let text = "";
    for (let i = 0; i < 100_000; i++) text += "line " + i + "\\n";
    process.stdout.write(text, () => process.exit(0));
  `);
  assert.deepEqual(await exited, {
    code: 0,
    signal: null,
    stoppedByUser: false,
    spawnError: null,
    stderrTail: "",
  });
  assert.equal(lines.length, 100_000);
  assert.ok(lines.every((line, index) => line === `line ${index}`));
  assert.equal(exits.length, 1);
});

test("joins partial lines and characters, and delivers a last line without newline", async () => {
  const { lines, exited } = runScript(`
    const bytes = Buffer.from("first 😀 line\\nlast €");
    for (const byte of bytes) {
      process.stdout.write(Buffer.of(byte));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    process.exit(0);
  `);
  await exited;
  assert.deepEqual(lines, ["first 😀 line", "last €"]);
});

for (const ending of ["\\nnext\\nlast", ""]) {
  test(`skips and reports a line that is too long ${ending ? "and delivers the next lines" : "without a newline"}`, async () => {
    const { handle, lines, exits, exited } = runScript(
      `process.stdout.write("first\\n" + "x".repeat(300_000) + "${ending}", () => process.exit(0));`,
      { maxLineLength: 1000 },
    );
    handle.onSkippedLine(() => lines.push("(skipped)"));
    assert.equal((await exited).code, 0);
    assert.deepEqual(lines, ["first", "(skipped)", ...(ending ? ["next", "last"] : [])]);
    assert.equal(exits.length, 1);
  });
}

test("reports the last bytes of stderr with a failing exit code", async () => {
  const { exited } = runScript(
    `process.stderr.write("x".repeat(100_000) + "the end é", () => process.exit(3));`,
    { stderrTailBytes: Buffer.byteLength("the end é") },
  );
  const exit = await exited;
  assert.equal(exit.code, 3);
  assert.equal(exit.stderrTail, "the end é");
});

test("reports the signal of a command that was not stopped by the user", skipOnWindows("Windows has no signals"), async () => {
  const { exited } = runScript(`process.kill(process.pid, "SIGKILL");`);
  const { code, signal, stoppedByUser } = await exited;
  assert.deepEqual({ code, signal, stoppedByUser }, { code: null, signal: "SIGKILL", stoppedByUser: false });
});

test("gives the command an empty stdin", async () => {
  const { lines, exited } = runScript(`
    process.stdin.on("data", () => {}).on("end", () => {
      console.log("stdin ended");
      process.exit(0);
    });
  `);
  await exited;
  assert.deepEqual(lines, ["stdin ended"]);
});

test("opt-in input accepts a follow-up and closes without hanging", async () => {
  const { handle, lines, exited } = runScript(`
    const { createInterface } = await import("node:readline");
    for await (const line of createInterface({ input: process.stdin })) console.log(line);
    process.exit(0);
  `, { pipeStdin: true });
  handle.onLine((line) => {
    if (line === "first") {
      handle.writeInput("second\n");
      handle.endInput();
    }
  });
  handle.writeInput("first\n");
  assert.equal((await exited).code, 0);
  assert.deepEqual(lines, ["first", "second"]);
});

test("input that is longer than a pipe holds arrives whole", async () => {
  const input = `${"é\r\n\"$HOME\" -- ".repeat(60_000)}end`;
  const { handle, lines, exited } = runScript(`
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256");
    for await (const part of process.stdin) hash.update(part);
    console.log(hash.digest("hex"));
    process.exit(0);
  `, { pipeStdin: true });
  handle.writeInput(input);
  handle.endInput();
  assert.equal((await exited).code, 0);
  assert.deepEqual(lines, [createHash("sha256").update(input).digest("hex")]);
});

test("a process that ends without reading its input ends normally", async () => {
  const { handle, lines, exited } = runScript(`console.log("done"); process.exit(3);`, { pipeStdin: true });
  handle.writeInput("x".repeat(5_000_000));
  handle.endInput();
  const { code, spawnError, stoppedByUser } = await exited;
  assert.deepEqual([code, spawnError, stoppedByUser, lines], [3, null, false, ["done"]]);
});

test("runs in the given folder with env added to the current environment", async () => {
  process.env.URAKLE_TEST_KEPT = "kept";
  process.env.URAKLE_TEST_REMOVED = "removed";
  try {
    const { lines, exited } = runScript(
      `
        const { URAKLE_TEST_KEPT, URAKLE_TEST_REMOVED, URAKLE_TEST_ADDED } = process.env;
        console.log(JSON.stringify([process.cwd(), URAKLE_TEST_KEPT, URAKLE_TEST_REMOVED, URAKLE_TEST_ADDED]));
        process.exit(0);
      `,
      { env: { URAKLE_TEST_ADDED: "added", URAKLE_TEST_REMOVED: undefined } },
    );
    await exited;
    assert.deepEqual(JSON.parse(lines[0] ?? ""), [folder, "kept", null, "added"]);
  } finally {
    delete process.env.URAKLE_TEST_KEPT;
    delete process.env.URAKLE_TEST_REMOVED;
  }
});

const secret = "secret-value";
const spawnFailures: { name: string; testOptions?: object; options: () => Partial<RunOptions>; message: RegExp }[] = [
  {
    name: "a missing binary",
    options: () => ({ command: join(folder, "missing-binary"), args: [secret] }),
    message: /^Command not found: .*missing-binary$/,
  },
  {
    name: "a file that is not executable",
    testOptions: skipOnWindows("Windows has no permission to run a file"),
    options: () => {
      writeFileSync(join(folder, "not-executable"), "");
      return { command: join(folder, "not-executable"), args: [secret] };
    },
    message: /^No permission to run the command/,
  },
  {
    name: "a missing working folder",
    options: () => ({ cwd: join(folder, "missing-folder") }),
    message: /^Working folder not found or not a folder: .*missing-folder$/,
  },
  {
    name: "a working folder that is a file",
    options: () => {
      writeFileSync(join(folder, "file"), "");
      return { cwd: join(folder, "file") };
    },
    message: /^Working folder not found or not a folder/,
  },
  {
    name: "an empty working folder",
    options: () => ({ cwd: "" }),
    message: /^Working folder not found or not a folder/,
  },
  {
    name: "a NUL character in an argument",
    options: () => ({ args: [`${secret}\0`] }),
    message: /contain an invalid value$/,
  },
  {
    name: "a NUL character in an env value",
    options: () => ({ env: { KEY: `${secret}\0` } }),
    message: /contain an invalid value$/,
  },
  {
    name: "arguments that are too long",
    options: () => ({ args: [secret.repeat(1_000_000)] }),
    message: /^Arguments and environment are too long/,
  },
];

for (const { name, testOptions = {}, options, message } of spawnFailures) {
  test(`${name} is reported once through onExit`, testOptions, async () => {
    const { handle, lines, exits, exited } = record(options());
    assert.equal(exits.length, 0);
    const { spawnError, ...rest } = await exited;
    assert.match(spawnError ?? "", message);
    assert.ok(!spawnError?.includes(secret));
    assert.deepEqual(rest, { code: null, signal: null, stoppedByUser: false, stderrTail: "" });
    await handle.stop();
    await delay(20);
    assert.equal(exits.length, 1);
    assert.deepEqual(lines, []);
  });
}

test("stop right after a failed spawn resolves and does not count as stopped", async () => {
  const { handle, exits } = record({ command: join(folder, "missing-binary") });
  await handle.stop();
  assert.equal(exits.length, 1);
  assert.equal(exits[0]?.stoppedByUser, false);
});

test("an exit handler attached after the exit is still called", async () => {
  const { handle, exited } = runScript(`process.exit(4);`);
  const exit = await exited;
  assert.deepEqual(await new Promise<RunExit>((resolve) => handle.onExit(resolve)), exit);
});

test("stop right after the start works", async () => {
  const { handle, exits } = runScript("");
  await handle.stop();
  assert.equal(exits.length, 1);
  assert.equal(exits[0]?.stoppedByUser, true);
});

test("stop also kills a grandchild", async () => {
  const recording = runScript(startsHelper(printsPidWhenReady("helper")) + printsPidWhenReady("leader"), {
    stopTimeoutMs: neverReachedMs,
  });
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  await recording.handle.stop();
  assert.ok(!isAlive(leader));
  assert.ok(!isAlive(helper));
  assert.equal(recording.exits.length, 1);
  assert.equal(recording.exits[0]?.signal, killedBy("SIGTERM").signal);
  assert.equal(recording.exits[0]?.stoppedByUser, true);
});

test("stop kills a command that ignores SIGTERM", async () => {
  const recording = runScript(ignoreSigterm + printsPidWhenReady("leader"));
  await announcedPid(recording, "leader");
  await recording.handle.stop();
  assert.equal(recording.exits[0]?.signal, killedBy("SIGKILL").signal);
});

for (const stdio of ["inherit", "ignore"]) {
  test(`stop kills a grandchild that ignores SIGTERM after its leader is gone (stdio: ${stdio})`, async () => {
    const readyFile = join(folder, "helper-ready");
    const helperScript = `${ignoreSigterm} require("node:fs").writeFileSync(${JSON.stringify(readyFile)}, "ready");`;
    const recording = runScript(
      startsHelper(helperScript, { stdio }) + `process.stdout.write("helper " + helper.pid + "\\n");`,
      { outputDrainMs: 1 },
    );
    const helper = await announcedPid(recording, "helper");
    await waitUntil(() => fileHasText(readyFile), "the helper to ignore SIGTERM");
    let helperAliveAtExit: boolean | undefined;
    recording.handle.onExit(() => (helperAliveAtExit = isAlive(helper)));
    await recording.handle.stop();
    assert.equal(helperAliveAtExit, false);
    assert.equal(recording.exits[0]?.signal, killedBy("SIGTERM").signal);
  });
}

test("stop can be called twice, and sends no signal after the exit", async (t) => {
  const stopped = runScript(printsPidWhenReady("leader"));
  await announcedPid(stopped, "leader");
  await Promise.all([stopped.handle.stop(), stopped.handle.stop()]);
  assert.equal(stopped.exits.length, 1);

  const finished = runScript(`process.stdout.write("leader " + process.pid, () => process.exit(0));`);
  await finished.exited;
  const finishedPid = await announcedPid(finished, "leader");
  await waitUntil(() => !isAlive(-finishedPid), "the process group to disappear");
  const kill = t.mock.method(process, "kill");
  await stopped.handle.stop();
  await finished.handle.stop();
  assert.equal(kill.mock.calls.filter(({ arguments: [, signal] }) => signal !== 0).length, 0);
  assert.equal(finished.exits.length, 1);
  assert.equal(finished.exits[0]?.stoppedByUser, false);
});

test("the exit is reported while something the command started keeps stdout open", stopsHelperLeftBehind, async () => {
  const beatFile = join(folder, "beats");
  const helperScript = `
    ${printsPidWhenReady("helper")}
    const { appendFileSync } = require("node:fs");
    setInterval(() => process.stdout.write("beat\\n", () => appendFileSync(${JSON.stringify(beatFile)}, ".")), 5);
  `;
  const recording = runScript(
    `
      ${startsHelper(helperScript)}
      const { existsSync } = await import("node:fs");
      setInterval(() => {
        if (existsSync(${JSON.stringify(beatFile)})) process.stdout.write("last words", () => process.exit(0));
      }, 5);
    `,
    { outputDrainMs: 0 },
  );
  const exit = await recording.exited;
  assert.equal(exit.code, 0);
  assert.equal(exit.stoppedByUser, false);
  assert.ok(recording.lines.join("\n").includes("last words"));

  const helper = await announcedPid(recording, "helper");
  const beatsAtExit = readFileSync(beatFile, "utf8").length;
  await waitUntil(() => readFileSync(beatFile, "utf8").length > beatsAtExit + 20, "the helper to keep writing");
  assert.ok(isAlive(helper));

  await stopAll();
  assert.ok(!isAlive(helper));
  assert.equal(recording.exits.length, 1);
  assert.equal(recording.exits[0]?.stoppedByUser, false);
});

test("output written after the command exits still arrives before the exit", followsParentIds, async () => {
  const helperScript = `
    const waiting = setInterval(() => {
      if (process.ppid === Number(process.env.LEADER_PID)) return;
      clearInterval(waiting);
      setTimeout(() => process.stdout.write("late\\n", () => process.exit(0)), 100);
    }, 5);
  `;
  const { lines, exited } = runScript(
    `
      process.env.LEADER_PID = process.pid;
      ${startsHelper(helperScript)}
      process.stdout.write("early\\n", () => process.exit(0));
    `,
    { outputDrainMs: neverReachedMs },
  );
  assert.equal((await exited).code, 0);
  assert.deepEqual(lines, ["early", "late"]);
});

const detached = { stdio: "inherit", detached: true };

test("stop also kills a helper in a process group of its own, and what that helper started", async () => {
  const helperScript = `
    ${printsPidWhenReady("helper")}
    require("node:child_process").spawn(
      process.execPath,
      ["-e", ${JSON.stringify(selfDestruct + printsPidWhenReady("nested"))}],
      ${JSON.stringify(detached)},
    );
  `;
  const recording = runScript(startsHelper(helperScript, detached) + printsPidWhenReady("leader"), {
    stopTimeoutMs: neverReachedMs,
  });
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  const nested = await announcedPid(recording, "nested");
  await recording.handle.stop();
  assert.deepEqual([leader, helper, nested].map(isAlive), [false, false, false]);
  assert.equal(recording.exits[0]?.signal, killedBy("SIGTERM").signal);
});

test("stop kills a helper in a process group of its own when both ignore SIGTERM", async () => {
  const recording = runScript(
    startsHelper(ignoreSigterm + printsPidWhenReady("helper"), detached) + ignoreSigterm + printsPidWhenReady("leader"),
  );
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  await recording.handle.stop();
  assert.deepEqual([leader, helper].map(isAlive), [false, false]);
  assert.equal(recording.exits[0]?.signal, killedBy("SIGKILL").signal);
});

const startsDetachedHelper = startsHelper(printsPidWhenReady("helper"), detached) + printsPidWhenReady("leader");

function runWithScans(stopTimeoutMs: number, scan: (attempt: number) => Promise<ProcessEntry[]>): Recording {
  let attempts = 0;
  const createTree: typeof createProcessTree = (leaderPid, options) =>
    createProcessTree(leaderPid, { ...options, scanProcesses: () => scan(++attempts) });
  const args = ["--input-type=module", "-e", `${selfDestruct}\n${startsDetachedHelper}`];
  return record({ args, stopTimeoutMs, outputDrainMs: 50 }, undefined, createTree);
}

test("stop finds a helper in a process group of its own when the process list fails at first and then recovers", usesProcessGroups, async () => {
  const recording = runWithScans(2000, async (attempt) => {
    if (attempt === 1) throw Object.assign(new Error("timed out"), { killed: true });
    return attempt === 2 ? [] : listProcesses();
  });
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  assert.equal(await recording.handle.stop(), null);
  assert.deepEqual([leader, helper].map(isAlive), [false, false]);
});

test("a stop without a readable process list says so in the exit and at shutdown, and does not count as survived", usesProcessGroups, async () => {
  const recording = runWithScans(400, async () => {
    throw Object.assign(new Error("spawn ps ENOENT"), { code: "ENOENT" });
  });
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  const message =
    `Could not check everything started by ${process.execPath}. ` +
    "The process list could not be read, so processes it started in other process groups may still be running";
  assert.deepEqual(await stopAll(), [message]);
  assert.equal(recording.exits[0]?.stoppedByUser, true);
  assert.equal(recording.exits[0]?.spawnError, message);
  assert.ok(!recording.handle.survivedStop());
  assert.deepEqual([leader, helper].map(isAlive), [false, true]);
  assert.deepEqual(await stopAll(), []);
});

test("stop finishes when a helper it cannot trace back to the command keeps stdout open", followsParentIds, async () => {
  const helperScript = `
    const waiting = setInterval(() => {
      if (process.ppid === Number(process.env.STARTER_PID)) return;
      clearInterval(waiting);
      ${printsPidWhenReady("helper")}
    }, 5);
  `;
  const starterScript = `
    const helper = require("node:child_process").spawn(
      process.execPath,
      ["-e", ${JSON.stringify(selfDestruct + helperScript)}],
      { ...${JSON.stringify(detached)}, env: { ...process.env, STARTER_PID: String(process.pid) } },
    );
    helper.once("spawn", () => process.exit(0));
  `;
  const recording = runScript(startsHelper(starterScript) + printsPidWhenReady("leader"), { outputDrainMs: 50 });
  await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  await recording.handle.stop();
  assert.equal(recording.exits.length, 1);
  assert.ok(isAlive(helper));
});

test("stopAll stops every run and resolves after their exits", async () => {
  const recordings = [
    runScript(printsPidWhenReady("leader")),
    runScript(ignoreSigterm + printsPidWhenReady("leader")),
    record({ command: join(folder, "missing-binary") }),
  ];
  const pids = await Promise.all(recordings.slice(0, 2).map((recording) => announcedPid(recording, "leader")));
  await stopAll();
  assert.deepEqual(pids.map(isAlive), [false, false]);
  assert.deepEqual(
    recordings.map(({ exits }) => exits.map(({ stoppedByUser }) => stoppedByUser)),
    [[true], [true], [false]],
  );
  await stopAll();
});

test("stopAll leaves nothing that keeps Node alive", async () => {
  const { code, lines } = await runHost(`
    const script = ${JSON.stringify(selfDestruct + printsPidWhenReady("leader"))};
    const handle = run({
      command: process.execPath,
      args: ["-e", script],
      cwd: ${JSON.stringify(folder)},
      stopTimeoutMs: ${neverReachedMs},
      outputDrainMs: ${neverReachedMs},
    });
    handle.onExit(({ signal }) => console.log("exit", signal));
    handle.onLine(async () => {
      await stopAll();
      console.log("stopped");
    });
  `);
  assert.equal(code, 0);
  assert.deepEqual(lines, [`exit ${killedBy("SIGTERM").signal}`, "stopped"]);
});

test("something left running does not keep Node alive", async () => {
  const leaderScript = `${startsHelper("")}
    process.stdout.write("helper " + helper.pid, () => process.exit(0));`;
  const host = await runHost(`
    const handle = run({
      command: process.execPath,
      args: ["--input-type=module", "-e", ${JSON.stringify(leaderScript)}],
      cwd: ${JSON.stringify(folder)},
      outputDrainMs: 50,
    });
    handle.onLine((line) => console.log(line));
    handle.onExit(({ code }) => console.log("exit", code));
  `);
  await announcedPid(host, "helper");
  assert.equal(host.code, 0);
  assert.equal(host.lines.at(-1), "exit 0");
});

for (const { ending, killsHost } of [
  { ending: "is force-killed", killsHost: true },
  { ending: "exits without stopping them", killsHost: false },
]) {
  test(`running commands and their helpers are stopped when Node ${ending}`, stopsDetachedHelper, async () => {
    const script = `${selfDestruct}
      ${startsHelper(printsPidWhenReady("helper"), detached)}
      ${printsPidWhenReady("leader")}`;
    const host = await runHost(`
      const handle = run({
        command: process.execPath,
        args: ["--input-type=module", "-e", ${JSON.stringify(script)}],
        cwd: ${JSON.stringify(folder)},
      });
      const lines = [];
      handle.onLine((line) => {
        if (lines.push(line) < 2) return;
        process.stdout.write(lines.join("\\n") + "\\n", () => ${killsHost ? 'process.kill(process.pid, "SIGKILL")' : "process.exit(0)"});
      });
    `);
    assert.equal(host.code, killsHost ? killedBy("SIGKILL").code : 0);
    const leader = await announcedPid(host, "leader");
    const helper = await announcedPid(host, "helper");
    await waitUntil(() => !isAlive(leader), "the command to be stopped");
    await waitUntil(() => !isAlive(helper), "its helper to be stopped");
  });
}

test("the watchdog ends with Node", readsPs, async () => {
  const { code, lines } = await runHost(`
    import { spawnSync } from "node:child_process";
    const handle = run({ command: process.execPath, args: ["-e", ""], cwd: ${JSON.stringify(folder)} });
    await new Promise((resolve) => handle.onExit(resolve));
    const { stdout } = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "command="], { encoding: "utf8" });
    const watchdog = stdout.split("\\n").find((line) =>
      line.includes("watchdog-process") && line.trim().split(/\\s+/)[1] === String(process.pid));
    console.log("watchdog", Number.parseInt(watchdog ?? "", 10));
  `);
  assert.equal(code, 0);
  const watchdog = await announcedPid({ lines }, "watchdog");
  await waitUntil(() => !isAlive(watchdog), "the watchdog to end");
});

test("a handler that throws is reported as uncaught and does not block the others", async () => {
  const { code, lines } = await runHost(`
    process.on("uncaughtException", (error) => console.log("uncaught", error.message));
    const handle = run({
      command: process.execPath,
      args: ["-e", "console.log(1); console.log(2)"],
      cwd: ${JSON.stringify(folder)},
    });
    handle.onLine((line) => {
      console.log("line", line);
      throw new Error("from line " + line);
    });
    handle.onExit(() => {
      throw new Error("from exit");
    });
    handle.onExit(() => console.log("exit"));
    await new Promise((resolve) => handle.onExit(resolve));
    await handle.stop();
    console.log("done");
  `);
  assert.equal(code, 0);
  assert.deepEqual([...lines].sort(), [
    "done",
    "exit",
    "line 1",
    "line 2",
    "uncaught from exit",
    "uncaught from line 1",
    "uncaught from line 2",
  ]);
});

type ObservedWatchdog = Watchdog & { leaderPids: number[]; processes: ChildProcess[] };

function observedWatchdog(startProcess: (startCount: number) => ChildProcess, restarts?: RestartPolicy): ObservedWatchdog {
  const leaderPids: number[] = [];
  const processes: ChildProcess[] = [];
  const watchdog = createWatchdog(() => {
    const started = startProcess(processes.length + 1);
    processes.push(started);
    if (started.pid !== undefined) startedPids.push(started.pid);
    return started;
  }, restarts);
  return {
    leaderPids,
    processes,
    unwatch: watchdog.unwatch,
    leaderExited: watchdog.leaderExited,
    watch(leaderPid) {
      leaderPids.push(leaderPid);
      startedPids.push(leaderPid);
      return watchdog.watch(leaderPid);
    },
  };
}

function spawnStandIn(script: string, stdin: "pipe" | "ignore" = "pipe"): ChildProcess {
  return spawn(process.execPath, ["-e", `${selfDestruct}\n${script}`], { stdio: [stdin, "ignore", "inherit"] });
}

function closesInputAnd(announceFile: string): string {
  return `require("node:fs").closeSync(0); require("node:fs").writeFileSync(${JSON.stringify(announceFile)}, "closed");`;
}

function blockUntil(condition: () => boolean, description: string): void {
  const deadline = Date.now() + waitLimitMs;
  while (!condition()) if (Date.now() > deadline) assert.fail(`timed out waiting for ${description}`);
}

function hasEndedUnseen(pid: number): boolean {
  return spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim().startsWith("Z");
}

async function settles(promise: Promise<unknown>, description: string): Promise<void> {
  const limit = new AbortController();
  const timedOut = delay(waitLimitMs, undefined, { signal: limit.signal }).then(() => assert.fail(`${description} did not settle`));
  await Promise.race([promise, timedOut]).finally(() => limit.abort());
}

function watchdogFailure(reason: string): string {
  return `The command was stopped: urakle could not start the watchdog that would end it after a crash (${reason})`;
}

const watchdogFailures: { name: string; testOptions?: object; reason: string; startProcess: () => ChildProcess }[] = [
  {
    name: "throws",
    reason: "ENOMEM",
    startProcess: () => {
      throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" });
    },
  },
  { name: "gives no input pipe", reason: "no input pipe", startProcess: () => spawnStandIn("", "ignore") },
  { name: "fails later", reason: "ENOENT", startProcess: () => spawn(join(folder, "missing-watchdog")) },
  {
    name: "gives a watchdog that has closed its input",
    testOptions: closesInputPipe,
    reason: "EPIPE",
    startProcess: () => {
      const closedFile = join(folder, "input-closed");
      const started = spawnStandIn(closesInputAnd(closedFile));
      blockUntil(() => fileHasText(closedFile), "the watchdog to close its input");
      return started;
    },
  },
];

for (const { name, testOptions = {}, reason, startProcess } of watchdogFailures) {
  test(`the command is stopped and reported once when starting the watchdog ${name}`, testOptions, async () => {
    const watchdog = observedWatchdog(startProcess);
    const { handle, exits, exited } = runScript("", {}, watchdog);
    await settles(exited, "the exit");
    await settles(Promise.all([handle.stop(), stopAll()]), "stopAll");
    const [leader = NaN] = watchdog.leaderPids;
    assert.ok(!isAlive(leader));
    await waitUntil(() => watchdog.processes.every(({ pid }) => !pid || !isAlive(pid)), "the broken watchdog to end");
    assert.equal(exits.length, 1);
    assert.deepEqual(exits[0], {
      ...killedBy("SIGTERM"),
      stoppedByUser: false,
      spawnError: watchdogFailure(reason),
      stderrTail: "",
    });
  });
}

test("a command that ended unseen before the watchdog failed is reported once", readsPs, async () => {
  const watchdog = observedWatchdog(() => {
    blockUntil(() => hasEndedUnseen(watchdog.leaderPids[0] ?? NaN), "the command to end");
    throw new Error("broken");
  });
  const { exits, exited } = runScript("process.exit(0);", {}, watchdog);
  await settles(exited, "the exit");
  await settles(stopAll(), "stopAll");
  assert.equal(exits.length, 1);
  assert.equal(exits[0]?.code, 0);
  assert.equal(exits[0]?.stoppedByUser, false);
  assert.equal(exits[0]?.spawnError, watchdogFailure("broken"));
});

test("a watchdog that fails after the command was seen to exit does not change its report", async () => {
  let failWatchdog = () => {};
  const watchdog: Watchdog = {
    watch: () => new Promise((_resolve, reject) => (failWatchdog = () => reject(new Error("broken")))),
    leaderExited() {},
    unwatch() {},
  };
  const { result: recording, child } = withSpawnedChild(() => runScript("process.exit(0);", {}, watchdog));
  child.once("exit", failWatchdog);
  await settles(recording.exited, "the exit");
  await settles(stopAll(), "stopAll");
  assert.deepEqual(recording.exits, [{ code: 0, signal: null, stoppedByUser: false, spawnError: null, stderrTail: "" }]);
});

test("a stop by the user before the watchdog fails is reported as a stop", async () => {
  const watchdog = observedWatchdog(() => spawn(join(folder, "missing-watchdog")));
  const { handle, exits } = runScript("", {}, watchdog);
  await settles(handle.stop(), "stop");
  assert.equal(exits.length, 1);
  assert.equal(exits[0]?.stoppedByUser, true);
  assert.equal(exits[0]?.spawnError, null);
});

test("a command that cannot be started reports its own error and needs no watchdog", async () => {
  const watchdog = observedWatchdog(() => assert.fail("the watchdog was started"));
  const { exits, exited } = record({ command: join(folder, "missing-binary") }, watchdog);
  await exited;
  await stopAll();
  assert.deepEqual(watchdog.leaderPids, []);
  assert.equal(exits.length, 1);
  assert.match(exits[0]?.spawnError ?? "", /^Command not found/);
});

test("runs started together with a failing watchdog are each stopped and reported once", async () => {
  const watchdog = observedWatchdog(() => spawn(join(folder, "missing-watchdog")));
  const recordings = [runScript("", {}, watchdog), runScript("", {}, watchdog)];
  await settles(Promise.all(recordings.map(({ exited }) => exited)), "both exits");
  await settles(stopAll(), "stopAll");
  assert.equal(watchdog.processes.length, 1);
  assert.deepEqual(watchdog.leaderPids.map(isAlive), [false, false]);
  for (const { exits } of recordings) {
    assert.deepEqual(exits.map(({ spawnError }) => spawnError), [watchdogFailure("ENOENT")]);
  }
});

test("a watchdog that is gone when a new command starts is replaced, and the new one covers both commands", closesInputPipe, async () => {
  const closedFile = join(folder, "input-closed");
  const listFile = join(folder, "watched-pids");
  const readsOneList = `require("node:fs").readSync(0, Buffer.alloc(1000)); ${closesInputAnd(closedFile)}`;
  const savesLists = `process.stdin.pipe(require("node:fs").createWriteStream(${JSON.stringify(listFile)}));`;
  const watchdog = observedWatchdog((startCount) => spawnStandIn(startCount === 1 ? readsOneList : savesLists));

  const covered = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const coveredPid = await announcedPid(covered, "leader");
  await waitUntil(() => fileHasText(closedFile), "the first watchdog to close its input");

  const next = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const nextPid = await announcedPid(next, "leader");
  await waitUntil(() => existsSync(listFile) && readFileSync(listFile, "utf8").endsWith("\n"), "the next watchdog's list");
  assert.deepEqual(JSON.parse(readFileSync(listFile, "utf8")), [running(coveredPid), running(nextPid)]);
  assert.equal(watchdog.processes.length, 2);
  assert.deepEqual([covered, next].map(({ exits }) => exits.length), [0, 0]);

  await settles(stopAll(), "stopAll");
  assert.deepEqual([coveredPid, nextPid].map(isAlive), [false, false]);
  assert.deepEqual([covered, next].map(({ exits }) => exits.map(({ stoppedByUser }) => stoppedByUser)), [[true], [true]]);
});

test("a command is stopped and reported once when the watchdog that replaces a lost one also fails", closesInputPipe, async () => {
  const closedFile = join(folder, "input-closed");
  const readsOneList = `require("node:fs").readSync(0, Buffer.alloc(1000)); ${closesInputAnd(closedFile)}`;
  const watchdog = observedWatchdog((startCount) =>
    startCount === 1 ? spawnStandIn(readsOneList) : spawn(join(folder, "missing-watchdog")),
  );
  const covered = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const coveredPid = await announcedPid(covered, "leader");
  await waitUntil(() => fileHasText(closedFile), "the first watchdog to close its input");

  const refused = runScript("", {}, watchdog);
  await settles(refused.exited, "the exit of the new command");
  assert.deepEqual(refused.exits.map(({ spawnError }) => spawnError), [watchdogFailure("ENOENT")]);
  assert.ok(isAlive(coveredPid));
  assert.equal(covered.exits.length, 0);
  await settles(stopAll(), "stopAll");
  assert.equal(isAlive(coveredPid), false);
});

test("an error from the command's process after its start stops it and is reported once", async () => {
  const { result: recording, child } = withSpawnedChild(() => runScript(""));
  child.emit("error", Object.assign(new Error("broken"), { code: "EIO" }));
  await settles(recording.exited, "the exit");
  await settles(stopAll(), "stopAll");
  assert.ok(child.pid && !isAlive(child.pid));
  assert.equal(recording.exits.length, 1);
  assert.equal(recording.exits[0]?.spawnError, `Could not start the command (EIO): ${process.execPath}`);
});

function withSpawnedChild<T>(action: () => T): { result: T; child: ChildProcess } {
  const spawned: ChildProcess[] = [];
  const collect = (message: unknown) => void spawned.push((message as { process: ChildProcess }).process);
  subscribe("child_process", collect);
  try {
    const result = action();
    const [child] = spawned;
    assert.ok(child);
    return { result, child };
  } finally {
    unsubscribe("child_process", collect);
  }
}

type DeniableRun = Recording & { pid: number; allowSignals(): void; unwatched: number[] };

async function runWithDeniedSignals(script: string): Promise<DeniableRun> {
  let denied = true;
  const unwatched: number[] = [];
  const watchdog: Watchdog = {
    watch: async () => {},
    leaderExited() {},
    unwatch: (leaderPid) => void unwatched.push(leaderPid),
  };
  const createTree: typeof createProcessTree = (leaderPid, options) =>
    createProcessTree(leaderPid, {
      ...options,
      killTimeoutMs: 100,
      signalGroup(groupId, signal) {
        if (denied && signal !== 0) throw Object.assign(new Error("denied"), { code: "EPERM" });
        process.kill(-groupId, signal);
      },
    });
  const args = ["--input-type=module", "-e", `${selfDestruct}\n${script}`];
  const options = { args, stopTimeoutMs: 50, outputDrainMs: 50 };
  const recording = record(options, watchdog, createTree);
  const pid = await announcedPid(recording, "leader");
  return { ...recording, pid, unwatched, allowSignals: () => (denied = false) };
}

function stillRunning(pid: number): string {
  return `Could not stop everything started by ${process.execPath}. Still running: process ${pid}`;
}

test("a stop that could not end the command says so and keeps watching it until a later stop succeeds", usesProcessGroups, async () => {
  const { handle, pid, exits, unwatched, allowSignals } = await runWithDeniedSignals(printsPidWhenReady("leader"));
  assert.equal(await handle.stop(), stillRunning(pid));
  assert.equal(exits.length, 1);
  assert.equal(exits[0]?.stoppedByUser, true);
  assert.equal(exits[0]?.spawnError, stillRunning(pid));
  assert.ok(isAlive(pid));
  assert.ok(handle.survivedStop());
  assert.deepEqual(unwatched, []);

  allowSignals();
  assert.equal(await handle.stop(), null);
  assert.ok(!isAlive(pid));
  assert.ok(!handle.survivedStop());
  assert.deepEqual(unwatched, [pid]);
  assert.equal(exits.length, 1);
});

test("stopAll settles with a message for each command it could not end, and forgets one that ends later", usesProcessGroups, async () => {
  const { handle, pid, unwatched } = await runWithDeniedSignals(printsPidWhenReady("leader"));
  const stoppable = runScript(printsPidWhenReady("leader"));
  const stoppablePid = await announcedPid(stoppable, "leader");
  assert.deepEqual(await stopAll(), [stillRunning(pid)]);
  assert.ok(!isAlive(stoppablePid));
  assert.ok(isAlive(pid));

  process.kill(pid, "SIGKILL");
  await waitUntil(() => unwatched.includes(pid), "the runner to notice the end");
  assert.ok(!handle.survivedStop());
  assert.deepEqual(await stopAll(), []);
});

test("a command that ended by itself has not survived a stop, even if it left a helper", stopsHelperLeftBehind, async () => {
  const recording = runScript(
    startsHelper(printsPidWhenReady("helper"), { stdio: "inherit" }) +
      `process.stdin.resume(); process.stdin.on("end", () => process.exit(0));`,
    { outputDrainMs: 50, pipeStdin: true },
  );
  const helper = await announcedPid(recording, "helper");
  recording.handle.endInput();
  await recording.exited;
  assert.ok(isAlive(helper));
  assert.ok(!recording.handle.survivedStop());
  assert.deepEqual(await stopAll(), []);
  assert.ok(!isAlive(helper));
});

test("a command that could not be stopped does not keep Node alive", usesProcessGroups, async () => {
  const treeUrl = new URL("./process-tree.ts", import.meta.url).href;
  const { code, lines } = await runHost(`
    import { createProcessTree } from ${JSON.stringify(treeUrl)};
    const signalGroup = (groupId, signal) => {
      if (signal !== 0) throw Object.assign(new Error("denied"), { code: "EPERM" });
      process.kill(-groupId, signal);
    };
    const handle = run(
      {
        command: process.execPath,
        args: ["-e", ${JSON.stringify(selfDestruct + printsPidWhenReady("leader"))}],
        cwd: ${JSON.stringify(folder)},
        stopTimeoutMs: 50,
        outputDrainMs: 50,
      },
      undefined,
      (pid, options) => createProcessTree(pid, { ...options, killTimeoutMs: 100, signalGroup }),
    );
    handle.onLine(async (line) => {
      console.log(line);
      console.log("problems", (await stopAll()).length);
    });
  `);
  assert.equal(code, 0);
  assert.equal(lines.at(-1), "problems 1");
  const leader = await announcedPid({ lines }, "leader");
  await waitUntil(() => !isAlive(leader), "the watchdog to stop the command after Node ended");
});

function running(pid: number): { pid: number; leaderExited: boolean } {
  return { pid, leaderExited: false };
}

function exitedLeader(pid: number): { pid: number; leaderExited: boolean } {
  return { pid, leaderExited: true };
}

function savesListsTo(listFile: string): string {
  return `process.stdin.pipe(require("node:fs").createWriteStream(${JSON.stringify(listFile)}));`;
}

function listFileOf(startCount: number): string {
  return join(folder, `lists-${startCount}`);
}

function lastList(listFile: string): unknown {
  const lines = existsSync(listFile) ? readFileSync(listFile, "utf8").split("\n").slice(0, -1) : [];
  const last = lines.at(-1);
  return last === undefined ? undefined : JSON.parse(last);
}

async function listReaches(startCount: number, expected: unknown): Promise<void> {
  const description = `watchdog ${startCount} to receive ${JSON.stringify(expected)}`;
  await waitUntil(() => JSON.stringify(lastList(listFileOf(startCount))) === JSON.stringify(expected), description);
}

function restartsAfter(delaysMs: number[], reports: string[], stableAfterMs = neverReachedMs): RestartPolicy {
  return { delaysMs, stableAfterMs, report: (message) => void reports.push(message) };
}

async function killAndSeeExit(watchdogProcess: ChildProcess | undefined): Promise<void> {
  assert.ok(watchdogProcess);
  watchdogProcess.kill("SIGKILL");
  await waitUntil(() => watchdogProcess.signalCode !== null, "the watchdog's exit to be seen");
}

test("a watchdog that stops unexpectedly is replaced after a wait, and the replacement gets only the leaders still watched", stopsHelperLeftBehind, async () => {
  const reports: string[] = [];
  const watchdog = observedWatchdog((count) => spawnStandIn(savesListsTo(listFileOf(count))), restartsAfter([750, 750], reports));
  const removed = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const kept = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const announcesThenTellsLeader = `process.stdout.write("helper " + process.pid + "\\n", () => process.send("announced"));`;
  const endedEarly = runScript(
    startsHelper(announcesThenTellsLeader, { stdio: ["inherit", "inherit", "inherit", "ipc"] }) +
      `helper.once("message", () => process.stdout.write("leader " + process.pid + "\\n", () => process.exit(0)));`,
    { outputDrainMs: 50 },
    watchdog,
  );
  const removedPid = await announcedPid(removed, "leader");
  const keptPid = await announcedPid(kept, "leader");
  const endedEarlyPid = await announcedPid(endedEarly, "leader");
  const helper = await announcedPid(endedEarly, "helper");
  await endedEarly.exited;
  await listReaches(1, [running(removedPid), running(keptPid), running(endedEarlyPid)]);

  await killAndSeeExit(watchdog.processes[0]);
  await removed.handle.stop();
  assert.equal(watchdog.processes.length, 1, "the replacement did not wait");
  await listReaches(2, [running(keptPid), exitedLeader(endedEarlyPid)]);
  assert.equal(watchdog.processes.length, 2);
  assert.deepEqual([keptPid, helper].map(isAlive), [true, true]);
  assert.equal(kept.exits.length, 0);
  assert.deepEqual(reports, []);
});

test("a watchdog that keeps crashing, also while booting, is restarted with growing waits and reported once, and so is its recovery", async () => {
  const reports: string[] = [];
  const startedAt: number[] = [];
  const crashesBeforeReading = "setTimeout(() => process.exit(1), 100);";
  const watchdog = observedWatchdog(
    (count) => {
      startedAt.push(performance.now());
      if (count === 1) return spawnStandIn(crashesBeforeReading);
      if (count <= 5) return spawnStandIn("process.exit(1);");
      return spawnStandIn(savesListsTo(listFileOf(count)));
    },
    restartsAfter([50, 100, 150], reports, 300),
  );
  const recording = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const pid = await announcedPid(recording, "leader");
  await waitUntil(() => reports.length === 2, "the recovery to be reported");

  assert.equal(watchdog.processes.length, 6);
  assert.ok([failingMessage("exit code 1"), failingMessage("EPIPE")].includes(reports[0] ?? ""), reports[0]);
  assert.equal(reports[1], recoveredMessage);
  const waits = startedAt.slice(1).map((time, index) => time - (startedAt[index] ?? 0));
  [50, 100, 150, 150, 150].forEach((delayMs, index) => assert.ok((waits[index] ?? 0) >= delayMs - 1, `wait ${index + 1}`));
  await listReaches(6, [running(pid)]);
  assert.ok(isAlive(pid));
  assert.equal(recording.exits.length, 0);
});

test("restarts stop once nothing is watched any more", async () => {
  const reports: string[] = [];
  const watchdog = observedWatchdog(
    (count) => spawnStandIn(count === 1 ? savesListsTo(listFileOf(count)) : "process.exit(1);"),
    restartsAfter([20], reports),
  );
  const recording = runScript(printsPidWhenReady("leader"), {}, watchdog);
  await announcedPid(recording, "leader");
  await killAndSeeExit(watchdog.processes[0]);
  await waitUntil(() => watchdog.processes.length >= 3, "restarts");
  await recording.handle.stop();
  const startsBeforeStop = watchdog.processes.length;
  await delay(200);
  assert.equal(watchdog.processes.length, startsBeforeStop);
});

test("a watchdog that stops while nothing is watched is not replaced or reported, and the next command starts a fresh one", async () => {
  const reports: string[] = [];
  const watchdog = observedWatchdog((count) => spawnStandIn(savesListsTo(listFileOf(count))), restartsAfter([20, 20], reports));
  const finished = runScript("process.exit(0);", {}, watchdog);
  await finished.exited;
  await listReaches(1, []);
  await killAndSeeExit(watchdog.processes[0]);
  await delay(100);
  assert.equal(watchdog.processes.length, 1);

  const next = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const nextPid = await announcedPid(next, "leader");
  await listReaches(2, [running(nextPid)]);
  assert.equal(watchdog.processes.length, 2);
  assert.deepEqual(reports, []);
});

test("a new command during the wait starts the replacement at once, and no second one follows", async () => {
  const reports: string[] = [];
  const watchdog = observedWatchdog((count) => spawnStandIn(savesListsTo(listFileOf(count))), restartsAfter([200, 200], reports));
  const covered = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const coveredPid = await announcedPid(covered, "leader");
  await listReaches(1, [running(coveredPid)]);
  await killAndSeeExit(watchdog.processes[0]);

  const next = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const nextPid = await announcedPid(next, "leader");
  await listReaches(2, [running(coveredPid), running(nextPid)]);
  await delay(300);
  assert.equal(watchdog.processes.length, 2);
  assert.deepEqual([covered, next].map(({ exits }) => exits.length), [0, 0]);
  assert.deepEqual(reports, []);
});

test("a new command during the wait that gets no watchdog is stopped and reported once, and restarts go on for the others", async () => {
  const reports: string[] = [];
  const watchdog = observedWatchdog(
    (count) => (count === 2 ? spawn(join(folder, "missing-watchdog")) : spawnStandIn(savesListsTo(listFileOf(count)))),
    restartsAfter([200, 50, 50], reports),
  );
  const covered = runScript(printsPidWhenReady("leader"), {}, watchdog);
  const coveredPid = await announcedPid(covered, "leader");
  await killAndSeeExit(watchdog.processes[0]);

  const refused = runScript("", {}, watchdog);
  await settles(refused.exited, "the exit of the new command");
  await listReaches(3, [running(coveredPid)]);
  assert.deepEqual(refused.exits.map(({ spawnError }) => spawnError), [watchdogFailure("ENOENT")]);
  assert.ok(isAlive(coveredPid));
  assert.equal(covered.exits.length, 0);
  assert.equal(watchdog.processes.length, 3);
  assert.deepEqual(reports, []);
});

test("a pending restart does not keep Node alive", async () => {
  const watchdogUrl = new URL("./watchdog.ts", import.meta.url).href;
  const leaderScript = `${startsHelper(printsPidWhenReady("helper"))}
    helper.once("spawn", () => setTimeout(() => process.exit(0), 100));`;
  const { code, lines } = await runHost(`
    import { spawn } from "node:child_process";
    import { createWatchdog } from ${JSON.stringify(watchdogUrl)};
    let standIn;
    const startStandIn = () =>
      (standIn = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] }));
    const restarts = { delaysMs: [${neverReachedMs}], stableAfterMs: ${neverReachedMs}, report: console.log };
    const handle = run(
      {
        command: process.execPath,
        args: ["--input-type=module", "-e", ${JSON.stringify(selfDestruct + leaderScript)}],
        cwd: ${JSON.stringify(folder)},
        outputDrainMs: 50,
      },
      createWatchdog(startStandIn, restarts),
    );
    handle.onLine((line) => console.log(line));
    handle.onExit(() => {
      standIn.ref();
      standIn.once("exit", () => console.log("watchdog lost"));
      standIn.kill("SIGKILL");
    });
  `);
  await announcedPid({ lines }, "helper");
  assert.equal(code, 0);
  assert.equal(lines.at(-1), "watchdog lost");
});

test("a real watchdog that is killed is replaced, and the replacement stops the command when Node is force-killed", readsPs, async () => {
  const script = `${selfDestruct}
    ${startsHelper(printsPidWhenReady("helper"), detached)}
    ${printsPidWhenReady("leader")}`;
  const host = await runHost(`
    import { spawnSync } from "node:child_process";
    const watchdogs = () =>
      spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "command="], { encoding: "utf8" })
        .stdout.split("\\n")
        .filter((line) => line.includes("watchdog-process") && line.trim().split(/\\s+/)[1] === String(process.pid))
        .map((line) => Number.parseInt(line, 10));
    const handle = run({
      command: process.execPath,
      args: ["--input-type=module", "-e", ${JSON.stringify(script)}],
      cwd: ${JSON.stringify(folder)},
    });
    const lines = [];
    handle.onLine(async (line) => {
      if (lines.push(line) < 2) return;
      const [first] = watchdogs();
      process.kill(first, "SIGKILL");
      while (!watchdogs().some((pid) => pid !== first)) await new Promise((resolve) => setTimeout(resolve, 20));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const leader = Number(lines.find((text) => text.startsWith("leader ")).slice("leader ".length));
      lines.push("leader alive " + process.kill(leader, 0));
      process.stdout.write(lines.join("\\n") + "\\n", () => process.kill(process.pid, "SIGKILL"));
    });
  `);
  assert.equal(host.code, null);
  assert.ok(host.lines.includes("leader alive true"), host.lines.join("\n"));
  const leader = await announcedPid(host, "leader");
  const helper = await announcedPid(host, "helper");
  await waitUntil(() => !isAlive(leader) && !isAlive(helper), "the replacement watchdog to stop the command and its helper");
});

test("a watchdog told that a leader has exited leaves a new process with that id alone", async () => {
  const leaderScript = `${selfDestruct} setInterval(() => {}, 1000);`;
  const spawnLeader = () => spawn(process.execPath, ["-e", leaderScript], { stdio: "ignore", detached: true });
  const [reused, leader] = [spawnLeader(), spawnLeader()];
  const pids = [reused.pid ?? NaN, leader.pid ?? NaN];
  startedPids.push(...pids);
  const entry = fileURLToPath(new URL("./watchdog-process.ts", import.meta.url));
  const watchdogProcess = spawn(process.execPath, [entry], { stdio: ["pipe", "ignore", "inherit"] });
  if (watchdogProcess.pid !== undefined) startedPids.push(watchdogProcess.pid);
  const ended = new Promise((resolve) => watchdogProcess.once("exit", resolve));
  watchdogProcess.stdin?.end(`${JSON.stringify([exitedLeader(pids[0] ?? NaN), running(pids[1] ?? NaN)])}\n`);
  await settles(ended, "the watchdog");
  await waitUntil(() => !isAlive(pids[1] ?? NaN), "the watched leader to be stopped");
  assert.ok(isAlive(pids[0] ?? NaN));
});
