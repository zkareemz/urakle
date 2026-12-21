# 07 — `@urakle/adapters` + Claude adapter

**Depends on:** 02, 05

Pure translation: builds the command and parses output. Does not spawn (that's `runner`) and knows nothing about chats.

## Do
- `AgentAdapter` interface:
  - `kind`, `capabilities`
  - `buildCommand({ profile, prompt, sessionId? })` → `{ command, args, env }`
  - `createParser()` → a fresh parser per turn with `push(line)` → `AgentEventBody[]` and optional `flush()` on exit.
- Parsers hold per-turn state (e.g. avoid duplicating Claude's final `result` text after the assistant message; join deltas if an agent only sends deltas).
- Registry: `registerAdapter()`, `getAdapter(kind)`.
- Claude adapter: skip-permissions flag, live tokens, `--resume <id>` on follow-ups, prompt safe when it starts with `-`.
- Unknown or malformed lines are ignored without crashing.
- If a turn produced output but none of it was recognized, `flush()` returns an `error` event saying the CLI's output format may have changed.

## Done when
- Tests replay the Claude fixtures through `createParser()` and check the event list, including no duplicated final text.
- Two parsers used at the same time don't affect each other.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
