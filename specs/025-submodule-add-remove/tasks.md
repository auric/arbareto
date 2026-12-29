# Tasks: Submodule Add, Sync, and Remove

**Input**: Design documents from `specs/025-submodule-add-remove/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md

**Tests**: Required. Constitution IV and the project rules ask for tests first, in real disposable repositories, with one control mutation per verification.

**Scope note (2026-12-20)**: 0.1.8 ships Add, Remove, Synchronize, and Initialize. FR-019 "Remove leftovers…" is not in 0.1.8. It moves to 0.1.9 with T010, T011, T017, and T020 (orchestrator default 2026-12-20). Amended (2026-12-22): it is built (T010, T011, T017, T020 to T022). The packaged run (T040) stays open.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an open task).
- **[Story]**: US1 Add, US2 Remove, US3 Sync, US4 Initialize, US5 WSL.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. File transport for fixtures comes from the fixture global file (`tests/git/fixtures.ts`, `protocol.file.allow=always`). Product code never passes a `-c` transport override; a test asserts this (T015).
- Oracles: Git's own `submodule add`, `sync`, `init`, `deinit`, and `rm` on a copy of the fixture. Tests compare `ls-files -z --stage`, the `.gitmodules` bytes, `config --local -z --list`, folder listings, and the SHA-256 of every file of the stored repository.
- A refusal test asserts the code and the reason, never a message text.
- `tests/groups.json` is shared. A `[P]` task that says "Register the file" writes its test file in parallel and adds its `groups.json` line serially, one task at a time.
- A probe task has no product code. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding that updates research.md, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy.
- Tick a task only after a green run that verifies it, with `ORIGIN` lines from the checkout under test. Use only the README "Development" commands.
- Every code task states the project rules: no heuristics; portable shared code (no Win32 FFI in shared code or the generic test harness); no force option; literal paths after `--`.

---

## Phase 1: Setup — plan notes, mockup, and user review

- [x] T001 Append the plan.md D9 notes "Changed by 025 (2026-12-10): …" at the end of the cited requirement lines in `specs/001-desktop-qualification/spec.md` (FR-051), `specs/003-remote-sync/spec.md` (FR-041), `specs/004-workbench-ux/spec.md` (FR-081), and `specs/005-inspection-file-actions/spec.md` (FR-021, FR-048, FR-073). Change no other line.
  - Open 2026-12-11: no test covers this task. The four specs hold no "Changed by 025" note.
  - Status (2026-12-20): 0.1.8 shipped 025, and the 001, 003, 004, and 005 specs still hold no "Changed by 025" note. The record batch of 2026-12-20 edits only 022 to 027. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are in 001 FR-051, 003 FR-041, 004 FR-081, and 005 FR-021, FR-048, and FR-073.
- [x] T002 Build the static HTML mockup for boards M1 to M7 of `specs/025-submodule-add-remove/plan.md` "Mockup boards" through the `arbareto-ux` skill, in local scratch `f025-mockup`. Use only marked sample data and only the plan.md texts. Cover light, dark, forced colors, compact and comfortable density.
  - Open 2026-12-11: needs the mockup work. The test queue does not cover it.
  - Done 2026-12-11 (late batch): the local scratch mockup holds boards M1 to M7 with light, dark, both densities, 225% text, and simulated forced colors. The user approved it (T003).
- [x] T003 Batched user review of the T002 mockup and of the product questions in spec.md Clarifications. Record the answers in `specs/025-submodule-add-remove/spec.md` Clarifications and the changed texts in plan.md "Texts". **Gate**: T021, T028, T032, T036, T040, and T047 wait for this task.
  - Open 2026-12-11: needs the user review.
  - Decided 2026-12-11: the user approved the product questions C1 to C5 as stated (spec.md Clarifications) and the plan.md budgets. The T002 mockup review stays open, so the gate stays closed.
  - Done 2026-12-11 (late batch): the user approved boards M1 to M7 as recommended, with every proposed text and answer, and the four leftover defaults (FR-014 `folder-exists`, FR-025 `programs`, FR-042 `remote-config`, FR-050 `active-value`). spec.md Clarifications "Session 2026-12-11 (late batch)" and plan.md "Texts" hold them. The gate is open.

---

## Phase 2: Probes (research.md R1 to R8)

- [x] T004 [P] Write probe tests in `tests/git/submodule-manage-facts.test.ts` for R1 and R2: add without file transport (exit 128); add with an unstaged `.gitmodules` edit stages it; add with an existing stored repository (exit 128); `rev-parse --path-format=absolute --git-path modules/<name>` equals the stored repository in the main and in a linked worktree; parent-local `url.<base>.insteadOf` does not apply to the clone, and which other parent-local settings the clone reads (`core.sshCommand`, `http.*`, `credential.*`); a parent-local clean filter of `.gitmodules` runs; `check-ignore --stdin -z` exits 0, 1, 128; `check-ref-format --branch` exit codes. Register the file in `tests/groups.json`.
  - Open 2026-12-11: queue run r2 on committed tree 693e335e: 24 pass, 0 fail; ORIGIN in the feature worktree. Gap: the probe does not read the parent-local `http.*` settings (research.md R9 item 10).
  - Done 2026-12-22: new probe rows on Git 2.56.0.windows.2, loopback only. A parent-local `http.extraHeader`, `credential.helper`, and `core.sshCommand` do not reach the clone. The same values in the global file reach it (control). The linked-worktree case now compares the path with the submodule Git folder. `submodule-manage-facts.test.ts` is green (11 pass, 0 fail). Probe task: no product control.
- [x] T005 [P] Write probe tests in `tests/git/submodule-manage-facts-remove.test.ts` for R3, R4, R6, and R7: deinit deletes an ignored file and exits 0; deinit refuses an untracked and a modified file (non-zero; the folder, the settings, and the index stay byte for byte); deinit runs the submodule `core.fsmonitor`; for each of `deinit`, `rm`, and `init`, whether the parent clean filter of `.gitmodules` and the parent `core.fsmonitor` run (one marker file per program and step); deinit absorbs a `.git` directory; deinit of a submodule that is not checked out exits 0 with an error line; `git rm` after deinit gives `1 D.` and `1 M.` and keeps the stored repository; `git rm` exits non-zero for an added gitlink and for an unstaged `.gitmodules` edit; `rev-list --count HEAD --not --remotes`; init sets `active=true` over `false`; `update --init` initializes a deinitialized row again. Register the file in `tests/groups.json`.
  - Open 2026-12-11: two cases assert nothing. "deinit absorbs a `.git` directory" has no `expect` (`tests/git/submodule-manage-facts-remove.test.ts:60-65`). "not checked out exits 0 with an error line" asserts only the exit code (:72); the error line is only an OBSERVATION (:71).
  - Run 2026-12-11, tree 693e335e: r2 24 pass, 0 fail. The r2 OBSERVATION lines show that both facts hold. Probe task: no control.
  - Done 2026-12-22: both open cases now assert their fact. `submodule-manage-facts-remove.test.ts` is green (12 pass, 0 fail). Probe task: no control.
- [x] T006 [P] Write probe tests in `tests/git/submodule-manage-facts-sync.test.ts` for R5: sync writes the settings URL and the submodule remote URL; sync skips an inactive row; which programs sync starts (the parent clean filter of `.gitmodules`, a command-valued `core.fsmonitor` in a submodule and in the parent; one marker file per program); record the result in research.md R5 and close contract gap 3 or keep it. Register the file in `tests/groups.json`.
  - Evidence 2026-12-11: queue run r2 on committed tree 693e335e: 24 pass, 0 fail; ORIGIN in the feature worktree. research.md R5 holds the result; R9 item 3 keeps contract gap 3. Probe task: no control.
- [x] T007 Run T004 to T006 with `bun test` for the three files and record each `OBSERVATION` in research.md. Depends on T004 to T006.
  - Open 2026-12-11: queue run r2 ran T004 to T006 green (24 pass, 0 fail). Needs a review: compare the 30 `OBSERVATION` lines of r2 with research.md. research.md R1 still says that the clone settings are not probed. T004 is open.
  - Done 2026-12-22: the three files are green. research.md R12 records each `OBSERVATION` line of this run. No line contradicts R1 to R7. R1 and R9 item 10 now name the probed settings.

---

## Phase 3: Foundational — contracts, shell lists, shared reads

- [x] T008 Write failing contract tests in `tests/contracts/submodule-manage-contract.test.ts`: the 5 action names of contract Δ1 in `WORKBENCH_ACTIONS` and `WORKBENCH_STARTED_ACTIONS`; the payload shapes of Δ2 (URL "1 to 2,048 bytes", `branch: string | null`, `path: string | null` for sync); the refusal reasons of contracts/operations.md; the result shapes of Δ5. Register the file in `tests/groups.json`.
  - Open 2026-12-11: the reasons `inside-submodule`, `folder-not-empty`, `programs`, and `path-link` have no test. `tests/contracts/submodule-manage-contract.test.ts:68-76` omits them; contracts/operations.md:53-55 lists them.
  - Run 2026-12-11, tree 693e335e: r1 163 pass, 0 fail. Control c1 (the T009 control) turned red.
  - Status (2026-12-20): 0.1.8 ships the contracts. The G2 `test:all` at 2c5d2eae ran this file (007 research.md "v0.1.8 pre-tag verification": two `tests/wsl/autofetch.test.ts` test-fault reds, rerun of the changed files only). Open: the four reasons without a case. Target: 0.1.9.
  - Done 2026-12-22: the four missing reasons are in the test list. `submodule-manage-contract.test.ts` is green. Control: the contract without `path-link` turns "each reason of contracts/operations.md parses" red. Each file came back by SHA-256.
- [x] T009 Add the names, payloads, reasons, and result shapes to `src/contracts/channel.ts` and `src/contracts/submodules.ts`. Run `bun run export:schemas`, `bun run export:schemas --check`, `bun run typecheck`, and `bun run test:contracts`. Control mutation: drop `submodule-remove` from `WORKBENCH_STARTED_ACTIONS`; T008 turns red. Depends on T008.
  - Open 2026-12-11: control c1 (drop `submodule-remove` from `WORKBENCH_STARTED_ACTIONS`) red in queue run r1. The queue did not run `typecheck`, `export:schemas --check`, or the full `test:contracts`.
  - Status (2026-12-20): 0.1.8 ships the names, payloads, and schemas. The G2 `test:all` at 2c5d2eae ran the contract tests (007 research.md "v0.1.8 pre-tag verification"). Open: T008, and a recorded typecheck and schema check. Target: 0.1.9.
  - Status 2026-12-24: T008 is ticked. `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). One run of `export:schemas --check` and `typecheck` closes this task.
  - Done 2026-12-24: `typecheck` and `export:schemas --check` are green on the code of ccb7fefa (merge a269d78d).
- [x] T010 Read 005 contract Δ6 and 005 plan.md D7, then write the tree-mode design into `specs/025-submodule-add-remove/contracts/operations.md` Δ6 and plan.md D7. Write failing tests in `src-tauri/src/schema.rs` (phase and started-action lists), `src-tauri/src/close.rs` (the 5 names), and `src-tauri/src/file_delete.rs` (the tree mode accepts only a folder that the request names below the worktree or below the repository Git folder, with the reviewed identity; it refuses a junction, a path outside, and a changed identity). Depends on T009.
  - Open 2026-12-11: needs the Rust shell. The test queue does not run `cargo test`.
  - Status (2026-12-20): not in 0.1.8. The tree mode serves Remove leftovers (FR-019), which 0.1.8 does not build and hides (plan.md D7). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22, commits 86b85a79 and 40f00396): contracts/operations.md Δ6 and plan.md D7 hold the design. The Rust tests cover the marker, the roots, the reviewed identity, a junction, a path outside, and a tree inside a Git folder. The lists in `schema.rs` and `close.rs` already held the action.
- [x] T011 Implement T010 in `schema.rs`, `close.rs`, and `file_delete.rs`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: accept any folder in the tree mode; the outside-path test turns red. Depends on T010.
  - Open 2026-12-11: needs the Rust shell. The test queue does not run `cargo test`.
  - Status (2026-12-20): not in 0.1.8 (FR-019, plan.md D7). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22, commits 86b85a79 and 40f00396): the tree mode is in `file_delete.rs`, `process_requests.rs`, `wsl.rs`, and `wsl-process.json`. `cargo test --locked` for `process_requests`, `file_delete`, `wsl`, `close`, and `schema`: 326 pass, 0 fail. The full `cargo test` did not run. Controls red: accept any folder, no folder identity, no Git folder check, no WSL inode. The inode compare ran only in a local Perl probe, not in a distro (T038). No run used the real Recycle Bin (T040).
- [x] T047 Write a failing test in `src-tauri/src/dialogs.rs` for the trust sentences of the four actions (FR-007, FR-016) and the program dialog sentence for Remove, Sync, and Initialize (004 FR-080), then add the sentences from plan.md "Texts". Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: drop the `submodule-remove` arm; the test turns red. Depends on T003, T011.
  - Open 2026-12-11: needs the Rust shell and the T003 review.
  - Note 2026-12-11 (late batch): T003 is done. Initialize shows no program dialog (research.md R6, plan.md D8), so the program dialog sentence covers Remove and Sync only (plan.md "Texts" `programsRemove`, `programsSync`). Still blocked: `TRUST_ACTIONS` (`src/contracts/channel.ts`) has no 025 names, and `src/frontend/trust/ask.ts` maps the four actions to `submodules`, whose sentence names Update submodules. The `confirmRun` request has no action field, and `run_confirmation` in `dialogs.rs` always names Update submodules.
  - Note 2026-12-11: the user approved the trust sentence "Git runs them when you add, update, synchronize, initialize, or remove submodules." (plan.md "Texts" `trustSubmodules`). T047 now also changes the `submodules` trust sentence in `src-tauri/src/dialogs.rs` and its Rust test. The 025 trust ask then reuses the action `submodules` (`src/frontend/trust/ask.ts`). The open T047 parts are the `TRUST_ACTIONS` names and the `confirmRun` action field.
  - Correction 2026-12-11 (main-session decision): `TRUST_ACTIONS` gets no new name, because the five actions reuse the trust action `submodules`. The open T047 part is the `confirmRun` field `action` (contracts/operations.md Δ4). With it, `run_confirmation` names Update submodules, Remove submodule, or Synchronize submodule URLs. Initialize shows no program dialog.
  - Status (2026-12-20): the last open part exists. `run_confirmation` in `src-tauri/src/dialogs.rs` takes the `action` field and names "Remove submodule" and "Synchronize submodule URLs" (commit bc5f0c3e), with tests in the same file. The tick needs a recorded `cargo test` run with the named control. Target: 0.1.9.
  - Done 2026-12-24: `cargo test --locked` gives 922 pass, 0 fail, 16 ignored (merge 3b05e055). The named control turned `the_run_confirmation_names_the_action_of_its_request` red.
- [x] T048 Update the close-prompt names in `src-tauri/src/close.rs`: `SubmoduleSync` becomes "Synchronize submodule URLs" and `SubmoduleInit` becomes "Initialize submodule" (plan.md "Texts" `closeNames`, approved 2026-12-11), in the name match and in its test table. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: restore "Synchronize"; the close-name test turns red. Depends on T003.
  - Open 2026-12-11: commit dd521282 holds "Synchronize" and "Initialize".
  - Status (2026-12-20): `src-tauri/src/close.rs` holds "Synchronize submodule URLs" and "Initialize submodule" in the name match and in its test table (commit 4e0ef070). The note above is stale. The tick needs a recorded `cargo test` run with the named control. Target: 0.1.9.
  - Done 2026-12-24: `cargo test --locked` gives 922 pass, 0 fail, 16 ignored (merge 3b05e055). The named control turned `the_prompt_names_each_feature_004_action` red.
- [x] T012 Write failing tests in `tests/git/submodule-manage-rows.test.ts` for `SubmoduleRowFacts` (data-model.md §1): path, name, gitlink, active, checkedOut, storedRepository (`null` when absent), urlModules, urlSettings, in a main and a linked worktree. Register the file in `tests/groups.json`.
  - Evidence 2026-12-11: queue run r4 on committed tree 693e335e: 37 pass, 0 fail; ORIGIN in the feature worktree. Control c5 (the T013 control) red.
- [x] T013 Add the argument builders to `src/git-service/commands.ts` (add, sync, init, deinit, rm, `config --local --remove-section`, `check-ignore --stdin -z`, `check-ref-format --branch`, `rev-list --count HEAD --not --remotes`, `ls-files -z --others --ignored --exclude-standard`) and the row-facts read in the new `src/git-service/submodule-manage.ts`. Reuse the `.gitmodules` parse and the active fact of `src/git-service/submodule-review.ts`. Make T012 green. Control mutation: take `storedRepository` from `.git/modules/<name>` by string join; the linked-worktree case turns red. Depends on T009, T012.
  - Evidence 2026-12-11: queue runs r1 (163 pass, 0 fail) and r4 (37 pass, 0 fail) on committed tree 693e335e; ORIGIN in the feature worktree. Control c5 (stored repository by string join) red: the linked-worktree case failed.
- [x] T014 Add tests to `tests/contracts/git-commands.test.ts` that each T013 builder puts user values after `--` and never holds `-f`, `--force`, or a `-c protocol.` value. Depends on T013.
  - Open 2026-12-11: no queued test covers the `check-ref-format --branch` builder. It reuses `branchNameCheckArgs` (`src/git-service/workbench-commands.ts:171-173`), which puts the name after `--branch` with no `--`. Only `tests/contracts/workbench-commands.test.ts:38` tests it, and no queue run includes that file.
  - Code finding 2026-12-11: the `check-ref-format --branch` argument builder has no `--`; a name that starts with `-` reaches Git as an option (`src/git-service/workbench-commands.ts:171-173`). Fix before integration.
  - Run 2026-12-11, tree 693e335e: r1 163 pass, 0 fail. Controls c12 (`-f` in `rm`), c24, and c25 turned red. c25 is counted red by hand: the driver cut the test name at " -- ".
  - Closed (2026-12-20): the code finding above. The Add review refuses a branch that starts with `-` with reason `branch` before any Git process (`src/git-service/submodule-manage.ts`, since commit 693e335e; commit 69a5bfec adds the same rule to `branch-ops.ts`). So the shipped Add never passes such a name to `branchNameCheckArgs`. Test: `tests/git/submodule-add.test.ts` case "a branch that starts with -". The tick needs a recorded run of `tests/contracts/git-commands.test.ts` with its controls. Target: 0.1.9.
  - Done 2026-12-22: `git-commands.test.ts` is green. Control: `-f` in the `rm` builder turns "feature 025 submodule step builders" red. Each file came back by SHA-256.

---

## Phase 4: User Story 1 — Add a submodule (P1) 🎯 MVP

**Goal**: spec FR-010 to FR-019. **Independent test**: US1 acceptance scenarios 1 to 5 in a disposable repository.

### Tests (write first)

- [x] T015 [P] [US1] Write failing tests in `tests/git/submodule-add.test.ts`: success facts (mode 160000 index entry, `.gitmodules` bytes staged, settings URL, checked-out files); each refusal of FR-011 to FR-014 with its reason (`gitmodules-changed`, `tracked`, `inside-submodule`, `ignored`, `folder-exists`, `kept-git-folder`, `name-taken`, `gitdir-config`, URL password, `http` user information, leading `-`, path rules, branch rule); relative URL note; an empty existing folder refuses `folder-exists` before the confirmation (spec.md edge cases, FR-014, research.md R9 item 4); Add initializes no nested submodule of the new submodule and the 001 FR-053 notice shows (FR-017); the spawned argument list holds no force option and no `-c protocol.` value. Register the file in `tests/groups.json`.
  - Open 2026-12-11: two cases have no assertion. No test reads the 001 FR-053 notice (`tests/git/submodule-add.test.ts:68-77` asserts only `nested: true` and an empty nested folder). No `path-link` case exists (FR-012).
  - Open user decision 2026-12-11: the first spec said "Add accepts" an empty folder. Commit 693e335e changed it to the `folder-exists` refusal from a Git fact (R9 item 4). spec.md Clarifications records no user decision.
  - Decided 2026-12-11 (late batch): the user approved the `folder-exists` refusal for any entry, an empty folder included (spec.md Clarifications, FR-014).
  - Open 2026-12-11: the order of the Git reads and the folder check is not decided. The code runs Git reads before the folder check (`src/git-service/submodule-manage.ts:700-716`, folder check :719). The `folder-exists` case (`tests/git/submodule-add.test.ts:131`) checks no process count.
  - Run 2026-12-11, tree 693e335e: r3 29 pass, 0 fail. Controls c8 (the T019 control), c11, and c19 turned red.
  - Status (2026-12-20): 0.1.8 ships Add. The G2 `test:all` at 2c5d2eae ran this file (007 research.md "v0.1.8 pre-tag verification"). Open: the 001 FR-053 notice case and the `path-link` case. The order of the Git reads and the folder check has no decision; T046 carries it as an open item. Target: 0.1.9.
  - Done 2026-12-22: the `path-link` case, the nested rows of a real Add and Update (`tests/git/submodule-add.test.ts`), and the notice case (`tests/contracts/inspection-submodule.test.tsx`). Control red: the count without the uninitialized filter. T046 carries the read order.
  - Status 2026-12-25: the read order needs no decision. The Git reads before the folder check change nothing (spec.md FR-014).
- [x] T016 [P] [US1] Write failing tests in `tests/git/submodule-add-interrupt.test.ts`: Cancel during the clone; a time limit; a non-zero exit (unreachable URL). Each result lists exactly the parts that a fresh read finds and claims no rollback. External change between observe and run (a file appears in the folder, `.gitmodules` changes) refuses `STALE_SELECTION` with no Git process. Register the file in `tests/groups.json`.
  - Open 2026-12-11: "no Git process" and "claims no rollback" have no assertion. `tests/git/submodule-add-interrupt.test.ts:91-93` checks only `stepsOf`, not the call count. :52-53 check only `added` and `parts`.
  - Run 2026-12-11, tree 693e335e: r3 29 pass, 0 fail. Control c27 (stall remedy, a case the task does not name) turned red.
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran this file (007 research.md "v0.1.8 pre-tag verification"). Open: the "no Git process" and "claims no rollback" assertions. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git. The tests are not merged yet, so this task stays open.
  - Done 2026-12-24: bc1c46e8 (merge 3b05e055) checks the exact result and that only reads start. `submodule-add-interrupt.test.ts` gives 8 pass. Two controls are red: a result that always claims a change, and a deleted user folder.
- [x] T017 [P] [US1] Write failing tests in `tests/git/submodule-leftovers.test.ts`: Remove leftovers offers only folders that the Add review recorded absent; a folder that existed before Add never qualifies; a changed identity refuses; the index entry, `.gitmodules` section, and settings section stay and are named; Windows uses the Recycle Bin mode. Register the file in `tests/groups.json`.
  - Open 2026-12-11: `tests/git/submodule-leftovers.test.ts` does not exist.
  - Status (2026-12-20): not in 0.1.8. FR-019 "Remove leftovers…" is not built, and the renderer hides it (plan.md D7). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22, commits 86b85a79 and 40f00396): `tests/git/submodule-leftovers.test.ts` has 21 pass, 0 fail, with a stand-in for the shell delete. Two cases reproduce the findings of the safety review with real Git: a submodule that the user finished after the failed Add stays, with its unpushed commit. Amended (2026-12-22): 28 pass, 0 fail, with cases for an edit in place of a large file and for files that the user adds before the add ends.
- [x] T018 [P] [US1] Write failing tests in `tests/git/submodule-add-trust.test.ts`: a parent-local clean filter of `.gitmodules` or a command-valued `core.fsmonitor` without trust refuses with the 001 trust refusal and starts no Git process; with trust, Add runs. Register the file in `tests/groups.json`.
  - Open 2026-12-11: "starts no Git process" has no assertion. `tests/git/submodule-add-trust.test.ts:43-46` checks only `stepsOf` and the program marker, not the call count. If FR-014 means "no Git step", reword T015, T016, and T018 instead.
  - Run 2026-12-11, tree 693e335e: r3 29 pass, 0 fail. Control c13 (no trust class for `submodule-add`) turned red.
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran this file (007 research.md "v0.1.8 pre-tag verification"). Open: the "starts no Git process" assertion. The choice between "no Git step" and "no Git process" has no decision; T046 carries it as an open item. Target: 0.1.9.
  - Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git. The tests are not merged yet, so this task stays open.
  - Done 2026-12-24: bc1c46e8 (merge 3b05e055) checks that the refusal starts only the three reads of the trust check. `submodule-add-trust.test.ts` gives 2 pass. Control: a HEAD read before the trust check turns both cases red.

### Implementation

- [x] T019 [US1] Implement the `submodule-add` handler in `src/git-service/submodule-manage.ts` (plan.md D3): `observe` input checks and state refusals, bound facts, `recordedAbsent`; `run` one step under the 003 time limits with the progress percent from `parseSubmoduleProgress`; the fresh read of the five parts. Make T015, T016, and T018 green. Control mutation: skip the `gitmodules-changed` check; T015 turns red.
  - Open 2026-12-11: its test tasks T015, T016, and T018 are open. Gaps: `tests/git/submodule-add.test.ts:68-77` (no notice), `tests/git/submodule-add-interrupt.test.ts:91-93`, and `tests/git/submodule-add-trust.test.ts:43-46` (no call count).
  - Run 2026-12-11, tree 693e335e: r3 29 pass, 0 fail. Control c8 (skip the `gitmodules-changed` check) turned red.
  - Status (2026-12-20): 0.1.8 ships the Add handler. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T015, T016, and T018. Target: 0.1.9.
  - Done 2026-12-24: T015, T016, and T018 are ticked. The three files are green on bc1c46e8 (merge 3b05e055; 29, 8, and 2 pass). Control c8 was red on 2026-12-11.
- [x] T020 [US1] Implement the `submodule-leftovers` handler in `src/git-service/submodule-manage.ts` and the tree-mode use in `src/git-service/file-delete.ts` (plan.md D7). Make T017 green. Control mutation: drop the `recordedAbsent` filter; T017 turns red. Depends on T011, T019.
  - Open 2026-12-11: no test exists (T017), and the tree mode needs the Rust shell (T011).
  - Status (2026-12-20): not in 0.1.8 (FR-019, plan.md D7). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22, commits 86b85a79 and 40f00396): the handler compares the recorded state (plan.md D7). The code has no `recordedAbsent` filter to drop. These controls are red instead: no existing-folder check, no stored-repository check, no compare of the state, no compare of the folders, no identity of a large file, and no identity check before each folder. Amended (2026-12-22): also no change time, and no check of the names against the commit.

### Frontend (after the T003 gate)

- [x] T021 [P] [US1] Write failing DOM tests in `tests/contracts/submodule-add-panel.test.tsx`: the header button and the repository menu item (FR-001); the panel fields, the first reason, Add unavailable; inline refusals; running state with Cancel; result line; "Remove leftovers…" and its modal with Cancel as the first focus; keyboard order and Esc; every text from plan.md "Texts". Register the file in `tests/groups.json`. Depends on T003.
  - Open 2026-12-11: waits for the T003 review. No DOM test exists.
  - Unblocked 2026-12-11 (late batch): T003 is done. Use boards M1 and M2 and the approved texts `checking`, `folderExists`, `progressPercent`, and `addPanelClose`. Keep "Remove leftovers…" hidden until T011 and T020 exist (plan.md D7).
  - Status (2026-12-20): `tests/contracts/submodule-add-panel.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No DOM test exists" note above is stale. Open: the "Remove leftovers…" cases (FR-019, not in 0.1.8) and no recorded run of the named control. Target: 0.1.9.
  - Done (2026-12-22, commits 86b85a79 and 40f00396): the "Remove leftovers…" cases exist, and the file has 33 pass, 0 fail. The control of T022 is red.
- [x] T022 [US1] Implement `src/frontend/submodules/AddSubmodulePanel.tsx`, `src/frontend/submodules/texts.ts`, the header button in `src/frontend/submodules/SubmodulesGroup.tsx`, and the item in `src/frontend/app/RepositoryMenu.tsx` with the `frontend-implementer` agent (skills `arbareto-ux`, `vercel-react-best-practices`, `web-design-guidelines`; shadcn 4.21.0 only). Make T021 green. Control mutation: focus Add first in the leftovers modal; T021 turns red. Depends on T019, T020, T021.
  - Open 2026-12-11: waits for T021.
  - Fixed 2026-12-15 (commit 7b208a7d, merged as dd25b103): the Submodules group did not list an app-added submodule until a restart. Now F5 and a manage run list the Submodules group for their own read (FR-006). Evidence: three cases of "the list after an Add run and after Refresh" in `tests/contracts/inspection-submodule.test.tsx`. The packaged result is under T040.
  - Status (2026-12-20): 0.1.8 ships the Add panel, the header button, and the menu item. The G2 `test:all` at 2c5d2eae ran their tests. Open: T020 and T021 (the leftovers modal). Target: 0.1.9.
  - Done (2026-12-22, commits 86b85a79 and 40f00396): the failed Add line has "Remove leftovers…", its modal, and its result line. Controls red: the confirm button has the first focus in the modal, and a permanent delete by Windows without its text.

**Checkpoint**: US1 works alone.

---

## Phase 5: User Story 2 — Remove a submodule safely (P1)

**Goal**: spec FR-020 to FR-033. **Independent test**: US2 acceptance scenarios 1 to 7.

### Tests (write first)

- [x] T023 [P] [US2] Write failing tests in `tests/git/submodule-remove.test.ts`: success facts (`1 D.` gitlink, `1 M.` `.gitmodules`, no section, no settings section, folder gone, stored repository SHA-256 unchanged); a row that is not checked out skips step 1; each refusal (`local-changes` for a modified file, for an untracked file, and for a submodule index entry with the assume-unchanged bit and with the skip-worktree bit (FR-023), `unpushed` with its count, `moved`, `staged` for a modified and for an added gitlink, `gitmodules-changed`, `no-entry`, `nested`, `git-directory`, `gitdir-config`); the ignored list (count, first 20 in tree order); a status or ignored-file read above the 001 output bound refuses `limit`; a second mutation during the run refuses as busy (FR-003); no step argument holds a force option. Register the file in `tests/groups.json`.
  - Open 2026-12-11: queue run r4 on committed tree 693e335e: 37 pass, 0 fail; ORIGIN in the feature worktree. Controls c2, c3, c15, c16, and c26 red. Gap: no case for a status or ignored-file read above the output bound (`limit`), no busy case (FR-003), and no `folder-not-empty` case for a row that is not checked out (FR-025).
  - Status (2026-12-20): 0.1.8 ships Remove without the `limit`, busy, and `folder-not-empty` cases (constitution IV gap). The cases stay open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new cases: BUSY during the run (FR-003), a file in the folder of a row that is not checked out, and a status or ignored-file read above the output bound. `submodule-remove.test.ts` is green. Controls: untracked records ignored, no folder check, no `limit` check, and no exclusion each turn the named case red. Each file came back by SHA-256.
- [x] T024 [P] [US2] Write failing tests in `tests/git/submodule-remove-interrupt.test.ts`: kill Git in step 1, in step 2, and in step 3; Cancel between steps; each result lists the step states from fresh reads and the commands for the open steps; no rollback claim; mutations stay blocked until reconciliation succeeds (001 FR-023). Register the file in `tests/groups.json`.
  - Open 2026-12-11: queue run r4 on committed tree 693e335e: 37 pass, 0 fail; ORIGIN in the feature worktree. Control c14 (step 3 state) red. Gap: no case shows that mutations stay blocked until reconciliation succeeds (001 FR-023).
  - Status (2026-12-20): 0.1.8 ships Remove without the case that mutations stay blocked until reconciliation succeeds (001 FR-023). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: a failed reconciliation read ends `unknown`, and the next mutation refuses until a Refresh. Control red: the `unknown` end removed.
- [x] T025 [P] [US2] Write failing tests in `tests/git/submodule-remove-stale.test.ts`: between the confirmation and each step, create an untracked file in the submodule, commit in the submodule, move its HEAD, edit `.gitmodules`, stage the gitlink, or add an ignored file. Each refuses `STALE_SELECTION` before that step, deletes no file, and the result names the finished steps (SC-003). Register the file in `tests/groups.json`. Amended (2026-12-22): before step 3, only a settings section that the confirmation did not name refuses. A named section goes as it is at step 3.
  - Open 2026-12-11: queue run r4 on committed tree 693e335e: 37 pass, 0 fail; ORIGIN in the feature worktree. Control c4 (the T027 control b) red. Gap: the cases cover a change before step 1 and before step 2, not before step 3.
  - Status (2026-12-20): 0.1.8 ships Remove without a stale case before step 3. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: cases for a staged gitlink before step 2, and for an unnamed and a named settings section before step 3. After step 1 the submodule folder is empty, so a commit or a HEAD move there has no case. Control red: the section check removed.
- [x] T026 [P] [US2] Write failing tests in `tests/git/submodule-remove-programs.test.ts`: a submodule `core.fsmonitor` command refuses `programs` before any read inside the submodule (FR-025; the `programs` refusal was approved 2026-12-11, spec.md FR-025); a submodule program that the deinit step can start (for example `filter.<x>.smudge`) appears in the plan; a declined confirmation starts nothing; a program that changes after the confirmation stops the run before step 1 (001 FR-050); a parent clean filter of `.gitmodules` without trust refuses before step 1 (FR-007). Register the file in `tests/groups.json`.
  - Evidence 2026-12-11: queue run r4 on committed tree 693e335e: 37 pass, 0 fail; ORIGIN in the feature worktree. Controls c9 (`programs` refusal), c10 (declined confirmation), and c20 red.
  - Decided 2026-12-11 (late batch): the user approved the `programs` refusal (spec.md FR-025). The test needs no change.

### Implementation

- [x] T027 [US2] Implement the `submodule-remove` handler in `src/git-service/submodule-manage.ts` (plan.md D4, research.md R3 and R4). Make T023 to T026 green. Control mutations: (a) drop the `?` record from the local-changes check; T023 turns red; (b) skip the re-check before step 2; T025 turns red.
  - Open 2026-12-11: controls c3 (control a) and c4 (control b) red in queue run r4. T023, T024, and T025 have gaps.
  - Status (2026-12-20): 0.1.8 ships the Remove handler. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Amended 2026-12-24: T023, T024, and T025 are ticked.
  - Done 2026-12-24: T023 to T026 are ticked. Controls a and b are red (queue run r4).
  - Amended 2026-12-25 (4acf655c, 069785f2, 354ad6db, merges c5b4483b and d8e1f449): an open window of the removed submodule refuses each operation (contract Δ8). The proof is at 001 T083.

### Frontend (after the T003 gate)

- [x] T028 [P] [US2] Write failing DOM tests in `tests/contracts/submodule-remove-confirm.test.tsx`: the danger group item; refusal lines with remedy; the modal with Cancel as the first focus and Enter acting on Cancel; the change list; "The stored repository <folder> stays. Arbareto does not delete it."; the ignored line with 20 paths and "and <m> more files."; the programs line; step text; incomplete result with step states and copy buttons. Register the file in `tests/groups.json`. Depends on T003.
  - Open 2026-12-11: waits for the T003 review. No DOM test exists.
  - Unblocked 2026-12-11 (late batch): T003 is done. Add these cases: `removeStoredStays` shows above the change list; a step with the state "Unknown" gets its copy command; each refusal line shows under its row with the path in its accessible name; the danger group label `dangerGroup`; the `programs` and `folderNotEmpty` refusal lines.
  - Status (2026-12-20): `tests/contracts/submodule-remove-confirm.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No DOM test exists" note above is stale. Open: no recorded run of the named control. Target: 0.1.9.
  - Done 2026-12-22: `submodule-remove-confirm.test.tsx` is green. Control of T029: the danger button before Cancel turns "Cancel has the first focus and comes before Remove submodule" red. Each file came back by SHA-256.
- [x] T029 [US2] Implement `src/frontend/submodules/SubmoduleConfirm.tsx` (Remove variant) and the row menu items and result lines in `src/frontend/submodules/SubmodulesGroup.tsx` with the `frontend-implementer` agent. Make T028 green. Control mutation: render the confirm button before Cancel in tab order; T028 turns red. Depends on T027, T028.
  - Amended 2026-12-24: T028 is ticked.
  - Status (2026-12-20): 0.1.8 ships the Remove confirmation and the row items. The G2 `test:all` at 2c5d2eae ran their tests. Open: T027 and T028. Target: 0.1.9.
  - Done 2026-12-24: T028 is green. Its control (the confirm button before Cancel) is red (T028).

**Checkpoint**: US1 and US2 work.

---

## Phase 6: User Story 3 — Synchronize submodule URLs (P2)

- [x] T030 [P] [US3] Write failing tests in `tests/git/submodule-sync.test.ts`: all and one-row scope; changed, same, inactive, and relative rows; a row whose settings URL equals `.gitmodules` but whose submodule remote URL differs is not "same"; missing parent trust refuses (FR-007); nested rows of checked-out parents; the result lists old and new values from fresh reads, redacted; the 1,024 row bound refuses `limit`; stale refusal when `.gitmodules` changes after the confirmation; the 004 host line compares with the new settings URL after a sync (FR-044). Register the file in `tests/groups.json`.
  - Open 2026-12-11: queue run r5 on committed tree 693e335e: 19 pass, 0 fail; ORIGIN in the feature worktree. Controls c7, c21, c22, c23, c28, and c30 red. Gap: no case for nested rows of checked-out parents, for the 1,024-row `limit`, or for the 004 host line (FR-044).
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran this file (007 research.md "v0.1.8 pre-tag verification"). Open: nested rows of checked-out parents, the 1,024-row `limit`, and the 004 host line (FR-044). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: new cases: a nested row of a checked-out parent, the 004 host line after a sync, and more than 1,024 rows. `submodule-sync.test.ts` is green. Controls: no `--recursive`, no `limit` check, and a host line from the wrong URL each turn the named case red. The `limit` control is red through the result schema check of the harness. Each file came back by SHA-256.
- [x] T031 [US3] Implement the `submodule-sync` handler in `src/git-service/submodule-manage.ts` (plan.md D5), with the remote URL of each checked-out row and the FR-007 trust check. Make T030 green. Control mutation: report the `.gitmodules` value as the new value without the fresh read; a relative-URL case turns red. Depends on T013, T030.
  - Open 2026-12-11: control c7 (no fresh read for the new value) red in queue run r5. T030 has gaps.
  - Status (2026-12-20): 0.1.8 ships the Sync handler. The G2 `test:all` at 2c5d2eae ran its tests. Open: T030. Target: 0.1.9.
  - Done 2026-12-22: the T030 cases are green. Control: the result with the `.gitmodules` URL in place of the fresh read turns "a relative URL row is relative" red. Each file came back by SHA-256.
- [x] T032 [P] [US3] Write failing DOM tests in `tests/contracts/submodule-sync-confirm.test.tsx` for the menu items, the confirmation rows, and the result line. Register the file in `tests/groups.json`. Depends on T003.
  - Open 2026-12-11: waits for the T003 review. No DOM test exists.
  - Unblocked 2026-12-11 (late batch): T003 is done. Use board M6 and the approved `remoteConfig` text.
  - Status (2026-12-20): `tests/contracts/submodule-sync-confirm.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No DOM test exists" note above is stale. Open: no recorded run of the named control. Target: 0.1.9.
  - Done 2026-12-22: `submodule-sync-confirm.test.tsx` is green. Control: the row note from equal URLs turns "a row whose only difference is the submodule remote" red. Each file came back by SHA-256.
- [x] T033 [US3] Implement the Sync variant of `src/frontend/submodules/SubmoduleConfirm.tsx`, the repository menu item, and the row item with the `frontend-implementer` agent. Make T032 green. Control mutation: show "No change." when only the remote URL differs; T032 turns red. Depends on T029, T031, T032.
  - Amended 2026-12-24: T032 is ticked.
  - Status (2026-12-20): 0.1.8 ships the Sync variant and its menu items. The G2 `test:all` at 2c5d2eae ran their tests. Open: T029, T031, and T032. Target: 0.1.9.
  - Done 2026-12-24: T032 is green. Its control ("No change." from equal settings URLs) is red (T032).

---

## Phase 7: User Story 4 — Initialize an inactive submodule (P3)

- [x] T034 [P] [US4] Write failing tests in `tests/git/submodule-init.test.ts`: an inactive row (`active=false`, and outside a `submodule.active` pathspec) becomes active with the URL; an active row refuses; an update mode `!command` refuses `update-mode`; no clone happens; stale refusal; missing parent trust refuses (FR-007). Register the file in `tests/groups.json`.
  - Evidence 2026-12-11: queue run r5 on committed tree 693e335e: 19 pass, 0 fail; ORIGIN in the feature worktree. Controls c6 (the T035 control), c17, c18, and c29 red.
- [x] T035 [US4] Implement the `submodule-init` handler in `src/git-service/submodule-manage.ts` (plan.md D6). Make T034 green. Control mutation: allow an active row; T034 turns red. Depends on T013, T034.
  - Evidence 2026-12-11: queue run r5 on committed tree 693e335e: 19 pass, 0 fail; ORIGIN in the feature worktree. Control c6 (allow an active row) red.
- [x] T036 [P] [US4] Write failing DOM tests in `tests/contracts/submodule-init-confirm.test.tsx`: Initialize shows only on inactive rows; the confirmation lists the values; the result line; the 005 texts for an inactive row ("This submodule is not active. Select Initialize, then Update.") in the preview and the Open submodule reason; the 005 FR-021 Delete text. Register the file in `tests/groups.json`. Depends on T003.
  - Open 2026-12-11: waits for the T003 review. No DOM test exists.
  - Unblocked 2026-12-11 (late batch): T003 is done. Use board M7 and the approved `activeValue` and `updateMode` texts. Initialize shows no program dialog.
  - Status (2026-12-20): `tests/contracts/submodule-init-confirm.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No DOM test exists" note above is stale. Open: no recorded run of the named control. Target: 0.1.9.
  - Done 2026-12-22: `submodule-init-confirm.test.tsx` is green. Control: Initialize for an active row turns "an active row has no Initialize" red. Each file came back by SHA-256.
- [x] T037 [US4] Implement the Init variant of `src/frontend/submodules/SubmoduleConfirm.tsx`, the row item, and the changed texts in `src/frontend/changes/SubmodulePreview.tsx`, `src/frontend/submodules/SubmodulesGroup.tsx`, and `src/frontend/changes/file-actions.ts` with the `frontend-implementer` agent. Make T036 green and keep `tests/contracts/submodule-preview.test.tsx` and `tests/contracts/inspection-delete.test.tsx` green after their text updates. Control mutation: show Initialize on an active row; T036 turns red. Depends on T033, T035, T036.
  - Amended 2026-12-24: T036 is ticked.
  - Status (2026-12-20): 0.1.8 ships the Init variant and the changed texts. The G2 `test:all` at 2c5d2eae ran their tests. Open: T033 and T036. Target: 0.1.9.
  - Done 2026-12-24: T036 is green. Its control (Initialize on an active row) is red (T036). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). That run holds the two other named files.

---

## Phase 8: User Story 5 — WSL repositories (P2)

- [x] T038 [P] [US5] Write `tests/wsl/submodule-manage-wsl.test.ts` on Ubuntu-26.04: the success facts of Add, Remove, Sync, and Initialize; one refusal per action; Remove leftovers deletes inside the distro and the confirmation carries the WSL line; the POSIX path rule. Follow `tests/wsl/submodules.test.ts` for the distro setup. Never set `ORDER_DISTROS`. Depends on T022, T029, T033, T037.
  - Open 2026-12-11: needs a WSL run. The test queue does not run WSL tests.
  - Status (2026-12-20): no run. The code has no WSL refusal: `src/git-service/submodule-manage.ts` has only the POSIX path rule for WSL. So Add, Remove, Synchronize, and Initialize run on WSL repositories untested in 0.1.8 (FR-060, SC-006). README.md "Known issues" names all four actions (commit 241d07d7, 2026-12-20; local scratch analyze-0118b/025-submodule-add-remove.md, M1). Target: 0.1.9 (user decision 2026-12-20).
  - Status (2026-12-22): open. Remove leftovers is built, but it has no run in a distro. The inode case in `tests/wsl/inspection-wsl.test.ts` (025 contract Δ6) also has no run.
  - Status (2026-12-24): open. `tests/wsl/submodule-manage-wsl.test.ts` has one case, Remove leftovers in the distro, and it passes. The inode case in `tests/wsl/inspection-wsl.test.ts` passes. Missing: the success facts of Add, Remove, Sync, and Initialize; one refusal for each action; the POSIX path rule.
  - Done 2026-12-24: bc1c46e8 (merge 3b05e055) adds the missing cases. The file gives 6 pass in `Ubuntu-26.04` with Git 2.55.0. The review plan carries `wsl: true`, and `submodule-add-panel.test.tsx` checks the WSL line of the dialog.
- [x] T039 [US5] Run T038 alone (no other WSL or full run at the same time). Record the distro and Git versions. Control mutation: skip the `local-changes` check in the WSL path; the WSL Remove refusal case turns red. Depends on T038.
  - Open 2026-12-11: needs a WSL run.
  - Status (2026-12-20): no run (see T038). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: T038 ran alone in `Ubuntu-26.04` with Git 2.55.0 on bc1c46e8: 6 pass, 0 fail. Open: the named control in the distro.
  - Done 2026-12-25: T038 ran alone on `Ubuntu-26.04` with Git 2.55.0. The named control (no `local-changes` check) turns the Remove case red in the distro. The controls for Add, Synchronize, Initialize, and FR-012 are red too. Each file came back by SHA-256.

---

## Phase 9: Packaged Windows tests and budgets

- [x] T040 Write `tests/windows/submodule-manage-packaged.test.ts` with a fixture in `tests/windows/submodule-manage-fixture.ts`: through UIA and CDP on the app-folder copy, run Add, Remove, Sync, Initialize, and Remove leftovers (Recycle Bin per-item report); check focus order, Cancel first focus, Esc, visible focus, forced colors, contrast; IME evidence on the URL and Path fields (editable targets, full rule of constitution VI). Depends on T003, T022, T029, T033, T037.
  - Open 2026-12-11: needs packaged runs (`tests/windows`) and the T003 review.
  - Note 2026-12-11 (late batch): T003 is done. T040 still needs T022, T029, T033, and T037.
  - Evidence 2026-12-15 (commit 7055450a, app copy built from 4220ea08): the smoke file `tests/windows/submodule-manage-packaged.test.ts` passes Add, Synchronize URL, Initialize, and Remove by keyboard. Its control build (Remove submodule runs Cancel) fails at its own step. Update 2026-12-15: commit 7b208a7d (merged as dd25b103) lists an app-added submodule at once. Commit 341aa483 removes the restart from the suite. The suite now waits until a menu item is available before Enter. On an app copy built from 7b208a7d, the suite without the restart gives 1 of 1 pass. On a control copy with the five fixed files reverted, the suite fails at "the sub row after Add". Not yet run on a build of the merged trunk.
  - Remove on a clean, just-added submodule: the outcome text is "Removed submodule sub. Commit the change to finish.". The folder is gone, and `.git/modules/sub` stays. The index shows `.gitmodules` modified and the gitlink deleted. The leftover-folder case (T010, T011) has no packaged coverage. Open: Remove leftovers, forced colors, contrast, and the IME evidence.
  - Update 2026-12-16: the smoke file `tests/windows/submodule-manage-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. Forced colors, contrast, and the IME evidence moved to 0.1.9 (user decision 2026-12-16). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. Remove leftovers stays open.
  - Gate (2026-12-16/17): the smoke file passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. Remove leftovers stays open.
  - Status (2026-12-20): Remove leftovers is not in 0.1.8 (FR-019, plan.md D7). Its packaged case moves with T017 and T020. Target: 0.1.9.
  - Status (2026-12-22): open. Remove leftovers is built (T017, T020 to T022), but it has no packaged case and no run with the real Recycle Bin.
  - Status 2026-12-24: four access cases exist (527f46ee), Remove leftovers with the real Recycle Bin included. All four are green in the Windows Sandbox, app copy of 1d5cdbef. In a later run there, with changed test helpers, the leftovers case is red. Open: the cause, and a stable green run.
  - Status 2026-12-25: the submodule files are green (7 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: the submodule file (3 pass) and the access file (4 pass) are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The leftovers case moved 30 files to the real Recycle Bin.
- [x] T041 Write `tests/windows/submodule-manage-perf.test.ts`: SC-004 (Remove confirmation for a 10,000-file submodule within 500 ms) and SC-005 (first key within 100 ms after open), and no UI stall above 50 ms. Record cold and warm timings, CPU, and the complete process-tree memory during the Remove observe and the Add run (constitution VII). Depends on T040.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
  - Status (2026-12-20): no run. 0.1.8 shipped 025 without the SC-004 and SC-005 measurements. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/submodule-manage-perf.test.ts` exists (14a730c3). No case ran against an app yet. Open: the run on a quiet PC.
  - Status 2026-12-26: quiet PC, app copy `ca00c2d8…`: SC-004 is missed, 1,240 ms cold and 1,178.9 ms warm against 500 ms. The user accepted this miss on 2026-12-26. SC-005 and the UI stall limit are met. The records are in plan.md "Budgets".
  - Done 2026-12-26: accepted by the user on 2026-12-26: SC-004 takes 1,240 ms cold and 1,178.9 ms warm (500 ms), app copy `ca00c2d8…`. Repair planned after 0.1.9.
- [x] T042 Run `bun test ./tests/windows/submodule-manage-packaged.test.ts` and `./tests/windows/submodule-manage-perf.test.ts` with `ARBARETO_APP_DIR` on an app-folder copy and `ARBARETO_PROFILE_ROOT` on a scratch folder. Check that the dry-run `ORIGIN` names the copy. Record build, OS version, architecture, and results in plan.md "Budgets". A missed budget stays a failure. Control mutation: move the first focus of the Remove modal to the confirm button in the app copy; the packaged focus case turns red. Depends on T040, T041.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
  - Status (2026-12-20): no run. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the submodule files are green (7 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, T041, and the control.
  - Status 2026-12-25: the packaged file is green on the app copy of 0795ae82. The first-focus control turned its case red. Open: T041, and the records in plan.md "Budgets".
  - Status 2026-12-26: the records are in plan.md "Budgets". The first-focus control is recorded above. This task waits only for T041.
  - Done 2026-12-26: T041 is closed with the decision of the user on 2026-12-26. The records and the control are recorded above.

---

## Phase 10: Polish

- [x] T043 Run `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, the 025 `tests/git` files, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Record counts.
  - Open 2026-12-11: the queue ran the 025 `tests/git` files and two contract files only. It did not run `typecheck`, `export:schemas --check`, the full `test:contracts`, or `cargo test`.
  - Status (2026-12-20): the 0.1.8 release record names the G2 `test:all` at 2c5d2eae and the Linux `cargo check` (007 research.md "v0.1.8 pre-tag verification"). It names no typecheck, no schema check, and no `cargo test` count for this feature. Target: 0.1.9.
  - Status 2026-12-24: `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). `cargo test --locked` is green on 463e877d (922 pass, 0 fail, 2026-12-24). The parallel Git files, with the 025 files, are green on d8d823dd (3,763 pass, 0 fail). One run of `typecheck` and `export:schemas --check` closes this task.
  - Done 2026-12-24: `typecheck`, `export:schemas --check`, and `cargo test --locked` (922 pass) are green on the code of ccb7fefa (merge a269d78d). `test:contracts` is green on 463e877d (11,202 pass). The 025 Git files are green on d8d823dd and, for Add, on bc1c46e8.
- [x] T044 Add the user-visible CHANGELOG lines for Add, Synchronize, Initialize, and Remove (one version section, set at release time) and the README feature bullet.
  - Open 2026-12-11: the version section is set at release time.
  - Done (0.1.8, 2026-12-20): `CHANGELOG.md` section [0.1.8] has the Add, Remove, and Synchronize entries, with Initialize, and `README.md` "Features" has the Submodules bullet. "Remove leftovers…" (FR-019) has no entry, because 0.1.8 does not ship it.
- [x] T045 Dispatch `reviewer` for the batch: `ponytail-review`, correctness, security, heuristics, and `web-design-guidelines` for the UI diff, with destructive-operation scrutiny of Remove and Remove leftovers. Record findings in plan.md.
  - Open 2026-12-11: needs the `reviewer` run.
  - Status (2026-12-20): the post-release review 2026-12-20 read the 025 service code and most of the 025 UI, with destructive-operation scrutiny of Remove (research.md "Post-release review 2026-12-20"). It did not read these 025 parts: the `SubmodulesGroup.tsx` row-menu gating, `src/frontend/submodules/texts.ts`, `AddSubmodulePanel.tsx` lines 60 to 111 (form labels, inline errors), the workbench mutation lock (FR-003 busy), and `reconcile`. Remove leftovers is not built, so it had no review. The task stays open for these parts. Target: 0.1.9 (orchestrator default 2026-12-20). The findings are T050 and T051.
  - Status (2026-12-20, follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md) read the `SubmodulesGroup.tsx` diff (row-menu gating), and `src/frontend/submodules/texts.ts`, `AddSubmodulePanel.tsx`, and `manage.tsx` in full (research.md R11). Still not read: the workbench mutation lock (FR-003 busy) and `reconcile`. Remove leftovers is not built. The task stays open. Target: 0.1.9.
  - Status (2026-12-22): a safety review of Remove leftovers found that it could delete a finished submodule. Commit 40f00396 fixes the findings. The second review of that commit has no record here yet.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, with scrutiny of Remove and Remove leftovers. research.md R11 holds the record.
- [x] T046 Run `/speckit-analyze` and `/speckit-converge` with `SPECIFY_FEATURE_DIRECTORY=specs/025-submodule-add-remove` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix CRITICAL and HIGH findings.
  - Open 2026-12-11: no record of a `/speckit-analyze` run exists. Gap: no case covers the Remove `folder-not-empty` refusal (FR-025). `/speckit-converge` did not run.
  - Status (2026-12-20): the post-0.1.8 analyze ran (local scratch analyze-0118/025-submodule-add-remove.md): 3 CRITICAL, 3 HIGH, 8 MEDIUM, 5 LOW. The record batch of 2026-12-20 closes the RECORD findings. C1 and C2 move to 0.1.9 (user decision 2026-12-20). H1 (FR-019) moves to 0.1.9 with T010, T011, T017, and T020. H2 is the 0.1.9 disposition on T023 to T025. H4 is the status of T045. Open items: the order of the Git reads and the folder check (T015), and the wording "no Git step" or "no Git process" (T018). The converge did not run. Target: 0.1.9.
  - Status 2026-12-24: the wording item is closed: "no Git process" means "no Git step changes something" (spec.md FR-005).
  - Done 2026-12-25: both runs are done on the code of 27632ea7. No finding is CRITICAL. The HIGH findings are corrected in spec.md and plan.md. T041 and T042 own the older C1. T038 and T039 close the older C2. The read order is closed (spec.md FR-014). `submodule-remove.test.ts` holds the `folder-not-empty` case.
- [x] T049 [US1] FR-006. Check whether the Submodules group lists again after an update run and after a trust approval in `src/frontend/submodules/SubmodulesGroup.tsx`. Both keep the old read trigger. Moved to 0.1.9 (release lead 2026-12-15).
  - Done 2026-12-22: a real Update of only a nested submodule keeps the snapshot ID, so the end of its read lists the rows. A trust approval gave a new snapshot ID in a Git probe, also with an unchanged configuration, so its trigger stays. Controls red: the list removed, and the Refresh guard removed.

---

## Phase 11: Post-release review findings (0.1.9)

Source: the post-release review 2026-12-20 (research.md "Post-release review 2026-12-20", report in local scratch review-0118/024-025.md). Target: 0.1.9 (orchestrator default 2026-12-20).

- [x] T050 [US2] Fix the review nits (one task). Write a failing test first where the nit changes behavior.
  - Nit 4 (FR-020): `src/git-service/submodule-manage.ts` reads the submodule HEAD twice per Remove review, and the step-1 re-check repeats both. Fix: pass the HEAD of the second read into `insideOf`. Keep `--branch` in `submoduleRemoveStatusArgs`, because its header bytes are inside the status digest that step 1 compares.
  - Nit 5 (FR-025): `confirmPrograms` in `submodule-manage.ts` copies `confirmRun` of `submodule-update.ts`. Fix: export one helper (about 15 fewer lines).
  - Nit 6 (FR-021, FR-030): `src/frontend/submodules/SubmoduleConfirm.tsx` always lists "Remove the submodule settings from the repository settings.", also when the review found no section (`RemoveBound.section` false, step 3 skipped). Fix: put `section` into the plan, and show the line only when it is true.
  - Nit 7 (FR-060): on a Windows host, `componentsOf` (`submodule-review.ts`) applies the Windows name rules to a WSL path, so Add of `lib/a:b` and Remove of an existing WSL submodule at such a path refuse with `path`. The refusal is safe, but the rule is wrong. Fix: record the limit in FR-060, or give `path-name` in WSL.
  - Done (2026-12-22, commit 86b85a79): nit 4 passes the HEAD into `insideOf`. Nit 5 has one helper `confirmPrograms` in `submodule-update.ts`. Nit 6 has `section` in the plan, and its control is red. Nit 7 is recorded in FR-060.
- [x] T051 [US1] [US5] FR-012, FR-060. Review suspicion S1, not verified: `git submodule add` checks the path against the index without `--literal-pathspecs`. In WSL, a path that starts with `:(` passes the POSIX part of `pathReason`. The review expects `componentsOf` to refuse it first, so it found no failing case. Probe it first, then write a failing test if the path reaches Git.
  - Done 2026-12-24: the probe shows that a path that starts with `:(` never reaches Git. Windows refuses with `path-name`, and WSL refuses with `path`. Cases: `submodule-add.test.ts` and `submodule-manage-wsl.test.ts` (bc1c46e8, merge 3b05e055), both green. Control: with an allowed colon, the path reaches Git, and the case is red.
- [x] T052 [US2] [US3] FR-002. Should-fix 2 from the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md): the row menu offers Synchronize URL… and Remove submodule… on nested rows. In `src/frontend/submodules/SubmodulesGroup.tsx:797-808`, Initialize is gated on `depth === 0`, but Sync and Remove are not. A nested path is not in the top `.gitmodules`, so the review refuses with `no-entry` (`submodule-manage.ts:285`) only after the user picks the item. Case: a repository with `lib/a` that holds `lib/a/b`. Right-click `lib/a/b`, then select Remove submodule…. The line says ".gitmodules does not name this path." The item looked available. FR-002 asks for the reason up front. Smallest fix: for `row.row.depth > 0`, give Sync and Remove the existing `Open <parent> first.` reason (as `openSubmoduleReason`), or omit them. Write the failing DOM test first, with a control. Agent: frontend-implementer. Target: 0.1.9, first items (user decision 2026-12-20).
  - User decision 2026-12-21: unavailable with the existing reason "Open <parent> first.", as Open submodule shows it on nested rows. Initialize stays hidden on nested rows. The user kept this choice after a correction of the question (2026-12-21).
  - Status (2026-12-21): code done, not ticked. On a row with `depth > 0`, Synchronize URL… and Remove submodule… stay in the menu, unavailable with "Open <parent> first.". This reason comes before the busy reason. One helper gives the text to Open submodule and to both items. Initialize… stays absent on nested rows, as before. Tests `submodule-init-confirm.test.tsx` "025 T052: a nested row shows Synchronize URL… and Remove submodule… unavailable with Open <parent> first., also when busy" (red on the old code, green after the fix) and "025 T052: a top-level row keeps Synchronize URL… and Remove submodule… available" (green before and after). Control: the old `reason` on Synchronize URL… turns the nested test red; the restored file matches its SHA-256 and the test is green again.
  - Done 2026-12-22: `submodule-init-confirm.test.tsx` is green. Control: no nested reason on Synchronize turns the "025 T052: a nested row" case red. Each file came back by SHA-256.
- [x] T053 [US1] FR-014, FR-062. Nit 3 from the follow-up review 2026-12-20 (local scratch review-0118/followup-B.md): an Add review refusal in `src/frontend/submodules/AddSubmodulePanel.tsx:57`, `:82-86` shows in the field and the foot. But focus stays on Add, the field text has no live region, and the foot span is only an `aria-describedby`. So a screen-reader user hears nothing after Add. Smallest fix: focus the refused field when `refusal` changes, or wrap the foot reason in `role="status"`. Target: 0.1.9.
  - Done (2026-12-22, commit 86b85a79): a refusal with a field gives the focus to that field. A refusal with no field goes to a live region. The DOM case is green, and its control is red.
- [x] T054 FR-003. Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-B.md)): `run` in `src/frontend/submodules/manage.tsx:101-102` calls `setLines([line])` without a repository check, and `ParentButton` (`Workbench.tsx:3071`) has no busy gate. If the service allows `openRecentRepository` during a run, the outcome line of a submodule shows in the group of the parent. Probe it first. Smallest fix if it holds: skip `setLines` when `target()?.repositoryId !== t.repositoryId`. Target: 0.1.9.
  - Done 2026-12-22: the service refuses another repository with `BUSY`, but a linked worktree opens during a run. The line and the Add panel now stay with their own repository. Controls red: each repository check removed.
- [x] T055 FR-063. Ask the user to approve the texts of plan.md "Texts" that wait. Record the answer and the date in each row. The user answered on 2026-12-26. Target: 0.1.9.
  - Done 2026-12-26: the user approved the waiting texts of plan.md "Texts". Each row has the date.

---

## Dependencies and parallel work

- Phase 1 → T003 gates all UI tasks (T021, T028, T032, T036, T040) and T011 texts. Note 2026-12-11 (late batch): T003 is done; T048 updates two close-prompt names.
- Phase 2 probes can run with Phase 3. T013 waits for T007 only for facts that a probe changes.
- US1 (T015 to T022) and US2 (T023 to T029) depend on Phase 3 only. Their service tasks can run in parallel in separate worktrees. One implementer at a time per worktree.
- US3 and US4 depend on Phase 3. Their frontend tasks build on the Remove confirmation component (T029).
- US5 and Phase 9 run after all stories.
- `tests/groups.json` edits are serial.
- Note (2026-12-20): Phase 11 (T050, T051) waits for no task. FR-019 Remove leftovers (T010, T011, T017, T020) is not in 0.1.8 and moves to 0.1.9. Amended (2026-12-22): T010, T011, T017, T020, and T050 are done.
- Note (2026-12-20): T052 to T054 (follow-up review, 0.1.9) wait for no task.

## Parallel example: User Story 2

```text
T023, T024, T025, T026 (separate test files) in parallel → T027 → T028 → T029
```

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T021, T022, T028, T029, T032, T033, T036, T037, T052 |
| FR-003, FR-006 | T016, T023, T024, T043, T049, T054 |
| FR-007 | T005, T006, T018, T026, T030, T034, T047 |
| FR-004 | T004 to T007, T016, T024, T030 |
| FR-005, FR-027 | T016, T025, T030, T034 |
| FR-010 to FR-018 | T015, T016, T018, T019, T021, T022, T051, T053 |
| FR-019 | T010, T011, T017, T020, T021, T022, T038, T040 (not in 0.1.8; built 2026-12-22, T040 open) |
| FR-020 to FR-026 | T023, T026, T027, T028, T029, T050 |
| FR-030 to FR-033 | T023, T024, T027, T029, T050 |
| FR-040 to FR-044 | T030 to T033 |
| FR-050 to FR-052 | T034 to T037 |
| FR-060 | T038, T039, T050, T051 (T038 and T039 not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| FR-061 | T030 |
| FR-062, FR-063 | T021, T028, T032, T036, T040, T048, T053 |
| SC-001, SC-002 | all test tasks with their control mutations |
| SC-003 | T025 |
| SC-004, SC-005 | T041, T042 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| SC-006 | T038, T039 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |

## Implementation strategy

- MVP: Phases 1 to 4 (Add). Then Remove (Phase 5), the main safety value. Then Sync and Initialize. Then WSL, packaged runs, and polish.
- Each phase ends green with its control mutations before the next phase starts.
