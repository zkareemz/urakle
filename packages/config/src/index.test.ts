import assert from "node:assert/strict";
import { test } from "node:test";
import { appName } from "./index.ts";

test("exposes the app name", () => {
  assert.equal(appName, "urakle");
});
