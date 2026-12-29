---

description: "Task list for the Tools and Integration feature"
---

# Tasks: Tools and Integration

**Input**: Design documents from `specs/018-tools-integration/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-010) and plan.md D11 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: Phase 1 is WP0 (documents, mockup, user review). Phase 2 holds the probes. Phase 3 holds the contracts. Phases 4 to 9 hold one user story each. Phases 10 and 11 hold the packaged and WSL runs. Phase 12 closes the feature.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group.
- **[Story]**: The user story of spec.md (US1 to US6).
- **Agents**: `implementer` for service, contracts, and Rust tasks. `frontend-implementer` for React tasks. `reviewer` for T062.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. A skip never counts as a pass.
- **Mockup gate**: every frontend implementation task depends on T005. It starts only after the user reviewed the T004 boards.
- **Portability**: shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository or the user's configuration. No test uses the network. Pull request tests set remote URLs and create remote-tracking references locally.
- A test that asserts a refusal asserts its code, never a message text.
- Each verification runs the control mutation of plan.md D11 that turns its suite red. The task states it.
- `tests/groups.json` is shared. Only T002 edits it.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy. No task installs or replaces the installed package.
- Every process that a packaged test starts (terminal, Explorer window) ends by PID before the test ends. Each wait has a timeout.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.

---

Moved to 0.1.9 (user decision 2026-12-15): T006, T007, T008, T009, T010, T023, T024, T025, T026, T027, T028, T029, T030, T031, T032, T033, T034, T037, T038, T039, T040, T041, T042, T043, T044, T046, T047, T048, T049, T050, T051, T052, T053, T054, T056.

- These tasks are User Story 2 (Open terminal, Open in Explorer), User Story 3 (font settings), User Story 5 (Create pull request), User Story 6 (update check), and the User Story 4 page row. Each task line gives its current state.
- 0.1.8 ships User Story 1 (Git command log). The service accepts the `http.proxy` key (T035, T036 done), but page Advanced does not list it (T037 moves).
- Moved in part: T002 (the test files of the moved stories), T003 (the 003 FR-041 and 007 FR-005 notes), T011 (the Δ2 tests and the Δ3 tests other than `saveTextFile`), T012 (`pull-request.ts` and `update-check.ts`), T057 (the controls of the moved stories), T058 (the budgets of T052 to T054 and T056), T059 (the terminal and pull request cases). The other parts of these tasks stay in 0.1.8.
- Status 2026-12-20: 0.1.8 also contains the User Story 6 service and shell code with no screen: the service `checkUpdate` (1f4479a6, 4860887f), the shell `checkForUpdate`, `update_check.rs`, `release_link.rs`, and the `updateCheck` setting (default off). No renderer calls them, and the shell answers `skipped` before any service call when the setting is off (`src-tauri/src/service.rs:1105-1123`), so 0.1.8 sends no update request (local scratch review-0118/018-027.md). The "other parts stay in 0.1.8" that did not run before the release (T016, T055, T058, T059) have Target: 0.1.9 (user decision 2026-12-20).

---

## Phase 1: WP0 — documents, notes, mockup, and user review

- [x] T001 Check that `.specify/feature.json` selects `specs/018-tools-integration` and that spec.md, plan.md, research.md, data-model.md, contracts/operations.md, and quickstart.md agree on codes, bounds, and texts. Fix differences in these files only.
  - Open 2026-12-11: no queue test covers this document check.
  - Status 2026-12-20: the post-release analyze (local scratch analyze-0118/018-tools-integration.md) checked the documents and found record defects only. The 2026-12-20 record batch fixed them. Not ticked: no task-run record names this check. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-26: the orchestrator accepts the analyze on the code of 27632ea7 as this check. That run selected the feature with `SPECIFY_FEATURE_DIRECTORY`, not with `.specify/feature.json`.
- [x] T002 Add the new test files of this feature to `tests/groups.json`: `tests/git/command-log.test.ts`, `tests/git/pull-request.test.ts`, `tests/git/git-settings-proxy.test.ts`, `tests/git/update-check.test.ts`, `tests/contracts/tools-contracts.test.ts`, `tests/contracts/pull-request-vectors.test.ts`, the DOM tests of Phases 4 to 9, `tests/windows/tools-packaged.test.ts`, and `tests/wsl/tools-wsl.test.ts`.
  - Open 2026-12-11: `tests/groups.json` lists only the files that exist. The pull-request, DOM, packaged, and WSL test files do not exist.
  - Status 2026-12-24: only `tests/windows/tools-packaged.test.ts` and `tests/wsl/tools-wsl.test.ts` do not exist. Update: the first file exists now (22f79e0d).
  - Done 2026-12-25: each named file exists. `tests/groups.json` lists each `tests/git`, `tests/contracts`, and `tests/wsl` file. It covers only these three folders, so `tests/windows` files need no entry.
- [x] T003 Add the dated notes of plan.md D10: `specs/003-remote-sync/spec.md` FR-041, `specs/004-workbench-ux/spec.md` FR-060, `specs/007-first-release/spec.md` FR-005, and `specs/001-desktop-qualification/contracts/operations.md` §7. Remove no earlier text.
  - Open 2026-12-11: the notes in the earlier specs are not written.
  - Status 2026-12-20: the 0.1.8 parts (004 spec.md FR-060, 001 contracts/operations.md §7) are still not written. They go into specs outside 018, so the 2026-12-20 record batch did not write them. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the four notes of plan.md D10 are in place, and no earlier text is removed. The task changes documents only, so no test or control applies.
- [x] T004 Build the static HTML mockup boards B1 to B6 of plan.md "Mockup boards" in local scratch, with sample data marked as sample. Load the `arbareto-ux` and `frontend-design` skills. Use only plan.md texts and tokens. Change no tracked file.
  - Done 2026-12-10: the user reviewed boards B1 to B6 in local scratch and accepted them (T005 records it).
- [x] T005 Record the user's review of T004 and the answers to plan.md "Product questions" P1 to P5 in spec.md Clarifications and plan.md. Update texts and tasks when an answer changes them, then run `/speckit-analyze`. Depends on T004.

## Phase 2: Probes (research.md)

Each probe prints `OBSERVATION <task ID>: <probe> <result>` with the Windows, Git, or distro version. Run each with a hard timeout, and end every started process by PID.

- [x] T006 [P] Probe P1 (research R2): `wt.exe -d .` started with a working folder that holds a space, `;`, and non-ASCII characters opens in that folder. `Local: Windows`.
  - Done 2026-12-22: Windows 11 26300, Windows Terminal 1.25.2611.9001: 5 folder names pass.
- [x] T007 [P] Probe P2 (research R2): `<root>\git-bash.exe --cd=<folder>` opens in the same folders. Record the Git for Windows version. `Local: Windows`.
  - Done 2026-12-22: Git 2.56.0.windows.2: 5 folder names pass.
- [x] T008 [P] Probe P3 (research R2): `wt.exe wsl.exe --distribution Ubuntu-26.04 --cd <path>`, for a Linux path with a space and a `;`. `Local: WSL`.
  - Done 2026-12-22: WSL 3.0.5.0: 5 folder names pass, with `\;` for each `;`. The shell now refuses `;` and `%` for `wt.exe` (research R2).
- [x] T009 [P] Probe P4 (research R3): `ShellExecuteExW` with the verb `explore` opens a local folder, a UNC folder, and a `\\wsl.localhost\` folder itself, not its parent. `Local: Windows`.
  - Done 2026-12-22: 5 local names, 1 UNC folder, and 3 WSL folders pass, with a separator at the end of the path (research R3).
- [x] T010 [P] Probe P5 (research R5): `for-each-ref` fields `push:remotename`, `push:remoteref`, and `push`, and `remote get-url --push --all`, on the 001 minimum Git version and on Git 2.55 in the distro. Cover `remote.pushDefault`, `branch.<name>.pushRemote`, `push.default` values, and `pushInsteadOf`.
  - Open 2026-12-11: the queue does not run probes. The Git 2.55 part needs `Local: WSL`.
  - Status 2026-12-22: the probe ran on Git 2.56.0.windows.2, and `tests/git/pull-request.test.ts` prints the `OBSERVATION T010` lines. `%(push:remoteref)` is empty without a matching `remote.<name>.push` refspec. `%(push)` is empty for a triangular `simple` push. Not ticked: the minimum Git 2.55.0.windows.3 and the distro did not run.
  - Status 2026-12-25: the probe is green on Git 2.55.0 in the distro, with the same 39 lines as 2.56.0.windows.2 (25562bd7, research.md). Missing: Git for Windows 2.55.0.windows.3. The test PC has no copy.
  - Done 2026-12-26: the user accepts the probe on Git 2.56.0.windows.2 and on Git 2.55.0 in the distro. Both give the same 39 lines. Git for Windows 2.55.0.windows.3 did not run. A small risk stays for users with that version.

## Phase 3: Contracts (contracts/operations.md)

- [x] T011 Write failing tests in `tests/contracts/tools-contracts.test.ts` for each schema of Δ1 to Δ4 and Δ6: valid and invalid requests, closed code enums, the `version`, `owner`, and `repository` patterns, and the 8 MiB `saveTextFile` bound. Control mutation: widen the `version` pattern to allow a leading zero.
  - Open 2026-12-11: the Δ1, Δ4, and Δ6 tests of `tools-contracts.test.ts` passed in run r1, and control c6 (leading zero) turned red. Gap: no Δ2 or Δ3 schema test and no 8 MiB `saveTextFile` case.
  - Note 2026-12-11 (result bound, contract Δ1): new tests for the required `cut` field, and a session case with 1,000 records of 4 × 1,024 U+0001 (`succeeded`, `cut: true`, inside the pipe frame). Control: return the whole result; the session case turns red. Open: no run yet. (closed 2026-12-20: the T017 run of 2026-12-15, 30 pass, 0 fail, covers the bound tests.)
  - Status 2026-12-20: the 8 MiB `saveTextFile` case is still missing. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `tools-contracts.test.ts` and `open-tools-contract.test.ts` are green. The Δ2 cases are in the second file. Control: a leading zero in the first part turns the `01.1.6` and `00.0.0` cases red. Each file came back by SHA-256.
- [x] T012 Implement the schemas in `src/contracts/command-log.ts`, `src/contracts/pull-request.ts`, `src/contracts/update-check.ts`, and `src/contracts/schemas/`, and regenerate the envelopes. Depends on T011.
  - Open 2026-12-15: `src/contracts/command-log.ts` and `src/contracts/update-check.ts` exist, and `bun run export:schemas --check` passes. `src/contracts/pull-request.ts` does not exist.
  - Note 2026-12-11 (result bound): `ReadCommandLogResult` has the field `cut`, and `COMMAND_LOG_RESULT_BYTES` (8 MiB) is in `src/contracts/command-log.ts`. The schemas and the result vectors are regenerated. `export:schemas --check` passes.
  - Done 2026-12-22: the T011 cases are green, and `bun run export:schemas --check` is green. Control: no byte bound on the saved text turns the 8 MiB case of both files red. Each file came back by SHA-256.

## Phase 4: User Story 1 — Git command log (P1)

### Tests (write first)

- [x] T013 [P] [US1] Failing tests in `tests/git/command-log.test.ts` for the ring: one record per call, sequence order, the 1,001st record drops the first, Clear keeps the counter, `readCommandLog` with `after` and `firstSequence` (SC-001). Control mutation: drop the oldest record only at 1,002.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 23f2f59c. Run r1: exit 0, 152 pass, 0 fail. The "T013 the ring (SC-001)" tests passed. ORIGIN lines name files in the worktree under test (`src/git-service/command-log.ts`). Control c1 (drop the oldest record only at 1,002) turned red.
- [x] T014 [P] [US1] Failing tests in the same file for redaction and cuts: planted `secretpw` in clone and `ls-remote` URL arguments never appears; redact before cut; 1,024 and 4,096 character cuts with hidden counts; no standard input, output, or environment value in a record (FR-003, SC-002). Control mutation: cut before redact.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 23f2f59c. Run r1: exit 0, 152 pass, 0 fail. The "T014 redaction and cuts" tests passed. ORIGIN lines name files in the worktree under test. Control c2 (cut before redact) turned red.
- [x] T015 [P] [US1] Failing tests for the runner hook with the runner test double: ends `exited`, `canceled`, `deadline`, `stopped`, `jobClosed`, `notStarted`, and `unknown` (added to the text 2026-12-20, approved end of spec.md Q10); exit code; duration; WSL distro and `script` calls record the Linux arguments (FR-001, FR-008). Control mutation: skip `end()` for `notStarted`.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 23f2f59c. Run r1: exit 0, 152 pass, 0 fail. The "T015 the runner hook" and "commandSource" tests passed. ORIGIN lines name files in the worktree under test. Control c3 (no `notStarted` end) turned red. Controls c7, c8, and c9 also turned red.
  - Note 2026-12-11 (late batch): the user approved the `unknown` end (spec.md Q10). The test "end unknown" in `tests/git/command-log.test.ts` covers it. The task text above does not list that end.
- [x] T016 [P] [US1] Failing timing test: record append at most 0.1 ms at the 95th percentile over 10,000 appends, and heap growth at most 2 MiB for 1,000 typical records (plan.md "Budgets").
  - Open 2026-12-15: the timing test does not exist. `tests/git/command-log.test.ts` has no append timing case and no heap case.
  - Status 2026-12-20: US1 shipped in 0.1.8 without this test. FR-009 and SC-003 are not verified in 0.1.8 (research.md R11). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/git/command-log-time.test.ts` exists and runs in the serial step. Two controls turn it red: a 0.2 ms wait in `begin()`, and a 4,096-character copy in each record. Open: the measurement on a quiet PC. The PC had other load, so the times of this day do not count.
  - Done 2026-12-26: quiet PC, 0795ae82 code: append p95 0.0056 ms, poll read at most 0.0609 ms, heap growth 659,506 bytes. Each value meets plan.md "Budgets". The two controls are recorded above.

### Implementation

- [x] T017 [US1] Implement `src/git-service/command-log.ts` (plan.md D2). Depends on T012, T013, T014, T016.
  - Open 2026-12-15: `src/git-service/command-log.ts` holds the ring, the read result bound, and the runner hook. `tests/git/command-log.test.ts` passed: 30 pass, 0 fail. The ORIGIN lines name the worktree under test. Open: the T016 timing test does not exist, so the plan.md "Budgets" values are not measured.
  - Note 2026-12-11 (result bound): `read()` keeps the newest records within `COMMAND_LOG_RESULT_BYTES` and sets `cut` (plan.md D2). Tests in `tests/git/command-log.test.ts`: exactly the bound, 1 byte more, the `"cut":true` window, a 9 MiB record, and the full ring. Controls: return the whole result; measure the fixed fields with `"cut":false`; keep the oldest records. Open: no run yet. (closed 2026-12-20: the 2026-12-15 run above, 30 pass, 0 fail, covers these tests.)
  - Status 2026-12-20: open only for the T016 timing test. Target: 0.1.9 (user decision 2026-12-20).
  - Cross-reference 2026-12-20: the post-release review of 026 found that `cutArguments` in `src/git-service/command-log.ts` keeps the search text after each `-e` of a working-tree search, against 026 spec FR-028 (local scratch review-0118/026-late.md). The fix lands in this file, but the task lives in 026.
  - Cross-reference 2026-12-20 (user decision 2026-12-20): the approved fix text for the search text is "(search text)". The command log line reads `git grep … -e (search text)`. 026 T047 holds the fix.
  - Done 2026-12-26: T016 is done, so each part of this task is met.
- [x] T018 [US1] Hook `begin` and `end` into `src/git-service/git-runner.ts`, and add the `readCommandLog` and `clearCommandLog` operations. Depends on T015, T017.
  - Evidence 2026-12-15: `recordCalls` in `src/git-service/command-log.ts` wraps the runner, and `src/git-service/session.ts` applies it. `git-runner.ts` does not change. `session.ts` registers `readCommandLog` and `clearCommandLog`. `tests/contracts/tools-contracts.test.ts` and `tests/git/command-log.test.ts` passed. The ORIGIN lines name the worktree under test.
- [x] T019 [P] [US1] Failing Rust tests for `saveTextFile` with an injected dialog: saved, canceled, failed, and the size bound. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the line above is stale. Commit fd5daf66 built `saveTextFile`, and 0.1.8 ships it (CHANGELOG.md 0.1.8: "You can save the log to a file"). The Rust tests exist: `src-tauri/src/dialogs.rs:2983`, `:3026` and `src-tauri/src/ipc.rs:1764`, `:1793`. Not ticked: no recorded `cargo test --locked` run with a control names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (save request bound): add a case for a `saveTextFile` body above 2 MiB and at most `SAVE_TEXT_REQUEST_BYTES` (50 MiB) that reaches the dialog, and a body of 50 MiB plus 1 byte that gives `FRAME_LIMIT` (contract Δ3).
  - Done 2026-12-22: the `save_text_file` cases of `dialogs.rs` and `ipc.rs` are green. Controls: no 8 MiB check, and the 2 MiB request bound for `saveTextFile`, each turn their bound case red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
- [x] T020 [US1] Implement `saveTextFile` in `src-tauri/src/` with the native save dialog of `dialogs.rs`. Depends on T019. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the line above is stale. Commit fd5daf66 built it, and 0.1.8 ships it. Not ticked: its test task T019 is open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Note 2026-12-11 (save request bound): the shell checks a `saveTextFile` body against `SAVE_TEXT_REQUEST_BYTES`, not `PUBLIC_REQUEST_BYTES` (contract Δ3). Done 2026-12-12 in commit fd5daf66.
  - Done 2026-12-22: the T019 cases are green, and both T019 controls are red.
- [x] T021 [P] [US1] Failing DOM tests for the panel: View menu item, rows and display rule of plan.md D3, empty text, 1 s poll only while open, focus and selection stay on new records, Copy, Copy all, Save as…, Clear, Close, one Tab stop with roving focus (FR-004 to FR-007).
  - Evidence 2026-12-15: `tests/contracts/command-log-panel.test.tsx` has 24 cases for each item above and for T1 and T2. `bun test --isolate` of this file and `tools-contracts.test.ts`: 81 pass, 0 fail. The ORIGIN lines name the worktree under test.
  - Note 2026-12-11 (main session): `tests/contracts/command-log-panel.test.tsx` now exists and is in the `parallel` group of `tests/groups.json`. The group check needs each test file in one group.
  - Note 2026-12-11 (texts T1 and T2, approved 2026-12-12): add cases for a cut result (T2 with `{n}` from plan.md D4) and for a text above 8 MiB UTF-8 bytes (T1, no `saveTextFile` call). The bridge double then answers `cut`.
  - Done 2026-12-25: New cases: a backslash run at the end of a quoted argument doubles, and a row that left the ring leaves the list. Controls: no doubling, and no `firstSequence` filter, turn them red.
- [x] T022 [US1] Implement `src/frontend/tools/CommandLogPanel.tsx` and the View menu item with `components/docked-panel.tsx`. Depends on T005, T018, T020, T021.
  - Evidence 2026-12-15: `src/frontend/tools/CommandLogPanel.tsx` and the View menu item in `src/frontend/app/Workbench.tsx` exist. The T021 DOM tests passed. The T055 smoke suite passed on the local scratch app copy. T019 and T020 stay open.
  - Evidence 2026-12-15 (Clear focus): Clear moves the focus to the list before it disables (plan.md D4 note 2026-12-15). `command-log-panel` 25 pass, `tools-contracts` 57 pass, `portable-imports` 29 pass, and typecheck passed. The control turned the new DOM case red. The T055 packaged step waits for a trunk build.
  - Evidence 2026-12-15 (review round 3): Clear with the focus on Copy, Copy all, or Save as… also moves the focus to the list. When new rows arrive after Clear and the list itself has the focus, an arrow key, Home, or End focuses the first row, and Enter or Ctrl+C copies nothing. `command-log-panel` 29 pass, `tools-contracts` 57 pass, `portable-imports` 29 pass, and typecheck passed. Each control turned its new cases red.
  - Note 2026-12-11 (late batch): the user approved the "Unknown" end text (plan.md "Texts"). No user decision blocks T022. T018, T020, and T021 are open.
  - Note 2026-12-11 (approved 2026-12-12): the panel shows T2 for `cut: true` and checks the exact UTF-8 byte count before Save as… (plan.md D4). The user approved texts T1 and T2 on 2026-12-12.

## Phase 5: User Story 2 — Open terminal and Open in Explorer (P1)

### Tests (write first)

- [x] T023 [P] [US2] Failing Rust tests for `src-tauri/src/terminal.rs` with an injected search and start: program per choice, `wt.exe -d .` with the working folder, no folder in a command string, `CREATE_NEW_CONSOLE`, `PROGRAM_MISSING` with the searched path and no fallback start, `FOLDER_MISSING`, Git Bash from the installation root, WSL with and without Windows Terminal, and `FOLDER_REFUSED` for a path with `;` or `%` through `wt.exe` (FR-011 to FR-014). Control mutation: drop `-d .`. Depends on T006, T007, T008. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the `terminal.rs` cases with an injected search and start are green. Control: `wt.exe` without `-d .` turns `each_choice_starts_its_program_in_the_folder` red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
- [x] T024 [P] [US2] Failing Rust tests for `src-tauri/src/folder_open.rs` with an injected launcher: verb `explore`, literal path, a false result of `ShellExecuteExW` gives `startFailed` with its `GetLastError` code (FR-015). Depends on T009. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the `folder_open.rs` cases with an injected launcher are green. Control: the verb `open` turns `explorer_gets_the_explore_verb_and_the_literal_folder` red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
- [x] T025 [P] [US2] Failing service tests for `openTerminal` and `openRepositoryFolder`: unregistered ID refused, top level from the registration, WSL fields, process request shape, no trust request, no command record (FR-010, FR-016).
  - Open 2026-12-11: the service tests for `openTerminal` and `openRepositoryFolder` do not exist.
  - Done 2026-12-22: `open-tools.test.ts` is green. Control: the raw worktree root as the folder and the Linux path turns the request case and the WSL case red. Each file came back by SHA-256.
- [x] T026 [P] [US2] Failing DOM tests: Repository menu items, refusals with the Terminal settings action, Settings > Tools Terminal choice and the WSL note.
  - Open 2026-12-11: the DOM test file does not exist.
  - Done 2026-12-22: `open-tools.test.tsx` is green. Control: no `PROGRAM_MISSING` text turns both missing-program cases red. Each file came back by SHA-256.

### Implementation

- [x] T027 [US2] Implement `src-tauri/src/terminal.rs` and the `openTerminal` process request. Depends on T023. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the T023 cases and the `openTerminal` request cases of `process_requests.rs` are green, and the T023 control is red.
- [x] T028 [US2] Implement `src-tauri/src/folder_open.rs` and the `openFolder` process request. Depends on T024. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the T024 cases and the `openFolder` request case of `process_requests.rs` are green, and the T024 control is red.
- [x] T029 [US2] Implement the service operations and the `terminal` settings entry with `setTerminal`. Depends on T012, T025, T027, T028.
  - Open 2026-12-11: not built. It needs T025, T027, and T028.
  - Done 2026-12-22: the T025 cases and `set_terminal_stores_the_choice_that_read_tool_settings_answers` are green. Control: a missing folder that counts as started turns "each shell refusal gives its code" red. Each file came back by SHA-256.
- [x] T030 [US2] Implement the menu items, the refusals, and Settings > Tools. Depends on T005, T026, T029.
  - Open 2026-12-11: frontend work is not built.
  - Status 2026-12-24: the code is built (cd6e3898), and `open-tools.test.tsx` covers it. Open: a control record for the menu items and the refusals. The new refusal texts of plan.md "Texts" have the user approval of 2026-12-26.
  - Record 2026-12-24: `open-tools.test.tsx` is green (14 pass, 0 fail). Controls: Open in Explorer that sends `openTerminal` turns 4 cases red. A missing program without the Terminal settings action turns 3 cases red. A failed save that counts as saved turns the Settings page case red. Each file came back by SHA-256. Open: the user approval of the refusal texts.
  - Done 2026-12-26: the user approved the refusal texts. The tests and the controls are recorded above.

## Phase 6: User Story 3 — Font settings (P2)

- [x] T031 [P] [US3] Failing Rust tests for the `fonts` settings entry: defaults, sizes 10 to 20, each forbidden character, length 1 to 64, leading and trailing space, invalid stored value reads as default (FR-017, FR-018). `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the `fonts` cases of `settings.rs` and the shared vectors are green. Controls: a smallest size of 9 turns the round-trip case red. An accepted trailing space turns the vector case red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
- [x] T032 [US3] Implement the `fonts` entry and `setFonts` in `src-tauri/src/settings.rs` and `ipc.rs`. Depends on T031. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the T031 cases and `set_fonts_stores_the_fonts_and_a_refusal_or_a_failed_save_keeps_the_old_ones` are green, and both T031 controls are red.
- [x] T033 [P] [US3] Failing DOM tests: Appearance controls, preview, refusals, the root custom properties `--font-ui`, `--font-code`, and `--font-mono`, the default list as fallback, Reset, and the commit message box on the code font (FR-019, FR-020). Control mutation: skip the message box.
  - Open 2026-12-11: the DOM test file does not exist.
  - Done 2026-12-22: `appearance-page`, `main-fonts`, and `static-frame` tests are green. Controls: a message box without the code font turns the message box case red. No `--font-code` property turns the Apply case red. Each file came back by SHA-256.
- [x] T034 [US3] Implement `src/frontend/settings/AppearancePage.tsx` and the root property update. Depends on T005, T032, T033.
  - Open 2026-12-11: frontend work is not built.
  - Done 2026-12-22: the T033 cases are green. Control: a save that does not apply the fonts turns the Apply case and the Reset case red. Each file came back by SHA-256.

## Phase 7: User Story 4 — Proxy key (P3)

- [x] T035 [P] [US4] Failing tests in `tests/git/git-settings-proxy.test.ts` on real disposable repositories: the key on page Advanced, save writes only `http.proxy` into the selected scope (configuration bytes before and after), a stored value with user information shows redacted and read-only, save refuses a new value with user information and every file stays byte-identical (FR-021 to FR-023, SC-006). Control mutation: drop the save check.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 23f2f59c. Run r2: exit 0, 27 pass, 0 fail. All `git-settings-proxy.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c5 (drop the save check) turned red. Control c10 also turned red.
- [x] T036 [US4] Implement the key, the read-only rule, and the save refusal in `src/git-service/git-settings.ts`. Depends on T012, T035.
  - Evidence 2026-12-11: the T035 tests passed in run r2 (exit 0, 27 pass, 0 fail) of the batch test queue (local scratch), tree 23f2f59c. ORIGIN lines name files in the worktree under test. Controls c5 and c10 turned red.
- [x] T037 [US4] Add the row, the note, and the reasons to `src/frontend/settings/git/GitSettingsPage.tsx` and `texts.ts`, with a DOM test first in the same task. Depends on T005, T036.
  - Open 2026-12-11: the DOM test does not exist. Only `texts.ts` changed.
  - Done (2026-12-22): the row, the note, and the reasons are in place. Evidence: "the proxy key (feature 018 US4)" in `tests/contracts/workbench-settings.test.tsx`.

## Phase 8: User Story 5 — Create pull request (P2)

- [x] T038 [P] [US5] Failing vector tests in `tests/contracts/pull-request-vectors.test.ts` for every URL vector of research R5 and the encoding rule of contracts Δ5 (SC-007). Control mutation: accept `gitlab.com`.
  - Open 2026-12-11: `tests/contracts/pull-request-vectors.test.ts` does not exist. (closed 2026-12-22)
  - Evidence 2026-12-22: all vector tests pass on Windows. ORIGIN lines name files in the worktree under test. The control mutation (accept `gitlab.com`) turned red.
- [x] T039 [P] [US5] Failing service tests in `tests/git/pull-request.test.ts` on real disposable repositories, no network: each refusal code, `pushRemote` and `pushDefault`, `pushInsteadOf`, several push URLs, `refs/remotes/<remote>/HEAD` present and absent, same branch, detached HEAD (FR-024 to FR-027). Depends on T010.
  - Open 2026-12-11: `tests/git/pull-request.test.ts` does not exist. (closed 2026-12-22)
  - Status 2026-12-22: the tests pass on Git 2.56.0.windows.2 and cover each service refusal code, forks, and a detached HEAD. `DETACHED` itself is a menu code (contract Δ1), so T043 tests it. The control mutation (restore the `%(push)` rule) turned red. Not ticked: T010 is open.
  - Evidence 2026-12-22: `pull-request.test.ts` is green on Git 2.56.0.windows.2 without a network. Control: no panel proposal turns "a branch without an upstream" red. Each file came back by SHA-256.
  - Status 2026-12-24: the tick of 2026-12-22 was wrong, and the task is open again. The task depends on T010. T010 has no run on Git 2.55.0.windows.3 or in the distro.
  - Done 2026-12-26: T010 is done. The tests and the control are recorded above.
- [x] T040 [US5] Implement the URL parse (reuse `urlHost`) and the `reviewPullRequest` service steps of plan.md D6 in `src/git-service/pull-request.ts`. Depends on T012, T038, T039.
  - Open 2026-12-11: `src/git-service/pull-request.ts` does not exist. (closed 2026-12-22)
  - Status 2026-12-22: `reviewPullRequest` and the URL parse are implemented, and the T038 and T039 tests pass. The operation is not registered. Not ticked: T012 (schema export) and T039 are open.
  - Evidence 2026-12-22: the T038 and T039 cases are green. Control: no same-branch check turns "each refusal code" red. Each file came back by SHA-256.
  - Status 2026-12-24: the tick of 2026-12-22 was wrong, and the task is open again. The code is built, the operation is registered, and the schemas are exported. T011 and T012 are done. Open: T039, which waits for T010.
  - Done 2026-12-26: T039 is done. The tests and the control are recorded above.
- [x] T041 [P] [US5] Failing Rust tests for `openPullRequest`: the URL comes only from the service, the prefix and character check, refusals pass through, the launcher gets the exact URL (FR-028, FR-029). `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Done 2026-12-22: the Rust tests on 7e3fbc15 are green (916 pass, 0 fail). `links.rs` tests the host prefix and the characters, and `service.rs` and `ipc.rs` test the refusals and the exact URL. A control mutation turned two of the tests red.
- [x] T042 [US5] Implement `openPullRequest` in `src-tauri/src/ipc.rs` and `links.rs`. Depends on T040, T041. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Evidence 2026-12-22: the `openPullRequest` cases of `ipc.rs` and `service.rs` and the URL case of `links.rs` are green. Control: no segment check turns the `links.rs` case red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
  - Status 2026-12-24: the tick of 2026-12-22 was wrong, and the task is open again. The code is built, and T041 is done. Open: T040, which waits for T039 and T010.
  - Done 2026-12-26: T040 is done. The tests and the control are recorded above.
- [x] T043 [P] [US5] Failing DOM tests: Repository menu and References sidebar items, unavailable reasons from `reviewPullRequest`, the Opened status text, the several-URLs note.
  - Open 2026-12-11: the DOM test file does not exist.
  - Done 2026-12-22: `pull-request-menu.test.tsx` is green. Controls: no reason for a refusal, no check for the newest request, and no several-URLs note each turn one case red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.
- [x] T044 [US5] Implement the menu items and status texts. Depends on T005, T042, T043.
  - Open 2026-12-11: frontend work is not built. (closed 2026-12-24)
  - Status 2026-12-24: the menu items and the status texts are built, and the T043 tests cover them. Open: T042, and the user approval of the browser `START_FAILED` text (plan.md "Create pull request").
  - Status 2026-12-24: the texts without a remote name or a reference also have the user approval of 2026-12-26 (plan.md "Create pull request").
  - Done 2026-12-26: the user approved the texts of plan.md "Create pull request". T042 is done.

## Phase 9: User Story 6 — Update check (P2)

- [x] T045 [P] [US6] Failing tests in `tests/git/update-check.test.ts` with an injected `fetch`: request URL and the three headers only, newer, same, older, draft, malformed tag, leading zero, pre-release with and without `preview`, 3xx, 403, 429, time-out, body above 1 MiB, non-array JSON (FR-032, FR-033, SC-008). Control mutation: follow redirects.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 23f2f59c. Run r1: exit 0, 152 pass, 0 fail. All `update-check.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c4 (follow redirects) turned red (5 fail).
  - Changed (2026-12-22, T065): the bound is 4 MiB.
- [x] T046 [US6] Implement `src/git-service/update-check.ts` and the `checkUpdate` operation. Depends on T012, T045.
  - Open 2026-12-11: `update-check.ts` passed the T045 tests in run r1. Gap: no `checkUpdate` operation is registered in the service.
  - Status 2026-12-20: the gap line is stale. Commits 1f4479a6 and 4860887f register `checkUpdate` in `src/git-service/session.ts`, and 0.1.8 ships it with no caller. The task stays in the 0.1.9 list for the UI (T049, T050) and the records. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `update-check.test.ts` and the `checkForUpdate` case of `tools-contracts.test.ts` are green. Control: a followed redirect turns the request case red. Each file came back by SHA-256.
- [x] T047 [P] [US6] Failing Rust tests: `updateCheck` setting default false, `skipped off` and `skipped local` without a service call, one check per start, the stored result for About, the `tag` release link with the version check (FR-030, FR-031, FR-034). `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the line above is stale. Commits 1f4479a6 and 4860887f added the `updateCheck` setting (default off) and its tests in `src-tauri/src/settings.rs`. 0.1.8 ships them. Not ticked: no recorded Rust test run with a control names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the update cases of `settings.rs`, `update_check.rs`, `service.rs`, and `release_link.rs` are green. Controls: a second check in one start turns `one_check_per_start` red. A tag that the check did not find turns the `release_link.rs` refusal case red. The filtered Rust run is green (55 pass, 0 fail). Each file came back by SHA-256.
- [x] T048 [US6] Implement `updateCheck`, `checkForUpdate`, `readUpdateStatus`, `setUpdateCheck`, and the `tag` target in `src-tauri/src/`. Depends on T046, T047. `Local: Rust`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the line above is stale. Commits 1f4479a6 and 4860887f built `src-tauri/src/update_check.rs`, `release_link.rs`, and `ipc::set_update_check`. 0.1.8 ships them with no screen and sends no request (`service.rs:1105-1123`). Not ticked: T047 is open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T047 cases are green, and both T047 controls are red.
- [x] T049 [P] [US6] Failing DOM tests: Settings > Updates with its note and the local-build reason, the status line notice with Release page and Dismiss, no notice on failure, the About row values (FR-035).
  - Open 2026-12-11: the DOM test file does not exist.
  - Text requirement 2026-12-11: the Settings > Updates note must say that a change takes effect at the next start. The user approved the text on 2026-12-26 (plan.md "Texts").
  - User decision 2026-12-11: a check that ends without a service result shows "Check failed (NO_RESULT)", never "Not checked" (data-model §4). The `NO_RESULT` code is not in the contract enums yet. Add it to `src/contracts/update-check.ts` and the shell status before or with this task. No user decision blocks T049.
  - Status 2026-12-24: `updates.test.tsx` covers the note, the reason, the notice, the failures, and the About values. Open: the text for the next start, its user approval, the user approval of "Checking…", and the control record.
  - Record 2026-12-24: `updates.test.tsx` is green (19 pass, 0 fail). Control: a local-build checkbox without its reason in the description turns the local-build case red. The file came back by SHA-256. Open: the text for the next start, its user approval, and the user approval of "Checking…".
  - Done 2026-12-26: the user approved the next-start text and "Checking…". The tests and the control are recorded above.
- [x] T050 [US6] Implement the Updates page, the notice, and the About row. Depends on T005, T048, T049.
  - Open 2026-12-11: frontend work is not built.
  - Status 2026-12-24: the page, the notice, and the About row are built (2805d286, 2e773cdb). Open: the next-start text of T049, and the run and control records.
  - Record 2026-12-24: `updates.test.tsx` is green (19 pass, 0 fail). Controls: a notice for every succeeded check turns 4 cases red. An About row that does not read again turns the "Checking…" case red. Each file came back by SHA-256. Open: the next-start text and the text approvals of T049.
  - Done 2026-12-26: the texts of T049 are approved. The tests and the controls are recorded above.
- [x] T051 [US6] Change `tests/windows/no-network.test.ts`: the update check is the second service `fetch` call site, and the run with the setting off and the local-build run count zero update requests (SC-008). Depends on T046.
  - Open 2026-12-11: `tests/windows/no-network.test.ts` is not changed. It needs a packaged run.
  - Status 2026-12-24: `tests/windows/no-network.test.ts` is changed (1bf95485, 1b6fb522). It counts connections in Windows Sandbox. Open: the packaged run.
  - Done 2026-12-24: the test is green in the Windows Sandbox on an app copy (1 pass). It counts 0 connections for the off start and for the local-build start. The merged file (merge 1d5cdbef) equals the file of that run.

## Phase 10: Packaged runs (`Local: package`)

Run `bun test ./tests/windows/tools-packaged.test.ts` with `ARBARETO_APP_DIR` set to the app copy.

Note 2026-12-20: the shipped US1 smoke file is `tests/windows/command-log-packaged.test.ts` (T055). `tools-packaged.test.ts` does not exist; it stays the file of the 0.1.9 stories. Closed 2026-12-25: the file exists (22f79e0d).

- [ ] T052 [US2] Packaged terminal cases: each of the four choices starts its program for a disposable repository. The CIM `Win32_Process` record shows the image path, the command line, and the parent. A missing program gives `PROGRAM_MISSING` within 1 s. End each process by PID (SC-004). Depends on T030.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-24: `tests/windows/tools-packaged.test.ts` holds the cases (22f79e0d). PowerShell and Git Bash are green in the Windows Sandbox, app copy of 1d5cdbef. The missing-program case is red. Open: that case, Windows Terminal, and PowerShell 7. The Sandbox does not have the last two programs.
  - Status 2026-12-25: the PowerShell, Git Bash, and missing-program cases are green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, Windows Terminal, and PowerShell 7.
  - Status 2026-12-25: the PowerShell, Git Bash, and missing-program cases are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The missing program showed after 78 ms. Open: Windows Terminal, PowerShell 7, and T030.
  - Status 2026-12-25: the case now measures the click to the process start against 1 s (96f0b5a9). The Windows Sandbox gave 28 to 45 ms for PowerShell and Git Bash. Its times do not count. Open: Windows Terminal, PowerShell 7, the time on the host, and T030.
  - Status 2026-12-26: Git Bash is green on the host with app copy `381ff44a26b4…`: at most 20 ms against 1 s. On the host with app copy `ca00c2d8…`, three cases are green. They are PowerShell (20 ms), PowerShell 7 (40 ms), and the missing program (64.2 ms). Open: Windows Terminal, because one already runs on this PC.
  - Status 2026-12-26: app copy `381ff44a26b4…`: PowerShell, Git Bash, and the missing program are green in the Windows Sandbox. PowerShell 7 is green on the host: 57 ms cold and at most 48 ms warm. Open: only Windows Terminal, in the user's session.
  - Status 2026-12-28: attended session, app copy `381ff44a26b4…` of 7f713d73, tests of 2c93cf5e. "Open terminal" in the Repository menu opened a Windows Terminal tab. The user saw the tab and confirmed it. In both runs, the watch of the script printed no `wt.exe` line. So no session has a record of the image path, the command line, and the parent for Windows Terminal. Not ticked: the task asks for that record. Its time against 1 s is also open (T058).
  - Status 2026-12-28: the user saw that "Windows Terminal" opened a terminal tab in the attended session. No process record holds the image path and the command line. The start time of Windows Terminal is not measured. The PowerShell, Git Bash, and missing-program cases are green on app copy `163b9e82…` (902692b8, Windows Sandbox, 100% text). The file `tests/windows/tools-packaged.test.ts` gave 5 pass, 0 fail, 3 skip. The skips are Windows Terminal, PowerShell 7, and T053 (Open in Explorer). Open: the technical record of Windows Terminal, and of PowerShell 7 on this build. Target: the next version.
- [x] T053 [US2] Packaged Open in Explorer case: a new Explorer window for the folder, closed by PID or window handle after the check. Depends on T030.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-24: the case is in `tests/windows/tools-packaged.test.ts` (22f79e0d). It skips in the Windows Sandbox, because the desktop shell belongs to another user. Open: an attended run.
  - Done 2026-12-26: host desktop session, app copy `381ff44a26b4…` of 7f713d73: the Explorer case is green. The request takes 431.2 ms cold and at most 478.6 ms warm against 1 s.
- [x] T054 [US3] Packaged font cases through CDP `getComputedStyle`: message box, diff line, ID cell, after Apply and after a restart (SC-005). Add the full IME evidence of constitution VI for the font name field: an `Input.imeSetComposition` composition with Enter applies nothing until the composition ends. Control mutation: apply on any Enter keydown. Depends on T034.
  - Open 2026-12-11: needs a packaged run.
  - Moved to 0.1.9 (user decision 2026-12-16): the IME evidence for the font name field. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The font cases stay open.
  - Correction 2026-12-20: no 0.1.8 waiver is needed for the font name field. US3 is 0.1.9, so the field does not ship in 0.1.8. The waiver under T055 covers the shipped panel. Target: 0.1.9.
  - Status 2026-12-24: the cases are in `tests/windows/tools-packaged.test.ts` (22f79e0d). The font case is red in the Windows Sandbox, app copy of 1d5cdbef. The cause has no record here. Open: the cause, a green run, and the control.
  - Status 2026-12-25: the font case is green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the control.
  - Done 2026-12-25: the font case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail. The control applies the name on each Enter, and it turned the case red (2026-12-25).
- [x] T055 [US1] Packaged command log case: panel with 1,000 records, first paint budget, status refresh at the 001 SC-005 targets with the panel open, Save as… to a scratch path, and no new file in the profile folder (SC-002, SC-003). Depends on T022.
  - Open 2026-12-11: needs a packaged run.
  - Note 2026-12-11 (save size): add a packaged Save as… of a 2 to 8 MiB text. Compare the saved file bytes with the sent UTF-8 bytes, and measure the time from Save to the done text. Depends on the T020 request bound.
  - Note 2026-12-15 (smoke part, not the full task): `tests/windows/command-log-packaged.test.ts` opens the panel with F10 and View, finds the commit row with the service argv, and checks one Tab stop with roving focus, Ctrl+C, Escape, Clear, and Close. Run on the local scratch app copy: 1 pass, 0 fail. Control (Clear does not send `clearCommandLog`): 0 pass, 1 fail at the `readCommandLog` step after Clear. Open: the 1,000-record panel, the first paint budget, the status refresh, and Save as….
  - Update 2026-12-16: the smoke part `tests/windows/command-log-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. The 018 remainders of this kind moved to 0.1.9 (user decision 2026-12-16): contrast, forced colors, both densities, and both themes (T057), and the IME evidence (T054). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The open parts of this task stay open.
  - Gate (2026-12-16/17): the smoke part passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. The open parts stay open.
  - Status 2026-12-20: the 1,000-record panel, the first paint budget, the status refresh, and Save as… did not run before the 0.1.8 release. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the command log case is green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Status 2026-12-25: correction. `command-log-packaged.test.ts` is green (1 pass) on the app copy of 0795ae82, but it covers only the keys, the copy, and Clear. Open: the 1,000 records with the paint budget, the status refresh, Save as…, and the profile folder check. These parts have no packaged case.
  - Status 2026-12-25: the packaged cases exist (e916a7bf, 7036d684, 6e09b605, 42c1316b). They are green in the Windows Sandbox on app copy `ca00c2d8…`, but not for the paint budget. They cover the keys, the status refresh with 1,000 records, Save as…, and the profile folder. A saved text of 2,462,646 bytes took 727 ms. A control build that drops the first saved row turned both save cases red. The password check has no control of its own.
  - Status 2026-12-25: open: the first paint of 1,000 records within 100 ms on a quiet PC. The Windows Sandbox gave 535 ms cold and 602 ms in the slowest warm run. Its times do not count.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`. The first paint of 1,000 records takes 365.4 ms cold and at most 318.7 ms warm. The budget is 100 ms. The user accepted this miss on 2026-12-26. The status refresh meets its targets (p95 at most 32 ms, longest task 96 ms). The other cases are green in the Windows Sandbox on this copy (3 pass).
  - Done 2026-12-26: accepted by the user on 2026-12-26. The first paint of 1,000 records takes 365.4 ms cold and at most 318.7 ms warm (100 ms). Repair planned after 0.1.9.
- [x] T056 [US6] Packaged no-network run of T051 on the app copy. Depends on T050, T051.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-24: the T051 test is green in the Windows Sandbox on an app copy. This task waits for T050.
  - Status 2026-12-25: the T051 case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail. This task waits only for T050.
  - Status 2026-12-26: T050 is done. `src` changed after the packaged run on `ca00c2d8…`. Open: the rerun on the new app copy.
  - Done 2026-12-26: the T051 case is green on app copy `381ff44a26b4…` (7f713d73, Windows Sandbox build 26100.10251): 1 pass, 0 fail. The app opened no connection with the setting off, and none as a local build with the setting on.
- [x] T057 Packaged accessibility run for every new control: keyboard, names, contrast, forced colors, both densities, both themes (SC-009). Depends on T022, T030, T034, T037, T044, T050.
  - Open 2026-12-11: needs a packaged run.
  - Moved to 0.1.9 (user decision 2026-12-16): contrast, forced colors, both densities, and both themes. Keyboard and names stay open.
  - Status 2026-12-20: the moved checks follow the user decision 2026-12-16, commit 8a773c2d (forced colors, themes, densities, contrast for 016 to 027). Keyboard and names did not run before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the access case of `tests/windows/tools-packaged.test.ts` (22f79e0d) is green in the Windows Sandbox, app copy of 1d5cdbef. This task waits for T030, T044, and T050.
  - Status 2026-12-25: the access case is green again in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Status 2026-12-25: the access case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail. This task waits only for T030, T044, and T050.
  - Status 2026-12-26: T030, T044, and T050 are done. `src/frontend` changed after the packaged run on `ca00c2d8…`. Open: the rerun on the new app copy.
  - Done 2026-12-26: the access case is green on app copy `381ff44a26b4…` (7f713d73, Windows Sandbox build 26100.10251). It is also green in the real Windows contrast theme: 32 texts, each at least 4.5:1.
- [ ] T058 Packaged budget run for every row of plan.md "Budgets". Record misses as failures. Depends on T052 to T056.
  - Open 2026-12-11: needs a packaged run.
  - Decided 2026-12-11: the user approved the plan.md "Budgets" values as stated. The packaged run is still needed.
  - Status 2026-12-20: the US1 budget rows are not verified in 0.1.8 (research.md R11). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the rows of "Budgets" against the existing files. Measured by a file: record append and heap growth (`command-log-time.test.ts`). The first paint of 1,000 records and the status refresh are in the SC-002 and SC-003 case of `command-log-packaged.test.ts`. The 10 s end of the update check is in `update-check.test.ts` (deadline cases).
  - Not measured by any file: (1) the poll read with 50 new records. (2) The terminal or Explorer start within 1 s. The T052 cases of `tools-packaged.test.ts` only wait for the process. (3) The font change within 100 ms. The T054 case reads the fonts but no time. (4) The long tasks of an update check. A local build starts no check, so only a preview build can show them.
  - Smallest addition: (1) one case in `command-log-time.test.ts`: `read(950)` on a log of 1,000 records takes at most 5 ms. (2) In T052, the creation time of the process against the click time. In T053, the time to the new window. (3) The time to the first frame with the new font, and the long tasks, in T054. (4) A long-task record in the T051 case of `no-network.test.ts`, on a preview build.
  - Status 2026-12-25: each row of "Budgets" now has a measurement (96f0b5a9, 42c1316b). The poll read is in `command-log-time.test.ts`. The terminal and Explorer start are in the T052 and T053 cases. The font change and its long tasks are in the T054 case. The update check is in the T051 case of `no-network.test.ts`. That case checks no budget. It prints the time and the long tasks, and only on a preview build.
  - Status 2026-12-25: open: every time on a quiet PC, T053, Windows Terminal, PowerShell 7, and the update check on a preview build. In the Windows Sandbox, the font change took 78 to 86 ms with no long task. Its times do not count.
  - Status 2026-12-26: poll read, append, and heap growth meet the budgets on a quiet PC (T016). Append p95 0.0056 ms, poll read at most 0.0609 ms, heap growth 659,506 bytes.
  - Status 2026-12-26: on a quiet PC, Git Bash starts within 20 ms (app copy `381ff44a26b4…`). On app copy `ca00c2d8…`, Open in Explorer took at most 387.1 ms against 1 s. The font change took at most 26.9 ms against 100 ms, with no long task. The first paint of the command log is missed (T055). The user accepted this miss on 2026-12-26. Open: T053, Windows Terminal, and the update check on a preview build.
  - Status 2026-12-26: accepted by the user on 2026-12-26: the first paint of the command log (T055). Repair planned after 0.1.9. Open: T053, Windows Terminal, and the update check on a preview build.
  - Status 2026-12-26: app copy `381ff44a26b4…`, host. PowerShell 7 starts within 57 ms. Open in Explorer takes at most 478.6 ms against 1 s. T053 and T056 are done.
  - Status 2026-12-26: the update check has no time from any build. A local build starts no check. No record of 0.1.8 holds one, and `update-check.ts` changed after 0.1.8. `update-check.test.ts` covers only the 10 s end. Open: Windows Terminal (T052), and the T051 case of `no-network.test.ts` on a preview build of 0.1.9.
  - Status 2026-12-28: the attended session of T052 gave no start time for Windows Terminal. Open: that time (T052), and the T051 case of `no-network.test.ts` on a preview build of 0.1.9.
  - Status 2026-12-29: the T051 case ran on the installed programs of the 0.1.9 dry-run installer (channel `preview`), in the Windows Sandbox. 1 pass, 0 fail. With the setting off, no connection. With the setting on, one connection, and the check ended in 62 ms with `NETWORK`, because the test listener closes at once. No main-thread task was longer than 50 ms. The time of a real GitHub answer has no record. Open: the start time of Windows Terminal, with T052. Target: the next version.

## Phase 11: WSL (`Local: WSL`)

- [x] T059 [US1] [US2] [US5] `tests/wsl/tools-wsl.test.ts`: the command log records the Linux Git arguments, Open terminal starts `wsl.exe` with the distro and the Linux folder (injected start), and Create pull request gives the same URL as the Windows copy (SC-010). Depends on T018, T029, T042.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: `tests/wsl/tools-wsl.test.ts` does not exist. The command log part of SC-010 is not verified in 0.1.8 (spec.md scope note 2026-12-20). Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-25: `tools-wsl.test.ts` is green in `Ubuntu-26.04` with Git 2.55.0 (1 pass, 36963584). Three controls turn it red: Git, folder, and URL. T042 is still open for the probe of T010 on the minimum Git version.

## Phase 12: Close

- [x] T060 Update README "Features" and CHANGELOG with the user-visible changes only. Depends on T058, T059.
  - Open 2026-12-11: needs T058 and T059.
  - Status 2026-12-20: the 0.1.8 part is done: CHANGELOG.md 0.1.8 line 21 and README.md line 55 list the command log. The 0.1.9 part is open.
  - Status 2026-12-25: CHANGELOG.md 0.1.9 and README.md name the 0.1.9 tools, the text settings, and the update check. Open: T058.
  - Status 2026-12-26: the user approved the release notes of 0.1.9 (user decision 2026-12-26). Open: T058.
  - Done 2026-12-29: README.md and CHANGELOG.md name the changes of this feature. The open part of T058 changes neither text.
- [x] T061 Run `/speckit-analyze` and fix CRITICAL and HIGH findings. Depends on T060.
  - Open 2026-12-11: needs T060.
  - Status 2026-12-25: the analyze ran on the code of 27632ea7, and its document findings are corrected. Open: T060.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. After T060, only this record closes.
  - Status 2026-12-25: ten `src` files changed between 27632ea7 and 0795ae82. They were checked against the documents of 001, 004, 023, and 027, and the documents are corrected. No code contradicts them. So the analyze holds for the release code. Open: T060.
  - Done 2026-12-29: a consistency check of the records up to 945782b9 found no CRITICAL or HIGH finding.
- [x] T062 Dispatch `reviewer` for the batch: ponytail-review, correctness, security (redaction, URL check, process start), heuristics, and `web-design-guidelines` for UI. Depends on T061.
  - Open 2026-12-11: needs the independent review.
  - Status 2026-12-20: a post-release review of v0.1.7..v0.1.8 ran on the 018 code (research.md R11; report in local scratch review-0118/018-027.md). It did not check the `update-check.ts` body beyond the early review, the test bodies, or the `DockedPanel` focus return. Not ticked. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-20 (follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md) read `src/git-service/update-check.ts`, `src/contracts/update-check.ts`, and `src/frontend/components/docked-panel.tsx` in full, with the `DockedPanel` focus return (research.md R11). Still not read for a tick: the test bodies. T062 stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, the test bodies included (research.md R11). 05da502b adds the missing tests of the command log (T021). The analyze run of T061 is still open.
- [x] T063 Run `/speckit-converge`. Depends on T062.
  - Open 2026-12-11: needs T062.
  - Done 2026-12-25: the converge ran on the code of 27632ea7. It found no missing work outside the open tasks. T062 is done.
- [x] T064 [US1] Nit from the post-release review (local scratch review-0118/018-027.md, nit 4, `web-design-guidelines`): `src/frontend/tools/CommandLogPanel.tsx:63-67` builds the HH:MM:SS Time column by hand, but the background fetch line uses `Intl` (`BackgroundFetchStatus.tsx:23`). Smallest fix: `new Intl.DateTimeFormat(undefined, { timeStyle: "medium" })`, if plan.md D3 allows a locale format; else record the reason to keep it. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: plan.md D3 names no time format, so the locale format is allowed. `command-log-panel.test.tsx` is green. Control: a short fixed format turns the T064 case red. Each file came back by SHA-256.
- [x] T065 [US6] Nit from the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md), nit 5: the releases request in `src/git-service/update-check.ts:71` has no `per_page`, so GitHub returns 30 releases. With 30 newer pre-releases or non-matching tags on a stable build, the check does not see the newest stable release and gives `upToDate`. No 0.1.8 caller exists. Smallest fix: add `?per_page=100`, with one test. Spec: FR-032, FR-033. Target: 0.1.9.
  - Correction (2026-12-20, orchestrator default 2026-12-20; local scratch analyze-0118b/018-tools-integration.md, N1): the fix above is not enough. Rule: the releases request reads every page of the list (GitHub `Link` header `rel="next"`, with a page bound), or the check ends with a typed unknown result when the list is incomplete. The check never gives `upToDate` without proof that it saw every release (CLAUDE.md "No heuristics"). A plain `?per_page=100` keeps the same defect at 100 releases. Add the full-page case to the test.
  - Done 2026-12-22: a list with an unread page and no newer release gives `TOO_LARGE`, never `upToDate`. `update-check.test.ts` is green. Control: no next-page check turns the full-page case red. Each file came back by SHA-256.

## Dependencies and parallel work

- Phase 1 first. T005 gates every frontend implementation task (T022, T030, T034, T037, T044, T050).
- Phase 2 probes run in parallel. Their dependent tasks name them.
- Phase 3 before every implementation task.
- Phases 4 to 9 are independent of each other after Phase 3, except the shared settings file `src-tauri/src/settings.rs`: T029, T032, and T048 change it in that order. Run one implementer at a time.
- Phases 10 and 11 run alone on the host.
- Note 2026-12-20: T064 (post-release nit, 0.1.9) and T065 (follow-up nit, 0.1.9) need no other open task.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T013, T015, T017, T018 |
| FR-003 | T014, T017, T055 |
| FR-004 to FR-007 | T019 to T022, T064 |
| FR-008 | T015, T059 |
| FR-009 | T016, T055, T058 |
| FR-010, FR-016 | T025, T026, T029, T030 |
| FR-011 to FR-014 | T006 to T008, T023, T027, T052, T059 |
| FR-015 | T009, T024, T028, T053 |
| FR-017 to FR-020 | T031 to T034, T054 |
| FR-021 to FR-023 | T035 to T037 |
| FR-024 to FR-029 | T010, T038 to T044, T059 |
| FR-030 to FR-035 | T045 to T051, T056, T065 |
| FR-036 | T001, T005, every DOM test task |
| FR-037 | T057 |
| FR-038 | T023, T024, T027, T028 (Windows code in `src-tauri/src/` only), T062 |
| SC-001 to SC-003 | T013 to T016, T055 |
| SC-004 | T052 |
| SC-005 | T054 |
| SC-006 | T035 |
| SC-007 | T038, T039 |
| SC-008 | T045, T051, T056 |
| SC-009 | T057 |
| SC-010 | T059 |

## Implementation strategy

MVP: Phases 1 to 5 (command log, terminal, Explorer). Note 2026-12-15 (user decision): 0.1.8 ships the command log only. Terminal and Explorer move to 0.1.9. Then fonts, pull request, update check, and the proxy key in any order (0.1.9). Packaged and WSL runs close the feature.
