import assert from "node:assert/strict";
import { test } from "node:test";
import { chatIdFromHash, hashForChat } from "./chat-link.ts";

test("keeps the selected chat in the page address", () => {
  assert.equal(hashForChat(undefined), "");
  assert.equal(chatIdFromHash(hashForChat("a b/c")), "a b/c");
  assert.equal(chatIdFromHash(""), undefined);
  assert.equal(chatIdFromHash("#"), undefined);
  assert.equal(chatIdFromHash("#%E0%A4%A"), undefined);
});
