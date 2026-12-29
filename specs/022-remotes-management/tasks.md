---

description: "Task list for the Remotes Management feature"
---

# Tasks: Remotes Management

**Input**: Design documents from `specs/022-remotes-management/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-008) and constitution IV require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each test task names one control mutation that must turn its tests red. No test passes by default.

**Organization**: Phase 1 holds the mockup (WP1). Phase 2 holds the contracts (WP2). Phases 3 to 6 hold the service by user story (WP3, WP4). Phase 7 holds the frontend (WP5). Phase 8 holds the packaged qualification (WP6). Phase 9 holds WSL (WP7). Phase 10 holds the review and the doc pass (WP8). Phase 11 holds the post-release review findings for 0.1.9 (2026-12-20).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its phase. It depends on no incomplete task of that phase.
- **[Story]**: The user story of spec.md (US1 to US5).
- **WP and agent**: Each task names its plan.md work package and its agent.
- **Requirements**: Each task names the spec FR and SC IDs that it proves or builds.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: package` needs the packaged Windows build on the reference host. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: The 001 to 015 texts stay unchanged until T040. No other task edits them.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.
- **Code gate**: Every code task (T003 to T024) waits for the user approval of the mockup (T002). Features 016 to 024 run in parallel. Before T005 and T024, the agent rebases its plan on the `main` state of `envelope.ts`, `SettingsView.tsx`, and `ReferencesSidebar.tsx` and records the merge order in plan.md. Note (2026-12-11): T002 is done, so the code gate is open. The seven texts of plan.md "Wording open" still gate the ticks of T019 to T022. Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Texts approved with the wording pack"). They no longer gate T019 to T022.

## Harness and tick rules

- The 001 "Test harness rules" stay in force (`specs/001-desktop-qualification/tasks.md`): `printOrigin`, one control mutation per test task, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and source headers.
- A green run proves nothing until it prints `ORIGIN` lines that name the checkout under test. The control mutation of the task must turn the same run red.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, a real remote, the user's configuration, or a real distro user's files. Every remote is a local bare repository over a file path. URLs with credentials use `example.invalid`.
- Oracles: the same Git command on a copy of the fixture. Tests compare the configuration bytes by SHA-256 and the `for-each-ref` output.
- A test that asserts a refusal asserts its code, never a message text (SC-003).
- Each new test file in `tests/contracts`, `tests/git`, or `tests/wsl` adds its line to `tests/groups.json` in the same task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs check that the dry-run `ORIGIN` names the `ARBARETO_APP_DIR` copy.
- Packaged and perf runs run in the foreground, alone, under the 001 test gate rules, with a hard timeout and cleanup of their processes by PID.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines.

## Phase 1: Mockup (WP1)

- [x] T001 [WP1, frontend-implementer] Build the static HTML mockup boards of plan.md "Mockup needed": Remotes-List, Remotes-Forms, Remotes-Remove, Remotes-Prune, Remotes-Sidebar. Use the plan.md texts and tokens. Mark all data as sample data. Load `arbareto-ux`, `frontend-design`, and `web-design-guidelines`. No product code. FR-001 to FR-006, FR-015, FR-020, FR-025.
  - Open (2026-12-11): the mockup boards do not exist.
  - Done (2026-12-11): the five boards exist in the local scratch mockup `022-remotes.html`, with sample data marked as sample. The user approved them (T002).
- [x] T002 [WP1, user] Batched user review of T001 together with the other 016 to 024 boards. Record the decisions and the answers to plan.md Q1 to Q3 in spec.md Clarifications and plan.md. Run `/speckit-analyze` after any tasks.md edit. Gate for T003 to T024.
  - Open (2026-12-11): needs the user review. The service code of T003 to T018 exists before this gate. Note (2026-12-11): the Done line below closes this.
  - Decided (2026-12-11): the user approved Q1 to Q3 and the SC-008 budgets as stated. spec.md Clarifications session 2026-12-11 and plan.md record it. The T001 mockup review is still open. Note (2026-12-11): the Done line below closes the mockup review.
  - Done (2026-12-11): the user approved the T001 mockup as recommended, with each marked text exactly as drawn and the five review answers. spec.md Clarifications session 2026-12-11 and plan.md D10 to D13 and "Visible texts" record it. Seven marked texts have no drawn wording; plan.md "Wording open" lists them for T019 to T022. `/speckit-analyze` did not run after this edit.
  - Note (2026-12-11): `/speckit-analyze` ran after this edit: 1 CRITICAL, 6 HIGH, 9 MEDIUM, 4 LOW. The document fixes are in spec.md, plan.md, tasks.md, and checklists/requirements.md. The CRITICAL finding and two HIGH findings need a user decision.
  - Note (2026-12-11): Decision 2026-12-11 (main session) closes the CRITICAL finding (plan.md "Budgets") and the FR-026 Tab stop finding (two Tab stops). The user approved the FR-006 default on 2026-12-11.
  - Note (2026-12-11, late batch): the user approved the wording of the seven texts and the eight leftover defaults, FR-006 included, so the FR-006 finding is closed (spec.md Clarifications session 2026-12-11, plan.md "Texts approved with the wording pack").
  - Decision 2026-12-11 (main session): the B8 base fixture is M, so the B8 limit is 500 MiB (plan.md "Budgets"). This unblocks T025.

## Phase 2: Contracts (WP2)

- [x] T003 [P] [WP2, implementer] Write failing contract tests in `tests/contracts/remotes-contract.test.ts` for `listRemotes`, `remote-change`, `prune-check`, and `remote-prune`: payload bounds, `RemoteUrl` refuses NUL, CR, and LF, the change kinds, no raw URL field in any result, and the refusal codes of data-model §5. Control mutation: allow LF in `RemoteUrl`. FR-003, FR-007, FR-011, SC-003.
  - Open (2026-12-11): the task names the control "allow LF in `RemoteUrl`", but the queue ran control c1 (the NUL, CR, LF rule in place of the control-character rule), as the test file header states. c1 turned red. The cases pass in run r1 (1,032 pass, 0 fail), and `ORIGIN` lines name the checkout under test.
  - Note (2026-12-11): the control that ran is c1: "restore the NUL, CR, LF rule in `RemoteUrl` in place of the Cc rule. The TAB, ESC, and C1 cases then turn red." (header of `tests/contracts/remotes-contract.test.ts`). This replaces the control text of the task line.
  - Status (2026-12-20): 0.1.8 ships this code. The G2 `test:all` at 2c5d2eae ran these tests (007 research.md "v0.1.8 pre-tag verification": two `tests/wsl/autofetch.test.ts` test-fault reds, rerun of the changed files only). No code gap stays. The tick needs a recorded run that names T003 with the c1 control. Target: 0.1.9.
  - Done 2026-12-22: `remotes-contract.test.ts` is green. The named control (LF allowed in `RemoteUrl`) and control c1 each turn the `RemoteUrl` case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T004 [P] [WP2, implementer] Add `MAX_REMOTES`, `PRUNE_CANDIDATES`, and `REMOTE_URL_BYTES` to `src/contracts/limits.ts` and the refusal codes to `src/contracts/errors.ts` (plan.md D6). Depends on T003.
  - Open (2026-12-11): T003 is open. The limits and the refusal codes are in the commit.
  - Note (2026-12-11): T004 depends on T003, so the [P] mark does not apply. T004 runs after T003.
  - Status (2026-12-20): 0.1.8 ships the limits and the refusal codes. The G2 `test:all` at 2c5d2eae ran their tests (007 research.md "v0.1.8 pre-tag verification"). Open: T003 only. Target: 0.1.9.
  - Done 2026-12-22: control: `PRUNE_CANDIDATES` of 5,001 turns the limits case of `remotes-contract.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T005 [WP2, implementer] Add the read operation `listRemotes`, the workbench actions `remote-change` and `remote-prune`, and the 003 sync action `prune-check` to `src/contracts/envelope.ts` (contracts/operations.md), export the schemas, and make T003 pass. Run the schema check. Depends on T003, T004.
  - Open (2026-12-11): T003 is open. The batch test queue ran no schema check (`bun run export:schemas --check`).
  - Status (2026-12-20): 0.1.8 ships the operations and the schemas. The G2 `test:all` at 2c5d2eae ran the contract tests (007 research.md "v0.1.8 pre-tag verification"). Open: T003, T004, and a recorded schema check that names T005. Target: 0.1.9.
  - Done 2026-12-22: the T003 cases are green, and the T003 controls are red. `bun run export:schemas --check` is green.
- [x] T006 [WP2, implementer, Local: Rust] Check whether the Tauri shell lists operations or mutations. Add the new names only where it does. Record "no change" with the file evidence otherwise. Depends on T005.
  - Open (2026-12-11): needs the Rust shell.
  - Note (2026-12-11): commit 34162862 made the shell change. The shell forwards and grants `listRemotes`, and `src-tauri/src/close.rs` names `remote-change` "Change remote", `remote-prune` "Prune branches", and `prune-check` "Prune". The commit message reports a green `cargo test` and a red control. The task stays open: it depends on T005, which is open.
  - Status (2026-12-20): 0.1.8 ships the shell change of 34162862. Open: T005 only. Target: 0.1.9.
  - Done 2026-12-22: the shell lists both. Commit 34162862 adds `listRemotes` to the grants and the action names to `close.rs`. The Rust list tests are green (22 pass, 0 fail). Control: no `listRemotes` grant in `main.json` turns "each contract operation has its handler and its grant" red. Each file came back by SHA-256.

## Phase 3: User Story 1 - List (P1, WP3)

- [x] T007 [US1] [WP3, implementer] Write failing tests in `tests/git/remotes.test.ts` for the list: scopes and origins, a global remote (read-only), a legacy `.git/remotes` file (read-only), a remote name with dots and one with a leading dash, several URLs, a helper URL, `insteadOf` count, `remote.pushDefault` in two scopes, the tracking count by refspec match without symbolic `HEAD` and with two remotes `a` and `a/b`, and the over-bound state. Assert that no result field holds `secret` from `https://user:secret@example.invalid/r.git` (SC-002). Control mutation: remove the `redactUrlUserInfo` call. FR-002 to FR-006, SC-002.
  - Open (2026-12-11): the legacy `.git/remotes` case checks that the list omits the name (research.md R8), not a read-only row. The other cases pass in run r1, and controls c2 (remove the `redactUrlUserInfo` call) and c14 turned red.
  - Note (2026-12-11): on Git 2.56, `git remote` does not list a legacy remote (research.md R8, spec.md Edge Cases). So the legacy case asserts that the list omits the name. The read-only row of the task text applies only to a Git that lists such a remote.
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran these cases (007 research.md "v0.1.8 pre-tag verification"). No code gap stays: the note above replaces the read-only row case. The tick needs a recorded run with the c2 control. Target: 0.1.9.
  - Done 2026-12-22: the named control (no `redactUrlUserInfo` call) turns the "US1 and SC-002" case of `remotes.test.ts` red. The legacy file case follows the note of 2026-12-11. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T008 [US1] [WP3, implementer] Implement `listRemotes` in `src/git-service/remotes.ts` and `remotes-commands.ts` with the `trust.ts` parser, `redactUrlUserInfo`, `urlHelper`, and the snapshot token of data-model §3. Depends on T005, T007.
  - Open (2026-12-11): T007 is open.
  - Note (2026-12-13, analyze E1): T008 builds FR-005 in the service: `urlHelper` and the `rewriteRules` count in `src/git-service/remotes.ts`. T020 shows the helper name and the rewrite note on the page. T007 and T019 test it (FR-002 to FR-006).
  - Status (2026-12-20): 0.1.8 ships `listRemotes`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T005 and T007 only. Target: 0.1.9.
  - Done 2026-12-22: the T007 cases are green, and the T007 control is red. The commands are in `remotes.ts`; no `remotes-commands.ts` exists.

## Phase 4: User Stories 2 and 4 - Add, URLs, default push remote (P1, P2, WP3)

- [x] T009 [US2] [US4] [WP3, implementer] Write failing tests in `tests/git/remotes.test.ts` for Add, Change URL, Set and Clear push URL, and the default push remote: configuration bytes equal Git's own command on a copy (SC-001); exit 2, 3, and 5 mapping; `invalid-remote-name` by `check-ref-format`; `remote-name-overlap` for `a/b` beside `a` and `x` beside `x/y`, for Add and Rename; `credentials-in-url`; `invalid-url`; `multiple-values`. Prove no network with `protocol.allow=never` in the owned global configuration and no new `refs/remotes/<name>/*` (SC-006). Control mutation: add `-f` to `remote add`. FR-007, FR-010 to FR-012, FR-023, SC-001, SC-003, SC-006.
  - Open (2026-12-11): no case covers `invalid-url`, and no case proves no network with `protocol.allow=never`. The other cases pass in run r1, and controls c3 (add `-f` to `remote add`) and c15 turned red.
  - Status (2026-12-20): 0.1.8 ships Add and the URL changes without the `invalid-url` case and without the SC-006 no-network case. The two cases stay open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gaps are closed. New cases in `remotes.test.ts`: `invalid-url` for an empty URL, NUL, CR, and LF, and an Add with such a URL. The schema refuses this Add first with `INVALID_REQUEST`, so the service never answers `invalid-url`. The no-network case runs with `protocol.allow=never`. Controls: `-f` in `remote add` turns the SC-006 case red. No `invalid-url` rule and no schema rule each turn a new case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
  - Done 2026-12-25: New case: a review with 256 remotes passes, and one with 257 gives `limit`. Controls: no check, and a bound of 255, turn it red.
- [x] T010 [US2] [WP3, implementer] Write failing external-change tests: a configuration change between the list read and the action gives `stale-remote` and unchanged bytes (SC-004); a merge in progress gives `OPERATION_IN_PROGRESS`; a second mutation gives busy. Control mutation: skip the token compare. FR-009, FR-013, SC-004.
  - Open (2026-12-11): no case covers "a second mutation gives busy". The other cases pass in run r1, and controls c4 (skip the token compare) and c11 turned red. Control c9 turned red only in its replacement run (local scratch), after the first c9 patch stayed green.
  - Evidence 2026-12-15 (FR-013 at the run): a merge that starts after the review now refuses the run with `OPERATION_IN_PROGRESS`, not `stale-remote`. A run-time `WORKBENCH_UNAVAILABLE` or `STALE_REVIEW` refusal still gives `stale-remote`, as before. `tests/git/remotes.test.ts` 28 pass. The control turned the new case red with `STALE_REVIEW`. "A second mutation gives busy" stays open.
  - Status (2026-12-20): 0.1.8 ships without the busy case (FR-013). The case stays open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gap is closed. New case: a second mutation during a change gives `BUSY`. Controls: no token compare turns the SC-004 case red. No busy rule turns the new case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
  - Done 2026-12-25: New cases: a new `branch.<b>.remote` between the review and the run, and "Stop using" on a default that changed, give `stale-remote`. Controls: no branch entry in the token, and no default check, turn them red.
- [x] T011 [US2] [US4] [WP3, implementer] Implement `remote-change` for add, set-url, set-push-url, clear-push-url, and push-default, with the re-read of FR-010 and the redacted bounded output. Depends on T008, T009, T010.
  - Open (2026-12-11): T009 and T010 are open. Control c10 turned red.
  - Status (2026-12-20): 0.1.8 ships `remote-change`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T009 and T010 only. Target: 0.1.9.
  - Done 2026-12-22: the T009 and T010 cases are green, and their controls are red.

## Phase 5: User Story 3 - Rename and Remove (P2, WP3)

- [x] T012 [US3] [WP3, implementer] Write failing tests: Rename and Remove equal Git's own commands on a copy (configuration bytes, `for-each-ref`, `branch.<b>.remote`); `custom-fetch-refspec` for a refspec without `:refs/remotes/<old>/`; the review lists branches that lose their upstream and the global `remote.pushDefault` note; Rename and Remove need the 004 `workbench` trust approval, and a URL change needs none (FR-008, research.md R6); key file entries move or go for every listed worktree, and stay for a missing worktree folder and after a failed action. Control mutation: drop the refspec check. FR-008, FR-014 to FR-016, FR-024, SC-001.
  - Open (2026-12-11): no case covers the key file entries or the listed worktrees. The other cases pass in run r1, and controls c5 (drop the refspec check) and c8 turned red.
  - Status (2026-12-20): the T013 cases in `tests/git/remotes.test.ts` (describe "remote-change: key file entries (T012, T013)") cover the key file entries and the listed worktrees. This closes the gap of the note above. The G2 `test:all` at 2c5d2eae ran them (007 research.md "v0.1.8 pre-tag verification"). The tick needs a recorded run with the c5 control. Target: 0.1.9.
  - Done 2026-12-22: the named control (no refspec check) turns the FR-014 case of `remotes.test.ts` red. The T013 controls cover the key file entries. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T013 [US3] [WP3, implementer] Implement rename and remove in `remote-change`, the review data for the confirmation, and the key file update through the 003 settings path (research.md R7). Depends on T011, T012. The key file part needs the shell settings path. Rename and Remove must not ship to users without it (spec FR-024). Note (2026-12-20): the key file part shipped in 0.1.8 (status line below).
  - Open (2026-12-11): the service side of the key file part is done. It acts only after a Git exit 0 and a re-read with the new state. Then it sends the process frame `keyFiles` with the key of each listed worktree (research.md R7). A failed settings write gives completed-with-effects with the result field `keyFiles`. Still open: the `keyFiles` handler in `src-tauri`. Still open: the frame and the result field in contracts/operations.md Δ3 and Δ5. Until the handler exists, the shell refuses the frame, and Rename or Remove ends completed-with-effects. The T013 cases in `tests/git/remotes.test.ts` have no run yet.
  - Done in 0.1.8 (2026-12-20): commit 1ffe8f78 adds the `keyFiles` handler (`src-tauri/src/process_requests.rs`, `key_files`). contracts/operations.md records the frame and the result field (the "Run result" note and Δ5). The FR-024 sentence that this task line cites is removed (note 2026-12-20). `tests/git/remotes.test.ts` has the T013 cases, and the G2 `test:all` at 2c5d2eae ran them (007 research.md "v0.1.8 pre-tag verification"). The notes above that call this part open are stale. The tick needs a recorded run that names T013. Target: 0.1.9.
  - Done 2026-12-22: controls: key files that move after a failed Git command turn "sends no keyFiles" red. No key file move turns the FR-024 case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). The Rust `key_file` tests are green (22 pass, 0 fail). Each file came back by SHA-256.
- [x] T014 [US3] [WP3, implementer] Write and pass interruption tests: cancel and process kill during Rename of a remote with 10,000 remote-tracking branches. The result reports the re-read state and no rollback; the key file entries stay unless the re-read shows the new name. Control mutation: report "done" without the re-read. FR-010, FR-017. Depends on T013.
  - Open (2026-12-11): no interruption test exists (Cancel or kill during a Rename with 10,000 remote-tracking branches).
  - Status (2026-12-20): 0.1.8 ships Rename without this test (constitution IV gap). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new cases in `remotes.test.ts`: Cancel and a process kill during Rename of a remote with 10,000 branches. Each result states the re-read state, and the key file entries stay. The named control ("done" without the re-read) turns both cases red. Key files that ignore the exit code turn both red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.

## Phase 6: User Story 5 - Prune (P2, WP4)

- [x] T015 [US5] [WP4, implementer-xhigh] Write failing tests in `tests/git/remotes-prune.test.ts` for the check: porcelain `-` lines only; `--no-prune-tags` with `fetch.pruneTags=true`; `prune-outside-remote-tracking` with a `+refs/*:refs/*` refspec; `prune-too-many` above 5,000; empty result; cancel and stall per 003 FR-003; the trust prompt before the check in an untrusted repository with a `reference-transaction` hook; and test vectors for the porcelain parser. Control mutation: accept a candidate outside `refs/remotes/`. FR-018 to FR-020.
  - Open (2026-12-11): no case covers Cancel, a stall, or the trust prompt before the check. The other cases pass in run r1, and control c6 (accept a candidate outside `refs/remotes/`) turned red.
  - Status (2026-12-20): 0.1.8 ships the Prune check without the Cancel, stall, and trust cases (constitution IV gap). The cases stay open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gaps are closed. New cases in `remotes-prune.test.ts`: a stalled check, Cancel of a check, and sync trust before the check. Controls, each red on its own case: a candidate outside `refs/remotes/` accepted; no Cancel answer; no stall remedy; no trust gate for the check. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T016 [US5] [WP4, implementer-xhigh] Implement `prune-check` in `src/git-service/remotes-prune.ts` with the 003 fetch runner, environment, PuTTY rules, and service-held plans. Depends on T005, T015.
  - Open (2026-12-11): T015 is open.
  - Status (2026-12-20): 0.1.8 ships `prune-check`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T015 only. Target: 0.1.9.
  - Done 2026-12-22: the T015 cases are green, and the T015 controls are red.
- [x] T017 [US5] [WP4, implementer-xhigh] Write failing tests for the apply step: one candidate moved after the check deletes none (SC-005); a symbolic `HEAD` candidate deletes only that ref (`no-deref`); a plan works once; a wrong count refuses; refs and reflogs equal `update-ref` on a copy. Control mutation: omit the old object ID. FR-021, FR-022, SC-005.
  - Open (2026-12-11): no case prunes a symbolic `HEAD` candidate. Only an input vector checks `no-deref`. The other cases pass in run r1, and controls c7 (omit the old object ID), c12, and c13 turned red.
  - Evidence 2026-12-15 (FR-013 at the prune run): a merge that starts after the review now refuses the run with `OPERATION_IN_PROGRESS`, not `prune-stale`, and the refs stay. The page shows the approved in-progress text for a prune review or run refusal. `tests/git/remotes.test.ts` with `remotes-prune.test.ts` 38 pass, and the `remotes-*` DOM tests 108 pass. Both controls turned the new cases red.
  - Status (2026-12-20): 0.1.8 ships the apply step without the symbolic `HEAD` case. The case stays open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gap is closed. New case: a symbolic candidate loses only itself, and its target stays. The named control (no old object ID) turns the vector case and the SC-005 case red. No `no-deref` turns the new case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
  - Done 2026-12-25: New case: a plan of another repository gives `UNKNOWN_TARGET`, deletes nothing, and stays. Control: no repository check turns it red.
- [x] T018 [US5] [WP4, implementer-xhigh] Implement `remote-prune` with one `update-ref --stdin -z` transaction, the re-read, and the 003 FR-013 refresh. Depends on T016, T017.
  - Open (2026-12-11): T017 is open.
  - Status (2026-12-20): 0.1.8 ships `remote-prune`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T016 and T017 only. Target: 0.1.9.
  - Done 2026-12-22: the T017 cases are green, and the T017 controls are red.

## Phase 7: Frontend (WP5)

- [x] T019 [P] [US1] [WP5, frontend-implementer] Write failing DOM tests for `RemotesPage`: every plan.md page and row state and text, two Tab stops (the list with roving focus and the page toolbar), non-color status, read-only reasons, and no raw URL in the DOM. Control mutation: render the unredacted value of a test bridge. FR-001 to FR-006, FR-026.
  - Open (2026-12-11): needs T002. No frontend test exists.
  - Note (2026-12-11): T002 is done. The tests also cover plan.md D10 (toolbar and "More actions" menu), D12 (Prune… on a read-only remote), and D13 (unavailable "Clear push URL" with its reason). Open: the busy reason and the read error heading have no approved wording (plan.md "Wording open").
  - Decision 2026-12-11 (main session): the tests assert two Tab stops: one for the remotes list and one for the page toolbar (FR-026, plan.md D10). This replaced "one Tab stop" in the task line (in place since 2026-12-20).
  - Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Texts approved with the wording pack"). The tests assert the approved busy reason and read error heading. No wording blocker stays.
  - Status (2026-12-20): `tests/contracts/remotes-page.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No frontend test exists" note above is stale. The tick needs a recorded run with the named control. Target: 0.1.9.
  - Done 2026-12-22: the test bridge sends only redacted rows, so the typed URL is the only raw value. The control shows this typed URL in the status text. It turns the FR-003 case of `remotes-page.test.tsx` red. A prefilled URL with sign-in data and a Tab stop on each toolbar control also turn a case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T020 [US1] [WP5, frontend-implementer] Implement `src/frontend/settings/RemotesPage.tsx` and its page entry in `SettingsView.tsx`. Depends on T008, T019.
  - Open (2026-12-11): needs T002.
  - Note (2026-12-11): T002 is done. Open: T008 and T019, and the wording of the busy reason and the read error heading (plan.md "Wording open").
  - Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Texts approved with the wording pack"). Open: T008 and T019 only.
  - Status (2026-12-20): 0.1.8 ships `RemotesPage.tsx` and its page entry. The G2 `test:all` at 2c5d2eae ran its DOM tests (007 research.md "v0.1.8 pre-tag verification"). Open: T008 and T019 only. Target: 0.1.9.
  - Done 2026-12-22: the T019 cases are green, and the T019 controls are red.
  - Done 2026-12-25: The page no longer checks the review reply for `prune-stale`. The contract defines this reason only for `RemotePruneRun`, and only the run path of the service gives it.
- [x] T021 [P] [US2] [US3] [US4] [US5] [WP5, frontend-implementer] Write failing DOM tests for the inline forms and the Remove and Prune confirmations: Cancel first focus, Enter does not confirm, the sign-in data field rule, refusal texts by code, the prune states, and the default push remote actions. Control mutation: focus the confirm button first. FR-011, FR-015, FR-020, FR-021, FR-023.
  - Open (2026-12-11): needs T002. No frontend test exists.
  - Note (2026-12-11): T002 is done. The tests also cover the approved form and refusal texts of plan.md "Visible texts". Open: five texts have no approved wording: the Rename progress and cancelled texts, the Prune applying state, the Prune check failure, and the cancelled Prune check (plan.md "Wording open").
  - Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Texts approved with the wording pack"). The tests assert the five approved texts. No wording blocker stays.
  - Fixed 2026-12-15 (commit 7b208a7d, merged as dd25b103): a fast second action showed the raw code, not the stale text. Now the review waits for the reconcile read of the last action and names the newest generation. A REPOSITORY_CHANGED answer sends the review once more after the workspace reads end (001 contracts/operations.md §9, 003 plan.md D12). `remote-change` gives `stale-remote` only on a change of a bound config or refs token (spec FR-009), so the page shows the stale text. A generation change alone does not stop the run. Evidence: the T010 token and generation cases in `tests/git/remotes.test.ts`, and `tests/contracts/remotes-sidebar-workbench.test.tsx`.
  - Evidence 2026-12-15 (review round 3): a run refused with `OPERATION_IN_PROGRESS` shows the approved in-progress text, not the code. A review that waits across any reset in its second wait gives `UNKNOWN_TARGET` and sends no second request (001 plan.md note 2026-12-15). `remotes-*` DOM tests 107 pass and `renderer-freshness` 45 pass. Each control turned its new case red.
  - Done 2026-12-22: the named control (focus on the confirm button) turns the Remove and Prune confirmation cases of `remotes-actions.test.tsx` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T022 [WP5, frontend-implementer] Implement the forms and confirmations. Depends on T011, T013, T018, T020, T021.
  - Open (2026-12-11): needs T002.
  - Note (2026-12-11): T002 is done. Open: T011, T013, T018, T020, and T021, and the five texts of T021 without approved wording (plan.md "Wording open").
  - Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Texts approved with the wording pack"). Open: T011, T013, T018, T020, and T021 only.
  - Done (2026-12-13): commit 515a2782 adds the forms and confirmations. Commit fe31397e puts the forms, results, and spinner in the row, and commit 1c2c1a83 adds the approved texts. `tests/contracts/remotes-actions.test.tsx` covers the T021 cases. The full `test:contracts` on the tree committed as a74f05d2 passes (7,921 pass, 0 fail, 38 skip, local scratch). Its `ORIGIN` lines name this worktree. T011, T013, T018, T020, and T021 are not ticked yet. The code and tests that T022 uses exist: `src/git-service/remotes.ts`, `remotes-prune.ts`, `src/frontend/settings/RemotesPage.tsx`, and `remotes-actions.test.tsx`.
- [x] T023 [P] [WP5, frontend-implementer] Write failing DOM tests for the References sidebar items "Manage remotes…", Prune…, Rename…, and Remove… with the page availability rules. Control mutation: show Rename on a read-only remote. FR-025.
  - Open (2026-12-11): needs T002. No frontend test exists.
  - Note (2026-12-11): T002 is done. The tests also cover plan.md D11 (no split of a remote name at "/") and D12 (Prune… on a read-only remote).
  - Note (2026-12-13): the tests also cover plan.md D15 and D16: no view, a `refused` row, a ref below no prefix, a remote without refs, a name that is not valid UTF-8, the busy reason, and the menu name. Control mutation: split a ref below no prefix at "/".
  - Done (2026-12-13): commit 515a2782 adds `tests/contracts/remotes-sidebar.test.tsx`, and commit 347f908a adds the D15 and D16 cases S1 to S8. The read-only case is the target of the named control (show Rename on a read-only remote). No run of that control is recorded. The full `test:contracts` on the tree committed as a74f05d2 passes (7,921 pass, 0 fail, 38 skip, local scratch). Its `ORIGIN` lines name this worktree.
  - Status 2026-12-24: the tick is removed. The named control (show Rename on a read-only remote) has no run. A developer runs it now.
  - Done 2026-12-24: the named control is red: 1 of 13 cases of `remotes-sidebar.test.tsx` fails.
- [x] T024 [WP5, frontend-implementer] Implement the sidebar items in `src/frontend/refs/ReferencesSidebar.tsx`. Depends on T022, T023.
  - Open (2026-12-11): needs T002.
  - Note (2026-12-11): T002 is done. Open: T022 and T023.
  - Note (2026-12-13): T024 also adds the D14 read in `state/workbench.ts` and `Workbench.tsx`, the D16 start in `SettingsView.tsx` and `RemotesPage.tsx`, and `settings/remote-texts.ts`. It updates `references-sidebar.test.tsx` and `inspection-card.test.tsx`, which expect a split of remote names. plan.md records the merge order. Open: T022.
  - Done (2026-12-13): commits 94f95569 (the page starts a sidebar item once after its read), 347f908a (one node per remote and flat rows), 02fcd995 (the D14 sidebar read and the D16 start), and a74f05d2 (review fixes). `tests/contracts/remotes-sidebar.test.tsx`, `remotes-sidebar-workbench.test.tsx`, and `workbench-views.test.tsx` cover it. The full `test:contracts` on the tree committed as a74f05d2 passes (7,921 pass, 0 fail, 38 skip, local scratch). Its `ORIGIN` lines name this worktree. Ten review controls turned red (local scratch).
  - Note (2026-12-13): A REPOSITORY_CHANGED answer that arrives before the workspace reply keeps the last view and sends no new read.

## Phase 8: Packaged Windows qualification (WP6)

- [x] T025 [WP6, scout, Local: package] Measure the SC-008 baseline on the packaged reference host before the code review. Record the budget confirmation or the proposed change in plan.md. SC-008.
  - Open (2026-12-11): needs a packaged run.
  - Note (2026-12-11): T025 does not run before plan.md "Budgets" is fixed (Decision 2026-12-11). The base fixture of B8 is still open.
  - Decision 2026-12-11 (main session): the B8 base fixture is M, so the B8 limit is 500 MiB (plan.md "Budgets"). The budgets are fixed. Open: T024 and a packaged run.
  - Note (2026-12-13): T025 also records B11 for the sidebar `listRemotes` read on fixture M.
  - Status (2026-12-20): no run. 0.1.8 shipped without the SC-008 baseline. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-26: the baseline is in plan.md "Budgets" (app copy `381ff44a26b4…`). B1, B2, B3 of B2, and B8 are missed, so the budgets are not confirmed. The user accepted the misses on 2026-12-26, and the limits stay.
  - Done 2026-12-26: accepted by the user on 2026-12-26: the misses of T029. The limits stay. Repair planned after 0.1.9.
- [x] T026 [WP6, scout, Local: package] Packaged UIA and CDP run in `tests/windows/remotes-packaged.test.ts`: keyboard-only flows, Cancel first focus for Remove and Prune, visible focus, forced colors, contrast, and comfortable density. Control mutation: focus the confirm button first. FR-026, SC-007.
  - Open (2026-12-11): needs a packaged run.
  - Evidence 2026-12-15 (commit 7055450a, app copy built from 4220ea08): the smoke file `tests/windows/remotes-packaged.test.ts` passes. Its control build ("Use as default push remote" sends `value: false`) fails at its own step. The named control of this task (focus the confirm button first) did not run. Update 2026-12-15: commit 7b208a7d (merged as dd25b103) fixes the old generation of a fast second action. Commit 341aa483 removes the wait from the suite. On an app copy built from 7b208a7d, the suite without the wait gives 1 of 1 pass. On a control copy with the five fixed files reverted, the suite fails with "The action did not start: STALE_REVIEW.". Not yet run on a build of the merged trunk. Open: the named control, forced colors, and contrast.
  - Update 2026-12-16: the smoke file `tests/windows/remotes-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. Forced colors and contrast moved to 0.1.9 (user decision 2026-12-16), and so did the IME evidence of T030. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The named control stays open.
  - Gate (2026-12-16/17): the smoke file passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status (2026-12-20): the named control did not run. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the cases are in `tests/windows/remotes-access-packaged.test.ts` (86de56b5). No case ran against an app yet. Open: the run, the named control on an app copy, and the real Windows contrast theme (user).
  - Status 2026-12-25: the accessibility case is green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, the named control, and the real contrast theme.
  - Done 2026-12-25: the remotes file (1 pass) and the access case are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The case in a real Windows contrast theme is green there too (1 pass). The control puts the first focus on the confirm button, and it turned the case red (2026-12-25).
- [x] T027 [WP6, scout, Local: package] Packaged redaction run: after list, Add refusal, Change URL, and a failed Prune check against `https://user:secret@example.invalid/r.git`, search the WebView2 accessible tree, the service log, and the diagnostics bundle for `secret`. Expect no hit. Control mutation: log the raw argument array. FR-003, SC-002.
  - Open (2026-12-11): needs a packaged run.
  - Status (2026-12-20): no run. 0.1.8 shipped without the packaged SC-002 redaction evidence. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the case is in `tests/windows/remotes-access-packaged.test.ts` (86de56b5). No case ran against an app yet. The app writes no service log file and no diagnostics bundle. So the case searches the accessible tree, the page, the replies, the command log, and the profile files. Open: the run and a control on an app copy.
  - Status 2026-12-25: the rehearsal found an app fault, also in 0.1.8. The WebView2 profile kept a typed URL with its password. 2c82fe9e turns this storage off and clears the old text at each start. Open: this run and `typed-text-packaged.test.ts` on the final app copy. The second file needs `ARBARETO_TEST_OLD_APP_DIR`, a copied app folder of 0.1.8.
  - Done 2026-12-25: the redaction case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail. The two typed-text cases are green there too. The app writes no argument log, so the control shows a listed URL without redaction. It turned the case red (2026-12-25).
- [x] T028 [WP6, scout, Local: package] Packaged Prune check under "PuTTY (plink)" with the 003 plink harness: the plink environment applies, and Pageant starts with the remote key file. A missing plink gives the 003 FR-037 refusal. FR-018, FR-024.
  - Open (2026-12-11): needs a packaged run.
  - Status (2026-12-20): no run. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the case is in `tests/windows/remotes-access-packaged.test.ts` (86de56b5). No case ran against an app yet. It needs PuTTY in the Windows Sandbox.
  - Done 2026-12-25: both PuTTY cases are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 2 pass, 0 fail. Pageant starts with the key file, Git runs `plink -batch`, and a missing plink starts no remote Git process.
- [x] T029 [WP6, scout, Local: package] Packaged perf run of SC-008 in `tests/windows/remotes-perf.test.ts`, warm and cold. Record Rename and Prune check times only. SC-008.
  - Open (2026-12-11): needs a packaged run.
  - Decision 2026-12-11 (main session): the run also measures input latency, UI stalls, CPU, and process-tree memory during each workload against plan.md "Budgets" B5 to B10. A cold run gets at most 2 times the warm budget (B3).
  - Status (2026-12-20): no run. 0.1.8 shipped without the SC-008 measurement. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/remotes-perf.test.ts` exists (86de56b5). No case ran against an app yet. Each counted run must meet its limit (SC-008). Open: the run on a quiet PC.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`: B1 is missed: 226.1 ms against 200 ms. B2 is missed: up to 1,289.6 ms against 300 ms. B3 of the B2 actions is missed: above 600 ms. B8 is missed: 593.7 MiB against 500 MiB. The user accepted each miss on 2026-12-26. The other rows are met. The records are in plan.md "Budgets".
  - Done 2026-12-26: accepted by the user on 2026-12-26. B1: 226.1 ms (200 ms). B2: 1,289.6, 1,220.5, and 1,221.3 ms (300 ms). B3 of these actions: above 600 ms. B8: 593.7 MiB (500 MiB). Repair planned after 0.1.9.
- [x] T030 [WP6, scout, Local: package] Packaged IME evidence for the Name, URL, and New name inputs under the full editable-target rule of constitution VI. FR-026.
  - Open (2026-12-11): needs a packaged run.
  - Moved to 0.1.9 (user decision 2026-12-16): the whole task. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9.
  - Status 2026-12-24: the cases are in `tests/windows/remotes-access-packaged.test.ts` (86de56b5). No case ran against an app yet. Open: the run.
  - Status 2026-12-25: the IME case is green after a test fix (3f1d4430) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: the IME case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail. Enter during a composition submits nothing in the three fields.

## Phase 9: WSL (WP7)

- [x] T031 [WP7, scout, Local: WSL] Repeat the research.md R2 to R4 probes on Ubuntu-26.04 with Git 2.55 and record the results in research.md. Run `tests/wsl/remotes-wsl.test.ts` for list, change, rename, remove, and prune through the distro's Git. Control mutation: run the Windows Git for one step. FR-002 to FR-022.
  - Open (2026-12-11): needs a WSL run.
  - Status (2026-12-20): no run. The code has no WSL refusal: `src/git-service/remotes.ts` and `remotes-prune.ts` do not refuse a WSL repository. So the list, the changes, Rename, Remove, and Prune run on WSL repositories untested in 0.1.8. README.md "Known issues" records it (user decision 2026-12-20). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/wsl/remotes-wsl.test.ts` exists and holds the R2 to R4 probes. Open: the WSL run, control mutation 1 in the distro, and the records in research.md.
  - Done 2026-12-25: `remotes-wsl.test.ts` gives 8 pass, 0 fail on `Ubuntu-26.04` with Git 2.55.0 (code of 196615d6). One R4 observation differs: the dry run wrote `refs/remotes/o2/HEAD`. All others match. research.md R2 and R4 hold the record. Control: the Windows Git for one step turns the Add and Change URL case red.
- [x] T032 [WP7, scout, Local: WSL, Local: package] Packaged WSL run: the page hides the key file, and every Git process runs in the distro. FR-024.
  - Open (2026-12-11): needs a packaged WSL run.
  - Status (2026-12-20): no run. The Remotes page runs on WSL repositories untested in 0.1.8 (see T031). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the case is in `remotes-packaged.test.ts` (25562bd7). Missing: its run on the final app copy with a WSL distro.
  - Done 2026-12-25: the case of `remotes-packaged.test.ts` is green on the host with `Ubuntu-26.04`: 1 pass, 0 fail. It used the app copy `ca00c2d8…` of 0795ae82 and the tests of c50c1e81.

## Phase 10: Review and doc pass (WP8)

- [x] T033 [WP8, reviewer] Independent review of the full diff with explicit safety scrutiny for Remove and Prune, redaction, and no heuristics. Record findings in plan.md.
  - Open (2026-12-11): needs a review.
  - Status (2026-12-20): the post-release review 2026-12-20 read the 022 code of v0.1.7..v0.1.8 (research.md R9 holds the record). The report has no "not checked" list, but its file list omits these files of the 022 commits: `src/frontend/refs/ReferencesSidebar.tsx`, `src/frontend/settings/remote-texts.ts`, `src/frontend/state/workbench.ts`, `requests.ts`, `bridge.ts`, `Workbench.tsx`, `SettingsView.tsx`, `SettingsDialog.tsx`, `OperationStatus.tsx`, `src/git-service/sync-review.ts`, `worktrees.ts`, `git-runner.ts`, `native-runner.ts`, the 022 parts of `src/contracts/limits.ts`, `errors.ts`, and `operations.ts`, and the shell files `close.rs`, `ipc.rs`, `lib.rs`, `schema.rs`, and `service.rs`. The early nit 11 (row tracking count) was not checked against the spec text. The task stays open for these parts. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status (2026-12-20, follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-D.md) read the whole v0.1.7..v0.1.8 diff of `ReferencesSidebar.tsx`, `remote-texts.ts`, `SettingsView.tsx`, and `SettingsDialog.tsx`. It read the 022 hunks of `Workbench.tsx`, `state/workbench.ts`, `requests.ts`, `GitSettingsPage.tsx`, and `bridge.ts`. It read the 022 commit diffs of `close.rs`, `lib.rs`, `build.rs`, `capabilities/main.json`, `ipc.rs`, `schema.rs`, `service.rs`, `channel.ts`, `git-runner.ts`, `native-runner.ts`, and `worktrees.ts` (research.md R10). Still not read: the generated schema JSON files, and the d8fa0bdc hunks in `envelope.ts`, `errors.ts`, `limits.ts`, `operations.ts`, `sync-review.ts`, `OperationStatus.tsx`, and `trust/ask.ts`. The early nit 11 (row tracking count) is still not checked against the spec text. The task stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, with safety scrutiny of Remove and Prune. research.md R10 holds the record. ea32a0f6 fixes the renamed remote, and 05da502b adds the missing tests.
- [ ] T034 [WP8, implementer] Fix the T033 findings with their own failing tests first.
  - Open (2026-12-11): needs T033.
  - Note (2026-12-20): the 2026-12-20 review findings are the open tasks T044 to T048. The first target was 0.1.9.
  - Status 2026-12-25: the renamed remote is fixed (ea32a0f6), and 05da502b adds the missing tests. Open: Remove also deletes `branch.<name>.pushRemote`, and the confirmation does not say so. The new text needs a user approval. Coordinator decision: after 0.1.9.
  - Status 2026-12-28: open. Target: next version (decided 2026-12-25).
- [x] T035 [WP8, scout] Run typecheck, schema check, and the groups test after the last merge from `main`.
  - Open (2026-12-11): the batch test queue ran no typecheck, schema check, or groups test.
  - Status (2026-12-20): the 0.1.8 release gate ran on the release tree that holds 022 (007 research.md "v0.1.8 pre-tag verification": G2 `test:all`, T3 R3 groups 1 pass). That record names no typecheck and no schema check for this feature. The tick needs a recorded run of all three. Target: 0.1.9.
  - Done 2026-12-22: on 43911f83 with the new tests: typecheck, `bun run export:schemas --check`, and `groups.test.ts` are green.
- [x] T036 [WP8, scout] Full `test:all` run on the branch, alone, with `ORIGIN` lines.
  - Open (2026-12-11): needs a `test:all` run.
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran on the 0.1.8 release tree, which holds 022. It had two reds, both test faults in `tests/wsl/autofetch.test.ts`. The user chose a rerun of the changed files only (007 research.md "v0.1.8 pre-tag verification"). That record does not name `ORIGIN` lines, so the task stays open. Target: 0.1.9.
  - Status 2026-12-25: contracts, the serial Git group, and the WSL run are green (020 T038, 016 research.md R7). Open: the parallel Git group on the release code, and the decision about "alone" (016 T036).
  - Status 2026-12-26: the WSL run and the parallel Git group on 2f5b5842 are accepted (020 T038). Open: the serial Git group on 2f5b5842, and the new run of the schema file.
  - Status 2026-12-26: the serial Git group is green on 2f5b5842: 47 files, 876 pass, 0 fail, 22 skip. Later commits change only schema files, comments, tests, and records. Open: the log of the new run of the schema file.
  - Done 2026-12-26: the split full run is complete (orchestrator decision 2026-12-25). Contracts: 11,562 pass on 0795ae82. The parallel Git group (4,388 pass) and the serial Git group (876 pass) ran on 2f5b5842. WSL: 535 pass on c50c1e81, and its 1 old expectation is repaired in 9f2c8ee7. The schema file gave 20 pass on 27cbd5f4. Each log has `ORIGIN` lines.
- [x] T037 [P] [WP8, implementer] Add the README "Features" bullet for remote management.
  - Open (2026-12-11): `README.md` has no remotes bullet.
  - Done (0.1.8, 2026-12-20): `README.md` "Features" has the Settings ▸ Remotes bullet. The note above is stale.
- [x] T038 [P] [WP8, implementer] Add the user-visible CHANGELOG entry.
  - Open (2026-12-11): `CHANGELOG.md` has no 022 entry.
  - Done (0.1.8, 2026-12-20): `CHANGELOG.md` section [0.1.8] has four Remotes entries (Settings ▸ Remotes, the page actions, Prune…, and the sidebar menu). The note above is stale.
- [x] T039 [WP8, scout, Local: package] Run quickstart.md on the packaged build and record the result.
  - Open (2026-12-11): needs a packaged run.
  - Status 2026-12-24: the quickstart case is in `tests/windows/remotes-access-packaged.test.ts` (527f46ee). It is red in the Windows Sandbox, app copy of 1d5cdbef. Open: the cause, a green run, and the record.
  - Status 2026-12-25: the quickstart case is red in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. It needs the code of a later build. Open: the run on the final copy.
  - Done 2026-12-25: the quickstart steps pass on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The access file covers steps 1, 3, 5, and 8. The redaction case covers step 4. The remotes file covers steps 2, 6, 7, and 9.
- [x] T040 [WP8, implementer] Doc pass: amend 003 Scope Boundaries, FR-008, FR-035, FR-041, and 004 FR-058 with dated notes that point to this feature.
  - Open (2026-12-11): needs T033.
  - Status (2026-12-20): 0.1.8 shipped remote management, and 003 spec.md Scope Boundaries still excludes it. This batch edits only 022 to 027, so the doc pass stays open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the notes are written. Also amended: 001 FR-003 (spec.md "Changes to earlier feature requirements"). This task waits only for T033.
  - Done 2026-12-25: T033 is done, and the notes are written.
- [x] T041 [WP8, orchestrator] Run `/speckit-converge`.
  - Open (2026-12-11): needs the converge run.
  - Done 2026-12-25: the converge ran on the code of 27632ea7. It found no missing work outside the open tasks.
- [x] T042 [WP3, implementer] FR-009. Give `remote-prune` a feature stale reason. On a repository generation change it still gives a plain `STALE_REVIEW`, so the code form shows. Moved to 0.1.9 (release lead 2026-12-15).
  - Status (2026-12-22): done without a new reason (merge 0aee68d4). A generation change keeps the plain `STALE_REVIEW`, and the page shows the general stale text, not the code form. `prune-stale` would be wrong here, because the candidates did not change. Tests: the T042 case in `tests/git/remotes-prune.test.ts`, and "a stale apply result without prune-stale shows the general text" in `tests/contracts/remotes-actions.test.tsx`.
- [x] T043 [WP3, implementer] FR-009. Resolve a spec inconsistency. Spec FR-009 refuses with `stale-remote` when the token differs. `contracts/operations.md` "Run result" gives `stale-remote` for any change after the review.
  - Resolved 2026-12-15: the spec FR-009 rule holds. `contracts/operations.md` "Run result" now gives `stale-remote` only for a change of the bound config or refs token. The run compares no generation and no HEAD for `remote-change`. Evidence: the T010 cases in `tests/git/remotes.test.ts`.

## Phase 11: Post-release review findings (0.1.9)

Source: the post-release review 2026-12-20 (research.md R9, report in local scratch review-0118/017-022.md). Each task writes a failing test or a probe first. Target: 0.1.9 (orchestrator default 2026-12-20).

- [x] T044 [WP3, implementer] FR-002. Review nit 3: `src/git-service/remotes.ts` keeps the `legacy-remote` reason and `legacyNames`, but `git remote` lists only configured remotes (research.md R8). Smallest fix: keep the typed refusal and record it in data-model.md, or delete the dead path (about 6 lines). Review nit 2 (the stale FR-024 sentences) is fixed by the 2026-12-20 spec edit.
  - Status (2026-12-22): done. The typed refusal stays, and data-model.md section 2 (`legacyNames`) records it. No code changed.
- [x] T045 [WP4, implementer-xhigh] FR-021, FR-022. Review suspicion, not verified: the prune result (`remotes.ts`, near line 575) assumes zero deletions after any nonzero `update-ref --stdin` exit. A failure in the commit phase (packed-refs rewrite) can be partial, and the result then says 0 deleted. Probe it first. Smallest fix: count the deletions from the re-read in all cases.
  - Status (2026-12-22): done. A locked loose ref made Git delete one of two references and exit 128, and the result said 0 deleted. It now gives `failed-with-effects` with the count from the re-read, and the page shows the count. A held packed-refs lock deletes nothing. The user approved the page text on 2026-12-26 (plan.md "Wording open (2026-12-22)"). Tests: `tests/git/remotes-prune.test.ts`, `tests/contracts/remotes-actions.test.tsx`.
- [x] T046 [WP3, implementer] FR-010, FR-014. Review suspicion, not verified: Rename `a` to `a/b` passes the overlap check (`remotes.ts`, `overlaps` with `except`). If `a` has a branch `b`, `refs/remotes/a/b` and `refs/remotes/a/b/*` conflict during the Git rename. The outcome can be failed-with-effects. The report gives no fix. Probe it first, then fix or record the outcome.
  - Status (2026-12-22): done. Git stopped halfway: the configuration section had the new name, and the references kept the old name. Rename now refuses with `remote-name-overlap`, `remote-name-case`, or `remote-refs-exist` before any change (FR-012). The user approved the two new texts on 2026-12-26 (plan.md "Wording open (2026-12-22)"). Tests: `tests/git/remotes.test.ts`, `tests/contracts/remotes-actions.test.tsx`.
  - Addition (2026-12-22): Add or Rename to `fork` or `fork/x` beside a remote `Fork` now refuses with `remote-name-overlap` and its approved text. The rule needs `core.ignoreCase` true and the `files` format, as `remote-name-case` does. Probe on Git 2.56: `git remote add fork` exits 0, and a `fork/main` update then overwrites `Fork/main`. Add still accepts leftover references without a remote. spec.md FR-012 and research.md R2 hold the rule and its known limit for non-ASCII names. Tests: `tests/git/remotes.test.ts`, `tests/contracts/remotes-actions.test.tsx`.
- [x] T047 [WP3, implementer] FR-024. Review suspicion, not verified: key file entries of a remote that a user removes outside the app stay in settings. A later Add with that name, or a Rename to that name from a source without an entry (`settings.rs` keeps it), applies the old key. The app cannot see the outside removal. The report gives no fix ("report only"). Decide a fix, or record the limit in FR-024.
  - Status (2026-12-22): done. Confirmed for Add: the entry stays, and the row of the new remote shows it. FR-024 records the limit. No code changed. No test covers Rename to such a name. Test: `tests/git/remotes.test.ts`.
- [ ] T048 [WP5, frontend-implementer] FR-025. Nit from the follow-up review 2026-12-20 (local scratch review-0118/followup-D.md), nit 1: a remote node in `src/frontend/refs/ReferencesSidebar.tsx:465` announces as "origin, folder, 3". It is a remote with a menu (`aria-haspopup`), not a folder. The report proposes the name `${node.label}, remote, ${node.count}` when `node.remote !== undefined`. Gate: the user must approve the new text word for word before any code change. After the approval, add the text to plan.md. Target: next version.
  - Status 2026-12-24: the user must also approve the three texts of plan.md "Wording open (2026-12-22)". The user must also decide US4 scenario 3: show the reason only, or list the values.
  - Status 2026-12-26: the user approved the three texts and "show the reason only". The remote name for screen readers waits for the next version (user decision 2026-12-26).
  - Status 2026-12-28: open: only the remote name for screen readers. Target: next version (user decision 2026-12-26).
- [x] T049 [US3] FR-016. When `otherPushDefault` holds `global`, the page shows the approved global note of plan.md "Remove confirmation" before the Rename runs. Default (orchestrator, 2026-12-24): the form stops, shows the note, and runs only after a second press. The scopes `system` and `worktree` need a text that the user approves. Write the failing test in `tests/contracts/remotes-actions.test.tsx` first. Record one control mutation. A developer builds it now. Target: 0.1.9.
  - Status 2026-12-24: built (406b75fd, 0cd70262). Rename stops, shows the note, and runs after a second press. Remove shows the note too. `remotes-actions.test.tsx`: red before the change, now 80 pass. Control: no note for Rename is red. The user approved the texts for `system` and `worktree` on 2026-12-26 (plan.md "Wording open (2026-12-24)"). A scope outside `global`, `system`, and `worktree` shows no note yet.
  - Done 2026-12-26: the user approved the texts for `system` and `worktree`. The build and the control are recorded above.
- [x] T050 [US2] FR-008, plan.md D4. When the review gives `plan.url.helper`, the page shows its program before the change runs. Use the approved text "Git runs the program git-remote-<helper> for this remote.". Default (orchestrator, 2026-12-24): the form stops, shows the note, and runs only after a second press. Write the failing test in `tests/contracts/remotes-actions.test.tsx` first. Record one control mutation. A developer builds it now. Target: 0.1.9.
  - Done 2026-12-24: Add, Change URL, and Set push URL stop, show the program, and run after a second press (406b75fd). An edit or Cancel during the review stops the change (0cd70262). The review also names a `remote.<name>.vcs` helper, and it hides URL user information (6b5df014). `remotes-actions.test.tsx` gives 80 pass. Control: no helper line is red. No packaged run checked the form.

## Dependencies

- T002 gates T003 to T024.
- Service order: T005 → T008 → T011 → T013 → T014. T005 → T016 → T018.
- Frontend order: T020 → T022 → T024.
- Packaged and WSL tasks wait for T024. T025 runs before T033.
- Note (2026-12-11): plan.md "Budgets" is fixed before T025 runs.
- Note (2026-12-11): T004 depends on T003.
- T040 waits for T033.
- Note (2026-12-20): T022, T023, and T024 are ticked while T011, T013, T018, T020, and T021 are open. The ticks rest on the full `test:contracts` run on the tree of a74f05d2 (7,921 pass, 0 fail, `ORIGIN` lines, local scratch): the DOM and contract tests. `test:contracts` runs only `tests/contracts` (package.json), so it did not run the `tests/git` cases of T011, T013, and T018. Those cases ran in the 0.1.8 gate G2 `test:all` at 2c5d2eae (007 research.md R7 "v0.1.8 pre-tag verification"). The open tasks wait only for their own test gaps and named controls. Status 2026-12-24: T011, T013, T018, T020, and T021 are done (2026-12-22). T023 is open again. T023 is done (2026-12-24).
- Note (2026-12-20): T044 to T048 wait for no other task. T034 closes when T044 to T048 close.
- Note (2026-12-20): T048 (follow-up review, 0.1.9) waits only for the user text approval.

## Parallel examples

- T003 and T004 in Phase 2. Note (2026-12-11): not parallel, because T004 depends on T003.
- T019, T021, and T023 as test-only work in Phase 7.
- T037 and T038 in Phase 10.

## MVP

User Stories 1 and 2 (T001 to T011, T019, T020, T022 for Add and Change URL) give a usable list and the most frequent edits.
