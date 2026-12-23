import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, Folder, PanelLeftOpen, PanelRightOpen, WifiOff, X } from "lucide-react";
import type { Chat, ClientMessage, ProfileSummary } from "@urakle/protocol";
import { AgentLimitsPanel, LimitsDrawer } from "./agent-limits.tsx";
import { AgentLogo } from "./agent-logo.tsx";
import { chatName, openSubChat, selectedChat, subChatsOf, visibleNotice, type Action, type AppState } from "./chat-state.ts";
import { ChatView } from "./chat-view.tsx";
import { DeleteChat } from "./delete-chat.tsx";
import { selectionLabel } from "./model-selection.ts";
import { NewChatForm } from "./new-chat-form.tsx";
import { SettingsView } from "./settings-view.tsx";
import { Sidebar } from "./sidebar.tsx";
import { SubChatModal } from "./sub-chat-modal.tsx";
import { ActionButton, Mark, RunStatus } from "./ui.tsx";

type AppViewProps = {
  state: AppState;
  dispatch(action: Action): void;
  send(message: ClientMessage): boolean;
  initialFormOpen?: boolean;
  initialDraft?: string;
  initialSettingsOpen?: boolean;
  drafts?: SavedDrafts;
};

type SavedDrafts = {
  load(chatId: string): string | undefined;
  save(chatId: string, prompt: string): void;
};

const wideScreen = window.matchMedia("(min-width: 48rem)");
const roomForLimits = window.matchMedia("(min-width: 70rem)");

export function AppView({
  state, dispatch, send, initialFormOpen = false, initialSettingsOpen = false, initialDraft, drafts,
}: AppViewProps) {
  const [formOpen, setFormOpen] = useState(initialFormOpen);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [sidebarOpen, setSidebarOpen] = useState(() => wideScreen.matches);
  const [dockLimits, setDockLimits] = useState(() => roomForLimits.matches);
  const [limitsOpen, setLimitsOpen] = useState(true);
  const main = useRef<HTMLElement>(null);
  const sidebar = useRef<HTMLDivElement>(null);
  const chat = selectedChat(state);
  const subChat = openSubChat(state);
  const notice = visibleNotice(state);
  const connected = state.connection === "open" && state.ready;

  useEffect(() => {
    const resize = () => setSidebarOpen(wideScreen.matches);
    const resizeLimits = () => setDockLimits(roomForLimits.matches);
    wideScreen.addEventListener("change", resize);
    roomForLimits.addEventListener("change", resizeLimits);
    return () => {
      wideScreen.removeEventListener("change", resize);
      roomForLimits.removeEventListener("change", resizeLimits);
    };
  }, []);

  useEffect(() => {
    if (state.selectedChatId !== undefined) setFormOpen(false);
  }, [state.selectedChatId]);

  function showMain() {
    if (!wideScreen.matches) setSidebarOpen(false);
    requestAnimationFrame(() => main.current?.focus());
  }

  function openAgentChat(mainChatId: string, chatId: string) {
    setSettingsOpen(false);
    setFormOpen(false);
    if (mainChatId !== state.selectedChatId) dispatch({ type: "select-chat", chatId: mainChatId });
    dispatch({ type: "open-sub-chat", chatId });
  }

  function startChat() {
    setSettingsOpen(false);
    setFormOpen(true);
    showMain();
  }

  return (
    <div className="app flex h-dvh overflow-hidden">
      <div
        ref={sidebar}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (!wideScreen.matches && event.key === "Escape" && !event.defaultPrevented) showMain();
        }}
        className={`w-full shrink-0 outline-none md:w-70 ${sidebarOpen ? "flex" : "hidden"}`}
      >
        <Sidebar
          state={state}
          creating={formOpen && !settingsOpen}
          settingsOpen={settingsOpen}
          onSettings={() => {
            setSettingsOpen(true);
            showMain();
          }}
          onSelect={(chatId) => {
            setSettingsOpen(false);
            dispatch({ type: "select-chat", chatId });
            setFormOpen(false);
            showMain();
          }}
          onSelectSubChat={(mainChatId, chatId) => {
            openAgentChat(mainChatId, chatId);
            showMain();
          }}
          onNew={startChat}
          onClose={() => {
            setSidebarOpen(false);
            showMain();
          }}
        />
      </div>
      <main
        tabIndex={-1}
        ref={main}
        className={`min-w-0 flex-1 flex-col outline-none md:flex ${sidebarOpen ? "hidden" : "flex"}`}
      >
        <header className="@container flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-b border-line px-3 py-2 sm:gap-x-3 sm:px-6">
          {!sidebarOpen && (
            <ActionButton
              variant="icon"
              aria-label="Show sidebar"
              onPress={() => {
                setSidebarOpen(true);
                requestAnimationFrame(() => sidebar.current?.focus());
              }}
            >
              <PanelLeftOpen size={19} />
            </ActionButton>
          )}
          {settingsOpen ? (
            <>
              <ActionButton variant="icon" aria-label="Back" onPress={() => {
                setSettingsOpen(false);
                showMain();
              }}>
                <ArrowLeft size={18} />
              </ActionButton>
              <h1 className="flex-1 font-semibold">Settings</h1>
            </>
          ) : chat && !formOpen ? (
            <>
              <ChatHeader chat={chat} profile={state.profiles.find(({ id }) => id === chat.profileId)} />
              <DeleteChat
                key={chat.id}
                chat={chat}
                subChats={subChatsOf(state, chat.id)}
                connected={connected}
                onDelete={() => send({ type: "delete-chat", chatId: chat.id })}
              />
            </>
          ) : (
            <span className="flex-1 font-semibold">{formOpen ? "New chat" : "Chats"}</span>
          )}
          <ConnectionStatus state={state} />
          {!dockLimits && <LimitsDrawer profiles={state.profiles} ready={state.ready} />}
          {dockLimits && !limitsOpen && (
            <ActionButton variant="icon" aria-label="Show agent limits" onPress={() => setLimitsOpen(true)}>
              <PanelRightOpen size={18} />
            </ActionButton>
          )}
        </header>
        {state.connection !== "open" && (
          <div className="flex items-center gap-2 bg-panel px-5 py-3 text-sm text-muted" role="status">
            <WifiOff size={16} />
            {state.connection === "connecting" ? "Connecting to the server…" : "Lost the connection. Reconnecting…"}
          </div>
        )}
        {state.incompatible && (
          <div className="flex shrink-0 items-center gap-3 bg-danger-soft px-5 py-2 text-sm text-danger" role="alert">
            <CircleAlert size={16} />
            <span className="flex-1">
              This page does not match the running urakle server. Reload the page; messages you have not sent are kept.
            </span>
            <ActionButton variant="secondary" onPress={() => location.reload()}>Reload</ActionButton>
          </div>
        )}
        {notice && (
          <div className="flex max-h-[30dvh] shrink-0 items-center gap-3 overflow-y-auto bg-danger-soft px-5 py-2 text-sm text-danger" role="alert">
            <CircleAlert size={16} />
            <span className="flex-1 wrap-anywhere">{notice.message}</span>
            <ActionButton variant="icon" aria-label="Dismiss" onPress={() => dispatch({ type: "dismiss-notice" })}>
              <X size={16} />
            </ActionButton>
          </div>
        )}
        {settingsOpen && (
          <SettingsView
            agents={state.agents}
            profiles={state.profiles}
            request={state.agentRequest}
            connected={connected}
            onSave={(agent) => {
              const requestId = crypto.randomUUID();
              if (send({ type: "save-agent", requestId, agent })) dispatch({ type: "agent-sent", requestId });
            }}
            onDelete={(agentId) => send({ type: "delete-agent", requestId: crypto.randomUUID(), agentId })}
          />
        )}
        {formOpen && (
          <div className={settingsOpen ? "hidden" : "flex min-h-0 flex-1"}>
            <NewChatForm
              profiles={state.profiles}
              defaultWorkingFolder={state.defaultWorkingFolder}
              folderResult={state.folderResult}
              onPick={state.folderPicker ? (requestId) => send({ type: "pick-folder", requestId }) : undefined}
              creating={state.pendingRequestId !== undefined}
              connected={connected}
              onCancel={() => {
                setFormOpen(false);
                showMain();
              }}
              onCreate={(profileId, workingFolder, selection) => {
                const requestId = crypto.randomUUID();
                if (send({ type: "create-chat", requestId, profileId, workingFolder, ...selection })) {
                  dispatch({ type: "create-chat-sent", requestId });
                }
              }}
            />
          </div>
        )}
        {!settingsOpen && !formOpen && !chat && (
          <div className="m-auto flex flex-col items-center gap-3 overflow-y-auto px-5 py-4 text-center">
            <Mark size={42} />
            <h1 className="text-2xl font-semibold tracking-tight">What are you working on?</h1>
            <p className="text-sm text-muted">Choose an existing chat or start a new one.</p>
            <ActionButton className="mt-3" isDisabled={!connected} onPress={startChat}>New chat</ActionButton>
          </div>
        )}
        {chat && (
          <div className={`min-h-0 flex-1 flex-col ${formOpen || settingsOpen ? "hidden" : "flex"}`}>
            <ChatView
              key={chat.id}
              initialDraft={initialDraft ?? drafts?.load(chat.id)}
              onDraftChange={(prompt) => drafts?.save(chat.id, prompt)}
              chat={chat}
              state={state}
              onSend={(prompt) => {
                const requestId = state.submissions[chat.id]?.requestId ?? crypto.randomUUID();
                const sent = send({ type: "send", requestId, chatId: chat.id, prompt });
                if (sent) dispatch({ type: "prompt-sent", chatId: chat.id, requestId, prompt });
                return sent;
              }}
              onDiscardSubmission={() => dispatch({ type: "discard-submission", chatId: chat.id })}
              onListFiles={(folder) => send({ type: "list-files", chatId: chat.id, folder })}
              onSendQueued={(requestId) => send({ type: "send-queued", chatId: chat.id, requestId })}
              onRemoveQueued={(requestId) => send({ type: "remove-queued", chatId: chat.id, requestId })}
              onOpenSubChat={(chatId) => openAgentChat(chat.id, chatId)}
              onStop={() => send({ type: "stop", chatId: chat.id })}
            />
          </div>
        )}
      </main>
      {subChat && (
        <SubChatModal
          key={subChat.id}
          chat={subChat}
          state={state}
          onStop={() => send({ type: "stop", chatId: subChat.id })}
          onClose={() => dispatch({ type: "open-sub-chat", chatId: undefined })}
        />
      )}
      {dockLimits && limitsOpen && (
        <div className="w-70 shrink-0">
          <AgentLimitsPanel profiles={state.profiles} ready={state.ready} onClose={() => setLimitsOpen(false)} />
        </div>
      )}
    </div>
  );
}

function ChatHeader({ chat, profile }: { chat: Chat; profile?: ProfileSummary }) {
  const selection = selectionLabel(chat, profile?.models);
  const agent = profile?.label ?? chat.profileId;
  return (
    <>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[15px] font-semibold tracking-tight" title={chatName(chat)}>{chatName(chat)}</h1>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted" title={chat.workingFolder}>
          <Folder size={13} />
          <span className="truncate">{chat.workingFolder}</span>
        </div>
      </div>
      <div className="order-last flex w-full items-center gap-2 text-xs font-medium text-muted @min-[38rem]:order-none @min-[38rem]:w-auto @min-[38rem]:max-w-[40%]">
        <span role="img" aria-label={agent} title={agent} className="shrink-0">
          <AgentLogo agent={profile?.agent} />
        </span>
        <span className="truncate" title={selection}>{selection}</span>
      </div>
      <RunStatus running={chat.status === "running"} />
    </>
  );
}

function ConnectionStatus({ state }: { state: AppState }) {
  const connected = state.connection === "open" && state.ready;
  let label = state.connection === "closed" ? "Reconnecting…" : "Connecting…";
  if (connected) label = "connected";
  if (state.incompatible) label = "Reload needed";
  return (
    <span role="status" title={label} className="flex shrink-0 items-center gap-2 text-xs text-muted sm:border-l sm:border-line sm:pl-3">
      <span className={`size-2 rounded-full ${connected ? "bg-success" : "bg-amber-500"}`} />
      <span className="sr-only @min-[38rem]:not-sr-only">{label}</span>
    </span>
  );
}
