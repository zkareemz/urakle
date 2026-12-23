import { sep } from "node:path";
import { readText } from "./download.ts";
import { ownUpdateCommand, packageName, type InstallMethod } from "./install-method.ts";
import { isNewer, requireVersion } from "./version.ts";

export const homebrewMethod: InstallMethod = {
  description: "was installed with Homebrew",
  updateCommand: ownUpdateCommand,
  recognizes: (folder) => folder.includes(`${sep}Cellar${sep}${packageName}${sep}`),
  async latestVersion({ repository }, get) {
    const [owner] = repository.split("/");
    const formula = await readText(
      `https://raw.githubusercontent.com/${owner}/homebrew-tap/HEAD/Formula/${packageName}.rb`,
      get,
    );
    return requireVersion(/\/releases\/download\/v([^/]+)\//.exec(formula)?.[1], "The Homebrew formula");
  },
  async update(_, version, { run }) {
    await run("brew", ["update"]);
    await run("brew", ["upgrade", packageName]);
    const installed = (await run("brew", ["list", "--versions", packageName], { readsOutput: true })).trim();
    const updated = installed.split(/\s+/).find((found) => found === version || isNewer(found, version));
    if (updated === undefined) throw new Error(`Homebrew did not install ${version}. It has: ${installed || "nothing"}`);
    return updated;
  },
};
