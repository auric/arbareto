---

description: "Task list for the Revert from History feature"
---

# Tasks: Revert from History

**Input**: Design documents from `specs/012-revert-from-history/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-013) and plan.md D13 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe of research.md R6 comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0, and Phases 2 to 8 are WP1 to WP7. Phase 9 holds the review, the qualification runs, the converge, and the analyze. Story tasks carry `[USn]` labels. WP4 has no dependency, so it can run beside WP1 to WP3.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US4).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T003 holds the only edits of `specs/001-desktop-qualification/` to `specs/011-remote-branch-delete/` and `docs/project-brief.md`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D13): `git revert --no-commit [-m N] C` on a clean copy; for dirty fixtures, two copies (index state committed and reverted, working state committed and reverted); `git checkout P -- path`; `git restore --source=P --staged --worktree -- <old> <new>`; `git apply -R --index` of the sub-hunk. Tests compare index bytes through `ls-files --stage -z` and working bytes by SHA-256. Fixtures build bytes with `printf` or Bun writes, never `sed -i` (research.md R2 P7).
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-013).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed 0.1.5 package.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, and mockup

**Agent**: implementer (T001 to T003, T005); frontend-implementer with the `arbareto-ux` skill, no code (T004).

- [ ] T001 Write `specs/012-revert-from-history/plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, and `quickstart.md` from the plan design and the main-session decisions of 2026-11-25 (local scratch). Put the Git probe facts with the versions, the Git Extensions comparison, the decisions, and the review object-write invariant change into research.md R1 to R5. Depends on nothing.
- [ ] T002 Align `specs/012-revert-from-history/spec.md` with plan.md: Shift+R for action 2, the FR-018 rename refusal with unstaged changes, the `shallow` reason, FR-050 (`merge` attribute) and FR-051 (`merge.renormalize`), and the missing refusal texts. Record each change in "Session 2026-11-25 (plan)". Mark the Shift+R key and all texts as pending the user's mockup review. Depends on T001.
- [ ] T003 Add the plan.md D14 notes "Superseded in part by 012 (2026-11-25): …" at the end of each cited line, and change no test file: `specs/005-inspection-file-actions/spec.md:338` and `:391` (FR-014); `specs/005-inspection-file-actions/contracts/operations.md:52` (Δ3 `readCommitFile` result), `:255` (Δ6 `fileDelete` rules), and `:296` (Δ8); `specs/008-discard-changes/spec.md:33`, `:161`, `:193`, and `:229` (FR-006); the reference fix and a note at `specs/008-discard-changes/spec.md:217` (005 `spec.md:266` becomes `spec.md:338`); `specs/008-discard-changes/contracts/operations.md:28` (Δ3), `:49` (run result), `:74` (Δ6), and `:102` (Δ9); `specs/001-desktop-qualification/contracts/operations.md:893`; `docs/project-brief.md:49` and `:54`. Depends on T001.
- [ ] T004 Build the mockup through the `arbareto-ux` skill: the History file-list row menu with the destructive group (R, Shift+R), the multi-select marks, the hunk "More actions" group, the three modals with the action 2 `local` and `later` lists, the refusal states of plan.md D11, the progress states, and the results, in the light theme, the dark theme, and a forced-colors theme. Present it to the user. Record the user's answer on the Shift+R key and on each text in spec.md Clarifications and plan.md D11. Depends on T002.
- [ ] T005 Run `/speckit-analyze` for 012 with `SPECIFY_FEATURE_DIRECTORY=specs/012-revert-from-history` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 012 documents. Depends on T001 to T003.

---

## Phase 2: WP1 — contracts

**Agent**: implementer.

- [ ] T006 Write failing contract tests in `tests/contracts/history-revert-contract.test.ts` and the vectors `tests/vectors/valid/history-revert-*.json` and `tests/vectors/invalid/history-revert-*.json`. Cover the 3 payloads of data-model §1 (1 to 10,000 unique `fileIds`, `hunk` at least 0, ascending `lines`), the 3 plans of data-model §7 (`parent`, `outside`, `local`, `later`), `RevertRun` with `fileId` items for the 012 actions (data-model §9), `readCommitFile` `patchId`, the new reasons of contract Δ9 in `REVERT_FILE_REASONS` and `WORKBENCH_UNAVAILABLE_REASONS`, and the invalid vectors of contract Δ10. Add the file to `tests/groups.json` `parallel`. Depends on T005.
- [ ] T007 Implement the contracts in `src/contracts/envelope.ts` and `src/contracts/errors.ts`, then run `bun run export:schemas` for `src/contracts/schemas/`. The marker actions in `src/contracts/channel.ts` stay unchanged (contract Δ2). Depends on T006.
- [ ] T008 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, and `bun run test:fast`. Control mutation: remove `history-revert-lines` from the action enum in `envelope.ts`; `test:contracts` must turn red. Depends on T007.

---

## Phase 3: WP2 — service foundation and the 008 run-loop refactor

**Agent**: implementer-xhigh. The 008 git and contract suites stay the gate.

### Probes (write first)

- [ ] T009 Write the Git probes in `tests/git/history-revert-facts.test.ts` on the selected Git: the `merge-file --object-id` exits of research.md R2 P1 (clean, 1 and 2 conflicts, binary 255, bad option 129); the `cat-file --batch --filters` header trap of P4 with `autocrlf` and `ident`; whether `update-index --index-info` accepts an entry whose object is missing; an oracle fixture with `merge.renormalize=true` (merge-file result against `git revert --no-commit`); a fixture with a `merge=union` attribute (merge-file result against `git revert --no-commit`); a search for a fixture where `--diff-algorithm=myers` and `histogram` give different exits. Add the file to `tests/groups.json` `parallel`. Depends on T008.
- [ ] T010 Fact gate: run T009 on Windows and in `Ubuntu-26.04`. Copy every `OBSERVATION` line into research.md R7 (new) with the date and the versions. Update research.md R6. When the `merge.renormalize` fixture equals `git revert`, record the fixture and ask the user before plan.md drops FR-051. When `update-index` accepts a missing object, keep the run rewrite of plan.md invariant 6 as the guard. When a `myers` and `histogram` fixture exists, give it to T019 for control mutation 10. Then run `/speckit-analyze`. Depends on T009. Agent: scout runs, implementer edits.

### Tests (write first)

- [ ] T011 [P] Write failing tests in `tests/git/commit-changes.test.ts` for `readCommitFile` `patchId`: a read returns a `patchId`; the service retains the returned section; a second read of the same file gives a new `patchId` and replaces the section; a History refresh that drops the listing drops the section (contract Δ3, Δ8). Depends on T010.
- [ ] T012 [P] Write failing tests in `tests/git/revert-write-kinds.test.ts` that drive `runRevert` with a bound that a test helper builds: a `write: bytes` path (the run re-reads the bytes, checks the SHA-256, and sends `fileReplace` `bytes`); a `write: delete` path after all writes (permanent `fileDelete`); a path whose entry stays as an index-part item (`indexPartOf` fallback); the outcome fold per `fileId` of data-model §9 for a rename with two paths; `started()` gives the marker `revert-files` for `history-revert-files` and `history-reset-files`, and `revert-lines` for `history-revert-lines` (contract Δ2). Use the 008 shell test double. Depends on T010.
- [ ] T013 Add `tests/git/revert-write-kinds.test.ts` to `tests/groups.json` `parallel`. Depends on T012.

### Implementation

- [ ] T014 Implement plan.md "Phases" WP2 changes in `src/git-service/revert.ts` (per-file `write`, the merged-bytes loop and the permanent-delete step after the D5a loop, the fold per `fileId`, `indexPartOf` fallback, `FileItem.entry` as a `Pick`, `prepareFiles` mode read only when staging, `targetFacts()` from `wholeFiles`), `src/git-service/multi-publish.ts`, `src/git-service/workbench-review.ts` (`REVERT_ACTIONS` gains the 3 actions; `started()` maps them to the 008 markers of contract Δ2; the context gains `commits: {entry, shown}`), `src/git-service/commit-changes.ts` (`patchId`, retained section), `src/git-service/commands.ts` (`merge-file --object-id --diff-algorithm=histogram`, `hash-object -w --stdin --path`, `hash-object -w --no-filters --stdin`, `check-attr` with `merge`, `ls-files -z --stage -v --` with paths, `config get --type=bool -z merge.renormalize`), and `src/git-service/session.ts` (the `commits` wiring). Depends on T011, T013.
- [ ] T015 WP2 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git` with every 008 suite `tests/git/revert-*.test.ts` green. Control mutation: fold `reverted` when any path of a file reverted; T012 must turn red. Depends on T014.

---

## Phase 4: WP3 — History revert service

**Agent**: implementer-xhigh. `src/git-service/history-revert.ts` is new. The dispatch of the 3 actions in `src/git-service/workbench-review.ts` belongs to this phase too, after WP2.

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T016 [P] [US1] Write failing oracle tests in `tests/git/history-revert-files.test.ts` (spec US1, SC-001, SC-002, SC-005): the P2 cases a to h2; the P4 settings (`autocrlf`, `eol=crlf`, `-text`, `ident`, `ident` with `autocrlf`); staged and unstaged edits far from the change (index and working sides separate, spec FR-013); added, deleted, and renamed rows; a binary file through the shortcuts; a root commit; merge parent 2; a commit outside HEAD (`outside`); 4 marked rows of mixed status; a set with an unchanged file. Depends on T015.
- [ ] T017 [P] [US2] Write failing oracle tests in `tests/git/history-revert-reset.test.ts` (spec US2, SC-003): modified and deleted files against `git checkout P -- path`; added and renamed files against `git restore --source=P --staged --worktree -- <old> <new>`; binary and CRLF files; a tracked file at a deleted path; the `local` and `later` plan lists; an added file above 1 MiB (size and last-write binding); a restored file in a missing folder, and an empty folder that stays after a delete (spec FR-038); a 1 GiB file (capability skip on low disk). Depends on T015.
- [ ] T018 [P] [US3] Write failing tests in `tests/git/history-revert-lines.test.ts` (spec US3, SC-004): the P3 cases i to x against the stated bytes and `git apply -R --index` of the sub-hunk on a copy; every hunk in turn equals the file revert; a repeat refuses `nothing-to-revert`; the `subHunk` refusals; status `R` refuses `rename`; the fit proof gives `MALFORMED_GIT_OUTPUT` on a forged patch. Depends on T015.
- [ ] T019 [P] Write failing tests in `tests/git/history-revert-refusal.test.ts` (SC-006): each reason of data-model §8 in the plan.md D7 order, with the index digest and every working byte unchanged; `shallow`; `merge-attribute`; `merge-renormalize`; `nested-repository`; an index folder and file conflict; letter-case names; a blocked rename back; `not-tracked`; `ident` with unstaged changes; a promisor clone with a missing object (`OBJECT_MISSING`); `encoding` (`working-tree-encoding`, spec FR-020); `size` for P, C, the index blob, or an unstaged working file above 1 MiB (spec FR-021); an unfinished merge and unmerged entries (spec FR-002); the 10,000-file limit; a multi-file set with one refused file refuses the whole set and lists the first 20 refused files in tree order (spec FR-034); the service log of each fixture holds no file content and no diff text (spec FR-049); the T010 `myers` and `histogram` fixture when it exists. Depends on T015.
- [ ] T020 [P] Write failing tests in `tests/git/history-revert-races.test.ts` (SC-007, SC-008) with `revertCheckpoint`: a file, index entry, HEAD, attribute, or "Compare with" change between the review and the run; an edit at the before-index checkpoint; a `patchId` from an older read; an interrupt between the index part and the working part (spec FR-039); Cancel during the working part, with the outcome from a fresh read (spec FR-040); a token after 60 s. Depends on T015.
- [ ] T021 Add the files of T016 to T020 to `tests/groups.json` (`parallel`, or `serial` with a reason). Depends on T016 to T020.

### Implementation

- [ ] T022 [US1] Implement action 1 (`history-revert-files`) in `src/git-service/history-revert.ts` and its dispatch in `src/git-service/workbench-review.ts`: data-model §5.1 and §5.3, plan.md D3, D4, D7, and D8, and the object rewrite before the publication (plan.md invariant 6). Depends on T021.
- [ ] T023 [US2] Implement action 2 (`history-reset-files`) in `src/git-service/history-revert.ts`: data-model §5.2, plan.md D6. Depends on T022.
- [ ] T024 [US3] Implement `history-revert-lines` in `src/git-service/history-revert.ts`: data-model §6, plan.md D5. Depends on T023.
- [ ] T025 Implement the remaining refusals and race checks in `src/git-service/history-revert.ts` until T019 and T020 pass. Depends on T024.
- [ ] T026 WP3 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git`. Run the control mutations of plan.md D13, one at a time, and record each red result in research.md R7: 1 (swap ours and theirs), 2 (exit 1 as clean), 3 (skip the round-trip proof, mixed-EOL fixture), 4 (`--batch --filters` header size, `autocrlf` fixture), 5 (delete an added file that was edited later), 6 (skip the review status re-read, edit at the before-index checkpoint), 7 (drop the `patchId` check), and 10 (drop `--diff-algorithm=histogram`, only with a T010 fixture; else record it as unverified). Depends on T025.

---

## Phase 5: WP4 — Rust gate

**Agent**: implementer. `Local: Rust`. No dependency on WP1 to WP3.

- [x] T027 [P] Write a failing cargo unit test in `src-tauri/src/process_requests.rs`: `fileDelete` `permanent` under a `started` marker `Mutation::RevertFiles` passes the gate; under `Mutation::RevertLines` it gets `INVALID_REQUEST`; `recycle` under `RevertFiles` gets `INVALID_REQUEST`. `Local: Rust`. Depends on nothing.
- [x] T028 Implement the gate in `src-tauri/src/process_requests.rs` (the `fileDelete` marker check accepts `Mutation::DeleteFiles` or `Mutation::RevertFiles`; `recycle` keeps `DeleteFiles` only, contract Δ6). Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` and `cargo check --locked --manifest-path src-tauri/Cargo.toml`. Control mutation 8: revert the gate; T027 must turn red. `Local: Rust`. Depends on T027.

---

## Phase 6: WP5 — frontend

**Agent**: frontend-implementer (preloads `vercel-react-best-practices` and `web-design-guidelines`). Depends on T008 and the mockup T004.

### Probe

- [ ] T029 Probe research.md R6 "The History view always holds a current `snapshotId`": read `src/frontend/app/Workbench.tsx` and the History dock, and write a failing DOM test in `tests/contracts/history-revert-keys.test.tsx` for R in History while a workspace read runs. Record the result in research.md R7. When the snapshot can be stale or absent, the renderer shows the 008 busy state and sends no review until the read ends; record this rule in plan.md D10. Depends on T008, T004. Agent: investigator reads, frontend-implementer writes.

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T030 [P] Write failing tests in `tests/contracts/shortcuts-012.test.ts`: `scopedAction` gives `revertCommitChange` for R and `resetToParent` for Shift+R in the new scope `commitFileList`; R in scope `diff` keeps `revertLines`; a composing event gives null; each new `KEYS` entry has its `aria` and `text`. Depends on T029.
- [ ] T031 [P] [US1] Add failing tests to `tests/contracts/history-revert-keys.test.tsx`: R and Shift+R in the file list with marks and without; R in the History diff with lines, with a hunk, and with neither ("No hunk is selected."); a held R; IME composition; an editable field; a folder row; Ctrl+click, Shift+click, Shift+Up, and Shift+Down marks. Depends on T029.
- [ ] T032 [P] [US1] Write failing tests in `tests/contracts/history-revert-menus.test.tsx`: the row menu by right click, Shift+F10, and the Menu key; the destructive group with both items and their keys; the unavailable reasons (unfinished operation, unmerged entries, submodule, link, type, shallow); the hunk "More actions" group with "Revert hunk…" and "Revert <n> lines…"; no hunk action for added, deleted, and renamed files; no item in the commit details or the Commit view (spec FR-005); each item has a tooltip with its key, an accessible name, and visible focus (spec FR-044). Depends on T029.
- [ ] T033 [P] [US2] Write failing tests in `tests/contracts/history-revert-confirm.test.tsx` (SC-009): the modal texts of plan.md D11 from each plan field (`parent`, `outside`, `added`, `deleted`, `renamed`, `local`, `later`, more than 20 paths); Cancel has the first focus; Enter right after the open, Escape, and Cancel change nothing; focus returns to the opener; the refusal texts by reason; the result texts in the status region (spec FR-047); the modal is an alert dialog; after a run, Changes refreshes, and the History selection, "Compare with", and the list focus stay (spec FR-042); the line selection clears on success. Depends on T029.
- [ ] T034 Flip the old tests on purpose: `tests/contracts/revert-keys.test.tsx` "R in the History diff does nothing" now expects the 012 review; `tests/contracts/inspection-history.test.tsx` "PatchView gets no hunk action and no line selection" now expects the hunk action and the line selection; `tests/contracts/shortcuts-005.test.ts` key loop includes the scope `commitFileList`. Depends on T029.
- [ ] T035 Add the files of T030 to T033 to `tests/groups.json` `parallel`. Depends on T030 to T034.

### Implementation

- [ ] T036 Move the pure mark calculation from `src/frontend/changes/ChangesPane.tsx` into `markIds()` in `src/frontend/changes/file-tree.ts`, and use it in `ChangesPane.tsx`. The existing Changes list tests stay green. Depends on T035.
- [ ] T037 [P] Implement the scope `commitFileList` with `revertCommitChange` (R) and `resetToParent` (Shift+R) in `src/frontend/keyboard/shortcuts.ts`. Depends on T035.
- [ ] T038 [P] Implement the texts of plan.md D11 in `src/frontend/history/history-revert-text.ts` (new). Depends on T035.
- [ ] T039 Implement plan.md D10 in `src/frontend/history/CommitChanges.tsx` (multi-select with `markIds()`, the row menu with `ActionMenu`, `PatchView` `hunkAction`, `lines`, and `onLines`, `pickLines(…, "unstage", change)`, the `AlertConfirm` modals), `src/frontend/app/Workbench.tsx` (the `revert` prop with `trackRevertReview` and `trackRevertRun`), and `src/frontend/trust/ask.ts` (the 3 actions). Depends on T036, T037, T038.
- [ ] T040 WP5 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:fast`. Control mutation 9: let Enter activate the danger button; T033 must turn red. Depends on T039.

---

## Phase 7: WP6 — packaged tests through an app-folder copy

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T026, T028, T040.

- [ ] T041 Probe research.md R6 "A copied app folder runs without an install": run `bun run package` (it builds the installer and does not install it), copy `arbareto.exe` and its service sidecar from `src-tauri/target/x86_64-pc-windows-msvc/release/` into a scratch folder under `%LOCALAPPDATA%`, and start it with `ARBARETO_PROFILE_ROOT` set. Record whether the service sidecar starts, as `OBSERVATION T041`, in research.md R7. Check the uninstall entry and the SHA-256 of the installed `arbareto.exe` before and after: both stay unchanged. `Local: package`. Depends on T026, T028, T040.
- [ ] T042 Write failing tests in `tests/windows/installed-app.test.ts` for a new `readAppFolder()` in `tests/windows/installed-app.ts`: with `ARBARETO_APP_DIR` set, it returns `{installLocation: "\"<dir>\"", mainBinaryName: "arbareto.exe"}` for `findInstalledApp(read)`; without it, `readUninstallEntry` applies. `findInstalledApp` keeps its `%LOCALAPPDATA%` check and prints `ORIGIN` with the SHA-256. A folder outside `%LOCALAPPDATA%` refuses `OUTSIDE_LOCALAPPDATA`. Depends on T041.
- [ ] T043 Fix the budgets: present plan.md "Budgets" B1 to B8 to the user before any measurement. Record the fixed values in spec.md SC-010 and plan.md "Budgets", and the approval in research.md R7 (constitution VII). Depends on T041.
- [ ] T044 Implement `readAppFolder()` in `tests/windows/installed-app.ts` (reuse the `read` parameter of `findInstalledApp`; no new seam). Depends on T042.
- [ ] T045 [P] Write `tests/windows/history-revert-packaged.test.ts` through `findInstalledApp(readAppFolder)`, `ARBARETO_PROFILE_ROOT`, CDP, and UIA, with no OS input: R, Shift+R, and the menus by right click, Shift+F10, and the Menu key; the modal focus; Enter right after the open; the three actions on a fixture repository; a file in use (008 FR-041 text); text sizes 150% and 225% and a contrast theme (SC-012). Depends on T044.
- [ ] T046 [P] Write `tests/windows/history-revert-perf.test.ts` with the T043 budgets and the 008 method (research R12 of 008): busy state, confirmation, merged files, run at 1, 100, 1,000, and 10,000 files, Cancel, memory, and one 1 GiB reset; the 001 SC-005 input targets during every review and run (spec FR-048). Depends on T043, T044.

---

## Phase 8: WP7 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T026, T028.

- [ ] T047 [US4] Write `tests/wsl/history-revert-wsl.test.ts` on `tests/wsl/workbench-wsl-harness.ts` in `Ubuntu-26.04` (spec US4, SC-011): the fixtures of T016 to T018 with the oracles and the hashes inside the distro; mode 0755 kept; another distro user's file refuses `owner`; `core.sharedRepository` refuses `shared-repository`; a delete through the WSL `delete` mode; the mode bits, the owner, and the link count of each written file. Add the file to `tests/groups.json` `serial` with the reason "WSL revert in the distro". Depends on T026, T028.

---

## Phase 9: Review, qualification runs, converge, and analyze

- [ ] T048 Independent review: dispatch `reviewer` on the WP1 to WP7 diff. It runs `ponytail-review` and a manual correctness, security, and heuristics review with explicit safety scrutiny of the destructive paths, plus `web-design-guidelines` for the UI diff. Record the findings, causes, remedies, and unverified claims in research.md R7. Fix CRITICAL and HIGH findings before T049. Depends on T040, T046, T047.
- [ ] T049 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder under `%LOCALAPPDATA%` as T041 recorded it, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for `tests/windows/history-revert-packaged.test.ts`, `tests/windows/history-revert-perf.test.ts`, and the 008 packaged tests. Each run prints `ORIGIN` with the SHA-256. Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged. Record the results in research.md R7. `Local: package`. Depends on T048. Agent: scout.
- [ ] T050 WSL run: `bun run test:all` serial group with `tests/wsl/history-revert-wsl.test.ts` and the 008 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T048. Agent: scout.
- [ ] T051 Run `/speckit-converge` for 012 with `SPECIFY_FEATURE_DIRECTORY=specs/012-revert-from-history` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T049, T050.
- [ ] T052 Run `/speckit-analyze` for 012 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T051.

---

## Dependencies and parallel work

- WP0 (T001 to T005) blocks everything. T004 (mockup) blocks WP5 only.
- WP1 (T006 to T008) blocks WP2 and WP5.
- WP2 (T009 to T015) blocks WP3.
- WP3 (T016 to T026) blocks WP6 and WP7.
- WP4 (T027, T028) runs beside WP1 to WP3. It blocks WP6 and WP7.
- WP5 (T029 to T040) runs beside WP2 and WP3 after T008 and T004. It blocks WP6.
- WP6 (T041 to T046) and WP7 (T047) block Phase 9.
- Parallel groups: T011 and T012; T016 to T020; T027 beside WP1 to WP3; T030 to T033; T037 and T038; T045 and T046.
- WSL tasks (T047, T050) and packaged runs (T049) run alone on the host.
- `tests/groups.json`: T006, T009, T013, T021, T035, and T047 each add lines. When two work packages run at the same time, the orchestrator merges these one-line additions. Otherwise run them in sequence.

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001, SC-013 (authoritative facts only) | T009, T019, T048 |
| FR-002, FR-003 (mutation block, no repository program) | T019, T032 |
| FR-004, FR-009 (commit, parent, root, outside, shallow, path list) | T016, T019, T022, T033 |
| FR-005, FR-022, FR-044 to FR-047 (placement, keys, menus, accessibility, modal) | T004, T030 to T034, T036 to T039, T045 |
| FR-006 to FR-008 (review, confirmation, run checks, expiry) | T014, T020, T022, T033 |
| FR-010 to FR-023 (action 1) | T016, T019, T022, T025 |
| FR-024 to FR-028 (action 2) | T017, T023, T033 |
| FR-029 to FR-033 (hunks and lines) | T018, T024, T031, T032, T039 |
| FR-034, FR-035 (several files) | T012, T014, T019 |
| FR-036, FR-037, FR-050, FR-051 (refusals) | T009, T010, T019, T025 |
| FR-038 to FR-041 (write safety, outcomes, texts) | T012, T014, T017, T020, T033, T038 |
| FR-042 (refresh and focus) | T033, T039 |
| FR-043, SC-011 (WSL) | T047, T050 |
| FR-048, SC-010 (budgets) | T043, T046, T049 |
| FR-049 (logs) | T019 |
| SC-001 to SC-008 (Git results and safety) | T016 to T020, T026 |
| SC-009, SC-012 (confirmation, keyboard, contrast, text size) | T033, T045, T049 |

## Implementation strategy

- MVP: US1 (action 1 for files) through WP1, WP2, WP3 T016 and T022, WP4, and WP5. Then US2, US3, and US4.
- Keep the 008 suites green at every step. The WP2 refactor of the 008 run loop is the main risk.
