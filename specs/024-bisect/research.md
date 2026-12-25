# Research: Bisect

**Feature**: `specs/024-bisect` | **Date**: 2026-12-10

Sources: the Git v2.55.0 tag (README minimum): `builtin/bisect.c`, `bisect.c`, `bisect.h`, `wt-status.c`, `Documentation/git-bisect.adoc`, `rev-list-options.adoc`, `git-worktree.adoc`, `git-show-ref.adoc`, `git-merge-base.adoc`. Probes P1 (linear, 8 commits) and P2 (merge history): local scratch repositories, Git 2.56.0.windows.2, 2026-12-10. Each probe fact below names its probe. Source facts were read at v2.55.0 unless a line names Git 2.56. Tasks T010 to T013 repeat the probes on Git 2.55.0 and on WSL.

T001 (2026-12-11): citations checked against the v2.55.0 tag (local scratch report). Differences are recorded in R3, R4, R5, R7, G4, spec.md, and contracts/operations.md Δ2. The Git for Windows fork was not read; upstream sources stand in for it. Probe facts stay with T010 to T012.

## R1 Exit codes: none decides an outcome

- Decision: no exit code of `git bisect start`, `good`, `bad`, `skip`, `next`, or `reset` decides an outcome. Fresh reads after the step decide (spec FR-002).
- Rationale: git-bisect(1) defines exit codes only for the script of `bisect run` (0, 1 to 127 except 125, 125). It defines none for the other subcommands.
- Source facts, not a contract: `cmd_bisect` returns 0 for success and for "first bad commit found" (`is_bisect_success`), and `-res` otherwise: 1 `BISECT_FAILED`, 2 `BISECT_ONLY_SKIPPED_LEFT`, 3 `BISECT_MERGE_BASE_CHECK`, 4 `BISECT_NO_TESTABLE_COMMIT` (`bisect.h`). P1: the last skip that leaves only skipped commits exits 2. A mark whose checkout fails exits 1.
- Contract gap: Git gives no machine-readable result of a step. Arbareto reads the state again (R2, R3).

## R2 Bisect fact (in progress)

- Decision: `active` needs a non-empty `BISECT_START` and an existing `BISECT_LOG`. `none` needs neither. Any other combination, or a failed stat, gives `unknown` (spec FR-001).
- Rationale: two Git readers disagree. `wt-status.c` `wt_status_check_bisect` tests that `BISECT_LOG` exists. `builtin/bisect.c` tests that `BISECT_START` is not empty (`is_empty_or_missing_file`, for example in `bisect_start` and `bisect_autostart`). Arbareto accepts only the case where both agree.
- Paths: `rev-parse --path-format=absolute --git-path BISECT_START --git-path BISECT_LOG ...`, as `markerPathArgs` does for the operation markers (`commands.ts`). P1: in a linked worktree, `--git-path BISECT_START` gives `.git/worktrees/<name>/BISECT_START`.
- Bisect is not an operation state. `wt_status_get_state` checks bisect outside the merge, rebase, and cherry-pick chain, so a bisect and a merge can exist together. The fact is a separate field (data-model §1).
- Per worktree: git-worktree(1) "Refs" states that refs inside `refs/bisect` are not shared. P1: a linked worktree lists 0 bisect refs while the main worktree lists 2.

## R3 Result and only-skipped state

- Decision: let R be the commits of `rev-list <bad> --not <good>...` (the bisect range). After the ancestor check below, the result exists when R is exactly {bad}. The first bad commit is the commit of `refs/bisect/bad`. The only-skipped state exists when R has more than one commit and every commit of R except bad has a `refs/bisect/skip-<oid>` ref (spec FR-024).
- Documentation: git-bisect(1): "Eventually there will be no more revisions left to inspect ... The reference `refs/bisect/bad` will be left pointing at that commit." git-rev-list(1) `--bisect`: "repeatedly generate and test new 'midpoint's until the commit chain is of length one." git-log(1) `--bisect` defines the range: `refs/bisect/bad`, then `--not` and `refs/bisect/good-*`.
- Source check (`bisect.c` `bisect_next_all`): Git finds the result when the first commit after `find_bisection` and `managed_skipped` is the bad commit. Without skip refs, `find_bisection` never puts the bad commit first while R has 2 or more commits, because the bad commit has distance 0. Here "distance" is `min(weight, nr - weight)` (`best_bisection`). The bad commit reaches all `nr` commits, so its distance is 0, and every other commit has at least 1. The early return of `approx_halfway` needs `2 * weight - nr` in -1 to 1, which the bad commit meets only when `nr` is 1. With skip refs, `best_bisection_sorted` sorts by the same distance, and `managed_skipped` removes the skipped commits. When only the bad commit stays and `tried` is not empty, `error_if_skipped_commits` gives `BISECT_ONLY_SKIPPED_LEFT`.
- Ancestor check (`bisect.c` `check_good_are_ancestors_of_bad`, v2.55.0): before each step, Git skips the check when `BISECT_ANCESTORS_OK` exists. Otherwise, when a good commit is not an ancestor of the bad commit, `check_merge_bases` takes `repo_get_merge_bases_many(bad, goods)` (v2.55.0 name). A merge base equal to the bad commit stops with `BISECT_MERGE_BASE_CHECK`. When the bad commit is not `BISECT_EXPECTED_REV`, Git stops with `BISECT_FAILED` (exit 1) instead (`handle_bad_merge_base`). Arbareto uses no exit code, so the state rule does not change. A good or skipped merge base passes. A skipped merge base gives a warning, and the check continues. Any other merge base is checked out for a test (`BISECT_INTERNAL_SUCCESS_MERGE_BASE`), and no file is written. When the check passes, Git creates `BISECT_ANCESTORS_OK`. Git accepts the file only as a regular file (`S_ISREG`). With no good mark, Git skips the check and writes no file. When Git cannot create the file after a passed check, it warns and still runs the range step. Arbareto then shows `testing` while Git printed a result. This is a known gap (G4). A mark on a commit other than `BISECT_EXPECTED_REV` deletes the file (`bisect_state`), and the next step writes it again. A fresh read between those steps finds no file and takes the merge-base path, which gives the correct state.
- Decision (spec FR-024, FR-026), with both marks:
  1. R is empty: `inconsistent`.
  2. `BISECT_ANCESTORS_OK` is missing: Arbareto runs `merge-base --all <bad> <good>...`. A printed bad commit gives `inconsistent`. Otherwise the state is `testing`. When a merge base is neither good nor skipped, it is the commit that Git tests next (`mergeBase`). Never `result`.
  3. `BISECT_ANCESTORS_OK` exists: the range rule above (`result`, `only-skipped`, or `testing`).
- `git merge-base --all A B C` computes the merge bases of A and a hypothetical merge of B and C (git-merge-base(1)). That equals `repo_get_merge_bases_many(rev[0], ...)` with the bad commit first (`get_bad_and_good_commits`). The command takes no `--stdin`, so the good count is bounded by the 001 command-line bound. Above it, the read gives `UNSUPPORTED_BISECT` `too-many-marks`. Note (analyze 2026-12-11): the read gives the state `unsupported` with reason `too-many-marks`, not a refusal (contract Δ2, data-model §3 step 8).
- P2: merge fixture `G0-a1-a2` and `G0-b1-b2`, merged to M. Start M bad, G0 good, then a2 good: Git keeps `BISECT_ANCESTORS_OK` and tests b2 (Git 2.56.0 probe; the count is 4). Start b2 bad and a2 good: `BISECT_ANCESTORS_OK` is missing, and Git checks out the merge base G0. After `good`, the file exists and Git tests b1. Start a2 bad, b1 good, then G0 bad: exit 3, and no file.
- P1: a 8-commit fixture, start with c8 bad and c1 good. After 3 marks the range count is 1, `refs/bisect/bad` is c5 (the known first bad), and HEAD stays at the last tested commit. Git does not move HEAD at the result.
- P1: 6 skips on the same fixture. The count stays 7 (bad plus 6 skipped). The sixth skip exits 2.
- Rejected: `rev-list --bisect-vars`. git-rev-list(1) defines its variable names (`bisect_rev`, `bisect_nr`, `bisect_good`, `bisect_bad`, `bisect_all`), but it does not use the refs in `refs/bisect/` and has no skip notion. Rejected: `--bisect-all`. Its line form "(dist=N)" is not defined in the documentation. Rejected: the `# first '<term>' commit:` line of `BISECT_LOG`. Its form is source text, not a contract.

## R4 Session shape (plain sessions only)

- Decision: Arbareto continues only a plain session. Each other shape gives the unsupported state with a reason, and only Stop stays available (spec FR-025).

| Reason | Read | Authority |
|---|---|---|
| `custom-terms` | `BISECT_TERMS` exists, and `git bisect terms --term-good` is not exactly `good` LF, or `git bisect terms --term-bad` is not exactly `bad` LF | git-bisect(1) "You can get just the old term with `git bisect terms --term-old` or `git bisect terms --term-good`". P1: `good\n` and `bad\n`. P2: after a bare `git bisect start`, `BISECT_TERMS` is missing and `git bisect terms --term-good` fails. Git then uses `bad` and `good` (`cmd_bisect` `set_terms`). So a missing file means the default terms. A missing file with bisect refs gives `unknown`. |
| `path-filter` | `BISECT_NAMES` bytes are not exactly LF | `bisect_start` writes `write_file(BISECT_NAMES, "%s\n", <sq-quoted pathspecs>)`. P1: an empty filter gives one LF byte. Missing file gives `unknown`. |
| `first-parent` | `BISECT_FIRST_PARENT` exists | `bisect_start` writes it only for `--first-parent`; `bisect_next_all` reads its existence. |
| `no-checkout` | `show-ref --exists BISECT_HEAD` exits 0 | git-show-ref(1) `--exists`: 0 exists, 2 missing, other values are errors. `bisect_next_all` uses `BISECT_HEAD` existence for `--no-checkout`. git-bisect(1) `--no-checkout` documents `BISECT_HEAD`. A bare repository assumes `--no-checkout`. |
| `reset-when-found` | `BISECT_RESET_WHEN_FOUND` is not empty | Git 2.56 adds `--reset-when-found` (RelNotes 2.56.0). The option takes `[=<where>]`. Both values run `git bisect reset`. With it, Git removes the bisect refs when it finds the result, so no fresh read can show the result. Git 2.55 has no such file, so a missing file is the normal case. |

- Contract gap: `BISECT_NAMES`, `BISECT_FIRST_PARENT`, and `BISECT_RESET_WHEN_FOUND` are source facts, not documented files. Arbareto reads them only to refuse. A read failure gives `unknown`, never `active`.

## R5 Marks

- `git bisect start` with no arguments: writes `BISECT_START`, `BISECT_LOG`, and `BISECT_NAMES`. It writes no `BISECT_TERMS` and moves no HEAD. The first `good` or `bad` mark writes `BISECT_TERMS` (`bad` LF `good` LF). Git 2.56.0 probe T010 confirms R4 and corrects the earlier P1 note.
- `git bisect bad <oid>` and `git bisect good <oid>`: `bisect_write` writes `refs/bisect/bad` or `refs/bisect/good-<oid>`, then `bisect_auto_next` checks out the next commit when both marks exist.
- `git bisect skip <oid>`: writes `refs/bisect/skip-<oid>`. The range form of skip stays out of scope.
- `git bisect skip` writes no `BISECT_TERMS` (`check_and_set_terms` returns 0 for `skip`). A terminal session with only skip refs gives `unknown` (data-model §3 rule 2). That is a safe refusal, not an error.
- `git bisect next`: git-bisect(1) "Bisect next" defines it as the explicit next step.
- Mark rules (spec FR-013): Arbareto adds no order rule, because Git's ancestor check handles merge histories (R3, P2). A commit with a mark gets no second mark from Arbareto. Git stops when one commit is both good and bad ("was both"), so this rule avoids a known failure.
- Range count: `rev-list --count --stdin` with lines `<bad>` and `^<good>`. The `--stdin` input avoids the command-line bound with up to `REF_LISTING_RECORDS` good refs.
- Only-skipped check: only when the count minus 1 is at most the skip-ref count, `rev-list --stdin` lists R, and the service compares the set with the skip commits.

## R6 Refs read

- `for-each-ref --format=%(refname)%00%(objectname)%00%(symref) refs/bisect/` in the current worktree, through the existing ref listing and its bounds (`REF_LISTING_RECORDS`, `REF_LISTING_BYTES`).
- Names: `refs/bisect/bad`, `refs/bisect/good-<hex>`, `refs/bisect/skip-<hex>` (`bisect_write`). Arbareto takes the commit from `%(objectname)`, never from the name suffix. Any other name under `refs/bisect/` with default terms gives `unknown`.
- `refs/bisect/` refs are refs in the ref store. The reftable format keeps them too. `for-each-ref` reads both formats.

## R7 HEAD moves and safeguards

- Each step that moves HEAD runs `git checkout -q <oid> --` (`bisect.c` `bisect_checkout`) or `git checkout --ignore-other-worktrees <start> --` (`bisect_reset`). The checkout runs the `post-checkout` hook and the configured filters. So every step needs the `workbench` trust class (spec FR-003).
- Git writes the mark ref before the checkout. P1: with a tracked change that the next commit touches, `git bisect bad` wrote `refs/bisect/bad`, the checkout failed, and HEAD stayed. The fresh read shows this half step (spec US4).
- A plain `git checkout` refuses to overwrite an untracked file that is not ignored. git-checkout(1) implies this only through the `--force` text. Probe T010 confirms it on Git 2.56.0. It overwrites an ignored file, because `--overwrite-ignore` is the default. The 004 "Keep changes" switch accepts the same Git behavior. The 004 untracked check exists for `stash push` rollback, which bisect does not run. So bisect adds no untracked check. Probe T012 confirms both cases on Git 2.55.0 (2026-12-25).
- Tracked changes: Git carries changes that do not conflict into the next commit. Arbareto refuses them (spec Clarifications Q2), with the 004 read `status --porcelain=v2 -z --untracked-files=no`.
- `git bisect start` during a bisect resets the old session first. Arbareto offers start only with the fact `none`.
- `git bisect reset` with an empty `BISECT_START` still cleans the state (v2.55.0 `bisect_reset` ends with `return bisect_clean_state()`). Git 2.56.0 probe: exit 0, no bisect ref or file stays, HEAD stays detached.
- `git bisect reset` and `git bisect reset HEAD` with a lone `BISECT_LOG` (`BISECT_START` missing or empty): Git 2.56.0 probe gives exit 0, and no bisect file stays. So Stop clears the `unknown` fact of a lone `BISECT_LOG`. Git 2.55.0 gives the same result (T012, 2026-12-25).

## R8 History range rows

- Decision: the range filter uses the 002 page reader with start point `<bad>` and the excluded points `<good>...`. This equals git-log(1) `--bisect`, which `git bisect visualize` uses.
- Open item O-1 (probe T013): the 002 paging rule must accept excluded start points. If it does not, the toggle refuses with `UNSUPPORTED_BISECT` reason `range-unavailable`, and plan.md records the gap.
- O-1 answer (code reading, T013): `history-topology.ts` `end()` gives `MALFORMED` while a listed parent has no row (`pending > 0`). An excluded start point leaves such parents, so the 002 page reader rejects the range. Scope `bisect` refuses with `UNSUPPORTED_BISECT` `range-unavailable` (plan.md R-1). Note (2026-12-11): user decision 2026-12-11 drops scope `bisect` and `range-unavailable` (spec FR-021). Decision 2026-12-11 (H3) removes the code `UNSUPPORTED_BISECT` (contract Δ5).
- Dropped by user decision 2026-12-11: History gets no range filter, no scope `bisect`, and no reason `range-unavailable` (spec FR-021). R8 stays as the record of the O-1 answer.

## R9 Git Extensions reference (ideas only)

- Git Extensions offers Bisect from the revision grid menu: mark good, mark bad, skip, and stop. It shows the bisect refs as labels. Arbareto borrows the menu entry and the labels. It adds the bar and the result from refs. The range filter is dropped by user decision 2026-12-11.

## Gaps recorded

- G1: no exit code of `git bisect` subcommands decides an outcome (R1).
- G2: the result is message text only. The ref and range rule of R3 replaces it.
- G3: the session-shape files of R4 are source facts. Arbareto uses them only to refuse.
- G4: `BISECT_ANCESTORS_OK` is a source fact, not a documented file. Arbareto needs it to know whether Git's range step applies (R3). A failed stat gives `unknown`. When Git cannot create the file after a passed check, Git still finds the result, and Arbareto shows `testing` (R3, T001).
- G5: `merge-base --all` takes no `--stdin`. Sessions with more good marks than the command-line bound give `UNSUPPORTED_BISECT` `too-many-marks`. Note (analyze 2026-12-11): this is the state `unsupported` with that reason, not a refusal (data-model §3 step 8). Decision 2026-12-11 (H3): the code `UNSUPPORTED_BISECT` is removed (contract Δ5).
- G6: `git bisect next` writes no documented fact that names the commit it checks out. A HEAD change after Check out next commit gives `COMPLETED_WITH_EFFECTS`, never a confirmed success.
- G7 (withdrawn): an earlier note said that `git bisect reset` cleans nothing without `BISECT_START`. The Git 2.56.0 probe (R7) shows that Stop cleans a lone `BISECT_LOG`. If a Git version leaves the file, the fresh read still gives `unknown`, and the Stop outcome reports that no intended effect happened.

## Probe record (T010 to T012)

- Git 2.56.0.windows.2 only. Git 2.55.0 exists only in a WSL distro on this PC, so T010 to T012 stayed open for 2.55.0 until the record of 2026-12-25.
- Confirmed on 2.56.0: R2 paths in a linked worktree, R3 P1 and P2 (with the b2 correction), R4 file bytes (`BISECT_NAMES` LF; path filter `'--' 'f'` LF; `BISECT_FIRST_PARENT` LF; `BISECT_RESET_WHEN_FOUND` `original` LF; custom terms `new` LF `old` LF with `refs/bisect/new` and `refs/bisect/old-<oid>`), R5, R7 half steps (tracked change and untracked file in the way: the ref is written, HEAD stays), and the R7 reset cases.
- `BISECT_ANCESTORS_OK` is an empty file. Git also writes `BISECT_EXPECTED_REV`. Arbareto does not read it.
- 2026-12-25, Git 2.55.0 (`Ubuntu-26.04`), the same probe script in disposable repositories:
  - T010 confirmed: the paths and refs per worktree (R2). R3 P1: range count 1 at c5, HEAD stays, and the sixth skip exits 2 with count 7. R3 P2: the four merge-base cases, with exit 3 for a bad merge base. R5: a bare start writes no `BISECT_TERMS`.
  - T011 confirmed: the R4 file bytes of custom terms, a path filter, and `--first-parent`. `show-ref --exists BISECT_HEAD` exits 0 with `--no-checkout` and 2 without it.
  - T011 difference: `git bisect start --reset-when-found` exits 1 and writes no `BISECT_RESET_WHEN_FOUND`. R4 expects this, because Git 2.56 adds the option.
  - T012 confirmed: both half steps (the ref is written, HEAD stays, exit 1), an ignored file that Git overwrites, and all R7 reset cases, with a lone `BISECT_LOG` too. `branch -d` of the start branch exits 1, and the branch stays.
  - T012 confirmed: a KILL during the `post-checkout` hook of a mark leaves the ref written and HEAD at the next commit, as on 2.56.0.

## Post-release review 2026-12-20

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 024 parts (4dbd151c, b61ac965, 528f4d47, d61f137b, 20594ac8, merge db78aa23, b2803c4a, be6378bd, 0bc81bdf). Static review, no runs. Skills: `ponytail-review`, `web-design-guidelines`.
- Not checked (report): the `HistoryList.tsx` mark rendering and the be6378bd fix, `state/history-view.ts`, the workbench mutation lock, and `reconcile`. Not in the report's file list: `state/requests.ts`, `bridge.ts`, and `close.rs`. The bar refresh path in `Workbench.tsx` was not traced. So tasks.md T093 stays open.
- Verdict: ship (already shipped). 024 counts: must-fix 0, should-fix 0, nit 3, suspicions 1 (not verified). No heuristic found. The review withdrew its early `BISECT_LOG` finding: Git `cmd_bisect__reset` calls `bisect_clean_state()` also after "We are not bisecting.", as R7 and the Git 2.56.0 probe record.
- Nits 1 to 3 are tasks.md T094. Suspicion S2 (the bar marks an old HEAD) is T095.
- Verify-fixed, early review 2026-12-10 (must-fix 0, should-fix 3, nit 6): S1 (merge-base bound), S3 (symref bisect record), N6, N7, and N9 are fixed. S2 (lone `BISECT_LOG` remedy) is not needed. N4 (status tuple), N5 (extra `conflicted` read), and N8 (trust ask "switch") are not fixed (T094).
- Status 2026-12-22 (T094): N4 is fixed. N5 is not a defect, and the read stays. The framework gate passes `unmerged = false`, so only this read gives `CONFLICTED`. N8 is open.
- Report in local scratch review-0118/024-025.md.

## Follow-up review 2026-12-20

- Scope: the 024 parts of v0.1.7..v0.1.8 that the first review did not read. The follow-up review 2026-12-20 (local scratch review-0118/followup-B.md) read the be6378bd diffs of `HistoryList.tsx` and `history-view.ts`, `Workbench.tsx` lines 2225-2340 (bar path), `BisectBar.tsx`, parts of `requests.ts`, `bisect.ts` lines 243-260, and the bisect part of `refs-parser.ts`. The follow-up review 2026-12-20 (local scratch review-0118/followup-A.md) read the `CommitDetails.tsx` diff. Static review, no runs.
- Not read: the workbench mutation lock and `reconcile`, `bridge.ts`, the `close.rs` names of d61f137b, and the rest of `requests.ts`. So tasks.md T093 stays open.
- Verdict: ship stays (already shipped); T095 and T096 are 0.1.9 first items. 024 counts: must-fix 0, should-fix 1 (T095), nit 1 (N3, T096), suspicions 1 (T097).
- Should-fix 1 confirms suspicion S2 (T095): a Good or Bad click can mark the HEAD of the last `readBisect`, not the checked-out commit. The `bisect-mark` review never compares the commit with HEAD. N3 (T096) classifies a label kind by prefix, which breaks the no-heuristics rule.
- Checked with no defect: the be6378bd icon table is keyed by kind, an unknown kind shows its name, bisect chips get no menu, and forced colors keep the dashed skip border.
- Reports in local scratch review-0118/followup-A.md and review-0118/followup-B.md.
- 2026-12-25, formal review of the 024 code on 9019e8c3 (T093), the unread parts included. Verdict: pass, nothing blocks the release.
