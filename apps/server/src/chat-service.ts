import { getAdapter } from "@urakle/adapters";
import type { AgentLimits, Chat, ClientMessage, Profile, ProfileSummary, ServerMessage } from "@urakle/protocol";
import type { Store } from "@urakle/store";
import type { LimitsMonitor } from "./limits.ts";
import { startTurn, type Turn } from "./turn.ts";
import { newWorkingFolderProblem, protectedFolderProblem } from "./working-folder.ts";

export type ChatServiceOptions = {
  store: Store;
  limits: LimitsMonitor;
  profiles: Profile[];
  defaultWorkingFolder?: string;
  protectedFolders: string[];
  broadcast(message: ServerMessage): void;
};

export type Reply = (message: ServerMessage) => void;

export type ChatService = {
  handle(message: ClientMessage, reply: Reply): void;
};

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
  profiles,
  defaultWorkingFolder,
  protectedFolders,
  broadcast,
}: ChatServiceOptions): ChatService {
  const turns = new Map<string, Turn>();

  return {
    handle(message, reply) {
      try {
        respond(message, reply);
      } catch (error) {
        const chatId = error instanceof RequestError ? error.chatId : chatIdOf(message);
        const text = error instanceof Error ? error.message : String(error);
        reply(chatId === undefined ? { type: "error", message: text } : { type: "error", message: text, chatId });
      }
    },
  };

  function respond(message: ClientMessage, reply: Reply) {
    switch (message.type) {
      case "hello":
        return reply(initMessage());
      case "list-chats":
        return reply({ type: "chats", chats: store.listChats() });
      case "create-chat": {
        const chat = createChat(message.profileId, message.workingFolder);
        broadcast({ type: "chat", chat });
        return reply({ type: "chat-created", requestId: message.requestId, chatId: chat.id });
      }
      case "open-chat":
        return reply({ type: "history", chatId: message.chatId, events: openChat(message.chatId) });
      case "send":
        return send(message.chatId, message.prompt);
      case "stop":
        return stop(message.chatId);
    }
  }

  function initMessage(): ServerMessage {
    const summaries = profiles.map((profile) => summary(profile, limits.get(profile.id)));
    const init = { type: "init", profiles: summaries, chats: store.listChats() } as const;
    return defaultWorkingFolder === undefined ? init : { ...init, defaultWorkingFolder };
  }

  function createChat(profileId: string, workingFolder: string): Chat {
    requireProfile(profileId);
    const problem = newWorkingFolderProblem(workingFolder, protectedFolders);
    if (problem !== undefined) throw new RequestError(problem);
    return store.createChat({ profileId, workingFolder });
  }

  function openChat(chatId: string) {
    requireChat(chatId);
    return store.listEvents(chatId);
  }

  function send(chatId: string, prompt: string) {
    const chat = requireChat(chatId);
    if (turns.has(chatId)) {
      throw new RequestError("This chat is already running. Stop it or wait for it to finish.", chatId);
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
      publish: broadcast,
      onLimits: (update) => limits.update(profile.id, update),
      onEnd() {
        turns.delete(chatId);
        void limits.refresh(profile);
      },
    });
    turns.set(chatId, turn);
  }

  function stop(chatId: string) {
    requireChat(chatId);
    const turn = turns.get(chatId);
    if (turn === undefined) throw new RequestError("This chat is not running.", chatId);
    void turn.stop();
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

function chatIdOf(message: ClientMessage): string | undefined {
  return "chatId" in message ? message.chatId : undefined;
}

function summary({ id, label, agent }: Profile, limits?: AgentLimits): ProfileSummary {
  return limits ? { id, label, agent, limits } : { id, label, agent };
}
