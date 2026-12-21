import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { openBrowser, openerCommand, type OpenerCommand, type OpenerProcess } from "./open-browser.ts";

const url = "http://127.0.0.1:4321";

class FakeOpener extends EventEmitter implements OpenerProcess {
  unrefed = false;
  unref() {
    this.unrefed = true;
  }
}

function openWith(platform: NodeJS.Platform, launch?: (opener: OpenerCommand) => OpenerProcess) {
  const warnings: string[] = [];
  const launched: OpenerCommand[] = [];
  const child = new FakeOpener();
  openBrowser(url, {
    platform,
    launch: (opener) => {
      launched.push(opener);
      return launch ? launch(opener) : child;
    },
    warn: (message) => warnings.push(message),
  });
  return { warnings, launched, child };
}

test("uses the OS-standard opener on macOS, Linux and Windows", () => {
  assert.deepEqual(openerCommand(url, "darwin"), { command: "open", args: [url] });
  assert.deepEqual(openerCommand(url, "linux"), { command: "xdg-open", args: [url] });
  assert.deepEqual(openerCommand(url, "win32"), {
    command: "rundll32",
    args: ["url.dll,FileProtocolHandler", url],
  });
});

test("launches the opener in the background without waiting for it", () => {
  const { warnings, launched, child } = openWith("darwin");
  assert.deepEqual(launched, [{ command: "open", args: [url] }]);
  assert.equal(child.unrefed, true);
  child.emit("exit", 0);
  assert.deepEqual(warnings, []);
});

test("asks to open the address by hand on a platform without a known opener", () => {
  const { warnings, launched } = openWith("aix");
  assert.deepEqual(launched, []);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes(url));
});

test("asks to open the address by hand once when the opener is missing", () => {
  const { warnings, child } = openWith("linux");
  child.emit("error", Object.assign(new Error("spawn xdg-open ENOENT"), { code: "ENOENT" }));
  child.emit("exit", null);
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0]?.includes(url));
});

test("asks to open the address by hand when the opener fails", () => {
  const { warnings, child } = openWith("linux");
  child.emit("exit", 3);
  assert.equal(warnings.length, 1);
});

test("does not throw when the opener cannot be started", () => {
  const { warnings } = openWith("darwin", () => {
    throw new Error("spawn failed");
  });
  assert.equal(warnings.length, 1);
});
