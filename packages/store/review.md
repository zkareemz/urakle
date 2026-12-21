# Code review of `@urakle/store`

Reviewed `5f1d9bb` against [task 08](../../tasks/08-store.md). Scope covers SQLite startup, migrations, event storage, recovery and the server's use of the Store interface.

## 1. High — Opening a second store changes live chats to idle

I marked a chat running in store A, then opened store B on the same file. A immediately read idle. [Startup recovery](src/sqlite-store.ts#L27-L37) assumes every running chat was abandoned. By inspection, two servers can then start concurrent turns in the same chat. The [busy-port fallback](../../apps/server/src/server.ts#L81-L88) permits a second listener and the [turn check](../../apps/server/src/chat-service.ts#L88-L96) uses a process-local map.

**Fix and test.** Acquire one server owner per database before migration and recovery. Reject a second owner clearly or direct it to the existing server. Test simultaneous opens, aliases of the same file, independent files and restart after owner death. Preserve [recovery after a genuine shutdown](src/sqlite-store.test.ts#L152-L162).

## 2. High — A turn can lose its resume id or end event

The [Store interface](src/store.ts#L11-L20) exposes separate writes for related state. I reproduced an interruption by closing after the [session event](../../apps/server/src/turn.ts#L100-L110) and before the session id update. Reopening yielded an idle chat with user and session events, no saved resume id and no turn end. The [prompt](../../apps/server/src/turn.ts#L41-L43) and [turn end](../../apps/server/src/turn.ts#L113-L119) also commit separately from their status changes.

**Fix and test.** Add transactional operations for each event and its associated metadata. Publish after commit. Once ownership is established, close interrupted turns exactly once with an explicit failure. Inject errors between paired writes, then restart twice. Assert the event and metadata agree and every accepted prompt has exactly one end.

## 3. Medium — New history files can be readable by other local users

[Directory and file creation](src/sqlite-store.ts#L27-L29) rely on system defaults. In a disposable directory I observed mode `0755` on the new parent and `0644` on the SQLite file. Other local users could read stored prompts and tool output if ancestor permissions and access controls allow traversal. The probe used a private temporary ancestor.

**Fix and test.** Create new private app-data directories and database files with owner-only permissions. Check SQLite side files too. Warn about permissive existing locations without silently changing a user-managed parent. Test creation under permissive and restrictive umasks.

## 4. Medium — One malformed event can block all history

After replacing one body with invalid JSON in a disposable database, [listEvents](src/sqlite-store.ts#L94) threw and returned no history. [Decoding](src/sqlite-store.ts#L120-L129) also casts parsed data without checking event fields or comparing the [stored type](src/migrations.ts#L15-L22). This is a recovery risk for damaged or incompatible records.

**Fix and test.** Validate each row, flag the affected sequence and preserve surrounding events and original data. Test invalid JSON, mismatched types, missing fields and unknown future events. Keep live-only events out of replay.

## 5. Medium — History reads grow with the full transcript

The [query](src/sqlite-store.ts#L54-L56) and [server caller](../../apps/server/src/chat-service.ts#L83-L86) load and parse all rows synchronously. Two opening events and 10,000 text events of 1,024 ASCII characters produced over 11 MB of serialized events in one read. Large histories can delay unrelated chats.

**Fix and test.** Page by sequence using the existing primary key, cap bytes and handle oversized individual results. Verify stable ordering and no omissions while appending during replay. Test replacements crossing page boundaries and measure latency for another active chat.

## 6. Low — Rollback can hide a migration failure

A synthetic migration using `INSERT OR ROLLBACK` with a duplicate primary key caused SQLite to roll back automatically. The [transaction helper](src/transaction.ts#L9-L11) then reported `cannot rollback - no transaction is active`, obscuring the original constraint error. The previous schema version remained intact. The current initial migration does not use this clause.

**Fix and test.** Preserve the original exception when rollback also fails. Extend [migration tests](src/migrations.test.ts#L40-L44) to check the original error and schema version in both automatic and explicit rollback cases.

## Verification

All 14 store tests passed on macOS arm64 with Node 26.15.1. Additional probes used in-memory and disposable SQLite databases. Concurrent server launches and actual crash timing were assessed through code inspection.
