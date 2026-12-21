import assert from "node:assert/strict";
import { test } from "node:test";
import { processTreeUnsupportedReason } from "./process-tree.ts";

test("only Windows is unsupported", () => {
  assert.equal(processTreeUnsupportedReason("darwin"), undefined);
  assert.equal(processTreeUnsupportedReason("linux"), undefined);
  assert.match(processTreeUnsupportedReason("win32") ?? "", /Windows/);
});
