# Operation Contract Deltas: Revert from History

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`), the 005 deltas (`specs/005-inspection-file-actions/contracts/operations.md`), and the 008 deltas (`specs/008-discard-changes/contracts/operations.md`). "001 §n", "005 Δn", and "008 Δn" name those sections. Every rule that no delta replaces stays in force. "dm §n" names a section of [data-model.md](../data-model.md).

## Δ1 Transport (001 §1)

- `reviewWorkbench` gains the actions `history-revert-files`, `history-reset-files`, and `history-revert-lines`. `runWorkbench` runs them. No new operation name.
- The forward direction (2026-11-25, scope) adds `history-cherry-pick-files`, `history-reset-to-commit-files`, and `history-cherry-pick-lines`. No payload carries a direction field. `channel.ts` `WORKBENCH_ACTIONS` gains the 3 names. `WORKBENCH_STARTED_ACTIONS` does not change.
- `readCommitFile` gains the result field `patchId` (Δ3).
- No new private request. `fileDelete` widens its marker rule (Δ6).

## Δ2 Envelope (001 §2)

- `MUTATIONS` keeps `runWorkbench`. No new mutation operation and no new phase. The 012 runs use the 008 phases `revert-index`, `revert-files`, and `reconciling`, with the 008 event rate.
- No new marker action. A 012 run holds the 008 `started` marker: `revert-files` for `history-revert-files`, `history-reset-files`, `history-cherry-pick-files`, and `history-reset-to-commit-files`, because each can delete; `revert-lines` for `history-revert-lines` and `history-cherry-pick-lines`, which never delete (plan D9).
- The forward actions never use `Mutation::CherryPick`. The shell rejects it in `reverting()` (`process_requests.rs`), and an added match would give the 010 run file-write rights. The close prompt shows "Revert files" or "Revert lines" (accepted cost, research R4.9).

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch`. Reads add `--no-optional-locks` and `--literal-pathspecs`. `<oid>` matches the object format. `<p>` is the literal path bytes.

### `readCommitFile` (005 Δ3)

- The result gains `patchId`: an identifier of the patch section that this read returned. The service retains that section with the listing. Each listing keeps only the patch of its last read: a later read of any `fileId` of the listing drops the retained section and its `patchId` first (Δ5).
- A limited patch (the 001 limited result) gets a `patchId` but holds no hunk. A `history-revert-lines` or `history-cherry-pick-lines` review on it gives `UNKNOWN_TARGET`.

### `reviewWorkbench` (004 Δ3, 008 Δ3)

- New payload forms (dm §1):
  - `{action: "history-revert-files", snapshotId, changesId, fileIds}` with 1 to 10,000 unique IDs.
  - `{action: "history-reset-files", snapshotId, changesId, fileIds}` with 1 to 10,000 unique IDs.
  - `{action: "history-revert-lines", snapshotId, changesId, fileId, patchId, hunk, lines?}` with `hunk` an integer of at least 0.
  - `{action: "history-cherry-pick-files", snapshotId, changesId, fileIds}` and `{action: "history-reset-to-commit-files", snapshotId, changesId, fileIds}` with 1 to 10,000 unique IDs.
  - `{action: "history-cherry-pick-lines", snapshotId, changesId, fileId, patchId, hunk, lines?}` with the `history-revert-lines` rules.
- The 6 actions join `REVERT_ACTIONS` (`workbench-review.ts`). They have no trust class (Δ7). The 004 common refusals and the 008 frame apply: `OPERATION_IN_PROGRESS`, `unknown-operation`, `CONFLICTED`, `BUSY`, `LOCKED`.
- Refusal order: plan.md D7.
- Windows path names (005 Δ3, research.md R8): the listing reason `path` covers them. It refuses a row whose path or old path fails `namesOf` (`revert.ts`), before any Git process or file call on the row. On a Windows host, `namesOf` applies `isWindowsComponent`, which refuses every name that `windowsPathspecRefusal` refuses. The refusal is `UNSUPPORTED_COMPARISON` with reason `path` and the row path in `files`, also when only the old path fails.
- Reads, in addition to the 008 reads:
  - The retained listing entry and the retained patch (dm §3). No Git process.
  - `ls-files -z --stage -v -- <paths>` for the entries and the tag letters (`parseIndexListing`). The 008 one-read rule for many paths applies.
  - `check-attr -z --stdin` and `check-attr --cached -z --stdin` with the 008 attributes plus `merge`.
  - For actions 1 and 3, after a `merge-file` exit 255: the `readCommitFile` numstat read `commitNumstatArgs` (`commands.ts`), that is `diff-tree --numstat -z --no-textconv --no-ext-diff --no-relative --ignore-submodules=dirty -M -l1000 <P> <C> -- <paths>`, for those rows. A rename row passes the new path and the old path. The parser is `numstatRecords` (`commit-changes.ts`). A record with `-` for the counts marks a binary row. The `binary` reason also needs `diff` = `unspecified` in the `check-attr` reads above (spec FR-019, FR-059, plan.md D7). A missing record for a row, or output that the parser rejects, gives `MALFORMED_GIT_OUTPUT`. Output above the collector bound gives `OUTPUT_LIMIT`. A non-zero exit gives `GIT_FAILED`.
  - `cat-file --batch-check` for the sizes of P, C, and the index blob. A missing object gives `OBJECT_MISSING` with the 001 remedy.
  - For actions 1 and 3, and lines in both directions, with a `merge.renormalize` key in the snapshot configuration list: `config get --type=bool -z merge.renormalize`. Exit 0 with `true` or `false` and NUL is the value. Other output gives `MALFORMED_GIT_OUTPUT`. A non-zero exit gives `GIT_FAILED`.
  - `merge-base --is-ancestor <commit> HEAD` for `outside` (dm §7). Exit 0 and 1 are values. Other exits give `GIT_FAILED`.
  - `fileFacts` with `digest: true` and `detail: true` for every target path, with `stream: true` for action 2 and action 4 targets.
  - A batched `status --porcelain=v2 -z` re-read of all target paths, compared with `sameEntries` (`multi-publish.ts`). A difference gives `STALE_SELECTION` before the plan returns.
- Object writes (research R5). The review MAY write loose blobs with these commands only:
  - `merge-file --object-id --diff-algorithm=histogram <ours> <base> <theirs>`, without `-p`: `<C> <P>` for the revert direction, `<P> <C>` for action 3 and forward lines. Exit mapping: dm §5.1.
  - `hash-object -w --stdin --path=<p>` (the clean form of an unstaged working file).
  - `hash-object -w --no-filters --stdin` (the hunk theirs, dm §6 and §6.1).
  - A non-zero exit outside the `merge-file` mapping gives `GIT_FAILED` before the plan returns.
- Reads without writes: `cat-file --filters --path=<p> <oid>` for one object (never `--batch --filters`, research R2 P4), and `hash-object --stdin --path=<p>` without `-w` for the check-in proof.
- Bytes into the service: an unstaged working file of at most 1 MiB, the C blob of at most 1 MiB (revert lines), the P blob of at most 1 MiB (forward lines), and the smudged result of at most `REVERT_FILE_BYTES`. Action 4 reads no file content.
- Refusal value: the 008 value (008 Δ3). File reasons name the first 20 refused files in tree order.
- Plans: dm §7. Cherry-pick files reuses `HistoryRevertFilesPlan`, cherry-pick lines reuses `HistoryRevertLinesPlan`, and action 4 gets `HistoryResetCommitPlan`.

### `runWorkbench` (004 Δ3, 008 Δ3)

- The 008 run frame: the marker of Δ2, the full observation again with `Bun.deepEquals` against the bound (a difference gives `STALE_REVIEW` with `revert-changed`), then the parts, then the reconcile reads. A "Compare with" change after the review drops the reviewed listing, so the run gives `UNKNOWN_TARGET` (Δ8). The observation collects all facts before it applies any refusal. So a `merge` attribute added after the review gives `STALE_REVIEW` with `revert-changed` (plan.md D7).
- Before the index part, the run writes each blob that the new index names again (`hash-object -w`, or a repeat `merge-file --object-id`). A different ID gives `STALE_REVIEW` with `revert-changed`.
- Index part: phase `revert-index`. Every target path is an index-part item, also a path whose entry stays (dm §4). One publication through `publishIndex` under the owned lock, atomic and verified (008 Δ3).
- Working part: phase `revert-files`, in tree order:
  1. `write: checkout` paths through the 008 `checkout-index --temp` loop (008 plan D5a).
  2. `write: bytes` paths: re-read the bound result bytes, check the SHA-256, then one `fileReplace` `working` with `bytes`.
  3. `write: delete` paths, last: one `fileDelete` `permanent` with the bound facts (005 Δ6).
- Per-file outcome: 008 data-model §8 per path, folded per `fileId` (dm §9).
- Cancel, deadlines, and the response states: 008 Δ3 unchanged.

## Δ5 Finite bounds (001 §5)

- `MULTI_FILE_ACTION_FILES` (10,000) for the 4 file actions.
- `COMPARED_RAW_VERSION_BYTES` (1 MiB) for P, C, the index blob, and an unstaged working file of actions 1 and 3 (spec FR-021, FR-060), for the C blob of revert lines, and for the P blob of forward lines.
- `REVERT_FILE_BYTES` for the smudged result of actions 1 and 3 and of lines in both directions.
- `history-reset-files` and `history-reset-to-commit-files` have no byte bound per file or per action (spec FR-028, FR-063).
- `fileDelete` digest: at most 1 MiB (005 Δ5). Action 1 refuses a larger added file with `size`, and action 3 a larger file that it deletes.
- The token lifetime stays `APPROVAL_LIFETIME_MS` (60 s).
- Retained `readCommitFile` patches: one per retained listing, the patch of the last read, at most `CANONICAL_DIFF_BYTES`. The service drops the earlier patch at the start of each read (tasks T068a and T068b).

## Δ6 Private native process requests (001 §6)

- `fileDelete` (005 Δ6): the operation holds a `started` marker of kind `workbench` with action `delete-files` or `revert-files`. Another operation gets `INVALID_REQUEST`. `recycle` keeps the `delete-files` marker only. This is the only shell change (`process_requests.rs`).
- `fileReplace` `working`, `tempRemove`, `indexPublish`, and `fileFacts` `stream`: the 008 marker rules accept the 012 runs through the reused markers. No change.

## Δ7 Startup, trust, and environment (001 §7)

- The 6 actions have no trust class. No step runs a repository program:
  - The review refuses `filter` and `LFS` first, so `hash-object --path`, `cat-file --filters`, and `checkout-index --temp` run only the built-in conversions (`eol`, `ident`, `working-tree-encoding`).
  - `merge-file` runs no merge driver. A `merge` attribute refuses before any merge runs (`merge-attribute`). A side that matches an exact shortcut runs no merge, so the attribute does not apply (dm §5.1).
  - `merge-file`, `hash-object`, and `cat-file` run no hook.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- A refresh read and a workspace release end every unused 012 token (008 Δ8).
- A History refresh that drops the listing drops its retained patches and their `patchId` values (005 Δ8). A review with a dropped `changesId` gives `UNKNOWN_TARGET`.
- After a run, the renderer runs `readWorkspace`. History keeps the commit, the listing, and the diff. The 6 actions never change refs, so the run end does not refresh History (spec FR-042).

## Δ9 Error codes (001 §9)

- New `WORKBENCH_UNAVAILABLE` file reasons in `REVERT_FILE_REASONS`: `overlap`, `cannot-merge`, `not-tracked`, `merge-attribute`.
- New `WORKBENCH_UNAVAILABLE_REASONS`: `shallow`, `merge-renormalize`.
- Reused: `nested-repository`, `nothing-to-revert`, `limit`, `unstaged-changes`, `ident`, `in-the-way`, `untracked`, the 001 support reason `binary` (actions 1 and 3, spec FR-019, FR-059), and the 008 fact reasons. The file reason enum already holds the 001 support reasons, so `binary` needs no schema change.
- The forward actions add no reason. The texts depend on the action (plan.md D11).

## Δ10 Required contract checks (001 §10)

- Schema tests and golden vectors for the 3 payloads, the 3 plans, the widened `RevertRun` (`fileId` items), `readCommitFile` `patchId`, and the new reasons.
- Invalid vectors: a duplicate `fileId`; 0 and 10,001 `fileIds`; a negative `hunk`; `lines` that are not ascending; a run result item with `entryId` for a 012 action.
- Forward checks (tasks T056): the 3 forward payloads, `HistoryResetCommitPlan` with its rules, the reuse of the two plans, the run result with `fileId` items, one file for `history-cherry-pick-lines`, `revert-changed` for a stale run, no new marker, and no trust class. Vectors `tests/vectors/{valid,invalid}/history-pick-*.json`.
- Rust: the `fileDelete` marker rule (Δ6), with one unit test that accepts `revert-files` and refuses `revert-lines`.

## Δ11 WSL repositories (001 §11, 008 Δ11)

- These crossings are allowed in addition to 008 Δ11:
  - Out of the distro: the working bytes of one action 1 or lines file, at most 1 MiB, through `fileFacts` `content`.
  - Into the distro: the bytes of that file on the stdin of `hash-object -w --stdin --path`; the hunk theirs on the stdin of `hash-object -w --no-filters --stdin` (at most 1 MiB plus the restored lines); the smudged result, at most `REVERT_FILE_BYTES`, in the `wslFiles` `replace` input.
- `history-reset-files`, `history-reset-to-commit-files`, and the `checkout` writes cross no file content.
- Action 3 and forward lines cross the same bytes as action 1 and revert lines. Forward lines send the hunk theirs, built from the P blob.
- Deletes use the WSL `delete` mode of `wslFiles` (005 Δ11).
- Every action refuses with `shared-repository` when any scope sets `core.sharedRepository`, because every action has an index part (spec FR-037).

## Δ15 Changes to 004 deltas

- 004 Δ3 `reviewWorkbench` gains the 6 actions of 012. Its common refusals apply.

## Δ16 Changes to 005 deltas

- 005 Δ3 `readCommitFile` gains `patchId` (Δ3 above).
- 005 Δ8: the retained listing also keeps the patch of its last `readCommitFile` (Δ5).
- 005 Δ6 `fileDelete` also accepts the `revert-files` marker (Δ6 above).

## Δ17 Changes to 008 deltas

- 008 Δ3: the 6 actions share the 008 review and run frame. `hash-object` and `merge-file` now write objects in a review (research R5). The 008 actions keep their reads unchanged.
- 008 Δ6: the 012 runs reuse the `revert-files` and `revert-lines` markers. `fileDelete` gains the `revert-files` marker.
- 008 Δ9: the new reasons of Δ9 above.
- 008 data-model §9: `RevertRun` gains `fileId` items for the 012 actions, with the fold of dm §9.

## Contract gaps

- Loose blobs of a review stay until `git gc` prunes them (research R5).
- The close prompt names the 008 action ("Revert files" or "Revert lines") during a 012 run (research R4.9).
- A delete of an action 2 or action 4 file above 1 MiB binds only its size and last-write time. A same-size write in the same time unit between the review and the delete goes undetected. The modal names the file as a file whose changes get lost (spec FR-025).
- A `merge-file` verdict can differ from `git revert` where the xdiff level differs (research R6). The WP3 oracles test this.
- research.md R6 lists the forward claims that stay unverified. `git cherry-pick` detects renames and directory renames across the whole tree. Arbareto follows only the listing row (research R6).
