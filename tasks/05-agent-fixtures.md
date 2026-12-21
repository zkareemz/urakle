# 05 — Capture agent JSON samples (fixtures)

**Depends on:** 01

Real output from each CLI, saved so adapters can be written and tested without calling the agents.

## Do
- In a throwaway folder, run one small prompt that triggers a tool call (e.g. run `echo hi`, then reply) for each CLI:
  - Claude: `-p --output-format stream-json --verbose --include-partial-messages`, plus a resume turn.
  - Codex: `exec --json --skip-git-repo-check`, plus `exec resume <id>`.
  - agy: `-p --output-format stream-json`, plus `--conversation <id>`.
- Also capture a prompt that starts with `-` to confirm how each CLI handles it.
- Save to `packages/adapters/fixtures/<agent>/*.jsonl`; record CLI versions in a `VERSIONS.md`.
- Strip anything personal (paths, account ids, tokens) before committing.

## Done when
- Fixtures for first turn + resume exist for all three agents, cleaned of personal data.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
