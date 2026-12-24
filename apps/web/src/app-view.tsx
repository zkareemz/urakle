import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CircleAlert, Gauge, PanelLeftOpen, WifiOff } from "lucide-react";
import type { Chat, ClientMessage } from "@urakle/protocol";
import { AgentLimitsPanel, LimitsDrawer } from "./agent-limits.tsx";
import {
  chatName,
  isConnected,
  openSubChat,
  selectedChat,
  sidebarData,
  subChatsOf,
  visibleNotices,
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
import { ActionButton, Notice, panelSpace, RunStatus } from "./ui.tsx";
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

  const onSettings = useStableCallback(() => goTo(() => setSettingsOpen(true), settingsOpen));
  const onSelect = useStableCallback(selectChat);
  const onSelectSubChat = useStableCallback(selectSubChat);
  const onNew = useStableCallback(startChat);
  const onCloseSidebar = useStableCallback(hideSidebar);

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
          {...sidebarData(state)}
          creating={composing && !settingsOpen}
          settingsOpen={settingsOpen}
          onSettings={onSettings}
          onSelect={onSelect}
          onSelectSubChat={onSelectSubChat}
          onNew={onNew}
          onClose={onCloseSidebar}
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
            {visibleNotices(state).map(({ message, chatId }) => (
              <Notice key={chatId ?? "general"} message={message} onDismiss={() => dispatch({ type: "dismiss-notice", chatId })} />
            ))}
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
              skills={state.newChatSkills}
              files={state.newChatFiles}
              defaultWorkingFolder={state.defaultWorkingFolder}
              folderResult={state.folderResult}
              firstMessage={state.firstMessage}
              ready={state.ready}
              connected={connected}
              autoFocus={wideScreen.matches && !settingsOpen}
              initialDraft={initialDraft ?? drafts?.load(newChatDraft)}
              onDraftChange={(message) => drafts?.save(newChatDraft, message)}
              onPick={state.folderPicker ? (requestId) => send({ type: "pick-folder", requestId }) : undefined}
              onListSkills={(profileId, workingFolder) => send({ type: "list-new-chat-skills", profileId, workingFolder })}
              onListFiles={(workingFolder, folder) => send({ type: "list-new-chat-files", workingFolder, folder })}
              onDiscardMessage={() => dispatch({ type: "discard-first-message" })}
              onCreate={(profileId, workingFolder, selection, message) => {
                const requestId = state.createRequestId ?? crypto.randomUUID();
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
              chat={chat}
              state={state}
              dispatch={dispatch}
              send={send}
              draft={{
                initial: initialDraft ?? drafts?.load(chat.id),
                onChange: (message) => drafts?.save(chat.id, message),
              }}
              onOpenSubChat={(chatId) => selectSubChat(chat.id, chatId)}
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
          onDismissNotice={() => dispatch({ type: "dismiss-notice", chatId: subChat.id })}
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

function useStableCallback<Args extends unknown[]>(callback: (...args: Args) => void): (...args: Args) => void {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  const [stable] = useState(() => (...args: Args) => latest.current(...args));
  return stable;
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
