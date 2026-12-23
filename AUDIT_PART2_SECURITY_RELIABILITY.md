# Pre-Beta Audit, Part 2: Security, Reliability & User Journeys

**Verdict:** no Critical issue found. The core (saving turns, crash recovery, duplicate sends, stopping agents, SQL, browser-origin checks) is solid and well tested. Fix the items below before the beta. Windows needs more work than macOS and Linux.

| Fix before beta | Why | Severity | Effort |
| --- | --- | --- | --- |
| [AUDIT-001](#audit-001-the-local-server-has-no-authentication) Authenticate the local server | Any local program, including another OS user's, can read chats and run commands as you | High | M |
| [AUDIT-003](#audit-003-one-render-error-blanks-the-whole-app) Catch render errors | One error in one message leaves a blank page | Medium | S |
| [AUDIT-004](#audit-004-the-page-cannot-be-used-until-every-agent-cli-has-answered) Send `init` without waiting for agent CLIs | One slow CLI disables the page, Stop included | Medium | M |
| [AUDIT-005](#audit-005-failed-agent-checks-leave-no-trace) Report failed agent checks | Beta reports cannot be diagnosed | Medium | S |
| **Windows only:** [AUDIT-002](#audit-002-windows-prompts-can-be-cut-or-run-as-shell-commands), [AUDIT-006](#audit-006-the-core-flow-is-never-tested-on-windows), [AUDIT-007](#audit-007-the-windows-installer-breaks-for-non-ascii-user-names) | Prompts through batch files are unsafe, the core flow is untested, the installer fails for some user names | High / Medium | M |

If Windows cannot be fixed in time, ship the beta for macOS and Linux and label Windows experimental.

### Scope and method

- **Revision:** `798df2d` on `main`, version 0.4.0. Orientation from `AUDIT_PART1_ARCHITECTURE.md`; its items are cited as D1–D12.
- **Method:** static reading and tracing. No build, typecheck, test suite, install or real agent CLI was run.
- **Small checks:** a few functions were run in memory with made-up input. One of them started the server code inside a throwaway process on a random port, with no profiles and an empty stand-in store. Findings that rely on this say "in-memory check".
- **Trust model:** there are no accounts, roles or hosted parts. The "identity" is the OS user, and the boundary is the loopback server on `127.0.0.1`. Agents run with all permissions approved, which the README, New chat and Settings say clearly.

### Core journeys

| Journey | Happy path | Failure paths |
| --- | --- | --- |
| First start | Sound | Slow CLI: page disabled (004). Signed-out CLI: noticed only on the first message (005) |
| Create a chat | Sound | Connection lost while creating: an extra empty chat after retry (Low). Title is never set (010) |
| Send and stream | Sound | Duplicate sends are recognised. Very long prompts fail after being saved (008) |
| Stop a turn | Sound | Claude's half-written reply disappears (009) |
| Queue while running | Sound | Held after Stop, failure or restart, as documented |
| Lost connection | Reconnects, history reloads without gaps | Unconfirmed messages are checked against history. Stop is disabled until the CLI checks end (004) |
| Named agents and sub-chats | Sound | Editing can drop the saved model (011). No limit on automatic turns (013) |
| Restart or crash | Interrupted turns are closed, the queue is held | Damaged database: raw error, no way back (015) |
| Second start | Refused safely | Does not say where the running one is (012) |

---

## 1. Findings

Ordered by severity, then beta blockers first.

### AUDIT-001: The local server has no authentication

- **Classification:** Security · **High** (treat as Critical on computers shared by several people) · Confirmed · Beta blocker: **Yes**
- **Evidence:**
  - `apps/server/src/server.ts:190-197`, `isSameLocalOrigin`: a request with no `Origin` header is accepted (`origin === undefined ||`). Browsers always send one on a WebSocket; other programs need not.
  - `apps/server/src/server.ts:86-92`: the `/ws` upgrade checks only path, headers, host and origin. In-memory check: no `Origin` gives 101, a foreign or `null` origin gives 403.
  - `apps/server/src/server.ts:77-84`: `/agent-tasks` also has no secret. It needs only the id of a running main chat (`tasks.ts:283-289`).
  - After connecting, a client can read all chats, list folders (`folder-listing.ts:19-34`), create a chat in almost any folder and send a prompt. Agents run with permissions skipped (`claude-adapter.ts:12`, `codex-adapter.ts:13`, `agy-adapter.ts:12`), so this amounts to running commands as the urakle user.
- **Impact:** every user while urakle runs. Loopback is shared by all OS accounts, so this bypasses the private file modes (`sqlite-store.ts:48-49`) and the README's "readable only by you" (`README.md:200`). It also exposes urakle to sandboxed programs that may use the network, and to anyone reaching a forwarded port. Websites are **not** able to do this. There is no workaround except not running urakle.
- **Recommendation:** create a random secret at each start. Put it in the URL that urakle opens and prints, exchange it for an `HttpOnly`, `SameSite=Strict` cookie, and require it on `/ws` and `/agent-tasks`. Give the task helper its secret through the environment, not the command line: `runsOnlyTaskCommands` compares the exact helper command (`chat-service.ts:425-428`), and arguments are visible to other users.
- **Effort / regression risk:** M / Medium (page reload, reconnect, second tab, `pnpm dev`, task helper).
- **Acceptance criteria:**
  - `/ws` and `/agent-tasks` without the secret answer 401 or 403, with and without `Origin`.
  - The opened page, a reload, a second tab and the task helper still work.
  - The secret does not appear in process arguments, logs or the database.

### AUDIT-002: Windows prompts can be cut or run as shell commands

- **Classification:** Security, core journey · **High** · Likely (needs a Windows run) · Beta blocker: **Yes for Windows**
- **Evidence:** `packages/runner/src/windows-command.ts:25-37`. A `.cmd` or `.bat` agent that is not a recognised Node shim is started through `cmd.exe /d /s /c` with the prompt in the command line.
  - **Line breaks:** `quoteCmdArg` leaves them in (in-memory check), and `cmd.exe` ends a command at a line break.
  - **Quotes:** arguments are escaped once, but a batch file that passes on `%*` makes `cmd.exe` read them a second time. Text after a `"` can then sit outside the quotes, where `&` starts a new command.
  - The test covers one simple prompt and does not check the resulting arguments (`process-tree.test.ts:78-88`).
- **Impact:** Windows users whose agent is installed as such a batch file. Multi-line prompts may arrive cut, and pasted text may run as a command without the agent being involved. Workaround: set `binaryPath` to an `.exe`.
- **Recommendation:** never pass a prompt through `cmd.exe`. Resolve the shim to its `.exe` or script, or send the prompt over stdin (see AUDIT-008). Until then, refuse batch files that cannot be resolved, with a message that names `binaryPath`.
- **Effort / regression risk:** M / Medium (Windows only).
- **Acceptance criteria:** on Windows CI, a stand-in agent behind a `.cmd` shim receives a prompt with line breaks, `"`, `&`, `%` and `^` unchanged, and no second command runs.

### AUDIT-003: One render error blanks the whole app

- **Classification:** Reliability · **Medium** · Confirmed (nothing catches errors), Likely (trigger) · Beta blocker: **Yes**
- **Evidence:** a search of `apps/web/src` finds no error boundary, and `main.tsx:9-15` renders the app without one. React removes the whole page when a render error is not caught. One known trigger is `event-item.tsx:7`: the Markdown code loads on first use, and the load fails if urakle was upgraded or stopped after the page was opened.
- **Impact:** the page goes blank with no message or Stop button, while agents keep running. A reload fixes the known trigger. If a *saved* message ever fails to render, a reload would not help, because the address reopens the same chat (`app.tsx:36-39`). No such message was found.
- **Recommendation:** add a boundary around each message that falls back to plain text, and one around the app with "Reload" and "Back to chats".
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** with the Markdown file blocked, replies show as plain text and Stop works. A component that throws affects only its own message.

### AUDIT-004: The page cannot be used until every agent CLI has answered

- **Classification:** Reliability, first use · **Medium** · Confirmed (real delay not measured) · Beta blocker: **Yes** · Part 1: D2
- **Evidence:** `server.ts:114-123` waits for `models.load()` before answering. `models.ts:11-26` waits for all profiles and does not remember failures, so a failing profile is checked again on every reconnect. The limit is 15 s (`profile-query.ts:8`), plus up to about 7 s to stop the CLI (`process-tree.ts:14,18`). Meanwhile New chat and Stop are disabled (`app-view.tsx:229`, `message-input.tsx:337-344`), and only a small "Connecting…" label explains it (`app-view.tsx:299-303`).
- **Impact:** anyone with a slow, offline or broken CLI, on first start and after each connection loss. Waiting is the only recovery, and a running agent cannot be stopped from the page.
- **Recommendation:** send `init` at once and send models as an update when each profile answers. Wait before repeating a failed check.
- **Effort / regression risk:** M / Medium (model choice must handle "still loading"; see AUDIT-011).
- **Acceptance criteria:** with a stand-in CLI that never answers, `init` arrives within 1 s, other profiles work, and Stop works right after a reconnect.

### AUDIT-005: Failed agent checks leave no trace

- **Classification:** Supportability · **Medium** · Confirmed · Beta blocker: **Yes** · Part 1: D3
- **Evidence:** failures become "no result" in `profile-query.ts:33-48`, `models.ts:20-26`, `limits.ts:32-36` and `skills.ts:29-31`. Nothing is printed, shown or logged.
- **Impact:** a signed-out, outdated or offline CLI looks like an agent without models, limits or skills. The user finds out on the first message, and a beta report contains nothing to work with.
- **Recommendation:** return a reason (timed out, exit code, unreadable answer), print it once per profile with secrets masked, and show a short note next to the profile.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** a stand-in CLI that exits with code 1 gives one terminal line naming the profile and reason, and a visible note in New chat. No secret value appears in either.

### AUDIT-006: The core flow is never tested on Windows

- **Classification:** Test coverage · **Medium** · Confirmed · Beta blocker: **Yes for Windows**
- **Evidence:** the Windows job in `.github/workflows/ci.yml:43-58` leaves out the tests for running agents (`run.test.ts`), the server, chat service, tasks, WebSocket, startup and CLI detection. The installer check runs only `--version` (`ci.yml:59-68`).
- **Impact:** a break in starting, streaming, stopping or resuming an agent on Windows would reach users unnoticed.
- **Recommendation:** first add one Windows test with a stand-in agent: start, send, stream, Stop, restart. Then move the skipped files over one at a time.
- **Effort / regression risk:** M / None (tests only).
- **Acceptance criteria:** the Windows job runs that flow and fails if the agent's child process survives Stop.

### AUDIT-007: The Windows installer breaks for non-ASCII user names

- **Classification:** Installation · **Medium** · Likely · Beta blocker: **Yes for Windows**
- **Evidence:** `install.ps1:115-130` writes the full install path into `urakle.cmd` with `-Encoding ASCII`, which replaces other characters with `?`. The installer's own check then runs that launcher (`install.ps1:159-162`).
- **Impact:** users whose profile folder contains letters such as `é`, `ü` or Arabic script cannot install. Workaround: npm, or an ASCII `URAKLE_INSTALL_DIR`.
- **Recommendation:** build the path from `%~dp0` (the launcher's own folder) or `%LOCALAPPDATA%` instead of writing it out.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** on Windows CI, installing into a folder with non-ASCII letters succeeds and `urakle --version` works from `cmd.exe` and PowerShell.

### AUDIT-008: Prompts are passed as command-line arguments

- **Classification:** Reliability, privacy · **Medium** · Confirmed · Beta blocker: No (add the size check early)
- **Evidence:** `claude-adapter.ts:26`, `codex-adapter.ts:30` and `agy-adapter.ts:28`; stdin is closed for turns (`packages/runner/src/run.ts:226`). `maxPromptBytes` (`chat-service.ts:65`) limits only attached results, not the message itself. The old notes list this as a known limit.
- **Impact:**
  - A long paste (about 128 KB on Linux, 32,000 characters on Windows) is saved and then fails with "Arguments and environment are too long". The user must shorten it or put it in a file.
  - While a turn runs, other OS users can usually see the prompt in the process list.
- **Recommendation:** first, refuse a too-long message before saving it, with the limit in the text (XS). Later, send prompts over stdin, once each CLI is confirmed to support it (M).
- **Effort / regression risk:** XS, then M / Low, then Medium.
- **Acceptance criteria:** a message over the limit is refused with a clear reason, stays in the message box and adds nothing to history. After the stdin change, the process list does not contain the prompt.

### AUDIT-009: Stopping Claude discards its half-written reply

- **Classification:** Core journey, UI/database mismatch · **Medium** · Likely · Beta blocker: No
- **Evidence:** live text is only shown, never saved. The Claude parser adds nothing when stopped (`claude-parser.ts:71-74`), and the page drops live text at the end of a turn (`chat-state.ts:311-318`). In-memory check: "Half an answer" is on screen, then gone after Stop, with only the prompt and turn end in history. The agy parser does keep it. No recording shows what Claude prints when stopped, so this needs one real run.
- **Impact:** anyone who stops a long reply because they have read enough, and probably when a turn fails midway. The text cannot be recovered in urakle.
- **Recommendation:** collect unfinished text in the Claude parser and return it from `flush`, as agy does.
- **Effort / regression risk:** S / Low (avoid showing the text twice if Claude also sends the full message).
- **Acceptance criteria:** after Stop, the visible text stays, survives a reload and appears once.

### AUDIT-010: Chat titles are promised but never saved

- **Classification:** UI/database mismatch · **Medium** · Confirmed · Beta blocker: No · Part 1: D1
- **Evidence:** `chat-service.ts:197-202` creates chats without a title, nothing in the server calls `setTitle` (`sqlite-store.ts:232-234`), and the page falls back to the folder name (`chat-state.ts:355-358`). `README.md:20,23-24` describes titles and searching by them.
- **Impact:** all chats in one project have the same name, including in the delete dialog, where deletion is permanent.
- **Recommendation:** set the title from the first prompt, cut to one short line.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** two chats in one folder show different names in the sidebar, in search and in the delete dialog, also after a restart.

### AUDIT-011: Editing a named agent can silently drop its model and effort

- **Classification:** Data integrity · **Medium** · Confirmed · Beta blocker: No
- **Evidence:** `settings-view.tsx:140-158` saves the result of `modelSelection` (`model-selection.ts:3-10`), not the stored choice. In-memory check: with the model list missing, a saved model and effort become `undefined`; with the model gone from the list, the default replaces it. The store writes the empty values (`named-agents.ts:47`).
- **Impact:** correcting a typo in the instructions while the CLI check has failed moves the agent to another model, with a possible effect on cost and quality. The user must notice it and choose again.
- **Recommendation:** keep the stored values unless the user changes them, and mark them "not available right now". The server must accept unchanged values (`chat-service.ts:204-213`).
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** editing only the description leaves model and effort unchanged, both with no model list and with a list that lacks the model.

### AUDIT-012: Starting urakle twice does not lead to the running one

- **Classification:** Core journey · **Medium** · Confirmed · Beta blocker: No
- **Evidence:** `apps/server/src/run.ts:124-133` ends with "already running" and no address. The port can be a random one if the usual one is busy (`server.ts:163-170`).
- **Impact:** a user who closed the tab and types `urakle` again gets an error. They must find the first terminal or stop the process.
- **Recommendation:** save the address in a private file in the app-data folder; the second start reads it, checks that it answers and opens it. Combine with AUDIT-001, because the address will carry the secret.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** a second `urakle` opens the running page and exits with code 0. An outdated address file gives a clear message.

### AUDIT-013: Automatic turns have no limit

- **Classification:** Reliability, cost · **Medium** · Likely · Beta blocker: No
- **Evidence:** when tasks end, the main agent gets a new turn without the user (`tasks.ts:243-253`, `chat-service.ts:331-340`). That turn can hand out new tasks, and nothing counts the rounds. Turns also have no time limit or "running for a long time" hint.
- **Impact:** users of named agents. A main agent that keeps delegating uses up limits or money unattended until someone selects Stop.
- **Recommendation:** pause after a fixed number of automatic turns in a row (for example 10), show why, and continue when the user writes. Show how long a turn has been running.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** a stand-in agent that always delegates stops at the limit with a visible message, and the next user message resets the count.

### AUDIT-014: Other websites may be able to frame the app

- **Classification:** Security · **Medium** · Confirmed (headers missing), Requires verification (browser behaviour) · Beta blocker: No
- **Evidence:** `static-files.ts:44-48` sends no `Content-Security-Policy` or `X-Frame-Options` (in-memory check). A framed page has urakle's own origin, so `/ws` accepts it.
- **Impact:** a malicious website could show urakle invisibly and trick the user into clicking Stop, Send now or Delete. It cannot read the page or type a prompt.
- **Recommendation:** send `X-Frame-Options: DENY` and a policy with `default-src 'self'`, `frame-ancestors 'none'` and inline styles allowed for code highlighting.
- **Effort / regression risk:** XS / Low (check code blocks, images and the WebSocket under the policy).
- **Acceptance criteria:** the headers are on every page and file, a page on another origin cannot frame urakle, and the browser console shows no policy errors in normal use.

### AUDIT-015: A damaged database has no backup and no guidance

- **Classification:** Data integrity · **Medium** · Confirmed · Beta blocker: No (do it before the next schema change) · Part 1: D12
- **Evidence:** `migrations.ts:60-73` changes the schema without a copy. If opening fails, startup ends with the raw SQLite message (`sqlite-store.ts:59-72`, `apps/server/src/run.ts:35-38`). The README does not mention backup or recovery.
- **Impact:** rare, but all chat history is at stake. Each schema change is a transaction, so an interrupted upgrade is safe; a wrong one or a damaged disk is not. The user can only move the file away by hand.
- **Recommendation:** copy the database before a schema change and keep the last copy. On failure, name the file, the copy and the steps to start fresh.
- **Effort / regression risk:** S / Low.
- **Acceptance criteria:** upgrading an old database leaves a private, readable copy. Starting with a damaged file prints the steps and changes nothing.

---

## 2. Minor issues (Low)

| ID | Issue | Evidence | Fix | Effort |
| --- | --- | --- | --- | --- |
| AUDIT-016 | With a full disk, the user sees "cannot rollback - no transaction is active" instead of the cause (in-memory check) | `packages/store/src/transaction.ts:9-12` | Ignore a failed `ROLLBACK`, throw the first error | XS |
| AUDIT-017 | A database read error after a turn is not caught and shuts urakle down, stopping all agents | `chat-service.ts:295-298`, `packages/runner/src/run.ts:266-276` | Move the read inside the `try` | XS |
| AUDIT-018 | Installers do not check downloads against a checksum, although releases publish one. HTTPS is the only protection | `install.sh:69-85,112-129`, `install.ps1:37-51,87-98` | Pin Node's checksums; check the release checksum | S |
| AUDIT-019 | An upgrade deletes the old app before moving in the new one | `install.sh:127-128`, `install.ps1:112-113` | Rename the old one, swap, then delete | XS |
| AUDIT-020 | Release job: every step has write access, actions are pinned by tag, and the tag is not compared with `package.json` | `release.yml:8-9,15-19` | Limit permissions per job, pin commits, compare versions | S |
| AUDIT-021 | Connection lost while creating a chat or named agent: retrying gives an extra empty chat or "already exists" | `chat-state.ts:90-98` | Remember the request id on the server, as `send` does | S |
| AUDIT-022 | Only one notice is kept, so an error can replace another. Errors of other chats stay hidden until that chat is opened | `chat-state.ts:210-220,360-365` | Keep one per chat and mark it in the sidebar | S |
| AUDIT-023 | Deleted chats can remain readable in free parts of the database file, though the dialog says "permanently" | `delete-chat.tsx:34-36`; `secure_delete` is off | `PRAGMA secure_delete = ON` | XS |
| AUDIT-024 | Unsent drafts of deleted chats stay until the tab closes | `saved-drafts.ts:12-17` | Remove the draft on deletion | XS |
| AUDIT-025 | Secrets are masked only in the error output of failed turns. Replies and tool output are stored as they are | `turn.ts:126-131`, `mask-secrets.ts:3` | Say so in the README | XS |
| AUDIT-026 | Opening an agy chat runs agy in the working folder without switching off hooks or MCP servers, as is done for Claude | `agy-skills.ts:7-11`, `claude-control.ts:14-18` | Use agy's equivalent options, if any | XS |
| AUDIT-027 | No limit on simultaneous turns or connections | `server.ts:86-107`, `chat-service.ts:270-278` | Add generous limits | S |
| AUDIT-028 | A second tab gets "unavailable" while a folder dialog is open (up to 5 minutes) | `server.ts:125-127`, `folder-picker.ts:44` | Say "already open in another tab" | XS |
| AUDIT-029 | The message box needs a recent browser (Firefox 136 or later); the README does not say so | `message-input.tsx:306` | List supported browsers | XS |
| AUDIT-030 | README and `AGENTS.md` point to the deleted `plan.md` and `tasks/` (Part 1: D4) | `README.md:7,248-249`, `AGENTS.md:9-10` | Restore them or remove the links | XS |

### Checked and sound

- **SQL:** every query with values uses prepared statements and `?`.
- **Saving:** prompt and status, session, and turn end are each saved in one transaction (`sqlite-store.ts:195-204,236-243`).
- **Duplicate sends:** recognised by request id in history and queue (`chat-service.ts:270-278`); the queue table also has a unique constraint (`migrations.ts:50`).
- **Restart:** open turns are closed as interrupted, and queued messages wait for the user.
- **Websites:** foreign and `null` origins and foreign hosts are refused, which also stops DNS rebinding.
- **Rendering:** agent output cannot insert HTML or load images; only web links are clickable.
- **Files:** requests cannot leave the web folder (`static-files.ts:53-78`).
- **Browser data:** profiles reach the page without paths, environment values or arguments (`chat-service.ts:512-514`).
- **Server-side rules:** sub-chats being read-only and protected folders are enforced on the server, not only in the page.
- **Committed secrets:** a pattern search of tracked files found only made-up tokens in `mask-secrets.test.ts`. Git history was not searched.

---

## 3. Minimum pre-beta testing strategy

### What exists

About 727 tests in 68 files (counted, not run). Test names and selected bodies were read.

| Area | Tests | What they protect | Gap |
| --- | --- | --- | --- |
| Server | 182 | Turns, queue, tasks, history, deletion, lost connections, origins | Client without `Origin`, headers, long prompts, slow CLI at `init` |
| Adapters | 166 | Parsers against recorded CLI output | A stopped Claude reply; future CLI output |
| Web | 113 | State, reconnecting, drafts, text helpers | **No component or browser test at all** |
| Runner | 101 | Starting, stopping, process cleanup, watchdog | Most are not run on Windows |
| Detect, config | 106 | Finding CLIs, config rules | CLI detection on Windows |
| Store | 58 | Crash recovery, paging, damaged rows, file modes | Damaged file, full disk |
| Packaging | 1 | Real `install.sh` run from a local archive, then the page loads | Download path, upgrade over an old version |

### Tests to add before refactoring

Use a stand-in agent, never a real CLI. The first six are the minimum. T1–T3 should fail today and pass with the fix; T4 and T5 should pass today and guard the refactoring in Part 1.

| # | Scenario | Expected outcome | Protects |
| --- | --- | --- | --- |
| T1 | Connect to `/ws` and post to `/agent-tasks` without the secret, with and without `Origin` | 401 or 403; the real page and helper work | 001 |
| T2 | One profile's CLI never answers; load the page, reconnect during a running turn | `init` within 1 s; Stop works | 004, 005 |
| T3 | Browser: Markdown file blocked; one message component throws | Plain text shown; the rest of the page works | 003 |
| T4 | Browser: create a chat, send, see streaming, Stop, send again, reload | The same transcript before and after the reload, each message once | Core journey |
| T5 | Browser: cut the connection right after sending; repeat before the server receives the message | Shown once if it was saved, otherwise "not sent" with the text kept | Core journey |
| T6 | Windows CI: `.cmd` agent, prompt with line breaks and `" & % ^`, then Stop | Prompt arrives unchanged; no process left | 002, 006 |
| T7 | Send a message over the size limit | Refused before saving; text stays in the box | 008 |
| T8 | Stop Claude in the middle of a text (add a real recording first) | Text stays, once, after a reload | 009 |
| T9 | Edit a named agent with no model list, and with its model missing | Model and effort unchanged | 011 |
| T10 | Start with a damaged database, and with one from each released version | Clear steps, or a complete upgrade with a copy kept | 015 |
| T11 | An agent that delegates in every automatic turn | Pauses at the limit | 013 |
| T12 | Install over the previous release; install into a non-ASCII path on Windows | Old chats are present; `--version` works | 007, 019 |

T3–T5 need a browser test tool, which would be a new development dependency. It is worth it: the message box and forms are the least protected part of the main journey.

**Before each release, by hand:** with each real CLI, run one turn, one follow-up, Stop, one signed-out attempt and one long prompt. Project rules keep real CLIs out of the automated tests, so nothing else will notice a changed output format.

---

## 4. Unverified areas

| Area | What to check |
| --- | --- |
| Real agent CLIs | Signed-out and expired logins, prompts over stdin, what Claude prints when stopped, how long the checks at start take |
| Windows | Everything at run time: batch files, stopping process trees, folder dialog, browser opening, installer |
| Linux | Opening the browser and folder dialog on a desktop; running in a container |
| Browsers | Safari and Firefox message box; whether an `https` site may frame or reach `127.0.0.1`; screen readers |
| Shared computers | Reproduce AUDIT-001 from a second OS account |
| GitHub, npm, Homebrew | Branch and tag protection, two-factor login, token scopes, provenance |
| Release workflow | Whether `if: env.NODE_AUTH_TOKEN != ''` sees a variable set in the same step (`release.yml:47-50`, also the Homebrew step). If not, publishing is skipped silently |
| Heavy use | Full disk, very large history, many chats at once, sleep and wake during a turn |
| Not read | The `docs/` site beyond a quick look, third-party packages and `pnpm-lock.yaml`, the Codex model, limit and skill checks, most test bodies |
