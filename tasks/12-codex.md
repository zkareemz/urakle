# 12 — Codex detector + adapter

**Depends on:** 05, 06, 07, 11

## Do
- Detector: binary on `PATH`, `--version`.
- Adapter: `exec --json`, skip-approvals flag, always `--skip-git-repo-check` (on `exec` and `exec resume`); `exec resume <id>` on follow-ups.
- Map Codex events to `AgentEvent`s; note which capabilities it lacks (e.g. live tokens).

## Done when
- Fixture tests pass; smoke run in the browser in a non-git folder works for two turns.
- No changes needed in server or web (if any were needed, fix the abstraction, not the app).
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
