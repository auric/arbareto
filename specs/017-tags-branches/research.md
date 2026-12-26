# Research: Tags and Branch Commands

**Feature**: `specs/017-tags-branches` | **Date**: 2026-12-10

Sources: Git v2.55.0 source and documentation (`builtin/revert.c`, `sequencer.c`, `builtin/branch.c`, `Documentation/git-push.adoc`, `git-ls-remote.adoc`, `git-cherry-pick.adoc`, `sequencer.adoc`, `git-update-ref.adoc`, `git-for-each-ref.adoc`, `git-rev-list.adoc`). The earlier Arbareto artifacts 003, 004, 010, and 011. The Git Extensions gap scan of 2026-12-10 (local scratch). No probe ran for this research. Each "Probe" line names a fact that a test task must confirm on Git 2.55 before code depends on it.

## R1 What is already shipped

- Decision: 017 adds no requirement for merge options, annotated tags, configuration-driven tag signing, or the parent choice of one merge-commit pick.
- Evidence:
  - Merge options: 004 FR-022. `workbench-commands.ts:426-432` builds `--squash`, `--no-ff`, and `--no-commit`. `IntegratePanel.tsx:133-154` shows the Merge commit and Squash results and the Don't commit option.
  - Annotated tags: 010 FR-030. `workbench-commands.ts:499` builds `tag -m <message>`.
  - Signed tags: 010 FR-032. An annotated tag passes `-m` without `-a`, so `tag.gpgSign` and `tag.forceSignAnnotated` apply.
  - One merge-commit pick: 010 FR-050, plan D5. `workbench-commands.ts:505-510` builds `-m <n>`.
- Alternatives considered: an explicit `-s` or `-u <key>` option. Rejected for 017. 010 FR-005 forbids a signing override. Git gives no machine-readable key list (product question PQ-1).
- Gap scan correction: the scan lists merge options as "partly". The code and 004 FR-022 show them as shipped.

## R2 Local tag delete

- Decision: `update-ref --no-deref -d refs/tags/<name> <oid>`. No `git tag -d`.
- Rationale: git-update-ref(1) deletes "after verifying that it still contains <old-oid>". `git tag -d` binds no old value. The 004 branch delete uses the same form (`workbench-commands.ts:414-416`).
- Facts read in the review:
  - Object ID: `rev-parse --verify --quiet --end-of-options refs/tags/<name>`. git-rev-parse(1): with `--verify --quiet`, a missing ref exits non-zero with no output. That gives `UNKNOWN_TARGET`.
  - Object type: `cat-file -t <oid>`. `tag` means annotated. `commit`, `tree`, or `blob` means lightweight.
  - Peeled commit: `rev-parse --verify --quiet <oid>^{commit}`. A non-zero exit means no commit (a tag of a tree or a blob). The count is then zero.
  - Commits that only this tag holds: the 011 `onlyTips` read (`sync-commands.ts:100-106`) with `--exclude=<name>` before `--tags`. git-rev-list(1): patterns for `--tags` do not start with `refs/tags/`.
- Reflog: Git removes the reflog of a deleted ref. Tags usually have no reflog. The confirmation states no recovery path.
- Hooks: `update-ref` runs the `reference-transaction` hook (githooks(5)). So the class is `workbench`.

## R3 One-tag push and remote tag delete

- Decision, push: `push --porcelain --progress --no-recurse-submodules --no-follow-tags -- <remote> refs/tags/<name>:refs/tags/<name>`.
- Decision, delete: `push --porcelain --progress --no-recurse-submodules --no-follow-tags --force-with-lease=refs/tags/<name>:<localOid> -- <remote> :refs/tags/<name>`.
- Rationale:
  - An explicit refspec on the command line replaces `remote.<name>.push` and `push.default` (git-push(1) "<refspec>").
  - `--no-follow-tags` overrides `push.followTags` (git-push(1) `--follow-tags`). So only the named ref moves.
  - git-push(1) `--force-with-lease=<refname>:<expect>`: protects the ref "by requiring its current value to be the same as the specified value <expect> (which is allowed to be different from the remote-tracking branch we have for the refname...)". A tag has no remote-tracking ref, so the expected value is the local tag object ID.
  - `pushArgs` (`sync-commands.ts:88-93`) refuses a delete without a lease. The new tag step keeps that rule.
- Outcome: git-push(1) "OUTPUT" defines the porcelain flags: space fast-forward, `+` forced, `-` deleted, `*` new ref, `!` rejected or failed, `=` up to date. The flag decides. The bracketed summary and the reason are message text and never decide.
- After `!` on a delete: `ls-remote --exit-code -- <remote> refs/tags/<name>`. git-ls-remote(1): exit 2 when no matching refs exist. Exit 0 with a line gives the remote value. The 011 FR-012 rule applies: only when the fetch URL equals the push URL byte for byte. Otherwise the reason stays `rejected`.
- After `!` on a push: no follow-up read. The outcome is `refused` with the output tail. A later product decision can add the same check.
- Stale lease line: 011 research R2 P8, P9 show the source field `(delete):<dst>`. The 011 parser accepts it (`sync-parsers.ts`). Probe P1: confirm the same field for `refs/tags/<name>`.
- Remote refusals: the 011 review rules (several push URLs, mirror, remote helper; 011 FR-005, FR-017) apply to the chosen remote. Reuse `remote-delete.ts` and `ref-facts.ts`.
- Dumb HTTP: 011 FR-007 records that a dumb HTTP server ignores the lease. The same statement applies to the remote tag delete.
- Network: the review reads no network fact. The step is the first network use (003 FR-041).
- Contract gap G1: Git reports why a tag push was rejected only in message text. Arbareto states "refused" and the output tail, and never names a cause.

## R4 Set and remove upstream

- Decision, set: `branch --set-upstream-to=<refs/remotes/<remote>/<branch>> --end-of-options <branch>`.
- Decision, remove: `branch --unset-upstream --end-of-options <branch>`.
- Rationale:
  - `builtin/branch.c` (v2.55.0, lines 983-996): `--unset-upstream` dies with exit 128 when the branch has no merge configuration. Otherwise it removes all values of `branch.<name>.remote` and `branch.<name>.merge` and nothing else. So `pushRemote`, `rebase`, and other keys stay.
  - A full `refs/remotes/...` name is unambiguous. The 011 mapping (`ref-facts.ts`) proves that exactly one fetch refspec maps it (011 FR-003).
  - `--end-of-options` stops a branch name that starts with `-` from being read as an option (the rename step uses it, `workbench-commands.ts:411`).
- Outcome: a fresh `for-each-ref --format=%(upstream)` read of `refs/heads/<branch>` after the step. Equal to the chosen ref, or empty after a remove, confirms. Git documents no exit codes for `git branch`, so the exit code alone never confirms.
- Stale check: the review binds `%(upstream)` and the raw `branch.<name>.remote` and `branch.<name>.merge` values (`config --get-all -z`). The run reads them again before Git starts.
- Residual race: Git writes the configuration with its own lock file. No compare-and-set exists. An external write between the check and the step can win. Constitution III: application serialization is not control over external Git processes. The fresh read reports the actual result.
- Trust: githooks(5) lists no hook for a configuration write. The step reads no index and runs no filter. Decision: no trust prompt (004 FR-069). Probe P2: a test sets every hook in `core.hooksPath` to write a marker file and asserts that no marker appears after set and remove.

## R5 Batch delete of merged branches

- Decision, list: `for-each-ref --merged=<targetOid> --format=<004 branch listing format> refs/heads/`.
- Rationale: git-for-each-ref(1) `--merged[=<object>]`: "Only list refs whose tips are reachable from the specified commit". The target is bound by object ID, so a moved target cannot change the list during the review.
- Exclusions: the current branch (HEAD symref), the target ref, and a branch held by another worktree (`readWorktrees`, `heldElsewhere`, `branch-ops.ts:145-148`).
- Default-branch note: `symbolic-ref -q refs/remotes/<remote>/HEAD` for each remote that an upstream names (011 read 6, `sync-commands.ts:96-98`). A branch whose `%(upstream)` equals that target starts unchecked. Exit 1 (absent or not symbolic) gives no note. This is a Git fact, not a name pattern.
- Run: for each checked row, in list order, the 004 `deleteSteps` (`branch-ops.ts:131-136`): `update-ref --no-deref -d <ref> <oid>`, then `config --remove-section branch.<name>` when the section exists. Before the first step, `rev-parse --verify --quiet <targetRef>` must equal the bound target. Before each delete, `merge-base --is-ancestor <oid> <targetOid>` must exit 0. git-merge-base(1): exit 0 when ancestor, 1 when not. Any other exit stops the run.
- Squash and rebase merges: Git cannot see them through ancestry. Arbareto does not list them. No patch-ID or subject heuristic applies.
- Limit: 1,000 rows (new contract constant `MERGED_BATCH_ROWS`). The read stops at 1,001 records and refuses with `limit`.
- Alternatives considered: one `update-ref --stdin` transaction for all deletes. Rejected: it does not remove the `branch.<name>` sections, and one moved branch would fail the whole batch. The per-branch form reuses tested code.

## R6 Several commits in one cherry-pick

- Decision: `cherry-pick [-x] <oid1> … <oidN>`, oldest first in the reverse History row order. A selection with a merge commit and two or more commits refuses with `merge-in-selection`.
- Order: `builtin/revert.c` (v2.55.0, lines 241-242) sets `opts->revs->no_walk = 1` and `opts->revs->unsorted_input = 1`. So Git applies the commits in command-line order and walks no ancestry.
- Merge commits: `sequencer.c` `do_pick_commit` (v2.55.0, lines 2315-2337). A merge without `-m` fails. A non-merge commit with a mainline above 1 fails with "does not have parent". One `-m` applies to every commit. So a mixed selection works only with parent 1, and the result would hide the parent choice. Default: refuse (PQ-4).
- `-x`: git-cherry-pick(1) `-x`: "append a line that says (cherry picked from commit ...)". It applies to a single pick and to a sequence.
- Refusals before the run: each commit that HEAD holds (`merge-base --is-ancestor <oid> HEAD` exit 0) gives `already-on-branch` with its ID. The other 010 refusals apply once (detached, unborn, `CONFLICTED`, `dirty-tree`).
- Limit: 100 commits (new constant `PICK_COMMITS`). 100 object IDs of 64 hex characters stay far below the command-line bound.
- Outcome: confirmed when the state is normal, `rev-list --count <oldHead>..HEAD` equals N, `rev-list --first-parent --count <oldHead>..HEAD` equals N, `merge-base --is-ancestor <oldHead> HEAD` exits 0, and no tracked change exists. Otherwise the 010 plan D5 rows apply.
- Stop: a sequence that stops leaves `CHERRY_PICK_HEAD` and the `.git/sequencer` folder (010 research P1, P2c). The status reader maps it to `cherry-picking` with the sequencer marker.
- Contract gap G2: the remaining commits of a sequence exist only in `.git/sequencer/todo`. Git documents no format for that file for cherry-pick. So Arbareto shows no remaining count.

## R7 Skip, Abort, and Continue of a cherry-pick sequence

- Decision: allow `cherry-pick --skip`, `--abort`, and `--continue` during `cherry-picking` with the sequencer marker.
- Rationale: `Documentation/sequencer.adoc`: `--skip` "Skip the current commit and continue with the rest of the sequence." `--abort` "Cancel the operation and return to the pre-sequence state." 010 refused the sequence because its Abort confirmation did not state the HEAD move (010 plan D6). The new confirmation states it from the documented rule.
- Kept refusals: a revert sequence (`reverting` with the marker) and `sequencer-active` without `CHERRY_PICK_HEAD` keep `sequence`. Contract gap G3: without `CHERRY_PICK_HEAD`, only the undocumented `.git/sequencer/opts` names the kind.
- Outcome: the 003 `runConflictAction` rule (010 plan D6). A Skip or Continue that stops again shows the band again.

## R8 Remote preselection for tag actions

- Decision: `for-each-ref --format=%(upstream:remotename) <HEAD ref>`. A non-empty value that names a configured remote is preselected. Else one configured remote (`remote` listing) is preselected. Else none.
- Rationale: git-for-each-ref(1) defines `upstream:remotename`. A choice made by the user always wins. No remote is guessed.

## R9 History multi-select

- Decision: the selection is a set of commit IDs with an anchor and a focus row. The details dock follows the focus row. The selection holds only commit rows that the list shows.
- Rationale: 004 FR-034 uses Ctrl, Shift, and Shift+arrow for file lists. The History list keeps one Tab stop (010 FR-014). `HistoryList.tsx:517` sets `aria-selected` from a single selection today. The list gains `aria-multiselectable="true"`.
- Order for the pick: the reverse of the row order. The rows come from Git's log output, so the order is a Git fact.

## Probes for test tasks

- P1: stale-lease porcelain line for a tag delete shows `(delete):refs/tags/<name>`.
- P2: no hook runs for `branch --set-upstream-to` and `--unset-upstream`.
- P3: `--unset-upstream` keeps `branch.<name>.pushRemote` and `branch.<name>.rebase` byte-identical.
- P4: `push.followTags=true` with the tag push sends only the named tag.
- P5: a three-commit pick with a conflict on commit 2: `--skip` applies commit 3; `--abort` returns HEAD to the old value.
- P6: `-x` with a conflict stop and Continue keeps the "cherry picked from" line.

## Probe results and contract gaps (T004)

- P1 to P6: Git 2.55 confirmed each fact with plain Git in a local scratch repository. `tests/git/tags-branches-probes.test.ts` holds the six probes.
- P2 result: no hook ran for `branch --set-upstream-to` and `branch --unset-upstream`. Every githooks(5) hook was in `core.hooksPath`. A commit in the same repository ran its hooks. So `set-upstream` and `unset-upstream` take no trust class (plan D6).
- Gap G-1 (R3): a fetch refspec can map `refs/tags/<name>` to a local ref, for example `+refs/tags/*:refs/tags/*`. After a remote delete, transport.c `transport_update_tracking_ref` deletes that local ref. The probe deleted the local tag. That breaks spec FR-023. Decision: the review refuses with the new `SYNC_UNAVAILABLE` reason `tag-fetch-refspec`. A tag push keeps the mapping, because Git writes the pushed value.
- Gap G-2 (R5): a listed tip stays merged, because the listing binds the target object ID and each delete binds the listed tip. So the run reads no `merge-base --is-ancestor`, and the run result has no `not-merged` reason. The re-review before the run binds the target object ID (spec FR-035).
- Gap G-3 (R5): `--merged` also lists the current branch and the target. `mergedArgs` stops at `MERGED_BATCH_ROWS + 3` records, and the limit check counts the rows without those two.
- Gap G-4 (data-model §3): a row that a run cannot name again is unavailable. Reasons: `config-in-include` (004 delete rule) and `invalid-name` (the ref or its remote name is no valid UTF-8).
- Gap G-5 (data-model §4): the upstream plan shows the last `branch.<name>.remote` and `branch.<name>.merge` values and `remoteMissing`. The review binds every raw value. The plan has no `choices` list: the panel takes the remote-tracking refs from the refs read. After Remove upstream, the fresh raw keys confirm the removal, because `%(upstream)` is empty for a remote that `git remote` does not list.
- P7 (fix round 1, Git 2.56, plain Git in a local scratch repository): `branch --set-upstream-to` and `branch --unset-upstream` write and remove the two keys in the local file alone.
  - U1: the local file holds `remote`, and an included file holds `merge`. Unset removed the local `remote`, then exited 128. The included `merge` stayed.
  - U2 and U3: both keys in an included file, or both keys in the global file. Unset exited 128 and changed nothing.
  - S1: both keys in an included file. Set exited 0 and wrote the local keys, but `%(upstream)` kept the included value.
  - S2: `merge` in the global file alone. Set exited 0, and `%(upstream)` named the global value, not the chosen ref.
  - Decision: when the trust listing holds more of the two keys than the `config list --local --no-includes` listing, both actions refuse with `config-in-include`. The open review refuses too. Default, approved by the user 2026-12-11.
- P8 (fix round 1): a held `.git/config.lock` makes `config --local --remove-section` exit 255, and `update-ref -d` still runs. T026 uses it for the failed section step.

## US6 decisions (T034 to T037, delegated technical defaults, 2026-12-11)

These defaults come from the main session. The user did not decide them.

- D-1 Limit: the payload schema holds at most `PICK_COMMITS` + 1 commits as its transport bound. The review refuses more than `PICK_COMMITS` commits with `WORKBENCH_UNAVAILABLE` `limit`. This follows the `MERGED_BATCH_ROWS` rule, which reads one more record.
- D-2 Review plan: `{ commits, parents, mainline, branch }`. `commits` is the resolved list in payload order. `parents` holds the parents of a single commit, and it is empty for two or more commits. `revert-commit` keeps its 010 plan.
- D-3 `already-on-branch`: the refusal names the first commit that HEAD holds in the new `commit` field. The field is allowed only with that reason.
- D-4 Skip: the review binds `skippedCommit` from `CHERRY_PICK_HEAD` (gitrevisions(7)), as a rebase Skip binds it from `REBASE_HEAD`. The step is `[L, "cherry-pick", "--skip"]`. A sync result of a Skip can hold a stopped cherry-pick.
- D-5 Several commits: the review reads the commits in payload order. A run is confirmed when the state is normal, no tracked change exists, only the branch ref moved, `merge-base --is-ancestor <oldHead> HEAD` exits 0, and `rev-list --count` and `rev-list --first-parent --count` of `<oldHead>..HEAD` both equal the commit count (R6). A single commit keeps the 010 parent rule.
- D-6 Skip and Abort safety (main session decision, constitution I and III): during `cherry-picking`, the Skip and Abort reviews bind the index fingerprint and the file facts with digest of each path that `git diff-files --name-only -z` lists. The sync run reads them again, and a difference gives `STALE_REVIEW`. Both steps reset files, so a resolution saved after the review stays.
- Open item O-US6-2: Abort of `merging`, `rebasing`, and `reverting` (003 and 010) binds no working file facts. A file write after the review is lost. This feature does not change it.
- Open item O-US6-3 (contract gap): the file facts channel cannot carry some changed paths. Then the Skip or Abort review refuses with `UNSUPPORTED_REPOSITORY`. This can occur in WSL only. A dedicated reason code needs a contract change.

### Open question Q-US6-1 (FR-062 premise)

- FR-062 says that `sequencer-active` without `CHERRY_PICK_HEAD` keeps the 010 `sequence` refusal. The 010 code never gave `sequence` for that state. `observeConflictAction` refuses every state outside the four stop states with `no-operation`.
- Decision for now: keep `no-operation`. `tests/git/pick-sequence.test.ts` asserts it.
- Open: should a sequence that stopped between two commits offer Continue? Git documents `cherry-pick --continue` for it, but only the undocumented `.git/sequencer/opts` names the kind (gap G3).
- User decision 2026-12-11 (late batch): no Continue. `sequencer-active` without `CHERRY_PICK_HEAD` keeps `no-operation`, as recommended. The no-heuristics rule refuses a state that only an undocumented file names. spec.md FR-062 carries the dated note.

## Mockup review (T002)

- User decision 2026-12-11 (late batch): the user approved boards B1 to B4 of the local scratch mockup as recommended. The approval covers every proposed text and every recommended answer of the review.
- Boards: B1 tag menu, Delete tag, Push tag, and Delete tag on remote; B2 upstream panel; B3 merged branches panel with the batch delete; B4 History multi-select and the multi-commit pick with the sequence band.
- Texts: plan.md D12 rows tagged "(approved 2026-12-11)": G4a, G6a, G13b to G13d, G21a, G31a, G31b, G33d, G33e, G34a, G34b, G35a, G40b, G40c, G41a, G47a, G50a to G50e, G54a, G56.
- Answer 1: the sequence band keeps the current order, Resolve conflicts or Continue, Abort, Skip, as for a rebase (plan D8).
- Answer 2: Skip commit runs at once, with no confirmation (plan D8).
- Answer 3: Delete on remote shows the remote choice as radio buttons inside the dialog. The title names the chosen remote (plan D4).
- Answer 4: the batch delete confirmation adds "The remote branches stay." (plan D5, G33e).
- Answer 5: a text with a count of 1 uses the singular form, for example "1 branch stays." (plan D12).
- Open 2026-12-11: the review calls the busy reason "Another Git action runs. Wait until it ends." the existing app text. The app has no such text. Its busy reason is `RUNNING_REASON` (plan D12 G56). The user must confirm which text applies.
  - Closed 2026-12-11 (user decision): G56 is `RUNNING_REASON`, "A Git operation is running. Its progress and Cancel are in the status bar." (plan D12 G56). The G56 row now holds the `RUNNING_REASON` text with this approval.
- Open 2026-12-11: the review gives only "the same form" for the several-push-URLs and remote-helper refusals. plan D12 G13c and G13d hold derived words.
  - Closed 2026-12-11 (user decision): the user approved the G13c and G13d words under the "same form" approval (plan D12).

## Hook facts and the trust gate (2026-12-11)

Sources: Git 2.56.0 documentation, githooks(5) and git-push(1). Service code at 8f8d11f8.

- `push-tag` and `delete-remote-tag` run `git push`. githooks(5) "pre-push": "This hook is called by git-push(1)". For a delete, "the `<local-ref>` will be supplied as `(delete)`". git-push(1): "With `--no-verify`, the hook is bypassed completely." Arbareto passes no bypass (spec FR-072).
- `delete-tag` runs `update-ref -d` (R2). `delete-merged-branches` runs `update-ref -d` and `config --remove-section` for each branch (R5). githooks(5) "reference-transaction": "This hook is invoked by any Git command that performs reference updates." githooks(5) lists no hook for a configuration write (R4).
- `delete-merged-branches` deletes no remote branch. It runs no `git push`, so no pre-push hook runs (spec FR-034: "The remote branches stay.").
- The service gate uses the trust class, not the `TRUST_ACTIONS` name. `workbench-review.ts` `classOf` gives `delete-tag` and `delete-merged-branches` the class `workbench`. `observeSync` calls the `sync` gate before the tag reads. `trust.ts` `WORKBENCH_EVENTS` holds `reference-transaction`. `SYNC_EVENTS` holds `pre-push` and `reference-transaction`.
- `TRUST_ACTIONS` selects only the dialog sentence. `ask.ts` maps `push-tag` and `delete-remote-tag` to `push`, as 011 maps `delete-remote-branch`. It maps `delete-tag` to `tag` and `delete-merged-branches` to `branch`.
- Closed 2026-12-12 (plan D9, user decision): `TRUST_ACTIONS` gains no name. The actions reuse the existing trust actions `push`, `branch`, and `tag`.
- Closed 2026-12-12 (plan D9, user decision): the `tag` sentence is now "Git runs them when you create or delete a tag."
- Tests: tag-push.test.ts, remote-tag-delete.test.ts, tag-delete.test.ts, and merged-batch.test.ts each get one hook case. A marker hook logs its standard input. Before approval, the review refuses with `TRUST_REQUIRED` and the log stays empty. After approval, the log holds the githooks(5) line.

## Post-release records (2026-12-20)

- 2026-12-20, SC-008 not verified in 0.1.8: stories 1 to 5 shipped in 0.1.8, but `tests/windows/tags-branches-perf.test.ts` does not exist. SC-008a to SC-008d and SC-008f were never measured, and no waiver exists for 017. T044 and T046 have Target 0.1.9 (user decision 2026-12-20). The WSL check (T043) is also not verified in 0.1.8. Update 2026-12-24: the perf file exists (14a730c3). It has no run against an app.
- 2026-12-20, US6 service in 0.1.8: commit 4d0157c0 shipped `PICK_COMMITS`, `merge-in-selection`, the widened `cherry-pick` with `commits`, and the Skip step. No 0.1.8 screen calls them. The US6 UI stays 0.1.9 (tasks.md header correction 2026-12-20).
- 2026-12-20, post-release review (orchestrator default 2026-12-20). Report in local scratch review-0118/017-022.md.
  - Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 017 parts (merge ace0905d; 5cb95e70, 0fa2582e, 8f8d11f8, af2dd3bc, 2d116045, and the 017 parts of later fixes). Static review with safety scrutiny of the delete and push actions, no runs.
  - Verdict: ship (already shipped). Counts for 017: must-fix 0, should-fix 1 (T055), nit 0, suspicions 1 (T056). The other nits and suspicions of the report belong to 022.
  - Verify-fixed, early review 2026-12-10 (017): should-fix 1 (contract drift) fixed; should-fix 2 (moved-branch test) fixed; should-fix 3 (upstream keys outside the local file) fixed; nit 4 (bound holds all rows) kept, safe; nit 5 fixed by a design note; nit 6 (three `refs/tags/` checks) fixed.
  - Not in the reviewed-file list: `TagMenu.tsx`, `TagPushPopover.tsx`, `tags/texts.ts`, `UpstreamPanel.tsx`, the shell entries of 2d116045 and af2dd3bc, and the test bodies. T050 stays open (Target: 0.1.9).
- 2026-12-20, follow-up review (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-B.md.
  - Scope: the 017 files that the first review did not read: `TagMenu.tsx`, `TagPushPopover.tsx`, `tags/texts.ts`, and `UpstreamPanel.tsx` in full; the `close.rs` and `schema.rs` diff of 2d116045; and the `dialogs.rs`, `UpstreamPanel.tsx`, and `branches/texts.ts` diff of af2dd3bc. Static review, no runs.
  - Verdict: ship (already shipped). Counts for 017: must-fix 0, should-fix 0, nit 1 (nit 6, T057), suspicions 1 (T058).
  - Checked with no defect: the TagMenu reasons and the Del key path, the TagPushPopover radio group with Cancel first, and the refusal map keyed by contract reason. UpstreamPanel: latest-wins review, the FR-044 compare before the run, and the FR-045 outcome from a fresh `%(upstream)` read. The close.rs names match the channel action lists.
  - Still not read: the test bodies. T050 stays open (Target: 0.1.9).
- 2026-12-20, follow-up review E (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-E.md. Scope: `RevertConfirm.tsx` (5cb95e70) and `BranchActions.tsx` (8f8d11f8, 9a096064, ec19b709, 038930bc, 29b2c66a), whole diffs. Verdict: Ship. Counts: must-fix 0, should-fix 0, nit 1, suspicions 0. The nit (stale comment at `BranchActions.tsx:514`) is part of T057. The G20 item after X1 is the explicit amendment of plan D1.
- 2026-12-25, formal review of the 017 code on 9019e8c3 (T050), the test bodies included. Verdict: pass, nothing blocks the release. One fault, also in 0.1.8: after `git checkout MAIN`, the name in `HEAD` differs from the branch only in letter case. The list then offers the current branch for deletion, and `HEAD` becomes unborn. No commit is lost. The fix is merged (0357a6de, merge 59863f0b).
- 2026-12-26, T046, quiet PC, app copy `381ff44a26b4…` of 7f713d73. SC-008a is met: p95 33.2 ms against 100 ms. SC-008e is met: p95 28.8 ms against 100 ms.
- 2026-12-26, T046, same run, SC-008b is missed. The medians to open against 500 ms: push 2,125.1 ms, remote delete 1,128.6 ms, local delete 1,139.1 ms.
- 2026-12-26, T046, same run. SC-008c is missed: a local delete takes 1,244.5 ms against 500 ms. SC-008f is missed for the push (1,540.3 ms against 1,500 ms) and met for the remote delete (1,342.4 ms).
- 2026-12-26, T046, SC-008d, same app copy, test of fd94aae5. SC-008d is missed: open 1,755.5 ms against 1,000 ms, delete of 100 branches 6,164.9 ms against 5,000 ms. The window had 156 tasks above 50 ms, the longest 1,233 ms.
- 2026-12-26, T046, limit of the test: 500 clicks in one call gave no reply within 10 s. So the first SC-008d run has no number. The test now clears the marks in groups of 50 (fd94aae5).
- 2026-12-26, The selection and tag cases are green in the Windows Sandbox on app copy `381ff44a26b4…`. `tags-branches` gave 8 pass, and the access file 2 pass and 2 skip.
- 2026-12-26, Access file at 225% text, app copy `381ff44a26b4…`, Windows Sandbox: 1 pass, 1 skip, 2 fail. The 225% case is green. The two general cases wait for the label of v1 on a row with other labels.
- 2026-12-26, Same run: the test file notes that large text folds such a label into "+n". So the two general cases need 100% text. They are green at 100% and 150%. No case checks the folded label at 225% text.
