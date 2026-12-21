import { useState } from "react";
import { MessageSquare, PanelLeftClose, Plus, Search, X } from "lucide-react";
import { Button, Input, SearchField } from "react-aria-components";
import { chatName, profileLabel, type AppState } from "./chat-state.ts";
import { ActionButton, Mark } from "./ui.tsx";

type SidebarProps = {
  state: AppState;
  creating: boolean;
  onSelect(chatId: string): void;
  onNew(): void;
  onClose(): void;
};

export function Sidebar({ state, creating, onSelect, onNew, onClose }: SidebarProps) {
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const chats = state.chats.filter((chat) =>
    [chatName(chat), profileLabel(state, chat.profileId), chat.workingFolder].some((value) =>
      value.toLowerCase().includes(query),
    ),
  );
  const connected = state.ready && state.connection === "open";

  return (
    <aside className="flex min-h-0 w-full flex-col border-r border-line bg-panel">
      <div className="flex h-16 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-2 text-[21px] font-semibold tracking-[-0.05em]">
          <Mark />urakle
        </div>
        <ActionButton variant="icon" aria-label="Hide sidebar" onPress={onClose}>
          <PanelLeftClose size={18} />
        </ActionButton>
      </div>
      <div className="space-y-3 px-4 pt-2">
        <ActionButton className="w-full" onPress={onNew} isDisabled={!connected || creating}>
          <Plus size={17} /> New chat
        </ActionButton>
        <SearchField
          aria-label="Search chats"
          value={filter}
          onChange={setFilter}
          className="flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm text-muted focus-within:border-accent"
        >
          <Search size={16} />
          <Input
            placeholder="Search chats"
            className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {filter && <Button aria-label="Clear search" className="rounded p-1"><X size={14} /></Button>}
        </SearchField>
      </div>
      <h2 className="px-5 pt-7 pb-2 text-xs font-medium text-muted">Chats</h2>
      <nav aria-label="Chats" className="relative min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {chats.length === 0 && state.ready && (
          <p className="px-2 py-3 text-sm text-muted">{query ? "No matching chats" : "No chats yet"}</p>
        )}
        {chats.map((chat) => {
          const selected = !creating && chat.id === state.selectedChatId;
          const name = chatName(chat);
          return (
            <Button
              key={chat.id}
              onPress={() => onSelect(chat.id)}
              aria-current={selected ? "page" : undefined}
              className={`flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] transition-colors ${selected ? "bg-tint text-accent-ink" : "data-hovered:bg-hover"}`}
            >
              <MessageSquare size={16} className={`mt-0.5 ${selected ? "" : "text-muted"}`} />
              <span className="min-w-0 flex-1" title={`${name}\n${chat.workingFolder}`}>
                <span className="block truncate font-medium">{name}</span>
                <span className="mt-1 block truncate text-xs text-muted">{profileLabel(state, chat.profileId)}</span>
              </span>
              {chat.status === "running" && (
                <span className="mt-1.5 size-2 rounded-full bg-accent"><span className="sr-only">Running</span></span>
              )}
            </Button>
          );
        })}
      </nav>
      <div className="flex items-center gap-2.5 border-t border-line px-6 py-5 text-xs text-muted" role="status">
        <span className={`size-2 rounded-full ${connected ? "bg-success" : "bg-accent"}`} />
        {connectionText(state)}
      </div>
    </aside>
  );
}

function connectionText({ connection, incompatible, ready }: AppState): string {
  if (incompatible) return "Reload needed";
  if (connection === "open" && ready) return "Server connected";
  return connection === "closed" ? "Reconnecting…" : "Connecting…";
}
