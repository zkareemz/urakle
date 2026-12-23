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

## Named agents and sub-chats

### Context
Today each chat runs one agent. The goal is to define agents once (e.g. `claude-review` = Claude, Opus, high) and have the main agent of any chat hand them tasks: "use #claude-review to review the changes and give its feedback to #claude-implementer to fix them". The main agent, on any CLI, orchestrates. The work of the others stays visible without filling the main chat.

### Decisions made with the user
- **Define**: Settings page, saved in urakle's database, effective without a restart. Fields: name, profile, model, effort, optional description, optional instructions.
- **Mention**: `#name` in the message box (no clash with Codex's `$skill`).
- **When used**: only when a message, skill or other workflow text asks for it; the main agent judges, never by default. Several may run in parallel.
- **Display**: sub-chats nested under their main chat in the left sidebar, plus one line per task in the main chat, styled like tool lines. Clicking either opens a **read-only modal** with the sub-chat.
- **Follow-ups**: the same agent continues its sub-chat by default; the main agent can ask for a new one.
- **Main ends early**: sub-agents finish, then urakle starts a main turn with their results.
- **Nesting**: one level; sub-agents cannot delegate.
- **Stop**: main Stop ends everything; the modal has Stop for that sub-agent only, and the main agent is told.

Terms: `GLOSSARY.md` already uses "Sub-agent" for helpers a CLI starts itself. New terms: **Named agent**, **Sub-chat**, **Task** (one request to a named agent), **Main chat**.

### How delegation works
One mechanism for all CLIs: the main agent runs a small urakle command in its shell. agy only offers a permanent `mcp add`, so per-run MCP tools would not cover all three.

```
main agent -> shell: urakle-agent.js run claude-review -> HTTP on 127.0.0.1 -> server starts a turn in the sub-chat
main agent <- result text, or "still running: use wait <taskId>"
```

- **Helper** `apps/server/bin/urakle-agent.js`: plain JS, Node built-ins only. `list`, `run <name> [--new]` (task from stdin or arguments), `wait <taskId>…`. Called by absolute path with `process.execPath`, because `urakle` may not be on `PATH` (npx, `pnpm dev`).
- **Waiting**: `run` and `wait` return the result, or "still running" after about 90 s. Claude Code limits shell commands; agy and Codex background them after about 10 s and follow up themselves.
- **Address and chat id are arguments, not env vars**: agy can run through a shared server, so env may not reach its shell.
- **The note**: text telling the main agent what `#name` means, the agents with descriptions, the exact command, "use only when asked", and "wait before you finish".
  - Appended to the end of the prompt sent to the CLI, so `/skill` prompts still work. The stored message stays as typed.
  - Sent on a session's first turn, when its text changed (agents edited, new port), and when a message mentions a known `#name`. A hash per chat records the last one sent; it is cleared with the session.
  - Not sent if no agents exist, in sub-chats, or for a `/command` that is not a known skill.

#### Rules in the server
- Requests are accepted only for a known main chat whose turn is running. The endpoint uses the existing loopback host check and rejects any request with an `Origin` header.
- A sub-chat uses the main chat's working folder. Instructions are put before the first task of each sub-chat.
- If an agent's profile, model or effort changed since its sub-chat was made, the next task starts a new sub-chat.
- A second task for a busy sub-chat is refused with "wait or use `--new`".
- At most 8 tasks run at once per main chat (my default, to limit runaway usage).
- A result is the sub-agent's last text plus any error, cut to 20,000 characters with a notice.
- **Automatic main turn**: when the main turn ended as `completed`, all its tasks have ended and some results were not collected. Uncollected results are instead added to your next message if you write first, or if the main turn failed. Never after Stop or during shutdown.

### Changes

**`packages/protocol`** (version 2 → 3)
- `NamedAgent`; `Chat.parent?: { chatId, agentName }`; `init.agents`.
- Client: `save-agent`, `delete-agent` (with `requestId`). Server: `agents`, `agent-saved`.
- Stored events in the main chat: `task-started { taskId, agentName, subChatId, task }`, `task-ended { taskId, reason, errorText? }`.
- `user` event: optional `origin: "main-agent" | "task-results"`. `tool-call`: optional `delegation: true`.

**`packages/store`**
- Migration: `named_agents` table; `chats` gets `parent_id` (cascade delete), `agent_name`, `note_hash`.
- Named agent operations. Names: lowercase letters, digits, `-`, `_`; start with a letter; unique; so `#123` and `# Title` never match.
- `closeInterruptedTurns` also ends open tasks as failed.
- Extend the checks in `stored-event-body.ts` and the web's `server-message.ts` together (`stored-event-agreement.test.ts` keeps them aligned).

**`apps/server`**
- New `tasks.ts` (task lifecycle, waiting, uncollected results, automatic turn), `task-requests.ts` (HTTP endpoint in front of `serveStaticFiles`), `agent-note.ts` (note and hash).
- `chat-service.ts`: extract turn starting from `send` so chats and tasks share it. Reject `send` to sub-chats; main Stop also stops tasks; deleting a main chat requires all its sub-chats to be idle and broadcasts each deletion. Reuse the model/effort checks of `createChat` for agents.
- `turn.ts`: separate stored prompt from sent prompt; `onEnd` receives the end reason; mark tool calls whose input contains the helper's absolute path as `delegation`.
- `client-message.ts`, `scripts/pack-release.ts`: new messages; ship the helper.

**`apps/web`**
- `settings-view.tsx`: list, add, edit, delete agents. Move `ChoiceField` and the profile/model/effort fields out of `new-chat-form.tsx` and share them; reuse `modelSelection`.
- `agent-menu.ts`: `#` token and matching with `matchByName`, as in `skill-menu.ts`. Generalize draft chips from files to files + agents (`message-draft.ts`, `editor-dom.ts`).
- `sidebar.tsx`: sub-chats indented under the main chat, with status; expanded for the selected chat, otherwise behind a count.
- `transcript.ts`, `event-item.tsx`: a task line (agent, first line of the task, time, status) that folds `task-ended` into `task-started` by `taskId`. Hide successful `delegation` tool calls; keep failed ones visible. Show `task-results` messages as a small muted line and leave them out of Up/Down recall.
- `chat-view.tsx`: extract the conversation log; `sub-chat-modal.tsx` shows it without a message box, with agent, model, status, Stop and Close. Messages are labelled "Main agent", not "You". Open and reopen after reconnect via `open-chat`.
- Preview scenarios: parallel tasks, failed task, sub-chat modal, settings.

No adapter, detector or runner change is expected.

### Order of work
1. Add this plan to `plan.md` as a new section, keeping its existing content.
2. **Check the mechanism first** with a throwaway helper and folder on all three CLIs: a task of about 3 minutes, two in parallel, quoting of multi-line tasks, and that agy keeps its turn open. If a CLI fails this, stop and discuss before building.
3. Protocol and store.
4. Server and helper.
5. Web: settings, `#` menu, task lines, sidebar, modal.
6. `README.md` (including the safety note: sub-agents are auto-approved and may edit the same folder in parallel), `GLOSSARY.md`, `tasks/OPEN.md`.

`AGENTS.md` refers to `tasks/README.md`, which no longer exists, so there is no task list to update.

### Known limits
- After an urakle restart, running tasks are marked failed and uncollected results are not sent automatically; they stay readable in the sub-chat.
- The helper's quoting on Windows shells is untested until someone runs it there.

### Verification
- `pnpm typecheck`, `pnpm test`, `pnpm build`.
- Store tests: migration of an old database, cascade delete, interrupted tasks, name rules.
- Server tests with `fakeRun` and the fake agent script: run/wait/result, continue vs `--new`, changed agent, busy and limit refusals, no nesting, idle chat and `Origin` refused, Stop of all and of one, automatic turn exactly once, note sent only when needed.
- Web tests: `#` token, chips, transcript folding, state for sub-chats.
- `pnpm dev:ui` for the new scenarios.
- Manual run in a throwaway folder: an agy main chat with "use #claude-review to review the changes and give its feedback to #claude-implementer to fix them"; then two agents in parallel, both Stops, and a skill that names an agent. Repeat the first with Claude Code and Codex as the main agent.
- `pnpm pack:release`, then delegate once from the packaged build.

### Follow-up changes (after the first review and trial)
- **Continue a chosen sub-chat**: the main agent can continue any earlier sub-chat of this chat by one of its task ids. The note says to give follow-up work to the agent that did the original work, and to use `--new` only for an independent look or extra parallel work.
- **Questions from a named agent**: they come back as the task's result. The note tells the main agent to answer by continuing that sub-chat, or to ask the user when it cannot answer.
- **Queued messages**: a message sent while a turn runs is queued in the database and sent when the turn completes. After Stop, a failed turn or a restart it is held until the user sends or removes it. A queued message goes before an automatic turn and carries the uncollected results.
- **Automatic turns**: never for tasks from a turn that was stopped or failed. Their results go with the next message that can carry them.
- **Results** count as collected only when the turn that carries them completes; their combined size is limited.
- **Task commands** are hidden from the main chat only when the tool call does nothing else.
- **`#` list**: each row shows the agent's logo, model and effort next to its name, with the description below. On narrow screens the model part is cut before the name.
