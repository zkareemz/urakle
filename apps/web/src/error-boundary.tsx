import { Component, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { ActionButton, Mark } from "./ui.tsx";

type ErrorBoundaryProps = { fallback: ReactNode; children: ReactNode };

export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function UnshownPart() {
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <CircleAlert size={16} />This part of the chat could not be shown.
    </p>
  );
}

export function AppFailure() {
  return (
    <main className="app flex h-dvh flex-col items-center justify-center gap-3 px-5 text-center">
      <Mark size={42} />
      <h1 className="text-2xl font-semibold tracking-tight">This page stopped working</h1>
      <p className="max-w-md text-sm leading-6 text-muted">
        Running agents continue. Reload the page to see them again. If that does not help, go back to the list of chats.
      </p>
      <div className="mt-3 flex gap-2">
        <ActionButton variant="secondary" onPress={openChatList}>Back to chats</ActionButton>
        <ActionButton onPress={() => location.reload()}>Reload</ActionButton>
      </div>
    </main>
  );
}

function openChatList() {
  history.replaceState(null, "", location.pathname + location.search);
  location.reload();
}
