# Plan: urakle

The source of truth for goals, product rules and scope. Accepted risks and known gaps are in [`known-limits.md`](known-limits.md).

## Goal
- Run one command: the server starts, a browser opens, you type a message and see the agent's reply stream in.
- This is the core of a product for many users: nothing specific to one person or machine is hard-coded.
- Next: a public beta on macOS, Linux and Windows, for computers with one OS account.
- Before leaving beta: access control for the local server, and approving agent actions in the browser.

## Product rules
- Name: urakle. Packages `@urakle/*`, env vars `URAKLE_*`, app-data folder `urakle`, command `urakle`.
- No user paths, account names or agent lists in code; everything comes from detection, config or OS-standard locations.
- Agents in the UI = installed agents found by `detect` + profiles the user added, in Settings or in `config.json`. urakle never guesses other accounts or programs.
- A detected agent is always listed, unless a `config.json` profile with the same id replaces it. A profile that is not signed in is shown but disabled: it takes no new chat. If urakle cannot tell, the profile stays usable.
- Profile = agent kind + optional binary path, env vars and extra args, e.g. a second account for the same agent.
- App data (config, database) lives in the OS app-data folder; `URAKLE_HOME` overrides it.
- The port is configurable; if it is busy, urakle uses a free one.
- OS-specific process and path handling stays in `config`, `detect`, `runner` and `server`.

## Scope decisions
- Agents: Claude Code, Codex, agy and OpenCode, chosen per chat.
- Each chat stores the agent's session id; follow-ups resume it.
- Everything an agent does is streamed to the browser. The database stores completed events, not live text. A text that a stopped or failed turn cut off is stored as far as it got.
- Agents run auto-approved, with each CLI's skip-permissions option. Approving actions in the browser is planned.
- The working folder is chosen per chat. The server refuses its own folder and the app-data folder.
- Stop ends the chat's whole process tree. All agents are stopped when the server stops.
- The prompt goes to the agent over stdin, never as an argument: other accounts can read arguments, and systems limit their length. On Windows, agents are never started through `cmd.exe`.
- Images can be pasted into a message. They are files in the app-data folder until the chat is deleted, and each adapter passes them on in the way its CLI supports. The main agent can give them to named agents by name.
- The chat shows the images that agents make and see. urakle keeps its own copies until the chat is deleted. Each adapter reports the images its CLI gives; the server finds the image files that replies name.
- urakle looks for a newer version of itself and says so in the terminal and the app. It installs one only when the user runs `urakle update`.
- urakle never runs `git init` in a user's folder; Codex gets `--skip-git-repo-check`.
- An adapter reports a clear error when it recognizes nothing in a turn's output. Agent versions are not checked.

## Named agents
- Defined in Settings, saved in the database, effective without a restart. `#name` mentions one.
- Used only when a message, a skill or other text asks for it; the main agent decides, never by default.
- One mechanism for all CLIs: the main agent runs the task helper in its shell, which talks to the server on `127.0.0.1`.
- The helper gets the address and the chat id as arguments, not env vars: agy can run through a shared server, so its shell may not see them.
- One level only: named agents cannot hand out tasks. At most 8 tasks run at once per main chat.
- Sub-chats are read-only and use the main chat's working folder.
- A result that does not fit into what the main agent's CLI shows its model is cut and names a file with the whole text, in the app-data folder until the chat is deleted. Each adapter declares its CLI's measured limit.
- If the main agent ends first, urakle starts its next turn with the results. Never after Stop or a failed turn. After 10 such turns in a row without a message from the user, it pauses.

## Modularity
- One capability per package, with a small interface and a registry of implementations.
- Adding a case (agent, detector, store) means one new implementation; users of the package do not change.
- Dependencies point one way; only the apps combine packages.

## Out of scope
- Signing in to the local server: see the owner decisions in [`known-limits.md`](known-limits.md).
- Git worktrees, the Agent Client Protocol, a hosted version.

## Testing
- Small automated tests with `node:test`. Adapters replay saved agent output; no test calls a real agent CLI.
- Every push to `main` that passes CI is released as a patch, without a manual run.
- Before raising the minor or major version: a manual run with each real agent CLI on each system.
