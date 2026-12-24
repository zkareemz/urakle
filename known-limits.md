# Known limits

Accepted risks, known gaps and things nobody has tried yet. Add new ones when a task ends; remove one when it is fixed.

## Owner decisions

### The local server has no access control
**Accepted for the beta on 2026-12-23.** Any program on the computer that can reach local ports can read the chats and start agents, which run commands without asking. That includes programs of other OS accounts and sandboxed programs with network access. Websites cannot: their requests are refused.

As long as this is open:
- urakle is only for computers with one OS account, not for shared computers or remote desktop servers.
- Its port must not be forwarded, for example over SSH, by an editor's remote session or from a container.
- The README and the release notes say so. The text for the notes is in `.github/release-notes.md`.

**Revisit** before leaving beta, or as soon as someone wants to use urakle on a shared or remote computer. When it is built:
- Give the task helper its secret in a private file in the app-data folder and pass only the path. Environment variables may not reach agy's shell.
- Keep the secret out of the address that urakle opens: it is passed to another program as an argument, which other accounts can see.
- Put the port in the cookie's name. Browsers share cookies between all ports of `127.0.0.1`.

### Windows stays in the beta
**Decided on 2026-12-23.** The beta covers macOS, Linux and Windows.

### The manual checks before the beta are done
**Confirmed by the owner on 2026-12-24:** the runs with each real agent CLI on macOS, Linux and Windows, the installs from npm and Homebrew, and the upgrade from 0.4.0. The CLI versions and results were not written down. OpenCode was added after that, see [Not tried yet](#not-tried-yet).

## Agents and turns
- The commands an agent runs are in the process list, which other programs and accounts can usually read. That includes the chat id in the task helper's command and usually the text of the task.
- A message can be at most 900 KB for Claude Code, Codex and OpenCode and 180 KB for agy, which cuts anything beyond 192,000 bytes without an error. A longer one is refused. A model can have a lower limit of its own; the chat then shows the agent's error. With very long `extraArgs` or environment variables, a turn can fail to start; the chat says why.
- On Windows, urakle starts agents from an `.exe` or from a launcher made by npm or pnpm. Other batch files are refused. Variables that a pnpm launcher sets (`NODE_PATH`) are not passed on.
- `config.json` and installed agents are read once at startup; changes need a restart. Custom profiles from Settings apply at once.
- agy 1.6.3 has no known variable for another config folder, so a custom agy profile can only use another program.
- Signing out while a page is open is noticed when a page connects again. If a CLI gives no clear answer about its login, for example an older version, the profile stays usable. A `config.json` profile with `extraArgs` is not checked.
- Chats and named agents that already use a signed-out profile are not blocked; the chat shows the error of the CLI.
- If an agent's output format changes, there is an error only when a turn shows nothing at all. A reply can be missing without one if its tool calls are still understood.
- A page loaded during a turn shows text in progress only once it is complete.
- At most 50 turns run at the same time and at most 100 pages can be connected.
- Opening an agy chat, or typing `/` in New chat with agy chosen, runs agy in the working folder to list its skills, with the hooks and MCP servers the user set up. agy documents no option to leave them out for one run. For Claude Code they are left out.
- If the connection is lost while a chat is being created, and urakle restarts or the page is reloaded before you try again, an empty chat can stay behind.
- Thinking text, Codex warnings, patches that Codex rejects, and most of what sub-agents do are not shown.
- Secrets are masked only in the error output of failed turns. Replies and tool output are stored as they are.
- An output line over 32 million characters is left out; the chat shows an error in its place.
- Chat messages can reach agy commands that may change the user's agy setup, such as `/config`.
- Chips in sent messages are found in the text. A mentioned file without an extension, such as `@Makefile`, stays text, and text that looks like a file path, such as `@scope/name.js`, becomes a chip. A named agent's chip shows its current model and effort, not those at the time of the message; after the agent is deleted or renamed, `#name` stays text.

- For Codex and OpenCode, the file paths of pasted images are in the process list. Codex cannot take a path with a comma, so if the path of the app-data folder has one, a message with an image fails and the chat says why.
- If the chosen model cannot read images, the chat shows whatever the agent answers. urakle does not check it first.
- An image that was pasted but not sent is removed at a start of urakle once it is a day old. A message that still has it is then refused until you remove the image.

### OpenCode
- `opencode run` prints a text or a tool call only once it is finished. So nothing appears while the agent writes, a running command appears only when it ends, and what Stop cuts off is lost.
- If OpenCode no longer has the session of a chat, it starts an empty one under the same id and reports no error. The chat goes on, but the agent does not remember it.
- What the user's own OpenCode settings deny stays denied, because `--auto` approves only the rest. What a managed policy wants to ask about is refused too, even with `--auto`.
- OpenCode's custom commands do not run, because `opencode run` takes `/name` as text. A skill works because the agent sees its name and loads it. Skills that OpenCode does not announce to the agent (without a description, or with `disable-model-invocation`) are in the `/` list too, but the agent has to find their files itself.
- Listing the skills when a chat is opened, or when `/` is typed in New chat, starts OpenCode in the working folder, with the plugins and MCP servers the user set up. The check of the models does the same in a temporary folder.
- The result of a command in the background is not shown, only what the agent writes about it. OpenCode waits for such commands without a time limit, so one that never ends, such as a dev server, keeps the turn running until Stop, which ends that command too.
- OpenCode 2.2.6 or newer is needed, according to its changelog: older versions do not wait for sub-agents and background commands. Only 2.5.1 was tried, and urakle does not check the version.
- `extraArgs` must not repeat `--format`, `--auto` or `--standalone`. OpenCode refuses a repeated flag (tried with `--auto`), and the turn fails with its error.
- OpenCode reports no account limits, and urakle does not check its sign-in, so its profile is always usable.
- `OPENCODE_CONFIG_DIR` does not hold the login, so a custom OpenCode profile can only use another program.

## Images from agents
- An image that the agent only saves, without naming its file in the reply, is not shown, unless Codex generated it or a tool returned it. A file that is only named, not embedded, also needs to be made or changed during the turn.
- Codex does not say where it saves generated images. urakle shows the new files in the session's folder under `generated_images` in the Codex folder, so if a Codex version saves them elsewhere, they are not shown.
- Codex does not say which image it opens with its own viewer (`view_image`), so that one is not shown. Images from its MCP tools are.
- Images that agy gets from MCP servers or its browser were not tried: agy takes MCP servers only from the user's own setup.
- Looking for image files is a best guess. It checks at most 10 names per text, 50 tool images per turn and 10 new files of a folder at a time, and does not know a folder the agent changed to in its shell. Paths on the network (`\\server\share`) are never read.
- urakle waits at most 3 seconds at the end of a turn for images to be saved. Slower ones, as from a network drive, are missing.
- Every image shown takes disk space until its chat is deleted, up to 20 MB each. There is no overall limit.
- An SVG file without `xmlns` appears as "Image unavailable", because browsers do not show it as an image.
- Images on the web, video and PDF files are not shown.

## Named agents
- The main agent decides which images a named agent gets. If it gives none, the named agent sees only the text of the task; the task's line then shows no images.
- An image that a named agent makes reaches another agent only as the path of its file, which the main agent has to write in the task. The other agent opens the file itself.
- After a restart, running tasks are marked as failed and results that were not collected are not sent. They stay readable in the sub-chat.
- Results are cut to fit the shell output that each CLI shows its model, as measured with Claude Code 2.1.357, Codex 0.180.0, OpenCode 2.5.1 and agy 1.6.3. Another version, or a setting that lowers the limit, can still cut them further.
- Codex reports the whole output even when its model sees less, so urakle does not notice such a cut. By its source, this affects models that Codex does not list itself (10,000 bytes), a lower `tool_output_token_limit`, and a model that asks for less output.
- OpenCode also cuts output of more than 2,000 lines. urakle does not count lines, so such a result is sent again.
- The main agent opens the file of a cut result with its own tools. A CLI set up to refuse files outside the working folder cannot. A file that was one line of 60,000 characters was read whole only by Claude Code.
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
- Text of chats that were deleted with an earlier version can stay in free parts of the database. The copy `urakle.sqlite.backup` keeps chats that were deleted after it was made.
- A file check that is stuck on a drive that does not respond cannot be cancelled. With four stuck, the page does not load.
- The check that only one urakle uses a database may not work on network drives.
- On Windows, the access rights of the app-data folder are not checked.
- The `@` list shows the first 1,000 entries of a folder; there is no search across the project.
- The color theme is saved per browser and address. When urakle uses another port, the page starts with Slate again.
- In New chat, a picked skill or file stays in the message as it is when you then choose another agent or folder, even if it does not exist there.

## Updates
- `urakle update` does not stop a running urakle or notice one. Until that one is restarted, its page may not load or may not match the server, and new turns can fail. Homebrew also removes the old version's files.
- If the computer stops at the exact moment `urakle update` or an install script swaps the old and the new version, urakle does not start. Run the install script again; chats are not affected.
- A copy installed with pnpm, Yarn or Bun, or with the npm of another Node.js version, is told about updates, but `urakle update` refuses it and says to use the program that installed it.
- An update does not replace the Node.js that the install script downloaded. If a new version needs a newer one, `urakle update` changes nothing and says to run the install script again.
- The update check and the download do not use a proxy set in environment variables by default.

## Not tried yet
- OpenCode on Linux and Windows. It was tried on macOS only, with version 2.5.1.
- With real OpenCode output: a retry, an image from an MCP tool, `deny` rules, a managed policy, custom commands, and Stop while a command runs in the background. How urakle treats them comes from the source code of OpenCode 2.5.1.
- `urakle update` with a real Homebrew install, and on Linux and Windows. It was tried on macOS with the install script and npm.
- The install scripts with wget, and `install.ps1` with a real download on Windows.
- What Claude Code prints after Stop was never recorded. The half-written reply is tested with made-up output only.
- The logo at startup in Windows terminals. Older Windows consoles get plain lines, because their fonts may lack the characters.
- CI does not run on macOS, and every push to `main` is released, so a patch can go out without having run there. Run `pnpm typecheck` and `pnpm test` on a Mac before merging.
- The web app is tested in Chromium only, and only its main journey, the message box, the agent picker, color themes, side panels, custom profiles, images from agents, messages of chats, the reply after Stop, the folder choice and the `/` and `@` lists in New chat, unsent drafts, lost connections and render errors. Its components have no tests of their own.
- Pasted images with real CLIs on Linux and Windows. They were tried on macOS only.
- Pasting images in browsers other than Chromium.
- Images from real agents on Linux and Windows, and the paths of image files that agents name on Windows.
