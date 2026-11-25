# Data Model: Revert from History

Every record below lives in memory for one review or one run. Nothing is stored. Paths cross the contracts as base64 bytes, as in 001 to 008. This file lists only the 012 records and the changes to the 008 records (008 data-model §n).

Terms: C = the selected commit. P = the parent that "Compare with" selects, or the empty tree for a root commit. For a listing row, P = `oids[0]` and C = `oids[1]` of its retained `RawEntry` (`commit-changes.ts`).

## 1. Review payloads (renderer to service)

| Action | Fields | Rules |
| --- | --- | --- |
| `history-revert-files` | `snapshotId`, `changesId`, `fileIds` | Action 1. `fileIds`: 1 to 10,000 unique file IDs of one retained listing. The schema refuses a duplicate ID. |
| `history-reset-files` | `snapshotId`, `changesId`, `fileIds` | Action 2. Same `fileIds` rule. |
| `history-revert-lines` | `snapshotId`, `changesId`, `fileId`, `patchId`, `hunk`, `lines?` | Hunks and lines. `hunk`: the 0-based ordinal of the hunk in the shown patch. `lines`: the 004 line selection (1-based ordinals of `+` and `-` lines of that hunk, ascending). Without `lines`, the whole hunk. |

- `snapshotId` is the `workspace.snapshotId` that the Workbench holds, as 008 sends it. It must be the current snapshot.
- `changesId` must name a retained listing of this repository, else `UNKNOWN_TARGET`. A `fileId` outside the listing gives `INVALID_REQUEST`.
- `patchId` must name the last patch that `readCommitFile` gave for that `fileId` (§3), else `STALE_SELECTION`.
- The renderer sends no path, no object ID, no byte, and no count.

## 2. Review bound (service, per review)

The 008 bound (008 data-model §2) with these changes:

- `action`, `snapshotId`, `changesId`, `commit` (C), `base` (P or the empty tree), `parent` (the 1-based parent number for a merge commit, else null), `outside` (§7), `policyFingerprint`, `indexLock: absent`, and the raw index digest.
- `renormalize`: the canonical `merge.renormalize` value or `absent` (research R4.7). Actions 1 and lines only.
- `files`: one path plan per path (§4), keyed by `entryId` = `"<fileId>"`. A rename gives 2 path plans with the same key.
- `attributes`: per path, the 008 conversion values plus `merge`, from the working files and from the index.
- `objects`: every blob ID that a merge, a hash, or a hunk step produced.
- The frame compares the whole bound with `Bun.deepEquals` at the run. Any difference gives `STALE_REVIEW` with reason `revert-changed`.

## 3. Binding to the commit listing

- The review context gains `commits: {entry, shown}` (`workbench-review.ts`, wired in `session.ts`). `entry(changesId, fileId)` returns the retained `RawEntry`: modes, oids, paths, status (`A`, `D`, `M`, `R`, `T`), and kind (`file`, `link`, `submodule`). `shown(changesId, fileId)` returns the retained patch section and its `patchId`.
- `readCommitFile` now retains the patch section that it returned and gives it a new `patchId`. A later `readCommitFile` of the same file replaces the retained patch and its ID.
- A listing with `base` null (shallow) refuses the whole action with `shallow`.

## 4. Path plan

The 008 file plan (008 data-model §3) with these changes:

| Field | Meaning |
| --- | --- |
| `entryId` | `"<fileId>"`. Both plans of a rename carry it. |
| `pathBytes`, `role` | The literal path. `role`: `path` (A, D, M), `new` or `old` (R). |
| `indexEntry` | `{mode, oid}` or `absent`, from a fresh `ls-files -z --stage -v -- <paths>` read. |
| `flags` | The `-v` tag letter of the entry. A skip-worktree or assume-unchanged tag refuses `index-flag`. |
| `working` | The 008 bound working facts, or `absent`. Streamed digest. |
| `worktreeChange` | `true` when the snapshot status record shows a worktree change for the path. |
| `newIndex` | `{mode, oid}`, `remove`, or `keep`. |
| `write` | `checkout` (the 008 `checkout-index --temp` loop from the published index), `bytes` (`{oid, size, sha256}` of the smudged merge result), `delete` (a permanent `fileDelete` with the bound facts), or `keep`. |
| `folders`, `gitMode` | For an absent target, as in 008. |

Rules:
- Every path with a `newIndex` other than `keep`, or with a `write` other than `keep`, is an index-part item. A path whose entry stays gets its current entry again (plan invariant 2).
- A `delete` binds a digest only up to 1 MiB (005 contract Δ6). Action 1 refuses a larger added file with `size`. Action 2 binds only the size and the last-write time of a larger file, and the modal names it (spec FR-025).
- `write: bytes` re-reads the bytes at the run, checks the SHA-256, and sends them in `fileReplace` `working` `bytes` (008 contract Δ6). It is never used for an absent target.

## 5. Action rules per row

### 5.1 Action 1 (`history-revert-files`) and the merge step

The merge step for one side: `merge(ours)`.
- `ours` = C: the result is P, with no process.
- `ours` = P: the result is no change, with no process.
- Else `git merge-file --object-id --diff-algorithm=histogram <ours> <C> <P>`: exit 0 = clean (result ID on stdout); 1 to 127 = `overlap`; 255 = `cannot-merge`; any other exit = `GIT_FAILED`.

Index side: `ours` = the index blob. Working side:
- No worktree change: the working result is the new index entry (`write: checkout`).
- A worktree change: `ident` set refuses `ident`; the working file must be at most 1 MiB, else `size`; `hash-object -w --stdin --path=<p>` gives the clean blob; the round-trip proof `cat-file --filters --path=<p> <oid>` must equal the working bytes, else `line-endings`; then `merge`; then the smudge `cat-file --filters --path=<p> <result>` up to `REVERT_FILE_BYTES`, else `size`; then the check-in proof `hash-object --path=<p> --stdin` (no `-w`) must equal the result ID, else `line-endings`; then `write: bytes`.

| Status | Current state | Result |
| --- | --- | --- |
| `M` | index entry and file, both sides clean | `newIndex` = index result; `write` per the working side |
| `M` | no index entry | refuse `not-tracked` |
| `M` | index entry, file absent | refuse `overlap` |
| `A` | index entry = C (mode and oid), no worktree change, file at most 1 MiB | `newIndex: remove`, `write: delete` |
| `A` | index entry = C, no worktree change, file above 1 MiB | refuse `size` |
| `A` | index entry and file both absent | no-op |
| `A` | index entry absent, file present | refuse `untracked` |
| `A` | any other state | refuse `overlap` (spec FR-016 text) |
| `D` | index entry and file both absent | `newIndex` = P, `write: checkout` (creates missing folders) |
| `D` | index entry absent, a name on disk | refuse `in-the-way` |
| `D` | index entry = P, no worktree change | no-op |
| `D` | any other state | refuse `overlap` |
| `R` | old path free, new path tracked, no worktree change at the new path | merge at the new path; `new`: `newIndex: remove`, `write: delete`; `old`: `newIndex` = result with the P mode, `write: checkout` |
| `R` | worktree change at the new path | refuse `unstaged-changes` |
| `R` | new path without an index entry | refuse `not-tracked` |
| `R` | old path not free (index entry, disk name, or blocked parent) | refuse `in-the-way` |
| any | needed mode change | refuse `mode` |
| `T`, link, submodule | — | refuse `type`, `symlink`, `submodule` |

- Size (spec FR-021): the `cat-file --batch-check` sizes of P, C, and the index blob must be at most `COMPARED_RAW_VERSION_BYTES` (1 MiB) each, else `size`. An added file needs only the 1 MiB delete rule. A deleted file restores P through `checkout` and needs no size check.
- Binary content succeeds only through the shortcuts. Else `merge-file` exits 255, which refuses `cannot-merge`.
- A file whose results equal its current state gets no write. When no file of the set changes, the review refuses `nothing-to-revert`.

### 5.2 Action 2 (`history-reset-files`)

| Status | Result |
| --- | --- |
| `M` | `newIndex` = P at the path; `write: checkout` |
| `A` | `newIndex: remove`; `write: delete` (a file with an index entry); an untracked file at the path refuses `untracked` |
| `D` | `newIndex` = P; `write: checkout`; a disk name without an index entry refuses `in-the-way` |
| `R` | `old`: `newIndex` = P, `write: checkout` (a tracked file at the old path is overwritten); `new`: `newIndex: remove`, `write: delete` |

- Deletes run last, after all writes.
- `local`: every target path with a snapshot entry (staged or unstaged change against HEAD).
- `later`: every target path whose index entry differs from its C entry (mode or oid), or whose C entry is absent and whose index entry is present.
- No size limit per file. A delete of a file above 1 MiB binds its size and its last-write time only.

### 5.3 In-the-way rules (both actions)

- A name that the index lacks and the disk holds is in the way, also an ignored file (008).
- A link, a file, or an error fact at a parent folder blocks (008).
- A name that differs only in letter case refuses `path` (008 `exactName`).
- Index folder and file conflict: no stage-0 entry may exist at a parent path or below the target, else `in-the-way`.
- For an absent target, a `.git` name in an existing parent folder refuses `nested-repository`.

## 6. Line plan (`history-revert-lines`)

1. Take the retained patch by `patchId`. Parse it with `parsePatch(section, path, oldPath)`.
2. Pick the hunk by its ordinal. Run `subHunk(header, hunk, "unstage", lines ?? all change lines)`. The refusals `new-file`, `deleted-file`, `eof-newline`, and `context-only` carry over. A status `R` row refuses `rename`.
3. Read the C blob up to 1 MiB (`COMPARED_RAW_VERSION_BYTES`), else `size`.
4. Fit proof: all hunks reversed on the C blob must give the P blob ID, else `MALFORMED_GIT_OUTPUT`.
5. theirs = `applyToContent(C blob, sub, true)`, written with `hash-object -w --no-filters --stdin`.
6. Run §5.1 for status `M` with this theirs in place of P. The path and the mode stay.

Limits: 1 hunk per action; the C blob and an unstaged working file at most 1 MiB each; the smudged result at most `REVERT_FILE_BYTES`; the patch at most `CANONICAL_DIFF_BYTES` (a limited patch shows no hunks).

## 7. Plans for the confirmation (service to renderer)

| Review `action` | Plan fields |
| --- | --- |
| `history-revert-files` | `commit`, `base`, `parent`, `outside`, `count`, `paths` (first 20 in tree order), `added`, `deleted`, `renamed`, `unchanged` |
| `history-reset-files` | `commit`, `base`, `parent`, `outside`, `count`, `paths` (first 20), `added`, `renamed`, `local: {count, paths}`, `later: {count, paths}` |
| `history-revert-lines` | `commit`, `base`, `parent`, `outside`, `fileBytes`, `lines` (the count of selected `+` and `-` lines, or null for a whole hunk) |

- `commit` and `base` are full object IDs. The renderer shows the short form of the History view.
- `parent`: the 1-based parent number of a merge commit, else null (spec FR-009).
- `outside`: `true` when C is not an ancestor of HEAD (`merge-base --is-ancestor`, exit 1), or HEAD is unborn. Exit 0 gives `false`. Other exits give `GIT_FAILED`.
- `unchanged`: the count of files of the set that need no write.
- `local.paths` and `later.paths`: at most 20 each, in tree order.
- The renderer builds every text from these fields and `history-revert-text.ts`.

## 8. Refusal reasons

New in `REVERT_FILE_REASONS`: `overlap`, `cannot-merge`, `not-tracked`, `merge-attribute`. New in `WORKBENCH_UNAVAILABLE_REASONS`: `shallow`, `merge-renormalize`. Reused: `nested-repository` (004), every 008 reason, and the 001 support reasons.

| Reason | Applies to | Source fact |
| --- | --- | --- |
| `overlap` | action 1, lines | a `merge-file` exit 1 to 127, or a §5.1 state rule |
| `cannot-merge` | action 1, lines | a `merge-file` exit 255 |
| `not-tracked` | action 1 | no index entry at the path (`M`) or the new path (`R`) |
| `merge-attribute` | action 1, lines | `check-attr` or `check-attr --cached` gives a `merge` value other than `unspecified` |
| `merge-renormalize` | action 1, lines | `merge.renormalize` canonical value `true` |
| `shallow` | all | listing `base` null |
| `nested-repository` | all | a `.git` name in an existing parent folder of an absent target |
| `unstaged-changes` | action 1 `R` | worktree change at the new path |
| `ident` | action 1, lines | `ident` set and a worktree change |
| `encoding` | action 1, lines | `working-tree-encoding` set (001 reason) |
| `rename` | lines | status `R` (001 reason) |
| `nothing-to-revert` | action 1, lines | no path of the set changes |
| `limit` | files | more than `MULTI_FILE_ACTION_FILES` |
| 008 and 001 reasons | all | as 008 data-model §7 |

Refusal order: plan.md D7. The refusal value is the 008 value: `{reason}`, or `{reason, files: [{path, reason}], more}` for file reasons (first 20 files in tree order).

## 9. Run result

`RevertRun` (008 data-model §9) with these changes:
- `action` gains the 3 actions.
- `files[]` items carry `fileId` in place of `entryId` for the 012 actions.
- Outcome fold per `fileId`: `reverted` only when every path of the file is `reverted`. Else the worst path outcome, in the order `changed-outside`, `not-changed`, `unstaged-only`, `not-started`.
- A `delete` path: the fresh read gives `reverted` when the index entry is absent and the file is absent; `not-changed` when the old entry and the old digest stay; `changed-outside` otherwise.
- The response states follow 008 plan D10.

## 10. View state (renderer, not stored)

- `historyRevert`: `null`, or `{kind, origin, review: "checking" | {plan, token} | {refused: reason}, running: boolean}`. `kind`: `files`, `reset`, `lines`. `origin` names the control that gets the focus back.
- `marks`: the marked `fileId` values of the commit file list (`markIds()` of `changes/file-tree.ts`). A new listing clears them.
- `lines`: the selected line ordinals of one hunk in the History diff. A new patch clears them. A success clears them.
