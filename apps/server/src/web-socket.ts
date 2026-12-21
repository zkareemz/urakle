import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const handshakeGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const maxMessageBytes = 16 * 1024 * 1024;
const maxUnsentBytes = 64 * 1024 * 1024;
const maxControlPayloadBytes = 125;
const closeGraceMs = 1000;

const opcode = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa } as const;

export const closeCode = {
  normal: 1000,
  goingAway: 1001,
  protocolError: 1002,
  unsupportedData: 1003,
  invalidData: 1007,
  messageTooBig: 1009,
} as const;

export type WebSocketConnection = {
  send(text: string): void;
  drained(): Promise<boolean>;
  close(code?: number): void;
  onMessage(handler: (text: string) => void): void;
  onClose(handler: () => void): void;
};

type Frame = { final: boolean; opcode: number; payload: Buffer };

type FrameRead = { frame: Frame; size: number } | { problem: number } | { needed: number };

export function isWebSocketRequest(request: IncomingMessage): boolean {
  return (
    request.headers.upgrade?.toLowerCase() === "websocket" &&
    typeof request.headers["sec-websocket-key"] === "string" &&
    request.headers["sec-websocket-version"] === "13"
  );
}

export function acceptWebSocket(request: IncomingMessage, socket: Duplex, head: Buffer): WebSocketConnection {
  const key = request.headers["sec-websocket-key"] ?? "";
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptValue(key)}`,
      "",
      "",
    ].join("\r\n"),
  );
  return createConnection(socket, head);
}

export function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function acceptValue(key: string): string {
  return createHash("sha1").update(key + handshakeGuid).digest("base64");
}

function createConnection(socket: Duplex, head: Buffer): WebSocketConnection {
  const messageHandlers: ((text: string) => void)[] = [];
  const closeHandlers: (() => void)[] = [];
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let chunks: Buffer[] = [];
  let chunkBytes = 0;
  let neededBytes = 2;
  let fragments: Buffer[] | undefined;
  let fragmentBytes = 0;
  let closing = false;
  let finished = false;

  socket.on("data", receive);
  socket.on("error", () => socket.destroy());
  socket.on("end", () => socket.destroy());
  socket.on("close", finish);
  if (head.length > 0) receive(head);

  return {
    send(text) {
      if (closing) return;
      const frame = encodeFrame(opcode.text, Buffer.from(text, "utf8"));
      const unsentBytes = socket.writableLength;
      if (unsentBytes > 0 && unsentBytes + frame.length > maxUnsentBytes) return void socket.destroy();
      socket.write(frame);
    },
    drained,
    close: (code = closeCode.normal) => close(code),
    onMessage: (handler) => void messageHandlers.push(handler),
    onClose(handler) {
      if (finished) queueMicrotask(handler);
      else closeHandlers.push(handler);
    },
  };

  function drained(): Promise<boolean> {
    return new Promise((resolve) => {
      const settle = () => {
        socket.off("drain", settle);
        socket.off("close", settle);
        setImmediate(() => resolve(!closing));
      };
      if (closing || !socket.writableNeedDrain) return settle();
      socket.on("drain", settle);
      socket.on("close", settle);
    });
  }

  function receive(chunk: Buffer) {
    chunks.push(chunk);
    chunkBytes += chunk.length;
    if (chunkBytes < neededBytes) return;
    let received = chunks.length === 1 ? chunk : Buffer.concat(chunks);
    while (!closing) {
      const read = readFrame(received);
      if ("problem" in read) return close(read.problem);
      if ("needed" in read) {
        neededBytes = read.needed;
        chunks = received.length > 0 ? [received] : [];
        chunkBytes = received.length;
        return;
      }
      received = received.subarray(read.size);
      handleFrame(read.frame);
    }
  }

  function handleFrame(frame: Frame) {
    switch (frame.opcode) {
      case opcode.text:
        if (fragments !== undefined) return close(closeCode.protocolError);
        return frame.final ? deliver(frame.payload) : startFragments(frame.payload);
      case opcode.continuation:
        return continueFragments(frame);
      case opcode.binary:
        return close(closeCode.unsupportedData);
      case opcode.close:
        return close(closeCode.normal);
      case opcode.ping:
        return void socket.write(encodeFrame(opcode.pong, frame.payload));
      case opcode.pong:
        return;
      default:
        return close(closeCode.protocolError);
    }
  }

  function startFragments(payload: Buffer) {
    fragments = [payload];
    fragmentBytes = payload.length;
  }

  function continueFragments(frame: Frame) {
    if (fragments === undefined) return close(closeCode.protocolError);
    fragmentBytes += frame.payload.length;
    if (fragmentBytes > maxMessageBytes) return close(closeCode.messageTooBig);
    fragments.push(frame.payload);
    if (!frame.final) return;
    const message = Buffer.concat(fragments);
    fragments = undefined;
    fragmentBytes = 0;
    deliver(message);
  }

  function deliver(payload: Buffer) {
    let text: string;
    try {
      text = utf8.decode(payload);
    } catch {
      return close(closeCode.invalidData);
    }
    for (const handler of [...messageHandlers]) handler(text);
  }

  function close(code: number) {
    if (closing) return;
    closing = true;
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code);
    socket.end(encodeFrame(opcode.close, payload));
    setTimeout(() => socket.destroy(), closeGraceMs).unref();
  }

  function finish() {
    if (finished) return;
    finished = true;
    closing = true;
    for (const handler of closeHandlers.splice(0)) handler();
  }
}

function readFrame(data: Buffer): FrameRead {
  const first = data[0];
  const second = data[1];
  if (first === undefined || second === undefined) return { needed: 2 };
  const reservedBits = first & 0x70;
  const masked = (second & 0x80) !== 0;
  if (reservedBits !== 0 || !masked) return { problem: closeCode.protocolError };

  const frameOpcode = first & 0x0f;
  const final = (first & 0x80) !== 0;
  const isControl = (frameOpcode & 0x08) !== 0;
  const length = readPayloadLength(data, second & 0x7f);
  if ("needed" in length) return length;
  if (isControl && (!final || length.bytes > maxControlPayloadBytes)) return { problem: closeCode.protocolError };
  if (length.bytes > maxMessageBytes) return { problem: closeCode.messageTooBig };

  const maskStart = length.headerSize;
  const payloadStart = maskStart + 4;
  const size = payloadStart + length.bytes;
  if (data.length < size) return { needed: size };
  const mask = data.subarray(maskStart, payloadStart);
  const payload = Buffer.from(data.subarray(payloadStart, size));
  for (let index = 0; index < payload.length; index++) {
    payload[index] = payload[index]! ^ mask[index % 4]!;
  }
  return { frame: { final, opcode: frameOpcode, payload }, size };
}

function readPayloadLength(
  data: Buffer,
  shortLength: number,
): { bytes: number; headerSize: number } | { needed: number } {
  if (shortLength < 126) return { bytes: shortLength, headerSize: 2 };
  if (shortLength === 126) return data.length < 4 ? { needed: 4 } : { bytes: data.readUInt16BE(2), headerSize: 4 };
  if (data.length < 10) return { needed: 10 };
  const bytes = data.readBigUInt64BE(2);
  return { bytes: bytes > BigInt(maxMessageBytes) ? Infinity : Number(bytes), headerSize: 10 };
}

function encodeFrame(frameOpcode: number, payload: Buffer): Buffer {
  const firstByte = 0x80 | frameOpcode;
  if (payload.length < 126) return Buffer.concat([Buffer.from([firstByte, payload.length]), payload]);
  if (payload.length < 0x10000) {
    const header = Buffer.alloc(4);
    header[0] = firstByte;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = firstByte;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}
