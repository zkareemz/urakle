# Pre-Beta Audit, Part 3: Final Verdict & Roadmap

**Verdict: No-Go** today for the planned beta: a public install for macOS, Linux and Windows. The design is sound and needs no rewrite. Once the blockers in section 4 are closed, the verdict becomes **Conditional Go**, limited to computers with one OS account.

**Continuing in a new session? Start with [section 7](#7-what-is-left-start-here).** The verdict above and sections 1 to 4 describe version 0.4.0.

| | |
| --- | --- |
| **Revision** | `798df2d` on `main`, version 0.4.0 |
| **Inputs** | `AUDIT_PART1_ARCHITECTURE.md` (items D1–D12), `AUDIT_PART2_SECURITY_RELIABILITY.md` (AUDIT-001 to 030, tests T1–T12) |
| **Owner decisions** | 2026-12-23: access control for the local server stays out of scope, so AUDIT-001 is an accepted risk. Windows stays in the beta |
| **New here** | AUDIT-031 and AUDIT-032, both verification gaps |
| **Sizes** | **S** = one or two production files, **M** = several files in one or two modules, **L** = crosses most modules |

**What was run for this part.** Parts 1 and 2 were almost entirely static reading. For this part, a throwaway copy of the revision was typechecked, built and tested, and the disputed findings were reproduced with stand-in agents. This was on macOS with Node 26.15.1; CI uses 22.20.0. No real agent CLI, Windows or Linux machine, second OS account or browser was used. Application code was not changed.

---

## 1. Executive Summary

**Overall health: 5/10.** The rated areas in section 3 average 6.5. The score is capped because every journey goes through a local server that asks for no credential.

**Strongest design choices**

- **Real package boundaries.** There are no import cycles, and a new agent needs a detector and an adapter but no server logic.
- **Careful saving.** A prompt and its running status are saved together, repeated sends are recognised, and interrupted turns are closed on the next start.
- **Stopping agents is taken seriously.** Stop ends whole process trees, and a watchdog cleans up if the server dies.
- **Untrusted input is checked at every edge.** This covers config, WebSocket messages, stored events and CLI output.

**Top 3 beta risks**

1. **Any local program can use urakle as you** (AUDIT-001). It can read chats and start agents that run commands without asking. This is accepted for the beta, so users have to be told.
2. **Windows is unproven, and its usual Claude Code setup takes an unsafe path** (AUDIT-002, 006, 007).
3. **One slow agent CLI locks the page, Stop included, and nothing says why** (AUDIT-004, 005).

---

## 2. Beta Readiness Verdict

### No-Go

| Release scope | Today | Reason |
| --- | --- | --- |
| Public beta on macOS, Linux and Windows, on computers with one OS account | **No-Go** | Blocked by AUDIT-002, 004, 006, 007, 031, 032 |
| Shared computers, or a forwarded urakle port | **Not supported** | AUDIT-001, accepted for the beta |

### What changes the verdict

**To Conditional Go (public beta on all three systems, with the restrictions below):**

1. AUDIT-002 and 007 are fixed; T6 and the Windows part of T12 pass on Windows CI.
2. AUDIT-004 is fixed and T2 passes.
3. AUDIT-006 is closed: the core flow runs on Windows CI.
4. AUDIT-031: the manual check has passed with each real agent CLI, on macOS, Linux and Windows.
5. AUDIT-032: CI is green on the exact release commit, and one release has been installed from every channel offered.
6. The restrictions are in the README and the release notes.

**Restrictions, for as long as AUDIT-001 is open:**

- Only on computers with one OS account. Not on shared computers or remote desktop servers.
- The urakle port is not forwarded, for example over SSH, by an editor's remote session or from a container.
- Users are told that any program on the computer that can reach local ports can read their chats and start agents. That includes sandboxed programs with network access.

**To Go:** AUDIT-001 must also be fixed. The restrictions lower the risk but do not remove it, and urakle cannot enforce them.

**Until then,** the most this audit supports is a small invited trial on macOS or Linux under the same restrictions.

### Rulings on the proposed blockers

| Finding | Ruling | Why |
| --- | --- | --- |
| AUDIT-001 | **Confirmed, accepted by the owner** | Reproduced end to end. It no longer blocks the beta, but it limits where urakle may be used |
| AUDIT-002 | **Blocker, wider than reported** | It affects Claude Code's npm package on Windows, not only unusual batch files |
| AUDIT-004 (D2) | **Blocker, confirmed** | Measured at 15.1 s, and Stop waits just as long |
| AUDIT-007 | **Blocker, likely** | npm is a workaround, but this is the advertised Windows installer |
| AUDIT-006 | **Verification gap that blocks the beta** | Missing tests are not a defect, but nothing shows that the core flow works on Windows |
| AUDIT-003 | **Downgraded, fix in the same release** | The known trigger is narrow, a reload recovers and no data is lost. A missing file does give a 404; the blank page itself was not observed |
| AUDIT-005 (D3) | **Downgraded, fix with AUDIT-004** | It harms support, not users, and it is the same code |
| AUDIT-014 | **Not a blocker, Phase 0** | With AUDIT-001 accepted, these headers are the only thing that would stop another website from framing the app |
| AUDIT-010 (D1) | **Not a blocker, same release** | Parts 1 and 2 disagreed. Chats stay usable, but the README promises titles |
| AUDIT-030 (D4) | **Not a blocker, do it first** | `AGENTS.md` tells AI agents to stop if a task disagrees with `plan.md`, which no longer exists |
| D5 (unused code) | **After the beta** | It does nothing at run time. One part moves to the AUDIT-002 fix |

---

## 3. Engineering Scorecard

| Area | Score | Evidence |
| --- | --- | --- |
| Architecture | 8 | Eight modules with one-way dependencies; the friction is in `chat-service.ts` (D7) and the repeated message checks (D6) |
| Maintainability | 7 | Strict types and clear names, but the documented source of truth was deleted (AUDIT-030) |
| Security | 4 | Websites are kept out, but local programs are not (AUDIT-001, accepted); unsafe batch-file launch on Windows (AUDIT-002) |
| Data Integrity | 8 | Transactions, crash recovery and duplicate checks are tested; there is no backup before schema changes (AUDIT-015) |
| Reliability | 6 | Strong process cleanup, but one slow CLI blocks the page (AUDIT-004) and render errors are not contained (AUDIT-003) |
| Performance | Unassessed | Storage is fast (section 6); long chats in a browser and many running agents were not measured |
| Testing | 6 | All 938 tests pass on macOS, but there are no component or browser tests and Windows skips the core flow (AUDIT-006) |

Part 2 counted about 727 tests by reading the files; the test runner reports 938.

---

## 4. Fix or Verify Before Beta

### Confirmed and likely defects

#### 1. AUDIT-002 and 007: make Windows safe to launch and install (M)

**AUDIT-002, likely; not run on Windows.** Claude Code's npm package (2.1.356) now declares a native `bin/claude.exe`. npm's own generator produced a launcher for it that urakle does not recognise (`packages/runner/src/windows-command.ts:10`), so the prompt goes through `cmd.exe`:

- A line break probably cuts the prompt. The note about named agents has many lines, so it would be lost as well.
- Text after a `"` may run as a command.

Codex's npm package is a Node script and takes the safe path, as does a directly installed `claude.exe`.

**AUDIT-007, likely.** The installer writes the install path in ASCII, so it fails for user names such as `José`.

**Release criteria**

- [x] Launchers that point to an `.exe` are resolved and started directly. Batch files that cannot be resolved are refused with a message naming `binaryPath`.
- [x] The unused copy of this code in `packages/detect` is deleted, not patched (part of D5).
- [x] Prompts with line breaks, `"`, `&`, `%` and `^` arrive unchanged on Windows CI (T6).
- [x] Installing into a non-ASCII folder works from `cmd.exe` and PowerShell (T12).

#### 2. AUDIT-004: do not wait for agent CLIs (M, with AUDIT-005)

**Confirmed, measured with one CLI that never answers.** The page got its data after 15.1 s, and again after 15.1 s on a reconnect. A Stop sent right after the reconnect took effect only after 15.1 s. A page reload takes the same path. The only faster way to stop an agent is Ctrl+C in the terminal, which stops all of them.

This matters more than its Medium rating suggests: agents act without asking, so Stop is the main safety control in the page.

**Release criteria**

- [x] With a CLI that never answers, `init` arrives within 1 s and the other profiles work (T2).
- [x] Stop works right after a reload or reconnect.
- [x] A failed check is not repeated on every connection. It prints one line with the profile and reason, secrets masked, and shows a note in New chat (AUDIT-005).

### Verification gaps

| # | ID | What is unknown | Release criteria |
| --- | --- | --- | --- |
| 3 | AUDIT-006 (closed 2026-12-23) | Whether starting, streaming, Stop and resuming work on Windows. They do, with a stand-in agent; step 2.4 lists two smaller gaps | The core flow runs on Windows CI with a stand-in agent, and no agent process survives Stop |
| 4 | AUDIT-031 (new) | The deleted notes say no real agent CLI was ever run on Linux or on a Windows desktop. No later run is recorded | On macOS, Linux and Windows, with each real CLI: one turn, a follow-up, Stop, a signed-out attempt, a long prompt and one task for a named agent. Record the CLI versions. The task helper's quoting has never been tried on Windows |
| 5 | AUDIT-032 (new) | Whether CI is green on this commit, and whether the npm and Homebrew steps run or are skipped silently (`release.yml:47-50`). GitHub and npm were not checked | CI green on the release commit; one install from each channel offered, plus an upgrade from 0.4.0 that keeps old chats |

### Accepted risk: AUDIT-001, the local server has no access control

**Reproduced.** A client without an `Origin` header and without any credential connected to `/ws`, listed the chats, created one in a folder of its choice and had a stand-in agent run there. Foreign origins, other local ports and foreign hosts were refused with 403, so websites cannot do this.

`/agent-tasks` is no better protected. The chat id it relies on is in the process list, because the prompt and the task helper's command are passed as arguments (AUDIT-008). A task was started with an id read from `ps`.

Not tried from a second OS account. The server has no check that would tell accounts apart.

**Accepting it still needs these before the beta:**

- [x] The README's safety section states the restrictions from section 2, and that prompts are visible in the process list while a turn runs.
- [x] The sentence that the database is "readable only by you" (`README.md:200`) says that this covers the file, not the running server.
- [x] The known-limits file records the decision and when to revisit it (section 6).

### Same release, not blockers

These are cheap and beta users will notice them: AUDIT-003 (render errors), AUDIT-005 (reasons for failed checks), the size check from AUDIT-008, AUDIT-010 (chat titles), AUDIT-016 and AUDIT-017 (storage errors), AUDIT-030 (dead links).

---

## 5. Phased Refactoring Roadmap

```
Phase 0 ──► Phase 1 ──► Phase 2 ──► public beta ──► Phase 3
```

Phases 0 to 3 are done, except for step 2.9. Section 7 lists what is left.

Each row should be its own pull request. `[x]` means done, `[~]` means started; steps without a mark are open.

### Phase 0: containment and security fixes

| Step | Findings | Modules | Effort |
| --- | --- | --- | --- |
| `[x]` 0.1 Restore a short `plan.md` and a known-limits file with both owner decisions; fix the links and the "proof of concept" line | AUDIT-030 | docs | S |
| `[x]` 0.2 State the restrictions in the README | AUDIT-001 | docs | S |
| `[x]` 0.3 Start `.exe` launchers directly, refuse batch files that cannot be resolved, delete the unused copy; write T6 first | AUDIT-002, part of D5 | `packages/runner`, `packages/detect`, CI | M |
| `[x]` 0.4 Send the security headers | AUDIT-014 | `static-files.ts` | S |

- **Acceptance:** T6 passes on Windows CI. The headers are on every page and file, with code blocks and the WebSocket still working. The README and `AGENTS.md` have no dead links.
- **Rollback:** each step can be reverted alone and none changes stored data. Reverting 0.3 reopens the unsafe launch path, so prefer fixing it forward.

**Status, 2026-12-23:** done. T6 passed on Windows CI. Notes for later steps:

- **0.3 also covers pnpm launchers, and npm launchers with Node options.** They took the unsafe path as well. The resolver was checked against launchers written by seven released versions of npm's and pnpm's generators.
- **2.1:** a refused batch file gives its reason in the chat, but its missing models, limits and skills stay unexplained until AUDIT-005 is fixed.
- **2.9:** CI on `main` was red for the 0.4.0 release commit because GitHub had no macOS runner free, not because a test failed. Rerun it before a release (AUDIT-032).

### Phase 1: regression protection

| Step | Protects | Modules | Effort |
| --- | --- | --- | --- |
| `[x]` 1.1 Browser tests T4 (create, send, stream, Stop, reload) and T5 (connection cut while sending) | Core journey, all of Phase 3 | `apps/web`, CI | M |
| `[x]` 1.2 T2 (CLI that never answers) and T3 (render error), written to fail for now | AUDIT-003, 004 | `apps/server`, `apps/web` | S |
| `[x]` 1.3 Run the core flow on Windows CI with a stand-in agent, then move the skipped tests over | AUDIT-006 | CI, `apps/server`, `packages/runner` | M |
| `[x]` 1.4 Pin the pnpm version; require typecheck, build and tests on all three systems before merging | Every later step | `package.json`, CI | S |

- **Decision needed first:** 1.1 adds a browser test tool as a development dependency. It is justified, because the message box is the least protected part of the main journey.
- **Do 1.3 early.** It is the step most likely to uncover new defects, and Windows now decides the date of the whole beta.
- **Acceptance:** T4 and T5 pass on today's behaviour; T2 and T3 fail for the expected reason. Merge those two together with their fixes, so that `main` stays green.
- **Rollback:** tests and CI only. Remove a flaky test instead of retrying it.

**Status, 2026-12-23:** done. Notes for later steps:

- **T2 and T3 are on `main` as `todo` tests,** so they run and fail without turning CI red. They were tried against throwaway fixes and passed. Nothing reports a `todo` test that starts to pass: 2.1 and 2.5 must remove the mark (`failsUntilInitIsImmediate`, `failsUntilFixed`).
- **1.1:** the browser tool is `playwright-core`, run by `node:test` in `apps/web/browser`, on Linux CI only. T4 does not check chat titles or the half-written reply after Stop, because AUDIT-010 and AUDIT-009 change them.
- **1.3:** the Windows job runs all tests. Those that cannot work on Windows are skipped with the reason.
- **1.4:** a GitHub ruleset on `main` requires the three CI jobs: Linux, Windows and the browser tests. macOS was left out on 2026-12-23, because GitHub often has no macOS runner free; the tests run there by hand. Admins can bypass the ruleset. A renamed CI job must be renamed in it too.
- **2.4:** the Windows tests found two gaps, kept as `todo` tests on Windows (`failsOnWindows` in `run.test.ts`):
  - When urakle is force-killed or exits without stopping its agents, the agent ends, but a helper that it started detached keeps running.
  - Arguments that are too long give "Could not start the command (ENAMETOOLONG)" instead of saying what is too long. Step 2.6 covers the message box, not this text.

### Phase 2: launch blockers and reliability

| Step | Findings | Modules | Effort |
| --- | --- | --- | --- |
| `[x]` 2.1 Send `init` at once, models later; report failed checks | AUDIT-004, 005 | `server.ts`, `models.ts`, `profile-query.ts`, `limits.ts`, `skills.ts`, protocol, web | M |
| `[x]` 2.2 Keep a named agent's saved model while the list is missing | AUDIT-011 | `settings-view.tsx`, `chat-service.ts` | S |
| `[x]` 2.3 Stop writing the full path into the Windows launcher | AUDIT-007 | `install.ps1` | S |
| `[x]` 2.4 Fix what the Windows tests uncover | AUDIT-006 | depends on the findings | Unknown until 1.3 |
| `[x]` 2.5 Contain render errors | AUDIT-003 | `apps/web` | S |
| `[x]` 2.6 Refuse messages that are too long before saving them | AUDIT-008 (first part) | `chat-service.ts` | S |
| `[x]` 2.7 Set chat titles from the first prompt | AUDIT-010 | `chat-service.ts`, `packages/store` | S |
| `[x]` 2.8 Show the real storage error; do not shut down on a failed read | AUDIT-016, 017 | `packages/store`, `chat-service.ts` | S |
| `[~]` 2.9 Run the release checks on all three systems | AUDIT-031, 032 | none | M |

2.2 follows 2.1 directly: once models arrive late, "no list yet" becomes a normal state, and editing an agent in that moment would drop its model. 2.6 matters most on Windows, where the limit is about 32,000 characters.

- **Acceptance:** the release criteria in section 4; T2, T3, T7 and T12 pass.
- **Rollback:** each step can be reverted alone, and none changes the database schema. Titles use an existing column. The late model list should be a new message type, which older pages skip.

**Status, 2026-12-23:** done, except for 2.9. Notes:

- **2.3 and 2.4** passed on Windows CI. It installs from Windows PowerShell and PowerShell 7 into a folder named `José عربي`, twice, and starts urakle from `cmd.exe` and both PowerShells.
- **2.3:** with a separate `URAKLE_BIN_DIR` the launcher still needs the full path, so `install.ps1` refuses a non-ASCII install folder there.
- **2.4:** the message for arguments that are too long is fixed. A detached helper that outlives a force-killed urakle stays a known limit: the fixes considered could open console windows or stop an unrelated process.
- **2.6** has its own limit per system. The older limit for attached task results is lower and would have refused messages that work today.
- **T12:** upgrading an `install.sh` install from 0.4.0 kept its chat on macOS.

**Left for 2.9:**

- [x] CI is green on the release commit: `release.yml` releases only after CI has passed on it. `pnpm test` passed on a Mac for 0.5.0; repeat it before raising the minor or major version.
- [x] npm, kept for the beta: `release.yml` publishes as a trusted publisher. 0.5.1 was the first version published that way, on 2026-12-23. No token is stored; npm ends direct publishing with tokens in January 2027. A new version can take a few minutes to show up on npm.
- [x] Homebrew, kept for the beta: `release.yml` updates the tap with a deploy key of the tap, stored here as the secret `HOMEBREW_TAP_DEPLOY_KEY`. 0.5.1 was the first version published that way.
- [ ] Install from each channel that stays, and upgrade from 0.4.0 on Linux and Windows. Old chats are still there. Done for 0.5.0 with `install.sh` on macOS only. On macOS, `npx urakle --version` also prints 0.5.1; nothing more was tried from npm or Homebrew.
- [ ] On macOS, Linux and Windows, with each real CLI (record its version): one turn, a follow-up, Stop, a signed-out attempt, a long prompt, and one task for a named agent. On macOS the first turn, the follow-up and the long prompt were tried through the adapters and the runner, not in the app.
- [x] The restrictions from section 2 are in the release notes. Every release gets them from `.github/release-notes.md`.

**During the beta:** AUDIT-013, 009, 012 and 018 to 029 are done, see section 7. Only the recorded real run for AUDIT-009 is open.

### Phase 3: structural refactoring

Start once T4 and T5 have been stable and the beta's first fixes are out.

| Step | Findings | Modules | Effort |
| --- | --- | --- | --- |
| `[x]` 3.1 Copy the database before schema changes; explain how to recover | AUDIT-015 (D12) | `packages/store`, `run.ts` | S |
| `[x]` 3.2 Remove the remaining unused code | D5 | `packages/detect`, protocol, others | S |
| `[x]` 3.3 Keep message checks and shared constants in one place | D6 | `packages/protocol`, server, web, store | M |
| `[x]` 3.4 Split running turns and prompt building out of `chat-service.ts` | D7 | `apps/server` | M |
| `[x]` 3.5 Move the `/command` rule into the adapters; share the helper's texts | D10 | `packages/adapters`, `apps/server` | S |
| `[x]` 3.6 Split the message box and add selectors | D8 | `apps/web` | M |
| `[x]` 3.7 Send prompts over stdin | AUDIT-008 (second part) | `packages/adapters`, `turn.ts` | M |

- **Order:** 3.3 before 3.4, so that the split does not carry duplicate checks along. 3.4 before approving actions in the browser, which needs both. 3.1 must ship no later than the first new migration.
- **3.7** depends on each CLI accepting prompts over stdin, which was tested first. See the status below.
- **Acceptance:** no change in behaviour in 3.2 to 3.6, and T4 and T5 pass without edits. For 3.1, T10 passes.
- **Rollback:** revert one step at a time. After any migration, older versions refuse the database, so rolling back then means restoring the copy from 3.1.

**Status, 2026-12-23:** all steps are done. CI passes on Linux, macOS and Windows, with stand-in agents. Notes:

- **3.1** ships no migration. The schema version stays 4.
- **3.5** changes behaviour in two cases, both named in D10. A Codex message that starts with `/word` now carries task results and the agent note. A task that starts with a path, such as `/tmp/log`, now gets the agent's instructions first.
- **3.6** made the smallest fix of D8. Row 8 of section 7 did the rest: `ChatView` takes 6 props and `MessageInput` 13, and streamed text no longer re-renders the sidebar.
- **3.7** changed `plan.md`: prompts now go over stdin with all three CLIs. The length limit now belongs to the agent (900,000 bytes, agy 180,000), because agy cuts longer messages without an error. Results attached to a message can now be as long on Windows as elsewhere. The task helper's command still shows the chat id in the process list. Real CLIs were tried over stdin on macOS only; Linux and Windows belong to 2.9.

---

## 6. What to Leave Alone / Post-Beta

urakle sends no usage data, so these signals can only come from beta reports. That is one more reason to ship AUDIT-005 first, and to ask for the terminal output in the report template.

**Storage is safe to leave alone.** Measured on a made-up database with 319,000 events (342 MB):

| Operation | Median |
| --- | --- |
| Open the database at start | 142 ms |
| Check for a duplicate send, chat with 20,000 events | 4.6 ms |
| List the tasks of that chat | 3.8 ms |
| Read its full history | 30 ms |

| Leave alone | Revisit when |
| --- | --- |
| Index on events (D11), SQLite write-ahead log | Opening the database takes over 1 s, or chats stall while several agents stream |
| Loading and rendering the whole history (part of D9) | Users report slow scrolling or typing in long chats |
| Listing skills each time a chat opens (part of D9) | Switching chats is slow, or a provider limits the checks |
| `packages/runner` process cleanup | Only for a reproducible bug, such as an agent that survives Stop |
| The hand-written WebSocket | urakle must serve anything other than this computer |
| Task results kept only in memory | Users lose results in restarts and cannot work from the sub-chat |
| `model-args.ts` and its branch per CLI style | A fourth style is needed |
| The flat `apps/server/src` folder | After step 3.4, if it is still hard to navigate |
| A state library, message broker or hosted backend | No current reason. A hosted version would need a new security design |
| The `docs/` site | Its content misleads users; it was only sampled |

### Do not leave alone for long

**Access control for the local server (AUDIT-001).** Revisit it before leaving beta, or as soon as someone wants to use urakle on a shared or remote computer. Part 2's proposed fix would then need three corrections:

- **Do not pass the helper's secret through the environment.** The deleted `plan.md` notes that agy can run through a shared server, so the environment may not reach its shell. Use a private file in the app-data folder and pass only its path.
- **Do not put the secret in the address that urakle opens.** `open-browser.ts:19-21` passes that address to another program as an argument, which other accounts can see.
- **Include the port in the cookie's name.** Browsers share cookies between all ports of `127.0.0.1`, so two running copies of urakle would overwrite each other's.

**Approving agent actions in the browser.** Today every agent acts without asking, and the README says so. If testers avoid real projects for that reason, move it to the front, after steps 3.3 and 3.4.

---

## 7. What Is Left (Start Here)

**State on 2026-12-23:** every push to `main` is released on GitHub, npm and Homebrew, starting with 0.5.1. Phases 0 to 3 are done, except for step 2.9. Rows 3 to 8 below are done too, except for the recorded real run in row 4. The public beta stays **No-Go** until rows 1 and 2 are done.

### Missing, in this order

| # | What | Finding | Who | Done when |
| --- | --- | --- | --- | --- |
| 1 | Try each real agent CLI in the app on macOS, Linux and Windows, as listed in step 2.9 | AUDIT-031 | Owner: needs the systems and accounts | The runs and CLI versions are recorded here |
| 2 | Install from npm and Homebrew, and upgrade from 0.4.0 on Linux and Windows | AUDIT-032 | Owner | Old chats are still there |
| `[x]` 3 | Pause after a number of automatic turns in a row (T11) | AUDIT-013 | Agent | T11 passes |
| `[x]` 4 | Keep Claude's half-written reply after Stop (T8). Done, except for the recorded real run that is stopped | AUDIT-009 | Owner: the real run | T8 passes |
| `[x]` 5 | A second start opens the running urakle | AUDIT-012 | Agent | |
| `[x]` 6 | Installers check checksums and swap folders safely; the actions in the workflows are pinned to commits. The release jobs already have only the rights they need, and the version no longer comes from a tag pushed by hand | AUDIT-018 to 020 | Agent | |
| `[x]` 7 | The remaining small findings | AUDIT-021 to 029 | Agent | |
| `[x]` 8 | Fewer props for `ChatView` and `MessageInput`; the sidebar does not re-render on every streamed text | Rest of D8 | Agent, only if it gets in the way | |

**Status of rows 3 to 8, 2026-12-23:** done, tested with stand-in agents on macOS. Notes:

- **3:** the limit is 10 automatic turns (`maxAutomaticTurns`). How long a turn has been running is not shown; the acceptance criteria do not ask for it.
- **4:** T8 passes with made-up output for each way Claude could end after Stop. What it really prints is still to be recorded.
- **5:** an urakle from before this change saves no address, so a second start next to it only says that it does not answer.
- **6:** the install scripts are served from `main`, so a change to them reaches users at the merge, before the release. Node.js is pinned to v22.20.0 with its checksums, and `URAKLE_NODE_VERSION` is gone. Pinned actions: checkout v4.4.0, pnpm/action-setup v4.3.0, setup-node v4.4.0, configure-pages v5.0.0, upload-pages-artifact v4.0.0, deploy-pages v4.0.5. They get no fixes by themselves. The new Windows CI step for `install.ps1` passes, with stand-in downloads; a real download on Windows is still untried.
- **7:** AUDIT-026 stays a known limit, because agy documents no option for it. AUDIT-023 also needed another journal mode: `secure_delete` alone leaves the deleted text in the journal file while urakle runs.
- **`plan.md`** got two additions, approved by the owner on 2026-12-23: the pause of row 3 (Named agents, last point) and the cut-off text of row 4 (Scope decisions, third point).

Before leaving beta: access control for the local server (AUDIT-001) and approving agent actions in the browser. See section 6. Rows 3 to 7 are described in `AUDIT_PART2_SECURITY_RELIABILITY.md`; its line numbers are from 0.4.0.

### Good to know

- **Merging:** `main` requires the Linux, Windows and browser checks, so work goes through a pull request. A push to a branch without one starts no CI. macOS is not in CI: run `pnpm typecheck`, `pnpm test` and `pnpm test:browser` on a Mac.
- **Releasing:** every push to `main` is released on GitHub, npm and Homebrew once CI has passed. The patch number goes up by itself; for another version, change it in the root `package.json`. See "Releasing" in the README.
- **Real CLIs:** tests never call them. Ask the owner before each run, because it uses their accounts, and use a throwaway folder. What was learned is in `packages/adapters/fixtures/VERSIONS.md`.
- **Prompts:** every adapter sends the prompt over stdin and declares `maxPromptBytes`. agy cuts a message after 192,000 bytes and still reports success, so its limit is 180,000. That value was calculated, not tried with a real message.
- **Not known:** whether agy's limit also applied to prompts passed as arguments in 0.4.0. It probably did.
