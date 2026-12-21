# Glossary

Terms used in urakle's code and docs, alphabetical.

**Adapter**: The code that translates between urakle and one agent CLI: builds its command line and turns its output into agent events. Lives in `@urakle/adapters`.

**Agent**: An AI coding assistant that urakle drives, e.g. Claude Code, Codex, agy. urakle never calls a model directly; it runs the agent's CLI.

**Agent event**: One thing an agent did during a turn: text, a tool call, a tool result, an error. `AgentEventBody` is the version without chat info (what adapters produce); `ChatEvent` adds `chatId`, `seq` and `timestamp` (what is stored and sent to the browser).

**Agent kind**: A string id for an agent type, e.g. `claude`, `codex`, `agy`. Open set: adding an agent adds a kind.

**App-data folder**: Where urakle keeps its config and database, in the OS-standard location. Overridable with `URAKLE_HOME`.

**Auto-approve**: Running an agent with its "skip permissions" option, so it acts without asking. Current default; to be replaced by approval in the browser.

**Capabilities**: What an agent supports, declared by its adapter: resume, live tokens, skip-permissions.

**Chat**: A conversation in the sidebar. Has one profile, one working folder, and one agent session id once started.

**Detector**: Code that checks whether one agent CLI is installed (binary on `PATH`, version). Lives in `@urakle/detect`.

**Fixture**: Real output captured from an agent CLI and saved to disk, so adapters can be tested without calling the agent.

**Headless mode**: Running an agent CLI without its terminal UI, printing machine-readable JSON instead (e.g. `claude -p --output-format stream-json`).

**Parser**: A per-turn object from `adapter.createParser()` that turns output lines into agent events. One per turn, so concurrent chats never share state.

**Process group**: The agent process plus everything it started. Stop kills the whole group, not just the agent.

**Profile**: A choice in the agent picker: an agent kind plus optional binary path, env vars and extra args. Default profiles come from detection; extra ones (e.g. a second account) from `config.json`.

**Protocol**: The shared types and WebSocket messages between server and web app. Lives in `@urakle/protocol`.

**Registry**: The list of implementations a package knows about (detectors, adapters). Adding a case means registering one more implementation.

**Runner**: The generic package that starts a command, streams its output lines and kills it. Knows nothing about agents.

**Session id**: The agent's own id for a conversation, saved per chat and used to resume it on the next turn.

**Store**: Saves chats and their events. Interface in `@urakle/store`, first implementation on SQLite.

**Text delta**: A small piece of text streamed live while the agent writes. Shown in the browser, never stored; the full text is stored when it completes.

**Turn**: One message from you and the agent's full response to it. Each turn runs one agent process.

**`turn-end`**: The event that closes every turn, with reason `completed`, `stopped` or `failed` (plus exit code and error text).

**`user` event**: Your message, saved as an event so history shows both sides.

**Working folder**: The folder an agent works in for a chat. Chosen per chat; never the urakle repo or app-data folder.
