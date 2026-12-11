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
- [ ] T002 Append "Superseded in part by 016 (2026-12-10): <one-sentence change from spec.md Supersedes>" at the end of each rule that spec.md "Supersedes" names: `specs/001-desktop-qualification/spec.md` FR-011, `specs/004-workbench-ux/spec.md` FR-014, FR-043, FR-044, `specs/005-inspection-file-actions/spec.md` FR-005, `specs/008-discard-changes/spec.md` FR-013, `specs/010-commit-menu/spec.md` FR-011, `specs/012-revert-from-history/spec.md` FR-030, FR-032, FR-062. Find each rule by its ID; put the note after any earlier note. Change no test file. Depends on T001.
  - Open 2026-12-11: the notes in the earlier specs are not written. No queue test covers this task.
- [ ] T003 Fix the budgets (constitution VII): present plan.md "Budgets" B1 to B7 to the user with the 002 CPU and memory rule. Present the product questions Q1 to Q6 of plan.md "Open items" with the recommended answers. Record the fixed budgets in plan.md "Budgets" and spec.md SC-007, the answers in spec.md Clarifications, and the dates in research.md R7. No measurement runs before this task. Depends on T001. Blocks T010 and T030.
  - Open 2026-12-11: needs a user decision.
  - Decided 2026-12-11: the user approved budgets B1 to B7 and Q1 to Q5 as stated (research.md R7). Q6 (gap G5) stays open, so T003 stays open. The B5 fixture name is not fixed yet.
- [ ] T004 Build the mockup through the `arbareto-ux` skill on the canvas of 012 to 015: boards M1 to M7 of plan.md "Mockup boards", with the D9 texts, in the light, dark, and forced-colors themes and both densities. Use only sample data that is marked as sample. Present it in the batched user review with the spec.md Clarifications defaults; name the defaults that differ from Git Extensions (research.md R1). Record the answers in spec.md Clarifications and plan.md D9. Depends on T001. Blocks WP4 and WP5.
  - Open 2026-12-11: needs the mockup and the user review.
  - Decided 2026-12-11: the user approved the spec.md Clarifications defaults as stated. The mockup approval stays open.
- [x] T005 Run `/speckit-analyze` for 016 with `SPECIFY_FEATURE_DIRECTORY=specs/016-diff-options` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 016 documents. Depends on T001. Done 2026-12-10, inline with T001, with `.specify/feature.json` selecting 016: 1 CRITICAL and 6 HIGH fixed; the second pass found none (research.md R7). Rerun after T002 to T004 change the documents.

### Probes (write first; no implementation)

- [ ] T006 [P] Probe research.md P1, P3, and P8 on Git 2.56 (Windows) and Git 2.55 (`Ubuntu-26.04`): a whitespace-only rename and a whitespace-only mode change print their header with no hunk; the whitespace-only file prints no record under `--ignore-space-change` and `--ignore-all-space` for `diff-files`, `diff-index --cached`, `diff-tree`, and `diff --no-index`; `--unified=0` and `--unified=20000`; `git apply --cached --check` exit codes for a `-U0` patch and a `--ignore-space-change` patch. Print `OBSERVATION T006` lines and copy them into research.md R7. `Local: WSL` for the 2.55 part. Depends on T001.
  - Open 2026-12-11: the Git 2.56 observations are in research.md R7. The `Local: WSL` Git 2.55 part did not run. The queue does not run probes.
- [ ] T007 [P] Probe research.md P2 and P5 on both Git versions: `--word-diff=porcelain` on all four read forms; a `~` row with joined lines; a CRLF file; an attribute `wordRegex` with and without the explicit `--word-diff-regex=[^[:space:]]+`. Print `OBSERVATION T007` lines and copy them into research.md R7. Depends on T001.
  - Open 2026-12-11: the Git 2.56 observations are in research.md R7. The Git 2.55 part did not run. The queue does not run probes.
- [ ] T008 [P] Probe research.md P4 and P6 on Git 2.56: the private index copy with `update-index -q --refresh` and `diff-index -r -z --raw -M -l1000 --ignore-submodules=dirty <commit> --`; the `.git/index` SHA-256 before and after; a stat-only file and a really modified file against `HEAD`; a deleted file; an intent-to-add entry; a registered `post-index-change` hook (it runs on the copy refresh); unmerged entries (refresh exit code); `for-each-ref` with `refs/heads/x` when `refs/heads/x/y` exists. Print `OBSERVATION T008` lines and copy them into research.md R7. Depends on T001.
  - Open 2026-12-11: the observations are in research.md R7. The queue does not run probes.
- [ ] T009 Close contract gap G4 and plan.md note N-1: read `src/git-service/status.ts`, `trust.ts`, and the WSL route of `hunk-publish.ts` and `hunk-candidate.ts` (private index on WSL). Probe the private index copy for a WSL repository in `Ubuntu-26.04` (location, `GIT_INDEX_FILE` through the wrapper, removal). State which trust decision the status read takes for a `filter` attribute and a command-valued `core.fsmonitor`. Record the result in research.md R6 and R7 and contracts/operations.md "Contract gaps". When no safe location exists, stop and report; the working-tree comparison then needs a WSL refusal and a spec change. `Local: WSL`. Depends on T008. Blocks T022.
  - Open 2026-12-11: needs a `Local: WSL` probe. Gap G5 (contracts/operations.md) needs a user decision.

---

## Phase 2: WP1 — contracts

**Agent**: implementer. Depends on T003 and T005.

- [ ] T010 Write failing contract tests `tests/contracts/diff-view-contract.test.ts` and `tests/contracts/compare-contract.test.ts` and the vectors `tests/vectors/valid/diff-view-*.json`, `tests/vectors/invalid/diff-view-*.json`, `tests/vectors/valid/compare-*.json`, `tests/vectors/invalid/compare-*.json` of contract Δ7: `DiffView` with `whitespace` in `"all" | "eol" | "change" | "ignore-all"` and `context` "integer 0 to 20,000"; `context` −1 and 20,001; an unknown field; `readComparison` and `readCommitFile` with and without `view`; `readCompareChanges` with each side pair; `head` on the right; `working-tree` on the left; `ref` `refs/tags/v1` and a ref with `..`; the result states `listed` and `same-commit`; the reason `view-options`. Add both files to `tests/groups.json` `parallel`. Depends on T003 and T005.
  - Open 2026-12-11: `diff-view-contract.test.ts` and the `diff-view-*` vectors passed in run r1 (1649 pass, 0 fail). Control c8 and c9 turned red. `compare-contract.test.ts` and the `compare-*` vectors do not exist (WP3 waits for G5).
- [ ] T011 Implement the contracts in `src/contracts/envelope.ts` (`DiffView`, `ReadComparison` near line 188, `ReadCommitFile` near line 496, `ReadCompareChanges`), `src/contracts/operations.ts`, `src/contracts/limits.ts` (`DIFF_CONTEXT_DEFAULT`, `DIFF_CONTEXT_MAX`), and `src/contracts/errors.ts` (reason `view-options`). Run `bun run export:schemas`. Depends on T010.
  - Open 2026-12-11: `ReadCompareChanges` and the `operations.ts` entry do not exist (WP3 waits for G5). The `DiffView` part passed in run r1.
- [ ] T012 Add the `read_compare_changes` wrapper to `src-tauri/src/ipc.rs` on the `readCommitChanges` pattern and the bridge function in `src/frontend/bridge.ts`. Extend the existing bridge and Rust operation tests for the new operation. `Local: Rust`. Depends on T011.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`).
- [ ] T013 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, `bun run test:fast`, `bun run build`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: raise the `context` maximum to 20,001 in `envelope.ts`; `test:contracts` must turn red. Restore it and rerun green. `Local: Rust`. Depends on T012.
  - Open 2026-12-11: needs the Rust shell (`Local: Rust`), `test:fast`, and `bun run build`. The queue did not run them.

---

## Phase 3: WP2 — service view options and the block (US1, US2, US3)

**Agent**: implementer. Depends on T013, T006, and T007.

### Tests (write first)

- [ ] T014 [US1] [US2] Write failing tests in the new `tests/git/diff-view.test.ts`: for each whitespace mode and each diff view (unstaged, staged, untracked, History commit, a stash entry through `readCommitFile`), the hunks equal Git's patch with the same option (SC-001); context counts 0, 1, 3, 10, and 20,000 equal Git's `--unified=<n>` (SC-002); entire file on files of 400 and 19,990 lines with one changed line gives the whole file, and on 20,000 lines with one modified line, 20,001, and 30,000 lines gives the 001 limit; the whitespace-only fixtures (modification, rename, mode change) give the state `whitespace-only` with the rename or mode statement kept (spec FR-012); the default view gives bytes equal to the read without `view`; a binary file and a submodule keep their 005 states with every view; the service log of each case holds no fixture file text (spec FR-006). Add the file to `tests/groups.json` `parallel`. Depends on T013.
  - Open 2026-12-11: `diff-view.test.ts` passed in run r2 (70 pass, 0 fail), and controls c1, c2, and c7 turned red. Gap: the file has no stash-entry case and no submodule case.
- [ ] T015 [US1] Write failing tests in the new `tests/git/view-block.test.ts` (SC-004): send direct service requests for `applyHunk` with and without `lines`, the 008 revert of hunks and lines, and the 012 revert and cherry-pick of hunks and lines, each on a comparison read with a non-default view (one case per option). Assert `UNSUPPORTED_COMPARISON` with reason `view-options`, no accepted approval, no Git process (runner spy), the index digest, and every working-file byte. Add the file to `tests/groups.json` `parallel`. Depends on T014.
  - Open 2026-12-11: no test asserts "no accepted approval". `tests/git/view-block.test.ts:46-142` checks the code, the reason, 0 runner calls, and the bytes, but never the approval store.
  - Run 2026-12-11, tree e0359834: r2 70 pass, 0 fail; the other `view-block.test.ts` cases passed. Controls c4, c5, and c6 turned red.
- [x] T016 [US3] Write failing tests in the new `tests/git/word-diff.test.ts` and the parser cases in `tests/contracts/word-diff-parser.test.ts`: segments equal Git's porcelain word diff with the explicit regex (SC-003) on changed words, joined lines, split lines, CRLF, and Unicode; the attribute `wordRegex` fixture (research.md P5) gives the default segments; word diff with a whitespace mode; a first byte other than ` `, `-`, `+`, `~` gives `MALFORMED_GIT_OUTPUT`; the row count stops at 20,000 with the limit. Add both files to `tests/groups.json` `parallel`. Depends on T015.
  - Evidence 2026-12-11: batch test queue (local scratch), tree e0359834. Run r1: exit 0, 1649 pass, 0 fail. Run r2: exit 0, 70 pass, 0 fail. All `word-diff.test.ts` and `word-diff-parser.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c3 (plan.md D8 control 4) turned red.

### Implementation

- [ ] T017 [US1] [US2] Implement `diffViewArgs` in the new `src/git-service/diff-view.ts` (plan.md D1, fixed order) and pass the view through `stagedPatchArgs`, `unstagedPatchArgs`, `untrackedPatchArgs`, and `commitPatchArgs` in `src/git-service/commands.ts`, and through `comparison.ts` and `commit-changes.ts`. Add the `whitespace-only` state (plan.md D2). Record the view in the retained comparison and listing results. Depends on T014.
  - Open 2026-12-11: the T014 gap stays open: no test reads a stash entry or a submodule with a view.
- [ ] T018 [US1] Implement the service block (plan.md D5) in `src/git-service/hunk-publish.ts` `admit` (near line 1022), `src/git-service/revert.ts` (the comparison lookups near lines 564, 704, and 718), and `src/git-service/history-revert.ts` (the listing lookups near lines 507 to 522): refuse before approval acceptance. Depends on T015 and T017.
  - Open 2026-12-11: its test task T015 is open. No test covers the approval guard at `src/git-service/session.ts:846-847`; `tests/git/view-block.test.ts:46-142` has no approval assertion.
  - Run 2026-12-11, tree e0359834: r2 70 pass, 0 fail. Controls c4, c5, and c6 turned red.
- [x] T019 [US3] Implement `src/git-service/word-diff-parser.ts` and the `words` content form (plan.md D3), with `WORD_DIFF_REGEX` in `commands.ts`. Depends on T016 and T017.
  - Evidence 2026-12-11: the T016 tests passed in runs r1 (1649 pass, 0 fail) and r2 (70 pass, 0 fail) of the batch test queue (local scratch), tree e0359834. ORIGIN lines name files in the worktree under test. Control c3 (plan.md D8 control 4) turned red.
- [ ] T020 WP2 verification: `bun run typecheck`, `bun run test:fast`, `bun run test:git` (the three new files and the 001, 004, 005, 008, 012, and 015 suites). Control mutations 1, 2, 4, and 5 of plan.md D8, one at a time; each turns its named test red; restore and rerun green. Depends on T018 and T019.
  - Open 2026-12-11: the queue did not run `test:fast` or the full `test:git` suites. Controls c1, c4 to c6, c3, and c2 (plan.md D8 controls 1, 2, 4, and 5) turned red.

---

## Phase 4: WP3 — comparisons in the service (US4, US5)

**Agent**: implementer. Depends on T013, T008, and T009.

- [ ] T021 [US4] [US5] Write failing tests in the new `tests/git/compare-changes.test.ts` (SC-005): two-commit lists equal `diff-tree -r -z --raw -M -l1000 A B` with renames, binary files, a submodule, a merge, and a list above the 005 bound; swapped sides; the same commit gives `same-commit`; a local and a remote-tracking branch resolve to their tips; `refs/heads/x` with `refs/heads/x/y` present resolves to `x` only; a missing ref and a tag ref give `UNKNOWN_TARGET`; a missing commit gives the 005 FR-011 remedy; the working-tree list equals porcelain `git diff --raw -M -l1000 <commit>` on a copy, with staged, unstaged, deleted, renamed, stat-only, untracked (not listed), and submodule fixtures; `.git/index` SHA-256 unchanged after each read; a split index, a sparse index, a `post-index-change` hook, a command-valued `core.fsmonitor`, and unmerged entries refuse before any Git process (the hook log stays empty); Cancel and failure remove the private copy; `readCommitFile` with each view on both listing kinds; the service log of each case holds no fixture file text (spec FR-006). Add the file to `tests/groups.json` `parallel`. Depends on T013.
  - Open 2026-12-11: `compare-changes.test.ts` does not exist. WP3 waits for gap G5.
- [ ] T022 [US4] [US5] Implement `readCompareChanges` in the new `src/git-service/compare-changes.ts` with the forms of contract Δ3 and Δ4 in `src/git-service/commands.ts`, the listing dispatch in `commit-changes.ts`, and the operation entry in `src/git-service/operations.ts`. Depends on T021 and T009.
  - Open 2026-12-11: not built. WP3 waits for gap G5.
- [ ] T023 WP3 verification: `bun run typecheck`, `bun run test:fast`, `bun run test:git`. Control mutations 3 and 6 of plan.md D8; each turns its named case red; restore and rerun green. Depends on T022.
  - Open 2026-12-11: WP3 is not built.

---

## Phase 5: WP4 — toolbar, preferences, word rows, and the renderer block (US1, US2, US3)

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T004, T020.

- [ ] T024 [US1] [US2] [US3] Write failing DOM tests in `tests/contracts/diff-toolbar-dom.test.ts`: toolbar order and names (plan.md D4, D9); Whitespace radio items; Fewer and More at 0 and 20,000 stay focusable with their limit texts; Show entire file sends `context: 20000` and restores the count; Default view; preferences round trip and out-of-range values give defaults; one Tab stop with roving focus; the VIEW_BLOCK reason and Default view on Commit view hunks and on the History hunk group; S, U, and R show the reason and open no modal; no line selection in a non-default view; word rows with the marks, the screen-reader text, and no line numbers; the newest-read rule (control mutation 7). Add the file to `tests/groups.json` `parallel`. Depends on T004 and T020.
  - Open 2026-12-11: WP4 is not built. It needs T004.
- [ ] T025 [US1] [US2] [US3] Implement `Preferences.diffView` in `src/frontend/state/preferences.ts`, the new `src/frontend/changes/DiffToolbar.tsx` in `PatchView.tsx`, the block in `src/frontend/changes/HunkControls.tsx` and the History hunk group in `src/frontend/history/CommitChanges.tsx`, and the word rows in `src/frontend/changes/WordRows.tsx`. Use the D9 texts only. Depends on T024.
  - Open 2026-12-11: WP4 is not built.
- [ ] T026 WP4 verification: `bun run typecheck`, `bun run test:fast`. Control mutation 7 of plan.md D8 turns its DOM case red; restore and rerun green. Depends on T025.
  - Open 2026-12-11: WP4 is not built.

---

## Phase 6: WP5 — menus, mark, and comparison pane (US4, US5)

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T004, T023, T026.

- [ ] T027 [US4] [US5] Write failing DOM tests in `tests/contracts/compare-dom.test.ts`: the "Compare" group before "Copy commit ID" (spec FR-030); no group on stash rows, the Working directory row, and the Commit index row; Mark and Clear comparison mark; CMP_NO_MARK and CMP_SELF reasons; the row badge name and tooltip; the branch item on local, remote-tracking, current, detached, and unborn states (spec FR-031); the comparison header for two commits, a branch, and the working tree; Swap sides; Close comparison and a row selection end it; CMP_UNTRACKED; CMP_SAME; reading with Cancel; re-read on a status change for the working tree; Refresh reads again and shows a moved branch tip; F3, Alt+F3, and Shift+Alt+F3 do nothing in the pane; no File tree tab, and H, F, and T do nothing (spec FR-036a); the constrained window profile shows the comparison in the "Changes" tab; a branch-menu comparison opens with no History row selected; an active 014 path filter does not filter the comparison list; Copy path works. Add the file to `tests/groups.json` `parallel`. Depends on T004 and T023.
  - Open 2026-12-11: WP5 is not built. It needs T004 and WP3.
- [ ] T028 [US4] [US5] Implement the group in `src/frontend/history/CommitActions.tsx`, the item in `src/frontend/branches/BranchActions.tsx`, the mark in `src/frontend/state/history-view.ts`, the row badge in `src/frontend/history/HistoryList.tsx`, and the new `src/frontend/history/ComparisonPane.tsx` in `HistoryView.tsx`, reusing the `CommitChanges.tsx` regions. Use the D9 texts only. Depends on T027.
  - Open 2026-12-11: WP5 is not built.
- [ ] T029 WP5 verification: `bun run typecheck`, `bun run test:fast`, `bun run build`. Control mutation: show the group on stash rows; its DOM case turns red; restore and rerun green. Depends on T028.
  - Open 2026-12-11: WP5 is not built.

---

## Phase 7: WP6 — packaged tests and budgets

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T029.

- [ ] T030 Budget gate: check that research.md R7 holds the T003 approval and that spec.md SC-007 and plan.md "Budgets" hold the fixed values. When any is missing, stop and report. Depends on T003 and T029.
  - Open 2026-12-11: needs T003 and a packaged build.
  - Decided 2026-12-11: research.md R7 holds the budget approval (B1 to B7). The B5 fixture name is not fixed yet.
- [ ] T031 [P] [US1] [US2] [US3] [US4] [US5] Write `tests/windows/diff-options-packaged.test.ts` through `findInstalledApp(readAppFolder)`, CDP, and UIA: each option by pointer and keyboard; S, U, and R in a non-default view arrive and show the reason with no change (index digest); the commit menu group by right click, Shift+F10, and the Menu key; the branch item; the comparison pane for each kind; text sizes 150% and 225%; 4.5:1 text contrast through `tests/windows/contrast.ts` and the CDP `forced-colors` emulation (SC-008); record "Windows contrast theme: unverified" in research.md R7 unless the user runs one. Check the installed app's uninstall entry and `arbareto.exe` SHA-256 before and after. Depends on T030.
  - Open 2026-12-11: needs a packaged build (`tests/windows`).
- [ ] T032 [P] Write `tests/windows/diff-options-perf.test.ts` with the T003 budgets B1 to B7, cold and warm (B7 next to Git Extensions 7.2.1 under the 001 SC-015 conditions); for B1 to B5, CPU and complete process-tree memory by the 002 rule; for B6, input latency and UI stalls. Record the results in research.md R7. Depends on T030.
  - Open 2026-12-11: needs a packaged build and the T003 budgets.
  - Decided 2026-12-11: the user approved budgets B1 to B7 as stated. The packaged build is still needed.

---

## Phase 8: WP7 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T029.

- [ ] T033 [US6] Write `tests/wsl/diff-options-wsl.test.ts` in `Ubuntu-26.04` (SC-009): the fixtures of T014, T015, T016, and T021 with the oracles inside the distro; the working-tree private index at the T009 location; the index SHA-256 unchanged. Add the file to `tests/groups.json` `serial` with the reason "016 diff reads and comparisons in the distro". Depends on T029.
  - Open 2026-12-11: needs a `Local: WSL` run.

---

## Phase 9: WP8 — review, qualification runs, converge, and analyze

- [ ] T034 Independent review: dispatch `reviewer` on the WP1 to WP7 diff, with `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines` for the UI diff. Explicit scrutiny: the private index (no write to `.git/index`), the service block, the exact-refname check, and the explicit word regex. Record findings in research.md R7. Fix CRITICAL and HIGH findings before T035. Depends on T031, T032, T033.
  - Open 2026-12-11: needs the independent review.
- [ ] T035 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder, set `ARBARETO_APP_DIR`, run `bun run test:windows` for the T031 and T032 files and the 001, 004, 005, 008, and 012 packaged tests. Each run prints `ORIGIN` with the SHA-256. Record the results in research.md R7. `Local: package`. Depends on T034. Agent: scout.
  - Open 2026-12-11: needs a packaged run.
- [ ] T036 WSL run: `bun run test:all` serial group with T033 and the 005 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T034. Agent: scout.
  - Open 2026-12-11: needs a `Local: WSL` run.
- [ ] T037 Run `/speckit-converge` for 016 with `SPECIFY_FEATURE_DIRECTORY=specs/016-diff-options` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T035, T036.
  - Open 2026-12-11: needs T035 and T036.
- [ ] T038 Run `/speckit-analyze` for 016 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T037.
  - Open 2026-12-11: needs T037.

---

## Dependencies and parallel work

- WP0: T001 done. T003 blocks WP1 and every measurement. T004 blocks WP4 and WP5. T006 and T007 block WP2. T008, T009, and the user decision on gap G5 (plan.md Q6) block WP3. T002 and T005 block nothing in code.
- WP1 → WP2 and WP3. WP2 and WP3 touch different service files except `commands.ts` and `commit-changes.ts`; run them one after the other (one implementer at a time).
- WP4 needs WP2 and T004. WP5 needs WP3, WP4, and T004.
- WP6 and WP7 need WP5. WP8 needs WP6 and WP7.
- Parallel: T006, T007, T008; T031 and T032.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001 to FR-006 | T014, T015, T021, T034 |
| FR-010 to FR-018 | T014, T016, T017, T019, T024, T025, T031 |
| FR-020, FR-021 | T015, T018, T024, T025, T031 |
| FR-030 to FR-038 | T021, T022, T027, T028, T031 |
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

## Implementation strategy

- MVP: US1 and US2 (WP1, WP2, WP4). They give the toolbar and the safe block, with no comparison work.
- Then US3 (word diff, already in WP2 and WP4), then US4 and US5 (WP3, WP5), then WSL.
- Stop after each work package, run its verification task, and let the main session review and commit.
