---

description: "Task list for the Stash Management feature"
---

# Tasks: Stash Management

**Input**: Design documents from `specs/015-stash-management/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-011) and plan.md D15 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe of research.md comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0, Phase 2 is WPR (probes), and Phases 3 to 11 are WP1 to WP9. Story tasks carry `[USn]` labels. Tasks that depend on an open user decision name it with "Blocked by". A blocked task starts only after T005 records the answer.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US6).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T003 holds the only edits of `specs/001-desktop-qualification/`, `specs/002-full-history/`, and `specs/004-workbench-ux/`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D15): Git's own `stash push`, `stash apply`, `stash drop`, and `stash branch` on a copy. Tests compare HEAD, index bytes through `ls-files -z --stage`, working bytes by SHA-256, `ls-files -z --others --exclude-standard`, and `log -g -z --format=%H%x00%gd%x00%gs refs/stash`. Fixtures build bytes with `printf` or Bun writes, never `sed -i`.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-011).
- Each verification runs one control mutation from plan.md D15 that turns its suite red. The task states which one.
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed package. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, mockup, and user review

**Agent**: implementer (T001 to T003, T006); frontend-implementer with the `arbareto-ux` skill, no code (T004); the main session presents T005 to the user.

- [x] T001 Write `specs/015-stash-management/plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, and `quickstart.md` from the plan design (local scratch `f015-plan`). Check every design citation at b4a2aa2a and record the corrections in research.md R0. Depends on nothing.
- [x] T002 Write `specs/015-stash-management/tasks.md` and run `/speckit-analyze` with `SPECIFY_FEATURE_DIRECTORY=specs/015-stash-management` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 015 documents. Depends on T001.
- [x] T003 Add the plan.md D14 notes "Changed by 015 (2026-12-04): …" at the end of each cited line, and change no test file: `specs/001-desktop-qualification/spec.md:474` (FR-056), `specs/002-full-history/spec.md:221` (FR-047), `specs/002-full-history/contracts/operations.md:163`, `specs/004-workbench-ux/spec.md:374` (Scope Boundaries), and `specs/004-workbench-ux/spec.md:402` (Changes to 001 FR-056). Depends on T001.
- [x] T004 Update the draft mockup (local scratch `stash-mockup`) through the `arbareto-ux` skill for plan.md D5 and D10: the Stashes group with rows, tooltip, empty and limit texts (M9); the row menu with reasons (FR-006) and the danger group with "Del"; the History `stash` row menu group (M3); the toolbar Stash button (M2); the docked stash panel (M4) with the staged-only rule; the Apply and Pop popover (M8) with "Restore staged changes" and the refusal with paths; the FR-019 remedy (M10); the Create branch popover; the Drop alert dialog; the outcomes and the drop remedy (M6); the relative date (M7); and both U-3 layouts (three stacked lists, or a "Show" radio group). Light, dark, and forced-colors themes. No code. Depends on T001. Done: the boards are in local scratch `stash-mockup` (`review.html`, 22 boards).
- [x] T005 Present the T004 mockup and plan.md "User decisions" to the user: U-1 to U-7, M1 to M10, every draft text, and the D13 trust sentence. Record each answer in spec.md Clarifications (a new session) and in plan.md "User decisions". Amend FR-009 and US2.3 only if the user picks the U-3 radio group. Amend FR-036 only if U-1 is "no". Depends on T004.
  - Note (2026-12-04): the mockup is version 3 (local scratch `stash-mockup`, `review.html`, checked against 6e164340). Boards 04, 06, 07, 10, 13, and 16 now follow the probe facts. Mockup fix before the review: board 07 option (b) still says "needs probe R7b". R7b ran (research.md R7b), so remove that clause. Board 16 shows the missing-object refusal. It shares `UNKNOWN_TARGET` `absent` with "no longer in the stash list", so the user picks one shared text or a new reason before WP1 (plan.md O-10). Draft-text gaps for the user review: (1) Board 13 has no text for "Stash failed after it stored an entry and the working files changed" (plan.md D4 outcome, failed-with-effects with `workingUnchanged` false). (2) The board 20 trust sentence names only stash and apply. The trust action `stash` covers all 5 actions (plan.md D10, D13). (3) Board 11 has a separate refusal text "Only untracked files changed". The contract has only `nothing-to-stash` for that case (data-model.md §7). The user picks one text for `nothing-to-stash`, or a new reason (a contract change in T022).
  - Done (2026-12-04): the user replied "do recommendations" and accepted every recommended answer; spec.md Clarifications "Session 2026-12-04 (review)" and plan.md "User decisions" record it, with the three text gaps decided by the main session.
- [x] T006 Add a "Texts" section to `specs/015-stash-management/plan.md` with every approved text of T005 (group, rows, tooltips, menu items and reasons, panel, popovers, dialog, outcomes, remedies, notes, trust sentence). Update plan.md "Budgets" with the U-6 answer before any measurement. Run `/speckit-analyze` again and fix CRITICAL and HIGH findings. Depends on T005.
  - Note (2026-12-04): plan.md "Texts" holds every approved board text, and "Budgets" holds the fixed U-6 values. T006 stays open: the boards draw no text for 9 visible states (plan.md "Texts that no board shows"). Each needs a user approval or a reuse rule.
  - Note (2026-12-04, docs pass after WP1): plan.md "Texts" now holds drafts for the 9 states, the 5 close prompt names of `close.rs` (plan.md D13), and the pending wording of the three gap texts. Each is "Draft, pending the user's review (2026-12-04)". T006 closes after the user approves them.
  - Done (2026-12-05): the user replied "stash texts OK". Each text in plan.md "Texts", last subsection, N10, N11, and the FR-040 list limit are "Approved by the user (2026-12-05)". spec.md Clarifications "Session 2026-12-05" and plan.md "User decisions" record it.

---

## Phase 2: WPR — Git probes (research.md R1 to R11, R13, R16, R17)

**Agent**: scout on Windows (T007 to T019); scout in WSL, alone on the host (T020); implementer records the facts (T021). Probes need only the T001 documents, not the T005 review.

- [x] T007 [P] Run research.md R1 (`stash push --staged` with untracked content in the way, cases a to d). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R1 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T008 [P] Run research.md R2 (position versus record ordinal; `stash drop refs/stash@{n}` with the `%gD` number). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R2 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T009 [P] Run research.md R3 (missing blob in a partial clone; `stash apply` under `--no-lazy-fetch`, with and without parent 3). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R3 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T010 [P] Run research.md R4 and R4b (`submodule.recurse=true` for push, push `--keep-index`, apply, and the composed Create branch; `-u` with a nested repository in the way). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R4 and R4b (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T011 [P] Run research.md R5 (push during a merge with resolved conflicts). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R5 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T012 [P] Run research.md R6 (list format, invalid UTF-8, 10,001 entries, `log.date`, a branch and a tag named `stash`). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R6 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T013 [P] Run research.md R7 (one-parent entry through `update-ref --create-reflog refs/stash`). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R7 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T014 [P] Run research.md R8 (the `--topo-order -n 1 --stdin` read: correctness fixtures, then cost on M and H200K). Local: Windows. Depends on T001. Ran 2026-12-04: correctness on Git 2.56.0.windows.2 and in WSL; cost on Windows with Git from Git Bash, not the app. Observations in research.md R8 (local scratch `f015-probes`; no `OBSERVATION` lines in the raw outputs). The packaged cost is B8, measured by T066; the plan does not set B8 from these numbers.
- [x] T015 [P] Run research.md R9 (message argv: 8 KiB, LF, leading `-`; the `stepUnits` bound). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2: the argv cases and the Windows `stepUnits` value (32,650 units). Observations in research.md R9 (local scratch `f015-probes`). The WSL `stepUnits` value needs a WSL launch record; T068 adds that case.
- [x] T016 [P] Run research.md R10 (apply with an ignored file, a folder, a link, and a file at a leading folder in the way of parent 3). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R10 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T017 [P] Run research.md R11 (composed Create branch against `git stash branch` on two copies). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R11 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T018 [P] Run research.md R16 (hook markers for push, apply, pop, drop, composed and plain Create branch). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R16 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T019 [P] Run research.md R17 (`stash push --quiet --no-keep-index` without `--` and pathspec). Local: Windows. Depends on T001. Ran 2026-12-04 on Git 2.56.0.windows.2; observations in research.md R17 (local scratch `f015-probes`; the raw outputs hold no `OBSERVATION` lines, `results.md` holds the versions).
- [x] T020 Run research.md R13 in `Ubuntu-26.04`: every "Facts already recorded" item, the absent and present `refs/stash` reads, `stash apply --quiet`, then R1 to R11 and R16. Local: WSL. Depends on T007 to T019. Ran 2026-12-04 in `Ubuntu-26.04` with Git 2.55.0. Observations in research.md R13 and in each R item (local scratch `f015-probes` `out/wsl`). Not run in WSL: the R8 cost (no budget needs it) and the R9 `stepUnits` value (T068).
- [x] T021 Record the T007 to T020 observations in `specs/015-stash-management/research.md` with versions, and set each R status. Check plan.md D3 (position, drop argument), D4 step 6 (R1, R4b), D6 steps 3 and 5 (R3, R10), and D9 (R8) against the facts. Change plan.md and data-model.md where a fact differs. Do not set B8 from R8: R8 timed Git from Git Bash, not the app (T066 measures B8). Run `/speckit-analyze`. Depends on T020. Done 2026-12-04: research.md statuses, plan.md D2 to D11, data-model.md, contracts/operations.md, and spec.md corrected; the board conflicts are in the T005 note. Probe run 2 (2026-12-04) added R4c, R4d, R7b, and R8b (local scratch `f015-probes`, `results-2.md`).

---

## Phase 3: WP1 — contracts

**Agent**: implementer. Blocked by T005 (done 2026-12-04: U-1, U-4, U-5, U-7, and O-10 decide the reasons `local-changes`, `not-stash-like`, and `missing-object`) and T021.

- [x] T022 Write failing contract tests in `tests/contracts/stash-contract.test.ts` and the vectors `tests/vectors/valid/stash-*.json` and `tests/vectors/invalid/stash-*.json`: the 5 payloads of data-model §5 ("`staged` needs `includeUntracked` and `keepIndex` false"; message "strict UTF-8, at most 8 KiB (`MERGE_MESSAGE_BYTES`)" or null (FR-013); `name` by the 004 branch rules; `stash` an object ID); the `readStashes` result of data-model §1 and §2; the phases `stash-push`, `stash-apply`, `stash-drop` without counters; the reasons of data-model §7; the state `kept`; the 5 names in `WORKBENCH_ACTIONS` and `WORKBENCH_STARTED_ACTIONS`; `stash` in `TRUST_ACTIONS`. Depends on T005, T021.
  - Done (2026-12-04): `tests/contracts/stash-contract.test.ts` (30 tests) and 28 `stash-*` vectors; the test file is in `tests/groups.json`. Red run: 50 assertion failures on the absent names and schemas.
- [x] T023 Implement the T022 contracts in `src/contracts/envelope.ts`, `src/contracts/operations.ts`, `src/contracts/errors.ts`, and `src/contracts/channel.ts` (plan.md D1). Make T022 green. Control mutation: drop the staged refine; the staged-with-untracked vector turns red. Depends on T022.
  - Done (2026-12-04): `tests/contracts` green (7,361 pass, 0 fail). Control: without the staged refine, the staged-with-untracked vector, the staged-with-keep-index vector, and the FR-012 test turned red. Also changed: `export-schemas.ts`, `src/frontend/trust/ask.ts` (5 keys), and the pinned lists of `workbench-contract.test.ts` and `inspection-contract.test.ts`. Gap 1: the operation name `readStashes` is not added. `bridge.test.ts` ties `OPERATION_NAMES` to `src-tauri/build.rs` and to the bridge keys. So the name must land with T026 and T032. Gap 2: data-model §6 gives no field types for the plans, and §8 gives no field form for the removal remedy. So no plan schema and no remedy field exist yet.
- [x] T024 Regenerate `src/contracts/schemas` with `bun run export:schemas`, then run `bun run export:schemas --check` and `bun run typecheck`. Depends on T023.
  - Done (2026-12-04): 61 schema files written, `--check` reports them current, and the typecheck is green.
- [x] T075 Write failing contract tests for contract gap 2 of T023 in `tests/contracts/stash-contract.test.ts`, with vectors `tests/vectors/valid/stash-*.json` and `tests/vectors/invalid/stash-*.json`. Cover: the 5 review plans of data-model §6 in `ReviewWorkbenchResult` (pattern `reviewed(...)`, `src/contracts/envelope.ts`), each a strict object, with `localChanges: 1` invalid (O-14); the `nothing-to-stash` refusal with the push plan (O-20; pattern `worktree-remove`, `envelope.ts:1915-1916`); the `removed` items {oid, command: string or null} of data-model §8 on Drop, Pop, and Create branch (O-15, O-17); the Pop and Create branch refine `(stash.state === "dropped") === removed.some(x => x.oid === stash.oid)` (pattern `IgnoreSaveRun`, `envelope.ts:2276-2279`); the push `remaining` with `submodules` only (O-19); the `readStashes` limit result `{reason: "HISTORY_PARENTS_PER_COMMIT"}` (data-model §2). Vectors for Pop and Create branch each: {R, `kept-stash-changed`} with `removed` [{A, null}] valid; `dropped` with `removed` [{R, command}] valid; `dropped` with `removed` [] invalid; no `removed` invalid. Update the push case at `stash-contract.test.ts:281-288`, the Pop case at `:302-306`, the drop case at `:317-323`, and the Create branch case from `:325`. Update `tests/vectors/valid/stash-run-result-push.json`, `stash-run-result-pop-dropped.json`, `stash-run-result-drop.json`, and `stash-run-result-branch.json`. Record the red run. Depends on T024.
  - Done (2026-12-04): 12 new tests in `stash-contract.test.ts` (42 in all), 9 new valid and 5 new invalid `stash-*` vectors, and 5 changed vectors. Red run: 36 failures; the first is the readStashes limit result.
- [x] T076 Implement the T075 schemas in `src/contracts/envelope.ts`: the 5 plans, the push plan in the refusal `plan` union, the `removed` items and the refine, `remaining: {submodules}`, and the `readStashes` limit variant (pattern `WorktreeListLimited`, `envelope.ts:2067`). Make T075 green. Run `bun run export:schemas`, `bun run export:schemas --check`, `bun run typecheck`, and `bun run test:contracts`. Control mutation: drop one required plan field (for example `ignoredReplaced` of the push plan); its valid vector turns red. Depends on T075.
  - Done (2026-12-04): `tests/contracts` green (7,392 pass, 0 fail). Schemas current, typecheck green. Control: without `ignoredReplaced`, the push and `nothing-to-stash` vectors and 3 tests turned red.
- [x] T079 Write failing contract tests for the T032 gaps in `tests/contracts/stash-contract.test.ts` (data-model §2, plan.md D3 byte bound). Cover: `STASH_LISTING_BYTES` is 8 MiB and equals `HISTORY_PAGE_BYTES`. The `readStashes` limit result takes the reasons `HISTORY_PARENTS_PER_COMMIT`, `STASH_LISTING_BYTES`, and `UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION`. `REF_LISTING_BYTES` stays invalid. Update the reason case at `stash-contract.test.ts:238-244`. Add the valid vectors `stash-read-stashes-result-limited-bytes.json` and `stash-read-stashes-result-limited-diagnostic.json`. Add the invalid vector `stash-read-stashes-result-limited-other-listing.json` (`{"reason":"REF_LISTING_BYTES"}`, repair `{"reason":"STASH_LISTING_BYTES"}`). Record the red run. Depends on T076.
  - Done (2026-12-05): Red run: 1,254 pass, 5 fail (the 5 expected cases).
- [x] T080 Implement T079. Add `STASH_LISTING_BYTES = HISTORY_PAGE_BYTES` in a feature 015 section at the end of `src/contracts/limits.ts`. Add the two reasons to `StashListLimited` in `src/contracts/envelope.ts` (pattern `WorktreeListLimited`, `:2086`). The name also joins `LIMIT_NAMES` (`envelope.ts:895`), so `bun run export:schemas` rewrites other result schemas too. Run `bun run export:schemas`, `bun run export:schemas --check`, `bun run typecheck`, and `bun run test:contracts`. Local: Rust: run `cargo test`, because `build.rs` generates the shell types from the schemas. Control mutation: drop `STASH_LISTING_BYTES` from the `StashListLimited` enum; the valid bytes vector turns red. Depends on T079.
  - Done (2026-12-05): `bun run export:schemas --check` current, typecheck green, `test:contracts` green (7,409 pass, 0 fail); `cargo test` 695 pass, 1 fail: the golden vector test on `stash-mutation-started-pop.json` only, until T026. Control: `STASH_LISTING_BYTES` out of the `StashListLimited` enum turned the valid bytes vector, the reason test, and the repair case red.

---

## Phase 4: WP2 — Rust shell

**Agent**: implementer. Local: Rust.

- [x] T078 Add the operation name `readStashes` in one change (contract gap 1 of T023, plan.md D13). The name has no visible text, so this task does not wait for T006. Write the failing tests first: a test in `src-tauri/src/ipc.rs` that the allow-list holds `readStashes` (moved from T025); `readStashes` in the `SAMPLE_CALLS` keys in `tests/contracts/bridge.test.ts`; and `readStashes` in the test tables in `tests/contracts/envelope.test.ts` (pattern `readRefs` at `:39`, `:153`, `:185`). Add it to `OPERATION_NAMES` (`src/contracts/operations.ts`), so the `ipc.rs` test `each_contract_operation_has_its_handler_and_its_grant` turns red. Record the red run. Then put the name at the same position in the `ipc.rs` allow-list. Add the request schema `op("readStashes", snapshot, empty())` to both envelope unions in `src/contracts/envelope.ts`. Add `read_stashes` to `src-tauri/build.rs`, the command beside `readRefs` in `ipc.rs`, its registration in `src-tauri/src/lib.rs`, the grant in `src-tauri/capabilities/main.json`, and its permission file. Add the `src/frontend/bridge.ts` method and `readStashes: undefined` in the `src/git-service/session.ts` handler map. Add `read-stashes-result` to the `NOT_READ` list in `src-tauri/src/schema.rs` (pattern `read-submodule-work-result`). The shell does not read that result, and the golden vector test panics on a schema that it does not know. Add the phases `stash-push`, `stash-apply`, and `stash-drop` to the no-counter arm of `progress()` in `src-tauri/src/schema.rs` (contract Δ2). Without them, the shell accepts the invalid vector `stash-progress-apply-counter.json`. The golden vector test then stays red only on `stash-mutation-started-pop.json` until T026. Reason: `tests/contracts/bridge.test.ts:28-29` and `:203-205` tie `build.rs` to `OPERATION_NAMES`, and `:34-49` and `:216` need one sample call per operation. `ipc.rs:1546-1580` ties the order, the handler, the grant, and the permission file. Both tests stay green after this task, and the T022 vectors for `read-stashes-result` stay green. Run `bun run export:schemas`, `bun run export:schemas --check`, `bun run typecheck`, `bun run test:contracts`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. The `ipc.rs` tests pass. The `schema.rs` test `the_golden_vectors_give_their_expected_results_in_the_shell` stays red until T026: the valid vector `stash-mutation-started-pop.json` needs the `close.rs` stash mutations. Record each red cargo test with its cause. Control mutation: remove `readStashes` from the allow-list; its test turns red. Depends on T024.
  - Done (2026-12-05): `bun run export:schemas --check`, typecheck, `test:contracts` green (7,404 pass, 0 fail); `cargo test` 695 pass, 1 fail: the golden vector test on `stash-mutation-started-pop.json` only, until T026. Control: `readStashes` out of the allow-list turned two `ipc.rs` tests red.
- [x] T025 Write failing tests in `src-tauri/src/schema.rs` (the phase list at `:2296-2320` and the started-action list at `:2357-2375` hold the stash names), `src-tauri/src/close.rs` (the 5 stash actions in the workbench name list at `:662-700`), and `src-tauri/src/dialogs.rs` (the `stash` sentence beside the test at `:1702`). WP1 changed the phase list, the started actions, and the trust actions that the shell reads through the generated schemas. So existing cargo tests in `src-tauri` can be red until T026. Depends on T024, T006 (the trust sentence wording and the 5 close prompt names, plan.md "Texts", last subsection).
  - Done (2026-12-05): Red run: `cargo test` 692 pass, 4 fail: the `close.rs` name test (no stash mutation), the `dialogs.rs` trust test (no `stash` sentence), the `schema.rs` rules test on `stash-push` (no started stash action), and the golden vector test on `stash-mutation-started-pop.json`. The phase list was green already, because T078 added the phases.
- [x] T026 Update the `schema.rs` lists, add the 5 stash mutations with their names to `close.rs` (plan.md D13), and add the `stash` sentence to `action_sentence` in `dialogs.rs`. The texts come from plan.md "Texts" after the user approves them. Make T025 and the `schema.rs` golden vector test green. Run `bun run export:schemas`, `bun run export:schemas --check`, `bun run typecheck`, `bun run test:contracts`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: remove the `stash` arm from `action_sentence`; the T025 `dialogs.rs` case turns red. Depends on T025, T078.
  - Done (2026-12-05): `bun run export:schemas --check` current, typecheck green, `test:contracts` green (7,409 pass, 0 fail); `cargo test` 696 pass, 0 fail. The golden vector count goes from 286 to 289 (281 to 284 off Windows): the 3 stash `mutation-request` and `progress` vectors. Control: without the `stash` arm, the `dialogs.rs` trust test turned red.

---

## Phase 5: WP3 — stash list read and stash views

**Agent**: implementer.

### Tests (write first)

- [x] T027 [P] [US2] Write failing parser tests in `tests/git/stash-parsers.test.ts` for `parseStashList` (8 NUL fields per record; a wrong count, a bad OID, a bad time, or a `%gD` other than `refs/stash@{<n>}` gives `MALFORMED_GIT_OUTPUT`; invalid UTF-8 gives the replacement form and `invalidUtf8: true`), for the extended `statusCounts` (submodule, staged, and `?` records), and for `statusRecords`. Depends on T024.
  - Done (2026-12-04): `tests/git/stash-parsers.test.ts` (64 tests: `parseStashList`, `statusCounts`, `statusRecords`, and the 4 stash argv functions); the file is in `tests/groups.json`. Red run: 61 failures, first `parsers.parseStashList is not a function`.
- [x] T028 [P] [US2] Write failing oracle tests in `tests/git/stash-list.test.ts`: 0, 1, and 200 entries equal `git stash list` in order, selector, message, and ID (SC-005); 10,001 entries give 10,000 and `complete: false`; a linked worktree shows the same list; a non-stash-like entry; a duplicate entry (the fixture writes two W records into the reflog file, data-model §2); invalid UTF-8 in `%gs` (on Windows the fixture writes the reflog record bytes, because the argv turns byte FF into UTF-8, research.md R6b); a branch and a tag named `stash` (`selector` stays `stash@{n}`, R6e); a replace ref on W keeps the real parents (plan.md D3 `--no-replace-objects`); an absent `refs/stash` runs no reflog read; an entry with 65 parents gives `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT` (data-model §1). An injected `log -g` output of `STASH_LISTING_BYTES` + 1 bytes gives `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES`. An injected record with a `%gs` of `STASH_LISTING_BYTES` / 4 bytes 0x01 gives the same, because its encoded result is above the bound. Diagnostic output of `UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION` bytes on the `log -g` call gives `OUTPUT_LIMIT` with that reason. Each limit result fits `ReadStashesResult`. Add `readStashes: ReadStashesResult` to `RESULT_SCHEMAS` in `tests/git/service-harness.ts`. Add the 10,001-entry file to the `tests/groups.json` serial list (this task only; not `[P]` with other `groups.json` edits). Depends on T024 and T080.
  - Done (2026-12-05): `tests/git/stash-list.test.ts`. Red and green runs and the controls: see T032.
- [x] T029 [P] [US2] Write failing tests in `tests/git/stash-show.test.ts`: `readCommitChanges` and `readCommitFile` with the `working`, `staged`, and `untracked` views give `diff-tree H W`, `diff-tree H I`, and the empty-tree listing of U; a wrong part or an OID outside the last list gives `UNKNOWN_TARGET`; `readSubmoduleChange` works through a stash `changesId`. An entry with 1 parent and an entry with 0 parents give `UNKNOWN_TARGET` on each view (data-model §3). A duplicate W keeps the `staged` view. Push another entry first, then `stash store` W; `stash store` W while W is `stash@{0}` writes no record (data-model §2). A crafted W2 with parents H2, I, and U gives `UNKNOWN_TARGET` for `staged` I and the empty-tree listing for `untracked` U. Write W2 and the non-stash-like entries with `update-ref --create-reflog -m`. After a `readStashes` that fails (`inject.exit` 1 on the `log -g` call), `readCommitChanges` of the earlier W still succeeds (data-model §4). Depends on T024.
  - Done (2026-12-05): `tests/git/stash-show.test.ts`. The submodule fixture stages the gitlink (`git add lib`), because Git leaves an unstaged gitlink change out of W (spec FR-037). Red and green runs and the controls: see T032.
- [x] T030 [P] [US2] Write a failing test in `tests/git/history-revert-stash.test.ts`: a 012 History action (`history-cherry-pick-files`) with a stash listing `changesId` refuses with `UNKNOWN_TARGET` (plan.md O-7). Depends on T024.
  - Done (2026-12-05): `tests/git/history-revert-stash.test.ts`. Red and green runs: see T032.

### Implementation

- [x] T031 [US2] Add `stashListArgs`, `stashCreateArgs`, `stashApplyOidArgs`, and `onlyReachedArgs` to `src/git-service/workbench-commands.ts` and `parseStashList`, the `statusCounts` extension, and `statusRecords` to `src/git-service/workbench-parsers.ts` (plan.md D3, D4, D6, D9). Make T027 green. The 004 callers of `statusCounts` keep their fields. Control mutation: take the position from the record ordinal; the T027 `%gD` vector turns red. Depends on T027.
  - Done (2026-12-04): T027 green (64 pass), the 004 parser and argv suites green, `bun run test:fast` green, and the typecheck green. Control: the position from the record ordinal turned only the `%gD` vector red. `statusRecords` gives {kind, path, record} as byte strings; `staged` counts staged records that are no submodule record. Gap for T032: data-model §1 has no rule for more than 64 parents (`HISTORY_PARENTS_PER_COMMIT`); the parser keeps them.
- [x] T032 [US2] Create `src/git-service/stash.ts` with `readStashes`, the served list per repository, the three view IDs, and `stashes.commitTarget`. Replace the T078 key `readStashes: undefined` with the handler, and wire the second resolver into `src/git-service/session.ts`. T078 adds the operation name and the `src/frontend/bridge.ts` method, so this task changes neither; `tests/contracts/bridge.test.ts` and the T022 vectors for `read-stashes-result` stay green. Mark stash listings so the 012 actions refuse them. Map an entry with more than `HISTORY_PARENTS_PER_COMMIT` parents to `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT`, as the 002 history read does (`history-topology.ts:18`, `:217`); this is a known limit (data-model §1). Bound the `log -g` collector and the encoded result by `STASH_LISTING_BYTES`, with reason `STASH_LISTING_BYTES` (plan.md D3 byte bound). Replace the served list only on a succeeded result (data-model §4). `commitTarget` gives parts only for 2 or more parents. `staged` needs one parent 1; `untracked` takes none (data-model §3). The T028 case tests it. Make T028, T029, and T030 green. Control mutation: remove the OID check of `commitTarget`; the T029 outside-list case turns red. Depends on T078, T028, T029, T031, T030, T076, T080.
  - Done (2026-12-05): red run of T028 to T030: 0 pass, 22 fail (`SERVICE_UNAVAILABLE`, no handler). Green: 22 pass, 0 fail across `stash-list`, `stash-show`, and `history-revert-stash`. `bun run test:fast` green (154 files, 7,613 tests). The 012, 002, and 005 dependents green: 195 pass, `commit-changes` 19, `commit-changes-listing` 9, and `submodule-change` 54, 0 fail. Controls: no OID check in `commitTarget` turned 4 `stash-show` cases red; no encoded-result check turned the T028 0x01 case red.
  - Review fixes (2026-12-05, review M1): a stash listing reads with `--no-replace-objects` in `readCommitChanges`, `readCommitFile`, and Blame (plan O-8). The new T029 replace-ref case was red (0 pass, 1 fail), then green. Controls: no flag in `commitTarget` turned it red, and no flag on the Blame target turned its Blame check red. The 004 switch drop now uses `stashList` from `stash.ts`. New L2 to L5 cases in `stash-list` and `stash-show`. Stash suites 27 pass; 16 dependent suites with `switch.test.ts` 305 pass, 0 fail; `bun run test:fast` green (154 files, 7,613 tests); typecheck green.
- [x] T033 Change `stashDropArgs` in `src/git-service/workbench-commands.ts` to `refs/stash@{n}` with `--no-replace-objects` (plan.md D3, D8). T008 found a skipped record (research.md R2), so take the 004 switch drop position from `%gD` in `src/git-service/switch.ts:362`. Run `bun run test:git` for the 004 switch suites. Depends on T031, T021.
  - Done (2026-12-05): the switch drop reads `stashListArgs` and takes `%gD`. New `switch.test.ts` case with a skipped record above S; red run: 0 pass, 1 fail (`failed-with-effects`). Instead of the full `test:git`: `switch.test.ts`, `workbench-commands.test.ts`, `stash-parsers.test.ts`, and `workbench-contract.test.ts` green (277 pass, 0 fail); typecheck green. Control: the record ordinal in place of `%gD` turned the new case red.
- [x] T034 Check research.md R14: read `readBlame` `BlameCommitFile` and record whether it needs only the retained listing. If not, record that the stash details hide Blame (plan.md D5). Depends on T032.
  - Done (2026-12-05): code read. `readBlame` needs only the retained listing (`session.ts:973-978`), so the stash details keep Blame. Research.md R14 and plan.md O-2 record it.

---

## Phase 6: WP4 — History rows (FR-026, FR-027)

**Agent**: implementer-xhigh.

### Tests (write first)

- [x] T035 [P] [US2] Write failing unit tests in `tests/git/history-topology-stash.test.ts` for `line()` with the new `{stash: W, hidden}` argument: hidden rows add no row and do not count as streamed; the W line drops hidden parents before `same()`; a re-stream step stays equal; a hidden OID named by another row gives `HISTORY_CHANGED` `topology`. Depends on T031.
  - Done (2026-12-04): 5 tests; the file is in `tests/groups.json`. Red run: 5 failures, first the W row with its hidden parents. Green after T037 (5 pass).
- [x] T036 [P] [US2] Write failing tests in `tests/git/history-stash.test.ts` (SC-006): the W row keeps its label and I and U show no row; a branch at W, at I, and at a child of I; HEAD detached at W; scope `current` hides nothing; a search for "index on" ends without `order`; row parents and the 005 target of W keep the real parents; `checkFailedRead` keeps its result. Depends on T031.
  - Done (2026-12-04): 9 tests; the file is in `tests/groups.json`. The oracle takes the shown commits from a plain `rev-list` of the other starts. Red run: 5 failures, first the I and U rows in the only-main fixture. The branch-at-W, detached-HEAD, scope `current`, and failed-read cases pass before the change by design. Green after T038 (9 pass).

### Implementation

- [x] T037 [US2] Implement plan.md D9 steps 2 and 4 to 6 (then with a parents read, which T077 drops) in `src/git-service/history-view.ts` and `src/git-service/history-topology.ts`. Make T035 and the non-search T036 cases green. Control mutation 6: hide parent 2 without the reachability read; the branch-at-I case turns red. Depends on T035, T036.
  - Done (2026-12-04): T035 and the non-search T036 cases green (13 pass); the search case failed with `order`, as D9 step 7 predicts. Control 6 turned the branch-at-I case red (also branch at W, child of I, and HEAD at W). `readStep` in `history.ts` takes an optional stdin for step 2. A stash adds 2 or 3 Git processes per open in 2 serial stages, not 2 as D9 "Cost" says: step 1, then the two step-2 reads. Git spawn timing on shared clones (10 runs, not B8): median added 83 ms on M, 188 ms on H200K with a commit-graph, 87 ms without. The 002 `history-refs` stash case now expects no row for the index commit 6.
- [x] T038 [US2] Implement plan.md D9 step 7 in `src/git-service/history-search.ts`. Make the T036 search case green. Control mutation 7: filter hidden OIDs in the topology but not in search; the search case turns red. Run `bun run test:git` for the 002 History suites. Depends on T037.
  - Done (2026-12-04): T035 and T036 green (14 pass). Control 7 turned only the search case red with `HISTORY_CHANGED` `order`. The 002 History suites ran as explicit `tests/git/history-*.test.ts` paths, not `bun run test:git` (main-session scope): the first run failed the T012 typed-array rule on the new hidden-ID list. After the fix, with `ARBARETO_PERF_CACHE` on the persistent cache: 361 pass, 0 fail, 2 skips (the H1M cases, on request only). The `tests/contracts` History files: 264 pass.
- [x] T077 [US2] Meet B8 with plan.md D9 steps 2, 3, and 8: move the stash reads from `openHistory` into the first `loadHistory` or `searchHistory` of the view, and drop the parents read. Files: `src/git-service/workbench-commands.ts` (`onlyReachedArgs` gets `--ignore-missing`), `src/git-service/history-topology.ts` (filter set once before the first line; raw parents of W), `src/git-service/history-view.ts` (`W^k` stdin read; `open` keeps W and the other starts; `runLoad` runs the reads with the walk and holds the walk frames up to stop row + 2 lines; `runSearch` and loads without a finite stop run the reads first; step 8 results; `readRows` and `commitTarget` use the raw parents of W). Write the tests first in `tests/git/history-stash.test.ts`, `tests/git/history-topology-stash.test.ts`, and `tests/git/stash-parsers.test.ts`: `openHistory` runs no `rev-list`; the first row load runs 2 reads, and a second load runs none; a stash without `-u` and a one-parent W give the oracle rows without a failure; a row load gives the oracle rows with the reads held until the walk exits, and with the walk stdout paused until the reads end; a walk above stop row + 2 lines ends at that bound; an injected exit 128 of a read runs `checkFailedRead`; a filter set after a parsed line is refused. Control mutations, each turns its case red: (12) no replay of the held frames; (13) parse before the filter; (14) no hold bound; (15) no `--ignore-missing`, the no-`-u` case; (16) show I and U after a failed read. Run the 002 History suites. Depends on T038.
  - Done (2026-12-04): Red run: 15 of 87 cases failed, first the `--ignore-missing` argv vector. The no-`-u` and one-parent case passes before the change by design. Green: the 3 files 87 pass. The `tests/git/history-*.test.ts` files and `stash-parsers.test.ts` 434 pass, 2 skips (the H1M cases), 0 fail. The `tests/contracts` History files 264 pass. Controls 12 to 16 each turned their case red. Spawn timing (Git from Bun, shared clones, 1 + 10 runs, request to first rows): the stash adds +16 ms on M, +10 ms on M without a commit-graph, +26 ms on H200K with a commit-graph, and about 0 ms without one. The T037 design added +85, +92, +190, and +62 ms in the same runs.
  - Review fixes (2026-12-04): Each reach read also excludes `^W^1` and the other candidate parent, so a crafted `refs/stash` whose parent 2 is an ancestor of parent 1 shows that parent. A failed read now maps after the topology check, a thrown read step is a failed read, and a load or row read of a hidden parent gives `none` without a walk. Red run: 3 new cases failed, first the crafted ref with `HISTORY_CHANGED`. Green: the `tests/git/history-*.test.ts` files and `stash-parsers.test.ts` 441 pass, 2 skips, 0 fail. The `tests/contracts` History files 264 pass. Controls 12, 15, 16, and the new 17 (no `^W^1`) each turned their case red.

---

## Phase 7: WP5 — stash actions

**Agent**: implementer-xhigh.

### Foundation

- [x] T039 Export `stashValue` and `stashOf` from `src/git-service/switch.ts` and `conflicted` from `src/git-service/commit-actions.ts`. Add the `stashCheckpoint?(step: "before-drop")` seam to `WorkbenchContext` and the 5 actions to `STALE_REASONS` in `src/git-service/workbench-review.ts` (plan.md D2, D8). Depends on T032, T033.
  - Done (2026-12-05): typecheck green. The seam is in `WorkbenchContext`, in `WorkbenchOptions`, and in the `createWorkbench` sources, as `revertCheckpoint`. `session.ts` does not pass it yet; the seam race tests of T041 to T043 need that line.

### Tests (write first)

- [x] T040 [P] [US1] Write failing tests in `tests/git/stash-push.test.ts` (SC-001): each option set of US1.1 to US1.6 equals `git stash push` on a copy; a gitlink-only tree refuses with `nothing-to-stash` and carries the push plan with `submodules: true` and `ignoredReplaced: 0` (O-20); an ignored file in the place of a tracked file gives the plan `ignoredReplaced: 1`, the push replaces it as `git stash push` does, and an ignored file added after the review gives `STALE_REVIEW` `stash-changed` (O-16); with Stash staged changes only and an ignored file in the way, record whether Git replaces it (plan.md O-21); a gitlink change plus one tracked file change creates an entry with exit 0 (fixture of plan.md D15 control mutation 8); a failed `--staged` push with an entry (non-zero exit; research.md R1) gives failed-with-effects and `workingUnchanged`; an untracked folder in place of a tracked file and a nested repository in an ignored folder refuse with `UNTRACKED_IN_WAY`; an untracked nested repository in place of a tracked file refuses for each option, `-u` included (research.md R4b); with `submodule.recurse=true` and Keep staged changes, the submodule checkout stays (plan.md D11, research.md R4c; plan.md D15 control mutation 11); a message with LF and with a leading `-`; `unborn`, `nothing-staged`, `message-size`, and `CONFLICTED` refusals. Depends on T039, T076.
  - Done (2026-12-05): `tests/git/stash-push.test.ts` (12 tests); the file is in `tests/groups.json`. Red run: 0 pass, 12 fail (`SERVICE_UNAVAILABLE`, no handler); each Git oracle check passed first. O-21 record (Git 2.56.0.windows.2): with Stash staged changes only, `apply -R` refuses the path of the ignored file. Git exits non-zero after it stores an entry and keeps the ignored file (plan.md O-21). On Windows the `MergeMessage` bound refuses before `message-size` (research.md R9). So the case shows that `MERGE_MESSAGE_BYTES` of `"` passes the review and one more byte gives `INVALID_REQUEST`; T068 holds the WSL `message-size` case.
- [ ] T041 [P] [US3] Write failing tests in `tests/git/stash-apply.test.ts` (SC-002): clean apply and pop equal Git; a conflict keeps the entry as `kept-conflicts`; parent-3 untracked in the way refuses with nothing changed; the `--index` failure gives no-effects with `retryWithoutIndex`; a local change on a touched file (Git refuses, no change) and on another file (applies); unmerged index refuses with `CONFLICTED`; a missing parent-3 blob in a `blob:none` partial clone refuses with `UNKNOWN_TARGET` `missing-object` and changes nothing (research.md R3); a replace ref on W does not make the entry non-stash-like; with `submodule.recurse=true` and a gitlink change in the entry, the submodule checkout stays, with and without `--index` (plan.md D11; research.md R4c ran without `--index` only); `not-stash-like` and `stash-duplicate` refusals; an entry pushed or dropped after the review (US3.5, US3.6); `localChanges` (O-14): a tracked edit gives true, an untracked file alone false, a clean tree false, a gitlink-only change true, and a tracked edit after the review gives `STALE_REVIEW` `stash-changed`; a `before-drop` seam race with the reviewed entry at position 1 or later (list [A, R]; another writer pushes N; the drop removes A): Pop gives `kept-stash-changed` with `removed` [A] and its remedy (O-15, O-18). Depends on T039, T076.
- [x] T042 [P] [US4] Write failing tests in `tests/git/stash-drop.test.ts` and `tests/git/stash-races.test.ts` (SC-003): plain drop; another entry pushed after the review removes only the reviewed entry; the reviewed entry dropped after the review refuses with `STALE_REVIEW` `stash-changed` and keeps the list; the `before-drop` seam race (another entry pushed) gives failed-with-effects with the exact removed OIDs and the `git stash store <oid>` remedy; the last entry removes `refs/stash`; a one-parent entry refuses with `not-stash-like` and keeps the list (U-7 (a), research.md R7). Depends on T039, T076.
  - Done (2026-12-05): `tests/git/stash-drop.test.ts` (5 tests) and `tests/git/stash-races.test.ts` (3 tests) use the new `tests/git/stash-harness.ts`. Both files are in `tests/groups.json`. `session.ts` and `tests/git/service-harness.ts` pass the `stashCheckpoint` seam. Two added cases are the fixtures of control mutations 2 (a duplicate entry gives `stash-duplicate`) and 10 (research.md R2, a missing W object). Red run: 0 pass, 8 fail (`SERVICE_UNAVAILABLE`, no handler); each Git oracle check passed first.
- [ ] T043 [P] [US5] Write failing tests in `tests/git/stash-branch.test.ts`: a clean tree equals `git stash branch <name> <oid>` (HEAD, branch, index, working bytes, list); `name-exists`; `local-changes`; a conflict keeps the entry; the checkout in-the-way refusal; with `submodule.recurse=true` and a gitlink at H that differs from HEAD, the composed form keeps the submodule checkout, and `git stash branch` moves it (research.md R4d); the `local-changes` refusal follows the tracked-record rule of `localChanges` (O-14): an untracked file alone does not refuse, a gitlink-only change refuses; a `before-drop` seam race with the reviewed entry at position 1 or later gives `kept-stash-changed` with the removed entry in `removed` (O-15, O-18). Depends on T039, T076.
- [ ] T044 [P] Write failing tests in `tests/git/stash-refusals.test.ts` (SC-004) and `tests/git/stash-cancel.test.ts` (plan.md D12): every refusal leaves the index digest, the working bytes, and the list unchanged; Cancel before each step starts no process; Cancel between the Pop apply and its drop keeps the entry and reports the applied changes; no `index.lock` stays. Depends on T039, T076.
- [ ] T045 [P] Write failing tests in `tests/git/stash-hooks.test.ts` (SC-007): `reference-transaction`, `post-index-change`, and `post-checkout` hooks write no marker before the trust approval and write the research.md R16 markers after it, for each action. A drop that leaves entries writes no marker (R16). Depends on T039, T076, T018.

### Implementation

- [ ] T046 [US1] Implement `stash-push` in `src/git-service/stash.ts` (plan.md D4, D11). Make T040 green. With Stash staged changes only, `ignoredReplaced` follows the T040 result for plan.md O-21; O-21 stays open until T040 records it. Control mutations 5 (skip `inTheWayCheck` for push), 8 (decide "Nothing to stash" from exit 0 alone; the T040 fixture of a gitlink change plus one tracked file change turns red), and 11 (remove `-c submodule.recurse=false`), one per verification run. Depends on T040.
  - Open (2026-12-05): the handler is in `stash.ts`; T040 runs 9 pass, 3 fail. Gap 1: `resetCandidatesArgs` lists a changed gitlink (`M sub`), and `inTheWayCheck` counts its folder, so the gitlink-plus-file and `submodule.recurse=true` cases refuse with `UNTRACKED_IN_WAY` `sub`. Gap 2: the R4b record `1 .T SC..` has a `<sub>` field that starts with `S`, so `statusCounts` counts it as a submodule record. The R4b-alone case then gives `nothing-to-stash`, not `UNTRACKED_IN_WAY`. Controls: 5 turned the untracked-folder case red. 8 (the outcome reads no `refs/stash` fact) turned the failed `--staged` case red; the gitlink case was red already (gap 1). 11 is not run: its fixture stops at the review (gap 1).
- [x] T047 [US4] Implement the plan.md D8 removal and `stash-drop` in `src/git-service/stash.ts`. Make T042 green. Control mutations 1 (drop at the reviewed position) and 2 (remove the exactly-once check), and 10 (T008 found that `%gD` and the ordinal differ; research.md R2). Depends on T042.
  - Done (2026-12-05): `stash-drop` and the D8 removal (`dropStep`, `removal`) are in `stash.ts`; Pop and Create branch can call them. Green: T042 8 pass, 0 fail. Controls: 1 turned the pushed-after-review case red (Git dropped the new entry). 2 turned the duplicate case red. 10 turned the R2 case red (Git refused the record without W). With exit 0 and a removal other than [OID], the run gives failed-with-effects (D8 step 4). No test reaches the D8 step 1 stale branch, because the `before-drop` seam comes after that read.
- [ ] T048 [US3] Implement `stash-apply` and `stash-pop` in `src/git-service/stash.ts` (plan.md D6). Make T041 green. Control mutations 3 (let Pop drop after an apply with unmerged entries) and 4 (skip the parent-3 path check), one per run. Depends on T041, T047.
- [ ] T049 [US5] Implement `stash-branch` in `src/git-service/stash.ts` (plan.md D7). Make T043 green. Control mutation: run the apply without `--index`; the staged oracle case turns red. Depends on T043, T048.
- [ ] T050 Make T044 and T045 green across all actions. Run `bun run test:git` in full, with the 004 switch, 005, 008, 010, and 012 suites. Depends on T044, T045, T046, T048, T049, T047.

---

## Phase 8: WP6 — frontend

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. T006 (approved texts) is done (2026-12-05). U-2 and U-3 are decided (2026-12-04): the details dock and three stacked lists.

### Tests (write first)

- [ ] T051 [P] Write failing DOM tests in `tests/contracts/stash-ui.test.tsx`: group heading with count, one Tab stop, ArrowUp, ArrowDown, Home, End, Shift+F10 and ContextMenu, Delete opens the drop dialog; menu items that cannot run stay focusable with their reason (FR-006); panel check-box rules (FR-011, FR-012); the popover "Restore staged changes" checked by default (FR-015); the alert dialog focuses Cancel first and Enter does not drop (FR-021); the History `stash` row group shows only for position 0 (FR-005); the details show three lists (U-3 option A). Depends on T006, T032.
- [ ] T052 [P] Write failing DOM guards in `tests/contracts/commit-changes-parts.test.tsx` for the `CommitChanges` split (plan.md D5): History keeps its list, diff, 012 row menus, `HistoryConfirm`, and line actions; a stash part with no `revert` prop shows no 012 action. Depends on T006.

### Implementation

- [ ] T053 Split `src/frontend/history/CommitChanges.tsx` into the exported list part and diff part with the `Pick<HistoryView, "subscribe" | "readView">` adapter; `CommitChanges` composes them unchanged (plan.md D5). Make T052 green and keep the 005 and 012 DOM suites green. Depends on T052.
- [ ] T054 Create `src/frontend/stash/texts.ts` with the plan.md "Texts" section word for word. Depends on T006.
- [ ] T055 [US2] Create `src/frontend/stash/StashesGroup.tsx` (pattern `WorktreesGroup.tsx:17-53`, plain rows with a `shortcut:` comment) and mount it in the sidebar `after` slot of `src/frontend/app/Workbench.tsx:2216-2224`. Change the `src/frontend/refs/ReferencesSidebar.tsx:26` comment. Depends on T051, T054.
- [ ] T056 [US1] Create `src/frontend/stash/StashPanel.tsx` (`DockedPanel`, message field without spell check, three check boxes, open review, Ctrl+Enter) and the toolbar Stash button beside Refresh (`Workbench.tsx:2492`). Depends on T051, T054.
- [ ] T057 [US3] Create `src/frontend/stash/StashActions.tsx`: the row menu, the Apply and Pop popover with the FR-019 remedy, the Create branch popover with the 004 name rules, the Drop `AlertConfirm`, and the outcomes through `trackOperation`. Add the stash group to `useCommitActions` in `src/frontend/history/CommitActions.tsx`. Depends on T055.
- [ ] T058 [US2] Create `src/frontend/stash/StashDetails.tsx` (entry facts, three `createInspection` instances, three lists with one shared diff) and mount it in the details dock (`Workbench.tsx:2148-2179`). Depends on T053, T055.
- [ ] T059 Add the `readStashes` trigger to `src/frontend/state/requests.ts` (plan.md D3), and add a test for plan.md O-5 (no "References changed" notice after an in-app stash action). Make T051 green. Run `bun run test:contracts`. Control mutation: let Enter activate "Drop stash" in the DOM dialog; the T051 focus case turns red. T023 already maps the 5 actions to `stash` in `WORKBENCH_TRUST` (`src/frontend/trust/ask.ts:78-82`). Depends on T056, T057, T058.

---

## Phase 9: WP7 — packaged tests through an app-folder copy

**Agent**: implementer writes (T061 to T064); scout runs (T060, T065 to T067). Local: Windows, package.

- [ ] T060 Run research.md R15 on the app copy: 200 and 10,000 entries in plain rows; record paint time and input stall. If B7 misses, record it for a virtualization task (plan.md D10). Depends on T059.
- [ ] T061 [P] Write `tests/windows/stash-packaged.test.ts` through CDP and UIA on the app copy: User Stories 1 to 5 by keyboard only (SC-008), accessible names, visible focus, contrast 4.5:1 in both themes and a contrast theme, forced colors, both densities, 150% and 225% text (FR-034). Control mutation 9: let Enter activate "Drop stash"; the dialog case turns red. Depends on T059, T026.
- [ ] T062 [P] Write the packaged CDP IME record for the non-editable focus (constitution 4.1.0 VI) in `tests/windows/stash-packaged.test.ts`: on a Stashes row, `Input.imeSetComposition` starts no composition; Del, ArrowUp/Down, Home/End, Shift+F10, and ContextMenu arrive with `isComposing` false; the record cites the engine source that disables the IME for a non-editable focus. Record the WebView2 major version. Depends on T061.
- [ ] T063 [P] Write the full packaged IME evidence for the editable targets in `tests/windows/stash-packaged.test.ts`: Ctrl+Enter and text entry in the stash message field, and the Create branch name field, during an IME composition. Depends on T061.
- [ ] T064 Write `tests/windows/stash-perf.test.ts` for B1 to B8 and SC-009e with the fixed values of plan.md "Budgets". B8 measures from the History open request to the first shown rows. Record input latency, UI stalls (renderer long tasks), cold and warm timings, CPU seconds, and process-tree private bytes per run (constitution VII). The budgets are fixed (U-6, 2026-12-04). Depends on T059, T021.
- [ ] T065 Run `bun run test:windows` for T061 to T063 on the app copy. Each run prints `ORIGIN` with the app SHA-256. Depends on T061, T062, T063.
- [ ] T066 Run T064 on the agreed hardware: 10 warm runs and 1 warm-up run per budget, plus one cold run each. Record the WSL times of B3 and B4 with no budget. A miss stays a failure unless the user approves a trade-off. Depends on T064.
- [ ] T067 Run research.md R12 on the app copy (an outside `git stash drop stash@{1}` on Windows; the WSL focus-return limit). Depends on T059.

---

## Phase 10: WP8 — WSL

**Agent**: implementer writes; the run is alone on the host. Local: WSL.

- [ ] T068 [US6] Write `tests/wsl/stash-wsl.test.ts`: the Git oracles of US1 to US5 in `Ubuntu-26.04` (SC-010), the WSL `message-size` bound (research.md R9: record the WSL `stepUnits` value), and Cancel during each action leaves no distro process. Add a History stash-rows case: the oracle rows of a stash entry in scope `all` (plan.md D9). Depends on T050, T020.
- [ ] T069 [US6] Run `bun run test:all` for `tests/wsl/stash-wsl.test.ts`, alone on the host. Control mutation: skip the parent-3 path check; the WSL apply case turns red. Depends on T068.

---

## Phase 11: WP9 — docs, analyze, and converge

**Agent**: implementer.

- [ ] T070 Add the stash actions to README "Features" (user-visible change only). Depends on T065, T069.
- [ ] T071 Add one CHANGELOG section for the release that ships 015 (user-visible change only). Depends on T070.
- [ ] T072 Record the T065, T066, and T069 evidence in `specs/015-stash-management/quickstart.md` and the requirement tick map below. Each record names the build, OS version, architecture, prerequisites, scenarios, and results (constitution VI); untested behavior stays marked unverified. Depends on T065, T066, T069.
- [ ] T073 Run `/speckit-analyze` for 015. Fix every CRITICAL and HIGH finding. Depends on T072.
- [ ] T074 Run `/speckit-converge` for 015. Depends on T073.

---

## Dependencies and parallel work

- WP0: T001 → T002, T003, T004 → T005 → T006.
- WPR: T007 to T019 run in parallel after T001 → T020 (WSL, alone) → T021.
- WP1 (T022 to T024, T075, T076, T079, T080) waits for T005 and T021. T075 → T076 → T079 → T080. Plan.md O-11 to O-20 are closed (2026-12-04). WP2: T078 waits for T024 only, because the `readStashes` name has no visible text. T025 and T026 wait for T024 and T006: the shell shows the trust sentence and the 5 close prompt names. T006 is done (2026-12-05): the user approved their wording (plan.md "Texts", last subsection). T026 also waits for T078, because both change `schema.rs` and need its golden vector test.
- WP3: T027, T028, T029, T030 in parallel → T031 → T032 (also after T078, which adds the operation name, and T076, which adds the limit variant) → T033, T034. T028 and T032 also wait for T080, which adds `STASH_LISTING_BYTES` and the two limit reasons.
- WP4 (T035 to T038) waits for T031. It owns the `history-*` files, so it can run beside T032 to T034 only with a second implementer in a disjoint worktree; the default is one implementer at a time.
- WP5: T039 and T076 → T040 to T045 in parallel → T047 → T048 → T049; T046 after T040; T050 last.
- WP6 waits for T006 (done 2026-12-05) and WP5. T051, T052 → T053, T054 → T055, T056 → T057 → T058 → T059.
- WP7 waits for WP2 and WP6. WP8 waits for WP5 and T020. WP9 waits for WP7 and WP8.
- User decisions made (2026-12-04, "do recommendations"): U-1 (T041, T048), U-2 (T058), U-3 option A (T052, T053, T058), U-4 option A (T040, T046), U-5 (T043, T049), U-6 (T064, T066), U-7 option (a) (T022, T041), O-10 option A (T022), and M1 to M10. T006 is done (2026-12-05, "stash texts OK"), so T025, T026, WP6, and WP7 no longer wait for it.

Parallel example (WPR): T007, T008, T009, T010, T011, T012, T013, T014, T015, T016, T017, T018, and T019 are separate scratch probes and can run at once on the Windows host.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T028, T032, T051, T055 |
| FR-003 | T051, T056, T061 |
| FR-004, FR-006 | T051, T057, T061 |
| FR-005 | T051, T057 |
| FR-007, FR-008 | T012, T013, T027, T028, T031, T032 |
| FR-009, FR-010 | T029, T034, T052, T053, T058 |
| FR-011, FR-012 | T022, T051, T056 |
| FR-013 | T007, T010, T040, T046 |
| FR-014 | T016, T041, T048 |
| FR-015 to FR-019 | T041, T048, T051, T057 |
| FR-020 to FR-022 | T008, T042, T047, T057, T061, T075, T076 |
| FR-023 to FR-025 | T017, T043, T049, T057 |
| FR-026, FR-027 | T014, T035 to T038, T068, T077 |
| FR-028, FR-030, FR-031 | T044, T050 |
| FR-029 | T018, T045, T059 |
| FR-032 | T009, T041, T048 |
| FR-033 | T020, T068, T069 |
| FR-034 | T006, T054 |
| FR-035 | T040, T041, T043 |
| FR-036 | T041, T048 |
| FR-037 | T010, T040, T046 |
| FR-038 | T040, T046, T056, T075, T076 |
| FR-039 | T028, T032, T075, T076 |
| FR-040 | T028, T032, T079, T080 |
| SC-001 to SC-004 | T040 to T050 |
| SC-005 | T028 |
| SC-006 | T036, T077 |
| SC-007 | T045 |
| SC-008 | T061, T062, T063, T065 |
| SC-009a to SC-009e | T064, T066 |
| SC-010 | T068, T069 |
| SC-011 | T050, T072 |

## Implementation strategy

- MVP: WP0, WPR, WP1 to WP3, WP5 push and drop (US1, US4), and WP6 group and panel give a usable create, list, and drop. Apply, Pop, and Create branch follow in the same branch before release.
- The release waits for WP7 and WP8 evidence and the WP9 docs.
