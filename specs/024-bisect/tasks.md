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

- [ ] T001 Check every Git citation of research.md against the Git v2.55.0 tag and record any difference in research.md.
- [ ] T002 Run `/speckit-analyze` with `SPECIFY_FEATURE_DIRECTORY=specs/024-bisect` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix each CRITICAL and HIGH finding. Depends on T001.
- [ ] T003 Add the note "Changed by 024 (<date>): see specs/024-bisect spec.md 'Changes to earlier requirements'." at the end of 002 FR-047, FR-049, FR-050, 010 FR-011, FR-012, and the 004 workspace read line. Change nothing else in those specs.
- [ ] T004 Build the static mockup boards B1 to B4 of plan.md D6 through the `arbareto-ux` skill, with sample data marked as sample. No code. Both themes, both densities, forced colors.
- [ ] T005 Present T004 and plan.md "User decisions" U-1 to U-6 to the user. Record each answer in spec.md Clarifications (new session) and plan.md. Update plan.md D11 texts. Gates every task of Phase 7. Depends on T004.

## Phase 2: WPR — Git probes (research.md)

- [ ] T010 [P] Probe research R1 to R3 on Git 2.55.0 and Git 2.56 in owned temporary repositories: result at range count 1, HEAD unchanged at the result, only-skipped set, bisect files per worktree, the P2 merge-base cases with and without `BISECT_ANCESTORS_OK`, a bare `git bisect start` without `BISECT_TERMS`, and the exit values of `bisect.h`. Record the facts in research.md with the Git version.
- [ ] T011 [P] Probe research R4: each unsupported shape from a terminal (`--term-old`/`--term-new`, a path filter, `--first-parent`, `--no-checkout`, and `--reset-when-found` on Git 2.56). Record the exact file bytes and the `show-ref --exists BISECT_HEAD` exit.
- [ ] T012 [P] Probe research R7: the half step (ref written, checkout failed) with a tracked change and with an untracked file in the way; Cancel during a mark; `git bisect reset` with an empty `BISECT_START`; Git 2.56 `branch -d` of the start branch during a bisect (plan.md R-3).
- [ ] T013 Probe research O-1: the 002 page reader with excluded start points on fixtures L64 and MG. Record whether the paging rule holds. If not, record the gap and keep scope `bisect` as the `range-unavailable` refusal.

## Phase 3: WP1 — contracts

- [ ] T020 [P] Write failing contract tests in `tests/contracts/bisect-contract.test.ts`: the `bisect` workspace field, `readBisect` request and result, the four action payloads with full object IDs, `UNSUPPORTED_BISECT` reasons, `STALE_REVIEW` `bisect-changed`, scope `bisect`, the three label kinds. Control mutation: accept a short object ID.
- [ ] T021 Implement contracts Δ1 to Δ5 in `src/contracts/envelope.ts`, `errors.ts`, `operations.ts`, and regenerate `src/contracts/schemas/`. Depends on T020.

## Phase 4: WP2 — bisect fact and readBisect

### Tests (write first)

- [ ] T030 [P] [US2] Write failing tests in `tests/git/bisect-fact.test.ts`: fact `none`, `active`, and `unknown` for each file combination of research R2; linked worktree isolation; marker path read through `rev-parse --git-path`. Control mutation: test `BISECT_LOG` only.
- [ ] T031 [P] [US1] Write failing tests in `tests/git/bisect-read.test.ts`: each derived state of data-model §3 on fixtures L64 and MG, compared with the oracle; the only-skipped set; the merge-base `testing` state and `mergeBase` on fixture MG; the inconsistent cases (bad merge base, empty range); `waiting-both` after a bare start; each unsupported reason of T011; reftable and files ref formats; `OUTPUT_LIMIT` above the ref bound. Control mutation: result at `rangeCount === 2`. Depends on T010, T011.

### Implementation

- [ ] T032 [US2] Implement the bisect fact in `src/git-service/commands.ts` and `src/git-service/status.ts` (plan.md D2). Depends on T021, T030.
- [ ] T033 [US1] Implement `readBisect` in `src/git-service/bisect.ts` (contract Δ2, plan.md D3). Depends on T021, T031, T032.

## Phase 5: WP3 — actions

### Tests (write first)

- [ ] T040 [P] [US1] Write failing tests in `tests/git/bisect-actions.test.ts`: start with each mark, marks, skip, next on L64 and MG against the oracle (SC-001); the FR-013 refusals (`already-marked`, `needs-both-marks`, `not-markable`); marks on a good commit that is not an ancestor of the bad commit on MG; `dirty-tree`, `OPERATION_IN_PROGRESS`, `CONFLICTED`, `unborn`; each refusal leaves refs, HEAD, index bytes, and working-file bytes unchanged (SC-003). Control mutation: drop the `already-marked` check. Depends on T010.
- [ ] T041 [P] [US4] Write failing tests in `tests/git/bisect-interrupt.test.ts`: the half step of T012; Cancel during each step; a failed step between the two start steps; `STALE_REVIEW` `bisect-changed` after an external mark; the outcome never reports a rollback (SC-004). Control mutation: skip the fresh read after a failure. Depends on T012.
- [ ] T042 [P] [US3] Write failing tests in `tests/git/bisect-stop.test.ts`: Stop with each choice against `git bisect reset` and `git bisect reset HEAD` (SC-005); `dirty-tree` only for "Return to the start"; Stop from the `unknown` and `unsupported` states; trust refusal before any step. Control mutation: pass `HEAD` for both choices.

### Implementation

- [ ] T043 [US1] Implement `bisect-start`, `bisect-mark`, and `bisect-next` in `src/git-service/bisect.ts` with `registerWorkbenchAction` and class `workbench` (plan.md D4). Depends on T033, T040, T041.
- [ ] T044 [US3] Implement `bisect-stop` (plan.md D4, D8). Depends on T043, T042.

## Phase 6: WP4 — History labels and scope

- [ ] T050 [P] [US2] Write failing tests in `tests/git/bisect-history.test.ts`: labels equal `for-each-ref refs/bisect/` (SC-002); labels add no start point in scope `all`; scope `bisect` rows equal `rev-list <bad> --not <good>...` across pages; the `range-unavailable` refusal. Control mutation: add the bisect refs to `starts`. Depends on T013.
- [ ] T051 [US2] Implement plan.md D5 in `src/git-service/history-view.ts`. Depends on T021, T050.

## Phase 7: WP5 — frontend (gated by T005)

- [ ] T060 [P] [US1] Write failing DOM tests in `tests/contracts/bisect-bar.test.tsx`: each bar state of plan.md D6 with its texts, controls, and announcement; the range toggle; Select commit. Control mutation: show Good in the `result` state. Depends on T005.
- [ ] T061 [P] [US1] Write failing DOM tests in `tests/contracts/bisect-menu.test.tsx`: the Bisect group per fact value, its order before "Copy commit ID", availability reasons, the start confirmation and Stop dialog first focus on Cancel, keyboard and Escape. Control mutation: give the Stop dialog first focus to Stop bisect. Depends on T005.
- [ ] T062 [US1] Implement `src/frontend/history/BisectBar.tsx` and `bisect-texts.ts` with the plan.md D11 texts. Depends on T043, T044, T060.
- [ ] T063 [US1] Extend `src/frontend/history/CommitActions.tsx` with the Bisect group, the start confirmation, and the Stop dialog. Depends on T061, T062.
- [ ] T064 [US2] Extend `src/frontend/history/HistoryList.tsx` with the three labels and scope `bisect`. Depends on T051, T062.

## Phase 8: WP6 — packaged tests (Local: Windows, package)

- [ ] T070 [US1] Write `tests/windows/bisect-packaged.test.ts` through CDP and UIA on the app copy: US1 to US4 by keyboard only, accessible names, visible focus, contrast in both themes and a contrast theme, forced colors, both densities, 150% and 225% text scale (SC-009). Control mutation: remove the bar region name.
- [ ] T071 Write `tests/windows/bisect-perf.test.ts` for SC-007 on fixture M. Record the medians. A miss stays a failure. Control mutation: add a 2 s delay to `readBisect` on the app copy; the run must fail SC-007.

## Phase 9: WP7 — WSL (Local: WSL)

- [ ] T080 [US5] Write `tests/wsl/bisect-wsl.test.ts`: start, marks, result, and both Stop choices against Git in `Ubuntu-26.04` on a copy (SC-008). Run alone on the host. Control mutation: run `bisect reset HEAD` for "Return to the start"; the Stop case must turn red.

## Phase 10: WP8 — docs, analyze, converge

- [ ] T090 Update `README.md` features and `CHANGELOG.md` with the user-visible bisect change only.
- [ ] T091 Run `/speckit-analyze`, fix CRITICAL and HIGH, then run `/speckit-converge`.

## Dependencies and parallel work

- T005 gates Phase 7. T010 to T013 gate the tests that cite them.
- Contracts (T021) come before every service task.
- Phases 4 to 6 can run before T005.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 | T030, T032 |
| FR-002, FR-007 | T041, T043 |
| FR-003, FR-004, FR-008, FR-009 | T040, T042, T043, T044 |
| FR-005, FR-006 | T040, T042 |
| FR-010 to FR-015 | T040, T043, T061, T063 |
| FR-020, FR-023 to FR-026 | T031, T033, T060, T062 |
| FR-021, FR-022 | T050, T051, T064 |
| FR-030, FR-031 | T042, T044, T063 |
| FR-040 | T080 |
| FR-041 | T060, T061, T070 |
| SC-001 to SC-006 | T031, T040, T041, T042, T050 |
| SC-007 | T071 |
| SC-008 | T080 |
| SC-009 | T070 |
