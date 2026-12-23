import { useEffect, useRef, useState } from "react";
import { CircleAlert, Gauge, PanelLeftOpen, WifiOff, X } from "lucide-react";
import type { Chat, ClientMessage } from "@urakle/protocol";
import { AgentLimitsPanel, LimitsDrawer } from "./agent-limits.tsx";
import {
  chatName,
  isConnected,
  openSubChat,
  selectedChat,
  subChatsOf,
  visibleNotice,
  type Action,
  type AppState,
} from "./chat-state.ts";
import { ChatView } from "./chat-view.tsx";
import { DeleteChat } from "./delete-chat.tsx";
import { NewChatForm } from "./new-chat-form.tsx";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { folderName } from "./recent-folders.ts";
import { newChatDraft } from "./saved-drafts.ts";
import { SettingsView } from "./settings-view.tsx";
import { Sidebar } from "./sidebar.tsx";
import { SubChatModal } from "./sub-chat-modal.tsx";
import { ActionButton, panelSpace, RunStatus } from "./ui.tsx";
import { withTransition } from "./view-transition.ts";

type AppViewProps = {
  state: AppState;
  dispatch(action: Action): void;
  send(message: ClientMessage): boolean;
  initialFormOpen?: boolean;
  initialDraft?: OutgoingMessage;
  initialSettingsOpen?: boolean;
  drafts?: SavedDrafts;
};

type SavedDrafts = {
  load(chatId: string): OutgoingMessage | undefined;
  save(chatId: string, message: OutgoingMessage): void;
};

const wideScreen = window.matchMedia("(min-width: 48rem)");
const roomForLimits = window.matchMedia("(min-width: 80rem)");

export function AppView({
  state, dispatch, send, initialFormOpen = false, initialSettingsOpen = false, initialDraft, drafts,
}: AppViewProps) {
  const [formOpen, setFormOpen] = useState(initialFormOpen);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [sidebarOpen, setSidebarOpen] = useState(() => wideScreen.matches);
  const [dockLimits, setDockLimits] = useState(() => roomForLimits.matches);
  const [limitsOpen, setLimitsOpen] = useState(true);
  const [shownChatId, setShownChatId] = useState(state.selectedChatId);
  const main = useRef<HTMLElement>(null);
  const newChat = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLDivElement>(null);
  const chat = selectedChat(state);
  const subChat = openSubChat(state);
  const notice = visibleNotice(state);
  const connected = isConnected(state);
  const composing = formOpen || state.selectedChatId === undefined;
  const showsChat = !settingsOpen && !composing;
  const limitsFit = dockLimits && showsChat;
  const limitsShown = limitsFit && limitsOpen;

  if (shownChatId !== state.selectedChatId) {
    setShownChatId(state.selectedChatId);
    setFormOpen(false);
  }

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

  const focusMain = () => main.current?.focus();

  function goTo(change: () => void, isShown: boolean, focus = focusMain) {
    void withTransition(isShown ? "layout" : "switch", () => {
      change();
      if (!wideScreen.matches) setSidebarOpen(false);
    }).then(focus);
  }

  function hideSidebar() {
    void withTransition("layout", () => setSidebarOpen(false)).then(focusMain);
  }

  function selectChat(chatId: string) {
    goTo(() => {
      setSettingsOpen(false);
      setFormOpen(false);
      dispatch({ type: "select-chat", chatId });
    }, showsChat && chatId === state.selectedChatId);
  }

  function selectSubChat(mainChatId: string, chatId: string) {
    goTo(() => {
      setSettingsOpen(false);
      setFormOpen(false);
      if (mainChatId !== state.selectedChatId) dispatch({ type: "select-chat", chatId: mainChatId });
      dispatch({ type: "open-sub-chat", chatId });
    }, showsChat && mainChatId === state.selectedChatId);
  }

  function startChat() {
    goTo(() => {
      setSettingsOpen(false);
      setFormOpen(true);
    }, composing && !settingsOpen, () => newChat.current?.querySelector<HTMLElement>('[role="textbox"]')?.focus());
  }

  return (
    <div className="app flex h-dvh overflow-hidden">
      <div
        ref={sidebar}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (!wideScreen.matches && event.key === "Escape" && !event.defaultPrevented) hideSidebar();
        }}
        className={`w-full shrink-0 outline-none [view-transition-name:sidebar] md:w-panel ${sidebarOpen ? "flex" : "hidden"}`}
      >
        <Sidebar
          state={state}
          creating={composing && !settingsOpen}
          settingsOpen={settingsOpen}
          onSettings={() => goTo(() => setSettingsOpen(true), settingsOpen)}
          onSelect={selectChat}
          onSelectSubChat={selectSubChat}
          onNew={startChat}
          onClose={hideSidebar}
        />
      </div>
      <main
        tabIndex={-1}
        ref={main}
        className={`min-w-0 flex-1 flex-col outline-none [view-transition-name:main] md:flex ${sidebarOpen ? "hidden" : "flex lg:[--sidebar-space:var(--spacing-panel)]"} ${limitsShown ? "" : "xl:[--limits-space:var(--spacing-panel)]"}`}
      >
        <header className={`@container relative h-16 shrink-0 ${panelSpace}`}>
          {!sidebarOpen && (
            <ActionButton
              variant="icon"
              className="absolute! top-4 left-3 sm:left-4"
              aria-label="Show sidebar"
              onPress={() => {
                void withTransition("layout", () => setSidebarOpen(true)).then(() => sidebar.current?.focus());
              }}
            >
              <PanelLeftOpen size={18} strokeWidth={1.75} />
            </ActionButton>
          )}
          {showsChat && chat && (
            <div
              className={`mx-auto flex h-full max-w-3xl items-center gap-3 px-4 sm:px-6 ${sidebarOpen ? "" : "max-lg:pl-13! @min-[56rem]:pl-6!"} ${limitsShown ? "" : "max-xl:pr-15! @min-[56rem]:pr-6!"}`}
            >
              <ChatTitle chat={chat} />
              <DeleteChat
                key={chat.id}
                chat={chat}
                subChats={subChatsOf(state, chat.id)}
                connected={connected}
                onDelete={() => send({ type: "delete-chat", chatId: chat.id })}
              />
            </div>
          )}
          <div className="absolute top-4 right-3 sm:right-4">
            {!limitsFit && <LimitsDrawer profiles={state.profiles} ready={state.ready} />}
            {limitsFit && !limitsOpen && (
              <ActionButton
                variant="icon"
                aria-label="Show agent limits"
                onPress={() => void withTransition("layout", () => setLimitsOpen(true))}
              >
                <Gauge size={18} strokeWidth={1.75} />
              </ActionButton>
            )}
          </div>
        </header>
        <div className={`shrink-0 ${panelSpace}`}>
          <div className="mx-auto w-full max-w-3xl space-y-2 px-4 empty:hidden sm:px-6">
            {state.connection !== "open" && (
              <p className="appear-late flex items-center gap-2.5 pb-2 text-sm text-muted" role="status">
                <WifiOff size={16} />
                {state.connection === "connecting" ? "Connecting to the server…" : "Lost the connection. Reconnecting…"}
              </p>
            )}
            {state.incompatible && (
              <div className="enter flex items-center gap-3 rounded-xl bg-danger-soft px-4 py-2.5 text-sm text-danger" role="alert">
                <CircleAlert size={16} />
                <span className="flex-1">
                  This page does not match the running urakle server. Reload the page; messages you have not sent are kept.
                </span>
                <ActionButton variant="quiet" className="h-8! text-danger!" onPress={() => location.reload()}>Reload</ActionButton>
              </div>
            )}
            {notice && (
              <div className="enter flex max-h-[30dvh] items-center gap-3 overflow-y-auto rounded-xl bg-danger-soft py-2 pr-2 pl-4 text-sm text-danger" role="alert">
                <CircleAlert size={16} />
                <span className="flex-1 wrap-anywhere">{notice.message}</span>
                <ActionButton variant="icon" className="text-danger!" aria-label="Dismiss" onPress={() => dispatch({ type: "dismiss-notice" })}>
                  <X size={16} />
                </ActionButton>
              </div>
            )}
          </div>
        </div>
        {settingsOpen && (
          <SettingsView
            agents={state.agents}
            profiles={state.profiles}
            customProfiles={state.customProfiles}
            supportedAgents={state.supportedAgents}
            request={state.settingsRequest}
            connected={connected}
            onSave={(agent) => {
              const requestId = crypto.randomUUID();
              if (send({ type: "save-agent", requestId, agent })) dispatch({ type: "settings-sent", requestId });
            }}
            onDelete={(agentId) => send({ type: "delete-agent", requestId: crypto.randomUUID(), agentId })}
            onSaveProfile={(profile) => {
              const requestId = crypto.randomUUID();
              if (send({ type: "save-profile", requestId, profile })) dispatch({ type: "settings-sent", requestId });
            }}
            onDeleteProfile={(profileId) => send({ type: "delete-profile", requestId: crypto.randomUUID(), profileId })}
          />
        )}
        {composing && (
          <div ref={newChat} className={settingsOpen ? "hidden" : "flex min-h-0 flex-1"}>
            <NewChatForm
              profiles={state.profiles}
              agents={state.agents}
              chats={state.chats}
              defaultWorkingFolder={state.defaultWorkingFolder}
              folderResult={state.folderResult}
              firstMessage={state.firstMessage}
              ready={state.ready}
              connected={connected}
              autoFocus={wideScreen.matches && !settingsOpen}
              initialDraft={initialDraft ?? drafts?.load(newChatDraft)}
              onDraftChange={(message) => drafts?.save(newChatDraft, message)}
              onPick={state.folderPicker ? (requestId) => send({ type: "pick-folder", requestId }) : undefined}
              onDiscardMessage={() => dispatch({ type: "discard-first-message" })}
              onCreate={(profileId, workingFolder, selection, message) => {
                const requestId = crypto.randomUUID();
                const sent = send({ type: "create-chat", requestId, profileId, workingFolder, ...selection });
                if (sent) dispatch({ type: "create-chat-sent", requestId, ...message });
                return sent;
              }}
            />
          </div>
        )}
        {chat && (
          <div className={`min-h-0 flex-1 flex-col ${showsChat ? "flex" : "hidden"}`}>
            <ChatView
              key={chat.id}
              initialDraft={initialDraft ?? drafts?.load(chat.id)}
              onDraftChange={(message) => drafts?.save(chat.id, message)}
              chat={chat}
              state={state}
              onSend={(message) => {
                const requestId = state.submissions[chat.id]?.requestId ?? crypto.randomUUID();
                const sent = send({ type: "send", requestId, chatId: chat.id, ...message });
                if (sent) dispatch({ type: "prompt-sent", chatId: chat.id, requestId, ...message });
                return sent;
              }}
              onDiscardSubmission={() => dispatch({ type: "discard-submission", chatId: chat.id })}
              onListFiles={(folder) => send({ type: "list-files", chatId: chat.id, folder })}
              onSendQueued={(requestId) => send({ type: "send-queued", chatId: chat.id, requestId })}
              onRemoveQueued={(requestId) => send({ type: "remove-queued", chatId: chat.id, requestId })}
              onOpenSubChat={(chatId) => selectSubChat(chat.id, chatId)}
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
      {limitsShown && (
        <div className="w-panel shrink-0 [view-transition-name:limits]">
          <AgentLimitsPanel
            profiles={state.profiles}
            ready={state.ready}
            onClose={() => void withTransition("layout", () => setLimitsOpen(false))}
          />
        </div>
      )}
    </div>
  );
}

function ChatTitle({ chat }: { chat: Chat }) {
  return (
    <>
      <div className="flex min-w-0 flex-1 items-baseline gap-3">
        <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em]" title={chatName(chat)}>{chatName(chat)}</h1>
        <span className="max-w-[40%] shrink-0 truncate text-[13.5px] text-faint" title={chat.workingFolder}>
          {folderName(chat.workingFolder)}
        </span>
      </div>
      <RunStatus running={chat.status === "running"} />
    </>
  );
}
