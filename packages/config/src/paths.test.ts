import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os, { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { paths } from "./index.ts";

const linux = { platform: "linux", homeFolder: "/home/tester" } as const;
const mac = { platform: "darwin", homeFolder: "/Users/tester" } as const;
const windows = { platform: "win32", homeFolder: "C:\\Users\\tester" } as const;

test("macOS uses Application Support and ignores other platforms' variables", () => {
  const env = { XDG_DATA_HOME: "/data", APPDATA: "C:\\Roaming" };
  assert.deepEqual(paths({ ...mac, env }), {
    appDataFolder: "/Users/tester/Library/Application Support/urakle",
    configPath: "/Users/tester/Library/Application Support/urakle/config.json",
    dbPath: "/Users/tester/Library/Application Support/urakle/urakle.sqlite",
    imagesFolder: "/Users/tester/Library/Application Support/urakle/images",
    resultsFolder: "/Users/tester/Library/Application Support/urakle/results",
    addressPath: "/Users/tester/Library/Application Support/urakle/server-address",
  });
});

test("Linux uses XDG_DATA_HOME", () => {
  const { appDataFolder } = paths({ ...linux, env: { XDG_DATA_HOME: "/data" } });
  assert.equal(appDataFolder, "/data/urakle");
});

test("Linux falls back to ~/.local/share when XDG_DATA_HOME is unset, empty or relative", () => {
  for (const env of [{}, { XDG_DATA_HOME: "" }, { XDG_DATA_HOME: "data" }]) {
    assert.equal(paths({ ...linux, env }).appDataFolder, "/home/tester/.local/share/urakle");
  }
});

test("Windows uses APPDATA", () => {
  assert.deepEqual(paths({ ...windows, env: { APPDATA: "D:\\Profile\\Roaming" } }), {
    appDataFolder: "D:\\Profile\\Roaming\\urakle",
    configPath: "D:\\Profile\\Roaming\\urakle\\config.json",
    dbPath: "D:\\Profile\\Roaming\\urakle\\urakle.sqlite",
    imagesFolder: "D:\\Profile\\Roaming\\urakle\\images",
    resultsFolder: "D:\\Profile\\Roaming\\urakle\\results",
    addressPath: "D:\\Profile\\Roaming\\urakle\\server-address",
  });
});

test("Windows falls back to the roaming folder in the home folder when APPDATA is unset", () => {
  const { appDataFolder } = paths({ ...windows, env: {} });
  assert.equal(appDataFolder, "C:\\Users\\tester\\AppData\\Roaming\\urakle");
});

test("URAKLE_HOME replaces the app-data folder on every platform", () => {
  const posixEnv = { URAKLE_HOME: "/custom/place", XDG_DATA_HOME: "/data" };
  assert.equal(paths({ ...mac, env: posixEnv }).appDataFolder, "/custom/place");
  assert.equal(paths({ ...linux, env: posixEnv }).configPath, "/custom/place/config.json");
  const windowsEnv = { URAKLE_HOME: "D:\\custom", APPDATA: "C:\\Roaming" };
  assert.equal(paths({ ...windows, env: windowsEnv }).configPath, "D:\\custom\\config.json");
});

test("outside Windows, .. in URAKLE_HOME and XDG_DATA_HOME is left for the system to follow after links", () => {
  assert.equal(paths({ ...linux, env: { URAKLE_HOME: "/link/../data/" } }).configPath, "/link/../data/config.json");
  assert.equal(paths({ ...linux, env: { XDG_DATA_HOME: "/link/.." } }).dbPath, "/link/../urakle/urakle.sqlite");
  assert.equal(paths({ ...windows, env: { URAKLE_HOME: "D:\\link\\..\\data" } }).configPath, "D:\\data\\config.json");
});

test("a URAKLE_HOME through a link and .. reaches the folder the system reaches", { skip: process.platform === "win32" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-paths-"));
  try {
    mkdirSync(join(folder, "real", "inner"), { recursive: true });
    symlinkSync(join(folder, "real", "inner"), join(folder, "link"));
    writeFileSync(join(folder, "real", "config.json"), "through the link");
    writeFileSync(join(folder, "config.json"), "beside the link");
    const { configPath } = paths({ ...linux, env: { URAKLE_HOME: join(folder, "link") + "/.." } });
    assert.equal(readFileSync(configPath, "utf8"), "through the link");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("an empty URAKLE_HOME counts as unset", () => {
  const { appDataFolder } = paths({ ...linux, env: { URAKLE_HOME: "" } });
  assert.equal(appDataFolder, "/home/tester/.local/share/urakle");
});

test("a relative URAKLE_HOME becomes absolute", { skip: process.platform === "win32" }, () => {
  const { configPath } = paths({ ...linux, env: { URAKLE_HOME: ".urakle" } });
  assert.equal(configPath, join(resolve(".urakle"), "config.json"));
});

test("a missing, empty or relative home folder is an error when the default location needs it", () => {
  const expected = {
    name: "ConfigError",
    message:
      "Cannot locate the app-data folder: the home folder (HOME) is missing or not an absolute path. Fix it or set URAKLE_HOME.",
  };
  for (const homeFolder of [undefined, "", "home/tester"]) {
    assert.throws(() => paths({ platform: "darwin", env: {}, homeFolder }), expected);
    assert.throws(() => paths({ platform: "linux", env: {}, homeFolder }), expected);
    assert.throws(() => paths({ platform: "win32", env: {}, homeFolder }), /\(USERPROFILE\).*URAKLE_HOME/);
  }
});

test("the home folder is not needed when another variable gives the location", () => {
  const homeFolder = undefined;
  assert.equal(paths({ platform: "darwin", env: { URAKLE_HOME: "/custom" }, homeFolder }).appDataFolder, "/custom");
  assert.equal(paths({ platform: "linux", env: { XDG_DATA_HOME: "/data" }, homeFolder }).appDataFolder, "/data/urakle");
  assert.equal(
    paths({ platform: "win32", env: { APPDATA: "D:\\Roaming" }, homeFolder }).appDataFolder,
    "D:\\Roaming\\urakle",
  );
});

test("URAKLE_HOME works when the operating system cannot give a home folder", (t) => {
  const previous = process.env.URAKLE_HOME;
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    if (previous === undefined) delete process.env.URAKLE_HOME;
    else process.env.URAKLE_HOME = previous;
  });
  t.mock.method(os, "homedir", () => {
    throw new Error("no home folder");
  });
  syncBuiltinESMExports();

  process.env.URAKLE_HOME = resolve("custom");
  assert.equal(paths().appDataFolder, resolve("custom"));
});

test("defaults to the current system", () => {
  const system = { platform: process.platform, env: process.env, homeFolder: homedir() };
  assert.deepEqual(paths(), paths(system));
});
