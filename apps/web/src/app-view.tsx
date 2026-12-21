import { useEffect, useRef, useState } from "react";
import { CircleAlert, Folder, PanelLeftOpen, PanelRightOpen, WifiOff, X } from "lucide-react";
import type { Chat, ClientMessage } from "@urakle/protocol";
import { AgentLimitsPanel, LimitsDrawer } from "./agent-limits.tsx";
import { chatName, selectedChat, visibleNotice, type Action, type AppState } from "./chat-state.ts";
import { ChatView } from "./chat-view.tsx";
import { NewChatForm } from "./new-chat-form.tsx";
import { Sidebar } from "./sidebar.tsx";
import { ActionButton, Mark } from "./ui.tsx";

type AppViewProps = {
  state: AppState;
  dispatch(action: Action): void;
  send(message: ClientMessage): boolean;
  initialFormOpen?: boolean;
  initialDraft?: string;
};

const wideScreen = window.matchMedia("(min-width: 48rem)");
const roomForLimits = window.matchMedia("(min-width: 70rem)");

export function AppView({ state, dispatch, send, initialFormOpen = false, initialDraft }: AppViewProps) {
  const [formOpen, setFormOpen] = useState(initialFormOpen);
  const [sidebarOpen, setSidebarOpen] = useState(() => wideScreen.matches);
  const [dockLimits, setDockLimits] = useState(() => roomForLimits.matches);
  const [limitsOpen, setLimitsOpen] = useState(true);
  const main = useRef<HTMLElement>(null);
  const sidebar = useRef<HTMLDivElement>(null);
  const chat = selectedChat(state);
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

  function startChat() {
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
          creating={formOpen}
          onSelect={(chatId) => {
            dispatch({ type: "select-chat", chatId });
            setFormOpen(false);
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
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line px-4 sm:px-6">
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
          {chat && !formOpen ? <ChatHeader chat={chat} /> : <span className="font-semibold">{formOpen ? "New chat" : "Chats"}</span>}
          {!dockLimits && <LimitsDrawer profiles={state.profiles} ready={state.ready} />}
          {dockLimits && !limitsOpen && (
            <ActionButton variant="icon" className="ml-auto" aria-label="Show agent limits" onPress={() => setLimitsOpen(true)}>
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
              This page does not match the running urakle server. Copy any message you have not sent, then reload the page.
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
        {formOpen && (
          <NewChatForm
            profiles={state.profiles}
            defaultWorkingFolder={state.defaultWorkingFolder}
            creating={state.pendingRequestId !== undefined}
            connected={connected}
            onCancel={() => {
              setFormOpen(false);
              showMain();
            }}
            onCreate={(profileId, workingFolder) => {
              const requestId = crypto.randomUUID();
              if (send({ type: "create-chat", requestId, profileId, workingFolder })) {
                dispatch({ type: "create-chat-sent", requestId });
              }
            }}
          />
        )}
        {!formOpen && !chat && (
          <div className="m-auto flex flex-col items-center gap-3 overflow-y-auto px-5 py-4 text-center">
            <Mark size={42} />
            <h1 className="text-2xl font-semibold tracking-tight">What are you working on?</h1>
            <p className="text-sm text-muted">Choose an existing chat or start a new one.</p>
            <ActionButton className="mt-3" isDisabled={!connected} onPress={startChat}>New chat</ActionButton>
          </div>
        )}
        {chat && (
          <div className={`min-h-0 flex-1 flex-col ${formOpen ? "hidden" : "flex"}`}>
            <ChatView
              key={chat.id}
              initialDraft={initialDraft}
              chat={chat}
              state={state}
              onSend={(prompt) => {
                const requestId = state.submissions[chat.id]?.requestId ?? crypto.randomUUID();
                const sent = send({ type: "send", requestId, chatId: chat.id, prompt });
                if (sent) dispatch({ type: "prompt-sent", chatId: chat.id, requestId, prompt });
                return sent;
              }}
              onDiscardSubmission={() => dispatch({ type: "discard-submission", chatId: chat.id })}
              onStop={() => send({ type: "stop", chatId: chat.id })}
            />
          </div>
        )}
      </main>
      {dockLimits && limitsOpen && (
        <div className="w-70 shrink-0">
          <AgentLimitsPanel profiles={state.profiles} ready={state.ready} onClose={() => setLimitsOpen(false)} />
        </div>
      )}
    </div>
  );
}

function ChatHeader({ chat }: { chat: Chat }) {
  const running = chat.status === "running";
  return (
    <>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[15px] font-semibold tracking-tight" title={chatName(chat)}>{chatName(chat)}</h1>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted" title={chat.workingFolder}>
          <Folder size={13} />
          <span className="truncate">{chat.workingFolder}</span>
        </div>
      </div>
      <span className="flex items-center gap-2 rounded-full bg-soft px-3 py-1 text-xs font-medium text-muted" role="status">
        <span className={`size-1.5 rounded-full ${running ? "bg-accent" : "bg-muted"}`} />
        {running ? "Running" : "Idle"}
      </span>
    </>
  );
}
