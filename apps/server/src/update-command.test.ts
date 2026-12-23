import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Tools } from "@urakle/update";
import { runCommand, update } from "./update-command.ts";

const folder = resolve("/prefix/Cellar/urakle/1.2.4/libexec");
const installation = { folder, version: "1.2.4", repository: "someone/urakle" };

let printed: string[];
let previousExitCode: typeof process.exitCode;

beforeEach(() => {
  printed = [];
  previousExitCode = process.exitCode;
  mock.method(console, "log", (text: string) => printed.push(text));
  mock.method(console, "error", (text: string) => printed.push(text));
});

afterEach(() => {
  mock.restoreAll();
  process.exitCode = previousExitCode;
});

function toolsFor(latest: string, installed: string): Tools {
  return {
    fetch: async () => new Response(`url "https://github.com/someone/urakle/releases/download/v${latest}/urakle.tgz"`),
    run: async () => `urakle ${installed}`,
  };
}

test("update says which version it installed", async () => {
  await update(installation, toolsFor("1.3.0", "1.3.1"));
  assert.deepEqual(printed, [
    "Updating urakle 1.2.4 → 1.3.0",
    "Updated to urakle 1.3.1. If urakle is running, stop it and start it again.",
  ]);
  assert.equal(process.exitCode, previousExitCode);
});

test("update does nothing when this is the latest version", async () => {
  await update(installation, { ...toolsFor("1.2.4", ""), run: assert.fail });
  assert.deepEqual(printed, ["urakle 1.2.4 is the latest version."]);
});

test("a failed update is explained and ends with code 1", async () => {
  await update(installation, toolsFor("1.3.0", "1.2.4"));
  assert.match(printed.at(-1) ?? "", /^urakle: Homebrew did not install 1\.3\.0/);
  assert.equal(process.exitCode, 1);
});

test("commands run in the home folder, so files of the current project cannot change them", async () => {
  const print = ["-p", "process.cwd()"];
  assert.equal((await runCommand(process.execPath, print, { readsOutput: true })).trim(), homedir());
  const workingFolder = import.meta.dirname;
  assert.equal((await runCommand(process.execPath, print, { workingFolder, readsOutput: true })).trim(), workingFolder);
});

test("npm runs through its launcher on every system", async () => {
  assert.match(await runCommand("npm", ["--version"], { readsOutput: true }), /^\d+\.\d+\.\d+\s*$/);
});

test("a command that fails or does not exist is an error that names it", async () => {
  await assert.rejects(runCommand(process.execPath, ["-e", "process.exit(3)"]), /failed with code 3/);
  await assert.rejects(runCommand(join(folder, "missing"), []), /Could not run .+missing/);
});
