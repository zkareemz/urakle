# Richer agent output: research and backlog

What the four agent CLIs can output, what urakle loses today, and how to support it. Researched on 2026-12-24; nothing is implemented. Line numbers are those of commit `f00e390`.

**Contents:** [Summary](#summary) · [Rules for every change](#rules-for-every-change) · [Backlog in detail](#backlog-in-detail) · [What each CLI sends](#what-each-cli-sends) · [Formats in the reply text](#formats-in-the-reply-text) · [Smaller findings](#smaller-findings) · [Decisions](#decisions-needed-from-the-owner) · [Open points](#open-points) · [Sources](#sources)

## How this was researched
Three named agents (`#researcher-agy`, `#researcher-claude`, `#researcher-codex`) answered the same questions independently. The main agent merged their reports and checked the main claims. The full reports stay in the sub-chats of that chat until it is deleted. No model turn was run with any CLI, so everything comes from fixtures, source code, published types, documentation, `--help` and tests with made-up input.

| CLI | Installed | Fixtures |
| --- | --- | --- |
| Claude Code | 2.1.357 | 2.1.352, some 2.1.357 |
| Codex | 0.180.0 | 0.179.0 |
| agy | 1.6.3 | 1.6.1, some 1.6.3 |
| OpenCode | 2.5.1 | 2.5.1 |

Labels used below:
- **Checked**: confirmed by the main agent in code, fixtures, tagged source or a test.
- **Reported**: a researcher cited a source, and it was not checked again.
- **Unknown**: needs a run with the real CLI, see [Open points](#open-points).

## Summary
Most of what is missing is already sent by the CLIs. The adapters drop it, or the `tool-result` event flattens it to one string.

| # | Gap | Layers | New dependency | Effort |
| --- | --- | --- | --- | --- |
| [1](#1-results-of-parallel-tool-calls-bug) | Results of parallel tool calls are detached from their calls (**bug**) | web | none | small |
| [2](#2-file-links) | File links lose their target or show "[blocked]" | web | none | small |
| [3](#3-diffs) | File changes show no diff | adapters, protocol, web | none | medium |
| [4](#4-progress) | Long work shows only "Working…" | adapters | none | small |
| [5](#5-plans-and-to-do-lists) | Plans and to-do lists are dropped or raw JSON | adapters, protocol, web | none | medium |
| [6](#6-structured-tool-results) | Search results, JSON and Markdown from tools become plain text | adapters, protocol, web | none | medium |
| [7](#7-alerts-mermaid-and-math) | Alerts, Mermaid and math appear as source | web | alerts none; `@streamdown/mermaid`, `@streamdown/math` | small to medium |
| [8](#8-terminal-colors) | Terminal color codes would appear as `[31m` | web | none | small |
| [9](#9-tokens-cost-durations-and-warnings) | Tokens, cost, durations and warnings are dropped | adapters, protocol, web | none | small to medium |
| [10](#10-commentary-and-sub-agents) | Commentary and sub-agent work read as one flat list | adapters, protocol, web | none | small to medium |
| [11](#11-pdf-audio-video-and-images-in-place) | PDF, audio and video are not shown; images are not in their place | adapters, server, web | none | medium |
| [12](#12-live-text-for-codex-and-opencode) | Codex and OpenCode show nothing while they write | adapters | none | large |

**Suggested order:** 1 and 2, then 4, then 3. They need no dependency, and existing fixtures cover most of them. Do 5 after the live runs, because it is unknown how often current models send plans. Treat 12 as a project of its own.

## Rules for every change
- **No agent-specific code** in `apps/server` or `apps/web` (`AGENTS.md`). Adapters translate into a generic form.
- **Protocol version:** new optional fields and new event types need no new number, because an older page skips what it does not know (`GLOSSARY.md`, "Protocol version").
- **Stored events:** a new kind or field needs its type in `packages/protocol/src/types.ts`, its check in `packages/protocol/src/stored-event-body.ts` and a case in `apps/server/src/stored-event-agreement.test.ts`.
- **Keep the plain `output` text.** Old chats have only that, and the web app needs a fallback.
- **Limit sizes.** Every stored event goes into the database, and a history page holds 1 MiB (`apps/server/src/chat-service.ts:71`).
- **`status` is live only.** There is one per chat, and the next event of another kind clears it (`apps/web/src/chat-state.ts:353-354`).
- **Security:** keep web images and raw HTML blocked. Web images allow tracking, HTML allows script injection. Render colors, diffs and links as React elements, never through `dangerouslySetInnerHTML`.
- **Docs:** update `known-limits.md` when a gap closes. It lists thinking text, Codex warnings, sub-agents, and web images, video and PDF as not shown.

## Backlog in detail

### 1. Results of parallel tool calls (bug)
**Checked.** `transcript()` attaches a result only if the item directly before it is its call (`apps/web/src/transcript.ts:54-57`). With the order call A, call B, result A, result B, both results become separate "Tool result" rows. The calls then have no output, no duration and no "Failed" mark. The fixture `claude/sub-agent.jsonl` shows it too, because the sub-agent's call comes between the `Agent` call and its result.

**Fix:** look back through the current turn for the open call with the same `callId`, as the same function already does for images (`findLast`).

**Watch out for:**
- Call ids repeat across turns (Codex `item_2`, agy `step_2`), so search only in the current turn.
- `ToolList` marks only the last row as running (`event-item.tsx`). With parallel calls, every open call should be marked.
- Keep the special handling of delegation calls.

**Test:** `transcript.test.ts` with two calls followed by two results, also in reverse order.

### 2. File links
**Checked** with urakle's own Markdown component:

| In the reply | Who writes it | Shown today |
| --- | --- | --- |
| `[app.py](/abs/path/app.py:12)` | Codex: 14 of 15 models in its list are told to | "app.py"; path and line are gone |
| `[app.py](file:///abs/app.py#L10-L20)` | agy is told to | "app.py [blocked]" |
| `src/app.ts:12` as plain text | Claude Code is told to | plain text |
| `[a](src/app.py#L4)` | any | "a" |
| `[a](app.py:12)` | any | "a [blocked]", because `app.py:` is read as a URL scheme |
| `[a](C:/a/b.ts:3)` | any, on Windows | "a [blocked]", because `C:` is read as a scheme |

**Cause:** `agent-markdown.ts:13-15` turns every link that is not `http(s)` into its label. Streamdown blocks unknown schemes before that.

**Fix, in the web app only:**
1. A small remark plugin rewrites `file://`, drive-letter and `name.ext:line` targets to plain paths before Streamdown checks them. Tested for `file://`: the target then reaches the `a` component.
2. The `a` component shows a chip with label, path and line, and a copy button.
3. Optionally do the same for inline code that looks like `path:line`.

**Watch out for:**
- Line formats: `:12`, `:12:5`, `#L10`, `#L10-L20`. Codex wraps paths with spaces in angle brackets. `file://` targets can contain `%20`.
- `javascript:` and other schemes must stay blocked.
- Footnote links (`#…`) and `mailto:` lose their target for the same reason and can be fixed here.

**Not now: opening or previewing files.** It needs a server endpoint that reads local files. While the local server has no access control (`known-limits.md`), any local program could use it. If it is built later: only inside the chat's working folder, after resolving symlinks, never in protected folders, with a size limit.

### 3. Diffs
**What the CLIs send:**

| Agent | Source | Content |
| --- | --- | --- |
| Claude Code | `tool_use_result` of the `user` line, next to `message` | `filePath`, `structuredPatch[]` with `oldStart`, `oldLines`, `newStart`, `newLines`, `lines[]`; optional `gitDiff` with `patch`, `additions`, `deletions` |
| OpenCode `edit` | `part.state.metadata.metadata.files[]` | `file`, `patch` (unified diff), `status`, `additions`, `deletions` |
| OpenCode `write` | none | no patch; the new text is in `state.input.content` |
| Codex `exec` | `file_change.changes[]` | `path` and `kind` (`add`, `delete`, `update`) only |
| agy | `tool_info.parameters.Path` | the path only |

**Checked** in the fixtures `opencode/several-tools`, `codex/file-change` and `agy/several-tools`, and in Claude Code's published types. No fixture has a Claude Code edit; `claude/tool-images` has only a new file.

**Today:** the patch is dropped. The user sees the input as JSON and, for OpenCode, "Edited a.txt (1 replacement)". A Codex change has no summary and no output.

**Proposed form**, an optional field on `tool-result`:

```ts
type FileChange = {
  path: string;
  kind: "add" | "update" | "delete";
  patch?: string;
  additions?: number;
  deletions?: number;
};
```

The web app shows the file name with `+3 −1`, and the diff when opened. The code highlighter already supports `diff`. Codex and agy get the file list without a patch.

**Watch out for:**
- **Claude Code:** `structuredPatch` has no file header, so build the `@@` lines from its numbers. For a new file it is empty, and the text is in `content` with `type: "create"`. For a failed tool, `tool_use_result` is a plain string. `staged: true` means the file was **not** changed. Use `tool_use_result` only if the message holds exactly one tool result.
- Never build a diff from the requested input: it is not proof of what changed.
- Cap the patch size and say so when it is cut. Patches can contain secrets, as tool output already can.

### 4. Progress
**Today:** only Claude Code's and OpenCode's retries, Codex errors that may be retries, OpenCode's background wait and a generic agy problem text become `status`. Otherwise the user sees "Working…".

| Agent | Dropped signal | Possible text |
| --- | --- | --- |
| Claude Code | `stream_event` / `content_block_start` with `tool_use` | "Preparing Edit" |
| Claude Code | `system` / `task_progress` (`description`, `last_tool_name`) | what the sub-agent does |
| Claude Code | `system` / `status` with `compacting` | "Compacting the conversation" |
| Claude Code | `tool_progress` (`tool_name`, `elapsed_time_seconds`); **unknown** if sent with `-p` | "Bash, 30 s" |
| Codex | `item.updated` with `mcp_tool_call.progress` (new in 0.180.0) | the progress text |

**Fix:** map them to the existing `status` event in the adapters. No protocol change.

**Watch out for:** limit how often a status is sent. `tool_progress` is unknown to the parser today, so it sets `hasUnrecognizedReply` (`claude-parser.ts:59`); handle it explicitly.

### 5. Plans and to-do lists

| Agent | Source | Today |
| --- | --- | --- |
| Codex | item `todo_list`, `items[{text, completed}]`, sent as started, updated and completed | dropped (`codex-parser.ts:9-16,45`) |
| Claude Code | `TodoWrite` input, `todos[{content, status, activeForm}]` | JSON row |
| Claude Code | `TaskCreate` and `TaskUpdate`, one task at a time | JSON rows |
| OpenCode | tool `todowrite`, `metadata.todos[{content, status}]`, also with `cancelled` | JSON row |
| agy | **unknown** | |

**Proposed form**, a new stored event. The latest one replaces the earlier one of the same turn:

```ts
{ type: "plan"; items: { text: string; status: "pending" | "in-progress" | "completed" | "cancelled" }[] }
```

**Watch out for:**
- Claude Code offers these tools by default only on Opus 4.7, Sonnet 4.6, Haiku 4.5 and earlier models. Others need `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` ([docs](https://code.claude.com/docs/en/agent-sdk/todo-tracking.md)). Newer models work without a written list, so do not turn it on without a decision.
- `TaskCreate` and `TaskUpdate` are increments, so the adapter must keep the list.
- Codex's list has only `completed`, no "in progress".
- Storing every update makes long chats bigger. Consider storing only the last one of a turn.

### 6. Structured tool results
**Today:** `tool-result.output` is one string (`types.ts:80`), shown in a `<pre>`.

| Output | Problem |
| --- | --- |
| Codex `web_search.results[]` | title and URL as text; snippet dropped (`codex-tool-item.ts:69`) |
| Claude Code `WebSearch` | `results[].content[{title, url}]` in `tool_use_result` is ignored |
| OpenCode `websearch`, `webfetch` | Markdown shown as plain text (**reported**) |
| Codex MCP `structured_content` | dropped |
| MCP audio and embedded resources | printed as JSON **with their base64 data** (`tool-output.ts:22-28`) |
| Claude Code sub-agent report | wrapped in internal text such as "[Subagent hand-back] …" and `<usage>`; the clean report is in `tool_use_result.content` |
| agy `run_command` | starts with "Command exited with code 0. Command output:" and has `\r\n` |
| agy `/help` | a table with tabs, which collapse in Markdown |

**Do first (small, adapters only):** replace base64 data with a placeholder such as "[audio, 1.2 MB]", use the clean sub-agent report, and remove agy's prefix.

**Then**, optional fields on `tool-result`: `format?: "markdown" | "json"` and `links?: { title: string; url: string; snippet?: string }[]`. A full list of typed parts was also proposed. Start with the two fields, which cover the known cases.

**Watch out for:** search results are untrusted text. Apply the same link and image rules as in replies.

### 7. Alerts, Mermaid and math
**Checked** with the current component: `> [!WARNING]` shows the literal marker, a `mermaid` block shows its source, `$$…$$` stays as typed, and `\(a\)` loses its backslashes.

| Format | How | Notes |
| --- | --- | --- |
| Alerts | small remark plugin | no dependency |
| Mermaid | `@streamdown/mermaid` 2.0.0 (uses `mermaid` 12) | 7 of 15 Codex models are told to use Mermaid for small diagrams |
| Math | `@streamdown/math` 1.1.0 (uses KaTeX) | agy's own web view renders math (**reported**) |

**Watch out for:**
- **Mermaid is large** (about 16.7 MB unpacked, **reported**). Load it only when a diagram appears, keep the source visible as a fallback, and keep `securityLevel: "strict"`. Its size in the built app was not measured.
- **Math:** support `$$` only at first, because a single `$` clashes with prices and shell variables. Keep KaTeX's `trust` off.
- **Page policy:** `apps/server/src/static-files.ts` sets `default-src 'self'` and no `font-src`, so fonts embedded as `data:` are blocked. Check KaTeX's fonts in a real build, not only in the dev server.
- Check both plugins against the installed `streamdown` 2.8.3, which is developed against `@streamdown/mermaid` 1.0.6.
- Table copy and download exist in Streamdown and are switched off (`agent-markdown.ts:8`).

### 8. Terminal colors
**Checked:** codes in the output appear as literal `[31m`. No fixture contains one. Codex runs commands with `NO_COLOR=1` and `TERM=dumb`, so few are expected there. For the others it is **unknown**.

**Fix, after the live run:** if codes arrive, turn the basic color codes into styled spans in `ToolContent` (`event-item.tsx:137`) and drop all other control codes. The minimum is to remove them with Node's `stripVTControlCharacters` in the adapters. Colors must be readable in every color theme.

### 9. Tokens, cost, durations and warnings

| Agent | Usage | Cost | Per turn or total |
| --- | --- | --- | --- |
| Claude Code | `result.usage`, `modelUsage` | `total_cost_usd` | **unknown** after a resume |
| Codex | `turn.completed.usage` | none | **unknown** after a resume |
| agy | `result.usage`, also per step | none | total of the session in a multi-turn run (docs); check for `--conversation` |
| OpenCode | `step_finish.tokens` | `step_finish.cost` | per step, so add them up |

**Proposed form:** optional `usage` on `turn-end` with input, output, cached and reasoning tokens and cost. Show it small and only on demand. Never calculate a price that the CLI did not report.

**Durations (small):** the OpenCode adapter emits call and result together, so no duration is ever shown. `part.state.time.start` and `.end` have the real one; agy has `duration_seconds`. Add an optional `durationMs` to `tool-result`.

**Warnings:** Codex sends `error` items with `severity: "warning"` (dropped, `codex-parser.ts:142`). Claude Code sends `compact_boundary` and others. A generic `notice` event could carry them; skip anything the user cannot act on.

### 10. Commentary and sub-agents
- **Commentary:** Codex marks each `agent_message` with `phase`, `commentary` or `final_answer` (dropped, `codex-parser.ts:96`). Add an optional `phase` to `text` and show commentary more quietly. Without it, show the text as today.
- **Nesting:** Claude Code links a sub-agent's calls to their parent with `parent_tool_use_id`. urakle shows the calls in the main list and drops the sub-agent's text (`claude-parser.ts:46-48`). Add an optional `parentCallId` to `tool-call` and nest the rows. The flag `--forward-subagent-text` would add the text.
- **Codex:** `collab_tool_call.agents_states` has each agent's status and last message (dropped, `codex-tool-item.ts:65`).
- **agy and OpenCode** report only the launch in this mode.

Keep these apart from urakle's named agents in the interface: they are the CLI's own.

**Thinking** is left out on purpose. Claude Code's thinking text was empty in the fixtures, Codex's summaries are off by default, agy reports only token counts, and OpenCode needs `--thinking`. If wanted, show it collapsed.

### 11. PDF, audio, video and images in place
- Claude Code's `document` blocks become the text "[document]" (`tool-output.ts:25`). OpenCode's `file` entries that are not images are dropped (`opencode-tool-part.ts:54-55`). agy's opened files are recognized only as PNG, JPEG, GIF or WebP, not SVG (`agy-tool-step.ts:8`).
- **How:** extend the image store to files with a type and a name. Offer PDFs to open or download, and play audio and video. Keep the strict headers in `apps/server/src/images.ts:46-52` (`sandbox`, `nosniff`), check the file signature and limit the size. Disk use already has no overall limit.
- **Images in place:** `![alt](path)` in a reply becomes its alt text, and the image appears below the reply. The server already keeps a copy, so the web app could show it in its place if the `images` event also carried the original path.

### 12. Live text for Codex and OpenCode
`codex exec --json` and `opencode run` print a text only when it is complete. Both CLIs have a richer interface that urakle already starts for models, skills or limits.

| | Interface | Adds |
| --- | --- | --- |
| Codex | `codex app-server` over stdio | `item/agentMessage/delta`, `item/commandExecution/outputDelta`, `item/fileChange/patchUpdated`, `turn/diff/updated`, `turn/plan/updated`; file changes **with a diff**; image paths |
| OpenCode | `opencode serve` | `session.text.delta`, `session.tool.input.started`, `session.tool.progress`, `session.compaction.*`, `session.usage.updated` |

**Checked:** the Codex names come from `codex app-server generate-ts` of 0.180.0, the OpenCode names from its 2.5.1 source.

**Why it is large:** a two-way connection instead of reading lines. It affects stopping the process tree, resuming, approvals, errors and restarts, and Codex calls the interface experimental (**reported**). It would also improve 3, 4 and 5 for Codex, so decide on it before putting much work into Codex there.

## What each CLI sends
What is not covered above, for reference.

| Agent | Mode urakle uses | Also dropped | Flags that add output |
| --- | --- | --- | --- |
| Claude Code | `-p --output-format stream-json --verbose --include-partial-messages` | Bash `stdout` and `stderr` apart; `permission_denials`; `local_command_output`; `citations` on text (**unknown** if used) | `--forward-subagent-text`, `--include-hook-events`, `--prompt-suggestions`, `--json-schema` |
| Codex | `exec --json` | `reasoning`, `sub_agent_activity`, `hook_prompt`, other `tool_call` items such as `view_image` | `--reasoning-summary`, `--output-schema` (**reported**) |
| agy | `--output-format stream-json` | text of `error_message` steps (none is sent), `checkpoint`, sub-agent `log_uri`, `command_result.data` if a text was shown | `--json-schema` |
| OpenCode | `run --format json` | `step_start`, tool `title`, `truncated` | `--thinking` |

## Formats in the reply text
**Checked** with the current component unless marked.

| Format | Today | See |
| --- | --- | --- |
| Headings, lists, task lists, tables, web links | good | |
| Code blocks, also `diff` | good, highlighted, with copy | |
| File links and paths | target lost or "[blocked]" | [2](#2-file-links) |
| Footnotes | shown, links do nothing | [2](#2-file-links) |
| Images | alt text; local ones appear below the reply | [11](#11-pdf-audio-video-and-images-in-place) |
| Alerts, Mermaid, math | source text | [7](#7-alerts-mermaid-and-math) |
| HTML such as `<details>`, `<kbd>`, `<br>` | literal tags | keep blocked; a few safe tags could be allowed |
| Codex markers: `::git-commit{…}`, `::code-comment{…}`, `:codex-file-citation` | raw text; **unknown** if `exec` prints them | adapter turns them into Markdown or removes them |
| agy ` ````carousel ` blocks and `<agent-embed>` | raw source; **unknown** if sent in this mode | same |

Streamdown can take custom components for code block languages (`plugins.renderers`, **reported**), so Mermaid and carousels need no other Markdown library.

## Smaller findings
Worth knowing, but not big enough for an own backlog entry. **Checked** unless marked.

**Tool rows**
- A row's summary is the first text value of the tool's input (`event-item.tsx:45-50`). Inputs that start with a list or an object have none, such as Codex file changes and agy sub-agents. A generic optional `title` on `tool-call` would let each adapter choose. OpenCode's own `title` is no help: in the fixtures it is only the tool's name.
- Claude Code's Bash result can have `gitOperation` with the commit, the pushed branch and the pull request (`number`, `url`). A link to the pull request would be useful.
- What a CLI writes to its error output is shown only if the turn fails (`apps/server/src/turn.ts:138,150`). Codex may explain a rejected patch only there (**reported**).

**Files and media**
- OpenCode has the tools `generate_image` and `generate_video`, whose metadata can hold the path of the file. The adapter does not read it, so such an image appears only if the reply names the file.
- agy writes longer results as "artifacts", Markdown files outside the reply, and links to them. The link is blocked today, so the user cannot reach the content (**reported**; where the files are stored is **unknown**).
- MCP tools can also return `resource_link`. It is printed as JSON today and could be a link chip. Never run MCP apps or HTML that a tool returns.
- The alt text of an image is not shown with the image below the reply. It could be its caption.
- An SVG without `xmlns` cannot be displayed (`known-limits.md`). Adding the attribute when the image is stored would fix it.

**Reply text**
- Code blocks have no line numbers (`lineNumbers: false`, `agent-markdown.ts:9`). Streamdown supports them.
- Bold and italic next to Chinese, Japanese or Korean text can fail. `@streamdown/cjk` exists for that (**reported**).
- More Codex markers: `:codex-followup`, `::git-stage`, `::git-create-branch`, `::git-push`, `::git-create-pr`; and `::codex-inline-vis`, `<oai-mem-citation>` (**reported**). All **unknown** for `exec`.
- agy can write `conversation://` links (**reported**).

**Claude Code messages**
- The published types list about 40 kinds of messages. Those not mentioned elsewhere here that a user could care about: `permission_denied`, `model_refusal_fallback`, `informational`, `notification`, `tool_use_summary`, `files_persisted`, `memory_recall`, `background_tasks_changed`. Which ones `-p` sends is **unknown**.
- The API types also have `server_tool_use` and `web_search_tool_result` blocks. The parser would not recognize them. **Unknown** if Claude Code passes them on.
- One run can have several `result` lines when background work ends later (**reported**). Keep the order of events.
- With `--json-schema`, Claude Code and agy return `structured_output`, which urakle does not read. It matters only for a profile with that flag in `extraArgs`.

**Size today:** the Markdown part of the built web app is about 649 KB. Compare with it when adding Mermaid or KaTeX.

## Decisions needed from the owner
1. May each CLI be run once for the [open points](#open-points)? It uses the owner's accounts.
2. Should Codex move to `codex app-server` ([12](#12-live-text-for-codex-and-opencode))? Decide before putting much work into Codex for 3 to 5.
3. Are Mermaid and KaTeX worth their size ([7](#7-alerts-mermaid-and-math))?
4. Should a few safe HTML tags such as `<details>` and `<kbd>` be allowed in replies?
5. Should thinking be shown at all ([10](#10-commentary-and-sub-agents))?

## Open points
These need runs with the real CLIs. **Ask the owner before each run.** Use a new throwaway folder, the prompt on stdin, and the same flags as the adapter:

- `claude -p --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions`
- `codex exec --json --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox -`
- `agy --output-format stream-json --dangerously-skip-permissions`
- `opencode run --format json --auto --standalone`

| Question | CLI | Prompt | For |
| --- | --- | --- | --- |
| Do color codes arrive? | all | ``Run exactly `printf '\033[31mred\033[0m\n'` once, then reply done.`` | 8 |
| Do current models send plans? How do edits look? | all | `Make a three-step plan, then create a.txt, b.txt and c.txt, updating the plan after each step. Then change one word in a.txt.` | 3, 5 |
| Do replies contain Mermaid and file links? | all | `Create app.py with 5 lines. Explain in one small diagram how a request goes from browser to server to database, and link to line 3 of app.py.` | 2, 7 |
| In which order do parallel calls and results arrive? | all | `Run "sleep 3; echo a" and "echo b" as two parallel tool calls.` | 1 |
| Is `tool_progress` sent with `-p`? | Claude Code | `Run "sleep 45", then reply done.` | 4 |
| Are `::git-…` markers printed? | Codex, in a new Git repository | `Create a.txt and commit it.` | reply text |
| How does a PDF arrive? | Claude Code, OpenCode, agy | `Read sample.pdf and summarize it.` | 11 |
| How do MCP audio, resources and structured results arrive? | all | needs a small local MCP test server | 6, 11 |

The first three can be one combined prompt per CLI. Save cleaned output as new fixtures and list them in `packages/adapters/fixtures/VERSIONS.md`.

Also open, without a model run:
- the built size of Mermaid and KaTeX
- which file reference style OpenCode is told to use

## Where the researchers disagreed
- **Codex file references:** one report said inline code like `src/app.ts:42`, from an older prompt file. The model list of 0.180.0 asks for Markdown links with absolute paths in 14 of 15 models.
- **Blocked links:** one report said `file://` links become plain text. They show "[blocked]".
- **Codex file changes:** one report listed more path fields than the 0.180.0 source has. It has only `path` and `kind`.

## Sources
- **Claude Code:** [headless mode](https://code.claude.com/docs/en/headless.md), [to-do tracking](https://code.claude.com/docs/en/agent-sdk/todo-tracking.md), npm `@anthropic-ai/claude-agent-sdk@0.3.357` (`sdk.d.ts`, `sdk-tools.d.ts`)
- **Codex 0.180.0:** [`exec_events.rs`](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/exec/src/exec_events.rs), [`event_processor_with_jsonl_output.rs`](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs), [`models.json`](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/models-manager/models.json), [`process_manager.rs`](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/core/src/unified_exec/process_manager.rs), `codex app-server generate-ts`
- **agy:** [headless mode](https://antigravity.google/docs/cli/headless.md), [artifacts](https://antigravity.google/docs/cli/artifacts.md), text in the installed program
- **OpenCode 2.5.1:** [`noninteractive.ts`](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/src/run/noninteractive.ts), [`session-event.ts`](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/session-event.ts), [`todo.ts`](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/tool/plugin/todo.ts)
- **Streamdown:** [Mermaid](https://streamdown.ai/docs/plugins/mermaid), [math](https://streamdown.ai/docs/plugins/math), [security](https://streamdown.ai/docs/security)

Related: [`named-agent-result-cutoff.md`](named-agent-result-cutoff.md) explains why two of the three reports first arrived cut off.
