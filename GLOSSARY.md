# Glossary

Terms used in urakle's code and docs, alphabetical.

**Adapter**: The code that translates between urakle and one agent CLI: builds its command line and turns its output into agent events. Lives in `@urakle/adapters`.

**Address file**: `server-address` in the app-data folder. Holds the address of the running urakle, so that a second start can open it. Removed when urakle stops.

**Agent**: An AI coding assistant that urakle drives, e.g. Claude Code, Codex, agy, OpenCode. urakle never calls a model directly; it runs the agent's CLI.

**Agent event**: One thing an agent did during a turn: text, a tool call, a tool result, an error. `AgentEventBody` is the version without chat info (what adapters produce); `ChatEventBody` also covers the events the server makes (`user`, `images`, `turn-end`); `ChatEvent` adds `chatId`, `seq` and `timestamp` (what is sent to the browser live). `StoredEvent` is a `ChatEvent` without the live-only kinds, `text-delta` and `status` (what is saved and sent as history). The store gives each stored event the next `seq` in its chat.

**Agent image**: An image that an agent made or saw, shown in the chat. A parser reports it as data, as a path or as the folder the CLI saves new images in; the server also looks for image files that a reply names. The server keeps a copy in the `images` folder of the app-data folder, under a name made from the main chat's id and the content, and stores an `images` event with the names. With a `callId` the image belongs to that tool call, otherwise to the reply, below the event whose `seq` is in `afterSeq`. Images from a named agent's replies also go with its `task-ended` event. Not the same as a pasted image.

**Agent kind**: A string id for an agent type, e.g. `claude`, `codex`, `agy`, `opencode`. Open set: adding an agent adds a kind.

**Agent limits**: The percentage used in a profile's short-term and weekly usage windows. A window can include a reset time in milliseconds since the Unix epoch. Some agents report separate windows for each model group. The server keeps the latest readings per profile in memory and sends them separately from chat events.

**Agent model** — A model option reported by a profile's CLI. It has an ID and label and can include a resolved model name, available effort levels and reported defaults.

**Agent note**: The text urakle adds to the end of a prompt so that the main agent knows the named agents and the command that gives them tasks. Sent with the first turn of a session, when its text changed and when a message mentions a named agent; the chat keeps a hash of the last one a completed turn received. Never stored or shown in the chat, not sent in sub-chats or when no named agents exist, and left off a `/command` known not to be a skill, unless it mentions a named agent. The adapter says which prompts start with a command; for Codex and OpenCode none do. While the skills are unknown the note is added, but not counted as received.

**App-data folder**: Where urakle keeps its config and database, in the OS-standard location. Overridable with `URAKLE_HOME`. Created readable only by the user, like the database; an existing one that others can read or change is reported at startup, not changed.

**Auto-approve**: Running an agent with its "skip permissions" option, so it acts without asking. Current default; to be replaced by approval in the browser.

**Automatic turn**: A turn that urakle starts in a main chat to hand over task results, without a message from the user. After 10 in a row it pauses until the user writes.

**Chat**: A conversation in the sidebar, titled with the first line of its first message. Has one profile, one working folder, optional model and effort choices set at creation, and one agent session id once started. Deleting an idle chat removes its local record and stored events. The working folder and the agent's own session remain untouched.

**Color theme**: The gray palette of the web app, chosen in Settings: Slate (the default), Stone, Olive or Mist. Saved in the browser, not on the server. Separate from light and dark mode, which follow the system.

**Custom profile**: A profile the user added in Settings: a name, an agent and optionally a program path and a config folder. Saved in the database and used without a restart. Its id comes from the agent and the name, and stays the same when the name changes.

**Database copy**: The file `urakle.sqlite.backup`, saved next to the database before an upgrade changes its schema. Only the latest one is kept. urakle never reads it; the user can put it back by hand.

**Detector**: Code that checks whether one agent CLI is installed, by looking for its binary on `PATH`. It never runs the agent. A detector that gives no answer within 15 seconds is skipped with a message; it gets a signal to stop when that happens or when urakle shuts down. Lives in `@urakle/detect`.

**Effort level** — A model-specific setting for how much reasoning to use. An absent `effortLevels` field means the CLI gave no usable information. An empty list means no levels were offered.

**File mention**: A path in a message, written `@path` relative to the chat's working folder (`../` goes above it). Typing `@` at the start of a message or after whitespace lists one folder at a time to pick from. A picked file shows as a **chip**, one element that a single Backspace removes. In a sent message, a quoted path or one whose file name has an extension shows as a chip. The agent gets the path as plain text, quoted (`@"my file.md"`) only when it has whitespace.

**Fixture**: Real output captured from an agent CLI and saved to disk, so adapters can be tested without calling the agent.

**Headless mode**: Running an agent CLI without its terminal UI, printing machine-readable JSON instead (e.g. `claude -p --output-format stream-json`).

**History page**: Part of a chat's history as the server sends it when the browser opens the chat: oldest first, up to 1,000 stored events, ending early with the event that reaches 1 MiB, so an event larger than that ends its page. The server reads the next page only after the previous one has been written out to that connection, so a long history neither blocks other chats nor piles up in memory. The browser shows the history once the last page has arrived; events saved meanwhile are in a later page or arrive live after it. Opening the chat again starts the pages over.

**Install method**: How a copy of urakle got onto the computer: install script, Homebrew, npm, npx or source code. Recognized by the folder it runs from. Each one knows where to look for the newest version and how to update. Lives in `@urakle/update`.

**Launcher**: On Windows, the `.cmd` file that npm or pnpm puts on `PATH` for an installed agent. The runner reads which `.exe` or Node script it points to and starts that directly, so a prompt never passes through `cmd.exe`. It refuses any other batch file.

**Limits query** — An adapter's command and response parser for reading account limits without a prompt or model turn. It uses the profile's binary and environment. The runner pipes control messages to the CLI only when the query needs them.

**Login query** — An adapter's command and response parser for asking a CLI whether it is signed in, without a prompt or model turn. It answers `signed-in`, `signed-out` or nothing when the CLI gives no clear answer. Only `signed-out` disables a profile.

**Main agent**: The agent of a main chat, seen from the named agents it gives tasks to.

**Main chat**: A chat you write in, as opposed to the sub-chats under it.

**Named agent**: A profile, model and effort level saved under a name in Settings, with an optional description and optional instructions. `#name` in a message mentions it and shows as a chip with the agent's current model and effort. The main agent gives it tasks when a message, a skill or another text it follows asks for it. Not the same as a sub-agent, which an agent CLI starts by itself.

**Parser**: A per-turn object from `adapter.createParser()` that turns output lines into agent events. One per turn, so concurrent chats never share state.

**Pasted image**: An image from the clipboard that is sent with a message. The page uploads it when it is pasted; the server saves it under a new name in the `images` folder of the app-data folder. Messages, drafts and stored events carry only that name. Each adapter decides how its agent gets the file. The main agent can give it to a named agent by that name.

**Process group**: A set of processes that can be signalled together. The agent starts in one of its own; a process it starts can move to another.

**Process tree**: The agent process plus everything it started. On macOS and Linux, Stop looks up the agent's descendants and kills every process group they are in; it misses only a process that moved to a group of its own and whose starter has already exited, because nothing links it to the agent any more. If the process list cannot be read (e.g. `ps` fails or times out), Stop tries again for up to half of its time limit before the first signal; if it still cannot, it stops only the groups it already knows, and the chat and the terminal say that processes in other groups may still be running. The chat still takes new messages then. A group whose agent had already exited when the watchdog learned of it is signaled only after a process list shows it. On Windows, Stop terminates the agent's tree with `taskkill /T /F`. If something is still running after the time limit, the chat shows an error with the process ids and takes no new message until those processes are gone; each attempt to send tries to stop them again. Anything still running after the agent exits by itself is left alone until the server shuts down.

**Profile**: A choice in the agent picker: an agent kind plus optional binary path, env vars and extra args. Default profiles come from detection; extra ones (e.g. a second account) from Settings (custom profiles) or `config.json`. One from `config.json` replaces a default one with the same id.

**Profile summary** — The browser receives the profile's `id`, `label` and `agent`, plus any reported agent limits, whether it is signed out, and its **model listing**: the models its CLI reported, that they are still being checked, or why the check failed. A listing that changes later is sent as a `models` message. The summary leaves out the binary path, env vars and extra args, which can hold secrets such as API keys. Settings gets the program path and config folder of custom profiles separately.

**Protocol**: The shared types and WebSocket messages between server and web app, and the only checks of whether a message or a stored event is valid. Lives in `@urakle/protocol`.

**Protocol version**: The number that `hello` and `init` carry, so that a page and a server of different versions notice it. If the numbers differ, or one is missing, the server answers `hello` with an `error` marked `reload` instead of `init`, and the page asks for a reload. Raise it when a required field or message is added, removed or changes meaning. New optional fields, message types and event types need no new number, because an older page skips what it does not know. The `reload` error must keep its shape in every version.

**Queued message**: A message sent while a turn of the chat runs. Stored with the chat and shown above the message box until it is sent, which happens when a turn completes: the oldest first, one per turn, before any turn urakle would start for task results. After Stop, a failed turn or a restart it is **held** until you send or remove it. Sub-chats have none.

**Registry**: The list of implementations a package knows about (detectors, adapters). Adding a case means registering one more implementation.

**Replaced text**: A text that the agent took back and wrote again, e.g. after a model refused and another one took over. The adapter gives texts a `messageId` and sends `text-replaced` with the ids that no longer count; the web app then hides those texts. They stay in the store. Tool calls and results are never hidden, because they did happen. Only Claude reports this.

**Result file**: The whole text of a task's result, saved when the result has to be cut to fit into what the main agent can read at once. It is in the `results` folder of the app-data folder, in a folder per main chat, and goes when that chat is deleted. The cut result names its path. Each adapter says how many bytes of shell output its CLI shows the model (`maxShellOutputBytes`).

**Runner**: The generic package that starts a command, streams its output lines and kills it. Knows nothing about agents.

**Server uptime** — Time since the local server started, displayed in hours, minutes and seconds. Each connection receives the same start time until the server restarts.

**Session id**: The agent's own id for a conversation, saved per chat and used to resume it on the next turn. If the agent says it no longer has that conversation, the chat forgets the id and the next turn starts a new one.

**Static UI preview**: The web app running with synthetic chats and events for design work. Each scenario shows a specific state, such as a turn partway through a reply. Start it with `pnpm dev:ui`.

**Skill** — A named set of instructions an agent can run, found in the working folder or installed globally (user or plugin skills, and ones that ship with the CLI). The adapter gives each one a name, an optional description and the text that calls it in a prompt (`/name` for Claude Code, agy and OpenCode, `$name` for Codex). Typing `/` at the start of a message lists them; a picked one shows as a chip, also in the sent message.

**Skills query** — An adapter's command and response parser for listing a profile's skills in a working folder without a prompt or model turn. It says whether it must run in the working folder or can run in a temporary one. The server caches results per profile and working folder until restart and checks again whenever a page opens the chat, or when `/` is typed in New chat; it answers only that page.

**Status**: A short message about what the agent is busy with or stuck on, e.g. reconnecting to the network. Shown live below the chat until the agent makes progress or the turn ends; never stored. All agents send it when they retry; agy gives no reason, so its message is general. OpenCode also sends it while it waits for background work.

**Stderr tail**: The last part of what a process wrote to stderr (16 KB by default), kept by the runner to explain a failed turn. The server uses it only if the agent did not end with an error of its own, and masks secrets in it.

**Store**: Saves chats and their events. Interface in `@urakle/store`, first implementation on SQLite. A store owns its database until it is closed or its process ends: opening a second store on the same file, under any path, fails with `DatabaseInUseError`. It saves a prompt together with the chat's running status, a session event together with the chat's session id, and a `turn-end` together with the idle status, so a crash or a failed write never keeps one without the other. On opening, chats left running are set to idle, since no one else can be running them, and each turn left without a `turn-end` gets a failed one saying urakle stopped before it ended. Open tasks are ended as failed in the same way. When it reads a chat's events, one it cannot read (not JSON, missing fields, or not the kind it was saved as) becomes an `error` event with the same `seq` saying so, and the saved row stays as it is; events of a kind this version does not know, such as ones saved by a newer urakle, and live-only events are left out.

**Sub-agent**: A helper that an agent starts itself during a turn. Its tool calls and results are shown like the agent's own, because they act on the same working folder; its text is left out, because it is not the agent's reply. Codex, agy and OpenCode report only that a sub-agent was started (Codex also that it was waited for), not its tool calls, so those are not shown.

**Sub-chat**: The read-only chat in which a named agent works on the tasks of one main chat, in the same working folder. It keeps the settings the named agent had when it was made. The main agent can continue any sub-chat of its chat by the id of one of its tasks, whatever happened to the named agent since. Without an id, the next task continues the latest sub-chat with the same name and settings, unless the main agent asks for a new one. It keeps a hash of the instructions a completed task received, so that changed ones are sent again. Deleted with its main chat.

**Task**: One request from a main agent to a named agent; it runs as one turn of a sub-chat. The main chat stores `task-started` and `task-ended` events for it and shows them as one line. Its result is the named agent's last text plus any error after it. A result is **collected** once a tool result of the main agent shows all that the task helper printed of it, or a turn that carried it completes. One that is not goes with the next message; urakle starts an **automatic turn** for it only if no turn was stopped or failed since the task was given. A shell call that consists of nothing but task commands, written the way the agent note shows them, is marked `delegation`, and the main chat shows it only if it fails or a task is refused; a failure caused by Stop is marked `interrupted` and stays hidden.

**Task helper**: The command `urakle-agent.js`, which a main agent runs in its shell to list the named agents and earlier tasks, give a task, continue an earlier one and wait for results. It gets the server's address and the chat id as arguments and talks to the server over HTTP on `127.0.0.1`. The server answers it only while the main chat's turn runs, and refuses requests from web pages.

**Text delta**: A small piece of text streamed live while the agent writes. Codex and OpenCode do not send them, so each of their texts appears once complete. Shown in the browser, never stored; the full text is stored when it completes. If the turn stops or fails first, the text so far is stored at its end. Sent with the `seq` of the chat's latest stored event, so several deltas share one `seq`: it does not order or identify deltas, only arrival order does. The web app joins them as they arrive and replaces them with the full `text` event. A page streams text only after it has received one of the chat's stored events live; a page loaded or reconnected during a turn shows the text in progress only once it is complete, and streams from the next stored event on.

**Turn**: One message from you and the agent's full response to it. Each turn runs one agent process.

**`turn-end`**: The event that closes every turn, with reason `completed`, `stopped` or `failed` (plus exit code and error text). If it cannot be saved, the chat says so and stays running, and takes no new message; Stop tries to save it again. If urakle stops first, the next start adds it.

**`user` event**: Your message, saved with the chat’s selected model ID and effort level when specified. These record the requested settings even if the agent later switches models. Its `origin` says when you did not write it: `main-agent` for a task in a sub-chat, `task-results` for results that urakle sent to continue a main chat. It carries the `requestId` the browser gave that message, which tells the browser it was accepted; a repeated `requestId` in the same chat never starts a second turn. Events saved by older versions have no `requestId`.

**Watchdog**: A small process the runner starts with the first agent. If the server dies without stopping its agents, e.g. because it was force-killed, the watchdog stops their process trees and then ends itself. If it cannot be started or told about a new agent, that agent is stopped and its turn fails with the reason; agents that were already running continue. It also keeps covering an agent that Stop could not end, and tries once more when the server ends. If the watchdog itself stops while agents run, a new one is started after a short wait (up to 30 seconds after repeated failures) and told about every agent still running; if it keeps failing, the terminal says so once, and again once a watchdog is running again.

**Working folder**: The folder an agent works in for a chat. Choose it per chat from the recently used ones, with the system folder picker, or by its absolute path if the picker is unavailable. The server refuses the urakle repo, its app-data folder and folders inside them.
