---

description: "Task list for the Bisect feature"
---

# Tasks: Bisect

**Input**: Design documents from `specs/024-bisect/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-009) and plan.md D10 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow plan.md "Phases". Story tasks carry `[USn]` labels.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group.
- **[Story]**: The user story of spec.md (US1 to US5).
- **Local tags**: `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. A skip never counts as a pass.
- **Earlier specs**: T003 holds the only edits of `specs/002-full-history/`, `specs/004-workbench-ux/`, and `specs/010-commit-menu/`.
- **Portability**: shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, and owned fixture roots.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository or the user's configuration.
- Oracle (plan.md D10): Git's own `git bisect` with the same marks on a copy. Compare `for-each-ref refs/bisect/`, HEAD, `ls-files -z --stage`, working-file SHA-256, and the existence of each bisect file.
- A test that asserts a refusal asserts its code and reason, never a message text or a non-zero exit value (SC-006).
- Packaged runs use an app-folder copy, and the dry-run `ORIGIN` must name that copy. Agents that start the app set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Phase 1: WP0 — doc notes, mockup, and user review

- [x] T001 Check every Git citation of research.md against the Git v2.55.0 tag and record any difference in research.md.
  - Open (2026-12-11): needs a review against the Git v2.55.0 tag. The batch test queue checks no citation.
  - Done (2026-12-11): 44 citations checked against the v2.55.0 tag (local scratch report): 36 confirmed, 5 wording fixes (C9, C13, C25, C30, C34), 2 incomplete (C11, C12), 1 not confirmed by the cited document (C33, probe T012 open on 2.55.0). research.md, spec.md, and contracts/operations.md Δ2 record the differences. Probe facts stay with T010 to T012.
- [x] T002 Run `/speckit-analyze` with `SPECIFY_FEATURE_DIRECTORY=specs/024-bisect` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix each CRITICAL and HIGH finding. Depends on T001.
  - Open (2026-12-11): the analyze run of 2026-12-11 follows the batch test queue. The orchestrator closes this task.
  - Record (2026-12-20): the post-0.1.8 analyze (local scratch analyze-0118/024-bisect.md) gave 3 CRITICAL, 3 HIGH, 5 MEDIUM, 4 LOW. The record batch of 2026-12-20 records these dispositions: C1 and C2 move to 0.1.9 (user decision 2026-12-20, T071, T080); C3 changes plan.md rows VI and VII; H1 and H2 are 0.1.9 dispositions on T042 and T041; H3 adds the review task T093.
  - Unticked (2026-12-20, orchestrator default 2026-12-20; local scratch analyze-0118b/024-bisect.md, M1): the task asks to fix each CRITICAL and HIGH finding. C1, C2, H1, and H2 only moved to 0.1.9; they are not fixed. C3 and H3 are fixed. 025 T046 and 026 T003 stay open in the same state, so one rule applies. Target: 0.1.9.
  - Done 2026-12-25: the analyze on 27632ea7 gives no CRITICAL finding, and its document findings are corrected. T041, T042, and T080 close the older C2, H1, and H2. T071 owns the older C1.
- [x] T003 Add the note "Changed by 024 (<date>): see specs/024-bisect spec.md 'Changes to earlier requirements'." at the end of 002 FR-047, FR-050, 010 FR-011, FR-012, and the 004 workspace read line. Change nothing else in those specs.
  - Open (2026-12-11): the notes in the 002, 004, and 010 specs are not written.
  - Dropped part (user decision 2026-12-11): no note at 002 FR-049, because the 024 change to FR-049 is dropped (spec FR-021).
  - Status (2026-12-20): 0.1.8 shipped the 010 commit menu and 004 workspace read changes, and the notes are still not written. The record batch of 2026-12-20 edits only 022 to 027. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are in 002 FR-047 and FR-050, and in 010 FR-011 and FR-012. The 004 spec has no workspace read line. The note is in the `readWorkspace` row of the 001 contract, `specs/001-desktop-qualification/contracts/operations.md`.
  - Changed 2026-12-24: 002 FR-049 gets no note (spec.md, dropped by user decision 2026-12-11).
- [x] T004 Build the static mockup boards B1 to B4 of plan.md D6 through the `arbareto-ux` skill, with sample data marked as sample. No code. Both themes, both densities, forced colors.
  - Open (2026-12-11): the mockup boards do not exist.
  - Done (2026-12-11): local scratch mockup with boards B1 to B4, both themes, both densities, text scale 100%, 150%, and 225%, and forced colors. The user approved it (T005).
- [x] T005 Present T004 and plan.md "User decisions" U-1 to U-6 to the user. Record each answer in spec.md Clarifications (new session) and plan.md. Update plan.md D11 texts. Gates every task of Phase 7. Depends on T004.
  - Open (2026-12-11): needs the user review.
  - Decided (2026-12-11): the user approved U-1 to U-5 and the SC-007 budgets as stated. spec.md Clarifications session 2026-12-11 and plan.md record it. Open: U-6 (the T004 mockup review) and the D11 text update.
  - Decided (2026-12-11): the user approved U-6 (boards B1 to B4) and the five mockup answers. spec.md Clarifications session 2026-12-11 and plan.md "User decisions", D5, D6, D8, and D11 record them. Open: the D11 text update is not complete. The mockup marks six texts "TEXT NEEDS APPROVAL" but draws no words for them (plan.md D11 "Texts with no wording"). Each needs a wording and a user approval. Phase 7 stays gated.
  - Done (2026-12-11, late batch): the user approved the six wordings of the local scratch wording pack. `OPERATION_IN_PROGRESS` names the running operation, with the NoticeBand fallback for an unknown operation. plan.md D11 "Approved texts (late batch)", plan.md "User decisions", and spec.md Clarifications session 2026-12-11 (late batch) record them. Phase 7 is no longer gated by T005.

## Phase 2: WPR — Git probes (research.md)

- [x] T010 [P] Probe research R1 to R3 on Git 2.55.0 and Git 2.56 in owned temporary repositories: result at range count 1, HEAD unchanged at the result, only-skipped set, bisect files per worktree, the P2 merge-base cases with and without `BISECT_ANCESTORS_OK`, a bare `git bisect start` without `BISECT_TERMS`, and the exit values of `bisect.h`. Record the facts in research.md with the Git version.
  - Open (2026-12-11): research.md "Probe record" covers Git 2.56.0 only. The Git 2.55.0 probes need a WSL run.
  - Status (2026-12-20): no Git 2.55 run. 0.1.8 shipped bisect with no bisect fact checked on the Git floor. Target: 0.1.9 (orchestrator default 2026-12-20, with T080).
  - Done 2026-12-25: the probe ran on `Ubuntu-26.04` with Git 2.55.0 (d4e96c72, merge d8701ff8). research.md "Observations" holds the record. No result differs from Git 2.56.
- [x] T011 [P] Probe research R4: each unsupported shape from a terminal (`--term-old`/`--term-new`, a path filter, `--first-parent`, `--no-checkout`, and `--reset-when-found` on Git 2.56). Record the exact file bytes and the `show-ref --exists BISECT_HEAD` exit.
  - Open (2026-12-11): research.md "Probe record" covers Git 2.56.0 only. The Git 2.55.0 probes need a WSL run.
  - Status (2026-12-20): no Git 2.55 run. Target: 0.1.9 (orchestrator default 2026-12-20, with T080).
  - Done 2026-12-25: the probe ran on `Ubuntu-26.04` with Git 2.55.0 (d4e96c72, merge d8701ff8). research.md "Observations" holds the record. One difference is expected: Git 2.55 has no `--reset-when-found`.
- [x] T012 [P] Probe research R7: the half step (ref written, checkout failed) with a tracked change and with an untracked file in the way; Cancel during a mark; `git bisect reset` with an empty `BISECT_START`; Git 2.56 `branch -d` of the start branch during a bisect (plan.md R-3).
  - Open (2026-12-11): research.md "Probe record" covers Git 2.56.0 only. The Git 2.55.0 probes need a WSL run.
  - Status (2026-12-20): no Git 2.55 run. The half step and the Cancel cases also wait for this probe (T041). Target: 0.1.9 (orchestrator default 2026-12-20, with T080).
  - Done 2026-12-25: the probe ran on `Ubuntu-26.04` with Git 2.55.0 (d4e96c72, merge d8701ff8). research.md "Observations" holds the record. No result differs from Git 2.56.
- [x] T013 Dropped by user decision 2026-12-11 (spec FR-021): no scope `bisect`, so no probe. Probe research O-1: the 002 page reader with excluded start points on fixtures L64 and MG. Record whether the paging rule holds. If not, record the gap and keep scope `bisect` as the `range-unavailable` refusal.
  - Dropped; no further work (note 2026-12-20). Closed 2026-12-24 without work. research.md O-1 keeps its answer from a code reading.

## Phase 3: WP1 — contracts

- [x] T020 [P] Write failing contract tests in `tests/contracts/bisect-contract.test.ts`: the `bisect` workspace field, `readBisect` request and result, the four action payloads with full object IDs, the `readBisect` `reason` values (replaces "`UNSUPPORTED_BISECT` reasons", decision 2026-12-11 H3), `STALE_REVIEW` `bisect-changed`, scope `bisect` (dropped 2026-12-11), the three label kinds. Control mutation: accept a short object ID.
  - Dropped part (user decision 2026-12-11): scope `bisect` and the reason `range-unavailable` (spec FR-021).
  - Open (2026-12-11): no case covers scope `bisect` or the three label kinds. The other cases pass in run r1 (2,799 pass, 37 skip, 0 fail), and control c1 (accept a short object ID) turned red.
  - Update (analyze 2026-12-11): scope `bisect` is dropped, so only the three-label-kinds case is missing.
  - Decision 2026-12-11 (H3): the code `UNSUPPORTED_BISECT` is removed (contract Δ5, data-model §6). The test asserts the six reasons of the `readBisect` state field `reason` (data-model §2) and the absence of `UNSUPPORTED_BISECT`.
  - Status (2026-12-20): `tests/contracts/history-list.test.tsx` "024 bisect labels" (T064) covers the three label kinds in the renderer, not in the contract. Open: the three-label-kinds contract case, or a recorded decision that the T064 case replaces it. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new case for the three label kinds. `bisect-contract.test.ts` is green. Controls: `HistoryViewRow` without `bisect-skip` turns "a row takes the three bisect label kinds; another bisect kind refuses" red. A mark payload that accepts a short object ID turns "each review payload takes full object IDs" red. Each file came back by SHA-256.
- [x] T021 Implement contracts Δ1 to Δ5 in `src/contracts/envelope.ts`, `errors.ts`, `operations.ts`, and regenerate `src/contracts/schemas/`. Depends on T020.
  - Open (2026-12-11): T020 is open.
  - Dropped part (user decision 2026-12-11): contract Δ4 scope `bisect`. Remove scope `bisect` and `range-unavailable` from `src/contracts/envelope.ts` and `src/contracts/errors.ts`, and regenerate the schemas.
  - Decision 2026-12-11 (H3): in the same change, remove the code `UNSUPPORTED_BISECT` and `UNSUPPORTED_BISECT_REASONS` from `src/contracts/errors.ts`. Keep `BISECT_SHAPE_REASONS` for the `readBisect` field `reason`. T051 removes the only other `src` use (the scope refusal in `src/git-service/session.ts`).
  - Done (2026-12-13): commit 4dbd151c added Δ1 to Δ5. Commit 20594ac8 removed scope `bisect`, `range-unavailable`, `UNSUPPORTED_BISECT`, and `UNSUPPORTED_BISECT_REASONS`, and regenerated the schemas. `tests/contracts/bisect-contract.test.ts` and `tests/contracts/workbench-contract.test.ts` pass in `test:contracts` on 20594ac8 (7,879 pass, 0 fail, 38 skip, local scratch). `ORIGIN` names the checkout under test. T020 stays open only for the three-label-kinds case, which T021 does not change.

## Phase 4: WP2 — bisect fact and readBisect

### Tests (write first)

- [x] T030 [P] [US2] Write failing tests in `tests/git/bisect-fact.test.ts`: fact `none`, `active`, and `unknown` for each file combination of research R2; linked worktree isolation; marker path read through `rev-parse --git-path`. Control mutation: test `BISECT_LOG` only.
  - Done (2026-12-11, batch test queue): run r2 on the committed tree, 33 pass, 0 fail. `ORIGIN` lines name the checkout under test. Control c2 (test `BISECT_LOG` only) turned red.
- [x] T031 [P] [US1] Write failing tests in `tests/git/bisect-read.test.ts`: each derived state of data-model §3 on fixtures L64 and MG, compared with the oracle; the only-skipped set; the merge-base `testing` state and `mergeBase` on fixture MG; the inconsistent cases (bad merge base, empty range); `waiting-both` after a bare start; each unsupported reason of T011; reftable and files ref formats; `OUTPUT_LIMIT` above the ref bound. Control mutation: result at `rangeCount === 2`. Depends on T010, T011.
  - Open 2026-12-11: most states do not run on L64 and MG. Only `result` (`tests/git/bisect-read.test.ts:58`) and `testing` (:69, :91) do. Only-skipped, inconsistent, waiting, unsupported, unknown, and none run on `linear(h, "l8", 8, 5)` (:79, :129, :139, :167, :176, :212).
  - Run 2026-12-11: r2 33 pass, 0 fail. Controls c3 (result at range count 2) and c8 turned red.
  - Status (2026-12-20): 0.1.8 ships `readBisect` with these tests. Open: the states on fixtures L64 and MG, and the unsupported reasons of T011. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new case for the other six states on L64 and on MG. `bisect-read.test.ts` is green. Controls: a result at two commits in place of one turns "one step before the result is testing" red, through the result schema check of the harness. A range check without the bad commit turns the new case red. Each file came back by SHA-256.

### Implementation

- [x] T032 [US2] Implement the bisect fact in `src/git-service/commands.ts` and `src/git-service/status.ts` (plan.md D2). Depends on T021, T030.
  - Done (2026-12-11, batch test queue): the T030 tests pass in run r2 (33 pass, 0 fail). The regression runs r3 (139 pass, 0 fail) and r4 (14 pass, 3 skip, 0 fail) are green. `ORIGIN` lines name the checkout under test. Control c2 turned red.
  - Dependency note (analyze 2026-12-11): the T021 dependency is satisfied for the part that T032 needs. The contract Δ1 field `bisect` exists in `src/contracts/envelope.ts` (`BisectFact`, commit 4dbd151c). T021 stays open only for the removals of scope `bisect`, `range-unavailable`, and `UNSUPPORTED_BISECT`, which T032 does not use.
- [x] T033 [US1] Implement `readBisect` in `src/git-service/bisect.ts` (contract Δ2, plan.md D3). Depends on T021, T031, T032.
  - Open 2026-12-11: its test task T031 is open. Most derived states run on fixture l8, not on L64 and MG (`tests/git/bisect-read.test.ts:79-212`).
  - Run 2026-12-11: r2 33 pass, 0 fail. Controls c3 and c8 turned red.
  - Status (2026-12-20): 0.1.8 ships `readBisect`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification": two `tests/wsl/autofetch.test.ts` test-fault reds, rerun of the changed files only). Open: T031 only. Target: 0.1.9.
  - Done 2026-12-22: the T031 cases are green, and both T031 controls are red.

## Phase 5: WP3 — actions

### Tests (write first)

- [x] T040 [P] [US1] Write failing tests in `tests/git/bisect-actions.test.ts`: start with each mark, marks, skip, next on L64 and MG against the oracle (SC-001); the FR-013 refusals (`already-marked`, `needs-both-marks`, `not-markable`); marks on a good commit that is not an ancestor of the bad commit on MG; `dirty-tree`, `OPERATION_IN_PROGRESS`, `CONFLICTED`, `unborn`; each refusal leaves refs, HEAD, index bytes, and working-file bytes unchanged (SC-003). Control mutation: drop the `already-marked` check. Depends on T010.
  - Open 2026-12-11: no test compares an app `skip` mark with Git on a copy. The only `mark: "skip"` in `tests/git/bisect-actions.test.ts` is the refusal at :95, and `bisectTo` (`tests/git/bisect-harness.ts:138-159`) marks only bad and good. The `next` case runs on `linear(h, "l16", 16, 9)` (:69), not on L64 or MG.
  - Run 2026-12-11: r2 33 pass, 0 fail. Control c4 (drop the `already-marked` check) turned red.
  - Status (2026-12-20): 0.1.8 ships the actions with these tests. Open: an app `skip` mark against the oracle, and `next` on L64 and MG. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new cases: a skip mark on L64 and on MG, and Check out next commit on both. `bisect-actions.test.ts` is green. Controls: no `already-marked` check turns "FR-013 and SC-003" red. `good` in place of `skip` turns the skip case red. `log` in place of `next` turns the FR-014 case red. Each file came back by SHA-256.
- [x] T041 [P] [US4] Write failing tests in `tests/git/bisect-interrupt.test.ts`: the half step of T012; Cancel during each step; a failed step between the two start steps; `STALE_REVIEW` `bisect-changed` after an external mark; the outcome never reports a rollback (SC-004). Control mutation: skip the fresh read after a failure. Depends on T012.
  - Open (2026-12-11): the case "a failed step between the two start steps" is a Cancel between them. Cancel is tested only during a mark and between the start steps. The other cases pass in run r2, and control c5 (skip the fresh read after a failure) turned red.
  - Status (2026-12-20): 0.1.8 ships bisect with partial interruption cover (constitution IV gap): no failed step between the two start steps, no half step. These cases wait for the T012 probe. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the cases are complete (86de56b5, ad3753dd). They hold the half step, a failed first and second start step, and Cancel during start, mark, next, and stop. `bisect-interrupt.test.ts` gives 17 pass. The controls are red. They found an app bug: a start that failed after its first step reported `failed`. It now reports `failed-with-effects`, and the bar offers Stop. This task waits only for T012 (Git 2.55 probe in WSL).
  - Done 2026-12-25: T012 is done. The cases were complete on 2026-12-24 (17 pass), and the controls are red. The bisect Git files are also green on the tree of c2f55c46.
- [x] T042 [P] [US3] Write failing tests in `tests/git/bisect-stop.test.ts`: Stop with each choice against `git bisect reset` and `git bisect reset HEAD` (SC-005); `dirty-tree` only for "Return to the start"; Stop from the `unknown` and `unsupported` states; trust refusal before any step. Control mutation: pass `HEAD` for both choices.
  - Open (2026-12-11): no case covers the trust refusal before any step. The other cases pass in run r2, and controls c6 (pass `HEAD` for both choices) and c9 turned red.
  - Status (2026-12-20): 0.1.8 ships Stop without a test of the trust refusal before any step (constitution V gap). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new case: without the workbench approval, each Stop choice refuses with `TRUST_REQUIRED`, runs no step and no hook, and changes nothing. `bisect-stop.test.ts` is green. Controls: `HEAD` in the argument list of each choice turns "SC-005: each choice equals" red. No trust class for Stop turns the new case red. Each file came back by SHA-256.

### Implementation

- [x] T043 [US1] Implement `bisect-start`, `bisect-mark`, and `bisect-next` in `src/git-service/bisect.ts` with `registerWorkbenchAction` and class `workbench` (plan.md D4). Depends on T033, T040, T041.
  - Open (2026-12-11): T041 is open.
  - Status (2026-12-20): 0.1.8 ships the three actions. The G2 `test:all` at 2c5d2eae ran their tests (007 research.md "v0.1.8 pre-tag verification"). Open: T040 and T041. Target: 0.1.9.
  - Status 2026-12-24: the code is built and shipped in 0.1.8. This task waits only for T041.
  - Done 2026-12-25: T041 is done, so no dependency is open.
- [x] T044 [US3] Implement `bisect-stop` (plan.md D4, D8). Depends on T043, T042.
  - Open (2026-12-11): T042 is open.
  - Status (2026-12-20): 0.1.8 ships Stop. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T042 and T043. Target: 0.1.9.
  - Status 2026-12-24: the code is built and shipped in 0.1.8. This task waits for T043, which waits for T041.
  - Done 2026-12-25: T043 is done, so no dependency is open.

## Phase 6: WP4 — History labels (scope dropped)

Note (2026-12-11): the scope `bisect` part of this phase is dropped by user decision 2026-12-11 (spec FR-021). The old heading was "WP4 — History labels and scope".

- [x] T050 [P] [US2] Write failing tests in `tests/git/bisect-history.test.ts`: labels equal `for-each-ref refs/bisect/` (SC-002); labels add no start point in scope `all`; scope `bisect` rows equal `rev-list <bad> --not <good>...` across pages; the `range-unavailable` refusal. Control mutation: add the bisect refs to `starts`. Depends on T013.
  - Dropped part (user decision 2026-12-11): the case "scope `bisect` rows equal `rev-list`", the `range-unavailable` refusal case, and the dependency on T013 (spec FR-021). The label cases stay.
  - Open (2026-12-11): the case "scope `bisect` rows equal `rev-list`" did not run, because scope `bisect` refuses with `range-unavailable` (research.md O-1). The other cases pass in run r2, and controls c7 (add the bisect refs to `starts`) and c10 turned red.
  - Done 2026-12-22: `bisect-history.test.ts` is green. Control: a bisect mark that adds its commit to the walk turns "FR-016: each bisect ref labels" red. Each file came back by SHA-256.
- [x] T051 [US2] Implement plan.md D5 in `src/git-service/history-view.ts`. Depends on T021, T050.
  - Open (2026-12-11): T050 is open.
  - Dropped part (user decision 2026-12-11): the D5 scope `bisect`. Remove the scope `bisect` refusal from `src/git-service/session.ts`.
  - Done (2026-12-13): commit 4dbd151c added the `refs/bisect/` capture and the three label kinds (`src/git-service/commands.ts`, `src/git-service/refs-parser.ts`). The label cases of `tests/git/bisect-history.test.ts` pass in run r2. Commit 20594ac8 removed the scope `bisect` refusal from `src/git-service/session.ts`. `tests/contracts/bisect-contract.test.ts` checks that `openHistory` rejects scope `bisect`, and passes in `test:contracts` on 20594ac8 (7,879 pass, 0 fail, local scratch). `tests/git/bisect-history.test.ts` did not run on 20594ac8. T050 stays open.

## Phase 7: WP5 — frontend (gated by T005)

- [x] T060 [P] [US1] Write failing DOM tests in `tests/contracts/bisect-bar.test.tsx`: each bar state of plan.md D6 with its texts, controls, and announcement; the range toggle; Select commit. Control mutation: show Good in the `result` state. Depends on T005.
  - Note (2026-12-11): "the range toggle" is dropped by user decision 2026-12-11 (spec FR-021). The test checks that no state shows "Show bisect range only".
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done. The other listed dependencies stay.
  - Dropped part (user decision 2026-12-11): the range toggle (spec FR-021).
  - Status (2026-12-20): `tests/contracts/bisect-bar.test.tsx` exists. The G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"), and the G1 smoke run passed (T070). Open: no recorded run of the named control (show Good in the `result` state). Target: 0.1.9.
  - Done 2026-12-22: `bisect-bar.test.tsx` is green. Control: the test buttons in state `result` turn "result: the region "Bisect" shows" red. Each file came back by SHA-256.
- [x] T061 [P] [US1] Write failing DOM tests in `tests/contracts/bisect-menu.test.tsx`: the Bisect group per fact value, its order before "Copy commit ID", availability reasons, the start confirmation and Stop dialog first focus on Cancel, keyboard and Escape. Control mutation: give the Stop dialog first focus to Stop bisect. Depends on T005.
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done. The other listed dependencies stay.
  - Status (2026-12-20): `tests/contracts/bisect-menu.test.tsx` exists (45 pass on the trunk, T092 evidence). The G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). Open: no recorded run of the named control (first focus on Stop bisect). Target: 0.1.9.
  - Done 2026-12-22: `bisect-menu.test.tsx` is green. Control: the first focus on the Stop button turns "Stop bisect… opens a modal dialog" red. Each file came back by SHA-256.
- [x] T062 [US1] Implement `src/frontend/history/BisectBar.tsx` and `bisect-texts.ts` with the plan.md D11 texts. Depends on T043, T044, T060.
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done. The other listed dependencies stay.
  - Status (2026-12-20): 0.1.8 ships `BisectBar.tsx` and `bisect-texts.ts`. The G2 `test:all` at 2c5d2eae and the G1 smoke run (T070) ran them. Open: T043, T044, and T060. Target: 0.1.9.
  - Status 2026-12-24: the code is built and shipped in 0.1.8. This task waits for T043, which waits for T041.
  - Done 2026-12-25: T043 is done, so no dependency is open.
- [x] T063 [US1] Extend `src/frontend/history/CommitActions.tsx` with the Bisect group, the start confirmation, and the Stop dialog. Depends on T061, T062.
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done. The other listed dependencies stay.
  - Status (2026-12-20): 0.1.8 ships the Bisect group, the start confirmation, and the Stop dialog. The G2 `test:all` at 2c5d2eae ran their tests. Open: T061 and T062. Target: 0.1.9.
  - Status 2026-12-24: the code is built and shipped in 0.1.8. This task waits for T043, which waits for T041.
  - Done 2026-12-25: T062 is done, so no dependency is open.
- [x] T064 [US2] Extend `src/frontend/history/HistoryList.tsx` with the three labels (scope `bisect` dropped 2026-12-11, see below). Depends on T051, T062.
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done. The other listed dependencies stay.
  - Dropped part (user decision 2026-12-11): scope `bisect` (spec FR-021). The labels get the colors of plan.md D5.
  - Done (2026-12-15): the chips show "bad", "good", and "skip", and the row name holds "Bisect mark: bad", "Bisect mark: good", and "Bisect mark: skipped". The colors follow plan.md D5. A label kind that the renderer does not know shows its name without an icon. Before this fix, a bisect label blanked the window in the packaged app (`TypeError` in `LabelChip`). `tests/contracts/history-list.test.tsx` "024 bisect labels" fails before the fix.
  - Plan gap: plan.md names no icon. The chips use the icons of the bar buttons Bad, Good, and Skip (`BisectBar.tsx`). Closed (2026-12-20): plan.md D5 "Label icons" records this rule.
- [x] T065 [US1] Wire the bisect bar into History (main-session decision 2026-12-11). Add `readBisect` to `src/frontend/bridge.ts` and the shell command list. Read `snapshot.bisect` in `src/frontend/state/requests.ts` and run `readBisect` per plan.md D3. Show `BisectBar` above the History list per plan.md D6, with the bar actions of T063. Write DOM tests through the Workbench in `tests/contracts/bisect-wiring.test.tsx`. Control mutation: run `readBisect` for every fact; the "fact none" case must turn red. Depends on T062, T063.
  - Status (2026-12-20): 0.1.8 ships the wiring, and `tests/contracts/bisect-wiring.test.tsx` exists. The G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"), and the G1 smoke run passed (T070). Open: T062, T063, and no recorded run of the named control. Target: 0.1.9.
  - Status 2026-12-24: the named control is red, with 2 of 8 cases. `bisect-wiring.test.tsx` now gives 14 pass. This task waits for T062 and T063, which wait for T041 and T012.
  - Done 2026-12-25: T063 is done, so no dependency is open.

## Phase 8: WP6 — packaged tests (Local: Windows, package)

- [x] T070 [US1] Write `tests/windows/bisect-packaged.test.ts` through CDP and UIA on the app copy: US1 to US4 by keyboard only, accessible names, visible focus, contrast in both themes and a contrast theme, forced colors, both densities, 150% and 225% text scale (SC-009). Control mutation: remove the bar region name.
  - Open (2026-12-11): needs a packaged run.
  - Evidence 2026-12-15: the smoke part `tests/windows/bisect-packaged.test.ts` (commit 8cd8150c) gives 1 pass on the app copy built from be6378bd. On the app copy from 4220ea08 it failed on a renderer crash at bisect start; be6378bd fixes that (T064). Open: US4, both themes and a contrast theme, forced colors, both densities, 150% and 225% text, the D5 label color cue, and a packaged control run.
  - Update 2026-12-16: the smoke part `tests/windows/bisect-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. Both themes and a contrast theme, forced colors, both densities, 150% and 225% text, and the D5 label color cue moved to 0.1.9 (user decision 2026-12-16). The contrast theme case needs the user. US4 and the packaged control run stay open.
  - Gate (2026-12-16/17): the smoke part passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. The other open parts stay open.
  - Added (analyze 2026-12-11), spec FR-022 and plan.md D5: check the label color cue next to the text and the icon in both themes. In forced colors, check `CanvasText` on `Canvas` and the dashed `bisect-skip` border.
  - Status 2026-12-24: `tests/windows/bisect-access-packaged.test.ts` exists (86de56b5). No case ran against an app yet. Open: the run, also at 150% and 225% text, and the control on an app copy. The label color cue (plan.md D5) has no case yet. The real contrast theme needs the user.
  - Status 2026-12-24: the label color case exists (527f46ee). It is green in the Windows Sandbox, app copy of 1d5cdbef, with test corrections that are not merged. Open: the merge of these corrections, the other access cases, 150% and 225% text, and the control. The user must check the real contrast theme.
  - Status 2026-12-25: the bisect file and the access file are green (5 pass, 3 skip) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, 150% and 225% text, the control, and the real contrast theme.
  - Done 2026-12-25: the bisect file (1 pass) and the access file (4 pass) are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The cases at 150% text, at 225% text, and in a real Windows contrast theme are green there too (1 pass each). The control without the bar name turned its case red (2026-12-25).
- [x] T071 Write `tests/windows/bisect-perf.test.ts` for SC-007 on fixture M. Record the medians. A miss stays a failure. Control mutation: add a 2 s delay to `readBisect` on the app copy; the run must fail SC-007.
  - Open (2026-12-11): needs a packaged run.
  - Added (analyze 2026-12-11), constitution VII: also record, per run, CPU seconds, process-tree private bytes, the cold time of each measure, and the input response while each run goes (plan.md "Budgets"). These records have no budget.
  - Decision 2026-12-11 (budgets, plan.md "Budgets"): the cold time of each SC-007 measure gets at most 2 times its warm median budget. The input response while each run goes uses the 001 SC-005 targets. CPU seconds and process-tree private bytes stay records with no budget, as in 010 D9. A cold or input-response miss stays a failure.
  - Status (2026-12-20): no run. 0.1.8 shipped bisect without the SC-007 measurement. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/bisect-perf.test.ts` exists (86de56b5). No case ran against an app yet. Open: the run on a quiet PC, and the control on an app copy.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`. Mark to updated bar is missed: 2,100.0 ms against 1,000 ms, and cold 5,780.2 ms against 2,000 ms. `readBisect` is missed: 286.6 ms against 150 ms. The user accepted each miss on 2026-12-26. The control adds its 2 s to `readBisect`. The records are in plan.md "Budgets".
  - Done 2026-12-26: accepted by the user on 2026-12-26. Mark to updated bar: 2,100.0 ms (1,000 ms), cold 5,780.2 ms (2,000 ms). `readBisect`: 286.6 ms (150 ms). Repair planned after 0.1.9. The control is recorded above.

## Phase 9: WP7 — WSL (Local: WSL)

- [x] T080 [US5] Write `tests/wsl/bisect-wsl.test.ts`: start, marks, result, and both Stop choices against Git in `Ubuntu-26.04` on a copy (SC-008). Run alone on the host. Control mutation: run `bisect reset HEAD` for "Return to the start"; the Stop case must turn red.
  - Open (2026-12-11): needs a WSL run.
  - Status (2026-12-20): no run. The code has no WSL refusal: `src/git-service/bisect.ts` does not refuse a WSL repository. So start, marks, and Stop run on WSL repositories untested in 0.1.8 (FR-040, SC-008). README.md "Known issues" records it (user decision 2026-12-20). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/wsl/bisect-wsl.test.ts` exists (86de56b5) and is in `tests/groups.json`. It never ran. Open: the WSL run and the named control.
  - Status 2026-12-24: `bisect-wsl.test.ts` gives 3 pass in `Ubuntu-26.04` with Git 2.55.0 on the code of ad3753dd. Open: the named control in the distro.
  - Status 2026-12-25: the file is green again on the tree of c2f55c46 (3 pass). Open: the named control. No log of it exists.
  - Done 2026-12-25: the named control is red in the distro (2 pass, 1 fail, record of 36963584). On 397ee6a9 the file is green again (3 pass). Five more WSL files are green there: branches 12, commit actions 7, stash 11, interactive rebase 18, sync 29 pass.

## Phase 10: WP8 — docs, analyze, converge

- [x] T090 Update `README.md` features and `CHANGELOG.md` with the user-visible bisect change only.
  - Open (2026-12-11): `README.md` and `CHANGELOG.md` have no bisect entry.
  - Done (0.1.8, 2026-12-20): `README.md` "Features" has the Bisect bullet, and `CHANGELOG.md` section [0.1.8] has three bisect entries. The note above is stale.
- [x] T091 Run `/speckit-analyze`, fix CRITICAL and HIGH, then run `/speckit-converge`.
  - Open (2026-12-11): needs the last analyze and converge runs.
  - Status (2026-12-20): the analyze ran (T002). Open: the converge run after T093 to T097. Target: 0.1.9.
  - Status 2026-12-25: T093 to T097 are done. Open: the last analyze and converge runs.
  - Status 2026-12-25: both runs are done on the code of 27632ea7, and its document findings are corrected. Correction: T094 is open. It waits for a text approval, so this task waits too.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. After T094, only this record closes.
  - Status 2026-12-25: ten `src` files changed between 27632ea7 and 0795ae82. They were checked against the documents of 001, 004, 023, and 027, and the documents are corrected. No code contradicts them. So the analyze holds for the release code. Open: T094.
  - Done 2026-12-26: the analyze and the converge ran on the code of 27632ea7. The `src` changes up to 7f713d73 were read, and they add no work for this feature. T094 moved to the next version.

## Dependencies and parallel work

- T005 gates Phase 7. T010 to T012 gate the tests that cite them. Note (2026-12-11): T013 is dropped (spec FR-021); the old text was "T010 to T013".
- Contracts (T021) come before every service task.
- Phases 4 to 6 can run before T005. Note (2026-12-11): moot. T005 is done.
- T092 (Phase 11) depends on T063 (the commit menu group) and comes before T091.
- Note (2026-12-20): T093 (Phase 12) waits for no task. T094 and T095 wait for no task. T096 and T097 wait for no task. T091 converges after T093 to T097.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 | T030, T032, T094 |
| FR-002, FR-007 | T041, T043 |
| FR-003, FR-004, FR-008, FR-009 | T040, T042, T043, T044, T094, T095 |
| FR-005, FR-006 | T040, T042 |
| FR-010 to FR-015 | T040, T043, T061, T063, T092 |
| FR-020, FR-023 to FR-026 | T031, T033, T060, T062, T065, T095 |
| FR-021 | dropped by user decision 2026-12-11 (no task) |
| FR-022 | T050, T051, T064, T070, T096, T097 |
| FR-030, FR-031 | T042, T044, T063 |
| FR-040 | T080 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| FR-041 | T060, T061, T070, T094 |
| SC-001 to SC-006 | T031, T040, T041, T042, T050 (SC-002 labels only; the range-rows part is dropped by user decision 2026-12-11) |
| SC-007 | T071 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| SC-008 | T080 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| SC-009 | T070 |

## Phase 11: Follow-up (user decision 2026-12-14)

- [x] T092 [US1] Hide the Bisect group on a History stash row (user decision 2026-12-14; 015 FR-005). In `src/frontend/history/CommitActions.tsx`, the bisect group is empty when `stash` is set, for every bisect fact, with the same pattern as the 016 `compareGroup` filter. "Create tag here…" and "Create branch here…" stay. Test first in `tests/contracts/bisect-menu.test.tsx`: a stash row menu shows no Bisect item for the facts `none`, `active`, and `unknown`; a commit row still shows the group. Control mutation: drop the `stash` check; the stash case turns red. Agent: frontend-implementer. Per FR-010, FR-011
  - Evidence 2026-12-15: commit b2803c4a. `tests/contracts/bisect-menu.test.tsx` gives 45 pass, 0 fail, and `tests/contracts/compare-dom.test.tsx` gives 51 pass, 0 fail in the trunk checkout. The trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files) gives the same counts. ORIGIN lines name the checkout under test. Control (drop the `stash` check): 44 pass, 1 fail; the stash row case turns red.

## Phase 12: Post-release review (2026-12-20)

Source: the post-release review 2026-12-20 (research.md "Post-release review 2026-12-20", report in local scratch review-0118/024-025.md). Target: 0.1.9 (orchestrator default 2026-12-20).

- [x] T093 Independent review of the 024 code of v0.1.7..v0.1.8 with explicit safety scrutiny of start, mark, and Stop (constitution Delivery Gates). Record the result in research.md. Agent: reviewer.
  - Status (2026-12-20): the post-release review 2026-12-20 read most of the 024 code, with safety scrutiny of start, mark, and Stop. It did not read these 024 parts: the `HistoryList.tsx` mark rendering and the be6378bd (T064) fix, `src/frontend/state/history-view.ts`, and the workbench mutation lock (FR-003 busy) and `reconcile`. Its file list also omits `src/frontend/state/requests.ts`, `src/frontend/bridge.ts`, and the shell close names in `close.rs` (d61f137b). It did not trace the bar refresh path in `Workbench.tsx` (T095). The task stays open for these parts. Target: 0.1.9.
  - Status (2026-12-20, follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md) read the be6378bd diffs of `HistoryList.tsx` and `history-view.ts` (mark rendering), the bar path in `Workbench.tsx` (lines 2225-2340), `BisectBar.tsx`, `requests.ts` in parts (lines 320-362, 485-552, 600-720), and `git-service/bisect.ts` lines 243-260. It found the T095 case. Still not read: the workbench mutation lock (FR-003 busy) and `reconcile`, `bridge.ts`, the `close.rs` names of d61f137b, and the rest of `requests.ts`. The task stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, with safety scrutiny of start, mark, and Stop (research.md "Follow-up review").
- [ ] T094 [US1] Fix the review nits (one task). Agent: implementer. Target: 0.1.9.
  - Nit 1: `src/frontend/trust/ask.ts` names the four bisect actions "switch", so the trust ask before Mark as bad says that the user is about to switch. Fix: add a bisect name to `TRUST_ACTIONS`. The new text needs a user approval. FR-041.
  - Nit 2: `src/git-service/status.ts` `tupleFiles` holds no bisect file. After a terminal `git bisect start` that changes neither HEAD nor the index, the fast reread keeps an old `bisect` fact, and Start refuses `bisect-active` from the fresh review. Fix: add `BISECT_START` and `BISECT_LOG` to the tuple. FR-001.
  - Nit 3: `src/git-service/bisect.ts` `conflicted(ctx)` repeats the framework gate that already refuses `conflicted`. It costs one Git process per bisect review. Fix: delete it and the `unmerged` checks. FR-003.
  - Status (2026-12-22): open for nit 1 only. Nit 2 is done in commit 2c85526f and its follow-up: the tuple holds every operation and bisect state file (001 contract §8 "Change check"). Nit 3 is not a defect. The framework gate passes `unmerged = false`, so only this read gives `CONFLICTED`. Control: without the read, `bisect-actions.test.ts` fails.
  - Status 2026-12-26: nit 1, the word "switch" in the trust question, waits for the next version (user decision 2026-12-26).
- [x] T095 [US1] Should-fix 1 from the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md); it confirms review suspicion S2. The bisect bar Good or Bad can mark an old HEAD. `src/frontend/app/Workbench.tsx:2287` sends `bisectState.head`, the HEAD of the last `readBisect`. `readBisect` runs only after a full workspace read (`state/requests.ts:336`). An unfocused window sends no poll, and focus return starts both reads async. `BisectBar.tsx:47` does not block marks while busy. The `bisect-mark` review (`git-service/bisect.ts:243-256`) accepts any unmarked commit and never compares it with HEAD. Case: bisect waits at C1. In a terminal, the user runs `git checkout C3`, tests, and clicks Bad in Arbareto before the reads end. Arbareto marks C1 bad, not C3, so the bisect result is wrong. Only the outcome line "Marked <C1> as bad." shows it. Fix: the bar sends its expected HEAD (`expectHead`), and the `bisect-mark` observe refuses `stale` when `r.common.head.oid` differs. Write the failing test first, with a control. Agent: implementer. FR-008, FR-020. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. User decision 2026-12-21: the refusal text is "The current commit changed outside Arbareto. Arbareto marked nothing. Check the bisect bar, then mark again." (plan.md D11). `ReviewBisectMark` takes the optional `expectHead`. The bar sends it, and `bisect-mark` refuses `STALE_REVIEW` `bisect-changed` before its reads when HEAD differs. `bisectRefusal` shows the approved text. Tests: `bisect-interrupt.test.ts` "FR-008: a bar mark whose expected HEAD differs from HEAD gives STALE_REVIEW bisect-changed and writes no mark; the current HEAD marks", `bisect-wiring.test.tsx` "a bar mark that the review refuses with STALE_REVIEW bisect-changed shows the approved text, not the code, and runs nothing" and the `expectHead` check in "Good in the bar runs bisect-mark for HEAD", and two `expectHead` payload rows in `bisect-contract.test.ts`. The three bar cases of `bisect-menu.test.tsx` expect `expectHead` too. Red on the unchanged code: 4 fail, 13 pass; green: 17 pass. Control: without the HEAD compare in `bisect-mark`, the Git case fails (1 fail, 5 pass); restored by SHA-256, 6 pass. Control: without the `bisect-changed` line in `bisectRefusal`, the text case fails (1 fail, 5 pass); restored by SHA-256.
  - Done 2026-12-22: `bisect-interrupt.test.ts` is green. Control: no check of the expected HEAD turns "FR-008: a bar mark whose expected HEAD" red. Each file came back by SHA-256.
- [x] T096 [US2] Nit N3 from the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md): `src/frontend/history/CommitDetails.tsx:123` classifies the label kind by prefix (`l.kind.startsWith("bisect-")`). This breaks the CLAUDE.md "No heuristics" rule: never classify by substrings. `HistoryList.tsx` already has the exact `BISECT_KINDS` list (`isBisect`). Smallest fix: reuse that exact set, with one DOM test. Agent: frontend-implementer. FR-022. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. `BISECT_KINDS` and `isBisect` moved to `bisect-texts.ts`, because `HistoryList.tsx` imports `CommitDetails.tsx`. `CommitDetails` uses `isBisect`. A kind outside the label words shows its name only, as in the History list. Test `commit-details.test.tsx` "024 T096: References name the three bisect kinds by mark only; another kind with the bisect- prefix keeps its name": red on the old code, green after the fix. Control: the `startsWith("bisect-")` check turns it red; the restored file matches its SHA-256 and the test is green again. The unused duplicate `DETAILS_LABEL` in `bisect-texts.ts` is deleted.
  - Done 2026-12-22: `commit-details.test.tsx` is green. Control: a name-prefix check in place of the closed list turns the "024 T096" case red. Each file came back by SHA-256.
- [x] T097 [US2] Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-B.md)): `refs-parser.ts:53` keeps `refs/bisect/` out of the refs digest, and a mark that ends the bisect does not move HEAD. The review did not trace whether the History view reloads its bisect labels then. Prove or refute it with a test that ends the bisect by a mark. FR-022. Target: 0.1.9.
  - Status (2026-12-22): refuted. In Git 2.56 a mark keeps `refs/bisect/*`. Each bisect run outcome opens a new History view with the current labels, without F5. Open: a mark outside the application that keeps HEAD gives no "References changed" notice. Tests: `tests/git/bisect-history.test.ts`, `tests/contracts/bisect-wiring.test.tsx`.
  - The open part is T098 (2026-12-24).
- [x] T098 [US2] US2 scenario 3, FR-022. A terminal mark can keep HEAD. The next workspace read must then make the History labels current. Default (orchestrator, 2026-12-24): the labels become current by themselves, without a Refresh. Write the failing test in `tests/contracts/bisect-wiring.test.tsx` first. Record one control mutation. A developer builds it now. Target: 0.1.9.
  - Done 2026-12-24: `readBisect` compares the marks with the last known marks (406b75fd). A difference opens a new History view, so the labels become current by themselves. The selection, the open file, the focus, and the scroll position stay. `bisect-wiring.test.tsx`: 5 red before the change, now 14 pass. Control: no refresh is red.
