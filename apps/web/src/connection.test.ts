import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServerMessage } from "@urakle/protocol";
import type { ConnectionStatus } from "./chat-state.ts";
import { connect, webSocketUrl, type SocketLike } from "./connection.ts";

type Listener = (event: { data: unknown }) => void;

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed = false;
  listeners = new Map<string, Listener[]>();

  send(text: string) {
    this.sent.push(text);
  }

  close() {
    this.closed = true;
  }

  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string, data?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener({ data });
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const statuses: ConnectionStatus[] = [];
  const messages: ServerMessage[] = [];
  const incompatible: number[] = [];
  const connection = connect({
    url: "ws://127.0.0.1:1/ws",
    onStatus: (status) => statuses.push(status),
    onMessage: (message) => messages.push(message),
    onIncompatible: () => incompatible.push(sockets.length),
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  return { connection, sockets, statuses, messages, incompatible };
}

test("connects to the WebSocket path on the page's own origin", () => {
  assert.equal(webSocketUrl("http://127.0.0.1:4317/"), "ws://127.0.0.1:4317/ws");
  assert.equal(webSocketUrl("http://localhost:5000/some/page?x=1#chat"), "ws://localhost:5000/ws");
  assert.equal(webSocketUrl("https://example.test/"), "wss://example.test/ws");
});

test("says hello when the socket opens and passes server messages on", () => {
  const { connection, sockets, statuses, messages } = setup();
  const socket = sockets[0];
  assert.ok(socket);
  assert.equal(connection.send({ type: "stop", chatId: "a" }), false);

  socket.emit("open");
  assert.deepEqual(statuses, ["connecting", "open"]);
  assert.deepEqual(socket.sent.map((text) => JSON.parse(text)), [{ type: "hello", version: 4 }]);

  socket.emit("message", JSON.stringify({ type: "agents", agents: [] }));
  socket.emit("message", "not json");
  assert.deepEqual(messages, [{ type: "agents", agents: [] }]);

  assert.equal(connection.send({ type: "stop", chatId: "a" }), true);
  assert.deepEqual(JSON.parse(socket.sent.at(-1) ?? ""), { type: "stop", chatId: "a" });
  connection.close();
});

test("reconnects after the socket closes, waiting longer each time", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { connection, sockets, statuses } = setup();
  sockets[0]?.emit("close");
  assert.equal(connection.send({ type: "stop", chatId: "a" }), false);
  assert.deepEqual(statuses, ["connecting", "closed"]);

  context.mock.timers.tick(499);
  assert.equal(sockets.length, 1);
  context.mock.timers.tick(1);
  assert.equal(sockets.length, 2);

  sockets[1]?.emit("close");
  context.mock.timers.tick(999);
  assert.equal(sockets.length, 2);
  context.mock.timers.tick(1);
  assert.equal(sockets.length, 3);

  sockets[2]?.emit("open");
  assert.deepEqual(sockets[2]?.sent.map((text) => JSON.parse(text)), [{ type: "hello", version: 4 }]);
  connection.close();
});

test("closing stops reconnecting", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { connection, sockets } = setup();
  sockets[0]?.emit("close");
  connection.close();
  context.mock.timers.tick(10_000);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]?.closed, true);
});

test("events from a closed connection are ignored", () => {
  const { connection, sockets, statuses, messages } = setup();
  connection.close();
  sockets[0]?.emit("open");
  sockets[0]?.emit("message", JSON.stringify({ type: "agents", agents: [] }));
  assert.deepEqual(statuses, ["connecting"]);
  assert.deepEqual(messages, []);
  assert.deepEqual(sockets[0]?.sent, []);
});


test("an unknown message is skipped and later messages still arrive", () => {
  const { connection, sockets, messages, incompatible } = setup();
  sockets[0]?.emit("open");
  sockets[0]?.emit("message", JSON.stringify({ type: "future-message" }));
  sockets[0]?.emit("message", JSON.stringify({ type: "agents", agents: [] }));
  assert.deepEqual(messages, [{ type: "agents", agents: [] }]);
  assert.deepEqual(incompatible, []);
  connection.close();
});

test("a page from this version asks for a reload when it reconnects to a server of another version", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const init = { type: "init", version: 4, agents: [], customProfiles: [], supportedAgents: [], profiles: [], chats: [] };
  const { connection, sockets, messages, incompatible } = setup();
  sockets[0]?.emit("open");
  sockets[0]?.emit("message", JSON.stringify(init));
  assert.deepEqual(messages, [init]);

  sockets[0]?.emit("close");
  context.mock.timers.tick(500);
  sockets[1]?.emit("open");
  sockets[1]?.emit("message", JSON.stringify({ type: "error", message: "Reload the page.", reload: true }));
  sockets[1]?.emit("message", JSON.stringify({ type: "agents", agents: [] }));
  assert.deepEqual(messages, [init]);
  assert.deepEqual(incompatible, [2]);

  sockets[1]?.emit("close");
  context.mock.timers.tick(500);
  sockets[2]?.emit("open");
  sockets[2]?.emit("message", JSON.stringify(init));
  assert.deepEqual(messages, [init, init]);
  assert.deepEqual(incompatible, [2]);
  connection.close();
});
