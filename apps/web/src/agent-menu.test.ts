import assert from "node:assert/strict";
import { test } from "node:test";
import type { NamedAgent } from "@urakle/protocol";
import { agentSetup, agentToken, insertAgent } from "./agent-menu.ts";
import { chipMark as chip, promptOf } from "./message-draft.ts";

const agent = (name: string): NamedAgent => ({ id: name, name, profileId: "p" });
const agents = [agent("claude-review"), agent("claude-implementer"), agent("gpt-5-review")];

test("an agent token is a # at the start or after whitespace that matches a name", () => {
  assert.deepEqual(agentToken("#", 1, agents), { start: 0, end: 1, query: "" });
  assert.deepEqual(agentToken("use #Rev now", 8, agents), { start: 4, end: 8, query: "Rev" });
  assert.deepEqual(agentToken(`${chip}\n#impl.`, 7, agents), { start: 2, end: 7, query: "impl" });
  assert.deepEqual(agentToken("ask #impl.", 9, agents), { start: 4, end: 9, query: "impl" });
  assert.equal(agentToken("ask #impl.", 10, agents), undefined);
});

test("headings, issue numbers, other text and a missing agent list open no menu", () => {
  for (const [text, cursor] of [["# Title", 2], ["# Title", 7], ["fix #123", 8], ["fix #5", 6], ["fix #5", 5], ["a#claude", 8], ["##", 2], ["#", 0], ["", 0]] as const) {
    assert.equal(agentToken(text, cursor, agents), undefined, text);
  }
  assert.equal(agentToken("#", 1, []), undefined);
});

test("picking an agent adds a chip that is sent as #name", () => {
  const pick = (text: string, cursor: number) => {
    const token = agentToken(text, cursor, agents);
    assert.ok(token);
    return insertAgent({ text, chips: [] }, token, agents[0]!);
  };
  assert.equal(promptOf(pick("use #cl", 7).draft), "use #claude-review ");
  assert.equal(pick("use #cl", 7).cursor, 6);
  assert.equal(promptOf(pick("use #cl to check", 7).draft), "use #claude-review to check");
  assert.deepEqual([promptOf(pick("ask #cl, then", 7).draft), pick("ask #cl, then", 7).cursor], ["ask #claude-review, then", 5]);
});

test("an agent is shown with its profile, model and effort, also when the profile is gone", () => {
  const profiles = [{ id: "p", label: "Claude Code", agent: "claude", models: [{ id: "opus", label: "Opus 4.6" }] }];
  const profile = { label: "Claude Code", agent: "claude" };
  assert.deepEqual(agentSetup({ ...agent("a"), model: "opus", effort: "high" }, profiles), { profile, selection: "Opus 4.6 · High" });
  assert.deepEqual(agentSetup(agent("a"), profiles), { profile, selection: "Default model · Default effort" });
  assert.deepEqual(agentSetup({ ...agent("a"), profileId: "gone" }, profiles), { selection: "The profile “gone” is not available" });
});
