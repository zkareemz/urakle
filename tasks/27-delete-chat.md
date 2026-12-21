# 27 — Delete a chat

**Depends on:** 08, 09, 10, 26

## Do
- Confirm deletion of a specific chat. Remove its local chat record and event history, leaving the working folder and CLI session untouched.
- Protect running chats and notify connected tabs only after a successful deletion. Clear the deleted chat's state and selection.

## Done when
- Test persistence, active turns, errors, history paging and multiple tabs. Verify confirmation and cancellation in the browser.
- Update documentation and pass build, typecheck and tests.
