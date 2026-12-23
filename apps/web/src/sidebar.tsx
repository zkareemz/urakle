import { memo, useEffect, useState } from "react";
import { ArrowUp, Check, CircleAlert, PanelLeftClose, Plus, Search, Settings2, X } from "lucide-react";
import { Button, Input, SearchField } from "react-aria-components";
import type { AvailableUpdate, Chat, ProfileSummary } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import { chatName, profileLabel, profileOf, subChatsOf, type SidebarData } from "./chat-state.ts";
import { modelLabel, selectionLabel } from "./model-selection.ts";
import { folderName } from "./recent-folders.ts";
import { ActionButton, Mark, RunningDot } from "./ui.tsx";

type SidebarProps = SidebarData & {
  creating: boolean;
  settingsOpen: boolean;
  onSettings(): void;
  onSelect(chatId: string): void;
  onSelectSubChat(mainChatId: string, chatId: string): void;
  onNew(): void;
  onClose(): void;
};

const navRow =
  "flex h-9.5 w-full items-center gap-3 rounded-[10px] px-3 text-left text-[14.5px] text-muted transition-colors data-hovered:bg-soft/70 data-hovered:text-ink aria-[current=page]:bg-soft aria-[current=page]:text-ink";
const navIcon = "grid w-5 shrink-0 place-items-center";
const treeStem =
  "before:pointer-events-none before:absolute before:-top-6 before:left-5.5 before:h-6 before:border-l before:border-lift";
const treeBranch =
  "relative before:pointer-events-none before:absolute before:top-0 before:left-5.5 before:h-1/2 before:w-3.5 before:rounded-bl-lg before:border-b before:border-l before:border-lift not-last:after:pointer-events-none not-last:after:absolute not-last:after:inset-y-0 not-last:after:left-5.5 not-last:after:border-l not-last:after:border-lift";

export const Sidebar = memo(function Sidebar({
  creating, settingsOpen, onSettings, onSelect, onSelectSubChat, onNew, onClose, ...state
}: SidebarProps) {
  const [filter, setFilter] = useState("");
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

  return (
    <aside className="flex min-h-0 w-full flex-col pt-4 pr-2 pb-3.5 pl-3">
      <div className="flex h-8 shrink-0 items-center gap-2.75 pr-1 pl-2.75 text-[17px] font-semibold tracking-[-0.03em]">
        <Mark size={22} />
        <span className="flex-1">urakle</span>
        <ActionButton variant="icon" aria-label="Hide sidebar" onPress={onClose}>
          <PanelLeftClose size={18} strokeWidth={1.75} />
        </ActionButton>
      </div>
      <div className="mt-4.5">
        <Button onPress={onNew} aria-current={creating ? "page" : undefined} className={navRow}>
          <span className={navIcon}><Plus size={18} strokeWidth={1.75} /></span>New chat
        </Button>
        <SearchField
          aria-label="Search chats"
          value={filter}
          onChange={setFilter}
          className={`${navRow} focus-within:bg-soft hover:bg-soft/70`}
        >
          <span className={navIcon}><Search size={17} strokeWidth={1.75} /></span>
          <Input
            placeholder="Search"
            className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
          />
          {filter && <Button aria-label="Clear search" className="rounded p-1"><X size={14} /></Button>}
        </SearchField>
      </div>
      <nav aria-label="Chats" className="relative mt-5.5 min-h-0 flex-1 space-y-px overflow-y-auto">
        {chats.length === 0 && state.ready && (
          <p className="px-3 py-2 text-sm text-faint">{query ? "No matching chats" : "No chats yet"}</p>
        )}
        {chats.map((chat) => (
          <ChatRow
            key={chat.id}
            chat={chat}
            state={state}
            current={!creating && !settingsOpen && chat.id === state.selectedChatId}
            onSelect={() => onSelect(chat.id)}
            onSelectSubChat={(chatId) => onSelectSubChat(chat.id, chatId)}
          />
        ))}
      </nav>
      {state.availableUpdate && <UpdateNote update={state.availableUpdate} />}
      <div className="relative mt-3 shrink-0">
        <Button aria-current={settingsOpen ? "page" : undefined} onPress={onSettings} className={navRow}>
          <span className={navIcon}><Settings2 size={18} strokeWidth={1.75} /></span>Settings
        </Button>
        <Uptime startedAt={state.connected ? state.serverStartedAt : undefined} />
      </div>
    </aside>
  );
});

type ChatRowProps = {
  chat: Chat;
  state: SidebarData;
  current: boolean;
  onSelect(): void;
  onSelectSubChat(chatId: string): void;
};

function ChatRow({ chat, state, current, onSelect, onSelectSubChat }: ChatRowProps) {
  const profile = profileOf(state, chat);
  const label = profile?.label ?? chat.profileId;
  const subChats = subChatsOf(state, chat.id);
  const running = [chat, ...subChats].some(({ status }) => status === "running");
  const hasProblem = [chat, ...subChats].some(({ id }) => id in state.chatNotices);
  const name = chatName(chat);
  return (
    <div>
      <Button
        onPress={onSelect}
        aria-current={current ? "page" : undefined}
        className="flex w-full items-start gap-3 rounded-[10px] px-3 py-2.25 text-left -outline-offset-2 transition-colors data-hovered:bg-soft/70 aria-[current=page]:bg-soft"
      >
        <span role="img" aria-label={label} title={label} className="shrink-0">
          <AgentLogo agent={profile?.agent} size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm leading-5 transition-colors ${current || running ? "text-ink" : "text-muted"}`} title={name}>
            {name}
          </span>
          <span
            className="block truncate text-[12.5px] leading-4.5 text-faint"
            title={`${chat.workingFolder}\n${selectionLabel(chat, profile?.models)}`}
          >
            {folderName(chat.workingFolder)}, {modelLabel(chat, profile?.models)}
          </span>
        </span>
        {hasProblem && <span className="flex h-5 items-center"><ProblemMark /></span>}
        {running && <span className="flex h-5 items-center"><RunningDot /></span>}
      </Button>
      {subChats.length > 0 && chat.id === state.selectedChatId && (
        <ul aria-label="Sub-chats" className={`enter relative mt-0.5 mb-1.5 ${treeStem}`}>
          {subChats.map((subChat) => (
            <li key={subChat.id} className={treeBranch}>
              <SubChatRow
                chat={subChat}
                profile={profileOf(state, subChat)}
                open={subChat.id === state.openSubChatId}
                hasProblem={subChat.id in state.chatNotices}
                onSelect={() => onSelectSubChat(subChat.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type SubChatRowProps = { chat: Chat; profile?: ProfileSummary; open: boolean; hasProblem: boolean; onSelect(): void };

function SubChatRow({ chat: { title, parent, profileId, status }, profile, open, hasProblem, onSelect }: SubChatRowProps) {
  const label = profile?.label ?? profileId;
  return (
    <Button
      onPress={onSelect}
      aria-haspopup="dialog"
      className={`flex h-7 w-full items-center gap-2 rounded-lg pr-3 pl-11 text-left text-[13px] -outline-offset-2 transition-colors data-hovered:text-ink ${open ? "text-ink" : "text-muted"}`}
    >
      <span role="img" aria-label={label} title={label} className="shrink-0">
        <AgentLogo agent={profile?.agent} size={15} />
      </span>
      <span className="min-w-0 flex-1 truncate" title={title}>{parent?.agentName}</span>
      {hasProblem && <ProblemMark />}
      {status === "running" ? <RunningDot /> : <Check size={14} className="-mr-0.75 text-faint" aria-label="Finished" />}
    </Button>
  );
}

function ProblemMark() {
  return <CircleAlert size={14} role="img" aria-label="Has a message for you" className="shrink-0 text-danger" />;
}

function UpdateNote({ update: { version, currentVersion, command } }: { update: AvailableUpdate }) {
  return (
    <div role="status" className="enter mt-3 flex shrink-0 gap-3 rounded-[10px] bg-soft px-3 py-2.5 text-[13px] leading-5 text-muted">
      <span className={`${navIcon} h-5 text-accent`}><ArrowUp size={17} strokeWidth={2} /></span>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-ink" title={`This is ${currentVersion}`}>Version {version} is available</p>
        <p>
          To update, stop urakle and run <code className="font-mono text-[12.5px] text-ink wrap-anywhere select-all">{command}</code> in a terminal.
        </p>
      </div>
    </div>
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
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60].map((value) => String(value).padStart(2, "0"));
  return (
    <span className="absolute top-1/2 right-3 -translate-y-1/2 text-[12.5px] text-faint tabular-nums" title="Server uptime">
      <span className="sr-only">Server uptime </span>{[Math.floor(seconds / 3600), ...parts].join(":")}
    </span>
  );
}
