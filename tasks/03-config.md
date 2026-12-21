# 03 — `@urakle/config`

**Depends on:** 02

## Do
- App-data folder per OS: macOS `~/Library/Application Support/urakle`, Linux `$XDG_DATA_HOME/urakle` (or `~/.local/share/urakle`), Windows `%APPDATA%\urakle`; override with `URAKLE_HOME`.
- Load optional `config.json` from that folder: extra profiles, default working folder, port.
- Validate config; on bad input, fail with a clear message naming the field.
- Expose: `paths()`, `loadConfig()`, `userProfiles()`.

## Done when
- Unit tests cover: default paths per platform, `URAKLE_HOME` override, missing config, invalid config.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
