import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { startupMessages, type Terminal } from "./startup-messages.ts";

const url = "http://127.0.0.1:4317";
const update = { version: "1.3.0", currentVersion: "1.2.4", command: "urakle update" };
const openFolder = { message: "The folder is open.", quotedPath: "'/data'" };
const openDatabase = { message: "The database is open.", quotedPath: "'/data/db'" };

function print(terminal: Terminal, env: Record<string, string> = {}, platform: NodeJS.Platform = "linux") {
  const lines: string[] = [];
  const errors: string[] = [];
  const printer = { log: (text: string) => lines.push(text), error: (text: string) => errors.push(text) };
  const messages = startupMessages(terminal, printer, env, platform);
  messages.openToOthers([openFolder, openDatabase]);
  messages.problem("An agent is missing.");
  messages.started("1.2.4", url);
  messages.updateAvailable(update);
  return { output: lines.join("\n"), errors };
}

const terminalWith = (colorDepth: number): Terminal => ({ isTTY: true, getColorDepth: () => colorDepth });

test("output that is not a color terminal gets plain lines", () => {
  for (const terminal of [{}, { isTTY: false, getColorDepth: () => 24 }, terminalWith(1), terminalWith(4)]) {
    const { output, errors } = print(terminal);
    assert.deepEqual(output.split("\n"), [
      `urakle server listening on ${url}`,
      "urakle server: urakle 1.3.0 is available; this is 1.2.4. To update, run: urakle update",
    ]);
    assert.deepEqual(errors, [
      "urakle server: The folder is open.",
      "urakle server: The database is open.",
      "urakle server: An agent is missing.",
    ]);
  }
});

test("a color terminal gets the logo, then the warnings, then the update", () => {
  const { output, errors } = print(terminalWith(24));
  assert.deepEqual(errors, []);
  const text = stripVTControlCharacters(output);
  const parts = ["urakle 1.2.4", "⣰⣿⢟", url, "chmod go-rwx '/data' '/data/db'", "An agent is missing.", "1.2.4 → 1.3.0"];
  const places = parts.map((part) => text.indexOf(part));
  assert.ok(!places.includes(-1), text);
  assert.deepEqual(places, places.toSorted((left, right) => left - right));
});

test("a color terminal shows the warnings once, also when urakle stops before it has started", () => {
  const shown = (start: boolean) => {
    const lines: string[] = [];
    const printer = { log: (text: string) => lines.push(text), error: assert.fail };
    const messages = startupMessages(terminalWith(24), printer, {}, "linux");
    messages.openToOthers([openFolder]);
    messages.problem("An agent is missing.");
    if (start) messages.started("1.2.4", url);
    messages.stopped();
    messages.stopped();
    return lines.join("\n");
  };
  for (const output of [shown(false), shown(true)]) {
    assert.equal(output.split("chmod go-rwx '/data'").length, 2);
    assert.equal(output.split("An agent is missing.").length, 2);
  }
});

test("colors are limited to what the terminal shows", () => {
  assert.match(print(terminalWith(24)).output, /\x1b\[38;2;/);
  const limited = print(terminalWith(8)).output;
  assert.match(limited, /\x1b\[38;5;/);
  assert.doesNotMatch(limited, /\x1b\[38;2;/);
});

test("a Windows console that may not have the dot characters gets plain lines", () => {
  const showsLogo = (env: Record<string, string>) => print(terminalWith(24), env, "win32").output.includes("⣿");
  assert.equal(showsLogo({}), false);
  assert.equal(showsLogo({ WT_SESSION: "id" }), true);
  assert.equal(showsLogo({ TERM_PROGRAM: "vscode" }), true);
});
