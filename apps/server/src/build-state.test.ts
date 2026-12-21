import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { buildState } from "./build-state.ts";

const inputs = [
  "package.json",
  "pnpm-lock.yaml",
  "tsconfig.base.json",
  "apps/server/package.json",
  "apps/server/src/main.ts",
  "apps/web/index.html",
  "apps/web/vite.config.ts",
  "apps/web/src/styles.css",
  "packages/some/package.json",
  "packages/some/tsconfig.build.json",
  "packages/some/src/nested/file.ts",
];
const outputs = ["apps/server/dist/main.js", "apps/web/dist/index.html", "packages/some/dist/index.js"];
const inputTime = 1000;
const buildTime = 2000;
const updateTime = 3000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "urakle-build-"));
  for (const path of inputs) write(path, inputTime);
  for (const path of outputs) write(path, buildTime);
});

afterEach(() => rmSync(folder, { recursive: true, force: true }));

function write(path: string, time: number) {
  const fullPath = join(folder, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, "");
  utimesSync(fullPath, time, time);
}

test("a build newer than everything it is made from is current", () => {
  assert.equal(buildState(folder), "current");
});

for (const path of inputs) {
  test(`a build is outdated when ${path} is newer`, () => {
    write(path, updateTime);
    assert.equal(buildState(folder), "outdated");
  });
}

for (const path of outputs) {
  test(`a build without ${path} is missing`, () => {
    rmSync(join(folder, path));
    assert.equal(buildState(folder), "missing");
  });
}

test("a build that is only partly newer than a change is outdated", () => {
  write("apps/server/src/main.ts", updateTime);
  write("apps/server/dist/main.js", updateTime + 1);
  assert.equal(buildState(folder), "outdated");
});

test("tests, installed dependencies and other files do not make a build outdated", () => {
  for (const path of ["apps/server/src/main.test.ts", "packages/some/node_modules/x/src/a.ts", "README.md"]) {
    write(path, updateTime);
  }
  assert.equal(buildState(folder), "current");
});
