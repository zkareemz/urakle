# AGENTS.md

Instructions for AI coding agents working in this repository.

## What this is
urakle: a local app that runs AI coding agent CLIs (Claude Code, Codex, agy, …) and shows their chats in a browser. It is the core of a product shipped to many users. See `README.md`.

## Read first
- `plan.md`: goals, product rules, scope. The source of truth; if a task disagrees with it, stop and ask.
- `ARCHITECTURE_AUDIT.md`, section 5: the ordered roadmap and its status. Work on one step at a time, in order, unless told otherwise.
- `known-limits.md`: accepted risks and known gaps.
- `GLOSSARY.md`: use these terms in code, docs and messages.

## Working with the user
- Be minimal and brief when communicating.
- Ask one question at a time; wait for the answer before asking the next.
- Don't assume or guess: find evidence (code, docs, running the tool) or ask.

## Workflow for a task
1. Read the roadmap step and the findings it names; check that the steps before it are marked done.
2. Mark it `[~]` in the roadmap.
3. Implement only what the step and its findings ask for; note anything extra as a suggestion instead.
4. Meet the acceptance criteria of its phase; build, typecheck and tests pass.
5. Update `README.md`, `GLOSSARY.md` and `known-limits.md` if the step changed what they describe.
6. Mark it `[x]` and summarize what changed and anything left open.

## Product rules (never break)
- Nothing specific to one user or machine in code: no personal paths, account names, usernames or fixed agent lists.
- Agents come from detection + user config profiles; data lives in the OS app-data folder (`URAKLE_HOME` overrides).
- Naming: packages `@urakle/*`, env vars `URAKLE_*`, command `urakle`.

## Architecture rules
- One capability per package, with a small interface and a registry of implementations.
- Packages import each other only through their public `src/index.ts`.
- Flat dependencies: packages depend on `@urakle/protocol` at most; `@urakle/runner` on nothing. Only `apps/*` combine packages and pass values (paths, profiles) in.
- Adding an agent = a detector + an adapter. If server or web code must change for it, fix the abstraction instead.
- No agent-specific code in `apps/server` or `apps/web`.

## TypeScript and tests
- Strict TypeScript, ES modules, relative imports with `.ts` extensions.
- Erasable syntax only: no enums, namespaces or parameter properties.
- No code comments; make the code clear through naming and structure.
- Tests with `node:test`, next to the package they test.
- Tests never call real agent CLIs; adapters are tested against fixtures in `packages/adapters/fixtures/`.

## Safety
- Never point an agent at this repo or the app-data folder as its working folder; use a throwaway folder for manual runs.
- Fixtures and commits must not contain personal data (home paths, account ids, tokens, emails).
- Do not add dependencies without a clear reason; prefer Node built-ins.

## Commands
- `pnpm install`
- `pnpm -r typecheck` (or `pnpm typecheck`)
- `pnpm test`; one file: `node --conditions=development --test <file>`
- `pnpm test:browser` (builds the app, then runs `apps/web/browser/` in Chromium with a stand-in agent; run `pnpm test:browser:install` once before)
- `pnpm build`
- `pnpm dev` (server from TypeScript sources + Vite dev server with hot reload) / `pnpm start` (build, then server, opens the browser; `--no-open` skips it)
