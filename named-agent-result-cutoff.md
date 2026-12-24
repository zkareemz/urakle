# Why a named agent's answer arrives cut off

Investigated on 2026-12-24 and fixed the same day. The sections after the update describe commit `f00e390`, before the fix.

## Update: measured and fixed
The limits were measured with the real CLIs against a local stand-in model, and for agy also with one signed-in turn. They count bytes, not characters.

| CLI | Shell output its model sees whole | Beyond that | What urakle gets |
| --- | --- | --- | --- |
| Claude Code 2.1.357 | 30,000 bytes | first 2,000 characters and a file path | the same |
| Codex 0.180.0 (`gpt-5.5`, `gpt-6.3-astra`) | 40,000 bytes | start and end, no file | **the whole output, so the loss was silent** |
| OpenCode 2.5.1 | 51,200 bytes and 2,000 lines | start and end, and a file path | the same |
| agy 1.6.3 | 10,240 bytes, including its own heading and `\r\n` line ends | start and end, and a file path | the same |

- This replaces the table in [place 4](#4-the-main-agents-shell-tool). With agy, even one result of 20,000 characters lost its middle.
- A prompt of 119,000 bytes arrived whole in all four. All four read files of 60,000 bytes outside the working folder whole, except one that was a single line, which only Claude Code did.
- Fixed with options C, F and G: no fixed limit any more, each adapter declares `maxShellOutputBytes`, `wait` fits all its results into that, a cut result names a file with the whole text, and errors are in the heading.
- Checked after the fix with each real CLI as main agent and the stand-in model: two results of 60,000 characters in one `wait` arrived exactly as printed, the CLI opened the named file, and nothing was sent twice.
- F as described below was not enough: `fitAnswers()` cut the errors again when several long results were sent together.
- Still open: [place 2](#2-only-the-last-text-counts), and the first and last of the [open points](#open-points).

## The answer
urakle cuts it on purpose. A task's result longer than 20,000 characters is cut to 20,000 and gets the notice "The result was cut here…". It is not the stream, the model's output limit, the task helper or the shell tool.

- `apps/server/src/task-result.ts:8` sets `maxResultLength = 20_000`.
- `shortened()` (`task-result.ts:79-82`) does the cut. `result()` calls it at line 38.

It applies to every named agent and every agent CLI. It counts JavaScript string units (about one per character), not bytes or tokens, and cuts wherever that count falls.

## What happened
On urakle 0.5.10 the main agent (Claude Code) gave one research task to three named agents. It asked for less than about 17,000 characters and said that a report is cut after 20,000.

| Named agent | `wait` output | Answer inside it | Cut |
| --- | --- | --- | --- |
| `#researcher-agy` | 20,211 | over 20,000 | yes |
| `#researcher-codex` | 20,215 | over 20,000 | yes |
| `#researcher-claude` | 18,167 | about 18,040 | no |

All three wrote more than they were asked to. A follow-up with `--continue` returned the missing parts.

## Evidence
I ran the real task code and the real task helper with made-up answers of 25,000 characters:

- The output for `researcher-agy` was **20,211** characters and for `researcher-codex` **20,215**, exactly as observed. They differ by 4 because the longer name appears twice in the heading.
- An answer of 20,000 characters is not cut. One of 20,001 is.
- The notice exists only in `task-result.ts:9` and is added only when the text is longer than 20,000. So urakle had received more than that.

## What was ruled out

| Suspect | Why not |
| --- | --- |
| The agent's stream or urakle's parser | More than 20,000 characters arrived. The parsers have no length limit. A single output line over 32 million characters is dropped with a visible error (`packages/runner/src/run.ts:15`, `apps/server/src/turn.ts:106`). |
| The model's output limit | It would end the text without urakle's notice. Both cuts fall exactly at urakle's count. |
| The task helper or its HTTP requests | Only the request has a limit, 1 MiB (`task-requests.ts:11`). The helper read and printed 58,555 characters intact in the test run. |
| The main agent's shell tool | Claude Code shows up to [30,000 characters by default](https://code.claude.com/docs/en/tools-reference). Both cut outputs were shorter and ended with urakle's notice. |
| Named agents ending early | The notice depends only on length, and the agents could give the rest afterwards. |
| The limit for several results together | `wait` does not use it (`tasks.ts:254`), and its notice reads differently. |

## Why 20,000
**Not documented.** It arrived with named agents in 0.4.0 (commit `b5a9096`). The plan of that time, removed in `798df2d`, says "cut to 20,000 characters with a notice" and gives no reason. [`known-limits.md`](known-limits.md) line 76 records the limit. No test checks it.

The second limit, 120,000 bytes, started as the longest prompt that could be passed as a command argument (24,000 on Windows). Commit `5465c2c` moved prompts to stdin and made it 120,000 on every system.

## What is kept and what is lost
- **Kept:** the full text is stored in the sub-chat (`turn.ts:182`, `:209`), where you can read it until the main chat is deleted.
- **Lost to the main agent:** everything after 20,000 characters. The server keeps only the cut result for the task. Once the main agent has seen that, the result counts as collected (`tasks.ts:121`) and is not sent again.
- **No supported way to get the rest.** The task helper has only `list`, `run` and `wait`, and `wait` returns the same cut text. The notice speaks only to the user. An agent could dig in the database or call the local server, which has no access control, but urakle offers neither.
- The only way is to ask again with `--continue`. That costs a model turn, the agent rewrites from memory, so it may not match the first text, and the new result has the same limit.

## Other places where text can be shortened or lost

### 1. An error after a long text disappears
The errors are added after the text and then the whole is cut (`task-result.ts:37-38`). With a text over 20,000 characters, a failed task keeps the heading "failed" but **loses the reason**. Reproduced with made-up input. This is a bug.

### 2. Only the last text counts
The result is the last text of the turn (`task-result.ts:37`), not everything the agent wrote. [`GLOSSARY.md`](GLOSSARY.md) says so, and named agents are told that only their last message is received. But "text" is smaller than "message". With made-up input:

| Input | Result |
| --- | --- |
| Claude Code: one message with two text blocks | the second block only |
| Any CLI: report, then a tool call or another message, then "Done." | "Done." |
| agy: final `response` longer than what was streamed (`agy-parser.ts:102-104`) | only the extra ending |
| Claude Code: a message marked with an error, such as `max_output_tokens`, then another text | the marked text is treated as an error and dropped from the result |

Whether real CLIs produce the last two is not established. None of this caused the observed cuts.

### 3. Several results sent together
When urakle hands results to the main agent in a message or an automatic turn, all of them must fit in 120,000 **bytes** (`main-prompt.ts:42`, `:60`, `:76`). `fitAnswers()` (`task-result.ts:43-59`) shares the room. With 8 long results, each gets about:

| Text | Characters each |
| --- | --- |
| English | 15,000 |
| 2 bytes per character, such as é | 7,500 |
| 3 bytes per character, such as Chinese | 5,000 |

The notice then says to use `wait <taskId>`, which gives the 20,000-character version. That works only during a main turn and before a restart. The result counts as collected once that turn completes (`tasks.ts:298`). A result that does not fit at all waits for a later turn.

### 4. The main agent's shell tool
One `wait` for several tasks joins the results **with no combined limit** (`tasks.ts:254`). Three made-up results gave 58,555 characters, far over Claude Code's 30,000.

urakle counts a result as collected only if a tool result contains all of it. So where the CLI reports the shortened output, the result is sent again. Where it reports the full output but shows the model less, **the loss is silent**.

| Main agent | What its model sees of a long output | What urakle gets |
| --- | --- | --- |
| Claude Code | Up to 30,000 characters; beyond that a file path and a 2,000-character preview ([docs](https://code.claude.com/docs/en/tools-reference), [variables](https://code.claude.com/docs/en/env-vars)) | Probably the same, so it is sent again. Not checked. |
| Codex 0.180.0 | About 10,000 tokens (roughly 40,000 bytes) for the listed models checked, keeping start and end ([models](https://raw.githubusercontent.com/openai/codex/rust-v0.180.0/codex-rs/models-manager/models.json)); 10,000 bytes for unknown models ([source](https://raw.githubusercontent.com/openai/codex/rust-v0.180.0/codex-rs/models-manager/src/model_info.rs)). `tool_output_token_limit` changes it. | The untruncated output, as far as the [source](https://raw.githubusercontent.com/openai/codex/rust-v0.180.0/codex-rs/core/src/tools/events.rs) read shows. **Likely silent loss.** |
| OpenCode 2.5.1 | 51,200 bytes or 2,000 lines by default, keeping start and end, with the whole output in a file (read from the installed program) | Probably the shortened text. Not tried. |
| agy 1.6.3 | Not established. Reports for other versions give [8,192 bytes](https://github.com/google-antigravity/antigravity-cli/issues/1212) for commands and [10,240 bytes](https://github.com/google-antigravity/antigravity-cli/issues/2284) for MCP tools, with the rest in a file. | Not established. |

The first row was also seen in practice: in the same chat, shell outputs of 34.8 KB and more reached Claude Code only as a file path and a 2 KB preview, while the results of about 20,000 characters arrived whole.

So with Codex, two long English results in one `wait` can lose their middle, and so can one long result in another script. With agy, even one 20,000-character result may not arrive whole. This comes from documentation, source and reports, not from runs.

### 5. Smaller cases
- After a restart, results that were not collected are not sent (`tasks.ts:330`, [`known-limits.md`](known-limits.md)). The text stays in the sub-chat.
- After Stop or a failed turn, results are not lost. They go with your next message.

## Options

| Option | Effort | Gain | Risks and limits |
| --- | --- | --- | --- |
| A. Raise the limit | Very small | Fewer cuts | Only moves the cliff. Above about 29,000 Claude Code cuts it instead, and the other CLIs may cut sooner. Makes places 3 and 4 worse. |
| B. Read a result in parts, such as `wait <id> --part 2` | Medium | Verbatim text of any length, no new model turn | New helper command, agent note and command check (`task-command.ts`), new rule for "collected". The part size must fit each CLI. |
| C. Save the full result as a file and name it in the notice | Small to medium | Verbatim text of any length, no new model turn, the CLI's file reader pages through it | Files must be deleted with their chat. They would be in the app-data folder, as pasted images are, next to the database. OpenCode `deny` rules could block reading there. |
| D. Tell named agents the limit in their prompt | Very small | Shorter answers, sometimes | Not reliable: here all three exceeded the requested size. |
| E. A better notice: full length, and how to get the rest (`run <name> --continue <id>`) | Very small | The main agent knows what to do and how much is missing | Still costs a turn and gives rewritten text. |
| F. Cut the text first, then add the errors | Very small | Fixes place 1 | None seen. |
| G. Limit the combined output of `wait` | Small | Fixes most of place 4 | The right size differs per CLI, so each adapter should declare it, like `maxPromptBytes`. The server must stay free of agent-specific code. |

## Recommendation
1. **F now.** It is a plain bug.
2. **C as the real fix**, keeping the 20,000 limit for what is shown directly. The notice names the file and the full length, which covers E.
3. **G with it**, so that a `wait` for several tasks is not cut by the CLI. Measure each CLI's limit first.

Choose B instead of C if agents should not be pointed into the app-data folder. D is a cheap extra, not a fix. Do not do A alone.

## Open points
- Whether the two sub-chats hold the complete first answers. Chats were not read; opening them would show it.
- The real shell output limits of agy, Codex and OpenCode, and what each reports to urakle. This needs runs with real CLIs, which the owner has to approve.
- For Codex: whether its command runner or its background-command mode has another limit.
- Whether Claude Code ever splits one long report into several messages. If so, only the last part becomes the result.
