import type { ChatEvent, ServerMessage } from "./index.ts";

type EventOf<Type extends ChatEvent["type"]> = Extract<ChatEvent, { type: Type }>;
type LiveMessage<Event> = { type: "event"; event: Event };
type HistoryMessage<Event> = { type: "history"; chatId: string; events: Event[] };

type IsServerMessage<Message> = [Message] extends [ServerMessage] ? true : false;
type Accepted<Message extends true> = Message;
type Rejected<Message extends false> = Message;

export type LiveMessagesAcceptEveryEvent = [
  Accepted<IsServerMessage<LiveMessage<EventOf<"text-delta">>>>,
  Accepted<IsServerMessage<LiveMessage<EventOf<"status">>>>,
  Accepted<IsServerMessage<LiveMessage<ChatEvent>>>,
];

export type HistoriesAcceptOnlyStoredEvents = [
  Rejected<IsServerMessage<HistoryMessage<EventOf<"text-delta">>>>,
  Rejected<IsServerMessage<HistoryMessage<EventOf<"status">>>>,
  Accepted<IsServerMessage<HistoryMessage<Exclude<ChatEvent, { type: "text-delta" | "status" }>>>>,
];
