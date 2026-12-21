# urakle

A local app to run and chat with AI coding agents (Claude Code, Codex, agy, …) from one browser UI.

urakle has no model of its own. It drives the agent CLIs you already have installed and signed in to, so usage counts against your own plans or API keys. Your code and prompts go from your machine straight to each agent's provider.

> **Status:** early proof of concept. Works end to end with Claude Code, Codex and agy. See [`tasks/`](tasks/README.md) for progress.

## How it works

```
browser (web app)  ⇄  WebSocket  ⇄  urakle server  ⇄  agent CLIs (one process per turn)
                                        │
                                     SQLite (chat history)
```

- The server finds which agents are installed and lists them in the UI.
- Each chat runs one agent in a working folder you choose; replies, tool calls and results stream into the page live.
- Follow-up messages continue the agent's own session.
- History is saved locally and survives restarts.

## Requirements

- Node.js 22.18 or newer, pnpm
- macOS or Linux (Windows later)
- At least one supported agent CLI installed and signed in

## Getting started

```sh
pnpm install
pnpm start      # builds everything, starts the server and opens the browser
pnpm dev        # server from the TypeScript sources + web UI with hot reload
```

`pnpm start` serves the web UI from the server itself (HTTP and WebSocket on `127.0.0.1`) and opens it in your browser at the port really in use. If no browser can be opened (`open` on macOS, `xdg-open` on Linux), it prints the address to open yourself. Add `--no-open` to skip the browser: `pnpm start --no-open`.

`pnpm dev` starts the server and a Vite dev server for the web UI, which forwards the WebSocket to the server; open the address it prints for the web app. Changes to the web app show up without a reload.

Stop either with Ctrl+C; running agents are stopped too. They are also stopped if the server crashes or is force-killed.

### The `urakle` command

`pnpm link --global` (from the repository folder) installs a `urakle` command. It works like `pnpm start`, except that it builds the app only if there is no build yet or something changed since the last one (e.g. after an update). It accepts `--no-open` too.

## Development

```sh
pnpm install
pnpm typecheck  # checks every package, no build needed
pnpm test       # runs all tests with node:test, no build needed
pnpm build      # emits dist/ in every package
```

Packages export two entry points: `src/index.ts` under the `development` condition (used by `dev`, `test` and the type checker) and `dist/index.js` by default (used by `start`). In development Node runs the TypeScript sources directly, so there is no extra tool.

The web app (`apps/web`) is the exception: Vite builds it into `apps/web/dist`, which the server serves. Its logic that is not UI lives in plain modules, tested with `node:test` like the packages.

## Configuration

urakle keeps its data (config and chat history) in the OS app-data folder:

- macOS: `~/Library/Application Support/urakle`
- Linux: `$XDG_DATA_HOME/urakle` (default `~/.local/share/urakle`)
- Windows: `%APPDATA%\urakle`
- Override with `URAKLE_HOME` (the folder itself, not its parent).

An optional `config.json` there can set the port and default working folder, and add **profiles**, e.g. a second account for the same agent:

```json
{
  "port": 4000,
  "defaultWorkingFolder": "~/projects",
  "profiles": [
    { "id": "claude-work", "label": "Claude (work)", "agent": "claude",
      "env": { "CLAUDE_CONFIG_DIR": "~/.claude-work" } }
  ]
}
```

- `port`: 1 to 65535; default 4317. If it is busy, the server picks a free port and prints it.
- `defaultWorkingFolder`: absolute path, prefilled for new chats.
- `profiles`: each needs a unique `id`, a `label` and an `agent`; optional are `binaryPath` (absolute path), `env` (string values) and `extraArgs` (list of strings).

Every detected agent also gets a default profile, with the agent kind as its `id` (e.g. `claude`). A profile of yours with the same `id` replaces it, even if yours is unavailable. Without `binaryPath`, a profile uses the program found on `PATH` for its agent. A profile whose program is missing or is not an executable file is not offered; the reason is printed in the terminal at startup.

Every top-level field is optional. A leading `~/` (or a lone `~`) means your home folder in `defaultWorkingFolder`, `binaryPath` and `env` values; it is left as is everywhere else, including `extraArgs`. Unknown fields and wrong values are errors that name the field.

## ⚠️ Safety

For now agents run with **all permissions auto-approved**: they can edit files and run commands in the chat's working folder without asking. Only point chats at folders you are fine with an agent changing. urakle refuses its own folder and its app-data folder, and any folder inside them. Approving actions in the browser is planned.

## Repository layout

```
apps/
  server/      HTTP + WebSocket server; wires the packages together
  web/         browser UI (Vite + React)
packages/
  protocol/    shared types
  config/      app-data paths, config file, profiles
  runner/      starts and stops processes
  detect/      finds installed agents
  adapters/    talks to each agent CLI
  store/       chat history (SQLite)
```

## Docs

- [`plan.md`](plan.md): goals, product rules, scope
- [`tasks/`](tasks/README.md): implementation tasks in order
- [`GLOSSARY.md`](GLOSSARY.md): terms used in code and docs
- [`AGENTS.md`](AGENTS.md): instructions for AI coding agents working on this repo
