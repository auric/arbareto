# Implementation Plan: Revert from History

**Branch**: `012-revert-from-history` | **Date**: 2026-11-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/012-revert-from-history/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: the user approved boards 1 to 9 on 2026-11-25 ("i am ok with design", light theme only; task T004). In the same reply, the user accepted the defaults list, which holds the Shift+R key. No board shows Shift+R. Task T066 built the follow-up boards (dark, forced colors, full menu) with the other texts. On 2026-12-03 the user approved every text with 9 changes (research R7 "User decisions (2026-12-03)"). D11 holds the approved texts.

**Scope update** (2026-11-25, spec Session 2026-11-25 (scope)): action 3 "Cherry-pick this commit's change" (S, files, hunks, lines) and action 4 "Reset file to the version in this commit" (Shift+S, files). research.md R6 lists the forward claims that stay unverified.

## Summary

The History commit view gets 6 destructive actions: three in the revert direction and three in the forward direction. "Revert this commit's change" (R) removes the change of the selected commit from the spec FR-022a target set. "Reset file to the version before this commit" (Shift+R) gives the files of that target set their parent version. "Revert hunk" and "Revert lines" (R in the History diff) remove a part of the change from one file. Each action is a workbench action with the 008 review and single-use run.

The forward direction mirrors the revert direction. "Cherry-pick this commit's change" (S) is action 1 with the merge direction flipped, for files, hunks, and lines. "Reset file to the version in this commit" (Shift+S) is action 2 with the commit as the target. The forward actions add no write kind, no Rust change, and no refusal reason. The run result and its fold stay unchanged.

Five facts drive the design (research R2, R4):
- `git merge-file --object-id` decides clean, conflict, and error by its exit code alone. Its clean results equal `git revert --no-commit` in every probe (P1 to P3). So action 1 and lines run two three-way merges per file, one for the index and one for the working file, with ours = the current content, base = C, and theirs = P.
- A merge of the working forms breaks with `ident` (P4). So the merge takes the clean forms, and Git's own filters smudge the result. Two proofs check the round trip.
- An empty merge result is not an absent file (P2 f). So added, deleted, and renamed files follow rules from the listing status, not from the merge result.
- The 008 write path already holds every needed step: the index publication, the `checkout-index --temp` loop, the `fileReplace` `bytes` write, and the 005 permanent `fileDelete`. Only the `fileDelete` marker gate in Rust widens.
- The review now writes loose, unreferenced blobs. This is an accepted invariant change (research R5, main-session decision 1).

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun `1.4.4` (exact, `packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package and no new crate. Git commands only: `merge-file`, `hash-object`, `cat-file --filters`, `check-attr`, `ls-files -v`, `merge-base --is-ancestor`, `config get --type=bool`, and the 008 commands.

**Storage**: None. The feature changes the index through the owned lock and working files through the 008 atomic replace and the 005 delete. The review writes loose blobs into the object store (research R5).

**Testing**: Bun tests in real disposable repositories with Git oracles on copies (`tests/git`), in both directions (D13). Contract and DOM tests (`tests/contracts`, `tests/vectors`). One cargo test for the gate. Packaged tests through an app-folder copy (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: The budgets in "Budgets" below. The user fixed them on 2026-11-26, before any measurement (constitution VII, task T043). On 2026-12-03 the user changed the B7 retained rule as an explicit product trade-off (constitution VII, line 71; research R7 "User decisions (2026-12-03)").

**Constraints**: No Git command writes a target file. Git writes only objects and its own `checkout-index --temp` files. No repository program runs (spec FR-003). The renderer sends IDs, an ordinal, and line numbers only. No file content or diff text enters a log (spec FR-049). Every outcome comes from a fresh read.

**Scale/Scope**: At most 10,000 files per action. Actions 1 and 3, and lines in both directions, stay within 1 MiB per compared version and per unstaged working file. Actions 2 and 4 have no size limit.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Every action asks in a modal that states its scope, its effects, and "You cannot undo this." Cancel has the first focus, and no button is the default (D11, D12). Action 2 names each file whose local or later changes get lost (spec FR-025). Action 1 refuses every overlap, so it never writes conflict markers. The review binds every fact. The run checks the bound again, publishes the index atomically, and writes each file in one checked atomic step (D8). A fresh read decides the outcome, and Cancel never reports an undo. No 012 command runs a hook, so none is skipped (note N-1). | Pass, note N-1 |
| II. TypeScript/Bun | The review, the merge plan, the line logic, the proofs, and the outcome fold are TypeScript. Rust changes one gate line (D9). | Pass |
| III. Validated boundaries | Six typed workbench actions with zod schemas (contract Δ3). The renderer sends a snapshot ID, a listing ID, file IDs, a patch ID, a hunk ordinal, and line numbers. The service derives every path and object from retained data. Every read has a bound and Cancel. | Pass |
| IV. Real Git verification | Every story test runs in a real disposable repository and compares the index and the working bytes with `git revert --no-commit`, `git checkout P -- path`, `git restore --source=P`, or `git apply -R --index` on a copy, and in the forward direction with `git cherry-pick --no-commit`, `git checkout C -- path`, `git restore --source=C`, or `git apply --index` (D13). Stale, race, interruption, and refusal fixtures assert that nothing changes. | Pass |
| V. Untrusted repositories | No repository program runs: `filter` and `LFS` refuse first, `merge-file` runs no driver, and a `merge` attribute refuses before any merge runs (contract Δ7). Paths show as plain text. The review writes only unreferenced objects (note N-2). | Pass, note N-2 |
| VI. Platform evidence | Packaged Windows tests for the keys, the modal focus, the menus, the IME evidence, and the budgets, through an app-folder copy, so the installed 0.1.5 package stays (WP6). WSL tests on `Ubuntu-26.04` (WP7). Each unverified item of research R6 has a probe task. R, Shift+R, S, and Shift+S act only on a non-editable focus: the History file list and the History diff. Constitution 4.1.0 VI sets the IME evidence for such keys. T045 records through CDP that `Input.imeSetComposition` on the History file row starts no composition, and that the keys arrive at the row with `isComposing` false. Research R7 cites the Chromium source that disables the IME for a non-editable focus. No IME guard and no control mutation apply (D13 item 18). | The IME part is met under constitution 4.1.0 VI (research R7 "T045 IME keydown record"). The T049 packaged runs of 2026-11-29 are green for 012 (research R7 "T049 packaged run"). The user waived the 008 revert-perf miss on 2026-12-01 (T049, research R7 "User decisions (2026-12-01)"). SC-012 at the text sizes 150% and 225% and in a Windows contrast theme passed on copy m5 on 2026-12-05 (T045, research R7 "T045 user reruns on copy m5 (2026-12-05)"). The row reads Pass. Take the T045 record again when the WebView2 major version changes. |
| VII. Accessible and measured | Every new control has a label, a tooltip with its key, an accessible name, visible focus, and a stated reason when unavailable. The items stay in separate destructive groups (D12). The user fixed the budgets B1 to B8 on 2026-11-26, before any measurement (T043). On 2026-12-03 the user changed the B7 retained rule as an explicit product trade-off (constitution line 71: "an explicit product trade-off approves changed targets"; research R7 "User decisions (2026-12-03)"). | Pass. The standard-method session of the action 3 limit case on copy m4 (329bd035) passed the new B7 rule on 2026-12-03 (tasks.md T095; research R7 "T095 session on m4 (2026-12-03)"). |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/012-revert-from-history`. The contract lists only deltas. The earlier specs get short "Superseded in part by 012" notes (D14). | Pass |

Notes from the second check:
- **N-1 (I, "Operations MUST NOT bypass Git hooks")**: Git's own `git revert` runs no hook without a commit, and `git checkout P -- path` runs none either. The 012 commands are `merge-file`, `hash-object`, `cat-file`, `check-attr`, `ls-files`, `merge-base`, `config get`, `update-index`, and `checkout-index --temp`. Only `update-index` has a hook (`post-index-change`), and the 008 eligibility refuses the action when that hook exists (`index-change-hook`). So no hook is skipped. This is the 008 N-1 reading.
- **N-2 (I and V, object writes)**: the review writes loose blobs that no ref and no index entry names (research R5, main-session decision 1 of 2026-11-25). They change no user data, and `git gc` prunes them. The run writes each needed blob again before the publication. This changes the 008 invariant "a review writes no object" for the 012 actions only.
- **N-3 (Delivery Gates)**: safety tests (SC-001 to SC-008), trust boundaries (spec FR-003), accessibility checks (SC-009, SC-012), budgets (SC-010), and platform qualification (WP6, WP7) are defined here. Task T048 is the independent review with explicit safety scrutiny of the destructive paths.

Row VII passes: the standard-method session of the action 3 limit case on copy m4 passed the new B7 rule on 2026-12-03 (tasks.md T095; research R7 "T095 session on m4 (2026-12-03)"). Row VI passes: the user runs closed T045 on 2026-12-05 (research R7 "T045 user reruns on copy m5 (2026-12-05)"). The user waived T049 on 2026-12-01 (research R7 "User decisions (2026-12-01)"). The IME part is met under constitution 4.1.0 VI (research R7).

## Project Structure

### Documentation (this feature)

```text
specs/012-revert-from-history/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/operations.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/contracts/        envelope.ts, errors.ts, schemas/ (WP1)
src/git-service/      revert.ts, multi-publish.ts, workbench-review.ts, commit-changes.ts, commands.ts, session.ts (WP2); history-revert.ts (new, WP3)
src-tauri/src/        process_requests.rs (WP4)
src/frontend/         history/CommitChanges.tsx, history/history-revert-text.ts (new), keyboard/shortcuts.ts, app/Workbench.tsx, trust/ask.ts, changes/file-tree.ts, changes/ChangesPane.tsx (WP5)
tests/contracts/      history-revert-{contract,confirm,keys,menus}.test.ts(x), history-pick-contract.test.ts (WP1, WP5)
tests/git/            history-revert-{facts,files,reset,lines,refusal,races}.test.ts, history-pick-{files,lines,refusal}.test.ts, history-reset-commit.test.ts, revert-write-kinds.test.ts (WP2, WP3)
tests/windows/        installed-app.ts, history-revert-{packaged,perf}.test.ts (WP6)
tests/wsl/            history-revert-wsl.test.ts (WP7)
```

**Structure Decision**: The existing layout stays. One new service module (`history-revert.ts`) and one new text module (`history-revert-text.ts`).

## Design

### Steps (riskiest proof first)

1. WP2 refactors the 008 run loop for the new write kinds. The 008 git and packaged tests stay the gate.
2. WP3 proves the merge verdicts against `git revert` in the oracle fixtures before the UI depends on them.
3. WP5 builds the UI after the mockup review (T004).

### D1 Contracts

Contract Δ1 to Δ3, data-model §1 and §7. Six new actions of `reviewWorkbench` and `runWorkbench`, four plans, `RevertRun` with `fileId` items, and `readCommitFile` `patchId`. The forward actions `history-cherry-pick-files`, `history-reset-to-commit-files`, and `history-cherry-pick-lines` carry no direction field. Cherry-pick files reuses `HistoryRevertFilesPlan`, and cherry-pick lines reuses `HistoryRevertLinesPlan`. Action 4 gets the new `HistoryResetCommitPlan` (tasks T056 to T058).

### D2 Review and run frame

The 008 frame (`workbench-review.ts`): the review returns `{action, plan, workbenchToken}`. The token lasts 60 s and is single-use. The run observes again and compares the bound with `Bun.deepEquals`. A difference gives `STALE_REVIEW` `revert-changed`. A "Compare with" change between the review and the run is no bound difference: the History refresh drops the reviewed listing, so the run gives `UNKNOWN_TARGET` before the compare (tasks.md T020). The 6 actions join `REVERT_ACTIONS`. The review context gains `commits: {entry, shown}` (data-model §3).

Binding to the working state: `snapshotId` must be the current snapshot. The canonical raw index digest must equal the snapshot's, else `STALE_SELECTION`. Then a fresh `ls-files -z --stage -v -- <paths>` read, file facts with streamed digests, and a batched status re-read of all target paths with `sameEntries`. Any difference gives `STALE_SELECTION` before the dialog.

### D3 Action 1: two merges per file

Data-model §5.1. The index side and the working side merge separately, with the exact shortcuts first. The working side with unstaged changes merges the clean form and smudges the result, with the round-trip and the check-in proofs. A `merge-file` exit 1 to 127 refuses `overlap`. Exit 255 refuses `binary` for a binary row of action 1 (D7, spec FR-019), else `cannot-merge`. Any other exit gives `GIT_FAILED`.

The merge step is `merge(ours, base, theirs)`: ours = base gives theirs; ours = theirs gives no change (exact blob-ID equality); else `merge-file`. The revert direction uses base C and theirs P. The cherry-pick direction (action 3 and forward lines) uses base P and theirs C. The index side, the working side, the proofs, the smudge, the `ident` refusal, and the 1 MiB bound stay the same in both directions. A merged index entry keeps the current index mode (scope decision 6). Git keeps the ours mode in a revert and in a cherry-pick (research R7, `mode.*`).

### D3a Action 3: Cherry-pick files

Data-model §5.4. One directional rule set serves both directions: "from" = C at the new path and "to" = P at the old path for a revert, "from" = P at the old path and "to" = C at the new path for a cherry-pick. Added rows create the C entry and check it out to an absent target. Deleted rows remove an entry that equals P, with the 1 MiB delete rule. Renames merge at the old path, delete the old path, and check the result out to the free new path. An already applied change refuses `nothing-to-revert`. The revert table gains the mirrored "rename already applied" row (scope decision 6).

### D4 Added, deleted, renamed, and other rows

Data-model §5.1 table. An added file never goes through `merge-file` (research R2 P2 f). A rename merges at the new path, removes the new path, and adds the old path. A rename with unstaged changes refuses `unstaged-changes` (main-session decision 6). A modified file without an index entry refuses `not-tracked`, also with a name on disk. A rename revert deletes the new path, so that path needs the 1 MiB delete rule.

### D5 Hunks and lines

Data-model §6. `subHunk` with the `unstage` rule, `applyToContent` on the C blob, the fit proof, then D3 with that theirs. 1 hunk per action. Status `R` refuses `rename`. A partial selection keeps the 004 `subHunk` byte order, as 008 "Revert lines" does. Example: the commit replaced lines 5 to 7 with c5 to c7. A revert of line 6 gives "line 6, c5, c7", and a pick of line 6 gives "line 5, line 7, c6" (spec FR-031, research R7 "WP3 findings").

Forward lines (data-model §6.1): `subHunk` with the `stage` rule, `applyToContent(P, sub, false)`, the forward fit proof (all hunks on P give C), then D3 with base P and the built theirs. Status `A` refuses `new-file` by the listing status: in the service in `history-revert.ts`, and in the renderer in `CommitChanges.tsx` before `pickLines`. `subHunk` (`line-patch.ts`) and `pickLines` (`hunk-mapping.ts`) stay unchanged. A new-file refusal there would break 004 line staging of untracked and intent-to-add files (spec FR-066, research R7 T065 row). Status `D` refuses `deleted-file`, and `R` refuses `rename`. An exact shortcut per direction refuses `nothing-to-revert`: ours = C for a pick, ours = P for a revert.

### D6 Action 2

Data-model §5.2. The index part sets P or removes the entry. The working side uses the 008 checkout loop from the published index. Deletes run last through `fileDelete` `permanent`. The plan lists `local` and `later` files. A path that already equals P gets no write. A set without a write refuses `nothing-to-revert` (scope decision 5).

### D6a Action 4: Reset to this commit's version

Data-model §5.5. Action 2 with target C: `M` and `A` set the C entry and check it out (an absent target gets its folders); `D` removes the entry and deletes the file last; `R` writes only the new path, and the old path stays (scope decision 1). No size limit and no merge reason. `later` is defined against C, so `local` ∪ `later` names the paths that need a write. A path in neither list gets no write and counts as unchanged. A set without a write refuses `nothing-to-revert`. The modal shows only the `local` list.

### D7 Refusal order

1. Frame: `OPERATION_IN_PROGRESS` or `unknown-operation`.
2. Memory-only checks: `UNKNOWN_TARGET` for the listing, then `shallow`, then the file IDs (`INVALID_REQUEST`, `UNKNOWN_TARGET`), `STALE_SELECTION` (`patchId`), and `limit`. A shallow listing holds no file, so `shallow` comes before the file IDs.
3. Snapshot: a limited snapshot gives its completeness code. Unmerged entries give `CONFLICTED`.
4. Index lock: `LOCKED` with the 001 remedy.
5. Index: the digest differs from the snapshot (`STALE_SELECTION`); eligibility as an index part (`sparse-index`, `split-index`, `index-change-hook`, the monitor reasons, WSL `shared-repository`, all as `UNSUPPORTED_HUNK_PROFILE`); the policy fingerprint differs (`STALE_SELECTION`).
6. Repository configuration: `merge-renormalize` (actions 1 and 3, and lines in both directions). `git config get` exit 1 means that the key is not set (`absent`).
7. Per file, in this order:
   - from the listing: `submodule`, `symlink`, `type`, `path`; forward lines also `new-file` for status `A`;
   - from the snapshot entry: the 008 support reasons;
   - tag letters: `index-flag`. Superseded in part by 013 (2026-11-30): a `.D` intent-to-add entry gets the flag from the raw index bytes (native) or the snapshot HEAD tree (WSL) (013 T097).;
   - `filter` and `LFS`;
   - `attributes`, then `encoding` (actions 1 and 3, and lines in both directions). The `check-attr` reads of the `merge` attribute run here too, but `merge-attribute` refuses only at the merge step below;
   - file-fact reasons, `in-the-way`, `nested-repository`;
   - action rules: `not-tracked`, `overlap` (state rules), `unstaged-changes`, `untracked`, `mode`; action 3 uses the mirrored table (data-model §5.4); action 4 uses the action 2 rules plus the no-write rule;
   - missing objects (`OBJECT_MISSING`), then `size`: action 3 checks P, C, the index blob, and an unstaged working file; forward lines check the P blob; action 1 deletes (`A` rows and the new path of a rename) and action 3 deletes (`D` rows and the old path of a rename) need at most 1 MiB; action 4 has no size check;
   - `ident` (unstaged working side);
   - round-trip proof (unstaged working side, data-model §5.1): `line-endings`;
   - merge step, per side (index side and working side): the exact shortcuts of data-model §5.1 first (ours = base, and ours = theirs for "no change"). For hunks and lines, the line shortcut of data-model §6 and §6.1 also runs here: ours = P for a revert, or ours = C for a cherry-pick, refuses `nothing-to-revert` before the `merge-attribute` check (spec FR-050). A shortcut runs no merge, so the `merge` attribute does not apply. When a side needs `merge-file`, a `merge` value other than `unspecified` refuses `merge-attribute` before the merge runs (actions 1 and 3, and lines in both directions; spec FR-050). Example: `*.png binary` unchanged since C reverts exactly; `*.png binary` changed since C refuses `merge-attribute`;
   - merge results: `overlap`, then exit 255. For actions 1 and 3, an exit 255 refuses with the 001 support reason `binary` only when two facts hold: the numstat record of the row gives `-` for the counts, and the 008 `check-attr` reads give `diff` = `unspecified` for each path of the row (spec FR-019, FR-059). A `diff` value of `set`, `unset`, or a driver name gives `cannot-merge`. Every other exit 255 refuses `cannot-merge`. The numstat source is `commitNumstatArgs` in `commands.ts`: `diff-tree --numstat -z --no-textconv --no-ext-diff --no-relative --ignore-submodules=dirty -M -l1000 <P> <C> -- <paths>` for the exit-255 rows, with the path, or the new path and the old path of a rename. The parser is `numstatRecords` in `commit-changes.ts`, the parser of `readCommitFile`. The `binary` flag of `readCommitFile` comes from the same record. A missing record for a row, or output that the parser rejects, gives `MALFORMED_GIT_OUTPUT`. Output above the collector bound gives `OUTPUT_LIMIT`. A non-zero exit gives `GIT_FAILED`. T067 checked the `diff` attribute rule on Windows and WSL (research R7): no row mislabels a file;
   - check-in proof (after the smudge, data-model §5.1): `line-endings`.
8. Status re-read: `STALE_SELECTION`.
9. Whole set: `nothing-to-revert` (actions 1 to 4, and lines in both directions; scope decision 5 adds action 2).

The run observation (contract Δ3, the 008 run frame) repeats the full review observation with the same reads. It collects all facts first and compares them with the bound through `Bun.deepEquals` before it applies any refusal. The bound holds the `merge` attribute values (data-model §2). So a `merge` attribute added between the review and the run gives `STALE_REVIEW` with `revert-changed`, not `merge-attribute`.

A multi-file action is all-or-nothing at the review, with the 008 `files` list of the first 20 refused files in tree order (spec FR-034). The renderer refuses submodule, link, and type rows from the listing at once.

### D8 Run and write safety

Contract Δ3 `runWorkbench`. The run writes each needed blob again, publishes the index part atomically, then writes in tree order: checkout paths, `bytes` paths, and deletes last. The working writes run per file with honest outcomes and no rollback (008 D10). Outcomes fold per `fileId` (data-model §9).

### D9 WSL and the Rust shell

- `file_replace.rs` and `wsl.rs` need no change. `fileReplace` `working` (`bytes` or `source`), `tempRemove`, facts with `content`, and the WSL `delete` mode exist.
- The 012 actions reuse the 008 `started` markers. So the gates for `fileReplace` `working`, `tempRemove`, `indexPublish`, and stream `fileFacts` pass unchanged. Both forward file actions use `revert-files`, because both can delete. Forward lines use `revert-lines`, because they never delete. The close prompt shows "Revert files" or "Revert lines" during these runs (scope decision 2).
- The forward actions MUST NOT use `Mutation::CherryPick`. The shell rejects it in `reverting()` (`process_requests.rs`), and an added match would give the 010 run file-write rights.
- The only Rust change: the `fileDelete` gate in `process_requests.rs` accepts `Mutation::DeleteFiles` or `Mutation::RevertFiles`, with one unit test. `schema.rs` lists the workbench results in `NOT_READ`, so no other Rust change is needed.
- Git steps go through `stepOf`, so the runner routes them to WSL Git.

### D10 Frontend

- Commit file tree (`CommitChanges.tsx`): multi-select (`aria-multiselectable`, Ctrl+click, Shift+click, Shift+Up and Shift+Down). The pure mark calculation moves from `ChangesPane.tsx` into `markIds()` in `changes/file-tree.ts`, and both lists use it. A row menu opens with a right click, Shift+F10, and the Menu key, built with `ActionMenu`.
- New key scope `commitFileList` in `shortcuts.ts`: R = `revertCommitChange`, Shift+R = `resetToParent`, S = `cherryPickChange`, Shift+S = `resetToCommit`. Ctrl+R stays global. The History list keys are in other scopes, so no conflict exists. `CommitChanges.tsx` returns early on Shift, so the Shift+R and Shift+S handling goes before that return. Superseded in part by 014 (2026-11-25): H, F, and T join the scope `commitFileList`. H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031).
- In the History diff, S reuses the existing `stageLines` action of scope `diff`, as R reuses `revertLines`. A second S entry in scope `diff` is forbidden: `BY_KEY` keeps one action per scope and key, so it would break Commit-view staging and the 005 and 008 shortcut tests (control mutation 16).
- History diff (`CommitDiff`): `PatchView` gets `hunkAction` "Revert hunk…" per hunk, plus `lines` and `onLines`. For added, deleted, and renamed files, the hunk items show disabled with the spec FR-032 and FR-062 reason. `pickLines(…, "unstage", change)`. R uses the selected lines, else the anchored hunk, else "No hunk is selected." The diff scope already maps R. S does the same for the forward review with `pickLines(…, "stage", change)`. The listing status refuses `A`, `D`, and `R` rows before `pickLines`, so `pickLines` stays unchanged. Note: the `PatchView` scroller has `contain: strict` (T087). Each parent sets its height. In the constrained profile, T088 gives the History Dock its height while the Changes tab is open. T090: below a Dock height of `changesDockMin` (`profiles.ts`), the History list shrinks toward its heading and one row. That Dock height keeps 5 diff lines below a file list at its 50% cap. When one row leaves fewer than 5 lines, the list keeps one row, and the diff takes the rest. At 720x480 that is 3.7 lines on M-R. At 720 DIPs wide, 5 lines fit from a window height of about 533 px.
- Row menu: a "Copy path" group first (spec FR-022a), then the destructive group in this order: revert (R), cherry-pick (S), reset to the parent (Shift+R), reset to this commit (Shift+S). The hunk "More actions" group holds the revert items and then the cherry-pick items. Superseded in part by 013 (2026-11-25): the "Copy path" group gives way to the 013 group with Show in Explorer, Copy path(s), Blame, and Find file… (013 FR-049). Superseded in part by 014 (2026-11-25): H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031).
- "Copy path" (spec FR-022a): one item without a key. It reuses the label of the Changes row menu item (`ChangesPane.tsx`) and the `useCopy` hook that `CommitChanges.tsx` already imports. It copies one path per row of the D12 target set, joined with `"\n"` in tree order, with the new path of a rename. The join of several marked paths is new code. On a folder row, it copies the folder's own path, as the Changes rule does: `row.kind === "file" ? row.entry.path : row.path`. Marks hold only file rows. On a folder row, the destructive items show as disabled with the spec FR-045 folder reason. Feature 013 replaces it with its "Copy path(s) ▸" submenu.
- Dialogs: `AlertConfirm` (`RevertConfirm.tsx`). The `local` and `later` lists go in the children. Cancel has the first focus, Enter does nothing, and the dialog keeps "You cannot undo this."
- Wiring: `Workbench.tsx` passes a `revert` prop to `CommitChanges` that uses `trackRevertReview` and `trackRevertRun`. These give progress, Cancel within 1 s, and paused polls.
- Snapshot rule (T029, research R7): reviews use `workspace.snapshotId`. While no status read exists, or the read is incomplete or reconciling, every action shows the 008 busy reason of that state and sends no review. Without a read, the reason is "A status page is still loading."
- Marks under a collapsed folder stay, as in the Changes list (004 multi-select rule). A key or a menu item on a visible marked row acts on all marked rows, and the modal lists them all (spec FR-022a).
- After a run: Changes refreshes through `workbench.ended`. The six actions never change refs, so their run end does not refresh History (spec FR-042). History keeps the commit, the listing, the marks, the diff, and the list focus. Only the line selection clears on success. When the run replaced the opener row, the focus goes to the Tab stop of the file tree. Commit 901325be implements this rule.

### D11 Texts

The user approved boards 1 to 9 of the mockup on 2026-11-25 ("i am ok with design", T004). In the same reply, the user accepted the defaults list: the Shift+R key, the "Copy path" item, and the action 2 body text "Arbareto sets each file to its version before this commit, in the index and in the working file." (spec Session 2026-11-25 (scope)). On 2026-12-03 the user reviewed the T066 boards and approved every other text with 9 changes ("texts OK with your recommendations", research R7 "User decisions (2026-12-03)"). The reply names the texts. It does not name the S and Shift+S keys, which the T066 boards show. Confirmed by the user on 2026-12-04 ("do recommendations"). T038 implements the texts in `history-revert-text.ts` `APPROVED`. The spec texts win where they exist. The "not in the history" line shows in the modals of actions 1, 2, and 4 and in the revert hunk and line modals. The action 3 modal and the forward hunk and line modals show the "already in the history" line instead (spec FR-004, FR-061). `<commit>` is the short ID. `<parent>` is "Parent <i> <short ID>" for a merge commit. A `<k>` line has a one-file form for `<k>` = 1, chosen by the count.

#### Revert and reset texts

Menu items (file list):
- "Copy path" in its own group, without a key (spec FR-022a; defaults list).
- "Revert this commit's change…" (R); several files: "Revert this commit's change in <n> files…" (R).
- "Reset file to the version before this commit…" (Shift+R); several files: "Reset <n> files to the version before this commit…" (Shift+R).
- A folder row keeps the one-file labels.

Hunk "More actions" group: "Revert hunk…" (R); with lines: "Revert <n> lines…" (R); "Revert line…" for 1 selected line.

Modals:
- Action 1 title: "Revert the change of <commit> in <n> files?"; one file: "Revert the change of <commit> in <file>?". Text: "Arbareto removes this commit's change from each file, in the index and in the working file. Later changes and local edits stay. Arbareto stages the result." Button "Revert change". Lines: "This commit renamed <k> of these files. Arbareto moves them back to their old paths." (1: "This commit renamed 1 of these files. Arbareto moves it back to its old path."), "This commit added <k> of these files. Arbareto deletes them." (1: "This commit added 1 of these files. Arbareto deletes it."), "This commit deleted <k> of these files. Arbareto restores them." (1: "This commit deleted 1 of these files. Arbareto restores it.").
- Action 2 title: "Reset <n> files to the version before <commit>?"; one file: "Reset <file> to the version before <commit>?". Text: the action 2 body text above. Button "Reset files"; one file: "Reset file". Lists: "These files have staged or unstaged changes. They are lost:" and "These files changed after this commit. The later changes are lost:". Line: "<k> of these files did not exist before this commit. Arbareto deletes them." (1: "1 of these files did not exist before this commit. Arbareto deletes it.").
- Lines title: "Revert <n> lines of <commit> in <file>?" ("1 line"), button "Revert lines" ("Revert line" for 1). Hunk title: "Revert this hunk of <commit> in <file>?", button "Revert hunk". Text: "Arbareto removes this change from the index and from the working file. Later changes and local edits stay."
- Every modal: "You cannot undo this." A merge commit adds the parent name. A list holds the first 20 paths, then "and <m> more files." (the 008 `MORE_FILES` form, "and 1 more file." for 1).
- "This commit is not in the history of the current branch." when `outside` is true.
- Confirm modal path lists: each list is a Tab stop with an accessible name. The first list has no heading, so it uses the dialog title as its name. The other lists repeat their headings.

Running and expiry texts (actions 2 to 4 and forward lines):
- Running: "Cherry-picking…" for cherry-pick files and lines (action 3, forward lines). "Resetting…" for actions 2 and 4. The fixed running text replaces the 008 "Reverting i of n…" counter. The 008 reconciling text still shows while the run reconciles. Actions 1 and revert hunks and lines keep the 008 texts.
- Expiry: "The review expired. Arbareto changed nothing. Select Cherry-pick again." for cherry-pick files and lines. "The review expired. Arbareto changed nothing. Select Reset again." for actions 2 and 4.

Refusal heading: the status bar and the status area name the action kind, not the item label: "Revert is unavailable." (action 1, revert hunks and lines), "Reset is unavailable." (actions 2 and 4), "Cherry-pick is unavailable." (action 3, forward hunks and lines). The action kind decides the name.

Refusals. A refusal that the review finds in the Git state says "Arbareto changed nothing." before its remedy. The selection reasons (folder, limit, no hunk, lines of an added, deleted, or renamed file) keep the 008 form without it.
- `overlap`: "<file> has later changes or local edits at or next to this change. Arbareto changed nothing. Use Reset file to the version before this commit, or edit the file by hand." (spec FR-012). For an added file (status `A`): "<file> changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit." (spec FR-016).
- `binary` (action 1, spec FR-019, a review refusal in the status bar, never a menu reason): "<file> is a binary file that changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit."
- `cannot-merge`: "Git cannot merge the later changes in <file>. Arbareto changed nothing. Use Reset file to the version before this commit." (spec FR-019, every merge error except a binary row).
- `not-tracked`: "<file> is not in the index now. Arbareto changed nothing."
- `unstaged-changes` (rename): "<file> has unstaged changes. Arbareto does not move a renamed file with unstaged changes. Arbareto changed nothing."
- `merge-attribute`: "<file> has a merge attribute. Arbareto changed nothing. Use git revert in a terminal."
- `merge-renormalize`: "This repository sets merge.renormalize. Arbareto changed nothing. Use git revert in a terminal."
- `nested-repository`: "A folder on the path of <file> holds another Git repository. Arbareto does not write into it. Arbareto changed nothing."
- `shallow`: "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again."
- `nothing-to-revert`: one file "<file> does not hold this change. Arbareto changed nothing." (spec FR-015); several files "The files do not hold this commit's change. Arbareto changed nothing."
- `new-file` in History: "Arbareto does not revert lines of a file that this commit added. Revert the whole file."
- `deleted-file` in History: "Arbareto does not revert lines of a file that this commit deleted. Revert the whole file."
- `rename` in History: "Arbareto does not revert lines of a file that this commit renamed. Revert the whole file."
- In the way: "Something that Git does not track exists at <path>. Arbareto changed nothing." (spec FR-036).
- No hunk: "No hunk is selected."
- Limit, for all 4 file actions: "Arbareto changes at most 10,000 files at a time. Select fewer files."
- Action 2 no-write (scope decision 5): "<file> already equals its version before this commit. Arbareto changed nothing." / "The files already equal their version before this commit. Arbareto changed nothing."
- Folder row, S: "Arbareto does not cherry-pick a folder. Select its files." (spec FR-045).
- Folder row, Shift+R and Shift+S: "Arbareto does not reset a folder. Select its files." (spec FR-045).

Results (spec FR-041): "Arbareto reverted the change of <commit> in <n> files." (one file: "… in <file>."), "Arbareto reset <n> files to the version before <commit>." (one file: "Arbareto reset <file> to the version before <commit>."), "Arbareto reverted a hunk of <commit> in <file>.", "Arbareto reverted <n> lines of <commit> in <file>."

Mixed outcome of a files run: the 008 count forms in the FR-039 order, with the word of the action for the done files: "reverted" (action 1), "applied" (action 3), "reset" (actions 2 and 4). Example: "2 files applied. 1 file not changed."

Reused 008 texts (`revert-text.ts`): the folder row text for R, "Arbareto does not revert a folder. Select its files.", every other reason, and the failure forms.

#### Forward texts

The spec lines are FR-053 to FR-065.
- Menu items: "Cherry-pick this commit's change…" (S), several files: "Cherry-pick this commit's change to <n> files…" (S); "Reset file to the version in this commit…" (Shift+S), several files: "Reset <n> files to the version in this commit…" (Shift+S). Hunk group: "Cherry-pick hunk…" (S), "Cherry-pick <n> lines…" (S), "Cherry-pick line…" for 1.
- Action 3 modal: title "Cherry-pick the change of <commit> to <file>?" or "… to <n> files?"; text "Arbareto applies this commit's change to each file, in the index and in the working file. Other changes and local edits stay. Arbareto stages the result."; button "Cherry-pick change"; lines "This commit added <k> of these files. Arbareto creates them." (1: "This commit added 1 of these files. Arbareto creates it."), "This commit deleted <k> of these files. Arbareto deletes them." (1: "This commit deleted 1 of these files. Arbareto deletes it."), "This commit renamed <k> of these files. Arbareto moves them to their new paths." (1: "This commit renamed 1 of these files. Arbareto moves it to its new path."); with `outside` false: "This commit is already in the history of the current branch."
- Forward hunk and lines modals: "Cherry-pick this hunk of <commit> to <file>?" with "Cherry-pick hunk"; "Cherry-pick <n> lines of <commit> to <file>?" with "Cherry-pick lines" ("1 line", "Cherry-pick line"); text "Arbareto applies this change to the index and to the working file. Other changes and local edits stay."; with `outside` false: "This commit is already in the history of the current branch." (spec FR-004, FR-061).
- Action 4 modal: title "Reset <file> to the version in <commit>?" or "Reset <n> files to the version in <commit>?"; text "Arbareto sets each file to its version in this commit, in the index and in the working file. All other changes to these files are lost."; button "Reset file" or "Reset files"; the `local` list and the `outside` line; lines "This commit deleted <k> of these files. Arbareto deletes them." (1: "This commit deleted 1 of these files. Arbareto deletes it.") and "This commit renamed <k> of these files. Arbareto writes only the new paths. The old paths stay." (1: "This commit renamed 1 of these files. Arbareto writes only the new path. The old path stays.").
- Every modal keeps FR-009 and "You cannot undo this."
- Refusals: `overlap` "<file> has other changes at or next to this change. Arbareto changed nothing. Use Reset file to the version in this commit, or edit the file by hand."; for `A` "<file> exists with other content. Arbareto changed nothing. Use Reset file to the version in this commit."; for `D` "<file> differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit."; `binary` (action 3, spec FR-059, a status-bar review refusal) "<file> is a binary file that differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit."; `cannot-merge` "Git cannot merge this change into <file>. Arbareto changed nothing. Use Reset file to the version in this commit."; `nothing-to-revert` action 3 "<file> already holds this change. Arbareto changed nothing." / "The files already hold this commit's change. Arbareto changed nothing."; action 4 "<file> already equals its version in this commit. Arbareto changed nothing." / "The files already equal their version in this commit. Arbareto changed nothing."; `merge-attribute` "<file> has a merge attribute. Arbareto changed nothing. Use git cherry-pick in a terminal."; `merge-renormalize` "This repository sets merge.renormalize. Arbareto changed nothing. Use git cherry-pick in a terminal."; lines "Arbareto does not cherry-pick lines of a file that this commit added. Cherry-pick the whole file.", "Arbareto does not cherry-pick lines of a file that this commit deleted. Cherry-pick the whole file.", and "Arbareto does not cherry-pick lines of a file that this commit renamed. Cherry-pick the whole file."
- Results: "Arbareto applied the change of <commit> to <n> files." / "… to <file>."; "Arbareto applied a hunk of <commit> to <file>."; "Arbareto applied <n> lines of <commit> to <file>."; "Arbareto reset <n> files to the version in <commit>." / "Arbareto reset <file> to the version in <commit>." Failures use the 008 forms.

### D12 UI, keys, and menus

- R, Shift+R, S, and Shift+S act only while the History file list or the History diff has focus, never during an IME composition or in an editable field. A held key opens at most one modal. Superseded in part by 014 (2026-11-25): H, F, and T join the History file-list key scope. H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031).
- Target set (spec FR-022a): the marks apply only when the target row is one of 2 or more marked rows. Otherwise every item and every key acts on the target row alone. The menu row is the target of a menu; the focused row is the target of a key. This covers "Copy path" and the four destructive items, as 008 `revertSet` and 005 `deleteSet` do (`ChangesPane.tsx`). The "<n> files" labels and modal titles count the target set.
- The file-list group and the hunk group are separate destructive groups. Each item has a label, a tooltip with its key, an accessible name, and a stated reason when unavailable. Superseded in part by 014 (2026-11-25): H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031).
- Unavailable states: an unfinished operation or unmerged entries (001 FR-016 reason), a submodule, link, or type row (001 support text), a shallow listing.

### D13 Tests and oracles

Git oracles in `tests/git/history-revert-*.test.ts`, on scratch copies:
- Clean tree: `git revert --no-commit [-m N] C`.
- Dirty fixtures: two copies, one with the index state committed and then reverted, one with the working state committed and then reverted.
- Reset of modified or deleted files: `git checkout P -- path`.
- Reset of added or renamed files: `git restore --source=P --staged --worktree -- <old> <new>`.
- Lines: `git apply -R --index` of the sub-hunk on a copy. All lines selected equals the file revert.
- Action 3: `git cherry-pick --no-commit [-m N] C` on a clean copy. The fixture has HEAD on a branch from P with distant later edits and C on a side branch. Dirty fixtures use two copies. Renames use stated bytes. The tests compare `ls-files --stage -z` and the SHA-256 of each working file, and check that no other path changed.
- Forward lines: `git apply --index` (no `-R`) of the header and the sub-hunk on a copy, only where at least 3 unchanged context lines surround the change. Gaps of 1 to 3 lines and repeated blocks use stated bytes. A pick of every hunk in turn equals the whole-file pick.
- Action 4: `git checkout C -- <path>` for `M` and `A`; `git restore --source=C --staged --worktree -- <path>` for `D`; `git checkout C -- <new>` for `R`, with the old path unchanged.

Fixtures: the P2 and P3 cases, the P4 attributes, a root commit, merge parent 2, a shallow clone, a promisor clone with a missing object, a blocked rename back, letter-case names, a nested `.git`, an index folder and file conflict, the 10,000-file limit, and a repository-program fixture (spec FR-003): a hook, a `core.fsmonitor` command, and a textconv driver that each write a marker file. Interrupt and stale fixtures use `revertCheckpoint`.

Control mutations (each must turn its suite red):
1. Let the exact shortcut give ours for ours = base. The swap of ours and theirs in `merge-file` is an equivalent mutant: Git gives the same object ID for both orders (research R7). This is a known limit.
2. Treat exit 1 as clean.
3. Skip the round-trip proof (a mixed-EOL fixture).
4. Take the `--batch --filters` header size (an `autocrlf` fixture).
5. Delete an added file that was edited later.
6. Skip the review status re-read, with an edit at the before-index checkpoint.
7. Drop the `patchId` check.
8. Revert the Rust gate (the delete fixtures then give `INVALID_REQUEST`).
9. Let Enter activate the danger button.
10. Drop `--diff-algorithm=histogram` (needs a fixture where `myers` and `histogram` differ; research R6).
11. Swap base and theirs in the pick direction.
12. Use the `subHunk` `unstage` rule for forward lines.
13. Delete a `D` row of action 3 whose index entry differs from P.
14. Let action 4 also delete the old path of a rename.
15. Give a merged entry the base mode in place of the current index mode.
16. Add a second S entry to the key scope `diff`.
17. Drop the `A` refusal for forward lines.
18. Not needed under constitution 4.1.0 VI. R, Shift+R, S, and Shift+S act only on a non-editable focus. The T045 record shows that CDP `Input.imeSetComposition` on the History file row starts no composition, and that the keys arrive with `isComposing` false (research R7). Such a key needs no IME guard code and no control mutation. T049 runs no mutation 18. The `isComposing` check in `scopedAction` stays for the editable targets.

### D14 Earlier spec lines and docs

The WP0 doc pass adds short "Superseded in part by 012" notes at the end of the cited lines. It changes no test file.
- `specs/005-inspection-file-actions/spec.md:338` and `:391` (FR-014).
- `specs/005-inspection-file-actions/contracts/operations.md`: Δ3 `readCommitFile`, Δ6 `fileDelete`, Δ8.
- `specs/008-discard-changes/spec.md:33`, `:161`, `:193`, `:229` (FR-006), and the reference fix with a note at `:217` (`spec.md:266` becomes `spec.md:338`).
- `specs/008-discard-changes/contracts/operations.md`: Δ3, Δ6, Δ9, and the run result note.
- `specs/001-desktop-qualification/contracts/operations.md:893`.
- `docs/project-brief.md:49` and `:54`.

Task T054 (scope session) extends the notes for actions 3 and 4 at `specs/005-inspection-file-actions/spec.md:338`, `specs/008-discard-changes/spec.md:193`, `specs/008-discard-changes/contracts/operations.md:28`, and `docs/project-brief.md:49` and `:54`. `specs/010-commit-menu/spec.md:169` stays unchanged: its `--no-commit` exclusion is for the whole-commit items.

Test flips (later tasks, not WP0): `tests/contracts/revert-keys.test.tsx` "R in the History diff does nothing", `tests/contracts/inspection-history.test.tsx` "PatchView gets no hunk action and no line selection", and `tests/contracts/shortcuts-005.test.ts` (the key loop).

### Invariants

1. Exact equality only. A different index digest, entry, file digest, status record, or bound refuses.
2. Every target path with a write or a delete is also an index-part item, so `sameEntries` re-reads its status under the lock. A path whose entry stays gets its current entry again.
3. Git never writes a target file. `checkout-index --temp` writes no index and takes no lock. The shell write checks size, SHA-256, and facts atomically (008 D8).
4. The index publication is atomic and verified (`multi-publish.ts`, `file-publish.ts`).
5. No repository program runs. The filter refusal keeps the actions classless.
6. CHANGED for 012 (research R5, accepted 2026-11-25): the review writes loose, unreferenced blobs. The run writes each blob that the new index names again, before the publication. 008 never wrote objects in a review, and the 008 actions keep that rule.

## Budgets

Fixed. The user approved B1 to B8 as proposed on 2026-11-26 ("Approve all as proposed", task T043), before any measurement (constitution VII). SC-010 uses these values. On 2026-12-03, after the measurement, the user changed the B7 retained rule as an explicit product trade-off (constitution line 71; research R7 "User decisions (2026-12-03)").

| ID | Budget | Fixed value |
| --- | --- | --- |
| B1 | Busy state after R, Shift+R, S, Shift+S, or a menu item | within 100 ms |
| B2 | Confirmation or refusal | at most 500 ms for 1 file up to 1 MiB; at most 3 s for 1,000 files that need no merge |
| B3 | Merged files (the merge runs at the review and at the run observation) | Windows 500 ms + 80 ms per merged file; WSL 2 s + 640 ms per merged file |
| B4 | Run | the 008 SC-007 formula (Windows 2 s + 28 ms per file; WSL 2 s + 320 ms per file) plus the B3 merge cost |
| B5 | Refreshed Changes after a one-file or lines revert | within 1.5 s |
| B6 | Cancel | "Checking the result…" within 1 s; the outcome within 5 s |
| B7 | Memory at 10,000 files | peak: the 008 budget, 320 MiB in each run; retained: the median of runs 1 to 10 keeps at most 32 MiB 30 s after a revert of 10,000 files, and no run keeps more than 64 MiB (user trade-off 2026-12-03) |
| B8 | Reset of one 1 GiB file (action 2 or action 4) | at most 30 s and at most +64 MiB service memory |

B4 reading (T046): the run budget is the 008 SC-007 formula for every file of the run. The B3 cost is added only for the files that merge. A run without merged files has the 008 formula alone.

B7 reading (T046): Run 0 of each app session takes the 008 first-run bound (008 research Decision A): 400 MiB peak, 164 MiB retained. Runs 1 to 10 have the per-run peak budget. Their retained values get one verdict after run 10 (`b7Verdict` in `tests/windows/perf-memory.ts`). The method and the windows are those of `growth` in the same file. In a case with a probe, the last run is the FR-048 probe run. It types in the History filter during the review and the run, for the 001 SC-005 input targets. It has no B7 assert; the limit case only logs its B7 values (`tests/windows/history-revert-perf.test.ts`, the limit loop).

Release 0.1.8 (user decision of 2026-12-19): the B2 miss on 1 file is waived to 0.1.9 (T103). The 0.1.8 release gate G4 (freeze #4 31bb570b, app copy e9c7500d…) gave B2 R median 490.6 ms and S median 548.8 ms against 500 ms. The 0.1.7 app copy c4 gave R 406.5 ms and S 415.0 ms on the same day. So this is a real 0.1.8 slowdown, not PC drift. After F5, `list_remotes` and `review_submodules` hold both workspace read slots, and the key press waits. This is a waiver for the release, not a changed target (constitution VII).

Release 0.1.8 (user decision of 2026-12-19): the B7 miss of action 3 (S) on 10,000 files is waived to 0.1.9 (T104). The gate rerun gave a retained median of 35.2 MiB against 32 MiB, and a max of 50.4 MiB against 64 MiB. The first gate run on the same app copy gave 15.6 MiB over runs 1 to 9 before its time cap stopped it. The 0.1.7 gate runs gave 3.5 MiB and 21.1 MiB. No same-day 0.1.7 run exists. The investigator rated the miss as likely noise (about 75 %). The user chose the waiver. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged.

## Open items and reviewer defaults

- The user approved boards 1 to 9 and the defaults list with the Shift+R key (T004). On 2026-12-03 the user approved every other text with 9 changes (T066, research R7 "User decisions (2026-12-03)"). The reply does not name the S and Shift+S keys. Confirmed by the user on 2026-12-04 ("do recommendations").
- Actions 2 and 4 delete a file above 1 MiB with only its size and last-write time bound. Decision (2026-11-26): the general `paths` list of the modal (spec FR-009) names these deletes (spec FR-025). T066 puts both points on the user-review list. Confirmed by the user on 2026-12-04 ("do recommendations").
- `nested-repository`: `RevertRefusedFile` has no such reason, so the review refuses the whole set without a file list. An earlier refused file of the set then does not show its reason. Known limit (research R7 "WP3 findings").
- The T009 forward rows ran on 2026-11-25, and the T067 binary row on 2026-11-26 (research R7). Research R6 lists the forward claims that stay unverified.
- SC-010 B7 (tasks.md T095): user decision 2026-12-03, option A (research R7 "User decisions (2026-12-03)"). The median of runs 1 to 10 keeps at most 32 MiB, and no run keeps more than 64 MiB. Closed on 2026-12-03: the standard-method session of the action 3 limit case on copy m4 (329bd035, the 012 head with the approved texts) passed. B7 median 1.6 MiB, max 10.9 MiB (research R7 "T095 session on m4 (2026-12-03)"). The result stands; it gets no rerun. History: copy m3 kept 39.4 and 47.5 MiB in 2 of 10 runs against the old per-run budget of 32 MiB (research R7 "B7 margins (2026-12-03)"). The renderer share is constant on m3, and the service, shell, and GPU shares decide each miss. A debug-only service statistic cannot work in the release copy. A test-only service variant explains only the service share (research R7 "B7 retention analysis (2026-12-03)"). The diagnosis run splits the renderer share: about 25 MiB V8 spare heap, about 10 MiB CDP `Network` data of the test, at most about 10 MiB live state (research R7 "B7 diagnosis run (2026-12-03)"). The test-only change T098 kept the `Network` capture out of the after window; in the T098 run the renderer median fell only about 3 MiB. The user reverted T098 on 2026-12-03. Removing the spare heap needs a measurement-method change, which is a user decision. A forced GC before both windows lowered the renderer share to +2.5 MiB, but it moved the before window (research R7 "B7 GC diagnosis run (2026-12-03)"). The shell share rises at the run end and falls at later events, and in the shell code read, no action 3 shell handler keeps memory until a later request (research R7 "B7 shell share and session statistics (2026-12-03)").
- CDP `Network` in the B7 after window (tasks.md T098, LOW, test-only): closed on 2026-12-03, reverted by the user's B7 decision. B7 keeps the method that the session statistics come from (research R7 "T098 run (2026-12-03)", "User decisions (2026-12-03)").
- Notice band in wide and narrow (tasks.md T096): the History budget counts band rows, not the 2-row cap. User decision 2026-12-03: yes. It goes on a follow-up branch after the 012 merge into main, because the 012 product stays frozen at the merge candidate. Status 2026-12-24: done in code. The History budget now reserves the band at its cap. Open: the packaged check.
- Dock minimum (tasks.md T097): `commitDetailsMin` is 6 px below the constrained heading plus tab row in compact density. User decision 2026-12-03: yes, raise the compact constrained Dock minimum to 64 px. It goes on a follow-up branch after the 012 merge into main. Status 2026-12-24: done on 2026-12-23 (compact 64 px at 100 %).
- One preview read per keyboard range (tasks.md T101): user decision 2026-12-03. Rule (2026-12-23): a single Shift+Up or Shift+Down press previews its row at once. A keydown with `KeyboardEvent.repeat` true moves the marks and the focus and starts no read. The shown diff stays until the range ends. Then the last marked file loads. The range ends at the keyup of the arrow key or of Shift, at a window blur, when the focus leaves the list, and when the list unmounts (a profile change). After a Refresh during the hold, the same path loads from the new listing. A path that the new listing does not hold loads nothing. A keyup without a held move sends nothing. A click or another selecting key during the hold replaces the pending file. A keyboard range over N file rows starts one preview read, not N. No timer debounce. It goes on a follow-up branch after the 012 merge into main (research R7 "T075 diagnosis (2026-12-03)", "User decisions (2026-12-03)"). Status 2026-12-24: done on 2026-12-23.
- SC-012 contrast theme (verified, tasks.md T045): the T049 forced-colors case used the CDP `forced-colors` emulation (research R7 "T049 packaged run"). The user run t045-contrastc on copy m5 used a real Windows contrast theme without emulation: 1 pass, 0 fail (research R7 "T045 user reruns on copy m5 (2026-12-05)"). User decision 2026-12-03: the user runs a real Windows contrast theme together with the T045 text-size runs. The case "SC-012 in a Windows contrast theme" runs only when `SystemParametersInfoW(SPI_GETHIGHCONTRAST)` reports `HCF_HIGHCONTRASTON`.
- Packaged IME: constitution 4.1.0 VI sets the IME evidence for a key on a non-editable focus. The T045 CDP record meets it (research R7). No control mutation 18 runs. Take the record again when the WebView2 major version changes.
- `merge.renormalize`: the T010 oracle fixture differs from `git revert` (research R7). The refusal stays (spec FR-051).
- Retained patches: each listing keeps only the patch of its last `readCommitFile` (contract Δ3, Δ5; tasks T068a and T068b).
- Skipped on purpose: removing empty folders after a delete; following later renames (refused `not-tracked`); a rename back with unstaged changes; a `bytes` write to an absent target; a review cap for merges.

## Phases

### Work packages, in run order

| WP | Scope | Depends on | Agent |
| --- | --- | --- | --- |
| WP0 | specs/012 spec, plan, data model, contract, research, tasks; the D14 doc notes; the mockup | — | implementer; mockup frontend-implementer |
| WPd0 | the forward-direction documents and doc notes (T053 to T055) | WP0 | implementer |
| WP1 | `envelope.ts`, `errors.ts`, schemas, contract tests | WP0 | implementer |
| WPd1 | the forward contracts: `envelope.ts`, `channel.ts`, `trust/ask.ts`, schemas, `history-pick-contract.test.ts` (T056 to T058) | WP1, WPd0 | implementer |
| WP2 | `revert.ts`, `multi-publish.ts`, `workbench-review.ts`, `commit-changes.ts`, `commands.ts`, `session.ts`, 008 regression tests | WP1, WPd1 | implementer-xhigh |
| WP3 | `history-revert.ts` (`observeHistory` with its status pre-pass, `pathReason`), `revert.ts` (`runRevert` `staleStop` and the delete outcome, `FilePlan.pair`, the `indexPartOf` fallback; T025), `commit-changes.ts` (T068b), `tests/git/history-revert-*`, `tests/git/history-pick-*`, `tests/git/history-reset-commit.test.ts` | WP2 | implementer-xhigh |
| WP4 | `process_requests.rs` gate and its test | — | implementer (local Rust) |
| WP5 | `CommitChanges.tsx`, `history-revert-text.ts`, `shortcuts.ts`, `Workbench.tsx`, `trust/ask.ts`, `file-tree.ts`, `ChangesPane.tsx`, frontend tests | WP1, T004 | frontend-implementer |
| WP6 | app-folder override, packaged and perf tests | WP3, WP4, WP5 | implementer writes, scout runs |
| WP7 | `tests/wsl/history-revert-wsl.test.ts` | WP3, WP4 | implementer (WSL alone) |

WP2 changes:
- The per-file plan (`revert.ts`) gains `write`: merged bytes or a delete.
- `runRevert` gets a merged-bytes loop and a permanent-delete step after the D5a loop, and folds outcomes per file.
- `indexPartOf` falls back to an entry `{entryId, category}` for clean paths.
- `FileItem.entry` narrows to a `Pick`. `prepareFiles` reads the mode only when staging.
- `targetFacts()` is extracted from `wholeFiles`.
- `commands.ts` gains `merge-file`, `hash-object -w` with and without filters, `check-attr merge`, `ls-files -v` with paths, and the `config get --type=bool` read.

- `workbench-review.ts` `REVERT_ACTIONS` gains the 6 actions, and `started()` maps them to the 008 markers (D9).

WP3 changes (T025):
- `revert.ts` `runRevert`: a delete path that the published index part removed and whose file keeps its review digest gives `unstaged-only`. `staleStop` gives it the code `stale` when a stale earlier write stopped the run (data-model §9).
- `history-revert.ts`: the `observeHistory` status pre-pass refuses a staged rename outside the row pair with `STALE_SELECTION`. `pathReason` lets the exact pair follow the `R` rows. `FilePlan.pair` and the `indexPartOf` fallback keep both rename paths in one status process.

Run order (scope decision 7): WPd0 and WPd1 first in this branch, then WP2 (grown), WP3 (grown), WP5 (grown), WP6, and WP7.

Main risks: the WP2 refactor of the 008 run loop (the 008 git and packaged tests stay the gate), and `merge-file` verdicts that differ from `git revert` or `git cherry-pick` (WP3 oracles, research R6 forward risks).

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

| Violation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| None. The conditional row "VI, packaged IME unverified" closed on 2026-11-28: constitution 4.1.0 VI sets the IME evidence for a non-editable focus, and the T045 record meets it. | | |
