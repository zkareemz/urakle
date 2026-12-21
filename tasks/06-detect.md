# 06 — `@urakle/detect` + Claude detector

**Depends on:** 02 (not `config`: the server passes user profiles in)

## Do
- `Detector` interface: `kind`, `detect()` → `{ found, binaryPath, version }`.
- Registry: `registerDetector()`, `detectAll()` (runs all, never throws on one failure).
- Claude detector: find binary on `PATH` (no hard-coded install paths), read `--version`.
- `availableProfiles(userProfiles)`: one default profile per detected agent + the given user profiles whose binary exists.

## Done when
- Tests with a fake `PATH` folder: found, not found, broken binary; user profiles merged and filtered.
- Running it on a real machine lists Claude if installed.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
