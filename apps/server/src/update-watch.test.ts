import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { AvailableUpdate } from "@urakle/protocol";
import { checkInOwnProcess, watchForUpdates } from "./update-watch.ts";

const update = { version: "1.1.0", currentVersion: "1.0.0", command: "urakle update" };

let folder: string;

before(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-update-watch-"));
});

after(() => rmSync(folder, { recursive: true, force: true }));

function writeEntry(name: string, content: string): string {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
}

async function until(isDone: () => boolean): Promise<void> {
  const deadline = performance.now() + 5000;
  while (!isDone()) {
    assert.ok(performance.now() < deadline, "Timed out");
    await delay(5);
  }
}

test("keeps looking after a failure and announces each version once, until urakle stops", async () => {
  const answers = ["failure", undefined, "1.1.0", "1.1.0", "1.2.0"];
  let checks = 0;
  const check = async () => {
    const version = answers[Math.min(checks++, answers.length - 1)];
    if (version === "failure") throw new Error("offline");
    return version === undefined ? undefined : { ...update, version };
  };
  const stopping = new AbortController();
  const found: AvailableUpdate[] = [];
  watchForUpdates(stopping.signal, (available) => found.push(available), { intervalMs: 1, check });
  await until(() => checks > answers.length + 2);
  stopping.abort();
  assert.deepEqual(found.map(({ version }) => version), ["1.1.0", "1.2.0"]);
  await delay(20);
  const checksAtStop = checks;
  await delay(20);
  assert.equal(checks, checksAtStop);
});

test("the process that checks reports an update, nothing or its failure", async () => {
  const { signal } = new AbortController();
  const found = writeEntry("found.mjs", `console.log(${JSON.stringify(JSON.stringify(update))});`);
  assert.deepEqual(await checkInOwnProcess(signal, found), update);
  assert.equal(await checkInOwnProcess(signal, writeEntry("nothing.mjs", "")), undefined);
  await assert.rejects(checkInOwnProcess(signal, writeEntry("failure.mjs", "throw new Error('offline')")), /offline/);
});

test("a check that is still running ends as soon as urakle stops", async () => {
  const pidPath = join(folder, "pid");
  const stuck = writeEntry(
    "stuck.mjs",
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidPath)}, String(process.pid)); setInterval(() => {}, 1000);`,
  );
  const stopping = new AbortController();
  const check = checkInOwnProcess(stopping.signal, stuck);
  const failed = assert.rejects(check, { name: "AbortError" });
  await until(() => existsSync(pidPath) && readFileSync(pidPath, "utf8") !== "");
  const pid = Number(readFileSync(pidPath, "utf8"));
  stopping.abort();
  await failed;
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  });
});
