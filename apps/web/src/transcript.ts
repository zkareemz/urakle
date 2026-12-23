import type { StoredEvent } from "@urakle/protocol";
import { withoutReplacedTexts } from "./chat-state.ts";

export type UserMessage = Extract<StoredEvent, { type: "user" }>;
type ToolCall = Extract<StoredEvent, { type: "tool-call" }>;
type TaskEnd = Extract<StoredEvent, { type: "task-ended" }>;
type ReplyEvent = Exclude<StoredEvent, { type: "user" | "session" | "text-replaced" | "task-ended" }>;

export type ReplyItem = {
  event: ReplyEvent;
  result?: Extract<StoredEvent, { type: "tool-result" }>;
  taskEnd?: TaskEnd;
};

type Turn = {
  user?: UserMessage;
  reply: ReplyItem[];
};

export function transcript(events: StoredEvent[]): Turn[] {
  const turns: Turn[] = [];
  const tasks = new Map<string, ReplyItem>();
  let delegations = new Map<string, ToolCall>();
  for (const event of withoutReplacedTexts(events)) {
    if (event.type === "session" || event.type === "text-replaced") continue;
    if (event.type === "user") {
      turns.push({ user: event, reply: [] });
      delegations = new Map();
      continue;
    }
    if (event.type === "turn-end" && event.reason === "completed") continue;
    if (event.type === "tool-call" && event.delegation) {
      delegations.set(event.callId, event);
      continue;
    }
    if (event.type === "task-ended") {
      const task = tasks.get(event.taskId);
      if (task) task.taskEnd = event;
      continue;
    }
    let turn = turns.at(-1);
    if (!turn) {
      turn = { reply: [] };
      turns.push(turn);
    }
    const delegation = event.type === "tool-result" ? delegations.get(event.callId) : undefined;
    if (delegation && event.type === "tool-result") {
      delegations.delete(event.callId);
      if (event.isError && !event.interrupted) turn.reply.push({ event: delegation, result: event });
      continue;
    }
    const previous = turn.reply.at(-1);
    if (event.type === "tool-result" && previous?.event.type === "tool-call" &&
        previous.event.callId === event.callId && !previous.result) {
      previous.result = event;
      continue;
    }
    const item: ReplyItem = { event };
    if (event.type === "task-started") tasks.set(event.taskId, item);
    turn.reply.push(item);
  }
  return turns;
}

export type ReplyBlock =
  | { kind: "tools"; items: ReplyItem[] }
  | { kind: "item"; item: ReplyItem };

const toolEvents = new Set<ReplyEvent["type"]>(["tool-call", "tool-result", "task-started"]);

export function replyBlocks(reply: ReplyItem[]): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  for (const item of reply) {
    const isTool = toolEvents.has(item.event.type);
    const previous = blocks.at(-1);
    if (!isTool) blocks.push({ kind: "item", item });
    else if (previous?.kind === "tools") previous.items.push(item);
    else blocks.push({ kind: "tools", items: [item] });
  }
  return blocks;
}
