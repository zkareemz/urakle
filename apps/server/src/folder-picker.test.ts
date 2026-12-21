import assert from "node:assert/strict";
import { test } from "node:test";
import { pickFolder } from "./folder-picker.ts";

const signal = new AbortController().signal;

test("macOS and Windows pickers preserve spaces and Unicode in the absolute path", async () => {
  const mac = await pickFolder(signal, "darwin", async (command, args) => {
    assert.equal(command, "/usr/bin/osascript");
    assert.match(args.join(" "), /choose folder/);
    return "/work/naïve test/\n";
  });
  assert.equal(mac, "/work/naïve test");
  const windows = await pickFolder(signal, "win32", async (command, args) => {
    assert.equal(command, "powershell.exe");
    assert.match(args.join(" "), /FolderBrowserDialog/);
    return "C:\\work\\naïve test\r\n";
  });
  assert.equal(windows, "C:\\work\\naïve test");
});

test("cancel does not open another dialog or request manual entry", async () => {
  assert.equal(await pickFolder(signal, "darwin", async () => "\n"), undefined);
  assert.equal(await pickFolder(signal, "win32", async () => ""), undefined);
  const attempts: string[] = [];
  const folder = await pickFolder(signal, "linux", async (command) => {
    attempts.push(command);
    throw Object.assign(new Error("cancel"), { code: 1 });
  });
  assert.equal(folder, undefined);
  assert.deepEqual(attempts, ["zenity"]);
});

test("Linux tries a second desktop picker before falling back to manual entry", async () => {
  const folder = await pickFolder(signal, "linux", async (command) => {
    if (command === "zenity") throw new Error("Missing");
    return "/work/example \n";
  });
  assert.equal(folder, "/work/example ");
  await assert.rejects(pickFolder(signal, "linux", async () => {
    throw Object.assign(new Error("headless"), { code: 1, stderr: "cannot open display" });
  }), /unavailable/);
  await assert.rejects(pickFolder(signal, "darwin", async () => "relative"), /unavailable/);
});
