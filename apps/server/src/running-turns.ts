import { getAdapter } from "@urakle/adapters";
import type { Chat, ChatEvent, Profile, PromptOrigin, ServerMessage, StoredEventBody } from "@urakle/protocol";
import type { run } from "@urakle/runner";
import type { Store } from "@urakle/store";
import type { AgentHelper } from "./agent-note.ts";
import { createImageFiles } from "./image-files.ts";
import { requireImages, type Images } from "./images.ts";
import type { LimitsMonitor } from "./limits.ts";
import { RequestError } from "./request-error.ts";
import { runsOnlyTaskCommands } from "./task-command.ts";
import { titleOf } from "./tasks.ts";
import { startTurn, type Turn, type TurnEndBody } from "./turn.ts";
import { createTurnImages } from "./turn-images.ts";
import { protectedFolderProblem } from "./working-folder.ts";

export type NewTurn = {
  prompt: string;
  sentPrompt?: string;
  images?: string[];
  requestId?: string;
  origin?: PromptOrigin;
  onEvent?(event: ChatEvent): void;
  onEnd?(end: TurnEndBody, isStopped: boolean): void;
};

export type RunningTurnsOptions = {
  store: Store;
  limits: LimitsMonitor;
  images: Images;
  protectedFolders: string[];
  helper?: AgentHelper;
  runCommand?: typeof run;
  requireProfile(profileId: string, chatId: string): Profile;
  broadcast(message: ServerMessage): void;
};

export type RunningTurns = {
  has(chatId: string): boolean;
  runningOrSurviving(chatId: string): Turn | undefined;
  begin(chat: Chat, turn: NewTurn): void;
  stop(chatId: string): void;
  markStopping(chatId: string): void;
  isStopping(chatId: string): boolean;
  record(chatId: string, body: StoredEventBody): void;
  refuseNew(): void;
  isRefusingNew(): boolean;
};

export const maxRunningTurns = 50;

const survivorMessage =
  "Your message was not sent: the agent from the last turn could not be stopped and is still running. " +
  "urakle is trying to stop it again. Wait a few seconds, then send your message again.";

export function createRunningTurns({
  store,
  limits,
  images,
  protectedFolders,
  helper,
  runCommand,
  requireProfile,
  broadcast,
}: RunningTurnsOptions): RunningTurns {
  const turns = new Map<string, Turn>();
  const survivors = new Map<string, Turn>();
  const stoppingChats = new Set<string>();
  const files = createImageFiles(protectedFolders);
  const shutdown = new AbortController();

  return {
    has: (chatId) => turns.has(chatId),
    runningOrSurviving: (chatId) => turns.get(chatId) ?? survivingTurn(chatId),
    begin,
    stop: (chatId) => void turns.get(chatId)?.stop(),
    markStopping(chatId) {
      if (turns.has(chatId)) stoppingChats.add(chatId);
    },
    isStopping: (chatId) => stoppingChats.has(chatId),
    record(chatId, body) {
      const turn = turns.get(chatId);
      if (turn !== undefined) return turn.record(body);
      broadcast({ type: "event", event: store.appendEvent(chatId, body) });
    },
    refuseNew: () => shutdown.abort(),
    isRefusingNew: () => shutdown.signal.aborted,
  };

  function begin(chat: Chat, { prompt, sentPrompt, images: imageNames, requestId, origin, onEvent, onEnd }: NewTurn) {
    const chatId = chat.id;
    if (shutdown.signal.aborted) throw new RequestError("urakle is stopping.", chatId);
    if (turns.has(chatId)) {
      throw new RequestError("This chat is already running. Stop it or wait for it to finish.", chatId);
    }
    const survivor = survivingTurn(chatId);
    if (survivor !== undefined) {
      void survivor.stop();
      throw new RequestError(survivorMessage, chatId);
    }
    if (prompt.trim() === "") throw emptyMessage(chatId);
    if (turns.size >= maxRunningTurns) {
      throw new RequestError(`${maxRunningTurns} agents are already working at the same time. Wait until one is done or stop one, then try again.`, chatId);
    }
    const profile = requireProfile(chat.profileId, chatId);
    const adapter = getAdapter(profile.agent);
    if (adapter === undefined) throw new RequestError(`No adapter for agent "${profile.agent}".`, chatId);
    const problem = protectedFolderProblem(chat.workingFolder, protectedFolders);
    if (problem !== undefined) throw new RequestError(problem, chatId);

    const savedImages = requireImages(images, chatId, imageNames);

    const turn = startTurn({
      store,
      chat,
      profile,
      adapter,
      prompt,
      sentPrompt,
      images: savedImages,
      requestId,
      origin,
      title: chat.title === "" && origin === undefined ? titleOf(prompt) : undefined,
      isTaskCommand:
        helper && chat.parent === undefined
          ? (command) => runsOnlyTaskCommands(command, helper.command(chatId))
          : undefined,
      collectImages: (show) => createTurnImages({ images, files, chat, shutdown: shutdown.signal, show }),
      publish(message) {
        broadcast(message);
        if (message.type === "event") onEvent?.(message.event);
      },
      onLimits: (update) => limits.update(profile, update),
      runCommand,
      onEnd(end) {
        turns.delete(chatId);
        if (turn.survivedStop()) survivors.set(chatId, turn);
        void limits.refresh(profile);
        const isStopped = stoppingChats.delete(chatId) || end.reason === "stopped";
        onEnd?.(end, isStopped);
      },
    });
    turns.set(chatId, turn);
  }

  function survivingTurn(chatId: string): Turn | undefined {
    const turn = survivors.get(chatId);
    if (turn?.survivedStop()) return turn;
    survivors.delete(chatId);
    return undefined;
  }
}

export function emptyMessage(chatId: string): RequestError {
  return new RequestError("The message is empty.", chatId);
}
