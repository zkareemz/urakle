import assert from "node:assert/strict";
import { test } from "node:test";
import { childEnv } from "./child-env.ts";

test("a profile variable replaces the inherited one, matched by exact name outside Windows", () => {
  assert.deepEqual(childEnv({ Path: "/usr/bin", HOME: "/home/a" }, { PATH: "/opt/bin" }, "linux"), {
    Path: "/usr/bin",
    HOME: "/home/a",
    PATH: "/opt/bin",
  });
  assert.deepEqual(childEnv({ A: "1" }, undefined, "darwin"), { A: "1" });
});

test("on Windows, a profile variable replaces an inherited one whatever its case", () => {
  assert.deepEqual(childEnv({ Path: "C:\\Windows", ComSpec: "cmd.exe" }, { path: "D:\\tools" }, "win32"), {
    ComSpec: "cmd.exe",
    path: "D:\\tools",
  });
});
