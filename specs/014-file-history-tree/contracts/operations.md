# Operation Contract Deltas: File History and File Tree

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`), the 002 deltas (`specs/002-full-history/contracts/operations.md`), and the 005 deltas (`specs/005-inspection-file-actions/contracts/operations.md`). "001 §n", "002 Δn", and "005 Δn" name those sections. Every rule that no delta replaces stays in force. "dm §n" names a section of [data-model.md](../data-model.md).

## Δ1 Transport (001 §1)

- New public read operations `readTree` and `readTreeFile`. Each has its own `#[tauri::command]` wrapper on the `read_blame` pattern.
- `searchHistory` gains the optional field `paths`. The shell does not read `paths`, as it does not read `text` (002 Δ1).
- No new private request.
- 0.1.8 (2026-12-11; tasks.md T068, T059, T060; plan.md "0.1.8 speed and memory" 2b): a `readTreeFile` response with `content` reaches the renderer as a raw body. The body is the header length (4 bytes, little-endian), the response JSON without `content`, and then the content bytes. The base64 length of `content` is at most `ceil(BLAME_FILE_BYTES / 3) * 4`. Another shape gives `SERVICE_UNAVAILABLE`. Every other response stays JSON. The service schema `TreeFile` does not change.

## Δ2 Envelope (001 §2)

- No new mutation operation, no new phase, and no new marker action.
- `readTree` and `readTreeFile` take one read slot each. No read gate: no command loads the index, as for 005 `readBlame`.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch`. Reads add `--no-optional-locks`. A read with a pathspec also adds `--literal-pathspecs`. Exception: `ls-tree` of a tree OID and `cat-file` take no pathspec, so their argv omits `--literal-pathspecs`, as the 005 `blobArgs` (`commands.ts:297`) does. `<oid>` matches the object format. `<p>` is the literal path bytes.

### `searchHistory {viewId, text?, paths?}` (002 Δ3)

- Payload (schema layer, dm §1): `text` is `string(min 1)` as today. `paths` is an array of 1 to 32 strings. At least one of the two is present, else `INVALID_REQUEST`. No unknown field.
- The service refuses, before any Git process, with `UNSUPPORTED_FILTER_TEXT` (service layer, dm §1):
  - reason `path` for an empty path, a leading or trailing `/`, an empty, `.`, or `..` component, a NUL, or text that is not well-formed UTF-8;
  - reason `path`, on a Windows host without a WSL route only, for a path that `windowsPathspecRefusal` refuses (the `readTreeFile` "Path names" rule). Git for Windows reads such a path as path syntax: `rev-list --literal-pathspecs -- 'x\..\other'` returned the history of `other` (research R7). The WSL route keeps `repoPathRefusal` only;
  - reason `path-repeat` for a repeated path;
  - reason `length` for a path above 4,096 bytes or a total above 16,384 bytes.
- The 002 text checks stay for `text`.
- The matching probe runs only when `text` is present.
- Command: `--no-lazy-fetch --no-optional-locks --literal-pathspecs [-c i18n.logOutputEncoding=UTF-8] rev-list --date-order [--fixed-strings --regexp-ignore-case --grep=<text>] --stdin [-- <p>…]`. The `-c` and grep items come only with `text`. The `-- <p>…` items come only with `paths`. A search without `paths` runs without a pathspec. The command never holds `--follow`, `--parents`, `--full-history`, or `--simplify-merges`.
- Merge into the view: with `paths`, the unordered mode of dm §2 replaces the 002 "Merge into the view" rule. A search without a pathspec keeps the 002 rule.
  - At most `HISTORY_VIEW_COMMITS` flags. One more gives `HISTORY_CHANGED` reason `order`, and the view becomes stale (002 Δ8).
  - A repeated OID gives `MALFORMED_GIT_OUTPUT`, and the view becomes stale.
  - The end check runs after both the stream and the search-owned load end. Every flagged ID must have a row below `served`. Otherwise `HISTORY_CHANGED` reason `order`, and the view becomes stale (002 Δ8).
- A nonzero Git exit ends only the search, by the 001 §7 promisor rule: `OBJECT_MISSING` with the remedy in a repository with a promisor remote, else `GIT_FAILED`. The view stays fresh (dm §2).
- Progress: phase `history-search`. In unordered mode, `matches` and `settled` stay 0 until the stream ends.
- The result is unchanged. The terminal response carries the final count. A shallow view adds the 002 statement.

### `readTree` (new)

- Payload: `{viewId, oid, reveal?: RepoPath}` or `{treeId, folderId, record}`. The request carries `repositoryId` and `repositoryGeneration`, as the 005 reads do (005 contracts/operations.md:16).
- `{viewId, oid, reveal?}`:
  - The service checks `reveal` by the dm §1 `RepoPath` form and the 4,096-byte bound: empty, `a//b`, a `.` or `..` component, a leading or trailing `/`, a NUL, a lone surrogate, or more than 4,096 bytes gives `INVALID_REQUEST`. This check runs before the depth check and before any Git process (dm §5).
  - A `repositoryGeneration` that is not the workspace generation gives `REPOSITORY_CHANGED` at acceptance, as 005 `readCommitChanges` (005 contracts/operations.md:17).
  - Another view, a released view, or no row of `oid` gives `UNKNOWN_TARGET`, as 005 `readCommitChanges` states.
  - It creates a new `treeId` and drops the old tree of the view.
  - It lists the root: `--no-lazy-fetch --no-optional-locks ls-tree -z <oid>`.
  - With `reveal`, it lists each folder of the path in the same request: at most depth + 1 listings, with the depth of dm §5.
- `{treeId, folderId, record}`: a dropped tree gives `UNKNOWN_TARGET`. The record must be a folder entry, else `UNKNOWN_TARGET`. It runs `--no-lazy-fetch --no-optional-locks ls-tree -z <tree-oid>`.
- Every listing runs without a pathspec and without `-l`. With `--no-lazy-fetch`, `ls-tree -l` prints the size `BAD` for a missing blob and exits 0 (research R2 P4), so no size is read here.
- A nonzero `ls-tree` exit takes the 001 §7 "Missing objects" rule, as 005 `readCommitChanges` does (`hasPromisor`): in a promisor repository `OBJECT_MISSING` with the 001 remedy, else `GIT_FAILED`. A treeless partial clone gives this exit for the tree of an old commit.
- Parse: `<mode> SP <type> SP <oid> TAB <name> NUL`. The accepted pairs are in dm §4.2. Another pair, a `/` in a name, or a record in another form gives `MALFORMED_GIT_OUTPUT`.
- Bounds: per listing 100,000 records and 32 MiB (`STATUS_LISTING_RECORDS`, `STATUS_LISTING_BYTES`). Retained 100,000 records per view (`FILE_TREE_RETAINED_RECORDS`). Encoded result 8 MiB (`COMMIT_CHANGES_RESULT_BYTES`).
- Over a bound, the folder `completeness` is `{state: "limited", code: "OUTPUT_LIMIT", reason, shown: 0}` with no entries (the 005 `ChangesLimited` form, dm §4.1), and the reveal stops at that folder. The service checks the bounds of one folder in this order: (1) `STATUS_LISTING_BYTES`, (2) `STATUS_LISTING_RECORDS`, (3) `FILE_TREE_RETAINED_RECORDS`, (4) `COMMIT_CHANGES_RESULT_BYTES`. The first bound that breaks gives the reason. The service adds folders in path order; the first folder that would push the encoded result above 8 MiB is the `limited` one (plan.md D5 computes the worst case). When the reveal stops at a `limited` folder, `revealed` is `{state: "limited", folderId}` with the ID of that folder (dm §5).
- Reveal depth above 64 refuses the whole request with `OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH` and no Git process. It is not a folder reason.
- Result: `{treeId, oid, folders: [{folderId, pathBytes, entries: [{record, kind, nameBytes}], completeness}], revealed?}`. `revealed` is present only when the request holds `reveal`. It is `{folderId, record}`, `absent`, or `{state: "limited", folderId}` (dm §5). `completeness` is `{state: "complete"}` or the `limited` form above. At most 8 MiB encoded (`COMMIT_CHANGES_RESULT_BYTES`).
- Policy `read`. Deadline 30 s. Cancel ends the Job (001 FR-045).
- Errors: `INVALID_REQUEST` (a bad `reveal`), `REPOSITORY_CHANGED` (`{viewId, oid}` only), `UNKNOWN_TARGET`, `MALFORMED_GIT_OUTPUT`, `OBJECT_MISSING`, `GIT_FAILED`, `OUTPUT_LIMIT`, `DEADLINE`, `CANCELED`.

### `readTreeFile` (new)

- Payload: `{treeId, folderId, record}`. A dropped tree gives `UNKNOWN_TARGET`. The record must be a non-folder entry, else `UNKNOWN_TARGET`.
- Submodule: reason `submodule`, and `oid` with the gitlink ID of the retained record. No Git process.
- Path names: a path that is not valid UTF-8, or that the dm §1 `RepoPath` check refuses (`repoPathRefusal` gives `path` or `length`), gives reason `path`. On a Windows host without a WSL route, a path that `windowsPathspecRefusal` (`src/contracts/pathspec-name.ts`) refuses also gives reason `path`. 005 Δ3 "Windows path names" (005 contracts/operations.md:26, 005 research.md R19) owns that rule. 014 applies it to `readTreeFile`, `BlameTreeFile`, and `searchHistory`. A tree entry name comes from repository content, and Git for Windows resolves such a name on disk (research R7). The WSL route keeps the Linux rule: `repoPathRefusal` only. The check runs after the submodule check and before any Git process.
- Size: `--no-lazy-fetch --no-optional-locks cat-file --batch-check`, with `<blob oid>` and LF on stdin. The default output is `<oid> SP <type> SP <size> LF`; the line `<blob oid> SP missing LF` (git-cat-file(1) "BATCH OUTPUT") takes the 001 §7 "Missing objects" rule, as 005 `readBlame` does (`hasPromisor`): in a promisor repository `OBJECT_MISSING` with the 001 remedy, else `GIT_FAILED`. Another type than `blob`, or another line form, gives `MALFORMED_GIT_OUTPUT`. Above 4 MiB (`BLAME_FILE_BYTES`): reason `size`, and no content read.
- Binary: `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff --numstat -z --no-textconv --no-ext-diff --no-relative --no-renames <empty tree> <commit> -- <p>` (005 `readBlame` step 2, `blameNumstatArgs`). `-` and `-` give reason `binary`. A link skips this step.
- Read: `--no-lazy-fetch --no-optional-locks cat-file blob <blob oid>` (`blobArgs`). Raw bytes. Never `--filters`.
- More than 100,000 lines (`BLAME_FILE_LINES`): reason `lines`.
- Result: `{commit, pathBytes, kind, content?, lines?, reason?, oid?}` (dm §6).
- Policy `read`. Deadline 30 s. Cancel.
- Errors: `UNKNOWN_TARGET`, `OBJECT_MISSING`, `MALFORMED_GIT_OUTPUT`, `GIT_FAILED`, `OUTPUT_LIMIT`, `DEADLINE`, `CANCELED`.

### `readBlame` (005 Δ3)

- `source` gains `{treeId, folderId, record}` (`BlameTreeFile`). It gives the commit and the entry path of the retained tree. An unknown or dropped tree gives `UNKNOWN_TARGET`.
- `BlameTreeFile` replaces step 1. No `ls-tree -l` runs on this path:
  - The retained record gives the kind and the blob OID. A submodule gives `BLAME_UNAVAILABLE` `submodule` with no Git process.
  - A folder record gives `BLAME_UNAVAILABLE` `no-history` with no Git process.
  - The entry path takes the `readTreeFile` "Path names" rule. A refused path gives `BLAME_UNAVAILABLE` `path` with no Git process. This check runs before the size step.
  - Size: `--no-lazy-fetch --no-optional-locks cat-file --batch-check` with `<blob oid>` and LF on stdin, as `readTreeFile`. The line `<blob oid> SP missing LF` takes the same `hasPromisor` rule: `OBJECT_MISSING` with the 001 remedy in a promisor repository, else `GIT_FAILED` (spec FR-002). Another type than `blob`, or another line form, gives `MALFORMED_GIT_OUTPUT`. Above `BLAME_FILE_BYTES` gives `BLAME_UNAVAILABLE` `size`.
  - Steps 2 to 6 then run unchanged.
- The 005 sources and each path that `{blameId, line}` passes to Git take 005 Δ3 "Windows path names" (005 contracts/operations.md:26). This contract does not change that rule.
- 005 `readCommitFile` takes 005 Δ3 "Windows path names" (005 contracts/operations.md:26, :53, and the Δ9 row at :305). This contract does not change it.
- Steps 2 and 3 (binary and read) are one shared step for `readBlame` and `readTreeFile`, with the 005 numstat buffer of 64 KiB (`DIAGNOSTIC_RETAINED_BYTES_PER_STREAM`). An empty `--numstat` output for an existing entry gives `MALFORMED_GIT_OUTPUT`, never text.
- The 005 sources, and `{blameId}` and `{blameId, line}` of a result, still run step 1 with `ls-tree -z -l` (`commands.ts:288`). In a blobless clone it can meet the `BAD` size. This contract does not change 005. Contract gaps lists it. Closed 2026-12-10 by 005 T137: step 1 runs `ls-tree -z` without `-l`, and `cat-file --batch-check` gives the size.

## Δ5 Finite bounds (001 §5)

| Limit | Value |
|---|---|
| Paths per filter (`HISTORY_FILTER_PATHS`) | 32 |
| Path bytes, all paths (`HISTORY_FILTER_PATH_BYTES`) | 16,384; each path at most 4,096 (`REPO_PATH_BYTES`, also for `reveal`) |
| Tree listing per folder | 100,000 records and 32 MiB (`STATUS_LISTING_*`) |
| Retained tree records (`FILE_TREE_RETAINED_RECORDS`) | 100,000 per view, one commit |
| Reveal depth (`FILE_TREE_REVEAL_DEPTH`) | 64 components of `reveal` (dm §5) |
| Tree result | 8 MiB (`COMMIT_CHANGES_RESULT_BYTES`); over it, the folder is `limited` (plan.md D5) |
| Tree file content | 4 MiB and 100,000 lines (`BLAME_FILE_BYTES`, `BLAME_FILE_LINES`) |
| Tree read deadline | 30 s |

## Δ7 Startup, trust, and environment (001 §7)

- No 014 command runs a repository program. No trust class changes.
- Closed 2026-11-26: `GIT_ICASE_PATHSPECS=1` and `GIT_GLOB_PATHSPECS=1` make a `--literal-pathspecs` read exit 128 (research.md R7, T011). Task T012 added `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`, `GIT_ICASE_PATHSPECS`, and `GIT_LITERAL_PATHSPECS` to the remove list of every policy in `src/contracts/git-environment.json`.
- Gap: the WSL wrapper (`src/contracts/wsl-process.json`) clears none of the remove-list variables. The shell sets `WSLENV` empty (`src-tauri/src/wsl.rs:132-142`), so no Windows variable reaches the distro. Task T051 first probes for a variable source that the product passes into the distro. Only when one exists does it unset the four `GIT_*_PATHSPECS` variables in the wrapper. Closed 2026-12-11 by T051 (research.md R7): no product source passes a variable into the distro, so no gap and no code change.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- One outcome per case (spec FR-030, dm §4 lifetime):
  - `readTree {viewId, oid}` with a `repositoryGeneration` that is not the workspace generation: `REPOSITORY_CHANGED` at acceptance.
  - `readTree {viewId, oid}` on another view, a released view, or a commit that is no row of the view: `UNKNOWN_TARGET`.
  - A view release while `readTree {viewId, oid}` lists: `UNKNOWN_TARGET`, and the service keeps no tree.
  - `readTree {treeId, …}`, `readTreeFile`, or `readBlame` `BlameTreeFile` on a tree that a view release, a new `readTree` of the view, or a Refresh that replaces the view dropped: `UNKNOWN_TARGET`. These reads check no generation, so they never give `REPOSITORY_CHANGED`.
  - This is the 005 generation rule (005 contracts/operations.md:17).
- A canceled path search keeps the loaded rows and shows no final count (002 Δ8).

## Δ9 Error codes (001 §9)

- `UNSUPPORTED_FILTER_TEXT` gains the reasons `path` and `path-repeat`.
- `OUTPUT_LIMIT` gains the reasons `FILE_TREE_RETAINED_RECORDS` and `FILE_TREE_REVEAL_DEPTH`. The `readTree` folder reasons are `STATUS_LISTING_BYTES`, `STATUS_LISTING_RECORDS`, `FILE_TREE_RETAINED_RECORDS`, and `COMMIT_CHANGES_RESULT_BYTES`, in this check order (Δ3). `FILE_TREE_REVEAL_DEPTH` refuses the request.
- `readTreeFile` reasons: `binary`, `size`, `lines`, `path`, `submodule`.
- No new reason for the Δ3 "Path names" rule: a refused path gives `UNSUPPORTED_FILTER_TEXT` reason `path` for `searchHistory`, the `readTreeFile` reason `path`, and `BLAME_UNAVAILABLE` reason `path` for `BlameTreeFile`. 005 Δ3 "Windows path names" and the 005 Δ9 rows own the reasons of the 005 `readBlame` sources and of 005 `readCommitFile`.

## Δ10 Required contract checks (001 §10)

- The vectors hold only the schema layer of dm §1. The service layer (form, repeats, bytes) has its cases in `tests/git/history-path.test.ts` (tasks.md T014), with zero Git processes. The `reveal` form cases (`INVALID_REQUEST`) are in `tests/git/commit-tree.test.ts` (tasks.md T021), with zero Git processes.
- Valid vectors: `paths` with 1 and 32 items; `text` and `paths` together; each `readTree` payload; `readTreeFile`; `BlameTreeFile`; each of the three `revealed` states.
- Invalid vectors: no `text` and no `paths`; 0 paths; 33 paths; a path that is not a string; an unknown field.
- The tree results and the content results round-trip through the schemas.
- Folder `completeness` vectors: valid `complete`; valid `limited` with `code` `OUTPUT_LIMIT`, `shown` 0, and each of the 4 folder reasons; invalid `limited` with no `reason`, with `FILE_TREE_REVEAL_DEPTH` as reason, with `shown` other than the entry count, or with entries.

## Δ11 WSL repositories (001 §11)

- The same argv runs through the WSL wrapper in modes `search` and `read`. The shell admits the new arrays unchanged.

## Contract gaps

- The `GIT_*_PATHSPECS` gap of the service host closed with T012 (Δ7). The WSL wrapper (`src/contracts/wsl-process.json`) clears none of the remove-list variables, these four included. The shell sets `WSLENV` empty, so the gap is open only if another product source passes a variable into the distro. Task T051 probes for such a source. Without one, T051 records that here and closes with no change. With one, T051 unsets the four variables in the wrapper. Closed 2026-12-11 by T051 with no code change: no product source passes a variable into the distro, and the wrapper child sees the four variables unset (research.md R7 "2026-12-11: WSL `GIT_*_PATHSPECS` probe (T051)").
- Git documents no output order for a path-limited `rev-list` in default mode. The unordered merge does not depend on one.
- 005 `readBlame` step 1 parses the `ls-tree -l` size, which can be `BAD` in a blobless clone (research R2 P4). `BlameTreeFile` does not run step 1 (Δ3 `readBlame`). The 005 sources keep the gap. Feature 005 owns the follow-up (tasks.md T048). Closed 2026-12-10 by 005 T137: step 1 runs `ls-tree -z` without `-l`, and `cat-file --batch-check` gives the size.
- The 005 known limits of Windows path names (005 contracts/operations.md:371 to :373, 005 research.md R19) apply here too. The blame limits reach `BlameTreeFile`, because blame steps 2 to 6 run unchanged.
- Open (2026-12-24): the `readTreeFile` result with reason `submodule` carries no gitlink ID. So the content pane cannot show the FR-026 text. T078 closes this gap.
