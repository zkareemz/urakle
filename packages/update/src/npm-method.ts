import { realpathSync } from "node:fs";
import { basename, dirname, sep } from "node:path";
import { readText } from "./download.ts";
import { ownUpdateCommand, packageName, type InstallMethod } from "./install-method.ts";
import { requireVersion } from "./version.ts";

const latestUrl = `https://registry.npmjs.org/${packageName}/latest`;

export const npxMethod: InstallMethod = {
  description: "was started with npx",
  updateCommand: `npx ${packageName}@latest`,
  recognizes: (folder) => folder.split(sep).includes("_npx"),
  latestVersion: latestNpmVersion,
};

export const npmMethod: InstallMethod = {
  description: "was installed with npm",
  updateCommand: ownUpdateCommand,
  recognizes: (folder) => basename(folder) === packageName && basename(dirname(folder)) === "node_modules",
  latestVersion: latestNpmVersion,
  async update({ folder }, version, { run }) {
    const globalFolder = (await run("npm", ["root", "--global"], { readsOutput: true })).trim();
    if (!isSameFolder(globalFolder, dirname(folder))) {
      throw new Error(
        `The npm on your PATH did not install this copy (${folder}). Update it with the program that did, for example pnpm, Yarn, Bun or the npm of another Node.js version.`,
      );
    }
    await run("npm", ["install", "--global", `${packageName}@${version}`]);
    return version;
  },
};

async function latestNpmVersion(_: unknown, get: typeof fetch): Promise<string> {
  const { version } = JSON.parse(await readText(latestUrl, get)) as { version?: string };
  return requireVersion(version, "The npm registry");
}

function isSameFolder(left: string, right: string): boolean {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return false;
  }
}
