# 08 — `@urakle/store`

**Depends on:** 02 (not `config`: the server passes `dbPath` in)

## Do
- `Store` interface: create/list/get chat, set session id, title and status, append event, list events for a chat.
- `openSqliteStore(dbPath)` using `node:sqlite`; creates the parent folder if needed.
- Tables `chats` and `events`; simple versioned migrations.
- Store `user`, completed agent events and `turn-end`; never `text-delta`.
- On open, reset any chat left `running` (crash or kill) to `idle`.

## Done when
- Tests on a temp database: create chat, append events, reload in order, migrations run once, `running` reset on reopen.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
