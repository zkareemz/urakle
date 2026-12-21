# 23 — Select a model and effort when creating a chat

**Depends on:** 08, 09, 10, 12, 13, 20, 22

## Do
- Offer the selected profile's models and the chosen model's effort levels in New chat. Preselect reported defaults. Validate choices on the server.
- Persist choices in SQLite on the chat and in each turn's event log. Show them in the chat and history. Keep older chats readable. No additional terminal or file logging.
- Apply the saved choices to first and resumed turns through the adapters. Override matching profile arguments and preserve the rest.

## Done when
- Test selection, invalid combinations, defaults, migration, history replay and CLI arguments. Check the form and reopened chats in a browser.
- Update documentation and pass build, typecheck and tests.
