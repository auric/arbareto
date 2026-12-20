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

- [x] T006 [P] `Local: Windows` Probe P1 in `tests/git/autofetch-probes.test.ts`: local HTTP server with Basic auth, a marker askpass in `GIT_ASKPASS`, `-c credential.interactive=never`. Record `OBSERVATION` lines in research.md R3.
  - Open 2026-12-11: `tests/git/autofetch-probes.test.ts` does not exist. The test queue did not run probe P1.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-probes.test.ts` 1 pass, 0 fail, 0 skip. Git 2.56.0.windows.2. The background argv gives exit 128 and no askpass call; the user argv calls the askpass. research.md R3 holds the `OBSERVATION` lines. Probe task: no control.
- [ ] T007 [P] `Local: package` Probe P2 in `tests/windows/autofetch-gcm.test.ts`: real GCM of the selected Git, local HTTPS server, `GCM_INTERACTIVE=never`, window enumeration of the process tree. Skip with a capability reason when GCM is absent. Record in R3.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
  - Gate (2026-12-16/17): the 0.1.8 release gate G1 (freeze 6660f454, app copy 229d62ca) ran `autofetch-gcm.test.ts`: 2 pass, 0 fail, 0 skip. Open: research.md R3 still says "not run yet".
  - Record (2026-12-18): research.md R3 now holds the G1 counts. The GCM version, the processes, the windows, the marker, and the exit code are not recorded, so no tick.
- [ ] T008 [P] `Local: Windows` Probe P3 in `tests/windows/autofetch-ssh.test.ts`: local OpenSSH server, unknown host key and passphrase key, `SSH_ASKPASS_REQUIRE=never`, marker askpass, window enumeration. Record `ssh -V` and results in R5.
  - Open 2026-12-11: needs a Windows host run of `tests/windows`. The test queue did not run it.
  - Gate (2026-12-16/17): G1 (freeze 6660f454, app copy 229d62ca) ran `autofetch-ssh.test.ts`: 2 pass, 0 fail, 0 skip. Open: research.md R5 still says "not run yet".
  - Record (2026-12-18): research.md R5 now holds the G1 counts. `ssh -V`, the windows, the marker, and the exit codes are not recorded, so no tick.
- [x] T009 [P] Probe P4 in `tests/git/autofetch-url.test.ts`: the R4 vectors with real local remotes and `GIT_TRACE=1`. Record in R4.
  - Evidence 2026-12-11: queue run r2 on committed tree 611970f4: 1 pass, 0 fail; 15 `OBSERVATION T009` lines, each class equals the Git trace; ORIGIN in the feature worktree. research.md R4 holds the result. Probe task: no control.
- [ ] T010 `Local: Windows` Probe P5 in `tests/windows/autofetch-yield-probe.test.ts`: 200 yields at random times against a slow local remote. Record the lock-file count in R6 and update plan.md P7. Depends on T031.
  - Open 2026-12-11: needs a Windows host run of `tests/windows` and T031.
  - Run 2026-12-17: the 0.1.8 release gate G1 (freeze 6660f454, app copy 229d62ca) ran the probe: 1 pass on the first run. 200 of 200 yields stopped a running fetch, and 115 of 200 left reference lock files. research.md R6 and plan.md P7 hold the counts. Open: T031 is not ticked, so the dependency is not closed.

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
- [x] T015 [P] [US1] Failing service tests in `tests/git/autofetch-schedule.test.ts` with an injected clock and real local remotes: off starts no process; first run one interval after activation; a user Fetch end resets `due`; slot held gives `silent`; Default remote equals 003 `defaultRemote`; All remotes equals the 003 fetch-all remote list; each remote gets its own review and run; the data-model §2 next-attempt table for every outcome; `silent` runs when the slot is free; the end of a 022 prune-check leaves `due` unchanged (FR-004, plan.md D2, user decision 2026-12-14).
  - Open 2026-12-11: queue runs r1 (62 pass, 0 fail) and r3 (11 pass, 0 fail) on committed tree 611970f4; ORIGIN in the feature worktree. Controls c4, c7, c8, c13, c14, and c15 red. The cases are in `tests/contracts/autofetch.test.ts` and `tests/git/autofetch-gate.test.ts`, not in `tests/git/autofetch-schedule.test.ts`. Gap: no case checks the next attempt after a skip or a pause (data-model §2, row 3).
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail, 0 skip. The cases are in `tests/git/autofetch-gate.test.ts`, not in `tests/git/autofetch-schedule.test.ts`. The case "data-model §2: after a pause or a skip, the next attempt comes one interval later and runs" closes the row 3 gap. The task names no control. A control on the same file is red: count `changed` over the first 1,000 lines only gives 29 pass, 1 fail (control worktree, same 027 code).
- [x] T016 [P] [US1] Failing argv vector test next to `src/git-service/sync-commands.ts` for the Δ5 argv, with `--no-auto-maintenance` and `-c credential.interactive=never`.
  - Evidence 2026-12-11: queue run r1 on committed tree 611970f4: 62 pass, 0 fail, the Δ5 argv test included; ORIGIN in the feature worktree. The task names no control.
- [x] T017 [P] [US1] Failing DOM tests next to `src/frontend/settings/BackgroundFetchPage.tsx`: page order after "SSH", checkbox (not a switch) off by default, the scope note of plan.md "Texts", minutes field range refusal text from plan.md, Remotes radio group, controls unavailable while off, keyboard order. Depends on T005.
  - Open 2026-12-11: waits for the T005 review. No DOM test exists.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch-settings.test.tsx` 24 pass, 0 fail, 0 skip. The task names no control. A control on the same file is red: a Settings change that does not wait for the queued change gives 23 pass, 1 fail.

### Implementation

- [ ] T018 [US1] `Local: Rust` Implement the settings fields and `setBackgroundFetch` in `src-tauri/src/settings.rs`. Depends on T014, T012.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T053 [US1] `Local: Rust` Add `setBackgroundTarget` and `setBackgroundFetch` to the shell lists, commands, capability grants, and permissions. Add the `signal` and `event` schemas to `build.rs` and `src-tauri/src/schema.rs`, the event arm of `renderer_message`, and the `backgroundSettings` signal after each handshake and each changed native answer. Control mutation: skip the signal after `setSshClient`; its case turns red. Depends on T012.
- [ ] T019 [US1] Implement the schedule of plan.md D2 and the remote selection in `src/git-service/background-fetch.ts`. Depends on T015, T012.
  - Open 2026-12-11: controls c4 (fetch end inside the attempt), c7 (new target during an attempt), and c14 (slot wait) red in queue run r1. T015 has a gap.
- [x] T020 [US1] Implement the Δ5 argv in `src/git-service/sync-commands.ts` and the `background: true` sync path without the `pageant` step and the stall notice. Depends on T016, T019.
  - Open 2026-12-11: the T016 argv test passes in queue run r1. Gap: no queued test checks that the background sync path skips the `pageant` step and the stall notice.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-yield.test.ts` 21 pass, 0 fail (serial group), and `tests/git/sync-fetch.test.ts` 21 pass, 0 fail. The case "a background fetch sends no `pageant` and gets no stall notice; a user Fetch of the same repository gets both" closes the gap. The task names no control.
- [x] T021 [US1] Implement `BackgroundFetchPage.tsx` and its entry in `SettingsView.tsx` `APP_PAGES`. Depends on T017, T018.
  - Open 2026-12-11: waits for T017 and T018.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch-settings.test.tsx` 24 pass, 0 fail, and `tests/contracts/workbench-settings.test.tsx` 51 pass, 0 fail. The task names no control. The queued-change control of T017 is red on this page. T018 has no record of its own yet.
- [ ] T022 [US1] Verification: `bun run test:fast`, group `autofetch-service`, `autofetch-dom`, `cargo test --locked`. Control mutation: count `due` from the start of the fetch; the reset case turns red. Depends on T018 to T021.
  - Open 2026-12-11: the queue did not run `bun run test:fast`, `autofetch-dom`, or `cargo test`.

## Phase 5: User Story 2 — No prompt in the background (P1)

### Tests (write first)

- [ ] T023 [P] [US2] `Local: Rust` Failing tests in `src-tauri/src/git_env.rs`: policy `background` sets exactly `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `SSH_ASKPASS_REQUIRE=never` over hostile input; `no_policy_sets_or_removes_authentication_variables` keeps every other policy.
  - Open 2026-12-11: needs the Rust shell.
- [x] T024 [P] [US2] Failing gate tests in `tests/git/autofetch-gate.test.ts`, one real repository per reason: `trust` (no approval, also changed approval), `review`, `helper` (absolute path, arguments, `!` snippet, `credential.<url>.helper`), allowed helpers pass, `remote-helper` (both forms), `scheme`, `ssh-program` (`core.sshCommand`, `GIT_SSH`, `GIT_SSH_COMMAND`), `putty`, `git-proxy`. Each asserts the reason and zero started `fetch` processes, and no trust prompt request.
  - Open 2026-12-11: queue run r3 on committed tree 611970f4: 11 pass, 0 fail; ORIGIN in the feature worktree. Controls c1 (accept every helper), c2 (scp-like URL is local), c11 (`git-proxy`), and c12 (scheme) ran against r1 only and turned contract tests red, not this gate file. Gap: no case for the `review` reason and no case for a changed trust approval.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail, 0 skip. The cases "`review`: a failed gate read skips with `review`" and "`trust`: an approved program that changes before the run skips with `trust`" close the gaps. The task names no control.
- [x] T025 [P] [US2] Failing tests in `tests/git/autofetch-redaction.test.ts`: a helper value with a token is redacted in the result, the line, and the diagnostics.
  - Open 2026-12-11: `tests/git/autofetch-redaction.test.ts` does not exist. The gate test checks the redacted value only, not the line or the diagnostics.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail. The case "a helper token reaches neither the event, its status line, the service log, nor the command log" is in `tests/git/autofetch-gate.test.ts`, not in `tests/git/autofetch-redaction.test.ts`. The task names no control.

### Implementation

- [ ] T026 [US2] `Local: Rust` Implement policy `background` in `src-tauri/src/git_env.rs` and `src/contracts/git-environment.json`. Depends on T023, T013.
  - Open 2026-12-11: needs the Rust shell.
- [ ] T027 [US2] Implement the gate of plan.md D3 in `src/git-service/background-fetch.ts`. Depends on T024, T025, T019, T006, T009.
  - Open 2026-12-11: T024, T025, and T006 are open.
- [ ] T028 [US2] Verification: groups `autofetch-service`, `autofetch-shell`. Control mutation: accept every helper value; the `helper` cases turn red. Second control mutation: treat scp-like URLs as local; the `ssh-program` scp case turns red. Depends on T026, T027.
  - Open 2026-12-11: controls c1 (accept every helper value) and c2 (scp-like URL is local) red in queue run r1 only (`tests/contracts/autofetch.test.ts`). The group `autofetch-shell` needs the Rust shell.

## Phase 6: User Story 3 — User actions never wait (P1)

### Tests (write first)

- [x] T029 [P] [US3] Failing service tests in `tests/git/autofetch-yield.test.ts` with a slow local remote (an `uploadpack` wrapper that waits, trust approved in the test): a user mutation during the fetch starts within 5 s and gets no `BUSY`; the reference listing equals a fresh `for-each-ref`; the marker resolves; a tree that does not end in 5 s (injected) gives `BUSY` reason `yield`; a user Fetch and a Pull also make it yield; the result is `stopped`; no stall notice shows after 15 s without output (FR-016); a stale review token after the yield gives `STALE_REVIEW` for the next background run, never a write; Stop trusting, `openSubmodule`, a registration that releases the workspace, and a 022 prune-check each make the fetch yield within 5 s, and an injected timeout gives Stop trusting, `openSubmodule`, and the registration the plain `BUSY` without reason `yield` (FR-020a).
  - Open 2026-12-11: queue run r4 on committed tree 611970f4: 11 pass, 0 fail; ORIGIN in the feature worktree. Controls c6, c9, c10, c16, and c17 red. Gap: no case for a Pull that makes the fetch yield, for the stall notice after 15 s, or for `STALE_REVIEW` after the yield.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-yield.test.ts` 21 pass, 0 fail, and `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail. New cases close the gaps: a user Pull and a 022 prune-check make the fetch yield; the T020 case shows no stall notice; a change between the review and the run gives the skip reason `review`, no write, and a fetch at the next attempt. The event has no code `STALE_REVIEW`; the refused run maps to the skip reason `review` (`session.ts` `fetchResult`). The task names no control.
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

- [x] T034 [P] [US4] `Local: Rust` Failing tests in `src-tauri/src/network.rs` with injected facts. The tests assert the data-model §5 replies: each cost type and flag, the null-profile reply, `failed` for a failed call, and `unsupported` on a build without network facts. The service, not the shell, decides the §3 reasons.
  - Open 2026-12-11: needs the Rust shell.
  - Evidence 2026-12-15: trunk pre-flight on merge 4220ea08: `cargo test --locked` 854 pass, 0 fail, 16 ignored; ORIGIN in the trunk run worktree. The `network.rs` tests inject the facts: each cost type, an unknown cost type, the null profile, another error, the three flags, no window, and `read_gives_unsupported_only_without_network_facts`. The task names no control. The real WinRT read is part of T037.
- [x] T035 [P] [US4] Failing service tests in `tests/git/autofetch-schedule.test.ts`: `hidden` sets `waitVisible` and runs on restore; each pause shows its reason; `hidden` shows no line.
  - Open 2026-12-11: queue runs r1 and r3 on committed tree 611970f4 pass; ORIGIN in the feature worktree. The service cases are in `tests/git/autofetch-gate.test.ts`. Gap: only `metered` and `hidden` are checked through the service; the other pause reasons have pure-function cases only.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail. The cases are in `tests/git/autofetch-gate.test.ts`, not in `tests/git/autofetch-schedule.test.ts`. The case "T035: each data-model §5 fact gives its §3 pause through the service, with no Git process" closes the gap. The task names no control.
- [x] T036 [P] [US4] Failing DOM tests next to the status line component: every plan.md status text, singular and plural, the short local time, Details view with "Hide details", its own area to the right of the operation line, one icon per outcome, no Cancel on the running line, `role="status"`, no focus move, the replacement of the earlier line. Depends on T005.
  - Open 2026-12-11: waits for the T005 review. No DOM test exists.
  - Added 2026-12-14 (user decisions G7 and G8): cases for one and 2 or more failed remotes, "1 remote skipped." and "{k} remotes skipped.", the all-skipped end line, the Details entries of `failures` and `skipped` in fetch order, the accessible name "Background fetch details", and the `helper` line without a value. Control mutation: drop the skipped sentence; its case turns red.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch-status.test.tsx` 40 pass, 0 fail, 0 skip. Named control (drop the skipped sentence): 34 pass, 6 fail; the skipped cases turn red. ORIGIN in the control worktree (branch 027-finish, same 027 code). The file is restored and equal (`cmp`).

### Implementation

- [ ] T037 [US4] `Local: Rust` Implement `src-tauri/src/network.rs` (research R8) with the `windows` crate feature `Networking_Connectivity`, and the window-state facts. Confirm the Tauri window calls. Run `cargo check --locked`; if Cargo.lock changes, regenerate and keep it with the change. Record the feature in research.md R8. Depends on T034.
  - Open 2026-12-11: needs the Rust shell.
  - Note 2026-12-14: the finish plan design uses Win32 `IsIconic` and `IsWindowVisible` on the shell window handle, not the Tauri window calls (plan.md D6, research.md R8). A null profile gives `profile: false`; an unknown cost type and any other error give `failed`. Tests first in `network.rs`: `each_cost_type_maps_to_its_contract_value`, `an_unknown_cost_type_value_gives_failed`, `a_null_profile_gives_profile_false_and_cost_unknown`, `another_error_gives_failed`, `the_three_flags_pass_through`, `no_window_reads_not_visible` (T034).
  - Evidence 2026-12-15: trunk pre-flight on merge 4220ea08: `cargo test --locked` 854 pass, 0 fail, 16 ignored; ORIGIN in the trunk run worktree. The unit tests inject the facts and the window state. research.md R8 records the `Networking_Connectivity` feature; Cargo.lock does not change. Open: no packaged build ran the real WinRT read or the window state. Packaged run owed (branch 027-packaged): T051 and T045 for the WinRT read, T060 for the window state.
- [ ] T038 [US4] Implement the pause rules and the window-restore path in `background-fetch.ts`. Depends on T035, T037.
  - Open 2026-12-11: T035 has a gap, and T037 needs the Rust shell.
  - Rule 2026-12-14 (data-model §2, from the shell work of T055): a `windowShown` that arrives while an attempt runs is remembered. When that attempt ends with pause `hidden`, the schedule arms at once. Test first in `tests/git/autofetch-gate.test.ts` with an injected clock and injected facts: `windowShown` during an attempt that ends `hidden` runs the next attempt without a second `windowShown`. Control mutation: drop the remembered signal; the case turns red.
- [x] T039 [US4] Implement the status line and Details in the 004 FR-048 status bar, `src/frontend/status/OperationStatus.tsx` (path corrected 2026-12-14; the plan named `src/frontend/app/`). Depends on T036, T019.
  - Open 2026-12-11: waits for T036.
  - User decision 2026-12-14 (G7): with 2 or more entries in `failures`, the line is "Background fetch of {n} remotes failed at {time}.". Details list each entry in order with its heading (no exit code part when `exitCode` is absent) and its output. The Details button has the accessible name "Background fetch details". The `helper` skip without `value` shows "Background fetch skipped: a credential.helper setting has no value.". T036 adds DOM tests first for these three texts and for the order of the Details entries. Depends also on T057.
  - User decision 2026-12-14 (G8): when `skipped` has entries, the end line adds "{k} remotes skipped.", or "1 remote skipped." for one (orchestrator default 2026-12-14). Details list each `skipped` entry in order with its skip line. When every remote is skipped (orchestrator default 2026-12-14), the line is the skip line of `skipped[0]`, plus "{k} remotes skipped." when k is 2 or more. Text corrected 2026-12-14: the line for 2 or more failed remotes is "Background fetch of {n} remotes failed at {time}.".
  - Orchestrator default 2026-12-14: Details show each `skipped` entry with the heading "Background fetch of {remote}", then its skip line; a `helper` entry uses its own `value`. Open Details keep their event until Hide details or Escape. Each `failed` end event runs the reads of a user Fetch end, as a `fetched` event with changed references does. DOM tests: `tests/contracts/autofetch-status.test.tsx` and `tests/contracts/autofetch-wiring.test.tsx`.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch-status.test.tsx` 40 pass, 0 fail, `tests/contracts/autofetch-wiring.test.tsx` 5 pass, 0 fail, and `tests/contracts/renderer-freshness.test.ts` 42 pass, 0 fail. The task names no control. Controls on these files are red: no Details button after a new event without Details while the view is open gives 39 pass, 1 fail; no `backgroundDue` mark during a reconcile read gives 41 pass, 1 fail.
- [ ] T040 [US4] Verification: groups `autofetch-service`, `autofetch-shell`, `autofetch-dom`. Control mutation: accept cost type `fixed`; its case turns red. Depends on T037 to T039.
  - Open 2026-12-11: control c5 (accept cost type `fixed`) red in queue run r1, counted by hand: the filter is a `bun -t` regex, and the one test that ran matches it and failed (queue result correction line). The groups `autofetch-shell` and `autofetch-dom` need the Rust shell and DOM tests.
- [x] T054 `Local: Rust` Add the `networkFacts` arm to the process-request dispatch in `src-tauri/src/process_requests.rs` (contracts/operations.md, service → shell `networkFacts {}`). The arm calls the T037 facts of `network.rs` and replies with one data-model §5 group: `NetworkFactsResult`, `NetworkFactsUnsupported`, or `NetworkFactsFailed`. T034 tests the facts in `network.rs`; this task tests only the dispatch. Test first in `process_requests.rs` with injected facts: a `networkFacts` request with a `callId` gets the reply group of the facts. Control mutation: remove the arm; the case turns red. Without this arm, a packaged build gets no network facts and 027 stays inert. Depends on T037, T012.
  - Evidence 2026-12-15: trunk pre-flight on merge 4220ea08: `cargo test --locked` 854 pass, 0 fail, 16 ignored; ORIGIN in the trunk run worktree. Named control (remove the `networkFacts` arm): `a_network_facts_request_gets_the_reply_group_of_the_facts` fails (0 pass, 1 fail).
- [x] T052 Production wiring in `src/git-service/main.ts`: pass the `background` seams (clock, timer, `runner.networkFacts`, and `emit` as the `event` frame). Test first in `tests/contracts/service-boundary.test.ts`: `backgroundSettings` with `enabled: false` and a target starts no process (FR-001); a background run adds command-log records with policy `background` and no credential value (FR-027, plan.md D4). Control mutation: read a missing setting as on; the case turns red. Depends on T019, T029, T031, T032, T037, T054.
  - Correction 2026-12-14: the control above cannot turn red through the service boundary, because the real timer waits at least 5 minutes. Add the test "T052: setBackgroundTarget null succeeds in the production service" in `tests/contracts/service-boundary.test.ts`. Control mutation: remove `background` from `main.ts`; the case gets `SERVICE_UNAVAILABLE` and turns red. Add in `tests/contracts/autofetch.test.ts` "the production seams write a public event that ServiceEvent accepts". The production seams are one exported factory in `background-fetch.ts`: `performance.now`, `setTimeout` with `clearTimeout` (at most 86,400,000 ms), `runner.networkFacts()`, and `emit` as the public `event` frame.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/service-boundary.test.ts` 76 pass, 0 fail, `tests/contracts/autofetch.test.ts` 73 pass, 0 fail, and `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail. Named control (remove `background` from `main.ts`): 75 pass, 1 fail; "T052: setBackgroundTarget null succeeds in the production service" turns red.
- [ ] T055 `Local: Rust` Send the `windowShown` signal (contracts/operations.md Δ3, FR-022, plan.md D2, orchestrator default 2026-12-14). In `src-tauri/src/lib.rs`, a `Resized` or `Focused(true)` event of `MAIN_WINDOW` makes the shell read the window state. The shell sends `windowShown` only when the operating system state changes from not shown to shown. It reads the start state when the window handle binds. Test first in `src-tauri/src/service.rs`: `a_restore_sends_one_window_shown_and_a_minimize_sends_none`. Control mutation: send on every `Resized`; the case turns red. Covers WP-1 with T034, T037, and T054. Depends on T037, T053. The service side of a `windowShown` during a running attempt is in T038 (rule 2026-12-14).
  - Evidence 2026-12-15: trunk pre-flight on merge 4220ea08: `cargo test --locked` 854 pass, 0 fail, 16 ignored; ORIGIN in the trunk run worktree. Named control (send on every `Resized`): `a_restore_sends_one_window_shown_and_a_minimize_sends_none` fails (0 pass, 1 fail). Open: the test injects the window state. The `lib.rs` `Resized` and `Focused` path ran in no packaged build. Packaged run owed: T060 (no test of branch 027-packaged minimizes the window yet).
  - Update 2026-12-15: commit 75853196 adds the packaged T060 case `tests/windows/autofetch-window.test.ts`. It ran the `lib.rs` window path on an app copy and passed (evidence under T060).
  - Update 2026-12-16: T060 is done (user decision 2026-12-16), so the packaged run of the `lib.rs` window path is no longer owed. Open: no recorded test covers the start-state read when the window handle binds (`bind_owner_window`).
- [x] T056 `Local: Rust` Send `enabled` as `enabled && NETWORK_FACTS` in `background_signal` of `src-tauri/src/service.rs` (FR-023, orchestrator default 2026-12-14, Q6 of 2026-12-14). Test first in `src-tauri/src/service.rs`: `an_unavailable_build_sends_enabled_false`. Control mutation: send the stored `enabled`; the case turns red. Depends on T053.
  - Evidence 2026-12-15: trunk pre-flight on merge 4220ea08: `cargo test --locked` 854 pass, 0 fail, 16 ignored; ORIGIN in the trunk run worktree. Named control (send the stored `enabled`): `an_unavailable_build_sends_enabled_false` fails (0 pass, 1 fail).
- [x] T057 Send one result event per attempt with the sum over all remotes (FR-024 to FR-026, user decision 2026-12-14, Q2 of 2026-12-14), and add the Git exit code per remote (contract gap G4). Files: `src/contracts/envelope.ts` (`FetchRemote` gets `exitCode`, an integer, or null when no exit code exists), `src/git-service/sync.ts`, `src/git-service/session.ts`, `src/git-service/background-fetch.ts`, and the exported schemas (`bun run export:schemas`). Count the changed remote-tracking references over every porcelain line, not over the listing that `SYNC_FETCH_LISTED_REFS` bounds. Never emit `value: null` (Q5 of 2026-12-14). Tests first: in `tests/git/sync-fetch.test.ts` "a failed fetch carries Git's exit code"; in `tests/contracts/autofetch.test.ts` two remotes give one event with the sum, a failed remote gives one `failed` event, a deadline gives no exit code (Q3 of 2026-12-14), and a helper skip without a value has no `value` field. Control mutation: send one event per remote; the two-remote case turns red. Depends on T012, T019.
  - User decision 2026-12-14 (G7 closed): `ServiceEvent` in `src/contracts/envelope.ts` gets `failures: [{ remote, exitCode?, output }]` for outcome `failed` only, with 1 to `SYNC_REMOTES` entries in fetch order. The top-level `remote`, `exitCode`, and `output` equal `failures[0]`. The outputs of all entries together stay within the `OutputTail` bound. A null `FetchRemote.exitCode` gives an entry without `exitCode`. Tests first in `tests/contracts/autofetch.test.ts`: golden vectors for one and two failed remotes; a `failed` event without `failures`, a top-level `remote` other than `failures[0].remote`, and `failures` on another outcome are refused; two failed remotes give one event with two entries in fetch order. Second control mutation: emit only the first failure; the two-failure case turns red.
  - User decision 2026-12-14 (G8 closed; wire form orchestrator default 2026-12-14): the end-of-attempt event gets `skipped: [{ remote, reason }]`, with 1 to `SYNC_REMOTES` entries in fetch order and `reason` from `BACKGROUND_SKIP_REASONS`. Leave the field out when no remote was skipped. A per-remote skip event during the attempt has no `skipped`. When every remote is skipped, the end event has outcome `skipped`, with `remote` and `reason` of `skipped[0]`. Tests first in `tests/contracts/autofetch.test.ts`: golden vectors for a fetched event with one skipped remote, a failed event with two skipped remotes, and an all-skipped end event; an empty `skipped` is refused; an attempt with one fetched and two skipped remotes gives one end event with two `skipped` entries in fetch order. Third control mutation: leave out `skipped`; the skipped case turns red.
  - Orchestrator default 2026-12-14: a `skipped` entry carries the optional `value` of the top-level rule (redacted helper, never null, absent without a value; only reason `helper`). `session.ts` keeps the `value` of each skipped remote. The top-level `value` of an all-skipped end event equals `skipped[0].value`. Vector `tests/vectors/valid/background-event-skipped-helper-value.json`; the shell vector count in `schema.rs` rises by 1.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch.test.ts` 73 pass, `tests/git/autofetch-gate.test.ts` 30 pass, `tests/git/sync-fetch.test.ts` 21 pass ("027 G4: a failed fetch carries Git's exit code"), and `tests/contracts/vectors.test.ts` 1498 pass, 40 skip, 0 fail. `cargo test --locked` 854 pass, 0 fail. The two-remote and the all-skipped attempt cases are in `tests/git/autofetch-gate.test.ts`. Controls in the control worktree (branch 027-finish, same 027 code), each file restored and equal (`cmp`): one event per remote gives 16 pass, 14 fail, "T015: All remotes fetches each remote" included; only the first failure gives 29 pass, 1 fail; no `skipped` gives 28 pass, 2 fail (the two skipped cases); the FR-026 count over 1,000 lines gives 29 pass, 1 fail; the shell check without the `skipped` null check fails `the_golden_vectors_give_their_expected_results_in_the_shell`.
- [x] T058 [US1] [US4] Wire the renderer (FR-001 to FR-005, FR-024). `src/frontend/app/Workbench.tsx` calls `setBackgroundTarget` when the active repository changes, and with `null` when no repository is active. `src/frontend/bridge.ts` listens for the window event `background-fetch` and passes the event to the status line of T039. `src/frontend/settings/SettingsDialog.tsx` `syncSettingsOf` keeps `backgroundFetch`. DOM tests first next to these files: one `setBackgroundTarget` call per change of the active repository; a `background-fetch` event reaches the status line; a settings save keeps `backgroundFetch`. Control mutation: drop `backgroundFetch` in `syncSettingsOf`; its case turns red. Depends on T005, T021, T039, T052.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08 (`bun run test:all` exit 0, 502 of 502 files; ORIGIN in the trunk run worktree): `tests/contracts/autofetch-wiring.test.tsx` 5 pass, `tests/contracts/autofetch-settings.test.tsx` 24 pass, and `tests/contracts/bridge.test.ts` 18 pass, 0 fail each. Named control (drop `backgroundFetch` in `syncSettingsOf`): 0 pass, 24 fail; "settings wiring (T058) > a save of another app setting keeps backgroundFetch" turns red. Every other case of the file also fails: the page reads no setting and throws a `TypeError`. ORIGIN in the control worktree; the file is restored and equal (`cmp`).

## Phase 8: Packaged runs (`Local: package`)

- [ ] T041 `Local: package` IME evidence for the minutes field: a CDP composition in the field applies no value and starts no action (constitution VI). Control mutation: apply on `input` during composition; the case turns red.
  - Open 2026-12-11: needs packaged runs.
  - Moved to 0.1.9 (user decision 2026-12-16): the IME evidence for the minutes field. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9.
- [ ] T051 `Local: package` Probe P7 (null profile) and probe P8 (Pageant window) of research.md. Record results in R8 and R5.
  - Open 2026-12-11: needs packaged runs.
  - Runbook note 2026-12-17: in `autofetch-facts.test.ts`, the control "the window watch sees a new window" skips under the same condition as P8. A skip never counts as a pass.
- [x] T042 `Local: package` SC-001: 60 minutes with the setting off, CIM process records of the app tree. Zero `git fetch` and zero `ls-remote` processes.
  - Open 2026-12-11: needs packaged runs.
  - Evidence 2026-12-15 (commit 75853196, app copy built from 4220ea08 plus tests): `tests/windows/autofetch-idle.test.ts` gives 1 pass in 3610 s with `backgroundFetch: false`. The CIM records show no `git fetch` and no `git ls-remote` process in the app tree during the idle time. Control first: a user Fetch ran before the idle time, and the poller saw its `fetch` process.
  - Gate (2026-12-17): on the 0.1.8 release gate app copy 229d62ca (freeze 6660f454), `autofetch-idle.test.ts` gave 1 pass, 0 fail, 0 skip in 60.2 min. ORIGIN names the gate app copy.
- [ ] T043 `Local: package` SC-002: the US2 matrix with window enumeration of every process in the fetch tree. Depends on T007, T008, T028.
  - Open 2026-12-11: needs packaged runs.
  - Gate (2026-12-16/17): G1 (freeze 6660f454, app copy 229d62ca) ran `autofetch-matrix.test.ts`: 6 pass, 0 fail, 1 skip (PuTTY). Open: T007, T008, and T028 are not ticked, and the skip never counts as a pass.
- [ ] T044 `Local: package` SC-003 and probe P6: 20 yields in one instance and 20 across two app copies. Record in research.md R6. Depends on T033.
  - Open 2026-12-11: needs packaged runs.
  - Gate (2026-12-17): on the 0.1.8 release gate app copy 229d62ca (freeze 6660f454), `autofetch-perf.test.ts` gave 20 of 20 yields within 5000 ms in one instance (median 263 ms, max 298 ms) and 20 of 20 across two app copies (median 291 ms, max 332 ms). The T045 rerun gave 20 of 20 in one instance again (median 261 ms, max 297 ms). Open: T033 is not ticked, and research.md R6 still says P6 is "not run yet".
  - Record (2026-12-18): research.md R6 probe P6 now holds the gate values. Open: T033 is not ticked.
- [ ] T045 `Local: package` SC-006 and plan.md "Budgets": renderer long tasks, line latency, gate reads, yield median, network facts time, and service memory for the schedule (≤ 64 KiB per window). A missed budget stays a failure.
  - Open 2026-12-11: needs packaged runs.
  - Gate (2026-12-17): the first gate run on app copy 229d62ca (freeze 6660f454) failed plain attempt 1: line 247.8 ms against 100 ms. Gate reads 167 ms, no long task. The schedule memory case passed: 1138 bytes per schedule against 64 KiB.
  - Cause (2026-12-17): a split run showed that the old test added a page performance clock span to a system clock span. The page clock drifts from the system clock. Commit 9678c961 measures each part of the span on one clock (plan.md "Budgets").
  - Rerun (2026-12-17) of the case "SC-003 in one instance" with 9678c961 on the gate app copy: 1 pass. Line 74, 71, and 77 ms (budget 100 ms). Re-read 64, 59, and 64 ms (record only). Gate reads 164, 159, and 162 ms (budget 300 ms). No long task. Yields 20 of 20 within 5000 ms, median 261 ms, max 297 ms. ORIGIN names the gate app copy. Control: a page block of 150 ms in the run gives line 249 ms and a long task of 166 ms; the case is red.
  - Open: the network facts budget (50 ms, shell) has no exact observation point in the packaged app. The test records an upper bound of 211 to 222 ms and asserts nothing (`tests/windows/autofetch-perf.test.ts` header). A missed or unmeasured budget is not a pass.
  - User decision 2026-12-17: 0.1.8 records the network facts budget as unmeasured. T062 adds the observation point in 0.1.9. Gate status: freeze #3 (6660f454) gate found the T045 line time red (a test clock fault, fixed in 9678c961); freeze #4 (31bb570b) phase 027 (app copy e9c7500d…, 2026-12-18) gave `autofetch-perf.test.ts` 3 pass, 0 fail: T045 one-clock line 82, 72, and 72 ms (budget 100 ms); T044 20 of 20 yields within 5000 ms in one instance (median 258 ms, max 303 ms) and 20 of 20 across two instances (median 292 ms, max 314 ms). `autofetch-idle.test.ts` gave 1 pass with 0 network Git processes in 22,827 samples.
- [ ] T046 `Local: package` Accessibility: keyboard, names, contrast, forced colors, both densities on B1 and B2 states.
  - Open 2026-12-11: needs packaged runs.
  - Update 2026-12-16: contrast, forced colors, and both densities moved to 0.1.9 (user decision 2026-12-16), and so did the IME evidence of T041. The Windows contrast theme case of `tests/windows/autofetch-settings-packaged.test.ts` needs the user. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. Smoke runs 2026-12-15 on the trunk app copy app-trunk-164e4629 (`arbareto.exe` SHA-256 92ee1f40…), each file on the first run: `autofetch-settings-packaged.test.ts` 2 pass, 0 fail, 1 skip (no Windows contrast theme is on, T046); `autofetch-window.test.ts` 1 pass; `autofetch-gcm.test.ts` 2 pass; `autofetch-ssh.test.ts` 2 pass; `autofetch-matrix.test.ts` 6 pass, 1 skip (PuTTY, T043); `autofetch-facts.test.ts` 0 pass, 3 skip (no offline host for T051 P7, no Windows Sandbox for T051 P8). Keyboard and names stay open.
  - Gate (2026-12-16/17): G1 (freeze 6660f454, app copy 229d62ca) gave the same counts: `autofetch-settings-packaged.test.ts` 2 pass, 1 skip (contrast theme); `autofetch-window.test.ts` 1 pass; `autofetch-facts.test.ts` 3 skip. Keyboard and names stay open.

## Phase 9: WSL (`Local: WSL`)

- [x] T047 `Local: WSL` Failing then green tests in `tests/wsl/autofetch.test.ts`: wrapper mode `background` exports exactly the three values; gate reasons `ssh-program`, `helper` (the `/mnt/c` GCM path), `trust`; a yield in a WSL repository; the host cost fact applies. Control mutation: drop `GCM_INTERACTIVE` from the export; its case turns red. Depends on T028, T033, T038.
  - Open 2026-12-11: needs a WSL run.
  - Gate G2 (2026-12-19): `bun run test:all` ran from 2c5d2eae with the WSL distro `Ubuntu-26.04` in 263.9 min. It reported 511 of 511 files, and every `ORIGIN` line named the checkout under test. The parallel group passed: 441 files, 13,094 tests. The serial group had 70 files: 1,240 pass, 27 skip, 2 fail. Both fails are in this file, and the gate logs hold no earlier green run of this file. Fail 1 (`autofetch.test.ts:135`): the env compare also found `INVOCATION_ID` and `WSL_INTEROP`. Each `wsl.exe` start sets these two. Fail 2 (`:164`): the stored GCM path was cut at the space (`/mnt/c/Program`). Git runs an absolute helper path through the shell, so the fixture must escape the space. Both are test faults; the product is correct. Fix ffc78390 changes only tests: the export case compares only the wrapper export names of `wsl-process.json`, and a user Fetch must have neither background name. The fixture escapes the space, and `tests/git/autofetch-gate.test.ts` adds the same escaped value on Windows. That file gave 30 pass, 0 fail; its control (no backslash) gave 29 pass, 1 fail. User decision 2026-12-19: rerun only the two changed files, each with a red control, and the WSL phase; no full G2 rerun.
  - Done (2026-12-20): the WSL rerun ran from ffc78390 in the frozen checkout. App copy e9c7500d… stays the release package. `tests/wsl/autofetch.test.ts` on `Ubuntu-26.04`: 4 pass, 0 fail, 0 skip, and every `ORIGIN` line names the checkout under test. OBSERVATION: background `GCM_INTERACTIVE=never SSH_ASKPASS_REQUIRE=never GIT_TERMINAL_PROMPT=0`; user `GIT_TERMINAL_PROMPT=0`. Control: without `GCM_INTERACTIVE` in the `background` export of `wsl-process.json`, the export case turned red (`autofetch.test.ts:137`, `toEqual`): 3 pass, 1 fail. The file was then restored byte for byte. `tests/git/autofetch-gate.test.ts`: 30 pass, 0 fail, with `t027-helper-escaped-space`. WSL phase: `tests/wsl/registration.test.ts` on `Ubuntu-24.04` (Git 2.43.0) gave 46 pass, 5 skip (`distro-git-2.55`, expected on 24.04), 0 fail; both F24 cases pass. Linux check: a bundle of ffc78390, cloned in `Ubuntu-26.04`, gave `cargo check --locked --manifest-path src-tauri/Cargo.toml` exit 0. Gate verdict: every functional test is green on the release package. Only the perf misses that the user waived stay red.

## Phase 10: Close

- [ ] T048 Update README "Development" only if a new verified command exists. Update the user-visible changelog entry for the next version.
  - Open 2026-12-11: the changelog entry waits for the release.
- [ ] T049 Run `/speckit-converge` and fix the gaps it finds.
  - Open 2026-12-11: `/speckit-converge` did not run.
  - Note 2026-12-15: `/speckit-converge` ran on the trunk records and appended T060 (Phase 11). The task stays open until T060 and the other gaps close.
- [ ] T050 Independent review by `reviewer` of the whole diff: correctness, security (no prompt, no credential in logs), heuristics, and over-engineering. Record findings in this feature's artifacts.
  - Open 2026-12-11: needs the `reviewer` run.
  - Status (2026-12-20): the post-release review 2026-12-20 read the 027 code of v0.1.7..v0.1.8 (research.md R10). It did not read these 027 parts: the `fetch_yield.rs` and `settings.rs` mutex code beyond the earlier review-l33, and the WSL wrapper script text. The task stays open for these parts. Target: 0.1.9 (orchestrator default 2026-12-20). The findings are T064 to T066.
  - Status (2026-12-20, follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-D.md) read `fetch_yield.rs` in full, the `settings.rs` mutex and yield code (lines 1520-2006), the `wsl-process.json` `wrapper` array in full, and the `git_env.rs` and `wsl.rs` diffs (research.md R11). Still not read: `src-tauri/src/network.rs` (c3c8ce8d) and the `process_requests.rs` side of the `started` frame beyond the mode map (6b300e1f, c3c8ce8d, d48dadaf). The task stays open. Target: 0.1.9.
- [ ] T059 Full verification before the ticks: `bun run test:all`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `bun run typecheck`, and `bun run export:schemas --check`, each with `ORIGIN` lines in the checkout under test. A missed run stays a failure. Depends on T048 to T050, T055 to T058.
  - Evidence 2026-12-15: trunk full run on merge 4220ea08, ORIGIN in the trunk run worktree. `bun run test:all` exit 0, 502 of 502 files: parallel 12979 pass, 0 fail, 51 skip; serial 1230 pass, 0 fail, 28 skip. Pre-flight: `bun run typecheck` exit 0, `bun run export:schemas --check` exit 0, `cargo test --locked` 854 pass, 0 fail, 16 ignored. Open: T048 to T050 and the packaged proof of T055 are open.

## Dependencies and parallel work

- Phase 1 first. T005 gates T017, T021, T036, T039, T058.
- Phase 2 probes run in parallel, except T010, which runs after T031 (Phase 6) because it needs the yield. T027 depends on T006 and T009. T043 depends on T007 and T008.
- Phase 3 before Phases 4 to 7.
- US1 before US2 and US3 (the schedule and the sync path). US4 needs only the schedule.
- Phases 8 and 9 after the stories. Phase 9 runs alone on the host.
- Convergence (Phase 11): T060 depends on T037 and T055 and runs in the packaged session of WP-4.
- Note (2026-12-20): T064 to T067 (Phase 11) wait for no task. T050 closes after its unread parts.
- Wiring: T053 after T012. T054 after T037 and T012. T052 after T019, T029, T031, T032, T037, and T054.
- Finish plan of 2026-12-14: land the shell first (WP-1: T034, T037, T054, T055, T056), then the service (WP-2a: T052, T057; WP-2b: the open gaps of T006, T015, T020, T024, T025, T029, T035), then the frontend (WP-3: T017, T021, T036, T039, T058). The packaged runs (WP-4: T007, T008, T010, T041 to T046, T051), WSL (WP-5: T047), and the close (WP-6: T048 to T050, T059) follow. Contract gap G7 is closed (user decision 2026-12-14). T039 also depends on T057.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 to FR-003 | T014, T017, T018, T021, T042, T052, T053, T058, T064 |
| FR-004, FR-005, FR-007 | T015, T019, T022, T052, T053, T058, T064, T065, T066 |
| FR-006 | T016, T020 |
| FR-008, FR-009 | T024, T027 |
| FR-010, FR-011 | T006, T007, T008, T023, T026, T043 |
| FR-012 to FR-015 | T009, T024, T025, T027 |
| FR-016, FR-017 | T020, T029 |
| FR-018 to FR-020a | T010, T029 to T033, T044, T064, T067 |
| FR-021 to FR-023 | T034, T035, T037, T038, T051, T054, T055, T056, T060 |
| FR-024 to FR-026 | T036, T039, T045, T057, T058, T061 |
| FR-027 | T025, T052 |
| FR-028 | T047, T063 |
| SC-001 to SC-008 | T042, T043, T044, T029, T040, T045, T028, T047, T062 |

## Implementation strategy

Ship US1 and US2 together: a schedule without the gate breaks the no-prompt decision. US3 must land before the setting is available to users. US4 completes the network rules. Until US4 lands, the setting stays unavailable on every platform.

## Phase 11: Convergence

- [x] T060 MEDIUM `Local: package` Prove the shell window path of T055 and T037 in a packaged app copy. Minimize the window while an attempt is due: the attempt pauses `hidden`, shows no line, and starts no Git process. Restore the window: one `windowShown` reaches the service, and the attempt runs. Control mutation: send `windowShown` on every `Resized`; the case turns red. Gap 2026-12-15: the unit tests inject the window state, and no `tests/windows` file of branch 027-packaged minimizes the window. T051 (probe P7) and T045 cover the real network facts read. Depends on T037, T055. Per FR-022 (partial)
  - Evidence 2026-12-15 (commit 75853196, app copy built from 4220ea08 plus tests): `tests/windows/autofetch-window.test.ts` gives 1 pass. The minimize came 298 s before the due time. At due+60 s there was no `background-fetch` event, no line change, and no fetch process. After the restore, `running` arrived 232 ms later, and the attempt ended `fetched`. Open: the packaged case proves at least one `windowShown`, not exactly one; a second frame changes no observable state. The shell unit test `a_restore_sends_one_window_shown_and_a_minimize_sends_none` covers "exactly one", and the named control turns that test red (T055). No control build ran for the packaged case. The case shows no event during the pause, so it does not read the `hidden` value.
  - Done 2026-12-16 (user decision 2026-12-16): T060 closes on two proofs. Real app: `tests/windows/autofetch-window.test.ts` (commit 75853196) passed again on the trunk app 92ee1f40 on 2026-12-15. Unit: the `hidden` cases of `pauseOf` in `tests/contracts/autofetch.test.ts` and the three T035 `hidden` cases in `tests/git/autofetch-gate.test.ts` read the reason. Run 2026-12-16 on trunk 0b7778dd, ORIGIN in the records worktree: 73 pass, 0 fail, and 30 pass, 0 fail. Control (remove the `hidden` line of `pauseOf` in `src/git-service/background-fetch.ts`): 71 pass, 2 fail, and 27 pass, 3 fail. The `hidden` cases turn red. The file is restored and equal (`cmp`). The named packaged control (send on every `Resized`) did not run. The T055 unit test and its control cover "exactly one".
- [ ] T061 0.1.9 Lock-file hint for a failed background fetch (plan.md P7, research.md R6 probe P5). The failure details of a background fetch add one fixed line. The line tells the user to close other Git programs and to remove the lock file that Git names. The line is not keyed on Git message text. The exact text needs user approval before any code change. After approval, add the line to spec.md FR-025 and plan.md "Texts". Moved to 0.1.9 (user decision 2026-12-17). Per FR-025
- [ ] T062 0.1.9 Network facts time. Log the network facts request in the service with its start and end, so a packaged test can time the plan.md "Budgets" row "Network facts request, shell" (at most 50 ms). 0.1.8 does not measure it (T045 note). Then assert the budget in `tests/windows/autofetch-perf.test.ts`. A control mutation (a delay above 50 ms) turns the case red. `Local: package`. Moved to 0.1.9 (user decision 2026-12-17). Per SC-006, plan.md "Budgets".
- [ ] T063 0.1.9 Control for the `WRAPPER_EXPORTS` filter of `tests/wsl/autofetch.test.ts` (F6 commit ffc78390, T047). The export case compares the `differing` keys only against `WRAPPER_EXPORTS`, a set built from the `wrapper` lines of `src/contracts/wsl-process.json`. In the T047 proof, the control mutation turned red at the unchanged `BACKGROUND_ONLY` assertion (line 137), not at the filter. Add a control that proves the filter itself: a case where a wrapper export differs between the two starts turns the compare red, or a unit assertion that `WRAPPER_EXPORTS` holds the exact names that the wrapper exports. Pass condition: the new control turns red when the filter is removed or `WRAPPER_EXPORTS` is empty, and the test prints its `ORIGIN`. Origin: the T047 proof of 2026-12-20. `Local: WSL`. Per FR-028.
- [ ] T064 0.1.9 Fix the post-release review nits (one task; research.md R10, report in local scratch review-0118/018-027.md). Nit 1: `session.ts` tells a cross-instance BUSY apart by the presence of `remedy`. `exclusion.ts` also sets a remedy for a user yield timeout, and today only a user entry reaches that line. A later remedy on the background BUSY would turn `silent` into `done`. Fix: return an explicit reason (for example `reason: "cross-instance"`) from `exclusion.ts`, and test it. Nit 2: in All remotes mode, the `fetch-all` review issues a sync review token that no run consumes; each remote gets its own review. It is not a leak (refresh deletes it). Fix: pass a flag so that the list read issues no token, or accept it. Nit 3: `validMinutes` in `background-fetch.ts` has only test callers. Fix: delete it, or use it where the service takes the shell signal. Target: 0.1.9 (orchestrator default 2026-12-20). Per FR-003, FR-005, FR-019
- [ ] T065 0.1.9 Review suspicion, not verified: `run()` in `src/git-service/background-fetch.ts` has no catch. A throw from `attempt` leaves the schedule unarmed and gives an unhandled rejection from `void run()`. The review found no throw path (`scheduleRead` and `networkFacts` catch), but did not prove `syncs.sync` safe. Write a failing test with a throwing `attempt` first. If it fails, catch in `run()` and arm the next attempt. Target: 0.1.9 (orchestrator default 2026-12-20). Per FR-004
- [ ] T066 0.1.9 Review suspicion, not verified: `Workbench.tsx` sends `setBackgroundTarget` and ignores the reply. A rejected reply (`UNKNOWN_TARGET`) leaves the schedule on the old target until the next repository change. The review found no case where the renderer sends an unregistered ID. Check the reply path, and handle the rejection if a case exists. Target: 0.1.9 (orchestrator default 2026-12-20). Per FR-004
- [ ] T067 0.1.9 Review suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-D.md)): in `src-tauri/src/settings.rs:1626-1655`, a background take in instance C creates the event and then fails the mutex that a user operation of instance A holds. In that short window, a user take in instance B can `set` the event of C and wait up to `BACKGROUND_YIELD_MS`. It then gets a `yield` timeout instead of an immediate BUSY. Both end as a refusal; only the delay differs. Probe it first. The report gives no fix. Target: 0.1.9. Per FR-020
