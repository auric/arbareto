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
- **Probe and mockup gate**: Every task from T006 on depends on T003. Every UI task (T019, T020, T023, T024, T029, T030, T033, T034, T037, T038, T041, T042) also depends on the T005 mockup approval. The user gave it on 2026-12-11, so T005 blocks no UI task. T005 stays open only for its records and `/speckit-analyze`.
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
| 6. Shell wiring | 14 | T056 to T059 | Cross-cutting | WP12 (implementer-xhigh, Local: Rust). |
| 7. 0.1.9 follow-ups (post-release review 2026-12-20) | 15 | T060 to T063 | US3, cross-cutting | reviewer (T060), implementer-xhigh and frontend-implementer (T061 to T063). |

---

Moved to 0.1.9 (user decision 2026-12-15): T002, T003, T004, T005, T006, T007, T008, T009, T010, T011, T012, T013, T014, T015, T016, T017, T018, T019, T020, T021, T022, T023, T024, T025, T026, T027, T029, T030, T031, T032, T033, T034, T035, T036, T037, T038, T039, T040, T041, T042, T043, T044, T045, T046, T047, T048, T049, T050, T051, T052, T053, T054, T055, T056, T058.

Also 0.1.9 (added 2026-12-20, follow-up review F): T060 to T063 (Phase 15). T061 is a first item.

- The whole feature moves. These tasks stay open. 0.1.8 does not ship interactive rebase.
- The native runner refuses `rebasePlan` (T056 with T012, T013). No editor exists (T015, T020). The Integrate panel keeps its "Interactive" option with the reason "Not in this version".
- Note (2026-12-20): the 0.1.8 tree holds T001 (probes), T028 (D10 staging at an Edit stop, service only), T057 (`read_rebase_range` in the shell), and T059 (own Continue and Skip outcomes). The 0.1.8 service allows staging at an Edit stop (T028). The 0.1.8 renderer blocks staging in every rebasing state (`src/frontend/changes/HunkControls.tsx:54-57`), so users cannot reach it until 0.1.9. Also in the 0.1.8 tree: 06f91ca7 (contracts, the run-plan service, `readRebaseRange`, the autosquash port) and the T027 part of 73592107 (`rebase-state.ts`, the `sync-review.ts` D9 plan-marker read). Users cannot start the run-plan service in 0.1.8. One 06f91ca7 part is reachable: the FR-044 Continue pre-check runs for every rebase (follow-up review F 2026-12-20, must-fix T061).

---

## Phase 1: Setup — probes (WP0) — batch 0

**Agent**: scout runs T001 and T002 in local scratch folders. implementer runs T003. The orchestrator runs `/speckit-analyze` at the end of T003.

**Purpose**: Prove the Git facts of research.md R15 before any design depends on them.

- [x] T001 Write and run probe scripts for P1 to P11 (research.md R15) in a new local scratch folder, with Git for Windows 2.56.0.windows.2. Each probe uses a disposable repository, an owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`, and a hard timeout. P6 uses a test sequence editor that changes HEAD before it writes. P8 and P11 capture Git's own todo and editor files with test editors that copy the file and exit 1 or 0. Record the Git version, the date, and each exact result. Control: P2 with a sequence editor that writes a changed todo (one `drop` line) and exits 0 must change HEAD, so the probe can show a difference. No repo code. Requirements: FR-030 to FR-034, FR-040, FR-043, FR-060. Agent: scout. Depends on nothing.
- [ ] T002 Run the T001 scripts in WSL `Ubuntu-26.04` with its Git 2.55. Add O-1: the plan folder survives `wsl --shutdown`. Record the same facts. Requirements: FR-050, FR-060. Agent: scout. Local: WSL. Depends on T001. Open 2026-12-11: needs the WSL `Ubuntu-26.04` run of the T001 scripts and O-1 (Local: WSL). Note (2026-12-20): P1 to P11 ran on WSL `Ubuntu-26.04` with Git 2.55 on 2026-12-10 (research.md R15 "Probe results (T001, T002)", plan.md "Open items and assumptions"). Open: O-1 (`wsl --shutdown`) only.
- [ ] T003 Record T001 and T002 in research.md R15 as "Probe results (T001, T002)". A result that differs from research.md is a finding: change research.md, plan.md, data-model.md, and contracts/operations.md first, then run `/speckit-analyze`. Requirements: FR-060. Agent: implementer. Depends on T002. Open 2026-12-11: the T002 WSL facts are not recorded in research.md R15. Note (2026-12-20): research.md R15 "Probe results (T001, T002)" records the P1 to P11 WSL facts. Open: the O-1 result only.

---

## Phase 2: Mockup (WP1) — batch 0

**Agent**: frontend-implementer, through the arbareto-ux skill flow. No repo files.

**Purpose**: The user approves the layout before any UI code exists.

- [ ] T004 Build the static HTML mockup through the arbareto-ux skill, with sample data marked as sample. Build boards M1 to M7 of plan.md "Mockup boards". Use the plan.md "Texts" exactly. Pick the icons from the free hugeicons set that the app uses. No code, so no control mutation. Requirements: FR-001, FR-010 to FR-024, FR-040 to FR-043, FR-047, FR-063, FR-064. Agent: frontend-implementer. Depends on T003. Status (2026-12-21): the mockup is done. Boards M1 to M7 exist in local scratch, and the user approved them on 2026-12-11. Open: T003 (the O-1 result).
- [ ] T005 The orchestrator shows the mockup to the user in the batched parity review. Record the approval, the artifact link, and the board names in the plan.md "Mockup" line. Put every changed text into plan.md "Texts" first, then run `/speckit-analyze`. The user's approval is the gate. Requirements: FR-063, FR-064. Agent: orchestrator. Depends on T004. Status (2026-12-21): the user approved boards M1 to M7 on 2026-12-11, with 15 texts and 7 answers. plan.md records the approval, the board names, the texts, and the answers. Open: the artifact link (the mockup is a local scratch file), the `/speckit-analyze` run, and T004.

**Checkpoint**: the user approved the mockup on 2026-12-11. The UI gate is open.

---

## Phase 3: Foundational — contracts, model, program, shell (WP2, WP3) — batch 1

**Agent**: implementer-xhigh. T012 and T013 need the local Rust toolchain.

**Purpose**: The typed contracts, the pure editor model, the rebase editor program, and the shell policy exist before any story code.

- [ ] T006 [P] Write failing schema tests in `tests/contracts/rebase-contracts.test.ts`: `readRebaseRange` request and result, the `interactive-rebase` review payload, every data-model §6 reason, `range-changed`, `rebase-plan-missing`, `unstaged-changes`, the `readWorkspace` `rebase` object, the run results, and the D1 bounds. Control: remove `fixup-c` from the action enum. Requirements: FR-001, FR-011, FR-062. Agent: implementer-xhigh. Depends on T003. Open 2026-12-11: all named cases pass in queue run r1 (1258 pass, 0 fail, ORIGIN in the feature worktree, `tests/contracts/rebase-contracts.test.ts:51` to `:200`). The named control (remove `fixup-c` from the action enum) did not run. Control c5 removes `range-changed` instead.
- [ ] T007 Add the contracts of plan.md D1 in `src/contracts/envelope.ts`, `channel.ts`, `errors.ts`, `operations.ts`, and `limits.ts`. Regenerate `src/contracts/schemas` with `bun run export:schemas`. Requirements: FR-001, FR-011, FR-062. Agent: implementer-xhigh. Depends on T006. Open 2026-12-11: T006 is open.
- [ ] T008 [P] Write failing tests for the pure editor model in `tests/contracts/rebase-todo-model.test.ts`: groups with Drop rows inside, group ends, the first-fold rule, message keys, the white-space rule, "Nothing to change", the summary counts, the linear todo text, the Rebase merges rules, and the research.md R7 combined message for each P11 case. Control: let a Drop row end a group. Requirements: FR-013 to FR-016, FR-019, FR-022, FR-034. Agent: implementer-xhigh. Depends on T003. Open 2026-12-11: the cases pass in queue run r1 (`tests/contracts/rebase-todo-model.test.ts:35` to `:169`). The named control (let a Drop row end a group) did not run. Controls c3, c7, c8, and c13 mutate other rules.
- [ ] T009 Write the model in `src/contracts/rebase-todo.ts` (plan.md D3). The renderer and the service both use it. Requirements: FR-013 to FR-016, FR-019, FR-022, FR-034. Agent: implementer-xhigh. Depends on T007, T008. Open 2026-12-11: T008 is open.
- [ ] T010 [P] Write failing tests for the program in `tests/contracts/rebase-editor-program.test.ts`. Run `editor.sh` with the `sh` of the selected Git for Windows against test-made plan and rebase folders. Cover every exit code of data-model §5, the marker, the `todo` and `message` modes, `fixup -C` lines in `done`, a missing marker, another plan's marker, the Rebase merges transform and its count check, and a plan path with a space, a quote, and non-ASCII characters. Check message bytes with CR, backslashes, leading spaces, and no final LF. Control: remove the `expect` comparison. Requirements: FR-031 to FR-034, FR-036. Agent: implementer-xhigh. Depends on T003. Open 2026-12-11: the case "a plan path with a space, a quote, and non-ASCII characters" is missing in `tests/contracts/rebase-editor-program.test.ts`. Each plan path there is `plans/<UUID>` under the fixture root (line 69). The other cases pass in r1, and control c1 (no `expect` comparison) is red.
- [ ] T011 Write the program text in `src/contracts/rebase-editor.json` (plan.md D6), POSIX `sh` built-ins only. Requirements: FR-031 to FR-034, FR-036. Agent: implementer-xhigh. Depends on T010. Open 2026-12-11: T010 is open.
- [ ] T012 Write failing Rust tests: the `rebase` policy values, the plan path rule of plan.md D13 (absolute, under the plan root, UUID name, folder, no link), the removal of `ARBARETO_REBASE_PLAN` from every other policy, the wrapper mode `rebase` with its `plan` argument, and the `wslFiles` modes `rebasePlan` and `rebasePlanRemove`. Control: accept a plan path outside the plan root. Requirements: FR-031, FR-033, FR-035, FR-050. Agent: implementer-xhigh. Local: Rust. Depends on T007, T011. Open 2026-12-11: needs the Rust shell (Local: Rust).
- [ ] T013 Add the shell parts of plan.md D13 in `src/contracts/git-environment.json`, `src/contracts/wsl-process.json`, `src-tauri/src/git_env.rs`, `env_sanitize.rs`, `wsl.rs`, `ipc.rs`, `lib.rs`, `schema.rs`, and `dialogs.rs`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Requirements: FR-031, FR-033, FR-035, FR-050. Agent: implementer-xhigh. Local: Rust. Depends on T012. Open 2026-12-11: needs the Rust shell (Local: Rust).

**Checkpoint**: contracts, model, program, and shell are green. Story work starts.

---

## Phase 4: User Story 1 — reorder, squash, fixup, and drop (Priority: P1) MVP

**Goal**: The user opens the editor from the commit menu, arranges the commits, and Git rewrites the branch exactly as its own rebase does.

**Independent Test**: On a 6-commit fixture, move, squash, fixup, and drop rows. The result equals Git's own `git rebase -i` with the same todo (quickstart.md steps 1 to 6).

- [ ] T014 [P] [US1] Write failing tests in `tests/git/interactive-rebase-range.test.ts` for plan.md D2 steps 1 to 4, 6, and 7: the refusals `detached`, `unborn`, `at-head`, `not-ancestor`, `range-limit`, `unknown-operation`, and `OPERATION_IN_PROGRESS`; the commit list order, titles, invalid UTF-8, and cut messages; the merge count; the other-branch list; the clean fact with untracked files and submodule changes; the digest. Control: skip the `merge-base --is-ancestor` step. Requirements: FR-002, FR-010, FR-021, FR-023, FR-062. Agent: implementer-xhigh. Depends on T009. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-range.test.ts`: `unborn`, `unknown-operation`, a non-zero merge count, and the clean fact with untracked files and with submodule changes. The other cases pass in r2, and control c4 (no `not-ancestor` refusal) is red.
- [ ] T015 [US1] Write `readRebaseRange` in `src/git-service/interactive-rebase.ts` with its handler in `session.ts` and the bridge entry. Requirements: FR-002, FR-010, FR-021, FR-023, FR-062. Agent: implementer-xhigh. Depends on T013, T014. Open 2026-12-11: T014 is open. The bridge cases of `tests/contracts/bridge.test.ts` stay red in r3 until T057 (Rust).
- [ ] T016 [P] [US1] Write failing oracle tests in `tests/git/interactive-rebase-run.test.ts` with the helper `tests/git/rebase-oracle.ts`: reorder, drop, all rows dropped, fixup, "Fixup, use message" (no editor runs without a Squash, research.md R7), a Drop inside a group, an empty commit, a hook fixture that logs, and fixture `core.editor` and `sequence.editor` values that would write a marker file. Cover the review refusals `rows-mismatch`, `fold-first`, `nothing-to-change`, and `dirty-tree`, the result `done` with old and new tip, and a refusing `pre-rebase` hook that gives `not-started` (plan.md D8 Start table). Check the configuration files byte for byte. Control: let the review accept a payload with one row missing. Requirements: FR-022, FR-024, FR-030, FR-031, FR-034, FR-035, FR-047, FR-060, FR-061, SC-001, SC-007, SC-008. Agent: implementer-xhigh. Depends on T015. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-run.test.ts`: all rows dropped, a Drop inside a group, an empty commit, a logging hook fixture, and the byte check of the configuration files. The named control (accept a payload with one row missing) ran as c3 against `tests/contracts/rebase-todo-model.test.ts` only.
- [ ] T017 [P] [US1] Write failing tests in `tests/git/interactive-rebase-stale.test.ts`: a change after the editor opened gives `STALE_REVIEW` `range-changed`; a HEAD change at the test seam between the run's observe and Git's start gives the program `stale` result and no change; Cancel in the plan, Git, and conclude steps gives fresh reads equal to Git's own state; plans are removed after the end and at service start. Control: let the run skip its observe comparison. Requirements: FR-024, FR-032, FR-036, FR-037, FR-046, SC-003, SC-005. Agent: implementer-xhigh. Depends on T015. Open 2026-12-11: the Cancel cases (plan, Git, and conclude steps) are missing in `tests/git/interactive-rebase-stale.test.ts`. The other cases pass in r4, and control c16 is red.
- [ ] T018 [US1] Write the plan store (plan.md D5), the run (D7), the outcome table (D8), the `interactive-rebase` workbench action (D4), and the test seam in `src/git-service/interactive-rebase.ts`. Requirements: FR-022, FR-024, FR-030 to FR-032, FR-034 to FR-037, FR-046, FR-047, FR-060 to FR-062. Agent: implementer-xhigh. Depends on T016, T017. Open 2026-12-11: T016 and T017 are open.
- [ ] T019 [P] [US1] Write failing DOM tests in `tests/contracts/rebase-editor.test.tsx`: the menu item and its reasons; rows with action label and icon; Up, Down, Home, End; Alt+Up and Alt+Down keep the focus; P, R, E, S, F, C, and D; the drag handle and Escape; live-region texts; the validation marks; the summary line; Start availability; Reset list and Close confirmations; the dirty-tree reason; the stale banner and Reload; the loading and refusal states; the result texts; the 004 Rebase panel reason (FR-003). Control: let Alt+Down move the row without the focus. Requirements: FR-001 to FR-003, FR-010 to FR-012, FR-015 to FR-017, FR-021 to FR-024, FR-047, FR-063, FR-064, SC-009. Agent: frontend-implementer. Depends on T005, T009. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T020 [US1] Write `src/frontend/rebase/RebaseEditor.tsx`, `TodoList.tsx`, and `texts.ts`, the menu item in `src/frontend/history/CommitActions.tsx` and `commit-texts.ts`, the reason in `src/frontend/integrate/texts.ts`, the `src/frontend/bridge.ts` entries, and the trust prompt in `src/frontend/trust/ask.ts`. Load the `vercel-react-best-practices` and `web-design-guidelines` skills. Requirements: FR-001 to FR-003, FR-010 to FR-012, FR-015 to FR-017, FR-021 to FR-024, FR-047, FR-063, FR-064. Agent: frontend-implementer. Depends on T015, T019. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).

**Checkpoint**: US1 works alone on Windows for reorder, Fixup, "Fixup, use message", and Drop. A Squash group needs its group message, so the US1 squash scenarios pass after Phase 5 (T021 to T024).

---

## Phase 5: User Story 2 — reword, and the US1 group messages (Priority: P1)

**Goal**: Reword and group messages reach Git through the app editor, byte for byte. This completes the US1 Squash scenarios.

**Independent Test**: Reword one commit and squash two others. The messages equal the typed texts after Git's cleanup, and the commits equal Git's own result.

- [ ] T021 [P] [US2] Write failing tests in `tests/git/interactive-rebase-messages.test.ts`: a Reword message; the SC-001 Squash fixtures with their group messages; the review refusals `message-keys`, `message-empty`, and `message-cut`; a Reword head inside a group with a Squash; a Reword head with only Fixup rows; messages with CR, backslashes, leading spaces, comment lines, and no final LF; the P11 prefill oracle against Git's editor file after `git stripspace --strip-comments`; `commit-msg` and `prepare-commit-msg` hooks see the message. Control: key the message by the first line of `done` instead of the last. Requirements: FR-013 to FR-015, FR-033, FR-035, SC-001. Agent: implementer-xhigh. Depends on T018. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-messages.test.ts`: `message-cut`, a Reword head inside a group with a Squash, a Reword head with only Fixup rows, the P11 prefill oracle, and the `commit-msg` and `prepare-commit-msg` hooks. The named control (key the message by the first line of `done`) did not run.
- [ ] T022 [US2] Write the message plan files and the review rules `message-keys`, `message-empty`, and `message-cut` in `src/git-service/interactive-rebase.ts`. Requirements: FR-013 to FR-015, FR-033. Agent: implementer-xhigh. Depends on T021. Open 2026-12-11: T021 is open.
- [ ] T023 [P] [US2] Write failing DOM tests in `tests/contracts/rebase-editor-messages.test.tsx`: the Reword field, the group field, the prefill, Enter into the field, Escape back to the row, the empty-message mark, the cut-message text, and the "Git uses the message of" text. Control: let Enter keep the focus on the row. Requirements: FR-012 to FR-015, FR-063. Agent: frontend-implementer. Depends on T005, T020. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T024 [US2] Write the message fields in `src/frontend/rebase/`. Requirements: FR-012 to FR-015, FR-063, FR-064. Agent: frontend-implementer. Depends on T022, T023. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).

---

## Phase 6: User Story 3 — edit stops and other stops (Priority: P2)

**Goal**: The app classifies every stop from Git state only, and Continue, Skip, and Abort work with the plan.

**Independent Test**: Set Edit on one row. At the stop, stage a change and continue. The commit holds the change and its old message (quickstart.md step 7).

- [x] T025 [P] [US3] Write failing tests in `tests/git/interactive-rebase-stops.test.ts`: the plan.md D8 kind table for a conflict at a pick, a reword, and a squash; an Edit stop; Stopped stops for an empty commit, a failing `commit-msg` hook at a reword, and an untracked file in the way; the step facts and unreadable step files; the stopped commit; a German Git locale run of the same fixtures; app restart during a stop; a missing plan gives `rebase-plan-missing` while Abort works; a foreign rebase keeps the 003 `integrate` policy; a foreign rebase with `exec` lines keeps the 003 refusal; Abort returns branch, index, and working files. Control: drop the `amend` condition of the Edit kind. Requirements: FR-040 to FR-042, FR-044 to FR-046, FR-048, FR-060, SC-004, SC-005. Agent: implementer-xhigh. Depends on T018. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-stops.test.ts`: a conflict at a reword and at a squash, the three Stopped stops, unreadable step files, the German locale run, app restart during a stop, both foreign-rebase cases, and the Abort byte check. The named control (drop the `amend` condition) did not run. Control c17 mutates the command check instead. Done 2026-12-22: commit 2c85526f and its follow-up. `tests/git/interactive-rebase-stops.test.ts` holds every case above. The German locale run covers the conflict, Edit, and Stopped stops. The output tail proves the German text. The control (drop the `amend` condition) turned red.
- [ ] T026 [P] [US3] Write failing tests in `tests/git/interactive-rebase-continue.test.ts`: Continue refuses `unstaged-changes` during every rebase; Continue after a conflict at a reword still delivers the prepared message; Skip with the plan; at an Edit stop, file, hunk, and line staging work and Commit and Amend refuse `OPERATION_IN_PROGRESS`; Continue with a staged change amends the stopped commit and keeps its message; Continue at an Edit stop without a change, with only Pick rows after it, gives `unchanged`; a kind change between review and run gives a stale result. Control: remove the unstaged pre-check. Requirements: FR-043, FR-044, FR-046, SC-005. Agent: implementer-xhigh. Depends on T018. Open 2026-12-11: `tests/git/interactive-rebase-continue.test.ts` does not exist. Only the `unstaged-changes` refusal at an Edit stop has a test (`tests/git/interactive-rebase-stops.test.ts:43`, control c18 red). Note (2026-12-20): T026 also owns the T059 gap: `RESULT_SCHEMAS` in `tests/git/service-harness.ts` has no `sync` entry. Note (2026-12-20, local scratch analyze-0118b/023-interactive-rebase.md, M2): `tests/git/interactive-rebase-continue.test.ts` now exists (T028, T059 cases). Open: the T026 cases not yet written, and the `RESULT_SCHEMAS` gap.
- [x] T027 [US3] Write `src/git-service/rebase-state.ts` (plan.md D8 kind facts and the marker read), the `rebase` object in `status.ts`, and the plan.md D9 changes in `sync-review.ts`. Requirements: FR-040 to FR-042, FR-044 to FR-046, FR-048, FR-060. Agent: implementer-xhigh. Depends on T025, T026. Status 2026-12-11: `rebase-state.ts` and the D9 `sync-review.ts` changes are written; the `status.ts` `rebase` object is open. Open 2026-12-11: T025 and T026 are open. Done 2026-12-22: commit 2c85526f and its follow-up. `readWorkspace` gives the `rebase` object. A read without the object keeps no stat tuple. An unchanged `REBASE_HEAD` file needs no Git process for the stopped commit (`files` ref format). T026 stays open for its own cases. Not proven: WSL and the `reftable` ref format.
- [x] T028 [US3] Write the plan.md D10 staging exception in `src/git-service/file-publish.ts` and `hunk-publish.ts`. Keep `commit.ts` refusing. Requirements: FR-043. Agent: implementer-xhigh. Depends on T027. Status 2026-12-11: open. Open 2026-12-11: T027 is open, and no test covers the D10 staging exception. Done 2026-12-13: commit 73592107 adds the D10 exception to `src/git-service/file-publish.ts` and `hunk-publish.ts`. Staging accepts the rebasing state only at an Edit stop, and the stop kind is part of the snapshot digest. `commit.ts` still refuses. The Edit-stop and break-stop cases of `tests/git/interactive-rebase-continue.test.ts` cover it. On 880548dc plus the uncommitted 73592107 change, before its `sync-contract.test.ts` list fix, `tests/git/interactive-rebase-continue.test.ts` and `tests/contracts/rebase-contracts.test.ts` pass (37 pass, 0 fail), the regression files pass (233 pass, 0 fail), and controls c1 to c12 turned red (local scratch). After the list fix, `sync-contract.test.ts` passes (58 pass, 0 fail) and `rebase-contracts.test.ts` passes (19 pass, 0 fail) (local scratch). `test:contracts` passes on 7acd9d01 (7,845 pass, 0 fail, 37 skip, local scratch). `ORIGIN` names the checkout under test. The `rebase-state.ts` stop kind that T028 needs is in 73592107. T027 stays open for the `readWorkspace` `rebase` object. Depends on (note 2026-12-20): T028 needs only the stop kind of 73592107, not all of T027.
- [ ] T029 [P] [US3] Write failing DOM tests in `tests/contracts/rebase-band.test.tsx`: the band texts for Edit, Stopped with and without a commit, the step text, the Conflict row with the step text, the output tail as plain text, the Continue reasons, and the Commit view at an Edit stop. Control: show the Edit text for a Stopped stop. Requirements: FR-040 to FR-044, FR-063, FR-064. Agent: frontend-implementer. Depends on T005, T020. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T030 [US3] Write the band texts in `src/frontend/sync/ConflictActions.tsx` and the Edit-stop reasons in `src/frontend/commit/CommitTray.tsx`. Requirements: FR-040 to FR-044, FR-063, FR-064. Agent: frontend-implementer. Depends on T027, T029. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005). Note 2026-12-11: the sync result of an own Continue or Skip holds no `integration` (plan.md D8). `OperationStatus.tsx` and `useSync` read `integration` only for Pull, so the plan.md D12 result texts do not show yet.

---

## Phase 7: User Story 4 — autosquash (Priority: P2)

**Goal**: The editor starts with Git's exact autosquash order when the configuration asks for it.

**Independent Test**: With `rebase.autoSquash=true`, the editor order equals Git's own `git rebase -i --autosquash` todo.

- [ ] T031 [P] [US4] Write failing tests in `tests/git/autosquash-oracle.test.ts`: at least 12 P8 cases against Git's own todo; the `rebase.autoSquash` value, scope, and file; `invalid-config` for an invalid value. Control: check the title prefix before the exact title. Requirements: FR-018, SC-002. Agent: implementer-xhigh. Depends on T015. Open 2026-12-11: the `rebase.autoSquash` `file` field has no assertion (`tests/git/interactive-rebase-range.test.ts:135` checks value and scope only). The 21 P8 cases pass in r2 (`tests/git/autosquash-oracle.test.ts:30` to `:125`), `invalid-config` passes (`tests/git/interactive-rebase-range.test.ts:217`), and control c2 is red.
- [ ] T032 [US4] Write `src/git-service/autosquash.ts` (research.md R6) and add plan.md D2 steps 8 and 9 to `readRebaseRange`. Requirements: FR-018. Agent: implementer-xhigh. Depends on T031. Open 2026-12-11: T031 is open.
- [ ] T033 [P] [US4] Write failing DOM tests in `tests/contracts/rebase-editor-autosquash.test.tsx`: the start state from the configuration, the source text, the switch, and its confirmation on an edited list. Control: let the switch rebuild an edited list without the confirmation. Requirements: FR-017, FR-018. Agent: frontend-implementer. Depends on T005, T020. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T034 [US4] Write the Autosquash switch in `src/frontend/rebase/`. Requirements: FR-017, FR-018, FR-064. Agent: frontend-implementer. Depends on T032, T033. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).

---

## Phase 8: User Story 6 — published commits (Priority: P2)

**Goal**: The app never rewrites published commits without the explicit check box.

**Independent Test**: With a pushed range, Start stays unavailable until the user checks "Rewrite published commits".

- [ ] T035 [P] [US6] Write failing tests in `tests/git/interactive-rebase-published.test.ts`: published sets of none, some, and all range commits; the force note for the 003 push destination; the review refusal `published-unconfirmed` runs no Git process; a published-set change after the editor opened gives `range-changed`. Control: treat `confirmPublished` as optional. Requirements: FR-020, FR-024, SC-006. Agent: implementer-xhigh. Depends on T018. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-published.test.ts`: published sets of none and of all commits, the force note, and a published-set change that gives `range-changed`. The other case passes in r4, and control c20 is red.
- [ ] T036 [US6] Add plan.md D2 step 5 to `readRebaseRange` and the published rule to the review. Requirements: FR-020, FR-024. Agent: implementer-xhigh. Depends on T035. Open 2026-12-11: T035 is open.
- [ ] T037 [P] [US6] Write failing DOM tests in `tests/contracts/rebase-editor-published.test.tsx`: the published note, the unchecked check box, the force note, and Start availability. Control: enable Start with the box unchecked. Requirements: FR-020, FR-022. Agent: frontend-implementer. Depends on T005, T020. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T038 [US6] Write the published note and check box in `src/frontend/rebase/`. Requirements: FR-020, FR-064. Agent: frontend-implementer. Depends on T036, T037. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).

---

## Phase 9: User Story 5 — merges (Priority: P3)

**Goal**: A range with merges is refused, or kept with Rebase merges and limited actions.

**Independent Test**: With a merge in the range, Start stays unavailable. With Rebase merges, a reword and a drop give Git's own result.

- [ ] T039 [P] [US5] Write failing tests in `tests/git/interactive-rebase-merges.test.ts`: `merges-present`; `merges-rules` for a moved row, a changed merge row, and a fold action; a reword and a drop with Rebase merges equal Git's own edit of the same todo lines (P7); `rebase.rebaseMerges=true` in the fixture configuration with Rebase merges off. Control: let the review accept a moved row with Rebase merges. Requirements: FR-019, FR-030, FR-034, SC-001. Agent: implementer-xhigh. Depends on T018. Open 2026-12-11: these cases are missing in `tests/git/interactive-rebase-merges.test.ts`: `merges-rules` for a changed merge row and for a fold action, and `rebase.rebaseMerges=true` with Rebase merges off. The other cases pass in r4, and control c21 is red.
- [ ] T040 [US5] Write the `commands/<ID>` plan files, the `--rebase-merges` argument, and the merges review rules. Requirements: FR-019, FR-030, FR-034. Agent: implementer-xhigh. Depends on T039. Open 2026-12-11: T039 is open.
- [ ] T041 [P] [US5] Write failing DOM tests in `tests/contracts/rebase-editor-merges.test.tsx`: the merges note, the Rebase merges check box, fixed merge rows, the four actions, no moves by key or drag, and Autosquash off. Control: allow Alt+Down with Rebase merges. Requirements: FR-019. Agent: frontend-implementer. Depends on T005, T020. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).
- [ ] T042 [US5] Write the Rebase merges mode in `src/frontend/rebase/`. Requirements: FR-019, FR-064. Agent: frontend-implementer. Depends on T040, T041. Open 2026-12-11: needs the renderer. The user approved the mockup on 2026-12-11 (T005).

---

## Phase 10: User Story 7 — WSL (Priority: P3)

**Goal**: The same stories work for a WSL repository with the distro's Git.

**Independent Test**: Run quickstart.md steps 1 to 8 on a WSL fixture.

- [ ] T043 [US7] Write failing tests in `tests/wsl/interactive-rebase-wsl.test.ts`: the SC-001 oracle subset (reorder, squash, reword, drop), an Edit stop, a conflict, the stale seam, Cancel, the plan folder inside the distro with mode 0700, and a plan removal. Control: write the plan on the Windows side. Requirements: FR-050, SC-011. Agent: implementer-xhigh. Local: WSL. Depends on T027, T040. Open 2026-12-11: needs WSL runs (Local: WSL).
- [ ] T044 [US7] Write the WSL route of plan.md D11 in `src/git-service/interactive-rebase.ts` and `git-runner.ts`. Run the T043 tests alone on the host. Requirements: FR-050, SC-011. Agent: implementer-xhigh. Local: WSL. Depends on T043. Open 2026-12-11: needs WSL runs (Local: WSL).

---

## Phase 11: Packaged qualification (WP9)

**Agent**: implementer for T045 to T049, scout for T050. Each run is alone, in the foreground, on an app copy.

- [ ] T045 Write and run `tests/windows/interactive-rebase-packaged.test.ts`: the menu item, the editor keys and announcements, drag, Start with the trust prompt and the published check box, the band at each stop kind, the Commit view at an Edit stop, Cancel, and the close prompt of a started action. Control: remove the live region. Requirements: FR-001, FR-012, FR-020, FR-035, FR-037, FR-040 to FR-043, FR-063, SC-009. Agent: implementer. Local: package. Depends on T024, T028, T030, T034, T038, T042. Open 2026-12-11: needs the packaged build (Local: package).
- [ ] T046 Record the constitution VI CDP evidence for the non-editable list focus (plan.md "Constitution Check"). Requirements: FR-012, FR-063. Agent: implementer. Local: package. Depends on T045. Open 2026-12-11: needs the packaged build (Local: package).
- [ ] T047 Record the full IME evidence for the Reword and group message fields. Requirements: FR-013, FR-014, FR-063. Agent: implementer. Local: package. Depends on T045. Open 2026-12-11: needs the packaged build (Local: package).
- [ ] T048 The orchestrator asks the user to confirm budgets B1 to B4 (plan.md "Budgets"). Record the answer in plan.md. No measurement runs before it. Requirements: SC-010. Agent: orchestrator. Depends on T045. Status (2026-12-21): the user approved B1 to B4 on 2026-12-11. plan.md records it. Open: T045.
- [ ] T049 Write and run `tests/windows/interactive-rebase-perf.test.ts` for B1 to B4. Record cold and warm timings, input latency, UI stalls, CPU, and complete process-tree memory (constitution VII). Control: add a 500 ms wait to the editor open, which must fail B1. Requirements: SC-010. Agent: implementer. Local: package. Depends on T048. Open 2026-12-11: needs the packaged build and T048.
- [ ] T050 Run the quickstart.md walk-through on the packaged build. Record the build, the OS, the Git versions, and each result in research.md. Requirements: SC-001, SC-009. Agent: scout. Local: package. Depends on T044, T049. Open 2026-12-11: needs the packaged build (Local: package).

---

## Phase 12: Docs (WP10)

- [ ] T051 Amend the earlier specs of plan.md D14 with a dated note each: the 001 FR-016 and 003 FR-043 lines, 003 plan D7, 004 FR-025, and 010 FR-011. Then run `/speckit-analyze` on this feature. Requirements: FR-003, FR-043, FR-044. Agent: implementer. Depends on T050. Open 2026-12-11: depends on T050. Note (2026-12-20): the 001 FR-016 note must also record that the 0.1.8 service allows staging at an Edit stop (T028), and that the 0.1.8 renderer blocks it.
- [ ] T052 Add one README "Features" line for interactive rebase. Requirements: FR-064. Agent: implementer. Depends on T050. Open 2026-12-11: depends on T050.

---

## Phase 13: Review and converge (WP11)

- [ ] T053 Review the batch with the `reviewer` agent: `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines` for the UI diff. Give Start, Continue, Skip, Abort, and the rebase editor program an explicit safety review (constitution "Delivery Gates"). Fix every finding before T054. Requirements: FR-060, FR-063. Agent: reviewer. Depends on T051, T052. Open 2026-12-11: needs the reviewer batch review. Note (2026-12-20): the scope includes the 0.1.8-shipped commits 06f91ca7, 73592107, and 7acd9d01. Follow-up review F read them (research.md "Post-release review (2026-12-20)"); T060 holds the parts it did not read.
- [ ] T054 Run `bun run typecheck`, `bun run export:schemas --check`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, and `bun run test:all` alone, in the foreground. Requirements: SC-001 to SC-011. Agent: scout. Local: Rust, WSL. Depends on T053. Open 2026-12-11: needs the Rust and WSL runs (Local: Rust, WSL).
- [ ] T055 Run `/speckit-converge`. Requirements: all. Agent: orchestrator. Depends on T054. Open 2026-12-11: depends on T054.

---

## Phase 14: Open integration tasks (shell wiring, 2026-12-11)

The service side runs against the test double. These shell parts wait for the one integration step. Each needs the local Rust toolchain.

- [ ] T056 Add the policy `rebase` to `ENVIRONMENT_POLICIES` in `src/contracts/channel.ts` and to `src/contracts/git-environment.json` with `planVariable` (plan.md D13). Replace the TypeScript-only `GitCall.rebasePlan` field with the contract field `planId` on the run frame. In the shell, sanitize the environment, check that the plan folder is a real folder (no link), write `editor.sh` into it, and refuse a plan for a WSL route. The double does all three today. Remove the `rebasePlan` refusal in `src/git-service/native-runner.ts` and the double's own `REBASE_POLICY` in `tests/git/bun-runner.ts`. Requirements: FR-031, FR-033, FR-035. Agent: implementer-xhigh. Local: Rust. Depends on T013. Open 2026-12-11: needs the Rust shell (Local: Rust).
- [x] T057 Add the `read_rebase_range` command to `src-tauri/build.rs`, the allow-list entry to `ipc.rs` and `lib.rs`, and `read-rebase-range-result` to the `src-tauri/src/schema.rs` test lists. The two `tests/contracts/bridge.test.ts` build.rs cases stay red until then. Requirements: FR-002. Agent: implementer-xhigh. Local: Rust. Depends on T056. Open 2026-12-11: needs the Rust shell (Local: Rust). The two `tests/contracts/bridge.test.ts` build.rs cases fail in r3 as known red. Done 2026-12-13: commit 7acd9d01 adds `read_rebase_range` to `src-tauri/build.rs`, `ipc.rs`, `lib.rs`, the capability file, and the `src-tauri/src/schema.rs` test lists. The shell run on 7acd9d01 records `tests/contracts/bridge.test.ts` at 17 pass, 0 fail, the cargo tests at 763 pass, 0 fail, and a red control (local scratch queue notes). `test:contracts` passes on 7acd9d01 (7,845 pass, 0 fail, 37 skip, local scratch). Note 2026-12-13: T057 lands before T056: readRebaseRange runs only read steps (policy read).
- [ ] T058 Add the started action `interactive-rebase` to the close prompt in `src-tauri/src/close.rs` (today it falls to the default arm). Requirements: FR-030. Agent: implementer-xhigh. Local: Rust. Depends on T056. Open 2026-12-11: needs the Rust shell (Local: Rust).
- [x] T059 Give the sync result of an own rebase the plan.md D8 Continue and Skip outcomes (`done` and `unchanged` with the plan old tip, `stopped` with the stop facts). Today the 003 result shape stays. First add failing tests for the three outcomes to `tests/git/interactive-rebase-continue.test.ts` (T026). Control: give an own rebase the 003 result shape. Requirements: FR-044, FR-046. Agent: implementer-xhigh. Depends on T026, T027. Depends on (note 2026-12-20): the T059 tick rests on its own test run; T026 and T027 stay open for their own parts, and T026 owns the `RESULT_SCHEMAS` gap. Open 2026-12-11: no test covers the Continue and Skip outcomes. `tests/git/interactive-rebase-continue.test.ts` does not exist. Note 2026-12-11: `RESULT_SCHEMAS` in `tests/git/service-harness.ts` has no `sync` entry, so the git tests do not check sync results against the schema. Done 2026-12-13: commit 73592107 gives an own Continue or Skip the outcome `done`, `unchanged`, or `stopped` (plan.md D8) in `src/git-service/sync-integrate.ts` and `sync-review.ts`, and adds `src/contracts/schemas/sync-result.schema.json`. The `T059` cases of `tests/git/interactive-rebase-continue.test.ts` cover the three outcomes. Control c1 (give an own rebase the 003 result shape) turned red. T026 stays open for the kind-change case of Continue, and T027 for the `readWorkspace` `rebase` object. The `RESULT_SCHEMAS` gap of the note above stays open: 73592107 does not change `tests/git/service-harness.ts`. On 880548dc plus the uncommitted 73592107 change, before its `sync-contract.test.ts` list fix, `tests/git/interactive-rebase-continue.test.ts` and `tests/contracts/rebase-contracts.test.ts` pass (37 pass, 0 fail), the regression files pass (233 pass, 0 fail), and controls c1 to c12 turned red (local scratch). After the list fix, `sync-contract.test.ts` passes (58 pass, 0 fail) and `rebase-contracts.test.ts` passes (19 pass, 0 fail) (local scratch). `test:contracts` passes on 7acd9d01 (7,845 pass, 0 fail, 37 skip, local scratch). `ORIGIN` names the checkout under test.

---

## Phase 15: 0.1.9 follow-ups (post-release review 2026-12-20)

Source: follow-up review F (local scratch review-0118/followup-F.md) of the 0.1.8-shipped 023 commits 06f91ca7, 73592107, and 7acd9d01. Verdict: fix 1 first. Counts: must-fix 1, should-fix 1, nit 2, suspicions 0.

- [ ] T060 Post-release review of the 023 code in v0.1.8, the parts that follow-up review F did not read (orchestrator default 2026-12-20, rule 6): `src/contracts/rebase-editor.json` after its first 75 lines; the 06f91ca7 contracts diff (`envelope.ts`, `errors.ts`, `limits.ts`, `operations.ts`, `channel.ts`) as a diff; the generated `src/contracts/schemas/*.json` against `envelope.ts`; and the 06f91ca7 diffs that it read as +/- lines only (`sync-review.ts`, `sync-integrate.ts`, `sync.ts`, `session.ts`, `workbench-*.ts`, `git-runner.ts`, `native-runner.ts`, `merge-rebase.ts`, `main.ts`, `src/frontend`). Use `ponytail-review` and the heuristics review. Record the result in research.md. Agent: reviewer. Target: 0.1.9. No task dependency.
- [ ] T061 [US3] Must-fix from follow-up review F, finding 1: one refused Continue hides Continue for the rest of the stop. Since 06f91ca7, the service refuses rebase Continue with `SYNC_UNAVAILABLE` reason `unstaged-changes` (`src/git-service/sync-review.ts:464-469`). The 0.1.8 conflict row keeps each refusal and hides that action until the row remounts (`src/frontend/sync/ConflictActions.tsx:88-96`, `:175-185`); the row key is `operationState:HEAD oid`. Case: a pull --rebase stops, the user marks the conflict resolved, edits one more tracked file, and presses Continue. Continue disappears for the whole stop, and the row shows the raw code `unstaged-changes`. In v0.1.7, Continue stayed available. The FR-044 texts for `unstaged-changes` and `rebase-plan-missing` are missing. Smallest fix, in `ConflictActions.tsx` only: do not keep an `unstaged-changes` refusal sticky (skip it in `hidden`, or clear `refusals.continue` on the next workspace read), and show the FR-044 text for `unstaged-changes` and `rebase-plan-missing`, as the row does for `sequence`. Write a failing test first, with a control mutation. Requirements: FR-044. Agent: frontend-implementer. Target: 0.1.9, first items (orchestrator default 2026-12-20; a user decision on a patch release may change this). No task dependency.
  - Status (2026-12-21): code done, not ticked (a tick needs a full run). `ConflictActions.tsx` keeps Continue visible after an `unstaged-changes` refusal, and the next review replaces or clears the refusal. The row and the status bar show the FR-044 texts for `unstaged-changes` and `rebase-plan-missing`, and the `sequence` text. Before, the status bar showed the raw code, for example "Continue did not complete: SYNC_UNAVAILABLE unstaged-changes". `REFUSAL_TEXT` in `OperationStatus.tsx` holds the three texts for both places. A `rebase-plan-missing` refusal stays sticky (plan.md D5: staging does not restore the plan). New tests in `tests/contracts/sync-conflicts.test.tsx`: "unstaged-changes states its text, and Continue stays available and reviews again" and "rebase-plan-missing states its text, and Abort stays". The two "a sequence refusal states its text" tests also check the status bar. All four failed on the old code. Control 1: the sticky hide of `unstaged-changes` turned the first test red. Control 2: without the status bar refusal line, all four turned red. The restored files passed 47 of 47. Review follow-up: the test "a Continue review replaces only the Continue refusal, so a no-skip-commit refusal of Skip stays" guards the refusal update of one action. It passed (48 of 48). Control 3: a non-refused review that clears all refusals turned it red (47 pass, 1 fail); the restored file passed 48 of 48. README.md:128 stays true for v0.1.8. The 0.1.9 release README update removes it.
- [x] T062 [US3] Should-fix from follow-up review F, finding 2: multi-file staging at an Edit stop stays refused. FR-043 asks for Stage and Unstage of files, hunks, and lines at an Edit stop. Plan D10 changed only `file-publish.ts` and `hunk-publish.ts`. Stage all, Unstage all, a folder, and a multi-row selection go through `applyFiles` in `src/git-service/multi-publish.ts`. Its acceptance still returns `OPERATION_IN_PROGRESS` for `rebasing` (`multi-publish.ts:391-392`), and its binding has no `rebaseKind` (`:97`, `:558`). Not reachable in 0.1.8. Case (0.1.9, after the renderer unblocks): at an Edit stop, the user selects two files and presses Stage; the service refuses. Smallest fix: carry `rebaseKind` in the multi-file binding, apply `editStop` at `:392`, and pass `editStop(binding)` to `observeState` at `:234`. Or narrow FR-043 to single files and record the gap in plan D10 (user choice). Write a failing test first, with a control mutation. Requirements: FR-043. Agent: implementer-xhigh. Target: 0.1.9. Done 2026-12-22: commit 2c85526f and its follow-up. FR-043 stays as written. The multi-file binding carries `rebaseKind`, and `editStop` decides both refusals. The `T062` cases of `tests/git/interactive-rebase-continue.test.ts` compare the index with Git's own `add` and `reset`. One case changes the stop kind under the index lock. The controls turned red.
- [x] T063 Nits from follow-up review F (findings 3 and 4). (1) `src/git-service/interactive-rebase.ts:278`: `removePlan(plans, planId)` runs before the plan folder is written, so it removes nothing. Delete the call. (2) `interactive-rebase.ts:239-249`, `:280`: a file-system error in `writePlan` ends as `not-started` with `INVALID_REQUEST`. `INVALID_REQUEST` fits only the `REBASE_PLAN_BYTES` bound. Return a separate result for the catch, and map it to a code that the contract names. Not reachable in 0.1.8. Agent: implementer. Target: 0.1.9. Done 2026-12-22: commit 2c85526f and its follow-up. The first call of `removePlan` is deleted. A file error gives `GIT_FAILED`, and `INVALID_REQUEST` stays for the `REBASE_PLAN_BYTES` bound. The `T063` cases cover a refused plan, a partly written plan, Cancel, and a deadline. The controls turned red.

## Dependencies and execution order

- Phase 1 → Phase 2 → Phase 3 → stories. The T005 mockup approval of 2026-12-11 opens every UI task. The open T005 records block none.
- US1 (T014 to T020) first. US2, US3, US6, and US5 depend on T018. US4 depends on T015. US7 depends on T027 and T040.
- The service tasks run one implementer at a time. The frontend tasks run beside them in their own worktree.
- Packaged, perf, and WSL runs run alone on the host.
- Phase 15 (T060 to T063, 0.1.9): T061 is a first item. T060 to T063 need no other open task. T062 lands before the renderer unblocks staging at an Edit stop.

## Implementation strategy

1. MVP: Phases 1 to 4 (US1). Validate with quickstart.md steps 1 to 6.
2. Add US2, then US3, US4, US6, US5, and US7, each with its own independent test.
3. Qualify, document, review, converge.
