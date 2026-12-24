# urakle

A local app to run and chat with AI coding agents (Claude Code, Codex, agy, OpenCode, …) from one browser UI.

**Website:** [zkareemz.github.io/urakle](https://zkareemz.github.io/urakle/)

urakle has no model of its own. It drives the agent CLIs you already have installed and signed in to, so usage counts against your own plans or API keys. Your code and prompts go from your machine straight to each agent's provider.

> **Status:** pre-beta. Works end to end with Claude Code, Codex, agy and OpenCode (OpenCode was tried on macOS only). Only for computers with one user account: read [Safety](#%EF%B8%8F-safety) first, then the [known limits](known-limits.md).

## How it works

```
browser (web app)  ⇄  WebSocket  ⇄  urakle server  ⇄  agent CLIs (one process per turn)
                                        │
                                     SQLite (chat history)
```

- The server finds which agents are installed and lists them in the UI.
- Each chat runs one agent in a working folder you choose. Replies, tool calls and results stream into the page live. Expand a tool to inspect its input and output.
- In **New chat**, write your first message and send it. That creates the chat. Pick one of the folders you used recently above the message box, or select **Other folder** to open the system folder picker on the computer running urakle. Cancelling keeps the current folder. If the picker is unavailable, enter an absolute path. On Linux the picker uses Zenity or KDialog.
- The chat header shows the title and working folder; hover over the folder for its full path. The message box shows the agent, model and effort. A line under the header says when the connection to the server is lost. The sidebar shows server uptime next to Settings. [Settings](#named-agents-and-sub-chats) is where you set up named agents.
- Choose a color theme at the end of **Settings**: Slate, Stone, Olive or Mist. The browser remembers it. Light and dark mode follow your system.
- To change the agent, model or effort in **New chat**, select them in the message box. A picker opens over the page. Pick an agent on the left, then a dot on a model's line to set the model and effort together, which also closes the picker, or the model's name for its default effort. The arrow keys work too, and Escape closes the picker. The ring around each agent shows how much of its short-term limit is used. Your choices apply to the entire chat, including follow-ups.
- Agent replies render Markdown as they stream and when you reopen a chat. Copy finished code blocks with the button above the code. Wide code blocks and tables scroll horizontally. Web links open in a new tab. Raw HTML appears as text. Images on the web are not loaded; the text shows their descriptions. Image files on your computer appear below the text, see [Images from agents](#images-from-agents).
- Each sidebar row shows the agent logo beside the chat title, with the working folder and model below it. A dot marks a chat that is running, or that has a running sub-chat. An alert icon marks a chat that has a message for you, such as an error. Hover over the logo for the profile name, or over the second line for the full path and effort.
- A chat is named after the first line of its first message. Search chats by title, working folder or profile. On narrow screens, open the sidebar from the chat header. In a window at least 1024 pixels wide, hiding the sidebar or the limits panel leaves the chat where it is.
- Press Enter to send a message or Shift+Enter for a new line. In an empty message box, Up and Down step through earlier messages of the chat. Stop ends the running turn; the text you already see stays in the chat. A message that is too long for the agent (900 KB for Claude Code, Codex and OpenCode, 180 KB for agy) is refused with the reason and stays in the message box.
- Paste an image from the clipboard, such as a screenshot, to send it with your message. It appears above the text, and the × removes it. See [Images](#images).
- You can send while a turn runs. The message is **queued** above the message box, saved, and sent when the turn completes, one message per turn and in order. The × removes it. After Stop, a failed turn or a restart, queued messages are on hold until you select **Send now** or remove them.
- A message you have not sent yet, and one still waiting for the server to confirm it, stay in the tab when you switch chats or reload the page. After a reload, urakle checks the chat's history and says if such a message never reached the agent.
- Type `/` at the start of a message to list the chat agent's skills: those in the working folder and the global ones. Keep typing to filter, use the arrow keys, and press Enter or Tab (or click) to add the skill as a chip; hover over it for its description. Escape closes the list. In New chat, the list is for the agent and folder chosen there. See [Skills](#skills).
- Type `@` at the start of a message or after a space to mention a file by its path, relative to the chat's working folder. `@` lists that folder, `@src/` lists `src`, and `@../` lists the folder above. Type to filter; picking a folder opens it and picking a file adds it as a chip; hover over it for its path. One Backspace removes a chip. Messages you sent show the same chips, and copying one gives the text the agent got. See [File mentions](#file-mentions).
- Type `#` at the start of a message or after a space to mention one of your named agents, and the chat's agent can hand it tasks. The list and the chip show each agent's logo, model and effort. See [Named agents and sub-chats](#named-agents-and-sub-chats).
- Follow-up messages continue the agent's own session.
- History is saved locally and survives restarts.
- To delete a chat, open it and select the trash icon in its header. Stop any running turn first, including those of its sub-chats. Confirm **Delete chat** to permanently remove the chat, its sub-chats, queued messages, images and history from urakle across all connected tabs. Project files and sessions saved by the agent CLI stay intact.

### Named agents and sub-chats

In **Settings**, give a combination of agent, model and effort a name, such as `claude-review`. If its model is not in the agent's list at the moment, the form says so and keeps it until you choose another. You can add a description, which tells other agents what it is good at, and instructions, which it gets with the first task of each sub-chat and again after you change them. Then describe the work in any chat, with any agent: "use #claude-review to review the changes and give its feedback to #claude-implementer to fix them". The chat's agent coordinates and the named agents do the tasks.

- An agent is used only when your message, a skill or another text the chat's agent follows asks for it. The chat's agent decides from that text; nothing is used by default.
- Each task shows as one line in the chat, with its time and result. Its messages and tool calls are in a **sub-chat**, listed under the main chat in the sidebar, with its agent's logo and name, while that chat is selected. Click either one to read the sub-chat. Sub-chats are read-only.
- Follow-up work goes back to the sub-chat that did the original work, so it remembers it, also when one agent has several sub-chats and after a restart. The chat's agent picks it by the id of the earlier task. That sub-chat keeps its profile, model and effort, even if you have since changed or deleted the named agent.
- When the chat's agent names no earlier task, the named agent continues its latest sub-chat, or starts a new one if you changed its profile, model or effort. The chat's agent can also ask for a new sub-chat, for an independent look or to give the same agent several tasks at once.
- A named agent that needs an answer ends its task with a question. The chat's agent answers it in the same sub-chat, or asks you.
- Up to 8 tasks run at the same time in a chat, all in the chat's working folder. Named agents cannot hand out tasks themselves.
- **Stop** in the main chat stops its agent and every task. **Stop** in a sub-chat stops only that task, and the chat's agent is told.
- If the chat's agent ends its reply while tasks are still running, urakle starts its next turn with the results once all have ended. A message you queued goes first and takes the results along. After 10 turns started this way in a row, without a message from you, urakle pauses and says so in the chat. After that pause, Stop or a failed reply, nothing continues by itself: the results go with your next message.
- A result that is longer than the chat's agent can read at once is cut and says so. It then names a file with the whole answer, which the agent can open. The file is in the `results` folder of the app-data folder until you delete the chat.
- The shell commands that hand out tasks are left out of the chat, unless a task is refused, a command fails, or urakle cannot be sure that they do nothing else. On Windows they are always shown.
- Deleting a chat deletes its sub-chats.

This works the same for every agent: urakle adds a short note to the message it sends, with your agents' names and descriptions and a shell command that hands out tasks. If your message has images, their names go along too. The note goes with the first message of a session, after your agents change and whenever you mention one. It is not added when you have no named agents, nor to commands that are not skills, such as `/compact`, unless they mention an agent. For Codex and OpenCode, urakle treats a message that starts with `/` as ordinary text. The chat shows your message without the note. The command talks to urakle on `127.0.0.1` and works only while the chat's turn runs.

### Models and effort levels

New chat preselects the model and effort defaults reported by the CLI. Changing the agent resets both. Selecting a model by its name sets that model’s default effort. When a default is unknown, **Default model** and **Default effort** use the profile or CLI configuration. You can always create a chat with them, also when the CLI lists no models.

The server checks the combination against the selected profile before creating the chat. Each explicit setting, including a preselected value, overrides the corresponding profile argument. Other arguments are preserved. Claude Code and agy use `--model` and `--effort`. Codex uses `--model` and [`-c model_reasoning_effort`](https://developers.openai.com/codex/config-reference/). OpenCode uses `--model provider/model#effort`, so it takes an effort only together with a model.

SQLite stores the chosen model ID and effort on the chat and with each user message in the event log. A saved alias can resolve to a different model later. If the CLI chooses a default or falls back to another model, the history still describes the requested settings. Existing chats without saved choices keep using their profile configuration. No new terminal or file logs are written.

The page opens at once. When it connects, urakle checks all profiles in parallel, and each profile's models appear as soon as its CLI has answered. Until then you can already create a chat with the profile's default. Each check runs in a temporary folder with a 15-second timeout and uses the profile's binary and environment. As with limits, it omits turn-specific `extraArgs`. The CLI may contact its provider. Discovery sends no user prompt and starts no model turn.

| CLI | Where the options come from |
| --- | --- |
| Claude Code | The stream-json `initialize` control response includes [model aliases, resolved names and supported effort levels](https://code.claude.com/docs/en/agent-sdk/typescript#modelinfo). |
| Codex | The app server's [`model/list`](https://developers.openai.com/codex/app-server/#list-models-modellist) returns visible models, their reasoning efforts and defaults. |
| agy | [`agy models`](https://antigravity.google/docs/models/) lists variants. urakle groups variants when the ID suffix and label agree on an [effort level](https://antigravity.google/docs/cli/commands/effort/). Other entries keep their full IDs. |
| OpenCode | A private `opencode serve --stdio`, which ends with the check. urakle reads its `/api/model` on `127.0.0.1`. The effort levels are the variants of each model. OpenCode's default model is not shown. |

Tabs share checks, and the server keeps the results in memory until restart. If a check fails or returns no usable models, the profile remains available, and the agent picker shows why. A page that connects at least 30 seconds later repeats the check. Missing effort levels stay unspecified.

When a check of the sign-in, models, limits or skills fails, the terminal names the profile and the reason, such as a timeout, an exit code or an answer urakle could not read, with secrets masked. Each reason is printed once per profile until restart.

### Skills

When you open a chat, urakle asks the chat's agent CLI for the skills it can use in that working folder. In New chat, it asks once you type `/`, for the agent and folder chosen there. That covers skills in the folder (and its parents, where the CLI looks there), user skills and plugin skills. Only skills are listed, not built-in commands. The check runs with a 15-second timeout and sends no prompt. The list is cached per profile and folder until restart, and checked again each time the chat is opened, so new skills appear after you reopen the chat. Until the first answer, the `/` list says that it is loading; you can still send the message.

| Agent | Source | Inserted as |
| --- | --- | --- |
| Claude Code | The stream-json `initialize` control response, run in the working folder without safe mode (hooks and MCP servers stay off). Built-in commands are left out. Custom commands in `.claude/commands/` are included, because Claude Code treats them as skills. | `/name` |
| Codex | The app server's `skills/list` for the working folder, run in a temporary folder. Disabled skills are left out. | `$name` |
| agy | `agy -p /skills` in the working folder, which agy answers without a model turn. Bundled skills are included. | `/name` |
| OpenCode | `/api/skill` of a private `opencode serve --stdio` in the working folder. Bundled skills are included. OpenCode gets the name as text and loads the skill itself. | `/name` |

### File mentions

The `@` list shows one folder at a time, folders first. Names that start with `.` appear only when you type a `.`. The server reads the folder each time you open it in the list, shows the first 1,000 entries and never lists urakle's own folder or its app-data folder. A picked file becomes a chip that shows the file name; hover over it for the path. The message carries the path as plain text, such as `@src/app.tsx`, for every agent, and the agent reads the file itself. A path with spaces is sent in quotes, such as `@"docs/release notes.md"`. Opening a folder whose path has a space continues the path in quotes (`@"my docs/`), and you can type that form yourself too. Copying text with chips copies that sent form.

### Images

A message can have up to 5 pasted images (PNG, JPEG, GIF or WebP) and needs some text as well. If the clipboard holds both text and an image, as when you copy cells from a spreadsheet, the text is pasted. The page shrinks an image that is over 2,000 pixels on its long side or over 3.75 MB. A shrunk GIF is no longer animated. In the chat, click an image to open it in a new tab.

| Agent | How it gets the images |
| --- | --- |
| Claude Code | In the message itself, over stdin (`--input-format stream-json`). |
| Codex | As files, with `--image`. |
| agy | As file paths after your message. agy opens them with its own tool, which shows in the chat. |
| OpenCode | As files, with `--file`. |

Images are kept in the `images` folder of the app-data folder until you delete the chat. Images that were never sent are removed when urakle starts, once they are a day old.

The chat's agent can give these images to [named agents](#named-agents-and-sub-chats), as in "ask #photo-tagger for the top 5 tags of this photo". The named agent gets the image itself, not a description of it. This works for every image sent in the chat, also earlier ones, for several agents at once and for follow-up work. The task's line shows how many images went along, and the sub-chat shows the images.

### Images from agents

The chat shows the images that agents make and see (PNG, JPEG, GIF, WebP or SVG, up to 20 MB each). Click one to open it in a new tab.

| Image | Where it appears |
| --- | --- |
| Generated by the agent | In the reply. |
| An image file that the reply names, such as `chart.png` | Below that text, if the file was made or changed during the turn. An image that the reply embeds, as in `![Chart](chart.png)`, always appears. |
| Returned by a tool, such as a screenshot, or opened by the agent | In the details of that tool. Its line shows how many images there are. |
| Made by a named agent | In its sub-chat and below the task's line in the chat. |

The same image appears once per turn, apart from tool details. urakle keeps its own copy in the `images` folder, so an image stays in the chat when the file changes or is gone, and deletes the copy with the chat. Scripts in SVG files do not run.

To let one named agent work on what another one made, ask for it in the message, as in "ask #designer for a logo and #reviewer to critique it". The main agent hands on the path of the file.

### Agent limits

The right panel of a chat shows each profile's short-term and weekly limits as a percentage used, in amber from 80%. Hover over a limit for the time it resets. On smaller screens, in New chat and in Settings, open the panel with the gauge button in the header.

The sidebar, limits panel, agent picker, replies and message box share [locally bundled logos](apps/web/src/logos/README.md) selected by agent kind. Custom profiles keep their configured labels.

urakle checks account limits when the first browser connects, every two minutes while connected and after turns. Tabs share a check. Checks for a profile are at least 30 seconds apart and skip recent live readings. Each check runs in a temporary folder with a 15-second timeout. The CLI may contact its provider, but the check sends no prompt and starts no model turn.

| CLI | Account request |
| --- | --- |
| Claude Code | Experimental `get_usage` control request with transcript scanning disabled. Regular turns can also report limits. |
| Codex | [`account/rateLimits/read`](https://developers.openai.com/codex/app-server/) over the app server's standard input and output. |
| agy | [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/) on version 1.5.22 or later. Each model group has its own readings. |
| OpenCode | None. Its limits always show **Unavailable**. |

Windows follow the provider's duration, often five hours and one week. Reset and update times are local. Missing or expired readings show **Unavailable**. A failed refresh leaves the previous reading marked with its last update time. Readings stay in server memory until restart and never enter chat history.

Checks use the profile's binary and environment. They omit `extraArgs`, which can contain turn-specific options. Use the profile environment to select an account. Some sign-in methods, including API keys, and older CLI versions may provide no plan limits.

### Custom profiles and sign-in

urakle finds installed agents by itself and always lists them, unless a `config.json` profile [replaces one](#configuration). To use another account or another program of an agent, open **Settings**, choose **Add profile** under Custom profiles, and fill in:

- **Name** and **Agent**. Two profiles of one agent need different names. The agent cannot be changed later.
- **Program path** (optional): another program of that agent. Without it, the profile uses the one found on `PATH`.
- **Config folder** (optional, Claude Code and Codex): the folder with the other account's login and settings, passed as `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. It has to exist.

Paths are absolute or start with `~/`. The profile works at once, in New chat, named agents and the limits panel. Deleting it keeps its chats, but they cannot go on without it. To bring them back, add a profile with the same agent and the name it was first saved with.

A profile that is not signed in is shown greyed out and cannot be chosen for a new chat. Sign in with its CLI, then reload the page. For a profile with a config folder, set the variable for that command, as in `CLAUDE_CONFIG_DIR=~/.claude-work claude auth login`. urakle asks each CLI when a page connects, and signed-out ones again every two minutes, without sending a prompt:

| CLI | Sign-in check |
| --- | --- |
| Claude Code | `claude auth status --json` |
| Codex | `account/read` of the app server. `CODEX_API_KEY` counts as signed in. |
| agy | `agy login --status` |
| OpenCode | None, because it also has models that need no sign-in. The profile is always usable. |

If a CLI gives no clear answer, the profile stays usable. A `config.json` profile with `extraArgs` is not checked, because those can change how it signs in.

## Requirements

- macOS, Linux or Windows
- At least one supported agent CLI installed and signed in. OpenCode must be 2.2.6 or newer according to its changelog; only 2.5.1 was tried, and urakle does not check the version.
- Node.js 22.18 or newer (`install.sh` and `install.ps1` download an isolated Node.js 22 runtime automatically if needed; `pnpm` is only required when building from source)
- A recent browser: Chrome or Edge 111, Safari 16.4, Firefox 136, or newer. Tested in Chromium only.

## Install

**macOS & Linux (`curl`):**

```sh
curl -fsSL https://raw.githubusercontent.com/zkareemz/urakle/main/install.sh | bash
```

**Homebrew (macOS & Linux):**

```sh
brew install zkareemz/tap/urakle
```

**npm / npx (macOS, Linux & Windows, Node.js 22.18+):**

```sh
npx urakle
npm install -g urakle
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/zkareemz/urakle/main/install.ps1 | iex
```

Then start urakle from any terminal:

```sh
urakle            # starts the server on 127.0.0.1 and opens your browser
urakle --no-open  # starts the server without opening a browser
urakle update     # installs the newest version
urakle --version  # prints the installed version
```

In a color terminal, urakle starts with its logo, version and address. Everywhere else it prints plain lines.

`install.sh` and `install.ps1` accept `URAKLE_VERSION` (for example `v0.3.0`), `URAKLE_INSTALL_DIR` and `URAKLE_BIN_DIR`. On Windows, a separate `URAKLE_BIN_DIR` works only if the path of the install folder is plain ASCII. Both scripts check each download against its checksum and keep the installed version if the new one does not start.

### Updates

While it runs, urakle looks for a newer version, at the start and then once a day. If there is one, the terminal and the sidebar of the app say so. Nothing is installed until you run `urakle update`. Stop urakle before you do: an update replaces files that a running urakle still needs.

`urakle update` updates your copy the way it was installed:

| Installed with | Looks for the newest version on | `urakle update` |
|---|---|---|
| `install.sh`, `install.ps1` | GitHub releases | downloads the release, checks its checksum and that it starts, then replaces the app. Its Node.js stays as it is. |
| Homebrew | the Homebrew tap | runs `brew update` and `brew upgrade urakle` |
| `npm install -g` | the npm registry | runs `npm install --global` with that version |
| `npx` | the npm registry | tells you to run `npx urakle@latest` |
| Source code | does not look | tells you to run `git pull && pnpm install` |

The check is a plain request for the latest version number and sends nothing about you or your chats. If it fails, urakle stays silent and tries again a day later. Set the environment variable `URAKLE_NO_UPDATE_CHECK=1` to turn it off; `urakle update` still works.

## Building from source

```sh
pnpm install
pnpm start        # builds everything, starts the server and opens the browser
pnpm dev          # server from the TypeScript sources + web UI with hot reload
pnpm pack:release # builds a self-contained release tarball and Homebrew formula in dist/release/
```

`pnpm start` serves the web UI from the server itself (HTTP and WebSocket on `127.0.0.1`) and opens it in your browser at the port really in use. If no browser can be opened (`open` on macOS, `xdg-open` on Linux, `rundll32` on Windows), it prints the address to open yourself. Add `--no-open` to skip the browser: `pnpm start --no-open`.

`pnpm dev` starts the server and a Vite dev server for the web UI, which forwards the WebSocket and images to the server; open the address it prints for the web app. Changes to the web app show up without a reload.

Stop either with Ctrl+C; running agents are stopped too. They are also stopped if the server crashes or is force-killed. If something an agent started cannot be stopped within a few seconds, or the process list cannot be read to find everything it started, urakle says so in the terminal and exits with code 1. If urakle crashes, it exits with code 1; if a file check is still stuck on a drive that does not respond a second later, it says so and ends itself with SIGKILL instead.

### The `urakle` command

`pnpm link --global` (from the repository folder) installs a `urakle` command. It works like `pnpm start`, except that it builds the app only if there is no build yet or something changed since the last one (e.g. after an update). It accepts `--no-open` too.

## Development

```sh
pnpm install
pnpm typecheck  # checks every package, no build needed
pnpm test       # runs all tests with node:test, no build needed
pnpm build      # emits dist/ in every package

pnpm test:browser:install  # once: downloads the Chromium that the browser tests use
pnpm test:browser          # builds the app and tests it in that Chromium (macOS, Linux)
```

Packages export two entry points: `src/index.ts` under the `development` condition (used by `dev`, `test` and the type checker) and `dist/index.js` by default (used by `start`). In development Node runs the TypeScript sources directly, so there is no extra tool.

Vite builds the React web app into `apps/web/dist`, which the server serves. In `apps/web/src`, `app.tsx` handles the connection and `app-view.tsx` renders the shared layout. The UI uses React Aria Components and Tailwind CSS. Shared controls live in `ui.tsx`. The colors and motion in `styles.css` follow the system settings for light or dark mode and reduced motion. Each color theme there maps one of Tailwind's gray palettes to the app's colors; `color-theme.ts` lists the themes. Moving between chats, New chat and Settings goes through `view-transition.ts`, which uses the browser's view transitions where available. The app bundles Inter and Lucide icons locally.

The web app loads [Streamdown](https://streamdown.ai/) when it displays agent text. Its code plugin uses Shiki for syntax highlighting. Tool details and errors keep their plain text formatting. So do user messages, apart from the chips that `sent-mentions.ts` finds in them for skills, files and named agents.

### Static UI preview

Run `pnpm dev:ui` from the repository root and open the local address Vite prints. It renders the same React components with hot reload and synthetic data. The model and effort labels are examples. No urakle server, app data or installed agent is needed.

Use the toolbar to switch scenarios or bookmark a state such as `/#streaming`, `/#failed` or `/#no-agents`. Open `/#markdown` to try code copying and see a formatted answer, or `/#streaming` to see a partially written reply. Open `/#limits` to see sample usage including full, empty and unavailable readings. Each scenario stays in place until you change it. Select chats, expand tool results and edit drafts locally. **Send** and **Stop** have no effect. **Reset** restores the scenario.

For screenshots, choose **Hide toolbar** or open a link such as `/#long/clean`. Press Escape to bring the toolbar back.

Add scenarios to [`apps/web/src/preview/scenarios.ts`](apps/web/src/preview/scenarios.ts) with a unique id, label and app state. Use `projectChat` to replay sample events through the chat reducer. The production build excludes the preview.

## Configuration

urakle keeps its data (config, chat history, images and long results) in the OS app-data folder:

- macOS: `~/Library/Application Support/urakle`
- Linux: `$XDG_DATA_HOME/urakle` (default `~/.local/share/urakle`)
- Windows: `%APPDATA%\urakle`
- Override with `URAKLE_HOME` (the folder itself, not its parent).

Only one urakle can run per app-data folder: it holds its database open for itself until it ends, even if it crashes or is force-killed. Starting another one with the same folder opens the running one in your browser and ends; with `--no-open` it only prints the address. If the running one does not answer, the second start says so and exits with code 1. `pnpm dev` opens nothing and always exits with code 1 then. Other programs cannot read the database while urakle runs.

When a new version of urakle changes the structure of the database (`urakle.sqlite`), it first saves a copy next to it, `urakle.sqlite.backup`. Only the latest copy is kept, and it needs as much free disk space as the database. If the copy cannot be made, urakle does not start and changes nothing.

- **Go back to an older version:** an older urakle refuses an upgraded database. Stop urakle, move `urakle.sqlite` to another folder, rename `urakle.sqlite.backup` to `urakle.sqlite`, then start the older version. Chats from after the upgrade are not in the copy.
- **Damaged database:** urakle does not start and prints the steps to recover. It leaves the file as it is.

On macOS and Linux, urakle creates the app-data folder (and any parent folders it has to create), its database, the copy of it, the images and the long results readable only by you. This covers the files, not the running server: see [Safety](#%EF%B8%8F-safety). If an existing app-data folder or database can be read or changed by other users, urakle says so at every start, with the `chmod` command that fixes it, and changes nothing itself. On Windows, nothing is checked: the default folder is inside your user profile, which only you, administrators and the system can open; a `URAKLE_HOME` elsewhere gets the access rules of the folder it is in.

An optional `config.json` there can set the port and default working folder, and add **profiles** with settings that [custom profiles](#custom-profiles-and-sign-in) do not offer, such as other environment variables or extra arguments:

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

On Windows, urakle starts the program behind a `.cmd` launcher made by npm or pnpm directly. It refuses any other `.cmd` or `.bat` file, because a prompt passed through one could be cut or run as commands. Set `binaryPath` to the agent's `.exe` instead, and use `env` and `extraArgs` for what your own batch file would add.

Every detected agent also gets a default profile, with the agent kind as its `id` (e.g. `claude`). A profile of yours with the same `id` replaces it, even if yours is unavailable. Without `binaryPath`, a profile uses the program found on `PATH` for its agent. A profile is not offered if its program is missing or is not an executable file, or if urakle does not support its `agent`; the reason is printed in the terminal at startup. If a drive does not respond, urakle waits up to 15 seconds for the agents on `PATH` and up to 15 more for the programs in your profiles, then starts without the ones it could not check; after 3 seconds it says it is still looking.

Every top-level field is optional. A leading `~/` (or a lone `~`) means your home folder in `defaultWorkingFolder`, `binaryPath` and `env` values; it is left as is everywhere else, including `extraArgs`. Unknown fields and wrong values are errors that name the field. On Windows, `env` names in one profile must not differ only in case (such as `Path` and `PATH`), and a profile's variable replaces an inherited one whatever its case.

## ⚠️ Safety

For now agents run with **all permissions auto-approved**: they can edit files and run commands in the chat's working folder without asking. Only point chats at folders you are fine with an agent changing. Opening a chat, or typing `/` in New chat, also starts the Claude Code, agy or OpenCode CLI briefly in the working folder to list skills, without a prompt. Named agents are auto-approved in the same way, and several of them can change the same folder at the same time. urakle refuses its own folder and its app-data folder, and any folder inside them. Approving actions in the browser is planned.

**Other programs on your computer can use a running urakle.** The server listens only on `127.0.0.1` and refuses requests from websites, but it does not ask for a password. Any program that can reach local ports can read your chats and start agents as you. That includes programs of other user accounts and sandboxed programs with network access. So for now:

- Use urakle only on a computer with one user account, not on a shared computer or a remote desktop server.
- Do not forward its port, for example over SSH, through an editor's remote session or from a container.

The commands that an agent runs are visible in the computer's process list, which other programs and accounts can usually read. That can include the text of a task it hands out. Your messages are not: urakle sends them over stdin. For Codex and OpenCode, the file paths of pasted images are visible, but not the images.

Chats are stored as they are, including secrets that an agent prints or reads from a file. Only the error output of failed turns is masked.

## Releasing

Every push to `main` runs CI and then releases urakle on GitHub, npm and Homebrew (`.github/workflows/release.yml`).

- **By default** the patch number of the latest release goes up by one: 0.5.0 becomes 0.5.1. `package.json` is not changed.
- **For a minor or major version,** set `version` in the root `package.json` to it in the same push. It is used when it is higher than the latest release.
- **For no release,** put `[skip ci]` in the message of the pushed commit, or of the merge commit. That also skips CI and the website update for that push.

The actions in the workflows are pinned to commits, so they get no fixes until someone updates them.

If a step fails, use "Re-run failed jobs" on GitHub. The version stays the same, and what is already published is left alone.

## Repository layout

```
apps/
  server/      HTTP + WebSocket server; wires the packages together
  web/         browser UI (Vite + React)
packages/
  protocol/    shared types, constants and message checks
  config/      app-data paths, config file, profiles
  runner/      starts and stops processes
  detect/      finds installed agents
  adapters/    talks to each agent CLI
  store/       chat history (SQLite)
  update/      finds and installs new versions of urakle
scripts/       release version, tarball and Homebrew formula
docs/          GitHub Pages site
install.sh     macOS and Linux standalone installer
install.ps1    Windows PowerShell standalone installer
```

## Docs

- [`plan.md`](plan.md): goals, product rules, scope
- [`known-limits.md`](known-limits.md): accepted risks and known gaps
- [`GLOSSARY.md`](GLOSSARY.md): terms used in code and docs
- [`AGENTS.md`](AGENTS.md): instructions for AI coding agents working on this repo
