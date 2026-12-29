# Research: Revert from History

**Feature**: `specs/012-revert-from-history` | **Date**: 2026-11-25 | **Plan**: [plan.md](plan.md)

Inputs: the Git probes of 2026-11-25, the delta design for the forward direction of 2026-11-25 (local scratch), the Git Extensions source research of 2026-11-25, the Arbareto code facts of 2026-11-25 (branch head `fa096faa`), and the Plan agent design with the main-session decisions of 2026-11-25. All five stay in local scratch. This file keeps the facts that the plan uses.

## R1 Versions

- Windows: `git version 2.56.0.windows.2` (reference PC).
- WSL: `Ubuntu-26.04` with `git version 2.55.0`.
- The Git floor stays 2.55.0. Every probe of R2 ran on both versions unless a row states otherwise.
- Git Extensions: source `master` at `063b76ce32344b15f38190bbefe0c0d5d26c6bee`, read only. Git Extensions is GPL-3.0. Arbareto copies no code. R3 describes behavior only.

## R2 Git probe facts (2026-11-25)

The probe scripts and raw outputs stay in local scratch. Each probe ran in disposable repositories with repository-local configuration. The WSL probe folder was removed after the run.

### P1 `git merge-file`

- Docs (`git-merge-file`, Git 2.55): "The exit value of this program is negative on error, and the number of conflicts otherwise (truncated to 127 if there are more than that many conflicts). If the merge was clean, the exit value is 0."
- Docs `--object-id`: without `-p`, Git writes the merged file to the object store and prints the object ID of its blob.
- Measured on both Gits: clean gives 0, 1 conflict gives 1, 2 conflicts give 2, binary input gives 255. "Negative" shows as 255. A bad option (`--diff-algorithm=bogus`) gives 129.
- `--object-id` works on 2.56 Windows and 2.55 WSL, with and without `-p`. Without `-p`, it writes a blob and prints its ID. It also does this for a conflicted merge (exit 1 and an ID).
- `--diff-algorithm=histogram` works. The allowed values are `myers`, `minimal`, `patience`, and `histogram`. `git-merge-file` uses `myers` by default. The `ort` strategy of `git-merge` uses `histogram` by default (docs).
- The conflict marker labels are the only text difference to `git revert`. Arbareto never writes a conflicted result, so the labels do not matter.
- Adjacent changes conflict. Base `a,b,c`, ours changes line 2, theirs changes line 3: exit 1. Git needs at least one unchanged line between two changes.

### P2 Three-way undo of a whole file

Method: `merge-file -p` with ours = the working file, base = the C2 blob, theirs = the C2^ blob. Oracle: `git revert --no-commit C2` on a copy.

| Case | merge-file exit | revert exit | Same bytes |
| --- | --- | --- | --- |
| a: unchanged since C2 | 0 | 0 | yes |
| b: C3 changed far lines | 0 | 0 | yes |
| c: C3 changed the same lines | 1 | 1 (`UU`) | yes, except the marker labels |
| d: local edit far | 0 (edit kept, C2 undone) | 128 (revert refuses a dirty file) | n/a |
| e: local edit overlaps | 1 | 128 | n/a |
| f: C2 added the file, unchanged | 0, empty result | 0, file deleted | no |
| f2: C2 added the file, later edited | 1 | not run | n/a |
| g: C2 deleted the file, absent now | 0, parent bytes | 0 | yes |
| g2: C2 deleted the file, user recreated it | 1 | not run | n/a |
| h: no final newline, C3 edits the last line, C2 edit far | 0 | 0 | yes |
| h2: C2 only added the final newline | 0, no final newline | 0 | yes |

Case f is the key fact: an empty result is not an absent file. "The parent lacks the path" is a contract fact of the listing (status `A`), not a property of the merge result. So an added file never goes through `merge-file` (plan D4).

### P3 Partial undo (hunks and lines)

Method: theirs = the C2 blob with the selected changed lines put back to their parent text. C2 changed lines 5 to 7 and 15.

| Case | Exit | Result |
| --- | --- | --- |
| i: undo hunk 5-7, file unchanged | 0 | only 5-7 reverted |
| ii: undo hunk 15 after hunk 5-7 (ours = partial) | 0 | both reverted |
| iii: undo line 6 only | 0 | only line 6 reverted |
| iv: working edit on line 1, undo 15 | 0 | edit kept, 15 reverted |
| v: working edit on line 15, undo 15 | 1 | conflict |
| vi: working edit on line 14, undo 15 | 1 | conflict (adjacent) |
| vii: working edit on line 13, undo 15 | 0 | clean (one-line gap) |
| viii: working edit on line 7, undo only line 6 | 1 | conflict (adjacent) |
| ix: undo 5-7 again when already undone | 0 | no change |
| x: working inserted 2 lines at the top, undo 15 | 0 | clean, line 17 reverted |

- The exit code alone separates clean (0), conflict (1 to 127), and error (255, 129). No message parse is needed.
- Case ii: base and theirs come only from C, so a second hunk works after the first.
- Case ix: a repeat is a no-op. The review refuses it with `nothing-to-revert` (spec FR-015).

### P4 Line endings and filters

Method A: merge the clean (blob) forms, with ours = `hash-object -w --path=f.txt` of the working bytes, then smudge the result with `cat-file --filters --path`. Method B: merge the working forms.

| Setting | revert exit | A equals revert | B equals revert |
| --- | --- | --- | --- |
| `core.autocrlf=true`, LF blobs, CRLF working files | 0 | yes | yes |
| `text eol=crlf` | 0 | yes | yes |
| `-text` (CRLF bytes in blobs, `autocrlf=true`) | 0 | n/a (blob = working bytes) | yes |
| `ident` | 0 | yes | no (exit 1: the expanded `$Id$` differs between the sides) |
| `ident` and `autocrlf=true` | 0 | yes | no (exit 1) |

- Decision: merge the clean forms, then smudge (plan D3).
- `hash-object --path=f.txt --stdin` of the working bytes gave the index or HEAD blob ID in all cases. `--no-filters` gives another ID where a conversion applies.
- `cat-file --filters --path=f.txt <blob>`: its SHA-256 equals the bytes of `git checkout <commit> -- f.txt` for HEAD and C2^ in all 5 settings.
- `cat-file --batch --filters` with the input `<oid> <path>` works. The input `<rev>:<path>` alone fails with exit 128.
- WARNING: with `--batch --filters`, the header `<size>` is the clean blob size, not the size of the filtered body. `autocrlf`: header 35, body 43 bytes. `ident`: header 35, body 78. WSL 2.55 gives the same. A parser that reads `<size>` bytes breaks. The docs (BATCH OUTPUT) do not state this for `--filters`. So 012 uses the one-object `cat-file --filters --path=<p> <oid>` form only (control mutation 4).

### P5 `git apply -R --cached --check` on a private index

- Context moved by 3 lines: exit 0 (offset accepted by default).
- One changed context line: exit 1 by default and with `-C2`; exit 0 with `-C1`. No fuzz by default.
- `git-apply` `-C<n>` docs: "By default no context is ever ignored." The man page does not mention the offset search.
- Contrast: `merge-file` has no offset or fuzz. It aligns by diff, so P3 case x is clean.

### P6 Replace with the parent version

- `git checkout C2^ -- f.txt` bytes equal `cat-file --filters --path=f.txt <C2^:f.txt>` bytes (SHA-256) for `autocrlf`, `eol=crlf`, `-text`, `ident`, and `ident` with `autocrlf`. Action 2 writes through the 008 `checkout-index --temp` loop from the published index, which 008 probe G9 proved equal to Git's restore.

### P7 Side fact

- Git Bash `sed -i` on Windows wrote LF over a CRLF file. Fixtures build their bytes with `printf` or Bun writes, never with `sed -i`.

## R3 Git Extensions behavior (source read, nothing run)

| Topic | Git Extensions | Arbareto 012 |
| --- | --- | --- |
| Whole files | "Reset file(s) to" with children "First: A <parent>" (bold, hotkey) and "Second: B <revision>". Runs `git checkout <sha> -- <paths>`, which writes the index and the working tree. | Action 2 resets to the parent. Action 4 resets to the commit's own version (scope session 2026-11-25). Git never writes a target file: the index goes through the checked candidate, and the working files through the 008 atomic replace. |
| Merge commits | One item. The label names the first parent. The action loops over the first parent of each group. | The parent is the "Compare with" choice. The modal names "Parent <i>". |
| Added files | Without the "Also delete new files" tick, the file is only unstaged. With it, the file is deleted from disk, and the index entry can stay. | Action 2 removes the index entry and deletes the file in one review. The modal states it (spec FR-026). |
| Renames | To the parent: checks out the old path; the tick deletes the new path. | Action 2 restores the old path and deletes the new path (spec FR-027). |
| Confirmation | Always. "Are you sure you want to reset all selected files to {0}?", buttons "Reset" and "Cancel", the hint "This will delete any uncommitted work." No list of local changes. | Always, with Cancel focused and no default button (008 FR-008). The modal lists each file whose local or later changes get lost (spec FR-025). |
| Hotkey | R resets to the parent. | R = action 1. Shift+R = action 2 (approved through the defaults list on 2026-11-25, spec Session 2026-11-25 (scope)). S = action 3. Shift+S = action 4 (scope decision 3). |
| Lines on a commit diff | "Reset selected line(s)" (R) applies an inverted patch through `git apply --3way --index --whitespace=nowarn`. No confirmation on a commit diff. "Stage selected line(s)" (S) applies the lines forward (a line cherry-pick). | Hunks and lines revert through a three-way file merge on the clean forms (plan D5). Always a modal. S applies hunks and lines forward through the same merge with base P and theirs C (plan D5, scope session). |
| Conflicts | `--3way` can leave conflict markers and starts the merge-conflict handler. | Any conflict refuses before any change (spec FR-012). Arbareto never writes markers. |
| Cherry pick changes | One item, one file, `git apply --3way --index` forward. | Action 3 (S) for one or several files, through `merge-file` with base P and theirs C. Any conflict refuses. Excluded before the scope session of 2026-11-25. |
| Docs and issues | No documentation page covers these items on commit diffs. No issue found in 3 searches. | — |

Conclusion: Arbareto keeps the Git Extensions placement (file list menu, R key, diff line action). It differs on safety: a modal every time, a refusal in place of conflict markers, and no Git write of a target file.

## R4 Decisions

Each decision gives the choice, the reason, and the other options.

### R4.1 Merge engine: `git merge-file --object-id`

- Decision: action 1, hunks, and lines run `git --no-lazy-fetch merge-file --object-id --diff-algorithm=histogram <ours> <C> <P>` without `-p`. Git writes the result blob and prints its ID.
- Reason: P1 to P3 show the exit code alone decides clean, conflict, and error. The result equals `git revert` in every clean P2 case. The blob form keeps the bytes out of the service and gives an ID for the index entry at once.
- Exit mapping: 0 = clean; 1 to 127 = `overlap`; 255 = the 001 support reason `binary` for actions 1 and 3 only when the numstat record of the row gives `-` and `diff` is `unspecified` for each path of the row (plan.md D7, spec FR-019, FR-059), else `cannot-merge`; any other exit (129 and others) = `GIT_FAILED`.
- `--diff-algorithm=histogram`: the `ort` default (git-merge docs). It brings the verdicts closer to `git revert`. Control mutation 10 uses the T010 fixture where `myers` and `histogram` differ (R7, `algorithms.verdict-differs`).
- Rejected: `git apply -R --3way` (P5: no fuzz, a moved context fails, and `--3way` writes markers). `git revert --no-commit` on a temporary worktree (it refuses dirty files, P2 d and e, and it writes a whole index). A TypeScript diff3 (a copy of Git logic, and the 001 rule says Git decides).

### R4.2 Two merges per file: index side and working side

- Decision: the index side merges ours = the index blob. The working side merges ours = the clean form of the working file. Both use base = C and theirs = P. Both must be clean.
- Reason: this keeps a staged edit staged and an unstaged edit unstaged (spec FR-013).
- Shortcuts (exact three-way identities, as `ort` uses): ours = C gives P; ours = P gives no change. They run no process. They also give the only binary success (spec FR-019).
- Without a working change in the status, the working result is the new index entry. The run writes it through the 008 `checkout-index --temp` loop.

### R4.3 Clean forms, then smudge

- Decision: merge the clean forms (P4 method A). Smudge the result with `cat-file --filters --path=<p> <oid>`.
- Reason: P4 shows method B breaks with `ident`.
- Proofs: the round-trip proof (`cat-file --filters` of the clean blob equals the working bytes, else `line-endings`) and the check-in proof (`hash-object --path` without `-w` of the smudged bytes equals the merged ID, else `line-endings`).
- A working file with unstaged changes and the `ident` attribute refuses `ident` before the merge. The `$Id$` expansion of a working file with edits names no blob, so the round-trip proof cannot hold.

### R4.4 Added, deleted, and renamed files

- Added (status `A`): no merge (P2 f). The delete needs the index entry equal to C (mode and ID), no worktree change, and a file of at most 1 MiB, because the `fileDelete` digest covers at most 1 MiB (005 contract Δ6). A larger file refuses `size`. Any other current state refuses `overlap` with the spec FR-016 text.
- Deleted (status `D`): both absent restores P. An index entry equal to P with no worktree change is a no-op. A name on disk without an index entry refuses `in-the-way`. Every other state refuses `overlap`.
- Renamed (status `R`): merge the content at the new path, then remove the new path and add the old path. The old path must be free. Unstaged changes at the new path refuse `unstaged-changes` (main-session decision 6). This avoids a `bytes` write to an absent target, which `file_replace.rs` parses but no test covers. A new path without an index entry refuses `not-tracked`.
- A modified file without an index entry now refuses `not-tracked`. A modified file with an index entry and no working file refuses `overlap`. Later renames are not followed.

### R4.5 Action 2 through the index publication and the 008 checkout loop

- Decision: action 2 sets the P entry, or removes the entry with mode 0 (`update-index --index-info`), through the 008 index part. The working side goes through the 008 `checkout-index --temp` loop from the published index. Deletes use `fileDelete` `permanent` and run last.
- Reason: P6 and 008 probe G9 show these bytes equal Git's restore. No size limit applies, as in 008.
- Rejected: `git restore --source=P --staged --worktree` (Git writes the target file, which 008 research R2 rejects).

### R4.6 Hunks and lines

- Decision: take the shown patch by `patchId`, run `subHunk(header, hunk, "unstage", lines)`, apply it reversed to the C blob (`applyToContent`), and write the result as theirs with `hash-object -w --no-filters --stdin`. Then run R4.2 with this theirs.
- Fit proof: all hunks reversed on the C blob must give the P blob ID, else `MALFORMED_GIT_OUTPUT`.
- Reason: P3 i to x. The `subHunk` refusals `new-file`, `deleted-file`, `eof-newline`, and `context-only` carry over.
- Renamed files refuse with the 001 reason `rename` (spec FR-032).

### R4.7 Refusals the design adds

- `merge` attribute: actions 1 and 3, and hunks and lines in both directions, refuse a path whose `merge` attribute has a value other than `unspecified` in the working files or the index (`check-attr` and `check-attr --cached`). The refusal applies only when a side of the path needs `merge-file`. The exact shortcuts run first and run no merge, so the attribute does not apply to them (spec decision 13, FR-050). `merge-file` ignores the attribute: with `merge=union`, `git revert` gives another result than `merge-file`, and `merge-file` equals the revert without the attribute (R7, `union.*`). Actions 2 and 4 run no merge and stay available.
- `merge.renormalize` (main-session decision 2): actions 1 and 3, and hunks and lines in both directions, refuse when the configuration sets it to true. The key comes from the exact parse of `config list --show-scope --show-origin -z` that the snapshot already reads. When the key exists, `git config get --type=bool -z merge.renormalize` gives the canonical value `true` or `false`. Other output gives `MALFORMED_GIT_OUTPUT`. The T010 oracle fixture gives another result than `git revert` with the key set to true (R7, `renormalize.*`). So the refusal stays (spec FR-051).
- `shallow`: a listing with `base` null (005 commit-changes) refuses the whole action with `shallow`.
- `nested-repository`: for an absent target, a `.git` name in an existing parent folder refuses (2026-11-06 rule, 004 spec). 008 does not change.
- A failed object write: `hash-object -w` with a non-zero exit gives `GIT_FAILED` with the 001 remedy. A `merge-file` write error exits 255. It refuses `cannot-merge`, or `binary` only when both facts of the plan.md D7 `binary` rule hold for the row (R5).

### R4.8 Keys

- Decision (main-session decision 3): R = action 1, Shift+R = action 2, in the new key scope `commitFileList`. In the History diff, R = action 1 for the selected lines or hunk. The user approved this default through the defaults list on 2026-11-25 (spec Session 2026-11-25 (scope)). No board shows Shift+R.
- Decision (scope decision 3): S = action 3 (`cherryPickChange`), Shift+S = action 4 (`resetToCommit`), in scope `commitFileList`. In the History diff, S reuses the existing `stageLines` action of scope `diff` (`shortcuts.ts`), because `BY_KEY` keeps one action per scope and key. A second S entry in scope `diff` would break Commit-view staging and the 005 and 008 shortcut tests.
- Reason: Ctrl+R is global (`shortcuts.ts`). The History list keys are in other scopes. Git Extensions gives R to the reset; Arbareto gives R to the safer action.

### R4.9 Marker reuse and the Rust gate

- Decision (main-session decision 4): the 012 actions reuse the 008 `started` markers. Whole-file actions use `revert-files`, and lines use `revert-lines`. The `fileReplace` `working`, `tempRemove`, `indexPublish`, and stream `fileFacts` gates pass unchanged. The only Rust change: the `fileDelete` gate (`process_requests.rs`) accepts `Mutation::DeleteFiles` or `Mutation::RevertFiles`.
- Cost: the close prompt says "Revert files" during a 012 run. The user accepted it. Scope decision 2 accepts the same labels for the forward runs: both forward file actions use `revert-files`, and forward lines use `revert-lines`.
- The forward actions do not use `Mutation::CherryPick`: `reverting()` in `process_requests.rs` rejects it, and an added match would give the 010 run file-write rights.
- Rejected: new `Mutation` variants (a `channel.ts` enum change, schema regeneration, `close.rs`, and a local Rust build).
- Check of 2026-11-25: the shell lists `review-workbench-result` and `run-workbench-result` in `NOT_READ` (`schema.rs`). So the new actions need no other Rust change.

### R4.10 Ancestry and the parent number

- The "not in the history of the current branch" line (spec FR-004) comes from `git merge-base --is-ancestor <commit> HEAD`: exit 0 true, exit 1 false, other exits `GIT_FAILED`. The 010 read `onBranchRead` (`commit-actions.ts`) already implements this rule. An unborn HEAD gives `outside: true` with no process.
- The modal names "Parent <i>" from the listing's parent index (spec FR-009).

### R4.11 Budgets

The plan proposed the budgets of SC-010. The user approved them as proposed on 2026-11-26, before any measurement (constitution VII, task T043). See plan.md "Budgets".

### R4.12 Forward direction (scope session 2026-11-25)

The T009 forward rows ran on 2026-11-25 on both hosts (R7). R6 lists the forward claims that stay unverified.

- Decision: action 3 is action 1 with the merge direction flipped. The merge step is `merge(ours, base, theirs)`. The revert direction uses base C and theirs P. The cherry-pick direction uses base P and theirs C. The index side, the working side, the proofs, the smudge, the `ident` refusal, and the 1 MiB bound stay as in R4.2 and R4.3.
- One directional rule set serves both directions: "from" = C at the new path and "to" = P at the old path for a revert, and the reverse for a cherry-pick (data-model §5.4).
- Forward lines: `subHunk(…, "stage")` keeps every P-side line. theirs = `applyToContent(P, sub, false)`. The fit proof checks that all hunks forward on P give C. Status `A` refuses `new-file` in the service and in the renderer.
- Action 4 is action 2 with target C. A rename writes only the new path (scope decision 1). No size limit and no merge reason.
- Action 2 gets the action 4 no-write rule (scope decision 5).
- The revert table gains the mirrored "rename already reverted" row. Today an already reverted rename refuses `not-tracked`, which breaks spec FR-015 (scope decision 6).
- A merged entry keeps the current index mode. The earlier "result with the P mode" wording of data-model §5.1 is replaced. Git keeps the ours mode in a cherry-pick and in a revert (R7, `mode.*`).
- Oracles: `git cherry-pick --no-commit [-m N] C` on a clean copy; `git apply --index` of the sub-hunk; `git checkout C -- <path>`; `git restore --source=C --staged --worktree -- <path>` (plan.md D13).
- Rejected: `Mutation::CherryPick` (R4.9); a direction field in the payload (the action name sets it); new refusal reasons (the texts depend on the action).

## R5 Invariant change: object writes in the review

- 008 never wrote an object in a review (008 contract Δ3: `hash-object` runs without `-w`).
- 012 changes this (main-session decision 1, accepted 2026-11-25). The review writes loose blobs: the clean working form (`hash-object -w --path`), the merge results (`merge-file --object-id`), and the hunk theirs (`hash-object -w --no-filters`). No ref and no index names them, so `git gc` prunes them after the prune expiry.
- P1 shows that a conflicted `merge-file` also writes its blob. So a refused review can leave loose objects too.
- The run observation writes each blob that the new index names again, before the publication. So a `gc` between the review and the run cannot remove a needed object.
- A failed object write gives a typed refusal before any index or file change. `hash-object -w` gives `GIT_FAILED`. Inside `merge-file`, a failed write is an error, and the docs give a negative exit (255) for every error. Exit 255 does not tell a binary input from a write failure. So it refuses `cannot-merge`, or `binary` only when both facts of the plan.md D7 `binary` rule hold for the row (spec FR-019, FR-059). A write failure on such a row shows the `binary` text. This mapping is not checked in the Git source (unverified).
- Known limit (WP2, 2026-11-26; narrowed in the fifth analyze round): a target path that is part of a staged rename outside the row's own path pair gets `STALE_SELECTION`. Every action refuses such a path (spec Edge Cases). A porcelain v2 rename record of the snapshot that pairs exactly the row's old and new paths follows data-model §5.1 and §5.4. An uncommitted revert, cherry-pick, or reset of that rename gives such a record. An already reverted or applied rename then gives `nothing-to-revert`. Actions 2 and 4 follow their `R` rows and the no-write rule for an exact pair, so an already equal pair gives `nothing-to-revert` (data-model §5.2, §5.5). WP3 tests the outside pair for actions 2 and 4 (T017, T060). T019 and T062 have open sub-items for actions 1 and 3.
- This is no user-data risk: no ref, no index entry, and no working file changes in the review. It costs disk space until `gc`.

## R6 Unverified items and their checks

| Item | Status | Task |
| --- | --- | --- |
| `merge-file` runs `xdl_merge` at `XDL_MERGE_ZEALOUS_ALNUM`, `ll-merge` at `XDL_MERGE_ZEALOUS` (DeepWiki). Assumed to change only the conflict count, not clean versus conflict. | partly checked: no WP3 oracle fixture differs from `git revert` or `git cherry-pick` (R7 T026, the nine WP3 suites 119 pass). The Git source is not read | T016 to T020, T059 to T062 |
| The effect of `merge.renormalize` on `git revert` | checked (R7, `renormalize.*`): with the key set to true, `merge-file` differs from `git revert`. FR-051 stays | T010 done |
| `update-index --index-info` checks that the object exists | checked (R7, `index-info.*`): it accepts a missing object with exit 0. The run rewrite of plan.md invariant 6 stays the guard | T010 done |
| A fixture where `myers` and `histogram` verdicts differ (control mutation 10) | checked (R7, `algorithms.verdict-differs`): trial 15, `myers` exit 0, `histogram` exit 1 | T019, T026 control mutation 10 |
| `merge-file` ignores the `merge` attribute (DeepWiki) | checked (R7, `union.*`): with `merge=union`, `git revert` differs from `merge-file`, and `merge-file` equals the plain revert. The refusal stays (FR-050) | T010 done |
| The numstat binary mark follows the `diff` attribute, and a `-diff` text file whose merge fails gets no `binary` text (plan.md D7) | checked (R7 "T067 binary row"): binary content gives numstat `-` and exit 255 with each `diff` value; a `-diff` text file merges clean, so the rule never sees it. No row mislabels a file | T067 done |
| A copied app folder of the build runs without an install (sidecar placement) | checked (R7 "T041 app-folder probe"): the copy of `arbareto.exe` and `arbareto-git.exe` starts its sidecar from the copy folder | T041 done |
| The History view always holds a current `snapshotId` (the History dock shows `WorkingSummary`) | checked (R7 "T029 snapshot probe"): no. Without a complete read, every action shows the 008 busy reason and sends no review (plan.md D10) | T029 done |
| `tests/contracts/shortcuts-005.test.ts` loops all keys and needs the new keys | checked: T034 extended the key loop; `test:contracts` 7254 pass (fecbe41d) | T034 done |
| On a non-editable focus (the History file row), CDP `Input.imeSetComposition` starts no composition, and R, Shift+R, S, and Shift+S arrive with `isComposing` false (constitution 4.1.0 VI). No IME guard and no control mutation apply (plan.md D13 item 18) | met (R7 "T045 IME keydown record"): no composition event, and each key arrives at the row as a plain key with `isComposing` false. Chromium disables the IME for a non-editable focus (R7) | WP6 T045 records the fields and the WebView2 version. Take the record again when the WebView2 major version changes |
| Forward `merge-file` (base P, theirs C) equals `git cherry-pick --no-commit`, also with a dirty index (two copies) | checked (R7, `pick.*`): clean, dirty index, and dirty working fixtures equal the oracle | T010 done; WP3 T059 widens the fixtures |
| Risk 1: `ort` detects renames across the whole tree and follows a rename on the current branch. Arbareto refuses `not-tracked` | unverified: no WP3 case compares with `ort` on a later rename. The `not-tracked` refusal has a T019 case (R7 T026) | T059 (stated bytes) |
| Risk 2: a directory rename makes `ort` conflict where Arbareto creates the file at the C path | confirmed (R7, `directory-rename.*`): `git cherry-pick` exits 1 with a stage 3 entry at the renamed folder path. A recorded difference | T010 done |
| Risk 3: the xdiff merge level (`ZEALOUS_ALNUM` against `ZEALOUS`) and `histogram` against `ort` give more conflicts when ours is far from P | unverified: the T059 fixtures equal the oracle, but no fixture searches for this case | T059 |
| Risk 4: a partial selection inside a hunk that ours already holds gives `overlap`, not a no-op | confirmed (R7, `partial-on-C.*`): the partial merge exits 1, the whole merge exits 0 with no change | T010 done; T061 done |
| Risk 5: for an already applied change, `cherry-pick -n` succeeds with no change, and Arbareto refuses `nothing-to-revert`. The bytes are the same | checked: the T059 case "an already applied change refuses nothing-to-revert" passes (R7 T026) | T059 done |
| Risk 6: Git's three-way mode rule (it keeps ours) against the old "P mode" wording | confirmed (R7, `mode.*`): a cherry-pick and a revert both keep the ours mode 100755 | T010 done; control mutation 15 |
| Risk 7: `cherry-pick -n` refuses dirty working files, so the working side needs two copies | confirmed (R7, `pick.dirty-working-refused`): exit 128 | T010 done; T059 uses two copies |
| Risk 8: empty against absent content. `A` and `D` rows never go through `merge-file` | covered by design | T059, T060 |
| An add/add case (`A` row with other content at the path) refuses as overlap | checked (R7, `add-add.*`): `git cherry-pick` conflicts with stages 2 and 3. Arbareto refuses `overlap` | T010 done; T059 asserts the refusal |
| `git restore --source=C --staged --worktree` deletes a path that C lacks | checked (R7, `restore.deletes`): exit 0, no entry, no file | T010 done |
| `merge-file` is symmetric in ours and theirs, so control mutation 1a (the argument swap) is an equivalent mutant | checked (R7 "WP3 findings"): both orders give the same object ID. Known limit: no test can catch the swap. Mutation 1 targets the exact shortcut instead | T026 done |
| A partial line selection in a replaced block keeps the 004 `subHunk` order | checked (R7 "WP3 findings"): T018 iii and T061 pin the bytes against `git apply` of the literal sub-hunk (spec FR-031) | T026 done |
| The 008 WSL revert suites stay green after WP2 and WP3 in `Ubuntu-26.04` | checked (R7 "T026 WP3 verification"): 32 pass, 0 fail, 0 skip | T026 done |
| WebView2 158 (Chromium) dispatches pending Event Timing entries in order, as W3C Event Timing §3.9 states, so a key without an entry before the flush key entry took less than 16 ms (T080) | checked (R7 "T085 runs"): the Chromium source of branch 8127 (158.0.8127.107) and of main (160.0.8195.0) holds the order. `WindowPerformance::TryFlushEventTimingQueue` reports entries from the front of a dispatch-order queue only. The Edge changes to its Chromium fork are not public, so they are not read | T080 (depends on it), T085 (check done) |

## R7 Evidence log

Tasks T010, T026, T028, T029, T040, T041, T043, T048, T049, T050, T051, and T052 add their dated results here, with the host build and the versions.

### T010 Git fact gate (2026-11-25)

- Hosts: Windows 11 Pro 10.0.26300 with Git for Windows 2.56.0.windows.2, and WSL `Ubuntu-26.04` with Git 2.55.0. Bun 1.4.4. Branch `012-revert-from-history` at 30508f1e plus the T009 probe files.
- Probe files: `tests/git/history-revert-facts.ts` (cases), `tests/git/history-revert-facts.test.ts` (Windows, task T009), and `tests/wsl/history-revert-facts.test.ts` (distro, task T010).
- Result: every line matches on both hosts except `directory-rename.at-C-path`, a recorded difference (risk 2). The `merge.renormalize` fixture differs from `git revert`, so FR-051 stays. The two hosts differ only in the working size of the conflicted `renormalize` oracle (CRLF on Windows).
- `update-index -z --index-info` accepts an entry whose object is missing (exit 0, the entry is in the index). The run rewrite of plan.md invariant 6 stays the guard.
- Myers and histogram verdicts differ on trial 15 (`algorithms.verdict-differs`): myers exit 0, histogram exit 1. The line gives the base, ours, and theirs bytes for control mutation 10 (T019).

Windows:

```text
OBSERVATION T009: version expected="2.56.0.windows.2" observed="2.56.0.windows.2" match=true git=2.56.0.windows.2
OBSERVATION T009: P1.exits expected={"clean":0,"one":1,"two":2,"binary":255,"bogus":129,"myers":0} observed={"clean":0,"one":1,"two":2,"binary":255,"bogus":129,"myers":0} match=true git=2.56.0.windows.2
OBSERVATION T009: P1.clean-result expected={"size":65,"sha256":"cc2d8aaaa29acbb0e6eeda9e1a7a642fc068bebe6e2186d5e41f35ffa148d70c"} observed={"size":65,"sha256":"cc2d8aaaa29acbb0e6eeda9e1a7a642fc068bebe6e2186d5e41f35ffa148d70c"} match=true git=2.56.0.windows.2
OBSERVATION T009: P1.object-written expected={"clean":true,"one":true,"two":true} observed={"clean":true,"one":true,"two":true} match=true git=2.56.0.windows.2
OBSERVATION T009: P1.no-object-on-error expected={"binary":"","bogus":""} observed={"binary":"","bogus":""} match=true git=2.56.0.windows.2
OBSERVATION T009: P4.autocrlf.header-size expected=28 observed=28 match=true git=2.56.0.windows.2
OBSERVATION T009: P4.autocrlf.batch-body expected={"size":32,"sha256":"1933eb9a2f70f49982911aca0df93ac5d13ed8fb52ec222de8ccc3622c284566"} observed={"size":32,"sha256":"1933eb9a2f70f49982911aca0df93ac5d13ed8fb52ec222de8ccc3622c284566"} match=true git=2.56.0.windows.2
OBSERVATION T009: P4.autocrlf.body-above-header expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: P4.ident.header-size expected=26 observed=26 match=true git=2.56.0.windows.2
OBSERVATION T009: P4.ident.batch-body expected={"size":69,"sha256":"0b6501ba322fc901ce23e41fc28481f584d1fda2c3c8281d422d0411e5efda48"} observed={"size":69,"sha256":"0b6501ba322fc901ce23e41fc28481f584d1fda2c3c8281d422d0411e5efda48"} match=true git=2.56.0.windows.2
OBSERVATION T009: P4.ident.body-above-header expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: index-info.fixture-object-absent expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: index-info.missing-object expected="record" observed={"exit":0,"entries":[{"mode":"100644","oid":"0123456789abcdef0123456789abcdef01234567","stage":0}]} match=true git=2.56.0.windows.2
OBSERVATION T009: renormalize.fixture expected={"pCrlf":true,"cLf":true} observed={"pCrlf":true,"cLf":true} match=true git=2.56.0.windows.2
OBSERVATION T009: renormalize.control-differs expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: renormalize.oracles expected="record" observed={"true":{"exit":0,"entries":[{"mode":"100644","oid":"9bb90ae8a1596455ef470b117538e5f03d0e8fab","stage":0,"path":"f.txt"}],"working":{"size":64,"sha256":"4f9b63fac81c644d5512c85b92071c3d38c4f5fd75125e1a797adb66897da907"}},"false":{"exit":1,"entries":[{"mode":"100644","oid":"5578ccbff170151f4f036f240512750700ef7bd2","stage":1,"path":"f.txt"},{"mode":"100644","oid":"9bb90ae8a1596455ef470b117538e5f03d0e8fab","stage":2,"path":"f.txt"},{"mode":"100644","oid":"fe80f7aa7d9b2f4894bf0ed7ca6af0b5e614e319","stage":3,"path":"f.txt"}],"working":{"size":209,"sha256":"8949bc4f24c9c6803f99d9d5f76019159ee919ab51db0a5e938f5d95012d0f70"}},"mergeFile":{"exit":1,"oid":"7befcb749500e1b30c1e9beefd0f5fc9105ea79f"}} match=true git=2.56.0.windows.2
OBSERVATION T009: renormalize.merge-file-equals-revert-true expected=false observed=false match=true git=2.56.0.windows.2
OBSERVATION T009: renormalize.merge-file-equals-revert-false expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: union.control-differs expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: union.oracles expected="record" observed={"union":{"exit":0,"entries":[{"mode":"100644","oid":"9dcb17972ad404a3ca7ce8c507ba8a88aa40c168","stage":0,"path":"f.txt"}],"working":{"size":71,"sha256":"72c446f9e53d6b75399b1647acd80f6623c8845238c32433d887f67c6061918c"}},"plain":{"exit":1,"entries":[{"mode":"100644","oid":"046fefefcdc5bdf1f0c033da15347577e691fe48","stage":1,"path":"f.txt"},{"mode":"100644","oid":"73b8e03d7b928a18eb271c44d7cd683ad15625a1","stage":2,"path":"f.txt"},{"mode":"100644","oid":"5578ccbff170151f4f036f240512750700ef7bd2","stage":3,"path":"f.txt"}],"working":{"size":122,"sha256":"4bfbb4b87f34522bf5ac16fc73a1f916016276eed1d8667e2ade9ca64512d08c"}},"mergeFile":{"exit":1,"oid":"4f9e3c14e7728081f36147ec4f716e656141be3b"}} match=true git=2.56.0.windows.2
OBSERVATION T009: union.merge-file-equals-revert expected=false observed=false match=true git=2.56.0.windows.2
OBSERVATION T009: union.merge-file-equals-plain-revert expected=true observed=true match=true git=2.56.0.windows.2
OBSERVATION T009: algorithms.verdict-differs expected="record" observed={"trial":15,"base":"a\n{\n\nb\na\nb\nx\na\nb\n","ours":"a\n{\n\nb\na\nb\nx\na\na\nb\n","theirs":"a\n{\n\n{1\na\nb\na\nb\n","myers":0,"histogram":1} match=true git=2.56.0.windows.2
OBSERVATION T009: pick.clean expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.56.0.windows.2
OBSERVATION T009: pick.dirty-index expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.56.0.windows.2
OBSERVATION T009: pick.dirty-working expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.56.0.windows.2
OBSERVATION T009: pick.dirty-working-refused expected="record" observed={"exit":128,"working":true} match=true git=2.56.0.windows.2
OBSERVATION T009: add-add.stages expected={"conflicted":true,"stages":[2,3]} observed={"conflicted":true,"stages":[2,3]} match=true git=2.56.0.windows.2
OBSERVATION T009: add-add.oracle expected="record" observed={"exit":1,"entries":[{"mode":"100644","oid":"b4eaa4309769a10f79f0554d21c1bf4a5c41374e","stage":2,"path":"g.txt"},{"mode":"100644","oid":"267ec5acc34750316a1711535361f59ecf1c83fe","stage":3,"path":"g.txt"}],"working":{"size":55,"sha256":"d65dbbd9ab70f1519b4df66bd59bf2c57683cafc81d794924782dbca575c13ac"}} match=true git=2.56.0.windows.2
OBSERVATION T009: directory-rename.pick expected="record" observed={"exit":1,"entries":[{"path":"dir2/c.txt","stage":3}]} match=true git=2.56.0.windows.2
OBSERVATION T009: directory-rename.at-C-path expected=true observed=false match=false git=2.56.0.windows.2
OBSERVATION T009: restore.deletes expected={"exit":0,"entries":[],"working":null} observed={"exit":0,"entries":[],"working":null} match=true git=2.56.0.windows.2
OBSERVATION T009: mode.pick-keeps-ours expected={"exit":0,"modes":["100755"]} observed={"exit":0,"modes":["100755"]} match=true git=2.56.0.windows.2
OBSERVATION T009: mode.revert-keeps-ours expected={"exit":0,"modes":["100755"]} observed={"exit":0,"modes":["100755"]} match=true git=2.56.0.windows.2
OBSERVATION T009: partial-on-C.merge expected={"clean":false} observed={"clean":false} match=true git=2.56.0.windows.2
OBSERVATION T009: partial-on-C.exits expected="record" observed={"partial":1,"whole":0,"wholeUnchanged":true} match=true git=2.56.0.windows.2
```

WSL `Ubuntu-26.04`:

```text
OBSERVATION T010: P1.exits expected={"clean":0,"one":1,"two":2,"binary":255,"bogus":129,"myers":0} observed={"clean":0,"one":1,"two":2,"binary":255,"bogus":129,"myers":0} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P1.clean-result expected={"size":65,"sha256":"cc2d8aaaa29acbb0e6eeda9e1a7a642fc068bebe6e2186d5e41f35ffa148d70c"} observed={"size":65,"sha256":"cc2d8aaaa29acbb0e6eeda9e1a7a642fc068bebe6e2186d5e41f35ffa148d70c"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P1.object-written expected={"clean":true,"one":true,"two":true} observed={"clean":true,"one":true,"two":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P1.no-object-on-error expected={"binary":"","bogus":""} observed={"binary":"","bogus":""} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.autocrlf.header-size expected=28 observed=28 match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.autocrlf.batch-body expected={"size":32,"sha256":"1933eb9a2f70f49982911aca0df93ac5d13ed8fb52ec222de8ccc3622c284566"} observed={"size":32,"sha256":"1933eb9a2f70f49982911aca0df93ac5d13ed8fb52ec222de8ccc3622c284566"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.autocrlf.body-above-header expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.ident.header-size expected=26 observed=26 match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.ident.batch-body expected={"size":69,"sha256":"0b6501ba322fc901ce23e41fc28481f584d1fda2c3c8281d422d0411e5efda48"} observed={"size":69,"sha256":"0b6501ba322fc901ce23e41fc28481f584d1fda2c3c8281d422d0411e5efda48"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: P4.ident.body-above-header expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: index-info.fixture-object-absent expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: index-info.missing-object expected="record" observed={"exit":0,"entries":[{"mode":"100644","oid":"0123456789abcdef0123456789abcdef01234567","stage":0}]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: renormalize.fixture expected={"pCrlf":true,"cLf":true} observed={"pCrlf":true,"cLf":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: renormalize.control-differs expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: renormalize.oracles expected="record" observed={"true":{"exit":0,"entries":[{"mode":"100644","oid":"9bb90ae8a1596455ef470b117538e5f03d0e8fab","stage":0,"path":"f.txt"}],"working":{"size":64,"sha256":"4f9b63fac81c644d5512c85b92071c3d38c4f5fd75125e1a797adb66897da907"}},"false":{"exit":1,"entries":[{"mode":"100644","oid":"5578ccbff170151f4f036f240512750700ef7bd2","stage":1,"path":"f.txt"},{"mode":"100644","oid":"9bb90ae8a1596455ef470b117538e5f03d0e8fab","stage":2,"path":"f.txt"},{"mode":"100644","oid":"fe80f7aa7d9b2f4894bf0ed7ca6af0b5e614e319","stage":3,"path":"f.txt"}],"working":{"size":197,"sha256":"67e6f57d2aa9b7d6c432de2f0de0d87d2428342c344aced7ef017be0dcf652ae"}},"mergeFile":{"exit":1,"oid":"7befcb749500e1b30c1e9beefd0f5fc9105ea79f"}} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: renormalize.merge-file-equals-revert-true expected=false observed=false match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: renormalize.merge-file-equals-revert-false expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: union.control-differs expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: union.oracles expected="record" observed={"union":{"exit":0,"entries":[{"mode":"100644","oid":"9dcb17972ad404a3ca7ce8c507ba8a88aa40c168","stage":0,"path":"f.txt"}],"working":{"size":71,"sha256":"72c446f9e53d6b75399b1647acd80f6623c8845238c32433d887f67c6061918c"}},"plain":{"exit":1,"entries":[{"mode":"100644","oid":"046fefefcdc5bdf1f0c033da15347577e691fe48","stage":1,"path":"f.txt"},{"mode":"100644","oid":"73b8e03d7b928a18eb271c44d7cd683ad15625a1","stage":2,"path":"f.txt"},{"mode":"100644","oid":"5578ccbff170151f4f036f240512750700ef7bd2","stage":3,"path":"f.txt"}],"working":{"size":122,"sha256":"4bfbb4b87f34522bf5ac16fc73a1f916016276eed1d8667e2ade9ca64512d08c"}},"mergeFile":{"exit":1,"oid":"4f9e3c14e7728081f36147ec4f716e656141be3b"}} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: union.merge-file-equals-revert expected=false observed=false match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: union.merge-file-equals-plain-revert expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: algorithms.verdict-differs expected="record" observed={"trial":15,"base":"a\n{\n\nb\na\nb\nx\na\nb\n","ours":"a\n{\n\nb\na\nb\nx\na\na\nb\n","theirs":"a\n{\n\n{1\na\nb\na\nb\n","myers":0,"histogram":1} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: pick.clean expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: pick.dirty-index expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: pick.dirty-working expected={"clean":true,"equal":true} observed={"clean":true,"equal":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: pick.dirty-working-refused expected="record" observed={"exit":128,"working":true} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: add-add.stages expected={"conflicted":true,"stages":[2,3]} observed={"conflicted":true,"stages":[2,3]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: add-add.oracle expected="record" observed={"exit":1,"entries":[{"mode":"100644","oid":"b4eaa4309769a10f79f0554d21c1bf4a5c41374e","stage":2,"path":"g.txt"},{"mode":"100644","oid":"267ec5acc34750316a1711535361f59ecf1c83fe","stage":3,"path":"g.txt"}],"working":{"size":55,"sha256":"d65dbbd9ab70f1519b4df66bd59bf2c57683cafc81d794924782dbca575c13ac"}} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: directory-rename.pick expected="record" observed={"exit":1,"entries":[{"path":"dir2/c.txt","stage":3}]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: directory-rename.at-C-path expected=true observed=false match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T010: restore.deletes expected={"exit":0,"entries":[],"working":null} observed={"exit":0,"entries":[],"working":null} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: mode.pick-keeps-ours expected={"exit":0,"modes":["100755"]} observed={"exit":0,"modes":["100755"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: mode.revert-keeps-ours expected={"exit":0,"modes":["100755"]} observed={"exit":0,"modes":["100755"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: partial-on-C.merge expected={"clean":false} observed={"clean":false} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T010: partial-on-C.exits expected="record" observed={"partial":1,"whole":0,"wholeUnchanged":true} match=true git=2.55.0@Ubuntu-26.04
```

### T067 binary row (2026-11-26)

- Hosts: Windows 11 Pro 10.0.26300 with Git for Windows 2.56.0.windows.2, and WSL `Ubuntu-26.04` with Git 2.55.0. Bun 1.4.4. Branch `012-revert-from-history` at e2966179 plus the WP3 work, with docs-only commits after it up to 4f369aae.
- Case: `binaryRow` in `tests/git/history-revert-facts.ts`. Each row commits P, C, and a later version of `f.dat`. Then it reads the `commitNumstatArgs` counts of P and C, the `merge-file` exit with ours = the later version, base = C, and theirs = P, and the `diff` attribute.
- Result: every line matches on both hosts. Binary content gives numstat `-` and exit 255 with each `diff` value. A `-diff` text file gives numstat `-`, but its merge is clean (exit 0), so the plan.md D7 rule never sees it. A `diff=<driver>` text file gives counts. No row mislabels a file, so the D7 rule needs no content proof.

```text
OBSERVATION T067: binary.binary.none expected={"numstat":"-","merge":255,"diff":"unspecified"} observed={"numstat":"-","merge":255,"diff":"unspecified"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.binary.-diff expected={"numstat":"-","merge":255,"diff":"unset"} observed={"numstat":"-","merge":255,"diff":"unset"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.binary.diff=drv expected={"numstat":"-","merge":255,"diff":"drv"} observed={"numstat":"-","merge":255,"diff":"drv"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.text.none expected={"numstat":"counts","merge":0,"diff":"unspecified"} observed={"numstat":"counts","merge":0,"diff":"unspecified"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.text.-diff expected={"numstat":"-","merge":0,"diff":"unset"} observed={"numstat":"-","merge":0,"diff":"unset"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.text.diff=drv expected={"numstat":"counts","merge":0,"diff":"drv"} observed={"numstat":"counts","merge":0,"diff":"drv"} match=true git=2.56.0.windows.2
OBSERVATION T067: binary.binary.none expected={"numstat":"-","merge":255,"diff":"unspecified"} observed={"numstat":"-","merge":255,"diff":"unspecified"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T067: binary.binary.-diff expected={"numstat":"-","merge":255,"diff":"unset"} observed={"numstat":"-","merge":255,"diff":"unset"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T067: binary.binary.diff=drv expected={"numstat":"-","merge":255,"diff":"drv"} observed={"numstat":"-","merge":255,"diff":"drv"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T067: binary.text.none expected={"numstat":"counts","merge":0,"diff":"unspecified"} observed={"numstat":"counts","merge":0,"diff":"unspecified"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T067: binary.text.-diff expected={"numstat":"-","merge":0,"diff":"unset"} observed={"numstat":"-","merge":0,"diff":"unset"} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T067: binary.text.diff=drv expected={"numstat":"counts","merge":0,"diff":"drv"} observed={"numstat":"counts","merge":0,"diff":"drv"} match=true git=2.55.0@Ubuntu-26.04
```

### WP3 findings (2026-11-26)

- Partial lines in a replaced block: the 004 `subHunk` rule keeps the order of the hunk body. A revert of line 6 in the replaced block 5 to 7 gives `line 6, c5, c7`. A pick of line 6 gives `line 5, line 7, c6`. Research R2 P3 iii built theirs by position and states "only line 6 reverted". The 008 "Revert lines" of the Changes diff gives the same order as 012. T018 iii and T061 pin the `subHunk` bytes, with `git apply` of the literal sub-hunk on a copy as the oracle. Decision (2026-11-26): keep the `subHunk` order; spec FR-031 now states it. A whole hunk and a selection outside a replaced block are not affected.
- Contract gap: `RevertRefusedFile` has no `nested-repository`. The review refuses the whole set with `nested-repository` and no file list. An earlier refused file of the set then does not show its reason.
- Staged renames: a porcelain v2 rename record at a target path that pairs a path outside the row gives `STALE_SELECTION` for every action. A record that pairs exactly the old and the new path of the row follows the R rows of data-model §5.1, §5.2, §5.4, and §5.5. The review status read and the index part keep both paths of a rename row in one status process (`FilePlan.pair`), so Git pairs the rename.
- Delete outcome: a delete path whose entry the published index part removed, and whose file keeps its review digest, gives `unstaged-only`. A Cancel or a stop before the delete gives no code. A stale earlier write that stopped the run gives the code `stale`.
- T065: the literal `subHunk(…, "stage")` refusal of new-file headers turns `tests/git/line-stage.test.ts` red (1 of 8 cases), because 004 stages lines of an untracked file through a new-file header. The forward `A` refusal is the listing status in `history-revert.ts`, and `line-patch.ts` stays unchanged.
- Control mutation 1: `merge-file` is symmetric in ours and theirs. `merge-file --object-id A O B` and `B O A` give the same ID (cf3ccbc057b0fc9a73b52e90318acde90b634bb3, Git 2.56.0.windows.2). The argument swap is an equivalent mutant. Mutation 1 swaps the roles in the exact shortcut instead.
- `shallow`: a shallow listing holds no file, so every file ID of it is outside the listing. The review refuses `shallow` before the file IDs.
- Plan counts: `added`, `deleted`, `renamed`, `local`, and `later` count only the files and paths that get a write. `unchanged` counts the rest (data-model §7).
- The 1 MiB delete rule also applies to the new path of a reverted rename, because action 1 deletes that path (data-model §4, §5.1).
- A modified file with no index entry refuses `not-tracked`, also with a name on disk (data-model §5.1).
- `git config get --type=bool -z merge.renormalize`: exit 1 means that the key is not set, so the bound holds `absent` (git-config(1)).
- "Compare with": a new choice drops the reviewed listing, so the run gives `UNKNOWN_TARGET`, not `STALE_REVIEW` (plan.md D2, T020).

### T026 WP3 verification (2026-11-26)

- Host and versions: as T067. Each run printed `ORIGIN` lines in the `012-revert-from-history` worktree.
- `bun run typecheck`: exit 0. `bun run test:contracts`: 7180 pass, 37 skip, 0 fail.
- The nine WP3 suites (`tests/git/history-revert-*.test.ts`, `history-pick-*.test.ts`, `history-reset-commit.test.ts`): 119 pass, 0 fail. The 1 GiB reset of T017 took 10,565 ms (plan.md B8: 30 s).
- Red baseline: with the handler registration of `history-revert.ts` removed, 115 of 119 fail. The 4 others are the payload schema case and the 3 cases that register `observeHistory` themselves.
- The 008 suites `tests/git/revert-*.test.ts` with `history-revert-facts.test.ts` and `line-stage.test.ts`: 247 pass, 0 fail. T011 and T068 (`commit-changes.test.ts`, "retained patch"): 2 pass.
- WSL `Ubuntu-26.04`, Git 2.55.0, alone on the host: `tests/wsl/revert-wsl.test.ts` and `revert-wsl-files.test.ts` 32 pass, 0 fail, 0 skip; `tests/wsl/history-revert-facts.test.ts` T067 row 1 pass.
- `bun run test:git`: 3153 pass, 26 skip, 0 fail, in 219 minutes, after a SHA-256 check that the files equal the tested files. Each skip names a missing capability (the H200K fixture, a FIFO, an SSH server, a disposable volume, a lingering child after a restart, dubious ownership). No skip is a WP3 case.

Control mutations, one at a time. Each restore gave the SHA-256 of the file before the mutation.

| # | Mutation | Case | Result |
| --- | --- | --- | --- |
| 1 | The exact shortcut gives ours for ours = base (`history-revert.ts`) | T016 clean copies | red: 3 of 10 (a, h2, binary) |
| 1a | `merge-file` with ours and theirs swapped | T016 | green 21 of 21: equivalent mutant (see WP3 findings). Known limit: no test can catch this swap |
| 2 | `merge-file` exit 1 as clean | T016 c, e, f2 | red |
| 3 | No round-trip proof | T019 mixed-EOL fixture | red |
| 4 | `cat-file --batch --filters` with the header size | T016 `core.autocrlf=true` with an unstaged edit | red (`line-endings`). A first run stayed green: the fixture edit did not match the CRLF line, so no unstaged edit existed. The fixed fixture asserts the edit |
| 5 | Delete an added file that a later commit edited | T016 f2 | red |
| 6a | No review status re-read | T020 edit after the snapshot read | red |
| 6b | No status re-read under the lock (`multi-publish.ts` `prepareFiles`) | T020 edit at the before-index checkpoint | red |
| 7 | No `patchId` check | T020 older patchId | red |
| 10 | `--diff-algorithm=myers` | T019 trial 15 | red |
| 11 | Base and theirs swapped in the pick direction | T059 a | red |
| 12 | `subHunk` `unstage` for forward lines | T061 line 6 | red |
| 13 | Delete a `D` row whose index entry differs from P (the guard of mutation 5) | T059 modify/delete | red |
| 14 | Action 4 also deletes the old path of a rename | T060 M, A, D, R rows | red |
| 15 | The merged entry takes the base mode | T059 later chmod | red |
| 17 | No `A` refusal for forward lines | T061 A, D, R rows | red |
| T065 | The literal `subHunk(…, "stage")` new-file refusal (`line-patch.ts`) | `line-stage.test.ts` | red: 1 of 8, "lines of an untracked file stage as a new entry" |

### T028 Rust gate (2026-11-26)

- Commit 8ec83d43 (WP4). `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 693 passed, 0 failed, 16 ignored. `cargo check --locked`: exit 0.
- Control mutation 8: with the `fileDelete` gate reverted, the T027 test turned red. After the restore, it was green.

### T043 budget approval (2026-11-26)

- The user answered "Approve all as proposed" for plan.md "Budgets" B1 to B8 on 2026-11-26, before any measurement (constitution VII). spec.md SC-010 and plan.md "Budgets" hold the fixed values.

### T041 app-folder probe (2026-11-28)

- Build: 90aa3ec4, `bun run build:service`, then `bun run package` (installer built, not run). rustc 1.99.0, cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11.
- The generated `installer.nsi` installs two files: the main binary and `arbareto-git.exe` (external binary). The bundle has no resources.
- The probe copied `arbareto.exe` (SHA-256 de4a2606a12a9d14495ca86c32c12217a93517989ce9353866df0bffe0bbe984) and `arbareto-git.exe` (SHA-256 b42ce9f28ed112de20ff9855bf24de8ee90f1b4188e35b6a0bc1081972dc47e0) from `src-tauri/target/x86_64-pc-windows-msvc/release/` into a new folder under `%LOCALAPPDATA%`.
- It started the copy through `installed-app.ts` `appEnv` and `spawnOwned`, with `ARBARETO_PROFILE_ROOT` in local scratch.
- OBSERVATION T041: the boot view shows "Select Git" (UIA). One `arbareto-git.exe` child runs from the copy folder (CIM `ExecutablePath`), inside the owned Job. The service sidecar starts without an install (`service.rs` resolves it beside `current_exe`).
- The T045 runs on the copy open a repository and reach History, so the service answers requests.
- The installed 0.1.5 `arbareto.exe` kept SHA-256 cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106, and its uninstall entry kept its values, before and after.

### T045 IME keydown record (2026-11-28)

- Build: `bun run package` of 90aa3ec4 plus the WP6 test files, run from the app-folder copy (T041), app SHA-256 de4a2606a12a9d14495ca86c32c12217a93517989ce9353866df0bffe0bbe984. WebView2 158.0.0.0, Bun 1.4.4, Git 2.56.0.windows.2. The recording run was alone on the host.
- Method: the focus is on the History file row "f.txt, modified". CDP `Input.imeSetComposition` with text "ｒ", then R, Shift+R, S, and Shift+S as CDP `Input.dispatchKeyEvent`, then an empty composition. Capture-phase listeners record each key and composition event.
- OBSERVATION T045: `Input.imeSetComposition` alone on the row: no event, no keydown, no `compositionstart`.
- OBSERVATION T045: R during the composition: keydown `key` "r", `keyCode` 82, `isComposing` false. Shift+R: "r", 82, false. S: "s", 83, false. Shift+S: "s", 83, false.
- OBSERVATION T045: the empty composition that ends it: no event.
- Result: Blink starts no composition while the focus is on a non-editable tree row, so the keys carry no composition mark. R then opened a review (1 `review_workbench` call).
- Mutation 18 target: none. No keydown has `isComposing` true (plan.md D13). Constitution 4.1.0 VI (2026-11-28) needs no control mutation for a key on a non-editable focus.
- Row VI, IME part: met under constitution 4.1.0 VI. The user decided "Amend VI for list rows" on 2026-11-28.

### T045 IME record under constitution 4.1.0 VI (2026-11-28)

- Build: the app-folder copy of T041, `arbareto.exe` SHA-256 de4a2606a12a9d14495ca86c32c12217a93517989ce9353866df0bffe0bbe984. WebView2 `Edg/158.0.4370.45` (CDP `Browser.getVersion`), Bun 1.4.4. The run printed `ORIGIN` with this SHA-256. No other test ran on the host.
- Method: for each key, the focus is on the History file row "f.txt, modified". CDP `Input.imeSetComposition` with text "ｒ", then the key as CDP `Input.dispatchKeyEvent`, then an empty composition. Capture-phase listeners record each key and composition event. A confirmation that the key opens closes with Escape before the next key.
- OBSERVATION T045: R: no composition event; keydown `key` "r", `keyCode` 82, `isComposing` false, target the row. Shift+R: no composition event; "r", 82, false, the row. S: no composition event; "s", 83, false, the row. Shift+S: no composition event; "s", 83, false, the row.
- R and Shift+R open their confirmations. S and Shift+S open no confirmation on this fixture. An earlier run showed the S status "Cherry-pick this commit's change is unavailable." The repository state stays unchanged, and no run starts.
- Result: the T045 IME case passes (1 pass, 0 fail; the other 13 cases filtered out by `-t`). Control: the case that requires a `compositionstart` event turns red at that diff. The test file is restored to the passing version (same SHA-256).
- Engine source (Chromium `refs/heads/main`, `ui/base/ime/win/`, fetched 2026-11-28, no commit hash): `tsf_bridge.cc:547-549` sets a null text store for `TEXT_INPUT_TYPE_NONE` when the empty TSF text store is not supported. `tsf_bridge.cc:568-572` and `:601-602` disable the context through `GUID_COMPARTMENT_KEYBOARD_DISABLED` for `TEXT_INPUT_TYPE_NONE` with empty-store support. `input_method_win_base.cc:318-323` answers no `WM_IME_REQUEST` for `TEXT_INPUT_TYPE_NONE`.
- Take this record again when the WebView2 major version changes (constitution 4.1.0 VI).

### T045 and T046 packaged runs (2026-11-28)

- App-folder copy of T041, SHA-256 de4a2606a12a9d14495ca86c32c12217a93517989ce9353866df0bffe0bbe984. Each run prints `ORIGIN` with this SHA-256. No other test ran on the host during the runs.
- T045 `history-revert-packaged.test.ts`: 11 pass, 1 fail, 2 skip. The menu, theme, and FR-041 cases passed in a rerun after test fixes; the other cases passed in the first full run. The fail is the IME case at its harness check (R7 "T045 IME keydown record"). The skips are the text sizes 150% and 225%: the host runs at 100% (capability skip, unverified).
- T045 FR-041: a held file gives `failed-with-effects` with `unstaged-only`, `error`, `sharing-violation`. The index equals `git revert --no-commit` and the working bytes stay (plan.md D8 order). The details show the 008 `REVERT_PARTIAL` text.
- T046 medians of 10 (ms), budgets of plan.md "Budgets":

| Case | B1 busy | B2/B3 confirmation | B4 run | B5 refreshed rows |
| --- | --- | --- | --- | --- |
| Action 1, 1 file | 6.9 | 400.3 (500) | 1,023.7 (2,028) | 1,208.2 (1,500) |
| Action 3, 1 file | 7.6 | 387.1 (500) | 1,038.4 (2,028) | 1,204.1 (1,500) |
| Action 1, 100 files | 7.3 | 669.0 | 2,492.4 (4,800) | 2,665.0 |
| Action 3, 100 files | 7.5 | 713.1 | 2,455.9 (4,800) | 2,635.1 |
| Action 1, 100 merged files | 8.7 | 5,160.6 (8,500) | 6,743.3 (13,300) | 6,935.5 |
| Action 3, 100 merged files | 8.0 | 5,101.4 (8,500) | 6,693.9 (13,300) | 6,881.0 |
| Action 1, 1,000 files | 8.0 | 4,720.1 (3,000): miss | 17,562.4 (30,000) | 17,826.2 |
| Action 3, 1,000 files | 8.0 | 4,614.0 (3,000): miss | 17,480.8 (30,000) | 17,747.8 |

- B8, one 1 GiB file: action 2 median 14,292.0 ms, action 4 median 14,207.2 ms (budget 30,000 ms). The service growth stayed at or below 32.2 MiB in every run (budget 64 MiB).
- FR-048 probe runs: in every review and run, p95 and the maximum stayed at or below 88 ms. The targets are 100 ms and 500 ms.
- Product finding: B2 misses at 1,000 files for actions 1 and 3 (about 4.7 s against 3 s). The budget stays; the finding goes to the user.
- Product finding: at the limit of 10,000 marked files, the action 1 review fails with `review_workbench` state `failed`, code `DEADLINE`. The status bar shows "Revert this commit's change in 10,000 files is unavailable." Two runs gave the same result. B4, B6, and B7 at the limit, and action 3 at the limit, have no measurement yet. Closed on 2026-11-29: after the B2 fix, R7 "T046 reruns after the harness fix" and "T049 packaged run" measure the limit.
- B2 analysis (2026-11-28): at 1,000 files, the confirmation took 4.95 s after the T046 `git reset --hard` restore, and 1.5 s with no file rewritten. The `review_workbench` IPC time equals the confirmation time minus about 25 ms, so the renderer is not the cause.
- B2 analysis: the cost per file is the first content read of a file that git.exe just wrote. One read at a time cost 2.3 to 3.4 ms per file. Parallel first reads cost 0.63 ms per file at 4 at a time, 0.46 ms at 8, and 0.28 ms at 16. The OS cause is unproven.
- B2 analysis: the review digested its targets in one file-facts request at a time. At 10,000 files, the whole review passed the 30 s request read timer (`READ_DEADLINE_MS`), which gave `DEADLINE`. The timer stays, because no approved budget allows a review above 30 s.
- B2 fix (T046): the review digests the targets in `MULTI_FILE_PROOF_CONCURRENCY` (8) requests at once, as the 008 run does. A set of more than one path batch reads the index once (contract Δ3, the 008 one-read rule). The path batches keep a running unit total. The second `cat-file --batch-check` asks only for object IDs that the first did not size. The packaged T046 reruns passed on 2026-11-29 (R7 "T046 reruns after the harness fix").
- Since 012 (2026-11-28), the review target digest runs up to 8 frames at once. The 008 review gets the same change. No 008 document states a one-frame rule for it, so the 008 T083 test now counts the target digest apart from the other digest reads.
- Harness finding: an ArrowDown from the History Index row sometimes leaves no selected row, and the next ArrowDown selects a row two places further. The T046 walk starts again from Home and prints each walk as an OBSERVATION line. It is not diagnosed.

### T046 harness faults (2026-11-29)

- Source: a CDP probe on the app-folder copy (`arbareto.exe` SHA-256 FAA72C7C…), local scratch. Both faults come from the test harness, not from the 012 product code.
- Fault 1, memory climb at 10,000 files: the test sends CDP `Network.enable` with 512 MiB and 256 MiB buffers and never sends `Network.disable`. Each of the 9,999 Shift+Down presses sends one `readCommitFile`. The WebView2 inspector keeps one entry per request until `Network.disable`.
- OBSERVATION probe: with Network on, the renderer grew by 114 to 129 MiB per marks cycle (471, 586, 714 MiB). `Network.disable` freed 475 MiB (239 MiB after it). With Network off, the renderer stayed flat (271, 266, 278 MiB). The V8 heap (about 21 MiB used) and the DOM counters (1,200 nodes, 391 listeners) stayed flat in both modes.
- Fix 1: before `target()`, each marks cycle sends `Network.disable`, then `Network.enable` with the same buffers. Each body that the test reads belongs to the current cycle: the F5 `readWorkspace` request body and the `readHistoryRows` replies of `refreshed()`, and the review and run replies of `runOnce()` and of the Cancel loop.
- Fault 2, slow first inputs: the first non-empty text in the History filter costs one 60 to 200 ms style and layout pass, once per session. It also occurs with 1 file, so the 012 review is not the cause.
- OBSERVATION probe, 1,000 files, action 1: cold, the first SC-005 window had p95 200 ms and max 200 ms. After one "x" and Escape, the next window had p95 32 ms and max 32 ms. The two long animation frames of about 200 ms were style and layout only, with no script.
- Fix 2: after the History rows show, each app session types one "x" in the History filter and clears it with Escape. The budgets and the SC-005 windows stay unchanged. T072 traces the product cost.
- Correction (2026-12-03): fault 2 is not a style or layout pass. It is a one-time GPU shader compile for the first Tooltip popup on a new WebView2 profile. The focus of the filter opens the Tooltip and warms the cost, not the typed "x". A long animation frame with no script read as "style and layout only". Evidence: R7 "T072 trace (2026-12-03)".

### T046 reruns after the harness fix (2026-11-29)

- App-folder copy under `%LOCALAPPDATA%`: `arbareto.exe` SHA-256 faa72c7c6645610a385ced34ab274a4fe6a45063dbe07d8aa9d0f60581dbd46d, `arbareto-git.exe` SHA-256 4b86d25503bc72aa84253479a86d19d8e0d8a41184ef733b3db083e9ba8cc9cf. Each run printed `ORIGIN` with this SHA-256. Each run started through the test gate with `ARBARETO_APP_DIR`, `ARBARETO_PROFILE_ROOT`, and `ARBARETO_PERF_SAMPLES_DIR` in local scratch.
- Commands: `bun test tests/windows/history-revert-perf.test.ts -t "on 1,000 files"`, then `-t "action 3 .* 10,000 files"`, then `-t "action 1 .* 10,000 files"`. Each run: 1 pass, 0 fail.
- After each run, the installed 0.1.5 `arbareto.exe` kept SHA-256 cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106.
- 1,000 files, medians of 10 (ms): action 1 B1 7.7, B2 1,386.3 (3,000), B4 16,806.6 (30,000), B5 17,076.8. Action 3 B1 7.1, B2 1,354.5 (3,000), B4 16,598.6 (30,000), B5 16,862.9.
- OBSERVATION T046: SC-005, 1,000 files: action 1 review 13 inputs, p95 40 ms, max 40 ms, first inputs 24 and 40 ms. Action 1 run 153 inputs, p95 16 ms, max 24 ms. Action 3 review 11 inputs, p95 32 ms, max 32 ms. Action 3 run 153 inputs, p95 16 ms, max 24 ms. The 2026-11-28 run before the fix had an action 1 review p95 of 112 ms.
- 10,000 files, B4 medians of 10: action 3 213,208.8 ms, action 1 221,107.1 ms (budget 282,000 ms). B6 action 3: stop median 22.0 ms (1,000), outcome max 65.5 ms (5,000). B6 action 1: stop median 20.3 ms, outcome max 310.8 ms.
- OBSERVATION T046: SC-005, 10,000 files: action 3 review 150 inputs, p95 16 ms, max 40 ms; run 1,899 inputs, p95 16 ms, max 24 ms. Action 1 review 151 inputs, p95 16 ms, max 40 ms; run 2,232 inputs, p95 16 ms, max 24 ms.
- OBSERVATION T046: B7, process tree `before5sMedian` (MiB) for runs 0 to 11. Action 3: 1,310.0, 1,402.8, 1,446.5, 1,465.0, 1,598.6, 1,554.0, 1,529.5, 1,525.9, 1,552.9, 1,593.2, 1,590.3, 1,616.5. Action 1: 1,334.2, 1,366.9, 1,405.1, 1,526.0, 1,532.0, 1,606.0, 1,537.3, 1,541.9, 1,555.4, 1,630.3, 1,604.3, 1,608.2.
- B7 growth from the median: action 3 61.0 to 214.9 MiB (run 0 214.9, budget 400), action 1 62.2 to 200.4 MiB (run 0 200.4, budget 400). Retained from the median: at most 12.7 MiB (budget 32; run 0 6.3 MiB, budget 164). Every run is within its B7 bound.
- Result: the climb of the 2026-11-28 action 3 run (1,160 to 3,035 MiB) is gone. The base rises by about 290 MiB over the first 4 to 5 runs, then stays between about 1,525 and 1,630 MiB. The early rise is not diagnosed.
- Not rerun on this build: the 1, 100, and 100 merged file cases. B8 passed on this build in a run of 2026-11-28 (local scratch), with no R7 record. T049 reran all cases on 2026-11-29 (R7 "T049 packaged run").

### T048 independent review (2026-11-29)

- Scope: the WP1 to WP7 diff up to 685c9ee0. The reviewer did not review the test bodies, the WSL, packaged, and perf tests, the schema files, or the contract deltas.
- Result: no CRITICAL and no HIGH finding. 1 MEDIUM fixed, 2 LOW open, 3 LOW fixed. Task T073 holds finding 2 since 2026-11-29.
- Finding 1 (MEDIUM, destructive path, fixed): a failed write of one path of a file did not stop the delete of the other path. Cause: `runRevert` in `revert.ts` stops the deletes only for a stopped run (`stopped`, `staleStop`). A per-file `stale`, `refused`, or `error` reply of `fileReplace` sets neither. Case: a reverted or reset rename writes the old path and deletes the new path. Another program creates the old path, the write replies `stale`, and the delete still removes the new path. No copy of the file stays, against spec SC-008.
- Remedy 1: the delete loop sends no delete for an `entryId` whose `checkout` or `bytes` write has a reply other than `replaced`. The kept path keeps its bound bytes, and the fresh read gives `unstaged-only` (data-model §9). Data-model §9 gives no code to a delete that never went out without `staleStop`. When the blocking reply is `stale`, the old path differs from its bound facts, so the file folds to `changed-outside` and shows no delete code.
- 008 impact of remedy 1: none. Only `history-revert.ts` `planOf` makes a `write: delete`. The 008 plans have `write: null`, so the 008 runs send no delete.
- Finding 2 (LOW, open, for the T004 mockup follow-up): `CommitChanges.tsx` `hunkItems` can show a disabled "Revert 0 lines…" or "Cherry-pick 0 lines…" item when the selection holds only context lines.
- Finding 3 (LOW, fixed): `history-revert.ts` `failureOf` turned a `WORKBENCH_UNAVAILABLE` without a reason into the reason `path`. That is a guess. It now returns `MALFORMED_GIT_OUTPUT`. No test: the only producer, `sameEntries` in `multi-publish.ts`, always sets the reason `path`, so no input reaches the branch today.
- Known LOW, confirmed: `requests.reset` drops waiters.
- Unverified: two overlapping `readCommitFile` calls on one listing can both keep a patch (`commit-changes.ts`, `listing.shown`). Contract Δ5 allows one patch per listing. The harm is small.
- Test: `tests/git/history-revert-races.test.ts` "a stale write of the rename's old path keeps the new path" and "a error write …", for `history-revert-files` and `history-reset-files`. `stale` comes from a file that the test creates at the `before-write` checkpoint. `error` comes from the shell double reply `sharing-violation`. Each case checks the SHA-256 of the new path and `reverted: 0`.
- OBSERVATION T048 red (fix off): `bun test tests/git/history-revert-races.test.ts`, 12 pass, 4 fail. Each of the 4 new cases failed only on the new path: the file was gone. `ORIGIN` named the `arbareto-l9` worktree.
- OBSERVATION T048 green (fix on): the same file, 16 pass, 0 fail.
- OBSERVATION T048 control (fix off again): 12 pass, 4 fail, with the same 4 cases. After the restore, the SHA-256 of `revert.ts` matched the copy from before the control.
- OBSERVATION T048 suites (fix on): `bun test` on the 6 `tests/git/history-revert-*.test.ts` files and the 008 files `revert-files`, `revert-frame`, `revert-races`, `revert-bytes`, `revert-write-kinds`, and `revert-staged`: 236 pass, 0 fail. `bun run typecheck`: exit 0. `bun run test:contracts`: 7278 pass, 0 fail. Each run started through the test gate.

### T049 packaged run (2026-11-29)

- Build: cf7df6f1 plus the uncommitted step 0 doc changes in spec.md and data-model.md (no code change). `bun run build:service`, then `bun run package` (installer built, not run). Bun 1.4.4.
- App-folder copy under `%LOCALAPPDATA%` (T041 method): `arbareto.exe` SHA-256 2bf52b8c6102ee1feae129a34c9f76a339fccaa61baecd306047a650ca83e644, `arbareto-git.exe` SHA-256 673bfce3cb08bf6434f0c027f32020a8226dbafef0193ed2510fd4d106d51998. The sidecar differs from the 685c9ee0 build (4b86d255…).
- Environment: `ARBARETO_APP_DIR` (the copy), `ARBARETO_PROFILE_ROOT` and `ARBARETO_PERF_SAMPLES_DIR` in local scratch, `ARBARETO_PERF_CACHE` the persistent cache. `ARBARETO_LIVE_INPUT` unset. No OS input. Text size 100%.
- Each test run started through the test gate and held the full-run lock. No other test ran on the host. The build ran without the lock.
- Installed 0.1.5 app: before and after every run, `arbareto.exe` kept SHA-256 cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106, and the uninstall entry kept every value.

| Command | Result | Minutes |
| --- | --- | --- |
| `bun test tests/windows/installed-app.test.ts` | 17 pass, 0 fail | 0.2 |
| `bun test tests/windows/history-revert-packaged.test.ts` | 12 pass, 0 fail, 2 skip | 1.8 |
| `bun test tests/windows/history-revert-perf.test.ts` | 7 pass, 0 fail | 252.4 |
| `bun test tests/windows/revert-packaged.test.ts` (008) | 8 pass, 0 fail, 4 skip | 1.6 |
| `bun test tests/windows/revert-perf.test.ts` (008) | 5 pass, 1 fail | 126.0 |

- `ORIGIN`: each app run printed `ORIGIN` with the copy and its SHA-256. `installed-app.test.ts` starts no app. Its real-discovery case reads the uninstall entry and printed `ORIGIN` of the installed app (read only).
- Skips (capability, unverified): 012 text sizes 150% and 225%; 008 text sizes 150% and 225%, `full-volume`, `read-only-volume`.
- SC-012 contrast theme (unverified): the T045 forced-colors case uses the CDP `forced-colors` emulation, not a Windows contrast theme (`history-revert-packaged.test.ts` header). No run used a real Windows contrast theme. Closed on 2026-12-05: see R7 "T045 user reruns on copy m5 (2026-12-05)".
- T045 IME, WebView2 `Edg/158.0.4370.45`, Bun 1.4.4: OBSERVATION T045: R, Shift+R, S, and Shift+S with `Input.imeSetComposition` on "f.txt, modified": composition events none; keydown `key` "r", "r", "s", "s", `keyCode` 82, 82, 83, 83, `isComposing` false, target the row. The WebView2 major version is unchanged (158).
- T046 medians of 10 (ms), budgets of plan.md "Budgets":

| Case | B1 busy | B2/B3 confirmation | B4 run | B5 refreshed rows |
| --- | --- | --- | --- | --- |
| Action 1, 1 file | 7.4 | 332.3 (500) | 977.3 (2,028) | 1,137.3 (1,500) |
| Action 3, 1 file | 6.6 | 333.4 (500) | 966.7 (2,028) | 1,126.5 (1,500) |
| Action 1, 100 files | 7.4 | 577.6 | 2,449.1 (4,800) | 2,632.4 |
| Action 3, 100 files | 6.9 | 570.4 | 2,361.6 (4,800) | 2,573.2 |
| Action 1, 100 merged files | 7.8 | 4,944.6 (8,500) | 6,658.7 (13,300) | 6,826.1 |
| Action 3, 100 merged files | 8.1 | 4,970.0 (8,500) | 6,659.4 (13,300) | 6,830.3 |
| Action 1, 1,000 files | 8.2 | 1,402.6 (3,000) | 16,859.2 (30,000) | 17,147.5 |
| Action 3, 1,000 files | 7.4 | 1,368.6 (3,000) | 16,825.7 (30,000) | 17,095.9 |
| Action 1, 10,000 files | - | - | 232,635.6 (282,000) | - |
| Action 3, 10,000 files | - | - | 239,589.3 (282,000) | - |

- B6: action 1 stop median 20.0 ms (1,000), outcome median 34.9 ms, max 206.9 ms (5,000). Action 3 stop median 18.6 ms, outcome median 33.8 ms, max 39.8 ms.
- B8, one 1 GiB file: action 2 median 14,564.1 ms, action 4 median 14,377.4 ms (30,000). Service growth from the median at most 31.3 MiB in every run (64 MiB).
- OBSERVATION T046: B7, process tree `before5sMedian` (MiB) for runs 0 to 11 at 10,000 files. Action 1: 1,299.2, 1,369.4, 1,438.0, 1,468.8, 1,559.1, 1,509.1, 1,525.3, 1,533.1, 1,627.9, 1,549.4, 1,588.3, 1,599.6. Action 3: 1,423.4, 1,491.7, 1,488.7, 1,534.6, 1,538.4, 1,575.3, 1,571.0, 1,594.4, 1,593.8, 1,595.1, 1,709.3, 1,690.4.
- B7 growth from the median: action 1 48.9 to 193.9 MiB (run 0 193.9, budget 400; runs 1 to 11 at most 184.6, budget 320). Action 3 64.6 to 168.4 MiB (run 0 119.9, budget 400). Retained from the median: at most 0.5 MiB (budget 32; run 0 budget 164). Every run is within its B7 bound.
- OBSERVATION T046: SC-005, review and run p95 and max (ms). 1 file: action 1 16/16 and 24/24, action 3 16/16 and 24/24. 100 files: 32/32 and 24/24, 24/24 and 24/24. 100 merged files: 24/32 and 16/24, 24/24 and 24/24. 1,000 files: 40/40 and 16/24, 24/24 and 16/24. 10,000 files: 16/56 and 16/24, 24/40 and 16/24. B8: 16/24 and 16/16, 16/24 and 16/16. Targets: p95 100 ms, max 500 ms.
- 008 `revert-perf.test.ts` medians within 008 SC-007: Revert file of 100 files 2,948.6 ms (4,800); all unstaged of 1,000 files confirmation 526.0 ms (3,000), run 16,340.5 ms (30,000); 10,000 files 223,049.3 ms (330,000); Cancel text 156.0 ms (1,000), outcome max 1,610.2 ms (5,000); 1 GiB binary 10,991.9 ms (30,000); WSL 1,000 files 234,361.8 ms (322,000). The limit case stayed within its memory bounds.
- 008 red case: "SC-007, SC-011: on the 1 MiB file with a 2,000-line diff …". First failure: `closeWindow` at `revert-perf.test.ts:262`, `p95: false`. The probed hunk revert run had 8 inputs, durations 64, 24, 16, 160, 24, 16, 16, 16 ms: p95 160 ms against 100 ms. The max stayed within 500 ms. It is the second probed run window of the session. The cause is not diagnosed. The 008 file does not have the T046 History filter warm-up step (R7 "T046 harness faults", fault 2).

### T050 WSL run (2026-11-29)

- Commit: f2b451c9 on `012-revert-from-history`. WSL `Ubuntu-26.04`, Git 2.55.0. `ARBARETO_WSL_DISTRO=Ubuntu-26.04`. Alone on the host behind the test gate and the run lock.
- Command: the serial step of `bun run test:all` for these files only: `bun test --reporter=junit --reporter-outfile=<scratch> ./tests/wsl/history-revert-wsl.test.ts ./tests/wsl/revert-wsl.test.ts ./tests/wsl/revert-wsl-files.test.ts ./tests/wsl/revert-facts.test.ts`.
- `history-revert-wsl.test.ts`: 10 pass, 0 fail, 0 skip.
- `revert-wsl.test.ts`: 13 pass, 0 fail, 0 skip.
- `revert-wsl-files.test.ts`: 19 pass, 0 fail, 0 skip.
- `revert-facts.test.ts`: 21 pass, 0 fail, 1 skip (`git-lfs` is absent in the distro).
- Total: 63 pass, 1 skip, 0 fail, exit 0, 896 s.
- ORIGIN: every line named the `012-revert-from-history` worktree, for example `src/git-service/history-revert.ts`, `src/git-service/revert.ts`, `src/git-service/wsl-files.ts`, and `tests/wsl/workbench-wsl-harness.ts`.

### T049 008 revert-perf miss: investigation (2026-11-29)

- The case is the 008 `revert-perf.test.ts` case "on the 1 MiB file with a 2,000-line diff", filtered with `-t`.
- A/B ran on the copy 2bf52b8c (012) and the installed v0.1.5 cb12f5bb, three sessions each.
- File-window maxima: 012 96, 104, 80 ms; v0.1.5 80, 96, 80 ms. One 012 session missed in the file window with 104 ms.
- No session repeated the 160 ms hunk miss.
- Probe loops of 32 windows per build: 012 had 80 ms in the first window only, and at most 56 ms after it. v0.1.5 had 72 ms, and at most 40 ms after it.
- One traced 012 session: the slow input had 1 ms delay and 0 ms handlers. It waited about 80 ms for the next paint.
- In that trace, a 144 ms long animation frame held no script and about 0 ms style and layout.
- At the same time, the WebView2 GPU process ran a 130 ms raster flush. A Dawn worker task ran beside it, with GPU disk cache misses and stores.
- Result: not a 012 regression. Both builds show the same first-session stall of 72 to 160 ms. The 100 ms target falls inside that range.
- Unproven: that the Dawn task is a shader compile. Unproven: that the cause is the empty GPU cache of each new profile. Unproven: that it is specific to WebView2 158 (host runtime 158.0.4370.45).
- Routing: 001 T425 (WebView2 158 input delay). T049 waits for a user waiver of this case.
- Evidence: local scratch.

### T029 snapshot probe (2026-11-26)

- Commit fecbe41d. Result: the History view does not always hold a current `snapshotId`. The first status read can still run when the user presses R in History.
- Rule (plan.md D10): reviews use `workspace.snapshotId`. While no status read exists, or the read is incomplete or reconciling, every action shows the 008 busy reason of that state and sends no review. Without a read, the reason is "A status page is still loading."
- Test: `tests/contracts/history-revert-keys.test.tsx` "T029 probe". R during the held first read gives no review and the busy reason. After the read, R sends one review with the current `snapshotId`.

### T040 WP5 verification (2026-11-26)

- Commit fecbe41d, merged at 9bf9bac9. `bun run test:contracts`: 7254 pass, 0 fail. `bun run test:fast`: 7459 tests, exit 0.
- Red phase of the new WP5 tests: 115 pass, 63 fail. After the implementation: 178 pass, 0 fail.
- Control mutation 9 (Enter activates the danger button): red, then green after the restore. Control mutation 16 (a second S entry in scope `diff`): 8 tests red, then green after the restore.

### Code review of 1d1090e9..9bf9bac9 (2026-11-26)

- The reviewer found no critical or high data-safety defect.
- The low findings F2, F3, and F5 and the lean findings F6 to F11 go to a fix in `src/` after 9bf9bac9.
- F1 is a doc decision: the general `paths` list of the modal (spec FR-009) names the action 2 and action 4 deletes above 1 MiB (spec FR-025). T066 puts it on the user-review list. Confirmed by the user on 2026-12-04 ("do recommendations").
- F4 is a doc decision: a collapsed folder keeps the marks of the rows that it hides, as the Changes list does (spec FR-022a, 004 multi-select rule).

### Review fix round 901325be (2026-11-27)

- Commit 901325be fixes F2, F3, F5 to F9, and F11. F10 is not in this round and stays open.
- Changes: the six actions do not refresh History at their run end (spec FR-042, plan.md D10). A delete path is `reverted` only after a `deleted` reply (F2, data-model §9). The focus falls back to the file tree when the opener row is gone (F5). The confirm path lists are Tab stops with names. Cherry-pick and reset runs show their own running and expiry texts (plan.md D11). A staged rename outside the row's pair refuses for actions 1 and 3 and both line directions (T019, T062).
- `bun run test:contracts`: 7263 pass, 0 fail. `bun run test:fast`: 7467 tests, exit 0. WP3 suites: 136 pass, 0 fail. 008 revert suites: 225 pass, 0 fail.
- Controls: an unconditional `refreshHistory` gives 2 FR-042 tests red. A null focus fallback gives the F5 test red. An always-`reverted` delete gives the F2 test red. With the staged-rename check off, both rename tests are red.

### T051 converge (2026-11-29)

- Commit f7a7e5a6. `/speckit-converge` with `SPECIFY_FEATURE_DIRECTORY` and `SPECIFY_FEATURE_NO_PERSIST=1`. No test and no app ran.
- Inventory: FR-001 to FR-066 with FR-022a, SC-001 to SC-013, the plan.md touch points, and constitution 4.1.0. Each item maps to a ticked task with a recorded run, except T045, T049, T066, and the LOW tasks.
- Not compared line by line: the plan.md D11 texts and `history-revert-text.ts`. The T033 and T040 runs cover the modal texts.
- Code read: every data-model §8 reason is in `history-revert.ts`, `revert.ts`, or `errors.ts`. Every test file of the coverage table exists. The Git and contract files are in `tests/groups.json`; `test:windows` runs `tests/windows` by folder. The Rust gate accepts `Mutation::RevertFiles` for `permanent` only. The scope `commitFileList` exists.
- Behavior claims rest on the recorded runs of T026, T040, T048, T049, and T050, not on a new run.
- Result: one LOW gap, appended as T073 (FR-030, FR-062 partial; T048 finding 2).
- Waiting for the user, not new tasks: T049 (the 008 revert-perf first-session stall on WebView2 158) and T045 (SC-012 at text sizes 150% and 225%; agents never change the Windows Text size).
- Not appended: two overlapping `readCommitFile` calls on one listing (T048, unverified). The read scheduler cancels the older read of the same selection, so only a continuation after the cancel can keep a second patch. No run shows it.
- Not appended: `requests.reset` drops the `readsSettled` waiters by design. A newer open or service session replaces their requests (`requests.ts`).
- Not appended: R6 risks 1 and 3 stay unverified. In both cases Arbareto refuses where `ort` differs, so no data is at risk.
- Open: code review finding F10 (R7 "Review fix round 901325be"). No 012 document states it, so converge cannot assess it. Superseded 2026-12-01: the user dropped F10 (R7 "User decisions (2026-12-01)").

### T052 analyze (2026-11-29)

- Commit f7a7e5a6 plus the T051 changes. Full `/speckit-analyze` of spec.md, plan.md, tasks.md, data-model.md, contracts/operations.md, quickstart.md, and research.md against constitution 4.1.0.
- Result: no CRITICAL and no HIGH finding. Every FR and SC has at least one task.
- Fixed (MEDIUM, doc consistency): plan.md row VI and its summary line still waited for the T049 runs. The open T045 said "Done". The T048 task line said that T046 and T047 stay open. "Open research.md fixes" said that R7 still gets the T045 rows. The coverage rows and the dependency list lacked T073. The organization line lacked Phase 10.
- Fixed (MEDIUM, doc consistency): R7 "T045 and T046 packaged runs" and "T046 reruns after the harness fix" still named open reruns and limit measurements. Each now points to its later record. The T048 record now names T073.
- Cross checks: plan.md "Budgets" B1 to B8, spec SC-010, and the R7 budget columns agree. The held-back delete rule of spec FR-039 and SC-008 agrees with data-model §9 and R7 "T048 independent review".
- Open (MEDIUM): T048 covered the product code only, not the test bodies or the WSL, packaged, and perf tests (constitution "Delivery Gates", one independent review).
- Open (MEDIUM): T055 stays unticked, but its analyze ran. spec.md "Session 2026-11-25 (analyze)" records its findings and decisions.
- Open (MEDIUM): code review finding F10 has no 012 record. Superseded 2026-12-01: the user dropped F10 (R7 "User decisions (2026-12-01)").
- Open (LOW): T069 cites `Workbench.tsx:1581`. A `requests` binding is now at line 1584. This run did not prove that it is the unused name. The T020 text "a stale earlier write that blocks the deletes" predates the narrower SC-008 wording "stops the whole run". The checklist items "Written for non-technical stakeholders" and "Success criteria are technology-agnostic" stay open.

### Analyze of f3575f7f (2026-11-30)

- E1: closed by tasks.md T084.
- F1: closed by the "F1 (analyze 2026-11-30)" bullet of R7 "T075 to T081 runs" round 2.
- F2: closed by the round 2 controls of R7 "T075 to T081 runs", each run alone.
- C1: closed by the move of the R7 and R8 sections.
- C2: closed by the R6 Event Timing row. T085 owns the check.
- C3: closed by tasks.md T085.
- C4: closed by the symbol names in tasks.md T078 and T080.
- C5: closed by the tasks.md coverage row "FR-048, SC-010 (budgets)".

### G1 test review (2026-11-29)

- Source: the 012 test-code review behind analyze finding G1 ("T048 covered the product code only"). Base commit 014299ac. Task T074.
- H1 (HIGH): the held-back delete of cf7df6f1 had tests on the `checkout` branch only.
  - Premise fix: a rename row never takes a `bytes` write. `mergeRow` refuses `unstaged-changes` for a source with unstaged edits (`history-revert.ts:381`) and `in-the-way` for a present destination (`:383`). It always plans a delete and a `checkout` (`:463-470`). Only a row without a rename takes `bytes` (`:473`), and it plans no delete. `resetPath` plans only `checkout` or a delete. So `...byteWrites` in the `unwritten` set of `runRevert` never meets a delete.
  - Fixed: the rename race cases of `tests/git/history-revert-races.test.ts` now cover `history-revert-files`, `history-reset-files`, and `history-cherry-pick-files`, each with a `stale` and an `error` reply. Each case checks `result.files`, the kept file digest, and the written path. The `error` reply matches the exact native path.
- Product bug 1 (found by H1): after an `error` reply, both rename paths are `unstaged-only`. `foldFiles` took the first path in tree order, so for actions 1 and 2 (`new.txt` before `old.txt`) the file lost the code of the failed write. Spec FR-039, SC-008, and data-model §9 name that code. Fix: among the worst paths, a path with a code names the file; tree order breaks a remaining tie. A 008 file has one path, so 008 results do not change.
- M3: Cancel at the `before-write` checkpoint of the second `bytes` write of 3 files. Each target holds its old or its new bytes (SHA-256). The result names `reverted` 1 and `unstaged-only` 2.
- Product bug 2 (found by M3): the D5a checkout loop ran while `start < count`, and `count` includes the `bytes` writes and the deletes. A run without a `checkout` write sent one `checkout-index --temp` with an empty batch and two index reads. With the `revertCheckpoint` seam set, `plans[batch[0]].pathBytes` threw, and the run ended `unknown` with no write. Fix: the loop runs while `start < writable.length`. A 008 plan has `write: null` (`revert.ts:460`, `:749`), so its `count` equals `writable.length`, and the 008 loop is unchanged. The M3 case checks that a `bytes`-only run sends no `checkout-index`.
- M2: the review-to-run stale changes (working file, index entry, HEAD, attribute) now run for actions 1 and 2 and for revert lines. Each gives `STALE_REVIEW` `revert-changed` with no index or working change. Action 2 binds no `merge` attribute (`targetFacts` with `merge` false), so its attribute change is `-diff`.
- M4: the 008 T083 lane test holds each `fileFacts` frame open until a macrotask, then asserts the exact peak: 4 frames at 200 files for the reconcile and the review target digest, 1 for the other reads. The cap of 8 needs more than 512 files; no such fixture is added.
- M1: root access is the WSL capability `distro-root` (`tests/wsl/wsl-host.ts`, `wsl.exe --user root` prints uid 0). The owner cases of `history-revert-wsl.test.ts`, `revert-wsl.test.ts`, and `revert-wsl-files.test.ts` declare it and report a real skip without it. A failed `chown` now fails the case.
- LOW fixes: the ident case asserts the `ident` refusal with unstaged edits; the 1 GiB reset compares `hash-object --no-filters` with the P blob; the stale-delete case checks `m.txt` and its outcome; the `installed-app` tautology test is deleted; `git-runner.test.ts` and `history-view.test.tsx` use `String.raw` for Windows paths.
- Recorded only, as LOW tasks T075 to T082: M5 memory drift bound, M6 the Windows `fileDelete` gate test, M7 SC-010 budgets without a perf test, M8 B5 at a "Loading…" label, the perf `afterEach` cleanup, the 16 ms unmatched keydown, the warm-up `OBSERVATION`, and the two test-copy merges.
- Not fixed, outside the scope: two more root-access "SKIP and pass" branches inside mixed cases (`revert-wsl.test.ts:317`, `revert-wsl-files.test.ts:381` and `:654`).
- Controls (each restored; SHA-256 of `revert.ts` equal to the fixed file before and after):
  - The tree-order-only fold: the 2 action 1 and action 2 rename `error` cases are red.
  - H1: `...writable` removed from `unwritten`: all 6 rename cases are red.
  - The loop bound `start < count`: the M3 case is red (the run ends `unknown`).
- Runs, each behind the test gate, ORIGIN lines on this worktree:
  - Before the fixes: `bun test ./tests/git/history-revert-races.test.ts` gave 24 pass, 3 fail (the 2 rename `error` cases and the M3 case). All M2 cases and the other new H1 cases were green.
  - After the fixes, the same file: 27 pass, 0 fail.
  - The 012 Git suites (`history-revert-facts`, `-files`, `-lines`, `-races`, `-refusal`, `-reset` with the 1 GiB case), `revert-files.test.ts`, and `git-runner.test.ts`: 161 pass, 0 fail.
  - The 008 revert suites of `tests/groups.json` (`revert-bytes`, `revert-facts`, `revert-frame`, `revert-lines`, `revert-refusal`, `revert-staged`, `revert-write-kinds`, `revert-races`, `revert-unstaged`): 189 pass, 0 fail. Every 008 whole-file run takes the changed loop with an unchanged bound.
  - `bun test ./tests/contracts/history-view.test.tsx`: 36 pass, 0 fail. `bun run test:contracts`: 7278 pass, 37 skip, 0 fail. `bun run typecheck`: exit 0.
  - WSL, alone on the host, `ARBARETO_WSL_DISTRO=Ubuntu-26.04`, Git 2.55.0: `history-revert-wsl`, `revert-wsl`, and `revert-wsl-files` give 42 pass, 0 fail, 0 skip. The owner cases ran with `distro-root`.
- Follow-up: the WSL capabilities `supplementary-group` (`id -G`) and `user-xattr` (the `SET_USER_TEST` setxattr exit code) replace the remaining "SKIP and pass" branches, and those cases also declare `distro-root`. The run of `revert-wsl` and `revert-wsl-files`, alone on Ubuntu-26.04, gave 32 pass, 0 fail, 0 skip. A flipped xattr assertion turned its case red.
- The T049 packaged evidence predates both fixes (tasks.md T049).

### T069, T082, and T083 runs (2026-11-29)

- T069 scope: `SLASH`, `requests`, and the names in the test files that a "feature 002" commit added (`history-stale.test.ts` `trust`, `history-view.test.ts` `join`). The `readTrust` call stays; only its binding goes.
- T069 premise: `bunx --bun tsc --noEmit --noUnusedLocals` flagged 85 names before this round, and 81 after it. The other names are in other features and stay open. The logs are in local scratch.
- T082 premise: the path-name list was in 7 files, not 8 (`multi-stage.test.ts` holds a second, different name). The copies differ in members and order. `fixture-root.ts` exports `WINDOWS_NAME`, `WINDOWS_PATH_NAMES`, and `windowsAbsoluteName`, and each case keeps its own subset and order.
- T082 `fixture()`: the `history-pick-lines` copy commits C on branch `side`. The shared `fixture()` takes this as its `branch` parameter.
- 2026-11-29, `bun run typecheck` and `bun run export:schemas --check`: exit 0.
- 2026-11-29, the 13 changed or dependent Git files: 244 pass, 6 skip, 0 fail in 1046 s. The skips are the H200K capability cases. Every ORIGIN line names this worktree.
- 2026-11-29, `bun run test:contracts`: 7278 pass, 37 skip, 0 fail in 728 s.
- 2026-11-29, control: `WINDOWS_NAME.backslash` set to the legal name `sub/b`. `history-revert-refusal.test.ts` gave 22 pass, 1 fail (the T071 case). After the restore from a scratch copy, the SHA-256 values are equal, and the file gave 23 pass, 0 fail.
- 2026-11-29, T083 WSL run on `Ubuntu-26.04`, Git 2.55.0, alone on the host: `revert-facts.test.ts` gave 24 pass, 2 skip, 0 fail in 181 s. The L5 own group, L5 foreign group, and L8 xattr cases ran and asserted their facts. The skips are `acl-tools` (no `/usr/bin/setfacl`) and `git-lfs`. The `acl-tools` case is unverified.

### T075 to T081 runs (2026-11-30)

- Build: 3a82d7a4 plus the T075 to T081 test changes (no product change). `bun run build:service`, then `bun run package` (installer built, not run). App-folder copy A under `%LOCALAPPDATA%`: `arbareto.exe` SHA-256 14b6fb516009f7c812583976ee65937b059e986edfaf8e17f073867a083c9b22, `arbareto-git.exe` SHA-256 0fd22d73ecf63ab608f48820a5cffaccad8859387a77b2ca32355b5d3d887092.
- Environment: `ARBARETO_APP_DIR` (copy A unless named), `ARBARETO_PROFILE_ROOT` and `ARBARETO_PERF_SAMPLES_DIR` in local scratch, `ARBARETO_WSL_DISTRO=Ubuntu-26.04`. `ARBARETO_LIVE_INPUT` unset. No OS input. Text size 100%. WebView2 158.
- Each test run started through the test gate and held the full-run lock. Each run printed `ORIGIN` with the copy and its SHA-256, and `ORIGIN` lines of the l9 worktree for the helpers.
- Installed 0.1.5 app: before and after every run, `arbareto.exe` kept SHA-256 cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106.
- T076: `history-revert-packaged.test.ts` gains the case "R on an added file deletes it through the shell fileDelete gate". Commit c2 adds `n.txt`. R on its row runs action 1, which deletes `n.txt` through `fileDelete` `permanent` under the `revert-files` marker. The case compares the index, the working files, and the absence of `n.txt` with `git revert --no-commit` on a copy.
- T076 green, copy A, `-t "added file deletes it"`: 1 pass, 0 fail. Run reply `succeeded`, counts `reverted` 1.
- T076 control (plan.md D13 mutation 8): the gate in `process_requests.rs` accepts only `Mutation::DeleteFiles`. Copy B of that build: `arbareto.exe` SHA-256 02165c7314e10f223911285e1e04a38afd81c1177639600af280bd41a67e6a85. The case is red: run reply `failed-with-effects`, the file `unstaged-only`. After the restore, `process_requests.rs` has its SHA-256 from before the control (8b1ce1de…).
- T078: B5 could stop at a "Loading…" label. `HistoryViewMount` passes null entries while the workspace completeness is not `complete` (for example `limited` `WORKTREE_CHANGING`). `specialParts` then shows "Loading…", and that label differs from the clean label. The check now waits for the exact label `Working directory, Working tree clean | Index, <n> staged` (`HistoryView.tsx` `specialParts`). After each run, `git diff --cached --name-only -z` gives n paths and `git diff --name-only -z` gives none.
- T078 control: the expected label names n + 1 staged files. The 1-file case is red: "a check did not hold within the limit".
- T079: the perf file has an `afterEach` that stops each owned app and waits for its exit. `session()` refuses to start while an `arbareto.exe` process record exists (one app instance).
- T079 proof: a failure injected into `session()` of the menu case, after the app start. The menu case is red; the log shows `STOPPED T046: 488` from `afterEach`; the next case starts and passes (1 pass, 1 fail).
- T079 control: the same injection without `afterEach`. The next case is red: "another-instance: arbareto.exe runs as PID 30688" (0 pass, 2 fail). `afterAll` stopped that PID at the end.
- T080: a key without an Event Timing entry no longer counts as 16 ms without proof. W3C Event Timing §3.9 "Dispatch pending Event Timing entries" handles the pending entries in order at each rendering update and queues only a duration of at least 16 ms. Each window ends with one F24 flush key. Its listener blocks the page for 50 ms, so its entry passes the threshold. The window waits up to 10 s for that entry. After it, a key without an entry took less than 16 ms. The line prints that key as `null` and counts it as its upper bound 16 ms. A missing flush entry fails the case. The Chromium source was not checked for this order.
- T080 control: the flush key without the 50 ms block. The lines case is red: "the Event Timing entry of the flush key did not happen within 10000 ms". The refusal case has no probe window and passed; at session start, the flush entry still arrived without the block.
- Limit (T080): an input below 16 ms has no real time in the Event Timing API. The same 16 ms fallback stays in `commit-menu-perf`, `inspection-perf`, `remote-delete-perf`, `revert-perf`, and `spelling-perf`. This round does not change them. T085 tracks the port.
- T081: each session logs the Event Timing duration of the first History filter key and of the Escape after it. Runs: first key 72 to 88 ms, Escape 48 to 80 ms. The line is an observation only, so no control applies.
- T077: new perf cases for the budgets that had no case. B1 and B2 from the row menu items of actions 1 and 3 (Shift+F10, Down, Enter). B1 and B2 to a refusal: S on the HEAD commit's own file. The review reply must be `failed`, `WORKBENCH_UNAVAILABLE`, `nothing-to-revert` (data-model §5 exact shortcut), and no confirmation opens. B5 after a revert of 2 selected lines in the History diff, with the FR-048 probe run. WSL B3 and B4: actions 1 and 3 on 100 merged files in the owned `Ubuntu-26.04` folder. This case has the FR-048 probe run.
- T077 sizes: B2 has numbers only for 1 file and for 1,000 files without merges. The new Windows cases use 1 file. The WSL case uses 100 merged files; B3 and B4 give a number for any count.
- Fast perf run, copy A, `-t "on 1 files|row menu items|own file refuses|2 selected lines"`: 4 pass, 0 fail, 136.5 s. Medians of 10 (ms):

| Case | B1 | B2 | B4 | B5 |
| --- | --- | --- | --- | --- |
| Action 1, 1 file | 6.6 | 359.4 (500) | 1,012.5 (2,028) | 1,175.7 (1,500) |
| Action 3, 1 file | 6.6 | 352.2 (500) | 1,005.1 (2,028) | 1,164.4 (1,500) |
| Action 1 menu item | 11.1 | 329.4 (500) | - | - |
| Action 3 menu item | 10.8 | 325.2 (500) | - | - |
| Action 3 refusal | 10.4 | 323.5 (500) | - | - |
| Revert 2 lines | 9.6 | 428.5 (500) | 1,073.1 (2,028) | 1,250.8 (1,500) |

- WSL run, copy A, `-t "on WSL"`: 1 pass, 0 fail, 1,909.7 s. Medians of 10 (ms): action 1 B1 8.9, B3 23,336.2 (66,000), B4 49,078.8 (100,000). Action 3 B1 9.0, B3 23,829.6 (66,000), B4 49,245.7 (100,000). SC-005: review p95 at most 24 ms and max at most 40 ms; run p95 at most 16 ms and max at most 40 ms.
- T077 controls, first round: B1 set to 5 ms and the T078 control ran in the same `-t` run (0 pass, 4 fail). Round 2 below repeats each control alone.
- T075: the limit case logs the `before5sMedian` of every run and asserts run 11 minus run 0 against a test bound, not a budget. Rule: the highest drift recorded before round 2 plus one B7 retained budget (32 MiB), rounded up to whole MiB. Recorded drifts before this round (R7 "T046 reruns after the harness fix" and "T049 packaged run"): action 3 306.5 and 267.0 MiB, action 1 274.0 and 300.4 MiB. Bound: 339 MiB. The bound waits for a user decision. It does not explain the undiagnosed rise of about 290 MiB over the first 4 to 5 runs (R7).
- The limit and B8 loops call the Git label check after `growth()`, so a `git diff` index refresh stays out of the retained window.

Round 2 (2026-11-30, after commit f3575f7f):

- Test edits before the run (analyze 2026-11-30 E1, task T084): the B8 loop records `r.busy` and asserts B1 for Shift+R and Shift+S. A new 1-file case measures B1 and B2 for Shift+R and Shift+S and closes each confirmation with Escape. B2 covers files up to 1 MiB, so the 1 GiB B8 file has no B2 check.
- Build: f3575f7f, `bun run build:service`, then `bun run package`. The build replaced the mutation 8 binary in `target`. App-folder copy C under `%LOCALAPPDATA%`: `arbareto.exe` SHA-256 19559c545dc230e4e41092112ca452c6653836cac466f352160d8ee6530d794d, `arbareto-git.exe` SHA-256 0fd22d73ecf63ab608f48820a5cffaccad8859387a77b2ca32355b5d3d887092. Copy A is deleted.
- One gate wait, then one full-run lock for all six runs below. No other test ran on the host. Each run printed `ORIGIN` with copy C. The installed 0.1.5 `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run.
- Full run, `bun test tests/windows/history-revert-perf.test.ts` (no filter): 11 pass, 1 fail, 17,269 s. The fail is the action 3 limit case on the T075 drift only (354.4 MiB, bound 339 MiB). Every other check of that case held.
- Medians of 10 (ms): 1 file B1 7.3 and 6.7, B2 355.3 and 341.6 (500), B4 977.0 and 985.1 (2,028), B5 1,139.8 and 1,145.5 (1,500). 100 files B4 2,424.3 and 2,397.3 (4,800). 100 merged files B3 4,887.4 and 4,933.0 (8,500), B4 6,584.5 and 6,572.8 (13,300). 1,000 files B2 1,367.5 and 1,352.1 (3,000), B4 16,772.8 and 16,544.5 (30,000). 10,000 files B4 229,357.1 and 234,074.1 (282,000). The first value is action 1, the second action 3.
- Medians of 10 (ms), T077 and T084 cases: menu items B1 11.8 and 11.5, B2 329.1 and 322.5. Refusal B1 10.3, B2 317.8. Shift+R and Shift+S on 1 file B1 10.7 and 10.6, B2 330.2 and 322.6 (500). Lines B1 10.0, B2 414.7, B4 1,064.9, B5 1,220.5 (1,500). WSL 100 merged files B1 9.0 and 9.3, B3 22,968.4 and 23,012.8 (66,000), B4 48,659.4 and 48,490.9 (100,000).
- B6: action 1 stop median 20.9 ms (1,000), outcome max 315.3 ms (5,000). Action 3 stop median 18.3 ms, outcome max 41.0 ms.
- B7: growth from the median per run, action 1 79.9 to 171.4 MiB, action 3 69.4 to 181.3 MiB (run 0 budget 400, later runs 320). Retained from the median at most 11.7 MiB (budget 32). Every run is within its B7 bound.
- B8: action 2 median 14,236.2 ms, action 4 13,935.2 ms (30,000). Service growth at most 32.3 and 37.7 MiB (64). B1 on the 1 GiB file 7.3 and 7.6 ms (100).
- SC-005: 30 probe windows, p95 at most 40 ms and max at most 40 ms (targets 100 and 500). History filter warm-up: first key 80 to 96 ms, Escape 64 to 80 ms.
- T075 drift (`before5sMedian` run 11 minus run 0): action 1 217.9 MiB (baselines 1,380.0 to 1,597.9 MiB). Action 3 354.4 MiB (baselines 1,433.0 to 1,787.4 MiB); run 11 alone rose 117.1 MiB over run 10. Action 3 misses the 339 MiB test bound. The cause is not diagnosed. T075 stays open: the bound and this miss wait for a user decision.
- T075 control: no `freshNetwork` before each marks cycle (limit run loop) and RUNS 2. Action 3 limit case red: "action 3 (S) limit: T075 drift 431.6 MiB" after 3 cycles (baselines 1,328.1, 1,514.2, 1,635.0, 1,759.8 MiB).
- T077 WSL control: `b3MergeWsl` 2 s + 64 ms per merged file and RUNS 1. The WSL case is red: "action 1 (R) on WSL, 100 merged files: B3 23811.5 ms" and the same for action 3 (the B4 lines follow, because B4 includes B3).
- T078 control alone: the 1-file case of `SIZES` waits for `stagedLabel(size.n + 1)`. Red: "a timed step is not valid: … a check did not hold within the limit".
- T077 control alone: `B1_BUSY_MS` 5. Red: "action 1 (R) menu: B1 12.3 ms", "action 3 (S) menu: B1 11.2 ms", "refusal: B1 10.1 ms", "lines: B1 9.7 ms" (0 pass, 3 fail).
- T084 control: `B1_BUSY_MS` 5. Red: the 1-file case "action 2 (Shift+R): B1 11.8 ms", "action 4 (Shift+S): B1 10.3 ms"; the B8 case "action 2 (Shift+R): B1 7.7 ms", "action 4 (Shift+S): B1 7.8 ms" (0 pass, 2 fail).
- After each control the perf file had its SHA-256 from before the control (6589db0e…).
- F1 (analyze 2026-11-30): the exact-label wait of T078 and the flush key of T080 ran green in every case of the full run: 1, 100, 100 merged, and 1,000 files, the limit cases of both actions, B8, and the T077 and T084 cases. The red action 3 limit case passed every label wait and every flush wait; only the T075 assertion failed.

### T085 runs (2026-11-30 to 2026-12-01)

R6 check (source read, no page probe):

- Source: Chromium `third_party/blink/renderer/core/timing/`, branch 8127 (M158, 158.0.8127.107; chromiumdash milestone 158) and main (160.0.8195.0). Both have the same chain. The host WebView2 runtime is 158.0.4370.45.
- `WindowPerformance::EventTimingProcessingStart` appends each entry to `event_timing_entries_` at processing start, so the queue holds the dispatch order. Each entry gets the current `frame_index`, which only grows.
- `WindowPerformance::TryFlushEventTimingQueue` reports from the front of the queue only. It takes the entries of the first frame index, stops if one of them is not ready, and erases them after the report.
- `WindowPerformance::FlushEventTiming` rounds each duration to 8 ms. `ReportEventTimingToPerformanceTimeline` then calls `Performance::NotifyObserversOfEntry` for each entry.
- `PerformanceObserver::CanObserve` passes an `event` entry only when its duration is at least `max(16, durationThreshold)`. `EnqueuePerformanceEntry` appends it, and `Deliver` hands over the whole queue.
- `EventTimingProcessingStart` sets the creation time from `event.PlatformTimeStamp()`. Both branches state that this time must match `event.timeStamp` exactly, so the `e.start === timeStamp` match is exact.
- Result: when the flush key entry arrives, every earlier key entry is already reported. A key without an entry has a rounded duration below 16 ms, so its real duration is below 12 ms. The 16 ms upper bound holds.
- Limit: Edge does not publish its changes to the Chromium fork, so this check does not cover them.

Port:

- New helper `tests/windows/event-timing.ts`, taken from the T080 code of `history-revert-perf.test.ts`. It holds the page statements (keydown observer and F24 flush listener), the CDP F24 press, and the 10 s flush wait. A missing flush entry fails the case.
- The flush listener runs first and stops the F24 event, so no key log, `arm` step, or product listener sees it.
- Before the flush press, the helper waits two animation frames and 50 ms. So no probe key shares the F24 frame and its presentation time.
- Each SC-005 line prints the `null` count and a `late` count: keys whose entry arrived only after that wait. A late key is one whose number moved, because the old code counted it as 16 ms.
- Users: `commit-menu-perf`, `inspection-perf`, `remote-delete-perf`, `revert-perf`, `spelling-perf`, and `history-revert-perf`. Each prints an `ORIGIN` line for the helper.
- `inspection-perf` and `remote-delete-perf` now read `ARBARETO_APP_DIR` (`findInstalledApp(readAppFolder)`, the b0a89a11 change of `commit-menu-perf`). `spelling-perf` gets its app from `spelling-app.ts`, which still reads only the uninstall entry. Note: T086 changed this; with `ARBARETO_APP_DIR` set, `spelling-app.ts` now resolves the app-folder copy.

Build and environment:

- Build: 6d6925e9 plus the T085 test edits (no product change). `bun run build:service`, then `bun run package`. App-folder copy D under `%LOCALAPPDATA%`: `arbareto.exe` SHA-256 8ae8d96865a36620384d788fbaddf8d1e1a965e7116d7aaa85707ff490ea6669, `arbareto-git.exe` SHA-256 0fd22d73ecf63ab608f48820a5cffaccad8859387a77b2ca32355b5d3d887092.
- `ARBARETO_APP_DIR` copy D, `ARBARETO_PROFILE_ROOT` and `ARBARETO_PERF_SAMPLES_DIR` in local scratch, `ARBARETO_WSL_DISTRO=Ubuntu-26.04`, `ARBARETO_PERF_CACHE` and `ARBARETO_DICTIONARY_CACHE` the persistent caches. `ARBARETO_LIVE_INPUT` unset. No OS input. The text size was not read. One gate wait and one full-run lock for all runs up to the `revert-perf` rerun; the `commit-menu-perf` M-R rerun had its own gate wait and lock.
- During the full `commit-menu-perf` run, a `tsc --noEmit` and a recursive listing of the profile folders ran on the host. By the SC-011 line count, both ran before the M-R case.
- Installed 0.1.5 app: `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run.

Runs:

| Command | App | Result | Minutes |
| --- | --- | --- | --- |
| `history-revert-perf`, `-t "on 1 files\|row menu items\|own file refuses\|Shift\+R and Shift\+S on 1 file\|2 selected lines"` | copy D | 5 pass, 0 fail | 2.6 |
| `inspection-perf` (full) | installed cb12f5bb | 9 pass, 1 skip, 1 fail | 14.6 |
| `spelling-perf` (full) | installed cb12f5bb | 87 pass, 1 skip, 2 fail | 115.5 |
| `remote-delete-perf` (full) | installed cb12f5bb | 7 pass, 0 fail | 14.4 |
| `commit-menu-perf` (full) | copy D | 7 pass, 1 fail | 58.1 |
| `revert-perf` (full) | copy D | 5 pass, 1 fail | 128.0 |
| `inspection-perf` (full), after the `ARBARETO_APP_DIR` fix | copy D | 9 pass, 1 skip, 1 fail | 13.3 |
| `remote-delete-perf` (full), after the `ARBARETO_APP_DIR` fix | copy D | 7 pass, 0 fail | 14.0 |
| `revert-perf`, `-t "on the 1 MiB file with a 2,000-line diff"` | copy D | 1 pass, 0 fail | 2.6 |
| `commit-menu-perf`, `-t "SC-010d, SC-011 on M-R"` (also matches the WSL M-R record case) | copy D | 0 pass, 2 fail | 28.6 |

- Fault: `inspection-perf`, `spelling-perf`, and `remote-delete-perf` ignored `ARBARETO_APP_DIR` and started the installed app (8, 265, and 7 starts). Each session used its own `appEnv` profile root. The installed folder and the default profile folders got no write in the run window. These three runs do not count for T085. Before the copy reruns, a run with a filter that matches no case printed `ORIGIN` with copy D for both fixed files and started no app. Each copy rerun also had a guard that stops the run when the first app `ORIGIN` line does not name copy D.
- Copy D rerun of `inspection-perf`: the same Q32 window is red: 19 inputs, 5 null, 0 late, p95 200 ms, max 200 ms (first input 200 ms). Every other case held.
- Copy D rerun of `remote-delete-perf`: green. SC-009a p95 14.1 ms (100). SC-009b medians 242.0 and 288.8 ms (500). SC-009c 670.3 ms (1,500), SC-009d 836.9 ms (2,000). SC-009e windows p95 at most 56 ms, max at most 96 ms, `late` 0 in 48 windows.
- `history-revert-perf` fast cases: SC-005 windows p95 at most 24 ms, max at most 24 ms. First History filter key 72 to 88 ms, Escape 64 to 80 ms. `late` 0 in every window.
- `inspection-perf` (installed app) red: Q32 SC-009 "the name-case preview": 19 inputs, 11 null, 0 late, p95 176 ms (target 100), max 176 ms. The 176 ms is the first input and has a real entry. The f017 run of the same binary had 160 ms in this window (005 research.md "T108 and T124 in f017", 001 research.md "WebView2 158 input delay (T425)"). The "open of 100,000 untracked rows" window did not run, because this window failed first.
- `spelling-perf` (installed app, not rerun on copy D) red: Q27 FR-028 "a 64 KiB round": 1 input, 128 ms (target p95 100 ms). "A Ukrainian load": 8 inputs, 5 null, 0 late, p95 312 ms, max 312 ms. f017 had 224 ms and 280 ms in the same windows (006 research.md "v0.1.5 full run f017"). The suggestion-list window did not run, because the round window failed first.
- `remote-delete-perf` (installed app): every SC-009e window held, p95 at most 56 ms, max at most 104 ms. `late` 0 in 48 windows.
- `commit-menu-perf` red: "SC-010d, SC-011 on M-R". Medians (budget 2,000 ms): Cherry-pick 2,794.9 ms (every-run max 12,423.3 ms), Revert 4,937.8 ms (warm-up 43,787.3 ms, 63.9 CPU s), Abort 2,026.8 ms, Continue 3,317.0 ms. Hard 3,802.3 ms (4,000) and the detached checkout 2,017.8 ms (4,000) held. SC-011 Cherry-pick run 9: p95 504 ms, max 728 ms; Revert run 1: p95 184 ms. Every other case held, among them SC-010a p95 21.9 ms (100), SC-010b medians 21.6 to 251.3 ms (300), SC-010c 726.8 ms (1,000), and the M SC-010d medians 581.9 to 659.9 ms. The A/B below and "T087 root cause and fix" exclude the port and give the cause for the M-R medians. Nearly every M-R input has an entry (at most 1 null per window), so the 16 ms bound plays no part. `late` 0 in 202 windows.
- `revert-perf` red: "SC-007, SC-011: on the 1 MiB file with a 2,000-line diff". After the probed lines run, the test wrote the HEAD bytes of `rv/a/big.txt`, and the row did not leave within 60 s, also after F5 ("the clean text file did not happen within 60000 ms"). The read replies succeeded, and the status line showed "The file changed outside Arbareto. The view shows the new version." The cause is not diagnosed. It is not the T049 SC-011 miss: every SC-011 window of the case held (p95 at most 80 ms). The case alone on copy D passed: 1 pass, SC-011 p95 at most 96 ms, `late` 0 in 8 windows.
- `revert-perf` held cases, medians of 10: Revert file of 100 files 2,936.3 ms (4,800); all unstaged of 1,000 files confirmation 543.1 ms (3,000), run 16,422.6 ms (30,000); 10,000 files 218,243.5 ms (330,000); Cancel text 144.9 to 175.7 ms, outcome max 1,631.6 ms (5,000); 1 GiB binary 11,614.8 ms (30,000); WSL 1,000 files 237,222.0 ms (322,000). Limit growth: run 0 peak 300.1 MiB (400), retained 61.4 MiB (164); later runs peak at most 154.2 MiB (320). SC-011: every window held, p95 at most 96 ms, max at most 200 ms. `late` 0 in 18 windows.
- `commit-menu-perf` M-R rerun alone: red again, so the miss repeats. Medians: Hard 3,389.1 ms (4,000), Cherry-pick 1,526.5 ms (2,000), Revert 7,318.7 ms (max 56,460.8 ms), Abort 8,741.2 ms (max 52,930.6 ms). The Continue step then missed the 60 s step limit ("a check did not hold within the limit"). SC-011 Revert run 10 and Continue run 4: p95 920 ms, max 1,480 ms; Abort run 1: p95 976 ms. The WSL M-R record case also missed the 60 s step limit at a Revert step. `late` 0 in 77 windows.
- `revert-perf` 1 MiB case: the refresh wait failed in the step right after the new flush press, in 1 of 2 runs. No A/B run excludes the port for that wait.
- Numbers that moved: `late` was 0 in every window of every run, on both apps. No SC-005 number moved because the unproven 16 ms fallback is gone; 16 ms stays as the proven upper bound.
- 6d6925e9 changes only a comment of the perf file (`history-revert-perf.test.ts` SHA-256 6589db0e… → 1ba94c98…).

A/B (2026-12-01), `commit-menu-perf` "SC-010d, SC-011 on M-R":

- Copy R: the RC build of 2157e842, copied read-only from the l5 build output. `arbareto.exe` SHA-256 b6d18b46…, `arbareto-git.exe` SHA-256 d7948511….
- Copy D: 6d6925e9. `arbareto.exe` SHA-256 8ae8d968…, `arbareto-git.exe` SHA-256 0fd22d73….
- Both copies ran on WebView2 158.0.4370.45 with harness be277bd5, on the same host with the same fixtures. Order: R, D, R.
- Medians in ms (budget 2,000; Hard 4,000):

| Run | Result | Hard | Cherry-pick | Revert | Abort | Continue |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | pass | 3,365 | 784 | 705 | 483 | 850 |
| D | fail | 3,370 | 1,349 | 2,066 | 1,360 | 2,628 |
| R3 | pass | 3,407 | 766 | 679 | 474 | 843 |

- Gap from the `run_workbench` or `sync` reply end to the `open_history` send: R 32 to 99 ms median per action. D: Cherry-pick 662 ms, Revert 1,423 ms, Abort 900 ms, Continue 1,664 ms (max 3,370 ms). Hard: about 24 to 53 ms on both copies.
- Result: the M-R miss comes from the product code between 2157e842 and 6d6925e9, not from WebView2 .45 or the host. The page and the service sidecar differ between R and D, so they count as one variable.
- Root cause and fix: R7 "T087 root cause and fix".

T085 stays open:

- `spelling-perf` has no copy D run yet; T086 fixed the app resolution. Superseded: the m4 run ran `spelling-perf` (R7 "T085 runs on copy m4 (2026-12-04)").
- Red on real budgets, with no budget change: `inspection-perf` Q32 SC-009, `spelling-perf` Q27 FR-028 (both on WebView2 158, as in f017), `commit-menu-perf` SC-010d and SC-011 on M-R (repeated alone; fixed by T087, green on the fix copy and on fix2, R7 "T087 root cause and fix" and "T088"), and the `revert-perf` 1 MiB case (one refresh wait in the full run; the case alone passed).
- After T087, copy D no longer represents the product. The open T085 runs use a copy with the T087 fix.
- Not run: the `inspection-perf` "open of 100,000 untracked rows" window and the `spelling-perf` suggestion-list window, because an earlier window of the same case failed. `history-revert-perf` ran only its 5 fast cases after the helper change.

Control (shared helper):

- Mutation: the flush listener without the 50 ms block. `revert-perf`, `-t "Revert file of 100 files"`, copy D: 0 pass, 1 fail, "the Event Timing entry of the flush key did not happen within 10000 ms" (`closeWindow`, `revert-perf.test.ts:255`).
- After the restore, `event-timing.ts` had its SHA-256 from before the control (a54e432a…).

### T087 root cause and fix (2026-12-01)

Evidence (packaged app-folder copies, WebView2 158.0.4370.45, logs in local scratch):

- Split copy: fb64f812 with only `revert={historyRevert}` removed from the History `CommitChanges` call (`Workbench.tsx`). It passed `commit-menu-perf -t "SC-010d, SC-011 on M-R"` 2 of 2. Copy D failed between these two runs.
- Medians, split against D: Cherry-pick 711 to 726 against 1,260 ms; Revert 721 against 1,842 ms; Abort 477 to 496 against 1,798 ms; Continue 836 to 865 against 2,737 ms. Hard was 3.3 s on all copies.
- Gap from the reply end to the `open_history` send: split 23 to 101 ms, D 603 to 1,614 ms. Hard: 20 to 29 ms on all copies.
- The probe input flood is necessary. Without probe input, D is as fast as the split copy.
- Variants: a memo of the whole prop chain did not help, so identity churn is not the cause. `lineActions={undefined}` recovers. Only the per-hunk `hunkAction` annotation row of `@pierre/diffs` matters. Line selection, the selected-hunk mark, `patchRows`, the sticky rule (`position: static` through `unsafeCSS`), and the menu button do not matter.
- Layout pass (untraced `Performance.getMetrics`, 200 History filter keys at 10 ms, mean per pass): on M-R, D 1.51 ms and split 1.06 ms. With `contain: strict` on the diff scroller (the Pierre `Virtualizer` outer div of `PatchView.tsx`), both fall to about 0.63 ms.
- Scaling without containment: the pass grows with the diff size on every build, the RC build too. The split copy gives 2.4 to 2.9 ms on a 10-hunk, a 50-hunk, and a 2,000-line diff. The 012 annotation row adds only 0.04 to 0.45 ms. With containment, every case gives 0.42 to 0.46 ms.
- Commit view: 0.11 ms per pass with and without containment. This shows no Commit view gain, only no breakage.
- Variant V11 (the fix below), 3 rotated Revert-only probe rounds, gap medians: D 1,092 ms, split 59 ms, V11 19 ms. V11 typing p95 40 ms.
- V11 geometry, menu placement, and tooltip placement were equal to D in History and in the Commit view.
- V11: `history-revert-packaged -t "FR-022a, plan.md D10 and D12"` and `revert-packaged -t "SC-006, US1 by keyboard|T424 held index"` passed.
- Not traced: why a History filter key lays out the diff at all.

Root cause:

- Without `contain: strict` on the History diff scroller, the layout pass of a History filter key grows with the diff. With it, the pass stays at 0.42 to 0.63 ms. Which part of `strict` (size, layout, or paint) matters was not measured. Why a filter key lays out the diff is not traced.
- fecbe41d added the `hunkAction` annotation row to the History diff (`git log -S`). On M-R this row raises the pass enough to miss SC-010d and SC-011 under the probe input.
- Cleared: 901325be, a595f619, c75c4c21, and 95972b2a. The split copy keeps all four and passes.

Fix: `PatchView.tsx` gives the `Virtualizer` outer div `style={{ contain: "strict" }}`. The parent layout sets the size of this div.

Result (2026-12-01): the fix recovers M-R. The removed fix (copy D) is red. The constrained profile result below kept T087 open until T089. T087 control: copy D (containment removed). T088 control: the packaged case, red on the 933a6ad4 copy.

- Guard: `tests/contracts/static-frame.test.ts` "the diff scroller has strict containment" reads the `Virtualizer` line of `PatchView.tsx`. No DOM test renders Pierre, because Pierre needs the Vite build. The packaged CDP read below checks the computed value.
- Guard control: without the style, the case is red (7 pass, 1 fail). After the restore, `PatchView.tsx` had its SHA-256 from before the control (4edf41dc…).
- Fix copy: built from l9 at fb64f812 plus the fix, under `%LOCALAPPDATA%`. `arbareto.exe` SHA-256 b7deac2d…, `arbareto-git.exe` SHA-256 0fd22d73… (equal to copy D).
- Copy D as the control: `git diff 6d6925e9 fb64f812` changes only `specs/` and `tests/windows/`. So copy D is the fix copy without the fix.
- Computed `contain` on the diff scroller through CDP: fix `strict` in History and in the Commit view; copy D `none` in both.
- Environment: WebView2 158.0.4370.45, one gate wait and one full-run lock for the build and all runs. `ARBARETO_LIVE_INPUT` unset, no OS input, scratch profile. A dry run with a filter that matched no case printed `ORIGIN` with the expected copy before each copy's runs. Each run had the guard on the first app `ORIGIN` line.
- Installed 0.1.5 app: `arbareto.exe` kept SHA-256 cb12f5bb… before and after.

`commit-menu-perf -t "SC-010d, SC-011 on M-R"`, order fix, D, fix. The filter also matches the WSL M-R record case, which has no budget.

| Run | Result | Hard | Cherry-pick | Revert | Abort | Continue | Detached checkout | Minutes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fix 1 | 2 pass, 0 fail | 3,358 | 742 | 675 | 435 | 784 | 2,046 | 28.7 |
| D | 1 pass, 1 fail | 3,399 | 1,296 | 1,903 | 1,665 | 2,452 | 1,973 | 39.7 |
| fix 2 | 2 pass, 0 fail | 3,371 | 728 | 651 | 445 | 783 | 2,053 | 28.5 |
| R (A/B R1) | pass | 3,365 | 784 | 705 | 483 | 850 | 2,034 | 28.8 |

- Medians in ms. Budgets: Hard and the detached checkout 4,000; the other actions 2,000.
- Smallest margin on the fix: Hard 629 ms; the 2,000 ms actions keep at least 1,215 ms. The fix is at or below copy R on every 2,000 ms action.
- D failed on the M-R case: Continue 2,452 ms (2,000). Revert 1,903 ms kept only 97 ms.
- Gap medians from the reply end to the `open_history` send, Cherry-pick, Revert, Abort, Continue: fix 1 17.5, 24.3, 23.7, 23.7 ms; fix 2 12.9, 20.2, 23.0, 22.5 ms; D 627.9, 1,346.9, 1,120.5, 1,501.2 ms; R 76.4, 46.4, 54.5, 64.6 ms.
- SC-011 (p95 100 ms, max 500 ms per window): fix p95 at most 48 ms, max at most 112 ms. D p95 at most 88 ms, max at most 144 ms. R p95 at most 64 ms.

Rendering checks on the fix copy, through CDP page input only, with copy D run the same way:

- History M-R: scroller 460x226 at 820,542, equal to its parent and to copy D.
- Dock splitter drag of 200 px up on a 2,000-line diff: the scroller grew from 226 to 426 px with its pane, and back.
- Changed-files splitter drag: the scroller width followed the pane (460, 508, 388 px).
- Re-windowing: at scroll offsets 40,000 and 60,000, the rendered rows covered the whole viewport at both heights. Visible rows went from 12 to 22 with the taller pane. The line numbers at offset 60,000 were 999 to 1,020.
- Wide lines: scroll width 4,412 px for a client width of 373 px. `scrollLeft` 300 applied, and the first line number stayed at the scroller's left edge.
- Commit view: scroller 992x500 at 288,92.
- Every value above is equal on copy D. These checks ran in the wide profile at the default window size.
- The rendered row count did not change with the pane height (100 rows at the top of the long diff). The pass criterion is viewport coverage at deep scroll offsets, not a changed row range.
- Narrow profile: read on fix2 under T088 (the scroller equals its parent, and line 2,000 is reachable). Not checked here: forced colours, the Light theme, and WSL. `CommitChanges.tsx` renders its `PatchView` without hunk actions only when `revert` is undefined. Workbench passes `historyRevert`, which is undefined only without an open repository; then no diff shows.

Constrained profile (CDP `Emulation.setDeviceMetricsOverride` 900x760, History "Changes" tab, fix and copy D):

- The History Dock section is `flex: 0 0 auto` with no height in this profile (`Workbench.tsx` constrained branch). So the History diff scroller takes its height from content. This is the case the caller audit had to exclude, and it was found only after the runs.
- Fix: the scroller is 165 px high on M-R, 35 px on the 2,000-line diff, and 43 px on the wide-line diff. It scrolls, and the rows cover its viewport.
- Copy D: the scroller takes its full content height, 1,214 px on M-R and 80,034 px on the 2,000-line diff (4,000 line numbers rendered), past the 760 px window. The root does not scroll, so rows below the window are out of reach. Copy D then missed a later History step ("the HEAD row … did not happen within 60000 ms").
- Commit view in this profile: 900x350 on both copies.
- Result: the fix changes the constrained History diff from an unbounded height to a small, scrolling one. Neither is a designed size. This decision kept T087 open until T089.

Functional packaged files on the fix copy (all cases, `ORIGIN` names the fix copy, SHA-256 b7deac2d…):

- `history-revert-packaged.test.ts`: 13 pass, 2 skip, 0 fail. The skips are the 150% and 225% text size cases.
- `revert-packaged.test.ts`: 8 pass, 4 skip, 0 fail. The skips are the 150% and 225% text size cases and the full-volume and read-only-volume cases (missing host capabilities).

Checks: `bun run typecheck` exit 0. `bun run test:contracts`: 7,279 pass, 37 skip, 0 fail.

The T087 copy R control is a fresh run of 2026-12-01 on copy R: see R7 "T088", `commit-menu-perf` table.

### T088: constrained History Dock height while the Changes tab is open (2026-12-01)

Facts:

- `chooseProfile` (`profiles.ts`) selects the constrained profile below 960 DIPs width, for an unmeasured header, or below `layoutFloor(...)`.
- In that profile, the History Dock was `flex: 0 0 auto` with `minHeight: reducedPaneMin`. The History section took the rest. So the Dock took its content height.
- RC (copy R): with the "Changes" tab open, the Dock grew to the full diff height, the History list got 0 px, and lower diff rows were out of reach. On 933a6ad4 (T087 `contain: strict`) the diff was bounded but had no designed size: the scroller was (file list height − 32) / 2, 165 px on M-R and 35 px on the 2,000-line diff. The History list then varied by commit: 155 and 415 px.
- `historyFit` (`profiles.ts`) computes the 220 DIP list minimum. Its result went into the pane props (`historyListMin`), but nothing read it.
- Plan text: 001 plan.md "Constrained sizes" row: each pane keeps its minimum and scrolls inside its own bounds; the work area never grows to the full diff height. 001 plan.md: the History list takes the rest, at least 220 DIPs, then shrinks to one row. 005 plan.md D3 gave the Changes tab no height.

Decision (main session default; the user can veto it): only while the constrained Dock shows the History "Changes" tab, the History section gets `flex: 0 0 auto` and the height `paneHeading + historyFit(...).listMin`. The Dock gets `flex: 1 1 0` and keeps `minHeight: reducedPaneMin`. Every other constrained state keeps the old styles: the Commit tab, blame, and the docked integrate and add-worktree panels. T089 later changed the Commit tab (see "T089"). The wide and narrow profiles, the Commit view, and the file list `max-h-[50%]` cap do not change. 005 plan.md D3 "Layout" records the rule.

Side effect, open to user veto: the details tab now survives a remount (see below). Shape: `Workbench.tsx` holds the tab in `detailsTab` and passes `tab` and `onTab` to `ViewCommitDetails`, as it already does for `width` and `onWidth`. The `Tabs` root is controlled. Effect: the open tab now stays across a remount of the tabs (a blame round trip, a non-commit row, a profile switch). Before, the tabs reset to "Commit". No contract test pinned that reset. The unused `historyListMin` pane prop stays as it was.

Tests:

- `tests/contracts/workbench-mount.test.tsx` "T088": at 960x640 (constrained), Commit tab, then Changes tab, then Commit tab. It checks the inline `flex`, `height`, and `minHeight` values of both sections. Control: with the old Dock style restored, the case is red (0 pass, 1 fail). After the restore, `Workbench.tsx` had its SHA-256 from before the control (9ac41df5…).
- `tests/windows/inspection-packaged.test.ts` "012 T088": this file holds the 005 History packaged cases (the constrained tab manual line, T105 diff scrolling). The case builds M-R with `ensureMr` and `copyMr` (`commit-menu-fixture.ts`) and adds a 2,000-line commit. The expected History height comes from `metrics` and `historyFit` of `src/frontend/layout/profiles.ts` with the page density and text scale.

Copies and environment: fix2 is built from l9 at 933a6ad4 plus the T088 change. `arbareto.exe` SHA-256 c61634b6…, `arbareto-git.exe` SHA-256 0fd22d73… (unchanged). One gate wait and one full-run lock for the build and all runs. A dry run with a filter that matched no case printed `ORIGIN` with the expected copy before each copy's runs; each run had the guard on the first app `ORIGIN` line. `ARBARETO_LIVE_INPUT` unset, no OS input, scratch profile, no WSL. Installed 0.1.5 app: `arbareto.exe` kept SHA-256 cb12f5bb… before and after. Logs in local scratch.

Packaged case (CDP `Emulation.setDeviceMetricsOverride` 900x760, compact, text scale 1, expected History height 32 + 220 = 252 px):

- Control "layout fix removed, containment kept" (fix copy, 933a6ad4): red. M-R: History 154.8 px, Dock 459.6 px, scroller 165.4 px, `contain: strict`. The case stops at the first commit.
- fix2: green (1 pass). M-R: History 252 px, Dock 362.4 px, scroller 116.8 px, end reached. 2,000 lines: History 252 px, scroller 162.8 px, line 2,000 visible after a scroll to the end. Dock bottom 728 px (status bar below), document 760/760 on both.
- fix2 Commit tab: History `1 1 0px` 328.1 px plus Dock `0 0 auto` 286.3 px equal the column (614.4 px).
- Short windows on fix2 (in the case): 720x480 (src-tauri `min_inner_size`, `NATIVE_MINIMUM`): History 252 px, Dock 82.4 px, document 480/480. 900x799 (one DIP below `layoutFloor("narrow", 1, compact, 1)` = 800): History 252 px, Dock 401.6 px, scroller 202 px, document 799/799. 900 DIPs wide is constrained at any height, so this size tests no profile edge; the T089 round moved it to 960x799 (see "T089"). At both sizes `historyFit` keeps 220, because compact at 100% text leaves room. No supported compact size at 100% text reaches the shrink.

Recorded CDP reads on fix2 (scratch case, not tracked):

- Shrink below the supported minimum: 720x400 History 198 px (32 + 166, `historyFit`), Dock 58 px; 720x340 History 138 px (32 + 106), Dock 58 px. Document equal to the window in both.
- 720x480 with References expanded: the references section 58 px, History 252 px, Dock 58 px, Dock bottom 449 px against the column bottom 448 px (1 px under the status bar). `historyFit` budgets the collapsed references row only.
- Narrow profile (1000x900, 004 plan.md narrow profile): the scroller equals its parent (180x226 px), and line 2,000 is visible after a scroll to the end.
- Constrained wide-line diff (900x760): scroll width 5,770 px for a client width of 885 px; `scrollLeft` reached 4,884.8 px (the end). The scroller stays inside the Dock.
- Constrained Commit tab with a 200-line commit message: red. The Dock is 4,167 px high, the History list 0 px, and the body bottom is 4,280 px in a 760 px window. The body has `overflow: auto`, but its scroll height equals its client height, so it does not scroll. The Commit tab keeps the old Dock style by the decision, so the same result holds on 933a6ad4 and RC. This needs a user decision.
- At 720x480 the Changes tab diff scroller is 0 px high: the Dock holds the tab row and the file list only.
- Computed `contain` is `strict` on the scroller in History and in the Commit view.

`commit-menu-perf -t "SC-010d, SC-011 on M-R"` (fix2, then copy R as a fresh control). Medians in ms; budgets Hard and the detached checkout 4,000, the others 2,000. Without `ARBARETO_WSL_DISTRO`, the WSL record case skips.

| Run | Result | Hard | Cherry-pick | Revert | Abort | Continue | Detached checkout | Minutes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fix2 | 1 pass, 1 skip (WSL record case, no distro set) | 3,394 | 730 | 660 | 457 | 787 | 2,020 | 7.8 |
| R (fresh) | 1 pass, 1 skip (WSL record case, no distro set) | 3,459 | 787 | 717 | 483 | 822 | 2,034 | 7.9 |

- Gap medians from the reply end to the `open_history` send, Hard, Cherry-pick, Revert, Abort, Continue: fix2 20.3, 17.8, 18.2, 24.8, 22.3 ms; R 38.3, 66.5, 63.9, 58.8, 47.6 ms.
- SC-011 (p95 100 ms, max 500 ms per window): fix2 p95 at most 56 ms, max at most 88 ms; R p95 at most 56 ms, max at most 88 ms.

Whole files and constrained cases on fix2:

- `history-revert-packaged.test.ts`: 13 pass, 2 skip, 0 fail. `revert-packaged.test.ts`: 8 pass, 4 skip, 0 fail. The skips are the same as on the fix copy.
- A grep of `tests/windows` for the constrained profile or the History Dock found: `inspection-packaged` "012 T088" (above), `submodule-tree-packaged` "T164 (1)" (constrained 960x640 sidebar), and `workbench-packaged` "004 plan Top bar row" (the 900 CSS px header control). Both ran: 1 pass each. `spelling-packaged` uses the constrained branch only at 225% text; it did not run.

Checks: `bun run typecheck` exit 0. `bun run test:contracts`: 7,280 pass, 37 skip, 0 fail. The packaged cases ran from the l9 tree with the comment-only edits made after the runs.

Not checked: comfortable density, 150% and 225% text, forced colours, the Light theme, and WSL.

Result of this round: the Changes tab layout passed every check. The constrained Commit tab read was red; T089 fixes it.

### T089: constrained Commit tab height, and the T087 gate read (2026-12-01)

Gate read (decides the T087 tick). The History Dock mounts a `PatchView` only through `CommitChanges` in the details branch of `Workbench.tsx` (`panel === "details" && kept !== null && pushPanel === null`, blame closed). Per condition of the T088 gate:

- `docked` (integrate or add-worktree panel): `DockRegion` (`docked-panel.tsx`) renders the panel and wraps the details in a `hidden` element. Tailwind 4 preflight gives `[hidden]` `display: none !important`, so no diff shows.
- `blameOpen`: the Dock shows `ViewCommitDetails` without `changes`, so no `PatchView` mounts.
- `pushPanel !== null`, `kept === null`, or another panel (`commit` shows `WorkingSummary`, `null` shows the hint): the details branch does not render. `PushPanel`, `WorkingSummary`, `IntegratePanel`, and the add-worktree panel import no diff component.
- `detailsTab === "commit"`: the Changes panel stays mounted but hidden (`data-[hidden]:hidden`), so its diff shows nothing.
- The Commit view diff (`ComparisonView`) sits in the Commit view grid, not in the History Dock.
- Result: no constrained state shows the diff in a content-height Dock. T087 needs no further fix.

Copy R read (RC 2157e842, 900x760, a commit with a 200-line message, Commit tab): History 0 px, Dock 4,162 px, body scroll height 4,098 equals its client height, document 760/760. The bug is in the release. fix2 gave the same values.

Spec: 001 plan.md "Constrained sizes" requires the list minimum and a scroll inside each pane. This is not a user choice.

Fix (`Workbench.tsx`, constrained branch only): while the constrained Dock shows the commit details (`detailsInDock`: the T088 gate without the tab), the History section keeps `flex: 1 1 0` and gets `minHeight` = heading + `historyFit` list minimum, and the Dock becomes `flex: 0 1 auto`. With a short message the Dock keeps its content height, and the list takes the rest. With a long message the Dock shrinks to the rest above the list minimum, and the details body scrolls. The Changes tab keeps the T088 styles. Blame, the push panel, the summary, and the docked panels keep the old styles. The diff from 3e0cd384 touches only the constrained branch, so the wide-profile M-R perf case needs no rerun.

Tests:

- Style case `workbench-mount.test.tsx` "T088, T089": before a selection, the old styles; Commit tab: History `1 1 0px` with the list minimum, Dock `0 1 auto`; Changes tab: the T088 styles. Control: with the Commit tab Dock back on `0 0 auto`, the case is red (0 pass, 1 fail). After the restore, `Workbench.tsx` had its SHA-256 from before the control (ea570980…).
- Packaged case "012 T088" now also checks: with a short message, the list is at or above its minimum and takes the rest; with a 200-line message, the list is at or above its minimum, the Dock is inside the window, and the body scrolls to its last line. The floor size is now 960x799 (analyze A2), and line 2,000 must be reachable there.

Copies and environment: fix3 is built from l9 at 3e0cd384 plus the T089 change. `arbareto.exe` SHA-256 6fdb2ffb…, `arbareto-git.exe` SHA-256 0fd22d73… (unchanged). One gate wait and one full-run lock per drive (two drives). A dry run printed `ORIGIN` with the expected copy before each copy's runs; each run had the guard on the first app `ORIGIN` line. No OS input, scratch profile, no WSL. Installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after.

Runs (CDP 900x760, compact, text scale 1, list minimum 252 px):

| Copy | Case | Result | Short message | 200-line message |
| --- | --- | --- | --- | --- |
| fix2 | "012 T088" | red | History 347 px, Dock 267 px (rest) | History 0 px, Dock 4,167 px, body not scrollable |
| fix3 | "012 T088" | green (twice; the second run has the 960x799 line check) | History 347 px, Dock 267 px (rest) | History 252 px, Dock 362 px, body 298 px scrolls to line 200 |
| fix3 | scratch read | recorded | — | History 252 px, Dock 362 px, body scroll height 4,098 in 298 px |

- fix3 also: M-R and 2,000 lines unchanged from fix2 (History 252 px; line 2,000 visible). 720x480: History 252 px, Dock 82.4 px. 960x799: History 252 px, Dock 401.6 px, scroller 202 px, line 2,000 reachable.
- `submodule-tree-packaged` "T164 (1)" and `workbench-packaged` "004 plan Top bar row" on fix3: 1 pass each.

Checks: `bun run typecheck` exit 0. `bun run test:contracts`: 7,280 pass, 37 skip, 0 fail. README "Development" names no frontend test group; the frontend DOM tests are in `tests/contracts`, so `bun run test:contracts` covers them.

Not checked: blame details with a long message (the old style stays), comfortable density, 150% and 225% text, forced colours, the Light theme, and WSL.

### T086: app resolution under ARBARETO_APP_DIR (2026-12-01)

Incident (2026-11-30):

- Three perf runs ignored `ARBARETO_APP_DIR` and started the installed app: `inspection-perf` 8 starts, `spelling-perf` 265 starts, `remote-delete-perf` 7 starts.
- Each session used a scratch profile from `appEnv`.
- The installed `arbareto.exe` kept SHA-256 cb12f5bb…. From 23:10 to 01:40, the default config, data, WebView2 data, and install folders got no write.

Cause: 13 files resolved the app only through the uninstall entry (at be277bd5):

- `findInstalledApp()` without `readAppFolder`: `capture.test.ts`, `inspection-packaged.test.ts`, `keys-cdp.test.ts`, `native-facts.test.ts`, `no-network.test.ts`, `remote-delete-packaged.test.ts`, `submodule-tree-packaged.test.ts`, `submodule-update-packaged.test.ts`, `text-scale-packaged.test.ts`, `uia.test.ts`, `workbench-packaged.test.ts`, `spelling-app.ts` (`packaged()`), and `sync-harness.ts` (`liveGate`).
- `sync-harness.ts` `locateInstalledApp` read `readUninstallEntry()` directly.
- The `--launch` command of `installed-app.ts` also called `findInstalledApp()`.

Change (tests only, no call site edit):

- `installed-app.ts`: the `findInstalledApp` default reader is now `readAppFolder`. `readAppFolder` falls back to `readUninstallEntry` when `ARBARETO_APP_DIR` is not set, so the 001 qualification of the installed app stays the same.
- `sync-harness.ts`: `locateInstalledApp` reads `readAppFolder()`.
- This covers the 13 files and `--launch`. Callers that pass `readAppFolder` stay the same.
- New case in `installed-app.test.ts`: "with ARBARETO_APP_DIR set, the default discovery and locateInstalledApp use the app folder". It sets `ARBARETO_APP_DIR` to a missing local scratch folder and expects the missing-file skip of that folder from both functions. It restores the variable in `finally`. It starts no app.

Run (gate count 0, `ARBARETO_APP_DIR` not set in the parent):

- `bun run typecheck`: exit 0.
- `bun test ./tests/windows/installed-app.test.ts`: 17 pass, 0 fail, 13 s. No `arbareto.exe` process appeared during the run (100 ms poll).
- `ORIGIN` lines name the l9 checkout `tests/windows/installed-app.ts`. The existing case "the real discovery gives an app or a skip reason" still names the installed `arbareto.exe` (SHA-256 cb12f5bb…), as before.

Controls:

- The old default (`readUninstallEntry`) in `findInstalledApp`: the new case is red at the `findInstalledApp()` check. It got the installed app, not the skip.
- The old `readUninstallEntry()` in `locateInstalledApp`: the new case is red at the `locateInstalledApp()` check.
- After each restore, `installed-app.ts` and `sync-harness.ts` had their SHA-256 from before the controls (b6b619a0… and 75b9d379…).

### T090, T092, and T073 (2026-12-01)

Decision for T090 (main session, 2026-12-01; the user may veto it): option (a), applied as far as it goes. 5 diff lines do not fit at 720x480 while the list keeps one row and the file list keeps its 50% cap. So the rule gives the diff the most height that option (a) allows: 3.7 lines on M-R. The file list cap and the minimum window size do not change.

Rule (`Workbench.tsx`, constrained branch, Changes tab open): the History section keeps `height` = heading + `historyFit` list minimum. It also gets `maxHeight: calc(100% - changesDockMin)` and `minHeight` = heading + one row. CSS `min-height` wins over `max-height`, so the list never goes below one row.

- `changesDockMin` (`profiles.ts` `metrics`) = 1 + `paneHeading` + `dockTabRow` + 2 × (`paneHeading` + 5 × `diffLine`) = 329 DIPs in compact density at 100% text. The 1 is the Dock top border. The file list can take half of the Dock body, so the diff heading and the 5 lines count twice.
- `dockTabRow` = 32: the `h-8` tab list of `src/frontend/components/ui/tabs.tsx`. The root font size stays 16 px at every text scale.
- `diffLine` = 20: the `--diffs-line-height` fallback of the `@pierre/diffs` style. The app does not set that variable.
- At 720 DIPs wide, 5 lines fit from a window height of about 533 px (derived from the 720x480 column read).

T092 (`Workbench.tsx`): `detailsInDock` now includes the blame view while it shows the details of its selected line. The Commit-tab rule of T089 applies there: the History section (it holds the blame view) keeps its list minimum, and the Dock becomes `flex: 0 1 auto`. `changesOpen` excludes the blame view.

T073 (`CommitChanges.tsx` `hunkItems`, user decision 2026-12-01: hide): a selection of context lines only gets no line item. A selection that does not map (`changeRows` null) keeps the old item with its reason.

Packaged case `inspection-packaged.test.ts` "012 T088" (CDP, compact, text scale 1). The 900x760 and Commit-tab checks are unchanged. T090 sizes: 720x480; 720 × the height where the list sits between one row and its minimum (630, from the 720x480 column read and the metrics); 960x799 (one DIP below the narrow floor). T092: the blame view of the 200-line message commit at 900x760.

History / Dock / diff scroller in px:

| Size | Commit | fix3 | fix4 | fix5 |
| --- | --- | --- | --- | --- |
| 720x480 | M-R | 252 / 82.4 / 0 | 58 / 276.4 / 73.8 (3.7 lines) | same as fix4 |
| 720x480 | 2,000 lines | 252 / 82.4 / 0 | 58 / 276.4 / 76.8 (3.8 lines) | same as fix4 |
| 720x630 | M-R | 252 / 232.8 / 52.0 | 155.8 / 329.0 / 100.1 (5.0 lines) | same as fix4 |
| 720x630 | 2,000 lines | 252 / 232.8 / 52.0 | 155.8 / 329.0 / 129.4 | same as fix4 |
| 960x799 | M-R | 252 / 401.6 / 136.4 | same as fix3 | same as fix3 |
| 960x799 | 2,000 lines | 252 / 401.6 / 202.0 | same as fix3 | same as fix3 |
| 900x760 | M-R | 252 / 362.4 / 116.8 | same as fix3 | same as fix3 |
| 900x760 | 2,000 lines | 252 / 362.4 / 162.8 | same as fix3 | same as fix3 |

T092 blame view with the 200-line message (900x760): fix4 History 0 px, Dock 3,820.8 px, body not scrollable. fix5 History 252 px, Dock 362.4 px, the body scrolls to line 200. The document stays 760/760 on both.

Runs (one gate wait and one full-run lock per drive; a dry run with a filter that matched no case printed `ORIGIN` with the expected copy before each copy's runs; each run had the guard on the first app `ORIGIN` line; no OS input; scratch profile; no WSL; installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after):

- "012 T088": red on fix3 (0 pass, 1 fail; T090 sizes), green on fix4 (1 pass). Red on fix4 (0 pass, 1 fail; T092), green on fix5 (1 pass).
- Style case `workbench-mount.test.tsx` "T088, T089, T090": 1 pass. Control (the two T090 bounds removed): 0 pass, 1 fail. `Workbench.tsx` SHA-256 after the restore equals the one before (4983413d…).
- Style case "T092" (blame view styles): 1 pass. Control (the old `detailsInDock`): 0 pass, 1 fail. SHA-256 equal after the restore (b0000238…).
- `history-revert-menus.test.tsx` "the revert items, then the cherry-pick items" (T073): 1 pass. Control (the hide line removed): 0 pass, 1 fail; the menu shows "Revert 0 lines…" and "Cherry-pick 0 lines…". SHA-256 of `CommitChanges.tsx` equal after the restore (e7936f94…).
- fix5 whole files: `history-revert-packaged.test.ts` 13 pass, 2 skip, 0 fail. `revert-packaged.test.ts` 8 pass, 4 skip, 0 fail. The skips are the same as on fix2.
- `commit-menu-perf -t "SC-010d, SC-011 on M-R"`: fix5, then copy R as a fresh control. Both 1 pass, 1 skip (WSL record case, no distro set).

| Run | Hard | Cherry-pick | Revert | Abort | Continue | Detached checkout | SC-011 p95 / max at most |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fix5 | 3,673 | 747 | 687 | 451 | 819 | 2,080 | 48 / 88 ms |
| R (fresh) | 3,406 | 760 | 704 | 542 | 809 | 2,121 | 96 / 112 ms |

- The fix5 Hard median includes one 5,375 ms run of ten. The budget is 4,000 ms; the case is green. The T090 to T073 changes touch only the constrained layout and the hunk menu, not the wide-profile M-R path.

Copies: fix4 is l9 fa2859e2 (T090). `arbareto.exe` SHA-256 302678b3…, `arbareto-git.exe` 0fd22d73… (unchanged). fix5 is fix4 plus T092 and T073. `arbareto.exe` SHA-256 f4643d24…, `arbareto-git.exe` 0fd22d73… (unchanged).

Checks: `bun run typecheck` exit 0. `bun run test:contracts`: 7,281 pass, 37 skip, 0 fail.

Not checked: comfortable density, 150% and 225% text (the diff line height does not grow with the text scale), forced colours, the Light theme, and WSL.

### User decisions (2026-12-01)

- T049: waived as a constitution VII trade-off. 001 T425 takes the fix of the 008 revert-perf first-session stall.
- T075: option (b). The 339 MiB bound stays. The rise is diagnosed first, after the v0.1.5 gate. T075 stays open.
- F10 (code review finding of R7 "Review fix round 901325be"): dropped by the user. No task records it.
- 8c: the default layout is accepted: option 1 for the Changes tab (T088) and the T089 Commit-tab rule.
- 8e: the Commit and Changes tab survives a remount (T088 side effect). Accepted.
- T073: hide the line item (see above).
- T045: stays open. The user runs the cases at 150% and 225% Text size.

### T075 diagnosis (2026-12-03)

Result: the marking walk of the test alone gives a drift of the same size as the real case. Run D gives +242 MiB, and run A gives +277 MiB. The walk sends about 20,000 IPC calls per cycle. Without the walk, the real case still drifts about as much (241.1 MiB on copy m2, below). These runs do not show that the walk causes most of the drift. R7 "T075 open points (2026-12-03)" traces the rest.

Mechanism:

- `target()` marks the 10,000 files with 9,999 Shift+Down presses. Each press runs `onMark` "range" (`CommitChanges.tsx`), and `onMark` calls `selectFile` (`history-view.ts`) for the new row.
- `selectFile` sends `read_commit_file` and cancels the read before it (`latestRead`). One cycle sends 10,000 `read_commit_file` and 9,999 `cancel` calls (probe IPC counts, run A).
- CDP `Network.enable` keeps one inspector entry per request. During `target()` it adds about 276 MiB to the renderer baseline (C2 against D, cycle 0).

Runs: 3a2e159c, app-folder copy m1 under `%LOCALAPPDATA%` (`arbareto.exe` SHA-256 7eb1c34a…, `arbareto-git.exe` 0fd22d73…), WebView2 158.0.4370.45. Diagnosis probes ran from a scratch copy of the perf file. Each run started through the test gate and held the full-run lock. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run. Values are private bytes in MiB, the median of 6 s per probe.

| Run | Cycle | Total cycle 0 | Total cycle 11 | Delta | Renderer delta | Rise cycles 0 to 3 | Slope cycles 4 to 11 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | the real action 3 limit case, probe at the confirmation | 1,306 | 1,583 | +277 | +117 | +151 | +18.9 per cycle |
| C2 | marking walk only, Network on | 1,132 | 1,444 | +313 | +177 | +176 | +14.0 per cycle |
| D | marking walk only, Network off | 863 | 1,105 | +242 | +104 | +125 | +6.2 per cycle |
| E | 9,999 Shift+Down key events without IPC (focus off the list) | 558 | 561 | +4 | +22 | -11 | +3.1 per cycle |

- Run A drift line: `before5sMedian` run 11 minus run 0 270.2 MiB, test bound 339 MiB.
- Run F (marking walk only, Network off, CDP `HeapProfiler.collectGarbage` before each probe, 6 cycles): after the GC the renderer still rose from 252 to 306 MiB. The JS heap used after the GC stayed at 13 to 16 MiB. So the growth is outside the JS heap.
- Handle counts stayed flat: the renderer gained at most 6 handles, and the shell and browser lost handles.

Not proven: after the early rise, the shell, browser, and renderer grow slowly per IPC call. These runs do not show whether that growth is a leak or allocator retention.

Test change (`history-revert-perf.test.ts`, the B4, B7, and T075 loop of the two limit cases; the B6 Cancel loop keeps the Shift+Down walk):

- `target(…, click)`: Enter selects the first file row, then one CDP Shift+click (`Input.dispatchMouseEvent`, modifiers 8) on row 10,000 marks the range (`markIds` "range", one `selectFile`). The case asserts that every file row in the DOM is marked, that the focus is on row 10,000, and the dialog title with the full count.
- The limit loop calls `Network.disable` before `target()` and `Network.enable` after it. The inspector keeps no request of the marking.
- The T075 line adds the IPC calls per run, counted in the page: a `fetch` wrapper counts each POST to `http://ipc.localhost/<command>` (Tauri 2.12.5 `scripts/ipc-protocol.js`).
- Control of the counter: a scratch copy with RUNS 1 kept Network on through each cycle. In each of the 3 cycles, the page count per command equalled the CDP `Network` count (90 to 93 calls, 2 `read_commit_file`, 1 `cancel`).
- The 339 MiB bound and every budget stay.

Packaged run of the changed case (copy m2, `-t "action 3 \(S\) on 10,000 files"`, RUNS 10): 1 pass, 0 fail, 5,236 s. The run printed `ORIGIN` lines of the l10 worktree and of copy m2 with its SHA-256. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after.

- T075 line: drift run 11 minus run 0 241.1 MiB (bound 339). Baselines 821.6 to 1,062.7 MiB. Control: run A, the old walk on m1, 270.2 MiB (baselines 1,312.8 to 1,583 MiB). The baselines are about 490 MiB lower; the CDP `Network` capture of the walk was about 276 MiB of that drop. Earlier runs of the old walk gave 270.2 and 354.4 MiB, so the 29 MiB drop of the drift is inside the spread.
- IPC calls per run: 90 to 98, with 2 `read_commit_file` and 1 `cancel` in each run. The old walk sent about 20,100 per run.
- Run 10 minus run 0 is 120.5 MiB. Run 11 alone rose 120.6 MiB over run 10. Run 11 is the FR-048 probe run: its baseline comes after the probed review. The single samples before run 11 show the renderer at +81.5 MiB and the GPU process at +61.3 MiB over run 10. Round 2 of 2026-11-30 showed the same run 11 step (+117.1 MiB).
- Single samples before run 0 and before run 10 (MiB): shell 19.3 and 32.2, service 483.8 and 573.9, WebView2 browser 36.7 and 38.4, renderer 103.8 and 99.3, GPU 128.5 and 148.6. The renderer and the browser stay flat without the walk. The service rises about 9 MiB per run; these runs do not show why.
- Open: the run 11 step (120.6 MiB of the 241.1 MiB) and the service growth of about 9 MiB per run. The product option (one preview read per keyboard range) lowers the IPC load of a keyboard range. It is not the T075 fix. It is a separate IPC-load option and waits for the user.
- Superseded (2026-12-03): the user took the product option as tasks.md T101. See R7 "User decisions (2026-12-03)".

T091 packaged check: app-folder copy m2 is 470a610f (`arbareto.exe` SHA-256 da554524…, `arbareto-git.exe` 0fd22d73…). `inspection-packaged.test.ts` (whole file): 12 pass, 1 skip (T060 N2, missing capability), 0 fail. The T090 geometry at 720x480 is unchanged from fix5: History 58 px, Dock 276.4 px, column 334.4 px. The file has no case that expands References at 720x480, so this run does not cover the T091 state.

### T091 packaged case (2026-12-03)

The packaged case "012 T088" (`inspection-packaged.test.ts`) now has a T091 part. At 720x480 (`NATIVE_MINIMUM`) it selects the M-R tip and clicks the Show references toggle through CDP. It reads `getBoundingClientRect` on the Changes tab and on the Commit tab. The Dock bottom must not pass the column bottom by more than 0.5 px. The column is the Dock parent. The expanded state is React state in `Workbench.tsx`, not a profile value, so the case restores nothing. Copies: m2 is 470a610f (`arbareto.exe` SHA-256 da554524…); m1 is 3a2e159c without the fix (`arbareto.exe` SHA-256 7eb1c34a…); both have `arbareto-git.exe` 0fd22d73…. Each run started through the test gate and held the full-run lock. Before each copy's runs, a dry run printed `ORIGIN` with that copy. CIM gave the copy as the `ExecutablePath` of each started app. No OS input, scratch profile. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run.

| Copy | Run | Result | Tab | References | History | Dock | Column | Dock bottom / column bottom |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| m2 | `-t "012 T091"` | 1 pass | Changes | 58 px | 58 px | 251.2 px | 309.2 px | 448.0 / 448.0 px |
| m2 | `-t "012 T091"` | 1 pass | Commit | 58 px | 251 px | 58.2 px | 309.2 px | 448.0 / 448.0 px |
| m1 | `-t "012 T091"` | 0 pass, 1 fail (T091 part only) | Changes | 58 px | 58 px | 251.2 px | 309.2 px | 448.0 / 448.0 px |
| m1 | `-t "012 T091"` | 0 pass, 1 fail (T091 part only) | Commit | 58 px | 252 px | 58 px | 309.2 px | 448.8 / 448.0 px |

- Only the Commit tab shows the T091 overflow on m1. On the Changes tab the T090 rule lets the list shrink, so the Dock fits on both copies.
- The whole file on m2: 12 pass, 1 skip (T060 N2, missing capability), 0 fail. The T091 lines equal the single-case run.

### T093 notice band budget (2026-12-03)

Cause: in the constrained profile, `historyFit` subtracted `bandRows * bandRow` (32 px per row) for the notice band. The band takes more than that. Its section adds a 1 px `border-b`, and a wrapped row is taller (45 px at 100% compact). The band wrapper in `Workbench.tsx` (`notice-band`) caps the band at `2 * bandRow`, and the band scrolls inside the cap. The collapsed References section adds a 1 px `border-b` that `referencesCollapsed` did not count. So at 720x480 with one notice row, the History and Dock minima passed the column.

Fix (`src/frontend/layout/profiles.ts` `historyFit` only): when a band row shows, the budget is the wrapper cap `2 * bandRow`. The collapsed References section counts as `referencesCollapsed + 1`. `constrainedContent`, `clampPanes`, and `statusAreaHeight` do not change. Every value comes from the code: the wrapper cap, the `border-b` classes, and the density tokens.

Moved expectations (`tests/contracts/layout-profiles.test.ts`): `[720, 480, 100%, compact, 2 rows]` listMin 181 to 180 (the References border). `[720, 480, 225%, compact, 0 rows]` 87.5 to 86.5 (the References border). The new one-row case is 213 on the old code and 180 with the fix (cap: 32 px; border: 1 px).

DOM test (`workbench-mount.test.tsx` "T093", happy-dom, inline bounds): band cap + References + History `minHeight` + Dock `minHeight` against the 367 px column. Old code: 400 (collapsed) and 399 (expanded), red. With the fix: 367 and 366, green. `layout-profiles` and `workbench-mount`: 143 pass, 0 fail. `bun run typecheck`, `bun run export:schemas --check`, and `groups.test.ts` are green.

Cost: `listFloor` in `Workbench.tsx` is `paneHeading + historyFit(...).listMin`. It sets the Changes tab History `height` and the Commit tab and blame view History `minHeight`. With one notice row and References collapsed at 100% compact, the DOM test reads this floor (old, then fixed):

| Window | Floor old | Floor fixed | Change |
| --- | --- | --- | --- |
| 720x480 | 245 px | 212 px | -33 px |
| 720x500 | 252 px | 232 px | -20 px |
| 720x519 | 252 px | 251 px | -1 px |
| 720x520, 720x630, 960x799 | 252 px | 252 px | 0 px |

- Trade-off: from 720x480 to 720x519 with a notice row, the list floor is lower. With a one-line row, the budget keeps up to 31 px that the band does not use. On the Commit tab with a long message, the Dock takes that height, not the list.
- On the Changes tab at these heights, the T090 rule already holds the History section at one row (58 px). So the Changes tab History height does not change there.
- Without a notice row, the collapsed References border lowers the floor by 1 px only where the 220 px list minimum does not clamp it, for example 720x480 at 225% text.

Packaged runs: app-folder copy m3 is 73d1ac3e plus the working-tree diff (`arbareto.exe` SHA-256 22628972cdef6e32f3be090cf35dcadd6bf1d5e698aea0fef957bd9ceb5b936a, `arbareto-git.exe` 0fd22d73…, the same as m2). SHA-256 of the `git diff` output at build time: 6a9557fac09f39f2c6e5a1f1389153d66ad39e914ed4914066c1220991cf78ee. The control is m2 (`arbareto.exe` SHA-256 da554524…). Each run started through the test gate and held the full-run lock. Before each copy's runs, a dry run printed `ORIGIN` with that copy. CIM gave the copy as the `ExecutablePath` of each started app. No OS input, scratch profile. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run.

The packaged case "012 T088" has a T093 part after the T091 part. It adds an index gitlink without a `.git` entry at its path, presses F5 through CDP, and waits for the submodule notice row (`status.ts` `submoduleNotice`). At 720x480 it checks the Dock bottom against the column bottom (0.5 px) on both tabs, References collapsed and expanded.

| Copy | References | Tab | Band | References | History | Dock | Column | Dock bottom / column bottom |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| m2 | collapsed | Changes | 32.8 px | 32.8 px | 58 px | 243.6 px | 301.6 px | 448.0 / 448.0 px |
| m2 | collapsed | Commit | 32.8 px | 32.8 px | 245 px | 58 px | 301.6 px | 449.4 / 448.0 px |
| m2 | expanded | Changes | 32.8 px | 58 px | 58 px | 218.4 px | 276.4 px | 448.0 / 448.0 px |
| m2 | expanded | Commit | 32.8 px | 58 px | 219 px | 58 px | 276.4 px | 448.6 / 448.0 px |
| m3 | collapsed | Changes | 32.8 px | 32.8 px | 58 px | 243.6 px | 301.6 px | 448.0 / 448.0 px |
| m3 | collapsed | Commit | 32.8 px | 32.8 px | 212 px | 89.6 px | 301.6 px | 448.0 / 448.0 px |
| m3 | expanded | Changes | 32.8 px | 58 px | 58 px | 218.4 px | 276.4 px | 448.0 / 448.0 px |
| m3 | expanded | Commit | 32.8 px | 58 px | 187 px | 89.4 px | 276.4 px | 448.0 / 448.0 px |

- m2, `-t "012 T093"`: 0 pass, 1 fail. Only the Commit tab overflows (+1.4 px collapsed, +0.6 px expanded). The Changes tab fits on both copies, because the T090 rule holds the list at one row.
- m3, `-t "012 T093"`, first run: 0 pass, 1 fail in the T090 part, before the T093 part. `select` at 720x480 stopped on a commit other than the M-R tip after an ArrowDown. This is the known harness fault of R7 "T045 and T046 packaged runs", last bullet "Harness finding": an ArrowDown sometimes leaves no selected row. It is not diagnosed. The second run: 1 pass.
- The submodule row is one line at 720 DIPs (32 px). The run did not make a wrapped row. The DOM test covers it only through the wrapper cap.
- The band and the collapsed References section read 32.8 px: the 1 px border renders as 0.8 px at this display scale.

The whole file on m3: 12 pass, 1 skip (T060 N2, missing capability), 0 fail. The T093 lines equal the single-case run. The T088, T089, T090, T091, and T092 numbers equal the m2 run of R7 "T075 diagnosis (2026-12-03)" and "T091 packaged case (2026-12-03)". These parts show no notice row. At their sizes, the 220 px list minimum clamps the floor with and without the 1 px References border. So no number changes:

- T088 at 900x760: History 252 px, Dock 362.4 px, column 614.4 px; Commit tab History 347.1 px.
- T090: 720x480 History 58 px, Dock 276.4 px; 720x630 History 155.8 px, Dock 329 px; 960x799 History 252 px, Dock 401.6 px.
- T091 at 720x480, References expanded: Changes tab Dock 251.2 px, Commit tab History 251 px, Dock bottom 448.0 px on both tabs.

The perf limit case runs in the wide profile (R7 "B7 margins (2026-12-03)"). `historyFit` returns early there, so the T093 change does not run in that case. The B7 miss of the T094 run on m3 is not charged to T093.

Not checked: the wide and narrow profiles (`clampPanes`, `statusAreaHeight`), comfortable density, 150% and 225% text in the packaged app, a wrapped notice row in the packaged app, and the WSL starting slot.

### T075 open points (2026-12-03)

Result: the run 11 step comes from the FR-048 probe run. The probe also leaves its keys in the History filter field, and this text stops the renderer reclaim in later runs. Both are test effects. The service growth falls back at idle; its retention cause is not proven. The T075 metric (run 11, or run 10 as the last run without a probe) and the 339 MiB bound are user decisions. They stay unchanged, and T075 stays open.

Superseded (2026-12-03): the user chose metric (a), run 10. The 339 MiB bound stays. See R7 "User decisions (2026-12-03)".

Sources: the m2 run of R7 "T075 diagnosis (2026-12-03)", and two runs of a scratch copy of the perf file on copy m2 (470a610f, `arbareto.exe` SHA-256 da554524…). Run open1 moves the probe to run 5. After run 11, it holds the app idle for 240 s. Run open2 moves the probe to run 2 and logs the filter length per run. It clears the field with Escape before run 6. It forces a CDP garbage collection before run 9. After run 11, it holds the app idle for 600 s. Both runs skip the B6 Cancel loop. Each run started through the test gate and held the full-run lock. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run. Values are private bytes in MiB.

Run 11 step (proven):

- Run 11 is the FR-048 probe run. `probing()` in `history-revert-perf.test.ts` presses "x" in the History filter field every 100 ms during the review and during the run (`runOnce`).
- `before5sMedian` (`perf-memory.ts`) is the median of the 5 s before the confirmation. So the run 11 baseline is sampled while the probe runs.
- Renderer in the m2 run: in runs 1 to 10, it drops from about 175 to about 100 MiB 6 to 16 s into the review. In run 11 it does not drop: the window median is 195.8 MiB against 100.7 MiB in run 10. It drops 11 s after the run, when the probe has stopped.
- Split of the step, run 10 to run 11 window medians: renderer +95.1, GPU +16.5, service +4.2 MiB.
- Run open1 (probe at run 5): the step moved to run 5 (baseline 943.8 to 1,064.8 MiB, +121.0 MiB).
- V8 heap at the confirmation (CDP `Runtime.getHeapUsage`, open1): committed 80.2 MiB (run 5) and 62.4 MiB (run 11) in the probe runs, 19.2 to 26.4 MiB in runs 1 to 10 without a probe. Used 15.9 to 27.8 MiB in all runs. So about half of the step is uncollected V8 heap. The rest is outside the V8 heap; these runs do not break it down.

Probe text in the filter (proven as a test effect; the mechanism is not proven):

- After the probe run, the filter field keeps 2,166 "x" characters (open2). `target()`, `refreshed()`, and F5 do not clear it.
- With the text in the field (open2 runs 3 to 5), the renderer drop failed in 2 of 3 runs. Window medians 214.2, 209.8, and 124.4 MiB. Run 3 committed 64.4 MiB of V8 heap without a probe.
- Escape cleared the field at the start of run 6. Run 6 did not drop (169.0 MiB). Runs 7 to 10 dropped again (116.4 to 121.8 MiB).
- A forced garbage collection before run 9 changed nothing: run 9 gave 120.6 MiB, like runs 7, 8, and 10.
- Not proven: why text in an unfocused field blocks the reclaim. Not proven: whether the remaining 20 to 25 MiB over the pre-probe level comes from the probe.
- T094 clears the field after each probe.

Service growth (not proven):

- open2, the service 30 s after each run: 450, 491, 505, 529, 536, 535, 533, 538, 537, 534, 553, 568 MiB.
- Idle hold, CIM `PrivatePageCount` of `arbareto-git.exe`, median of 30 s: open1 580 MiB before the hold, 511 MiB at its end (240 s). open2 576 MiB before, 501 MiB at the end (600 s). So most of the growth returns at idle.
- Code read, bounded or per call: a consumed workbench token drops its bound facts and payload (`workbench-review.ts`, `e.bound = null`, `e.payload = null`). A consumed mutation record stays, but holds only its view, a few scalars, and an AbortController (`operations.ts` `retire`). One commit listing per view (`commit-changes.ts` `byView`, `drop`). One current history view (`history-view.ts` `current`). The session log keeps at most `SESSION_LOG_ENTRIES` (1,000, `log.ts`).
- Not read in full: status, snapshot, `comparison.ts`, and `trust.ts`.
- The shell removes the `BUN_INSPECT*`, `BUN_JSC_*`, and GC variables from the service environment (`src-tauri/src/env_sanitize.rs`). So no service heap number exists.
- Hypothesis, not proven: garbage collector or allocator retention.

Scratch-copy drifts (extra probe, no Cancel loop; not T075 results): open1 286.1 MiB, open2 217.0 MiB.

T094 packaged run (2026-12-03): copy m3 (`arbareto.exe` SHA-256 22628972…, `arbareto-git.exe` 0fd22d73…), `-t "action 3 \(S\) on 10,000 files"`, RUNS 10. The test file is the T094 version. The run started through the test gate and held the full-run lock. A dry run (`-t "actions 1 and 3 on 1 files"`, 1 pass) printed `ORIGIN` with copy m3. CIM gave the copy as the `ExecutablePath` of the started app in both runs. No OS input, scratch profile. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after.

- Result: 0 pass, 1 fail, 5,159 s. B7 kept more than 32 MiB 30 s after runs 3 and 5: 39.4 and 47.5 MiB. Both runs come before the probe run, so the T094 clear did not run before them. The m2 run of R7 "T075 diagnosis (2026-12-03)" passed B7. The cause of the miss is not diagnosed.
- History filter after the probe: 2,169 characters before the clear, 0 after it. The dry run: 12 and 13 characters, 0 after.
- T075 line: drift run 11 minus run 0 232.2 MiB (bound 339). Baselines 794 to 1,026.2 MiB. IPC calls per run 90 to 94, with 2 `read_commit_file` and 1 `cancel` in each run. The m2 run gave 241.1 MiB (baselines 821.6 to 1,062.7 MiB). The difference is inside the spread, and the run 11 baseline is sampled before the clear. So the run does not show a T094 effect on the drift.
- Run 11 rose 102.5 MiB over run 10 (m2: 120.6 MiB).

T094 control (2026-12-03): copy m3 (`arbareto.exe` SHA-256 22628972…), `-t "actions 1 and 3 on 1 files"`. Each run started through the test gate and held the full-run lock. CIM gave the copy as the `ExecutablePath` of the started app in both runs. No OS input, scratch profile. The installed `arbareto.exe` kept SHA-256 cb12f5bb… before and after each run.

- Rerun of the unchanged test file: 1 pass, 0 fail. `ORIGIN` printed the l10 helpers and copy m3. The filter held 12 and 13 characters after the probes, and 0 after each clear.
- Control: a scratch copy of the perf file without the T094 Escape press. The empty-field wait stays. The copy imports the l10 helpers, and `ORIGIN` printed them and copy m3. Result: 0 pass, 1 fail. The failing assert: "the empty History filter after the probe did not happen within 60000 ms", with 13 characters in the field.
- So the T094 assert detects a probe text that stays in the field.

### B7 margins (2026-12-03)

Result: the SC-010 B7 budget missed on copy m3 in runs 3 and 5. Passing runs on m2 and m3 came within 1.2 to 4.9 MiB of the budget. The numbers and the code path are proven. The cause of the service retention is not proven. T095 owns the miss.

Definition (proven, code read):

- B7 retained is the after median minus the before median of total private bytes (`tests/windows/perf-memory.ts` `growth`).
- The after median covers the 5 s window that ends at the first sample 30 s after the run end (`RETAIN_MS` 30,000, `WINDOW_MS` 5,000).
- The before median covers the 5 s window that ends at the last sample before the confirmation.
- The budget is 32 MiB for runs 1 to 10 (`B7_RETAINED_BYTES`) and 164 MiB for run 0 (`B7_FIRST_RETAINED_BYTES`, 008 Decision A). The FR-048 probe run has no B7 assert (`history-revert-perf.test.ts`, the limit loop).
- The test header states: "A miss is a product finding, not a reason to change a budget."

Profile (proven by code read; no run log prints the window size):

- The perf case does not resize the window. The shell reads stored bounds only from the profile settings file. No product code sets them (`settings.rs`).
- Without stored bounds, the shell places `DEFAULT_SIZE` 1280x800 DIPs, clamped to the work area (`settings.rs` `clamp`, `lib.rs` `work_area`).
- The host monitor is 1920x1080 at 125%. So the work area is 1536 DIPs wide and 864 DIPs high minus the taskbar.
- `chooseProfile` (`profiles.ts`) needs 1120x710 for "wide" at 100% text and compact density (`WIDE_WIDTH`, `layout-profiles.test.ts`). The taskbar height is not recorded. The wide profile holds unless the taskbar takes more than 154 DIPs.
- `historyFit` returns early for every profile other than constrained. The T091 and T093 lines come after that return, so they do not run in this case.

Per-run B7 retained, action 3 limit case, MiB (local scratch, `b7-all.txt`). Run 0 has the 164 MiB budget. "Probe" is the FR-048 probe run, without a B7 assert.

The dates are the file times of the logs.

| Log (local scratch) | Copy and case | Run 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Run 11 | Smallest margin, runs 1 to 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| f012-t046-rerun3 `c-summary.txt` (same run as f012-renderer `ls.txt`), 2026-11-28 | copy not recorded in R7; the log prints no SHA-256 | -6.8 | 7.4 | 6.5 | -42.1 | -37.0 | -34.3 | -22.6 | -43.5 | 5.5 | -26.1 | -10.8 | -35.6 (probe) | 24.6 |
| f012-pkg-low `full-green.out.log`, 2026-11-30 | C (log SHA-256 19559c54…), round 2 full run (by date and the 11.7 MiB maximum of R7 "T075 to T081 runs") | -5.7 | -22.3 | 11.7 | -93.4 | -30.9 | -21.2 | -47.9 | -24.4 | -24.2 | -7.9 | -41.6 | -148.5 (probe) | 20.3 |
| f012-pkg-low `ctl-t075.out.log`, 2026-11-30 | C (log SHA-256 19559c54…), T075 control, RUNS 2 | 21.6 | 0.4 | -16.7 | -85.8 (probe) | - | - | - | - | - | - | - | - | 31.6 |
| t075-diag `runA.out.log`, 2026-12-03 | m1 (log SHA-256 7eb1c34a…), run A, old marking walk | 27.7 | 2.6 | -7.1 | -4.3 | -19.4 | -13.1 | -12.4 | -39.9 | 3.8 | -56.8 | -17.5 | -79.3 (probe) | 28.2 |
| t075-fix `check.out.log`, 2026-12-03 | m2 (log SHA-256 da554524…), IPC counter control, RUNS 1 (by date and cycle count) | -40.3 | -29.2 | -80.0 (probe) | - | - | - | - | - | - | - | - | - | 61.2 |
| t075-fix `full.out.log`, 2026-12-03 | m2 (log SHA-256 da554524…), T075 run | 30.6 | -12.7 | -18.5 | -50.2 | -18.4 | -7.7 | -18.7 | 0.5 | 15.2 | -19.7 | 19.2 | -98.1 (probe) | 12.8 (run 10) |
| t075-open `open1.out.log`, 2026-12-03 | m2 (log SHA-256 da554524…), scratch copy of the perf file, extra probe at run 5 | -8.3 | 27.9 | 16.7 | 6.4 | -18.4 | -119.7 (probe) | -92.0 | -50.6 | -178.8 | -24.6 | -46.3 | -146.6 (probe) | 4.1 (run 1) |
| t075-open `open2.out.log`, 2026-12-03 | m2 (log SHA-256 da554524…), scratch copy of the perf file, extra probe at run 2 | -3.3 | -31.0 | -112.2 (probe) | -128.9 | -129.7 | -50.1 | -65.4 | 15.3 | 4.9 | 6.1 | -8.5 | -70.1 (probe) | 16.7 (run 7) |
| t094 `limit.out.log`, 2026-12-03 | m3 (log SHA-256 22628972…), T094 run | -26.9 | 21.3 | -20.2 | **39.4** | 14.8 | **47.5** | 6.5 | 30.8 | 4.2 | 1.8 | 27.1 | -84.6 (probe) | -7.4 (run 3), -15.5 (run 5); passing: 1.2 (run 7) |

Margins (proven):

- m3 misses: run 3 by 7.4 MiB, run 5 by 15.5 MiB.
- Smallest passing margins: 1.2 MiB (m3 run 7), 4.1 MiB (m2 scratch copy open1, run 1), 4.9 MiB (m3 run 10), 12.8 MiB (m2 T075 run, run 10).
- So "m2 passed B7" holds with thin margins. The scratch copies are not T075 results.

Process split of the m3 run (window medians per process kind, runs 1 to 10, MiB; local scratch `t094-split.txt`):

| Run | Total | Shell | Service | Git | WebView2 browser | Renderer | GPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 21.3 | 0.9 | -6.4 | -25.6 | -2.0 | 47.4 | 7.4 |
| 2 | -20.2 | 2.4 | -35.8 | -25.6 | 0.2 | 47.1 | -7.6 |
| 3 | 39.4 | -2.2 | 25.9 | -25.6 | -2.4 | 39.9 | 4.8 |
| 4 | 14.8 | 2.1 | 1.7 | -25.7 | -1.1 | 42.3 | -4.2 |
| 5 | 47.5 | 18.8 | 1.5 | -25.5 | -2.4 | 43.9 | 10.6 |
| 6 | 6.5 | 19.4 | -25.2 | -26.5 | -0.2 | 47.4 | -7.6 |
| 7 | 30.8 | 9.3 | -1.5 | -25.8 | -0.1 | 43.4 | 5.9 |
| 8 | 4.2 | 0.6 | -11.6 | -25.8 | 0.2 | 39.7 | 1.0 |
| 9 | 1.8 | 19.1 | -34.6 | -25.8 | -0.1 | 46.2 | -2.6 |
| 10 | 27.1 | 19.6 | -13.5 | -26.0 | -1.9 | 47.4 | 2.4 |

- The per-kind medians do not add up to the total median exactly.
- Run 3 against runs 2, 4, and 6: the service is +25.9 MiB against -35.8, +1.7, and -25.2 MiB.
- Run 5 against run 6: the service is +1.5 against -25.2 MiB, and the GPU process +10.6 against -7.6 MiB. The shell is the same (18.8 and 19.4 MiB).
- Run 5 against run 4: the service is the same (1.5 and 1.7 MiB). The shell is +18.8 against +2.1 MiB, and the GPU process +10.6 against -4.2 MiB.
- On m3 the renderer keeps 39.7 to 47.4 MiB in every run, red or green. The WebView2 browser moves by at most 2.4 MiB. The Git process reads -25.5 to -26.5 MiB in every run.
- On the m2 T075 run the renderer is not constant (local scratch `t075-full-split.txt`). It reads 16.2, 14.9, and -7.8 MiB in runs 3, 4, and 6. The browser moves by at most 2.9 MiB there.

Not proven:

- The cause of the service retention in run 3, and of the shell and GPU retention in run 5. The attributions above compare runs only.
- Whether the renderer level of about 40 to 47 MiB is a test effect or product memory.

Next step (proposal of this pass, waits for the user): separate the JSC heap from native memory in the service. R7 "T075 open points" states that the shell removes the `BUN_JSC_*` and GC variables, so no service heap number exists. A debug-only service statistic would give it. It is not designed, and no tracked file names it yet. It must keep constitution V: the shell still removes the runtime-control variables. Then decide on the B7 miss. A budget change needs an explicit product trade-off (constitution VII).

Superseded (2026-12-03): the debug-only statistic cannot work in the B7 copy. See R7 "B7 retention analysis (2026-12-03)".

### B7 retention analysis (2026-12-03)

Result: in the paths read, no product code keeps a large object after the run. On m3, the renderer share is constant, and the Git exit offsets part of it. The service, shell, and GPU shares vary and decide each miss. The cause of each varying share is not proven. T095 stays open.

Tags: [measured] a packaged log; [code] a code read of l10 head 10b9c5c7; [hypothesis] not proven. Sources: a read-only analysis of the logs in local scratch. It made no run.

Terms: in a perf case with a probe, the last run is the FR-048 probe run. It types in the History filter for the 001 SC-005 input targets. It has no B7 assert (`tests/windows/history-revert-perf.test.ts:894-899`). [code]

Option (a) of T095, "a debug-only service statistic":

- The B7 copies are release builds. [code]
- `build:service` is one `bun build --compile` of `src/git-service/main.ts` (`package.json:15`). It has no debug mode. [code]
- `src-tauri/Cargo.toml` has no `[features]` section. [code]
- `debug_assertions` sets only the window subsystem (`src-tauri/src/main.rs:4`). [code]
- So a debug-only statistic cannot be read in the B7 copy. [code]
- The only route is a test-only service variant: a separate sidecar from a test entry, beside the m3 `arbareto.exe`. The shell starts the sidecar from the app folder (R7 "T041 app-folder probe"). [code]
- That variant explains only the service share. Run 5 keeps its excess in the shell (+18.8 MiB) and GPU (+10.6 MiB). The service keeps +1.5 MiB. See R7 "B7 margins (2026-12-03)". [measured]
- The shell still removes the `BUN_JSC_*` and GC variables (`src-tauri/src/env_sanitize.rs:12-15`, `:44`). The variant must keep constitution V. [code]

Shares per process kind, runs 1 to 10, median (standard deviation), MiB (local scratch `t094-split.txt`, `t075-full-split.txt`):

| Kind | m3 | m2 | Type |
| --- | --- | --- | --- |
| Renderer | +45.0 (3.1) | +42.7 (18.6) | Constant on m3 only |
| Git | -25.8 (0.3) | -25.7 (0.2) | Constant |
| Service | -9.0 (18.7) | -28.0 (15.7) | Varies |
| Shell | +5.9 (9.3) | +0.7 (9.6) | Varies; a high mode of +18 to +20 in 4 of 10 m3 runs and 3 of 10 m2 runs |
| GPU | +1.7 (6.3) | +1.4 (4.1) | Varies, -7.6 to +10.6 |

- So the net constant on m3 is about +18 MiB. The varying shares must then stay within about 14 MiB. [measured]
- One Git process of about 26 MiB starts about 4 s before each confirmation. It is gone in the after window. The log does not record its command line. [measured]
- In m3 runs 5 and 6, the shell rises by about 19 MiB right after the run end (0.2 to 0.3 s). It goes away during the next restore and F5. [measured]

Before window timing:

- The renderer after level is 113 to 146 MiB on m2 and m3, in every run. [measured]
- In some runs, a renderer drop of 56 to 106 MiB comes 5 to 11 s before the confirmation. The before level is then 82 to 100 MiB. [measured]
- Without that drop, the before level is 140 to 273 MiB. The renderer delta is then negative (m2 run 6: -7.8 MiB). [measured]
- From the run end to the after window, the renderer is flat. In m3 run 4, it holds 130.6 MiB from 0.6 s to 34.9 s. [measured]
- So the renderer share depends on where the before window falls against the drop. [measured]
- The drop comes 8 to 11 s after the step start. The V8 memory reducer delay is 8,000 ms. That the drop is a GC is a correlation only. [hypothesis]
- A run with CDP `Network` on for the whole session still dropped 5.8 s before the confirmation. So `Network.disable` alone does not cause the drop. This is one m2 run. [measured]

Renderer, code facts:

- The status slot is one `useState` (`src/frontend/app/Workbench.tsx:1139`), and each operation replaces it (`:1108`). [code]
- The confirmation closure is cleared before the run (`src/frontend/history/CommitChanges.tsx:320`). History keeps the listing, the marks, and the diff (`:322`). [code]
- The run reply keeps at most `REFUSED_FILES` file rows (`src/git-service/revert.ts:1269`). [code]
- The perf test keeps CDP `Network` on through the after window (`tests/windows/history-revert-perf.test.ts:309-312`, `:882`). [code]
- After the run, the staging state holds 10,000 staged rows. This is real repository state. Its size is not measured. [code] [hypothesis]

Shell, code facts:

- `read_frame` allocates one body buffer per frame (`src-tauri/src/framing.rs:48`). `read` passes each body to `route` (`src-tauri/src/service.rs:347-360`). [code]
- `renderer_message` decodes each frame into a full `serde_json::Value` tree (`src-tauri/src/ipc.rs:507-515`). Each command returns a `Value` (for example `ipc.rs:1143`). These values drop per call. [code]
- Stream buffers are 64 KiB (`src-tauri/src/process_requests.rs:58`). [code]
- No global allocator is set in `src-tauri/src`, so the shell uses the Windows process heap. [code]
- No kept-capacity buffer was found in these paths. The +19 MiB mode can be heap commit after a large transient allocation at the run end. [hypothesis]

Service, code facts:

- A consumed workbench token drops its bound facts and its payload (`src/git-service/workbench-review.ts:375`, `:450`). [code]
- The service variance can be JSC garbage collector timing. [hypothesis]

Not proven:

- The split of the renderer share into collectable heap, inspector share, and live state.
- The cause of the shell high mode and of the service shift from m2 to m3.
- The effect of the 26 MiB Git process. If a change ends it before the confirmation, B7 rises by about 26 MiB. [hypothesis] Measured later: when the process left the before window, the Git share went from about -25.8 to 0.0 MiB. See R7 "B7 GC diagnosis run (2026-12-03)". [measured]
- Not read: the size of the renderer plan, the Commit view status model, and the History row cache.

Diagnosis run: see R7 "B7 diagnosis run (2026-12-03)".

### B7 diagnosis run (2026-12-03)

Result: the renderer share of about +45 MiB on m3 has three parts. About 25 MiB is V8 spare heap that a forced GC frees. About 10 MiB is CDP `Network` data of the test. At most about 10 MiB is live state. T098 keeps the `Network` capture out of the B7 after window; in the T098 run the renderer median fell only about 3 MiB (R7 "T098 run (2026-12-03)"). T095 stays open.

Method:

- One packaged session on copy m3 (`arbareto.exe` SHA-256 22628972…). The dry run and the main run named m3 in the `ORIGIN` line and in the CIM ExecutablePath. The installed app hash (cb12f5bb…) did not change.
- The test was a scratch copy of the perf file in l9, deleted after the run. Action 3 limit case, `RUNS` 3, no probe, no B6. The main run took 26.6 min, exit 0.
- After `growth()` returned, each run took four steps in this order, with 5 s of per-process private bytes after each step:
  1. `Runtime.getHeapUsage` and `Memory.getDOMCounters`.
  2. `HeapProfiler.collectGarbage`.
  3. `Network.disable`.
  4. `HeapProfiler.collectGarbage`, then `Runtime.getHeapUsage` and `Memory.getDOMCounters`.
- Logs: local scratch `b7-retention` (`diag.out.log`, `runs.txt`, `samples-diag`).

Per run and step: window medians in MiB. The JS heap is `Runtime.getHeapUsage` used / total in MiB. DOM is nodes / listeners.

| Run | Step | Renderer | GPU | Shell | Service | JS heap used / total | DOM |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 1 heap and DOM | 135.4 | 156.8 | 19.9 | 526.7 | 19.4 / 53.7 | 1111 / 532 |
| 0 | 2 GC | 103.7 | 153.2 | 19.9 | 522.7 | 20.0 / 20.9 | |
| 0 | 3 `Network.disable` | 93.8 | 153.2 | 20.2 | 484.2 | 20.0 / 21.2 | |
| 0 | 4 GC | 94.0 | 153.3 | 20.2 | 472.6 | 20.0 / 20.9 | 1023 / 497 |
| 1 | 1 | 132.3 | 155.5 | 24.2 | 573.8 | 25.6 / 33.2 | 1199 / 584 |
| 1 | 2 | 113.1 | 151.9 | 24.4 | 537.0 | 23.0 / 24.4 | |
| 1 | 3 | 102.6 | 151.9 | 24.4 | 523.2 | 23.1 / 24.7 | |
| 1 | 4 | 102.7 | 151.9 | 24.4 | 509.1 | 23.0 / 23.9 | 1023 / 497 |
| 2 | 1 | 142.3 | 150.4 | 26.1 | 562.3 | 22.1 / 55.2 | 1199 / 584 |
| 2 | 2 | 106.4 | 146.0 | 26.1 | 562.3 | 20.9 / 21.9 | |
| 2 | 3 | 106.4 | 146.0 | 26.1 | 532.1 | 20.9 / 22.2 | |
| 2 | 4 | 96.2 | 146.0 | 26.4 | 532.0 | 20.9 / 21.9 | 1023 / 497 |
| 3 | 1 | 133.6 | 151.0 | 28.7 | 574.1 | 31.2 / 37.9 | 1285 / 619 |
| 3 | 2 | 113.5 | 146.8 | 28.8 | 574.1 | 23.3 / 24.2 | |
| 3 | 3 | 103.4 | 146.8 | 28.8 | 536.0 | 23.3 / 24.4 | |
| 3 | 4 | 103.4 | 146.8 | 28.8 | 536.0 | 23.3 / 24.2 | 1023 / 497 |

Result per share:

- V8 spare heap: the first GC lowers the renderer by 19 to 36 MiB (mean 25). The V8 total heap falls by about the same amount. The used heap stays at 20 to 23 MiB. So this share is heap capacity that the idle page keeps, not live objects. [measured] The GC diagnosis run, with a GC before both windows, measured about 40 MiB of collectable renderer heap (R7 "B7 GC diagnosis run (2026-12-03)"). [measured]
- CDP `Network`: after the first GC, `Network.disable` plus the second GC lowers the renderer by another 9.7 to 10.5 MiB in every run. In run 2, the drop came only after the second GC. [measured]
- Live state: after both steps the renderer is 94 to 103 MiB. That is within about 10 MiB of the normal m3 before level (82 to 100 MiB, T094 run). So the live product share is at most about 10 MiB. [measured; the live share is an upper bound]
- DOM: nodes and listeners return to 1023 / 497 after each GC. The extra nodes at step 1 are detached nodes, not a DOM leak. [measured]
- The shell, the service, and the GPU process do not react to either step. The service falls 15 to 50 MiB on its own between steps (JSC). [measured]
- The 26 MiB Git process is in every before window again. [measured]

Validity: runs 1 to 3 of this session are not valid B7 samples. The GC and `Network.disable` of the cycle before changed the heap state. So no renderer drop came before the next confirmation, and each before level is 130 to 136 MiB. Only run 0 is a normal B7 sample: +15.6 MiB, budget 164 MiB. [measured]

Effect:

- No product lever for the renderer was found. [measured]
- Test-only lever: T098 sends `Network.disable` after `runOnce` reads the run reply. [code]
- The V8 spare heap depends on V8 GC timing. Only a change of the measurement method removes it, for example a forced GC before both windows. That change needs a user trade-off (constitution VII, line 71). [hypothesis]
- The shell and service shares stay unexplained. [hypothesis]

### T098 run (2026-12-03)

Result: the action 3 limit case passed on copy m3 with T098 in place: 1 pass, 0 fail. B7 retained stayed within 32 MiB in runs 1 to 10; the smallest margin is 7.9 MiB (run 5). The renderer share did not fall by the expected 10 MiB: its median is +42.1 MiB against +45.0 MiB in the T094 run. So this green session does not prove that T098 prevents the B7 misses. T098 changes a B7 measurement condition, and the user decided T095 on 2026-12-03. [measured]

Superseded (2026-12-03): the user reverted T098 and changed the B7 rule. See R7 "User decisions (2026-12-03)".

Setup:

- Copy m3 (`arbareto.exe` SHA-256 22628972…). The dry run (`-t "actions 1 and 3 on 1 files"`, 1 pass) and the main run named m3 in the `ORIGIN` line and in the CIM ExecutablePath. The `ORIGIN` lines name the l10 test helpers.
- Filter `-t "action 3 \(S\) on 10,000 files"`, the whole session: runs 0 to 10, the FR-048 probe run 11, and the B6 loop. The main run took 85.2 min, exit 0.
- The installed app hash (cb12f5bb…) did not change. Logs in local scratch `t098` (`limit.out.log`, `runs.txt`, `samples-limit`).
- No control mutation applies: T098 changes a measurement condition, not a checked behavior. The `OBSERVATION` "T098" line of each run gives the evidence instead.

`Network` state: in every run, `Network` was off from end+1 to end+24 ms until end+30,108 to end+30,393 ms. The after window ran from end+25,029 to end+25,306 ms until end+30,029 to end+30,306 ms. So `Network` was off for the whole after window of each run. The before window still has `Network` on. [measured]

Per-run B7 retained and process split (window medians, MiB; the T094 split method):

| Run | Retained | Shell | Service | Git | WebView2 browser | Renderer | GPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 (budget 164) | -5.7 | -0.1 | -40.1 | -25.4 | 1.7 | 27.7 | 32.0 |
| 1 | -14.5 | 0.4 | -26.1 | -25.5 | 0.1 | 42.8 | -5.6 |
| 2 | 7.5 | -0.7 | -11.3 | -25.6 | -2.3 | 42.8 | 5.9 |
| 3 | -9.9 | -0.4 | -22.0 | -25.7 | -0.3 | 42.2 | -3.3 |
| 4 | -0.8 | 17.4 | -28.6 | -25.6 | -2.2 | 37.5 | -1.7 |
| 5 | 24.1 | 18.3 | -20.2 | -26.0 | 0.2 | 45.2 | 7.7 |
| 6 | -36.3 | -7.6 | -41.5 | -26.5 | -2.3 | 41.3 | -0.2 |
| 7 | 0.4 | 16.8 | -0.6 | -26.0 | -2.1 | 14.7 | -1.0 |
| 8 | 18.2 | 19.5 | -13.7 | -26.2 | 0.3 | 35.7 | 2.5 |
| 9 | -13.2 | 16.1 | -42.1 | -26.3 | -0.2 | 42.0 | -1.8 |
| 10 | 4.4 | -10.5 | -14.9 | -26.2 | 0.2 | 43.7 | 11.7 |
| 11 (probe, no assert) | -93.0 | 20.2 | 4.7 | -25.8 | -1.8 | -68.9 | -20.3 |

- Medians of runs 1 to 10, this run against the T094 run: renderer +42.1 against +45.0, service -21.1 against -9.0, shell +8.3 against +5.9, GPU -0.6 against +1.7. [measured]
- The shell high mode (+16 to +20 MiB) came in 5 of 10 runs. [measured]
- So the pass comes mainly from a lower service share, which varies from run to run. The diagnosis run freed the `Network` share only together with a forced GC. Without a GC, `Network.disable` freed about 3 MiB of the renderer median in 30 s. [measured; the cause of the small drop is a hypothesis]
- Other results: B4 all 10 counted runs passed. B6 Cancel stop median 21.4 ms (budget 1,000 ms), outcome max 263.2 ms (budget 5,000 ms). [measured]
- T075 line: "before5sMedian drift run 11 minus run 0 203.7 MiB, test bound 339.0 MiB, baselines MiB [818.8,881.8,877.8,904.7,897.2,905.9,951.2,915.7,922.6,937.6,953.5,1022.5], IPC calls per run [91,93,92,96,95,91,93,90,92,91,90,92], read_commit_file per run [2 in every run], cancel per run [1 in every run]". [measured]
- T094 check: the probe left 2,276 characters in the History filter, and the clear left 0. The check passed. [measured]

### B7 GC diagnosis run (2026-12-03)

Result: with a forced GC before both B7 windows, the renderer share fell from +42.1 to +2.5 MiB (median, runs 1 to 10). So the renderer keeps almost no live memory. Its B7 share is collectable V8 heap. This run is a diagnosis, not a B7 pass. It cannot price option (a), because the GC wait moved the before window. The shell and service shares stay unexplained. [measured]

Method:

- Copy m3 (`arbareto.exe` SHA-256 22628972…). The dry run (`-t "actions 1 and 3 on 1 files"`) gave 1 pass. The `ORIGIN` lines and the CIM ExecutablePath named m3. The installed app hash (cb12f5bb…) did not change.
- The test was a scratch copy of the perf file at 0eb46af3, with the T098 behavior. It was deleted after the run, and l9 `git status` was empty at the end.
- The copy sent CDP `HeapProfiler.collectGarbage` before each B7 window and waited for it.
- The run was the whole action 3 limit session: runs 0 to 10, the probe run 11, and the B6 loop. It took 84.8 min: 1 pass, 0 fail.
- Timing: each GC took 20 to 34 ms. The before GC ended 1.18 to 1.51 s before the before window start. The after GC ended at about end+20.0 s, 4.99 to 5.31 s before the after window start (end+25.0 to end+30.3 s). [measured]
- `Network` was off from end+1 to end+20 ms until after the after window, in every run. [measured]
- Logs in local scratch `b7-gc` (`limit.out.log`, `dry.out.log`, `runs.txt`, `samples-limit`).

Per-run B7 retained and process split (window medians, MiB; the T094 split method):

| Run | Retained | Shell | Service | Git | WebView2 browser | Renderer | GPU |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 (budget 164) | -128.6 | 1.4 | -92.7 | 0.0 | -0.5 | 0.1 | -37.0 |
| 1 | -36.3 | 2.3 | -3.6 | 0.0 | -0.5 | 1.4 | -35.1 |
| 2 | -66.4 | -0.8 | -26.8 | 0.0 | -0.3 | 3.1 | -40.9 |
| 3 | -63.6 | 0.7 | -28.1 | 0.0 | -0.8 | 3.5 | -38.8 |
| 4 | -18.7 | 21.8 | -7.4 | 0.0 | 1.5 | 3.9 | -38.8 |
| 5 | -34.8 | 1.2 | -1.8 | 0.0 | -0.9 | 2.3 | -35.4 |
| 6 | -45.8 | 18.0 | -20.8 | 0.0 | -0.6 | 2.4 | -44.3 |
| 7 | -29.5 | 17.7 | -7.9 | 0.0 | 0.6 | 2.5 | -41.8 |
| 8 | -83.4 | -9.4 | -35.2 | 0.0 | -0.7 | 2.5 | -40.7 |
| 9 | -46.9 | 17.1 | -24.9 | 0.0 | -0.6 | 3.0 | -40.8 |
| 10 | -75.8 | -15.9 | -21.9 | 0.0 | 0.0 | 2.5 | -39.9 |
| 11 (probe, no assert) | -50.7 | 9.0 | -10.7 | 0.0 | -1.6 | 7.2 | -54.1 |

- Medians of runs 1 to 10, this run against the T098 run: renderer +2.5 against +42.1, service -21.4 against -21.1, shell +1.8 against +8.3, GPU -40.3 against -0.6, Git 0.0 against about -25.8. [measured]
- The shell high mode (+17 to +22 MiB) came in 4 of 10 runs (5 of 10 in the T098 run). [measured]
- Retained was -83.4 to -18.7 MiB (median -46.4), against -36.3 to 24.1 MiB in the T098 run. [measured]
- After GC, runs 1 to 10: the JS heap total fell from 52.7–59.9 to 18.9–24.7 MiB. The renderer private bytes fell by 38.6 to 43.4 MiB (median 40.3), from 131–144 to 92–101 MiB. [measured]
- Before GC: the JS heap total fell by only 2 to 4 MiB. The renderer had already dropped by about 40 MiB 6 to 8 s earlier, at the review end. [measured]
- Run 11: the before GC dropped the renderer from 157.4 to 105.0 MiB. The after GC freed almost nothing. [measured]

Window shift (a side effect of the method):

- No before window held the Git process. In the T098 run, every before window held it (about 25.5 MiB). [measured]
- The before-window GPU level was 197 to 210 MiB, against 152 to 159 MiB in the T098 run. The rise of about 35 to 40 MiB starts just after the dialog shows. [measured]
- The after-window GPU level was 151 to 171 MiB in both runs. [measured]
- The cause of the GPU rise (the GC or the dialog paint) is not known. [hypothesis]
- Sign of the shift: the Git process leaving the before window RAISES retained by about 26 MiB (its -26 credit goes away). The GPU rise in the before window LOWERS retained by about 40 MiB. The net shift is about -14 MiB. [hypothesis, arithmetic]
- A placement that keeps the before window unchanged would read about -69 to -5 MiB for these runs (this run plus 14). Cross-check: the T098 range minus the 40 MiB renderer drop gives -76 to -16 MiB. [hypothesis, arithmetic]
- So the window placement alone moves B7 by about the size of the budget. The standard before window holds a 26 MiB Git process, a -26 credit in every run. A shift of about 6 s swaps that credit for a -40 MiB GPU transient. [measured]

Shell and service:

- The forced GC did not change the shell high mode or the service variance. [measured]
- A shell hold of 18 MiB, as in the missed run 5, would read about -20 MiB under a forced GC. [measured for the shell share; the -20 is arithmetic]

Other results:

- B7 peak growth max 101.2 MiB (budget 320 MiB). Run 0: 95.8 MiB (budget 400 MiB). [measured]
- B4 median 214,699 ms (budget 282,000 ms). B6 Cancel stop median 20.3 ms, outcome max 37.6 ms. [measured]
- T094 check: the clear took the History filter from 2,071 to 0 characters. [measured]
- T075 line: drift run 11 minus run 0 103.9 MiB (bound 339 MiB), baselines MiB [860.8, 873.3, 902.3, 918.3, 899.4, 926.5, 944.7, 941.9, 982.9, 937.9, 954.8, 964.7], IPC calls 96 to 100 per run, read_commit_file 2 per run, cancel 1 per run. [measured]
- This drift is not comparable with the T098 run (203.7 MiB). Here the baselines include the GPU rise and exclude the Git process. [measured]

### B7 shell share and session statistics (2026-12-03)

Result: the shell share is not a state of the run. The shell rises 14.5 to 26.3 MiB at the run end and falls back to its base at later events. A run reads high when no such fall comes before the end of the after window (end+30 s). In the shell code read, no handler that action 3 uses keeps memory until a later request. It is not proven whether the kept memory is freed heap that Windows still counts or a live object outside our code (WebView2, Tauri, or wry). Across 10 standard-method logs, B7 missed in 2 of 81 counted runs, both in one session (the T094 run on m3). T095 stays open. [measured; the cause is a hypothesis]

Tags: [measured] the sample files and logs in local scratch; [code] a code read of l9 head 0eb46af3, where `src-tauri/src` is equal to l10 2a81eedd; [hypothesis] not proven. Sources: a read-only analysis in local scratch `b7-shell` (`facts.md`). It made no app run and no test run.

Shell time line (raw shell samples, about 0.35 s apart; sessions T094, T098, `b7-gc`, `b7-retention`) [measured]:

- Run end, runs 4 and later: the shell private bytes rise 14.5 to 26.3 MiB within end-0.03 s to end+0.30 s.
- Runs 0 to 3: no lasting rise at the end in any of the four sessions. T094 run 3 shows the same event as a transient: +17.7 MiB at end-0.03 s, then -16.0 MiB at end+0.32 s.
- Plateau: flat from the run end to the after window. No app Git child starts in that interval (T098 run 4).
- Release: after+6.3 to after+18.6 s, in the interval that holds `expectStaged`, the restore, and F5 `refreshed()`. The logs do not separate these three steps. Then the level steps up and down again.
- The base level is about 27 to 31 MiB. Levels reach base + 36 to 48 MiB, so the shell is not a two-level toggle.
- Low runs come in three kinds:
  - Runs 0 to 3: no end rise (4 of 4 sessions).
  - Run 4 or later, no end rise: T094 runs 4 and 8, `b7-gc` run 5.
  - End rise present, but the before window is already high, so the delta is negative: T098 runs 6 and 10, `b7-gc` runs 8 and 10. T094 run 7 is partial (+9.3 MiB).
- Runs 4 to 10 with an end rise: T098 7 of 7, T094 5 of 7, `b7-gc` 6 of 7.
- The data cannot separate the run index from the shell base level or the elapsed session time. No threshold is named.
- Git child exits: about 70 % of the shell rises of 8 MiB or more fall in the same sample as an app Git child exit. Exits occur in about 12 % of all samples (11.2 to 12.1 % per session). The drops are not tied to Git exits.
- Some run-end rises have no Git exit in that sample (T098 runs 7 and 10, `b7-gc` runs 4 and 6, T094 run 3).

T098 step times (MiB, raw samples):

| Run | Kind | Before median | End | After window | Release |
| --- | --- | --- | --- | --- | --- |
| 1 | low | 21.2 | -0.8 at end+0.05 s | 21.6, flat | none |
| 2 | low | 22.8 | +0.2 at end+0.27 s | 22.0, flat | none |
| 4 | high | 28.2 | +18.6 at end+0.16 s (Git 1 to 0) | 45.5 | -16.5 at end+35.9 s (Git 1 to 0); +15.0 at end+37.1 s; -17.0 at end+40.0 s; +48.0/-48.4 at end+49.4/49.9 s |
| 5 | high | 28.5 | +19.1 at end+0.20 s | 46.7 | -17.8 at after+8.0 s; +36.8 at after+14.2 s; -26.2 at after+15.4 s; +20.3 at after+17.5 s; -35.1 at run 6 confirm+2.0 s |
| 6 | low (before high) | 55.7 | +18.7 at end+0.02 s | 48.1 | -20.4 at after+6.5 s |

- The working set rose with the private bytes (T098 run 4: 72.0 to 89.8 MiB). So the pages were written and stay resident. [measured] This does not tell a live object from freed heap that stays committed: both count in the working set. [hypothesis]

Test-side facts that do not line up with the high runs [measured]:

- IPC calls per run (T098): 91, 93, 92, 96, 95, 91, 93, 90, 92, 91, 90, 92. They show no relation to the high runs (4, 5, 7, 8, 9). `read_commit_file` is 2 and `cancel` is 1 in every run.
- `Network` was off for the whole after window in every T098 run and on in the T094 run. The high runs occur in both.
- The after window ran from end+25.0 to end+30.4 s in every run. The release came later in every run.
- The logs carry no reply sizes. The test does not log IPC body sizes.

Shell code [code]:

- Reply path: `read_frame` allocates the body (`src-tauri/src/framing.rs:48`, cap `PIPE_FRAME_BYTES` 16 MiB, `framing.rs:10`). `route` (`service.rs:363`) parses it. `deliver` (`ipc.rs:300`) moves the `Value` to the waiting command, and `call` (`ipc.rs:526`) returns it. Tauri serializes it to a JSON string and a `Vec` body (tauri 2.12.5 `ipc/protocol.rs`). wry 0.57.1 copies the body into `SHCreateMemStream` for `CreateWebResourceResponse` (`webview2/mod.rs:1226`).
- `renderer_message` (`ipc.rs:507`) runs `decode_strict` (`process_requests.rs:4994`) into a full `serde_json::Value` tree.
- In the paths read, only the reply path scales with a 10,000-entry reply.
- No product object keeps a reply. `pending` holds only senders (`ipc.rs:231`), and `deliver` removes the sender.
- Bounded buffers: a request body above `PUBLIC_REQUEST_BYTES` 2 MiB is refused (`ipc.rs:330`, `:335`). At most `QUEUED_CHUNKS_PER_STREAM` 8 chunks of 64 KiB wait (`process_requests.rs:2963`). Git output uses one 64 KiB buffer per stream (`process_requests.rs:4389`) and one frame per chunk (`:4431`), written synchronously under a mutex (`service.rs:1370`).
- No global allocator and no allocator crate. The release manifest has no `heapType`, so the shell uses the NT process heap with no segment heap opt-in.
- Action 3 handlers (`src/git-service/revert.ts` `runRevert`, `:921`):
  - `indexPublish`: once, before the working writes (`revert.ts:888`, `:904`). Shell `index_publish` (`process_requests.rs:1883`), one walk.
  - `fileReplace` `working`: one request per written file (`revert.ts:1023`, `:1031`; `native-runner.ts:519`). Shell `file_replace_working` (`process_requests.rs:1612`), one walk each (`spawn_walk`, `:3230`). The content is at most `REVERT_FILE_BYTES` 2,117,152 bytes (`schema.rs:37`).
  - `tempRemove`: one request per Git temporary file that no write consumed (`revert.ts:984`, `:988`). Shell `temp_remove` (`process_requests.rs:1779`).
  - `fileFacts`: the review and the file checks (`revert.ts:186`, `native-runner.ts:343`). Shell `file_facts` (`process_requests.rs:3155`).
  - `fileDelete` permanent: only for `delete` writes, at most `FILE_FACT_ENTRIES` per request (`revert.ts:1176`, `:1184`). The analysis did not read whether the fixture has deletes.
- `shadow` is not on this path. It serves the 005 preview operations (`State.shadows`, `process_requests.rs:367`).
- Progress events are small. The shell accepts only typed events with two counters (`schema.rs:382`, `:398`) and emits them at once (`service.rs:367`).
- `State` (`process_requests.rs:343`) holds only IDs and small records. `inactive` is bounded to 256 (`:85`, `:4631`). `issued` holds IDs and never removes them. `calls` and `walks` entries are removed at the reply (`:3300`, `:3322`, `:4523`). Each walk drops the request content when it ends (`:1684`, `:1704`).
- The `static` and `thread_local!` items in `file_replace.rs`, `file_facts.rs`, and `file_delete.rs` are in test modules (`file_replace.rs:1138`, `file_facts.rs:1407`, `file_delete.rs:838`). `shadow.rs` has none.
- So no action 3 handler keeps a buffer, cache, or queue until a later request.

Two hypotheses for the kept memory [hypothesis]:

- (a) The NT heap keeps the freed blocks of the run-end transient committed. The next large transient reuses them, and a later free decommits them. T094 run 3 shows that the transient can also be returned at once.
- (b) A live object outside product code keeps the memory, for example the WebView2 host with the last response stream. The WebView2 docs do not say when the host releases the content stream.
- How to decide: take full dumps of `arbareto.exe` on the plateau of a high run and of a low run, with `cdb` in noninvasive mode (`-pv`, `.dump /ma`). Read them with `!address -summary` and `!heap` (`!heap -hl` lists the LFH entries too). Free committed heap of about 18 MiB means (a). Busy entries or private memory outside every heap mean (b).
- Not done. A dump run is not a valid B7 sample, because noninvasive mode suspends all threads of the target.

B7 retained, action 3 limit case, runs 1 to 10 (probe runs left out; MiB) [measured]:

| Log (local scratch) | Date | Copy (SHA-256 prefix) | Test change | Runs | Misses | Median | Min | Max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `f012-t046-rerun3/c.out` | 2026-11-28 | appcopy faa72c7c | committed test of the day | 10 | 0 | -24.4 | -43.5 | 7.4 |
| `f012-t046-fix/c.out` | 2026-11-29 | appcopy faa72c7c | committed test of the day | 10 | 0 | -50.1 | -84.1 | 12.7 |
| `f012-pkg-low/full-green.out.log` | 2026-11-30 | C 19559c54 | round 2 full run | 10 | 0 | -24.3 | -93.4 | 11.7 |
| `f012-pkg-low/ctl-t075.out.log` | 2026-11-30 | C 19559c54 | T075 control, RUNS 2 | 2 | 0 | -8.2 | -16.7 | 0.4 |
| `t075-diag/runA.out.log` | 2026-12-03 | m1 7eb1c34a | old marking walk | 10 | 0 | -12.8 | -56.8 | 3.8 |
| `t075-fix/check.out.log` | 2026-12-03 | m2 da554524 | IPC counter control, RUNS 1 | 1 | 0 | -29.2 | -29.2 | -29.2 |
| `t075-fix/full.out.log` | 2026-12-03 | m2 da554524 | T075 run | 10 | 0 | -15.5 | -50.2 | 19.2 |
| `t075-open/open1.out.log` | 2026-12-03 | m2 da554524 | scratch copy, extra probe at run 5 | 9 | 0 | -24.6 | -178.8 | 27.9 |
| `t075-open/open2.out.log` | 2026-12-03 | m2 da554524 | scratch copy, extra probe at run 2 | 9 | 0 | -31.0 | -129.7 | 15.3 |
| `t094/limit.out.log` | 2026-12-03 | m3 22628972 | T094 run | 10 | 2 | 18.1 | -20.2 | 47.5 |

Separate, because T098 changes a B7 condition (`Network` off in the after window):

| Log (local scratch) | Date | Copy (SHA-256 prefix) | Test change | Runs | Misses | Median | Min | Max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `t098/limit.out.log` | 2026-12-03 | m3 22628972 | T098 | 10 | 0 | -0.2 | -36.3 | 24.1 |

- The 81 runs are the sum of the Runs column of the first table.
- Left out: `b7-gc` (forced GC) and `b7-retention` (3-run diagnosis).
- The rerun3, fix, and runA tests are the committed tests of their day by R7, not by a new check. The open1 and open2 tests were scratch copies.
- R7 "B7 margins (2026-12-03)" records no copy for the rerun3 log. The `b7-shell` analysis gives appcopy faa72c7c.
- Only the T094 session missed. The two m3 sessions have the highest medians (18.1 and -0.2 MiB).
- One session (T094) ranges from -20.2 to 47.5 MiB against the 32 MiB budget.

Not proven:

- Which reply crosses the shell at the run end, and its size. The candidate is the post-run status read: it ends in the same sample as the step. [hypothesis]
- Why runs 0 to 3 never keep the rise.
- Heap retention against a live object (hypotheses (a) and (b)).
- The service share. T094 run 3 was a service miss, not a shell miss: shell -2.2 MiB, service +25.9 MiB (R7 "B7 margins (2026-12-03)").
- The commit of the m3 build.

Scope: these facts cover the 30 s B7 interval only. T075 (the drift over a session) stays open, and this section does not cover it.

### Post-T048 product review (2026-12-03)

- Scope: the product code (`src`, `src-tauri`) from the base 685c9ee0 to 8508d20b. Base source: R7 "T048 independent review" and tasks.md T048. This review closes analyze finding D1 of 2026-12-03.
- Commits: 16 non-merge commits and the merge 3a2e159c (main 61493bc5). The merge brings one net product change: `src-tauri/src/file_replace.rs` (3a8d6df8).
- The 16 commits: cf7df6f1 (T048 fix), aa74bb62 (T055, T074), 3a82d7a4 (T069), 933a6ad4 (T087), 3e0cd384 (T088), 585af3c5 (T087 to T089), 310ed80f, 9c616921, and 2ae7eb0a (ports of 933a6ad4, 3e0cd384, and 585af3c5), fa2859e2 (T090), 3a8d6df8 (008 T092), cb3950e5 (port of fa2859e2), 62108a98 (T092), f6848e94 (T073), 470a610f (T091), and d50c4c03 (T093). The four port commits have the same effect as their 012 originals.
- No commit had its own review record. This review covers all of them.
- Method: `ponytail-review` on the full product diff and on the callers of the revert outcome logic, `foldFiles`, `rename_as`, `PatchView`, `ViewCommitDetails`, and `historyFit`. `web-design-guidelines` on the UI diff hunks. The reviewer ran no test, no build, and no app.
- Result: no critical, high, or medium defect. Two LOW findings (confirmed) and three suspicions (not verified).
- Destructive paths, with explicit safety scrutiny: no finding. cf7df6f1 holds back the delete of an entry whose write got no `replaced` reply. A missing reply also sets `failure` or `stopped`, so no delete goes out. `failureOf` gives `MALFORMED_GIT_OUTPUT` for a `WORKBENCH_UNAVAILABLE` without a reason; before, it guessed `path`. aa74bb62: `foldFiles` names the file by the path with a reply code, and the checkout loop stops at `writable.length`. 3a8d6df8: `rename_as` sizes its buffer to at least `size_of::<FILE_RENAME_INFORMATION>()`, and the `unsafe` block stays sound.
- No heuristics: the revert-path decisions use shell reply results, Git exit codes, index entries, and digests. Security: no new process spawn, no new service input, and no logging change.
- LOW 1 (confirmed): the test-only copy of `rename_as` in `mod revert_facts` keeps the old buffer length. tasks.md T099.
- LOW 2 (confirmed): `src/frontend/layout/profiles.ts` copies the tab row height (32) and the diff line height (20) into `changesDockMin`. tasks.md T100.
- Suspicion 1 (not verified): `Workbench.tsx` `detailsTab` survives a commit change, a repository switch, and a profile change. Before T088, the tab went back to Commit on each remount.
- Suspicion 2 (not verified): `PatchView.tsx` `contain: strict` gives the diff scroller zero intrinsic size. Both callers give it a `flex min-h-0 flex-1 flex-col` parent. An ancestor that sizes to its content would show a 0 px diff. The packaged layout tests of T087 to T093 passed.
- Suspicion 3 (not verified): `historyFit` reserves two band rows when one notice row shows. This is the stated T093 bound. Record only.
- Suspicion 1 check (2026-12-03, read only): no requirement sets the details tab after a remount. 005 spec FR-005 sets only the two constrained tabs "Commit" and "Changes", and no 004, 005, or 012 rule names the tab after a commit, repository, or profile change. The user accepted on 2026-12-01 that the tab survives a remount (R7 "User decisions (2026-12-01)", item 8e). R7 "T088" names the remounts: a blame round trip, a non-commit row, and a profile switch. That record does not name a commit change or a repository switch. No task row.

### T099 run (2026-12-03)

- Callers: the copy was the private `fn rename` of `mod revert_facts` in `src-tauri/src/file_replace.rs`. Its only caller was the `replace` probe. The other test module imports from `revert_facts` by name, and its list does not hold `rename`.
- Fix: the probe calls `rename_as` with `FileRenameInformationEx` and `FILE_RENAME_POSIX_SEMANTICS | FILE_RENAME_REPLACE_IF_EXISTS`. The copy and its unused `FILE_RENAME_INFORMATION` import are gone. The new test `t099_the_probe_renames_to_a_one_unit_name` runs the `replace` probe on the 1-character name `a`. It expects the step `renamed` and the new bytes.
- Control (l10 at 7fde14e3 with the new test, the old copy still in place, filter `t099`): the new test is red with the step `rename` and the status 0xc0000004. A scratch test in the same run renamed a temporary file to `a` through the old copy: 0xc0000004, and no file `a`. Through `rename_as` to `b`: 0x00000000, and file `b` exists. The scratch test is removed.
- Green run after the fix: `cargo test --locked --manifest-path src-tauri/Cargo.toml file_replace` gave 41 passed, 0 failed, 7 ignored, with the new test green. `cargo check --locked --manifest-path src-tauri/Cargo.toml --all-targets`: exit 0. `rustfmt --check --edition 2024` on the file: exit 0.
- Origin: in both runs, cargo printed `Compiling arbareto v0.1.5` from the l10 `src-tauri` folder. Cargo prints no harness `ORIGIN` line. Each run started through the test gate.

### T058 rerun (2026-12-03)

- Checkout: l10 at 7fde14e3 with the T099 change (test code only). The run started through the test gate. All 964 `ORIGIN` lines name the l10 checkout. `typecheck` and `export:schemas --check` print no `ORIGIN` line.
- `bun run typecheck`: exit 0. `bun run export:schemas --check`: exit 0.
- `bun run test:contracts`: 7,283 pass, 37 skip, 0 fail.
- `bun run test:fast`: exit 0. Parallel group: 151 files, 7,341 pass, 37 skip, 0 fail. Serial group: 1 file, 109 pass, 0 fail.
- Control: `history-cherry-pick-lines` removed from `HISTORY_REVERT_ACTIONS` in `src/contracts/envelope.ts`. `test:contracts` turned red: 7,278 pass, 37 skip, 5 fail. The failed cases: two `history-pick-contract` cases of contract Δ3 (the forward run lists files by `fileId`, and the stale forward run), the exported schema check, and the vectors `valid/history-pick-run-result-lines.json` and `invalid/history-pick-run-result-lines-two-files.json`.
- Restore: the original bytes were written back. `git diff` on `envelope.ts` was empty. `test:contracts` then gave 7,283 pass, 37 skip, 0 fail.
- This closes analyze finding F10 of 2026-12-03.

### T072 trace (2026-12-03)

- Result [measured]: the first-key cost is not a style or layout pass. The Clear filter button does not cause it.
- Cause [measured]: the focus of the filter opens its Tooltip (`HistoryFilter.tsx:60-93`, Base UI, provider delay 0). The first Tooltip popup paint on a new WebView2 profile needs about 11 new Graphite (Dawn D3D11) render pipelines. FXC compiles them (`CompileShaderFXC`) on GPU worker threads, about 120 to 180 ms of CPU time. One GPU raster flush of that frame blocks 60 to 70 ms. The key frame waits behind it, so Event Timing gives the key 72 to 88 ms.
- Cache [measured]: the compiled pipelines persist in the profile, in `webview2/EBWebView/GPUPersistentCache/DawnGraphiteCache` under `ARBARETO_PROFILE_ROOT`. A second session on the same profile compiles 0 shaders. Its first key costs 32 ms, with one 24 to 25 ms GPU task.
- Harness [code]: the packaged harness gives each app session a new profile (`appEnv(fixtureDir(...))`, `history-revert-perf.test.ts:337`). Thus every harness session pays the cold compile. A user with a kept profile pays it once per profile.
- Old reading [measured]: the long animation frame (LoAF) of the key has `num_scripts` 0 and `StyleAndLayout` 0.10 ms. A LoAF with no script reads as "style and layout only". This explains the fault 2 text in R7 "T046 harness faults".

Method:

- Build: the m3 app-folder copy, `arbareto.exe` SHA-256 22628972cdef6e32f3be090cf35dcadd6bf1d5e698aea0fef957bd9ceb5b936a, the same before and after. `ORIGIN` and every CIM `ExecutablePath` name `%LOCALAPPDATA%\arbareto-012-m3\arbareto.exe`. The installed `arbareto.exe` stayed unchanged (SHA-256 CB12F5BB0AA2B1A30002994ACF98A50AC2C8B529079DA0C223AAABE56FCB2106, before and after).
- Fixture: a local scratch repository with 300 commits. Probe: CDP Tracing on the page target, categories `devtools.timeline`, `invalidationTracking`, `blink.debug`, `gpu`, `gpu.dawn`. About 19 app sessions of about 15 s each.
- CSS checks: one session hides the Tooltip popup (`display: none`). One session hides the focus outline (`:focus-visible { outline: none }`). One session sets both.
- Trust: other-agent cargo builds ran from 18:02 to 18:10. The sessions gpu-1, repeat-1, and repeat-2 of that time are not trusted. Batch 4 holds the test lock for the whole batch and repeats them.
- Logs: local scratch `t072`.

Trace of idlefocus-1 (batch 4 confirms) [measured]:

- Key 1 main thread: keydown 1.07 ms, input handler 1.99 ms, `UpdateLayoutTree` 0.46 ms (4 elements), `Layout` 0.20 ms (19 dirty of 530). The Clear button span paints in 0.01 ms.
- LoAF `AnimationFrame` 56.02 ms, `num_scripts` 0, `AnimationFrame::StyleAndLayout` 0.10 ms. Event Timing keydown 70.95 ms.
- `CrGpuMain` GPUTask 60.7 ms starts 3.2 ms before the keydown, right after the focus-frame paint. Inside: `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush` 62.8 ms, 14 to 16 `DeviceBase::APICreateShaderModule`, 7 `APICreateRenderPipelineAsync`, 11 `GpuPersistentCache` loads and stores.
- `ThreadPoolForegroundWorker`: `CompileShaderFXC` x11 = 120 ms, `CreatePipelineAsyncEvent::InitializeImpl` x7 = 139.7 ms.
- Shader labels: CoverBoundsRenderStep (SolidColor Src; LocalMatrix BlendCompose; $1DBlur16), AnalyticRRectRenderStep + SolidColor SrcOver, PerEdgeAAQuadRenderStep (+ LocalMatrix image), CoverageMaskRenderStep + AnalyticClip, BitmapTextRenderStep[Mask].
- A Tooltip popup exists 300 ms after focus in every session (`[data-slot=tooltip-content]` count 1).

Costs per session [measured]. Event Timing duration in ms; null = below 16 ms; FXC = `CompileShaderFXC` count near the first focus:

| Session | Setup | Key 1 | Key 2 | Esc | Refocus key | FXC |
| --- | --- | --- | --- | --- | --- | --- |
| base-1 | 4 s idle, focus, 1 s wait, key (trace after focus) | 16 | 16 | - | - | n/a |
| fast-1 | key right after the rows show | 88 | 16 | - | - | n/a |
| idlefocus-1 | 3 s idle, focus, key at once | 72 | 16 | - | - | n/a |
| idlefocus-2 | same | 72 | null | - | - | n/a |
| batch4-1 share | new shared profile, cold | 80 | null | 16 | null | 11 (138 ms) |
| batch4-2 share | same profile, 2nd session | 32 | null | 16 | null | 0 |
| batch4-3 share | same profile, 3rd session | 32 | 16 | null | null | 0 |
| batch4-4 focuswait | focus, 1 s wait, key | 16 | null | - | - | 13 (158 ms), GPU task at -1,004 ms |
| batch4-5 focuswait | same | 16 | 16 | - | - | 11, GPU task at -1,004 ms |
| batch4-6 focuswait | same | 16 | 16 | - | - | 11, GPU task at -1,002 ms |
| batch4-7 notip | Tooltip popup `display: none` | 16 | 16 | - | - | 1 (4 ms), no long GPU task |
| batch4-8 nooutline | `:focus-visible { outline: none }` | 88 | null | - | - | 15 (183 ms) |
| batch4-9 both | both styles | 24 | 16 | - | - | 2 (5 ms), no long GPU task |
| batch4-10 otherfirst | script focus on a match button first | 72 | 16 | - | - | 11 |

- Focus, then wait 1 s [measured]: the compile runs about 1 s before the key. Key 1 costs 16 ms. The Clear button mounts in these sessions too, so a pre-mounted Clear button does not move the cost.
- CSS checks [measured]: with the Tooltip popup hidden, 1 compile and key 1 16 ms. With only the focus outline hidden, 15 compiles and key 1 88 ms. The Tooltip popup causes the compile, not the focus outline.
- Idle after Escape [measured]: a refocus after Escape, blur, and 3 s idle compiles nothing, and the key stays below 16 ms. The cost occurs once per GPU process and profile, not once per idle period.
- otherfirst [measured]: a script focus on a button is not `:focus-visible` there. It opens no Tooltip and does not warm the cache.
- fast-1 [measured]: it adds a second, unrelated delay. The repository open work still runs (a `Response.json` promise task of 26.9 ms; DOM nodes grow from 142 to 414).

Decision:

- No product change in `HistoryFilter.tsx:94-98`.
- Product option not taken: paint one hidden Tooltip at startup to compile the pipelines early. It hides a one-time GPU compile but adds startup work. A kept profile already caches the result. Only a user decision can take this option.
- Test side: keep the T046 warm-up. The warm-up step is the focus of the filter (it opens the Tooltip), not the typed "x".
- Proof path: a DOM test cannot prove this, because happy-dom and Bun have no GPU. A packaged check on a new profile can trace the focus of the filter and assert `CompileShaderFXC` above 0. It can then assert 0 compiles and Event Timing below 16 ms for the first key after the warm-up. It can also assert 0 compiles in a second session on the same profile.

Not proven:

- [hypothesis] The 200 ms frames of the cold SC-005 window at 1,000 files (R7 "T046 harness faults"). That probe focuses the filter during a busy review or run, so the same compile can run under load. Not traced.
- [hypothesis] Which Tooltip part needs which pipeline. `$1DBlur16` suggests a shadow or blur. The rotated arrow suggests `PerEdgeAAQuadRenderStep` with a local matrix.
- [hypothesis] The exact disk-cache key. A WebView2 runtime change or a GPU driver change can start a new compile.
- [hypothesis] Hover against focus. No session opened the Tooltip by hover. A hover open can pay the same compile. Not measured.

### User decisions (2026-12-03)

This section records the user's decision. On 2026-12-03 the user read the recommendations of this log and wrote: "do your recommendations". For 012, this approves the items below.

- B7, option A: an explicit product trade-off under constitution VII (line 71). The SC-010 B7 retained budget becomes: "the median of runs 1 to 10 keeps at most 32 MiB 30 s after a revert of 10,000 files, and no run keeps more than 64 MiB". The method and the windows do not change (`tests/windows/perf-memory.ts` `growth`). Run 0 keeps its first-run bound of 164 MiB. The peak budgets (320 MiB; run 0: 400 MiB) do not change.
- B7: the T098 test change is reverted. B7 keeps the method that the session statistics of R7 "B7 shell share and session statistics (2026-12-03)" come from.
- T075, metric (a): the drift is the run 10 baseline minus the run 0 baseline. Run 10 is the last run without the FR-048 probe (R7 "T075 open points (2026-12-03)"). The 339 MiB bound stays.
- T093: accepted (the band cap rule).
- T096: yes. The cap rule also applies in the wide and narrow profiles.
- T097: yes. The compact constrained Dock minimum goes up to 64 px.
- New task T101: a keyboard range over N file rows starts one preview read per range, not N. No timer debounce. Source: the marking walk of R7 "T075 diagnosis (2026-12-03)" sends about 20,000 IPC calls per cycle.
- T072: the option "pre-paint a hidden Tooltip" is not taken (R7 "T072 trace (2026-12-03)").
- T066: the user reviews the texts before the 012 merge into main. Done on 2026-12-03, see "Text review" below.
- SC-012 contrast: the user runs a real Windows contrast theme together with the T045 text-size runs.
- The 012 product stays frozen at the merge candidate (app-folder copy m3) until the merge. T096, T097, and T101 change product code, so they go on a follow-up branch after the merge.

Test change (`tests/windows/history-revert-perf.test.ts`, the limit loop of action 1 and action 3; `tests/windows/perf-memory.ts`):

- `b7Verdict` takes the retained values of runs 1 to 10 in MiB. It refuses with `B7VerdictError` unless it gets exactly 10 finite numbers. `tests/contracts/b7-verdict.test.ts` covers it with the T094 session values.
- Each run still logs its B7 line. Runs 1 to 10 have no retained assert of their own. After run 10, before the probe run 11, one `B7 verdict` line logs the median, the max, and the result, and a failed verdict fails the case. Run 0 keeps its own assert. Every run without the FR-048 probe keeps the peak assert.
- The T075 line logs the run 10 drift against the 339 MiB bound, and the run 11 drift without a bound.

Arithmetic on the table of R7 "B7 shell share and session statistics (2026-12-03)", not a new run: the six sessions of the first table with 10 counted runs pass the new rule. The highest median is 18.1 MiB, and the highest max is 47.5 MiB (the T094 session). The sessions with 1, 2, or 9 counted runs have no verdict, because `b7Verdict` needs exactly 10 values. These logs do not close T095. T095 needs one new standard-method session on copy m3 (tasks.md T095).

Text review (2026-12-03):

The user reviewed the T066 boards (local scratch `f012-mockup/t066/review.html`) and wrote: "texts OK with your recommendations". This approves every 012 text: the 74 keys of the old `PENDING` list (84 forms) and the board 1 to 9 texts. Nine changes come with it. `history-revert-text.ts` now holds one `APPROVED` list. plan.md D11 holds the same texts.

1. "Arbareto changed nothing." goes before the remedy in each refusal that lacks it: `binary` (action 1 and action 3), `merge-attribute` and `merge-renormalize` (both directions), `nested-repository` (at the end, as in the `unstaged-changes` rename text), and `shallow`. The selection reasons keep the 008 form without the sentence: the folder texts, the limit, "No hunk is selected.", and the lines texts of an added, deleted, or renamed file. The 008 texts of the same slots (`FOLDER_REASON`, `UNSTAGED_LIMIT`, `NO_HUNK`, `LINE_REVERT_TEXT`) do not have it either.
2. A mixed outcome of a files run names the done files with the word of the action: "reverted" (action 1), "applied" (action 3), "reset" (actions 2 and 4). Example: "2 files applied. 1 file not changed."
3. The refusal heading names the action kind: "Revert is unavailable.", "Reset is unavailable.", "Cherry-pick is unavailable." The typed action value decides the name (`unavailableText`), never the item label.
4. The folder row keeps the one-file labels. No change.
5. The action 4 text is "Arbareto sets each file to its version in this commit, in the index and in the working file. All other changes to these files are lost."
6. A `<k>` line with `<k>` = 1 uses a one-file form with "it". The count decides the form. Example: "This commit added 1 of these files. Arbareto deletes it." The renamed lines also use the singular nouns: "moves it back to its old path", "moves it to its new path", and "writes only the new path. The old path stays."
7. The `shallow` text gets the next step: "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again."
8. A refusal list cannot print a path twice. Only `nothing-to-revert` has a one-file text that names the file and is not in `NAMES_FILE` (`history-revert-text.ts`). The service never puts it in a `files` list: the list gets only the row reasons of `history-revert.ts` (the `reasons.push` calls after `mergeRow` and `binaryReasons`), and `nothing-to-revert` returns the whole-set refusal without `files` (step 9). The contract `RevertRefusedFile` reason enum (`envelope.ts`) does not hold `nothing-to-revert`. No code change.
9. "This commit is already in the history of the current branch." stays.

The reply names the texts. It does not name the S and Shift+S keys or the decision on the general path list for deletes above 1 MiB (spec FR-025). Confirmed by the user on 2026-12-04 ("do recommendations").

User decision (2026-12-04): the user wrote "do recommendations". This confirms the S and Shift+S keys (spec FR-066) and the general path list for deletes above 1 MiB (spec FR-025). Spec Session 2026-12-04 records both points.

### T085 partial rerun (2026-12-03)

- App: the m3 app-folder copy `%LOCALAPPDATA%\arbareto-012-m3\arbareto.exe`, SHA-256 22628972cdef6e32f3be090cf35dcadd6bf1d5e698aea0fef957bd9ceb5b936a. `ORIGIN` and the CIM `ExecutablePath` of each run name this copy. The installed `arbareto.exe` kept SHA-256 CB12F5BB… before and after.
- Gate: one lock for the runs. Each run started after a quiet check (CPU average at most 4.8 %).
- Log: local scratch `t085-0312`.

| Command | Result | Minutes |
| --- | --- | --- |
| `revert-perf`, `-t "on the 1 MiB file with a 2,000-line diff"` | 1 pass, 0 fail | 2.7 |
| `commit-menu-perf` (full) | 8 pass, 0 fail | 53.6 |
| `revert-perf` (full) | 6 pass, 0 fail (bun summary; the driver stopped before the exit code) | 128.9 |

- `commit-menu-perf`: the M-R case is green now (the T087 fix). Medians against the budgets: Hard 3,666 ms (4,000), Cherry-pick 770.2 ms (2,000), Revert 704.5 ms (2,000), Abort 462.8 ms (2,000), Continue 807.0 ms (2,000), detached checkout 2,242 ms (4,000). The other medians held: SC-010a p95 27.8 ms (100), SC-010b 21.5 to 251 ms (300), SC-010c 744.4 ms (1,000), the M SC-010d cases 592.4 to 710.5 ms. The 101 Windows SC-011 windows held: p95 at most 88 ms, max at most 104 ms, `late` 0.
- `revert-perf`: the 1 MiB case passed in the full run and alone. SC-007 medians: text file 25.9, 294.9, and 996.1 ms; hunk 30.4, 302.3, and 911.8 ms; lines 31.0, 311.8, and 1,171.6 ms. 100 files 2,965.3 ms (4,800); 1,000 files 16,212.3 ms (30,000); 10,000 files 208,150.9 ms (330,000); WSL 1,000 files 240,301.0 ms (322,000). The user was active on the PC during this file.
- Not run: `inspection-perf`, `remote-delete-perf`, `spelling-perf`. The coordinator stopped the batch because the user was active on the PC.
- T085 stays open.

WSL record lines [code]: several WSL lines print medians far above the budget in their text, and the case still passes. Example: SC-010b WSL Check out 1,394.8 ms and Reset 1,704.5 ms against "(budget 300)"; SC-010d WSL Hard 9,301.4 ms against "(budget 4000)". This is the recorded decision of feature 010: the WSL times of SC-010b and SC-010d are recorded with no budget (010 spec.md "The WSL times of SC-010b and SC-010d on Ubuntu-26.04 (10 + 1 runs) are recorded, with no budget."; 010 research.md "These WSL values are records, not failures."). The three WSL cases of `commit-menu-perf.test.ts` have "no budget" in their titles and print `RECORD` lines. No new task. Open observation: the record lines still print the Windows budget as "(budget N)".

### T095 session on m4 (2026-12-03)

Result: the one standard-method session of the action 3 (S) limit case passed under the B7 rule of 2026-12-03 (R7 "User decisions (2026-12-03)"). 1 pass, 0 fail, 84.9 min. The result stands. It gets no rerun (user decision 2026-12-03, B7 option A).

- Checkout under test: l9 at 329bd035, the 012 head with the texts that the user approved on 2026-12-03 (R7 "Text review (2026-12-03)").
- App: the m4 app-folder copy `arbareto-012-m4` (`arbareto.exe` SHA-256 0e4a0c2cea9adc97080df9b6e3bfdc55d7d7f3565e86789fcb3180b58ee54a03). The `ORIGIN` lines of the dry run and the limit run name this copy. The CIM `ExecutablePath` of both runs names it too. The installed `arbareto.exe` kept SHA-256 CB12F5BB… before and after.
- Start: the quiet check was green (CPU average 5.8 %, MsMpEng average 0.4 %, 14.63 GB free). The user was idle during the whole run (86 samples, idle 6,645 to 11,747 s). The start idle check of the driver had a tick-arithmetic bug. A correct `GetTickCount` check gave 6,618 s idle at the start.
- Log: local scratch `t095-m4` (`results.md`, `runs.txt`, `split.txt`, `limit.out.log`).

B7 verdict line (`limit.out.log`):

```text
OBSERVATION T046: B7 verdict: median 1.6 MiB, max 10.9 MiB, pass true; action 3 (S) limit runs 1 to 10, budgets: median 32 MiB, max 64 MiB; retained MiB [7.6,-5.1,4.5,-15.7,2.6,7.1,10.9,-5.6,0.7,-25.7]
```

T075 drift line (`limit.out.log`):

```text
OBSERVATION T046: T075 action 3 (S) limit: before5sMedian drift run 10 minus run 0 131.7 MiB, test bound 339.0 MiB; drift run 11 minus run 0 262.2 MiB, no bound; baselines MiB [791.3,850.1,866.5,895.1,899.8,905.6,917.1,931.5,934.2,926.6,923,1053.5], IPC calls per run [91,90,92,93,93,92,90,92,93,95,91,91], read_commit_file per run [2,2,2,2,2,2,2,2,2,2,2,2], cancel per run [1,1,1,1,1,1,1,1,1,1,1,1]
```

- B7: median 1.6 MiB (budget 32 MiB), max 10.9 MiB (budget 64 MiB). Pass.
- T075: the run 10 drift is 131.7 MiB against the 339 MiB bound. Pass. The run 11 drift is 262.2 MiB; the test logs it with no bound.
- Other budgets: B4 median 229,626.5 ms (282,000). B6 Cancel to the first state, median 20.6 ms (1,000). B6 Cancel to the outcome, max 279.9 ms (5,000). Run 0 growth from the median 200.9 MiB (400). Run 0 retained 39.7 MiB (164).

Not checked (recorded only, no conclusion):

- The shell share of the retained value (`split.txt`) is -3.5 to +2.0 MiB in runs 0 to 5. From run 6 it is +15.9 to +20.6 MiB in each run (run 11: +22.0 MiB).
- The run 11 drift of 262.2 MiB.

### T085 runs on copy m4 (2026-12-04)

Result: all three open T085 files ran on copy m4. `remote-delete-perf` is green. `inspection-perf` and `spelling-perf` are red on real budgets. No budget changes. T085 stays open.

- App: the app-folder copy m4 `arbareto-012-m4` (l9 329bd035, with the T087 fix), `arbareto.exe` SHA-256 0e4a0c2c…. Each run printed `ORIGIN` with copy m4. The CIM `ExecutablePath` of the first app of each run named copy m4.
- The installed `arbareto.exe` kept SHA-256 CB12F5BB… before and after each file. No process showed the installed path.
- Log: local scratch `t085-m4` (`results.md`, `watch.txt`, `session*.out.log`).

| Command | Result | Minutes |
| --- | --- | --- |
| `remote-delete-perf` (full) | 7 pass, 0 fail | 14.4 |
| `inspection-perf` (full) | 9 pass, 1 skip, 1 fail | 14.1 |
| `spelling-perf` (full), attempt 3 | 87 pass, 1 skip, 2 fail | 117.1 |

- Skips: `inspection-perf` "001 capture check" (missing capability `live-input`). `spelling-perf` "FR-028 during a download" (missing capability `network-download`).

Red windows:

```text
OBSERVATION T061: SC-009 the permanent Delete of 1,000 files: 27 inputs, 15 below 16 ms (null), 0 late, p95 240 ms, max 256 ms, durations [256,240,160,104,56,24,null,16,16,16,null,null,null,null,null,null,null,null,16,16,null,null,16,null,null,null,null]
OBSERVATION T042: FR-028 a 64 KiB round: 1 inputs, 0 below 16 ms (null), 0 late, p95 136 ms, max 136 ms, durations [136]
OBSERVATION T042: FR-028 a Ukrainian load: 9 inputs, 6 below 16 ms (null), 0 late, p95 288 ms, max 288 ms, durations [288,184,96,null,null,null,null,null,null]
```

- `inspection-perf` Q32 SC-009: the red window is "the permanent Delete of 1,000 files" (target p95 100 ms). The case is the same as before, but the window is different.
- On m4, "the name-case preview" window held: 20 inputs, p95 72 ms, max 168 ms. That window was red on the installed app (p95 176 ms), copy D (p95 200 ms), and f017 (160 ms). See R7 "T085 runs (2026-11-30 to 2026-12-01)".
- It was also red on rc2 (p95 104 ms), see 007 research.md "Other tests/windows files on rc2 (2026-12-02)".
- `spelling-perf` Q27 FR-028 "a 64 KiB round": 136 ms (target p95 100 ms). The installed app had 128 ms, f017 had 224 ms.
- `spelling-perf` Q27 FR-028 "a Ukrainian load": p95 288 ms, max 288 ms. The installed app had p95 312 ms, f017 had 280 ms.
- Not run: the `inspection-perf` "open of 100,000 untracked rows" window and the `spelling-perf` "a suggestion list" window. An earlier window of the same case failed first. The log has no `OBSERVATION` line for either window.

`remote-delete-perf` budget lines (cut after the warm-up value):

```text
OBSERVATION T020: SC-009a p95 14.9 ms (budget 100), every-open max 20.9 ms (budget 500); right-click p95 14.9 ms, Shift+F10 p95 14.1 ms
OBSERVATION T020: SC-009b remote: counted [248.7,249.3,250.3,246,273.9,248.4,245.5,241.9,245.4,279.1] ms, median 248.6 ms (budget 500), every-run max 279.1 ms (budget 1000), warm-up 244.3 ms; …
OBSERVATION T020: SC-009c remote only: counted [663.6,689.2,704.7,670.5,706.2,684,840.2,735.4,673.5,624.8] ms, median 686.6 ms (budget 1500), every-run max 840.2 ms (budget 3000), warm-up 710.5 ms; …
OBSERVATION T020: SC-009d combined: counted [884.2,912.5,853.2,1051.4,833.5,972.6,998.9,910,757.2,876.2] ms, median 897.1 ms (budget 2000), every-run max 1051.4 ms (budget 4000), warm-up 808 ms; …
```

Run notes:

- `spelling-perf` attempt 1 is not valid. `ARBARETO_DICTIONARY_CACHE` was not set, so 87 cases skipped.
- The driver stopped attempt 2 at 04:19:08. It saw an `arbareto.exe` (pid 30528) with an empty CIM path. The process is not identified.
- Attempt 3 is the result. In attempt 3, seven `arbareto.exe` processes had an unreadable path for a short time. Each had the test's own bun process (pid 12116) as its parent.
- Five of them come from the process watch, two from the driver log. The driver read the path of the first one (pid 13120) as copy m4.
- 007 research.md records the same event in the rc2 G4 step: "v0.1.5-rc2 gate records (2026-12-01 to 2026-12-02)", "Gate steps".
- One lock held the dry run, `remote-delete-perf`, `inspection-perf`, and attempt 1. The lock was free between the `spelling-perf` attempts: 04:01:18 to 04:03:45 and 04:19:14 to 04:21:22.

### T045 user runs and the constrained tab fix (2026-12-04)

Result: the user runs at 150% and 225% Text size failed in the test, not in the app. A test-only fix in `toFile` selects the Changes tab in the constrained profile. The control run on copy m4 went from red to green.

- User runs (as the user reported them): 225% red and 150% red, both at `toFile` with "the file row f.txt has focus did not happen within 10000 ms". The contrast theme case at 100% was green.
- Cause: at 150% and 225%, `chooseProfile` in `src/frontend/layout/profiles.ts` gives `constrained`. At 150%, `headerRows` has no measured row count, so the profile is constrained at each size. At 225%, the height floors exceed 800 (investigator diagnosis, not measured here).
- In the constrained profile, `CommitDetails.tsx` shows the tabs Commit and Changes and opens on Commit. The Changes panel stays mounted, but it is `hidden` and `inert`. So `focus()` on the file row has no effect.
- At 100% the profile is wide and has no tabs, so the earlier 100% runs passed.
- Fix (`tests/windows/history-revert-packaged.test.ts` `toFile`): the test reads `data-profile` from the Workbench root. For `constrained`, it focuses the Commit tab and presses ArrowRight and Enter through CDP. Then it waits until the Changes tab is selected and its panel is shown. Base UI `Tabs.List` has `activateOnFocus` false by default, so Enter selects the tab. `wide` and `narrow` keep the old path. Another value fails the case.
- Control on copy m4 at 100% Text size: a scratch copy of the test set the CDP size to 900 by 760 before `toFile`. A width below 960 gives `constrained`. Case "R reverts the change": the old `toFile` failed with the error above (0 pass, 1 fail). The fixed `toFile` passed (1 pass, 0 fail).
- The real file at 100% on copy m4, filter "FR-045" (the four key cases and the IME case): 5 pass, 0 fail, 11 filtered out. The wide profile keeps the old path.
- Each run printed `ORIGIN` with l10 test files and copy m4 (`arbareto.exe` SHA-256 0e4a0c2c…). The CIM `ExecutablePath` of the first app of each run named copy m4. The installed `arbareto.exe` kept SHA-256 CB12F5BB… before and after.
- Open: the user reruns the cases at 150% and 225% Text size on copy m4.
- Log: local scratch `t045-fix`.

### T045 user reruns on copy m4 (2026-12-05)

Result: the user reruns at 225% and 150% Text size were red at `history-revert-packaged.test.ts:767`. The History row menu and its five items lay outside the window in the constrained profile. The contrast theme case did not start, because the test gate waited silently behind the test run of another session.

- Cause: in the constrained profile, the History file row is as wide as the window. `ActionMenu` opens a row menu at `inline-end` with a width of 300 DIPs.
- Cause: `DropdownMenuContent` set no collision avoidance. Base UI 1.9.0 gives a top-level menu `fallbackAxisSide: "none"`, so `flip` can only swap the left and right sides.
- Cause: no side fits, and Floating UI keeps the side with the smaller overflow. So the menu stays outside the window.
- Fix: `DropdownMenuContent` passes `collisionAvoidance` to the positioner. `ActionMenu` passes `fallbackAxisSide: "end"` for a menu at `inline-end`. When neither side of the row fits, the menu opens below the row, or above it. Floating UI 1.8.0 `flip` leaves the side axis only when every placement on that axis overflows on the side, so wide and narrow profiles keep the placement.
- DOM test: `workbench-views.test.tsx` "D16: a row as wide as the window gets the menu below the row" gives the row and the menu set sizes. A control without the prop turned it red (`inline-end`, not `bottom`).
- Open: the user reruns the cases at 150% and 225% Text size on a new copy with the fix.

### T045 user reruns on copy m5 (2026-12-05)

Result: 150% and the contrast theme were green. 225% was red at `history-revert-packaged.test.ts:767`, because the old check required every menu item inside the window at once. The test now checks each item when the keyboard highlights it. The final 225% rerun t045-225e was green.

- Copy m5: built from 40b16800, `arbareto.exe` SHA-256 28ebf22b….
- 225%: the row menu scrolled, and item 5 lay below the window.
- Static finding (investigator, not measured): at 225% no placement shows the whole menu. Its natural height is about 759 px in a window of about 800 px.
- Base UI 1.9.0 scrolls the highlighted item into view (floating-ui-react `useListNavigation.js`). So a scrolling menu stays usable by keyboard (spec SC-012).
- Rule: a menu taller than the space beside its row scrolls (004 plan.md D16 "Action menu").
- Test change: the text size case opens the row menu with Shift+F10 and moves with ArrowDown through the five items. For each item, the popup lies inside the window, and the item lies inside the popup and the window. Each step prints a `GEOMETRY` line with the popup, item, and row boxes, `data-side`, and the scroll values.
- Finding (probe on copy m5): after Shift+F10, the first item has the DOM focus, but no item has `data-highlighted`. The first ArrowDown highlights the first item. So the test presses ArrowDown for the first item only when no item has the highlight. It waits until the focused item and the highlighted item have the same label.
- Proof on copy m5 at 100% Text size, with temporary mutations: the 225% case ran at 100%, and CSS capped the menu at 120 px (`scrollHeight` 195, `clientHeight` 120). Sim: 1 pass, `scrollTop` went from 0 to 71.2, and each item was inside. Control with an empty `Element.prototype.scrollIntoView`: 1 fail, `scrollTop` stayed 0, and the last two items were outside. Log: local scratch `t045-scroll`.
- User rerun t045-225d (l10 head ab4e560a): red at `history-revert-packaged.test.ts:778`. Item 4 "Reset file to the version before this commit…" had a bottom of 555.375 px. The popup bottom was 555.1 px. So the item passed the popup bottom by 0.275 CSS px, at `devicePixelRatio` 1.25.
- Cause: Chromium `PaintLayerScrollableArea::ScrollIntoView` rounds the scroll offset to whole device pixels (`paint_layer_scrollable_area.cc`, `ToRoundedVector2d`). Item 4 needed 81.34 device px of scroll and got 81. Base UI 1.9.0 scrolls instantly with `block: "nearest"`.
- Test fix: an item edge can pass the popup edge by at most 0.5 device pixel, in each direction. The item check accepts this tolerance, `0.5 / devicePixelRatio` CSS px. Each `GEOMETRY` line now prints `dpr`.
- User rerun t045-150d (l10 head ab4e560a): green, 1 pass, 0 skip, 0 fail. The 150% menu did not scroll.
- Proof of the test fix on copy m5, with the 120 px menu cap of `t045-scroll` at 100% Text size and `devicePixelRatio` 1.25: sim gave 1 pass, 0 fail. Control with `m.scrollTop = 0` before each measure gave 1 fail, and items 4 and 5 were outside. Log: local scratch `t045-half`.
- User rerun t045-225e (2026-12-05 16:44, l10 head 1b48bb90, Text size 225%): green, exit 0, 1 pass, 0 skip, 0 fail. The run guard was true, and `appOrigins` was 1. `ORIGIN` named copy m5 (`arbareto.exe` SHA-256 28ebf22b…60ba8a). The installed `arbareto.exe` kept SHA-256 cb12f5bb…. WebView2 158.0.4370.45 and 158.0.4370.61 were present before and after.
- t045-225e item 4: `GEOMETRY T045: 225% menu item "Reset file to the version before this commit…" {"dpr":1.25,"popup":{"top":4.800000190734863,"bottom":555.0999879837036},"itemRect":{"top":284.125,"bottom":555.375},"side":"top","scrollHeight":847,"clientHeight":550,"scrollTop":64.80000305175781}`. The item bottom passes the popup bottom by 0.275 CSS px. The tolerance is 0.5 / 1.25 = 0.4 CSS px.
- t045-225e item 5: `GEOMETRY T045: 225% menu item "Reset file to the version in this commit…" {"dpr":1.25,"popup":{"top":4.800000190734863,"bottom":555.0999879837036},"itemRect":{"top":327.375,"bottom":554.75},"side":"top","scrollHeight":847,"clientHeight":550,"scrollTop":292.79998779296875}`. The item lies inside the popup.
- The `GEOMETRY` excerpts above omit the `left`, `right`, `row`, and `innerHeight` fields. The full lines are in the log.
- Host: Windows 11 Pro 10.0.26300 (UBR 9974), 64-bit (`AMD64`). Git for Windows 2.56.0.windows.2 (x86_64), Bun 1.4.4. The logs do not print the Windows build. A CIM query after the run gave it. The last boot was on 2026-11-11, before all m5 runs.
- T045 SC-012 on copy m5: t045-150d (150%), t045-225e (225%), and t045-contrastc (Windows contrast theme, `HCF_HIGHCONTRASTON` on, no emulation) are green. Logs: local scratch `t045-user`. The 150% and 225% runs did not record `--text-scale`. The attended 0.1.9 session reruns them with the RECORD line.

### 0.1.7 gate records and user decisions (2026-12-13)

- Source: the 0.1.7 gate logs in local scratch. App copy c4: `arbareto.exe` SHA-256 c35a6c7677c32bf7e75d20401a00c0333acdde574caf7308bdc021afe13a5e75, built from 14cd41d6. Every app `ORIGIN` line names app copy c4.
- T088 case of `tests/windows/inspection-packaged.test.ts` ("012 T088, spec FR-005: in the constrained profile …"): the active History row after the list shrinks in a constrained window.
  - Full file at 14cd41d6 (G3): fail at `inspection-packaged.test.ts:533`. Expected 79c2d646…, received 6af26253….
  - Full file at 2de1df73 (the test blob of the tag tree): 11 pass, 1 skip, 1 fail. The T088 case failed: expected c7f2e989…, received null.
  - Five targeted runs of the case at 2de1df73: 3 pass, 2 fail.
  - From the orchestrator's report: this is a product bug since v0.1.6 (T087 to T090), not a 0.1.7 regression. The fix is 15fcefe4 for 0.1.8.
  - Decision (user, 2026-12-13): 0.1.7 ships with this bug. The fix goes to 0.1.8.
- T046 B6 Cancel loop of `tests/windows/history-revert-perf.test.ts` (action 3, 10,000 files):
  - Full file at 346a1f96 on c4: 11 pass, 1 fail, 225.6 min. Action 3 failed with `CDP Runtime.evaluate gave no reply within 10000 ms`. The G4 run of 2026-12-12 hit the same error in action 1 and then the 120 min cap.
  - Cause (diagnosis runs, local scratch `b6-diag`): the loop marked the range with 9,999 Shift+Down presses. Each press sends one `readCommitFile`, and `latestRead` cancels the previous read. So one walk sends 10,000 reads and 9,999 cancels. The first `Runtime.evaluate` after the walk waited 6,622 ms to 8,926 ms in 33 of 33 walks. The CDP bound is 10 s.
  - A local build of tag v0.1.6 (not the release exe) gave 6,856 ms to 8,499 ms in 11 of 11 walks. So the wait is not a 0.1.7 regression.
  - Harness fix e6affbd7: the B6 loop marks the 10,000-file range with one Shift+Click, as the run loop does. The B6 measurement stays the same.
  - Full file at e6affbd7 on c4: 12 pass, 0 fail, 205.6 min. B6 action 1: stop median 20.1 ms (budget 1000 ms), outcome 30.0 ms to 39.9 ms (budget 5000 ms), 11 of 11 canceled. B6 action 3: stop median 19.6 ms, outcome 29.8 ms to 42.4 ms, 11 of 11 canceled. One Shift+R B1 run took 167.3 ms; its median of 10.6 ms passes. The test blob at HEAD equals the blob of e6affbd7.
  - Decision (user, 2026-12-13): the harness fix is merged for 0.1.7. The product fix goes to 0.1.8: `latestRead` cancels reads that were not accepted.

### 0.1.8 gate records and user decisions (2026-12-19)

- Source: the 0.1.8 gate logs in local scratch `v018-gate`. Freeze #4 31bb570b, app copy `arbareto.exe` SHA-256 e9c7500d… The 0.1.7 comparison copy is c4 (SHA-256 c35a6c76…). Every app `ORIGIN` line names the copy under test.
- G3 (2026-12-18): `history-revert-packaged.test.ts` 13 pass, 0 fail, 3 skip. `inspection-packaged.test.ts` 12 pass, 0 fail, 1 skip; the T088, T090, and T093 cases pass.
- G4 `tests/windows/history-revert-perf.test.ts`, first run: the driver stopped it at its 180 min cap in run 10 of the B7 loop of action 3 (S). 10 of 12 tests had results: 9 pass, 1 fail. The 0.1.7 full runs needed 205.6 min and 225.6 min. A rerun of the 2 open tests with a 300 min cap took 94.6 min: 1 pass, 1 fail. Total: 10 pass, 2 fail.
- B2, "actions 1 and 3 on 1 files" (budget 500 ms):
  - Gate run: R median 490.6 ms, S median 548.8 ms (fail). B1, B4, and B5 held.
  - Same day, c4: R 406.5 ms, S 415.0 ms. 0.1.7 release day: R 347.9 ms and 358.2 ms, S 367.0 ms and 342.4 ms.
  - Three alternated pairs on the same day: e9c7500d… R medians 524.3, 473.5, and 487.6 ms; S medians 506.3, 462.9, and 451.5 ms (1 of 3 runs red). c4 R medians 420.8, 410.7, and 427.8 ms; S medians 399.1, 413.0, and 400.5 ms (all pass).
  - Probe (untracked test, gate order): e9c7500d… R 469.3 ms, S 527.9 ms; c4 R 406.4 ms, S 409.4 ms. Plain order: e9c7500d… R 425.3 ms, S 423.6 ms; c4 R 397.9 ms, S 420.3 ms. Only 0.1.8 pays for the gate order.
  - Proven part: at the key press after F5, `list_remotes` and `review_submodules` hold both workspace read slots. `review_workbench` waits for them, about 40 ms in the low runs.
  - Not proven: the cause of the high runs.
  - Decision (user, 2026-12-19): waive B2 to 0.1.9 (plan.md "Budgets", tasks.md T103).
- B7, "action 3 (S) on 10,000 files" (budget: retained median 32 MiB, max 64 MiB):
  - Rerun: retained values [43.9, 11.4, 24.6, 21, 41.4, 34.6, 35.8, 12.1, 41.5, 50.4] MiB. Median 35.2 MiB (fail), max 50.4 MiB (pass).
  - The first gate run on the same app copy gave a median of 15.6 MiB over runs 1 to 9. Action 1 (R) on the same copy gave a median of 22.4 MiB (pass).
  - The 0.1.7 gate gave 3.5 MiB and 21.1 MiB for action 3 (S). No same-day 0.1.7 run exists.
  - Other measures of the case held: B4 S median 229824.8 ms (budget 282000 ms), B6 Cancel median 21.5 ms, every-run max 41.8 ms.
  - Decision (user, 2026-12-19): waive B7 to 0.1.9. The investigator rated the miss as likely noise (about 75 %) (plan.md "Budgets", tasks.md T104).
- B8 "Shift+R and Shift+S reset one 1 GiB file" passed.

### Post-release review (2026-12-20)

- Rule 6 (orchestrator default 2026-12-20): a post-release review reads the v0.1.7..v0.1.8 diff of the feature's files in `src` and `src-tauri`. The review task is ticked only when the reviewers read the whole shipped scope of the feature. Otherwise the task names the unread parts and stays open with Target 0.1.9.
- Rule: orchestrator default 2026-12-20, rule 6. Scope: v0.1.7..v0.1.8, `src` and `src-tauri`. The late commit e0bb7500 names 012 T088: the diff toolbar moves into the diff header, so the constrained History Changes tab keeps its diff lines (016 plan.md D4).
- Verdict: SHIP. Counts of the whole report: must-fix 0, should-fix 1, nit 0, suspicions 2. No finding and no suspicion is in a 012 path.
- Verify-fixed of the early 2026-12-10 review: none for 012. The early review 026.md covers feature 026 only. Report in local scratch review-0118/026-late.md.
- Not read by any post-release review: 15fcefe4 (`src/frontend/history/HistoryList.tsx`, the T088 and T090 fix). T105 stays open (superseded by the follow-up review below).

### Follow-up review (2026-12-20)

- Rule: orchestrator default 2026-12-20, rule 6. Scope: 15fcefe4 (`src/frontend/history/HistoryList.tsx`, the T088 and T090 fix). Static review, no runs.
- Verdict: correct. 012 counts: must-fix 0, should-fix 0, nit 0, suspicions 0.
- With e0bb7500, every 012 change of v0.1.7..v0.1.8 in `src` and `src-tauri` is now read. f589b00c and 31bb570b change only `tests/windows/inspection-packaged.test.ts`. T105 is done.
- Report in local scratch review-0118/followup-A.md.

### Follow-up review E (2026-12-20)

- Rule: orchestrator default 2026-12-20, rule 6. Scope: two commits of other features in 012 files. e0359834 (016) adds the non-default-view refusal of the line revert at `src/git-service/history-revert.ts:527`. 5cb95e70 (017) adds the `unavailable` prop of `AlertConfirm` in `src/frontend/changes/RevertConfirm.tsx`. Static review, no runs.
- The 016 post-release review read `history-revert.ts` (local scratch review-0118/016-019-020.md). Follow-up review E read the whole diff of both files.
- Verdict: Ship. Counts of the whole report: must-fix 0, should-fix 0, nit 1, suspicions 0. The nit is in `BranchActions.tsx` (017 owns it). No 012 finding. Only line actions use the shown patch, and a non-default view refuses with the typed reason `view-options`. Without `unavailable`, the 012 dialogs stay unchanged.
- Verify-fixed of the early 2026-12-10 review: none for 012.
- With this review, every 012 change of v0.1.7..v0.1.8 in `src` and `src-tauri` is read: e0bb7500, 15fcefe4, e0359834, and 5cb95e70. T105 stays done.
- Report in local scratch review-0118/followup-E.md.

### Windows contrast theme in a Sandbox run (2026-12-21)

- Run 20261221-154610 with the Windows Sandbox kit in local scratch `sb-tests`. User decision 2026-12-21: a Sandbox pass can tick the contrast and live-input cases.
- Sandbox: Windows 10 Enterprise 24H2, build 26100.10251. WebView2 159.0.4402.72, Git 2.56.0.windows.2, Bun 1.5.0.
- Repository: trunk commit 19d84d53, clean. The guest copy matched HEAD with 0 path or blob differences.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this Sandbox app copy.
- Settings: the Windows contrast theme was on. The read-back gave `dwFlags=1 HCF_HIGHCONTRASTON=1`. Text size was 100%.
- "SC-012 in a Windows contrast theme" of `tests/windows/history-revert-packaged.test.ts`: 1 pass. The case logged `(forced-colors: active) true`.
- This repeats the T045 contrast result of copy m5 (t045-contrastc) on a 0.1.9 trunk build. No open 012 task names this case.

### Host Text size runs (2026-12-21)

- User-attended runs on the host. User decision 2026-12-21: "Run K12–K14 on your PC".
- Host: Windows 11 build 10.0.26300, WebView2 159.0.4402.72, 120 DPI. `devicePixelRatio` was 1.25, and the window inner size was 1280×800.
- Code: worktree l3 at 9f67fa66. `tests/windows` is unchanged since 19d84d53. The source `ORIGIN` lines name worktree l3.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this copy.
- The 001 T422 case printed `text-scale registry=150 css=1.5` and `registry=225 css=2.25`. So the app applies the Windows Text size on the host.
- `history-revert-packaged.test.ts` "SC-012 at text size 150%" at Text size 150%: 1 pass, 0 fail. `RECORD T045 SC-012 150%: text-scale registry=150 css=1.5`.
- "SC-012 at text size 225%" at Text size 225%: 1 pass, 0 fail. `RECORD T045 SC-012 225%: text-scale registry=225 css=2.25`.
- This repeats the T045 results of copy m5 (2026-12-05) with the `RECORD` line.
- Logs in local scratch `s150` and `s225`.
- 2026-12-26, History revert budgets, quiet PC, app copy `381ff44a26b4…` of 7f713d73. The cases of 1 file, 100 files, 100 merged files, the row menu, and the refusal are green (6 pass). 2 selected lines miss B1 (110.6 ms against 100 ms) and B2 (590.0 ms against 500 ms).
- 2026-12-26, 1,000 files, same app copy, test repaired in fd94aae5: 1 pass. Action 1: B1 9.7 ms, B2 1,619.4 ms, B4 18,181.1 ms. Action 3: B1 8.2 ms, B2 1,495.8 ms, B4 17,709.1 ms. The budgets are 100, 3,000, and 30,000 ms. A control of the expected file names is red (`a000.txt`).
- 2026-12-26, Test fault in the first run with 1,000 files: the test waited for the focus on the first DOM row. A virtual list does not hold the first file there after a run. The test now focuses the Tab stop of the file list (fd94aae5).

## R8 Windows path names (005 research R19)

- Source: 005 research R19 holds the Git for Windows facts. A tree entry from `git mktree` can carry `\`, a drive prefix, or a `.` or `..` component. Git for Windows resolves such a pathspec item on disk before it refuses it, also with `--literal-pathspecs`.
- 012 needs no new check. `listingReason` (`history-revert.ts`) refuses a row with reason `path` when `namesOf` fails on its path or old path. Only rows without a listing reason reach a Git process or a file call.
- On a Windows host, `namesOf` applies `isWindowsComponent` (`windows-name.ts`). It refuses `\`, every `:`, and the empty, `.`, and `..` components. So it refuses every name that `windowsPathspecRefusal` refuses.
- `namesOf` also applies these host rules on a WSL route. This is stricter than the hotfix rule, which exempts the WSL route. This round does not change it.
- Evidence (T071): six crafted names and a rename from `sub\b` refuse `path` for the four file actions. No Git argv item, no stdin item, and no `fileFacts` call names them. With the `namesOf` check of `listingReason` off, 27 reviews give `GIT_FAILED` and the case is red.
- The line actions need the shown patch of `readCommitFile`, which refuses these names (005 Δ3). Without a shown patch, `observeHistory` returns `STALE_SELECTION` before any Git process. This fact comes from a code read; T071 does not run it.
