# Code review of `@urakle/runner`

Reviewed `5f1d9bb` against [task 04](../../tasks/04-runner.md). The main risk is reporting a finished turn while its command can still run.

## 1. High — Watchdog startup failure can strand a running command

[run](src/run.ts#L88-L103) registers the command and calls `watch` before installing exit listeners. [Watchdog startup](src/watchdog.ts#L25-L39) assumes a writable pipe exists. A mock returning a watchdog without stdin made `run` throw with zero exit and close listeners on the command. A synchronous exception starting the watchdog takes the same path. The [server](../../apps/server/src/turn.ts#L47-L55) then ends the turn without a handle. Shutdown can wait forever for an exit report that no listener can produce.

**Fix and test.** Install supervision before starting the watchdog. Handle missing pipes, synchronous errors and asynchronous spawn failures. Stop the affected command safely and report one failure if coverage cannot be established. Inject each failure after a successful command spawn. Assert the child exits, one report arrives and `stopAll()` settles.

## 2. High — Stop forgets groups after unsuccessful signals

[Group signaling](src/process-group.ts#L12-L19) treats permission errors as evidence the group still exists. [Termination](src/process-tree.ts#L47-L55) ignores the final wait result and clears every group. With all signal calls mocked to throw `EPERM`, termination resolved and `exists()` returned false. The [runner](src/run.ts#L126-L137) can report a user stop and remove watchdog coverage while a process remains alive.

**Fix and test.** Return an explicit cleanup outcome, surface incomplete cleanup and retain tracking only for verified survivors. Keep retries bounded and check identity before reusing a group id. Test denied signals, survivors after the deadline, normal disappearance and zombie-only groups. Ensure shutdown settles with a diagnostic on failure.

## 3. High — Watchdog death leaves active runs unprotected

[The exit handler](src/watchdog.ts#L11-L23) [clears the watchdog reference](src/watchdog.ts#L32-L36). Only another command launch starts a replacement. A mock watchdog exit left the spawn count at one. If the server is later force-killed before another launch, active runs lose crash cleanup. This requires two separate failures, even with ample recovery time between them.

**Fix and test.** Restart with bounded backoff while active runs exist, send the complete current set of leaders and report persistent failure. Simulate an unexpected watchdog exit, remove one of two runs during backoff and check that only the surviving run reaches the replacement.

## 4. Medium — A failed process scan looks like an empty one

By inspection, [discovery](src/process-list.ts#L10-L16) hides failures such as a missing or timed-out `ps`. [Stop](src/process-tree.ts#L47-L52) can signal the leader group and return as soon as it disappears. A helper in another group can survive even if its parent was still alive when Stop began.

**Fix and test.** Distinguish incomplete scans from successful empty results. Retry transient errors within a deadline before breaking parent links. Report partial coverage if discovery remains unavailable. Test failed and recovered scans with synthetic process tables and a detached helper.

## 5. Low — CRLF can discard an exact-limit line

[Length checking](src/line-splitter.ts#L26-L43) counts the carriage return before stripping it. With a limit of three, `abc\n` produced `abc` and `abc\r\n` was skipped. [Flushing](src/line-splitter.ts#L60-L63) also dropped the final carriage return from unterminated `ab\r`. The overflow branch joins every fragment just to discard the resulting string.

**Fix and test.** Defer a trailing carriage return until the next character or EOF. Clear oversized buffers without joining. Test LF, CRLF split across chunks, bare CR at EOF and a payload one character over the limit.

## Verification

All 54 runner tests passed on macOS arm64 with Node 26.15.1. Additional checks used synthetic watchdogs, mocked signals and the real line splitter. The process scan failure is a code inspection finding. Linux container behavior and detached orphans remain [known limits](../../tasks/OPEN.md).
