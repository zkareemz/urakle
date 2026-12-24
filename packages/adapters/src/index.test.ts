import assert from "node:assert/strict";
import { test } from "node:test";
import { getAdapter, registerAdapter } from "./index.ts";

for (const kind of ["claude", "codex", "agy", "opencode"]) {
  test(`${kind} already has an adapter`, () => {
    const adapter = getAdapter(kind);
    assert.ok(adapter);
    assert.equal(adapter.kind, kind);
    assert.throws(() => registerAdapter(adapter), new RegExp(`"${kind}" is already registered`));
  });
}

test("a kind nobody registered has no adapter", () => {
  assert.equal(getAdapter("not-an-agent"), undefined);
});
