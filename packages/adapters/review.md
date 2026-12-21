# Code review of `@urakle/adapters`

Reviewed `5f1d9bb` against [Claude Code](../../tasks/07-adapters-claude.md), [Codex](../../tasks/12-codex.md) and [agy](../../tasks/13-agy.md) requirements. Scope covers command construction, registration, session handling, streaming, tools and final replies. The examples below are synthetic reproductions or controlled changes to saved fixtures. Their frequency with live CLIs is unknown.

## 1. High — A diagnostic about another session can erase the current one

[Claude Code](src/claude-adapter.ts#L21-L22) and [Codex](src/codex-adapter.ts#L24) both matched a missing-session diagnostic for `abc2` when asked about `abc`. Both check substrings without an id boundary. [agy](src/agy-adapter.ts#L22) includes closing quotes, which avoids this prefix collision. All three can match quoted diagnostics. The [server](../../apps/server/src/turn.ts#L57-L69) tests accumulated errors and stderr even on success or Stop. A match clears the saved id, discarding context on the next turn.

**Fix and test.** Check for a failed resume before invoking the adapter. Within each adapter, recognize a definitive failure with an exact id and the expected diagnostic structure. Test prefix collisions, quoted errors on success, user Stop, retries and each genuine missing-session fixture or recorded stderr sample.

## 2. High — Missing session ids silently break follow-ups

In each first-turn fixture I renamed only the top-level session id field. [Claude Code](src/claude-parser.ts#L64-L69), [Codex](src/codex-parser.ts#L113-L115) and [agy](src/agy-parser.ts#L141-L143) all returned normal reply text without a session event or warning. A new chat then has no id to resume. This is a compatibility risk even when the visible response format remains stable.

**Fix and test.** Track whether a session-bearing start event had a usable id. Report a clear warning when a normal first turn finishes without one. Preserve legitimate [agy slash commands](fixtures/VERSIONS.md#L99-L105) and failed starts. Replay each fixture with missing, empty and option-like ids. Check the subsequent command and the warning visible to the user.

## 3. Medium — Codex can lose the final answer after progress

Renaming only `text` in the [final answer](fixtures/codex/first-turn.jsonl#L8) preserved commentary, the tool call and its result. No error appeared. [Completion handling](src/codex-parser.ts#L83-L103) treats earlier visible activity as sufficient even when the final answer itself was unreadable. This reproduces a [known limitation](../../tasks/OPEN.md).

**Fix and test.** Track malformed `final_answer` items separately and warn at successful completion if none was recovered. Test a malformed final answer after commentary, a corrected replacement and a valid tool-only turn.

## 4. Medium — agy can discard a revised final response

A completed step containing `Working.` followed by a successful result containing `Finished.` emitted only `Working.`. [readUnsentText](src/agy-parser.ts#L94-L105) accepts a suffix only if the final response starts with all previously sent text. An [existing test](src/agy-parser.test.ts#L309-L320) deliberately keeps the steps on disagreement. This policy risks hiding a correction.

**Fix and test.** Define how to handle divergent final text. Preserve a distinct final reply or visibly flag disagreement while continuing to suppress exact duplicates. Test changed whitespace, a rewritten conclusion, a normal suffix and the background-command fixture.

## 5. Medium — Codex can mark a failed command as successful

With `exit_code: 3` and no status, a completed command emitted output beginning with `Exit code 3` and `isError: false`. [The mapper](src/codex-tool-item.ts#L12-L18) relies on status alone for the flag. The [captured failure](fixtures/VERSIONS.md#L121-L129) includes both fields, so the current fixture passes.

**Fix and test.** Treat a numeric nonzero exit as a failed command even when status is absent. Retain explicit failed or declined statuses. Exercise zero, nonzero, missing and contradictory fields without turning a tool failure into a failed turn.

## 6. Low — Claude Code can duplicate a surviving reply

Two assistant messages with different ids both said `Done.`. A tool call superseded only the second. A matching final result added another visible copy after [replacement filtering](../../apps/web/src/chat-state.ts#L154-L160). [The parser](src/claude-parser.ts#L85-L108) remembers only the most recent id for a text, so replacing that id loses track of the first copy.

**Fix and test.** Track all active message ids per text. Replay the sequence with one, both and neither id superseded. Preserve intentional repetitions and emit a result again only when all earlier copies have been hidden.

## Verification

All 192 adapter tests passed with `node --conditions=development --test "packages/adapters/src/*.test.ts"` from the workspace root. Additional probes used the public adapter registry, fixture mutations, synthetic events and the browser's replacement filter. No real CLI was run.
