---

description: "Task list for feature 017 tags and branch commands"
---

# Tasks: Tags and Branch Commands

**Input**: Design documents from `specs/017-tags-branches/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md

**Tests**: Required. Constitution IV asks for real-repository tests of every risky Git operation. Each story writes its tests first and sees them fail. Each test file gets one control mutation that turns it red (plan D11).

**Gates**: Every UI task waits for T002 (mockup approval). Note 2026-12-11 (closed): T002 is done (late batch). WSL runs and packaged runs run alone (no other full run at the same time).

## Format: `[ID] [P?] [Story] Description`

Moved to 0.1.9 (user decision 2026-12-15): T034, T035, T036, T037, T038, T039, T040, T041, T042.

- These tasks are User Story 6 (cherry-pick of several commits). They stay open. 0.1.8 does not ship US6.
- Moved in part: T005 (`PICK_COMMITS`), T006 (`merge-in-selection`), T007 (the Δ3 widened `cherry-pick`), T008 (the widened `cherry-pick` vectors), T043 (the story 6 cases), T045 (the multi-select keys), T046 (SC-008e). The other parts of these tasks stay in 0.1.8.
- Correction 2026-12-20: commit 4d0157c0 built the US6 service, and 0.1.8 ships it with no screen. Shipped in 0.1.8: `PICK_COMMITS` (T005), `merge-in-selection` (T006), the Δ3 widened `cherry-pick` with `commits` (T007), and the T034 to T037 service and tests. The renderer sends `commits: [oid]` only, and `ConflictActions.tsx` still sends the user to a terminal, so no 0.1.8 screen reaches US6. 0.1.9 work: T008 (US6 vectors), T038 (controls), T039 to T042 (UI), T043 (all of it), T045 (multi-select keys), and T046 (all of it) (user decision 2026-12-20).

## Phase 1: Setup

- [x] T001 Build the static HTML mockup boards B1 to B4 of plan D13 with sample data marked as sample, in local scratch. Use the arbareto-ux skill and the plan D12 texts. Change no plan.md and no code.
  - (closed) Open 2026-12-11: needs the mockup boards.
  - Done 2026-12-11: boards B1 to B4 exist in the local scratch mockup. The user approved them in the late batch (T002).
- [x] T002 Gate: the user reviews boards B1 to B4 in one batch. Record the decisions in specs/017-tags-branches/research.md "Mockup review (T002)". In the same batch, present the product questions PQ-1 to PQ-5 of spec.md and the `config-in-include` default of research P7. Record the answers in spec.md Clarifications. Update plan.md D12 and D13 through /speckit-plan, then /speckit-tasks and /speckit-analyze for any change.
  - (closed) Open 2026-12-11: needs the user review.
  - Decided 2026-12-11: the user approved PQ-1 to PQ-5, the research P7 `config-in-include` default, and the spec.md Clarifications defaults as stated (spec.md Clarifications, Session 2026-12-11). The mockup review of boards B1 to B4 stays open, so T002 stays open.
  - Done 2026-12-11 (late batch): the user approved boards B1 to B4 as recommended, with every proposed text and answer. Records: research.md "Mockup review (T002)", spec.md Clarifications "User decision 2026-12-11 (late batch)", plan.md D12 (approved texts) and D13. The plan.md edits are direct dated notes, not a /speckit-plan run. One text stays open: research.md "Mockup review (T002)" (G56 busy reason).
  - Note 2026-12-11 (user decision): the G56 text is closed. G56 is `RUNNING_REASON`. The G13c and G13d words are approved (plan.md D12).

## Phase 2: Foundational

- [x] T003 [P] Write failing Git probe tests P1 to P6 of research.md in tests/git/tags-branches-probes.test.ts. Use disposable repositories and a local bare remote. P2 sets every hook in `core.hooksPath` to write a marker file.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 638dad07. Run r2: exit 0, 38 pass, 0 fail. Probes P1 to P6 of `tags-branches-probes.test.ts` passed. ORIGIN lines name files in the worktree under test (`src/git-service/tag-sync.ts`). The task names no control.
- [x] T004 If probe P2 shows a hook run, change plan.md D6 and D9 to trust class `workbench` before T030. Record the result in research.md R4.
  - Evidence 2026-12-11: probe P2 ("no hook runs for branch --set-upstream-to and --unset-upstream") passed in run r2 (exit 0, 38 pass, 0 fail), tree 638dad07, batch test queue (local scratch). No hook ran, so plan.md D6 and D9 stay. research.md "Probe results and contract gaps (T004)" records the result. R4 holds only the probe design. ORIGIN lines name files in the worktree under test.
- [x] T005 [P] Add `MERGED_BATCH_ROWS` = 1000 and `PICK_COMMITS` = 100 to src/contracts/limits.ts.
  - Open 2026-12-11: its test task T008 is open, and no tests/vectors files exist. The values are in limits.ts.
  - Run 2026-12-11, tree 638dad07: `tests/contracts/tags-contract.test.ts:40` asserts 1000 and 100; r1 186 pass, 0 fail.
  - Status 2026-12-20: `PICK_COMMITS` shipped in 0.1.8 (`src/contracts/limits.ts`, commit 4d0157c0), not in 0.1.9 as the header said. Open: the T008 vectors. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: T008 is ticked.
- [x] T006 [P] Add the reasons of contracts/operations.md Δ6 to src/contracts/errors.ts and src/contracts/envelope.ts: `merge-in-selection`, `no-remote-branch`, `no-upstream`, `tag-changed`, `no-remote-choice`, `tag-fetch-refspec`, `remote-tag-differs`, `remote-tag-absent`, and the `MergedRow` reasons `config-in-include` and `invalid-name`.
  - Open 2026-12-11: no test asserts the `MergedRow` reasons `config-in-include` and `invalid-name`. `tests/contracts/tags-contract.test.ts:30-41` checks only the 8 errors.ts reasons; the `MergedRow` cases at :99-106 use only `other-worktree`. Its test task T008 is open.
  - Status 2026-12-20: `merge-in-selection` shipped in 0.1.8 (`src/contracts/errors.ts`, commit 4d0157c0). Open: the `MergedRow` reason asserts and the T008 vectors. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Run 2026-12-11, tree 638dad07: r1 186 pass, 0 fail.
  - Done 2026-12-24: `tags-contract.test.ts` checks all four `MergedRow` reasons, and three result vectors use them (5b0547d4, 6 pass). Control: an enum without `config-in-include` and `invalid-name` is red.
- [x] T007 Add the payloads, plans, and results of contracts/operations.md Δ1 to Δ3 to src/contracts/envelope.ts, src/contracts/channel.ts, and src/contracts/schemas/. `mainline` non-null requires exactly one commit. `commits` holds 1 to 100 IDs without duplicates.
  - Open 2026-12-11: the Δ1 and Δ2 payloads passed in run r1. The Δ3 widened `cherry-pick` (`commits`, 1 to 100 IDs) is not built.
  - Status 2026-12-20: the "not built" line is stale. Commit 4d0157c0 built the widened `cherry-pick` with `commits` (`src/contracts/envelope.ts`), and 0.1.8 ships it with no screen. Not ticked: the T008 vectors are open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the T008 vectors are green. Amended: the schema accepts 101 commits, so that the review can refuse with `limit` (contract Δ3, research.md D-1). The review keeps the limit of 100.
- [x] T008 [P] Add valid and invalid payload vectors for each new action in tests/vectors/valid/ and tests/vectors/invalid/, and contract tests in tests/contracts/tags-contract.test.ts.
  - Open 2026-12-11: `tags-contract.test.ts` passed in run r1, and control c6 turned red. Gap: the commit adds no `tests/vectors/` file for the new actions.
  - Status 2026-12-20: the vectors did not land before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: 17 payload vectors cover the six actions, and `vectors.test.ts` checks that each action has one (5b0547d4, 1,601 pass, 0 fail, 40 skip). Six controls, one for each payload, are red. The feature runs name `ORIGIN` lines of the feature worktree, and each file came back by SHA-256.
- [x] T009 Add the six started actions and progress phases to src-tauri/src/schema.rs and the `Mutation` names to src-tauri/src/close.rs. Add the trust sentences of plan D9 to src-tauri/src/dialogs.rs `action_sentence`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the "needs the Rust shell" line is stale. Commit 2d116045 added the started actions to `src-tauri/src/schema.rs` and the close-prompt names to `close.rs`. Commit af2dd3bc changed the tag trust sentence in `dialogs.rs`. 0.1.8 ships them. Not ticked: no recorded Rust test run names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the Rust tests on 7e3fbc15 are green (916 pass, 0 fail). `close.rs` and `schema.rs` test the six started actions.
  - Control 2026-12-24: "Push" for "Push tag" in `close.rs`, `fileIndex` counters for the merged-branch progress in `schema.rs`, and a tag trust sentence without "or delete" in `dialogs.rs`. Each mutation turned its named test red. The green Rust run holds 71 tests (0 fail). Each file came back by SHA-256.
- [x] T010 Add the tag menu shell in src/frontend/tags/TagMenu.tsx with G1 to G4 and the Del key on a focused tag row in src/frontend/refs/ReferencesSidebar.tsx and on a History tag label. Depends on T002.
  - Update 2026-12-14 (user decision): G4 is unavailable with G4b for a tag name that is not valid UTF-8 (spec FR-002). `tests/contracts/tag-menu.test.tsx` checks G4 unavailable with G4b for such a name and available for a valid name. Control: G4 reason set to `null` in TagMenu.tsx turns the test red.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 0fa2582e built `src/frontend/tags/TagMenu.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: a History tag label opens no tag menu, and the Del key does nothing there. `hasMenu` in `src/frontend/history/HistoryList.tsx` accepts only `branch` and `remote` labels. FR-001 needs this code. A developer builds it now (2026-12-24). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Note 2026-12-11 (late batch): the menu also uses G4a as its accessible name and G56 as the reason while another Git action runs (plan.md D12). G56 waits for the open text choice (research.md "Mockup review (T002)").
  - Note 2026-12-11 (user decision): G56 is `RUNNING_REASON` (plan.md D12). The text choice is closed.
  - Done 2026-12-24: a History tag label opens the tag menu by right-click, Shift+F10, and the Menu key (d683793b, 3410bf05). Del on the active tag label opens the delete confirmation. After each menu, popover, and panel, the focus returns to the list (010 FR-014). `tag-label-menu.test.tsx`: red before the change, now 16 pass. Controls: Del on every label is red, and the focus on the label itself is red. No packaged run checked the focus.

**Checkpoint**: contracts compile, vectors pass, probes run.

## Phase 3: User Story 1 - Delete a local tag (Priority: P1)

**Goal**: delete one local tag bound to its object ID.

**Independent Test**: each delete equals `update-ref -d refs/tags/<name> <oid>` on a copy. A moved tag stays.

- [x] T011 [P] [US1] Write failing tests in tests/git/tag-delete.test.ts: annotated, lightweight, tree tag, nested tag, tag that alone holds commits, moved tag (`tag-changed`), tag name equal to a branch name, `reference-transaction` hook only after `workbench` approval, a review older than 60 s refuses with the expiry (spec FR-071), a failed step shows at most 16 KiB of output tail (spec FR-073, changed 2026-12-24). Compare refs and configuration bytes with Git on a copy.
  - Open 2026-12-11: `tag-delete.test.ts` passed in run r2, and controls c1 and c12 turned red. Gap: no case for a nested tag, a tag name equal to a branch name, the `reference-transaction` hook, the 60 s expiry, or the 64 KiB output tail.
  - Status 2026-12-20: the gaps above have no run in 0.1.8. They stay open as 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: new cases: a nested tag, and a tag name equal to a branch name (5b0547d4). Also new: the 60 s expiry, and the output tail. `tag-delete.test.ts` gives 10 pass. Three controls are red: the branch ref, a double lifetime, and a 32 KiB tail. The tail limit is 16 KiB (FR-073, amended 2026-12-24). The hook case existed already.
- [x] T012 [US1] Implement the `delete-tag` review and run of plan D2 in src/git-service/tag-ops.ts and the step in src/git-service/workbench-commands.ts.
  - Open 2026-12-11: the T011 gaps stay open.
  - Done 2026-12-24: T011 is ticked.
  - Amended 2026-12-25 (63286611, merge c8a1584d): `delete-tag` refuses a shared ref file with `letter-case`. Contracts on 7c265d4d: 11,558 pass, 0 fail. Tests: `held-branches.test.ts` and `tag-delete.test.ts`. Their run on the final commit is part of the open Git group.
- [x] T013 [US1] Control mutation: drop the object ID from the step. Confirm that T011 turns red. Restore.
  - Evidence 2026-12-11: control c1 drops the object ID from the `update-ref -d` step. The T011 test "a tag that moved after the review is never deleted" turned red (exit 1, 0 pass, 1 fail). Run r2 on tree 638dad07 is green: exit 0, 38 pass, 0 fail. Batch test queue (local scratch); ORIGIN lines name files in the worktree under test.
- [x] T014 [US1] Implement src/frontend/tags/TagDeleteConfirm.tsx: modal alert, Cancel first focus, no default button, texts G5 to G10. Depends on T002, T010.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 5cb95e70 built `src/frontend/tags/TagDeleteConfirm.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: its test task T015 has no recorded run with a control. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Done 2026-12-24: T010 is ticked. T015 holds the green run and its control.
- [x] T015 [P] [US1] Add renderer tests in tests/contracts/tag-delete.test.tsx for focus order, texts, and the danger style.
  - Open 2026-12-11: the renderer test file does not exist.
  - Status 2026-12-20: the line above is stale. Commit 5cb95e70 built `tests/contracts/tag-delete.test.tsx`, and it ships in the 0.1.8 tree. Not ticked: no recorded green run with `ORIGIN` lines and a control mutation names this file. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `tag-delete.test.tsx` is green. Control: `initialFocus={false}` in `RevertConfirm.tsx` turns "Cancel has the first focus" red. Without the `initialFocus` prop the case stays green, because the dialog then focuses Cancel, its first button. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

## Phase 4: User Story 2 - Push one tag (Priority: P1)

**Goal**: push exactly one tag to a chosen remote.

**Independent Test**: each push equals `push --porcelain --no-follow-tags <remote> refs/tags/<name>:refs/tags/<name>` on a copy. No other remote ref changes.

- [x] T016 [P] [US2] Write failing tests in tests/git/tag-push.test.ts: new tag (`*`), same tag (`=`), different remote tag (`!`), `push.followTags=true` with other annotated tags, `remote.<name>.push` set, two remotes with preselection (research R8), several push URLs, mirror, remote helper, pre-push hook only after `sync` approval, Cancel, push during a merge in progress allowed and during another running mutation refused (spec FR-017), a push URL with user and password never shows in a display, a diagnostic, a log, or a command line record (spec FR-076).
  - Open 2026-12-11: `tag-push.test.ts` passed in run r2, and control c2 turned red. Gap: no case for `remote.<name>.push`, a remote helper, the pre-push hook, a refusal during another mutation, or a push URL with user and password (FR-076).
  - Status 2026-12-20: the gaps above have no run in 0.1.8. They stay open as 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: new cases: `remote.<name>.push`, a remote helper, the refusal during another mutation, and a push URL with credentials (5b0547d4). `tag-push.test.ts` gives 13 pass. Four controls are red. The hook case existed already.
- [x] T017 [P] [US2] Write a failing test in tests/git/sync-push.test.ts: a branch push with `push.followTags=true` sends no tag (spec FR-016, SC-003).
  - Evidence 2026-12-11: run r3 (filter "017 FR-016") of `sync-push.test.ts`: exit 0, 1 pass, 0 fail, tree 638dad07, batch test queue (local scratch). ORIGIN lines name files in the worktree under test. Control c7 turned red.
- [x] T018 [US2] Implement the `push-tag` review and run of plan D3 in src/git-service/tag-sync.ts, `tagPushArgs` in src/git-service/sync-commands.ts, and the flag mapping in src/git-service/sync-parsers.ts. Reuse the remote facts of src/git-service/remote-delete.ts and src/git-service/ref-facts.ts.
  - Open 2026-12-11: the T016 gaps stay open.
  - Done 2026-12-24: T016 is ticked.
- [x] T019 [US2] Control mutation: drop `--no-follow-tags` from `tagPushArgs`. Confirm that T016 turns red. Restore.
  - Evidence 2026-12-11: control c2 drops `--no-follow-tags` from `tagPushArgs`. The T016 test "Push sends only refs/tags/vA" turned red (exit 1, 0 pass, 1 fail). Run r2 on tree 638dad07 is green: exit 0, 38 pass, 0 fail. Batch test queue (local scratch); ORIGIN lines name files in the worktree under test.
- [x] T020 [US2] Implement src/frontend/tags/TagPushPopover.tsx: anchored popover, remote choice, texts G11 to G17. Push stays unavailable with G13 until a remote is chosen. Depends on T002, T010.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 5cb95e70 built `src/frontend/tags/TagPushPopover.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: its test task T021 has no recorded run with a control. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Done 2026-12-24: T010 is ticked. T021 holds the green run and its control.
- [x] T021 [P] [US2] Add renderer tests in tests/contracts/tag-push.test.tsx for preselection, focus, and outcome texts.
  - Open 2026-12-11: the renderer test file does not exist.
  - Status 2026-12-20: the line above is stale. Commit 5cb95e70 built `tests/contracts/tag-push.test.tsx`, and it ships in the 0.1.8 tree. Not ticked: no recorded green run with `ORIGIN` lines and a control mutation names this file. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `tag-push.test.tsx` is green. Control: no G13 reason in `TagPushPopover.tsx` turns "without a preselection no remote is checked" red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

## Phase 5: User Story 3 - Delete a tag on a remote (Priority: P2)

**Goal**: delete a remote tag only when it equals the local tag.

**Independent Test**: each delete equals `push --force-with-lease=refs/tags/<name>:<oid> <remote> :refs/tags/<name>` on a copy.

- [x] T022 [P] [US3] Write failing tests in tests/git/remote-tag-delete.test.ts: equal remote tag (`-`), moved remote tag (`remote-tag-differs`), absent remote tag (`remote-tag-absent`), fetch URL different from push URL (reason stays `rejected`), local refs unchanged, Cancel, credentials in the push URL never show (spec FR-076).
  - Open 2026-12-11: `remote-tag-delete.test.ts` passed in run r2, and controls c3 and c8 turned red. Gap: no Cancel case and no case for credentials in the push URL (FR-076).
  - Status 2026-12-20: the gaps above have no run in 0.1.8. They stay open as 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: new cases: Cancel, and credentials in the push URL (5b0547d4). `remote-tag-delete.test.ts` gives 7 pass. Two controls are red: no cancel remedy, and a tail that is not redacted.
- [x] T023 [US3] Implement the `delete-remote-tag` review and run of plan D4 in src/git-service/tag-sync.ts and the lease step in src/git-service/sync-commands.ts. Reuse the 011 follow-up `ls-remote --exit-code` read.
  - Open 2026-12-11: the T022 gaps stay open.
  - Done 2026-12-24: T022 is ticked.
- [x] T024 [US3] Control mutation: drop the lease from the step. Confirm that T022 turns red. Restore.
  - Evidence 2026-12-11: control c3 drops the lease from the delete step. The T022 test "a remote tag that differs gives remote-tag-differs" turned red (exit 1, 0 pass, 1 fail). Run r2 on tree 638dad07 is green: exit 0, 38 pass, 0 fail. Batch test queue (local scratch); ORIGIN lines name files in the worktree under test.
- [x] T025 [US3] Implement src/frontend/tags/RemoteTagDeleteConfirm.tsx: modal alert, Cancel first, remote choice, texts G21 to G27. Depends on T002, T010.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 5cb95e70 built `src/frontend/tags/RemoteTagDeleteConfirm.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: the post-release review found should-fix T055 in this file. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Done 2026-12-24: T010 and T055 are ticked.

## Phase 6: User Story 4 - Delete merged branches (Priority: P2)

**Goal**: delete local branches that a target holds, in one confirmed batch.

**Independent Test**: each run equals `update-ref -d` of each selected branch with its reviewed object ID on a copy.

- [x] T026 [P] [US4] Write failing tests in tests/git/merged-batch.test.ts: 100 branches with 60 merged, current branch and target not listed, worktree branch unavailable, default-branch row unchecked (`refs/remotes/origin/HEAD`), no `refs/remotes/origin/HEAD` gives no note, squash-merged branch not listed, target moved (`STALE_REVIEW`, nothing deleted), checked branch moved to an unmerged commit after the review (`STALE_REVIEW`, nothing deleted), branch moved mid-run (stop, partial outcome), 1,001 merged branches (`limit`), `branch.<name>` sections removed only for deleted branches, Cancel after branch 3 of 10 (spec FR-039: fresh read gives 3 deleted and 7 untouched, no rollback claim).
  - Open 2026-12-11: `merged-batch.test.ts` passed in run r2, and controls c4, c9, and c11 turned red. Gap: no case for 100 branches with 60 merged, a squash-merged branch, or a missing `refs/remotes/origin/HEAD`.
  - Status 2026-12-20: the gaps above have no run in 0.1.8. They stay open as 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: new cases: 100 branches with 60 merged, and a squash merge (5b0547d4). Also new: no `refs/remotes/origin/HEAD`, and Cancel after 3 of 10. `merged-batch.test.ts` gives 14 pass. The first full run stopped with `DEADLINE` in an old case on a busy PC. The next run alone is green. Three controls are red.
- [x] T027 [US4] Implement plan D5 in src/git-service/merged-branches.ts. Reuse `deleteSteps`, `readWorktrees`, and `heldElsewhere` from src/git-service/branch-ops.ts.
  - Open 2026-12-11: the T026 gaps stay open.
  - Done 2026-12-24: T026 is ticked.
  - Amended 2026-12-25 (0357a6de, 79b12318, merge 59863f0b): `HEAD` in another letter case still holds its branch (FR-031). Delete and rename refuse a shared ref file with `letter-case`. Contracts on 7c265d4d: 11,558 pass, 0 fail. Tests: `held-branches.test.ts` and `tag-delete.test.ts`. Their run on the final commit is part of the open Git group.
- [x] T028 [US4] Control mutation: drop the target check before the first delete. Confirm that T026 turns red. Restore.
  - Evidence 2026-12-11: control c4 removes the bound target object ID. The T026 test "a target that is not HEAD and moved forward one commit after the review gives STALE_REVIEW" turned red (exit 1, 0 pass, 1 fail). Run r2 on tree 638dad07 is green: exit 0, 38 pass, 0 fail. Batch test queue (local scratch); ORIGIN lines name files in the worktree under test.
- [x] T029 [US4] Implement src/frontend/branches/MergedBranchesPanel.tsx and the G20 menu item in src/frontend/branches/BranchActions.tsx, with texts G31 to G36 and G33a to G33c. Depends on T002.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 8f8d11f8 built `src/frontend/branches/MergedBranchesPanel.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: T052 (the `askTrust` test gap) is open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Note 2026-12-11 (late batch): the panel also uses the approved texts G31a, G31b, G33d, G33e, G34a, G34b, and G35a (plan.md D12, D5).
  - Done 2026-12-24: T052 is ticked.
- [x] T052 [US4] Add a renderer test that opens the merged branches panel from the G20 item of src/frontend/branches/BranchActions.tsx and checks that the panel review asks for trust through the `askTrust` of BranchActions. Control mutation: drop `askTrust` from the panel props in BranchActions.tsx. Confirm that the test turns red. Restore.
  - Open 2026-12-13: gap. `tests/contracts/merged-branches-panel.test.tsx` passes `askTrust` to the panel directly. `tests/contracts/workbench-branches.test.tsx` opens the panel through BranchActions, but its review needs no trust. No test checks that BranchActions passes `askTrust` to the panel.
  - Done 2026-12-24: `workbench-branches.test.tsx` has the trust case (5b0547d4, 93 pass). The named control is red.

## Phase 7: User Story 5 - Set or remove upstream (Priority: P2)

**Goal**: set or remove `branch.<name>.remote` and `branch.<name>.merge` from a panel.

**Independent Test**: configuration bytes equal Git's own `branch --set-upstream-to` or `--unset-upstream` on a copy.

- [x] T030 [P] [US5] Write failing tests in tests/git/upstream.test.ts: set, change, remove, remove keeps `pushRemote` and `rebase`, remote-tracking ref that no refspec maps (`no-remote-branch`), branch name that starts with `-`, upstream changed after review (`STALE_REVIEW`), missing remote shows "missing" and allows remove, a key in an included file or the global file (`config-in-include`, research P7).
  - Open 2026-12-11: `upstream.test.ts` passed in run r2, and controls c5 and c10 turned red. Gap: no case for a change of an existing upstream or a branch name that starts with `-`.
  - Status 2026-12-20: the gaps above have no run in 0.1.8. They stay open as 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: new cases: a change of an existing upstream, and the branch names `-x` and `--unset-upstream` (5b0547d4). `upstream.test.ts` gives 10 pass. Controls: an empty planned upstream is red, and no `--end-of-options` is red for set and unset.
- [x] T031 [US5] Implement plan D6 in src/git-service/upstream.ts and the steps in src/git-service/workbench-commands.ts. Reuse the 011 refspec mapping in src/git-service/ref-facts.ts.
  - Open 2026-12-11: the T030 gaps stay open.
  - Done 2026-12-24: T030 is ticked.
- [x] T032 [US5] Control mutation: skip the stale read before the step. Confirm that T030 turns red. Restore.
  - Evidence 2026-12-11: control c5 removes the bound upstream facts that the stale read compares. The T030 test "a change of branch.<name>.merge after the review gives STALE_REVIEW" turned red (exit 1, 0 pass, 1 fail). Run r2 on tree 638dad07 is green: exit 0, 38 pass, 0 fail. Batch test queue (local scratch); ORIGIN lines name files in the worktree under test.
- [x] T033 [US5] Implement src/frontend/branches/UpstreamPanel.tsx and the G30 menu item in src/frontend/branches/BranchActions.tsx, with texts G50 to G55. Depends on T002.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Status 2026-12-20: the "not built" line is stale. Commit 8f8d11f8 built `src/frontend/branches/UpstreamPanel.tsx`, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: no recorded run of its DOM tests with a control names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Fixed 2026-12-15 (commit 7b208a7d, merged as dd25b103): a fast second action got `STALE_REVIEW` or `REPOSITORY_CHANGED`. Now the review waits for the reconcile read of the last action and names the newest generation. A REPOSITORY_CHANGED answer sends the review once more after the workspace reads end (001 contracts/operations.md §9, 003 plan.md D12). Evidence: the REPOSITORY_CHANGED case in `tests/contracts/workbench-branches.test.tsx` and two cases in `tests/contracts/renderer-freshness.test.ts`.
  - Done 2026-12-22: `upstream-panel.test.tsx` is green. Control: no stale state for a changed upstream turns the FR-044 case red, because G54 does not show. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

## Phase 8: User Story 6 - Cherry-pick several commits (Priority: P2)

**Goal**: select several History commits and cherry-pick them oldest first, with optional `-x`. Finish a stopped sequence in the app.

**Independent Test**: each result equals Git's own `cherry-pick [-x] <oldest> … <newest>` on a copy.

- [x] T034 [P] [US6] Write failing tests in tests/git/pick-several.test.ts: three clean commits, order from reverse row order, `-x` on one and on three commits, merge commit in a selection (`merge-in-selection`), commit already on branch (`already-on-branch` with its ID), 101 commits (`limit`), dirty tree, hooks only after `workbench` approval, Cancel during a ten-commit pick (fresh reads report the actual state, no rollback claim).
  - Open 2026-12-11: `tests/git/pick-several.test.ts` does not exist.
  - Status 2026-12-20: the line above is stale. Commit 4d0157c0 built `tests/git/pick-several.test.ts`, and the 0.1.8 tree holds it (research.md "US6 decisions"). 0.1.8 ships the service with no screen. Not ticked: its control (T038) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `pick-several.test.ts` is green. The T038 control turned its two order cases red. The unchanged Git files are green on c653c7b0 (six files, 105 pass, 0 fail, 1 skip of T032).
- [x] T035 [P] [US6] Write failing tests in tests/git/pick-sequence.test.ts: conflict on commit 2, then Skip; a Skip that stops again; then Abort returns HEAD to the old value; then Continue after Mark resolved; a working file write after the Skip or Abort review gives `STALE_REVIEW`; revert sequence keeps `sequence`; `sequencer-active` without `CHERRY_PICK_HEAD` keeps `no-operation`.
  - Open question Q-US6-1 (research.md): spec FR-062 names `sequence` for `sequencer-active`, but 010 gives `no-operation`. The code keeps `no-operation`. Should a sequence that stopped between two commits offer Continue?
  - Decided 2026-12-11 (late batch): no Continue. `sequencer-active` without `CHERRY_PICK_HEAD` keeps `no-operation` (spec.md FR-062 note, research.md Q-US6-1).
  - Open 2026-12-11: `tests/git/pick-sequence.test.ts` does not exist.
  - Status 2026-12-20: the line above is stale. Commit 4d0157c0 built `tests/git/pick-sequence.test.ts`. Not ticked: its control (T038) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `pick-sequence.test.ts` is green. The T038 control turned its FR-062 case red. The unchanged Git files are green on c653c7b0 (six files, 105 pass, 0 fail, 1 skip of T032).
- [x] T036 [US6] Widen the `cherry-pick` review, steps, and outcome of plan D7 in src/git-service/commit-actions.ts and src/git-service/workbench-commands.ts.
  - Open 2026-12-11: no test covers the widened `cherry-pick` (T034 does not exist).
  - Status 2026-12-20: the line above is stale. Commit 4d0157c0 built the widened `cherry-pick` and its tests, and 0.1.8 ships the service with no screen. Not ticked: T038 has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T034 cases are green, and the T038 control turned two of them red.
- [x] T037 [US6] Widen `observeConflictAction` and the Skip step of plan D8 in src/git-service/sync-review.ts and src/git-service/sync-integrate.ts.
  - Open 2026-12-11: no test covers the Skip step (T035 does not exist).
  - Status 2026-12-20: the line above is stale. Commit 4d0157c0 built the Skip step and its tests, and 0.1.8 ships the service with no screen. Not ticked: T038 has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T035 cases are green, and the T038 control turned the FR-062 case red.
- [x] T038 [US6] Control mutations: send the commits newest first; allow Abort for a revert sequence. Confirm that T034 and T035 turn red. Restore.
  - Open 2026-12-11: T034 and T035 do not exist. (closed 2026-12-20: both files exist, commit 4d0157c0.)
  - Status 2026-12-20: the control mutations have no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: both controls ran. Commits sent newest first turn the SC-006 and FR-053 cases of `pick-several.test.ts` red. Abort allowed for a revert sequence turns the FR-062 case of `pick-sequence.test.ts` red. Each file came back by SHA-256.
- [x] T039 [US6] Implement History multi-select in src/frontend/history/HistoryList.tsx: Ctrl+click, Shift+click, Shift+Up, Shift+Down, Escape, `aria-multiselectable`, one Tab stop, details dock on the focus row (spec FR-050). Depends on T002.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Done 2026-12-22: `history-multiselect.test.tsx` is green. The T042 controls turned the range case and the Escape case red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail).
- [x] T040 [US6] Implement G40 to G49 in src/frontend/history/CommitActions.tsx and src/frontend/history/commit-texts.ts: the multi-commit menu, the pick popover with G43 and G43a, and Copy commit IDs. Depends on T039.
  - Open 2026-12-11: frontend work is not built.
  - Note 2026-12-11 (late batch): T002 is done. The task waits only for T039. The approved texts G40b, G40c, and G41a are in plan.md D12.
  - Done 2026-12-22: `pick-several.test.tsx` is green. Control: picks sent in row order turn "the review gets the oldest commit first" red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T041 [US6] Show Skip and the G48 Abort body for a cherry-pick sequence in src/frontend/sync/ConflictActions.tsx. Depends on T002.
  - Note 2026-12-11: the service gives `sequence: true` in the `readWorkspace` snapshot and in the Abort, Continue, and Skip plans (contract Δ4). Show Skip and G48 only with that field. FR-061 asks for no Skip confirmation in a cherry-pick sequence, but `useSync.ts` asks for one for every Skip. Remove it for the sequence in this task.
  - Open 2026-12-11: frontend work is not built. It needs T002.
  - Note 2026-12-11 (late batch): T002 is done. The task is no longer blocked by the mockup. The approved texts are in plan.md D12.
  - Note 2026-12-11 (late batch): the band keeps the order Resolve conflicts or Continue, Abort, Skip. Skip runs at once with no confirmation and has the tooltip G47a (plan.md D8, D12). Amended (2026-12-22): Skip asks first when files are lost or not checked (FR-061).
  - Done 2026-12-22: `sync-conflicts.test.tsx` is green. Controls: Skip that ignores `loses` turns the two FR-061 cases red. Skip hidden for a sequence turns the G47a case red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T042 [P] [US6] Add renderer tests in tests/contracts/history-multiselect.test.tsx: selection keys, reset rules, menu availability, pick order sent to the service.
  - Open 2026-12-11: the renderer test file does not exist.
  - Note 2026-12-11: the pick order test (oldest first, spec FR-053) needs the T039 multi-select. It covers review item 6 of the T034 to T037 batch.
  - Done 2026-12-22: both files are green. Controls: Shift+arrow without the range mode, and no Escape handler, each turn a case of `history-multiselect.test.tsx` red. Picks sent in row order turn the order case of `pick-several.test.tsx` red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

## Phase 9: User Story 7 - WSL parity (Priority: P3)

**Goal**: same results through the distro's Git.

**Independent Test**: each Git fixture of stories 1 to 6 gives the same result in `Ubuntu-26.04`.

- [x] T043 [US7] Write tests/wsl/tags-branches-wsl.test.ts on tests/wsl/workbench-wsl-harness.ts for every action of stories 1 to 6, including hooks in the distro. Run the file alone.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: `tests/wsl/tags-branches-wsl.test.ts` does not exist. Stories 1 to 5 are not verified in WSL in 0.1.8 (spec.md User Story 7 scope note). All of T043 moves to 0.1.9. Target: 0.1.9 (user decision 2026-12-20).
  - Done (2026-12-24): the file has 12 cases on `Ubuntu-26.04` with Git 2.55.0: each action of stories 1 to 6, with Skip, Continue, and Abort of a sequence, and two hooks. Each case passed, and a control turned each case red. The cases ran in groups, because one run of the file takes more than 4 minutes under load.

## Phase 10: Polish and cross-cutting

- [x] T044 Add fixture M-T to tests/windows/perf-fixtures.ts (plan D10).
  - Open 2026-12-11: needs the packaged perf harness.
  - Status 2026-12-20: fixture M-T is not in `tests/windows/perf-fixtures.ts`. It goes with T046. Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-24: fixture M-T is in `tests/windows/tags-fixture.ts` (5b0547d4). Amended: it has its own file, because an edit of `perf-fixtures.ts` rebuilds the cached fixtures M and L. `tests/git/tags-perf-fixture.test.ts` gives 2 pass with 12 branches. Control: one merged branch fewer is red. The first build in full size comes with T046.
- [x] T045 Write tests/windows/tags-branches-packaged.test.ts: menus by right-click, Shift+F10, and Menu key; Del on a tag row; dialog focus; forced colors; both themes; both densities; 150% and 225% text; the CDP IME record for the multi-select keys (constitution VI). Set `ARBARETO_PROFILE_ROOT` to a scratch folder. Check that the dry-run ORIGIN names the `ARBARETO_APP_DIR` copy.
  - Open 2026-12-11: needs a packaged build (`tests/windows`).
  - Evidence 2026-12-15 (commit 7055450a, app copy built from 4220ea08): the smoke file `tests/windows/tags-branches-packaged.test.ts` passes. Its control build (`SYNC_ACTIONS` swaps "push-tag" and "delete-remote-tag") fails at its own step. Update 2026-12-15: commit 7b208a7d (merged as dd25b103) fixes the old generation of a fast second action. Commit 341aa483 removes the wait from the suite. On an app copy built from 7b208a7d, the suite without the wait gives 2 of 2 pass. On a control copy with the five fixed files reverted, the suite stays green, so 017 has no packaged red proof. Its proof is the DOM test under T033 and its control. Not yet run on a build of the merged trunk. Open: forced colors, both themes, both densities, 150% and 225% text, and the IME record.
  - Update 2026-12-16: the smoke file `tests/windows/tags-branches-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. Forced colors, both themes, both densities, 150% and 225% text, and the IME record moved to 0.1.9 (user decision 2026-12-16). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9.
  - Gate (2026-12-16/17): the smoke file passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 2 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status 2026-12-20: forced colors, both themes, both densities, 150% and 225% text, contrast, and the IME record are 0.1.9 work (user decision 2026-12-16, commit 8a773c2d). Target: 0.1.9.
  - Status 2026-12-24: the T010 label menu has no packaged case yet. Add it with the open parts.
  - Status 2026-12-24: the label menu has two packaged cases (527f46ee, merge b5b62670). The menu case is green in the Windows Sandbox, app copy of 1d5cdbef. The access case is green there only with test corrections that are not merged. Open: the merge of these corrections, a green run, and 150% and 225% text.
  - Status 2026-12-25: the menu file (8 pass) and the access file (2 pass) are green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and 150% and 225% text.
  - Status 2026-12-25: the menu file (8 pass) and the access file (2 pass) are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). Open: only the tag and branch surfaces at 150% and 225% text. No packaged case covers them.
  - Done 2026-12-25: e916a7bf adds a case for 150% and 225% text. Each gives 1 pass in the Windows Sandbox on app copy `ca00c2d8…` (0795ae82). It opens the menus of the tag label, the tag row, and the branch row by each input. The access file is green at 100% too (2 pass). A control build without Delete on the tag label turned these 2 cases red. No control ran at 150% or 225%.
- [x] T046 Write tests/windows/tags-branches-perf.test.ts for SC-008a to SC-008f. Run alone on a packaged build. Run no measurement before the user approves the budgets (PQ-5, T002). Record results in specs/017-tags-branches/research.md.
  - Open 2026-12-11: needs a packaged build.
  - Decided 2026-12-11: the user approved the budgets SC-008a to SC-008f as stated (PQ-5). The packaged build is still needed.
  - Status 2026-12-20: `tests/windows/tags-branches-perf.test.ts` does not exist. SC-008a to SC-008d and SC-008f are not verified in 0.1.8 (research.md "Post-release records"). All of T046 moves to 0.1.9. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/tags-branches-perf.test.ts` exists (14a730c3). No case ran against an app yet. Open: the run on a quiet PC, and the records in research.md.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`: SC-008a and SC-008e are met. SC-008b is missed: up to 2,125.1 ms against 500 ms. SC-008c is missed: 1,244.5 ms against 500 ms. SC-008d is missed: 1,755.5 ms against 1,000 ms, and 6,164.9 ms against 5,000 ms. The SC-008f push is missed: 1,540.3 ms against 1,500 ms. The user accepted each miss on 2026-12-26. The records are in research.md.
  - Done 2026-12-26: accepted by the user on 2026-12-26. SC-008b: 2,125.1, 1,128.6, and 1,139.1 ms (500 ms). SC-008c: 1,244.5 ms (500 ms). SC-008d: 1,755.5 ms (1,000 ms) and 6,164.9 ms (5,000 ms). SC-008f push: 1,540.3 ms (1,500 ms). Repair planned after 0.1.9.
- [x] T047 Add the dated notes of plan D14 to specs/010-commit-menu/spec.md, specs/010-commit-menu/plan.md, specs/004-workbench-ux/spec.md, specs/001-desktop-qualification/spec.md, and specs/002-full-history/spec.md.
  - Open 2026-12-11: the notes in the earlier specs are not written.
  - Status 2026-12-20: 017 stories 1 to 5 shipped in 0.1.8, and the notes are still not written. They go into specs outside 017, so the 2026-12-20 record batch did not write them. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are in 010 spec.md and plan.md, 004 FR-014, 001 FR-057, and 002 "Scope Boundaries". 010 FR-060 and FR-062 have their notes since 2026-12-22.
- [x] T048 Add the user-visible items to README.md "Features" and to the changelog of the next version.
  - (closed) Open 2026-12-11: README.md and the changelog are not changed.
  - Done 2026-12-20 (record): CHANGELOG.md 0.1.8 lines 17 to 20 and README.md lines 53 and 54 list stories 1 to 5 (post-release analyze, local scratch analyze-0118/017-tags-branches.md, M7). US6 items go in with the 0.1.9 UI.
- [x] T049 Run the README "Development" typecheck, schema check, and groups test. Record the results.
  - Open 2026-12-11: the queue does not run the typecheck, the schema check, or the groups test.
  - Status 2026-12-20: the 0.1.8 release gate ran `test:all` (G2), which holds the groups test. No record names a typecheck or a schema check run for this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24) and holds `groups.test.ts`. One run of `bun run typecheck` and `bun run export:schemas --check` closes this task.
  - Status 2026-12-24: `typecheck` and `groups.test.ts` are green on the merged branches of this day. One run of `typecheck` and `export:schemas --check` on the trunk closes this task.
  - Done 2026-12-24: `typecheck`, `export:schemas --check`, and the groups test are green on the code of ccb7fefa (merge a269d78d).
- [x] T050 Dispatch `reviewer` for the batch, with explicit safety scrutiny of the delete and push actions (constitution Delivery Gates).
  - Open 2026-12-11: needs the independent review.
  - Status 2026-12-20: a post-release review of v0.1.7..v0.1.8 with safety scrutiny of the delete and push actions ran (research.md "Post-release records"; report in local scratch review-0118/017-022.md). Its reviewed-file list does not name these shipped 017 files: `src/frontend/tags/TagMenu.tsx`, `TagPushPopover.tsx`, `tags/texts.ts`, `src/frontend/branches/UpstreamPanel.tsx`, the shell entries of 2d116045 and af2dd3bc (`schema.rs`, `close.rs`, `dialogs.rs`), and the test bodies. Not ticked. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-20 (follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md) read `TagMenu.tsx`, `TagPushPopover.tsx`, `tags/texts.ts`, and `UpstreamPanel.tsx` in full, the `close.rs` and `schema.rs` diff of 2d116045, and the `dialogs.rs` diff of af2dd3bc (research.md "Post-release records"). Still not read for a tick: the test bodies. T050 stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, with safety scrutiny of delete and push (research.md "Post-release records"). Its one 017 fault, `HEAD` in another letter case, is in work on the branch w89-head-case. Update 2026-12-25: it is fixed and merged (0357a6de, merge 59863f0b).
- [x] T051 Run /speckit-converge.
  - Open 2026-12-11: needs the other tasks.
  - Status 2026-12-25: the converge ran on the code of 27632ea7, and its document findings are corrected. Open: T045, T046, and T059.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. After T045, T046, and T059, only this record closes.
  - Done 2026-12-26: T045, T046, and T059 are done. The converge of 27632ea7 holds, because the later `src` changes add no work for this feature.
- [x] T053 Give `delete-tag` a feature stale reason. On a repository generation change it still gives a plain `STALE_REVIEW`, so the code form shows. Moved to 0.1.9 (release lead 2026-12-15).
  - Done 2026-12-22: a run after another commit gives `STALE_REVIEW` without `tag-changed`, and only a moved tag gives `tag-changed`. Control: `tag-changed` for each stale `delete-tag` review turns the T053 case of `tag-delete.test.ts` red. The unchanged Git files are green on c653c7b0 (six files, 105 pass, 0 fail, 1 skip of T032). Each file came back by SHA-256.
- [x] T054 Add a text for a second REPOSITORY_CHANGED after the one resend of a review. Today the code form shows, for example in the Upstream panel. 017 has no text for it. Moved to 0.1.9 (release lead 2026-12-15).
  - Done 2026-12-22: `staleText` gives the shared stale text for a second `REPOSITORY_CHANGED`. Control 1: no `REPOSITORY_CHANGED` in `staleText` turns the T054 case of `upstream-panel.test.tsx` red. The T054 case of `merged-branches-panel.test.tsx` sends `STALE_REVIEW`, so it stays green there. Control 2: no `staleText` in the failed outcome turns that case red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T055 [US3] Should-fix from the post-release review (local scratch review-0118/017-022.md): `src/frontend/tags/RemoteTagDeleteConfirm.tsx:19` shows `pick.tag.oid` from the first review, but the lease uses the object ID of the remote review. `pick()` in `TagActions.tsx:132-141` stores the new `plan` and `token` but never updates `pick.tag`. Case: the user opens "Delete tag on remote" with no preselected remote, another process runs `git tag -f v1 <other>`, and the user picks `origin`. The dialog names the old ID, but Git deletes the remote tag at `<other>`. Smallest fix: render the object ID from `plan.tag.oid` when `plan` is not null (or pass `plan?.tag ?? pick.tag`), and hide the lease line until the review is ready. Add a DOM test with a control. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. `RemoteTagDeleteConfirm` takes `oid` from `plan.tag.oid` and shows no lease text while `plan` is null. The `pick.tag` fallback never shows, because the line waits for the review. Test `remote-tag-delete.test.tsx` "T055: G22 shows no object ID while the remote review runs, then the object ID of the remote review": red on the old code, green after the fix. Control: `oid={overlay.pick.tag.oid}` turns it red; the restored file matches its SHA-256 and the test is green again. The G21 test now checks G22 after the remote review.
  - Status (2026-12-21, review fixes): code done, not ticked. The lease line is the dialog description, with `aria-live="polite"`. It is present from the open, empty while the review runs, and after the radio group. `AlertConfirm` renders no description when `body` is null. The same test now checks the live region, its text, the DOM order, and `aria-describedby`: red before the fix, green after. Control: no `aria-live` turns it red; the restored file matches its SHA-256 and the test is green again.
  - Done 2026-12-22: the full contract run on 7e3fbc15 is green (10,914 pass, 0 fail). The run holds the T055 case. The controls are in the two lines above.
- [x] T056 [US2] Suspicion from the post-release review (local scratch review-0118/017-022.md), not verified: `tagPushArgs` (`src/git-service/sync-commands.ts:107-110`) pushes `refs/tags/<n>:refs/tags/<n>`, the current tag value, not the bound object ID. The run re-observe catches a move before the step, so only the window between the re-observe and the push stays. Prove or refute it with a test that moves the tag in that window. Smallest fix if it holds: push `<bound oid>:refs/tags/<n>`. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the push sends `<reviewed object ID>^{object}:<tag ref>`. Controls: the tag name as the source turns the moved-tag case of `tag-push.test.ts` red. No `^{object}` turns the object-ID-name case red. The unchanged Git files are green on c653c7b0 (six files, 105 pass, 0 fail, 1 skip of T032). Each file came back by SHA-256.
- [x] T057 [US5] Nits, combined task (two items). (1) Nit from the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md), nit 6: `src/frontend/branches/UpstreamPanel.tsx:202` sets `ids.keys`, but no element refers to it. The listbox has `aria-activedescendant`, but the filter field does not. So arrow keys in the filter change the selection with no announcement. Smallest fix: add `aria-activedescendant` to the filter input, and delete `ids.keys` or use it as the `aria-describedby` of Set upstream. Spec: FR-040. Target: 0.1.9.
  - (2) Added 2026-12-20 (combined nit task, orchestrator default 2026-12-20): follow-up review E (local scratch review-0118/followup-E.md), nit 1. The comment at `src/frontend/branches/BranchActions.tsx:514` says "group 2 of a remote-tracking branch ends with X1". Since 8f8d11f8, the group ends with G20 (`merged`, line 515). Case: a reader moves X1 back to the end to match the comment and breaks plan D1. Smallest fix: change the comment to "011 plan D1: X1 follows Add worktree; 017 plan D1: G20 follows X1." 017 owns the menu order. Target: 0.1.9.
  - Done 2026-12-22: (1) the filter field has `aria-activedescendant`, and `ids.keys` is gone. Control: no `aria-activedescendant` turns the T057 case of `upstream-panel.test.tsx` red. (2) The comment in `BranchActions.tsx` names X1 and G20 in the plan D1 order. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T058 [US5] Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-B.md)): `selected` in `src/frontend/branches/UpstreamPanel.tsx:87` can name a remote-tracking ref that a newer `readBranches` dropped. Set upstream then targets a row that the list does not show. The service review refuses an absent ref, so the review expects no wrong write. Prove or refute it with a DOM test that drops the selected ref. Spec: FR-040, FR-041. Target: 0.1.9.
  - Done 2026-12-22: a dropped pick selects no row, and Set upstream is unavailable with G55a. Control: a fallback to the current upstream or the first row turns the T058 case of `upstream-panel.test.tsx` red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T059 Ask the user to approve the texts of plan.md D12 that wait (G49, G60 to G85). Record the answer and the date in each row. The user answered on 2026-12-26. Target: 0.1.9.
  - Also approved by the user on 2026-12-26: the live region of a History tag label says "<name>, tag label <i> of <n>." (T010, 004 plan.md D15).
  - Done 2026-12-26: the user approved the waiting texts of plan.md D12 as the app shows them. The answer also covers the live region text of a History tag label. Each row has the date.
- [x] T060 0.1.9 Keep the focus in the References sidebar when the tree crosses 200 rows. The plain tree and the virtual tree share no row element, so the change removed the focused row. Files: `src/frontend/refs/ReferencesSidebar.tsx`, `tests/contracts/references-sidebar.test.tsx`.
  - Status 2026-12-26: built in 7f16a90c. The case opens a folder that takes the tree past 200 rows, and closes it again. The focus stays on its row, and a focus outside the tree does not move. It is green on 2f5b5842. Open: a control record.
  - Done 2026-12-26: control on the code of 7f16a90c: without the focus restore, the 200-row case of `references-sidebar.test.tsx` is red. The file came back byte for byte.

## Dependencies and order

- T001 → T002 gates T010, T014, T020, T025, T029, T033, T039 to T041.
- T003 to T009 block all story phases. T004 blocks T031.
- US1 (T011 to T015) delivers the tag menu that US2 and US3 extend.
- US2, US3 share src/git-service/tag-sync.ts: run them in order.
- US4, US5, US6 are independent of each other and of US1 to US3 on the service side.
- US7 and T044 to T046 follow every story.
- Note 2026-12-20: T055 and T056 (post-release review, 0.1.9) and T057 and T058 (follow-up review, 0.1.9) need no other open task.

## Parallel examples

- Foundational: T003, T005, T006, T008 together.
- Tests first per story: T011, T016, T017, T022, T026, T030, T034, T035 together (different files).
- Service per story: T027, T031, T036 in parallel worktrees after their tests.
- Note 2026-12-20: T034 to T036 are built (4d0157c0). The open US6 work is 0.1.9.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T010 |
| FR-003 to FR-006 | T011 to T015, T053 |
| FR-010 to FR-015, FR-017 | T016, T018 to T021, T056 |
| FR-016, SC-003 | T017 |
| FR-020 to FR-025 | T022 to T025, T055 |
| FR-030 to FR-037 | T026 to T029, T052 |
| FR-038 | T009, T052 |
| FR-039 | T026, T027, T029 |
| FR-040 to FR-045 | T030 to T033, T057, T058 |
| FR-046 | T003, T004, T031 |
| FR-050 | T039, T042 |
| FR-051, FR-057 | T040, T042 |
| FR-052 to FR-054 | T005 to T007, T034, T036, T038, T042 |
| FR-055, FR-056 | T034, T036, T040 |
| FR-060, FR-061 | T035, T037, T038, T041 |
| FR-062 | T035, T037, T038, T047 |
| FR-070 | T006, T007, T011, T016, T022, T026, T030, T034 |
| FR-071 | T007 to T009, T011 |
| FR-072 | T003, T004, T011, T016, T034, T043 |
| FR-073 | T011 |
| FR-074 | T002, T045, T054, T059 |
| FR-075 | T043 |
| FR-076 | T016, T022 |
| SC-001 | T011, T016, T022 |
| SC-002 | T011, T022, T026, T030 |
| SC-004 | T026 |
| SC-005 | T030 |
| SC-006 | T034, T035, T038 |
| SC-007 | T045 |
| SC-008a to SC-008f | T044, T046 |

## Implementation strategy

- MVP: Phase 2, US1, and US2 (tag delete and tag push). These close the release-tag gap.
- Then US3 to US6 in any order. Then WSL, packaged checks, and budgets.
- Note 2026-12-20: 0.1.8 shipped US1 to US5. US6 (UI), WSL, the open packaged parts, and the budgets are 0.1.9 (header note under "Format").
