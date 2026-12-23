# AGENTS.md

Instructions for AI coding agents working in this repository.

## What this is
urakle: a local app that runs AI coding agent CLIs (Claude Code, Codex, agy, …) and shows their chats in a browser. It is the core of a product shipped to many users. See `README.md`.

## Read first
- `plan.md`: goals, product rules, scope. The source of truth; if a task disagrees with it, stop and ask.
- `known-limits.md`: accepted risks and known gaps.
- `GLOSSARY.md`: use these terms in code, docs and messages.

## Working with the user
- Be minimal and brief when communicating.
- Ask one question at a time; wait for the answer before asking the next.
- Don't assume or guess: find evidence (code, docs, running the tool) or ask.

## Workflow for a task
1. Read what `plan.md` and `known-limits.md` say about it.
2. Implement only what the task asks for; note anything extra as a suggestion instead.
3. Build, typecheck and tests pass.
4. Update `README.md`, `GLOSSARY.md` and `known-limits.md` if the task changed what they describe.
5. Summarize what changed and anything left open.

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
- Tests never call real agent CLIs. Ask the owner before each manual run with one, because it uses their accounts. Adapters are tested against fixtures in `packages/adapters/fixtures/`.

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
