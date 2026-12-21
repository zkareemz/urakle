import type { ClientMessage, ServerMessage } from "@urakle/protocol";
import type { ConnectionStatus } from "./chat-state.ts";

export const webSocketPath = "/ws";

const firstRetryDelayMs = 500;
const maxRetryDelayMs = 5_000;

export type SocketLike = {
  send(text: string): void;
  close(): void;
  addEventListener(type: "open" | "close", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
};

export type ConnectionOptions = {
  url: string;
  onStatus(status: ConnectionStatus): void;
  onMessage(message: ServerMessage): void;
  createSocket?: (url: string) => SocketLike;
};

export type Connection = {
  send(message: ClientMessage): boolean;
  close(): void;
};

export function webSocketUrl(pageUrl: string): string {
  const url = new URL(webSocketPath, pageUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export function connect({ url, onStatus, onMessage, createSocket = openWebSocket }: ConnectionOptions): Connection {
  let socket: SocketLike | undefined;
  let open = false;
  let closed = false;
  let retryDelayMs = firstRetryDelayMs;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  start();

  return {
    send(message) {
      if (!open || socket === undefined) return false;
      socket.send(JSON.stringify(message));
      return true;
    },
    close() {
      closed = true;
      clearTimeout(retryTimer);
      socket?.close();
    },
  };

  function start() {
    onStatus("connecting");
    const current = createSocket(url);
    socket = current;
    current.addEventListener("open", () => {
      if (socket !== current || closed) return;
      open = true;
      retryDelayMs = firstRetryDelayMs;
      onStatus("open");
      current.send(JSON.stringify({ type: "hello" } satisfies ClientMessage));
    });
    current.addEventListener("message", (event) => {
      if (socket !== current || closed) return;
      const message = parseServerMessage(event.data);
      if (message !== undefined) onMessage(message);
    });
    current.addEventListener("close", () => {
      if (socket !== current || closed) return;
      open = false;
      onStatus("closed");
      retryTimer = setTimeout(start, retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, maxRetryDelayMs);
    });
  }
}

function openWebSocket(url: string): SocketLike {
  return new WebSocket(url);
}

function parseServerMessage(data: unknown): ServerMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === "object" && value !== null && "type" in value ? (value as ServerMessage) : undefined;
  } catch {
    return undefined;
  }
}
