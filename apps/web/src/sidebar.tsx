import { useEffect, useState } from "react";
import { ChevronRight, Folder, LoaderCircle, PanelLeftClose, Plus, Search, Settings, Timer, X } from "lucide-react";
import { Button, Input, SearchField } from "react-aria-components";
import type { Chat } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { chatName, profileLabel, subChatsOf, type AppState } from "./chat-state.ts";
import { selectionLabel } from "./model-selection.ts";
import { ActionButton, Mark } from "./ui.tsx";

type SidebarProps = {
  state: AppState;
  creating: boolean;
  settingsOpen: boolean;
  onSettings(): void;
  onSelect(chatId: string): void;
  onSelectSubChat(mainChatId: string, chatId: string): void;
  onNew(): void;
  onClose(): void;
};

export function Sidebar({ state, creating, settingsOpen, onSettings, onSelect, onSelectSubChat, onNew, onClose }: SidebarProps) {
  const [filter, setFilter] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const query = filter.trim().toLowerCase();
  const chats = state.chats.filter((chat) => chat.parent === undefined &&
    [
      chatName(chat),
      profileLabel(state, chat.profileId),
      chat.workingFolder,
      ...subChatsOf(state, chat.id).map(({ parent }) => `#${parent?.agentName}`),
    ].some((value) =>
      value.toLowerCase().includes(query),
    ),
  );
  const connected = state.ready && state.connection === "open";

  return (
    <aside className="flex min-h-0 w-full flex-col border-r border-line bg-panel">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
        <div className="flex items-center gap-2 text-[21px] font-semibold tracking-[-0.05em]">
          <Mark />urakle
        </div>
        <ActionButton variant="icon" aria-label="Hide sidebar" onPress={onClose}>
          <PanelLeftClose size={18} />
        </ActionButton>
      </div>
      <div className="space-y-3 px-5 pt-5">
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
      <nav aria-label="Chats" className="relative min-h-0 flex-1 divide-y divide-line overflow-y-auto px-5">
        {chats.length === 0 && state.ready && (
          <p className="py-3 text-sm text-muted">{query ? "No matching chats" : "No chats yet"}</p>
        )}
        {chats.map((chat) => {
          const selected = !creating && !settingsOpen && chat.id === state.selectedChatId;
          const name = chatName(chat);
          const profile = state.profiles.find(({ id }) => id === chat.profileId);
          const selection = selectionLabel(chat, profile?.models);
          const label = profile?.label ?? chat.profileId;
          const subChats = subChatsOf(state, chat.id);
          const expanded = toggled[chat.id] ?? chat.id === state.selectedChatId;
          return (
            <div key={chat.id}>
              <Button
                onPress={() => onSelect(chat.id)}
                aria-current={selected ? "page" : undefined}
                className="group flex w-full flex-col gap-2 py-4 text-left text-xs text-muted focus-visible:-outline-offset-2"
              >
                <span className="flex w-full items-center gap-2.5">
                  <span role="img" aria-label={label} title={label} className="shrink-0">
                    <AgentLogo agent={profile?.agent} size={26} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-sm font-semibold wrap-anywhere text-ink group-data-hovered:underline underline-offset-2" title={name}>
                      {name}
                    </span>
                    <span className="mt-0.5 block wrap-anywhere" title={chat.model}>{selection}</span>
                  </span>
                  {chat.status === "running" && <Running />}
                  {selected && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />}
                </span>
                <span className="flex w-full items-center gap-1.5" title={chat.workingFolder}>
                  <Folder size={14} />
                  <span dir="rtl" className="truncate text-left"><bdi dir="ltr">{chat.workingFolder}</bdi></span>
                </span>
              </Button>
              {subChats.length > 0 && (
                <SubChats
                  chats={subChats}
                  expanded={expanded}
                  openChatId={state.openSubChatId}
                  onToggle={() => setToggled({ ...toggled, [chat.id]: !expanded })}
                  onSelect={(chatId) => onSelectSubChat(chat.id, chatId)}
                />
              )}
            </div>
          );
        })}
      </nav>
      <div className="flex h-16 shrink-0 items-center justify-between border-t border-line px-5">
        <Button
          aria-current={settingsOpen ? "page" : undefined}
          onPress={onSettings}
          className="flex h-9 items-center gap-2 rounded-lg px-2 text-sm font-medium data-hovered:bg-hover aria-[current=page]:bg-tint"
        >
          <Settings size={17} />Settings
        </Button>
        <Uptime startedAt={connected ? state.serverStartedAt : undefined} />
      </div>
    </aside>
  );
}

type SubChatsProps = {
  chats: Chat[];
  expanded: boolean;
  openChatId: string | undefined;
  onToggle(): void;
  onSelect(chatId: string): void;
};

function SubChats({ chats, expanded, openChatId, onToggle, onSelect }: SubChatsProps) {
  const running = chats.some(({ status }) => status === "running");
  return (
    <div className="-mt-1 pb-3 text-xs text-muted">
      <Button aria-expanded={expanded} onPress={onToggle} className="flex w-full items-center gap-1.5 rounded py-1 text-left data-hovered:text-ink">
        <ChevronRight size={13} className={expanded ? "rotate-90" : undefined} />
        <span className="flex-1">{chats.length === 1 ? "1 sub-chat" : `${chats.length} sub-chats`}</span>
        {running && !expanded && <Running />}
      </Button>
      {expanded && (
        <ul className="border-l border-line pl-2">
          {chats.map(({ id, title, parent, status }) => (
            <li key={id}>
              <Button
                onPress={() => onSelect(id)}
                aria-haspopup="dialog"
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left data-hovered:bg-hover ${id === openChatId ? "bg-tint" : ""}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">#{parent?.agentName}</span>
                  {title && <span className="block truncate" title={title}>{title}</span>}
                </span>
                {status === "running" && <Running />}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Running() {
  return (
    <span title="Running">
      <LoaderCircle size={14} className="motion-safe:animate-spin" />
      <span className="sr-only">Running</span>
    </span>
  );
}

function Uptime({ startedAt }: { startedAt?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (startedAt === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  if (startedAt === undefined) return null;
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const elapsed = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, "0")).join(":");
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted tabular-nums" title="Server uptime">
      <Timer size={15} /><span className="sr-only">Server uptime </span>{elapsed}
    </span>
  );
}
