# 11 — `urakle` start command + end-to-end check (checkpoint)

**Depends on:** 09, 10

## Do
- `pnpm start` (and a `urakle` bin) builds the web app if needed, starts the server, opens the browser at the real port.
- `pnpm dev`: server + Vite dev server with hot reload.
- Clean shutdown on Ctrl+C (all agents stopped).
- Manual smoke run with Claude in a scratch folder: two-turn chat, tool call, stop, restart server, history still there.

## Done when
- The goal in `../plan.md` works with Claude. Stop here and review before adding more agents.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
