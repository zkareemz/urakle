import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bot } from "lucide-react";
import type { Chat } from "@urakle/protocol";
import { profileOf, type AppState } from "./chat-state.ts";
import { ErrorBoundary, UnshownPart } from "./error-boundary.tsx";
import { AgentText, EventItem, ToolList } from "./event-item.tsx";
import { ImageStrip } from "./image-strip.tsx";
import type { MentionSources } from "./mention-chip.tsx";
import { MessageText } from "./message-text.tsx";
import { attachedImages } from "./outgoing-message.ts";
import { TaskLine } from "./task-line.tsx";
import { replyBlocks, transcript, type ReplyItem, type UserMessage } from "./transcript.ts";
import { panelSpace, RunningDot } from "./ui.tsx";

type ConversationProps = {
  chat: Chat;
  state: AppState;
  onOpenSubChat?(chatId: string): void;
};

export function Conversation({ chat, state, onOpenSubChat }: ConversationProps) {
  const events = state.histories[chat.id];
  const liveText = state.liveTexts[chat.id];
  const status = state.statuses[chat.id];
  const running = chat.status === "running";
  const profile = profileOf(state, chat);
  const label = profile?.label ?? chat.profileId;
  const turns = useMemo(() => transcript(events ?? []), [events]);
  const history = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastScrollTop = useRef(0);
  const openSubChat = useRef(onOpenSubChat);
  const latestPrompt = turns.at(-1)?.user?.seq;
  const submission = state.submissions[chat.id];
  const sending = submission !== undefined && submission.status !== "not-sent";
  const loaded = events !== undefined;
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!loaded) return setLive(false);
    const frame = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(frame);
  }, [loaded]);

  useLayoutEffect(() => {
    openSubChat.current = onOpenSubChat;
  });

  const agents = useMemo(() => {
    const kinds = new Map(state.profiles.map(({ id, agent }) => [id, agent]));
    return new Map(state.chats.map(({ id, profileId }) => [id, kinds.get(profileId)]));
  }, [state.profiles, state.chats]);

  const renderTask = useCallback(
    (item: ReplyItem) => (
      <TaskLine
        item={item}
        agent={item.event.type === "task-started" ? agents.get(item.event.subChatId) : undefined}
        onOpen={(chatId) => openSubChat.current?.(chatId)}
      />
    ),
    [agents],
  );
  const showsProgress = liveText !== undefined || isWorking(turns.at(-1)?.reply ?? []);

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
    <div
      ref={history}
      role="log"
      aria-label="Conversation"
      data-settled={live ? undefined : false}
      className={`relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] ${panelSpace}`}
      onScroll={({ currentTarget }) => {
        const { scrollHeight, scrollTop, clientHeight } = currentTarget;
        const isAtEnd = scrollHeight - scrollTop - clientHeight < 32;
        if (isAtEnd || scrollTop < lastScrollTop.current) following.current = isAtEnd;
        lastScrollTop.current = scrollTop;
      }}
    >
      <div aria-hidden className="pointer-events-none sticky top-0 z-10 -mb-6 h-6 bg-linear-to-b from-surface to-transparent" />
      <div ref={content} className="mx-auto flex min-h-full max-w-3xl flex-col gap-7 px-4 pt-3 pb-6 text-[15px] leading-6 wrap-anywhere sm:px-6">
        {events === undefined && !sending && <p className="appear-late m-auto text-sm text-muted">Loading history…</p>}
        {events?.length === 0 && !running && !sending && (
          <div className="m-auto space-y-1.5 text-center">
            <h2 className="text-2xl font-medium tracking-tight">Chat with {label}</h2>
            {!chat.parent && <p className="text-muted">Send a message to get started.</p>}
          </div>
        )}
        {turns.map(({ user, reply }, index) => {
          const active = running && index === turns.length - 1;
          return (
            <div key={user?.seq ?? "initial"} className="flex flex-col gap-4">
              {user && (
                <ErrorBoundary fallback={<UnshownPart />}>
                  <Prompt message={user} skills={state.skills[chat.id]?.list} agents={state.agents} profiles={state.profiles} />
                </ErrorBoundary>
              )}
              {(reply.length > 0 || active) && (
                <div className="space-y-3">
                  <span className="sr-only">{label}:</span>
                  {replyBlocks(reply).map((block, position, blocks) => (
                    <ErrorBoundary
                      key={block.kind === "tools" ? block.items[0]!.event.seq : block.item.event.seq}
                      fallback={<UnshownPart />}
                    >
                      {block.kind === "tools"
                        ? <ToolList items={block.items} running={active && position === blocks.length - 1} renderTask={renderTask} />
                        : <EventItem {...block.item} />}
                    </ErrorBoundary>
                  ))}
                  {active && liveText !== undefined && <AgentText text={liveText} streaming />}
                </div>
              )}
            </div>
          );
        })}
        {turns.length === 0 && liveText && <AgentText text={liveText} streaming />}
        {(status || (running && !showsProgress && events)) && (
          <div role="status" className="enter flex items-center gap-2.5 text-sm text-muted">
            <RunningDot label="" />
            {status ?? "Working…"}
          </div>
        )}
      </div>
    </div>
  );
}

function isWorking(reply: ReplyItem[]): boolean {
  const last = reply.at(-1);
  if (last?.event.type === "tool-call" && last.result === undefined) return true;
  return reply.some(({ event, taskEnd }) => event.type === "task-started" && taskEnd === undefined);
}

function Prompt({ message, ...sources }: MentionSources & { message: UserMessage }) {
  if (message.origin === "task-results") {
    return (
      <details className="enter text-sm text-muted">
        <summary className="flex items-center gap-2 [&::-webkit-details-marker]:hidden">
          <Bot size={15} />Agent results sent to continue the work
        </summary>
        <p className="mt-2 rounded-xl bg-soft px-4 py-3 text-xs leading-5 whitespace-pre-wrap">{message.prompt}</p>
      </details>
    );
  }
  const isFromMainAgent = message.origin === "main-agent";
  return (
    <div className="enter max-w-[90%] self-end rounded-[18px] bg-soft px-4 py-2.5 whitespace-pre-wrap sm:max-w-[82%]">
      {isFromMainAgent
        ? <span className="mb-1 block text-xs text-faint">Main agent</span>
        : <span className="sr-only">You: </span>}
      <ImageStrip images={attachedImages(message.images)} className="mt-1 mb-2" />
      {isFromMainAgent ? message.prompt : <MessageText prompt={message.prompt} {...sources} />}
    </div>
  );
}
