import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { packRelease } from "./pack-release.ts";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const waitLimitMs = 20_000;

let tempFolder: string;
let runningServer: ChildProcess | undefined;

beforeEach(() => {
  tempFolder = realpathSync(mkdtempSync(join(tmpdir(), "urakle-pack-test-")));
  runningServer = undefined;
});

afterEach(() => {
  runningServer?.kill("SIGKILL");
  rmSync(tempFolder, { recursive: true, force: true });
});

test(
  "packRelease produces a self-contained tarball that installs via install.sh and serves the web UI",
  { skip: process.platform === "win32", timeout: 60_000 },
  async () => {
    const outFolder = join(tempFolder, "release");
    const packed = packRelease({ rootFolder: repoRoot, outFolder });

    assert.ok(existsSync(packed.tarballPath));
    assert.ok(existsSync(packed.latestTarballPath));
    assert.ok(existsSync(packed.checksumPath));
    assert.ok(existsSync(packed.formulaPath));
    assert.equal(packed.sha256.length, 64);

    const formula = readFileSync(packed.formulaPath, "utf8");
    assert.ok(formula.includes(`sha256 "${packed.sha256}"`));
    assert.ok(formula.includes(`urakle-${packed.version}.tgz`));

    const fork = packRelease({ rootFolder: repoRoot, outFolder: join(tempFolder, "fork"), repoSlugOverride: "someone/fork" });
    const manifest = spawnSync("tar", ["-xzOf", fork.tarballPath, "package/package.json"], { encoding: "utf8" }).stdout;
    assert.equal(JSON.parse(manifest).repository.url, "git+https://github.com/someone/fork.git");

    const installDir = join(tempFolder, "install");
    const binDir = join(tempFolder, "bin");
    const appDataDir = join(tempFolder, "app-data");
    mkdirSync(appDataDir, { recursive: true });

    const installRun = spawnSync("bash", [join(repoRoot, "install.sh")], {
      cwd: tempFolder,
      encoding: "utf8",
      env: {
        ...process.env,
        URAKLE_TARBALL: packed.latestTarballPath,
        URAKLE_INSTALL_DIR: installDir,
        URAKLE_BIN_DIR: binDir,
      },
    });
    assert.equal(installRun.status, 0, installRun.stderr || installRun.stdout);

    const installedBinary = join(binDir, "urakle");
    const versionRun = spawnSync(installedBinary, ["--version"], {
      cwd: tempFolder,
      encoding: "utf8",
    });
    assert.equal(versionRun.status, 0, versionRun.stderr);
    assert.equal(versionRun.stdout.trim(), packed.version);
    assert.equal(versionRun.stderr, "");

    const helperRun = spawnSync(process.execPath, [join(installDir, "app", "apps", "server", "bin", "urakle-agent.js")], { encoding: "utf8" });
    assert.match(helperRun.stderr, /^urakle-agent error: Usage: urakle-agent\.js/);

    const child = spawn(installedBinary, ["--no-open"], {
      cwd: tempFolder,
      env: {
        HOME: tempFolder,
        URAKLE_HOME: appDataDir,
        PATH: dirnameOfNode(),
        URAKLE_NO_UPDATE_CHECK: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    runningServer = child;

    let output = "";
    let exited = false;
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.once("exit", () => (exited = true));

    const url = await waitForListeningUrl(() => output, () => exited);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /id="root"/);

    const exitPromise = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.kill("SIGINT");
    assert.equal(await exitPromise, 0);
  },
);

function dirnameOfNode(): string {
  return join(process.execPath, "..");
}

async function waitForListeningUrl(readOutput: () => string, hasExited: () => boolean): Promise<string> {
  const deadline = Date.now() + waitLimitMs;
  for (;;) {
    const match = /listening on (http:\/\/\S+)/.exec(readOutput());
    if (match?.[1]) return match[1];
    if (hasExited()) throw new Error(`Packaged server exited early: ${readOutput()}`);
    if (Date.now() > deadline) throw new Error(`Timed out waiting for server: ${readOutput()}`);
    await delay(25);
  }
}
