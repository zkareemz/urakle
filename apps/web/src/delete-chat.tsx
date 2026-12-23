import { Trash2 } from "lucide-react";
import { Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { Chat } from "@urakle/protocol";
import { chatName } from "./chat-state.ts";
import { ActionButton } from "./ui.tsx";

type DeleteChatProps = {
  chat: Chat;
  subChats: readonly Chat[];
  connected: boolean;
  onDelete(): boolean;
};

export function DeleteChat({ chat, subChats, connected, onDelete }: DeleteChatProps) {
  const running = [chat, ...subChats].some(({ status }) => status === "running");
  const disabled = running || !connected;
  const reason = running ? "Stop the chat and its agents before deleting it." : "Reconnect to delete this chat.";

  return (
    <DialogTrigger>
      <ActionButton variant="icon" aria-label="Delete chat" isDisabled={disabled} className="-mr-2 data-hovered:text-danger">
        <Trash2 size={17} strokeWidth={1.75} />
      </ActionButton>
      <ModalOverlay isDismissable className="fixed inset-0 z-20 grid place-items-center bg-black/35 p-4 transition-opacity duration-150 data-entering:opacity-0 data-exiting:opacity-0">
        <Modal className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-float shadow-float transition-transform duration-150 ease-snappy data-entering:scale-96 data-exiting:scale-98">
          <Dialog role="alertdialog" className="space-y-4 p-6 outline-none">
            {({ close }) => (
              <>
                <Heading slot="title" className="text-lg font-semibold tracking-tight">Delete chat?</Heading>
                <div className="space-y-1 wrap-anywhere">
                  <p className="text-sm font-medium">{chatName(chat)}</p>
                  <p className="text-xs text-muted">{chat.workingFolder}</p>
                </div>
                <p className="text-sm leading-6 text-muted">
                  This permanently removes {deletedParts(chat, subChats)} from urakle. Your project files and the agents’ own sessions stay intact.
                </p>
                {disabled && <p role="status" className="text-sm text-danger">{reason}</p>}
                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <ActionButton autoFocus variant="quiet" onPress={close}>Cancel</ActionButton>
                  <ActionButton
                    variant="danger"
                    isDisabled={disabled}
                    onPress={() => {
                      if (onDelete()) close();
                    }}
                  >
                    Delete chat
                  </ActionButton>
                </div>
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

const list = new Intl.ListFormat("en");

function deletedParts({ queue = [] }: Chat, { length: subChats }: readonly Chat[]): string {
  return list.format([
    "the chat",
    ...(subChats > 0 ? [subChats === 1 ? "its sub-chat" : `its ${subChats} sub-chats`] : []),
    ...(queue.length > 0 ? ["its queued messages"] : []),
    "its history",
  ]);
}
