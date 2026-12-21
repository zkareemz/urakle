# urakle tasks

Implementation of `../plan.md`, split into chunks of about one session each.
Do them in order; each task lists what it depends on and when it counts as done.

Status: `[ ]` todo, `[~]` in progress, `[x]` done.

- [x] 01 — Workspace scaffold
- [x] 02 — `@urakle/protocol`
- [x] 03 — `@urakle/config`
- [x] 04 — `@urakle/runner`
- [x] 05 — Capture agent JSON samples (fixtures)
- [x] 06 — `@urakle/detect` + Claude detector
- [x] 07 — `@urakle/adapters` + Claude adapter
- [x] 08 — `@urakle/store`
- [x] 09 — Server app
- [x] 10 — Web app
- [x] 11 — `urakle` start command + end-to-end check with Claude (checkpoint)
- [x] 12 — Codex detector + adapter
- [x] 13 — agy detector + adapter
- [x] 14 — [Static web preview](14-web-preview.md)
- [x] 15 — [Web redesign](15-web-redesign.md)
- [x] 16 — [Agent limits panel](16-agent-limits.md)
- [x] 17 — [Agent logos](17-agent-logos.md)
- [x] 18 — [Refresh agent limits without a turn](18-usage-refresh.md)
- [x] 19 — [Cross-platform installation and release](19-installation-and-release.md)

Leftovers from finished tasks are in [`OPEN.md`](OPEN.md).

## Rules for every task
- Follow the "Product rules" in `../plan.md`: nothing specific to one user or machine in code.
- One capability per package; packages only use each other's public `index.ts`.
- Flat dependencies: packages depend on `protocol` at most (`runner` on nothing); only apps combine packages and pass values (paths, profiles) in.
- Finish with: it builds, its check passes, `../README.md` and `../GLOSSARY.md` updated if needed, status updated here.
