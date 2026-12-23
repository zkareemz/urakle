import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { CustomProfileInput, Profile } from "@urakle/protocol";
import { openSqliteStore, type Store } from "@urakle/store";
import { checkCustomProfiles, createCustomProfileEditor } from "./custom-profiles.ts";
import { createProfiles, type Profiles } from "./profiles.ts";

const binaryPath = process.execPath;
const detected: Profile = { id: "claude", label: "Claude Code", agent: "claude", binaryPath };
process.env.PATH = join(import.meta.dirname, "missing-folder");

let folder: string;
let configFolder: string;
let store: Store;
let changes: string[];

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-custom-")));
  configFolder = join(folder, "account-b");
  mkdirSync(configFolder);
  store = openSqliteStore(join(folder, "urakle.sqlite"));
  changes = [];
});

afterEach(() => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
});

function editorFor(profiles: Profiles) {
  return createCustomProfileEditor({ store, profiles, onChange: (id) => changes.push(id) });
}

test("a saved profile joins the detected ones, uses its config folder and is found again after a restart", async () => {
  const profiles = createProfiles([detected]);
  await editorFor(profiles).save({ label: " Claude B ", agent: "claude", binaryPath, configFolder: `${configFolder}/` });
  const entry = { id: "claude-b", label: "Claude B", agent: "claude", binaryPath, configFolder };
  const profile = { id: "claude-b", label: "Claude B", agent: "claude", binaryPath, env: { CLAUDE_CONFIG_DIR: configFolder } };
  assert.deepEqual(profiles.list(), [detected, profile]);
  assert.deepEqual(profiles.listCustom(), [entry]);
  assert.deepEqual(changes, ["claude-b"]);
  const restarted = createProfiles([detected], await checkCustomProfiles(store.listCustomProfiles()));
  assert.deepEqual(restarted.list(), [detected, profile]);
});

test("ids are readable, unique and never the id of a detected agent", async () => {
  const profiles = createProfiles([{ ...detected, id: "claude-work" }]);
  const editor = editorFor(profiles);
  for (const label of ["Work", "work!", "Claude", "日本", "Claude B"]) await editor.save({ label, agent: "claude", binaryPath });
  await editor.save({ label: "Codex", agent: "codex", binaryPath });
  assert.deepEqual(profiles.listCustom().map(({ id }) => id), [
    "claude-work-2", "claude-work-3", "claude-2", "claude-3", "claude-b", "codex-2",
  ]);
});

test("a change keeps the id, and the agent cannot be changed", async () => {
  const profiles = createProfiles([]);
  const editor = editorFor(profiles);
  await editor.save({ label: "Work", agent: "claude", binaryPath, configFolder });
  await editor.save({ id: "claude-work", label: "Office", agent: "claude", binaryPath, configFolder: "" });
  assert.deepEqual(store.listCustomProfiles(), [{ id: "claude-work", label: "Office", agent: "claude", binaryPath }]);
  assert.deepEqual(profiles.list(), store.listCustomProfiles());
  await assert.rejects(editor.save({ id: "claude-work", label: "Office", agent: "codex", binaryPath }), /cannot be changed/);
  editor.remove("claude-work");
  assert.deepEqual([profiles.list(), store.listCustomProfiles()], [[], []]);
  assert.throws(() => editor.remove("claude-work"), /no longer exists/);
  await assert.rejects(editor.save({ id: "claude-work", label: "Office", agent: "claude", binaryPath }), /no longer exists/);
});

test("a profile that cannot work is refused with the reason and not saved", async () => {
  const editor = editorFor(createProfiles([]));
  const valid = { label: "Mine", agent: "claude", binaryPath };
  const refused: [Partial<CustomProfileInput>, RegExp][] = [
    [{ label: " " }, /1 to 40 characters/],
    [{ label: "x".repeat(41) }, /1 to 40 characters/],
    [{ agent: "unknown" }, /does not support the agent "unknown"/],
    [{ binaryPath: "bin/claude" }, /program path must be an absolute path/],
    [{ binaryPath: join(folder, "missing") }, /"Mine" was not saved: its program is missing or is not an executable file/],
    [{ binaryPath: undefined }, /"Mine" was not saved: Claude Code was not found on PATH/],
    [{ configFolder: "account-b" }, /config folder must be an absolute path/],
    [{ configFolder: join(folder, "missing") }, /config folder was not found/],
    [{ agent: "agy", configFolder }, /cannot use another config folder/],
  ];
  for (const [change, reason] of refused) await assert.rejects(editor.save({ ...valid, ...change }), reason);
  assert.deepEqual([store.listCustomProfiles(), changes], [[], []]);
});

test("two custom profiles of one agent cannot have the same name, but those of different agents can", async () => {
  const editor = editorFor(createProfiles([]));
  await editor.save({ label: "Work", agent: "claude", binaryPath });
  await editor.save({ label: "Home", agent: "claude", binaryPath });
  await editor.save({ label: "Work", agent: "codex", binaryPath });
  await assert.rejects(editor.save({ label: "work", agent: "claude", binaryPath }), /named "work" already exists/);
  await assert.rejects(editor.save({ id: "claude-home", label: "Work", agent: "claude", binaryPath }), /already exists/);
  await editor.save({ id: "claude-work", label: "WORK", agent: "claude", binaryPath });
  assert.deepEqual(store.listCustomProfiles().map(({ label }) => label), ["WORK", "Home", "Work"]);
});

test("changing a profile whose id config.json also has does not offer it a second time", async () => {
  const entry = { id: "claude-work", label: "Work", agent: "claude", binaryPath };
  const fromConfig = { ...detected, id: "claude-work" };
  const profiles = createProfiles([fromConfig], await checkCustomProfiles([entry]));
  await editorFor(profiles).save({ ...entry, label: "Office" });
  assert.deepEqual(profiles.list(), [fromConfig]);
  assert.match(profiles.listCustom()[0]?.problem ?? "", /config.json also has/);
});

test("a saved profile whose program is gone, or whose id config.json also has, is listed with the problem but not offered", async () => {
  const gone = { id: "claude-gone", label: "Gone", agent: "claude", binaryPath: join(folder, "missing") };
  const twice = { id: "claude-work", label: "Twice", agent: "claude", binaryPath };
  const fromConfig = { ...detected, id: "claude-work" };
  const profiles = createProfiles([fromConfig], await checkCustomProfiles([gone, twice]));
  assert.deepEqual(profiles.list(), [fromConfig]);
  assert.deepEqual(profiles.listCustom(), [
    { ...gone, problem: `its program is missing or is not an executable file: ${gone.binaryPath}` },
    { ...twice, problem: 'config.json also has a profile with the id "claude-work"' },
  ]);
});
