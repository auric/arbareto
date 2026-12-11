---

description: "Task list for the Interactive Rebase feature"
---

# Tasks: Interactive Rebase

**Input**: Design documents from `specs/023-interactive-rebase/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-011) and plan.md D15 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each test task names one control mutation that must turn its tests red. No test passes by default.

**Organization**: Phase 1 holds the probes (WP0). Phase 2 holds the mockup gate (WP1). Phase 3 holds the contracts, the editor model, the rebase editor program, and the shell (WP2, WP3). Phases 4 to 10 hold the user stories in priority order. Phase 11 holds the packaged qualification (WP9). Phase 12 holds the docs (WP10). Phase 13 holds the review and converge (WP11).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its phase. `[P]` tasks run in parallel after the tasks that they name in "Depends on".
- **[Story]**: The user story of spec.md (US1 to US7).
- **WP and agent**: Each task names its plan.md work package and its agent.
- **Requirements**: Each task names the spec FR and SC IDs that it proves or builds.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: package` needs the packaged Windows build on the reference host. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: The 001, 003, 004, and 010 texts stay unchanged until T051 (plan.md D14). No other task edits them.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.
- **Probe and mockup gate**: Every task from T006 on depends on T003. Every UI task (T019, T020, T023, T024, T029, T030, T033, T034, T037, T038, T041, T042) also depends on T005. T005 ends with the user's approval of the mockup.
- **Safeguards**: History-rewrite confirmation (T019, T037, T045), stale refusal (T017, T035), re-read after an interruption (T017, T025, T026), Cancel (T017, T045), and the foreign-rebase and missing-plan refusals (T025).

## Harness and tick rules

- The 001 "Test harness rules" stay in force (`specs/001-desktop-qualification/tasks.md`). They cover `printOrigin`, one control mutation per test task, Git through `tests/git/git-binary.ts`, and capability skips. They also cover `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- A green run proves nothing until it prints `ORIGIN` lines that name the checkout under test. The control mutation of the task must turn the same run red.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D15): Git's own `git rebase -i` on a copy of the fixture, with `tests/git/rebase-oracle.ts`. Tests compare commit objects, `for-each-ref`, `ls-files --stage -z`, working bytes by SHA-256, and the rebase state files.
- A test that asserts a refusal asserts its code and reason, never a message text.
- Each new test file in `tests/contracts`, `tests/git`, or `tests/wsl` adds its line to `tests/groups.json` in the same task. `tests/windows` files are not in `tests/groups.json`.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app copy, and the dry run `ORIGIN` must name that copy.
- Packaged, perf, and WSL runs run in the foreground, alone, under the test gate rules of the 001 harness. Every probe and test process has a hard timeout and kills its leftover processes by PID.
- A task is ticked only after a green Windows run that verifies it, with `ORIGIN` lines. A `tests/windows` task needs a green `bun run test:windows` on the reference host.
- Verification steps use only the README "Development" commands.

## Batch-to-work-package mapping

| Batch | Phases | Tasks | Stories | Work packages (agent) |
| --- | --- | --- | --- | --- |
| 0. Facts, mockup | 1, 2 | T001 to T005 | Foundational | WP0 (scout), then WP1 (frontend-implementer, no code). |
| 1. Contracts, model, program, shell | 3 | T006 to T013 | Foundational | WP2 (implementer-xhigh), then WP3 (implementer-xhigh, local Rust). |
| 2. Service | 4 to 10 | T014 to T018, T021, T022, T025 to T028, T031, T032, T035, T036, T039, T040 | US1 to US6 | WP4, WP5, WP6 (implementer-xhigh, one at a time). |
| 3. Frontend | 4 to 9 | T019, T020, T023, T024, T029, T030, T033, T034, T037, T038, T041, T042 | US1 to US6 | WP7 (frontend-implementer), beside batch 2 in its own worktree. |
| 4. WSL and qualification | 10, 11 | T043 to T050 | US7, cross-cutting | WP8 (implementer-xhigh, WSL alone), WP9 (implementer, local package; scout for T050). |
| 5. Docs, review | 12, 13 | T051 to T055 | Cross-cutting | WP10 (implementer), WP11 (reviewer, scout, orchestrator). |

---

## Phase 1: Setup — probes (WP0) — batch 0

**Agent**: scout runs T001 and T002 in local scratch folders. implementer runs T003. The orchestrator runs `/speckit-analyze` at the end of T003.

**Purpose**: Prove the Git facts of research.md R15 before any design depends on them.

- [x] T001 Write and run probe scripts for P1 to P11 (research.md R15) in a new local scratch folder, with Git for Windows 2.56.0.windows.2. Each probe uses a disposable repository, an owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`, and a hard timeout. P6 uses a test sequence editor that changes HEAD before it writes. P8 and P11 capture Git's own todo and editor files with test editors that copy the file and exit 1 or 0. Record the Git version, the date, and each exact result. Control: P2 with a sequence editor that writes a changed todo (one `drop` line) and exits 0 must change HEAD, so the probe can show a difference. No repo code. Requirements: FR-030 to FR-034, FR-040, FR-043, FR-060. Agent: scout. Depends on nothing.
- [ ] T002 Run the T001 scripts in WSL `Ubuntu-26.04` with its Git 2.55. Add O-1: the plan folder survives `wsl --shutdown`. Record the same facts. Requirements: FR-050, FR-060. Agent: scout. Local: WSL. Depends on T001.
- [ ] T003 Record T001 and T002 in research.md R15 as "Probe results (T001, T002)". A result that differs from research.md is a finding: change research.md, plan.md, data-model.md, and contracts/operations.md first, then run `/speckit-analyze`. Requirements: FR-060. Agent: implementer. Depends on T002.

---

## Phase 2: Mockup (WP1) — batch 0

**Agent**: frontend-implementer, through the arbareto-ux skill flow. No repo files.

**Purpose**: The user approves the layout before any UI code exists.

- [ ] T004 Build the static HTML mockup through the arbareto-ux skill, with sample data marked as sample. Build boards M1 to M7 of plan.md "Mockup boards". Use the plan.md "Texts" exactly. Pick the icons from the free hugeicons set that the app uses. No code, so no control mutation. Requirements: FR-001, FR-010 to FR-024, FR-040 to FR-043, FR-047, FR-063, FR-064. Agent: frontend-implementer. Depends on T003.
- [ ] T005 The orchestrator shows the mockup to the user in the batched parity review. Record the approval, the artifact link, and the board names in the plan.md "Mockup" line. Put every changed text into plan.md "Texts" first, then run `/speckit-analyze`. The user's approval is the gate. Requirements: FR-063, FR-064. Agent: orchestrator. Depends on T004.

**Checkpoint**: no UI task starts before T005 ends.

---

## Phase 3: Foundational — contracts, model, program, shell (WP2, WP3) — batch 1

**Agent**: implementer-xhigh. T012 and T013 need the local Rust toolchain.

**Purpose**: The typed contracts, the pure editor model, the rebase editor program, and the shell policy exist before any story code.

- [ ] T006 [P] Write failing schema tests in `tests/contracts/rebase-contracts.test.ts`: `readRebaseRange` request and result, the `interactive-rebase` review payload, every data-model §6 reason, `range-changed`, `rebase-plan-missing`, `unstaged-changes`, the `readWorkspace` `rebase` object, the run results, and the D1 bounds. Control: remove `fixup-c` from the action enum. Requirements: FR-001, FR-011, FR-062. Agent: implementer-xhigh. Depends on T003.
- [ ] T007 Add the contracts of plan.md D1 in `src/contracts/envelope.ts`, `channel.ts`, `errors.ts`, `operations.ts`, and `limits.ts`. Regenerate `src/contracts/schemas` with `bun run export:schemas`. Requirements: FR-001, FR-011, FR-062. Agent: implementer-xhigh. Depends on T006.
- [ ] T008 [P] Write failing tests for the pure editor model in `tests/contracts/rebase-todo-model.test.ts`: groups with Drop rows inside, group ends, the first-fold rule, message keys, the white-space rule, "Nothing to change", the summary counts, the linear todo text, the Rebase merges rules, and the research.md R7 combined message for each P11 case. Control: let a Drop row end a group. Requirements: FR-013 to FR-016, FR-019, FR-022, FR-034. Agent: implementer-xhigh. Depends on T003.
- [ ] T009 Write the model in `src/contracts/rebase-todo.ts` (plan.md D3). The renderer and the service both use it. Requirements: FR-013 to FR-016, FR-019, FR-022, FR-034. Agent: implementer-xhigh. Depends on T007, T008.
- [ ] T010 [P] Write failing tests for the program in `tests/contracts/rebase-editor-program.test.ts`. Run `editor.sh` with the `sh` of the selected Git for Windows against test-made plan and rebase folders. Cover every exit code of data-model §5, the marker, the `todo` and `message` modes, `fixup -C` lines in `done`, a missing marker, another plan's marker, the Rebase merges transform and its count check, and a plan path with a space, a quote, and non-ASCII characters. Check message bytes with CR, backslashes, leading spaces, and no final LF. Control: remove the `expect` comparison. Requirements: FR-031 to FR-034, FR-036. Agent: implementer-xhigh. Depends on T003.
- [ ] T011 Write the program text in `src/contracts/rebase-editor.json` (plan.md D6), POSIX `sh` built-ins only. Requirements: FR-031 to FR-034, FR-036. Agent: implementer-xhigh. Depends on T010.
- [ ] T012 Write failing Rust tests: the `rebase` policy values, the plan path rule of plan.md D13 (absolute, under the plan root, UUID name, folder, no link), the removal of `ARBARETO_REBASE_PLAN` from every other policy, the wrapper mode `rebase` with its `plan` argument, and the `wslFiles` modes `rebasePlan` and `rebasePlanRemove`. Control: accept a plan path outside the plan root. Requirements: FR-031, FR-033, FR-035, FR-050. Agent: implementer-xhigh. Local: Rust. Depends on T007, T011.
- [ ] T013 Add the shell parts of plan.md D13 in `src/contracts/git-environment.json`, `src/contracts/wsl-process.json`, `src-tauri/src/git_env.rs`, `env_sanitize.rs`, `wsl.rs`, `ipc.rs`, `lib.rs`, `schema.rs`, and `dialogs.rs`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Requirements: FR-031, FR-033, FR-035, FR-050. Agent: implementer-xhigh. Local: Rust. Depends on T012.

**Checkpoint**: contracts, model, program, and shell are green. Story work starts.

---

## Phase 4: User Story 1 — reorder, squash, fixup, and drop (Priority: P1) MVP

**Goal**: The user opens the editor from the commit menu, arranges the commits, and Git rewrites the branch exactly as its own rebase does.

**Independent Test**: On a 6-commit fixture, move, squash, fixup, and drop rows. The result equals Git's own `git rebase -i` with the same todo (quickstart.md steps 1 to 6).

- [ ] T014 [P] [US1] Write failing tests in `tests/git/interactive-rebase-range.test.ts` for plan.md D2 steps 1 to 4, 6, and 7: the refusals `detached`, `unborn`, `at-head`, `not-ancestor`, `range-limit`, `unknown-operation`, and `OPERATION_IN_PROGRESS`; the commit list order, titles, invalid UTF-8, and cut messages; the merge count; the other-branch list; the clean fact with untracked files and submodule changes; the digest. Control: skip the `merge-base --is-ancestor` step. Requirements: FR-002, FR-010, FR-021, FR-023, FR-062. Agent: implementer-xhigh. Depends on T009.
- [ ] T015 [US1] Write `readRebaseRange` in `src/git-service/interactive-rebase.ts` with its handler in `session.ts` and the bridge entry. Requirements: FR-002, FR-010, FR-021, FR-023, FR-062. Agent: implementer-xhigh. Depends on T013, T014.
- [ ] T016 [P] [US1] Write failing oracle tests in `tests/git/interactive-rebase-run.test.ts` with the helper `tests/git/rebase-oracle.ts`: reorder, drop, all rows dropped, fixup, "Fixup, use message" (no editor runs without a Squash, research.md R7), a Drop inside a group, an empty commit, a hook fixture that logs, and fixture `core.editor` and `sequence.editor` values that would write a marker file. Cover the review refusals `rows-mismatch`, `fold-first`, `nothing-to-change`, and `dirty-tree`, the result `done` with old and new tip, and a refusing `pre-rebase` hook that gives `not-started` (plan.md D8 Start table). Check the configuration files byte for byte. Control: let the review accept a payload with one row missing. Requirements: FR-022, FR-024, FR-030, FR-031, FR-034, FR-035, FR-047, FR-060, FR-061, SC-001, SC-007, SC-008. Agent: implementer-xhigh. Depends on T015.
- [ ] T017 [P] [US1] Write failing tests in `tests/git/interactive-rebase-stale.test.ts`: a change after the editor opened gives `STALE_REVIEW` `range-changed`; a HEAD change at the test seam between the run's observe and Git's start gives the program `stale` result and no change; Cancel in the plan, Git, and conclude steps gives fresh reads equal to Git's own state; plans are removed after the end and at service start. Control: let the run skip its observe comparison. Requirements: FR-024, FR-032, FR-036, FR-037, FR-046, SC-003, SC-005. Agent: implementer-xhigh. Depends on T015.
- [ ] T018 [US1] Write the plan store (plan.md D5), the run (D7), the outcome table (D8), the `interactive-rebase` workbench action (D4), and the test seam in `src/git-service/interactive-rebase.ts`. Requirements: FR-022, FR-024, FR-030 to FR-032, FR-034 to FR-037, FR-046, FR-047, FR-060 to FR-062. Agent: implementer-xhigh. Depends on T016, T017.
- [ ] T019 [P] [US1] Write failing DOM tests in `tests/contracts/rebase-editor.test.tsx`: the menu item and its reasons; rows with action label and icon; Up, Down, Home, End; Alt+Up and Alt+Down keep the focus; P, R, E, S, F, C, and D; the drag handle and Escape; live-region texts; the validation marks; the summary line; Start availability; Reset list and Close confirmations; the dirty-tree reason; the stale banner and Reload; the loading and refusal states; the result texts; the 004 Rebase panel reason (FR-003). Control: let Alt+Down move the row without the focus. Requirements: FR-001 to FR-003, FR-010 to FR-012, FR-015 to FR-017, FR-021 to FR-024, FR-047, FR-063, FR-064, SC-009. Agent: frontend-implementer. Depends on T005, T009.
- [ ] T020 [US1] Write `src/frontend/rebase/RebaseEditor.tsx`, `TodoList.tsx`, and `texts.ts`, the menu item in `src/frontend/history/CommitActions.tsx` and `commit-texts.ts`, the reason in `src/frontend/integrate/texts.ts`, the `src/frontend/bridge.ts` entries, and the trust prompt in `src/frontend/trust/ask.ts`. Load the `vercel-react-best-practices` and `web-design-guidelines` skills. Requirements: FR-001 to FR-003, FR-010 to FR-012, FR-015 to FR-017, FR-021 to FR-024, FR-047, FR-063, FR-064. Agent: frontend-implementer. Depends on T015, T019.

**Checkpoint**: US1 works alone on Windows for reorder, Fixup, "Fixup, use message", and Drop. A Squash group needs its group message, so the US1 squash scenarios pass after Phase 5 (T021 to T024).

---

## Phase 5: User Story 2 — reword, and the US1 group messages (Priority: P1)

**Goal**: Reword and group messages reach Git through the app editor, byte for byte. This completes the US1 Squash scenarios.

**Independent Test**: Reword one commit and squash two others. The messages equal the typed texts after Git's cleanup, and the commits equal Git's own result.

- [ ] T021 [P] [US2] Write failing tests in `tests/git/interactive-rebase-messages.test.ts`: a Reword message; the SC-001 Squash fixtures with their group messages; the review refusals `message-keys`, `message-empty`, and `message-cut`; a Reword head inside a group with a Squash; a Reword head with only Fixup rows; messages with CR, backslashes, leading spaces, comment lines, and no final LF; the P11 prefill oracle against Git's editor file after `git stripspace --strip-comments`; `commit-msg` and `prepare-commit-msg` hooks see the message. Control: key the message by the first line of `done` instead of the last. Requirements: FR-013 to FR-015, FR-033, FR-035, SC-001. Agent: implementer-xhigh. Depends on T018.
- [ ] T022 [US2] Write the message plan files and the review rules `message-keys`, `message-empty`, and `message-cut` in `src/git-service/interactive-rebase.ts`. Requirements: FR-013 to FR-015, FR-033. Agent: implementer-xhigh. Depends on T021.
- [ ] T023 [P] [US2] Write failing DOM tests in `tests/contracts/rebase-editor-messages.test.tsx`: the Reword field, the group field, the prefill, Enter into the field, Escape back to the row, the empty-message mark, the cut-message text, and the "Git uses the message of" text. Control: let Enter keep the focus on the row. Requirements: FR-012 to FR-015, FR-063. Agent: frontend-implementer. Depends on T005, T020.
- [ ] T024 [US2] Write the message fields in `src/frontend/rebase/`. Requirements: FR-012 to FR-015, FR-063, FR-064. Agent: frontend-implementer. Depends on T022, T023.

---

## Phase 6: User Story 3 — edit stops and other stops (Priority: P2)

**Goal**: The app classifies every stop from Git state only, and Continue, Skip, and Abort work with the plan.

**Independent Test**: Set Edit on one row. At the stop, stage a change and continue. The commit holds the change and its old message (quickstart.md step 7).

- [ ] T025 [P] [US3] Write failing tests in `tests/git/interactive-rebase-stops.test.ts`: the plan.md D8 kind table for a conflict at a pick, a reword, and a squash; an Edit stop; Stopped stops for an empty commit, a failing `commit-msg` hook at a reword, and an untracked file in the way; the step facts and unreadable step files; the stopped commit; a German Git locale run of the same fixtures; app restart during a stop; a missing plan gives `rebase-plan-missing` while Abort works; a foreign rebase keeps the 003 `integrate` policy; a foreign rebase with `exec` lines keeps the 003 refusal; Abort returns branch, index, and working files. Control: drop the `amend` condition of the Edit kind. Requirements: FR-040 to FR-042, FR-044 to FR-046, FR-048, FR-060, SC-004, SC-005. Agent: implementer-xhigh. Depends on T018.
- [ ] T026 [P] [US3] Write failing tests in `tests/git/interactive-rebase-continue.test.ts`: Continue refuses `unstaged-changes` during every rebase; Continue after a conflict at a reword still delivers the prepared message; Skip with the plan; at an Edit stop, file, hunk, and line staging work and Commit and Amend refuse `OPERATION_IN_PROGRESS`; Continue with a staged change amends the stopped commit and keeps its message; Continue at an Edit stop without a change, with only Pick rows after it, gives `unchanged`; a kind change between review and run gives a stale result. Control: remove the unstaged pre-check. Requirements: FR-043, FR-044, FR-046, SC-005. Agent: implementer-xhigh. Depends on T018.
- [ ] T027 [US3] Write `src/git-service/rebase-state.ts` (plan.md D8 kind facts and the marker read), the `rebase` object in `status.ts`, and the plan.md D9 changes in `sync-review.ts`. Requirements: FR-040 to FR-042, FR-044 to FR-046, FR-048, FR-060. Agent: implementer-xhigh. Depends on T025, T026. Status 2026-12-11: `rebase-state.ts` and the D9 `sync-review.ts` changes are written; the `status.ts` `rebase` object is open.
- [ ] T028 [US3] Write the plan.md D10 staging exception in `src/git-service/file-publish.ts` and `hunk-publish.ts`. Keep `commit.ts` refusing. Requirements: FR-043. Agent: implementer-xhigh. Depends on T027. Status 2026-12-11: open.
- [ ] T029 [P] [US3] Write failing DOM tests in `tests/contracts/rebase-band.test.tsx`: the band texts for Edit, Stopped with and without a commit, the step text, the Conflict row with the step text, the output tail as plain text, the Continue reasons, and the Commit view at an Edit stop. Control: show the Edit text for a Stopped stop. Requirements: FR-040 to FR-044, FR-063, FR-064. Agent: frontend-implementer. Depends on T005, T020.
- [ ] T030 [US3] Write the band texts in `src/frontend/sync/ConflictActions.tsx` and the Edit-stop reasons in `src/frontend/commit/CommitTray.tsx`. Requirements: FR-040 to FR-044, FR-063, FR-064. Agent: frontend-implementer. Depends on T027, T029.

---

## Phase 7: User Story 4 — autosquash (Priority: P2)

**Goal**: The editor starts with Git's exact autosquash order when the configuration asks for it.

**Independent Test**: With `rebase.autoSquash=true`, the editor order equals Git's own `git rebase -i --autosquash` todo.

- [ ] T031 [P] [US4] Write failing tests in `tests/git/autosquash-oracle.test.ts`: at least 12 P8 cases against Git's own todo; the `rebase.autoSquash` value, scope, and file; `invalid-config` for an invalid value. Control: check the title prefix before the exact title. Requirements: FR-018, SC-002. Agent: implementer-xhigh. Depends on T015.
- [ ] T032 [US4] Write `src/git-service/autosquash.ts` (research.md R6) and add plan.md D2 steps 8 and 9 to `readRebaseRange`. Requirements: FR-018. Agent: implementer-xhigh. Depends on T031.
- [ ] T033 [P] [US4] Write failing DOM tests in `tests/contracts/rebase-editor-autosquash.test.tsx`: the start state from the configuration, the source text, the switch, and its confirmation on an edited list. Control: let the switch rebuild an edited list without the confirmation. Requirements: FR-017, FR-018. Agent: frontend-implementer. Depends on T005, T020.
- [ ] T034 [US4] Write the Autosquash switch in `src/frontend/rebase/`. Requirements: FR-017, FR-018, FR-064. Agent: frontend-implementer. Depends on T032, T033.

---

## Phase 8: User Story 6 — published commits (Priority: P2)

**Goal**: The app never rewrites published commits without the explicit check box.

**Independent Test**: With a pushed range, Start stays unavailable until the user checks "Rewrite published commits".

- [ ] T035 [P] [US6] Write failing tests in `tests/git/interactive-rebase-published.test.ts`: published sets of none, some, and all range commits; the force note for the 003 push destination; the review refusal `published-unconfirmed` runs no Git process; a published-set change after the editor opened gives `range-changed`. Control: treat `confirmPublished` as optional. Requirements: FR-020, FR-024, SC-006. Agent: implementer-xhigh. Depends on T018.
- [ ] T036 [US6] Add plan.md D2 step 5 to `readRebaseRange` and the published rule to the review. Requirements: FR-020, FR-024. Agent: implementer-xhigh. Depends on T035.
- [ ] T037 [P] [US6] Write failing DOM tests in `tests/contracts/rebase-editor-published.test.tsx`: the published note, the unchecked check box, the force note, and Start availability. Control: enable Start with the box unchecked. Requirements: FR-020, FR-022. Agent: frontend-implementer. Depends on T005, T020.
- [ ] T038 [US6] Write the published note and check box in `src/frontend/rebase/`. Requirements: FR-020, FR-064. Agent: frontend-implementer. Depends on T036, T037.

---

## Phase 9: User Story 5 — merges (Priority: P3)

**Goal**: A range with merges is refused, or kept with Rebase merges and limited actions.

**Independent Test**: With a merge in the range, Start stays unavailable. With Rebase merges, a reword and a drop give Git's own result.

- [ ] T039 [P] [US5] Write failing tests in `tests/git/interactive-rebase-merges.test.ts`: `merges-present`; `merges-rules` for a moved row, a changed merge row, and a fold action; a reword and a drop with Rebase merges equal Git's own edit of the same todo lines (P7); `rebase.rebaseMerges=true` in the fixture configuration with Rebase merges off. Control: let the review accept a moved row with Rebase merges. Requirements: FR-019, FR-030, FR-034, SC-001. Agent: implementer-xhigh. Depends on T018.
- [ ] T040 [US5] Write the `commands/<ID>` plan files, the `--rebase-merges` argument, and the merges review rules. Requirements: FR-019, FR-030, FR-034. Agent: implementer-xhigh. Depends on T039.
- [ ] T041 [P] [US5] Write failing DOM tests in `tests/contracts/rebase-editor-merges.test.tsx`: the merges note, the Rebase merges check box, fixed merge rows, the four actions, no moves by key or drag, and Autosquash off. Control: allow Alt+Down with Rebase merges. Requirements: FR-019. Agent: frontend-implementer. Depends on T005, T020.
- [ ] T042 [US5] Write the Rebase merges mode in `src/frontend/rebase/`. Requirements: FR-019, FR-064. Agent: frontend-implementer. Depends on T040, T041.

---

## Phase 10: User Story 7 — WSL (Priority: P3)

**Goal**: The same stories work for a WSL repository with the distro's Git.

**Independent Test**: Run quickstart.md steps 1 to 8 on a WSL fixture.

- [ ] T043 [US7] Write failing tests in `tests/wsl/interactive-rebase-wsl.test.ts`: the SC-001 oracle subset (reorder, squash, reword, drop), an Edit stop, a conflict, the stale seam, Cancel, the plan folder inside the distro with mode 0700, and a plan removal. Control: write the plan on the Windows side. Requirements: FR-050, SC-011. Agent: implementer-xhigh. Local: WSL. Depends on T027, T040.
- [ ] T044 [US7] Write the WSL route of plan.md D11 in `src/git-service/interactive-rebase.ts` and `git-runner.ts`. Run the T043 tests alone on the host. Requirements: FR-050, SC-011. Agent: implementer-xhigh. Local: WSL. Depends on T043.

---

## Phase 11: Packaged qualification (WP9)

**Agent**: implementer for T045 to T049, scout for T050. Each run is alone, in the foreground, on an app copy.

- [ ] T045 Write and run `tests/windows/interactive-rebase-packaged.test.ts`: the menu item, the editor keys and announcements, drag, Start with the trust prompt and the published check box, the band at each stop kind, the Commit view at an Edit stop, Cancel, and the close prompt of a started action. Control: remove the live region. Requirements: FR-001, FR-012, FR-020, FR-035, FR-037, FR-040 to FR-043, FR-063, SC-009. Agent: implementer. Local: package. Depends on T024, T028, T030, T034, T038, T042.
- [ ] T046 Record the constitution VI CDP evidence for the non-editable list focus (plan.md "Constitution Check"). Requirements: FR-012, FR-063. Agent: implementer. Local: package. Depends on T045.
- [ ] T047 Record the full IME evidence for the Reword and group message fields. Requirements: FR-013, FR-014, FR-063. Agent: implementer. Local: package. Depends on T045.
- [ ] T048 The orchestrator asks the user to confirm budgets B1 to B4 (plan.md "Budgets"). Record the answer in plan.md. No measurement runs before it. Requirements: SC-010. Agent: orchestrator. Depends on T045.
- [ ] T049 Write and run `tests/windows/interactive-rebase-perf.test.ts` for B1 to B4. Record cold and warm timings, input latency, UI stalls, CPU, and complete process-tree memory (constitution VII). Control: add a 500 ms wait to the editor open, which must fail B1. Requirements: SC-010. Agent: implementer. Local: package. Depends on T048.
- [ ] T050 Run the quickstart.md walk-through on the packaged build. Record the build, the OS, the Git versions, and each result in research.md. Requirements: SC-001, SC-009. Agent: scout. Local: package. Depends on T044, T049.

---

## Phase 12: Docs (WP10)

- [ ] T051 Amend the earlier specs of plan.md D14 with a dated note each: the 001 FR-016 and 003 FR-043 lines, 003 plan D7, 004 FR-025, and 010 FR-011. Then run `/speckit-analyze` on this feature. Requirements: FR-003, FR-043, FR-044. Agent: implementer. Depends on T050.
- [ ] T052 Add one README "Features" line for interactive rebase. Requirements: FR-064. Agent: implementer. Depends on T050.

---

## Phase 13: Review and converge (WP11)

- [ ] T053 Review the batch with the `reviewer` agent: `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines` for the UI diff. Give Start, Continue, Skip, Abort, and the rebase editor program an explicit safety review (constitution "Delivery Gates"). Fix every finding before T054. Requirements: FR-060, FR-063. Agent: reviewer. Depends on T051, T052.
- [ ] T054 Run `bun run typecheck`, `bun run export:schemas --check`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, and `bun run test:all` alone, in the foreground. Requirements: SC-001 to SC-011. Agent: scout. Local: Rust, WSL. Depends on T053.
- [ ] T055 Run `/speckit-converge`. Requirements: all. Agent: orchestrator. Depends on T054.

---

## Phase 14: Open integration tasks (shell wiring, 2026-12-11)

The service side runs against the test double. These shell parts wait for the one integration step. Each needs the local Rust toolchain.

- [ ] T056 Add the policy `rebase` to `ENVIRONMENT_POLICIES` in `src/contracts/channel.ts` and to `src/contracts/git-environment.json` with `planVariable` (plan.md D13). Replace the TypeScript-only `GitCall.rebasePlan` field with the contract field `planId` on the run frame. In the shell, sanitize the environment, check that the plan folder is a real folder (no link), write `editor.sh` into it, and refuse a plan for a WSL route. The double does all three today. Remove the `rebasePlan` refusal in `src/git-service/native-runner.ts` and the double's own `REBASE_POLICY` in `tests/git/bun-runner.ts`. Requirements: FR-031, FR-033, FR-035. Agent: implementer-xhigh. Local: Rust. Depends on T013.
- [ ] T057 Add the `read_rebase_range` command to `src-tauri/build.rs`, the allow-list entry to `ipc.rs` and `lib.rs`, and `read-rebase-range-result` to the `src-tauri/src/schema.rs` test lists. The two `tests/contracts/bridge.test.ts` build.rs cases stay red until then. Requirements: FR-002. Agent: implementer-xhigh. Local: Rust. Depends on T056.
- [ ] T058 Add the started action `interactive-rebase` to the close prompt in `src-tauri/src/close.rs` (today it falls to the default arm). Requirements: FR-030. Agent: implementer-xhigh. Local: Rust. Depends on T056.
- [ ] T059 Give the sync result of an own rebase the plan.md D8 Continue and Skip outcomes (`done`, `unchanged`, `stopped` with the plan old tip). Today the 003 result shape stays. Requirements: FR-044, FR-046. Agent: implementer-xhigh. Depends on T027.

---

## Dependencies and execution order

- Phase 1 → Phase 2 → Phase 3 → stories. T005 gates every UI task.
- US1 (T014 to T020) first. US2, US3, US6, and US5 depend on T018. US4 depends on T015. US7 depends on T027 and T040.
- The service tasks run one implementer at a time. The frontend tasks run beside them in their own worktree.
- Packaged, perf, and WSL runs run alone on the host.

## Implementation strategy

1. MVP: Phases 1 to 4 (US1). Validate with quickstart.md steps 1 to 6.
2. Add US2, then US3, US4, US6, US5, and US7, each with its own independent test.
3. Qualify, document, review, converge.
