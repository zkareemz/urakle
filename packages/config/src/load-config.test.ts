import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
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
