import { getAdapter } from "@urakle/adapters";
import type { AgentLimits, AgentModel, AgentSkill, Chat, ClientMessage, Profile, ProfileSummary, ServerMessage } from "@urakle/protocol";
import type { run } from "@urakle/runner";
import type { EventPage, PageLimits, Store } from "@urakle/store";
import { protocolVersion } from "./client-message.ts";
import { listFolder } from "./folder-listing.ts";
import type { LimitsMonitor } from "./limits.ts";
import type { SkillDiscovery } from "./skills.ts";
import { startTurn, type Turn } from "./turn.ts";
import { newWorkingFolderProblem, protectedFolderProblem } from "./working-folder.ts";

export type ChatServiceOptions = {
  store: Store;
  limits: LimitsMonitor;
  models?: ReadonlyMap<string, AgentModel[]>;
  skills?: SkillDiscovery;
  profiles: Profile[];
  defaultWorkingFolder?: string;
  protectedFolders: string[];
  broadcast(message: ServerMessage): void;
  runCommand?: typeof run;
  historyPage?: PageLimits;
};

export type Reply = (message: ServerMessage) => void;

export type Client = {
  reply: Reply;
  drained(): Promise<boolean>;
};

export type ChatService = {
  handle(message: ClientMessage, client: Client): void;
};

const defaultHistoryPage: PageLimits = { maxEvents: 1000, maxBytes: 1024 * 1024 };

const survivorMessage =
  "Your message was not sent: the agent from the last turn could not be stopped and is still running. " +
  "urakle is trying to stop it again. Wait a few seconds, then send your message again.";

type SendMessage = Extract<ClientMessage, { type: "send" }>;

class RequestError extends Error {
  chatId: string | undefined;

  constructor(message: string, chatId?: string) {
    super(message);
    this.chatId = chatId;
  }
}

export function createChatService({
  store,
  limits,
  models,
  skills,
  profiles,
  defaultWorkingFolder,
  protectedFolders,
  broadcast,
  runCommand,
  historyPage = defaultHistoryPage,
}: ChatServiceOptions): ChatService {
  const serverStartedAt = Date.now();
  const turns = new Map<string, Turn>();
  const survivors = new Map<string, Turn>();
  const historyLoads = new WeakMap<Client, Map<string, symbol>>();

  return {
    handle(message, client) {
      try {
        respond(message, client);
      } catch (error) {
        const chatId = error instanceof RequestError ? error.chatId : chatIdOf(message);
        const text = error instanceof Error ? error.message : String(error);
        const failure = { type: "error", message: text, ...(chatId !== undefined && { chatId }) } as const;
        client.reply(message.type === "send" ? { ...failure, requestId: message.requestId } : failure);
      }
    },
  };

  function respond(message: ClientMessage, client: Client) {
    const { reply } = client;
    switch (message.type) {
      case "hello":
        return reply(initMessage());
      case "list-chats":
        return reply({ type: "chats", chats: store.listChats() });
      case "create-chat": {
        const chat = createChat(message);
        broadcast({ type: "chat", chat });
        return reply({ type: "chat-created", requestId: message.requestId, chatId: chat.id });
      }
      case "open-chat":
        requireChat(message.chatId);
        return sendHistory(message.chatId, client);
      case "delete-chat": {
        const { chatId } = message;
        if (turns.has(chatId) || survivingTurn(chatId)) {
          throw new RequestError("Stop the running chat before deleting it.", chatId);
        }
        store.deleteChat(chatId);
        return broadcast({ type: "chat-deleted", chatId });
      }
      case "list-skills":
        return listSkills(message.chatId, reply);
      case "list-files":
        return listFiles(message.chatId, message.folder, reply);
      case "send":
        return send(message, client);
      case "stop":
        return stop(message.chatId);
    }
  }

  function initMessage(): ServerMessage {
    const summaries = profiles.map((profile) => summary(profile, limits.get(profile.id), models?.get(profile.id)));
    const init = {
      type: "init",
      version: protocolVersion,
      serverStartedAt,
      folderPicker: true,
      profiles: summaries,
      chats: store.listChats(),
    } as const;
    return defaultWorkingFolder === undefined ? init : { ...init, defaultWorkingFolder };
  }

  function createChat({ profileId, workingFolder, model, effort }: Extract<ClientMessage, { type: "create-chat" }>): Chat {
    requireProfile(profileId);
    const option = models?.get(profileId)?.find(({ id }) => id === model);
    if (model !== undefined && (!option || !usableOption(model))) {
      throw new RequestError("Choose an available model for this profile.");
    }
    if (effort !== undefined && (!option?.effortLevels?.includes(effort) || !usableOption(effort))) {
      throw new RequestError("Choose an available effort level for this model.");
    }
    const problem = newWorkingFolderProblem(workingFolder, protectedFolders);
    if (problem !== undefined) throw new RequestError(problem);
    return store.createChat({ profileId, workingFolder, model, effort });
  }

  function sendHistory(chatId: string, client: Client) {
    const loads = historyLoads.get(client) ?? new Map<string, symbol>();
    historyLoads.set(client, loads);
    const load = Symbol(chatId);
    loads.set(chatId, load);
    const page = store.listEventPage(chatId, 0, historyPage);
    client.reply(historyMessage(chatId, page, false));
    if (page.more) void sendRemainingHistory(chatId, client, page, () => loads.get(chatId) === load);
  }

  async function sendRemainingHistory(chatId: string, client: Client, firstPage: EventPage, isCurrent: () => boolean) {
    let page = firstPage;
    try {
      while (page.more && (await client.drained()) && isCurrent()) {
        if (!store.getChat(chatId)) return;
        page = store.listEventPage(chatId, page.lastSeq, historyPage);
        client.reply(historyMessage(chatId, page, true));
      }
    } catch (error) {
      client.reply({ type: "error", message: error instanceof Error ? error.message : String(error), chatId });
    }
  }

  function listSkills(chatId: string, reply: Reply) {
    const chat = requireChat(chatId);
    const profile = requireProfile(chat.profileId, chatId);
    const cached = skills?.cached(profile, chat.workingFolder);
    if (cached) reply({ type: "skills", chatId, skills: cached });
    if (!skills) return reply({ type: "skills", chatId, skills: [], unavailable: true });
    void skills.refresh(profile, chat.workingFolder).then((found) => {
      if (found && !sameSkills(found, cached)) reply({ type: "skills", chatId, skills: found });
      if (!found && !cached) reply({ type: "skills", chatId, skills: [], unavailable: true });
    });
  }

  function listFiles(chatId: string, folder: string, reply: Reply) {
    const chat = requireChat(chatId);
    void listFolder(chat.workingFolder, folder, protectedFolders).then((listing) =>
      reply({ type: "files", chatId, folder, ...listing }),
    );
  }

  function send({ chatId, prompt, requestId }: SendMessage, client: Client) {
    const chat = requireChat(chatId);
    if (store.hasPrompt(chatId, requestId)) return sendHistory(chatId, client);
    if (turns.has(chatId)) {
      throw new RequestError("This chat is already running. Stop it or wait for it to finish.", chatId);
    }
    const survivor = survivingTurn(chatId);
    if (survivor !== undefined) {
      void survivor.stop();
      throw new RequestError(survivorMessage, chatId);
    }
    if (prompt.trim() === "") throw new RequestError("The message is empty.", chatId);
    const profile = requireProfile(chat.profileId, chatId);
    const adapter = getAdapter(profile.agent);
    if (adapter === undefined) throw new RequestError(`No adapter for agent "${profile.agent}".`, chatId);
    const problem = protectedFolderProblem(chat.workingFolder, protectedFolders);
    if (problem !== undefined) throw new RequestError(problem, chatId);

    const turn = startTurn({
      store,
      chat,
      profile,
      adapter,
      prompt,
      requestId,
      publish: broadcast,
      onLimits: (update) => limits.update(profile.id, update),
      runCommand,
      onEnd() {
        turns.delete(chatId);
        if (turn.survivedStop()) survivors.set(chatId, turn);
        void limits.refresh(profile);
      },
    });
    turns.set(chatId, turn);
  }

  function stop(chatId: string) {
    requireChat(chatId);
    const turn = turns.get(chatId) ?? survivingTurn(chatId);
    if (turn === undefined) throw new RequestError("This chat is not running.", chatId);
    void turn.stop();
  }

  function survivingTurn(chatId: string): Turn | undefined {
    const turn = survivors.get(chatId);
    if (turn?.survivedStop()) return turn;
    survivors.delete(chatId);
    return undefined;
  }

  function requireChat(chatId: string): Chat {
    const chat = store.getChat(chatId);
    if (chat === undefined) throw new RequestError(`Unknown chat "${chatId}".`, chatId);
    return chat;
  }

  function requireProfile(profileId: string, chatId?: string): Profile {
    const profile = profiles.find(({ id }) => id === profileId);
    if (profile === undefined) throw new RequestError(`The profile "${profileId}" is not available.`, chatId);
    return profile;
  }
}

function usableOption(value: string) {
  return value.trim() !== "" && !value.startsWith("-") && !value.includes("\0");
}

function sameSkills(found: AgentSkill[], cached: AgentSkill[] | undefined) {
  return cached !== undefined && JSON.stringify(found) === JSON.stringify(cached);
}

function chatIdOf(message: ClientMessage): string | undefined {
  return "chatId" in message ? message.chatId : undefined;
}

function historyMessage(chatId: string, { events, more }: EventPage, continues: boolean): ServerMessage {
  return { type: "history", chatId, events, ...(continues && { continues: true }), ...(more && { more: true }) };
}

function summary({ id, label, agent }: Profile, limits?: AgentLimits, models?: AgentModel[]): ProfileSummary {
  return { id, label, agent, ...(limits && { limits }), ...(models && { models }) };
}
