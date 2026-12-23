import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const installScript = fileURLToPath(new URL("../install.sh", import.meta.url));
const posixOnly = { skip: process.platform === "win32" && "install.sh is for macOS and Linux", timeout: 60_000 };
const wrongChecksum = "0".repeat(64);

let folder: string;
let installFolder: string;
let downloads: string;
let programs: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-install-test-")));
  installFolder = join(folder, "in stall");
  downloads = join(folder, "downloads");
  programs = join(folder, "programs");
  for (const path of [downloads, programs]) mkdirSync(path);
  replaceProgram("curl", [
    `echo "$*" >> '${folder}/requests.txt'`,
    `case "$*" in *releases/latest*) printf 'https://github.com/zkareemz/urakle/releases/tag/v1.1.0'; exit 0 ;; esac`,
    `cp '${downloads}'/"$(basename "$2")" "$4"`,
  ]);
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function replaceProgram(name: string, lines: string[]): void {
  writeFileSync(join(programs, name), ["#!/bin/sh", ...lines, ""].join("\n"));
  chmodSync(join(programs, name), 0o755);
}

function release(version: string, { checksum, starts = true }: { checksum?: string; starts?: boolean } = {}): void {
  const binFolder = join(folder, "package", "apps", "server", "bin");
  mkdirSync(binFolder, { recursive: true });
  writeFileSync(join(binFolder, "urakle.js"), starts ? `console.log("${version}")` : "process.exit(3)");
  const archive = join(downloads, `urakle-${version}.tgz`);
  assert.equal(spawnSync("tar", ["-czf", archive, "-C", folder, "package"]).status, 0);
  const actual = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${checksum ?? actual}  urakle-${version}.tgz\n`);
}

function install(env: Record<string, string> = {}) {
  return spawnSync("bash", [installScript], {
    encoding: "utf8",
    env: {
      HOME: folder,
      PATH: [programs, join(process.execPath, ".."), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
      URAKLE_INSTALL_DIR: installFolder,
      URAKLE_BIN_DIR: join(folder, "bin"),
      ...env,
    },
  });
}

function installed(): { version: string; folders: string[] } {
  const { stdout } = spawnSync(join(folder, "bin", "urakle"), ["--version"], {
    encoding: "utf8",
    env: { PATH: join(process.execPath, "..") + ":/usr/bin:/bin" },
  });
  return { version: stdout.trim(), folders: readdirSync(installFolder) };
}

test("install.sh installs a version, then upgrades to the latest one, and leaves nothing else behind", posixOnly, () => {
  release("1.0.0");
  release("1.1.0");
  const first = install({ URAKLE_VERSION: "v1.0.0" });
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(installed(), { version: "1.0.0", folders: ["app"] });
  const upgrade = install();
  assert.equal(upgrade.status, 0, upgrade.stderr);
  assert.match(upgrade.stdout, /Installed urakle 1\.1\.0/);
  assert.deepEqual(installed(), { version: "1.1.0", folders: ["app"] });
});

test("install.sh changes nothing when a download is damaged, incomplete or does not start", posixOnly, () => {
  release("1.0.0");
  assert.equal(install({ URAKLE_VERSION: "1.0.0" }).status, 0);
  const before = installed();

  release("1.1.0", { checksum: wrongChecksum });
  release("1.2.0", { starts: false });
  release("1.3.0");
  rmSync(join(downloads, "urakle-1.3.0.tgz.sha256"));
  for (const [version, problem] of [
    ["latest", /download of urakle is damaged: its checksum does not match\. Nothing was changed/],
    ["1.2.0", /does not start\. Nothing was changed/],
    ["1.3.0", /urakle-1\.3\.0\.tgz\.sha256/],
  ] as const) {
    const refused = install({ URAKLE_VERSION: version });
    assert.notEqual(refused.status, 0, version);
    assert.match(refused.stderr, problem);
    assert.deepEqual(installed(), before, version);
  }
});

test("install.sh refuses a Node.js download whose checksum is not the pinned one", posixOnly, () => {
  release("1.1.0");
  replaceProgram("curl", [`echo "not Node.js" > "$4"`]);
  const refused = install({ URAKLE_VERSION: "1.1.0", URAKLE_FORCE_PORTABLE_NODE: "1" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /download of Node\.js is damaged: its checksum does not match/);
  assert.deepEqual(readdirSync(installFolder), []);
});

test("install.sh puts the old version back when the new one cannot be moved in, or is stopped halfway", posixOnly, () => {
  release("1.0.0");
  release("1.1.0");
  assert.equal(install({ URAKLE_VERSION: "1.0.0" }).status, 0);
  const before = installed();
  const failures = {
    refused: ['case "$1" in */unpacked/*|*/previous-app) ;; *) [ "$2" = "$URAKLE_INSTALL_DIR/app" ] && exit 1 ;; esac', 'exec /bin/mv "$@"'],
    stopped: ['/bin/mv "$@"', 'case "$2" in */previous-app) kill -TERM $PPID ;; esac'],
  };
  for (const [name, lines] of Object.entries(failures)) {
    replaceProgram("mv", lines);
    assert.notEqual(install({ URAKLE_VERSION: "1.1.0" }).status, 0, name);
    assert.deepEqual(installed(), before, name);
  }
});

test("install.sh keeps the old version and names its folder when it cannot be put back", posixOnly, () => {
  release("1.0.0");
  release("1.1.0");
  assert.equal(install({ URAKLE_VERSION: "1.0.0" }).status, 0);
  replaceProgram("mv", ['[ "$2" = "$URAKLE_INSTALL_DIR/app" ] && exit 1', 'exec /bin/mv "$@"']);
  const failed = install({ URAKLE_VERSION: "1.1.0" });
  assert.notEqual(failed.status, 0);
  const kept = /the old copy is safe\. To put it back, move (.+) to .+\/app$/m.exec(failed.stderr)?.[1];
  assert.ok(kept, failed.stderr);
  assert.match(readFileSync(join(kept, "apps", "server", "bin", "urakle.js"), "utf8"), /1\.0\.0/);
});
