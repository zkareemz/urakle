# 18 — Refresh agent limits without a turn

**Depends on:** 04, 12, 13, 16, 17

## Do
- Read each profile's account limits with CLI control requests or a usage subcommand. Never send a prompt or start a model turn for a refresh.
- Refresh in the background while the UI is connected. Bound each check, share it across tabs and keep readings separate from chat history.
- Show the reported short-term and weekly windows, reset times and separate model groups. Keep live turn updates and distinguish unavailable data from zero.

## Done when
- Verify the account requests in a throwaway folder and test sanitized fixtures, failures, profile isolation, reconnects and grouped readings.
- Check the panel, document the sources and limitations, and pass build, typecheck and tests.
