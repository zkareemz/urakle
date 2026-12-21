# Code review of `@urakle/config`

Reviewed `5f1d9bb` against [task 03](../../tasks/03-config.md). The main risks are silently changing a profile and reporting invalid settings only after the user sends a prompt.

## 1. High — A missing symlink target can silently restore a default profile

[Config loading](src/load-config.ts#L18-L25) treats every `ENOENT` as an absent optional file. In a temporary directory, loading a valid `config.json` symlink returned one profile. Moving the target away and loading again returned an empty list without a warning. With a simulated `ENOENT`, [profile merging](../detect/src/merge-profiles.ts#L9-L16) offered the detected default with no warning. If the missing file overrode that id for a second account, [Send](../../apps/server/src/chat-service.ts#L88-L96) could now use the default account for an existing chat. This last consequence follows from inspection.

**Fix and test.** On `ENOENT`, check the directory entry with `lstat`. Raise a clear `ConfigError` for a dangling link. Keep empty defaults for genuinely absent files and folders. Test a valid link, remove its target and verify startup stops before detection. Retain the existing missing-file tests.

## 2. Medium — Invalid environment names can change the variable a child receives

[Environment parsing](src/parse-config.ts#L72-L80) accepts every key. A Node child given `{"DIR=second":"value"}` received `DIR` set to `second=value`. The [runner](../runner/src/run.ts#L174-L184) passes the parsed environment through to spawn. Embedded NULs also pass [string validation](src/parse-config.ts#L119-L122). In both an environment value and an extra argument they produced `ERR_INVALID_ARG_VALUE` at launch.

**Fix and test.** Reject empty names, names containing `=` and NULs in names, values, arguments and paths. Report the field or entry index without echoing sensitive contents. Test each rejection, plus valid empty values, empty arguments and equals signs in values.

## 3. Medium — Profile ids can change during storage

[Profile validation](src/parse-config.ts#L40-L50) compares JavaScript strings before UTF-8 conversion. I reproduced an escaped lone surrogate in `"work\ud800"` passing validation and returning as `"work�"` after an [in-memory SQLite round trip](../store/src/sqlite-store.ts#L70-L76). The saved chat can become unavailable or resolve to a different profile with that literal id. Separately, [reading as UTF-8](src/load-config.ts#L18-L20) silently substitutes invalid bytes inside strings, including paths and environment values.

**Fix and test.** Decode bytes strictly, retain the existing single-BOM rule and reject unpaired surrogates in parsed strings and environment keys. Test invalid encoded bytes, JSON-escaped lone surrogates, valid emoji and the literal replacement character.

## 4. Low — Duplicate checks scale quadratically

[readProfiles](src/parse-config.ts#L43-L49) searches from the beginning for each id. This costs up to n(n+1)/2 comparisons for distinct profiles during synchronous startup. Typical small configurations should see little impact.

**Fix and test.** Track the first index of each id in a map. Preserve the current validation order and both indices in duplicate errors. Test a large unique list followed by a duplicate of its first entry.

## Verification

All 52 config tests passed on macOS arm64 with Node 26.15.1. Additional probes used a Node child, in-memory SQLite simulated file reads and a temporary symlink. No real agent or account was used.
