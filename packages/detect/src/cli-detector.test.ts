import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { createCliDetector, type DetectOptions } from "./cli-detector.ts";
import { createOpenCodeDetector } from "./opencode-detector.ts";

const agent = { kind: "some-agent", label: "Some Agent", binaryName: "some-cli" };
const notFound = { found: false };
const { platform } = process;
const onWindows = platform === "win32";
const binaryFile = (name: string) => (onWindows ? `${name}.cmd` : name);

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-detect-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function makeFolder(name: string): string {
  const path = join(folder, name);
  mkdirSync(path);
  return path;
}

function writeProgram(path: string): string {
  writeFileSync(path, onWindows ? "@echo off\r\n" : "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

function find(pathEntries: string[], options: DetectOptions = {}) {
  const system = { platform, env: { PATH: pathEntries.join(delimiter) } };
  return createCliDetector(agent, { system, ...options }).findBinary();
}

for (const [kind, createDetector] of [
  ["claude", createClaudeDetector],
  ["codex", createCodexDetector],
  ["agy", createAgyDetector],
  ["opencode", createOpenCodeDetector],
] as const) {
  test(`the ${kind} detector finds ${kind} on PATH`, async () => {
    const binaryPath = writeProgram(join(folder, binaryFile(kind)));
    const detector = createDetector({ system: { platform, env: { PATH: folder } } });
    assert.equal(detector.kind, kind);
    assert.deepEqual(await detector.findBinary(), { found: true, binaryPath });
  });
}

test("a binary that is on no PATH folder is not found", async () => {
  assert.deepEqual(await find([folder, join(folder, "missing")]), notFound);
});

test("a missing or empty PATH finds nothing", async () => {
  for (const env of [{}, { PATH: "" }]) {
    assert.deepEqual(await find([], { system: { platform, env } }), notFound);
  }
});

test("the first PATH folder with the binary wins", async () => {
  const first = makeFolder("first");
  const second = makeFolder("second");
  const firstPath = writeProgram(join(first, binaryFile("some-cli")));
  const secondPath = writeProgram(join(second, binaryFile("some-cli")));
  assert.equal((await find([first, second])).binaryPath, firstPath);
  assert.equal((await find([second, first])).binaryPath, secondPath);
});

test("skips folders, files that cannot be run and dangling links with the same name", { skip: onWindows && "Windows has no permission to run a file" }, async () => {
  const withFolder = makeFolder("with-folder");
  const withPlainFile = makeFolder("with-plain-file");
  const withDanglingLink = makeFolder("with-dangling-link");
  const working = makeFolder("working");
  mkdirSync(join(withFolder, "some-cli"));
  writeFileSync(join(withPlainFile, "some-cli"), "", { mode: 0o644 });
  symlinkSync(join(folder, "missing"), join(withDanglingLink, "some-cli"));
  const unusable = [withFolder, withPlainFile, withDanglingLink];
  assert.deepEqual(await find(unusable), notFound);

  const binaryPath = writeProgram(join(working, "some-cli"));
  assert.deepEqual(await find([...unusable, working]), { found: true, binaryPath });
});

test("follows a symlink but reports the path found on PATH", async () => {
  const linked = makeFolder("linked");
  const binaryPath = join(linked, binaryFile("some-cli"));
  symlinkSync(writeProgram(join(folder, binaryFile("some-cli-3.0.0"))), binaryPath);
  assert.deepEqual(await find([linked]), { found: true, binaryPath });
});

test("a PATH folder reached through a link and .. is the one the system uses", { skip: onWindows && "Windows resolves .. before it follows links" }, async () => {
  const lexicalParent = makeFolder("lexical");
  const physicalParent = makeFolder("physical");
  const next = makeFolder("next");
  mkdirSync(join(physicalParent, "child"));
  symlinkSync(join(physicalParent, "child"), join(lexicalParent, "link"));
  const throughLink = `${lexicalParent}/link/..`;
  writeProgram(join(lexicalParent, "some-cli"));
  const nextBinary = writeProgram(join(next, "some-cli"));
  assert.deepEqual(await find([throughLink, next]), { found: true, binaryPath: nextBinary });

  writeProgram(join(physicalParent, "some-cli"));
  const binaryPath = `${throughLink}/some-cli`;
  assert.deepEqual(await find([throughLink, next]), { found: true, binaryPath });
});

test("ignores empty and relative PATH entries", async () => {
  writeProgram(join(folder, binaryFile("some-cli")));
  const previousFolder = process.cwd();
  process.chdir(folder);
  try {
    assert.deepEqual(await find(["", ".", relative(tmpdir(), folder)]), notFound);
  } finally {
    process.chdir(previousFolder);
  }
});

test("Windows PATH search ignores relative and POSIX-only entries", async () => {
  writeProgram(join(folder, binaryFile("some-cli")));
  assert.deepEqual(await find([], { system: { platform: "win32", env: { PATH: "relative\\folder;/posix/only" } } }), notFound);
});

test("a lookup that is already cancelled is rejected", async () => {
  writeProgram(join(folder, binaryFile("some-cli")));
  const system = { platform, env: { PATH: folder } };
  await assert.rejects(createCliDetector(agent, { system }).findBinary(AbortSignal.abort()), { name: "AbortError" });
});
