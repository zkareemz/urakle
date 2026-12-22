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
- [x] 20 — [Web app refresh](20-web-app-refresh.md)
- [x] 21 — [Markdown in agent replies](21-agent-markdown.md)
- [x] 22 — [Discover models and effort levels](22-agent-models.md)
- [x] 23 — [Select a model and effort when creating a chat](23-chat-model-selection.md)
- [x] 24 — [Chat details in the sidebar](24-sidebar-chats.md)
- [x] 25 — [Model and effort below chat titles](25-sidebar-model-label.md)
- [x] 26 — [Agent and model in the chat header](26-chat-header.md)
- [x] 27 — [Delete a chat](27-delete-chat.md)
- [x] 28 — [Skills in the message box](28-skills-menu.md)
- [~] 29 — [Files in the message box](29-file-mentions.md)

Leftovers from finished tasks are in [`OPEN.md`](OPEN.md).

## Rules for every task
- Follow the "Product rules" in `../plan.md`: nothing specific to one user or machine in code.
- One capability per package; packages only use each other's public `index.ts`.
- Flat dependencies: packages depend on `protocol` at most (`runner` on nothing); only apps combine packages and pass values (paths, profiles) in.
- Finish with: it builds, its check passes, `../README.md` and `../GLOSSARY.md` updated if needed, status updated here.
