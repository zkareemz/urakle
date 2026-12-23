import { useCallback, useEffect, useReducer, useRef } from "react";
import type { ClientMessage } from "@urakle/protocol";
import { chatIdFromHash, hashForChat } from "./chat-link.ts";
import { initialState, reduce } from "./chat-state.ts";
import { AppView } from "./app-view.tsx";
import { connect, webSocketUrl, type Connection } from "./connection.ts";
import type { OutgoingMessage } from "./outgoing-message.ts";
import { loadDraft, loadSubmissions, newChatDraft, removeOtherDrafts, saveDraft, saveSubmissions, sessionDrafts } from "./saved-drafts.ts";
import { withTransition } from "./view-transition.ts";

const storage = sessionDrafts();
const drafts = {
  load: (chatId: string) => loadDraft(storage, chatId),
  save: (chatId: string, message: OutgoingMessage) => saveDraft(storage, chatId, message),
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
      onMessage: (message) => {
        const update = () => dispatch({ type: "server", message });
        if (message.type === "chat-created") void withTransition("switch", update);
        else update();
      },
      onIncompatible: () => dispatch({ type: "incompatible" }),
    });
    connection.current = current;
    return () => current.close();
  }, []);

  const send = useCallback((message: ClientMessage) => connection.current?.send(message) ?? false, []);

  const { firstMessage } = state;
  useEffect(() => {
    if (firstMessage === undefined) return;
    saveDraft(storage, newChatDraft, firstMessage);
    return () => saveDraft(storage, newChatDraft, { prompt: "" });
  }, [firstMessage]);

  useEffect(() => {
    if (state.ready) removeOtherDrafts(storage, new Set(state.chats.map(({ id }) => id)));
  }, [state.ready, state.chats]);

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

  useEffect(() => {
    if (!state.ready) return;
    for (const [chatId, { status, ...message }] of Object.entries(state.submissions)) {
      if (status !== "ready" || !send({ type: "send", chatId, ...message })) continue;
      dispatch({ type: "prompt-sent", chatId, ...message });
    }
  }, [state.ready, state.submissions, send]);

  return <AppView state={state} dispatch={dispatch} send={send} drafts={drafts} />;
}
