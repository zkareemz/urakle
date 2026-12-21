import { useState, type FormEvent, type KeyboardEvent } from "react";

export type MessageInputProps = {
  running: boolean;
  connected: boolean;
  onSend(prompt: string): boolean;
  onStop(): void;
};

export function MessageInput({ running, connected, onSend, onStop }: MessageInputProps) {
  const [prompt, setPrompt] = useState("");
  const canSend = connected && !running && prompt.trim() !== "";

  const submit = () => {
    if (!canSend) return;
    if (onSend(prompt)) setPrompt("");
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="message-input" onSubmit={onSubmit}>
      <textarea
        value={prompt}
        rows={3}
        placeholder={running ? "The agent is working…" : "Message the agent (Enter to send, Shift+Enter for a new line)"}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {running ? (
        <button type="button" className="stop" disabled={!connected} onClick={onStop}>
          Stop
        </button>
      ) : (
        <button type="submit" disabled={!canSend}>
          Send
        </button>
      )}
    </form>
  );
}
