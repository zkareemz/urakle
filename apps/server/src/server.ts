import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Profile, ServerMessage } from "@urakle/protocol";
import { stopAll } from "@urakle/runner";
import type { Store } from "@urakle/store";
import { createChatService } from "./chat-service.ts";
import { parseClientMessage } from "./client-message.ts";
import { checkLimits, createLimitsMonitor } from "./limits.ts";
import { serveStaticFiles } from "./static-files.ts";
import {
  acceptWebSocket,
  closeCode,
  isWebSocketRequest,
  rejectUpgrade,
  type WebSocketConnection,
} from "./web-socket.ts";

export const defaultPort = 4317;
export const webSocketPath = "/ws";

const host = "127.0.0.1";
const loopbackHostnames = new Set(["127.0.0.1", "localhost", "[::1]"]);

export type ServerOptions = {
  store: Store;
  profiles: Profile[];
  port: number;
  webFolder: string;
  protectedFolders: string[];
  defaultWorkingFolder?: string;
};

export type RunningServer = {
  port: number;
  url: string;
  close(): Promise<void>;
};

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  let closing: Promise<void> | undefined;
  const clients = new Set<WebSocketConnection>();
  const broadcast = (message: ServerMessage) => {
    const text = JSON.stringify(message);
    for (const client of clients) client.send(text);
  };
  const limits = createLimitsMonitor(options.profiles, broadcast, (query) => checkLimits(query, options.protectedFolders));
  const chats = createChatService({ ...options, limits, broadcast });
  const server = createServer(serveStaticFiles(options.webFolder));

  server.on("upgrade", (request, socket, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    if (pathOf(request) !== webSocketPath || !isWebSocketRequest(request)) {
      return rejectUpgrade(socket, 400, "Bad Request");
    }
    if (!isSameLocalOrigin(request)) return rejectUpgrade(socket, 403, "Forbidden");
    const client = acceptWebSocket(request, socket, head);
    clients.add(client);
    client.onClose(() => {
      clients.delete(client);
      if (!clients.size) limits.pause();
    });
    client.onMessage((text) => {
      const reply = (message: ServerMessage) => client.send(JSON.stringify(message));
      const message = parseClientMessage(text);
      if (message === undefined) return reply({ type: "error", message: "Unrecognized message." });
      chats.handle(message, reply);
      if (message.type === "hello" && !closing) limits.start();
    });
  });

  const port = await listen(server, options.port);
  return {
    port,
    url: `http://${host}:${port}`,
    close() {
      limits.pause();
      return closing ??= close(server, clients);
    },
  };
}

async function close(server: Server, clients: Set<WebSocketConnection>): Promise<void> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  await stopAll();
  for (const client of clients) client.close(closeCode.goingAway);
  server.closeAllConnections();
  await closed;
}

async function listen(server: Server, port: number): Promise<number> {
  try {
    return await listenOn(server, port);
  } catch (error) {
    if (port === 0 || (error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    return listenOn(server, 0);
  }
}

function listenOn(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function pathOf(request: IncomingMessage): string | undefined {
  try {
    return new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    return undefined;
  }
}

function isSameLocalOrigin(request: IncomingMessage): boolean {
  const hostHeader = request.headers.host;
  if (hostHeader === undefined) return false;
  const hostUrl = parseUrl(`http://${hostHeader}`);
  if (hostUrl === undefined || !loopbackHostnames.has(hostUrl.hostname)) return false;
  const origin = request.headers.origin;
  return origin === undefined || parseUrl(origin)?.host === hostUrl.host;
}

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}
