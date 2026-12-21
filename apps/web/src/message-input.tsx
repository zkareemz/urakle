import { useState, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button, TextArea, TextField } from "react-aria-components";
import type { AgentKind } from "@urakle/protocol";
import { AgentLogo } from "./agent-logo.tsx";
import type { Submission } from "./chat-state.ts";

type MessageInputProps = {
  agent?: AgentKind;
  profile: string;
  running: boolean;
  connected: boolean;
  initialDraft?: string;
  selection: string;
  submission: Submission | undefined;
  onSend(prompt: string): boolean;
  onDiscardSubmission(): void;
  onStop(): void;
};

export function MessageInput({
  agent,
  profile,
  running,
  connected,
  initialDraft,
  selection,
  submission,
  onSend,
  onDiscardSubmission,
  onStop,
}: MessageInputProps) {
  const [draft, setDraft] = useState(initialDraft ?? "");
  const prompt = submission?.prompt ?? draft;
  const awaitingServer = submission !== undefined && submission.status !== "not-sent";
  const canSend = connected && !running && !awaitingServer && prompt.trim() !== "";

  const submit = () => {
    if (canSend && onSend(prompt)) setDraft("");
  };

  const edit = (text: string) => {
    if (submission !== undefined) onDiscardSubmission();
    setDraft(text);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.target instanceof HTMLTextAreaElement && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      className="mx-auto w-full max-w-3xl px-4 pt-3 pb-5 sm:px-6 sm:pb-7"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="rounded-[22px] border border-outline bg-surface p-3 shadow-composer focus-within:border-muted">
        <TextField aria-label="Message" value={prompt} onChange={edit} isReadOnly={awaitingServer}>
          <TextArea
            className="block min-h-8 max-h-[28dvh] w-full resize-none field-sizing-content px-1.5 py-1 text-base leading-6 outline-none placeholder:text-muted sm:min-h-14 sm:text-[15px]"
            rows={1}
            placeholder={running ? "Write a follow-up…" : "Message the agent…"}
          />
        </TextField>
        <div className="@container mt-2 flex items-center gap-2 pl-1.5">
          <AgentLogo agent={agent} size={18} />
          <div className="mr-auto flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs font-medium text-muted sm:text-[13px]" title={profile}>
            <span className="sr-only">{profile}</span>
            <span className="wrap-anywhere">{selection}</span>
          </div>
          {running ? (
            <Button
              className="flex h-9 items-center gap-2 rounded-full bg-ink px-4 text-sm font-medium text-surface data-disabled:opacity-40"
              isDisabled={!connected}
              onPress={onStop}
            >
              <Square size={12} fill="currentColor" />Stop
            </Button>
          ) : (
            <>
              <span className="mr-1 hidden shrink-0 text-xs text-muted @lg:block">Shift + Enter for a new line</span>
              <Button
                type="submit"
                aria-label="Send message"
                className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-surface transition data-hovered:brightness-90 data-disabled:opacity-50"
                isDisabled={!canSend}
              >
                <ArrowUp size={21} strokeWidth={2.25} />
              </Button>
            </>
          )}
        </div>
      </div>
    </form>
  );
}
