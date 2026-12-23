import { Square, X } from "lucide-react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { Chat } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import type { AppState } from "./chat-state.ts";
import { Conversation } from "./conversation.tsx";
import { selectionLabel } from "./model-selection.ts";
import { ActionButton, RunStatus } from "./ui.tsx";

type SubChatModalProps = {
  chat: Chat;
  state: AppState;
  onStop(): void;
  onClose(): void;
};

export function SubChatModal({ chat, state, onStop, onClose }: SubChatModalProps) {
  const profile = state.profiles.find(({ id }) => id === chat.profileId);
  const label = profile?.label ?? chat.profileId;
  const running = chat.status === "running";
  const connected = state.connection === "open" && state.ready;
  const problem = state.notice?.chatId === chat.id ? state.notice.message : undefined;
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-20 grid place-items-center bg-black/35 p-3 sm:p-6"
    >
      <Modal className="flex h-full max-h-[56rem] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
        <Dialog className="flex min-h-0 flex-1 flex-col outline-none">
          <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-6">
            <span role="img" aria-label={label} title={label}><AgentLogo agent={profile?.agent} size={22} /></span>
            <div className="min-w-0 flex-1">
              <Heading slot="title" className="truncate text-[15px] font-semibold tracking-tight">
                #{chat.parent?.agentName}
              </Heading>
              <p className="truncate text-xs text-muted">{selectionLabel(chat, profile?.models)} · read-only</p>
            </div>
            <RunStatus running={running} />
            {running && (
              <ActionButton variant="secondary" className="h-9" isDisabled={!connected} onPress={onStop}>
                <Square size={11} fill="currentColor" />Stop
              </ActionButton>
            )}
            <ActionButton variant="icon" aria-label="Close" onPress={onClose}><X size={18} /></ActionButton>
          </header>
          {problem && <p role="alert" className="bg-danger-soft px-6 py-2 text-sm text-danger wrap-anywhere">{problem}</p>}
          <Conversation chat={chat} state={state} />
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
