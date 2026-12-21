# Plan: urakle core (POC)

## Goal
- Run one command: the server starts, a browser opens, you type a message and see the agent's reply stream in.
- This is the core of a product for many users: nothing specific to one person or machine is hard-coded.

## Product rules
- Name: urakle. Packages `@urakle/*`, env vars `URAKLE_*`, app-data folder `urakle`, command `urakle`.
- No user paths, account names or agent lists in code; everything comes from detection, config or OS-standard locations.
- Agents in the UI = installed agents found by `detect` + extra profiles from the user's config.
- Profile = agent kind + optional binary path, env vars and extra args (e.g. one user's second Claude account is a profile with its own CLAUDE_CONFIG_DIR).
- App data (config, sqlite) lives in the OS app-data folder (macOS Application Support, Linux XDG, Windows AppData); overridable by env var.
- Port configurable; fall back to a free port if busy.
- Target macOS, Linux and Windows; OS-specific process-tree and path handling isolated in `config`, `detect`, `runner` and `server`.

## Scope decisions
- Agents supported at start: Claude Code, Codex, agy, each picked per chat.
- Multi-turn: each chat stores the agent's session id; follow-ups resume it.
- Output: stream everything over a WebSocket: text, tool calls, tool results, errors, done.
- Permissions: auto-approve with each CLI's skip flag. FUTURE: approve/deny in the browser.
- Working folder: chosen per chat, prefilled from config; server refuses its own repo and data folder.
- Several chats in a sidebar, saved with node:sqlite in the app-data folder.
- Stop button kills the chat's whole process tree; all agents are killed on server shutdown.
- Prompt passed as an argument; stdin ignored so no agent hangs; guard prompts that start with `-`.
- Live tokens streamed to the browser only; the database stores completed events.

## Modularity: one capability per package
- Each capability is its own package with a small interface and a registry of implementations.
- Adding a case (new agent, detector, store) = one new implementation; users of the package don't change.
- Dependencies point one way; apps only wire packages together.

## Packages (pnpm workspace)
- packages/protocol: shared types only (events, client/server messages, profiles).
- packages/config: app-data paths, config file loading, profile list.
- packages/detect: one detector per agent (binary on PATH, version); registry.
- packages/adapters: one adapter per agent (build command, parse JSON, resume, capabilities); registry.
- packages/runner: spawn, stream lines, kill process tree.
- packages/store: Store interface + sqlite implementation.
- apps/server: HTTP + WebSocket, wires the packages, serves the built web app.
- apps/web: Vite + React; chat sidebar, agent picker, event stream, input, stop.

## Steps
1. Scaffold workspace, TypeScript configs, `start` and `dev` scripts.
2. protocol, config, runner packages.
3. detect + Claude adapter; capture a real JSON sample first.
4. store, then server (WebSocket, one process per chat, history replay).
5. web UI.
6. End-to-end check with Claude, then Codex and agy adapters + detectors.
   - Codex always gets `--skip-git-repo-check` (exec and exec resume); never `git init` a user folder.
7. `start` builds web, starts server, opens browser.

## Out of scope
- Approval UI, git worktrees, ACP, auth.

## Testing
- Each package has small automated tests with `node:test` (adapters replay saved agent fixtures, no live agent calls).
- Server tested with a WebSocket test client; full app checked with a manual smoke run per agent.
- Task breakdown and per-task checks live in `tasks/`.

## Risks
- Each CLI's JSON shape differs and can change between versions; adapters report a clear error when they recognize nothing in a turn's output (no version checks).
- Auto-approve lets agents edit and run anything in the chosen folder.
