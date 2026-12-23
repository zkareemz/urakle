import assert from "node:assert/strict";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { acceptWebSocket, type WebSocketConnection } from "./web-socket.ts";

const mask = Buffer.from([1, 2, 3, 4]);

let server: Server;
let port: number;
let closedConnections: number;

beforeEach(async () => {
  closedConnections = 0;
  server = createServer();
  server.on("upgrade", (incoming, socket, head: Buffer) => {
    const connection = acceptWebSocket(incoming, socket, head);
    connection.onMessage((text) => connection.send(`echo:${text}`));
    connection.onClose(() => closedConnections++);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

function clientFrame(opcode: number, text: string, { final = true, masked = true } = {}): Buffer {
  const payload = Buffer.from(text, "utf8");
  const maskBit = masked ? 0x80 : 0;
  const firstByte = (final ? 0x80 : 0) | opcode;
  const header =
    payload.length < 126
      ? Buffer.from([firstByte, maskBit | payload.length])
      : Buffer.from([firstByte, maskBit | 126, payload.length >> 8, payload.length & 0xff]);
  if (!masked) return Buffer.concat([header, payload]);
  const maskedPayload = payload.map((byte, index) => byte ^ mask[index % 4]!);
  return Buffer.concat([header, mask, maskedPayload]);
}

function openRawSocket(): Promise<{ socket: Socket; frames: () => Promise<Buffer> }> {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1",
      port,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    outgoing.on("upgrade", (response, socket) => {
      assert.equal(response.headers["sec-websocket-accept"], "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
      let received = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => (received = Buffer.concat([received, chunk])));
      const frames = async () => {
        await new Promise((settle) => setTimeout(settle, 100));
        return received;
      };
      resolve({ socket, frames });
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("joins fragmented text messages and answers pings", async () => {
  const { socket, frames } = await openRawSocket();
  socket.write(clientFrame(0x1, "hel", { final: false }));
  socket.write(clientFrame(0x9, "beat"));
  socket.write(clientFrame(0x0, "lo"));
  assert.deepEqual(
    await frames(),
    Buffer.concat([Buffer.from([0x8a, 4]), Buffer.from("beat"), Buffer.from([0x81, 10]), Buffer.from("echo:hello")]),
  );
  socket.destroy();
});

test("closes with a protocol error on unmasked frames", async () => {
  const { socket, frames } = await openRawSocket();
  socket.write(clientFrame(0x1, "hi", { masked: false }));
  assert.deepEqual(await frames(), Buffer.from([0x88, 2, 0x03, 0xea]));
  socket.destroy();
});

test("lets go of a client that disconnects without a close frame", async () => {
  const { socket, frames } = await openRawSocket();
  socket.end();
  await frames();
  assert.equal(closedConnections, 1);
});

test("reads a frame that arrives one byte at a time", async () => {
  const { socket, frames } = await openRawSocket();
  const text = "y".repeat(300);
  for (const byte of clientFrame(0x1, text)) socket.write(Buffer.from([byte]));
  const reply = Buffer.from(`echo:${text}`);
  assert.deepEqual(await frames(), Buffer.concat([Buffer.from([0x81, 126, reply.length >> 8, reply.length & 0xff]), reply]));
  socket.destroy();
});

const mebibyte = 1024 * 1024;

async function connectWithFullBuffers(): Promise<SilentPage> {
  const page = await connectWithoutReading();
  for (let attempt = 0; attempt < 32; attempt++) {
    page.connection.send("x".repeat(mebibyte));
    const isTaken = await Promise.race([page.connection.drained(), delay(50, false)]);
    if (!isTaken) return page;
  }
  page.socket.destroy();
  return assert.fail("the system took every message although the page does not read");
}

type SilentPage = { socket: Socket; connection: WebSocketConnection; closed(): boolean };

function connectWithoutReading(): Promise<SilentPage> {
  return new Promise((resolve, reject) => {
    let accepted: WebSocketConnection | undefined;
    let closed = false;
    server.removeAllListeners("upgrade");
    server.on("upgrade", (incoming, socket, head: Buffer) => {
      accepted = acceptWebSocket(incoming, socket, head);
      accepted.onClose(() => (closed = true));
    });
    const outgoing = request({
      host: "127.0.0.1",
      port,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version": "13",
      },
    });
    outgoing.on("upgrade", (_response, socket) => {
      socket.on("error", () => {});
      if (!accepted) return reject(new Error("The server did not accept the connection"));
      resolve({ socket, connection: accepted, closed: () => closed });
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("counts the next message against the unsent limit before writing it to a page that does not read", async () => {
  const { socket, connection, closed } = await connectWithFullBuffers();
  try {
    connection.send("a".repeat(40 * mebibyte));
    connection.send("small");
    await delay(50);
    assert.equal(closed(), false);
    connection.send("b".repeat(40 * mebibyte));
    await delay(50);
    assert.equal(closed(), true);
  } finally {
    socket.destroy();
  }
});

test("drained waits until queued messages are written out, and says whether the page is still there", async () => {
  const reading = await connectWithFullBuffers();
  try {
    reading.connection.send("a".repeat(32 * mebibyte));
    let drained: boolean | undefined;
    void reading.connection.drained().then((result) => (drained = result));
    await delay(50);
    assert.equal(drained, undefined);
    reading.socket.resume();
    await reading.connection.drained();
    assert.equal(drained, true);
  } finally {
    reading.socket.destroy();
  }

  const leaving = await connectWithFullBuffers();
  leaving.connection.send("b".repeat(32 * mebibyte));
  const leftEarly = leaving.connection.drained();
  leaving.socket.destroy();
  assert.equal(await leftEarly, false);
  assert.equal(await leaving.connection.drained(), false);
});
