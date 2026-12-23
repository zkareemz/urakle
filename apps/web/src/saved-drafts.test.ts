import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServerMessage, StoredEventBody } from "@urakle/protocol";
import { initialState, reduce, visibleNotices, type AppState } from "./chat-state.ts";
import { loadDraft, loadSubmissions, newChatDraft, removeOtherDrafts, saveDraft, saveSubmissions, type DraftStorage } from "./saved-drafts.ts";

function memoryStorage(): DraftStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}

const failingStorage: DraftStorage = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("full"); },
  removeItem: () => { throw new Error("blocked"); },
  key: () => { throw new Error("blocked"); },
  get length(): number { throw new Error("blocked"); },
};

test("a draft is kept per chat and an empty one is removed", () => {
  const storage = memoryStorage();
  saveDraft(storage, "a", { prompt: 'read @"my notes.md"' });
  saveDraft(storage, "b", { prompt: "other" });
  assert.deepEqual(loadDraft(storage, "a"), { prompt: 'read @"my notes.md"' });
  assert.deepEqual(loadDraft(storage, "b"), { prompt: "other" });
  saveDraft(storage, "a", { prompt: "" });
  assert.equal(loadDraft(storage, "a"), undefined);
  assert.equal(storage.items.size, 1);
});

test("a draft keeps its images, also without text, and leaves nothing behind when they are removed", () => {
  const storage = memoryStorage();
  const withImage = { prompt: "", images: ["one.png"] };
  saveDraft(storage, "a", withImage);
  assert.deepEqual(loadDraft(storage, "a"), withImage);
  storage.setItem("urakle:draft-images:a", "not json");
  assert.equal(loadDraft(storage, "a"), undefined);
  saveDraft(storage, "a", { prompt: "" });
  assert.equal(storage.items.size, 0);
});

test("submissions come back unconfirmed, a not-sent one stays not-sent, and none leaves nothing stored", () => {
  const storage = memoryStorage();
  saveSubmissions(storage, {
    a: { requestId: "one", prompt: "hello", status: "sending" },
    b: { requestId: "two", prompt: "again", images: ["one.png"], status: "not-sent" },
  });
  assert.deepEqual(loadSubmissions(storage), {
    a: { requestId: "one", prompt: "hello", status: "unconfirmed" },
    b: { requestId: "two", prompt: "again", images: ["one.png"], status: "not-sent" },
  });
  saveSubmissions(storage, {});
  assert.equal(storage.items.size, 0);
});

test("damaged or foreign stored submissions are left out", () => {
  const storage = memoryStorage();
  for (const stored of ["not json", "[]", "null", '"text"']) {
    storage.setItem("urakle:submissions", stored);
    assert.deepEqual(loadSubmissions(storage), {}, stored);
  }
  storage.setItem("urakle:submissions", JSON.stringify({ a: { requestId: 1, prompt: "x" }, b: null, c: { requestId: "c", prompt: "kept" } }));
  assert.deepEqual(loadSubmissions(storage), { c: { requestId: "c", prompt: "kept", status: "unconfirmed" } });
});

test("storage that is missing or refuses access loses drafts without failing", () => {
  for (const storage of [undefined, failingStorage]) {
    saveDraft(storage, "a", { prompt: "text", images: ["one.png"] });
    saveSubmissions(storage, { a: { requestId: "one", prompt: "hello", status: "sending" } });
    removeOtherDrafts(storage, new Set());
    assert.equal(loadDraft(storage, "a"), undefined);
    assert.deepEqual(loadSubmissions(storage), {});
  }
});

function afterReload(storage: DraftStorage, history: StoredEventBody[]): AppState {
  const messages: ServerMessage[] = [
    { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles: [], chats: [{ id: "a", title: "", profileId: "p", workingFolder: "/work", status: "idle" }] },
    { type: "history", chatId: "a", events: history.map((body, index) => ({ ...body, chatId: "a", seq: index + 1, timestamp: 0 })) },
  ];
  const opened = reduce(initialState("a", loadSubmissions(storage)), { type: "connection", status: "open" });
  return messages.reduce((state, message) => reduce(state, { type: "server", message }), opened);
}

test("after a reload, a prompt the server saved is cleared and one it never saved is kept and reported", () => {
  const storage = memoryStorage();
  saveSubmissions(storage, { a: { requestId: "mine", prompt: "hello", status: "sending" } });

  const saved = afterReload(storage, [{ type: "user", prompt: "hello", requestId: "mine" }]);
  assert.deepEqual(saved.submissions, {});
  assert.deepEqual(visibleNotices(saved), []);

  const lost = afterReload(storage, []);
  assert.deepEqual(lost.submissions.a, { requestId: "mine", prompt: "hello", status: "not-sent" });
  assert.match(visibleNotices(lost)[0]?.message ?? "", /connection was lost/);
});

test("drafts of chats that no longer exist are removed; those of New chat and existing chats stay", () => {
  const storage = memoryStorage();
  const draft = { prompt: "text", images: ["one.png"] };
  for (const chatId of ["kept", "deleted", newChatDraft]) saveDraft(storage, chatId, draft);
  saveSubmissions(storage, { kept: { requestId: "one", prompt: "hello", status: "sending" } });
  storage.setItem("other", "value");
  removeOtherDrafts(storage, new Set(["kept"]));
  assert.deepEqual([loadDraft(storage, "kept"), loadDraft(storage, newChatDraft)], [draft, draft]);
  assert.equal(loadDraft(storage, "deleted"), undefined);
  assert.equal(storage.items.size, 6);
});
