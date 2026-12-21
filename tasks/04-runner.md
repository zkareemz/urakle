# 04 — `@urakle/runner`

**Depends on:** 01 (no `@urakle/*` dependencies)

Generic: runs a command and streams lines. Knows nothing about agents or urakle types.

## Do
- `run({ command, args, cwd, env })` → handle with `onLine(stdout)`, `onStderr`, `onExit({ code, signal, stoppedByUser })`, `stop()`.
- Spawn with `stdio: ['ignore','pipe','pipe']` and `detached: true`; split stdout into lines (join partial chunks, flush the last line on exit).
- Keep the last N KB of stderr for error reports.
- `stop()` kills the whole process group (`process.kill(-pid)`), SIGTERM then SIGKILL after a timeout; marks `stoppedByUser`.
- Spawn failure (missing binary, bad folder) reported through `onExit`, never thrown into the caller later.
- `stopAll()` for server shutdown.
- Windows tree-kill left as a clearly marked TODO in one place.

## Done when
- Tests: lines in order, partial lines joined, last line without newline delivered, `stop()` also kills a grandchild, missing binary reported.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
