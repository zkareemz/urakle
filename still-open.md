# Still open

Issues left over from addressing the `review.md` comments. Add new ones when a comment is done; remove an item when it is fixed or decided.

## Protocol 1 — Send cannot be reconciled after a connection loss

### Gaps
- Reloading the page before a message is confirmed loses its text if the server never saved it. Keeping the text in `sessionStorage` would fix this.
- If a lost message is edited and sent again, and the original then arrives late, both can run. Very unlikely on localhost.
- If the connection drops while another chat is open, the outcome of the message shows only on returning to its chat.

### Not tested
- The rejected second tab is covered by server and state tests, but was not tried in a browser.
- The message box has no component tests; its behavior was checked by hand in headless Chromium with a stand-in agent.

## Protocol 2 — A new server message can break an older tab

### Gaps
- Reloading from the "does not match the running urakle server" banner still clears unsent text; the banner only asks to copy it first. Same `sessionStorage` fix as in protocol 1.
- If a message was awaiting confirmation when the versions diverged, the page cannot say whether it was accepted. After reloading, the history shows it if it was.
- Tabs already open on v0.1.0 cannot be changed: they show the reload message without a Reload button, and an unknown message can still crash them. The server sends them nothing after `hello`, but an update sent between connecting and `hello` could still arrive.

### Not tested
- The reload banner and the "Reload needed" sidebar label have no component tests. The banner was checked by hand in headless Chromium; the label was added later and only typechecked and built.

## Protocol 3 — Tool input can disappear on the wire

### Gaps
- A tool input holding a number too large for JavaScript (e.g. `1e999`), or nested more than about 2,000 levels deep, now fails the turn and stops the agent. Before, such a number was silently saved as `null`. Not expected from real agents.
- Adapters still report `{}` when an agent gives no input or `null`, so the chat does not tell these apart.

### Not tested
- The nesting limit was measured only on Node 26, not on the minimum version, 22.18.
- The tool display has no component test; missing, `null`, `false`, `0` and nested inputs were checked with a one-off render, not in a browser.

## Protocol 4 — History permits live events

### Not tested
- Not tried in a real browser; the change is mostly to types.

## Config 1 — A missing symlink target can silently restore a default profile

### Gaps
- If a linked folder still exists but is empty (e.g. an unmounted drive that leaves its folder behind), or a plain `config.json` is deleted, it still counts as "no config" and the default profiles apply.
- If a missing link target comes back between the failed read and the link check, that start still uses the empty config.

### Not tested
- Not run on Windows or Linux. The config tests are in the Windows CI job, but the file-link tests skip there if the account may not create links; the startup test is not in that job.

## Config 2 — Invalid environment names can change the variable a child receives

### Gaps
- The "is not a known field" error prints the unknown field's name, so `"KEY=secret"` written directly in a profile instead of under `env` is shown in the terminal.
- On Windows, names that differ only in case (`Path` and `PATH`) are both accepted, though Windows treats them as one variable. Which one wins was not checked.
- Errors give a bad name's position in `env` (e.g. `env[1]`). It can differ from the order in the file if names are whole numbers or repeated.

### Not tested
- Not run on Windows or Linux, nor through a full app start with a bad config.

## Config 3 — Profile ids can change during storage

### Gaps
- Chats already saved with a changed profile id are not repaired.
- The home folder that replaces `~` is not checked, only the text in the config file.
- Some new test lines in `packages/config/src` are long, and one import in `load-config.test.ts` is out of order.

### Not tested
- Not run on Node 22.18 (the minimum version), Windows or Linux. Node's type definitions list `isUtf8` since 18.14.
- A UTF-16 file without a byte order mark should be reported as "not valid JSON" instead of "not valid UTF-8".

## Config 4 — Duplicate checks scale quadratically

### Not tested
- The tests protect the error text and order, but would not fail if the slow search came back; they do not measure time.

## Detect 1 — PATH normalization can select the wrong executable

### Gaps
- `packages/config/src/paths.ts` collapses `..` in `URAKLE_HOME` the same way, so a value with a symlink followed by `..` can point to another app-data folder than the system would use. It does not affect which program runs.

### Not tested
- Windows was left as it is, because Windows itself is understood to collapse `..` before following links. This was not checked on Windows.
- Not run on Linux or Node 22.18, nor through a full app start with such a `PATH`. The symlink test is not in the Windows CI job.

## Detect 2 — A configured override still launches the unused default

### Gaps
- Nothing in the app calls `detectAll` any more, so agent versions are read only in tests. Decide whether to keep it or use it, e.g. to show versions.

### Not tested
- Not run on Windows, Linux or Node 22.18, nor with real agent CLIs. The new startup tests are not in the Windows CI job.

## Detect 3 — A single unresponsive detector can block shutdown

### Gaps
- A stuck file check cannot be cancelled and holds one of Node's four file threads until urakle ends. With four stuck at once, healthy profiles time out too and the page does not load; Ctrl+C still works. Also in `tasks/OPEN.md`. Running the lookups in a separate process would fix it.
- If both the `PATH` lookup and a `binaryPath` check are stuck, startup takes 30 seconds and prints nothing until the end.
- If urakle crashes while any file access is pending, it ends by SIGTERM instead of with exit code 1, even if that access was not stuck. A script or service manager could take that for a normal stop.
- With `pnpm dev`, Ctrl+C while Vite is still starting can end the process without closing Vite, if that takes over 1 second more. Found by reading the code.

### Not tested
- Not run on Windows, Linux, Node 22.18 or a real stalled network drive; a stuck file was simulated with a named pipe. If the system itself blocks the process, no signal may be able to end it.
- The new server tests are not in the Windows CI job.

## Detect 4 — A profile can be offered without an adapter

### Gaps
- The reason depends on the config: a mistyped agent without `binaryPath` gives "urakle cannot look for the agent", and one whose program is also missing mentions only the program until that is fixed.
- In the browser, sending in a chat of such a profile only says the profile is not available; the reason is in the terminal. Same known limit as [06] in `tasks/OPEN.md`.

### Not tested
- Not run in a real browser, on Windows, Linux or Node 22.18. The new tests are not in the Windows CI job.

## Runner 1 — Watchdog startup failure can strand a running command

### Gaps
- If an existing watchdog dies just before a new message is sent, that turn can fail with the watchdog error (EPIPE); sending again works.
- A command that ends by itself in the same moment as the watchdog fails can be reported as failed, even with exit code 0.

### Not tested
- Not run on Linux, Windows or Node 22.18. Real exhaustion of file descriptors or processes was not reproduced for the watchdog alone; its failures were injected.
- How the server ends such a turn was checked with a one-off script; there is no permanent server test.

## Runner 2 — Stop forgets groups after unsuccessful signals

### Gaps
- Processes that Stop could not end are remembered only until urakle ends. After a restart, their chat takes messages again even if they are still running. Also in `tasks/OPEN.md`.
- Other chats on the same working folder are not blocked while such a process is still running.
- After a gap of more than 3 seconds without checks (e.g. sleep), a group with no process known from before is left alone and reported, even if it is still the agent's.
- A tiny window remains between checking a group's identity and signaling it.
- On Windows, a process started by the agent that survives after the agent itself is gone is not noticed.
- An agent run for the usage-limits check that cannot be stopped is reported only at shutdown.
- The new shutdown test takes about 8 seconds; the whole suite now takes about 21 seconds instead of 13.

### Covered by later comments

### Not tested
- Not run on Linux, in a container, on Windows or on Node 22.18. Refused signals and reused ids were simulated.
- The new chat messages were not viewed in a browser.

## Runner 3 — Watchdog death leaves active runs unprotected

### Gaps
- If the watchdog keeps failing, running agents keep running without crash protection; the terminal says so once. Retries continue every 30 seconds with no limit.
- A replacement watchdog only knows the agents' own process groups, not other groups the old one had found. A helper that moved into its own group after its starter exited is not covered. Close to the [04] known limit in `tasks/OPEN.md`.
- If a reused process id becomes a group leader and that new leader also exits within about a second, a replacement can still adopt its group through its members.

### Not tested
- No permanent server test checks that the watchdog messages are printed in the terminal; checked with a one-off script.
- Not run on Linux, Windows or Node 22.18.

## Runner 4 — A failed process scan looks like an empty one

### Gaps
- If the process list stays unreadable, Stop reports that processes in other groups may still be running, but the chat still takes new messages. Also in `tasks/OPEN.md`.
- After a crash, the watchdog leaves a group alone when it cannot read the process list and the agent had already exited, even if the group really is the agent's.
- When the process list cannot be read, the first stop signal comes up to 2.5 seconds later than usual.
- `ps` is now run as `/bin/ps` on macOS and other non-Linux systems; a system without it gets the "could not check" message on every Stop.

### Not tested
- A failing process list inside the separate watchdog process was covered only with the same options at a lower level.
- Not run on Linux (real `/proc`), Windows or Node 22.18.

## Runner 5 — CRLF can discard an exact-limit line

Nothing left open. A lone `\r` at the end of the output now gives a line `\r` instead of an empty line; the adapters skip blank lines, so nothing changes in the chat.

## Store 1 and server 1 — A second store or server on the same database

### Gaps
- Other programs, such as the `sqlite3` command or a database browser, cannot read the database while urakle runs.
- A second start only says urakle is already running; it does not open or print the running one's address. That would need the running urakle to record its address, including the Vite address in `pnpm dev`.
- A second start waits 200 ms for the database before giving up; a heavily loaded machine might need longer.
- On Windows, the system can release the lock a moment late, so a restart right after a force-kill could rarely say urakle is already running.
- File locks are unreliable on some network drives (NFS, SMB), so the check may not work if the app-data folder is on one.

### Not tested
- Not run on Linux, Windows or Node 22.18 (the options used were checked in Node 22.18's source). The full-app test is not in the Windows CI job.

## Store 2 and server 5 — A turn can lose its resume id or end event

### Gaps
- If a turn's end cannot be saved, only Stop tries again. Sending refuses with "already running", and shutting down leaves it to the next start, which marks the turn as interrupted even if the agent had finished.
- Forgetting a lost session (clearing its id and adding the "no longer has this conversation" error) is still two separate writes. Overlaps server 6.
- `setStatus` is still part of the Store interface, though only tests use it now; removing it would make sure a chat becomes running only together with its prompt.
- On the first start after this update, turns that older versions left open (prompt without end) get a failed end saying the turn was interrupted.

### Covered by later comments
- If SQLite rolls back a transaction by itself (e.g. disk full), the user sees "cannot rollback - no transaction is active" instead of the real reason. See store 6.
- Stop reads the chat first, so if reads fail too, saving the end again has to wait until they work. See server 2.

### Not tested
- Write failures were injected with SQL triggers and crashes simulated by closing and reopening the store; a real full disk and a real kill were not tried.
- Not checked in a browser, nor run on Linux, Windows or Node 22.18.

## Store 3 — New history files can be readable by other local users

### Gaps
- Existing folders created by earlier versions (usually readable by others) get the warning at every start until the user runs the `chmod` it suggests; urakle never changes them itself.
- Group access counts as open to others, so a folder deliberately shared with a group also warns at every start.
- If the database path is a broken symlink, SQLite creates the target with default permissions (usually readable by others).
- On Windows nothing is checked: the data relies on the user profile's access rules, and a `URAKLE_HOME` elsewhere gets whatever its parent folder allows.
- `config.json` is not checked on its own; a private folder protects it.

### Not tested
- Not run on Linux, Windows or Node 22.18.

## Store 4 — One malformed event can block all history

### Gaps
- Saved events of a kind this version does not know (from a newer urakle) and live-only events found in the database are left out without notice; only damaged rows are flagged.
- Recovery on open trusts the `type` column, so a row whose column itself is damaged to `turn-end` could hide an open turn.
- A damaged `user` row loses its `requestId` in the history shown to the browser.
- Events are fully checked only when read, not when written; `appendEvent` still rejects only live-only kinds and tool input that is not JSON.
- The store and the browser each have their own check of what a valid event is. A test keeps them in agreement, but it imports the web app's `server-message.ts` from a server test, a cross-app import in test code.

### Not tested
- Not tried in a real browser, and there is no WebSocket-level test for a damaged history.

## Store 5 and server 7 — History reads grow with the full transcript

### Gaps
- A single event over 64 MiB still goes out as one frame; a live event sent while it drains disconnects the page.
- The browser still holds and renders the whole history once loaded: no virtual scrolling and no loading of older parts on demand. "Loading history…" shows until the last page arrives.
- Two tabs that open the same long chat each read it separately.
- `Store.listEvents` is now used only by tests.
- Page limits are 1,000 events or 1 MiB of stored JSON, so a frame can run slightly over 1 MiB.

### Covered by later comments
- During shutdown, history pages keep being sent until the clients are closed. See server 3.

### Not tested
- Not tried in a real browser, nor run on Linux, Windows or Node 22.18 (`StatementSync.iterate` should exist from Node 22.13).
- Damaged rows across pages are covered at the store level only.
