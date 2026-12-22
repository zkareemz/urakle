import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test, type TestContext } from "node:test";
import { inspect } from "node:util";
import { ConfigError, loadConfig, userProfiles, type System } from "./index.ts";

let folder: string;
let system: System;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-config-"));
  system = { platform: process.platform, env: { URAKLE_HOME: folder }, homeFolder: join(folder, "home") };
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function linkFile(t: TestContext, target: string, path: string): boolean {
  try {
    symlinkSync(target, path, "file");
    return true;
  } catch (error) {
    const refused = error instanceof Error && "code" in error && error.code === "EPERM";
    if (process.platform !== "win32" || !refused) throw error;
    t.skip("this Windows account may not create file links");
    return false;
  }
}

function linkFolder(target: string, path: string): void {
  symlinkSync(target, path, "junction");
}

function systemAt(appDataFolder: string): System {
  return { ...system, env: { URAKLE_HOME: appDataFolder } };
}

function brokenLinkError(configPath: string, link: string): { name: string; message: string } {
  return {
    name: "ConfigError",
    message: `Could not read config ${configPath}: the target of the link ${link} is missing. Restore the target or fix the link.`,
  };
}

test("a missing config file gives an empty config and creates nothing", () => {
  assert.deepEqual(loadConfig(system), { profiles: [] });
  assert.deepEqual(userProfiles(system), []);
  assert.deepEqual(readdirSync(folder), []);
});

test("a missing app-data folder gives an empty config", () => {
  const env = { URAKLE_HOME: join(folder, "missing") };
  assert.deepEqual(loadConfig({ ...system, env }), { profiles: [] });
});

test("loads config.json from the app-data folder", () => {
  const profile = { id: "work", label: "Work", agent: "some-agent", env: { DIR: "~/work" } };
  writeFileSync(join(folder, "config.json"), JSON.stringify({ profiles: [profile], port: 4000 }));
  const profiles = [{ ...profile, env: { DIR: join(folder, "home", "work") } }];
  assert.deepEqual(loadConfig(system), { profiles, port: 4000 });
  assert.deepEqual(userProfiles(system), profiles);
});

test("an invalid config names the file and the field", () => {
  const configPath = join(folder, "config.json");
  writeFileSync(configPath, JSON.stringify({ port: "x" }));
  const expected = {
    name: "ConfigError",
    message: `Invalid config in ${configPath}: port must be a whole number from 1 to 65535`,
  };
  assert.throws(() => loadConfig(system), expected);
  assert.throws(() => userProfiles(system), expected);
});

test("a config that exists but cannot be read is an error", () => {
  const configPath = join(folder, "config.json");
  mkdirSync(configPath);
  assert.throws(
    () => loadConfig(system),
    (error) => error instanceof ConfigError && error.message.startsWith(`Could not read config ${configPath}: `),
  );
});

test("a UTF-16 config without a byte order mark is reported as not valid JSON and hides its contents", () => {
  const configPath = join(folder, "config.json");
  const littleEndian = Buffer.from('{"profiles":[{"env":{"KEY":"secret-value"}}]}', "utf16le");
  for (const contents of [littleEndian, Buffer.from(littleEndian).swap16()]) {
    writeFileSync(configPath, contents);
    assert.throws(
      () => loadConfig(system),
      (error) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /^Invalid config in .*: the file is not valid JSON/);
        assert.doesNotMatch(inspect(error), /secret/);
        return true;
      },
    );
  }
});

test("a config that is not valid UTF-8 is an error that hides its contents", () => {
  const configPath = join(folder, "config.json");
  const invalidContents = [
    ...[[0xff], [0xe9], [0xe2, 0x82], [0xc0, 0xaf], [0xed, 0xa0, 0x80]].map((bytes) =>
      Buffer.concat([
        Buffer.from('{"profiles":[{"id":"work","label":"Work","agent":"some-agent","env":{"KEY":"secret-value'),
        Buffer.from(bytes),
        Buffer.from('"}}]}'),
      ]),
    ),
    Buffer.from('\uFEFF{"port":4000}', "utf16le"),
  ];
  for (const contents of invalidContents) {
    writeFileSync(configPath, contents);
    assert.throws(
      () => loadConfig(system),
      (error) => {
        assert.ok(error instanceof ConfigError);
        assert.equal(
          error.message,
          `Invalid config in ${configPath}: the file is not valid UTF-8. Save it as UTF-8 and try again.`,
        );
        assert.doesNotMatch(inspect(error), /secret/);
        return true;
      },
    );
  }
});

test("a config file may contain emoji and the replacement character", () => {
  const profile = { id: "work 😀", label: "\ufffd", agent: "some-agent" };
  writeFileSync(join(folder, "config.json"), JSON.stringify({ profiles: [profile] }));
  assert.deepEqual(userProfiles(system), [profile]);
});

test("a config file may start with one byte order mark, not two", () => {
  const configPath = join(folder, "config.json");
  writeFileSync(configPath, '\uFEFF{"port":4000}');
  assert.deepEqual(loadConfig(system), { profiles: [], port: 4000 });
  writeFileSync(configPath, '\uFEFF\uFEFF{"port":4000}');
  assert.throws(
    () => loadConfig(system),
    (error) => error instanceof ConfigError && error.message.includes("the file is not valid JSON"),
  );
});

test("a linked config loads until its target is removed, then it is an error", (t) => {
  const configPath = join(folder, "config.json");
  const target = join(folder, "shared-config.json");
  const profile = { id: "work", label: "Work", agent: "some-agent" };
  writeFileSync(target, JSON.stringify({ profiles: [profile] }));
  if (!linkFile(t, target, configPath)) return;
  assert.deepEqual(userProfiles(system), [profile]);

  rmSync(target);
  assert.throws(() => loadConfig(system), brokenLinkError(configPath, configPath));
  assert.throws(() => userProfiles(system), brokenLinkError(configPath, configPath));
});

test("a chain of links whose last target is missing is an error", (t) => {
  const configPath = join(folder, "config.json");
  const middle = join(folder, "middle.json");
  if (!linkFile(t, join(folder, "missing.json"), middle) || !linkFile(t, middle, configPath)) return;
  assert.throws(() => loadConfig(system), brokenLinkError(configPath, configPath));
});

test("a config link that points to itself is an error", (t) => {
  const configPath = join(folder, "config.json");
  if (!linkFile(t, configPath, configPath)) return;
  assert.throws(
    () => loadConfig(system),
    (error) => error instanceof ConfigError && error.message.startsWith(`Could not read config ${configPath}: `),
  );
});

test("a linked app-data folder or parent folder whose target is missing is an error", () => {
  const link = join(folder, "link");
  linkFolder(join(folder, "missing"), link);
  for (const appDataFolder of [link, join(link, "nested", "urakle")]) {
    const configPath = join(appDataFolder, "config.json");
    assert.throws(() => loadConfig(systemAt(appDataFolder)), brokenLinkError(configPath, link));
  }
});

test("a linked app-data folder without a config file gives an empty config", () => {
  const target = join(folder, "target");
  const link = join(folder, "link");
  mkdirSync(target);
  linkFolder(target, link);
  for (const appDataFolder of [link, join(link, "missing")]) {
    assert.deepEqual(loadConfig(systemAt(appDataFolder)), { profiles: [] });
  }
});
