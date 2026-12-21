# 01 — Workspace scaffold

**Depends on:** nothing

## Do
- `git init`, `.gitignore` (node_modules, dist, app data never in repo).
- Root `package.json` (private, `engines.node >= 22.18`), `pnpm-workspace.yaml` with `apps/*` and `packages/*`.
- Shared `tsconfig.base.json`: strict, ES modules, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `rewriteRelativeImportExtensions` (imports use `.ts`; build emits `.js`).
- Empty package folders with `package.json` + `src/index.ts`, named `@urakle/<name>`:
  protocol, config, runner, detect, adapters, store; apps `server`, `web`.
- Package `exports`: a `development` condition pointing to `src/index.ts` for dev and tests, `default` → `dist/index.js` for the build.
  - Node ignores custom conditions by default: `dev` and `test` scripts run node with `--conditions=development`.
  - `tsconfig.base.json` sets `"customConditions": ["development"]` (needs `moduleResolution` `nodenext` or `bundler`), so tsc resolves sources before any build exists.
  - Vite (web app) gets the same via `resolve.conditions` if it imports anything beyond types.
- Root scripts: `build`, `typecheck`, `test`, `dev`, `start` (placeholders where needed).

## Decide here: how TypeScript runs in dev and tests
- First choice: Node's built-in type stripping + `node --test` (no extra tool).
- Prove it: two packages, one imports the other through the workspace, both with a test; run `pnpm test`.
- If workspace imports or ESM resolution break, switch to `tsx` and record why in this file.
- Rule that follows either way: no TS-only runtime syntax (enums, namespaces, parameter properties).

## Done when
- `pnpm install`, `pnpm -r typecheck` and `pnpm test` pass, including the cross-package proof.
- `README.md` and `GLOSSARY.md` updated if this task added or changed anything they describe (new terms, commands, config, layout, status).
