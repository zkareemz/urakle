# Pre-Beta Audit, Part 1: Architecture & Technical Debt

**Verdict:** the architecture is sound and nothing needs a rewrite. Package boundaries are real, there are no import cycles, and risky areas (process cleanup, crash recovery, untrusted input) are handled with care. The debt is concentrated in a few places:

| # | Fix before beta | Why | Size |
| --- | --- | --- | --- |
| 1 | Give chats a title ([D1](#d1-chat-titles-are-documented-but-never-set)) | Every main chat is named after its folder, so chats in one project look the same | S |
| 2 | Do not hold the first page load for model checks ([D2](#d2-the-ui-waits-for-every-agent-cli)) | One slow or failing CLI can delay the whole UI by about 15 s, on every reconnect | M |
| 3 | Report why a model, skill or limit check failed ([D3](#d3-discovery-failures-leave-no-trace)) | Failures are dropped without a trace, so beta reports cannot be diagnosed | S |
| 4 | Restore or replace `plan.md` and `tasks/` ([D4](#d4-the-documented-source-of-truth-is-gone)) | `AGENTS.md` tells every AI agent to obey files that no longer exist | S |
| 5 | Remove code that only tests use ([D5](#d5-dead-and-test-only-surface)) | Also removes a duplicated Windows launcher | S |

The main structural work, best done before the next large feature, is splitting `chat-service.ts` (D7) and keeping one set of message validators (D6).

Sizes: **S** = one or two production files, **M** = several files in one or two modules, **L** = crosses most modules.

---

## 1. Scope & Coverage Checklist

**Revision:** `798df2d115196df6df8d1712c01ebb363c7cc0af` (`main`, 2026-12-23, clean tree), version 0.4.0.

**Method:** static reading and tracing. No build, test, install or Git change was run. The import graph came from a throwaway script kept outside the repo and since deleted. Query plans came from `EXPLAIN QUERY PLAN` on an in-memory copy of the schema, using Node 26.15.1 (CI uses 22.20.0).

**Assumptions**
- The beta stays local: one user per machine, server on `127.0.0.1`, no hosted part.
- Design intent was checked against `plan.md`, `still-open.md` and `tasks/OPEN.md` as they were at `798df2d^`, because `798df2d` deleted them.
- Behaviour of the agent CLIs was not tested. Claims that depend on it are labelled.

| Module | Production / test lines | Status |
| --- | --- | --- |
| `apps/server` (incl. `bin/`) | 2,886 / 4,650 | reviewed; tests sampled |
| `apps/web` | 4,052 / 1,454 | reviewed; `preview/scenarios.ts` and tests sampled |
| `packages/protocol` | 198 / 0 | reviewed |
| `packages/config` | 338 / 648 | reviewed; tests unreviewed |
| `packages/detect` | 477 / 842 | reviewed; tests sampled |
| `packages/adapters` | 1,339 / 2,276 | reviewed; tests and fixtures sampled |
| `packages/runner` | 1,100 / 1,905 | reviewed; tests unreviewed |
| `packages/store` | 674 / 1,124 | reviewed; tests sampled |
| `scripts/`, `install.sh`, `install.ps1`, `.github/workflows/` | n/a | reviewed |
| `docs/` (landing page) | n/a | sampled |
| `pnpm-lock.yaml` | n/a | unreviewed |

---

## 2. System Map

### Stack

| Area | Choice |
| --- | --- |
| Runtime | Node ≥ 22.18, ES modules, TypeScript 7 strict; TypeScript sources run directly in development |
| Server | Node built-ins only: `node:http`, a hand-written WebSocket, `node:sqlite` |
| Web | React 19, React Aria Components, Tailwind 4, Streamdown (Markdown), Vite 8 |
| Storage | One SQLite file and an optional `config.json` in the app-data folder; drafts in the tab's `sessionStorage` |
| External services | None called by the app itself. Agent CLIs contact their own providers. Installers use GitHub and nodejs.org |
| Delivery | npm tarball, Homebrew formula, shell and PowerShell installers, GitHub Pages site |

### Directory roles

| Path | Role | Depends on |
| --- | --- | --- |
| `packages/protocol` | Shared types (no runtime code) | none |
| `packages/config` | App-data paths, `config.json` | protocol |
| `packages/detect` | Finds agent programs on `PATH`, merges profiles | protocol |
| `packages/adapters` | Per agent: command line, output parser, limits/models/skills queries | protocol |
| `packages/runner` | Starts, streams and kills process trees; watchdog | none |
| `packages/store` | `Store` interface and SQLite implementation | protocol |
| `apps/server` | HTTP, WebSocket, chats, turns, tasks; wires the packages | all packages |
| `apps/web` | Browser UI | protocol |

**Confirmed:** the package manifests and the import graph agree with this table, and there are no cycles, even counting type-only imports.

```
browser: AppState reducer (chat-state.ts)
   │  WebSocket JSON: ClientMessage / ServerMessage
   ▼
server.ts ──► chat-service.ts ◄──► tasks.ts ◄── POST /agent-tasks ◄── urakle-agent.js
   │              │      │                                               ▲
   │              │      └─► turn.ts ─► adapters (command, parser)       │ run in the
   │              │             └─────► runner ─► agent CLI ─────────────┘ agent's shell
   │              └─► store ─► SQLite
   └─► limits.ts / models.ts / skills.ts ─► profile-query.ts ─► runner ─► agent CLI
```

### Traced write: sending a message (**Confirmed**)

1. `MessageInput.submit` (`apps/web/src/message-input.tsx:182-187`) calls `onSend`, which creates a request id and sends it (`apps/web/src/app-view.tsx:242-247`).
2. `parseClientMessage` checks the shape (`apps/server/src/client-message.ts:39-42`); `server.ts:108-137` routes it.
3. `send` drops duplicates, queues while a turn runs, or starts a turn (`apps/server/src/chat-service.ts:270-278`, then `321-329`, `342-361`, `398-443`).
4. `startTurn` saves the prompt and the running status together, then starts the CLI (`apps/server/src/turn.ts:80-89`; `packages/store/src/sqlite-store.ts:195-204,236-240`).
5. Output lines become events, are saved, then broadcast to every tab (`apps/server/src/turn.ts:149-160,182-186`; `apps/server/src/server.ts:58-61`).
6. The browser checks and reduces them (`apps/web/src/server-message.ts:72-79`; `apps/web/src/chat-state.ts:292-318`).

### Traced read: opening a chat (**Confirmed**)

`app.tsx:41-45` sends `open-chat` and `list-skills` → `chat-service.ts:228-249` sends pages and waits for the socket to drain between them → `sqlite-store.ts:179-193` limits each page by rows and bytes → `chat-state.ts:225-237` joins the pages → `transcript.ts:20-63` groups them into turns.

### Schema (`packages/store/src/migrations.ts:4-53`)

| Table | Key points |
| --- | --- |
| `chats` | `parent_id` → `chats` with cascade; `status` has a CHECK; index on `parent_id` |
| `events` | Primary key `(chat_id, seq)`; cascade; JSON `body`; **no index on `type`** |
| `named_agents` | Unique `name` |
| `queued_messages` | Unique `(chat_id, request_id)`; cascade |

All tables are `STRICT`. `profile_id` is a soft reference by design, because profiles live in `config.json` and detection; a missing one gives a clear error (`chat-service.ts:470-474`).

### Dependencies and abandoned code

- **Unused dependencies: none found (Confirmed).** Every declared dependency is imported in code, CSS or Vite config.
- **Overlapping libraries: none found (Confirmed).**
- **Abandoned code:** see [D5](#d5-dead-and-test-only-surface). The `opencode` logos ship in the app although no detector or adapter exists (`apps/web/src/agent-logo.tsx:4`); the README says this is for the preview. Harmless.

---

## 3. Technical Debt Inventory

Grouped by root cause. **When** is one of: before beta, after beta, or a trigger.

### Root cause A: features that stopped short of the user

#### D1. Chat titles are documented but never set
**Confirmed. Before beta. Size S.**

- `createChat` passes no title (`apps/server/src/chat-service.ts:197-202`), so the store saves `""` (`packages/store/src/sqlite-store.ts:207`).
- `Store.setTitle` exists (`packages/store/src/store.ts:36`, `sqlite-store.ts:232-234`), but only tests call it.
- The UI falls back to the folder name (`apps/web/src/chat-state.ts:355-358`). Only sub-chats get a title (`apps/server/src/tasks.ts:337-340`).
- The README promises titles and search by title (`README.md:20,23-24`), and preview chats have them (`apps/web/src/preview/scenarios.ts:91-93`). The preview therefore shows a state the product cannot reach.
- The deleted `tasks/OPEN.md` listed this as a suggestion.

**Smallest fix:** when a chat has no title, save the first line of its first prompt in the same transaction as `beginTurn`. `titleOf` already does the shortening (`apps/server/src/tasks.ts:357-360`). Existing chats need no migration; they keep the folder name until their next prompt.

#### D2. The UI waits for every agent CLI
**Confirmed in code; real delay requires verification. Before beta. Size M.**

- On `hello`, the server awaits `models.load()` before sending `init` (`apps/server/src/server.ts:114-123`). Until then the page has no chats, not even old ones.
- `load()` waits for all profiles (`apps/server/src/models.ts:19-26`), each with a 15 s limit (`apps/server/src/profile-query.ts:8,31`).
- Failures are not remembered (`models.ts:11-17`), so a profile that always fails is retried, and waited for, on every reload and reconnect.

**Smallest fix:** send `init` at once with the models known so far, then send the rest in a new message type. Older pages skip unknown types, so `GLOSSARY.md:59` requires no new protocol version. Also wait a while before retrying a failed profile, as `limits.ts:5,26` already does.

#### D3. Discovery failures leave no trace
**Confirmed. Before beta. Size S.**

- `runQuery` drops the exit code, `spawnError` and `stderrTail`, and swallows parser errors (`apps/server/src/profile-query.ts:33-48`).
- `limits.ts:32-36` and `skills.ts:29-31` turn any remaining error into `undefined`; `models.ts:22` ignores rejected checks.
- The user sees "Unavailable" or "Profile default"; the terminal shows nothing. There is no log file.

**Smallest fix:** have `runProfileQuery` return a reason, masked with the existing `maskSecrets`, and print it once per profile and check type. Turn failures already work this way (`turn.ts:126-131`).

### Root cause B: leftovers from task-by-task building

#### D4. The documented source of truth is gone
**Confirmed. Before beta. Size S.**

- `798df2d` ("clean") deleted `plan.md`, `still-open.md`, `tasks/OPEN.md` and the per-package reviews. `tasks/README.md` went earlier, in `4ee582d`.
- `AGENTS.md:9-10` still calls `plan.md` "the source of truth", and its workflow depends on `tasks/README.md` (`AGENTS.md:18-24`).
- `README.md:7,248-249` links to both, and that README ships to npm (`scripts/pack-release.ts:68-71`).
- The known limits, such as "results are lost after a restart", now exist only in Git history.

**Smallest fix:** restore a short `plan.md` (goals, product rules, decisions) and one known-limits file, then point `AGENTS.md` and `README.md` at them. Update the "early proof of concept" status line too.

#### D5. Dead and test-only surface
**Confirmed: the running app uses none of these. Before beta. Size S.**

| Code | Location |
| --- | --- |
| `detectAll`, `Detector.detect`, `readVersion` | `packages/detect/src/registry.ts:20-25`, `cli-detector.ts:24-30`, `read-version.ts:1-83` |
| Copy of `windows-command.ts` | `packages/detect/src/windows-command.ts:1-56`; byte-identical to the runner's, and imported only by `read-version.ts:4` |
| `AgentCapabilities` | Declared at `packages/protocol/src/index.ts:3-7`, set by each adapter, read only by tests |
| `list-chats` / `chats` messages | `protocol/src/index.ts:140,166`; the web app never sends `list-chats` |
| `userProfiles` | `packages/config/src/load-config.ts:16-18` |
| `RunHandle.onStderr` | `packages/runner/src/run.ts:44,96` |
| Program-name fallbacks (`?? "claude"` and similar) | `claude-adapter.ts:25`, `claude-control.ts:13`, `codex-adapter.ts:29`, `codex-query.ts:19`, `agy-adapter.ts:27`, `agy-limits.ts:8`, `agy-models.ts:9`, `agy-skills.ts:8`, all in `packages/adapters/src/` |

The fallbacks cannot run in the app, because every profile it offers has a `binaryPath` (`packages/detect/src/merge-profiles.ts:31-35,42,47`).

**Smallest fix:** delete version detection, which also removes the duplicate launcher without a new shared package. If versions are wanted in Settings later, let `apps/server` pass the runner in. Keep `AgentCapabilities` only if approvals are next (section 5). The fallbacks can stay until those files are next edited.

### Root cause C: one contract, written several times

#### D6. Message rules are kept in several places
**Confirmed. After beta, before the next protocol change. Size M.**

- `@urakle/protocol` has no runtime code, so checks are written by hand in `apps/server/src/client-message.ts:7-88`, `apps/web/src/server-message.ts:8-223` and `packages/store/src/stored-event-body.ts:6-52`.
- The stored-event rules exist twice (`server-message.ts:41-64`, `stored-event-body.ts:6-32`). A test keeps them equal, but it imports one app from another (`apps/server/src/stored-event-agreement.test.ts:9`).
- Other messages have no such test, and one has drifted: `isLimits` does not check `refreshFailed` (`server-message.ts:168-174` against `protocol/src/index.ts:26-31`). Harmless today.
- Also repeated: `/ws` (`server.ts:26`, `apps/web/src/connection.ts:5`) and the protocol version (`client-message.ts:5`, `server-message.ts:6`). A shared literal type protects the version; nothing protects `/ws`.

**Smallest fix:** move the checks, `protocolVersion` and `webSocketPath` into `@urakle/protocol`. This fits the dependency rule in `AGENTS.md:34` and adds no library.

#### D10. Text used as an interface
**Confirmed unless noted. After beta. Size S.**

- Whether a tool call was refused is decided by matching `urakle-agent error:` in its output (`apps/server/src/task-command.ts:7,38-40`). That text is written in `apps/server/bin/urakle-agent.js:15`, and an exception depends on a sentence in `tasks.ts:122`. Rewording any of them changes what users see. Share the strings within the server and add a test that covers the helper.
- The agent note says commands take "up to 100 seconds" (`agent-note.ts:27`), while the limit is `defaultWaitLimitMs` (`tasks.ts:59`). Generate the text from the constant.
- The server treats any message starting with `/word` as a CLI command (`agent-note.ts:9,55-57`; `chat-service.ts:379-386`; also `task-prompt.ts:17`). Codex skills use `$name`, so a Codex message such as "/tmp is full" carries no pending task results and, once the chat's skills are loaded, no agent note. **Likely** wrong for Codex. The rule belongs in the adapter, per `AGENTS.md:36`.

### Root cause D: modules that absorbed each new feature

#### D7. `chat-service.ts` is the server's "God" module
**Confirmed. After beta, before approvals or any new turn type. Size M.**

- One closure (`apps/server/src/chat-service.ts:89-475`) holds message routing, history, skills, files, the queue, prompt building, turn start and stop, named agents and deletion.
- It and `tasks.ts` call each other: eight callbacks one way (`chat-service.ts:109-120`), seven `tasks.*` methods the other (`:224,326,336,349,356,358,448,451`). The order in which a turn ends is hard to follow.
- Routing is split: `hello` and `pick-folder` are partly handled in `server.ts:114-137`. The `switch` in `respond` (`chat-service.ts:140-181`) has no exhaustiveness check, so a new message type can be ignored without a compile error.

**Smallest fix:** move two parts out, keeping behaviour: running turns (`turns`, `survivors`, `stoppingChats`, `beginTurn`, `stop`), and prompt building (`sendPrompt`, `continueMainChat`, `noteFor`, `promptKind`). Add a `never` check to `respond`.

#### D8. Web components take the whole state
**Confirmed; performance effect requires verification. After beta. Size M.**

- `ChatView` takes 11 props and passes most of them to `MessageInput`, which takes 17 (`apps/web/src/chat-view.tsx:11-23,70-88`; `message-input.tsx:48-66`).
- "Connected" is worked out in five places (`app-view.tsx:47,300`, `chat-view.tsx:40`, `sidebar.tsx:35`, `sub-chat-modal.tsx:21`), and the chat's profile lookup is repeated in most of the same components.
- `message-input.tsx` (461 lines) mixes the editor, keyboard handling and three suggestion menus. It and `editor-dom.ts` have no tests; the web app has no component tests at all.
- Every streamed piece of text re-renders the sidebar, which scans all chats for each chat (`sidebar.tsx:25-34,76`; `chat-state.ts:347-349`).

**Smallest fix:** add `isConnected` and `profileOf` selectors, move the menu code (`message-input.tsx:360-461`) to its own file, and test `editor-dom.ts` and sending. No state library is needed.

### Root cause E: work repeated without a limit

#### D9. Opening a chat always repeats work
**Confirmed; cost requires verification. After beta. Size S.**

- Selecting a chat starts an agent CLI to list skills every time (`app.tsx:44`; `chat-service.ts:251-261`; `skills.ts:25-34`). Only identical checks already in progress are shared, and there is no overall cap. The README documents the re-check, but not its cost when switching quickly.
- Selecting a chat also reloads its full history (`app.tsx:43`), although loaded histories are kept up to date by live events (`chat-state.ts:304-309`).

**Smallest fix:** skip the skills check if the last one is recent, as limits do. Leave the history reload, which also confirms unsent messages (`chat-state.ts:276-284`), until it is measurably slow.

#### D11. Database growth
**Confirmed by query plans; impact requires verification. On trigger. Size S.**

- Each start scans the whole `events` table twice to close interrupted turns and tasks (`sqlite-store.ts:93-121`).
- `hasPrompt` (every send) and `listTasks` (every task) read all events of the chat (`sqlite-store.ts:147-152`).
- An index on `(type, chat_id, seq)` turned all four into index searches in the in-memory check.

**Trigger:** startup or sending is noticeably slow on a large real database. **Fix:** one migration that adds the index.

#### D12. No backup before a schema change
**Confirmed. Before the next migration ships. Size S.**

Each migration step is transactional (`migrations.ts:60-73`), but there is no copy to return to, and older versions refuse a newer database (`:62-66`). Copy the file before migrating an existing database.

### Smaller items

| Item | Evidence | Confidence | Action |
| --- | --- | --- | --- |
| A failed `ROLLBACK` hides the original error, for example when the disk is full | `packages/store/src/transaction.ts:9-12` | Confirmed | Guard the rollback; S, before beta |
| Checking a working folder blocks the event loop, so a stuck network drive could freeze every chat | `apps/server/src/working-folder.ts:24-38` | Code confirmed; effect likely | Make it async when next edited |
| A failed `create-chat` reply has no `requestId`, so any error without a chat id ends the "creating" state | `chat-service.ts:134`; `chat-state.ts:212` | Confirmed | Include it; S |
| Renaming a named agent ends its sub-chat continuity, because matching uses the name | `tasks.ts:326-335` | Confirmed | Product decision |
| `usageWindow` exists twice with different scales | `claude-parser.ts:11-17`; `usage-window.ts:3-10` | Confirmed | Merge when next edited |
| Windows CI skips the chat, server, task and `run` tests | `.github/workflows/ci.yml:43-62` | Confirmed | Take up in a later part |
| No linter, and the pnpm version is not pinned | `package.json:1-43` | Confirmed | Pin with `packageManager`; a linter is optional |

### Checked and found acceptable

- **Type assertions:** no `any`, `@ts-ignore` or `@ts-expect-error` in production code. Casts are mostly SQLite rows, Node error codes and values already checked.
- **Suppressed errors:** apart from D3, silent `catch` blocks return a deliberate fallback.
- **Two sources for "running":** the in-memory `turns` map decides, and the database column serves recovery after a crash (`sqlite-store.ts:93-121`). Reasonable.
- **Task results only in memory:** a known limit with a clear message (`tasks.ts:291-301`). The full text stays readable in the sub-chat.

### Patterns worth keeping

- **Agents are truly pluggable.** Outside preview data and one placeholder, no agent name appears in `apps/server` or `apps/web`. Parsers are tested against captured CLI output.
- **Related changes are saved together** (`sqlite-store.ts:195-204,236-243`), and interrupted turns are closed on the next start.
- **Untrusted data is checked at every edge:** config, WebSocket, stored events and CLI output. One damaged event does not block a chat (`sqlite-store.ts:302-314`).
- **Sending is safe to repeat,** using `requestId` from browser to database.
- **History respects backpressure,** with pages limited by rows and bytes.
- **Secrets stay on the server:** the browser gets a profile summary without env, path or arguments, enforced by a type (`protocol/src/index.ts:53-55`).
- **More test code than production code,** without calling real agent CLIs.

---

## 4. Keep / Refactor / Rewrite Matrix

No module qualifies for **Rewrite**.

| Module | Verdict | Rationale | Regression risk | Timing |
| --- | --- | --- | --- | --- |
| `packages/protocol` | Refactor | Add the shared checks and constants (D6) | Medium: affects both ends | After beta |
| `packages/config` | Keep | Strict, precise errors; drop `userProfiles` | Low | Before beta |
| `packages/detect` | Refactor | Remove version detection and the duplicate launcher (D5) | Low: unused in the app | Before beta |
| `packages/adapters` | Keep | Clean boundary; `model-args.ts:3-48` has a branch per CLI style, fine for three agents | Low | Split it when a fourth style appears |
| `packages/runner` | Keep | Hard problem, well isolated, heavily tested | **High** if touched | Only for real bugs |
| `packages/store` | Keep | Add the title write (D1), rollback guard and backup (D12) | Low to medium | Before beta / next migration |
| `server`: `server.ts`, `models.ts` | Refactor | Stop blocking `init` (D2) | Medium: connection order | Before beta |
| `server`: `profile-query.ts`, `limits.ts`, `skills.ts` | Refactor | Report failures (D3), limit re-checks (D9) | Low | Before / after beta |
| `server`: `chat-service.ts` | Refactor | Split out two parts (D7) | **Medium to high**: order of events at turn end | After beta |
| `server`: `tasks.ts`, `task-*.ts`, `agent-note.ts` | Refactor | Share strings and limits, move the `/` rule to adapters (D10) | Medium | After beta |
| `server`: `turn.ts` | Keep | Focused; clear failure handling | Medium | n/a |
| `server`: `web-socket.ts` | Keep | Small, tested, avoids a dependency | Medium | Revisit if it must serve anything but localhost |
| `server`: `run.ts`, `main.ts`, `static-files.ts`, folder modules | Keep | Clear and small | Low | n/a |
| `web`: `chat-state.ts`, `connection.ts`, `transcript.ts` | Keep | Pure, well tested | Low | n/a |
| `web`: `server-message.ts` | Refactor | Moves to protocol (D6) | Medium | After beta |
| `web`: `app-view.tsx`, `chat-view.tsx`, `message-input.tsx` | Refactor | Selectors, menu extraction, tests (D8) | Medium: editor is untested | After beta |
| `web`: other components, `preview/` | Keep | Small; the preview is useful | Low | n/a |
| `scripts/`, installers, workflows | Keep | Coherent; one tarball feeds npm, Homebrew and the installers | Medium | n/a |
| `docs/` | Unassessed | Sampled only. It copies the logos and imitates the UI by hand, so it can drift | Low | n/a |

---

## 5. Recommended Target Architecture

### Extensibility test: approve or deny agent actions in the browser

Chosen because `README.md:225` says it is planned, and it is the feature most likely to matter to beta users.

| Module | Change needed | Does today's boundary help? |
| --- | --- | --- |
| `protocol` | An approval event and an answer message | **Helps:** new types need no version bump |
| `adapters` | Stop always adding the skip-permissions flag (`claude-adapter.ts:12,23`, `codex-adapter.ts:13,27`, `agy-adapter.ts:12,25`); turn output into requests and answers into input | **Partly:** `AgentParser.push` can only return events (`adapter.ts:41-44`), while `ProfileQuery.read` can already return input (`:29-33`) |
| `runner` | None: `pipeStdin` and `writeInput` exist (`run.ts:23,40`) | **Helps** |
| `server/turn.ts` | Open stdin (not done at `:86`) and add an `answer` method | **Helps:** one place owns the process |
| `server/chat-service.ts` | Route answers and find the running turn | **Hinders:** D7 |
| `server/tasks.ts` | Decide who approves inside a sub-chat, and let the task helper run unasked, or each delegation will prompt | **Hinders:** the helper is only a shell command to the CLI |
| `store` | Accept the event; a migration if the mode is saved per chat | **Helps**, apart from the second set of checks (D6) |
| `web` | Checks, reducer, transcript, a prompt component | **Partly:** clear path, duplicated checks |

**Result:** the package boundaries hold, and the runner needs no change. The friction is in D6 and D7, which is why those two should come first.

**Requires verification before design:** whether each CLI can ask for approval over stdin in the mode used now. Codex may need its `app-server` mode, which the queries already use (`codex-query.ts:20`), instead of `codex exec`. Try all three CLIs in a throwaway folder first. `AgentCapabilities` is the natural place to record the differences.

A second check, **adding another agent**, needs a detector, an adapter, one line in each `default-registry.ts` and an optional logo, with no server logic changes. The rule in `AGENTS.md:35` holds.

### Target structure

Keep all eight workspace modules. Only the marked entries change.

```
packages/
  protocol/src/
    index.ts             public exports
    types.ts             NEW   today's index.ts
    constants.ts         NEW   protocolVersion, webSocketPath
    checks.ts            NEW   client, server and stored-event checks
  config/  runner/  store/     unchanged structure
  detect/                      MINUS read-version.ts, windows-command.ts
  adapters/                    PLUS  "is this prompt a CLI command?" per agent
apps/
  server/src/
    chat-service.ts      SMALLER routing, history, queue, named agents
    running-turns.ts     NEW   start, stop and track turns
    main-prompt.ts       NEW   note, task results, prompt kind
    (other files stay where they are)
  web/src/
    suggestion-menu.tsx  NEW   from message-input.tsx
    chat-state.ts        PLUS  isConnected, profileOf
```

### Ownership rules

| Concern | Owner |
| --- | --- |
| Shape of anything sent or stored | `protocol` |
| Anything one CLI does differently | `adapters` |
| Whether a chat is running now | `running-turns.ts`; the database status is for recovery |
| What text reaches the agent | `main-prompt.ts` and `task-prompt.ts` |
| Combining packages | `apps/*` only |

### What stays, and why

- **The server folder stays flat.** Several files find the install folder by relative depth (`app-folders.ts:3-6`, `main.ts:6`, `bin/urakle.js:6-7`), so moving them adds risk for little gain.
- **The task helper stays plain JavaScript without imports.** Agents run it with plain `node`, and in development an import of `@urakle/protocol` would point at `dist/`, which may not be built.
- **No new shared "utils" package.** The repeated `isObject` and `isString` helpers mostly disappear with D6.

### Order of work

1. **Before beta:** D1, D2, D3, D4, D5 and the rollback guard. They are independent of each other.
2. **After beta:** D6, then D7, then D8 to D10. Do D6 first, so the split does not carry the duplicate checks along.
3. **With the next schema change:** D12.

### Deferred until a trigger

| Idea | Trigger |
| --- | --- |
| Index on events (D11) | Slow startup or sending on a real database |
| SQLite write-ahead log | Measured stalls while several agents stream |
| Render only visible messages, load old history on demand | Long chats scroll or type slowly |
| Send events only to tabs showing the chat | Several tabs with measurable load |
| Tasks in their own table | Results must survive a restart |
| State library, message broker, hosted backend | No current reason |

### Noted for the later parts

Seen while tracing, not assessed here:
- Prompts are passed as command arguments (`claude-adapter.ts:26`, `codex-adapter.ts:30`, `agy-adapter.ts:28`). That limits their length and, on many systems, shows them to other local users in the process list.
- The WebSocket accepts clients that send no `Origin` header (`apps/server/src/server.ts:190-197`), and `/agent-tasks` relies on knowing a chat id. Any local process may therefore be able to start auto-approved agents.
- Windows runs only part of the test suite (`ci.yml:43-62`).
