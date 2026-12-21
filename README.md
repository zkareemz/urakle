# urakle

A local app to run and chat with AI coding agents (Claude Code, Codex, agy, …) from one browser UI.

urakle has no model of its own. It drives the agent CLIs you already have installed and signed in to, so usage counts against your own plans or API keys. Your code and prompts go from your machine straight to each agent's provider.

> **Status:** early proof of concept, not usable yet. See [`tasks/`](tasks/README.md) for progress.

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

## Getting started (planned)

```sh
pnpm install
pnpm start      # builds, starts the server, opens the browser
pnpm dev        # development mode with hot reload
```

## Configuration (planned)

urakle keeps its data (config and chat history) in the OS app-data folder:

- macOS: `~/Library/Application Support/urakle`
- Linux: `$XDG_DATA_HOME/urakle` (default `~/.local/share/urakle`)
- Override with `URAKLE_HOME`.

An optional `config.json` there can add **profiles**, e.g. a second account for the same agent:

```json
{
  "profiles": [
    { "id": "claude-work", "label": "Claude (work)", "agent": "claude",
      "env": { "CLAUDE_CONFIG_DIR": "~/.claude-work" } }
  ]
}
```

## ⚠️ Safety

For now agents run with **all permissions auto-approved**: they can edit files and run commands in the chat's working folder without asking. Only point chats at folders you are fine with an agent changing. Approving actions in the browser is planned.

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
