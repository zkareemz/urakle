import assert from "node:assert/strict";
import { test } from "node:test";
import { openSubChat, selectedChat, subChatsOf, withoutReplacedTexts } from "../chat-state.ts";
import { scenarioFor, scenarios } from "./scenarios.ts";

test("each scenario has a unique, bookmarkable id and a valid selection", () => {
  for (const scenario of scenarios) {
    const { id, state } = scenario;
    assert.match(id, /^[a-z0-9-]+$/);
    assert.equal(scenarioFor(id), scenario);
    if (state.selectedChatId !== undefined) assert.ok(selectedChat(state), id);
    for (const chat of state.chats) {
      const events = state.histories[chat.id];
      if (id === "loading" && chat.id === state.selectedChatId) {
        assert.equal(events, undefined);
        continue;
      }
      assert.ok(events, id);
      assert.ok(events.every((event, index) => event.chatId === chat.id && event.seq === index + 1), id);
    }
  }
});

test("empty or unknown links open a populated conversation with tools and no superseded text", () => {
  const { state } = scenarioFor("");
  assert.equal(scenarioFor("missing").state, state);
  const chat = selectedChat(state);
  assert.ok(chat);
  const events = state.histories[chat.id];
  assert.ok(events);
  const visible = withoutReplacedTexts(events);
  assert.ok(visible.length < events.length);
  assert.ok(visible.some((event) => event.type === "tool-result"));
  assert.equal(visible.filter((event) => event.type === "user").length, 2);
});

test("live states show a partial reply, retry status or disconnected running chat", () => {
  for (const id of ["streaming", "retrying", "disconnected"]) {
    const { state } = scenarioFor(id);
    const chat = selectedChat(state);
    assert.ok(chat);
    assert.equal(chat.status, "running");
    if (id === "streaming") assert.ok(state.liveTexts[chat.id]);
    if (id === "retrying") assert.ok(state.statuses[chat.id]);
    if (id === "disconnected") {
      assert.equal(state.connection, "closed");
      assert.equal(state.ready, false);
    }
  }
});

test("the sub-chat scenario opens a finished sub-chat of the selected chat", () => {
  const { state } = scenarioFor("sub-chat");
  const chat = openSubChat(state);
  assert.equal(chat?.parent?.chatId, state.selectedChatId);
  assert.ok(chat && subChatsOf(state, state.selectedChatId ?? "").includes(chat));
});
