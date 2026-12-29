---

description: "Task list for the Diff View Options and Comparisons feature"
---

# Tasks: Diff View Options and Comparisons

**Input**: Design documents from `specs/016-diff-options/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-009) and plan.md D8 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases". Phase 1 is WP0, and Phases 2 to 9 are WP1 to WP8. Story tasks carry `[USn]` labels. US1 and US2 share the view-argument work, so they share Phase 3.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group.
- **[Story]**: The user story of spec.md (US1 to US6).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D8): Git's own command with the same options on the same fixture. The working-tree oracle (porcelain `git diff --raw`) runs only on a disposable copy, because it can write that copy's index.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-006).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed package. Packaged runs use an app-folder copy under `%LOCALAPPDATA%`, as 012 T041 recorded it.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — documents, notes, budgets, mockup, and probes

**Agent**: implementer (T001, T002); the main session presents the budgets and the product questions (T003); frontend-implementer with the `arbareto-ux` skill, no code (T004); scout (T006 to T009); a separate agent runs analyze (T005).

- [x] T001 Write `specs/016-diff-options/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file. Done 2026-12-10 (orchestrator dispatch; research.md R2 probes in local scratch).
- [x] T002 Append "Superseded in part by 016 (2026-12-10): <one-sentence change from spec.md Supersedes>" at the end of each rule that spec.md "Supersedes" names: `specs/001-desktop-qualification/spec.md` FR-011, `specs/004-workbench-ux/spec.md` FR-014, FR-043, FR-044, `specs/005-inspection-file-actions/spec.md` FR-005, `specs/008-discard-changes/spec.md` FR-013, `specs/010-commit-menu/spec.md` FR-011, `specs/012-revert-from-history/spec.md` FR-030, FR-032, FR-062. Find each rule by its ID; put the note after any earlier note. Change no test file. Depends on T001.
  - Open 2026-12-11: the notes in the earlier specs are not written. No queue test covers this task.
  - Status 2026-12-20: 016 shipped in 0.1.8, and the notes are still not written. The notes go into specs outside 016, so the 2026-12-20 record batch did not write them. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: each named rule has its note.
- [X] T003 Fix the budgets (constitution VII): present plan.md "Budgets" B1 to B7 to the user with the 002 CPU and memory rule. Present the product questions Q1 to Q6 of plan.md "Open items" with the recommended answers. Record the fixed budgets in plan.md "Budgets" and spec.md SC-007, the answers in spec.md Clarifications, and the dates in research.md R7. No measurement runs before this task. Depends on T001. Blocks T010 and T030.
  - (closed) Open 2026-12-11: needs a user decision.
  - Decided 2026-12-11: the user approved budgets B1 to B7 and Q1 to Q5 as stated (research.md R7). Q6 (gap G5) stays open, so T003 stays open. The B5 fixture name is not fixed yet.
  - Decided 2026-12-11 (late batch): Q6 is closed with option C2 (spec.md Clarifications). B5 is ≤ 2.5 s for 2,000 stat-dirty files with the C2-diff method, re-measured on a quiet PC; clean repositories keep the existing B5 budget (plan.md "Budgets", spec.md SC-007). Only the name of the clean B5 fixture stays open.
  - Decided 2026-12-11 (main session): the clean B5 fixture is `PERF_L` (fixture "L": 50,000 files, 100,000 commits, 256 refs) of `tests/windows/perf-fixtures.ts` (plan.md "Budgets", spec.md SC-007, research.md R7). Nothing in T003 stays open.
- [x] T004 Build the mockup through the `arbareto-ux` skill on the canvas of 012 to 015: boards M1 to M7 of plan.md "Mockup boards", with the D9 texts, in the light, dark, and forced-colors themes and both densities. Use only sample data that is marked as sample. Present it in the batched user review with the spec.md Clarifications defaults; name the defaults that differ from Git Extensions (research.md R1). Record the answers in spec.md Clarifications and plan.md D9. Depends on T001. Blocks WP4 and WP5.
  - Open 2026-12-11: needs the mockup and the user review. Closed 2026-12-11: see the Done note.
  - Decided 2026-12-11: the user approved the spec.md Clarifications defaults as stated. The mockup approval stays open.
  - Done 2026-12-11: the user approved boards M1 to M7 (local scratch mockup) as recommended, with every proposed text and the five answers. Texts in plan.md D9 (approved 2026-12-11); answers in spec.md Clarifications "User decision 2026-12-11 (late batch)".
- [x] T005 Run `/speckit-analyze` for 016 with `SPECIFY_FEATURE_DIRECTORY=specs/016-diff-options` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 016 documents. Depends on T001. Done 2026-12-10, inline with T001, with `.specify/feature.json` selecting 016: 1 CRITICAL and 6 HIGH fixed; the second pass found none (research.md R7). Rerun after T002 to T004 change the documents.
  - Rerun 2026-12-20: the post-release analyze (report in local scratch analyze-0118/016-diff-options.md) and the analyze of the 2026-12-20 record batch are the rerun.

### Probes (write first; no implementation)

- [x] T006 [P] Probe research.md P1, P3, and P8 on Git 2.56 (Windows) and Git 2.55 (`Ubuntu-26.04`): a whitespace-only rename and a whitespace-only mode change print their header with no hunk; the whitespace-only file prints no record under `--ignore-space-change` and `--ignore-all-space` for `diff-files`, `diff-index --cached`, `diff-tree`, and `diff --no-index`; `--unified=0` and `--unified=20000`; `git apply --cached --check` exit codes for a `-U0` patch and a `--ignore-space-change` patch. Print `OBSERVATION T006` lines and copy them into research.md R7. `Local: WSL` for the 2.55 part. Depends on T001.
  - Open 2026-12-11: the Git 2.56 observations are in research.md R7. The `Local: WSL` Git 2.55 part did not run. The queue does not run probes.
  - Status 2026-12-20: 016 shipped in 0.1.8 on the Git 2.56 observations. The Git 2.55 part blocks no shipped code. It runs with the WSL work (T033). Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-25: the same probe script ran on `Ubuntu-26.04` with Git 2.55.0 (d4e96c72, merge d8701ff8). research.md R7 holds the observations. No result differs from Git 2.56.
- [x] T007 [P] Probe research.md P2 and P5 on both Git versions: `--word-diff=porcelain` on all four read forms; a `~` row with joined lines; a CRLF file; an attribute `wordRegex` with and without the explicit `--word-diff-regex=[^[:space:]]+`. Print `OBSERVATION T007` lines and copy them into research.md R7. Depends on T001.
  - Open 2026-12-11: the Git 2.56 observations are in research.md R7. The Git 2.55 part did not run. The queue does not run probes.
  - Status 2026-12-20: 016 shipped in 0.1.8 on the Git 2.56 observations. The Git 2.55 part blocks no shipped code. It runs with the WSL work (T033). Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-25: the same probe script ran on `Ubuntu-26.04` with Git 2.55.0 (d4e96c72, merge d8701ff8). research.md R7 holds the observations. No result differs from Git 2.56.
- [x] T008 [P] Probe research.md P4 and P6 on Git 2.56: the private index copy with `update-index -q --refresh` and `diff-index -r -z --raw -M -l1000 --ignore-submodules=dirty <commit> --`; the `.git/index` SHA-256 before and after; a stat-only file and a really modified file against `HEAD`; a deleted file; an intent-to-add entry; a registered `post-index-change` hook (it runs on the copy refresh); unmerged entries (refresh exit code); `for-each-ref` with `refs/heads/x` when `refs/heads/x/y` exists. Print `OBSERVATION T008` lines and copy them into research.md R7. Depends on T001.
  - Open 2026-12-11: the observations are in research.md R7. The queue does not run probes.
  - Sub-task "C2 probes" (added 2026-12-11, scout, local scratch, Git 2.56 Windows and Git 2.55 `Ubuntu-26.04`): each case prints the index SHA-256, the index time, and the hook marker. F1 cases A and B (`hash-object --stdin-paths` ID, `diff-index --numstat -z`, porcelain on a copy); numstat for stat-only text, changed text, and stat-only binary; `diff-index -p` for stat-only and changed binary; a stat-only link; a FIFO in place of a file (distro, with a timeout); a path with LF (distro); split index (`index` and `sharedindex.*`); `index.lock` held; unmerged entries; a deleted candidate; an unreadable candidate (exit code); time of steps 1 and 2 for 2,000 stat-dirty files; the `core.fsmonitor` command run count per step.
  - Run 2026-12-11 (research.md R7, C2 probes): F1 cases A and B, binary, text, `core.bigFileThreshold`, links, split and sparse index, hook, `index.lock`, deleted and reverted candidates, and the 2,000-file time. Not run yet: the FIFO, the LF path, unmerged entries, the unreadable candidate, and the `core.fsmonitor` run count.
  - Status 2026-12-20: WP3 shipped in 0.1.8 (6f5871c3) with the T022 decisions of research.md R7 (batch split on a non-zero exit, `CONFLICTED`, LF path unquote). The C2 cases above still did not run. They block no shipped code. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: option C2 replaced the private index copy. Open: the FIFO, the LF path, unmerged entries, an unreadable file, and `core.fsmonitor`. Use the WSL run for the FIFO and the LF path.
  - Status 2026-12-25: the FIFO, the LF path, and the unreadable file are green through the service in `diff-options-wsl.test.ts` (T033). Open: the raw probes of unmerged entries and of the `core.fsmonitor` run count.
  - Done 2026-12-25: the raw probes of unmerged entries and of the `core.fsmonitor` run count ran on Git 2.56 and 2.55.0. Both give equal results (research.md R7, 36963584).
- [x] T009 Close plan.md note N-1 from the code: record in research.md R7 that the status read takes `trust.gate(…, "reads")` (`status.ts`), that class `reads` holds `filter.<driver>.clean`, `filter.<driver>.process`, and a command-valued `core.fsmonitor`, and that a boolean `core.fsmonitor` is no program (`trust.ts`). Gap G4 is retired; no WSL private-index probe runs. Depends on T008. Blocks T022. (Rewritten 2026-12-11 for option C2; the earlier text asked for a `Local: WSL` private-index probe.)
  - Open 2026-12-11: needs a `Local: WSL` probe. Gap G5 (contracts/operations.md) needs a user decision. Updated 2026-12-11: G5 is closed (C2), and no WSL probe is needed. research.md R7 holds the C2 plan code read; T009 confirms it from the code.
  - Status 2026-12-20: T022 shipped (6f5871c3). research.md R7 (2026-12-11, main-session decisions for T022, item 5) records the shipped gitlink rule: a mode 160000 record is never a step 2 candidate; a zero working ID gives `new: "head"`. The T009 confirmation of the N-1 code facts (`trust.gate(…, "reads")`, class `reads`) is not recorded in R7. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: research.md R7 holds the record. This task waits only for T008.
  - Done 2026-12-25: T008 is done. research.md R7 holds the code facts of N-1.

---

## Phase 2: WP1 — contracts

**Agent**: implementer. Depends on T003 and T005.

- [x] T010 Write failing contract tests `tests/contracts/diff-view-contract.test.ts` and `tests/contracts/compare-contract.test.ts` and the vectors `tests/vectors/valid/diff-view-*.json`, `tests/vectors/invalid/diff-view-*.json`, `tests/vectors/valid/compare-*.json`, `tests/vectors/invalid/compare-*.json` of contract Δ7: `DiffView` with `whitespace` in `"all" | "eol" | "change" | "ignore-all"` and `context` "integer 0 to 20,000"; `context` −1 and 20,001; an unknown field; `readComparison` and `readCommitFile` with and without `view`; `readCompareChanges` with each side pair; `head` on the right; `working-tree` on the left; `ref` `refs/tags/v1` and a ref with `..`; the result states `listed` and `same-commit`; the reason `view-options`. Add both files to `tests/groups.json` `parallel`. Depends on T003 and T005.
  - Open 2026-12-11: `diff-view-contract.test.ts` and the `diff-view-*` vectors passed in run r1 (1649 pass, 0 fail). Control c8 and c9 turned red. `compare-contract.test.ts` and the `compare-*` vectors do not exist (WP3 waited for G5; G5 closed 2026-12-11). Added 2026-12-11: the compare vectors include the `CONFLICTED` failure of `readCompareChanges` (contract Δ7).
  - Status 2026-12-20: the "do not exist" line above is stale. Commit 692fe264 (2026-12-11) built `tests/contracts/compare-contract.test.ts` and the `compare-*` vectors, and 0.1.8 ships them. Not ticked: no recorded green run with `ORIGIN` lines and a control mutation for the compare part. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: both contract files are green. Controls: `head` accepted as the right side turns "head on the right, working-tree on the left" of `compare-contract.test.ts` red. A context bound of 20,001 turns the out-of-range case of `diff-view-contract.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T011 Implement the contracts in `src/contracts/envelope.ts` (`DiffView`, `ReadComparison` near line 188, `ReadCommitFile` near line 496, `ReadCompareChanges`), `src/contracts/operations.ts`, `src/contracts/limits.ts` (`DIFF_CONTEXT_DEFAULT`, `DIFF_CONTEXT_MAX`), and `src/contracts/errors.ts` (reason `view-options`). Run `bun run export:schemas`. Depends on T010.
  - Open 2026-12-11: `ReadCompareChanges` and the `operations.ts` entry do not exist (WP3 waited for G5; G5 closed 2026-12-11). Added 2026-12-11: `ReadCompareChanges` carries the `CONFLICTED` failure with the unmerged count. The `DiffView` part passed in run r1.
  - Status 2026-12-20: the "do not exist" line above is stale. Commit 692fe264 built `ReadCompareChanges` and its `operations.ts` entry, and 0.1.8 ships them. Not ticked: no recorded green run for the compare part. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T010 cases are green, and both T010 controls are red. `bun run export:schemas --check` is green.
- [x] T012 Add the `read_compare_changes` wrapper to `src-tauri/src/ipc.rs` on the `readCommitChanges` pattern and the bridge function in `src/frontend/bridge.ts`. Extend the existing bridge and Rust operation tests for the new operation. `Local: Rust`. Depends on T011. Scope note 2026-12-11: the main session widened T012 to the 015 T078 precedent (commit b99604e4). T012 also adds `read_compare_changes` to `src-tauri/build.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/main.json`, and its permission file. It adds `readCompareChanges` to the `OPERATIONS` list in `ipc.rs` and `read-compare-changes-result` to the `NOT_READ` list in `src-tauri/src/schema.rs`.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
  - Status 2026-12-20: the "needs the Rust shell" line is stale. Commit 33c509d2 (2026-12-11) registered `read_compare_changes` and its bridge call. The post-release review found it in `src-tauri/src/ipc.rs` and `build.rs` (local scratch review-0118/016-019-020.md). The 0.1.8 package ships it. Not ticked: no recorded Rust test run names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: controls: no `read_compare_changes` in `build.rs` turns the command-list case of `bridge.test.ts` red. A bridge function that calls `readCommitChanges` turns the envelope case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). The Rust operation tests are green (22 pass, 0 fail). Each file came back by SHA-256.
- [x] T013 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, `bun run test:fast`, `bun run build`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: raise the `context` maximum to 20,001 in `envelope.ts`; `test:contracts` must turn red. Restore it and rerun green. `Local: Rust`. Depends on T012.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`), `test:fast`, and `bun run build`. The queue did not run them.
  - Status 2026-12-20: the shell part is built (33c509d2) and shipped in 0.1.8. Open: a recorded run of the listed commands and the control mutation (`context` maximum 20,001). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: each control of this task is red (Done notes of 2026-12-22). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). `cargo test --locked` is green on 463e877d (922 pass, 0 fail, 2026-12-24). Open: one run of `typecheck`, `export:schemas --check`, `test:fast`, `build`, and `cargo check`.
  - Status 2026-12-25: `test:contracts` on 7c265d4d: 11,558 pass, 0 fail. `typecheck`, `export:schemas --check`, and `build` are green there too. `cargo test --lib` gives 930 pass, 0 fail. Missing: `test:fast`, `cargo check`, and the full `cargo test` command.
  - Status 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. Open: `cargo check` and the full `cargo test` command. No Rust file changed after 7c265d4d.
  - Status 2026-12-25: `typecheck` and the schema check are green on 0795ae82, the release code.
  - Done 2026-12-25: `cargo check --locked` is green on 9f2c8ee7. `cargo test --locked` gives 930 pass, 0 fail, 16 ignored there. `src-tauri` is equal to 0795ae82. The other commands and the control are recorded above.

---

## Phase 3: WP2 — service view options and the block (US1, US2, US3)

**Agent**: implementer. Depends on T013, T006, and T007.

### Tests (write first)

- [x] T014 [US1] [US2] Write failing tests in the new `tests/git/diff-view.test.ts`: for each whitespace mode and each diff view (unstaged, staged, untracked, History commit, a stash entry through `readCommitFile`), the hunks equal Git's patch with the same option (SC-001); context counts 0, 1, 3, 10, and 20,000 equal Git's `--unified=<n>` (SC-002); entire file on files of 400 and 19,990 lines with one changed line gives the whole file, and on 20,000 lines with one modified line, 20,001, and 30,000 lines gives the 001 limit; the whitespace-only fixtures (modification, rename, mode change) give the state `whitespace-only` with the rename or mode statement kept (spec FR-012); the default view gives bytes equal to the read without `view`; a binary file and a submodule keep their 005 states with every view; the service log of each case holds no fixture file text (spec FR-006). Add the file to `tests/groups.json` `parallel`. Depends on T013.
  - Open 2026-12-11: `diff-view.test.ts` passed in run r2 (70 pass, 0 fail), and controls c1, c2, and c7 turned red. Gap: the file has no stash-entry case and no submodule case.
  - Done 2026-12-22: the two gaps are closed. New cases in `diff-view.test.ts`: a stash entry with each mode, a submodule row, and a staged submodule change. The log assertion now covers the mode, context, and entire-file cases. Controls: no whitespace option turns the mode, whitespace-only, and stash cases red. A context cut at 9,000 turns the entire-file case red. A lost object ID of the submodule turns the stash and submodule case red. The reason `state` in place of `submodule` turns the staged case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T015 [US1] Write failing tests in the new `tests/git/view-block.test.ts` (SC-004): send direct service requests for `applyHunk` with and without `lines`, the 008 revert of hunks and lines, and the 012 revert and cherry-pick of hunks and lines, each on a comparison read with a non-default view (one case per option). Assert `UNSUPPORTED_COMPARISON` with reason `view-options`, no accepted approval, no Git process (runner spy), the index digest, and every working-file byte. Add the file to `tests/groups.json` `parallel`. Depends on T014.
  - Open 2026-12-11: no test asserts "no accepted approval". `tests/git/view-block.test.ts:46-142` checks the code, the reason, 0 runner calls, and the bytes, but never the approval store.
  - Run 2026-12-11, tree e0359834: r2 70 pass, 0 fail; the other `view-block.test.ts` cases passed. Controls c4, c5, and c6 turned red.
  - Done 2026-12-22: the gap is closed. New case in `view-block.test.ts`: a read with a non-default view issues no hunk approval, and a refused action accepts none. Controls: approvals issued for each view turn it red. No view check in the three actions turns the `applyHunk`, 008, and 012 cases red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T016 [US3] Write failing tests in the new `tests/git/word-diff.test.ts` and the parser cases in `tests/contracts/word-diff-parser.test.ts`: segments equal Git's porcelain word diff with the explicit regex (SC-003) on changed words, joined lines, split lines, CRLF, and Unicode; the attribute `wordRegex` fixture (research.md P5) gives the default segments; word diff with a whitespace mode; a first byte other than ` `, `-`, `+`, `~` gives `MALFORMED_GIT_OUTPUT`; the row count stops at 20,000 with the limit. Add both files to `tests/groups.json` `parallel`. Depends on T015.
  - Evidence 2026-12-11: batch test queue (local scratch), tree e0359834. Run r1: exit 0, 1649 pass, 0 fail. Run r2: exit 0, 70 pass, 0 fail. All `word-diff.test.ts` and `word-diff-parser.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c3 (plan.md D8 control 4) turned red.

### Implementation

- [x] T017 [US1] [US2] Implement `diffViewArgs` in the new `src/git-service/diff-view.ts` (plan.md D1, fixed order) and pass the view through `stagedPatchArgs`, `unstagedPatchArgs`, `untrackedPatchArgs`, and `commitPatchArgs` in `src/git-service/commands.ts`, and through `comparison.ts` and `commit-changes.ts`. Add the `whitespace-only` state (plan.md D2). Record the view in the retained comparison and listing results. Depends on T014.
  - Open 2026-12-11: the T014 gap stays open: no test reads a stash entry or a submodule with a view.
  - Done 2026-12-22: the T014 cases are green, now with the stash and submodule cases, and the T014 controls are red. Control for word diff: no `--word-diff-regex` turns the `wordRegex` attribute case of `word-diff.test.ts` red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T018 [US1] Implement the service block (plan.md D5) in `src/git-service/hunk-publish.ts` `admit` (near line 1022), `src/git-service/revert.ts` (the comparison lookups near lines 564, 704, and 718), and `src/git-service/history-revert.ts` (the listing lookups near lines 507 to 522): refuse before approval acceptance. Depends on T015 and T017.
  - Open 2026-12-11: its test task T015 is open. No test covers the approval guard at `src/git-service/session.ts:846-847`; `tests/git/view-block.test.ts:46-142` has no approval assertion.
  - Run 2026-12-11, tree e0359834: r2 70 pass, 0 fail. Controls c4, c5, and c6 turned red.
  - Done 2026-12-22: the T015 cases are green, and the T015 controls are red. The approval guard of `session.ts` has a case now.
- [x] T019 [US3] Implement `src/git-service/word-diff-parser.ts` and the `words` content form (plan.md D3), with `WORD_DIFF_REGEX` in `commands.ts`. Depends on T016 and T017.
  - Evidence 2026-12-11: the T016 tests passed in runs r1 (1649 pass, 0 fail) and r2 (70 pass, 0 fail) of the batch test queue (local scratch), tree e0359834. ORIGIN lines name files in the worktree under test. Control c3 (plan.md D8 control 4) turned red.
- [x] T020 WP2 verification: `bun run typecheck`, `bun run test:fast`, `bun run test:git` (the three new files and the 001, 004, 005, 008, 012, and 015 suites). Control mutations 1, 2, 4, and 5 of plan.md D8, one at a time; each turns its named test red; restore and rerun green. Depends on T018 and T019.
  - Open 2026-12-11: the queue did not run `test:fast` or the full `test:git` suites. Controls c1, c4 to c6, c3, and c2 (plan.md D8 controls 1, 2, 4, and 5) turned red.
  - Status 2026-12-24: each control of this task is red (Done notes of 2026-12-22). Open: one run of `typecheck`, `test:fast`, and the full `test:git`.
  - Status 2026-12-24: the serial Git group is green on 1564ed8a (47 files, 867 pass, 0 fail, 22 skip). The parallel group is green on d8d823dd. One run of both groups on one commit is still missing.
  - Status 2026-12-25: `typecheck` is green on 7c265d4d. Missing: `test:fast` and the full `test:git`.
  - Status 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. Open: the full `test:git` on one commit. The full run with `ARBARETO_WSL_DISTRO` gives it.
  - Status 2026-12-25: The full run was split (orchestrator decision 2026-12-25). Contracts ran on 0795ae82, the parallel Git group on c5b4483b, and the serial Git group on 389af54b. `background-fetch.ts`, `session.ts`, and `trust.ts` changed after c5b4483b. Open: the parallel Git group on the release code.
  - Done 2026-12-26: the parallel Git group gave 4,388 pass, 0 fail, 8 skip on 9f2c8ee7 and again on 2f5b5842. The serial Git group is green on 389af54b, with the service code of 9f2c8ee7. So `test:git` is green on that code. The serial group on 2f5b5842 still runs, and this line does not count it. The other commands and the controls are recorded above.

---

## Phase 4: WP3 — comparisons in the service (US4, US5)

**Agent**: implementer. Depends on T013, T008, and T009.

- [x] T021 [US4] [US5] Write failing tests in the new `tests/git/compare-changes.test.ts` (SC-005): two-commit lists equal `diff-tree -r -z --raw -M -l1000 A B` with renames, binary files, a submodule, a merge, and a list above the 005 bound; swapped sides; the same commit gives `same-commit`; a local and a remote-tracking branch resolve to their tips; `refs/heads/x` with `refs/heads/x/y` present resolves to `x` only; a missing ref and a tag ref give `UNKNOWN_TARGET`; a missing commit gives the 005 FR-011 remedy; the working-tree list equals the FR-035 command on a disposable copy made before the read (compare status, score, modes, left ID, and paths), with these fixtures: staged, unstaged, deleted in the tree and in the index, renamed, type change, intent-to-add, assume-unchanged, skip-worktree, untracked (not listed), submodule dirty (not listed) and with a new commit (listed), stat-only text, stat-only binary, the `autocrlf` size-change file, F1 cases A and B (research.md P4), a stat-only link, a stat-only file above `core.bigFileThreshold` (dropped, as porcelain), and 2,000 stat-dirty files (two batches or more); after each listing and each file read, `.git/index` SHA-256 and modification time are equal, and the `post-index-change` marker file is absent; no refusal for a split index (`sharedindex.*` SHA-256 equal; its times change on each read), a sparse index, a registered `post-index-change` hook, and an approved command-valued `core.fsmonitor`; an unapproved clean filter or command `core.fsmonitor` gives `TRUST_REQUIRED`, no Git process of the read (runner spy), and no program marker; unmerged entries give `CONFLICTED` with the count and no Git process; a candidate deleted between step 1 and step 2 stays listed (text, empty file with the `0 0` record, and binary with the `deleted file mode` section), and every step exits 0; a file reverted after the listing gives `REPOSITORY_CHANGED` from `readCommitFile`; Cancel in step 2 starts no step 3; `readCommitFile` with each view on both listing kinds; the service log of each case holds no fixture file text (spec FR-006). Add the file to `tests/groups.json` `parallel`. Depends on T013.
  - Open 2026-12-11: `compare-changes.test.ts` does not exist. WP3 waits for gap G5. Updated 2026-12-11: G5 is closed (C2). The working-tree part is rewritten for C2-diff; the private-copy and the five index-mode refusal cases are removed.
  - Status 2026-12-20: the "does not exist" line above is stale. Commit 6f5871c3 (2026-12-11) built `tests/git/compare-changes.test.ts`, and 0.1.8 ships the read. Not ticked: no recorded per-case check of the list above and no recorded green run with `ORIGIN` lines. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `compare-changes.test.ts`. Two other cases skip on this host: a FIFO, and paths with LF. Controls, each red on its own case: `diff` in place of `diff-index`; no exact ref-name check; no step 2; the blob hash in place of the Git check (F1 cases A and B); a binary file dropped; no trust gate; no `CONFLICTED` answer. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T022 [US4] [US5] Implement `readCompareChanges` in the new `src/git-service/compare-changes.ts` with the forms of contract Δ3 and Δ4 in `src/git-service/commands.ts`, the listing dispatch in `commit-changes.ts`, and the operation entry in `src/git-service/operations.ts`. Reuse `numstatRecords`, `splitPatch`, `ownOf`, the batch pattern of `comparison.ts` (`stepUnits`), and `trust.gate`. `parseRawListing` and `recordEnd` accept the zero working ID. Assign file IDs after the step 2 and 3 drops. Depends on T021 and T009.
  - Open 2026-12-11: not built. WP3 waits for gap G5. Updated 2026-12-11: G5 is closed (C2). Open rule: a gitlink row with the zero working ID gives no checked-out commit, so the 005 submodule fact `new` needs a rule (research.md R7).
  - Note 2026-12-11: the gitlink rule waits for the T008 rest probe. That probe runs now.
  - Status 2026-12-20: the "not built" line above is stale. Commit 6f5871c3 (2026-12-11) built `src/git-service/compare-changes.ts`, merged in 70ab2f0e, and 0.1.8 ships it. The shipped gitlink rule is research.md R7 (2026-12-11, main-session decisions for T022, item 5). Not ticked: its test task T021 is open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T021 cases are green, and the T021 controls are red. The read takes `trust.gate` with the class `reads` (`commit-changes.ts`). The research.md R7 record of T009 stays open there. The status of 2026-12-20 names only T021 as the blocker.
- [x] T023 WP3 verification: `bun run typecheck`, `bun run test:fast`, `bun run test:git`. Control mutations 3, 6, and 8 to 12 of plan.md D8 (8 to 12 added 2026-12-11); each turns its named case red; restore and rerun green. Depends on T022.
  - Open 2026-12-11: WP3 is not built.
  - Status 2026-12-20: the line above is stale. WP3 is built (6f5871c3) and shipped in 0.1.8. Open: a recorded run of the commands and controls 3, 6, and 8 to 12. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: control 10 is red ("every FR-035 row" in `compare-changes.test.ts`), so all controls are red. `diff-view.test.ts` now tells `-b` from `-w` (262164e5). Open: one run of `typecheck`, `test:fast`, and the full `test:git`.
  - Status 2026-12-25: `typecheck` is green on 7c265d4d. Missing: `test:fast` and the full `test:git`.
  - Status 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. Open: the full `test:git` on one commit. The full run with `ARBARETO_WSL_DISTRO` gives it.
  - Status 2026-12-25: The full run was split (orchestrator decision 2026-12-25). Contracts ran on 0795ae82, the parallel Git group on c5b4483b, and the serial Git group on 389af54b. `background-fetch.ts`, `session.ts`, and `trust.ts` changed after c5b4483b. Open: the parallel Git group on the release code.
  - Done 2026-12-26: the parallel Git group gave 4,388 pass, 0 fail, 8 skip on 9f2c8ee7 and again on 2f5b5842. The serial Git group is green on 389af54b, with the service code of 9f2c8ee7. So `test:git` is green on that code. The serial group on 2f5b5842 still runs, and this line does not count it. The other commands and the controls are recorded above.

---

## Phase 5: WP4 — toolbar, preferences, word rows, and the renderer block (US1, US2, US3)

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T004, T020.

- [x] T024 [US1] [US2] [US3] Write failing DOM tests in `tests/contracts/diff-toolbar-dom.test.tsx`: toolbar order and names (plan.md D4, D9); Whitespace radio items; Fewer and More at 0 and 20,000 stay focusable with their limit texts; Show entire file sends `context: 20000` and restores the count; Default view; preferences round trip and out-of-range values give defaults; one Tab stop with roving focus; the VIEW_BLOCK reason and Default view on Commit view hunks and on the History hunk group; S, U, and R show the reason and open no modal; no line selection in a non-default view; word rows with the marks, the screen-reader text, and no line numbers; the newest-read rule (control mutation 7). Add the file to `tests/groups.json` `parallel`. Depends on T004 and T020.
  - Open 2026-12-11: WP4 is not built. It needs T004. Updated 2026-12-11: T004 is done; WP4 needs T020.
  - Added 2026-12-11 (approved mockup): TOOLBAR_NAME; DEFAULT_VIEW_ON when the view is already the default; VIEW_BLOCK_S and VIEW_BLOCK_U after S and U; Fewer or More with Entire file on turns it off and steps the stored count by 1.
  - Status 2026-12-20: the "not built" line above is stale. Commit 1ef7657d (2026-12-11) built `tests/contracts/diff-toolbar-dom.test.tsx` (file name corrected from `.ts` on 2026-12-20), and e0bb7500 added the header cases. Not ticked: no recorded run with control mutation 7. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `diff-toolbar-dom.test.tsx`. The preferences cases are in `preferences.test.ts`. Control mutation 7 (no newest-read rule) turns "two option changes during reads" and "the older file read shows nothing" red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T025 [US1] [US2] [US3] Implement `Preferences.diffView` in `src/frontend/state/preferences.ts`, the new `src/frontend/changes/DiffToolbar.tsx` in `PatchView.tsx`, the block in `src/frontend/changes/HunkControls.tsx` and the History hunk group in `src/frontend/history/CommitChanges.tsx`, and the word rows in `src/frontend/changes/WordRows.tsx`. Use the D9 texts only. Depends on T024.
  - Open 2026-12-11: WP4 is not built. (closed 2026-12-20: built in 1ef7657d, shipped in 0.1.8; see the Gate note.)
  - Gate (2026-12-17/18): on freeze #3 (6660f454), the toolbar row above the diff cost History diff lines at 720 DIPs wide (012 tasks.md T090). Commit e0bb7500 puts the toolbar in the diff header (plan.md D4, user decision 2026-12-17) and adds cases to `tests/contracts/diff-toolbar-dom.test.tsx`. On the test app, the 012 T088 floors and `diff-options-packaged.test.ts` pass. Gate status: freeze #3 (6660f454) gate found the toolbar row line loss; freeze #4 (31bb570b) gate G1 (app copy e9c7500d…, 2026-12-18) gave `diff-options-packaged.test.ts` 1 pass, 0 fail.
  - Done 2026-12-22: the T024 cases are green, and the T024 control is red.
- [x] T026 WP4 verification: `bun run typecheck`, `bun run test:fast`. Control mutation 7 of plan.md D8 turns its DOM case red; restore and rerun green. Depends on T025.
  - Open 2026-12-11: WP4 is not built.
  - Status 2026-12-20: the line above is stale. WP4 is built (1ef7657d, e0bb7500) and shipped in 0.1.8. Open: a recorded run with control mutation 7. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: each control of this task is red (Done notes of 2026-12-22). Open: one run of `typecheck` and `test:fast`.
  - Status 2026-12-25: `typecheck` is green on 7c265d4d. Missing: `test:fast`.
  - Done 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. `typecheck` is green on 7c265d4d. The control was red (Done notes of 2026-12-22). `typecheck` and the schema check are also green on 0795ae82, the release code.

---

## Phase 6: WP5 — menus, mark, and comparison pane (US4, US5)

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T004, T023, T026.

- [x] T027 [US4] [US5] Write failing DOM tests in `tests/contracts/compare-dom.test.tsx`: the "Compare" group before "Copy commit ID" (spec FR-030); no group on stash rows, the Working directory row, and the Commit index row; Mark and Clear comparison mark; CMP_NO_MARK and CMP_SELF reasons; the row badge name and tooltip; the branch item on local, remote-tracking, current, detached, and unborn states (spec FR-031); the comparison header for two commits, a branch, and the working tree; Swap sides; Close comparison and a row selection end it; CMP_UNTRACKED; CMP_SAME; reading with Cancel; re-read on a status change for the working tree; Refresh reads again and shows a moved branch tip; F3, Alt+F3, and Shift+Alt+F3 do nothing in the pane; no File tree tab, and H, F, and T do nothing (spec FR-036a); the constrained window profile shows the comparison in the "Changes" tab; a branch-menu comparison opens with no History row selected; an active 014 path filter does not filter the comparison list; Copy path works. Add the file to `tests/groups.json` `parallel`. Depends on T004 and T023.
  - Open 2026-12-11: WP5 is not built. It needs T004 and WP3. Updated 2026-12-11: T004 is done; WP5 needs WP3 and WP4.
  - Added 2026-12-11 (approved mockup): CMP_GROUP label; CMP_MARKED_NONE with CMP_NO_MARK while nothing is marked; no Swap sides for a branch with HEAD; CMP_CANCELED after Cancel; CMP_EMPTY; CMP_LIMIT; the `CONFLICTED` refusal for the working tree.
  - Status 2026-12-20: the "not built" line above is stale. Commit ec19b709 (2026-12-11) built `tests/contracts/compare-dom.test.tsx` (file name corrected from `.ts` on 2026-12-20). Not ticked: no recorded per-case check and no recorded run with a control. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `compare-dom.test.tsx`. New: no Compare item on the Working directory and Commit index rows; an active path filter does not filter the list; Refresh shows a moved branch tip. Controls, each red on its own case: the group on a stash row; swapped sides; a commit menu on the two rows; a list that follows the path filter; a header that keeps the first tip. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T028 [US4] [US5] Implement the group in `src/frontend/history/CommitActions.tsx`, the item in `src/frontend/branches/BranchActions.tsx`, the mark in `src/frontend/state/history-view.ts`, the row badge in `src/frontend/history/HistoryList.tsx`, and the new `src/frontend/history/ComparisonPane.tsx` in `HistoryView.tsx`, reusing the `CommitChanges.tsx` regions. Use the D9 texts only. Depends on T027.
  - Open 2026-12-11: WP5 is not built.
  - Status 2026-12-20: the line above is stale. Commit ec19b709 built WP5, merged in 70ab2f0e, and 0.1.8 ships it (CHANGELOG.md 0.1.8). Not ticked: its test task T027 is open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T027 cases are green, and the T027 controls are red.
- [x] T029 WP5 verification: `bun run typecheck`, `bun run test:fast`, `bun run build`. Control mutation: show the group on stash rows; its DOM case turns red; restore and rerun green. Depends on T028.
  - Open 2026-12-11: WP5 is not built.
  - Status 2026-12-20: the line above is stale. WP5 is built (ec19b709) and shipped in 0.1.8. Open: a recorded run with the stash-row control. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: each control of this task is red (Done notes of 2026-12-22). Open: one run of `typecheck`, `test:fast`, and `build`.
  - Status 2026-12-25: `typecheck` and `build` are green on 7c265d4d. Missing: `test:fast`.
  - Done 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. `typecheck` and `build` are green on 7c265d4d. The control was red (Done notes of 2026-12-22). `typecheck` and the schema check are also green on 0795ae82, the release code.

---

## Phase 7: WP6 — packaged tests and budgets

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T029.

- [x] T030 Budget gate: check that research.md R7 holds the T003 approval and that spec.md SC-007 and plan.md "Budgets" hold the fixed values. When any is missing, stop and report. Depends on T003 and T029.
  - (closed) Open 2026-12-11: needs T003 and a packaged build.
  - Decided 2026-12-11: research.md R7 holds the budget approval (B1 to B7). (closed) The B5 fixture name is not fixed yet.
  - Decided 2026-12-11 (late batch): B5 stat-dirty is ≤ 2.5 s for 2,000 stat-dirty files (research.md R7). The clean B5 fixture name stays open (T003).
  - Updated 2026-12-11: T003 fixed the clean B5 fixture: `PERF_L` of `tests/windows/perf-fixtures.ts`.
  - Status 2026-12-24: the gate passes. All budget values are fixed. T031 and T032 need no other decision. This task waits only for T029.
  - Done 2026-12-25: T029 is done. The status of 2026-12-24 holds the gate result.
- [x] T031 [P] [US1] [US2] [US3] [US4] [US5] Write `tests/windows/diff-options-packaged.test.ts` through `findInstalledApp(readAppFolder)`, CDP, and UIA: each option by pointer and keyboard; S, U, and R in a non-default view arrive and show the reason with no change (index digest); the commit menu group by right click, Shift+F10, and the Menu key; the branch item; the comparison pane for each kind; text sizes 150% and 225%; 4.5:1 text contrast through `tests/windows/contrast.ts` and the CDP `forced-colors` emulation (SC-008); record "Windows contrast theme: unverified" in research.md R7 unless the user runs one. Check the installed app's uninstall entry and `arbareto.exe` SHA-256 before and after. Depends on T030.
  - Open 2026-12-11: needs a packaged build (`tests/windows`).
  - Evidence 2026-12-15 (commit 8cd8150c, app copy built from 4220ea08): the smoke part `tests/windows/diff-options-packaged.test.ts` gives 1 pass. Its control build (`DiffToolbar.tsx` `step` drops `+ by`) fails at the mutated step. Open: the other parts of this task (pointer, S/U/R, the commit menu keys, the branch item, the comparison pane, text sizes, contrast, forced colors, the uninstall entry and SHA-256 check).
  - Update 2026-12-16: the smoke part `tests/windows/diff-options-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. Text sizes 150% and 225%, contrast, and forced colors moved to 0.1.9 (user decision 2026-12-16). The Windows contrast theme record needs the user. The other open parts stay open.
  - Gate (2026-12-16/17): the smoke part passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status 2026-12-20: moved in part to 0.1.9: the 150 % and 225 % text sizes, contrast, forced colors, and the Windows contrast theme record (user decision 2026-12-16, commit 8a773c2d). The other open parts (pointer, S/U/R, the commit menu keys, the branch item, the comparison pane, the uninstall entry and SHA-256 check) did not run before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `tests/windows/diff-options-packaged.test.ts` now has 8 cases (262164e5). The new cases never ran against an app. Open: the run, also at 150% and 225% text, and the real contrast theme (user).
  - Status 2026-12-25: the functional cases are green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. The cases D4 and D5 first failed through a test fault (ff810d47). Open: the rerun on the final copy, and the user checks.
  - Done 2026-12-25: `diff-options-packaged.test.ts` is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 7 pass, 0 fail. The cases at 150% and 225% text are green in their own runs (1 pass each). The Compare case is also green with the tests of c50c1e81. The Sandbox had no installed app, so the uninstall entry was absent before and after. research.md R7 records the Windows contrast theme as unverified.
- [ ] T032 [P] Write `tests/windows/diff-options-perf.test.ts` with the T003 budgets B1 to B7, cold and warm (B7 next to Git Extensions 7.2.1 under the 001 SC-015 conditions); for B1 to B5, CPU and complete process-tree memory by the 002 rule; for B6, input latency and UI stalls. Record the results in research.md R7. Depends on T030.
  - Open 2026-12-11: needs a packaged build and the T003 budgets.
  - Decided 2026-12-11: the user approved budgets B1 to B7 as stated. The packaged build is still needed.
  - Added 2026-12-11: measure B5 stat-dirty with 2,000 stat-dirty files and the exact C2-diff method on a quiet PC (no other load), and record the stat-dirty file count.
  - Status 2026-12-20: 016 shipped in 0.1.8, but `tests/windows/diff-options-perf.test.ts` does not exist. B1 to B7 are not verified in 0.1.8 (research.md R7). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/diff-options-perf.test.ts` has 4 cases for B1 to B6 (262164e5). No case ran against an app yet. B7 is a named skip, because no tool drives Git Extensions. Open: the run on a quiet PC, and B7 by hand. B2 uses 19,990 changed lines, because 20,000 lines reach the output limit.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`: B2, B4, B5, and B6 are met. B1 is missed: at most 197.1 ms against 150 ms. B3 is missed: 772 ms cold and 743.4 ms warm against 300 ms. The user accepted each miss on 2026-12-26. Open: B7 by hand. The records are in research.md R7.
  - Status 2026-12-26: accepted by the user on 2026-12-26. B1 at most 197.1 ms (150 ms). B3 772 ms cold and 743.4 ms warm (300 ms). Repair planned after 0.1.9. Open: B7 by hand.
  - Status 2026-12-26: open: only B7, the comparison by hand with Git Extensions. The user has the question to move B7 to the next version.
  - Status 2026-12-27: B7, the comparison by hand with Git Extensions, moves to the next version (user decision 2026-12-27). B7 is not verified in 0.1.9. Target: next version.

---

## Phase 8: WP7 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T029.

- [x] T033 [US6] Write `tests/wsl/diff-options-wsl.test.ts` in `Ubuntu-26.04` (SC-009): the fixtures of T014, T015, T016, and T021 with the oracles inside the distro; the working-tree listing through the wrapper `read` mode with `GIT_INDEX_FILE` unset (changed 2026-12-11, C2: no private index); the index SHA-256 and modification time unchanged. Add the file to `tests/groups.json` `serial` with the reason "016 diff reads and comparisons in the distro". Depends on T029.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: not run; 0.1.8 makes no WSL claim for 016 (spec.md FR-040, SC-009 scope notes). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/wsl/diff-options-wsl.test.ts` has 13 cases and is in `tests/groups.json` (262164e5). It never ran in WSL. A Windows copy of 12 cases is green. The case for links, LF names, a FIFO, and an unreadable file ran nowhere. Open: the WSL run.
  - Status 2026-12-25: the file is green on `Ubuntu-26.04` with Git 2.55.0: 13 pass, 0 fail (code of d9246d2f). This task waits only for T029.
  - Done 2026-12-25: T029 is done. The WSL file gave 13 pass, 0 fail (status above).

---

## Phase 9: WP8 — review, qualification runs, converge, and analyze

- [x] T034 Independent review: dispatch `reviewer` on the WP1 to WP7 diff, with `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines` for the UI diff. Explicit scrutiny: the working-tree read (no index write, no hook; changed 2026-12-11 from "the private index"), the service block, the exact-refname check, and the explicit word regex. Record findings in research.md R7. Fix CRITICAL and HIGH findings before T035. Depends on T031, T032, T033.
  - Open 2026-12-11: needs the independent review.
  - Status 2026-12-20: a post-release review of v0.1.7..v0.1.8 ran (research.md R7, 2026-12-20; report in local scratch review-0118/016-019-020.md). It did not read these 016 parts: the test bodies, the regenerated JSON schemas, the `Workbench.tsx` wiring, `ComparisonPane.tsx` after line 120, `WordRows.tsx`, `comparison.ts`, `CommitDetails.tsx`, the 016 contract documents, and the src-tauri Rust bodies. Not ticked. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-20 (follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md) read `WordRows.tsx`, all of `ComparisonPane.tsx`, the `comparison.ts` diff, the `CommitDetails.tsx` diff, and the 016 `Workbench.tsx` wiring (research.md R7). Still not read for a tick: the test bodies, the regenerated JSON schemas, the 016 contract documents, and the src-tauri Rust bodies. T034 stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, and nothing blocks the release. It read the open parts of 2026-12-20 (research.md R7). T031 and T032 are still open. A fix that they cause needs its own review.
- [x] T035 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder, set `ARBARETO_APP_DIR`, run `bun run test:windows` for the T031 and T032 files and the 001, 004, 005, 008, and 012 packaged tests. Each run prints `ORIGIN` with the SHA-256. Record the results in research.md R7. `Local: package`. Depends on T034. Agent: scout.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-20: the 0.1.8 gate G1 ran only the T031 smoke part (T031 notes). The T032 file does not exist. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-25: the T031 file is green on the app copy of 0795ae82. Open: T032 on a quiet PC, and the 001, 004, 005, 008, and 012 packaged files as whole files.
  - Status 2026-12-26: app copy `381ff44a26b4…`: the T031 and T032 files and the 001, 005, 008, and 012 files are green. The 004 files are green without one case. Open: the SC-021 case with 100 submodules of `submodule-update-packaged.test.ts` has no result. The table is in research.md R7.
  - Done 2026-12-26: the SC-021 case with 100 submodules is green on app copy `381ff44a26b4…`: 1 pass, 0 fail, 10 counted repeats, median 27.4 s, max 35.8 s in the Windows Sandbox (budget: a median of 36 s; a guest time is no budget value). So every file of this task is green. The records are in research.md R7.
- [x] T036 WSL run: `bun run test:all` serial group with T033 and the 005 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T034. Agent: scout.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: not run. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the WSL run on c50c1e81 is green for the T033 file and the 005 file (research.md R7). Open: the run was not alone on the host. The orchestrator accepts it, or the files run again alone.
  - Done 2026-12-26: the orchestrator accepts the WSL run on c50c1e81 (2026-12-26). Small DOM test files ran beside part of it, and they cannot make a WSL case green. The results are in research.md R7.
- [x] T037 Run `/speckit-converge` for 016 with `SPECIFY_FEATURE_DIRECTORY=specs/016-diff-options` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T035, T036.
  - Open 2026-12-11: needs T035 and T036.
  - Status 2026-12-25: the converge ran on the code of 27632ea7, and its document findings are corrected. Open: T035 and T036.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. After T035 and T036, only this record closes.
  - Done 2026-12-26: T035 and T036 are done. The converge of 27632ea7 holds, because the later `src` changes add no work for this feature.
- [x] T038 Run `/speckit-analyze` for 016 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T037.
  - Open 2026-12-11: needs T037.
  - Status 2026-12-25: the analyze ran on the code of 27632ea7, and its document findings are corrected. Open: T037.
  - Status 2026-12-25: the same diff check holds. After T037, only this record closes.
  - Status 2026-12-25: ten `src` files changed between 27632ea7 and 0795ae82. They were checked against the documents of 001, 004, 023, and 027, and the documents are corrected. No code contradicts them. So the analyze holds for the release code. Open: T037.
  - Done 2026-12-26: T037 is done. The analyze of 27632ea7 and the document check of the later `src` changes hold for the release code.

### Post-release review findings (added 2026-12-20, Target: 0.1.9)

Source: the post-release review of v0.1.7..v0.1.8 (research.md R7, 2026-12-20). Each task is an unverified suspicion. First prove or refute it, then fix it if it holds.

- [x] T039 [US1] Suspicion: `PoolReady` in `src/frontend/changes/PatchView.tsx:42-55` (e0bb7500) suspends on `pool.initialize()` with no time limit. A worker start that never settles keeps the Suspense fallback with no message and no retry. Check whether Pierre `@pierre/diffs` 1.5.1 has a start timeout. Smallest fix if it holds: bound the wait and show the diff-worker failure state. Report in local scratch review-0118/016-019-020.md. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: `@pierre/diffs` bounds the worker start at 10 seconds, and `PatchPool.tsx` keeps this default. Control: a limit of one hour turns the case of `patch-pool-start.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T040 [US1] Suspicion: `PoolReady` in `src/frontend/changes/PatchView.tsx` calls `pool.initialize()` when `isInitialized()` is false. If the Pierre provider starts its own initialize at the same time, a second call must be idempotent in `@pierre/diffs` 1.5.1. Read the library source; smallest fix if it is not idempotent: call `initialize()` from one place only. Report in local scratch review-0118/026-late.md. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the start runs once for each pool. Control: no stored start turns "only the diff body waits" of `patch-pool-ready.test.tsx` red, with 2 starts. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.

### Follow-up review findings (added 2026-12-20)

Source: the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md); research.md R7.

- [x] T041 [US4] Should-fix S1: a working-tree comparison loses the selected file on every status change. Rule: FR-035 asks for a re-read on each status change, and FR-033 keeps the 005 file and diff regions. Nothing asks to drop the selection. Case: compare a commit with the working tree, select the fifth file, and save any file in an editor. `statusKey` changes, and `readCompare` sets `compare: loading, file: null` (`src/frontend/state/history-view.ts:1210`). The list and the diff unmount, and the effect in `src/frontend/history/ComparisonPane.tsx:89-91` selects the first file. So each status refresh moves the user back to file 1 and the diff to the top. Smallest fix: remember `selected.pathBytes` in the pane, and after the load reselect the entry with the same `pathBytes` (fall back to the first file). Also keep the old listing until the new one arrives. Write the failing DOM test first, with a control. Agent: frontend-implementer. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done in part, not ticked, partly open. A status re-read of the same comparison keeps the shown listing in `loading.previous` and keeps the file. A second status change during the re-read keeps it too. The pane reselects the entry with the same `pathBytes`, else the first file in tree order. A file picked during the re-read becomes the selected path. `ComparisonList` has no `changesId` key now, so the list stays mounted. During the re-read, CMP_READING with Cancel shows above the kept list. Cancel gives CMP_CANCELED, and the list unmounts. Tests in `tests/contracts/compare-dom.test.tsx`, all marked (T041): "a status change keeps the list and the selected file while it reads, then selects the same path bytes in the new listing", "during the re-read, CMP_READING with Cancel shows above the kept list; Cancel ends in CMP_CANCELED with the focus on Close comparison" (red before this part), "a second status change during the re-read keeps the list and the selected file", "a file selected during the re-read is the selected file of the new listing" (the first red on the old code, the next two red on the first fix), and "a status change selects the first file in tree order when the selected path is gone" (green on the old code). Controls: a reselect by `fileId`, the restored `changesId` key, no `previous` from a loading read, and no path write on a pick each turn their test red. A hidden CMP_READING during the re-read turns the CMP_READING test red. Known limit: a pick during the re-read clears the selection and the diff until the new listing arrives. Open: when the new listing arrives, the diff reads the file again, goes blank, and returns to the top. Final run on Bun 1.5.0: typecheck passes; `compare-dom.test.tsx` 56 pass, 0 fail; `history-goto.test.tsx` 17 pass, 0 fail; `bun run test:contracts` 9581 pass, 41 skip, 1 todo, 0 fail (9623 tests, 225 files).
  - Done 2026-12-22: the last open part is closed: the diff node stays until the new patch replaces its text. Controls: a reselect by file ID turns two of the three named cases red. No kept file during the read turns "keeps the diff node" red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T042 Ask the user to decide three points. Record each answer and its date. The user answered on 2026-12-26. Target: 0.1.9.
  - FR-017: Word diff shows its state only by its pressed icon button. The other option is the text "Word diff" next to the icon.
  - Plan.md "VIEW_BLOCK_R note": the code shows "Revert 1 line is unavailable.". The table has "Revert line is unavailable.".
  - Plan.md D4 scroll rule (T043): build the rule, or change D4. Note 2026-12-24: the rule is built (0cb6af2e), so this point needs no answer.
  - Status 2026-12-24: one more point waits. Word diff in History and Compare now shows the hunk count and the hunk buttons (plan.md D4).
  - Done 2026-12-26: the user approved each open point (user decision 2026-12-26). Word diff shows its state only by its pressed icon and its tooltip. Word diff shows the block count, Previous, and Next in History and Compare. The text "Revert 1 line is unavailable." stays.
- [x] T043 [US1] Plan.md D4 scroll rule. After an option change, the first changed line of the selected hunk stays in view. If the hunk no longer exists, the diff shows its top. A code search of 2026-12-24 found no code and no test for this rule. Check the result in the packaged app first. Then build the rule, or amend D4 after a user decision (T042). Target: 0.1.9.
  - Status 2026-12-24: the rule is built (0cb6af2e, ac20c602, 55e0e35d; merge 5e8f206b). `diff-line-keep.test.tsx` gives 37 pass, and its controls are red. A check with the real diff component in Edge keeps the line in place. Open: the packaged case in `diff-options-packaged.test.ts`. It never ran against an app.
  - Status 2026-12-25: the packaged case is green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: the D4 case of `diff-options-packaged.test.ts` is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251): 1 pass, 0 fail.

---

## Dependencies and parallel work

- WP0: T001 done. T003 blocks WP1 and every measurement. T004 blocks WP4 and WP5. T006 and T007 block WP2. T008, T009, and the user decision on gap G5 (plan.md Q6) block WP3. Updated 2026-12-11: G5 is closed (C2) and T004 is done; T009 and the open C2 probe cases of T008 block WP3. T002 and T005 block nothing in code.
- WP1 → WP2 and WP3. WP2 and WP3 touch different service files except `commands.ts` and `commit-changes.ts`; run them one after the other (one implementer at a time).
- WP4 needs WP2 and T004. WP5 needs WP3, WP4, and T004.
- WP6 and WP7 need WP5. WP8 needs WP6 and WP7.
- Parallel: T006, T007, T008; T031 and T032.
- Superseded 2026-12-20: WP1 to WP5 are merged (70ab2f0e, 2026-12-14) and shipped in 0.1.8. The "blocks WP3" and "WP3 and WP5 wait" lines above are history. Open: the verification tasks, WP6 to WP8, and T039 to T041 (0.1.9). T041 waits for no task. Status 2026-12-24: T039 to T041 are done (2026-12-22).

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 to FR-006 | T014, T015, T021, T034 |
| FR-010 to FR-018 | T014, T016, T017, T019, T024, T025, T031 |
| FR-020, FR-021 | T015, T018, T024, T025, T031 |
| FR-030 to FR-038 | T021, T022, T027, T028, T031, T041 |
| FR-040 | T033, T036 |
| FR-045 | T003, T032 |
| SC-001, SC-002 | T014 |
| SC-003 | T016 |
| SC-004 | T015, T031 |
| SC-005 | T021 |
| SC-006 | T010, T015, T021 |
| SC-007 | T003, T030, T032 |
| SC-008 | T024, T031 |
| SC-009 | T033, T036 |
| plan.md D4 scroll rule | T043 |
| Post-release review 2026-12-20 | T039, T040 |

## Implementation strategy

- MVP: US1 and US2 (WP1, WP2, WP4). They give the toolbar and the safe block, with no comparison work.
- Then US3 (word diff, already in WP2 and WP4), then US4 and US5 (WP3, WP5), then WSL.
- Stop after each work package, run its verification task, and let the main session review and commit.
