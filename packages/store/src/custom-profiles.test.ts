import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openSqliteStore } from "./index.ts";

test("custom profiles are kept in the order they were added, changed in place and deleted", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "urakle-profiles-"));
  const dbPath = join(folder, "urakle.sqlite");
  let store = openSqliteStore(dbPath);
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const work = { id: "claude-work", label: "Work", agent: "claude", binaryPath: "/bin/agent", configFolder: "/work" };
  const plain = { id: "agy-plain", label: "Plain", agent: "agy" };
  store.saveCustomProfile(work);
  store.saveCustomProfile(plain);
  store.close();
  store = openSqliteStore(dbPath);
  assert.deepEqual(store.listCustomProfiles(), [work, plain]);
  const changed = { id: work.id, label: "Office", agent: "claude" };
  store.saveCustomProfile(changed);
  assert.deepEqual(store.listCustomProfiles(), [changed, plain]);
  store.deleteCustomProfile(work.id);
  assert.deepEqual(store.listCustomProfiles(), [plain]);
});
