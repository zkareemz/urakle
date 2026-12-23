import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { createAgyDetector } from "./agy-detector.ts";
import { createClaudeDetector } from "./claude-detector.ts";
import { createCodexDetector } from "./codex-detector.ts";
import { createCliDetector, type DetectOptions } from "./cli-detector.ts";

const agent = { kind: "some-agent", label: "Some Agent", binaryName: "some-cli" };
const notFound = { found: false };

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
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, 0o755);
  return path;
}

function find(pathEntries: string[], options: DetectOptions = {}) {
  const system = { platform: "linux", env: { PATH: pathEntries.join(delimiter) } } as const;
  return createCliDetector(agent, { system, ...options }).findBinary();
}

for (const [kind, createDetector] of [
  ["claude", createClaudeDetector],
  ["codex", createCodexDetector],
  ["agy", createAgyDetector],
] as const) {
  test(`the ${kind} detector finds ${kind} on PATH`, async () => {
    const binaryPath = writeProgram(join(folder, kind));
    const detector = createDetector({ system: { platform: "linux", env: { PATH: folder } } });
    assert.equal(detector.kind, kind);
    assert.deepEqual(await detector.findBinary(), { found: true, binaryPath });
  });
}

test("a binary that is on no PATH folder is not found", async () => {
  assert.deepEqual(await find([folder, join(folder, "missing")]), notFound);
});

test("a missing or empty PATH finds nothing", async () => {
  for (const env of [{}, { PATH: "" }]) {
    assert.deepEqual(await find([], { system: { platform: "linux", env } }), notFound);
  }
});

test("the first PATH folder with the binary wins", async () => {
  const first = makeFolder("first");
  const second = makeFolder("second");
  const firstPath = writeProgram(join(first, "some-cli"));
  const secondPath = writeProgram(join(second, "some-cli"));
  assert.equal((await find([first, second])).binaryPath, firstPath);
  assert.equal((await find([second, first])).binaryPath, secondPath);
});

test("skips folders, files that cannot be run and dangling links with the same name", async () => {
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
  const binaryPath = join(linked, "some-cli");
  symlinkSync(writeProgram(join(folder, "some-cli-3.0.0")), binaryPath);
  assert.deepEqual(await find([linked]), { found: true, binaryPath });
});

test("a PATH folder reached through a link and .. is the one the system uses", { skip: process.platform === "win32" }, async () => {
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

test("ignores empty and relative PATH entries", async (t) => {
  writeProgram(join(folder, "some-cli"));
  const previousFolder = process.cwd();
  t.after(() => process.chdir(previousFolder));
  process.chdir(folder);
  assert.deepEqual(await find(["", ".", relative(tmpdir(), folder)]), notFound);
});

test("Windows PATH search ignores relative and POSIX-only entries", async () => {
  writeProgram(join(folder, "some-cli"));
  assert.deepEqual(await find([], { system: { platform: "win32", env: { PATH: "relative\\folder;/posix/only" } } }), notFound);
});

test("a lookup that is already cancelled is rejected", async () => {
  writeProgram(join(folder, "some-cli"));
  const system = { platform: "linux", env: { PATH: folder } } as const;
  await assert.rejects(createCliDetector(agent, { system }).findBinary(AbortSignal.abort()), { name: "AbortError" });
});
