import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientMessage } from "./types.ts";
import { parseClientMessage } from "./client-message.ts";

const agent = { name: "review", profileId: "first" };
const fullAgent = { ...agent, id: "one", model: "m", effort: "high", description: "d", instructions: "i" };

const messages: { [Type in ClientMessage["type"]]: Extract<ClientMessage, { type: Type }> } = {
  hello: { type: "hello", version: 4 },
  "pick-folder": { type: "pick-folder", requestId: "r" },
  "create-chat": { type: "create-chat", requestId: "r", profileId: "first", workingFolder: "/work" },
  "open-chat": { type: "open-chat", chatId: "a" },
  "delete-chat": { type: "delete-chat", chatId: "a" },
  "list-skills": { type: "list-skills", chatId: "a" },
  "list-files": { type: "list-files", chatId: "a", folder: "src/" },
  "list-new-chat-skills": { type: "list-new-chat-skills", profileId: "first", workingFolder: "/work" },
  "list-new-chat-files": { type: "list-new-chat-files", workingFolder: "/work", folder: "src/" },
  send: { type: "send", requestId: "r", chatId: "a", prompt: "" },
  "send-queued": { type: "send-queued", chatId: "a", requestId: "r" },
  "remove-queued": { type: "remove-queued", chatId: "a", requestId: "r" },
  stop: { type: "stop", chatId: "a" },
  "save-agent": { type: "save-agent", requestId: "r", agent },
  "delete-agent": { type: "delete-agent", requestId: "r", agentId: "one" },
  "save-profile": { type: "save-profile", requestId: "r", profile: { label: "Work", agent: "kind-a" } },
  "delete-profile": { type: "delete-profile", requestId: "r", profileId: "first" },
};

function parse(message: unknown): unknown {
  const parsed = parseClientMessage(JSON.stringify(message));
  return parsed === undefined ? undefined : JSON.parse(JSON.stringify(parsed));
}

test("every kind of message is read, without fields the server does not know", () => {
  for (const message of Object.values(messages)) {
    assert.deepEqual(parse(message), message);
    assert.deepEqual(parse({ ...message, addedLater: true }), message);
  }
});

test("a message with a required field missing or of another type is not recognized", () => {
  for (const { type, ...fields } of Object.values(messages)) {
    if (type === "hello") continue;
    for (const field of Object.keys(fields)) {
      for (const value of [undefined, null, 1]) {
        assert.equal(parse({ type, ...fields, [field]: value }), undefined, `${type}: ${field} is ${value}`);
      }
    }
  }
});

test("a new chat may choose a model and an effort", () => {
  const chosen = { ...messages["create-chat"], model: "m", effort: "high" };
  assert.deepEqual(parse(chosen), chosen);
  for (const field of ["model", "effort"]) {
    assert.equal(parse({ ...chosen, [field]: null }), undefined, field);
  }
});

test("a message may carry images", () => {
  const message = { ...messages.send, images: ["one.png"] };
  assert.deepEqual(parse(message), message);
  for (const images of [null, "one.png", [1]]) assert.equal(parse({ ...message, images }), undefined);
});

test("a named agent keeps its optional fields and drops unknown ones", () => {
  const message = { ...messages["save-agent"], agent: fullAgent };
  assert.deepEqual(parse(message), message);
  assert.deepEqual(parse({ ...message, agent: { ...fullAgent, addedLater: true } }), message);
  for (const field of Object.keys(fullAgent)) {
    assert.equal(parse({ ...message, agent: { ...fullAgent, [field]: 1 } }), undefined, field);
  }
});

test("a custom profile keeps its optional fields and drops unknown ones", () => {
  const profile = { id: "one", label: "Work", agent: "kind-a", binaryPath: "/bin/agent", configFolder: "~/.agent-b" };
  const message = { ...messages["save-profile"], profile };
  assert.deepEqual(parse(message), message);
  assert.deepEqual(parse({ ...message, profile: { ...profile, env: { KEY: "value" } } }), message);
  for (const field of Object.keys(profile)) {
    assert.equal(parse({ ...message, profile: { ...profile, [field]: 1 } }), undefined, field);
  }
});

test("hello from another version, or without one, is incompatible", () => {
  for (const version of [3, 5, "4", null, undefined]) assert.equal(parse({ type: "hello", version }), "incompatible");
});

test("text that is not a known message is not recognized", () => {
  for (const text of ["", "not json", "null", "[]", '"send"', "{}", '{"type":1}', '{"type":"toString"}', '{"type":"future-message"}']) {
    assert.equal(parseClientMessage(text), undefined, text);
  }
});
