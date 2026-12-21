# 19 — Cross-platform installation and release

**Depends on:** 04, 06, 11

## Do
- Add Windows runtime support: `PATH` and `PATHEXT` binary lookup and `.cmd`/`.bat` execution in `@urakle/detect`, `taskkill` process-tree termination and `.cmd`/`.bat` execution in `@urakle/runner`, Windows browser opening in `@urakle/server`, and a cross-platform `start` script.
- Support `--version` and `--help` on the `urakle` CLI, and allow `apps/server/bin/urakle.js` to run directly from a prebuilt release package without TypeScript sources or `pnpm`.
- Add a release packager (`pnpm pack:release`) that builds a self-contained `urakle` tarball with bundled `@urakle/*` packages and built web assets, ready for GitHub Releases, Homebrew, and npm (`npx urakle` / `npm install -g urakle`).
- Add `install.sh` (macOS and Linux), `install.ps1` (Windows), Homebrew formula generation, and GitHub Actions CI and release workflows.

## Done when
- Build, typecheck, and all unit and packaging tests pass, including local smoke tests of `install.sh` and the packaged CLI.
- `README.md`, `GLOSSARY.md`, `plan.md`, `tasks/OPEN.md`, and `LICENSE` are updated.
- Public repositories, Homebrew tap, and initial GitHub Release are published and verified.
