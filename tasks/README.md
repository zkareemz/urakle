# urakle tasks

Implementation of `../plan.md`, split into chunks of about one session each.
Do them in order; each task lists what it depends on and when it counts as done.

Status: `[ ]` todo, `[~]` in progress, `[x]` done.

- [ ] 01 — Workspace scaffold
- [ ] 02 — `@urakle/protocol`
- [ ] 03 — `@urakle/config`
- [ ] 04 — `@urakle/runner`
- [ ] 05 — Capture agent JSON samples (fixtures)
- [ ] 06 — `@urakle/detect` + Claude detector
- [ ] 07 — `@urakle/adapters` + Claude adapter
- [ ] 08 — `@urakle/store`
- [ ] 09 — Server app
- [ ] 10 — Web app
- [ ] 11 — `urakle` start command + end-to-end check with Claude (checkpoint)
- [ ] 12 — Codex detector + adapter
- [ ] 13 — agy detector + adapter

## Rules for every task
- Follow the "Product rules" in `../plan.md`: nothing specific to one user or machine in code.
- One capability per package; packages only use each other's public `index.ts`.
- Flat dependencies: packages depend on `protocol` at most (`runner` on nothing); only apps combine packages and pass values (paths, profiles) in.
- Finish with: it builds, its check passes, `../README.md` and `../GLOSSARY.md` updated if needed, status updated here.
