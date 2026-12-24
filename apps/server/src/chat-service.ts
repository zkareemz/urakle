import { getAdapter, type AgentAdapter } from "@urakle/adapters";
import {
  protocolVersion,
  type AgentSkill,
  type Chat,
  type ClientMessage,
  type FolderListing,
  type ListedCustomProfile,
  type ModelListing,
  type ModelSelection,
  type NamedAgentInput,
  type Profile,
  type ProfileSummary,
  type ServerMessage,
  type SkillListing,
} from "@urakle/protocol";
import type { run } from "@urakle/runner";
import type { EventPage, PageLimits, Store } from "@urakle/store";
import type { AgentHelper } from "./agent-note.ts";
import { listFolder } from "./folder-listing.ts";
import { requireImages, type Images } from "./images.ts";
import type { LimitsMonitor } from "./limits.ts";
import type { LoginMonitor } from "./logins.ts";
import { createMainPrompts, requireSendable, type MainPrompt } from "./main-prompt.ts";
import type { Profiles } from "./profiles.ts";
import { RequestError } from "./request-error.ts";
import type { ResultFiles } from "./result-files.ts";
import { createRunningTurns, emptyMessage } from "./running-turns.ts";
import type { SkillDiscovery } from "./skills.ts";
import { supportedAgents } from "./supported-profiles.ts";
import { createTasks, type Tasks } from "./tasks.ts";
import { newWorkingFolderProblem } from "./working-folder.ts";

export type ChatServiceOptions = {
  store: Store;
  limits: LimitsMonitor;
  images: Images;
  resultFiles: ResultFiles;
  models?: { get(profileId: string): ModelListing | undefined };
  skills?: SkillDiscovery;
  logins?: Pick<LoginMonitor, "isSignedOut">;
  profiles: Profiles;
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

export type ChatMessage = Exclude<ClientMessage, { type: "pick-folder" | "save-profile" | "delete-profile" }>;

export type ProfileDescriptions = { profiles: ProfileSummary[]; customProfiles: ListedCustomProfile[] };

export type ChatService = {
  handle(message: ChatMessage, client: Client): void;
  tasks: Tasks;
  describeProfiles(): ProfileDescriptions;
  refuseNewTurns(): void;
};

export const maxAutomaticTurns = 10;
export const pausedMessage =
  `Paused after ${maxAutomaticTurns} turns in a row without a message from you, so that the agents do not use up your limits unattended. ` +
  "Send a message to go on. The latest results go with it.";

const cautiousShellOutputBytes = 10_000;
const defaultHistoryPage: PageLimits = { maxEvents: 1000, maxBytes: 1024 * 1024 };

type SendMessage = Extract<ClientMessage, { type: "send" }>;
type QueuedMessageRequest = Extract<ClientMessage, { type: "send-queued" | "remove-queued" }>;

const editsAgents = (message: ChatMessage) => message.type === "save-agent" || message.type === "delete-agent";

export function createChatService({
  store,
  limits,
  images,
  resultFiles,
  models,
  skills,
  logins,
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
  const createdChats = new Map<string, string>();
  const automaticTurns = new Map<string, number>();
  const historyLoads = new WeakMap<Client, Map<string, symbol>>();
  const turns = createRunningTurns({
    store,
    limits,
    images,
    protectedFolders,
    helper,
    runCommand,
    requireProfile,
    broadcast,
  });
  const tasks = createTasks({
    store,
    command: (chatId) => helper?.command(chatId) ?? "",
    isRunning: turns.has,
    isStopping: turns.isStopping,
    leadingCommand: (chat, prompt) => adapterOf(chat)?.leadingCommand?.(prompt),
    maxShellOutputBytes: (chat) => adapterOf(chat)?.maxShellOutputBytes ?? cautiousShellOutputBytes,
    saveResult: resultFiles.save,
    startSubTurn(subChat, turn) {
      requireSendable(subChat.id, turn.sentPrompt, adapterOf(subChat));
      turns.begin(subChat, { ...turn, origin: "main-agent" });
    },
    stopTurn: turns.stop,
    record: turns.record,
    continueMainChat,
    reportProblem,
    waitLimitMs: taskWaitLimitMs,
  });
  const prompts = createMainPrompts({ store, profiles, skills, helper, tasks, adapterOf, reportProblem });

  return {
    tasks,
    describeProfiles,
    refuseNewTurns: turns.refuseNew,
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

  function respond(message: ChatMessage, client: Client) {
    const { reply } = client;
    switch (message.type) {
      case "hello":
        return reply(initMessage());
      case "create-chat": {
        const chat = unusedChatOf(message) ?? createChat(message);
        createdChats.set(message.requestId, chat.id);
        broadcast({ type: "chat", chat });
        return reply({ type: "chat-created", requestId: message.requestId, chatId: chat.id });
      }
      case "open-chat":
        requireChat(message.chatId);
        return sendHistory(message.chatId, client);
      case "delete-chat": {
        return deleteChat(message.chatId);
      }
      case "list-skills": {
        const { chatId } = message;
        const { profileId, workingFolder } = requireChat(chatId);
        const profile = requireProfile(profileId, chatId);
        return listSkills(profile, workingFolder, (listing) => reply({ type: "skills", chatId, ...listing }));
      }
      case "list-files": {
        const { chatId, folder } = message;
        const { workingFolder } = requireChat(chatId);
        return void listFolder(workingFolder, folder, protectedFolders).then((listing) =>
          reply({ type: "files", chatId, folder, ...listing }),
        );
      }
      case "list-new-chat-skills": {
        const { profileId, workingFolder } = message;
        const profile = requireProfile(profileId);
        const answer = (listing: SkillListing) => reply({ type: "new-chat-skills", profileId, workingFolder, ...listing });
        const problem = newWorkingFolderProblem(workingFolder, protectedFolders);
        return problem === undefined
          ? listSkills(profile, workingFolder, answer)
          : answer({ skills: [], unavailable: true });
      }
      case "list-new-chat-files": {
        const { workingFolder, folder } = message;
        const answer = (listing: FolderListing) => reply({ type: "new-chat-files", workingFolder, folder, ...listing });
        const problem = newWorkingFolderProblem(workingFolder, protectedFolders);
        if (problem !== undefined) return answer({ entries: [], unavailable: problem });
        return void listFolder(workingFolder, folder, protectedFolders).then(answer);
      }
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
        if (isSavedAlready(agent)) return reply({ type: "agent-saved", requestId });
        const saved = store.listAgents().find(({ id }) => id === agent.id);
        requireSelection(agent.profileId, agent, saved?.profileId === agent.profileId ? saved : undefined);
        store.saveAgent(agent);
        broadcast({ type: "agents", agents: store.listAgents() });
        return reply({ type: "agent-saved", requestId });
      }
      case "delete-agent":
        store.deleteAgent(message.agentId);
        return broadcast({ type: "agents", agents: store.listAgents() });
      default:
        message satisfies never;
    }
  }

  function describeProfiles(): ProfileDescriptions {
    const summaries = profiles.list().map(({ id, label, agent }): ProfileSummary => {
      const reading = limits.get(id);
      const signedOut = logins?.isSignedOut(id);
      return { id, label, agent, ...(reading && { limits: reading }), ...(signedOut && { signedOut }), ...models?.get(id) };
    });
    return { profiles: summaries, customProfiles: profiles.listCustom() };
  }

  function initMessage(): ServerMessage {
    const init = {
      type: "init",
      version: protocolVersion,
      serverStartedAt,
      folderPicker: true,
      ...describeProfiles(),
      supportedAgents: supportedAgents(),
      chats: store.listChats(),
      agents: store.listAgents(),
    } as const;
    return defaultWorkingFolder === undefined ? init : { ...init, defaultWorkingFolder };
  }

  function unusedChatOf({ requestId, ...wanted }: Extract<ClientMessage, { type: "create-chat" }>): Chat | undefined {
    const chat = store.getChat(createdChats.get(requestId) ?? "");
    const isSame =
      chat?.title === "" &&
      chat.profileId === wanted.profileId &&
      chat.workingFolder === wanted.workingFolder &&
      chat.model === wanted.model &&
      chat.effort === wanted.effort;
    return isSame ? chat : undefined;
  }

  function createChat({ profileId, workingFolder, model, effort }: Extract<ClientMessage, { type: "create-chat" }>): Chat {
    requireSelection(profileId, { model, effort });
    if (logins?.isSignedOut(profileId)) {
      throw new RequestError(`"${requireProfile(profileId).label}" is not signed in. Sign in with its CLI first.`);
    }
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

  function isSavedAlready(agent: NamedAgentInput): boolean {
    if (agent.id !== undefined) return false;
    return store.listAgents().some(
      (saved) =>
        saved.name === agent.name &&
        saved.profileId === agent.profileId &&
        saved.model === agent.model &&
        saved.effort === agent.effort &&
        (saved.description ?? "") === (agent.description?.trim() ?? "") &&
        (saved.instructions ?? "") === (agent.instructions?.trim() ?? ""),
    );
  }

  function deleteChat(chatId: string) {
    const { parent } = requireChat(chatId);
    if (parent !== undefined) throw new RequestError("Delete the main chat to delete this one.", parent.chatId);
    const subChatIds = store.listChats().filter((chat) => chat.parent?.chatId === chatId).map(({ id }) => id);
    const chatIds = [...subChatIds, chatId];
    if (chatIds.some((id) => turns.runningOrSurviving(id) !== undefined)) {
      throw new RequestError("Stop the running chat before deleting it.", chatId);
    }
    const imageNames = chatIds.flatMap((id) => store.listImages(id));
    store.deleteChat(chatId);
    images.remove(imageNames);
    resultFiles.remove(chatId);
    tasks.forget(chatId);
    automaticTurns.delete(chatId);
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

  function listSkills(profile: Profile, workingFolder: string, answer: (listing: SkillListing) => void) {
    const cached = skills?.cached(profile, workingFolder);
    if (cached) answer({ skills: cached });
    if (!skills) return answer({ skills: [], unavailable: true });
    void skills.refresh(profile, workingFolder).then((found) => {
      if (found && !sameSkills(found, cached)) answer({ skills: found });
      if (!found && !cached) answer({ skills: [], unavailable: true });
    });
  }

  function send({ chatId, prompt, requestId, images: imageNames }: SendMessage, client: Client) {
    const chat = requireChat(chatId);
    if (store.hasPrompt(chatId, requestId)) return sendHistory(chatId, client);
    if (chat.parent !== undefined) throw new RequestError("Only the main agent can write in this chat.", chatId);
    if (chat.queue?.some((message) => message.requestId === requestId)) return client.reply({ type: "chat", chat });
    const newMessage = { requestId, prompt, ...(imageNames && imageNames.length > 0 && { images: imageNames }) };
    if (!turns.has(chatId)) return beginMainTurn(chat, prompts.forMessage(chat, newMessage));
    if (prompt.trim() === "") throw emptyMessage(chatId);
    prompts.requireSendable(chat, newMessage);
    requireImages(images, chatId, imageNames);
    broadcast({ type: "chat", chat: store.queueMessage(chatId, newMessage) });
  }

  function sendQueued({ chatId, requestId }: QueuedMessageRequest) {
    const chat = requireChat(chatId);
    const message = chat.queue?.find((queued) => queued.requestId === requestId);
    if (message === undefined) throw notQueued(chatId);
    if (!turns.has(chatId)) return beginMainTurn(chat, prompts.forMessage(chat, message));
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
      if (turns.isRefusingNew()) holdQueue(chatId);
      else beginMainTurn(chat, prompts.forMessage(chat, next));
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

  function continueMainChat(chatId: string) {
    if (turns.isRefusingNew()) return;
    const chat = requireChat(chatId);
    const prompt = prompts.forResults(chat);
    if (prompt === undefined) return;
    if (automaticTurnsOf(chatId) < maxAutomaticTurns) return beginMainTurn(chat, prompt);
    tasks.keepFromContinuing(chatId);
    turns.record(chatId, { type: "error", message: pausedMessage });
  }

  function automaticTurnsOf(chatId: string): number {
    return automaticTurns.get(chatId) ?? 0;
  }

  function beginMainTurn(chat: Chat, { markReceived, ...prompt }: MainPrompt) {
    const chatId = chat.id;
    turns.begin(chat, {
      ...prompt,
      onEvent: tasks.mainEvent,
      onEnd({ reason }, isStopped) {
        if (reason === "completed") markReceived();
        tasks.mainTurnEnded(chatId, isStopped ? "stopped" : reason);
        if (isStopped || reason === "failed") holdQueue(chatId);
        else if (!sendNextQueued(chatId)) tasks.continueIfReady(chatId);
      },
    });
    automaticTurns.set(chatId, prompt.origin === "task-results" ? automaticTurnsOf(chatId) + 1 : 0);
  }

  function reportProblem(chatId: string, error: unknown) {
    broadcast({ type: "error", message: error instanceof Error ? error.message : String(error), chatId });
  }

  function stop(chatId: string) {
    requireChat(chatId);
    const turn = turns.runningOrSurviving(chatId);
    const hasWorkingAgents = tasks.isWorking(chatId);
    turns.markStopping(chatId);
    holdQueue(chatId);
    tasks.stopAll(chatId);
    if (turn === undefined && hasWorkingAgents) return;
    if (turn === undefined) throw new RequestError("This chat is not running.", chatId);
    void turn.stop();
  }

  function adapterOf({ profileId }: Chat): AgentAdapter | undefined {
    const profile = profiles.find(profileId);
    return profile && getAdapter(profile.agent);
  }

  function requireChat(chatId: string): Chat {
    const chat = store.getChat(chatId);
    if (chat === undefined) throw new RequestError(`Unknown chat "${chatId}".`, chatId);
    return chat;
  }

  function requireProfile(profileId: string, chatId?: string): Profile {
    const profile = profiles.find(profileId);
    if (profile === undefined) throw new RequestError(`The profile "${profileId}" is not available.`, chatId);
    return profile;
  }
}

function notQueued(chatId: string) {
  return new RequestError("This message is no longer waiting: it was sent or removed.", chatId);
}

function usableOption(value: string) {
  return value.trim() !== "" && !value.startsWith("-") && !value.includes("\0");
}

function sameSkills(found: AgentSkill[], cached: AgentSkill[] | undefined) {
  return cached !== undefined && JSON.stringify(found) === JSON.stringify(cached);
}

function chatIdOf(message: ChatMessage): string | undefined {
  return "chatId" in message ? message.chatId : undefined;
}

function historyMessage(chatId: string, { events, more }: EventPage, continues: boolean): ServerMessage {
  return { type: "history", chatId, events, ...(continues && { continues: true }), ...(more && { more: true }) };
}
