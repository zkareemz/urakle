import { useCallback, useEffect, useReducer, useRef } from "react";
import type { ClientMessage } from "@urakle/protocol";
import { chatIdFromHash, hashForChat } from "./chat-link.ts";
import { initialState, reduce } from "./chat-state.ts";
import { AppView } from "./app-view.tsx";
import { connect, webSocketUrl, type Connection } from "./connection.ts";
import { loadDraft, loadSubmissions, saveDraft, saveSubmissions, sessionDrafts } from "./saved-drafts.ts";

const storage = sessionDrafts();
const drafts = {
  load: (chatId: string) => loadDraft(storage, chatId),
  save: (chatId: string, prompt: string) => saveDraft(storage, chatId, prompt),
};

export function App() {
  const [state, dispatch] = useReducer(reduce, undefined, () =>
    initialState(chatIdFromHash(location.hash), loadSubmissions(storage)),
  );
  const connection = useRef<Connection | undefined>(undefined);

  useEffect(() => {
    const current = connect({
      url: webSocketUrl(location.href),
      onStatus: (status) => dispatch({ type: "connection", status }),
      onMessage: (message) => dispatch({ type: "server", message }),
      onIncompatible: () => dispatch({ type: "incompatible" }),
    });
    connection.current = current;
    return () => current.close();
  }, []);

  const send = useCallback((message: ClientMessage) => connection.current?.send(message) ?? false, []);

  useEffect(() => saveSubmissions(storage, state.submissions), [state.submissions]);

  useEffect(() => {
    const hash = hashForChat(state.selectedChatId);
    if (location.hash !== hash) history.replaceState(null, "", hash === "" ? location.pathname : hash);
  }, [state.selectedChatId]);

  useEffect(() => {
    if (!state.ready || state.selectedChatId === undefined) return;
    send({ type: "open-chat", chatId: state.selectedChatId });
    send({ type: "list-skills", chatId: state.selectedChatId });
  }, [state.ready, state.initCount, state.selectedChatId, send]);

  useEffect(() => {
    if (state.ready && state.openSubChatId !== undefined) send({ type: "open-chat", chatId: state.openSubChatId });
  }, [state.ready, state.initCount, state.openSubChatId, send]);

  return <AppView state={state} dispatch={dispatch} send={send} drafts={drafts} />;
}
