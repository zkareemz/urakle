# 13 — agy detector + adapter

**Depends on:** 05, 06, 07, 11

## Do
- Detector: binary on `PATH`, version.
- Adapter: `-p <prompt> --output-format stream-json`, skip-permissions flag, `--conversation <id>` on follow-ups.
- Map agy events to `AgentEvent`s.
- Later (not now): agy's stdin `--input-format stream-json` mode for one long-lived process per chat.

## Done when
- Fixture tests pass; two-turn smoke run in the browser works.
- No changes needed in server or web.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
