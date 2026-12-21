import type { StoredEvent } from "@urakle/protocol";
import { withoutReplacedTexts } from "./chat-state.ts";

type UserMessage = Extract<StoredEvent, { type: "user" }>;
type ReplyEvent = Exclude<StoredEvent, { type: "user" | "session" | "text-replaced" }>;

export type ReplyItem = {
  event: ReplyEvent;
  result?: Extract<StoredEvent, { type: "tool-result" }>;
};

type Turn = {
  user?: UserMessage;
  reply: ReplyItem[];
};

export function transcript(events: StoredEvent[]): Turn[] {
  const turns: Turn[] = [];
  for (const event of withoutReplacedTexts(events)) {
    if (event.type === "session" || event.type === "text-replaced") continue;
    if (event.type === "user") {
      turns.push({ user: event, reply: [] });
      continue;
    }
    if (event.type === "turn-end" && event.reason === "completed") continue;
    let turn = turns.at(-1);
    if (!turn) {
      turn = { reply: [] };
      turns.push(turn);
    }
    const previous = turn.reply.at(-1);
    if (event.type === "tool-result" && previous?.event.type === "tool-call" &&
        previous.event.callId === event.callId && !previous.result) {
      previous.result = event;
    } else {
      turn.reply.push({ event });
    }
  }
  return turns;
}
