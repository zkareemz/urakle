import { useMemo } from "react";
import { Square } from "lucide-react";
import type { Chat } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { isConnected, profileOf, subChatsOf, type AppState } from "./chat-state.ts";
import { Conversation } from "./conversation.tsx";
import { MessageInput } from "./message-input.tsx";
import { selectionLabel } from "./model-selection.ts";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { QueuedMessages } from "./queued-messages.tsx";
import { ActionButton, panelSpace, RunningDot } from "./ui.tsx";

type ChatViewProps = {
  chat: Chat;
  state: AppState;
  initialDraft?: OutgoingMessage;
  onDraftChange?(message: OutgoingMessage): void;
  onSend(message: OutgoingMessage): boolean;
  onDiscardSubmission(): void;
  onListFiles(folder: string): void;
  onSendQueued(requestId: string): void;
  onRemoveQueued(requestId: string): void;
  onOpenSubChat(chatId: string): void;
  onStop(): void;
};

export function ChatView({
  chat,
  state,
  initialDraft,
  onDraftChange,
  onSend,
  onDiscardSubmission,
  onListFiles,
  onSendQueued,
  onRemoveQueued,
  onOpenSubChat,
  onStop,
}: ChatViewProps) {
  const events = state.histories[chat.id];
  const running = chat.status === "running";
  const connected = isConnected(state);
  const profile = profileOf(state, chat);
  const label = profile?.label ?? chat.profileId;
  const workingAgents = subChatsOf(state, chat.id).filter(({ status }) => status === "running");
  const previousPrompts = useMemo(
    () => (events ?? []).flatMap((event) => event.type === "user" && event.origin === undefined ? [event.prompt] : []),
    [events],
  );

  return (
    <>
      <Conversation chat={chat} state={state} onOpenSubChat={onOpenSubChat} />
      <div className={panelSpace}>
        {!running && workingAgents.length > 0 && (
          <div className="relative z-10 mx-auto flex w-full max-w-3xl items-center gap-2.5 px-4 pb-2 text-sm text-muted sm:px-6" role="status">
            <RunningDot label="" />
            <span className="min-w-0 flex-1 truncate">
              Still working: {workingAgents.map(({ parent }) => parent?.agentName).join(", ")}
            </span>
            <ActionButton variant="secondary" className="h-8!" isDisabled={!connected} onPress={onStop}>
              <Square size={11} fill="currentColor" />Stop
            </ActionButton>
          </div>
        )}
        <QueuedMessages
          messages={chat.queue ?? []}
          running={running}
          connected={connected}
          onSend={onSendQueued}
          onRemove={onRemoveQueued}
          skills={state.skills[chat.id]?.list}
          agents={state.agents}
          profiles={state.profiles}
        />
        <MessageInput
          choice={(
            <span className="mr-1 flex min-w-0 items-center gap-2 px-1 text-muted" title={label}>
              <AgentLogo agent={profile?.agent} size={17} />
              <span className="sr-only">{label}</span>
              <span className="truncate">{selectionLabel(chat, profile?.models)}</span>
            </span>
          )}
          placeholder={events?.length === 0 ? "Message the agent" : undefined}
          autoFocus={state.submissions[chat.id]?.status === "ready"}
          initialDraft={initialDraft}
          onDraftChange={onDraftChange}
          previousPrompts={previousPrompts}
          submission={state.submissions[chat.id]}
          skills={state.skills[chat.id]}
          files={state.files[chat.id]}
          agents={state.agents}
          profiles={state.profiles}
          onListFiles={onListFiles}
          running={running}
          enabled={connected}
          onSend={onSend}
          onDiscardSubmission={onDiscardSubmission}
          onStop={onStop}
        />
      </div>
    </>
  );
}
