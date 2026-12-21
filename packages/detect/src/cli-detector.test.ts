import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { createCliDetector, type DetectOptions } from "./cli-detector.ts";

const neverReachedMs = 60_000;
const waitLimitMs = 10_000;
const agent = { kind: "some-agent", label: "Some Agent", binaryName: "some-cli" };
const notFound = { found: false };
const startLeftover = '/bin/sleep 30 &\necho "$$ $!" > "$0.pids"';

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-detect-"));
});

afterEach(() => {
  for (const pid of startedPids()) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  rmSync(folder, { recursive: true, force: true });
});

function makeFolder(name: string): string {
  const path = join(folder, name);
  mkdirSync(path);
  return path;
}

function writeScript(path: string, body: string): string {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function detect(pathEntries: string[], options: DetectOptions = {}) {
  const system = { platform: "linux", env: { PATH: pathEntries.join(delimiter) } } as const;
  return createCliDetector(agent, { system, versionTimeLimitMs: neverReachedMs, ...options }).detect();
}

async function detectScript(body: string, options?: DetectOptions) {
  const binaryPath = writeScript(join(folder, "some-cli"), body);
  const detection = await detect([folder], options);
  assert.equal(detection.binaryPath, binaryPath);
  return detection;
}

function parsePids(text: string): number[] {
  if (!/^\d+( \d+)*\n$/.test(text)) return [];
  return text
    .trim()
    .split(" ")
    .map(Number)
    .filter((pid) => Number.isSafeInteger(pid) && pid > 1);
}

function startedPids(): number[] {
  const pidsPath = join(folder, "some-cli.pids");
  return existsSync(pidsPath) ? parsePids(readFileSync(pidsPath, "utf8")) : [];
}

function requireStartedPids(): number[] {
  const pids = startedPids();
  assert.equal(pids.length, 2, "the script did not record its pids within the time limit");
  return pids;
}

async function outputOfOwnProcess(program: string, shellSetup = ":"): Promise<unknown> {
  const system = { platform: "linux", env: { PATH: folder } };
  const script = `
    import { closeSync, openSync } from "node:fs";
    import { setTimeout as delay } from "node:timers/promises";
    const { createCliDetector } = await import(${JSON.stringify(import.meta.resolve("./cli-detector.ts"))});
    const detect = (versionTimeLimitMs) =>
      createCliDetector(${JSON.stringify(agent)}, { system: ${JSON.stringify(system)}, versionTimeLimitMs }).detect();
    ${program}
  `;
  const args = ["-c", `${shellSetup} && exec "$0" "$@"`, process.execPath, "--input-type=module", "-e", script];
  const { stdout } = await promisify(execFile)("/bin/sh", args, { timeout: waitLimitMs });
  return JSON.parse(stdout);
}

async function waitUntilGone(pid: number) {
  const deadline = performance.now() + waitLimitMs;
  while (isAlive(pid)) {
    assert.ok(performance.now() < deadline, `process ${pid} is still running`);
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

test("the Claude detector finds claude on PATH and reads its version", async () => {
  const binaryPath = writeScript(join(folder, "claude"), 'echo "2.1.352 (Claude Code)"');
  const system = { platform: "linux", env: { PATH: folder } } as const;
  const detector = createClaudeDetector({ system, versionTimeLimitMs: neverReachedMs });
  assert.equal(detector.kind, "claude");
  assert.deepEqual(await detector.detect(), { found: true, binaryPath, version: "2.1.352" });
});

test("the Codex detector finds codex on PATH and reads its version", async () => {
  const binaryPath = writeScript(join(folder, "codex"), 'echo "codex-cli 0.179.0"');
  const system = { platform: "linux", env: { PATH: folder } } as const;
  const detector = createCodexDetector({ system, versionTimeLimitMs: neverReachedMs });
  assert.equal(detector.kind, "codex");
  assert.deepEqual(await detector.detect(), { found: true, binaryPath, version: "0.179.0" });
});

test("the agy detector finds agy on PATH and reads its version", async () => {
  const binaryPath = writeScript(join(folder, "agy"), "echo 1.6.1");
  const system = { platform: "linux", env: { PATH: folder } } as const;
  const detector = createAgyDetector({ system, versionTimeLimitMs: neverReachedMs });
  assert.equal(detector.kind, "agy");
  assert.deepEqual(await detector.detect(), { found: true, binaryPath, version: "1.6.1" });
});

test("a binary that is on no PATH folder is not found", async () => {
  assert.deepEqual(await detect([folder, join(folder, "missing")]), notFound);
});

test("a missing or empty PATH finds nothing", async () => {
  for (const env of [{}, { PATH: "" }]) {
    assert.deepEqual(await detect([], { system: { platform: "linux", env } }), notFound);
  }
});

test("the first PATH folder with the binary wins", async () => {
  const first = makeFolder("first");
  const second = makeFolder("second");
  writeScript(join(first, "some-cli"), "echo 1.0.0");
  writeScript(join(second, "some-cli"), "echo 2.0.0");
  assert.equal((await detect([first, second])).version, "1.0.0");
  assert.equal((await detect([second, first])).version, "2.0.0");
});

test("skips folders, files that cannot be run and dangling links with the same name", async () => {
  const withFolder = makeFolder("with-folder");
  const withPlainFile = makeFolder("with-plain-file");
  const withDanglingLink = makeFolder("with-dangling-link");
  const working = makeFolder("working");
  mkdirSync(join(withFolder, "some-cli"));
  writeFileSync(join(withPlainFile, "some-cli"), "echo 1.0.0", { mode: 0o644 });
  symlinkSync(join(folder, "missing"), join(withDanglingLink, "some-cli"));
  const unusable = [withFolder, withPlainFile, withDanglingLink];
  assert.deepEqual(await detect(unusable), notFound);

  const binaryPath = writeScript(join(working, "some-cli"), "echo 2.0.0");
  assert.deepEqual(await detect([...unusable, working]), { found: true, binaryPath, version: "2.0.0" });
});

test("follows a symlink but reports the path found on PATH", async () => {
  const linked = makeFolder("linked");
  const binaryPath = join(linked, "some-cli");
  symlinkSync(writeScript(join(folder, "some-cli-3.0.0"), "echo 3.0.0"), binaryPath);
  assert.deepEqual(await detect([linked]), { found: true, binaryPath, version: "3.0.0" });
});

test("a PATH folder reached through a link and .. is the one the system uses", { skip: process.platform === "win32" }, async () => {
  const lexicalParent = makeFolder("lexical");
  const physicalParent = makeFolder("physical");
  const next = makeFolder("next");
  mkdirSync(join(physicalParent, "child"));
  symlinkSync(join(physicalParent, "child"), join(lexicalParent, "link"));
  const throughLink = `${lexicalParent}/link/..`;
  writeScript(join(lexicalParent, "some-cli"), "echo 1.0.0");
  const nextBinary = writeScript(join(next, "some-cli"), "echo 3.0.0");
  assert.deepEqual(await detect([throughLink, next]), { found: true, binaryPath: nextBinary, version: "3.0.0" });

  writeScript(join(physicalParent, "some-cli"), "echo 2.0.0");
  const binaryPath = `${throughLink}/some-cli`;
  assert.deepEqual(await detect([throughLink, next]), { found: true, binaryPath, version: "2.0.0" });
});

test("ignores empty and relative PATH entries", async (t) => {
  writeScript(join(folder, "some-cli"), "echo 1.0.0");
  const previousFolder = process.cwd();
  t.after(() => process.chdir(previousFolder));
  process.chdir(folder);
  assert.deepEqual(await detect(["", ".", relative(tmpdir(), folder)]), notFound);
});

test("Windows PATH search ignores relative and POSIX-only entries", async () => {
  writeScript(join(folder, "some-cli"), "echo 1.0.0");
  assert.deepEqual(await detect([], { system: { platform: "win32", env: { PATH: "relative\\folder;/posix/only" } } }), notFound);
});

test("takes the version number out of the output", async () => {
  const outputs = [
    ["some-cli 0.179.0", "0.179.0"],
    ["v1.6", "1.6"],
    ["2.0.0-beta.1 (Some Agent)", "2.0.0-beta.1"],
  ];
  for (const [output, version] of outputs) {
    assert.equal((await detectScript(`echo "${output}"`)).version, version);
  }
});

const brokenScripts = {
  "fails": "echo 1.0.0; exit 1",
  "prints no version": "echo hello",
  "prints nothing": "exit 0",
  "prints its version only to stderr": "echo 1.0.0 >&2",
  "kills itself": "echo 1.0.0; kill -9 $$",
};

for (const [problem, body] of Object.entries(brokenScripts)) {
  test(`a binary that ${problem} is found without a version`, async () => {
    assert.equal((await detectScript(body)).version, undefined);
  });
}

test("a binary that cannot be started is found without a version", async () => {
  const binaryPath = join(folder, "some-cli");
  writeFileSync(binaryPath, `#!${join(folder, "missing-interpreter")}\n`);
  chmodSync(binaryPath, 0o755);
  assert.deepEqual(await detect([folder]), { found: true, binaryPath, version: undefined });
});

test("a binary that hangs is killed with everything it started, even when they ignore SIGTERM", async () => {
  const script = `trap "" TERM\n${startLeftover}\nwait`;
  assert.equal((await detectScript(script, { versionTimeLimitMs: 1000 })).version, undefined);
  for (const pid of requireStartedPids()) await waitUntilGone(pid);
});

test("cancelling kills a hanging binary with everything it started", async () => {
  const binaryPath = writeScript(join(folder, "some-cli"), `trap "" TERM\n${startLeftover}\nwait`);
  const system = { platform: "linux", env: { PATH: folder } } as const;
  const cancellation = new AbortController();
  const detection = createCliDetector(agent, { system, versionTimeLimitMs: neverReachedMs }).detect(cancellation.signal);
  while (startedPids().length === 0) await delay(20);
  cancellation.abort();
  assert.deepEqual(await detection, { found: true, binaryPath, version: undefined });
  for (const pid of requireStartedPids()) await waitUntilGone(pid);
});

test("a detection that is already cancelled does not run the binary", async () => {
  const recordPath = join(folder, "record");
  writeScript(join(folder, "some-cli"), `echo ran > "${recordPath}"\necho 1.0.0`);
  const system = { platform: "linux", env: { PATH: folder } } as const;
  await assert.rejects(createCliDetector(agent, { system }).detect(AbortSignal.abort()), { name: "AbortError" });
  assert.ok(!existsSync(recordPath));
});

test("a finished binary keeps its version when a leftover process holds the output open", async () => {
  const script = `${startLeftover}\necho 1.0.0`;
  assert.equal((await detectScript(script, { versionTimeLimitMs: 1000 })).version, "1.0.0");
});

test("a leftover process that holds the output open does not keep Node running", async () => {
  const binaryPath = writeScript(join(folder, "some-cli"), `${startLeftover}\necho 1.0.0`);
  const detection = await outputOfOwnProcess("console.log(JSON.stringify(await detect(1000)));");
  assert.deepEqual(detection, { found: true, binaryPath, version: "1.0.0" });
  assert.ok(requireStartedPids().some(isAlive), "the leftover process ended too early");
});

test("running out of file descriptors gives no version and leaves nothing that can fail later", async () => {
  const binaryPath = writeScript(join(folder, "some-cli"), "echo 1.0.0");
  const program = `
    const detections = [];
    for (const freeDescriptors of [0, 1]) {
      const opened = [];
      try {
        while (true) opened.push(openSync("/dev/null"));
      } catch (error) {
        if (error.code !== "EMFILE") throw error;
      }
      for (const descriptor of opened.splice(0, freeDescriptors)) closeSync(descriptor);
      detections.push(await detect(50));
      await delay(200);
      opened.forEach((descriptor) => closeSync(descriptor));
    }
    detections.push(await detect(${neverReachedMs}));
    console.log(JSON.stringify(detections));
  `;
  const withoutVersion = { found: true, binaryPath };
  assert.deepEqual(await outputOfOwnProcess(program, "ulimit -n 128"), [
    withoutVersion,
    withoutVersion,
    { ...withoutVersion, version: "1.0.0" },
  ]);
});

test("endless output ends at the time limit", async () => {
  const script = "while :; do echo xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx; done";
  assert.equal((await detectScript(script, { versionTimeLimitMs: 300 })).version, undefined);
});

test("runs only --version, with empty stdin, outside the current folder", async () => {
  const recordPath = join(folder, "record");
  await detectScript(`read -r line\necho "$#|$1|$line|$(pwd -P)" > "${recordPath}"`);
  assert.equal(readFileSync(recordPath, "utf8"), "1|--version||/\n");
});
