import { getAdapter } from "@urakle/adapters";
import type {
  AgentLimits,
  AgentSkill,
  Chat,
  ChatEvent,
  ClientMessage,
  ModelListing,
  ModelSelection,
  Profile,
  ProfileSummary,
  PromptOrigin,
  ServerMessage,
  TaskEventBody,
} from "@urakle/protocol";
import type { run } from "@urakle/runner";
import type { EventPage, PageLimits, Store } from "@urakle/store";
import { agentNote, leadingCommand, mentionsAgent, type AgentHelper } from "./agent-note.ts";
import { protocolVersion } from "./client-message.ts";
import { listFolder } from "./folder-listing.ts";
import type { LimitsMonitor } from "./limits.ts";
import { promptSizeProblem } from "./prompt-size.ts";
import { RequestError } from "./request-error.ts";
import type { SkillDiscovery } from "./skills.ts";
import { runsOnlyTaskCommands } from "./task-command.ts";
import { sizeOf } from "./task-result.ts";
import { createTasks, titleOf, type Results, type Tasks } from "./tasks.ts";
import { textHash } from "./text-hash.ts";
import { startTurn, type Turn, type TurnEndBody } from "./turn.ts";
import { newWorkingFolderProblem, protectedFolderProblem } from "./working-folder.ts";

export type ChatServiceOptions = {
  store: Store;
  limits: LimitsMonitor;
  models?: { get(profileId: string): ModelListing | undefined };
  skills?: SkillDiscovery;
  profiles: Profile[];
  defaultWorkingFolder?: string;
  protectedFolders: string[];
  broadcast(message: ServerMessage): void;
  runCommand?: typeof run;
  historyPage?: PageLimits;
  helper?: AgentHelper;
  taskWaitLimitMs?: number;
};

export type Reply = (message: ServerMessage) => void;

export type Client = {
  reply: Reply;
  drained(): Promise<boolean>;
};

export type ChatService = {
  handle(message: ClientMessage, client: Client): void;
  tasks: Tasks;
  refuseNewTurns(): void;
};

const defaultHistoryPage: PageLimits = { maxEvents: 1000, maxBytes: 1024 * 1024 };

const survivorMessage =
  "Your message was not sent: the agent from the last turn could not be stopped and is still running. " +
  "urakle is trying to stop it again. Wait a few seconds, then send your message again.";

const maxPromptBytes = process.platform === "win32" ? 24_000 : 120_000;

type SendMessage = Extract<ClientMessage, { type: "send" }>;
type QueuedMessageRequest = Extract<ClientMessage, { type: "send-queued" | "remove-queued" }>;

type NewTurn = {
  prompt: string;
  sentPrompt?: string;
  requestId?: string;
  origin?: PromptOrigin;
  onEvent?(event: ChatEvent): void;
  onEnd?(end: TurnEndBody): void;
};

type MainPrompt = Pick<NewTurn, "requestId" | "origin"> & {
  prompt: string;
  note?: string;
  remembersNote?: boolean;
  attachment?: string;
  results?: Results;
};

const editsAgents = (message: ClientMessage) => message.type === "save-agent" || message.type === "delete-agent";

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
  helper,
  taskWaitLimitMs,
}: ChatServiceOptions): ChatService {
  const serverStartedAt = Date.now();
  const turns = new Map<string, Turn>();
  const survivors = new Map<string, Turn>();
  const historyLoads = new WeakMap<Client, Map<string, symbol>>();
  const stoppingChats = new Set<string>();
  let isRefusingTurns = false;
  const tasks = createTasks({
    store,
    command: (chatId) => helper?.command(chatId) ?? "",
    isRunning: (chatId) => turns.has(chatId),
    isStopping: (chatId) => stoppingChats.has(chatId),
    startSubTurn(subChat, turn) {
      requireSendable(subChat.id, turn.sentPrompt);
      beginTurn(subChat, { ...turn, origin: "main-agent" });
    },
    stopTurn: (chatId) => void turns.get(chatId)?.stop(),
    record: recordTaskEvent,
    continueMainChat,
    reportProblem,
    waitLimitMs: taskWaitLimitMs,
  });

  return {
    tasks,
    refuseNewTurns() {
      isRefusingTurns = true;
    },
    handle(message, client) {
      try {
        respond(message, client);
      } catch (error) {
        const chatId = error instanceof RequestError ? error.chatId : chatIdOf(message);
        const text = error instanceof Error ? error.message : String(error);
        const failure = { type: "error", message: text, ...(chatId !== undefined && { chatId }) } as const;
        const isAnswered = message.type === "send" || editsAgents(message);
        client.reply(isAnswered && "requestId" in message ? { ...failure, requestId: message.requestId } : failure);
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
        return deleteChat(message.chatId);
      }
      case "list-skills":
        return listSkills(message.chatId, reply);
      case "list-files":
        return listFiles(message.chatId, message.folder, reply);
      case "send":
        return send(message, client);
      case "send-queued":
        return sendQueued(message);
      case "remove-queued":
        return removeQueued(message);
      case "stop":
        return stop(message.chatId);
      case "save-agent": {
        const { agent, requestId } = message;
        const saved = store.listAgents().find(({ id }) => id === agent.id);
        requireSelection(agent.profileId, agent, saved?.profileId === agent.profileId ? saved : undefined);
        store.saveAgent(agent);
        broadcast({ type: "agents", agents: store.listAgents() });
        return reply({ type: "agent-saved", requestId });
      }
      case "delete-agent":
        store.deleteAgent(message.agentId);
        return broadcast({ type: "agents", agents: store.listAgents() });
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
      agents: store.listAgents(),
    } as const;
    return defaultWorkingFolder === undefined ? init : { ...init, defaultWorkingFolder };
  }

  function createChat({ profileId, workingFolder, model, effort }: Extract<ClientMessage, { type: "create-chat" }>): Chat {
    requireSelection(profileId, { model, effort });
    const problem = newWorkingFolderProblem(workingFolder, protectedFolders);
    if (problem !== undefined) throw new RequestError(problem);
    return store.createChat({ profileId, workingFolder, model, effort });
  }

  function requireSelection(profileId: string, { model, effort }: ModelSelection, saved?: ModelSelection) {
    requireProfile(profileId);
    const option = models?.get(profileId)?.models?.find(({ id }) => id === model);
    const keepsModel = saved !== undefined && saved.model === model;
    if (model !== undefined && !keepsModel && (!option || !usableOption(model))) {
      throw new RequestError("Choose an available model for this profile.");
    }
    const keepsEffort = keepsModel && saved.effort === effort;
    if (effort !== undefined && !keepsEffort && (!option?.effortLevels?.includes(effort) || !usableOption(effort))) {
      throw new RequestError("Choose an available effort level for this model.");
    }
  }

  function deleteChat(chatId: string) {
    const { parent } = requireChat(chatId);
    if (parent !== undefined) throw new RequestError("Delete the main chat to delete this one.", parent.chatId);
    const subChatIds = store.listChats().filter((chat) => chat.parent?.chatId === chatId).map(({ id }) => id);
    const chatIds = [...subChatIds, chatId];
    if (chatIds.some((id) => turns.has(id) || survivingTurn(id))) {
      throw new RequestError("Stop the running chat before deleting it.", chatId);
    }
    store.deleteChat(chatId);
    tasks.forget(chatId);
    for (const id of chatIds) broadcast({ type: "chat-deleted", chatId: id });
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
    if (chat.parent !== undefined) throw new RequestError("Only the main agent can write in this chat.", chatId);
    if (chat.queue?.some((message) => message.requestId === requestId)) return client.reply({ type: "chat", chat });
    if (!turns.has(chatId)) return sendPrompt(chat, prompt, requestId);
    if (prompt.trim() === "") throw emptyMessage(chatId);
    requireSendable(chatId, joined([prompt, noteForMessage(chat, prompt)]));
    broadcast({ type: "chat", chat: store.queueMessage(chatId, { requestId, prompt }) });
  }

  function sendQueued({ chatId, requestId }: QueuedMessageRequest) {
    const chat = requireChat(chatId);
    const message = chat.queue?.find((queued) => queued.requestId === requestId);
    if (message === undefined) throw notQueued(chatId);
    if (!turns.has(chatId)) return sendPrompt(chat, message.prompt, requestId);
    announce(store.releaseQueued(chatId, requestId));
  }

  function removeQueued({ chatId, requestId }: QueuedMessageRequest) {
    requireChat(chatId);
    const chat = store.removeQueued(chatId, requestId);
    if (chat === undefined) throw notQueued(chatId);
    announce(chat);
  }

  function sendNextQueued(chatId: string): boolean {
    try {
      const chat = store.getChat(chatId);
      const next = chat?.queue?.find(({ held }) => !held);
      if (chat === undefined || next === undefined) return false;
      if (isRefusingTurns) holdQueue(chatId);
      else sendPrompt(chat, next.prompt, next.requestId);
    } catch (error) {
      holdQueue(chatId);
      reportProblem(chatId, error);
    }
    return true;
  }

  function holdQueue(chatId: string) {
    try {
      announce(store.holdQueue(chatId));
    } catch (error) {
      reportProblem(chatId, error);
    }
  }

  function announce(chat: Chat | undefined) {
    if (chat !== undefined) broadcast({ type: "chat", chat });
  }

  function sendPrompt(chat: Chat, prompt: string, requestId: string) {
    const kind = promptKind(chat, prompt);
    const note = noteForMessage(chat, prompt);
    requireSendable(chat.id, joined([prompt, note]));
    const room = maxPromptBytes - sizeOf(attachedResults("")) - sizeOf(prompt + (note ?? ""));
    const results = kind === "text" ? tasks.uncollected(chat.id, "message", room) : undefined;
    const attachment = results && attachedResults(results.text);
    beginMainTurn(chat, { prompt, requestId, note, remembersNote: kind === "text", attachment, results });
  }

  function continueMainChat(chatId: string) {
    if (isRefusingTurns) return;
    const chat = requireChat(chatId);
    const note = noteFor(chat, "");
    const room = maxPromptBytes - sizeOf(continuation("")) - sizeOf(note ?? "");
    const results = tasks.uncollected(chatId, "automatic-turn", room);
    if (results === undefined) return;
    const prompt = continuation(results.text);
    beginMainTurn(chat, { prompt, origin: "task-results", note, remembersNote: true, results });
  }

  function beginMainTurn(chat: Chat, { prompt, requestId, origin, note, remembersNote, attachment, results }: MainPrompt) {
    const chatId = chat.id;
    beginTurn(chat, {
      prompt,
      requestId,
      origin,
      sentPrompt: joined([prompt, attachment, note]),
      onEvent: tasks.mainEvent,
      onEnd({ reason }) {
        if (reason === "completed") {
          results?.collect();
          if (note !== undefined && remembersNote) rememberNote(chatId, note);
        }
        const isStopped = stoppingChats.delete(chatId) || reason === "stopped";
        tasks.mainTurnEnded(chatId, isStopped ? "stopped" : reason);
        if (isStopped || reason === "failed") holdQueue(chatId);
        else if (!sendNextQueued(chatId)) tasks.continueIfReady(chatId);
      },
    });
  }

  function noteForMessage(chat: Chat, prompt: string): string | undefined {
    const needsNote = promptKind(chat, prompt) !== "command" || mentionsAgent(prompt, store.listAgents());
    return needsNote ? noteFor(chat, prompt) : undefined;
  }

  function noteFor(chat: Chat, prompt: string): string | undefined {
    const agents = helper === undefined ? [] : store.listAgents();
    if (helper === undefined || agents.length === 0) return undefined;
    const note = agentNote(agents, helper.command(chat.id));
    const isKnown = chat.sessionId !== undefined && store.getNoteHash(chat.id) === textHash(note);
    return isKnown && !mentionsAgent(prompt, agents) ? undefined : note;
  }

  function rememberNote(chatId: string, note: string) {
    try {
      store.setNoteHash(chatId, textHash(note));
    } catch (error) {
      reportProblem(chatId, error);
    }
  }

  function promptKind({ profileId, workingFolder }: Chat, prompt: string): "text" | "command" | "unknown-command" {
    const command = leadingCommand(prompt);
    const profile = profiles.find(({ id }) => id === profileId);
    if (command === undefined || profile === undefined) return "text";
    const known = skills?.cached(profile, workingFolder);
    if (known === undefined) return "unknown-command";
    return known.some(({ invocation }) => invocation.trim() === command) ? "text" : "command";
  }

  function recordTaskEvent(chatId: string, body: TaskEventBody) {
    const turn = turns.get(chatId);
    if (turn !== undefined) return turn.record(body);
    broadcast({ type: "event", event: store.appendEvent(chatId, body) });
  }

  function reportProblem(chatId: string, error: unknown) {
    broadcast({ type: "error", message: error instanceof Error ? error.message : String(error), chatId });
  }

  function beginTurn(chat: Chat, { prompt, sentPrompt, requestId, origin, onEvent, onEnd }: NewTurn) {
    const chatId = chat.id;
    if (isRefusingTurns) throw new RequestError("urakle is stopping.", chatId);
    if (turns.has(chatId)) {
      throw new RequestError("This chat is already running. Stop it or wait for it to finish.", chatId);
    }
    const survivor = survivingTurn(chatId);
    if (survivor !== undefined) {
      void survivor.stop();
      throw new RequestError(survivorMessage, chatId);
    }
    if (prompt.trim() === "") throw emptyMessage(chatId);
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
      sentPrompt,
      requestId,
      origin,
      title: chat.title === "" && origin === undefined ? titleOf(prompt) : undefined,
      isTaskCommand:
        helper && chat.parent === undefined
          ? (command) => runsOnlyTaskCommands(command, helper.command(chatId))
          : undefined,
      publish(message) {
        broadcast(message);
        if (message.type === "event") onEvent?.(message.event);
      },
      onLimits: (update) => limits.update(profile.id, update),
      runCommand,
      onEnd(end) {
        turns.delete(chatId);
        if (turn.survivedStop()) survivors.set(chatId, turn);
        void limits.refresh(profile);
        onEnd?.(end);
      },
    });
    turns.set(chatId, turn);
  }

  function stop(chatId: string) {
    const { parent } = requireChat(chatId);
    const turn = turns.get(chatId) ?? survivingTurn(chatId);
    const hasWorkingAgents = tasks.isWorking(chatId);
    if (parent === undefined && turns.has(chatId)) stoppingChats.add(chatId);
    holdQueue(chatId);
    tasks.stopAll(chatId);
    if (turn === undefined && hasWorkingAgents) return;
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

function requireSendable(chatId: string, text: string) {
  const problem = promptSizeProblem(text);
  if (problem !== undefined) throw new RequestError(problem, chatId);
}

function joined(parts: (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined).join("\n\n");
}

function emptyMessage(chatId: string) {
  return new RequestError("The message is empty.", chatId);
}

function notQueued(chatId: string) {
  return new RequestError("This message is no longer waiting: it was sent or removed.", chatId);
}

function attachedResults(text: string): string {
  return `<urakle-task-results>\n${text}\n</urakle-task-results>`;
}

function continuation(results: string): string {
  return (
    `The agents you gave tasks to have finished after your last reply. These are their results:\n\n${results}\n\n` +
    "Continue with what you were asked to do."
  );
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

function summary({ id, label, agent }: Profile, limits?: AgentLimits, listing?: ModelListing): ProfileSummary {
  return { id, label, agent, ...(limits && { limits }), ...listing };
}
