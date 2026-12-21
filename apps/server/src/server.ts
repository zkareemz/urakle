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
const reloadRequest: ServerMessage = {
  type: "error",
  message: "This page is from another version of urakle. Copy any message you have not sent, then reload the page.",
  reload: true,
};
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
  close(): Promise<string[]>;
};

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  let closing: Promise<string[]> | undefined;
  const clients = new Set<WebSocketConnection>();
  const compatibleClients = new Set<WebSocketConnection>();
  const broadcast = (message: ServerMessage) => {
    const text = JSON.stringify(message);
    for (const client of compatibleClients) client.send(text);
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
    const stopUpdates = () => {
      compatibleClients.delete(client);
      if (!compatibleClients.size) limits.pause();
    };
    clients.add(client);
    compatibleClients.add(client);
    client.onClose(() => {
      clients.delete(client);
      stopUpdates();
    });
    const reply = (message: ServerMessage) => client.send(JSON.stringify(message));
    const chatClient = { reply, drained: async () => (await client.drained()) && compatibleClients.has(client) };
    client.onMessage((text) => {
      const message = compatibleClients.has(client) ? parseClientMessage(text) : "incompatible";
      if (message === "incompatible") {
        stopUpdates();
        return reply(reloadRequest);
      }
      if (message === undefined) return reply({ type: "error", message: "Unrecognized message." });
      chats.handle(message, chatClient);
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

async function close(server: Server, clients: Set<WebSocketConnection>): Promise<string[]> {
  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  const stopProblems = await stopAll();
  for (const client of clients) client.close(closeCode.goingAway);
  server.closeAllConnections();
  await closed;
  return stopProblems;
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
