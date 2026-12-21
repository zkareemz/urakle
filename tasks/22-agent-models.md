# 22 — Discover models and effort levels

**Depends on:** 02, 07, 09, 12, 13, 18

## Do
- Discover each profile's available models and per-model effort levels on initialization. Prefer the CLI's own metadata. Never start a turn or spend tokens to discover options.
- Keep CLI details in adapters. Use the profile binary and environment in a bounded temporary-folder check and share results across tabs.
- Wait for discovery before sending the first `init`. Cache successful results until server restart and retry unavailable profiles on reconnect. Leave chat selection and turn commands unchanged.

## Done when
- Verify the sources in a throwaway folder. Test sanitized fixtures, missing metadata, profile isolation, failures and reconnects.
- Document behavior and limitations. Pass build, typecheck and tests.
