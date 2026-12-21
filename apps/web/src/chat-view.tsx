import { useEffect, useRef } from "react";
import type { Chat } from "@urakle/protocol";
import { chatName, profileLabel, withoutReplacedTexts, type AppState } from "./chat-state.ts";
import { EventItem } from "./event-item.tsx";
import { MessageInput } from "./message-input.tsx";

export type ChatViewProps = {
  chat: Chat;
  state: AppState;
  onSend(prompt: string): boolean;
  onStop(): void;
};

export function ChatView({ chat, state, onSend, onStop }: ChatViewProps) {
  const events = state.histories[chat.id];
  const liveText = state.liveTexts[chat.id];
  const status = state.statuses[chat.id];
  const running = chat.status === "running";
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [events?.length, liveText, status]);

  return (
    <section className="chat-view">
      <header className="chat-header">
        <h1>{chatName(chat)}</h1>
        <div className="chat-header-meta">
          <span>{profileLabel(state, chat.profileId)}</span>
          <span className="folder">{chat.workingFolder}</span>
          <span className={running ? "status running" : "status"}>{running ? "Running" : "Idle"}</span>
        </div>
      </header>
      <div className="events">
        {events === undefined && <p className="hint">Loading history…</p>}
        {events?.length === 0 && <p className="hint">No messages yet. Say something to the agent.</p>}
        {events && withoutReplacedTexts(events).map((event) => <EventItem key={event.seq} event={event} />)}
        {liveText !== undefined && <div className="event agent-text live">{liveText}</div>}
        {status !== undefined && (
          <div className="event agent-status" role="status">
            {status}
          </div>
        )}
        <div ref={end} />
      </div>
      <MessageInput
        running={running}
        connected={state.connection === "open" && state.ready}
        onSend={onSend}
        onStop={onStop}
      />
    </section>
  );
}
