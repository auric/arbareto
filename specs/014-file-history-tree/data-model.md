# Data Model: File History and File Tree

**Feature**: `specs/014-file-history-tree` | **Date**: 2026-11-25

"002 dm §n" and "005 dm §n" name sections of the earlier data models. Every rule that this file does not change stays in force.

## 1. Path filter (renderer to service)

| Field | Type | Rule |
|---|---|---|
| `paths` | array of `RepoPath`, 1 to 32 items | `HISTORY_FILTER_PATHS`. Unique. Order as the renderer sends it. |
| `RepoPath` | string | Well-formed UTF-8, 1 to 4,096 bytes. No NUL. No leading or trailing `/`. No empty, `.`, or `..` component. |
| total | bytes | The sum of the UTF-8 bytes of all paths is at most 16,384 (`HISTORY_FILTER_PATH_BYTES`). |

Each check has one layer (plan.md D2):
- Renderer: removes repeated paths; offers F and "Add <old> to the filter" only for 1 to 32 distinct paths; makes H, F, and T unavailable for a non-UTF-8 row path; keeps H and F available for a row path that `windowsPathspecRefusal` refuses, because it has no host-OS fact. On a Windows host without a WSL route, the service refusal with reason `path` is the answer (contract Δ3 "Path names"), and the renderer shows it. The renderer never infers the host from `location.kind` or `osBuild` (research.md R7). T stays available for such a row: the reveal compares tree entry names byte for byte and passes no pathspec.
- Schema: an array of strings with 1 to 32 items; at least one of `text` and `paths`; no unknown field.
- Service, before any Git process: the form rules of `RepoPath` (reason `path`), on a native Windows route the `windowsPathspecRefusal` rule (reason `path`), the repeats (reason `path-repeat`), and the byte bounds (reason `length`) (contract Δ3). The WSL route checks only `repoPathRefusal`.

A path p is in the filter when p equals a filter path f, or p starts with the bytes of f followed by `/` (spec FR-020).

## 2. Search (changes 002 dm §6)

| Field | Type | Rule |
|---|---|---|
| `text` | string or absent | As 002 dm §6. |
| `paths` | §1 or absent | At least one of `text` and `paths` is present. |
| `mode` | `ordered` or `unordered` | `unordered` for any search with `paths`. `ordered` keeps the 002 rule. |
| `flags` | `Uint8Array` indexed by topology ID | Unordered mode only. One flag per interned match. At most `HISTORY_VIEW_COMMITS` flags; one more sets `broken`. |
| `broken` | boolean | Set by a flag above the bound, or by the end check. Gives `HISTORY_CHANGED` reason `order`. |
| `malformed` | boolean | Unordered mode only. Set by a repeated OID. Gives `MALFORMED_GIT_OUTPUT`. The ordered mode keeps its 002 rule, where a repeat sets `broken` (`history-search.ts:140`). |
| `count` | integer | Final only in the terminal response. |

**Rules (unordered mode)**
- At most `HISTORY_VIEW_COMMITS` flags. Otherwise `broken`.
- The end check runs after both the stream and the search-owned load end (`history-view.ts:683`). Every flagged ID must have a row below `served`. Otherwise `broken`, and the view becomes stale.
- A repeated OID gives `MALFORMED_GIT_OUTPUT`, and the view becomes stale (spec FR-015).
- A nonzero Git exit ends only the search, by the 001 §7 promisor rule: `OBJECT_MISSING` with the remedy under a promisor remote, else `GIT_FAILED`. The view stays fresh: its rows stay, and a load or a text search still runs.
- Two stale rules of the 002 text search stay in force for a path search. These checks run before the exit check. Malformed stream lines give `MALFORMED_GIT_OUTPUT` (`history-view.ts:707`). The diagnostic output limit gives `OUTPUT_LIMIT` (`history-view.ts:710`). In both cases the view becomes stale.

**Known match state (unordered mode)**
- While the stream runs, no row is known (`known` = 0).
- After the stream ends, every served row is known. Its state is `flags[idOf(row)]`.

**State transitions (unordered mode)**

```text
(paths at F, H, Add, or Enter) ──refusal──▶ refused (no Git process)
                                ──start──▶ running ──exit 0, every flagged ID has a row below served at load end──▶ finished
                                            running ──repeated OID──▶ failed (MALFORMED_GIT_OUTPUT; view stale)
                                            running ──flag above HISTORY_VIEW_COMMITS──▶ failed (HISTORY_CHANGED order; view stale)
                                            running ──flagged ID without a row below served at load end──▶ failed (HISTORY_CHANGED order; view stale)
                                            running ──malformed line or diagnostic output limit──▶ failed (MALFORMED_GIT_OUTPUT or OUTPUT_LIMIT; view stale)
                                            running ──nonzero exit──▶ failed (OBJECT_MISSING with the remedy under a promisor remote, else GIT_FAILED; view fresh)
                                            running ──cancel / new search / close──▶ stopped
```

The matching probe runs only when `text` is present.

## 3. History view (changes 002 dm §1)

| Field | Type | Rule |
|---|---|---|
| renderer `filterPaths` | §1 or empty | Kept across Refresh and a scope switch. Cleared by the chip, "Show all files", and Ctrl+Shift+H. Not stored across sessions. The service view has no path field: the paths of a search are an argument of that search. |

## 4. File tree (service, per view)

| Field | Type | Rule |
|---|---|---|
| `treeId` | opaque identifier | One per view and commit. A new `readTree` for another commit replaces it. |
| `oid` | commit OID | Must be a row of the view, else `UNKNOWN_TARGET`. |
| `repositoryGeneration` | workspace generation | Carried by every tree request (005 contracts/operations.md:16), checked only for `readTree {viewId, oid}`. Another generation gives `REPOSITORY_CHANGED` at acceptance, as 005 `readCommitChanges` (005 contracts/operations.md:17). |
| lifetime | rule | A view release, a new `readTree` of the view, and a Refresh that replaces the view drop the tree. A later read on its `treeId` gives `UNKNOWN_TARGET`. Reads on a retained `treeId` check no generation, because a commit OID names fixed objects, as 005 `readCommitFile` and `readBlame` (spec FR-030). |
| `folders` | map `folderId` to folder | The loaded folders. |
| `records` | integer | At most 100,000 in total (`FILE_TREE_RETAINED_RECORDS`), the root entries included. So a subfolder holds at most 99,999 entries when the root holds one entry. |

### 4.1 Folder

| Field | Type | Rule |
|---|---|---|
| `folderId` | opaque identifier | Unique in the tree. The root has its own ID. |
| `pathBytes` | bytes | The folder path. Empty for the root. |
| `treeOid` | tree OID | From the parent record. The commit OID for the root. |
| `entries` | §4.2 list | Folders first, then `compareNames` order. |
| `completeness` | `{state: "complete"}` or `{state: "limited", code: "OUTPUT_LIMIT", reason, shown}` | The 005 `ChangesLimited` form (`src/contracts/envelope.ts`). `limited` when the folder breaks a bound; then `entries` is empty and `shown` is 0. `reason` is one of `STATUS_LISTING_BYTES`, `STATUS_LISTING_RECORDS`, `FILE_TREE_RETAINED_RECORDS`, and `COMMIT_CHANGES_RESULT_BYTES`. The first bound in this order that the folder breaks gives the reason (plan.md D5). |

### 4.2 Tree entry

| Field | Type | Rule |
|---|---|---|
| `record` | integer | Index in the folder listing. With `treeId` and `folderId`, it names the entry. |
| `kind` | `folder`, `file`, `executable`, `link`, `submodule` | From mode and type: `040000 tree`, `100644 blob`, `100755 blob`, `120000 blob`, `160000 commit`. Another pair gives `MALFORMED_GIT_OUTPUT`. |
| `nameBytes` | bytes | No `/`, else `MALFORMED_GIT_OUTPUT`. Shown with the 001 path text rules. |
| `oid` | object OID | Kept by the service only. |

The entry has no size. The listing runs `ls-tree -z` without `-l`, because `-l` prints `BAD` for a missing blob and exits 0 (research.md R2 P4). §6 reads the size of the selected blob.

## 5. Reveal

| Field | Type | Rule |
|---|---|---|
| `reveal` | `RepoPath` | Optional in `readTree {viewId, oid, reveal}`. The service checks it by the §1 `RepoPath` form and the 4,096-byte bound: not empty, well-formed UTF-8 (no lone surrogate), no NUL, no leading or trailing `/`, and no empty, `.`, or `..` component. This check runs before the depth check and before any Git process. A bad `reveal` gives `INVALID_REQUEST`. |
| depth | integer | The only definition of the reveal depth. It is the number of `/`-separated components of `reveal`: `a/b/c.txt` has depth 3. At most 64 (`FILE_TREE_REVEAL_DEPTH`). Above: `OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH`, and no Git process. The service runs at most depth + 1 listings: the root, then each component that is a folder. |
| `revealed` | `{folderId, record}`, `absent`, or `{state: "limited", folderId}`; optional | The result holds `revealed` only when the request holds `reveal`. `absent` when a component is missing, or when the last component is no entry. The renderer then shows the FR-025 text. `limited` when the reveal stops at a `limited` folder of the path (§4.1): `folderId` names that folder, the root or the deepest folder in `folders`. The renderer expands each folder above it, selects and focuses that folder, and shows the plan.md D9 "Reveal stopped" text. When `folderId` is the root, the renderer shows the plan.md D9 "Tree limit" text. Only after T does it move the focus to that text row (plan.md D5, T073). |

## 6. Tree file content

| Field | Type | Rule |
|---|---|---|
| `commit` | commit OID | The tree's commit. |
| `pathBytes` | bytes | The entry path. |
| `kind` | §4.2 kind | `file`, `executable`, `link`, or `submodule`. |
| `content` | base64, at most 4 MiB | Stored blob bytes. Absent with a reason. |
| `lines` | integer | At most 100,000 (`BLAME_FILE_LINES`). |
| `reason` | `binary`, `size`, `lines`, `path`, `submodule` | Why no content shows. The size comes from `cat-file --batch-check` of the blob OID, before any content read. Its `<object> SP missing` line takes the 005 missing-object rule instead (`hasPromisor`): `OBJECT_MISSING` with the remedy in a promisor repository, else `GIT_FAILED`. `path`: the entry path is not valid UTF-8, or the contract Δ3 "Path names" rule refuses it, so no pathspec argv item can carry it. The text is "This path name is not supported.". The WSL route checks only `repoPathRefusal`. |
| `oid` | object ID | The commit that the submodule entry records. Present only for a submodule. It comes from the retained listing (§4). |

## 7. Blame source (changes 005 dm §10)

`BlameSource` gains `{treeId, folderId, record}` (title `BlameTreeFile`). It gives the commit and the entry path of §4. It replaces 005 step 1, and no `ls-tree -l` runs on this path:
- The retained record gives the kind and the blob OID. A submodule gives the 005 reason `submodule` with no Git process.
- An entry path that is not valid UTF-8, or that the contract Δ3 "Path names" rule refuses, gives `BLAME_UNAVAILABLE` reason `path` with no Git process. This check runs before the size step.
- `cat-file --batch-check` with `--no-lazy-fetch` reads the size of the blob OID, as §6 does. The `<object> SP missing` line takes the same `hasPromisor` rule: `OBJECT_MISSING` with the remedy in a promisor repository, else `GIT_FAILED` (spec FR-002). Above 4 MiB gives the 005 reason `size`.
- The 005 steps 2 to 6 then run unchanged.

## 8. Renderer state (not stored)

| Field | Rule |
|---|---|
| `changesTab` | `changed` or `tree`. Stays when the selected commit changes. |
| `expanded` | Folder IDs of the current tree. Cleared with a new `treeId`. Amended (2026-12-22): a History Refresh with the same selected commit is an exception. The shown tree stays until the new tree has loaded, and `expanded`, the selection, and the open file stay after that. The retained folder IDs then map to the folder IDs of the new `treeId`. A folder expansion in flight at the Refresh is lost and needs a second click (accepted). |
| tree recovery | Plan.md D5 "Renderer after a failed tree read" (spec FR-030). Only a failure of the current `readTree {viewId, oid}` request or of a read on the current `treeId` starts a recovery. The current `treeId` becomes older when the renderer sends a new `readTree {viewId, oid}`. Every late response of an older request or of a read on an older `treeId`, success or failure, changes nothing. Each reload below sends the current path as `reveal` only by the `treeSelection` rule (`repoPathRefusal`); otherwise it sends no `reveal`. `REPOSITORY_CHANGED` from `readTree {viewId, oid}`: one new `readTree {viewId, oid, reveal}` with the current path; a second `REPOSITORY_CHANGED` from that reload: the 005 changed-files failure state and no further read. `UNKNOWN_TARGET` from `readTree {viewId, oid}`: the commit left the view; the 005 changed-files failure state and no further read. `UNKNOWN_TARGET` inside the current tree while no `readTree {viewId, oid}` is pending: one new `readTree {viewId, oid, reveal}` with the current path, and the plan.md D9 "Tree reloaded" text. `FILE_TREE_REVEAL_DEPTH`: the root with no `reveal`, and the D9 "Reveal limit" text. |
| `treeSelection` | `{folderId, record}` and its path. The renderer builds the path from the folder `pathBytes` and the entry `nameBytes` with `TextDecoder("utf-8", {fatal: true})`. A decode failure gives no `reveal`. On a new commit, the renderer sends the path as `reveal` only when the decode succeeds and the shared contract check `repoPathRefusal` (`src/contracts/repo-path.ts`, §5, the check of the service) gives null for it. Otherwise the renderer sends no `reveal`: the tree opens at the root with the plan.md D9 "Path missing" text, as for `absent`. An `INVALID_REQUEST` from `readTree` is a defect: the renderer shows the tree failure state (the 005 changed-files failure state) and sends no further read. |
| `stickyRule` | Active while `filterPaths` is non-empty: the first row whose path or old path is in the set. |
| `renameNotice` | The first rename record with the new path in the set and the old path outside. At 32 distinct paths, the button is unavailable with the limit text. "In the set" follows §1. |
| `movedNotice` | The short ID of the selected commit when 002 FR-042 moved the selection away from it after F or H. |
