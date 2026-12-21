import { globSync, statSync } from "node:fs";
import { join } from "node:path";

export type BuildState = "missing" | "outdated" | "current";

const buildInputs = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "{apps,packages}/*/*.{json,ts,html}",
  "{apps,packages}/*/src/**/*",
];
const appOutputs = ["apps/server/dist/main.js", "apps/web/dist/index.html"];

export function buildState(installFolder: string): BuildState {
  const packageOutputs = globSync("packages/*/package.json", { cwd: installFolder }).map((manifest) =>
    join(manifest, "..", "dist", "index.js"),
  );
  const builtAt = modifiedTimes(installFolder, [...appOutputs, ...packageOutputs]);
  if (builtAt.includes(undefined)) return "missing";
  const inputs = globSync(buildInputs, { cwd: installFolder }).filter((path) => !path.endsWith(".test.ts"));
  const oldestOutput = Math.min(...builtAt.map((time) => time ?? 0));
  const isOutdated = modifiedTimes(installFolder, inputs).some((time) => time !== undefined && time > oldestOutput);
  return isOutdated ? "outdated" : "current";
}

function modifiedTimes(folder: string, paths: string[]): (number | undefined)[] {
  return paths.map((path) => {
    const stats = statSync(join(folder, path), { throwIfNoEntry: false });
    return stats?.isFile() ? stats.mtimeMs : undefined;
  });
}
