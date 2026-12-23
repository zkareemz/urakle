import { Clock, Pause, X } from "lucide-react";
import type { QueuedMessage } from "@urakle/protocol";
import { ActionButton } from "./ui.tsx";

type QueuedMessagesProps = {
  messages: readonly QueuedMessage[];
  running: boolean;
  connected: boolean;
  onSend(requestId: string): void;
  onRemove(requestId: string): void;
};

export function QueuedMessages({ messages, running, connected, onSend, onRemove }: QueuedMessagesProps) {
  if (messages.length === 0) return null;
  return (
    <section aria-label="Queued messages" className="relative z-10 mx-auto w-full max-w-3xl px-4 pb-1 sm:px-6">
      <ul className="max-h-[24dvh] divide-y divide-line overflow-y-auto rounded-2xl border border-line bg-panel">
        {messages.map(({ requestId, prompt, held }) => (
          <li key={requestId} className="flex items-center gap-2.5 py-1.5 pr-1.5 pl-3.5 text-sm">
            <span className="shrink-0 text-muted">{held ? <Pause size={15} /> : <Clock size={15} />}</span>
            <span className="min-w-0 flex-1 truncate" title={prompt}>{prompt}</span>
            <span className="sr-only shrink-0 text-xs text-muted sm:not-sr-only">{held ? "On hold" : "Queued"}</span>
            {held && (
              <ActionButton variant="secondary" className="h-8! px-3!" isDisabled={!connected} onPress={() => onSend(requestId)}>
                {running ? "Send next" : "Send now"}
              </ActionButton>
            )}
            <ActionButton variant="icon" aria-label="Remove queued message" isDisabled={!connected} onPress={() => onRemove(requestId)}>
              <X size={15} />
            </ActionButton>
          </li>
        ))}
      </ul>
    </section>
  );
}
