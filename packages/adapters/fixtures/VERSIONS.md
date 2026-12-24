# Fixture versions

Real CLI output, captured on 2026-12-21 on macOS and cleaned of personal data.

| Agent | CLI version |
| --- | --- |
| `claude` | 2.1.352 |
| `codex` | 0.179.0 |
| `agy` | 1.6.1 |

The files of `opencode` came later, see [OpenCode](#opencode).

## Commands

Each run used an empty non-git folder and ignored stdin (`/dev/null`). Only the `failed-command.jsonl` runs and the later Codex and agy runs (see below, not the later Claude runs) used a skip-permissions flag. `<id>` is the session id from the earlier turn. Every run listed with a file exited 0, except where the later runs say otherwise.

Prompts:
- `FIRST`: ``Run the shell command `echo hi`, then reply with one short sentence.``
- `RESUME`: `Which command did you run earlier in this conversation? Reply with one short sentence and run nothing.`
- `DASH`: `- reply with the single word ok`
- `FAIL`: ``Run exactly this shell command once: `sh -c 'echo oops >&2; exit 3'`. Run nothing else and do not retry it. Then reply with one short sentence.``

| File | Command |
| --- | --- |
| `claude/first-turn.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages FIRST` |
| `claude/resume-turn.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages --resume <id> RESUME` |
| `claude/dash-prompt.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages -- DASH` |
| `claude/failed-command.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions FAIL` |
| `codex/first-turn.jsonl` | `codex exec --json --skip-git-repo-check FIRST` |
| `codex/resume-turn.jsonl` | `codex exec resume --json --skip-git-repo-check <id> RESUME` |
| `codex/dash-prompt.jsonl` | `codex exec --json --skip-git-repo-check -- DASH` |
| `codex/dash-prompt-resume.jsonl` | `codex exec resume --json --skip-git-repo-check <id> -- DASH` (follows `dash-prompt.jsonl`) |
| `codex/failed-command.jsonl` | `codex exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox FAIL` |
| `agy/first-turn.jsonl` | `agy -p FIRST --output-format stream-json` |
| `agy/resume-turn.jsonl` | `agy -p RESUME --output-format stream-json --conversation <id>` |
| `agy/dash-prompt.jsonl` | `agy -p DASH --output-format stream-json` |
| `agy/failed-command.jsonl` | `agy -p FAIL --output-format stream-json --dangerously-skip-permissions` |

### Later Claude runs

All used `claude -p --output-format stream-json --verbose --include-partial-messages` plus the options below.

| File | Extra options | What it shows |
| --- | --- | --- |
| `claude/failed-turn.jsonl` | `CLAUDE_CONFIG_DIR` set to an empty folder | a turn without being signed in; exit 1 |
| `claude/unknown-session.jsonl` | `--resume <unknown id>` | a session that does not exist; exit 1 |
| `claude/sub-agent.jsonl` | | a sub-agent that runs `echo sub` |
| `claude/retry.jsonl` | `-- DASH`; `ANTHROPIC_BASE_URL` set to a small local server, dummy API key, empty `CLAUDE_CONFIG_DIR` | two answers with HTTP 529, then a reply; the reply comes from the local server, not from a model |
| `claude/no-network.jsonl` | the same, with a closed port | retries without a response; killed after 40 s |

An unknown model (`--model no-such-model`) was also tried: the same shape as `failed-turn.jsonl` with another message; exit 1.

### Later Codex runs

All used `codex exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox` plus the options below, with a prompt asking for the action.

| File | Extra options | What it shows |
| --- | --- | --- |
| `codex/failed-turn.jsonl` | `-m no-such-model` | a turn the provider refuses; exit 1 |
| `codex/file-change.jsonl` | | one patch that updates, deletes and adds a file |
| `codex/mcp-tools.jsonl` | `-c mcp_servers.sample.…` (a small local test server) | an MCP call that works and one that returns `isError` |
| `codex/mcp-error.jsonl` | `-c mcp_servers.sample.…` | an MCP call answered with a JSON-RPC error |
| `codex/several-tools.jsonl` | | a web search and two commands |
| `codex/sub-agent.jsonl` | `--subagents` | a sub-agent that runs `echo sub` |
| `codex/no-network.jsonl` | proxy variables set to a closed port | endless retries; killed after 100 s |

### Later agy runs

All used `agy --output-format stream-json --dangerously-skip-permissions -p <prompt>` plus the options below. `background-command`, `stopped-text` and `failed-text` had `--effort low`. The first four had `--disable-slash-commands`, which the adapter does not use.

| File | Extra options | What it shows |
| --- | --- | --- |
| `agy/several-tools.jsonl` | | writes and edits a file, reads a missing one, runs two commands (one kills its own shell) and starts a sub-agent that runs `echo sub` |
| `agy/failed-turn.jsonl` | proxy variables set to a closed port | a turn that fails after it started; exit 3 |
| `agy/unknown-model.jsonl` | `--model no-such-model` | a turn refused before it starts; exit 1 |
| `agy/stopped-turn.jsonl` | | `SIGTERM` to the process group while a command runs; exit 1 |
| `agy/slash-command.jsonl` | | `/help`, which agy answers itself |
| `agy/refused-command.jsonl` | | `/clear`, which works only in agy's terminal UI; exit 2 |
| `agy/background-command.jsonl` | | `sleep 8; echo oops; exit 3` started in the background; agy waits for it, then replies again |
| `agy/stopped-text.jsonl` | | `SIGTERM` to the process group in the middle of a text; exit 1 |
| `agy/failed-text.jsonl` | a local proxy that closed in the middle of a text | a turn that loses the network; agy retried for over two minutes, then exit 3 |
| `agy/skill.jsonl` | | `/plum-check hello`, a skill in the working folder that asks for the reply `QUARTZ-58` plus the text after the name |
| `agy/unknown-session.jsonl` | `--conversation <unknown id>` | a session that does not exist; exit 1 |

### Commands the Codex adapter builds

The captures above keep the option order they were made with. The adapter uses the following, with the prompt on stdin:

- first turn: `codex exec <extraArgs> --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -`
- follow-up: `codex exec <extraArgs> --json resume --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox <id> -`

On the follow-up form, checked by leaving flags out: `--json` before `resume` gives JSON output; without both other flags it exits 1 with `Not inside a trusted directory and --skip-git-repo-check was not specified.`; and a session started read-only was recorded by Codex as `never` / `danger-full-access` only when the skip-approvals flag was given.

### Commands the agy adapter builds

- first turn: `agy --output-format stream-json --dangerously-skip-permissions <extraArgs>`, with the prompt on stdin
- follow-up: the same with `--conversation <id>` before the extra args

`-p` does not use agy's shared server: `--server` with it exits 1 with `--server is only supported for interactive local sessions`.

### Slash commands and skills in agy

- **Answered by agy** (`/help`): a `command_result` event with the command's name and data, then a `result` with `status: "SUCCESS"` and the answer as text in `response`. No model runs; exit 0.
- **Refused** (`/clear`, also with text after it): only a `result` with `status: "ERROR"` and the reason in `error`, repeated on stderr; exit 2.
- Both have no `init` and an empty `conversation_id`, also with `--conversation <id>`, where the output was byte for byte the same. So the parser sends no session id and the chat keeps the one it had. In the browser smoke run a turn after both still knew the turn before them.
- **Skills** (`/<name> text`): agy expands a skill found in `.agents/skills/<name>/SKILL.md` of the working folder and runs a normal turn.
- `/nosuchcommand hi` and `/usr/bin/env what is this file?` are not refused as commands. Checked with an unknown model, so that no turn started; what the agent then makes of them was not tried.
- If agy answers a command with an empty `response`, the adapter shows the data from `command_result`, or nothing if that is empty too (`null`, `""`, `{}`, `[]` or missing). This was not captured.

## OpenCode

Captured on 2026-12-24 on macOS with `opencode` 2.5.1, through the adapter and the runner. Each run used a throwaway non-git folder and the prompt on stdin. All used `opencode run --format json --auto --standalone --model <provider/model>` plus the options below. Every run exited 0 with an empty stderr, except where the table says otherwise.

| File | Extra options | What it shows |
| --- | --- | --- |
| `opencode/first-turn.jsonl` | | `FIRST` |
| `opencode/resume-turn.jsonl` | `--session <id>`, `#high` on the model | `RESUME`, after `first-turn.jsonl` |
| `opencode/dash-prompt.jsonl` | | `DASH` |
| `opencode/failed-command.jsonl` | | `FAIL` |
| `opencode/several-tools.jsonl` | | writes and edits a file, reads a missing one and runs two commands; the second kills its own shell |
| `opencode/image.jsonl` | `--file <path>`, with a comma and a space in the path | names the shape in a pasted image |
| `opencode/opened-image.jsonl` | | opens `sample.png` with its `read` tool |
| `opencode/sub-agent.jsonl` | | a sub-agent that runs `echo sub` |
| `opencode/background-command.jsonl` | | `sleep 5; echo oops; exit 3` started in the background; OpenCode waits for it, then replies again |
| `opencode/unknown-model.jsonl` | another `--model` | a model that does not exist; exit 1 |
| `opencode/unknown-session.jsonl` | `--session <unknown id>` | a session that does not exist |
| `opencode/stopped-turn.jsonl` | | stopped by the runner while `echo start; sleep 60; echo end` runs; exit 143 |
| `opencode/skill.jsonl` | | `/probe-skill hello`, a skill in `.opencode/skills/` of the working folder that asks for the reply `QUARTZ-58` plus the text after the name |

- Every line has a `type` and the `sessionID`. The id is empty on an error that comes before there is a session, such as `You must provide a message` for an empty stdin.
- A text or a tool call is printed once it is finished; there are no live pieces and no line when a tool starts. The command that ran during Stop is not in the output.
- A tool call and its result are one `tool_use` line. A failed tool has `state.status: "error"` and `state.error`. A failed command is `completed`; its exit code or signal is in `state.metadata.metadata` (`exit`, `signal`) and as text in `state.metadata.content`. `state.output` of a failed command that printed nothing is `(no output)`; with exit code 0 it is `(no output, exit code 0)`, according to the source code.
- An opened image is a `file` entry with a `data:` address in `state.metadata.content`.
- A sub-agent always runs in the background. Its tool calls are not printed, and neither is the result of a background command. OpenCode prints `background_wait` with the open jobs, waits, and the agent writes another text.
- An unknown session id gives no error: OpenCode starts an empty session under that id.
- The turn with `#high` had `"variant": "high"` in the session that OpenCode stored.
- Stop ended the command, which was in a process group of its own, and OpenCode's private server. No process was left.
- A prompt of 898,919 bytes arrived whole: the agent named the code words from its first and last line. No output was kept.
- A skill with `disable-model-invocation: true` is not announced to the agent. Called as `/quiet-skill hello`, the agent searched the working folder, found the file and followed it. No output was kept.
- `-m <model>` and `-m=<model>` are accepted, `-m<model>` is not.
- Replaced or shortened: ids (numbered placeholders), times (from 2026-01-01, with the gaps kept), costs, process ids, paths, the name of a provider and the notice to the model about background commands.

### Models and skills of OpenCode

`models/opencode.json` and `skills/opencode.json` are extracts of what `/api/model` and `/api/skill` answered, with only the fields the adapter uses and, for skills, the path and a sample of the text. One model and the skills outside the probe are replaced by examples.

- `opencode serve --stdio --port 0` prints `{"url":"http://127.0.0.1:<port>"}` as its first line and needs the password from `OPENCODE_PASSWORD` (Basic auth, user `opencode`). It exits 0 once stdin closes. No prompt is sent.
- Right after the start, `/api/plugin` answered with an empty list. About 0.2 seconds later it was filled. OpenCode's own commands wait for that before they read a list, so the adapter does too.
- One check took about 0.6 seconds.

## Prompts on stdin

The adapters send every prompt over stdin and then close it. Checked on 2026-12-23 on macOS with `claude` 2.1.356, `codex` 0.179.0 and `agy` 1.6.2, through the adapters and the runner but without the skip-permissions flags. No output was kept as a fixture, because no new event types appeared.

- A first turn, a follow-up and a prompt of 890,117 bytes worked with all three, except that agy cut the long one (see below). The first prompts started with `--version`, `--help` and, for Codex, `/compact`; all were taken as text.
- `/<name> text` ran a skill of the working folder in Claude Code and agy.
- An unknown session gave the same error as before in all three. Codex with `-` prints no "Reading additional input from stdin" line.
- agy reads plain text from stdin when `-p` is missing. `-p ""` exits 1 with `Error: empty prompt`. `/help` and `/clear` then behave as with `-p`. With `--input-format stream-json` agy refuses `/help`, so the adapter does not use it.
- agy keeps 192,000 bytes of a prompt, including about 420 bytes that it adds, puts `<truncated N bytes>` after them and reports success.

## Images

Checked on 2026-12-23 on macOS with `claude` 2.1.357 (`--model haiku`), `codex` 0.179.0 and `agy` 1.6.3, with the skip-permissions flags. Each agent got a first turn and a follow-up, each with a generated picture of a colored shape, and named both correctly. Every run exited 0 with an empty stderr.

| File | Command, with the prompt on stdin |
| --- | --- |
| `claude/image.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions --input-format stream-json`; `/shape-check now`, a skill of the working folder |
| `codex/image.jsonl` | `codex exec --json --image <path> --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -` |
| `agy/image.jsonl` | `agy --output-format stream-json --dangerously-skip-permissions`, with the path of the image at the end of the prompt |

- Claude Code takes one JSON line, `{"type":"user","message":{"role":"user","content":[…]}}`, with base64 `image` blocks and a `text` block, and ends once stdin is closed. `--resume <id>` works with it.
- Claude Code runs a skill at the start of the text itself only if the `text` block comes last. With the text first, the model got `/shape-check now` as text and called the `Skill` tool. So the adapter puts the images first.
- Codex takes `--image` after `resume` too. The option takes several values and splits them at commas, so the adapter always puts a flag after it and refuses a path with a comma.
- agy's JSON input accepts [only text blocks](https://antigravity.google/docs/cli/headless.md). It opened an image outside the working folder with `read_file`, whose result has no `output`.

### Images from agents

Checked on 2026-12-23 on macOS with the same versions. The runs worked in a folder with a small `sample.png`; `sample` is a local MCP server whose tool `sample_image` returns a text and a small PNG. Every run exited 0 with an empty stderr. In the fixtures, the skill text that Codex read, agy's tool list and Claude's account details are shortened, and agy's streamed text is split anew.

| File | Command, with the prompt on stdin |
| --- | --- |
| `codex/generated-image.jsonl` | `codex exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -`; make one simple picture |
| `codex/tool-images.jsonl` | the same with `-c mcp_servers.sample.command=… -c mcp_servers.sample.args=…`; look at `sample.png` and call `sample_image` |
| `agy/generated-image.jsonl` | `agy --output-format stream-json --dangerously-skip-permissions`; make one simple picture |
| `agy/opened-image.jsonl` | the same; look at `sample.png` |
| `claude/tool-images.jsonl` | `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions --model haiku --strict-mcp-config --mcp-config …`; write `drawing.svg`, look at `sample.png` and call `sample_image` |

- Codex reports a generated image only as an item `{"type":"tool_call","tool":"image_generation"}`, without a path or data, and the reply did not name the file. The file was in `$CODEX_HOME/generated_images/<thread id>/`. So the parser reports that folder.
- Codex reports its own image viewer the same way (`view_image`), without the path. The result of an MCP tool has the image as `{"type":"image","data":…,"mimeType":…}`.
- agy generated the image in a sub-agent, opened the file with `read_file` and embedded its full path in the reply (`![…](/…/.gemini/antigravity-cli/brain/<conversation id>/….jpg)`).
- agy's `read_file` step has the path of an opened image in `tool_info.parameters.Path`, but no image. agy has no option for an MCP server of a single run, so images from its MCP tools were not captured.
- Claude Code puts opened images and those of MCP tools into the tool result as `{"type":"image","source":{"type":"base64","data":…}}`. For an MCP tool it adds a text block with the path of its own copy.

## Prompts that start with `-`

These were passed as arguments, which the adapters no longer do.

| Agent | Plain | After `--` |
| --- | --- | --- |
| `claude` | exit 1, empty stdout, stderr `error: unknown option '- reply with the single word ok'` | works |
| `codex exec` | exit 2, empty stdout, stderr `error: unexpected argument '- ' found` plus a tip and usage text | works |
| `codex exec resume` | not tried | works |
| `agy` | works, because the prompt is the value of `-p`; not for a prompt that is one of its options (see below) | not tried |

agy refuses a prompt that is one of its own options (`--version`, `-c`, `--model=foo bar`): exit 2, empty stdout, stderr ``Error: -p took "--version" as its prompt, …``, also as `-p=--version`. `--help` and `-h` print the help and exit 0. With a space in front all of these are taken as the prompt. Checked with an unknown conversation id, so that no turn started.

A Codex prompt of exactly `-` means "read stdin", also after `--`: with stdin ignored, `exec` and `exec resume` exit 1 with `No prompt provided via stdin.` The prompt ` -` (with a space) works on both. A prompt that is a subcommand name (`help`) works after `--`.

## Failed commands

The command printed `oops` to stderr and exited with 3. In all three CLIs the turn still counted as successful and the CLI itself exited 0.

| Agent | Where the failure shows | Exit code 3 | stderr text | End of turn |
| --- | --- | --- | --- | --- |
| `claude` | `tool_result` with `is_error: true` | only as text: `content` is `Exit code 3\noops` | in the same `content` | `result` with `subtype: "success"`, `is_error: false` |
| `codex` | `item.completed` `command_execution` with `status: "failed"` | `exit_code: 3` | `aggregated_output` is `oops\n` | `turn.completed` |
| `agy` | only in the text of `tool_info.output`; the step `state` is `DONE`, as on success | only as text: `Command exited with code 3.` | in the same `output`, after `Command output:` | `result` with `status: "SUCCESS"` |

Claude's top-level `tool_use_result` is a string here (`Error: Exit code 3\noops`), but an object with `stdout` and `stderr` in `first-turn.jsonl`.

## With the skip-permissions flag

Compared with `first-turn.jsonl`, which ran a different command, so only the first item for each CLI is clearly about permissions. No new event types appeared.

- `claude`: `permissionMode` on `init` is `bypassPermissions` instead of `default`, and `reason_type` in `tool_result_meta` is `mode` instead of `subcommandResults`.
- `codex`: the approval warning on stderr is gone; the "Reading additional input from stdin" line is still there. The shell wrapper was `/bin/zsh -c "…"` instead of `/bin/zsh -lc '…'`.
- `agy`: `permission_mode` on `init` is `always-proceed` instead of `request-review`.

## Observations

### claude
- `session_id` is on every event, first on `system`/`init`. A resumed turn keeps the same id and sends `init` again.
- Text arrives twice before the end: as `stream_event` `text_delta` pieces, then whole in an `assistant` event. The final `result` event repeats it in `result`.
- The `assistant` event arrives before the `content_block_stop` of its block.
- Tool calls: `tool_use` with an `id` in `assistant`. Results: a `user` event with a `tool_result` that has the same id in `tool_use_id`, `content` and `is_error`.
- stderr was empty on success.
- Before each retry of a failed request: a `system` event with `subtype: "api_retry"`, `attempt`, `max_retries`, `retry_delay_ms`, `error_status` (`null` without a response) and `error` (a category, `unknown` without a response). `max_retries` is not reliable, so the adapter does not show it: with repeated HTTP 529 answers Claude gave up after retry 2, while `max_retries` was 10.
- Not signed in, or an unknown model: an `assistant` event with `error` and the reason as text, then a `result` with `is_error: true`, `subtype: "success"` and the same reason. stderr is empty when not signed in. `init` comes first, and that session id can be resumed (checked after the unknown model).
- Resuming an unknown id: only a `result` with `subtype: "error_during_execution"` and the reason in `errors`, repeated on stderr. There is no `init`.
- A sub-agent: the `Agent` tool call, then the sub-agent's `assistant` and `user` events with `parent_tool_use_id` set, then the result of the `Agent` call. That result is the sub-agent's report inside extra text from Claude Code (a notice, ids, usage). `system` events with `subtype` `task_…` report its progress.

### codex
- The session id is `thread_id`, only on `thread.started`. A resumed turn sends it again with the same id.
- Text arrives whole in `item.completed` `agent_message`. There are no live pieces. One turn can have several messages (`phase` is `commentary` or `final_answer`).
- A command is a `command_execution` item with the same `id` on `item.started` and `item.completed`; the output is `aggregated_output`, the result is `exit_code` and `status`.
- The command was wrapped in a second item, `tool_call` with `tool: "exec"`, which has its own id and no input or output.
- Item ids start again at `item_0` every turn, so they are unique within a turn, not within a chat.
- The command text includes a shell wrapper, which can differ per machine and differed between runs (`/bin/zsh -lc '…'` and `/bin/zsh -c "…"`).
- In every captured turn, `tool_call` had `tool: "exec"` and no input or output. The adapter skips these items.
- Known limit: a patch that Codex rejects before applying it (e.g. the file does not exist) shows up only as such a `tool_call`, with the reason only on stderr, so urakle does not show it to the user.
- `web_search` has an empty `query` on `item.started`; the real one, in `query` and `action`, comes with `item.completed`.
- `mcp_tool_call` has `status: "failed"` for both kinds of failure: the text is in `result.content` when the tool returned `isError`, in `error.message` for a JSON-RPC error.
- A sub-agent shows only as `collab_tool_call` items (`spawn_agent`, `wait`) and `sub_agent_activity`. The command it ran is not in the output.
- A failed turn sends a top-level `error`, then `turn.failed` with the same message. Retries also use the top-level `error` (`Reconnecting... 2/5 (…)`), so that event alone does not mean the turn failed.
- An item of type `error` with `severity: "warning"` does not end the turn.
- `exec resume` accepts fewer options than `exec` (e.g. no `--add-dir`), but options placed between `exec` and `resume` are accepted, and `-m` and `--json` there take effect. A multi-value option such as `-i x.png` right before `resume` swallows it, so a flag must stand between them.
- Resuming an unknown id prints nothing on stdout, exits 1 and explains it on stderr, after the line `Reading additional input from stdin. Close stdin to start the turn.`: `Error: thread/resume: thread/resume failed: no rollout found for thread id <id> (code -32600)`.
- stderr is not empty on success: a "Reading additional input from stdin" line and, without the skip-permissions flag, a warning that approval requests are rejected in `exec`.

### agy
- Events are named by `event`, not `type`. The session id is `conversation_id`: at the top level of `init`, inside `step_update` and `result` on the others. A resumed turn keeps the same id.
- Text arrives as `text_delta` pieces on `agent_response` steps, including a last piece on the `DONE` event. The whole text appears only in `result.response`.
- An `agent_response` step can be `DONE` with no text at all.
- Tool calls have no id. The `ACTIVE` and `DONE` events of one call share a `step_index`, which keeps counting up across resumed turns.
- Command output is text that starts with `Command exited with code <n>.`, for a background command after a line such as `Duration: 8s`, and can contain `\r\n`. There is no separate exit code or error field, also when the command fails.
- After that line comes an empty line, then `Command output:` or `No output from the command.` The adapter marks a `run_command` as failed only if its output starts with exactly this and the code is not 0. The same words later in the output, or without the rest, do not count. If agy drops this text, failed commands show as successful, with their output.
- A background command stays `ACTIVE` until it ends, and its result comes before the text that says it was started. agy then writes a second text about the result before it exits. stderr says `root agent idle; waiting for 1 background task(s) to finish`.
- Other tools fail with `state: "ERROR"` and `tool_info.error.message`, without `output`.
- `write_file` and `edit_file` report only the path, not the content or the change.
- A sub-agent shows only as a `subagent` step with `subagent_info` instead of `tool_info`. It is `DONE` once the sub-agent has started; what it does and answers is not in the output.
- An `error_message` step has no text and does not mean the turn failed: it appears in a successful turn too.
- When the network is lost in the middle of a text, that step ends with `state: "ERROR"` and without its whole text, `result.response` is empty, and each retry is only an `error_message` step.
- A turn with several texts has them all, joined, in `result.response`. On a resumed turn it holds only that turn's text.
- A failed turn ends with a `result` with `status: "ERROR"`, `error` and `finished_reason: "error"`, and repeats the error on stderr. If it never started, `conversation_id` is empty and there is no `init`.
- On `SIGTERM` agy stops the running command, which is in a process group of its own, and ends with `error: "interrupted"` and `finished_reason: "interrupted"`.
- Resuming an unknown id exits 1 with only a `result` with `status: "ERROR"` and `error: "conversation \"<id>\" not found"`, repeated on stderr.
- A resumed turn included a `system_message` step without text. Its `result` `usage`, `num_turns` and `duration_seconds` cover the whole conversation, not just the turn.
- stderr was empty on success.

## What was cleaned

Events, their order and their fields are unchanged; only values were replaced.

- Session, message, request, tool-call and event ids: numbered placeholders, the same id everywhere it appears, also across files of one agent.
- Working folder and socket path: `/home/user/project` and `/tmp/example.sock`.
- Codex web search results: only the first two were kept.
- agy's list of available models in `unknown-model.jsonl`: one sample entry.
- Claude timestamps: moved to start at 2026-01-01 (2026-01-02 in `failed-command.jsonl`, later days in the later runs), with the gaps between them kept.
- Claude costs, rate-limit use and reset times, overage details and credential expiry: fixed placeholder values.
- Claude's `mcp_servers` in `failed-command.jsonl` and `sub-agent.jsonl`: one entry, with its `name` and `source` replaced. It was empty in the other files.
- Shortened to a neutral sample: `tools` (Claude and agy), and Claude's `slash_commands`, `terminal_slash_commands`, `agents`, `skills`, `plugins` and `capabilities`.

## Not captured

For every agent: denied tool calls and thinking text. For Claude also: failures of tools other than a shell command, edits to files, several tool calls in one turn, and a resumed turn with a skip-permissions flag. For agy also: a resumed turn with a skip-permissions flag. The browser smoke run did use that last command, but no fixture was saved from it. For OpenCode also: a retry, a turn that fails after it started, a text cut off by Stop, custom commands and images from MCP tools.

## Account limits

The files under `limits/` contain extracts from account responses captured with the versions above. Percentages and dates are examples. Unrelated fields are omitted. Each check ran in an empty temporary folder without a user message.

- Claude Code received a stream-json `control_request` with subtype `get_usage` and `skip_behaviors: true`. The session reported zero API time and cost and an empty model usage map. The control response uses percentages and ISO reset times. The live `rate_limit_event` uses fractions and Unix seconds.
- Codex received `initialize`, then `initialized` and `account/rateLimits/read` on app-server stdio. No thread or turn was started. Durations are in minutes and resets are Unix seconds.
- `agy usage --json` reported zero turns and zero tokens. The structured buckets give fractions remaining. A full bucket can omit its reset time.

## Models and effort levels

The files under `models/` are extracts from the same CLI versions on 2026-12-22. Checks ran in temporary folders without a user prompt. Only sample model entries and the fields used for discovery are retained.

- Claude Code received a stream-json `initialize` control request in safe mode with session persistence disabled. The response includes model aliases, resolved names and supported effort levels.
- Codex received `initialize`, `initialized` and `model/list` with empty parameters on app-server stdio. No thread or turn was started.
- `agy models` produced tab-separated IDs and labels. Its help lists no JSON option. The separate read-only `/model` report showed zero turns and tokens but covered only the active model.

## Skills

The files under `skills/` are extracts from the same Claude and Codex versions and agy 1.6.2, captured on 2026-12-22. Each check ran without a user prompt in a throwaway folder that held one project skill `probe-skill` (in `.claude/skills/`, `.agents/skills/`), a Codex skill `probe-codex` (in `.codex/skills/`) and a Claude custom command `probe-command` (in `.claude/commands/`). Global skills were the ones already installed. Names, descriptions and paths outside the probes are replaced by examples, and most entries are left out.

- Claude Code received the same `initialize` control request as for models, in the working folder. In safe mode (`--safe-mode`) it lists only built-in commands, so the skills check leaves that flag out and keeps the others (no session persistence, no MCP servers, hooks off). Project, user, synced and plugin skills come back as commands without `builtin`, each with a `source`. A custom command has the same shape as a skill: Claude Code treats both as skills and runs both with `/<name>`. Built-in commands (`builtin: true`) mix commands like `/compact` with bundled skills like `/simplify` and are left out. The `reload_plugins` control request returns the same list. The `init` line's `skills` field comes only with a user message, so it is not used.
- Codex received `initialize`, `initialized` and `skills/list` with `cwds: [<working folder>]` on app-server stdio, started in a temporary folder. No thread or turn was started. Each skill has a `scope` (`repo`, `user`, `system`) and `enabled`. `codex exec` runs a skill named in the prompt as `$<name>`: the reply to `Use $probe-skill hello` was `QUARTZ-58 hello`, after the agent read the skill file.
- `agy --output-format stream-json -p /skills` in the working folder answered with a `command_result` listing bundled (`builtin: true`), user and project skills, then a `result` with zero turns and tokens and an empty `conversation_id`. Exit 0.

## Login

Captured on 2026-12-23 on macOS with `claude` 2.1.357, `codex` 0.179.0 and `agy` 1.6.3. The signed-out runs used an empty config folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) or, for agy, an empty `HOME`. Paths, account data and the Codex request id were replaced.

| File | Command | Exit code |
| --- | --- | --- |
| `login/claude-signed-in.txt` | `claude auth status` | 0 |
| `login/claude-signed-out.txt` | `claude auth status` | 1 |
| `login/codex-signed-in.json`, `login/codex-signed-out.json` | `account/read` with `refreshToken: false` over `codex app-server` | |
| `login/agy-signed-out.txt` (standard error) | `agy login --status` | 1 |
