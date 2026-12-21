import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { run, stopAll, type RunExit, type RunHandle, type RunOptions } from "./index.ts";

const waitLimitMs = 15_000;
const neverReachedMs = 60_000;
const selfDestruct = `setTimeout(() => process.exit(99), 30_000);`;
const ignoreSigterm = `process.on("SIGTERM", () => {});`;

let folder: string;
let startedPids: number[];

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-runner-")));
  startedPids = [];
});

afterEach(async () => {
  for (const pid of startedPids) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await stopAll();
  rmSync(folder, { recursive: true, force: true });
});

type Recording = {
  handle: RunHandle;
  lines: string[];
  stderr: string[];
  exits: RunExit[];
  exited: Promise<RunExit>;
};

function record(options: Partial<RunOptions>): Recording {
  const handle = run({ command: process.execPath, args: [], cwd: folder, stopTimeoutMs: 200, ...options });
  const lines: string[] = [];
  const stderr: string[] = [];
  const exits: RunExit[] = [];
  handle.onLine((line) => {
    assert.equal(exits.length, 0, "a line arrived after the exit");
    lines.push(line);
  });
  handle.onStderr((text) => stderr.push(text));
  const exited = new Promise<RunExit>((resolve) => {
    handle.onExit((exit) => {
      exits.push(exit);
      resolve(exit);
    });
  });
  return { handle, lines, stderr, exits, exited };
}

function runScript(script: string, options: Partial<RunOptions> = {}): Recording {
  return record({ args: ["--input-type=module", "-e", `${selfDestruct}\n${script}`], ...options });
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

test("streams stderr and reports its last bytes with a failing exit code", async () => {
  const { stderr, exited } = runScript(
    `process.stderr.write("x".repeat(100_000) + "the end é", () => process.exit(3));`,
    { stderrTailBytes: Buffer.byteLength("the end é") },
  );
  const exit = await exited;
  assert.equal(exit.code, 3);
  assert.equal(exit.stderrTail, "the end é");
  assert.equal(stderr.join(""), "x".repeat(100_000) + "the end é");
});

test("reports the signal of a command that was not stopped by the user", async () => {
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
const spawnFailures: { name: string; options: () => Partial<RunOptions>; message: RegExp }[] = [
  {
    name: "a missing binary",
    options: () => ({ command: join(folder, "missing-binary"), args: [secret] }),
    message: /^Command not found: .*missing-binary$/,
  },
  {
    name: "a file that is not executable",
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

for (const { name, options, message } of spawnFailures) {
  test(`${name} is reported once through onExit`, async () => {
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
  assert.equal(recording.exits[0]?.signal, "SIGTERM");
  assert.equal(recording.exits[0]?.stoppedByUser, true);
});

test("stop kills a command that ignores SIGTERM", async () => {
  const recording = runScript(ignoreSigterm + printsPidWhenReady("leader"));
  await announcedPid(recording, "leader");
  await recording.handle.stop();
  assert.equal(recording.exits[0]?.signal, "SIGKILL");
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
    assert.equal(recording.exits[0]?.signal, "SIGTERM");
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

test("the exit is reported while something the command started keeps stdout open", async () => {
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

test("output written after the command exits still arrives before the exit", async () => {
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
  assert.equal(recording.exits[0]?.signal, "SIGTERM");
});

test("stop kills a helper in a process group of its own when both ignore SIGTERM", async () => {
  const recording = runScript(
    startsHelper(ignoreSigterm + printsPidWhenReady("helper"), detached) + ignoreSigterm + printsPidWhenReady("leader"),
  );
  const leader = await announcedPid(recording, "leader");
  const helper = await announcedPid(recording, "helper");
  await recording.handle.stop();
  assert.deepEqual([leader, helper].map(isAlive), [false, false]);
  assert.equal(recording.exits[0]?.signal, "SIGKILL");
});

test("stop finishes when a helper it cannot trace back to the command keeps stdout open", async () => {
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
  assert.deepEqual(lines, ["exit SIGTERM", "stopped"]);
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
  test(`running commands and their helpers are stopped when Node ${ending}`, async () => {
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
    assert.equal(host.code, killsHost ? null : 0);
    const leader = await announcedPid(host, "leader");
    const helper = await announcedPid(host, "helper");
    await waitUntil(() => !isAlive(leader) && !isAlive(helper), "the command and its helper to be stopped");
  });
}

test("the watchdog ends with Node", async () => {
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
