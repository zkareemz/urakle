import { useLayoutEffect, useMemo, useRef } from "react";
import { LoaderCircle, MessagesSquare } from "lucide-react";
import type { Chat } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import type { AppState } from "./chat-state.ts";
import { AgentText, EventItem, ToolList } from "./event-item.tsx";
import { MessageInput } from "./message-input.tsx";
import { selectionLabel } from "./model-selection.ts";
import { replyBlocks, transcript } from "./transcript.ts";

type ChatViewProps = {
  chat: Chat;
  state: AppState;
  initialDraft?: string;
  onDraftChange?(prompt: string): void;
  onSend(prompt: string): boolean;
  onDiscardSubmission(): void;
  onListFiles(folder: string): void;
  onStop(): void;
};

export function ChatView({ chat, state, initialDraft, onDraftChange, onSend, onDiscardSubmission, onListFiles, onStop }: ChatViewProps) {
  const events = state.histories[chat.id];
  const liveText = state.liveTexts[chat.id];
  const status = state.statuses[chat.id];
  const running = chat.status === "running";
  const profile = state.profiles.find(({ id }) => id === chat.profileId);
  const label = profile?.label ?? chat.profileId;
  const turns = useMemo(() => transcript(events ?? []), [events]);
  const history = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const latestPrompt = turns.at(-1)?.user?.seq;
  const previousPrompts = useMemo(() => turns.flatMap(({ user }) => user ? [user.prompt] : []), [turns]);

  useLayoutEffect(() => {
    const element = history.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    following.current = true;
  }, [latestPrompt]);

  useLayoutEffect(() => {
    const element = history.current;
    if (element && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [events, liveText, status]);

  return (
    <>
      <div
        ref={history}
        role="log"
        aria-label="Conversation"
        className="relative min-h-0 flex-1 overflow-y-auto"
        onScroll={({ currentTarget }) => {
          const { scrollHeight, scrollTop, clientHeight } = currentTarget;
          following.current = scrollHeight - scrollTop - clientHeight < 32;
        }}
      >
        <div aria-hidden className="pointer-events-none sticky top-0 z-10 -mb-6 h-6 bg-linear-to-b from-surface to-transparent" />
        <div ref={content} className="mx-auto flex min-h-full max-w-3xl flex-col gap-5 px-4 py-5 text-[15px] leading-6 wrap-anywhere sm:gap-7 sm:px-6 sm:py-7">
          {events === undefined && <p className="m-auto text-sm text-muted">Loading history…</p>}
          {events?.length === 0 && !running && (
            <div className="m-auto flex flex-col items-center gap-3 text-center">
              <MessagesSquare className="text-muted" size={28} strokeWidth={1.5} />
              <h2 className="text-xl font-semibold tracking-tight">Chat with {label}</h2>
              <p className="text-sm text-muted">Send a message to get started.</p>
            </div>
          )}
          {turns.map(({ user, reply }, index) => {
            const active = running && index === turns.length - 1;
            return (
              <div key={user?.seq ?? "initial"} className="flex flex-col gap-5">
                {user && (
                  <div className="max-w-[90%] self-end rounded-[20px] bg-soft px-4 py-2.5 whitespace-pre-wrap sm:max-w-[85%]">
                    <span className="sr-only">You: </span>{user.prompt}
                  </div>
                )}
                {(reply.length > 0 || active) && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                      <AgentLogo agent={profile?.agent} />{label}
                      {user?.model && (
                        <span className="text-xs font-normal text-muted" title={user.model}>
                          {selectionLabel(user, profile?.models)}
                        </span>
                      )}
                    </div>
                    {replyBlocks(reply).map((block) => block.kind === "tools"
                      ? <ToolList key={block.items[0]!.event.seq} items={block.items} />
                      : <EventItem key={block.item.event.seq} event={block.item.event} result={block.item.result} />)}
                    {active && liveText !== undefined && <AgentText text={liveText} streaming />}
                  </div>
                )}
              </div>
            );
          })}
          {turns.length === 0 && liveText && <AgentText text={liveText} streaming />}
          {(status || (running && !liveText && events)) && (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle size={15} className="motion-safe:animate-spin" />
              {status ?? "Working…"}
            </div>
          )}
        </div>
      </div>
      <MessageInput
        profile={label}
        agent={profile?.agent}
        initialDraft={initialDraft}
        onDraftChange={onDraftChange}
        previousPrompts={previousPrompts}
        selection={selectionLabel(chat, profile?.models)}
        submission={state.submissions[chat.id]}
        skills={state.skills[chat.id]}
        files={state.files[chat.id]}
        onListFiles={onListFiles}
        running={running}
        connected={state.connection === "open" && state.ready}
        onSend={onSend}
        onDiscardSubmission={onDiscardSubmission}
        onStop={onStop}
      />
    </>
  );
}
