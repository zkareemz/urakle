import { useCallback, useEffect, useReducer, useRef } from "react";
import type { ClientMessage } from "@urakle/protocol";
import { chatIdFromHash, hashForChat } from "./chat-link.ts";
import { initialState, reduce, selectedChat, visibleNotice } from "./chat-state.ts";
import { ChatView } from "./chat-view.tsx";
import { connect, webSocketUrl, type Connection } from "./connection.ts";
import { Sidebar } from "./sidebar.tsx";

export function App() {
  const [state, dispatch] = useReducer(reduce, undefined, () => initialState(chatIdFromHash(location.hash)));
  const connection = useRef<Connection | undefined>(undefined);

  useEffect(() => {
    const current = connect({
      url: webSocketUrl(location.href),
      onStatus: (status) => dispatch({ type: "connection", status }),
      onMessage: (message) => dispatch({ type: "server", message }),
    });
    connection.current = current;
    return () => current.close();
  }, []);

  const send = useCallback((message: ClientMessage) => connection.current?.send(message) ?? false, []);

  useEffect(() => {
    const hash = hashForChat(state.selectedChatId);
    if (location.hash !== hash) history.replaceState(null, "", hash === "" ? location.pathname : hash);
  }, [state.selectedChatId]);

  useEffect(() => {
    if (state.ready && state.selectedChatId !== undefined) send({ type: "open-chat", chatId: state.selectedChatId });
  }, [state.ready, state.initCount, state.selectedChatId, send]);

  const chat = selectedChat(state);
  const notice = visibleNotice(state);

  return (
    <div className="app">
      <Sidebar
        state={state}
        onSelect={(chatId) => dispatch({ type: "select-chat", chatId })}
        onCreate={(profileId, workingFolder) => {
          const requestId = crypto.randomUUID();
          if (send({ type: "create-chat", requestId, profileId, workingFolder })) {
            dispatch({ type: "create-chat-sent", requestId });
          }
        }}
      />
      <main className="main">
        {state.connection !== "open" && (
          <div className="banner banner-connection">
            {state.connection === "connecting" ? "Connecting to the server…" : "Lost the connection. Reconnecting…"}
          </div>
        )}
        {notice !== undefined && (
          <div className="banner banner-error" role="alert">
            <span>{notice.message}</span>
            <button type="button" onClick={() => dispatch({ type: "dismiss-notice" })}>
              Dismiss
            </button>
          </div>
        )}
        {chat === undefined ? (
          <div className="empty">Pick a chat or start a new one.</div>
        ) : (
          <ChatView
            key={chat.id}
            chat={chat}
            state={state}
            onSend={(prompt) => send({ type: "send", chatId: chat.id, prompt })}
            onStop={() => send({ type: "stop", chatId: chat.id })}
          />
        )}
      </main>
    </div>
  );
}
