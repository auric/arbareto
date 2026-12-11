---

description: "Task list for the Auto-fetch feature"
---

# Tasks: Auto-fetch

**Input**: Design documents from `specs/027-auto-fetch/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-008) and plan.md D9 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: Phase 1 is WP0 (documents, mockup, user review). Phase 2 holds the probes. Phase 3 holds the contracts. Phases 4 to 7 hold one user story each. Phases 8 and 9 hold the packaged and WSL runs. Phase 10 closes the feature.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group.
- **[Story]**: The user story of spec.md (US1 to US4).
- **Agents**: `implementer` for service, contracts, and Rust tasks. `frontend-implementer` for React tasks. `reviewer` for T050.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. A skip never counts as a pass.
- **Mockup gate**: every frontend implementation task depends on T005. It starts only after the user reviewed the T004 boards.
- **Portability**: shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository or the user's configuration. Remotes are local only: bare repositories, a local HTTP server, and a local SSH server. No test uses an outside network.
- A test that asserts a refusal, a skip, or a pause asserts its code or reason, never a message text.
- `tests/groups.json` is shared. Only T002 edits it.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy. No task installs or replaces the installed package.
- Every process that a test starts (servers, app copies, slow remotes) ends by PID before the test ends. Each wait has a timeout.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.

---

## Phase 1: WP0 — documents, notes, mockup, and user review

- [x] T001 Check that `.specify/feature.json` selects `specs/027-auto-fetch` and that spec.md, plan.md, research.md, data-model.md, contracts/operations.md, and quickstart.md agree on codes, reasons, bounds, and texts. Fix differences in these files only.
- [x] T002 Add each new test file of this feature to `serial` or `parallel` of `tests/groups.json`. The file has no named groups. The group names in later tasks name these files: `autofetch-contracts` is `tests/contracts/autofetch.test.ts`, `autofetch-service` is `tests/git/autofetch-*.test.ts`, and the other names are the shell, DOM, Windows, and WSL files of their tasks.
- [ ] T003 Add the dated notes of plan.md D8 to `specs/003-remote-sync/spec.md` (FR-041, FR-003), `specs/001-desktop-qualification/spec.md` (FR-051), `specs/003-remote-sync/contracts/operations.md` (Δ11), and `specs/001-desktop-qualification/contracts/operations.md` (§6). Remove no earlier text.
- [ ] T004 Build the static HTML mockup boards B1 and B2 of plan.md with sample data marked as sample. Change no code.
- [ ] T005 User review of T004 and of plan.md "Product questions" P1 to P9. Record the answers in spec.md Clarifications and plan.md. Depends on T004.

## Phase 2: Probes (research.md)

- [ ] T006 [P] `Local: Windows` Probe P1 in `tests/git/autofetch-probes.test.ts`: local HTTP server with Basic auth, a marker askpass in `GIT_ASKPASS`, `-c credential.interactive=never`. Record `OBSERVATION` lines in research.md R3.
- [ ] T007 [P] `Local: package` Probe P2 in `tests/windows/autofetch-gcm.test.ts`: real GCM of the selected Git, local HTTPS server, `GCM_INTERACTIVE=never`, window enumeration of the process tree. Skip with a capability reason when GCM is absent. Record in R3.
- [ ] T008 [P] `Local: Windows` Probe P3 in `tests/windows/autofetch-ssh.test.ts`: local OpenSSH server, unknown host key and passphrase key, `SSH_ASKPASS_REQUIRE=never`, marker askpass, window enumeration. Record `ssh -V` and results in R5.
- [ ] T009 [P] Probe P4 in `tests/git/autofetch-url.test.ts`: the R4 vectors with real local remotes and `GIT_TRACE=1`. Record in R4.
- [ ] T010 `Local: Windows` Probe P5 in `tests/windows/autofetch-yield-probe.test.ts`: 200 yields at random times against a slow local remote. Record the lock-file count in R6 and update plan.md P7. Depends on T031.

## Phase 3: Contracts (contracts/operations.md)

- [ ] T011 Write failing contract tests and golden vectors in `tests/contracts/autofetch.test.ts` for Δ1 to Δ7: `setBackgroundTarget`, event `backgroundFetch`, `setBackgroundFetch`, `networkFacts`, `background: true` in `started`, policy `background`, wrapper mode `background`, and the limits. Rust schema check in `src-tauri/src/schema.rs` reads the new vectors.
- [ ] T012 Implement the contracts in `src/contracts/operations.ts`, `src/contracts/envelope.ts`, `src/contracts/channel.ts`, `src/contracts/limits.ts`, and `src/contracts/git-environment.json`. Run `bun run export:schemas`. Depends on T011.
- [ ] T013 Verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`. Control mutation: remove `SSH_ASKPASS_REQUIRE` from the `background` policy; `test:contracts` turns red. Depends on T012.

## Phase 4: User Story 1 — Turn on background fetch (P1)

### Tests (write first)

- [ ] T014 [P] [US1] `Local: Rust` Failing shell tests in `src-tauri/src/settings.rs`: defaults, range refusal 4 and 1,441, missing fields, unknown value.
- [ ] T015 [P] [US1] Failing service tests in `tests/git/autofetch-schedule.test.ts` with an injected clock and real local remotes: off starts no process; first run one interval after activation; a user Fetch end resets `due`; slot held gives `silent`; Default remote equals 003 `defaultRemote`; All remotes equals the 003 fetch-all remote list; each remote gets its own review and run; the data-model §2 next-attempt table for every outcome; `silent` runs when the slot is free.
- [x] T016 [P] [US1] Failing argv vector test next to `src/git-service/sync-commands.ts` for the Δ5 argv, with `--no-auto-maintenance` and `-c credential.interactive=never`.
- [ ] T017 [P] [US1] Failing DOM tests next to `src/frontend/settings/BackgroundFetchPage.tsx`: page order after "SSH", switch off by default, minutes field range refusal text from plan.md, Remotes radio group, controls unavailable while off, keyboard order. Depends on T005.

### Implementation

- [ ] T018 [US1] `Local: Rust` Implement the settings fields and `setBackgroundFetch` in `src-tauri/src/settings.rs`. Depends on T014, T012.
- [ ] T019 [US1] Implement the schedule of plan.md D2 and the remote selection in `src/git-service/background-fetch.ts`. Depends on T015, T012.
- [ ] T020 [US1] Implement the Δ5 argv in `src/git-service/sync-commands.ts` and the `background: true` sync path without the `pageant` step and the stall notice. Depends on T016, T019.
- [ ] T021 [US1] Implement `BackgroundFetchPage.tsx` and its entry in `SettingsView.tsx` `APP_PAGES`. Depends on T017, T018.
- [ ] T022 [US1] Verification: `bun run test:fast`, group `autofetch-service`, `autofetch-dom`, `cargo test --locked`. Control mutation: count `due` from the start of the fetch; the reset case turns red. Depends on T018 to T021.

## Phase 5: User Story 2 — No prompt in the background (P1)

### Tests (write first)

- [ ] T023 [P] [US2] `Local: Rust` Failing tests in `src-tauri/src/git_env.rs`: policy `background` sets exactly `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `SSH_ASKPASS_REQUIRE=never` over hostile input; `no_policy_sets_or_removes_authentication_variables` keeps every other policy.
- [ ] T024 [P] [US2] Failing gate tests in `tests/git/autofetch-gate.test.ts`, one real repository per reason: `trust` (no approval, also changed approval), `review`, `helper` (absolute path, arguments, `!` snippet, `credential.<url>.helper`), allowed helpers pass, `remote-helper` (both forms), `scheme`, `ssh-program` (`core.sshCommand`, `GIT_SSH`, `GIT_SSH_COMMAND`), `putty`, `git-proxy`. Each asserts the reason and zero started `fetch` processes, and no trust prompt request.
- [ ] T025 [P] [US2] Failing tests in `tests/git/autofetch-redaction.test.ts`: a helper value with a token is redacted in the result, the line, and the diagnostics.

### Implementation

- [ ] T026 [US2] `Local: Rust` Implement policy `background` in `src-tauri/src/git_env.rs` and `src/contracts/git-environment.json`. Depends on T023, T013.
- [ ] T027 [US2] Implement the gate of plan.md D3 in `src/git-service/background-fetch.ts`. Depends on T024, T025, T019, T006, T009.
- [ ] T028 [US2] Verification: groups `autofetch-service`, `autofetch-shell`. Control mutation: accept every helper value; the `helper` cases turn red. Second control mutation: treat scp-like URLs as local; the `ssh-program` scp case turns red. Depends on T026, T027.

## Phase 6: User Story 3 — User actions never wait (P1)

### Tests (write first)

- [ ] T029 [P] [US3] Failing service tests in `tests/git/autofetch-yield.test.ts` with a slow local remote (an `uploadpack` wrapper that waits, trust approved in the test): a user mutation during the fetch starts within 5 s and gets no `BUSY`; the reference listing equals a fresh `for-each-ref`; the marker resolves; a tree that does not end in 5 s (injected) gives `BUSY` reason `yield`; a user Fetch and a Pull also make it yield; the result is `stopped`; no stall notice shows after 15 s without output (FR-016); a stale review token after the yield gives `STALE_REVIEW` for the next background run, never a write.
- [ ] T030 [P] [US3] `Local: Rust` Failing shell tests in `src-tauri/src/close.rs` and the yield event module: `BackgroundFetch` is not in the close list; the holder creates the event before it takes the mutex and closes it after the release; a failed take closes the event; a set event sends `yield`; a user `started` with no event gives `busy`; `WAIT_ABANDONED` counts as taken.

### Implementation

- [ ] T031 [US3] Implement the same-instance yield of plan.md D5 in the service mutation entry. Depends on T029, T020.
- [ ] T032 [US3] `Local: Rust` Implement the Δ4 named event, the wait, and the close rule in `src-tauri/src/`. Depends on T030, T012.
- [ ] T033 [US3] Verification: groups `autofetch-service`, `autofetch-shell`. Control mutation: remove the background check in the mutation entry; the yield test gets `BUSY` and turns red. Depends on T031, T032.

## Phase 7: User Story 4 — Metered and hidden (P2)

### Tests (write first)

- [ ] T034 [P] [US4] `Local: Rust` Failing tests in `src-tauri/src/network.rs` with injected facts: each row of data-model §3 cost reasons, null profile, failed call gives `cost-unknown`, non-Windows gives `unsupported`.
- [ ] T035 [P] [US4] Failing service tests in `tests/git/autofetch-schedule.test.ts`: `hidden` sets `waitVisible` and runs on restore; each pause shows its reason; `hidden` shows no line.
- [ ] T036 [P] [US4] Failing DOM tests next to the status line component: every plan.md status text, singular and plural, Details view, `role="status"`, no focus move, the replacement of the earlier line. Depends on T005.

### Implementation

- [ ] T037 [US4] `Local: Rust` Implement `src-tauri/src/network.rs` (research R8) with the `windows` crate feature `Networking_Connectivity`, and the window-state facts. Confirm the Tauri window calls. Run `cargo check --locked`; if Cargo.lock changes, regenerate and keep it with the change. Record the feature in research.md R8. Depends on T034.
- [ ] T038 [US4] Implement the pause rules and the window-restore path in `background-fetch.ts`. Depends on T035, T037.
- [ ] T039 [US4] Implement the status line and Details in `src/frontend/app/`. Depends on T036, T019.
- [ ] T040 [US4] Verification: groups `autofetch-service`, `autofetch-shell`, `autofetch-dom`. Control mutation: accept cost type `fixed`; its case turns red. Depends on T037 to T039.

## Phase 8: Packaged runs (`Local: package`)

- [ ] T041 `Local: package` IME evidence for the minutes field: a CDP composition in the field applies no value and starts no action (constitution VI). Control mutation: apply on `input` during composition; the case turns red.
- [ ] T051 `Local: package` Probe P7 (null profile) and probe P8 (Pageant window) of research.md. Record results in R8 and R5.
- [ ] T042 `Local: package` SC-001: 60 minutes with the setting off, CIM process records of the app tree. Zero `git fetch` and zero `ls-remote` processes.
- [ ] T043 `Local: package` SC-002: the US2 matrix with window enumeration of every process in the fetch tree. Depends on T007, T008, T028.
- [ ] T044 `Local: package` SC-003 and probe P6: 20 yields in one instance and 20 across two app copies. Record in research.md R6. Depends on T033.
- [ ] T045 `Local: package` SC-006 and plan.md "Budgets": renderer long tasks, line latency, gate reads, yield median, network facts time. A missed budget stays a failure.
- [ ] T046 `Local: package` Accessibility: keyboard, names, contrast, forced colors, both densities on B1 and B2 states.

## Phase 9: WSL (`Local: WSL`)

- [ ] T047 `Local: WSL` Failing then green tests in `tests/wsl/autofetch.test.ts`: wrapper mode `background` exports exactly the three values; gate reasons `ssh-program`, `helper` (the `/mnt/c` GCM path), `trust`; a yield in a WSL repository; the host cost fact applies. Control mutation: drop `GCM_INTERACTIVE` from the export; its case turns red. Depends on T028, T033, T038.

## Phase 10: Close

- [ ] T048 Update README "Development" only if a new verified command exists. Update the user-visible changelog entry for the next version.
- [ ] T049 Run `/speckit-converge` and fix the gaps it finds.
- [ ] T050 Independent review by `reviewer` of the whole diff: correctness, security (no prompt, no credential in logs), heuristics, and over-engineering. Record findings in this feature's artifacts.

## Dependencies and parallel work

- Phase 1 first. T005 gates T017, T021, T036, T039.
- Phase 2 probes run in parallel, except T010, which runs after T031 (Phase 6) because it needs the yield. T027 depends on T006 and T009. T043 depends on T007 and T008.
- Phase 3 before Phases 4 to 7.
- US1 before US2 and US3 (the schedule and the sync path). US4 needs only the schedule.
- Phases 8 and 9 after the stories. Phase 9 runs alone on the host.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 to FR-003 | T014, T017, T018, T021, T042 |
| FR-004, FR-005, FR-007 | T015, T019, T022 |
| FR-006 | T016, T020 |
| FR-008, FR-009 | T024, T027 |
| FR-010, FR-011 | T006, T007, T008, T023, T026, T043 |
| FR-012 to FR-015 | T009, T024, T025, T027 |
| FR-016, FR-017 | T020, T029 |
| FR-018 to FR-020 | T010, T029 to T033, T044 |
| FR-021 to FR-023 | T034, T035, T037, T038, T051 |
| FR-024 to FR-026 | T036, T039, T045 |
| FR-027 | T025 |
| FR-028 | T047 |
| SC-001 to SC-008 | T042, T043, T044, T029, T040, T045, T028, T047 |

## Implementation strategy

Ship US1 and US2 together: a schedule without the gate breaks the no-prompt decision. US3 must land before the setting is available to users. US4 completes the network rules. Until US4 lands, the setting stays unavailable on every platform.
