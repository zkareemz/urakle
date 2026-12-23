# Open issues

Leftovers from finished tasks. Add new ones when a task closes; remove an item when it is fixed or decided.
The number in brackets is the task that found it.

## Bugs and gaps
None.

## Known limits
- [Named agents] After a restart, tasks that were running are marked as failed, and results the main agent had not collected are not sent to it. They can still be read in the sub-chat.
- [Named agents] The command in the note uses a POSIX shell's here-document and quoting. It was not tried with the shells agents use on Windows.
- [Named agents] A shell call is hidden from the main chat only if it consists of nothing but task commands, one per line, with plain or quoted arguments or a here-document with a quoted end word. Everything else is shown next to the task line: variables, `;`, `&&`, redirections, `echo`, an unquoted here-document. agy cuts commands after 512 characters in its output, so its longer tasks are shown too.
- [Named agents] On Windows these calls are always shown, until there is a check for the shells agents use there.
- [Named agents] A result counts as read when a tool result of the main agent contains all of it. If the agent's CLI cuts or changes the output, the result is sent a second time. If the CLI reports the output of a background command that the agent never looked at (possible with Codex), it counts as read. It can always be read in the sub-chat.
- [Named agents] Chats from before queued messages were added show a task command that Stop broke off as an error again.
- [Named agents] A named agent's answer is its last message. It is cut after 20,000 characters, or shorter when all results of one turn together exceed about 120 KB (24 KB on Windows), and an agent CLI can cut long command output further.
- [Named agents] A single task is accepted up to 1 MiB, but the prompt is passed as a command argument, so a task or message over the system's limit (about 128 KB on Linux, 32,000 characters on Windows) fails to start. Only added results are cut to fit.
- [Named agents] The web app has no component tests for Settings, the task line and the sub-chat window.
- [04] Stop and server shutdown miss a process that moved into its own process group if the process that started it has already exited (e.g. the agent itself ended first): nothing links it to the agent any more.
- [04] An output line over 32 Mi characters is left out; the chat shows an error in its place.
- [04] If the server and its watchdog are both force-killed, running agents are left behind. The same happens if the server is force-killed while the watchdog keeps failing to restart, which the terminal reports.
- [04] Secrets are masked only in the stderr of a failed turn, by variable name and common token formats, so an unusual one can be missed. Replies, tool output and errors the agent reports itself are shown and stored as they are.
- [06] Why a configured profile is not offered is printed only in the terminal, not shown in the browser.
- [06] A file check stuck on a drive that does not respond cannot be cancelled and takes one of Node's four file threads until urakle ends. With four stuck (e.g. three agents and one `binaryPath` on the same drive), other checks time out too and the page does not load.
- [07, 12, 13] Retries are shown live, but agy's status cannot say what is wrong. A status stays until the agent shows something new, so it can still be there while the agent is already thinking again. A page loaded during a turn shows a status only when the next one arrives.
- [04] After a turn, leftover processes are tracked by process group id. Before a signal, urakle checks that the id was not reused: by start time, or because the group was seen at least every 3 seconds. After a longer gap (e.g. a suspend), a group with no process known from before is left alone and reported, even if it is still the agent's.
- [04] If the process list cannot be read (e.g. `ps` fails or times out) during the first half of Stop's time limit, processes the agent started in other process groups are not stopped. The chat or the terminal says so, and the chat still takes new messages. A replacement watchdog that cannot read the process list leaves the group of an agent that had already exited alone.
- [04] Processes that Stop could not end are remembered only until urakle ends. After a restart, their chat takes new messages again even if they are still running.
- [04] On Linux in a container without an init process, each stopped process that the agent had started stays as a zombie until the server ends; with an init process (e.g. `docker run --init`) none stay. Stop and server shutdown count such zombies as ended and should no longer wait 7 seconds for them, but this was not measured in a container. Ten runner tests fail there: nine count zombies as running processes, one expects a normal process group (counted before that change).
- [07] Thinking text and which sub-agent did what are not shown; the protocol has no events for them.
- [07] Claude's docs say it can stay open after its reply while background work runs, so a chat can stay "running" after the answer.
- [07, 10] Text in progress is lost if a Claude turn is stopped and the page refreshed. A page loaded mid-turn shows such text only once complete.
- [08] `node:sqlite` prints an experimental warning on Node 22.
- [09] Config and installed agents are read once at startup; changes need a restart.
- [12] A patch that Codex rejects before applying is not shown (see `packages/adapters/fixtures/VERSIONS.md`).
- [12] Codex warnings are not shown; the protocol has no event for them.
- [12] Codex tool call ids are unique only within a turn. Nothing uses them yet; pairing calls with results must be done per turn.
- [12] If an agent's output format changes, the "did not understand" error comes only when the turn shows nothing at all. If tool calls are still shown but the reply text is not understood, the reply is missing without an error (all three agents).
- [12] The same change in Claude's output is also missed if its `init` message changes too while another known message, such as `rate_limit_event`, stays the same.
- [12, 13] Codex and agy report little about sub-agents: Codex that one was started and waited for, agy only its start.
- [13] agy reports only the path for file writes and edits, not the change.
- [13] A slash command that agy answers with nothing leaves a blank completed turn.
- [28] Skills are listed when a chat is opened; a skill added while the chat is open appears only after reopening it. The cached list is shown first while a new check runs.
- [28] Listing skills starts Claude Code and agy in the chat's working folder (Claude without safe mode, so project settings load; hooks and MCP servers stay off). It sends no prompt and starts no model turn.
- [28] Claude Code reports bundled skills (e.g. `/simplify`) as built-in commands, mixed with commands like `/compact`, so they are left out of the list. Custom commands in `.claude/commands/` look the same as skills and are listed.
- [28] The `/` list opens only at the very start of a message, and only on `/`; Codex skills are also inserted as `$name` but typing `$` does not open it.
- [29] Paths are listed folder by folder; there is no search across the whole project.
- [29] Only picked files become chips. A typed `@path` stays text, and an unquoted mention in a message shown again (e.g. one that was not sent, after switching chats) stays text too; the sent text is the same either way. The transcript shows sent mentions as text.
- [29] The message box is redrawn after a chip is added or removed, after a paste and after Shift+Enter, so the browser's undo history does not reach past those edits. It needs `contenteditable="plaintext-only"` (Firefox 136 or later).
- [29] Only the first 1,000 entries of a folder are listed (folders first, by name), so later names in a very large folder cannot be picked from the list.
- [29] The `@path` text is sent as it is. Whether an agent opens the file itself (Claude Code may expand `@` mentions) or only reads the path as text depends on the agent; this was not checked against real CLIs.
- [review] If a message is lost with the connection and then edited and sent again, and the original reaches the server late, both can run. A closed connection delivers nothing more on 127.0.0.1, so this should not happen in practice. Sending the edit with the original's request id was rejected: if the original did arrive, the edit would vanish without a word while the old text ran.
- [18] Claude Code’s idle limits query uses the experimental `get_usage` control request. If unsupported, live turn readings still work. Account checks use the profile environment and skip turn-specific `extraArgs`.

## Not tested
- [19] Windows `PATH` detection, `taskkill` process-tree cleanup, `rundll32` browser opening and `install.ps1` are covered by unit tests and the Windows CI job, without a manual desktop run against real agent CLIs on Windows yet.
- [01, 04] On Linux (Debian 13, arm64, Node 22.18) the checks, the server, Stop, server shutdown and the watchdog work, but only with a stand-in agent: no real agent CLI was run there, nor was opening a desktop browser tried.
- [07] Hiding a text that Claude replaced (`supersedes`) was tested with lines written from Claude's own field description, because the case could not be captured. An error that Claude replaces stays visible.

## Choices to confirm
- [02] A separate `@urakle/type` package for all types was asked for before task 01 but never settled; `@urakle/protocol` holds the shared types today.
- [02] The browser receives only each profile's id, label and agent.
- [03] A profile's `binaryPath` must be a full path or start with `~/`. Unknown config fields are errors, so an older urakle rejects a config with newer fields.
- [09] Default port 4317, listening on `127.0.0.1` only; chat updates go to every connected page.
- [13] Chat messages can reach agy commands that may change the user's agy setup (`/config`, `/plugin`, `/model`, `/permissions`). None were run.

## Suggestions
- [01] Clean `dist` before builds, because old files stay there; pin the pnpm version in `package.json`.
- [02] Add created/updated times to `Chat`, to sort the sidebar by recent activity.
- [03] Add "Config file" to `GLOSSARY.md`.
- [04] Add a test for output that arrives right at the runner's drain time limit; removing that detail in `run.ts` fails no test.
- [06] The detect tests use `/bin/sleep`, which some systems (e.g. NixOS) do not have.
- [08] Use SQLite's WAL mode.
- [09] Set the chat title from the first prompt; chats are now named after their folder.
- [10] Share the WebSocket path `/ws` as one constant in `@urakle/protocol`; server and web each define it.
- [review] Show agent versions, e.g. in Settings, with `detectAll`. Nothing in the app calls it now; it was kept because the plan has detectors read versions.
- [11] Open the browser from `pnpm dev` too; mention in the README that `pnpm link --global` may first need `pnpm setup`.
