# 02 — `@urakle/protocol`

**Depends on:** 01

Shared types only, no runtime logic, no urakle dependencies. Every other package may import from here.

## Do
- `AgentKind` (string id, open set, not a fixed union) and `AgentCapabilities` (resume, live tokens, skip-permissions).
- `Profile`: id, label, agent kind, optional binary path, env vars, extra args.
- `AgentEventBody` (what adapters produce, no chat info): `session`, `text-delta`, `text`, `tool-call`, `tool-result`, `error`.
- `ChatEvent` (what is stored and sent): body + `chatId`, `seq`, `timestamp`; plus server-made kinds:
  - `user`: the prompt you sent, so history replays both sides.
  - `turn-end`: reason `completed` | `stopped` | `failed`, exit code, stderr tail when failed.
- `Chat`: id, title, profile id, working folder, agent session id, status (`idle` | `running`).
- Client → server: `hello`, `list-chats`, `create-chat`, `open-chat`, `send`, `stop`.
- Server → client: `init` (profiles, chats, default working folder), `chats`, `chat`, `history`, `event`, `error`.

## Done when
- Types compile and are exported from `index.ts`; no imports from other urakle packages.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
