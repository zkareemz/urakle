# Known limits

Accepted risks, known gaps and things nobody has tried yet. Add new ones when a step closes; remove one when it is fixed. Defects with a planned fix are in [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md).

## Owner decisions

### The local server has no access control (AUDIT-001)
**Accepted for the beta on 2026-12-23.** Any program on the computer that can reach local ports can read the chats and start agents, which run commands without asking. That includes programs of other OS accounts and sandboxed programs with network access. Websites cannot: their requests are refused.

As long as this is open:
- urakle is only for computers with one OS account, not for shared computers or remote desktop servers.
- Its port must not be forwarded, for example over SSH, by an editor's remote session or from a container.
- The README and the release notes say so. The text for the notes is in `.github/release-notes.md`.

**Revisit** before leaving beta, or as soon as someone wants to use urakle on a shared or remote computer.

### Windows stays in the beta
**Decided on 2026-12-23.** The beta covers macOS, Linux and Windows. It therefore waits until the Windows items in section 4 of the audit are closed.

## Agents and turns
- The commands an agent runs are in the process list, which other programs and accounts can usually read. That includes the chat id in the task helper's command and usually the text of the task.
- A message can be at most 900 KB for Claude Code and Codex and 180 KB for agy, which cuts anything beyond 192,000 bytes without an error. A longer one is refused. A model can have a lower limit of its own; the chat then shows the agent's error. With very long `extraArgs` or environment variables, a turn can fail to start; the chat says why.
- On Windows, urakle starts agents from an `.exe` or from a launcher made by npm or pnpm. Other batch files are refused. Variables that a pnpm launcher sets (`NODE_PATH`) are not passed on.
- Config and installed agents are read once at startup; changes need a restart.
- If an agent's output format changes, there is an error only when a turn shows nothing at all. A reply can be missing without one if its tool calls are still understood.
- Text in progress is lost when a Claude turn is stopped, and a page loaded during a turn shows it only once complete.
- Thinking text, Codex warnings, patches that Codex rejects, and most of what sub-agents do are not shown.
- Secrets are masked only in the error output of failed turns. Replies and tool output are stored as they are.
- An output line over 32 million characters is left out; the chat shows an error in its place.
- Chat messages can reach agy commands that may change the user's agy setup, such as `/config`.

## Named agents
- After a restart, running tasks are marked as failed and results that were not collected are not sent. They stay readable in the sub-chat.
- A result is cut after 20,000 characters, or earlier if several results are sent together.
- If a CLI cuts or changes the output of the task helper, the same result can be sent twice.
- On Windows, the commands that hand out tasks are always shown in the chat.

## Stopping processes
- Stop misses a process that moved to its own process group if the process that started it has already ended.
- If the process list cannot be read, processes in other groups may keep running. The chat or the terminal says so.
- Processes that Stop could not end are remembered only until urakle ends.
- If urakle and its watchdog are both force-killed, running agents are left behind.
- On Windows, a process that outlives the agent that started it is not noticed.
- On Windows, a detached process that an agent started keeps running if urakle is force-killed.

## Storage and files
- The database is copied only before a new version changes its structure, not regularly. Damage in a part that is not read at startup is noticed only when a chat needs it.
- A file check that is stuck on a drive that does not respond cannot be cancelled. With four stuck, the page does not load.
- The check that only one urakle uses a database may not work on network drives.
- On Windows, the access rights of the app-data folder are not checked.
- The `@` list shows the first 1,000 entries of a folder; there is no search across the project.
- In New chat, the `/` and `@` lists are not available: the server lists skills and files only for a chat that exists, so they work from the second message.

## Not tried yet
- CI does not run on macOS, and every push to `main` is released, so a patch can go out without having run there. Run `pnpm typecheck` and `pnpm test` on a Mac before merging.
- No real agent CLI has been recorded as run on Linux or on a Windows desktop (AUDIT-031).
- The task helper's quoting with the shells that agents use on Windows.
- The web app is tested in Chromium only, and only its main journey, the message box, lost connections and render errors. The `/` menu is tested there without skills to list. Its components have no tests of their own.
- Prompts over stdin with real CLIs on Linux and Windows. They were tried on macOS only.
