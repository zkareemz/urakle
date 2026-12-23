import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, mock, test } from "node:test";
import { findUpdate, updaterFor, type CommandOptions, type Tools } from "./index.ts";
import { findInstallMethod } from "./updates.ts";
import { isNewer } from "./version.ts";

const repository = "someone/urakle";
const registryUrl = "https://registry.npmjs.org/urakle/latest";
const formulaUrl = "https://raw.githubusercontent.com/someone/homebrew-tap/HEAD/Formula/urakle.rb";
const releaseUrl = "https://github.com/someone/urakle/releases/latest";
const archiveUrl = "https://github.com/someone/urakle/releases/download/v1.3.0/urakle-1.3.0.tgz";

let folder: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-update-")));
});

afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
  rmSync(folder, { recursive: true, force: true });
});

type Answers = Record<string, () => Response>;

function answering(answers: Answers): typeof fetch {
  return async (input) => {
    const answer = answers[String(input)];
    if (answer === undefined) throw new Error(`Unexpected request: ${String(input)}`);
    return answer();
  };
}

const noRequests = answering({});

const answers: Answers = {
  [registryUrl]: () => Response.json({ name: "urakle", version: "1.3.0" }),
  [formulaUrl]: () => new Response(`url "${archiveUrl}"`),
  [releaseUrl]: () =>
    new Response(null, { status: 302, headers: { location: "https://github.com/someone/urakle/releases/tag/v1.3.0" } }),
};

type RecordedTools = Tools & { commands: string[] };

function recordingTools(outputs: Record<string, string> = {}, get = noRequests): RecordedTools {
  const commands: string[] = [];
  return {
    commands,
    fetch: get,
    async run(command, args) {
      const line = [command, ...args].join(" ");
      commands.push(line);
      return outputs[line] ?? "";
    },
  };
}

function makeFolder(...parts: string[]): string {
  const path = join(folder, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
}

function installationIn(path: string, version = "1.2.4") {
  return { folder: path, version, repository };
}

test("only a higher version counts as newer", () => {
  for (const [candidate, current] of [["1.2.10", "1.2.9"], ["1.10.0", "1.9.9"], ["2.0.0", "1.99.99"]] as const) {
    assert.equal(isNewer(candidate, current), true, candidate);
    assert.equal(isNewer(current, candidate), false, current);
  }
  assert.equal(isNewer("1.2.3", "1.2.3"), false);
  assert.equal(isNewer("2.0.0-beta.1", "1.0.0"), false);
});

test("the folder tells how a copy was installed", () => {
  const descriptions = {
    [makeFolder("prefix", "lib", "node_modules", "urakle")]: "was installed with npm",
    [makeFolder(".npm", "_npx", "0a1b", "node_modules", "urakle")]: "was started with npx",
    [makeFolder("Cellar", "urakle", "1.2.4", "libexec")]: "was installed with Homebrew",
    [makeFolder("lib", "urakle", "app")]: "was installed with the install script",
    [makeFolder("somewhere")]: undefined,
  };
  for (const [path, description] of Object.entries(descriptions)) {
    assert.equal(findInstallMethod(path)?.description, description, path);
    assert.equal(findInstallMethod(`${path}/`)?.description, description, path);
  }
});

test("source code is never replaced, whatever its folder is called", async () => {
  for (const path of [makeFolder("app"), makeFolder("node_modules", "urakle")]) {
    writeFileSync(join(path, "pnpm-workspace.yaml"), "");
    assert.equal(await findUpdate(installationIn(path), noRequests), undefined);
    assert.throws(() => updaterFor(installationIn(path)), /runs from its source code.+git pull/);
  }
});

test("each install method looks for the newest version where it installs from", async () => {
  const updateCommands = {
    [makeFolder("lib", "node_modules", "urakle")]: "urakle update",
    [makeFolder("_npx", "0a1b", "node_modules", "urakle")]: "npx urakle@latest",
    [makeFolder("Cellar", "urakle", "1.2.4", "libexec")]: "urakle update",
    [makeFolder("urakle", "app")]: "urakle update",
  };
  for (const [path, command] of Object.entries(updateCommands)) {
    const update = await findUpdate(installationIn(path), answering(answers));
    assert.deepEqual(update, { version: "1.3.0", currentVersion: "1.2.4", command });
    assert.equal(await findUpdate(installationIn(path, "1.3.0"), answering(answers)), undefined);
  }
});

test("an answer without a version and a failed request are errors that name the source", async () => {
  const npm = installationIn(makeFolder("node_modules", "urakle"));
  const standalone = installationIn(makeFolder("urakle", "app"));
  await assert.rejects(findUpdate(npm, answering({ [registryUrl]: () => Response.json({}) })), /npm registry did not name a version/);
  await assert.rejects(findUpdate(npm, answering({ [registryUrl]: () => new Response("", { status: 503 }) })), /answered 503/);
  await assert.rejects(findUpdate(standalone, answering({ [releaseUrl]: () => new Response("") })), /without a redirect/);
  const offline = async () => {
    throw new TypeError("fetch failed", { cause: new Error("no network") });
  };
  await assert.rejects(findUpdate(npm, offline), /connection to registry\.npmjs\.org failed: no network/);
  const cutOff = () => new Response(new ReadableStream({ pull: (stream) => stream.error(new TypeError("terminated")) }));
  await assert.rejects(findUpdate(npm, answering({ [registryUrl]: cutOff })), /connection to registry\.npmjs\.org failed: terminated/);
});

test("npm installs the found version, but only over its own global copy", async () => {
  const path = makeFolder("lib", "node_modules", "urakle");
  const own = recordingTools({ "npm root --global": `${dirname(path)}\n` });
  await updaterFor(installationIn(path))("1.3.0", own);
  assert.deepEqual(own.commands, ["npm root --global", "npm install --global urakle@1.3.0"]);

  const other = recordingTools({ "npm root --global": makeFolder("other", "node_modules") });
  await assert.rejects(updaterFor(installationIn(path))("1.3.0", other), /did not install this copy/);
  assert.deepEqual(other.commands, ["npm root --global"]);
});

test("Homebrew upgrades and reports when it did not install the found version", async () => {
  const update = updaterFor(installationIn(makeFolder("Cellar", "urakle", "1.2.4", "libexec")));
  const tools = recordingTools({ "brew list --versions urakle": "urakle 1.3.0\n" });
  assert.equal(await update("1.3.0", tools), "1.3.0");
  assert.deepEqual(tools.commands, ["brew update", "brew upgrade urakle", "brew list --versions urakle"]);
  const newer = recordingTools({ "brew list --versions urakle": "urakle 1.2.4 1.3.1\n" });
  assert.equal(await update("1.3.0", newer), "1.3.1");
  await assert.rejects(
    update("1.3.0", recordingTools({ "brew list --versions urakle": "urakle 1.2.4\n" })),
    /did not install 1\.3\.0.+urakle 1\.2\.4/,
  );
});

type Release = { answers?: string; node?: string; checksum?: string };

function packedRelease({ answers: answer = "1.3.0", node = ">=22.18", checksum }: Release = {}): typeof fetch {
  const stage = makeFolder("stage");
  const bin = makeFolder("stage", "package", "apps", "server", "bin");
  writeFileSync(join(stage, "package", "package.json"), JSON.stringify({ type: "module", engines: { node } }));
  writeFileSync(join(bin, "urakle.js"), `console.log(${JSON.stringify(answer)});`);
  const packed = spawnSync("tar", ["-czf", "release.tgz", "package"], { cwd: stage, encoding: "utf8" });
  assert.equal(packed.status, 0, packed.stderr);
  const archive = readFileSync(join(stage, "release.tgz"));
  const sha256 = checksum ?? createHash("sha256").update(archive).digest("hex");
  return answering({
    [archiveUrl]: () => new Response(archive),
    [`${archiveUrl}.sha256`]: () => new Response(`${sha256}  urakle-1.3.0.tgz\n`),
  });
}

async function runForReal(command: string, args: string[], { workingFolder }: CommandOptions = {}): Promise<string> {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: workingFolder, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout;
}

function installStandalone(): { app: string; home: string } {
  const app = makeFolder("urakle", "app");
  writeFileSync(join(app, "old.txt"), "old version");
  makeFolder("urakle", "runtime");
  return { app, home: dirname(app) };
}

test("a copy from the install script is replaced by the downloaded release, and its Node.js is kept", async () => {
  const { app, home } = installStandalone();
  await updaterFor(installationIn(app))("1.3.0", { fetch: packedRelease(), run: runForReal });
  assert.equal(existsSync(join(app, "old.txt")), false);
  assert.match(readFileSync(join(app, "apps", "server", "bin", "urakle.js"), "utf8"), /1\.3\.0/);
  assert.deepEqual(readdirSync(home).sort(), ["app", "runtime"]);
});

test("a release that is damaged, does not start or needs a newer Node.js changes nothing", async () => {
  const releases: [Release, RegExp][] = [
    [{ checksum: "0".repeat(64) }, /checksum does not match/],
    [{ answers: "something else" }, /does not start: something else/],
    [{ node: ">=999.0" }, /needs Node\.js 999\.0 or newer/],
  ];
  const { app, home } = installStandalone();
  for (const [release, problem] of releases) {
    const tools = { fetch: packedRelease(release), run: runForReal };
    await assert.rejects(updaterFor(installationIn(app))("1.3.0", tools), problem);
    assert.equal(readFileSync(join(app, "old.txt"), "utf8"), "old version");
    assert.deepEqual(readdirSync(home).sort(), ["app", "runtime"]);
  }
});

function failRenames(...failing: number[]): void {
  const rename = fs.renameSync;
  let calls = 0;
  mock.method(fs, "renameSync", (from: string, to: string) => {
    if (failing.includes(++calls)) throw new Error("The folder is in use");
    rename(from, to);
  });
  syncBuiltinESMExports();
}

test("the old copy is put back when the new one cannot take its place", async () => {
  const { app, home } = installStandalone();
  const tools = { fetch: packedRelease(), run: runForReal };
  failRenames(2);
  await assert.rejects(updaterFor(installationIn(app))("1.3.0", tools), /in use/);
  assert.equal(readFileSync(join(app, "old.txt"), "utf8"), "old version");
  assert.deepEqual(readdirSync(home).sort(), ["app", "runtime"]);
});

test("the old copy is kept, and named, when it cannot be put back", async () => {
  const { app } = installStandalone();
  const tools = { fetch: packedRelease(), run: runForReal };
  failRenames(2, 3);
  await assert.rejects(updaterFor(installationIn(app))("1.3.0", tools), (error: Error) => {
    const [, previous, target] = /move (.+) to (.+)$/.exec(error.message) ?? [];
    assert.equal(target, app);
    assert.equal(readFileSync(join(previous ?? "", "old.txt"), "utf8"), "old version");
    return true;
  });
});

test("an update counts as done when only the cleanup fails", async () => {
  const { app } = installStandalone();
  const tools = { fetch: packedRelease(), run: runForReal };
  mock.method(fs, "rmSync", () => {
    throw new Error("The folder is not empty");
  });
  syncBuiltinESMExports();
  assert.equal(await updaterFor(installationIn(app))("1.3.0", tools), "1.3.0");
  assert.equal(existsSync(join(app, "old.txt")), false);
});

test("leftovers of an interrupted update are removed later, but not those of one that may still run", async () => {
  const { app, home } = installStandalone();
  const [abandoned, recent, unrelated] = [".urakle-update-old", ".urakle-update-new", "update-server"].map((name) =>
    makeFolder("urakle", name),
  );
  const twoHoursAgo = Date.now() / 1000 - 2 * 60 * 60;
  for (const path of [abandoned, unrelated]) utimesSync(path ?? "", twoHoursAgo, twoHoursAgo);
  await updaterFor(installationIn(app))("1.3.0", { fetch: packedRelease(), run: runForReal });
  assert.deepEqual(readdirSync(home).sort(), [basename(recent ?? ""), "app", "runtime", "update-server"]);
});
