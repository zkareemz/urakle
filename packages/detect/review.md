# Code review of `@urakle/detect`

Reviewed `5f1d9bb` against [task 06](../../tasks/06-detect.md). Scope includes executable discovery, all three CLI detectors, version checks, registry behavior and profile selection through server startup.

## 1. High — PATH normalization can select the wrong executable

[findOnPath](src/find-binary.ts#L6-L12) uses `posix.join`, which removes parent segments before the filesystem follows symlinks. In a temporary directory, `link` pointed to `nested/child`. I placed fake executables at `fake` and `nested/fake`. With only the absolute path ending in `link/..` on PATH, the filesystem resolved the candidate to `nested/fake` while discovery selected the top-level `fake`. Neither executable was run. The [detector](src/cli-detector.ts#L19-L24) would run the selected program for its version and [profile merging](src/merge-profiles.ts#L19-L22) would pass that selection to subsequent auto-approved turns.

**Fix and test.** Append the basename to each absolute PATH entry without collapsing parent segments. Keep the final symlink spelling. Test a temporary symlink followed by `..`, with different fake programs in the physical and lexical parent directories. Verify the physical candidate wins and a missing candidate falls through to the next PATH entry.

## 2. Medium — A configured override still launches the unused default

[availableProfiles](src/default-registry.ts#L14-L16) waits for every [version check](src/cli-detector.ts#L6-L23) before [merging profiles](src/merge-profiles.ts#L9-L22), which discards the version. With mocked files and spawn, replacing the default Codex profile with another executable still launched the PATH binary with `--version`. Only the override appeared, after the simulated 120 ms probe. A hanging default can delay [server startup](../../apps/server/src/run.ts#L60-L65) by five seconds.

**Fix and test.** Separate binary lookup for profile selection from explicit version reporting in `detectAll`. Skip unused defaults while preserving lookup for other profiles relying on the same agent. Assert zero version launches on the startup path and retain the existing detector version tests.

## 3. Medium — A single unresponsive detector can block shutdown

[The registry](src/registry.ts#L17-L32) handles rejection but awaits all results indefinitely. A synthetic detector that ignored cancellation left profile discovery pending after abort until I explicitly released it. For built-in detectors, [PATH traversal](src/find-binary.ts#L6-L23) and [configured binary checks](src/merge-profiles.ts#L9-L12) also run outside the version timeout. By inspection, slow filesystem calls can delay the [server's shutdown check](../../apps/server/src/run.ts#L60-L63).

**Fix and test.** Bound each detector's wait and stop scheduling further lookups on abort. Distinguish cancellation from a missing executable. Require detectors to release resources on abort, since a timeout alone cannot cancel pending I/O. Test a blocked fake detector beside a successful one, cancellation during a PATH scan and late completion after timeout.

## 4. Medium — A profile can be offered without an adapter

[Explicit binary paths](src/merge-profiles.ts#L25-L33) allow an agent kind with no detector, as [the tests](src/merge-profiles.test.ts#L41-L49) intend. I confirmed a typo in the agent kind was still offered with an executable path. By inspection, the [server](../../apps/server/src/chat-service.ts#L71-L80) permits chat creation and only checks for the adapter [on Send](../../apps/server/src/chat-service.ts#L88-L96).

**Fix and test.** Filter runnable profiles against the adapter registry in the app, keeping detection independent of adapters. Report the missing kind and retain read access to existing chats. Test a typo, an adapter with only a configured binary and an unavailable override that must keep its default hidden.

## Verification

All 44 detection tests passed on macOS arm64 with Node 26.15.1. Additional checks used controlled PATH values, filesystem lookups, mock processes and a synthetic detector. No real agent CLI was launched. Linux and stalled network filesystems were outside this run.
