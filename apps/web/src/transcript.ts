import type { StoredEvent } from "@urakle/protocol";
import { withoutReplacedTexts } from "./chat-state.ts";

export type UserMessage = Extract<StoredEvent, { type: "user" }>;
type ToolCall = Extract<StoredEvent, { type: "tool-call" }>;
type ImagesEvent = Extract<StoredEvent, { type: "images" }>;
type TaskEnd = Extract<StoredEvent, { type: "task-ended" }>;
type ReplyEvent = Exclude<StoredEvent, { type: "user" | "session" | "text-replaced" | "task-ended" }>;

export type ReplyItem = {
  event: ReplyEvent;
  result?: Extract<StoredEvent, { type: "tool-result" }>;
  taskEnd?: TaskEnd;
  images?: string[];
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
    if (event.type === "images" && event.callId !== undefined) {
      const { callId, images } = event;
      const tool = turn.reply.findLast(({ event }) => isToolEvent(event) && event.callId === callId);
      if (tool) tool.images = [...new Set([...(tool.images ?? []), ...images])];
      continue;
    }
    if (event.type === "images") {
      addReplyImages(turn.reply, event);
      continue;
    }
    const item: ReplyItem = { event };
    if (event.type === "task-started") tasks.set(event.taskId, item);
    turn.reply.push(item);
  }
  return turns;
}

function addReplyImages(reply: ReplyItem[], event: ImagesEvent): void {
  const place = Math.min(endOfPartUpTo(reply, positionOf(event)), endBeforeOpenCalls(reply));
  const previous = reply[place - 1];
  if (previous?.event.type === "images") previous.images = [...new Set([...(previous.images ?? []), ...event.images])];
  else reply.splice(place, 0, { event, images: event.images });
}

function endOfPartUpTo(reply: ReplyItem[], position: number): number {
  return reply.findLastIndex(({ event }) => positionOf(event) <= position) + 1;
}

function endBeforeOpenCalls(reply: ReplyItem[]): number {
  return reply.findLastIndex(({ event, result }) => event.type !== "tool-call" || result !== undefined) + 1;
}

function positionOf(event: ReplyEvent): number {
  return event.type === "images" ? (event.afterSeq ?? event.seq) : event.seq;
}

function isToolEvent(event: ReplyEvent): event is Extract<ReplyEvent, { type: "tool-call" | "tool-result" }> {
  return event.type === "tool-call" || event.type === "tool-result";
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
