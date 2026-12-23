import { useMemo } from "react";
import { LoaderCircle, Square } from "lucide-react";
import type { Chat } from "@urakle/protocol";
import { subChatsOf, type AppState } from "./chat-state.ts";
import { Conversation } from "./conversation.tsx";
import { MessageInput } from "./message-input.tsx";
import { selectionLabel } from "./model-selection.ts";
import { QueuedMessages } from "./queued-messages.tsx";
import { ActionButton } from "./ui.tsx";

type ChatViewProps = {
  chat: Chat;
  state: AppState;
  initialDraft?: string;
  onDraftChange?(prompt: string): void;
  onSend(prompt: string): boolean;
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
  const connected = state.connection === "open" && state.ready;
  const profile = state.profiles.find(({ id }) => id === chat.profileId);
  const label = profile?.label ?? chat.profileId;
  const workingAgents = subChatsOf(state, chat.id).filter(({ status }) => status === "running");
  const previousPrompts = useMemo(
    () => (events ?? []).flatMap((event) => event.type === "user" && event.origin === undefined ? [event.prompt] : []),
    [events],
  );

  return (
    <>
      <Conversation chat={chat} state={state} onOpenSubChat={onOpenSubChat} />
      {!running && workingAgents.length > 0 && (
        <div className="relative z-10 mx-auto flex w-full max-w-3xl items-center gap-2 px-4 pb-2 text-sm text-muted sm:px-6" role="status">
          <LoaderCircle size={15} className="motion-safe:animate-spin" />
          <span className="min-w-0 flex-1 truncate">
            Still working: {workingAgents.map(({ parent }) => `#${parent?.agentName}`).join(", ")}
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
      />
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
        agents={state.agents}
        profiles={state.profiles}
        onListFiles={onListFiles}
        running={running}
        connected={connected}
        onSend={onSend}
        onDiscardSubmission={onDiscardSubmission}
        onStop={onStop}
      />
    </>
  );
}
