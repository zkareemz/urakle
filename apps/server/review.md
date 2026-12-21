# Code review of `@urakle/server`

Reviewed `5f1d9bb` against [task 09](../../tasks/09-server.md) and [task 11](../../tasks/11-start-command.md). Fix turn ownership and Stop first. Both can leave auto-approved work running outside the user's expectations.

## 1. High — Two servers can run the same chat at once

I opened two server instances in one Node process with separate SQLite connections to one disposable file. While the first stand-in was running, the second server took a fallback port and showed the chat as idle. Both accepted Send. The shared history showed two prompts and two replies before either turn ended.

[Startup](src/run.ts#L34-L38) opens the store before binding a port. [Recovery](../../packages/store/src/sqlite-store.ts#L27-L33) resets all running chats. [Port fallback](src/server.ts#L81-L88) permits another listener and the [turn map](src/chat-service.ts#L36-L38) belongs to one chat service.

**Fix and test.** Acquire exclusive ownership of the database before migration or recovery. Direct repeat launches to the owner or exit clearly. Test competing processes, aliased paths and restart after owner death. Keep port fallback for unrelated listeners.

## 2. High — Stop depends on a successful database read

[Stop](src/chat-service.ts#L112-L121) reads the chat before looking up the live turn. With a stand-in running, I made `getChat` throw. Stop returned a read error and the process continued. Restoring reads and pressing Stop again worked.

**Fix and test.** Stop a known active turn directly. Query storage only to distinguish unknown and idle chats when no handle exists. Inject read failures during Stop and verify child exit independently of any failure to persist the outcome.

## 3. High — A connected page can start work during shutdown

I called `close()` while a stand-in took 450 ms to handle termination. An existing WebSocket sent a prompt to a second chat during that interval. The second command ran and completed before shutdown finished. [Server close](src/server.ts#L73-L78) awaits `stopAll()` while [message handling](src/server.ts#L47-L61) remains active. The [runner](../../packages/runner/src/run.ts#L52-L55) checks again for new runs, but a short command may already have changed files.

**Fix and test.** Mark the server as closing before awaiting cleanup. Refuse upgrades and new mutations immediately while allowing final events to reach existing clients. Test a delayed shutdown with a second Send and verify no prompt is stored and no new process starts.

## 4. High — An existing chat can silently switch working folders

I created a chat through a symlink, moved the link to a different allowed directory and sent a prompt. The stand-in reported the new directory. [Creation](src/chat-service.ts#L76-L81) saves the original path. [Send](src/chat-service.ts#L93-L107) checks whether the current target is protected, then [launches](src/turn.ts#L43-L47) using the saved spelling. This preserves neither the original target nor the user's choice of project. The existing [protected-folder tests](src/server.test.ts#L685-L705) cover a different case.

**Fix and test.** Store the validated canonical working folder. If retaining the entered path, detect target changes and require explicit reselection before launch. Handle missing paths and existing chats conservatively. Test unchanged, retargeted, broken and protected links with disposable folders.

## 5. Medium — A completed turn can still appear to be running after reconnect

I injected a failure only in the final idle write. The store contained a completed `turn-end` and still reported running. [Finalization](src/turn.ts#L113-L132) publishes the end, removes the handle and attempts the status update separately. The [live page](../web/src/chat-state.ts#L129-L136) marks the chat idle. A reconnect gets the stale status from [init](src/chat-service.ts#L71-L74), leaving a Stop button with no active turn.

**Fix and test.** Commit terminal event and idle status together before publishing. Report failed persistence and recover an interrupted turn exactly once. Apply the same pairing to prompt and running status, and to session events and ids. Inject a failure into each write and compare live, reconnected and restarted views.

## 6. Medium — A successful turn can erase its session id

With a saved session, a synthetic adapter recognized a missing-session phrase on stderr. The stand-in exited successfully. The server cleared the id, emitted a lost-session error and recorded a completed turn. [Exit handling](src/turn.ts#L57-L76) checks accumulated diagnostics even for success or user Stop. The next prompt starts without the earlier context.

**Fix and test.** Require evidence of a failed resume before clearing an unchanged id. Keep CLI-specific matching in adapters. Test successful retries with stale diagnostics, Stop, a genuine missing session and a replacement id.

## 7. Medium — Full history can exceed the socket queue budget in one write

By inspection, [open-chat](src/chat-service.ts#L62-L63) reads the entire history synchronously. The [reply](src/server.ts#L56-L60) serializes it as one message. [Socket send](src/web-socket.ts#L82-L87) checks the existing queue before adding the frame. Even an empty queue can accept a history larger than the 64 MiB threshold. A subsequent live event can trigger disconnection while the history is draining.

**Fix and test.** Page by sequence and encoded size, handle oversized individual events and account for the next frame before writing. Respect backpressure. Test a large transcript and slow reader while a second chat streams. Verify bounded memory, responsive Stop and ordered replay without gaps.

## 8. Medium — The linked command can accept an incomplete build

A temporary build with entry files referring to a missing browser bundle and missing server module returned `current`. [Build detection](src/build-state.ts#L14-L25) checks a few entry files and modification times. The [launcher](bin/urakle.js#L13-L23) skips rebuilding and can fail on import or serve a page without its script.

**Fix and test.** Record required outputs after a successful build and verify them before launch. Test missing nested modules, deleted hashed assets and interrupted builds. Ensure a clean, unchanged installation still starts without rebuilding.

## Verification

All 84 server tests passed with `node --conditions=development --test "apps/server/src/*.test.ts"` on macOS arm64 with Node 26.15.1. Coverage included HTTP, WebSocket, browser opener, shutdown and Vite integration. Additional checks used loopback connections, temporary directories, disposable SQLite databases, injected failures and Node stand-ins. No real agent CLI or desktop browser was launched. Linux and separate-process contention remain unverified.
