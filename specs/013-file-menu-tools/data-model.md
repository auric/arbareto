# Data Model: File menu: tools and OS actions

**Feature**: `specs/013-file-menu-tools` | **Plan**: [plan.md](plan.md) | **Contract**: [contracts/operations.md](contracts/operations.md)

The renderer sends only identifiers. The service resolves every path, object, and tool name from its own retained reads (spec FR-002).

## 1. Payloads (renderer to service)

| Operation or action | Payload | Rules |
|---|---|---|
| `openDifftool` | `{repositoryId, source, variant}` | `source` = `{changesId, fileIds}` (History) or `{snapshotId, entryIds, list: "unstaged" \| "staged"}` (Commit view). 1 to `DIFFTOOL_FILES_PER_ACTION` unique IDs. `variant` = `parent-commit` \| `parent-working` \| `commit-working` for History; absent for the Commit view. |
| `openFile` | `{repositoryId, source, version, verb}` | `source` = `{changesId, fileId}` \| `{entryId}`. `version` = `working` \| `revision`. `verb` = `open` \| `openWith` \| `edit`. `edit` only with `working`. `revision` only with `{changesId, fileId}`. |
| `saveFiles` | `{repositoryId, changesId, fileIds, defaultName?}` | 1 to `SAVE_FILES_PER_ACTION` unique IDs. `defaultName`: 1 to 255 UTF-16 units, only the default name of the Save dialog (plan D7); the shell ignores a name outside the component rule, and the forwarded request drops it. Native-first: the shell adds the target after its dialog. |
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
- Result, in this order: Cancel gives `CANCELED`, and the 4-hour limit gives `DEADLINE`. Otherwise, any child exit other than 0 gives `GIT_FAILED` with the `outputTail` of the first failing child in file order (`result: {outputTail}`, at most 20 lines, at most 4 KiB, shown as text; contract Δ7). When every child exits 0, the result is `{exits}`, one 0 per file in request order. A success never holds another code. Output volume never ends a tool: its stdout and stderr drain into the bounded tails and never give `OUTPUT_LIMIT` (contract Δ4).

## 4. Open request (service and shell)

- Resolved path: the worktree path of the entry (`working`), or the revision copy path (`revision`, §5).
- Private `shellOpen {operationId, repositoryId?, path, verb}`. Root: the worktree or the revisions folder.
- Service check first: the trust action `open` (plan D4), for both sources. A stored or a session approval passes. The states `untrusted` and `changed` ask before the service sends `shellOpen`. An input-limited listing refuses with the existing trust text.
- Shell checks in order: the no-reparse walk below the root (a name-surrogate reparse point, by the `NAME_SURROGATE` bit of its tag, `file_facts.rs:1277`, refuses `path` at a folder component; another tag gets the fact of its type at the final component and is not refused for its tag; another tag at a folder component stops the open, gives `Other`, and refuses `path`, as reveal does, spec FR-026, plan D5); final component not a link; not a folder; present; for `open` and `openWith`, `AssocIsDangerous` FALSE; for `edit`, `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")` = `S_OK`.
- Replies: `opened`, `canceled`, `absent`, `refused{reason: link | folder | dangerous | no-edit-verb | path}`, `failed{hresult}`.

## 5. Revision copy

- Path: `<service cwd>/revisions/<sessionId>/<uuid>/<name>`.
- `sessionId`: one per service session, held by the named mutex `Local\Arbareto-revisions-<sessionId>` while the session runs. The shell takes it at the handshake on a holder thread (`ProcessRequests::set_session`) and releases it at the next service exit. Without the hold, `shellOpen` has no revisions root.
- `name`: the last component of the entry path, strict UTF-8, valid by the native `isComponent` rule.
- Bytes: `cat-file --filters --path=<path> <blob>`, streamed with `wx`, at most `REVISION_FILE_BYTES`.
- Life: until the next shell start after the session ended.

## 6. Save plan

- Repository paths: `{worktreeRoot, gitDirectory, commonDirectory}` as the service knows them. The service sends them in the private `saveOpen.repository` frame (contract Δ4). The forwarded request carries only `target` or `folder`. The shell opens each one and the chosen folder, and reads each normalized final path (`GetFinalPathNameByHandleW`): `VOLUME_NAME_GUID` first, `VOLUME_NAME_DOS` when that read fails. For the repository folders, it reads both forms where each read succeeds. It compares only the same form: GUID against GUID, DOS against DOS (plan D7). On WSL, the shell reads only the DOS final path of each folder, and that path of the opened chosen-folder handle selects the rule (a folder without it gives `unreadable`): a folder in the repository's distro resolves with `realpath -e` in the distro and gets the 001 §11 identity probe for the canonical path and its parents (plan D13).
- Writer: the shell. It writes each file relative to the chosen-folder handle that it checked and kept open (relative `NtCreateFile`). The service only streams the bytes.
- One file: `{target, temp: ".<uuid>.arbareto-save"}` (51 UTF-16 units for every target name). The shell creates the temp file with create-new, writes the streamed bytes, then renames it over the target.
- Several files: `{folder, items}`. `items` holds 2 to `SAVE_FILES_PER_ACTION` component arrays, in stream order. Each array is the path below the longest common folder, by component. The service builds this layout and checks each component against the channel `Component` schema (`isComponent`) before it sends `saveOpen`. A bad component refuses `name` with state `rejected`, before any frame. `created: [paths and folders]` for the Cancel and create-failure cleanup.
- Checks before any write: no repository final path equals the final path of the chosen folder or is a component prefix of it (else `in-repository`; a failed open, no readable form of a final path, or a failed resolve or identity step for a distro folder gives `unreadable`, plan D7 and D13; a link or a junction is not refused as such), every component of each `items` array passes `isComponent` (else `name`), each existing folder that the no-reparse layout walk opens passes the same final-path check (else `in-repository` or `unreadable`, spec FR-032; only an absent folder ends the walk, and any other failed open gives `unreadable`), no target exists (else `exists` with the list), count at most `SAVE_FILES_PER_ACTION`, each size at most `REVISION_FILE_BYTES`, total at most `SAVE_TOTAL_BYTES`.
- Writes: through the no-reparse walk below the chosen folder. Each existing folder that a write opens passes the final-path check again (else the `saveWrite` refusal `in-repository` or `unreadable`, T089, accepted by the user 2026-12-01).

## 7. Rename review and stop-tracking review

Rename review (bound until the run):
- source: `{path, mode: 100644 | 100755, oid}` from `ls-files --stage -z`;
- working: `{identity, sha256, size}` from the shell facts; on WSL, `identity` is the WSL identity (file-system ID and inode) of the identity probe, and the source must lie on the file system of the worktree root (T072);
- target: `{path, parentChainFolders: true, exists: false, tracked: false}`;
- HEAD, operation state, index digest.

Run plan: candidate lines `0 <zero-oid>\t<old>` and `<mode> <oid>\t<new>`; an `update-index` exit other than 0 gives `GIT_FAILED{outputTail}` and publishes nothing; then `fileMove {parent, handle, name, replace: false}`.

Stop-tracking review:
- entry: `{path, mode, oid}` with "equals HEAD" from porcelain v2 (no record, or X = `.`);
- HEAD, operation state, index digest.

Run plan: candidate line `0 <zero-oid>\t<path>`; an `update-index` exit other than 0 gives `GIT_FAILED{outputTail}` and publishes nothing.

## 8. Refusal reasons

| Reason | Actions |
|---|---|
| `no-difftool`, `difftool-name`, `unknown-difftool`, `unreadable` (`WORKBENCH_UNAVAILABLE`) | `openDifftool` |
| `path` (a row path that is no strict UTF-8, or a Windows path name on the native Windows route, state `rejected`), `limit` (an argument array above the command-line bound, state `failed`) | `openDifftool` |
| `UNKNOWN_TARGET` `path` (native Windows route: a listing path with a component that fails the channel `Component` schema) | `openFile` `working`, `revealPath` |
| `WORKBENCH_UNAVAILABLE` `path` (WSL route: a component that fails the channel `Component` schema, such as an empty, `.`, or `..` component, `aux`, or a name that ends in a dot, or no exact UNC form) | `openFile` `working`; `revealPath` gives `UNKNOWN_TARGET` `path`, because reveal has no other refusal code |
| `no-difference` (`WORKBENCH_UNAVAILABLE`) | `openDifftool` working variants |
| `shallow`, `added`, `deleted`, `submodule`, `link`, `type-changed`, `untracked`, `conflicted` | `openDifftool`, `openFile` (`revision`), `saveFiles` as listed in plan D3, D6, D7 |
| `dangerous` | `openFile` `open`, `openWith`, for `working` and `revision` (two texts, plan D12) |
| `no-edit-verb` | `openFile` `edit` |
| `absent`, `folder`, `path` (shell replies: `WORKBENCH_UNAVAILABLE` for `openFile`; `UNKNOWN_TARGET` for `revealPath`) | `openFile`, `revealPath` |
| `link` | `shellOpen` reply: a link or junction in the final component |
| `name` | `openFile` `revision`, `saveFiles` |
| `path` (`WORKBENCH_UNAVAILABLE`; native Windows route: `windowsPathspecRefusal`, 005 contract Δ3 "Windows path names") | `openDifftool`, `openFile` `revision` (after `name`), `saveFiles` (after `name`) |
| `limit` (`OUTPUT_LIMIT`) | `openFile` `revision`, `saveFiles` |
| `exists` | `saveFiles` (several files) |
| `in-repository`, `unreadable` | `saveFiles` (one file and several files), from the shell check of plan D7 and D13 |
| trust denied (004 trust result) | `openDifftool`, `openFile`, `saveFiles` |
| `untracked`, `link`, `submodule`, `index-flag`, `absent`, `not-regular` (a folder or another non-file source), `same-path`, `path` (a row path that fails `namesOf`, plan D8), `target-name`, `target-tracked`, `target-folder`, `target-exists`, `case-only` | `rename-file` review. A `to` that is not valid UTF-8 gets `INVALID_REQUEST` from the payload schema (contract Δ8), before the review. |
| `target-exists`, `identity`, `case-only` | `fileMove` reply; `rename-file` result `index-only{reason}` |
| `identity`, `both-names`, `error{code}` | WSL move script reply; `both-names` is a `rename-file` result, and `error` gives `index-only{error}` |
| `untracked`, `staged`, `submodule`, `index-flag`, `unborn` | `stop-tracking` |
| 001 codes `OPERATION_IN_PROGRESS`, `CONFLICTED`, `LOCKED`; 008 `index-change-hook` | `rename-file`, `stop-tracking` |
| `GIT_FAILED{outputTail}` (not a reason; never classified) | `openDifftool`; `update-index` exit other than 0 in `rename-file` and `stop-tracking` |

Existing names in `WORKBENCH_UNAVAILABLE_REASONS` win: `unborn`, `limit`, `path`, `unreadable`, `conflicted`, `submodule`. The names `unknown-difftool`, `same-path`, and `target-tracked` are additions beyond the design that T015 kept; T015 dropped `difftool-limit` (contract Δ7). `target-name` and `both-names` are MUST (spec FR-038, FR-057). `in-repository` comes from the user answer of 2026-11-25.

## 9. Results

- `openDifftool`: progress phase `difftool` with counter `open` while tools run. At the end: `CANCELED` after Cancel, `DEADLINE` at the 4-hour limit, else `GIT_FAILED{outputTail}` of the first failing child in file order, else `{exits}` with only zeros (contract Δ7).
- `openFile`: no value on success \| `canceled` \| refusal `{reason}` \| `{hresult}` \| `{error}` for a local write failure of the revision copy (contract Δ7).
- `saveFiles`: `{saved: n}` \| `canceled` \| refusal `{reason}` \| `{error, removed}`. Cancel during the write: state `canceled` with `{removed: n}`. Cancel during `saveOpen`: state `canceled` with `{removed}` (T093, accepted by the user 2026-12-01). Cancel after `saveClose done` gives `canceled` with `{saved}`. A local write failure gives `{error, removed}` (contract Δ7).
- `rename-file`: from a fresh read: `renamed` \| `index-only{reason, hresult, error, or code}` (`error` only on WSL; `code` is the `REFUSED_CODES` value of a generic shell refusal, such as the walk deadline, a WSL run without a record, or `INVALID_REQUEST`, when the fresh read shows the moved index and the file at the old path; main-session decision of 2026-11-30, accepted by the user 2026-12-01) \| `both-names` (WSL) \| `unchanged` \| `GIT_FAILED` with `unchanged` and `outputTail`.
- `stop-tracking`: from a fresh read: `untracked` \| `unchanged` \| `GIT_FAILED` with `unchanged` and `outputTail`.

## 10. View state (renderer)

- `HistoryPanes.order`: `{key: "path" | "extension" | "status", layout: "tree" | "flat"}`. Saved like the pane layout. Default `{path, tree}`.
- Diff tool status: `{operationId, open: n}` per repository.
- Extension: the text after the last "." of the last component, when that "." is not its first character; else empty.
