import assert from "node:assert/strict";
import { test } from "node:test";
import { findOnPath } from "./find-binary.ts";
import { quoteCmdArg, resolveSpawnTarget } from "./windows-command.ts";

test("Windows PATH search honors Path casing, quoted folders and PATHEXT priority", async () => {
  const existing = new Set([
    "C:\\Program Files\\Tools\\claude.cmd",
    "C:\\Program Files\\Tools\\claude.exe",
    "D:\\Other\\claude.bat",
  ]);
  const system = {
    platform: "win32" as const,
    env: {
      Path: 'relative\\bin;"C:\\Program Files\\Tools";D:\\Other',
      Pathext: ".COM;.EXE;.BAT;.CMD",
    },
  };
  const found = await findOnPath("claude", system, async (candidate) => existing.has(candidate));
  assert.equal(found, "C:\\Program Files\\Tools\\claude.exe");
});

test("Windows PATH search falls back to default PATHEXT and checks explicit extensions directly", async () => {
  const existing = new Set(["C:\\Users\\tester\\AppData\\Roaming\\npm\\codex.cmd"]);
  const system = {
    platform: "win32" as const,
    env: { PATH: "C:\\Users\\tester\\AppData\\Roaming\\npm" },
  };
  assert.equal(
    await findOnPath("codex", system, async (candidate) => existing.has(candidate)),
    "C:\\Users\\tester\\AppData\\Roaming\\npm\\codex.cmd",
  );
  assert.equal(
    await findOnPath("codex.cmd", system, async (candidate) => existing.has(candidate)),
    "C:\\Users\\tester\\AppData\\Roaming\\npm\\codex.cmd",
  );
});

test("Windows .cmd commands wrap safely for cmd.exe with verbatim arguments", () => {
  const target = resolveSpawnTarget(
    "C:\\Program Files\\Tools\\agent.cmd",
    ["--prompt", 'say "hi" & echo %PATH%'],
    "win32",
    { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
  );
  assert.equal(target.command, "C:\\Windows\\System32\\cmd.exe");
  assert.equal(target.windowsVerbatimArguments, true);
  assert.deepEqual(target.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.ok(target.args[3]?.includes(quoteCmdArg('say "hi" & echo %PATH%')));
});

test("Windows .exe commands spawn directly without cmd.exe", () => {
  const target = resolveSpawnTarget("C:\\Tools\\agy.exe", ["--version"], "win32", {});
  assert.deepEqual(target, {
    command: "C:\\Tools\\agy.exe",
    args: ["--version"],
    windowsVerbatimArguments: false,
  });
});
