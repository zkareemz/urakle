import type { AgentAdapter, AgentOutput, AgentParser } from "@urakle/adapters";
import type {
  AgentLimits,
  Chat,
  Profile,
  PromptOrigin,
  ServerMessage,
  StoredEvent,
  StoredEventBody,
} from "@urakle/protocol";
import { run, type RunExit, type RunHandle } from "@urakle/runner";
import type { SavedChange, Store } from "@urakle/store";
import type { SavedImage } from "./images.ts";
import { maskSecrets } from "./mask-secrets.ts";
import { reportsRefusal } from "./task-command.ts";
import type { TurnImages, TurnImagesOptions } from "./turn-images.ts";

type ToolCallBody = Extract<StoredEventBody, { type: "tool-call" }>;

export type TurnEndBody = Extract<StoredEventBody, { type: "turn-end" }>;

const skippedLineMessage =
  "Part of the agent's output is missing here: it was too long for urakle to read.";

const endNotSavedMessage = (reason: string) =>
  `Could not save how this turn ended: ${reason}. The chat stays running until it is saved; press Stop to try again.`;

const sessionLostMessage =
  "The agent no longer has this conversation. Your next message starts a new one, without the earlier context.";

export type TurnOptions = {
  store: Store;
  chat: Chat;
  profile: Profile;
  adapter: AgentAdapter;
  prompt: string;
  sentPrompt?: string;
  images?: SavedImage[];
  requestId?: string;
  origin?: PromptOrigin;
  title?: string;
  isTaskCommand?(command: string): boolean;
  collectImages(show: TurnImagesOptions["show"]): TurnImages;
  publish(message: ServerMessage): void;
  onLimits(limits: AgentLimits): void;
  onEnd(end: TurnEndBody): void;
  runCommand?: typeof run;
};

export type Turn = {
  stop(): Promise<void>;
  survivedStop(): boolean;
  record(body: StoredEventBody): void;
};

export function startTurn({
  store,
  chat,
  profile,
  adapter,
  prompt,
  sentPrompt = prompt,
  images = [],
  requestId,
  origin,
  title,
  isTaskCommand,
  collectImages,
  publish,
  onLimits,
  onEnd,
  runCommand = run,
}: TurnOptions): Turn {
  const chatId = chat.id;
  let sessionId = chat.sessionId;
  let lastSeq = 0;
  let parser: AgentParser | undefined;
  let handle: RunHandle | undefined;
  let agentEnv: Record<string, string> = {};
  let endedWithReportedError = false;
  const reportedErrors: string[] = [];
  let failure: string | undefined;
  let ended = false;
  let unsavedEnd: TurnEndBody | undefined;
  let isStopping = false;
  const taskCallIds = new Set<string>();
  const agentImages = collectImages((names, place) => guard(() => void record({ type: "images", images: names, ...place })));

  const { model, effort } = chat;
  const imageNames = images.length > 0 ? images.map(({ name }) => name) : undefined;
  const userEvent = { type: "user", prompt, images: imageNames, requestId, model, effort, origin } as const;
  publishSaved(store.beginTurn(chatId, userEvent, title));
  try {
    const { input, ...command } = adapter.buildCommand({
      profile,
      prompt: sentPrompt,
      images,
      sessionId,
      model,
      effort,
    });
    agentEnv = command.env;
    parser = adapter.createParser({ env: agentEnv, onLimits });
    handle = runCommand({ ...command, cwd: chat.workingFolder, pipeStdin: true });
    handle.onLine((line) => guard(() => parser?.push(line).forEach(handleReportedOutput)));
    handle.onSkippedLine(() => guard(() => record({ type: "error", message: skippedLineMessage })));
    handle.onExit(finish);
    handle.writeInput(input);
    handle.endInput();
  } catch (error) {
    const errorText = describe(error);
    queueMicrotask(() => end(failedEnd(null, errorText)));
  }
  return { stop, survivedStop, record };

  async function stop() {
    isStopping = true;
    if (unsavedEnd !== undefined) {
      saveEnd(unsavedEnd);
      if (!survivedStop()) return;
    }
    await handle?.stop();
  }

  function survivedStop() {
    return handle?.survivedStop() ?? false;
  }

  function finish(exit: RunExit) {
    guard(() => parser?.flush?.({ stoppedByUser: exit.stoppedByUser }).forEach(handleOutput));
    agentImages.whenSaved(() => finishSaved(exit));
  }

  function finishSaved(exit: RunExit) {
    guard(() => forgetLostSession(exit));
    const { stoppedByUser, spawnError } = exit;
    if (stoppedByUser && spawnError !== null) attempt(() => record({ type: "error", message: spawnError }));
    end(failure === undefined ? turnEndBody(exit, exitExplanation(exit)) : failedEnd(exit.code, failure));
  }

  function forgetLostSession({ stderrTail }: RunExit) {
    if (chat.sessionId === undefined || sessionId !== chat.sessionId) return;
    const failureText = [...reportedErrors, stderrTail].join("\n");
    if (!adapter.isSessionNotFound?.(failureText, chat.sessionId)) return;
    sessionId = undefined;
    store.setSessionId(chatId, undefined);
    record({ type: "error", message: sessionLostMessage });
  }

  function exitExplanation({ stderrTail }: RunExit): string {
    if (endedWithReportedError) return "";
    return maskSecrets(stderrTail.trim(), { ...process.env, ...agentEnv });
  }

  function guard(step: () => void) {
    if (failure !== undefined) return;
    try {
      step();
    } catch (error) {
      failure = `The turn was stopped because of an internal error: ${describe(error)}`;
      void handle?.stop();
    }
  }

  function handleReportedOutput(output: AgentOutput) {
    endedWithReportedError = output.type === "error";
    if (output.type === "error") reportedErrors.push(output.message);
    handleOutput(output);
  }

  function handleOutput(body: AgentOutput) {
    if (body.type === "image") return agentImages.add(body, { afterSeq: lastSeq });
    if (body.type === "text-delta" || body.type === "status") {
      publish({ type: "event", event: { ...body, chatId, seq: lastSeq, timestamp: Date.now() } });
      return;
    }
    if (body.type === "session" && body.sessionId !== sessionId) {
      publishSaved(store.saveSession(chatId, body));
      sessionId = body.sessionId;
      return;
    }
    const { seq } = record(marked(body));
    if (body.type === "text") agentImages.addMentioned(body.text, { afterSeq: seq, messageId: body.messageId });
    if (body.type === "text-replaced") agentImages.withdraw(body.messageIds);
  }

  function marked(body: StoredEventBody): StoredEventBody {
    if (body.type === "tool-call") {
      if (!givesOnlyTasks(body)) return body;
      taskCallIds.add(body.callId);
      return { ...body, delegation: true };
    }
    if (body.type !== "tool-result" || !taskCallIds.has(body.callId)) return body;
    if (reportsRefusal(body.output)) return { ...body, isError: true };
    return body.isError && isStopping ? { ...body, interrupted: true } : body;
  }

  function givesOnlyTasks(call: ToolCallBody): boolean {
    try {
      const command = adapter.shellCommand?.(call);
      return command !== undefined && isTaskCommand?.(command) === true;
    } catch {
      return false;
    }
  }

  function record(body: StoredEventBody): StoredEvent {
    if (body.type === "task-ended") agentImages.markShown(body.images ?? []);
    const event = store.appendEvent(chatId, body);
    lastSeq = event.seq;
    publish({ type: "event", event });
    return event;
  }

  function publishSaved({ event, chat }: SavedChange) {
    lastSeq = event.seq;
    publish({ type: "event", event });
    publish({ type: "chat", chat });
  }

  function end(body: TurnEndBody) {
    if (ended) return;
    ended = true;
    saveEnd(body);
  }

  function saveEnd(body: TurnEndBody) {
    let saved: SavedChange;
    try {
      saved = store.endTurn(chatId, body);
    } catch (error) {
      unsavedEnd = body;
      publish({ type: "error", message: endNotSavedMessage(describe(error)), chatId });
      return;
    }
    unsavedEnd = undefined;
    publishSaved(saved);
    onEnd(body);
  }

  function attempt(step: () => void) {
    try {
      step();
    } catch (error) {
      publish({ type: "error", message: describe(error), chatId });
    }
  }
}

function failedEnd(exitCode: number | null, errorText: string): TurnEndBody {
  return { type: "turn-end", reason: "failed", exitCode, errorText };
}

function turnEndBody(exit: RunExit, explanation: string): TurnEndBody {
  if (exit.stoppedByUser) return { type: "turn-end", reason: "stopped", exitCode: exit.code };
  if (exit.spawnError !== null) return failedEnd(null, exit.spawnError);
  if (exit.code !== 0) return failedEnd(exit.code, explanation || exitText(exit));
  return { type: "turn-end", reason: "completed", exitCode: exit.code };
}

function exitText({ signal }: RunExit): string {
  return signal === null ? "" : `The agent was ended by signal ${signal}.`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
