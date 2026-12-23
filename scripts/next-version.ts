import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type ReleaseHistory = {
  manifestVersion: string;
  releasedTags: string[];
  tagsOnCommit: string[];
  tagsContainingCommit: string[];
};

type Version = [major: number, minor: number, patch: number];

const rootFolder = fileURLToPath(new URL("../", import.meta.url));

export function chooseNextVersion(history: ReleaseHistory): string {
  const requested = parseVersion(history.manifestVersion);
  if (!requested) {
    throw new Error(`The version in package.json must look like 1.2.3, got: ${history.manifestVersion}`);
  }

  const alreadyReleased = highestVersion(history.tagsOnCommit);
  if (alreadyReleased) return alreadyReleased.join(".");

  const releasedLater = highestVersion(history.tagsContainingCommit);
  if (releasedLater) {
    throw new Error(`This commit is already part of v${releasedLater.join(".")}; release a newer commit instead`);
  }

  const latest = highestVersion(history.releasedTags);
  if (!latest || compareVersions(requested, latest) > 0) return requested.join(".");
  const [major, minor, patch] = latest;
  return [major, minor, patch + 1].join(".");
}

function highestVersion(tags: string[]): Version | undefined {
  return tags
    .filter((tag) => tag.startsWith("v"))
    .map((tag) => parseVersion(tag.slice(1)))
    .filter((version) => version !== undefined)
    .sort(compareVersions)
    .at(-1);
}

function parseVersion(text: string): Version | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

function compareVersions(left: Version, right: Version): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function readReleaseHistory(): ReleaseHistory {
  const manifest = JSON.parse(readFileSync(resolve(rootFolder, "package.json"), "utf8")) as { version: string };
  return {
    manifestVersion: manifest.version,
    releasedTags: listTags(),
    tagsOnCommit: listTags("--points-at", "HEAD"),
    tagsContainingCommit: listTags("--contains", "HEAD"),
  };
}

function listTags(...filter: string[]): string[] {
  const result = spawnSync("git", ["tag", "--list", ...filter], { cwd: rootFolder, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git tag failed: ${result.stderr || String(result.error)}`);
  return result.stdout.split("\n").filter((line) => line !== "");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(chooseNextVersion(readReleaseHistory()));
}
