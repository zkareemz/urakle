import { useState } from "react";
import type { StoredEvent } from "./chat-state.ts";
import { formatToolInput, previewOf, turnEndText } from "./event-text.ts";

export function EventItem({ event }: { event: StoredEvent }) {
  switch (event.type) {
    case "user":
      return <div className="event user-message">{event.prompt}</div>;
    case "text":
      return <div className="event agent-text">{event.text}</div>;
    case "tool-call":
      return (
        <details className="event tool-call">
          <summary>
            Tool call: <code>{event.name}</code>
          </summary>
          <pre>{formatToolInput(event.input)}</pre>
        </details>
      );
    case "tool-result":
      return (
        <details className={event.isError ? "event tool-result failed" : "event tool-result"}>
          <summary>{event.isError ? "Tool result (error)" : "Tool result"}</summary>
          <pre>{event.output}</pre>
        </details>
      );
    case "error":
      return (
        <div className="event agent-error">
          <ShortenedText text={event.message} />
        </div>
      );
    case "turn-end": {
      const text = turnEndText(event);
      return text === undefined ? null : (
        <div className={event.reason === "failed" ? "event turn-end failed" : "event turn-end"}>
          <ShortenedText text={text} />
        </div>
      );
    }
    case "session":
    case "text-replaced":
      return null;
  }
}

function ShortenedText({ text }: { text: string }) {
  const [showsAll, setShowsAll] = useState(false);
  const preview = previewOf(text);
  if (preview === text) return text;
  return (
    <>
      {showsAll ? text : `${preview}…`}
      <button type="button" className="show-all" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)}>
        {showsAll ? "Show less" : "Show all"}
      </button>
    </>
  );
}
