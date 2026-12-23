import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readFile, readRedirect, readText } from "./download.ts";
import { ownUpdateCommand, packageName, type InstallMethod } from "./install-method.ts";
import { requireVersion } from "./version.ts";

const archiveName = `${packageName}.tgz`;
const workFolderPrefix = `.${packageName}-update-`;
const abandonedAfterMs = 60 * 60 * 1000;

export const standaloneMethod: InstallMethod = {
  description: "was installed with the install script",
  updateCommand: ownUpdateCommand,
  recognizes: (folder) => basename(folder) === "app",
  async latestVersion({ repository }, get) {
    const release = await readRedirect(`https://github.com/${repository}/releases/latest`, get);
    return requireVersion(/\/tag\/v([^/]+)$/.exec(release)?.[1], "The latest release on GitHub");
  },
  async update({ folder, repository }, version, { fetch: get, run }) {
    const archiveUrl = `https://github.com/${repository}/releases/download/v${version}/${packageName}-${version}.tgz`;
    removeAbandonedWorkFolders(dirname(folder));
    const workFolder = mkdtempSync(join(dirname(folder), workFolderPrefix));
    const unpacked = join(workFolder, "package");
    const previous = join(workFolder, "previous");
    try {
      const [archive, checksum] = await Promise.all([readFile(archiveUrl, get), readText(`${archiveUrl}.sha256`, get)]);
      if (createHash("sha256").update(archive).digest("hex") !== checksum.split(/\s/)[0]) {
        throw new Error("The download is damaged: its checksum does not match. Try again.");
      }
      writeFileSync(join(workFolder, archiveName), archive);
      await run("tar", ["-xzf", archiveName], { workingFolder: workFolder });
      requireNodeVersion(unpacked, version);
      const entry = join(unpacked, "apps", "server", "bin", "urakle.js");
      const answer = (await run(process.execPath, [entry, "--version"], { readsOutput: true })).trim();
      if (answer !== version) throw new Error(`The downloaded version does not start: ${answer}`);
      swapFolders(folder, unpacked, previous);
      return version;
    } finally {
      const isStuckHalfway = existsSync(previous) && existsSync(unpacked);
      if (!isStuckHalfway) removeIfPossible(workFolder);
    }
  },
};

function swapFolders(current: string, next: string, previous: string): void {
  renameSync(current, previous);
  try {
    renameSync(next, current);
  } catch (error) {
    try {
      renameSync(previous, current);
    } catch {
      throw new Error(
        `The update failed halfway: ${(error as Error).message}. Your old copy is safe. To put it back, move ${previous} to ${current}`,
      );
    }
    throw error;
  }
}

function removeAbandonedWorkFolders(parent: string): void {
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(workFolderPrefix)) continue;
    const path = join(parent, name);
    const { mtimeMs } = statSync(path, { throwIfNoEntry: false }) ?? {};
    if (mtimeMs !== undefined && Date.now() - mtimeMs > abandonedAfterMs) removeIfPossible(path);
  }
}

function removeIfPossible(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    return;
  }
}

function requireNodeVersion(packageFolder: string, version: string): void {
  const { engines } = JSON.parse(readFileSync(join(packageFolder, "package.json"), "utf8")) as {
    engines?: { node?: string };
  };
  const [, major, minor] = /^>=(\d+)\.(\d+)/.exec(engines?.node ?? "")?.map(Number) ?? [];
  if (major === undefined || minor === undefined) return;
  const [ownMajor = 0, ownMinor = 0] = process.versions.node.split(".").map(Number);
  if (ownMajor > major || (ownMajor === major && ownMinor >= minor)) return;
  throw new Error(
    `${packageName} ${version} needs Node.js ${major}.${minor} or newer, and this is ${process.versions.node}. Run the install script again; it brings its own Node.js if yours is too old.`,
  );
}
