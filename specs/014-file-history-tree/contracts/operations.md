# Operation Contract Deltas: File History and File Tree

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`), the 002 deltas (`specs/002-full-history/contracts/operations.md`), and the 005 deltas (`specs/005-inspection-file-actions/contracts/operations.md`). "001 §n", "002 Δn", and "005 Δn" name those sections. Every rule that no delta replaces stays in force. "dm §n" names a section of [data-model.md](../data-model.md).

## Δ1 Transport (001 §1)

- New public read operations `readTree` and `readTreeFile`. Each has its own `#[tauri::command]` wrapper on the `read_blame` pattern.
- `searchHistory` gains the optional field `paths`. The shell does not read `paths`, as it does not read `text` (002 Δ1).
- No new private request.

## Δ2 Envelope (001 §2)

- No new mutation operation, no new phase, and no new marker action.
- `readTree` and `readTreeFile` take one read slot each. No read gate: no command loads the index, as for 005 `readBlame`.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch`. Reads add `--no-optional-locks` and `--literal-pathspecs`. `<oid>` matches the object format. `<p>` is the literal path bytes.

### `searchHistory {viewId, text?, paths?}` (002 Δ3)

- Payload: `text` is `string(min 1)` as today. `paths` is `RepoPath[1..32]` (dm §1). At least one of the two is present, else `INVALID_REQUEST`.
- The service refuses, before any Git process, with `UNSUPPORTED_FILTER_TEXT`:
  - reason `path` for an empty path, a leading or trailing `/`, an empty, `.`, or `..` component, a NUL, or text that is not well-formed UTF-8;
  - reason `path-repeat` for a repeated path;
  - reason `length` for a path above 4,096 bytes or a total above 16,384 bytes.
- The 002 text checks stay for `text`.
- The matching probe runs only when `text` is present.
- Command: `--no-lazy-fetch --no-optional-locks --literal-pathspecs [-c i18n.logOutputEncoding=UTF-8] rev-list --date-order [--fixed-strings --regexp-ignore-case --grep=<text>] --stdin [-- <p>…]`. The bracketed items come only with `text` or only with `paths`. The command never holds `--follow`, `--parents`, `--full-history`, or `--simplify-merges`.
- Merge into the view: with `paths`, the unordered mode of dm §2 replaces the 002 "Merge into the view" rule. Without `paths`, the 002 rule stays.
  - A repeated OID gives `MALFORMED_GIT_OUTPUT`.
  - When the search-owned load completes, every flagged ID must be a row. Otherwise `HISTORY_CHANGED` reason `order`, and the view becomes stale (002 Δ8).
- A nonzero Git exit takes the read failure path: `OBJECT_MISSING` with the remedy for a missing object in a partial clone, else `GIT_FAILED`.
- Progress: phase `history-search`. In unordered mode, `matches` and `settled` stay 0 until the stream ends.
- The result is unchanged. The terminal response carries the final count. A shallow view adds the 002 statement.

### `readTree` (new)

- Payload: `{viewId, oid, reveal?: RepoPath}` or `{treeId, folderId, record}`.
- `{viewId, oid, reveal?}`:
  - `oid` must be a row of the view, else `UNKNOWN_TARGET`. Another view generation gives `REPOSITORY_CHANGED`.
  - It creates a new `treeId` and drops the old tree of the view.
  - It lists the root: `--no-lazy-fetch --no-optional-locks ls-tree -z -l <oid>`.
  - With `reveal`, it lists each ancestor folder of the path in the same request: depth + 1 processes, at most 64 levels.
- `{treeId, folderId, record}`: the record must be a folder entry, else `UNKNOWN_TARGET`. It runs `--no-lazy-fetch --no-optional-locks ls-tree -z -l <tree-oid>`.
- No pathspec in any listing.
- Parse: `<mode> SP <type> SP <oid> SP <%7s size> TAB <name> NUL`. The accepted pairs are in dm §4.2. Another pair, a `/` in a name, or a record in another form gives `MALFORMED_GIT_OUTPUT`.
- Bounds: per listing 100,000 records and 32 MiB (`STATUS_LISTING_RECORDS`, `STATUS_LISTING_BYTES`). Retained 100,000 records per view (`FILE_TREE_RETAINED_RECORDS`). Over a bound, the folder is `limited` with `OUTPUT_LIMIT` reason `FILE_TREE_RETAINED_RECORDS` or `STATUS_LISTING_RECORDS`. Reveal depth above 64 gives `OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH`.
- Result: `{treeId, oid, folders: [{folderId, pathBytes, entries: [{record, kind, nameBytes, size}], completeness}], revealed}`. At most 8 MiB encoded (`COMMIT_CHANGES_RESULT_BYTES`).
- Policy `read`. Deadline 30 s. Cancel ends the Job (001 FR-045).
- Errors: `UNKNOWN_TARGET`, `REPOSITORY_CHANGED`, `MALFORMED_GIT_OUTPUT`, `OBJECT_MISSING`, `GIT_FAILED`, `OUTPUT_LIMIT`, `DEADLINE`, `CANCELED`.

### `readTreeFile` (new)

- Payload: `{treeId, folderId, record}`. The record must be a non-folder entry, else `UNKNOWN_TARGET`.
- Submodule: reason `submodule`. No Git process.
- Size from the record above 4 MiB (`BLAME_FILE_BYTES`): reason `size`. No Git process.
- Binary: `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff --numstat -z --no-textconv --no-ext-diff --no-relative --no-renames <empty tree> <oid> -- <p>` (005 `readBlame` step 2). `-` and `-` give reason `binary`. A link skips this step.
- Read: `--no-lazy-fetch --no-optional-locks cat-file blob <blob oid>` (`blobArgs`). Raw bytes. Never `--filters`.
- More than 100,000 lines (`BLAME_FILE_LINES`): reason `lines`.
- A path that is not valid UTF-8 gives reason `path`.
- Result: `{commit, pathBytes, kind, content?, lines?, reason?}` (dm §6).
- Policy `read`. Deadline 30 s. Cancel.
- Errors: `UNKNOWN_TARGET`, `OBJECT_MISSING`, `GIT_FAILED`, `OUTPUT_LIMIT`, `DEADLINE`, `CANCELED`.

### `readBlame` (005 Δ3)

- `source` gains `{treeId, folderId, record}` (`BlameTreeFile`). It gives the commit and the entry path of the retained tree. Steps 1 to 6 run unchanged. An unknown or dropped tree gives `UNKNOWN_TARGET`.

## Δ5 Finite bounds (001 §5)

| Limit | Value |
|---|---|
| Paths per filter (`HISTORY_FILTER_PATHS`) | 32 |
| Path bytes, all paths (`HISTORY_FILTER_PATH_BYTES`) | 16,384; each path at most 4,096 |
| Tree listing per folder | 100,000 records and 32 MiB (`STATUS_LISTING_*`) |
| Retained tree records (`FILE_TREE_RETAINED_RECORDS`) | 100,000 per view, one commit |
| Reveal depth (`FILE_TREE_REVEAL_DEPTH`) | 64 folder levels |
| Tree result | 8 MiB (`COMMIT_CHANGES_RESULT_BYTES`) |
| Tree file content | 4 MiB and 100,000 lines (`BLAME_FILE_BYTES`, `BLAME_FILE_LINES`) |
| Tree read deadline | 30 s |

## Δ7 Startup, trust, and environment (001 §7)

- No 014 command runs a repository program. No trust class changes.
- Gap: the environment policy does not remove `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`, `GIT_ICASE_PATHSPECS`, and `GIT_LITERAL_PATHSPECS`. Task T010 probes the effect. Task T012 adds them to the remove list of `src/contracts/git-environment.json` when the probe confirms an effect.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- `readTree` binds the view generation. A refresh that replaces the generation drops the tree. A later `readTree` or `readTreeFile` on the old `treeId` gives `UNKNOWN_TARGET`.
- A canceled path search keeps the loaded rows and shows no final count (002 Δ8).

## Δ9 Error codes (001 §9)

- `UNSUPPORTED_FILTER_TEXT` gains the reasons `path` and `path-repeat`.
- `OUTPUT_LIMIT` gains the reasons `FILE_TREE_RETAINED_RECORDS` and `FILE_TREE_REVEAL_DEPTH`.
- `readTreeFile` reasons: `binary`, `size`, `lines`, `path`, `submodule`.

## Δ10 Required contract checks (001 §10)

- Valid vectors: `paths` with 1 and 32 items; `text` and `paths` together; each `readTree` payload; `readTreeFile`; `BlameTreeFile`.
- Invalid vectors: no `text` and no `paths`; 33 paths; `..`; a leading `/`; a NUL; a total of 16,385 bytes; an unknown field.
- The tree results and the content results round-trip through the schemas.

## Δ11 WSL repositories (001 §11)

- The same argv runs through the WSL wrapper in modes `search` and `read`. The shell admits the new arrays unchanged.

## Contract gaps

- The `GIT_*_PATHSPECS` environment gap (Δ7) until T012.
- Git documents no output order for a path-limited `rev-list` in default mode. The unordered merge does not depend on one.
