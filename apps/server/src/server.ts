import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { ProfileQuery } from "@urakle/adapters";
import {
  parseClientMessage,
  webSocketPath,
  type AvailableUpdate,
  type ClientMessage,
  type Profile,
  type ServerMessage,
} from "@urakle/protocol";
import { stopAll } from "@urakle/runner";
import type { Store } from "@urakle/store";
import { agentHelper } from "./agent-note.ts";
import { agentHelperPath } from "./app-folders.ts";
import { createChatService } from "./chat-service.ts";
import { createCheckProblems, type CheckedPart } from "./check-problems.ts";
import { createCustomProfileEditor } from "./custom-profiles.ts";
import { pickFolder } from "./folder-picker.ts";
import { createImages, isImageRequest, serveImages } from "./images.ts";
import { createLimitsMonitor } from "./limits.ts";
import { createLoginMonitor } from "./logins.ts";
import { createModelDiscovery } from "./models.ts";
import { runProfileQuery, unreadableAnswer } from "./profile-query.ts";
import { createProfiles, type CheckedCustomProfile } from "./profiles.ts";
import { createResultFiles } from "./result-files.ts";
import { createSkillDiscovery } from "./skills.ts";
import { serveStaticFiles } from "./static-files.ts";
import { serveTaskRequests, taskRequestPath } from "./task-requests.ts";
import {
  acceptWebSocket,
  closeCode,
  isWebSocketRequest,
  rejectUpgrade,
  type WebSocketConnection,
} from "./web-socket.ts";

export const defaultPort = 4317;

export const maxConnections = 100;
export const serverHeader = { name: "server", value: "urakle" } as const;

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
  customProfiles?: CheckedCustomProfile[];
  port: number;
  webFolder: string;
  imagesFolder: string;
  resultsFolder: string;
  protectedFolders: string[];
  defaultWorkingFolder?: string;
  chooseFolder?: (signal: AbortSignal) => Promise<string | undefined>;
  printProblem(message: string): void;
};

type ProfileChange = Extract<ClientMessage, { type: "save-profile" | "delete-profile" }>;

export type RunningServer = {
  port: number;
  url: string;
  announceUpdate(update: AvailableUpdate): void;
  close(): Promise<string[]>;
};

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  let closing: Promise<string[]> | undefined;
  const chooseFolder = options.chooseFolder ?? pickFolder;
  let activePicker: AbortController | undefined;
  let updateMessage: ServerMessage | undefined;
  const clients = new Set<WebSocketConnection>();
  const compatibleClients = new Set<WebSocketConnection>();
  const broadcast = (message: ServerMessage) => {
    const text = JSON.stringify(message);
    for (const client of compatibleClients) client.send(text);
  };
  const profiles = createProfiles(options.profiles, options.customProfiles);
  const problems = createCheckProblems(options.printProblem);
  const check = async <Part extends CheckedPart, Answer>(
    part: Part,
    query: ProfileQuery<Record<Part, Answer | undefined>>,
    profile: Profile,
    workingFolder?: string,
  ): Promise<{ answer?: Answer; problem?: string }> => {
    const outcome = await runProfileQuery(query, { protectedFolders: options.protectedFolders, workingFolder });
    if (outcome === undefined) return {};
    const answer = outcome.result?.[part];
    if (answer !== undefined) return { answer };
    return { problem: problems.report(profile, part, outcome.problem ?? { reason: unreadableAnswer }) };
  };
  const limits = createLimitsMonitor(profiles, broadcast, async (query, profile) =>
    (await check("limits", query, profile)).answer,
  );
  const models = createModelDiscovery(profiles, broadcast, async (query, profile) => {
    const { answer: found, problem } = await check("models", query, profile);
    if (found?.length === 0) return { problem: problems.report(profile, "models", { reason: "it reported no models" }) };
    return { models: found, problem };
  });
  const skills = createSkillDiscovery(async (query, workingFolder, profile) => {
    const folder = query.runsIn === "working-folder" ? workingFolder : undefined;
    return (await check("skills", query, profile, folder)).answer;
  });
  const forgetAnswers = (profileId: string) => {
    limits.forget(profileId);
    models.forget(profileId);
  };
  const checkAgain = (profile: Profile) => {
    forgetAnswers(profile.id);
    models.load();
    void limits.refresh(profile);
  };
  const announceProfiles = () => broadcast({ type: "profiles", ...chats.describeProfiles() });
  const logins = createLoginMonitor({
    profiles,
    publish: broadcast,
    read: async (query, profile) => (await check("login", query, profile)).answer,
    onSignedIn(profile) {
      checkAgain(profile);
      announceProfiles();
    },
  });
  const images = createImages(options.imagesFolder);
  try {
    images.removeUnused(options.store.listImages());
  } catch (error) {
    options.printProblem(`Could not remove unused images: ${error instanceof Error ? error.message : String(error)}`);
  }
  const resultFiles = createResultFiles(options.resultsFolder);
  try {
    resultFiles.removeUnused(options.store.listChats().map(({ id }) => id));
  } catch (error) {
    options.printProblem(`Could not remove unused results: ${error instanceof Error ? error.message : String(error)}`);
  }
  let url = "";
  const helper = agentHelper(agentHelperPath, () => url);
  const chats = createChatService({
    ...options, profiles, limits, images, resultFiles, models, skills, logins, broadcast, helper,
  });
  const customProfiles = createCustomProfileEditor({
    store: options.store,
    profiles,
    onChange(profileId) {
      forgetAnswers(profileId);
      logins.forget(profileId);
      const profile = profiles.find(profileId);
      if (profile !== undefined) {
        checkAgain(profile);
        void logins.check(profile);
      }
      announceProfiles();
    },
  });
  const serveFiles = serveStaticFiles(options.webFolder);
  const serveTasks = serveTaskRequests(chats.tasks);
  const serveImageRequest = serveImages(images);
  const server = createServer((request, response) => {
    response.setHeader(serverHeader.name, serverHeader.value);
    const path = pathOf(request);
    const isForImages = isImageRequest(path);
    if (path !== taskRequestPath && !isForImages) return serveFiles(request, response);
    if (!isSameLocalOrigin(request) || (request.headers.origin !== undefined && !isForImages)) {
      response.writeHead(403, { "content-type": "application/json" }).end('{"error":"Forbidden"}');
      return;
    }
    if (isForImages) serveImageRequest(request, response);
    else serveTasks(request, response);
  });

  server.on("upgrade", (request, socket, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    if (pathOf(request) !== webSocketPath || !isWebSocketRequest(request)) {
      return rejectUpgrade(socket, 400, "Bad Request");
    }
    if (!isSameLocalOrigin(request)) return rejectUpgrade(socket, 403, "Forbidden");
    if (clients.size >= maxConnections) return rejectUpgrade(socket, 503, "Service Unavailable");
    const client = acceptWebSocket(request, socket, head);
    const connection = new AbortController();
    const stopUpdates = () => {
      connection.abort();
      compatibleClients.delete(client);
      if (compatibleClients.size > 0) return;
      limits.pause();
      logins.pause();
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
      const message = connection.signal.aborted ? "incompatible" : parseClientMessage(text);
      if (message === "incompatible") {
        stopUpdates();
        return reply(reloadRequest);
      }
      if (message === undefined) return reply({ type: "error", message: "Unrecognized message." });
      if (message.type === "pick-folder") {
        const { requestId } = message;
        if (closing) return reply({ type: "folder-picked", requestId, unavailable: true });
        if (activePicker) return reply({ type: "folder-picked", requestId, busy: true });
        activePicker = connection;
        void chooseFolder(connection.signal).then(
          (folder) => reply({ type: "folder-picked", requestId, folder }),
          () => reply({ type: "folder-picked", requestId, unavailable: true }),
        ).finally(() => { activePicker = undefined; });
        return;
      }
      if (message.type === "save-profile" || message.type === "delete-profile") {
        return void changeProfile(message).then(reply);
      }
      const isStarting = message.type === "hello" && !closing;
      if (isStarting) models.load();
      chats.handle(message, chatClient);
      if (!isStarting) return;
      if (updateMessage !== undefined) reply(updateMessage);
      limits.start();
      logins.start();
    });
  });

  async function changeProfile(message: ProfileChange): Promise<ServerMessage> {
    const { requestId } = message;
    try {
      if (message.type === "save-profile") await customProfiles.save(message.profile);
      else customProfiles.remove(message.profileId);
      return { type: "profile-saved", requestId };
    } catch (error) {
      return { type: "error", message: error instanceof Error ? error.message : String(error), requestId };
    }
  }

  const port = await listen(server, options.port);
  url = `http://${host}:${port}`;
  return {
    port,
    url,
    announceUpdate(update) {
      updateMessage = { type: "update-available", update };
      broadcast(updateMessage);
    },
    close() {
      activePicker?.abort();
      limits.pause();
      logins.pause();
      chats.refuseNewTurns();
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
