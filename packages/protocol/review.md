# Code review of `@urakle/protocol`

Reviewed `5f1d9bb`. The package exports shared types only, as [task 02](../../tasks/02-protocol.md) requires. Keep runtime checks in the apps. The first two findings affect user work.

## 1. High — Send cannot be reconciled after a connection loss

[Send and error messages](src/index.ts#L57-L77) carry no request id. The [stored prompt](src/index.ts#L36) has no link to its sender. [MessageInput](../../apps/web/src/message-input.tsx#L16) clears the draft after a [local socket write](../../apps/web/src/connection.ts#L44-L47). The [server](../../apps/server/src/chat-service.ts#L88-L96) can still reject the prompt when another tab starts a turn. A disconnect after acceptance makes retry ambiguous. Repeating the prompt can repeat an auto-approved action.

**Fix and test.** Assign an id per submission, persist it with the prompt, echo it on acceptance or rejection and deduplicate by chat and id. Preserve pending drafts until acceptance. Test a rejected second tab, disconnect on either side of commit, and two deliberate submissions with identical text and different ids. This finding follows from code inspection.

## 2. High — A new server message can break an older tab

Reproduced with a fake socket delivering `{"type":"future-message"}`. The [browser parser](../../apps/web/src/connection.ts#L86-L93) casts any object containing a type to [ServerMessage](src/index.ts#L65-L77). The [reducer](../../apps/web/src/chat-state.ts#L70-L103) then returns undefined, leaving the app without state. The handshake has no way to detect incompatible versions.

**Fix and test.** Validate required fields before dispatch. Preserve state on unknown optional notifications and show a reload prompt on incompatible required messages. Define compatibility in hello and init before changing required fields. Test unknown types, incomplete init, and an older client reconnecting after a server upgrade.

## 3. Medium — Tool input can disappear on the wire

[Tool calls](src/index.ts#L30) require an input key but allow any value. The [store test](../store/src/sqlite-store.test.ts#L122-L125) explicitly allows undefined. I verified the [store](../store/src/sqlite-store.ts#L121-L129) restores the key and the next JSON round trip drops it. Current consumers tolerate a missing value. A stricter reader could reject valid historical calls.

**Fix and test.** Define the JSON value type and choose a representation for absent input, such as an optional field. Cover missing, null, false, zero and nested values through both storage and wire serialization. Reject unsupported values before persistence.

## 4. Low — History permits live events

[History](src/index.ts#L75) accepts all chat events, including deltas and statuses. The [store](../store/src/store.ts#L3) excludes them on write and the [browser](../../apps/web/src/chat-state.ts#L139-L141) filters them again. This is a contract gap. I found no live events saved by the current store.

**Fix and test.** Export a shared stored event type excluding live kinds. Use it for history and store reads. Add compile-time assertions that deltas and statuses are legal in live messages and rejected in history.

## Verification

All 38 tests across the browser connection, chat state and SQLite store suites passed. Additional checks used a fake socket and an in-memory database. No real agent or browser was launched.
