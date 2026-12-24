import { useMemo } from "react";
import { Square } from "lucide-react";
import type { Chat, ClientMessage } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { isConnected, profileOf, skillsOf, subChatsOf, type Action, type AppState } from "./chat-state.ts";
import { Conversation } from "./conversation.tsx";
import { MessageInput, type InputDraft } from "./message-input.tsx";
import { selectionLabel } from "./model-selection.ts";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { QueuedMessages } from "./queued-messages.tsx";
import { ActionButton, panelSpace, RunningDot } from "./ui.tsx";

type ChatViewProps = {
  chat: Chat;
  state: AppState;
  dispatch(action: Action): void;
  send(message: ClientMessage): boolean;
  draft: InputDraft;
  onOpenSubChat(chatId: string): void;
};

export function ChatView({ chat, state, dispatch, send, draft, onOpenSubChat }: ChatViewProps) {
  const chatId = chat.id;
  const events = state.histories[chatId];
  const running = chat.status === "running";
  const connected = isConnected(state);
  const profile = profileOf(state, chat);
  const label = profile?.label ?? chat.profileId;
  const workingAgents = subChatsOf(state, chatId).filter(({ status }) => status === "running");
  const previousPrompts = useMemo(
    () => (events ?? []).flatMap((event) => event.type === "user" && event.origin === undefined ? [event.prompt] : []),
    [events],
  );
  const onStop = () => send({ type: "stop", chatId });

  function sendPrompt(message: OutgoingMessage): boolean {
    const requestId = state.submissions[chatId]?.requestId ?? crypto.randomUUID();
    const sent = send({ type: "send", requestId, chatId, ...message });
    if (sent) dispatch({ type: "prompt-sent", chatId, requestId, ...message });
    return sent;
  }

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
          onSend={(requestId) => send({ type: "send-queued", chatId, requestId })}
          onRemove={(requestId) => send({ type: "remove-queued", chatId, requestId })}
          skills={state.skills[chatId]?.list}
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
          autoFocus={state.submissions[chatId]?.status === "ready"}
          draft={draft}
          previousPrompts={previousPrompts}
          submission={state.submissions[chatId]}
          sources={{
            skills: skillsOf(state, chat),
            files: state.files[chatId],
            agents: state.agents,
            profiles: state.profiles,
            onListFiles: (folder) => send({ type: "list-files", chatId, folder }),
          }}
          running={running}
          enabled={connected}
          onSend={sendPrompt}
          onDiscardSubmission={() => dispatch({ type: "discard-submission", chatId })}
          onStop={onStop}
        />
      </div>
    </>
  );
}
