import { Square, X } from "lucide-react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { Chat } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { isConnected, profileOf, type AppState } from "./chat-state.ts";
import { Conversation } from "./conversation.tsx";
import { selectionLabel } from "./model-selection.ts";
import { ActionButton, Notice, RunningDot, RunStatus } from "./ui.tsx";

type SubChatModalProps = {
  chat: Chat;
  state: AppState;
  onStop(): void;
  onDismissNotice(): void;
  onClose(): void;
};

export function SubChatModal({ chat, state, onStop, onDismissNotice, onClose }: SubChatModalProps) {
  const profile = profileOf(state, chat);
  const label = profile?.label ?? chat.profileId;
  const running = chat.status === "running";
  const connected = isConnected(state);
  const notice = state.chatNotices[chat.id];
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-20 grid place-items-center bg-black/35 p-3 transition-opacity duration-150 [view-transition-name:overlay] data-entering:opacity-0 sm:p-6"
    >
      <Modal className="flex h-full max-h-[56rem] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-surface shadow-float transition-transform duration-200 ease-snappy data-entering:translate-y-3 data-entering:scale-98">
        <Dialog className="flex min-h-0 flex-1 flex-col outline-none">
          <header className="mx-auto flex w-full max-w-3xl shrink-0 items-center gap-3 px-4 pt-4 pb-2 sm:px-6">
            <span role="img" aria-label={label} title={label}><AgentLogo agent={profile?.agent} size={22} /></span>
            <div className="min-w-0 flex-1">
              <Heading slot="title" className="truncate text-[15px] font-semibold tracking-tight">
                {chat.parent?.agentName}
              </Heading>
              <p className="truncate text-[13px] text-faint">{selectionLabel(chat, profile?.models)} · read-only</p>
            </div>
            <RunStatus running={running} />
            {running && <RunningDot label="" />}
            {running && (
              <ActionButton variant="secondary" className="h-9!" isDisabled={!connected} onPress={onStop}>
                <Square size={11} fill="currentColor" />Stop
              </ActionButton>
            )}
            <ActionButton variant="icon" className="-mr-2" aria-label="Close" onPress={onClose}><X size={18} /></ActionButton>
          </header>
          {notice !== undefined && (
            <Notice message={notice} className="mx-auto w-[calc(100%-2rem)] max-w-180 shrink-0" onDismiss={onDismissNotice} />
          )}
          <Conversation chat={chat} state={state} />
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
