import type { AgentAdapter, AgentParser } from "@urakle/adapters";
import type { AgentEventBody, AgentLimits, Chat, Profile, ServerMessage } from "@urakle/protocol";
import { run, type RunExit, type RunHandle } from "@urakle/runner";
import type { Store, StoredEventBody } from "@urakle/store";
import { maskSecrets } from "./mask-secrets.ts";

type TurnEndBody = Extract<StoredEventBody, { type: "turn-end" }>;

const skippedLineMessage =
  "Part of the agent's output is missing here: it was too long for urakle to read.";

const sessionLostMessage =
  "The agent no longer has this conversation. Your next message starts a new one, without the earlier context.";

export type TurnOptions = {
  store: Store;
  chat: Chat;
  profile: Profile;
  adapter: AgentAdapter;
  prompt: string;
  publish(message: ServerMessage): void;
  onLimits(limits: AgentLimits): void;
  onEnd(): void;
};

export type Turn = {
  stop(): Promise<void>;
};

export function startTurn({ store, chat, profile, adapter, prompt, publish, onLimits, onEnd }: TurnOptions): Turn {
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

  record({ type: "user", prompt });
  try {
    setStatus("running");
    const command = adapter.buildCommand({ profile, prompt, sessionId });
    agentEnv = command.env;
    parser = adapter.createParser(onLimits);
    handle = run({ command: command.command, args: command.args, env: command.env, cwd: chat.workingFolder });
    handle.onLine((line) => guard(() => parser?.push(line).forEach(handleReportedEvent)));
    handle.onSkippedLine(() => guard(() => record({ type: "error", message: skippedLineMessage })));
    handle.onExit(finish);
  } catch (error) {
    const errorText = describe(error);
    queueMicrotask(() => end(failedEnd(null, errorText)));
  }
  return { stop: async () => handle?.stop() };

  function finish(exit: RunExit) {
    guard(() => parser?.flush?.({ stoppedByUser: exit.stoppedByUser }).forEach(handleEvent));
    guard(() => forgetLostSession(exit));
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
    const irrelevantLines = adapter.irrelevantStderrLines ?? [];
    const lines = stderrTail.split("\n").filter((line) => !irrelevantLines.some((pattern) => pattern.test(line)));
    return maskSecrets(lines.join("\n").trim(), { ...process.env, ...agentEnv });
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

  function handleReportedEvent(body: AgentEventBody) {
    endedWithReportedError = body.type === "error";
    if (body.type === "error") reportedErrors.push(body.message);
    handleEvent(body);
  }

  function handleEvent(body: AgentEventBody) {
    if (body.type === "text-delta" || body.type === "status") {
      publish({ type: "event", event: { ...body, chatId, seq: lastSeq, timestamp: Date.now() } });
      return;
    }
    record(body);
    if (body.type === "session" && body.sessionId !== sessionId) {
      sessionId = body.sessionId;
      store.setSessionId(chatId, sessionId);
    }
  }

  function record(body: StoredEventBody) {
    const event = store.appendEvent(chatId, body);
    lastSeq = event.seq;
    publish({ type: "event", event });
  }

  function end(body: TurnEndBody) {
    if (ended) return;
    ended = true;
    attempt(() => record(body));
    onEnd();
    attempt(() => setStatus("idle"));
  }

  function attempt(step: () => void) {
    try {
      step();
    } catch (error) {
      publish({ type: "error", message: describe(error), chatId });
    }
  }

  function setStatus(status: Chat["status"]) {
    store.setStatus(chatId, status);
    const updated = store.getChat(chatId);
    if (updated) publish({ type: "chat", chat: updated });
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
