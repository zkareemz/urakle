# Glossary

Terms used in urakle's code and docs, alphabetical.

**Adapter**: The code that translates between urakle and one agent CLI: builds its command line and turns its output into agent events. Lives in `@urakle/adapters`.

**Agent**: An AI coding assistant that urakle drives, e.g. Claude Code, Codex, agy. urakle never calls a model directly; it runs the agent's CLI.

**Agent event**: One thing an agent did during a turn: text, a tool call, a tool result, an error. `AgentEventBody` is the version without chat info (what adapters produce); `ChatEventBody` also covers the events the server makes (`user`, `turn-end`); `ChatEvent` adds `chatId`, `seq` and `timestamp` (what is stored and sent to the browser). The store gives each stored event the next `seq` in its chat.

**Agent kind**: A string id for an agent type, e.g. `claude`, `codex`, `agy`. Open set: adding an agent adds a kind.

**Agent limits**: The percentage used in a profile's short-term and weekly usage windows. A window can include a reset time in milliseconds since the Unix epoch. Some agents report separate windows for each model group. The server keeps the latest readings per profile in memory and sends them separately from chat events.

**App-data folder**: Where urakle keeps its config and database, in the OS-standard location. Overridable with `URAKLE_HOME`.

**Auto-approve**: Running an agent with its "skip permissions" option, so it acts without asking. Current default; to be replaced by approval in the browser.

**Capabilities**: What an agent supports, declared by its adapter: resume, live tokens, skip-permissions.

**Chat**: A conversation in the sidebar. Has one profile, one working folder, and one agent session id once started.

**Detector**: Code that checks whether one agent CLI is installed (binary on `PATH`, version). An agent counts as installed even if its version cannot be read. Lives in `@urakle/detect`.

**Fixture**: Real output captured from an agent CLI and saved to disk, so adapters can be tested without calling the agent.

**Headless mode**: Running an agent CLI without its terminal UI, printing machine-readable JSON instead (e.g. `claude -p --output-format stream-json`).

**Limits query** — An adapter's command and response parser for reading account limits without a prompt or model turn. It uses the profile's binary and environment. The runner pipes control messages to the CLI only when the query needs them.

**Parser**: A per-turn object from `adapter.createParser()` that turns output lines into agent events. One per turn, so concurrent chats never share state.

**Process group**: A set of processes that can be signalled together. The agent starts in one of its own; a process it starts can move to another.

**Process tree**: The agent process plus everything it started. On macOS and Linux, Stop looks up the agent's descendants and kills every process group they are in; it misses only a process that moved to a group of its own and whose starter has already exited, because nothing links it to the agent any more. On Windows, Stop terminates the agent's tree with `taskkill /T /F`. Anything still running after the agent exits by itself is left alone until the server shuts down.

**Profile**: A choice in the agent picker: an agent kind plus optional binary path, env vars and extra args. Default profiles come from detection; extra ones (e.g. a second account) from `config.json`. One from `config.json` replaces a default one with the same id.

**Profile summary**: The browser receives the profile's `id`, `label` and `agent`, plus any reported agent limits. The summary leaves out the binary path, env vars and extra args, which can hold secrets such as API keys.

**Protocol**: The shared types and WebSocket messages between server and web app. Lives in `@urakle/protocol`.

**Registry**: The list of implementations a package knows about (detectors, adapters). Adding a case means registering one more implementation.

**Replaced text**: A text that the agent took back and wrote again, e.g. after a model refused and another one took over. The adapter gives texts a `messageId` and sends `text-replaced` with the ids that no longer count; the web app then hides those texts. They stay in the store. Tool calls and results are never hidden, because they did happen. Only Claude reports this.

**Runner**: The generic package that starts a command, streams its output lines and kills it. Knows nothing about agents.

**Session id**: The agent's own id for a conversation, saved per chat and used to resume it on the next turn. If the agent says it no longer has that conversation, the chat forgets the id and the next turn starts a new one.

**Static UI preview**: The web app running with synthetic chats and events for design work. Each scenario shows a specific state, such as a turn partway through a reply. Start it with `pnpm dev:ui`.

**Status**: A short message about what the agent is busy with or stuck on, e.g. reconnecting to the network. Shown live below the chat until the agent makes progress or the turn ends; never stored. All three agents send it when they retry; agy gives no reason, so its message is general.

**Stderr tail**: The last part of what a process wrote to stderr (16 KB by default), kept by the runner to explain a failed turn. The server uses it only if the agent did not end with an error of its own, and masks secrets in it.

**Store**: Saves chats and their events. Interface in `@urakle/store`, first implementation on SQLite.

**Sub-agent**: A helper that an agent starts itself during a turn. Its tool calls and results are shown like the agent's own, because they act on the same working folder; its text is left out, because it is not the agent's reply. Codex and agy report only that a sub-agent was started (Codex also that it was waited for), not its tool calls, so those are not shown.

**Text delta**: A small piece of text streamed live while the agent writes. Only agents with the live tokens capability send them; Codex does not, so each of its texts appears once complete. Shown in the browser, never stored; the full text is stored when it completes. Sent with the `seq` of the chat's latest stored event, so several deltas share one `seq`: it does not order or identify deltas, only arrival order does. The web app joins them as they arrive and replaces them with the full `text` event. A page streams text only after it has received one of the chat's stored events live; a page loaded or reconnected during a turn shows the text in progress only once it is complete, and streams from the next stored event on.

**Turn**: One message from you and the agent's full response to it. Each turn runs one agent process.

**`turn-end`**: The event that closes every turn, with reason `completed`, `stopped` or `failed` (plus exit code and error text).

**`user` event**: Your message, saved as an event so history shows both sides.

**Watchdog**: A small process the runner starts with the first agent. If the server dies without stopping its agents, e.g. because it was force-killed, the watchdog stops their process trees and then ends itself.

**Working folder**: The folder an agent works in for a chat. Chosen per chat; never the urakle repo or app-data folder, or a folder inside them.
