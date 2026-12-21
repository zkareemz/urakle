# 10 — Web app (`apps/web`)

**Depends on:** 02, 09

Vite + React; talks to the server only through `@urakle/protocol` messages.

## Do
- On connect send `hello`; use `init` to fill the sidebar, profile picker and default working folder.
- Sidebar: list of chats; "New chat" with profile picker (from server, not hard-coded) and working folder field (prefilled).
- Chat view: history and live events (your messages, text, tool calls, tool results, errors), text deltas joined as they arrive.
- Input box; Stop button while running; running state ends on `turn-end`, with the failure reason shown if it failed.
- Reconnect to the WebSocket and reload history after a refresh.

## Done when
- In the browser: create a chat, send a message, watch the reply stream, stop a run, refresh and see both sides of history.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
