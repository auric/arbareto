# Data Model: File History and File Tree

**Feature**: `specs/014-file-history-tree` | **Date**: 2026-11-25

"002 dm §n" and "005 dm §n" name sections of the earlier data models. Every rule that this file does not change stays in force.

## 1. Path filter (renderer to service)

| Field | Type | Rule |
|---|---|---|
| `paths` | array of `RepoPath`, 1 to 32 items | `HISTORY_FILTER_PATHS`. Unique. Order as the renderer sends it. |
| `RepoPath` | string | Well-formed UTF-8, 1 to 4,096 bytes. No NUL. No leading or trailing `/`. No empty, `.`, or `..` component. |
| total | bytes | The sum of the UTF-8 bytes of all paths is at most 16,384 (`HISTORY_FILTER_PATH_BYTES`). |

The schema bounds the count. The service checks the form, the repeats, and the byte bounds before any Git process (contract Δ3).

## 2. Search (changes 002 dm §6)

| Field | Type | Rule |
|---|---|---|
| `text` | string or absent | As 002 dm §6. |
| `paths` | §1 or absent | At least one of `text` and `paths` is present. |
| `mode` | `ordered` or `unordered` | `unordered` for any search with `paths`. `ordered` keeps the 002 rule. |
| `flags` | `Uint8Array` indexed by topology ID | Unordered mode only. One flag per interned match. |
| `count` | integer | Final only in the terminal response. |

**Known match state (unordered mode)**
- While the stream runs, no row is known (`known` = 0).
- After the stream ends, every served row is known. Its state is `flags[idOf(row)]`.

**State transitions (unordered mode)**

```text
(paths at F, H, Add, or Enter) ──refusal──▶ refused (no Git process)
                                ──start──▶ running ──exit 0, every flagged ID is a row at load end──▶ finished
                                            running ──repeated OID──▶ failed (MALFORMED_GIT_OUTPUT)
                                            running ──flagged ID without a row at load end──▶ failed (HISTORY_CHANGED order; view stale)
                                            running ──nonzero exit──▶ failed (failedRead: OBJECT_MISSING or GIT_FAILED)
                                            running ──cancel / new search / close──▶ stopped
```

The matching probe runs only when `text` is present.

## 3. History view (changes 002 dm §1)

| Field | Type | Rule |
|---|---|---|
| `filterPaths` | §1 or empty | Service: the paths of the running or last search. The name differs from `View.paths`, which holds the shallow and graft paths. |
| renderer `filterPaths` | §1 or empty | Kept across Refresh and a scope switch. Cleared by the chip, "Show all files", and Ctrl+Shift+H. Not stored across sessions. |

## 4. File tree (service, per view)

| Field | Type | Rule |
|---|---|---|
| `treeId` | opaque identifier | One per view and commit. A new `readTree` for another commit replaces it. |
| `oid` | commit OID | Must be a row of the view, else `UNKNOWN_TARGET`. |
| `generation` | view generation | Another generation gives `REPOSITORY_CHANGED`. |
| `folders` | map `folderId` to folder | The loaded folders. |
| `records` | integer | At most 100,000 in total (`FILE_TREE_RETAINED_RECORDS`). |

### 4.1 Folder

| Field | Type | Rule |
|---|---|---|
| `folderId` | opaque identifier | Unique in the tree. The root has its own ID. |
| `pathBytes` | bytes | The folder path. Empty for the root. |
| `treeOid` | tree OID | From the parent record. The commit OID for the root. |
| `entries` | §4.2 list | Folders first, then `compareNames` order. |
| `completeness` | `complete` or `limited` | `limited` when the folder breaks a bound; then `entries` is empty. |

### 4.2 Tree entry

| Field | Type | Rule |
|---|---|---|
| `record` | integer | Index in the folder listing. With `treeId` and `folderId`, it names the entry. |
| `kind` | `folder`, `file`, `executable`, `link`, `submodule` | From mode and type: `040000 tree`, `100644 blob`, `100755 blob`, `120000 blob`, `160000 commit`. Another pair gives `MALFORMED_GIT_OUTPUT`. |
| `nameBytes` | bytes | No `/`, else `MALFORMED_GIT_OUTPUT`. Shown with the 001 path text rules. |
| `size` | integer or null | Null for a folder or a submodule. |
| `oid` | object OID | Kept by the service only. |

## 5. Reveal

| Field | Type | Rule |
|---|---|---|
| `reveal` | `RepoPath` | Optional in `readTree {viewId, oid, reveal}`. |
| depth | integer | Components of `reveal`. At most 64 (`FILE_TREE_REVEAL_DEPTH`). Above: `OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH`. |
| `revealed` | `{folderId, record}` or `absent` | `absent` when a component is missing, or when the last component is no entry. The renderer then shows the FR-025 text. |

## 6. Tree file content

| Field | Type | Rule |
|---|---|---|
| `commit` | commit OID | The tree's commit. |
| `pathBytes` | bytes | The entry path. |
| `kind` | §4.2 kind | `file`, `executable`, `link`, or `submodule`. |
| `content` | base64, at most 4 MiB | Stored blob bytes. Absent with a reason. |
| `lines` | integer | At most 100,000 (`BLAME_FILE_LINES`). |
| `reason` | `binary`, `size`, `lines`, `path`, `submodule` | Why no content shows. `size` comes from the record, before any read. |

## 7. Blame source (changes 005 dm §10)

`BlameSource` gains `{treeId, folderId, record}` (title `BlameTreeFile`). It gives the commit and the entry path of §4. The 005 steps 1 to 6 then run unchanged.

## 8. Renderer state (not stored)

| Field | Rule |
|---|---|
| `changesTab` | `changed` or `tree`. Stays when the selected commit changes. |
| `expanded` | Folder IDs of the current tree. Cleared with a new `treeId`. |
| `treeSelection` | `{folderId, record}` and its path. On a new commit, the renderer sends the path as `reveal`. |
| `stickyRule` | Active while `filterPaths` is non-empty: the first row whose path or old path is in the set. |
| `renameNotice` | The first rename record with the new path in the set and the old path outside. At 32 paths, the button is unavailable with the limit text. |
| `movedNotice` | The short ID of the selected commit when 002 FR-042 moved the selection away from it after F or H. |
