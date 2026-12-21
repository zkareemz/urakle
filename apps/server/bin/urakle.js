#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildState } from "../src/build-state.ts";

const serverEntry = new URL("../dist/main.js", import.meta.url);
const installFolder = fileURLToPath(new URL("../../../", import.meta.url));
const buildReasons = {
  missing: "building the app first",
  outdated: "the app has changed since its last build, building it again",
};

const state = buildState(installFolder);
if (state !== "current") {
  console.log(`urakle: ${buildReasons[state]}`);
  const build = spawnSync("pnpm", ["build"], { cwd: installFolder, stdio: "inherit" });
  if (build.status !== 0 || buildState(installFolder) === "missing") {
    console.error("urakle: the build failed; run pnpm install, then pnpm build");
    process.exit(1);
  }
}

await import(serverEntry.href);
