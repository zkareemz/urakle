import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appName } from "@urakle/config";
import { installFolder, webAppFolder, webAppSourceFolder } from "./app-folders.ts";
import { serverName } from "./index.ts";

test("builds the server name from the config package", () => {
  assert.equal(serverName, `${appName} server`);
});

test("resolves workspace packages to their TypeScript sources", () => {
  assert.match(import.meta.resolve("@urakle/config"), /\/packages\/config\/src\/index\.ts$/);
});

test("finds its install folder and the web app's source and build folders", () => {
  assert.ok(existsSync(join(installFolder, "pnpm-workspace.yaml")));
  assert.equal(webAppFolder, join(installFolder, "apps", "web", "dist", "/"));
  assert.equal(webAppSourceFolder, join(installFolder, "apps", "web", "/"));
  assert.ok(existsSync(join(webAppSourceFolder, "index.html")));
});
