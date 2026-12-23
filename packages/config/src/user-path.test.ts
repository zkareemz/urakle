import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, resolveUserPath } from "./index.ts";

const linux = { platform: "linux", env: {}, homeFolder: "/home/tester" } as const;
const windows = { platform: "win32", env: {}, homeFolder: "C:\\Users\\tester" } as const;

test("a path is absolute or starts in the home folder, and loses spaces around it and a final separator", { skip: process.platform === "win32" }, () => {
  assert.equal(resolveUserPath(" ~/.agent-b/ ", linux), "/home/tester/.agent-b");
  assert.equal(resolveUserPath("~", linux), "/home/tester");
  assert.equal(resolveUserPath("/opt/../opt/agent", linux), "/opt/agent");
});

test("a Windows path works with either separator", () => {
  assert.equal(resolveUserPath("~\\.agent-b\\", windows), "C:\\Users\\tester\\.agent-b");
  assert.equal(resolveUserPath("~/.agent-b", windows), "C:\\Users\\tester\\.agent-b");
});

test("any other path is refused, and so is ~ without a home folder", () => {
  for (const text of ["", "agent", "./agent", "~other/agent"]) assert.equal(resolveUserPath(text, linux), undefined, text);
  assert.throws(() => resolveUserPath("~/x", { ...linux, homeFolder: undefined }), ConfigError);
});
