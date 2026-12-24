import { randomUUID } from "node:crypto";
import type { Chat, ChatEvent, NamedAgent, TaskEndBody, TaskEventBody, TaskStartBody } from "@urakle/protocol";
import type { Store } from "@urakle/store";
import { RequestError } from "./request-error.ts";
import { chatStoppedMessage } from "./task-command.ts";
import { taskPrompt } from "./task-prompt.ts";
import {
  answerSeparator,
  createResultReader,
  fitAnswers,
  sizeInTerminal,
  sizeOf,
  type Answer,
  type Measure,
  type TaskResult,
} from "./task-result.ts";
import type { TurnEndBody } from "./turn.ts";

export type SubTurn = {
  prompt: string;
  sentPrompt: string;
  images?: string[];
  onEvent(event: ChatEvent): void;
  onEnd(end: TurnEndBody): void;
};

export type TaskOptions = {
  store: Store;
  command(chatId: string): string;
  isRunning(chatId: string): boolean;
  isStopping(chatId: string): boolean;
  leadingCommand(chat: Chat, prompt: string): string | undefined;
  maxShellOutputBytes(chat: Chat): number;
  saveResult(chatId: string, taskId: string, text: string): string;
  startSubTurn(subChat: Chat, turn: SubTurn): void;
  stopTurn(chatId: string): void;
  record(chatId: string, body: TaskEventBody): void;
  continueMainChat(chatId: string): void;
  reportProblem(chatId: string, error: unknown): void;
  waitLimitMs?: number;
};

export type TaskRequest = {
  chatId: string;
  agent: string;
  task: string;
  fresh: boolean;
  continues?: string;
  images?: string[];
};

export type ResultCarrier = "message" | "automatic-turn";

export type Results = { text: string; collect(): void };

export type Tasks = {
  list(chatId: string): string;
  run(request: TaskRequest): string;
  wait(chatId: string, taskIds: string[], cancelled?: AbortSignal): Promise<string>;
  started(chatId: string, taskId: string): string;
  uncollected(chatId: string, carrier: ResultCarrier, maxBytes: number): Results | undefined;
  mainEvent(event: ChatEvent): void;
  mainTurnEnded(chatId: string, reason: TurnEndBody["reason"]): void;
  continueIfReady(chatId: string): void;
  keepFromContinuing(chatId: string): void;
  isWorking(chatId: string): boolean;
  stopAll(chatId: string): void;
  forget(chatId: string): void;
};

export const defaultWaitLimitMs = 90_000;

type Task = {
  id: string;
  chatId: string;
  subChatId: string;
  agentName: string;
  result?: TaskResult;
  resultPath?: string;
  shownAnswers: Set<string>;
  isCollected: boolean;
  mayContinueChat: boolean;
};

const maxRunningTasks = 8;
const reservedShellBytes = 200;
const maxTitleLength = 80;
const maxListedTasks = 30;
const maxListedMessages = 30;

export function createTasks({
  store,
  command,
  isRunning,
  isStopping,
  leadingCommand,
  maxShellOutputBytes,
  saveResult,
  startSubTurn,
  stopTurn,
  record,
  continueMainChat,
  reportProblem,
  waitLimitMs = defaultWaitLimitMs,
}: TaskOptions): Tasks {
  const tasks = new Map<string, Task>();
  const watchers = new Set<() => void>();

  return {
    list(chatId) {
      requireMainTurn(chatId);
      const agents = store.listAgents().map(({ name, description }) => `#${name}${description ? `: ${description}` : ""}`);
      const given = store.listTasks(chatId).slice(-maxListedTasks);
      const earlier = given.map(({ taskId, agentName, task }) => `${taskId} #${agentName}: ${titleOf(task)}`);
      const messages = store.listMessagesWithImages(chatId).slice(-maxListedMessages);
      const images = messages.map((message) => `${message.images.join(", ")}: sent with "${titleOf(message.prompt)}"`);
      return [
        agents.length > 0 ? agents.join("\n") : "The user has not set up any named agents.",
        ...(images.length > 0 ? [`Images in this chat, newest last:\n${images.join("\n")}`] : []),
        ...(earlier.length > 0 ? [`Earlier tasks in this chat, newest last:\n${earlier.join("\n")}`] : []),
      ].join("\n\n");
    },
    run,
    wait,
    started(chatId, taskId) {
      const { agentName } = requireTask(chatId, taskId);
      return (
        `Task ${taskId} was given to #${agentName}. Get its result with: ${command(chatId)} wait ${taskId}\n` +
        `For follow-up work on it later: run ${agentName} --continue ${taskId}`
      );
    },
    uncollected,
    mainEvent(event) {
      if (event.type !== "tool-result") return;
      const output = event.output.replaceAll("\r\n", "\n");
      for (const task of tasksOf(event.chatId)) {
        if ([...task.shownAnswers].some((answer) => output.includes(answer))) task.isCollected = true;
      }
    },
    mainTurnEnded(chatId, reason) {
      if (reason === "stopped") stopAll(chatId);
      if (reason === "failed") keepFromContinuing(chatId);
      notify();
    },
    continueIfReady,
    keepFromContinuing,
    isWorking: (chatId) => runningTasks(chatId).length > 0,
    stopAll,
    forget(chatId) {
      for (const task of tasksOf(chatId)) tasks.delete(task.id);
    },
  };

  function run({ chatId, agent: name, task, fresh, continues, images: imageNames = [] }: TaskRequest): string {
    const mainChat = requireMainTurn(chatId);
    if (isStopping(chatId)) throw new RequestError(chatStoppedMessage, chatId);
    if (task.trim() === "") throw new RequestError("The task is empty.", chatId);
    if (fresh && continues !== undefined) throw new RequestError("Use either --new or --continue, not both.", chatId);
    const agent = store.listAgents().find((candidate) => candidate.name === name);
    const earlier = continues === undefined ? undefined : requireEarlierTask(chatId, name, continues);
    if (agent === undefined && earlier === undefined) {
      throw new RequestError(`There is no agent named #${name}. The agents are: ${agentNames()}.`, chatId);
    }
    const images = requireSentImages(chatId, imageNames);
    const running = runningTasks(chatId);
    if (running.length >= maxRunningTasks) {
      throw new RequestError(`${maxRunningTasks} tasks are already running. Wait for one to end first.`, chatId);
    }
    const existing = earlier ? store.getChat(earlier.subChatId) : fresh || !agent ? undefined : latestSubChat(mainChat, agent);
    const busy = running.find(({ subChatId }) => subChatId === existing?.id);
    if (busy !== undefined) {
      const alternative = earlier ? "" : `, or add --new to start a second #${name}`;
      throw new RequestError(`#${name} is still working on task ${busy.id}. Wait for it first${alternative}.`, chatId);
    }
    const subChat = existing ?? (agent && createSubChat(mainChat, agent, task));
    if (subChat === undefined) throw unknownTask(chatId, continues ?? "");
    const id = newTaskId(chatId);
    const reader = createResultReader();
    const lastBriefing = subChat.sessionId && store.getNoteHash(subChat.id);
    const { text, briefing } = taskPrompt(agent, task, lastBriefing, leadingCommand(subChat, task) !== undefined);
    try {
      startSubTurn(subChat, {
        prompt: task,
        sentPrompt: text,
        images,
        onEvent: reader.read,
        onEnd(end) {
          if (end.reason === "completed") rememberBriefing(subChat.id, briefing);
          endTask(id, reader.result(end), end, reader.images());
        },
      });
    } catch (error) {
      if (existing === undefined) store.deleteChat(subChat.id);
      throw error;
    }
    tasks.set(id, {
      id,
      chatId,
      subChatId: subChat.id,
      agentName: name,
      shownAnswers: new Set(),
      isCollected: false,
      mayContinueChat: true,
    });
    try {
      const start = { type: "task-started", taskId: id, agentName: name, subChatId: subChat.id, task } as const;
      record(chatId, images.length > 0 ? { ...start, images } : start);
    } catch (error) {
      stopTurn(subChat.id);
      throw error;
    }
    return id;
  }

  function requireEarlierTask(chatId: string, name: string, taskId: string): TaskStartBody {
    const earlier = store.listTasks(chatId).find((task) => task.taskId === taskId);
    if (earlier === undefined) throw unknownTask(chatId, taskId);
    if (earlier.agentName !== name) {
      throw new RequestError(
        `Task ${taskId} was done by #${earlier.agentName}, not #${name}. Use: run ${earlier.agentName} --continue ${taskId}`,
        chatId,
      );
    }
    return earlier;
  }

  function requireSentImages(chatId: string, names: string[]): string[] {
    const sent = new Set(store.listMessagesWithImages(chatId).flatMap(({ images }) => images));
    const unknown = names.find((name) => !sent.has(name));
    if (unknown === undefined) return [...new Set(names)];
    throw new RequestError(
      `There is no image ${unknown} in this chat. See the images of this chat with: ${command(chatId)} list\n` +
        "For any other image file, write its full path in the task instead.",
      chatId,
    );
  }

  function rememberBriefing(subChatId: string, briefing: string) {
    try {
      store.setNoteHash(subChatId, briefing);
    } catch (error) {
      reportProblem(subChatId, error);
    }
  }

  function agentNames(): string {
    return store.listAgents().map(({ name }) => `#${name}`).join(", ") || "none";
  }

  async function wait(chatId: string, taskIds: string[], cancelled?: AbortSignal): Promise<string> {
    const chat = requireMainTurn(chatId);
    const wanted = [...new Set(taskIds)].map((id) => requireTask(chatId, id));
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        watchers.delete(check);
        cancelled?.removeEventListener("abort", finish);
        resolve();
      };
      const check = () => {
        if (!isRunning(chatId) || wanted.every(({ result }) => result !== undefined)) finish();
      };
      const timer = setTimeout(finish, waitLimitMs);
      watchers.add(check);
      cancelled?.addEventListener("abort", finish);
      check();
    });
    requireMainTurn(chatId);
    const ended = wanted.filter(({ result }) => result !== undefined);
    const open = wanted.filter(({ result }) => result === undefined);
    const running = waitAgain(chatId, "Still running", open);
    const room = maxShellOutputBytes(chat) - reservedShellBytes - sizeInTerminal(running);
    let answers = answersWithin(ended, room, sizeInTerminal);
    if (answers.length < ended.length) {
      answers = answersWithin(ended, room - sizeInTerminal(waitAgain(chatId, notShown, ended)), sizeInTerminal);
    }
    answers.forEach((answer, index) => ended[index]!.shownAnswers.add(answer.trimEnd()));
    const left = waitAgain(chatId, notShown, ended.slice(answers.length));
    return [...answers, left, running].filter((part) => part !== "").join(answerSeparator);
  }

  function waitAgain(chatId: string, reason: string, unread: Task[]): string {
    if (unread.length === 0) return "";
    const names = unread.map(({ id, agentName }) => `${id} (#${agentName})`).join(", ");
    return `${reason}: ${names}. Get the results with: ${command(chatId)} wait ${unread.map(({ id }) => id).join(" ")}`;
  }

  function answersWithin(ended: Task[], maxBytes: number, measure: Measure): string[] {
    const whole = ended.map(wholeAnswer);
    if (measure(whole.join(answerSeparator)) <= maxBytes) return whole;
    ended.forEach(keepResult);
    return fitAnswers(ended.map(describeAnswer), maxBytes, measure);
  }

  function keepResult(task: Task) {
    const { id, chatId, result, resultPath } = task;
    if (!result?.text || resultPath !== undefined) return;
    try {
      task.resultPath = saveResult(chatId, id, result.text);
    } catch (error) {
      reportProblem(chatId, error);
    }
  }

  function endTask(id: string, result: TaskResult, end: TurnEndBody, images: string[]) {
    const task = tasks.get(id);
    if (task === undefined) return;
    task.result = result;
    try {
      record(task.chatId, { ...taskEnd(id, end), ...(images.length > 0 && { images }) });
    } catch (error) {
      reportProblem(task.chatId, error);
    }
    notify();
    continueIfReady(task.chatId);
  }

  function continueIfReady(chatId: string) {
    const continuing = tasksOf(chatId).filter(({ mayContinueChat }) => mayContinueChat);
    const isReady = continuing.every(({ result }) => result !== undefined) && continuing.some(({ isCollected }) => !isCollected);
    if (!isReady || isRunning(chatId)) return;
    try {
      continueMainChat(chatId);
    } catch (error) {
      keepFromContinuing(chatId);
      reportProblem(chatId, error);
    }
  }

  function uncollected(chatId: string, carrier: ResultCarrier, maxBytes: number): Results | undefined {
    const ended = tasksOf(chatId).filter(
      ({ result, isCollected, mayContinueChat }) =>
        result !== undefined && !isCollected && (mayContinueChat || carrier === "message"),
    );
    const answers = answersWithin(ended, maxBytes, sizeOf);
    if (answers.length === 0) return undefined;
    return {
      text: answers.join(answerSeparator),
      collect() {
        for (const task of ended.slice(0, answers.length)) task.isCollected = true;
      },
    };
  }

  function stopAll(chatId: string) {
    keepFromContinuing(chatId);
    for (const { subChatId } of runningTasks(chatId)) stopTurn(subChatId);
  }

  function keepFromContinuing(chatId: string) {
    for (const task of tasksOf(chatId)) task.mayContinueChat = false;
  }

  function notify() {
    for (const check of [...watchers]) check();
  }

  function requireMainTurn(chatId: string): Chat {
    const chat = store.getChat(chatId);
    if (chat === undefined) throw new RequestError("This chat does not exist.");
    if (chat.parent !== undefined) throw new RequestError("Only the main agent of a chat can give tasks to agents.");
    if (!isRunning(chatId)) throw new RequestError("The turn of this chat has ended, so it cannot use agents now.");
    return chat;
  }

  function requireTask(chatId: string, taskId: string): Task {
    const task = tasks.get(taskId);
    if (task?.chatId === chatId) return task;
    const earlier = store.listTasks(chatId).find((candidate) => candidate.taskId === taskId);
    if (earlier === undefined) throw unknownTask(chatId, taskId);
    throw new RequestError(
      `The result of task ${taskId} is no longer available, because urakle was restarted. ` +
        `Ask for it with: run ${earlier.agentName} --continue ${taskId}`,
      chatId,
    );
  }

  function unknownTask(chatId: string, taskId: string): RequestError {
    const isElsewhere = tasks.has(taskId);
    const reason = isElsewhere ? `Task ${taskId} belongs to another chat` : `There is no task ${taskId} in this chat`;
    return new RequestError(`${reason}. See the tasks of this chat with: ${command(chatId)} list`, chatId);
  }

  function describeAnswer(task: Task): Answer {
    const { id, agentName, result, resultPath } = task;
    const { reason = "failed", text = "", error = "" } = result ?? {};
    const followUp = `For follow-up work on it: run ${agentName} --continue ${id}`;
    const headline = `Task ${id} of #${agentName} ${outcomes[reason]}. ${followUp}\n${error && `${error}\n`}`;
    const place = resultPath === undefined ? "The user can read it in urakle." : `Read it in this file: ${resultPath}`;
    return {
      headline: headline + (text === "" ? "It gave no answer." : "Its answer:\n"),
      text,
      cutNotice: `\n[Cut here. The whole answer has ${text.length.toLocaleString("en-US")} characters. ${place}]`,
    };
  }

  function wholeAnswer(task: Task): string {
    const { headline, text } = describeAnswer(task);
    return headline + text;
  }

  function latestSubChat(mainChat: Chat, agent: NamedAgent): Chat | undefined {
    return store.listChats().find(
      ({ parent, profileId, model, effort }) =>
        parent?.chatId === mainChat.id &&
        parent.agentName === agent.name &&
        profileId === agent.profileId &&
        model === agent.model &&
        effort === agent.effort,
    );
  }

  function createSubChat({ id, workingFolder }: Chat, { name, profileId, model, effort }: NamedAgent, task: string) {
    const parent = { chatId: id, agentName: name };
    return store.createChat({ profileId, workingFolder, model, effort, title: titleOf(task), parent });
  }

  function tasksOf(chatId: string): Task[] {
    return [...tasks.values()].filter((task) => task.chatId === chatId);
  }

  function runningTasks(chatId: string): Task[] {
    return tasksOf(chatId).filter(({ result }) => result === undefined);
  }

  function newTaskId(chatId: string): string {
    const id = randomUUID().slice(0, 8);
    const isTaken = tasks.has(id) || store.listTasks(chatId).some(({ taskId }) => taskId === id);
    return isTaken ? newTaskId(chatId) : id;
  }
}

export function titleOf(text: string): string {
  const line = (text.trim().split("\n", 1)[0] ?? "").trimEnd();
  return line.length <= maxTitleLength ? line : `${line.slice(0, maxTitleLength - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

function taskEnd(taskId: string, end: TurnEndBody): TaskEndBody {
  if (end.reason !== "failed") return { type: "task-ended", taskId, reason: end.reason };
  return { type: "task-ended", taskId, reason: "failed", errorText: end.errorText };
}

const notShown = "Not shown yet, because the output would be too long";

const outcomes = {
  completed: "finished",
  stopped: "was stopped by the user before it finished",
  failed: "failed",
};
