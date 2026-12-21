import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentAdapter } from "./adapter.ts";
import { createAdapterRegistry } from "./registry.ts";

function adapter(kind: string): AgentAdapter {
  return {
    kind,
    capabilities: { resume: false, liveTokens: false, skipPermissions: false },
    buildCommand: () => ({ command: kind, args: [], env: {} }),
    createParser: () => ({ push: () => [] }),
  };
}

test("returns the adapter registered for a kind", () => {
  const registry = createAdapterRegistry();
  const alpha = adapter("alpha");
  const beta = adapter("beta");
  registry.registerAdapter(alpha);
  registry.registerAdapter(beta);
  assert.equal(registry.getAdapter("alpha"), alpha);
  assert.equal(registry.getAdapter("beta"), beta);
});

test("an unknown kind has no adapter, also when it is the name of a built-in property", () => {
  const registry = createAdapterRegistry();
  for (const kind of ["unknown", "", "constructor", "__proto__"]) assert.equal(registry.getAdapter(kind), undefined);
});

test("registering the same kind twice is an error and keeps the first adapter", () => {
  const registry = createAdapterRegistry();
  const first = adapter("twice");
  registry.registerAdapter(first);
  assert.throws(() => registry.registerAdapter(adapter("twice")), {
    message: 'An adapter for agent kind "twice" is already registered',
  });
  assert.equal(registry.getAdapter("twice"), first);
});
