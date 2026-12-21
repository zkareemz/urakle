# 09 — Server app (`apps/server`)

**Depends on:** 03, 04, 06, 07, 08

The only place packages meet; no agent-specific code here.

## Do
- Startup: `config` → paths, user profiles, port; `store` with `dbPath`; `detect` with user profiles.
- HTTP server on the configured port (free port fallback); serves the built web app.
- WebSocket: on `hello` send `init` (profiles, chats, default working folder); handle the other protocol messages.
- On `send`:
  1. Save a `user` event, set chat `running`.
  2. Adapter builds the command; `createParser()` for this turn; runner starts it in the chat's folder.
  3. Each stdout line → parser → stamp `chatId`, `seq`, `timestamp` → store (no deltas) + push to clients.
  4. Save the agent session id from the `session` event for the next turn.
- On exit: `flush()` the parser, then always emit `turn-end`:
  - `stopped` if the user stopped it; `failed` with exit code + stderr tail if exit ≠ 0 or spawn failed; else `completed`.
  - Set chat `idle`, so the UI is never stuck in running.
- One running process per chat; `send` while running is rejected with a clear error.
- `stop` → runner stop; shutdown → `stopAll()`.
- Refuse a working folder that is the urakle repo or the app-data folder.

## Done when
- A WebSocket test client can: create a chat, send to Claude, receive events, stop a run (`turn-end: stopped`), reload history with user + agent events.
- A profile pointing at a missing binary gives `turn-end: failed` with a readable message.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
