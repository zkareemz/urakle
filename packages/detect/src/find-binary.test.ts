import assert from "node:assert/strict";
import { test } from "node:test";
import { findOnPath } from "./find-binary.ts";
import { quoteCmdArg, resolveSpawnTarget } from "./windows-command.ts";

test("POSIX PATH search adds the name to each absolute folder and changes nothing else", async () => {
  const checked: string[] = [];
  const system = { platform: "linux" as const, env: { PATH: "/:/bin:/opt/tools/:/opt/link/..::.:relative/bin" } };
  const found = await findOnPath("claude", system, async (candidate) => {
    checked.push(candidate);
    return false;
  });
  assert.equal(found, undefined);
  assert.deepEqual(checked, ["/claude", "/bin/claude", "/opt/tools/claude", "/opt/link/../claude"]);
});

for (const platform of ["linux", "win32"] as const) {
  test(`a cancelled ${platform} PATH search checks no further candidate and does not report a missing program`, async () => {
    const cancellation = new AbortController();
    const checked: string[] = [];
    const system = { platform, env: { PATH: platform === "win32" ? "C:\\one;C:\\two" : "/one:/two", PATHEXT: ".EXE" } };
    const search = findOnPath(
      "claude",
      system,
      async (candidate) => {
        checked.push(candidate);
        cancellation.abort();
        return false;
      },
      cancellation.signal,
    );
    await assert.rejects(search, { name: "AbortError" });
    assert.deepEqual(checked, [platform === "win32" ? "C:\\one\\claude.exe" : "/one/claude"]);
  });
}

test("Windows PATH search removes parent segments, as Windows itself does", async () => {
  const system = { platform: "win32" as const, env: { PATH: "C:\\Tools\\link\\.." } };
  const found = await findOnPath("claude", system, async (candidate) => candidate.endsWith(".exe"));
  assert.equal(found, "C:\\Tools\\claude.exe");
});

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
