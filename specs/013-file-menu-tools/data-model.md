# Data Model: File menu: tools and OS actions

**Feature**: `specs/013-file-menu-tools` | **Plan**: [plan.md](plan.md) | **Contract**: [contracts/operations.md](contracts/operations.md)

The renderer sends only identifiers. The service resolves every path, object, and tool name from its own retained reads (spec FR-002).

## 1. Payloads (renderer to service)

| Operation or action | Payload | Rules |
|---|---|---|
| `openDifftool` | `{repositoryId, source, variant}` | `source` = `{changesId, fileIds}` (History) or `{snapshotId, entryIds, list: "unstaged" \| "staged"}` (Commit view). 1 to `DIFFTOOL_FILES_PER_ACTION` unique IDs. `variant` = `parent-commit` \| `parent-working` \| `commit-working` for History; absent for the Commit view. |
| `openFile` | `{repositoryId, source, version, verb}` | `source` = `{changesId, fileId}` \| `{entryId}`. `version` = `working` \| `revision`. `verb` = `open` \| `openWith` \| `edit`. `edit` only with `working`. `revision` only with `{changesId, fileId}`. |
| `saveFiles` | `{repositoryId, changesId, fileIds}` | 1 to `SAVE_FILES_PER_ACTION` unique IDs. Native-first: the shell adds the target after its dialog. |
| `revealPath` | `{repositoryId, entryId, folder?}` \| `{repositoryId, source: {changesId, fileId}, folder?}` | Union. The old form stays valid. |
| `reviewWorkbench` `rename-file` | `{action, snapshotId, changesId, fileId, to}` | `to` = `PathBytes`, strict UTF-8, 1 to 4,096 bytes. |
| `reviewWorkbench` `stop-tracking` | `{action, snapshotId, changesId, fileId}` | — |

## 2. Diff tool resolution (service)

- Input: the effective configuration entries with scope and origin (`--show-scope --show-origin -z`).
- Keys in order: `diff.guitool`, `merge.guitool`, `diff.tool`, `merge.tool`. Last entry per key wins. Empty skips.
- Output: `{name, source: "cmd" | "builtin", scope}` or a refusal: `no-difftool`, `difftool-name`, `unknown-difftool`, `unreadable`.
- `builtin` = `<exec-path>/mergetools/<name>` or `<exec-path>/mergetools/<name without its last digit>` is a regular file.
- `scope` feeds the trust class `difftool` (plan D4).

## 3. Diff tool run (service)

- One operation ID, one Job, 1 to 10 `git difftool` children.
- Per file: the argument array of plan D3, the paths (`path`, `oldPath?`), and the equality result for working variants (`differ` from exit 1, `equal` from exit 0).
- State for the status region: `{operationId, open: n}`. Close = Cancel of the operation.
- Result: `ended` with per-file Git exit codes, or `GIT_FAILED` with the stderr tail (at most 20 lines, at most 4 KiB, shown as text).

## 4. Open request (service and shell)

- Resolved path: the worktree path of the entry (`working`), or the revision copy path (`revision`, §5).
- Private `shellOpen {operationId, repositoryId?, path, verb}`. Root: the worktree or the revisions folder.
- Shell checks in order: the no-reparse walk below the root; final component not a link; not a folder; present; for `open` and `openWith`, `AssocIsDangerous` FALSE; for `edit`, `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")` = `S_OK`.
- Replies: `opened`, `canceled`, `absent`, `refused{reason}`, `failed{win32}`.

## 5. Revision copy

- Path: `<service cwd>/revisions/<sessionId>/<uuid>/<name>`.
- `sessionId`: one per shell session, held by a named mutex while the session runs.
- `name`: the last component of the entry path, strict UTF-8, valid by the native `isComponent` rule.
- Bytes: `cat-file --filters --path=<path> <blob>`, streamed with `wx`, at most `REVISION_FILE_BYTES`.
- Life: until the next shell start after the session ended.

## 6. Save plan

- One file: `{target, temp: ".<name>.<uuid>.arbareto-save"}`. Write temp with `wx`, then rename over the target.
- Several files: `{folder, items: [{fileId, relative}]}`. `relative` = the path below the longest common folder, by component. `created: [paths and folders]` for the Cancel cleanup.
- Checks before any write: no target exists (else `exists` with the list), count at most `SAVE_FILES_PER_ACTION`, each size at most `REVISION_FILE_BYTES`, total at most `SAVE_TOTAL_BYTES`.

## 7. Rename review and stop-tracking review

Rename review (bound until the run):
- source: `{path, mode: 100644 | 100755, oid}` from `ls-files --stage -z`;
- working: `{identity, sha256, size}` from the shell facts;
- target: `{path, parentChainFolders: true, exists: false, tracked: false}`;
- HEAD, operation state, index digest.

Run plan: candidate lines `0 <zero-oid>\t<old>` and `<mode> <oid>\t<new>`; then `fileMove {parent, handle, name, replace: false}`.

Stop-tracking review:
- entry: `{path, mode, oid}` with "equals HEAD" from porcelain v2 (no record, or X = `.`);
- HEAD, operation state, index digest.

Run plan: candidate line `0 <zero-oid>\t<path>`.

## 8. Refusal reasons

| Reason | Actions |
|---|---|
| `no-difftool`, `difftool-name`, `unknown-difftool`, `unreadable`, `difftool-limit` | `openDifftool` |
| `no-difference` | `openDifftool` working variants |
| `shallow`, `added`, `deleted`, `submodule`, `link`, `type-changed`, `untracked`, `conflicted` | `openDifftool`, `openFile` (`revision`), `saveFiles` as listed in plan D3, D6, D7 |
| `dangerous` | `openFile` `open`, `openWith` |
| `no-edit-verb` | `openFile` `edit` |
| `absent`, `folder`, `path` | `openFile`, `revealPath` |
| `name` | `openFile` `revision`, `saveFiles` |
| `limit` (`OUTPUT_LIMIT`) | `openFile` `revision`, `saveFiles` |
| `exists` | `saveFiles` (several files) |
| `untracked`, `link`, `submodule`, `index-flag`, `absent`, `same-path`, `path`, `target-tracked`, `target-folder`, `target-exists`, `case-only` | `rename-file` |
| `staged`, `submodule`, `index-flag`, `unborn` | `stop-tracking` |
| 001 codes `OPERATION_IN_PROGRESS`, `CONFLICTED`, `LOCKED`; 008 `index-change-hook` | `rename-file`, `stop-tracking` |

Existing names in `WORKBENCH_UNAVAILABLE_REASONS` win: `unborn`, `limit`, `path`, `unreadable`, `conflicted`, `submodule`. The names `unknown-difftool`, `difftool-limit`, `same-path`, and `target-tracked` are additions beyond the design (plan.md "Open items").

## 9. Results

- `openDifftool`: `{opened: n}` at start; `ended` or `GIT_FAILED{stderrTail}` at the end.
- `openFile`: `opened` \| `canceled` \| refusal \| `failed{win32}`.
- `saveFiles`: `{saved: n}` \| `canceled` \| refusal. Cancel during the write: `{canceled, removed: n}`.
- `rename-file`: from a fresh read: `renamed` \| `index-only{reason}` \| unchanged.
- `stop-tracking`: from a fresh read: `untracked` \| unchanged.

## 10. View state (renderer)

- `HistoryPanes.order`: `{key: "path" | "extension" | "status", layout: "tree" | "flat"}`. Saved like the pane layout. Default `{path, tree}`.
- Diff tool status: `{operationId, open: n}` per repository.
- Extension: the text after the last "." of the last component, when that "." is not its first character; else empty.
