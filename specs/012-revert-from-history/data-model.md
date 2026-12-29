# Data Model: Revert from History

Every record below lives in memory for one review or one run. Nothing is stored. Paths cross the contracts as base64 bytes, as in 001 to 008. This file lists only the 012 records and the changes to the 008 records (008 data-model §n).

Terms: C = the selected commit. P = the parent that "Compare with" selects, or the empty tree for a root commit. For a listing row, P = `oids[0]` and C = `oids[1]` of its retained `RawEntry` (`commit-changes.ts`).

## 1. Review payloads (renderer to service)

| Action | Fields | Rules |
| --- | --- | --- |
| `history-revert-files` | `snapshotId`, `changesId`, `fileIds` | Action 1. `fileIds`: 1 to 10,000 unique file IDs of one retained listing. The schema refuses a duplicate ID. |
| `history-reset-files` | `snapshotId`, `changesId`, `fileIds` | Action 2. Same `fileIds` rule. |
| `history-revert-lines` | `snapshotId`, `changesId`, `fileId`, `patchId`, `hunk`, `lines?` | Hunks and lines. `hunk`: the 0-based ordinal of the hunk in the shown patch. `lines`: the 004 line selection (1-based ordinals of `+` and `-` lines of that hunk, ascending). Without `lines`, the whole hunk. |
| `history-cherry-pick-files` | `snapshotId`, `changesId`, `fileIds` | Action 3. Same `fileIds` rule. |
| `history-reset-to-commit-files` | `snapshotId`, `changesId`, `fileIds` | Action 4. Same `fileIds` rule. |
| `history-cherry-pick-lines` | `snapshotId`, `changesId`, `fileId`, `patchId`, `hunk`, `lines?` | Forward hunks and lines. The `history-revert-lines` rules. |

- No payload carries a direction field. The action name sets the direction.

- `snapshotId` is the `workspace.snapshotId` that the Workbench holds, as 008 sends it. It must be the current snapshot.
- `changesId` must name a retained listing of this repository, else `UNKNOWN_TARGET`. A `fileId` outside the listing gives `INVALID_REQUEST`.
- `patchId` must name the patch of the last `readCommitFile` of that listing, and that read must be for this `fileId` (§3), else `STALE_SELECTION`.
- The renderer sends no path, no object ID, no byte, and no count.

## 2. Review bound (service, per review)

The 008 bound (008 data-model §2) with these changes:

- `action`, `snapshotId`, `changesId`, `commit` (C), `base` (P or the empty tree), `parent` (the 1-based parent number for a merge commit, else null), `outside` (§7), `policyFingerprint`, `indexLock: absent`, and the raw index digest.
- `renormalize`: the canonical `merge.renormalize` value or `absent` (research R4.7). `git config get` exit 1 means that the key is not set, so it gives `absent`. Actions 1 and 3, and lines in both directions, only.
- `files`: one path plan per path (§4), keyed by `entryId` = `"<fileId>"`. A rename gives 2 path plans with the same key.
- `attributes`: per path, the 008 conversion values plus `merge`, from the working files and from the index.
- `objects`: every blob ID that a merge, a hash, or a hunk step produced.
- The frame compares the whole bound with `Bun.deepEquals` at the run. Any difference gives `STALE_REVIEW` with reason `revert-changed`. A "Compare with" change drops the reviewed listing, so the run gives `UNKNOWN_TARGET` before the compare.

## 3. Binding to the commit listing

- The review context gains `commits: {entry, shown}` (`workbench-review.ts`, wired in `session.ts`). `entry(changesId, fileId)` returns the retained `RawEntry`: modes, oids, paths, status (`A`, `D`, `M`, `R`, `T`), and kind (`file`, `link`, `submodule`). `shown(changesId, fileId)` returns the retained patch section and its `patchId`.
- `readCommitFile` now retains the patch section that it returned and gives it a new `patchId`. Bound: each listing keeps only the patch of its last `readCommitFile`, at most `CANONICAL_DIFF_BYTES`. A later `readCommitFile` of any file of the listing drops the retained patch and its ID first (contract Δ5, tasks T068a and T068b). The History view shows one file diff at a time, so a review needs only the last patch.
- A listing with `base` null (shallow) refuses the whole action with `shallow`. A shallow listing holds no file, so this check runs before the file IDs (plan.md D7 step 2).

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
- A `delete` binds a digest only up to 1 MiB (005 contract Δ6). Action 1 refuses a larger file that it deletes with `size`: an added file and the new path of a reverted rename. Action 3 refuses a larger file that it deletes with `size`. Actions 2 and 4 delete a file of any size. They bind only the size and the last-write time of a larger file. The general `paths` list of the modal (spec FR-009) names these deletes (spec FR-025, decision 2026-11-26, pending the user's review in tasks.md T066). Confirmed by the user on 2026-12-04 ("do recommendations"). The binding is a contract gap.
- `write: bytes` re-reads the bytes at the run, checks the SHA-256, and sends them in `fileReplace` `working` `bytes` (008 contract Δ6). It is never used for an absent target.

## 5. Action rules per row

### 5.1 Action 1 (`history-revert-files`) and the merge step

The merge step for one side: `merge(ours, base, theirs)`. Action 1 and revert lines use base C and theirs P. Action 3 and forward lines use base P and theirs C (§5.4, §6.1).
- `ours` = base: the result is theirs, with no process.
- `ours` = theirs: the result is no change, with no process (exact blob-ID equality).
- The two shortcuts above run no merge, so the `merge` attribute does not apply to them (spec FR-050).
- Else a `merge` value other than `unspecified` in `check-attr` or `check-attr --cached` refuses `merge-attribute` before the merge runs. Then `git merge-file --object-id --diff-algorithm=histogram <ours> <base> <theirs>`: exit 0 = clean (result ID on stdout); 1 to 127 = `overlap`; 255 = `binary` or `cannot-merge` by the binary rule below; any other exit = `GIT_FAILED`.
- A merged entry keeps the current index mode. A mode change in the commit refuses `mode`. Git keeps the ours mode too (research R7, `mode.*`).

Index side: `ours` = the index blob. Working side:
- No worktree change: the working result is the new index entry (`write: checkout`).
- A worktree change: `ident` set refuses `ident`; the working file must be at most 1 MiB, else `size`; `hash-object -w --stdin --path=<p>` gives the clean blob; the round-trip proof `cat-file --filters --path=<p> <oid>` must equal the working bytes, else `line-endings`; then `merge`; then the smudge `cat-file --filters --path=<p> <result>` up to `REVERT_FILE_BYTES`, else `size`; then the check-in proof `hash-object --path=<p> --stdin` (no `-w`) must equal the result ID, else `line-endings`; then `write: bytes`.

| Status | Current state | Result |
| --- | --- | --- |
| `M` | index entry and file, both sides clean | `newIndex` = index result; `write` per the working side |
| `M` | no index entry (also with a name on disk) | refuse `not-tracked` |
| `M` | index entry, file absent | refuse `overlap` |
| `A` | index entry = C (mode and oid), no worktree change, file at most 1 MiB | `newIndex: remove`, `write: delete` |
| `A` | index entry = C, no worktree change, file above 1 MiB | refuse `size` |
| `A` | index entry and file both absent | no-op |
| `A` | index entry absent, file present | refuse `untracked` (spec FR-016) |
| `A` | any other state | refuse `overlap` (spec FR-016 text) |
| `D` | index entry and file both absent | `newIndex` = P, `write: checkout` (creates missing folders) |
| `D` | index entry absent, a name on disk | refuse `in-the-way` |
| `D` | index entry = P, no worktree change | no-op |
| `D` | any other state | refuse `overlap` |
| `R` | old path free, new path tracked, no worktree change at the new path | merge at the new path; `new`: `newIndex: remove`, `write: delete` (at most 1 MiB, else `size`); `old`: `newIndex` = result with the current index mode of the new path, `write: checkout` |
| `R` | new path absent in the index and on disk, old path entry = P, no worktree change at the old path | no-op (rename already reverted, scope decision 6) |
| `R` | worktree change at the new path | refuse `unstaged-changes` |
| `R` | new path without an index entry | refuse `not-tracked` |
| `R` | old path not free (index entry, disk name, or blocked parent) | refuse `in-the-way` |
| any | needed mode change | refuse `mode` |
| `T`, link, submodule | — | refuse `type`, `symlink`, `submodule` |

- Size (spec FR-021): the `cat-file --batch-check` sizes of P, C, and the index blob must be at most `COMPARED_RAW_VERSION_BYTES` (1 MiB) each, else `size`. An added file needs only the 1 MiB delete rule. A deleted file restores P through `checkout` and needs no size check.
- Binary content succeeds only through the shortcuts, also under a `binary` macro (`-diff -merge -text`): the shortcuts run before the `merge-attribute` refusal. Else `merge-file` exits 255. An exit 255 refuses with the 001 support reason `binary` only when the `commitNumstatArgs` record of P and C gives `-` for the counts and `check-attr` gives `diff` = `unspecified` for each path of the row (spec FR-019, plan.md D7). Every other exit 255 refuses `cannot-merge`.
- A file whose results equal its current state gets no write. When no file of the set changes, the review refuses `nothing-to-revert`.
- Staged renames: a porcelain v2 rename record of the snapshot that pairs exactly the row's old and new paths follows the table rows, as after an uncommitted revert, cherry-pick, or reset of that rename. The "rename already reverted" row then gives `nothing-to-revert`. A staged rename outside the row's own path pair at a target path refuses `STALE_SELECTION` (research.md R5).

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
- No-write rule (scope decision 5): a path whose index entry equals its P entry (or is absent where P lacks the path) and that has no worktree change gets `newIndex: keep` and `write: keep`, and counts as unchanged. When no path of the set needs a write, the review refuses `nothing-to-revert`. `HistoryResetFilesPlan` gains no field.
- Staged renames: a snapshot rename record that pairs exactly the row's old and new paths follows the `R` row and the no-write rule. An already equal pair gives `nothing-to-revert`. A staged rename outside the row's own path pair at a target path refuses `STALE_SELECTION` (§5.1).

### 5.3 In-the-way rules (all four file actions)

- A name that the index lacks and the disk holds is in the way, also an ignored file (008).
- A link, a file, or an error fact at a parent folder blocks (008).
- A name that differs only in letter case refuses `path` (008 `exactName`).
- Index folder and file conflict: no stage-0 entry may exist at a parent path or below the target, else `in-the-way`.
- For an absent target, a `.git` name in an existing parent folder refuses `nested-repository`.

### 5.4 Action 3 (`history-cherry-pick-files`)

Action 3 is action 1 with the direction flipped: "from" = P at the old path, "to" = C at the new path. The merge step of §5.1 runs with base P and theirs C. The index side, the working side, the proofs, the smudge, the `ident` refusal, the 1 MiB bound, and the staged-rename rule stay as in §5.1. research.md R6 lists the forward claims that stay unverified.

| Status | Current state | Result |
| --- | --- | --- |
| `M` | index entry and file present | `newIndex` = index result; `write: checkout` without a worktree change, else `bytes` |
| `M` | no index entry | refuse `not-tracked` |
| `M` | index entry, file absent | refuse `overlap` |
| `A` | index entry and file absent, path free | `newIndex` = the C entry; `write: checkout` to the absent target (`folders`, `gitMode`) |
| `A` | no index entry, a name on disk | refuse `in-the-way` (or `nested-repository`) |
| `A` | index entry = C, no worktree change | no-op |
| `A` | any other state | refuse `overlap` (spec FR-056 text) |
| `D` | index entry = P, no worktree change, file at most 1 MiB | `newIndex: remove`, `write: delete` |
| `D` | index entry = P, no worktree change, file above 1 MiB | refuse `size` |
| `D` | index entry and file absent | no-op |
| `D` | no index entry, file present | refuse `untracked` |
| `D` | any other state | refuse `overlap` (spec FR-057 text) |
| `R` | old path absent in the index and on disk, new path entry = C, no worktree change | no-op (rename already applied) |
| `R` | worktree change at the old path | refuse `unstaged-changes` |
| `R` | old path without an index entry | refuse `not-tracked` |
| `R` | new path not free (index entry, disk name, or blocked parent) | refuse `in-the-way` |
| `R` | new path free, old path tracked, no worktree change at the old path | merge at the old path; `old`: `newIndex: remove`, `write: delete` (at most 1 MiB, else `size`); `new`: `newIndex` = result with the current index mode of the old path, `write: checkout` to the absent target |
| any | mode change in the commit | refuse `mode` |
| `T`, link, submodule | — | refuse `type`, `symlink`, `submodule` |

- Size: the `cat-file --batch-check` sizes of P, C, and the index blob, and an unstaged working file, must each be at most `COMPARED_RAW_VERSION_BYTES`, else `size`. An added file needs no size check. The deletes need the 1 MiB delete rule.
- Binary content succeeds only through the two exact shortcuts. They run before the `merge-attribute` refusal (§5.1). Else `merge-file` exits 255. The §5.1 rule picks `binary` or `cannot-merge` (spec FR-059, plan.md D7).
- A file whose results equal its current state gets no write. When no file of the set changes, the review refuses `nothing-to-revert`.
- Writes: no new write kind. `checkout` to a present or an absent target (the 008 path with `folders` and `gitMode`), `bytes` to a present target only, and the permanent `fileDelete`.

### 5.5 Action 4 (`history-reset-to-commit-files`)

Action 4 is action 2 with target C.

| Status | Result |
| --- | --- |
| `M` | `newIndex` = C; `write: checkout` |
| `A` | `newIndex` = C; `write: checkout` (an absent target gets its folders); a disk name without an index entry refuses `in-the-way` |
| `D` | `newIndex: remove`; `write: delete` (above 1 MiB binds the size and the last-write time, as action 2); a file without an index entry refuses `untracked`; index entry and file both absent = no-op |
| `R` | `new`: `newIndex` = C, `write: checkout` to a present or absent target. The old path stays unchanged (scope decision 1) and is no plan path. |

- No size limit. Binary, line endings, `ident`, and `working-tree-encoding` work (spec FR-063). No merge reason applies.
- `local`: every target path with a snapshot entry (staged or unstaged change against HEAD).
- `later`: every target path whose index entry differs from its C entry, or whose C entry is absent and whose index entry is present. `later` is internal and decides the writes only.
- A path in neither list already equals C. It gets no write and counts in `unchanged`. When no path needs a write, the review refuses `nothing-to-revert`.
- Staged renames: as §5.2, with target C.

## 6. Line plan (`history-revert-lines`)

1. Take the retained patch by `patchId`. Parse it with `parsePatch(section, path, oldPath)`.
2. Pick the hunk by its ordinal. Run `subHunk(header, hunk, "unstage", lines ?? all change lines)`. The refusals `new-file`, `deleted-file`, `eof-newline`, and `context-only` carry over. A status `R` row refuses `rename`.
3. Read the C blob up to 1 MiB (`COMPARED_RAW_VERSION_BYTES`), else `size`.
4. Fit proof: all hunks reversed on the C blob must give the P blob ID, else `MALFORMED_GIT_OUTPUT`.
5. theirs = `applyToContent(C blob, sub, true)`, written with `hash-object -w --no-filters --stdin`.
6. Run §5.1 for status `M` with this theirs in place of P. The path and the mode stay.

Byte order: `subHunk` keeps the order of the hunk body, as 008 "Revert lines" does (spec FR-031). Example: the commit replaced lines 5 to 7 with c5 to c7. A revert of line 6 gives "line 6, c5, c7". A pick of line 6 (§6.1) gives "line 5, line 7, c6".

Limits: 1 hunk per action; the C blob and an unstaged working file at most 1 MiB each; the smudged result at most `REVERT_FILE_BYTES`; the patch at most `CANONICAL_DIFF_BYTES` (a limited patch shows no hunks).

Exact shortcut: ours = P means the selected change is already reverted, so the review refuses `nothing-to-revert`. This shortcut runs before the `merge-attribute` check (plan.md D7, spec FR-050).

### 6.1 Forward line plan (`history-cherry-pick-lines`)

1. Take the retained patch by `patchId`, and parse it with `parsePatch`.
2. Refuse by the listing status in `history-revert.ts`: `A` gives `new-file`, `D` gives `deleted-file`, and `R` gives `rename`. The renderer refuses by the same status before `pickLines`. `subHunk(…, "stage")` (`line-patch.ts`) and `pickLines(…, "stage")` (`hunk-mapping.ts`) stay unchanged: a new-file refusal there breaks 004 line staging of untracked and intent-to-add files (spec FR-066).
3. Run `subHunk(header, hunk, "stage", lines ?? all change lines)`. The stage rule keeps every P-side line. `context-only` and `eof-newline` carry over.
4. Read the P blob up to 1 MiB, else `size`.
5. Fit proof: all hunks forward on the P blob must give the C blob ID, else `MALFORMED_GIT_OUTPUT`.
6. theirs = `applyToContent(P blob, sub, false)`, written with `hash-object -w --no-filters --stdin`.
7. Run §5.1 for status `M` with base P and this theirs. The path and the mode stay.

- Exact shortcut: ours = C means the change is already applied, so the review refuses `nothing-to-revert`. This shortcut runs before the `merge-attribute` check (plan.md D7, spec FR-050).
- A partial selection inside a hunk that ours already holds gives `overlap`, not a no-op (research R6).
- Limits: as §6, with the P blob in place of the C blob.

## 7. Plans for the confirmation (service to renderer)

| Review `action` | Plan fields |
| --- | --- |
| `history-revert-files` | `commit`, `base`, `parent`, `outside`, `count`, `paths` (first 20 in tree order), `added`, `deleted`, `renamed`, `unchanged` |
| `history-reset-files` | `commit`, `base`, `parent`, `outside`, `count`, `paths` (first 20), `added`, `renamed`, `local: {count, paths}`, `later: {count, paths}` |
| `history-revert-lines` | `commit`, `base`, `parent`, `outside`, `fileBytes`, `lines` (the count of selected `+` and `-` lines, or null for a whole hunk) |
| `history-cherry-pick-files` | `HistoryRevertFilesPlan`: `added` counts the files that the action creates, `deleted` the files that it deletes, `renamed` the files that it moves, plus `unchanged` |
| `history-reset-to-commit-files` | `HistoryResetCommitPlan`: `commit`, `base`, `parent`, `outside`, `count`, `paths` (first 20), `deleted`, `renamed`, `unchanged`, `local: {count, paths}` |
| `history-cherry-pick-lines` | `HistoryRevertLinesPlan` |

- `HistoryResetCommitPlan` rules: `paths` holds `min(count, 20)` paths; `deleted + renamed <= count`; `unchanged < count`. It has no `added` and no `later` field.

- `commit` and `base` are full object IDs. The renderer shows the short form of the History view.
- `parent`: the 1-based parent number of a merge commit, else null (spec FR-009).
- `outside`: `true` when C is not an ancestor of HEAD (`merge-base --is-ancestor`, exit 1), or HEAD is unborn. Exit 0 gives `false`. Other exits give `GIT_FAILED`.
- `unchanged`: the count of files of the set that need no write.
- `added`, `deleted`, `renamed`, `local`, and `later` count only the files and paths that get a write.
- `local.paths` and `later.paths`: at most 20 each, in tree order.
- The renderer builds every text from these fields and `history-revert-text.ts`.

## 8. Refusal reasons

New in `REVERT_FILE_REASONS`: `overlap`, `cannot-merge`, `not-tracked`, `merge-attribute`. New in `WORKBENCH_UNAVAILABLE_REASONS`: `shallow`, `merge-renormalize`. Reused: `nested-repository` (004), every 008 reason, and the 001 support reasons, with `binary` for an action 1 or action 3 binary row. The forward actions add no reason. The texts depend on the action (plan.md D11).

| Reason | Applies to | Source fact |
| --- | --- | --- |
| `overlap` | actions 1 and 3, lines (both directions) | a `merge-file` exit 1 to 127, or a §5.1 or §5.4 state rule |
| `cannot-merge` | actions 1 and 3, lines (both directions) | a `merge-file` exit 255, except the `binary` case |
| `binary` | actions 1 and 3 | a `merge-file` exit 255 on a row whose `commitNumstatArgs` record gives `-` for the counts, with `diff` = `unspecified` in `check-attr` for each path of the row (001 support reason, spec FR-019, FR-059) |
| `not-tracked` | actions 1 and 3 | no index entry at the path (`M`), at the new path (`R`, action 1), or at the old path (`R`, action 3) |
| `merge-attribute` | actions 1 and 3, lines (both directions) | `check-attr` or `check-attr --cached` gives a `merge` value other than `unspecified`, and at least one side of the path needs `merge-file` (no exact shortcut, §5.1) |
| `merge-renormalize` | actions 1 and 3, lines (both directions) | `merge.renormalize` canonical value `true` |
| `shallow` | all | listing `base` null |
| `nested-repository` | all | a `.git` name in an existing parent folder of an absent target |
| `unstaged-changes` | actions 1 and 3, `R` | worktree change at the new path (action 1) or at the old path (action 3) |
| `ident` | actions 1 and 3, lines (both directions) | `ident` set and a worktree change |
| `encoding` | actions 1 and 3, lines (both directions) | `working-tree-encoding` set (001 reason) |
| `rename` | lines (both directions) | status `R` (001 reason) |
| `new-file`, `deleted-file` | lines (both directions) | status `A` or `D` (008 line reasons) |
| `nothing-to-revert` | actions 1 to 4, lines (both directions) | no path of the set needs a write |
| `limit` | the 4 file actions | more than `MULTI_FILE_ACTION_FILES` |
| 008 and 001 reasons | all | as 008 data-model §7 |

Refusal order: plan.md D7. The refusal value is the 008 value: `{reason}`, or `{reason, files: [{path, reason}], more}` for file reasons (first 20 files in tree order). Known limit: `RevertRefusedFile` has no `nested-repository`, so that refusal gives `{reason}` for the whole set, without a file list.

## 9. Run result

`RevertRun` (008 data-model §9) with these changes:
- `action` gains the 6 actions.
- `files[]` items carry `fileId` in place of `entryId` for the 012 actions.
- Outcome fold per `fileId`: `reverted` only when every path of the file is `reverted`. Else the worst path outcome, in the order `changed-outside`, `not-changed`, `unstaged-only`, `not-started`. Among the worst paths, a path with a reply code names the file; tree order breaks a remaining tie.
- A `delete` path: the fresh read gives `reverted` only when the delete reply is `deleted`, and the index entry and the file are both absent. When the entry and the file are absent after any other reply, or without a reply, another program removed the file: the read gives `changed-outside` (review F2, commit 901325be). When the old entry and the old digest stay, it gives `not-started` if the run sent no delete, else `not-changed` with the code of a stale, refused, or failed reply. It gives `unstaged-only` when all three facts hold: the fresh index equals the planned `absent`; the entry differs from the bound entry; and the file digest is unchanged from the review. The code: a delete that went out gives the code of its own reply. A delete that never went out gives the code `stale` when a stale earlier write stopped the run (`staleStop`), else no code (a Cancel or a stop before the deletes). The run sends no delete for a renamed file whose `checkout` or `bytes` write did not get a `replaced` reply (review T048, commit cf7df6f1). That delete path gives `unstaged-only` with no code. The path of the failed write gives the outcome of the file with the code of its own reply. After a `stale` reply, that path differs from its bound facts, so the file folds to `changed-outside`. Every other state gives `changed-outside` (`runRevert` in `revert.ts`, WP2 and WP3).
- The response states follow 008 plan D10.

## 10. View state (renderer, not stored)

- `historyRevert`: `null`, or `{kind, origin, review: "checking" | {plan, token} | {refused: reason}, running: boolean}`. `kind`: `files`, `reset`, `lines`, `pick`, `reset-commit`, `pick-lines`. `origin` names the control that gets the focus back.
- `marks`: the marked `fileId` values of the commit file list (`markIds()` of `changes/file-tree.ts`), and the range start. A new listing of the same commit against the same parent keeps them by exact path bytes. A path that the new listing does not hold drops. When the range start drops, the next Shift range marks only its target row. Only another commit, another parent, or a failed read clears the marks.
- `lines`: the selected line ordinals of one hunk in the History diff. A new patch clears them. A success clears them.
