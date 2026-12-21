#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const serverEntry = new URL("../dist/main.js", import.meta.url);
const buildStateEntry = new URL("../src/build-state.ts", import.meta.url);

if (existsSync(buildStateEntry)) {
  const { buildState } = await import(buildStateEntry.href);
  const installFolder = fileURLToPath(new URL("../../../", import.meta.url));
  const buildReasons = {
    missing: "building the app first",
    outdated: "the app has changed since its last build, building it again",
  };
  const state = buildState(installFolder);
  if (state !== "current") {
    console.log(`urakle: ${buildReasons[state]}`);
    const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    const build = spawnSync(pnpmCommand, ["build"], {
      cwd: installFolder,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (build.status !== 0 || buildState(installFolder) === "missing") {
      console.error("urakle: the build failed; run pnpm install, then pnpm build");
      process.exit(1);
    }
  }
}

await import(serverEntry.href);
