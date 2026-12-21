import { useEffect, useState } from "react";
import { chatName, profileLabel, type AppState } from "./chat-state.ts";
import { NewChatForm } from "./new-chat-form.tsx";

export type SidebarProps = {
  state: AppState;
  onSelect(chatId: string): void;
  onCreate(profileId: string, workingFolder: string): void;
};

export function Sidebar({ state, onSelect, onCreate }: SidebarProps) {
  const [formOpen, setFormOpen] = useState(false);
  const canCreate = state.ready && state.connection === "open";

  useEffect(() => setFormOpen(false), [state.selectedChatId]);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="app-name">urakle</span>
        <button type="button" disabled={!canCreate} onClick={() => setFormOpen((open) => !open)}>
          {formOpen ? "Cancel" : "New chat"}
        </button>
      </div>
      {formOpen && canCreate && (
        <NewChatForm
          profiles={state.profiles}
          defaultWorkingFolder={state.defaultWorkingFolder}
          creating={state.pendingRequestId !== undefined}
          onCreate={onCreate}
        />
      )}
      <nav className="chat-list">
        {state.chats.length === 0 && state.ready && <p className="hint">No chats yet.</p>}
        {state.chats.map((chat) => (
          <button
            type="button"
            key={chat.id}
            className={chat.id === state.selectedChatId ? "chat-item selected" : "chat-item"}
            onClick={() => onSelect(chat.id)}
            title={chat.workingFolder}
          >
            <span className="chat-item-name">{chatName(chat)}</span>
            <span className="chat-item-meta">
              {profileLabel(state, chat.profileId)}
              {chat.status === "running" && <span className="running-dot"> · running</span>}
            </span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
