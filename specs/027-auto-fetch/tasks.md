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
- **Mockup gate**: every frontend implementation task depends on T005. It starts only after the user reviewed the T004 boards. Open since 2026-12-14: T005 is done.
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

- [ ] T001 Check that `.specify/feature.json` selects `specs/027-auto-fetch` and that spec.md, plan.md, research.md, data-model.md, contracts/operations.md, and quickstart.md agree on codes, reasons, bounds, and texts. Fix differences in these files only.
  - Reopened 2026-12-11: contracts/operations.md Δ1 to Δ4 name the `signal` frame, the `event` frame, `setBackgroundTarget`, the busy reason `yield`, and the `available` field, and close G1 and G2. data-model.md §1 maps the file keys to the contract fields. §4 adds `value`. §5 adds the no-profile rule and the `READ_DEADLINE_MS` bound.
- [x] T002 Add each new test file of this feature to `serial` or `parallel` of `tests/groups.json`. The file has no named groups. The group names in later tasks name these files: `autofetch-contracts` is `tests/contracts/autofetch.test.ts`, `autofetch-service` is `tests/git/autofetch-*.test.ts`, and the other names are the shell, DOM, Windows, and WSL files of their tasks.
- [ ] T003 Add the dated notes of plan.md D8 to `specs/003-remote-sync/spec.md` (FR-041, FR-003), `specs/001-desktop-qualification/spec.md` (FR-051), `specs/003-remote-sync/contracts/operations.md` (Δ11), and `specs/001-desktop-qualification/contracts/operations.md` (§6). Remove no earlier text.
  - Open 2026-12-11: no test covers this task. The test queue did not check the notes.
  - Note 2026-12-14: the five notes are in place. The task stays open until the orchestrator review of the notes.
- [x] T004 Build the static HTML mockup boards B1 and B2 of plan.md with sample data marked as sample. Change no code.
  - Open 2026-12-11: needs the mockup work.
  - Done 2026-12-11: four boards for B1 and B2 in the local scratch mockup files. Recorded 2026-12-14.
- [x] T005 User review of T004 and of plan.md "Product questions" P1 to P9. Record the answers in spec.md Clarifications and plan.md. Depends on T004.
  - Open 2026-12-11: needs the user review.
  - Decided 2026-12-11: the user approved P1 to P9 and the spec.md Clarifications as recommended. Records: spec.md Clarifications, plan.md "Product questions" and "Budgets". The T004 mockup review stays open, so the mockup gate stays closed.
  - Done 2026-12-14: the user approved the T004 boards on 2026-12-11 (user decision 2026-12-11, local scratch mockup review). plan.md "Texts" and D7 hold the approved texts and answers. The mockup gate is open.

## Phase 2: Probes (research.md)

- [ ] T006 [P] `Local: Windows` Probe P1 in `tests/git/autofetch-probes.test.ts`: local HTTP server with Basic auth, a marker askpass in `GIT_ASKPASS`, `-c credential.interactive=never`. Record `OBSERVATION` lines in research.md R3.
  - Open 2026-12-11: `tests/git/autofetch-probes.test.ts` does not exist. The test queue did not run probe P1.
- [ ] T007 [P] `Local: package` Probe P2 in `tests/windows/autofetch-gcm.test.ts`: real GCM of the selected Git, local HTTPS server, `GCM_INTERACTIVE=never`, window enumeration of the process tree. Skip with a capability reason when GCM is absent. Record in R3.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
- [ ] T008 [P] `Local: Windows` Probe P3 in `tests/windows/autofetch-ssh.test.ts`: local OpenSSH server, unknown host key and passphrase key, `SSH_ASKPASS_REQUIRE=never`, marker askpass, window enumeration. Record `ssh -V` and results in R5.
  - Open 2026-12-11: needs a Windows host run of `tests/windows`. The test queue did not run it.
- [x] T009 [P] Probe P4 in `tests/git/autofetch-url.test.ts`: the R4 vectors with real local remotes and `GIT_TRACE=1`. Record in R4.
  - Evidence 2026-12-11: queue run r2 on committed tree 611970f4: 1 pass, 0 fail; 15 `OBSERVATION T009` lines, each class equals the Git trace; ORIGIN in the feature worktree. research.md R4 holds the result. Probe task: no control.
- [ ] T010 `Local: Windows` Probe P5 in `tests/windows/autofetch-yield-probe.test.ts`: 200 yields at random times against a slow local remote. Record the lock-file count in R6 and update plan.md P7. Depends on T031.
  - Open 2026-12-11: needs a Windows host run of `tests/windows` and T031.

## Phase 3: Contracts (contracts/operations.md)

- [ ] T011 Write failing contract tests and golden vectors in `tests/contracts/autofetch.test.ts` for Δ1 to Δ7: `setBackgroundTarget`, event `backgroundFetch`, `setBackgroundFetch`, `networkFacts`, `background: true` in `started`, policy `background`, wrapper mode `background`, and the limits. Rust schema check in `src-tauri/src/schema.rs` reads the new vectors.
  - Open 2026-12-11: queue run r1 on committed tree 611970f4: 62 pass, 0 fail; ORIGIN in the feature worktree. Controls c3 and c12 red. Gap: the Rust schema check in `src-tauri/src/schema.rs` needs the Rust shell.
- [ ] T012 Implement the contracts in `src/contracts/operations.ts`, `src/contracts/envelope.ts`, `src/contracts/channel.ts`, `src/contracts/limits.ts`, and `src/contracts/git-environment.json`. Run `bun run export:schemas`. Depends on T011.
  - Open 2026-12-11: queue run r1 green (62 pass, 0 fail). T011 is open (Rust schema check).
- [ ] T013 Verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`. Control mutation: remove `SSH_ASKPASS_REQUIRE` from the `background` policy; `test:contracts` turns red. Depends on T012.
  - Open 2026-12-11: control c3 (remove `SSH_ASKPASS_REQUIRE` from the `background` policy) red in queue run r1. The queue did not run `typecheck`, `export:schemas --check`, or the full `test:contracts`.

## Phase 4: User Story 1 — Turn on background fetch (P1)

### Tests (write first)

- [ ] T014 [P] [US1] `Local: Rust` Failing shell tests in `src-tauri/src/settings.rs`: defaults, range refusal 4 and 1,441, missing fields, unknown value.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T015 [P] [US1] Failing service tests in `tests/git/autofetch-schedule.test.ts` with an injected clock and real local remotes: off starts no process; first run one interval after activation; a user Fetch end resets `due`; slot held gives `silent`; Default remote equals 003 `defaultRemote`; All remotes equals the 003 fetch-all remote list; each remote gets its own review and run; the data-model §2 next-attempt table for every outcome; `silent` runs when the slot is free; the end of a 022 prune-check leaves `due` unchanged (FR-004, plan.md D2, user decision 2026-12-14).
  - Open 2026-12-11: queue runs r1 (62 pass, 0 fail) and r3 (11 pass, 0 fail) on committed tree 611970f4; ORIGIN in the feature worktree. Controls c4, c7, c8, c13, c14, and c15 red. The cases are in `tests/contracts/autofetch.test.ts` and `tests/git/autofetch-gate.test.ts`, not in `tests/git/autofetch-schedule.test.ts`. Gap: no case checks the next attempt after a skip or a pause (data-model §2, row 3).
- [x] T016 [P] [US1] Failing argv vector test next to `src/git-service/sync-commands.ts` for the Δ5 argv, with `--no-auto-maintenance` and `-c credential.interactive=never`.
  - Evidence 2026-12-11: queue run r1 on committed tree 611970f4: 62 pass, 0 fail, the Δ5 argv test included; ORIGIN in the feature worktree. The task names no control.
- [ ] T017 [P] [US1] Failing DOM tests next to `src/frontend/settings/BackgroundFetchPage.tsx`: page order after "SSH", checkbox (not a switch) off by default, the scope note of plan.md "Texts", minutes field range refusal text from plan.md, Remotes radio group, controls unavailable while off, keyboard order. Depends on T005.
  - Open 2026-12-11: waits for the T005 review. No DOM test exists.

### Implementation

- [ ] T018 [US1] `Local: Rust` Implement the settings fields and `setBackgroundFetch` in `src-tauri/src/settings.rs`. Depends on T014, T012.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T053 [US1] `Local: Rust` Add `setBackgroundTarget` and `setBackgroundFetch` to the shell lists, commands, capability grants, and permissions. Add the `signal` and `event` schemas to `build.rs` and `src-tauri/src/schema.rs`, the event arm of `renderer_message`, and the `backgroundSettings` signal after each handshake and each changed native answer. Control mutation: skip the signal after `setSshClient`; its case turns red. Depends on T012.
- [ ] T019 [US1] Implement the schedule of plan.md D2 and the remote selection in `src/git-service/background-fetch.ts`. Depends on T015, T012.
  - Open 2026-12-11: controls c4 (fetch end inside the attempt), c7 (new target during an attempt), and c14 (slot wait) red in queue run r1. T015 has a gap.
- [ ] T020 [US1] Implement the Δ5 argv in `src/git-service/sync-commands.ts` and the `background: true` sync path without the `pageant` step and the stall notice. Depends on T016, T019.
  - Open 2026-12-11: the T016 argv test passes in queue run r1. Gap: no queued test checks that the background sync path skips the `pageant` step and the stall notice.
- [ ] T021 [US1] Implement `BackgroundFetchPage.tsx` and its entry in `SettingsView.tsx` `APP_PAGES`. Depends on T017, T018.
  - Open 2026-12-11: waits for T017 and T018.
- [ ] T022 [US1] Verification: `bun run test:fast`, group `autofetch-service`, `autofetch-dom`, `cargo test --locked`. Control mutation: count `due` from the start of the fetch; the reset case turns red. Depends on T018 to T021.
  - Open 2026-12-11: the queue did not run `bun run test:fast`, `autofetch-dom`, or `cargo test`.

## Phase 5: User Story 2 — No prompt in the background (P1)

### Tests (write first)

- [ ] T023 [P] [US2] `Local: Rust` Failing tests in `src-tauri/src/git_env.rs`: policy `background` sets exactly `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `SSH_ASKPASS_REQUIRE=never` over hostile input; `no_policy_sets_or_removes_authentication_variables` keeps every other policy.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T024 [P] [US2] Failing gate tests in `tests/git/autofetch-gate.test.ts`, one real repository per reason: `trust` (no approval, also changed approval), `review`, `helper` (absolute path, arguments, `!` snippet, `credential.<url>.helper`), allowed helpers pass, `remote-helper` (both forms), `scheme`, `ssh-program` (`core.sshCommand`, `GIT_SSH`, `GIT_SSH_COMMAND`), `putty`, `git-proxy`. Each asserts the reason and zero started `fetch` processes, and no trust prompt request.
  - Open 2026-12-11: queue run r3 on committed tree 611970f4: 11 pass, 0 fail; ORIGIN in the feature worktree. Controls c1 (accept every helper), c2 (scp-like URL is local), c11 (`git-proxy`), and c12 (scheme) ran against r1 only and turned contract tests red, not this gate file. Gap: no case for the `review` reason and no case for a changed trust approval.
- [ ] T025 [P] [US2] Failing tests in `tests/git/autofetch-redaction.test.ts`: a helper value with a token is redacted in the result, the line, and the diagnostics.
  - Open 2026-12-11: `tests/git/autofetch-redaction.test.ts` does not exist. The gate test checks the redacted value only, not the line or the diagnostics.

### Implementation

- [ ] T026 [US2] `Local: Rust` Implement policy `background` in `src-tauri/src/git_env.rs` and `src/contracts/git-environment.json`. Depends on T023, T013.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T027 [US2] Implement the gate of plan.md D3 in `src/git-service/background-fetch.ts`. Depends on T024, T025, T019, T006, T009.
  - Open 2026-12-11: T024, T025, and T006 are open.
- [ ] T028 [US2] Verification: groups `autofetch-service`, `autofetch-shell`. Control mutation: accept every helper value; the `helper` cases turn red. Second control mutation: treat scp-like URLs as local; the `ssh-program` scp case turns red. Depends on T026, T027.
  - Open 2026-12-11: controls c1 (accept every helper value) and c2 (scp-like URL is local) red in queue run r1 only (`tests/contracts/autofetch.test.ts`). The group `autofetch-shell` needs the Rust shell.

## Phase 6: User Story 3 — User actions never wait (P1)

### Tests (write first)

- [ ] T029 [P] [US3] Failing service tests in `tests/git/autofetch-yield.test.ts` with a slow local remote (an `uploadpack` wrapper that waits, trust approved in the test): a user mutation during the fetch starts within 5 s and gets no `BUSY`; the reference listing equals a fresh `for-each-ref`; the marker resolves; a tree that does not end in 5 s (injected) gives `BUSY` reason `yield`; a user Fetch and a Pull also make it yield; the result is `stopped`; no stall notice shows after 15 s without output (FR-016); a stale review token after the yield gives `STALE_REVIEW` for the next background run, never a write; Stop trusting, `openSubmodule`, a registration that releases the workspace, and a 022 prune-check each make the fetch yield within 5 s, and an injected timeout gives Stop trusting, `openSubmodule`, and the registration the plain `BUSY` without reason `yield` (FR-020a).
  - Open 2026-12-11: queue run r4 on committed tree 611970f4: 11 pass, 0 fail; ORIGIN in the feature worktree. Controls c6, c9, c10, c16, and c17 red. Gap: no case for a Pull that makes the fetch yield, for the stall notice after 15 s, or for `STALE_REVIEW` after the yield.
- [ ] T030 [P] [US3] `Local: Rust` Failing shell tests in `src-tauri/src/close.rs` and the yield event module: `BackgroundFetch` is not in the close list; the holder creates the event before it takes the mutex and closes it after the release; a failed take closes the event; a set event sends `yield`; a user `started` with no event gives `busy`; `WAIT_ABANDONED` counts as taken.
  - Open 2026-12-11: needs the Rust shell.

### Implementation

- [ ] T031 [US3] Implement the same-instance yield of plan.md D5 in the service mutation entry. Depends on T029, T020.
  - Open 2026-12-11: T029 has gaps.
- [ ] T032 [US3] `Local: Rust` Implement the Δ4 named event, the wait, and the close rule in `src-tauri/src/`. Depends on T030, T012.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T033 [US3] Verification: groups `autofetch-service`, `autofetch-shell`. Control mutation: remove the background check in the mutation entry; the yield test gets `BUSY` and turns red. Depends on T031, T032.
  - Open 2026-12-11: control c6 (no background check in the exclusion) red in queue run r4. The group `autofetch-shell` needs the Rust shell.

## Phase 7: User Story 4 — Metered and hidden (P2)

### Tests (write first)

- [ ] T034 [P] [US4] `Local: Rust` Failing tests in `src-tauri/src/network.rs` with injected facts. The tests assert the data-model §5 replies: each cost type and flag, the null-profile reply, `failed` for a failed call, and `unsupported` on a build without network facts. The service, not the shell, decides the §3 reasons.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T035 [P] [US4] Failing service tests in `tests/git/autofetch-schedule.test.ts`: `hidden` sets `waitVisible` and runs on restore; each pause shows its reason; `hidden` shows no line.
  - Open 2026-12-11: queue runs r1 and r3 on committed tree 611970f4 pass; ORIGIN in the feature worktree. The service cases are in `tests/git/autofetch-gate.test.ts`. Gap: only `metered` and `hidden` are checked through the service; the other pause reasons have pure-function cases only.
- [ ] T036 [P] [US4] Failing DOM tests next to the status line component: every plan.md status text, singular and plural, the short local time, Details view with "Hide details", its own area to the right of the operation line, one icon per outcome, no Cancel on the running line, `role="status"`, no focus move, the replacement of the earlier line. Depends on T005.
  - Open 2026-12-11: waits for the T005 review. No DOM test exists.
  - Added 2026-12-14 (user decisions G7 and G8): cases for one and 2 or more failed remotes, "1 remote skipped." and "{k} remotes skipped.", the all-skipped end line, the Details entries of `failures` and `skipped` in fetch order, the accessible name "Background fetch details", and the `helper` line without a value. Control mutation: drop the skipped sentence; its case turns red.

### Implementation

- [ ] T037 [US4] `Local: Rust` Implement `src-tauri/src/network.rs` (research R8) with the `windows` crate feature `Networking_Connectivity`, and the window-state facts. Confirm the Tauri window calls. Run `cargo check --locked`; if Cargo.lock changes, regenerate and keep it with the change. Record the feature in research.md R8. Depends on T034.
  - Open 2026-12-11: needs the Rust shell.
  - Note 2026-12-14: the finish plan design uses Win32 `IsIconic` and `IsWindowVisible` on the shell window handle, not the Tauri window calls (plan.md D6, research.md R8). A null profile gives `profile: false`; an unknown cost type and any other error give `failed`. Tests first in `network.rs`: `each_cost_type_maps_to_its_contract_value`, `an_unknown_cost_type_value_gives_failed`, `a_null_profile_gives_profile_false_and_cost_unknown`, `another_error_gives_failed`, `the_three_flags_pass_through`, `no_window_reads_not_visible` (T034).
- [ ] T038 [US4] Implement the pause rules and the window-restore path in `background-fetch.ts`. Depends on T035, T037.
  - Open 2026-12-11: T035 has a gap, and T037 needs the Rust shell.
  - Rule 2026-12-14 (data-model §2, from the shell work of T055): a `windowShown` that arrives while an attempt runs is remembered. When that attempt ends with pause `hidden`, the schedule arms at once. Test first in `tests/git/autofetch-gate.test.ts` with an injected clock and injected facts: `windowShown` during an attempt that ends `hidden` runs the next attempt without a second `windowShown`. Control mutation: drop the remembered signal; the case turns red.
- [ ] T039 [US4] Implement the status line and Details in the 004 FR-048 status bar, `src/frontend/status/OperationStatus.tsx` (path corrected 2026-12-14; the plan named `src/frontend/app/`). Depends on T036, T019.
  - Open 2026-12-11: waits for T036.
  - User decision 2026-12-14 (G7): with 2 or more entries in `failures`, the line is "Background fetch of {n} remotes failed at {time}.". Details list each entry in order with its heading (no exit code part when `exitCode` is absent) and its output. The Details button has the accessible name "Background fetch details". The `helper` skip without `value` shows "Background fetch skipped: a credential.helper setting has no value.". T036 adds DOM tests first for these three texts and for the order of the Details entries. Depends also on T057.
  - User decision 2026-12-14 (G8): when `skipped` has entries, the end line adds "{k} remotes skipped.", or "1 remote skipped." for one (orchestrator default 2026-12-14). Details list each `skipped` entry in order with its skip line. When every remote is skipped (orchestrator default 2026-12-14), the line is the skip line of `skipped[0]`, plus "{k} remotes skipped." when k is 2 or more. Text corrected 2026-12-14: the line for 2 or more failed remotes is "Background fetch of {n} remotes failed at {time}.".
  - Orchestrator default 2026-12-14: Details show each `skipped` entry with the heading "Background fetch of {remote}", then its skip line; a `helper` entry uses its own `value`. Open Details keep their event until Hide details or Escape. Each `failed` end event runs the reads of a user Fetch end, as a `fetched` event with changed references does. DOM tests: `tests/contracts/autofetch-status.test.tsx` and `tests/contracts/autofetch-wiring.test.tsx`.
- [ ] T040 [US4] Verification: groups `autofetch-service`, `autofetch-shell`, `autofetch-dom`. Control mutation: accept cost type `fixed`; its case turns red. Depends on T037 to T039.
  - Open 2026-12-11: control c5 (accept cost type `fixed`) red in queue run r1, counted by hand: the filter is a `bun -t` regex, and the one test that ran matches it and failed (queue result correction line). The groups `autofetch-shell` and `autofetch-dom` need the Rust shell and DOM tests.
- [ ] T054 `Local: Rust` Add the `networkFacts` arm to the process-request dispatch in `src-tauri/src/process_requests.rs` (contracts/operations.md, service → shell `networkFacts {}`). The arm calls the T037 facts of `network.rs` and replies with one data-model §5 group: `NetworkFactsResult`, `NetworkFactsUnsupported`, or `NetworkFactsFailed`. T034 tests the facts in `network.rs`; this task tests only the dispatch. Test first in `process_requests.rs` with injected facts: a `networkFacts` request with a `callId` gets the reply group of the facts. Control mutation: remove the arm; the case turns red. Without this arm, a packaged build gets no network facts and 027 stays inert. Depends on T037, T012.
- [ ] T052 Production wiring in `src/git-service/main.ts`: pass the `background` seams (clock, timer, `runner.networkFacts`, and `emit` as the `event` frame). Test first in `tests/contracts/service-boundary.test.ts`: `backgroundSettings` with `enabled: false` and a target starts no process (FR-001); a background run adds command-log records with policy `background` and no credential value (FR-027, plan.md D4). Control mutation: read a missing setting as on; the case turns red. Depends on T019, T029, T031, T032, T037, T054.
  - Correction 2026-12-14: the control above cannot turn red through the service boundary, because the real timer waits at least 5 minutes. Add the test "T052: setBackgroundTarget null succeeds in the production service" in `tests/contracts/service-boundary.test.ts`. Control mutation: remove `background` from `main.ts`; the case gets `SERVICE_UNAVAILABLE` and turns red. Add in `tests/contracts/autofetch.test.ts` "the production seams write a public event that ServiceEvent accepts". The production seams are one exported factory in `background-fetch.ts`: `performance.now`, `setTimeout` with `clearTimeout` (at most 86,400,000 ms), `runner.networkFacts()`, and `emit` as the public `event` frame.
- [ ] T055 `Local: Rust` Send the `windowShown` signal (contracts/operations.md Δ3, FR-022, plan.md D2, orchestrator default 2026-12-14). In `src-tauri/src/lib.rs`, a `Resized` or `Focused(true)` event of `MAIN_WINDOW` makes the shell read the window state. The shell sends `windowShown` only when the operating system state changes from not shown to shown. It reads the start state when the window handle binds. Test first in `src-tauri/src/service.rs`: `a_restore_sends_one_window_shown_and_a_minimize_sends_none`. Control mutation: send on every `Resized`; the case turns red. Covers WP-1 with T034, T037, and T054. Depends on T037, T053. The service side of a `windowShown` during a running attempt is in T038 (rule 2026-12-14).
- [ ] T056 `Local: Rust` Send `enabled` as `enabled && NETWORK_FACTS` in `background_signal` of `src-tauri/src/service.rs` (FR-023, orchestrator default 2026-12-14, Q6 of 2026-12-14). Test first in `src-tauri/src/service.rs`: `an_unavailable_build_sends_enabled_false`. Control mutation: send the stored `enabled`; the case turns red. Depends on T053.
- [ ] T057 Send one result event per attempt with the sum over all remotes (FR-024 to FR-026, user decision 2026-12-14, Q2 of 2026-12-14), and add the Git exit code per remote (contract gap G4). Files: `src/contracts/envelope.ts` (`FetchRemote` gets `exitCode`, an integer, or null when no exit code exists), `src/git-service/sync.ts`, `src/git-service/session.ts`, `src/git-service/background-fetch.ts`, and the exported schemas (`bun run export:schemas`). Count the changed remote-tracking references over every porcelain line, not over the listing that `SYNC_FETCH_LISTED_REFS` bounds. Never emit `value: null` (Q5 of 2026-12-14). Tests first: in `tests/git/sync-fetch.test.ts` "a failed fetch carries Git's exit code"; in `tests/contracts/autofetch.test.ts` two remotes give one event with the sum, a failed remote gives one `failed` event, a deadline gives no exit code (Q3 of 2026-12-14), and a helper skip without a value has no `value` field. Control mutation: send one event per remote; the two-remote case turns red. Depends on T012, T019.
  - User decision 2026-12-14 (G7 closed): `ServiceEvent` in `src/contracts/envelope.ts` gets `failures: [{ remote, exitCode?, output }]` for outcome `failed` only, with 1 to `SYNC_REMOTES` entries in fetch order. The top-level `remote`, `exitCode`, and `output` equal `failures[0]`. The outputs of all entries together stay within the `OutputTail` bound. A null `FetchRemote.exitCode` gives an entry without `exitCode`. Tests first in `tests/contracts/autofetch.test.ts`: golden vectors for one and two failed remotes; a `failed` event without `failures`, a top-level `remote` other than `failures[0].remote`, and `failures` on another outcome are refused; two failed remotes give one event with two entries in fetch order. Second control mutation: emit only the first failure; the two-failure case turns red.
  - User decision 2026-12-14 (G8 closed; wire form orchestrator default 2026-12-14): the end-of-attempt event gets `skipped: [{ remote, reason }]`, with 1 to `SYNC_REMOTES` entries in fetch order and `reason` from `BACKGROUND_SKIP_REASONS`. Leave the field out when no remote was skipped. A per-remote skip event during the attempt has no `skipped`. When every remote is skipped, the end event has outcome `skipped`, with `remote` and `reason` of `skipped[0]`. Tests first in `tests/contracts/autofetch.test.ts`: golden vectors for a fetched event with one skipped remote, a failed event with two skipped remotes, and an all-skipped end event; an empty `skipped` is refused; an attempt with one fetched and two skipped remotes gives one end event with two `skipped` entries in fetch order. Third control mutation: leave out `skipped`; the skipped case turns red.
  - Orchestrator default 2026-12-14: a `skipped` entry carries the optional `value` of the top-level rule (redacted helper, never null, absent without a value; only reason `helper`). `session.ts` keeps the `value` of each skipped remote. The top-level `value` of an all-skipped end event equals `skipped[0].value`. Vector `tests/vectors/valid/background-event-skipped-helper-value.json`; the shell vector count in `schema.rs` rises by 1.
- [ ] T058 [US1] [US4] Wire the renderer (FR-001 to FR-005, FR-024). `src/frontend/app/Workbench.tsx` calls `setBackgroundTarget` when the active repository changes, and with `null` when no repository is active. `src/frontend/bridge.ts` listens for the window event `background-fetch` and passes the event to the status line of T039. `src/frontend/settings/SettingsDialog.tsx` `syncSettingsOf` keeps `backgroundFetch`. DOM tests first next to these files: one `setBackgroundTarget` call per change of the active repository; a `background-fetch` event reaches the status line; a settings save keeps `backgroundFetch`. Control mutation: drop `backgroundFetch` in `syncSettingsOf`; its case turns red. Depends on T005, T021, T039, T052.

## Phase 8: Packaged runs (`Local: package`)

- [ ] T041 `Local: package` IME evidence for the minutes field: a CDP composition in the field applies no value and starts no action (constitution VI). Control mutation: apply on `input` during composition; the case turns red.
  - Open 2026-12-11: needs packaged runs.
- [ ] T051 `Local: package` Probe P7 (null profile) and probe P8 (Pageant window) of research.md. Record results in R8 and R5.
  - Open 2026-12-11: needs packaged runs.
- [ ] T042 `Local: package` SC-001: 60 minutes with the setting off, CIM process records of the app tree. Zero `git fetch` and zero `ls-remote` processes.
  - Open 2026-12-11: needs packaged runs.
- [ ] T043 `Local: package` SC-002: the US2 matrix with window enumeration of every process in the fetch tree. Depends on T007, T008, T028.
  - Open 2026-12-11: needs packaged runs.
- [ ] T044 `Local: package` SC-003 and probe P6: 20 yields in one instance and 20 across two app copies. Record in research.md R6. Depends on T033.
  - Open 2026-12-11: needs packaged runs.
- [ ] T045 `Local: package` SC-006 and plan.md "Budgets": renderer long tasks, line latency, gate reads, yield median, network facts time, and service memory for the schedule (≤ 64 KiB per window). A missed budget stays a failure.
  - Open 2026-12-11: needs packaged runs.
- [ ] T046 `Local: package` Accessibility: keyboard, names, contrast, forced colors, both densities on B1 and B2 states.
  - Open 2026-12-11: needs packaged runs.

## Phase 9: WSL (`Local: WSL`)

- [ ] T047 `Local: WSL` Failing then green tests in `tests/wsl/autofetch.test.ts`: wrapper mode `background` exports exactly the three values; gate reasons `ssh-program`, `helper` (the `/mnt/c` GCM path), `trust`; a yield in a WSL repository; the host cost fact applies. Control mutation: drop `GCM_INTERACTIVE` from the export; its case turns red. Depends on T028, T033, T038.
  - Open 2026-12-11: needs a WSL run.

## Phase 10: Close

- [ ] T048 Update README "Development" only if a new verified command exists. Update the user-visible changelog entry for the next version.
  - Open 2026-12-11: the changelog entry waits for the release.
- [ ] T049 Run `/speckit-converge` and fix the gaps it finds.
  - Open 2026-12-11: `/speckit-converge` did not run.
- [ ] T050 Independent review by `reviewer` of the whole diff: correctness, security (no prompt, no credential in logs), heuristics, and over-engineering. Record findings in this feature's artifacts.
  - Open 2026-12-11: needs the `reviewer` run.
- [ ] T059 Full verification before the ticks: `bun run test:all`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `bun run typecheck`, and `bun run export:schemas --check`, each with `ORIGIN` lines in the checkout under test. A missed run stays a failure. Depends on T048 to T050, T055 to T058.

## Dependencies and parallel work

- Phase 1 first. T005 gates T017, T021, T036, T039, T058.
- Phase 2 probes run in parallel, except T010, which runs after T031 (Phase 6) because it needs the yield. T027 depends on T006 and T009. T043 depends on T007 and T008.
- Phase 3 before Phases 4 to 7.
- US1 before US2 and US3 (the schedule and the sync path). US4 needs only the schedule.
- Phases 8 and 9 after the stories. Phase 9 runs alone on the host.
- Wiring: T053 after T012. T054 after T037 and T012. T052 after T019, T029, T031, T032, T037, and T054.
- Finish plan of 2026-12-14: land the shell first (WP-1: T034, T037, T054, T055, T056), then the service (WP-2a: T052, T057; WP-2b: the open gaps of T006, T015, T020, T024, T025, T029, T035), then the frontend (WP-3: T017, T021, T036, T039, T058). The packaged runs (WP-4: T007, T008, T010, T041 to T046, T051), WSL (WP-5: T047), and the close (WP-6: T048 to T050, T059) follow. Contract gap G7 is closed (user decision 2026-12-14). T039 also depends on T057.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 to FR-003 | T014, T017, T018, T021, T042, T052, T053, T058 |
| FR-004, FR-005, FR-007 | T015, T019, T022, T052, T053, T058 |
| FR-006 | T016, T020 |
| FR-008, FR-009 | T024, T027 |
| FR-010, FR-011 | T006, T007, T008, T023, T026, T043 |
| FR-012 to FR-015 | T009, T024, T025, T027 |
| FR-016, FR-017 | T020, T029 |
| FR-018 to FR-020a | T010, T029 to T033, T044 |
| FR-021 to FR-023 | T034, T035, T037, T038, T051, T054, T055, T056 |
| FR-024 to FR-026 | T036, T039, T045, T057, T058 |
| FR-027 | T025, T052 |
| FR-028 | T047 |
| SC-001 to SC-008 | T042, T043, T044, T029, T040, T045, T028, T047 |

## Implementation strategy

Ship US1 and US2 together: a schedule without the gate breaks the no-prompt decision. US3 must land before the setting is available to users. US4 completes the network rules. Until US4 lands, the setting stays unavailable on every platform.
