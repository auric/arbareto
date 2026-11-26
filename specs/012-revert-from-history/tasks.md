---

description: "Task list for the Revert from History feature"
---

# Tasks: Revert from History

**Input**: Design documents from `specs/012-revert-from-history/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Scope update** (2026-11-25): spec Session 2026-11-25 (scope) adds action 3 (cherry-pick files, hunks, and lines) and action 4 (reset to this commit's version). Tasks T053 to T066 and the grown texts of earlier tasks cover them. Run order (scope decision 7): T053 to T058 first, then WP2, WP3, WP5, WP6, and WP7.

**Tests**: The spec (SC-001 to SC-013) and plan.md D13 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe of research.md R6 comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0 with WPd0, Phase 2 is WP1 with WPd1, and Phases 3 to 8 are WP2 to WP7. Phase 9 holds the review, the qualification runs, the converge, and the analyze. Story tasks carry `[USn]` labels. WP4 has no dependency, so it can run beside WP1 to WP3.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US6).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T003 and T054 hold the only edits of `specs/001-desktop-qualification/` to `specs/011-remote-branch-delete/` and `docs/project-brief.md`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D13): `git revert --no-commit [-m N] C` on a clean copy; for dirty fixtures, two copies (index state committed and reverted, working state committed and reverted); `git checkout P -- path`; `git restore --source=P --staged --worktree -- <old> <new>`; `git apply -R --index` of the sub-hunk. Forward oracles (plan.md D13): `git cherry-pick --no-commit [-m N] C` on a clean copy (two copies for dirty fixtures); `git apply --index` of the sub-hunk where at least 3 unchanged context lines surround the change; `git checkout C -- <path>`; `git restore --source=C --staged --worktree -- <path>`. Tests compare index bytes through `ls-files --stage -z` and working bytes by SHA-256. Fixtures build bytes with `printf` or Bun writes, never `sed -i` (research.md R2 P7).
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-013).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed 0.1.5 package.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, and mockup

**Agent**: implementer (T001 to T003, T005, T053, T054); frontend-implementer with the `arbareto-ux` skill, no code (T004, T066); a separate agent runs `/speckit-analyze` (T055).

- [x] T001 Write `specs/012-revert-from-history/plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, and `quickstart.md` from the plan design and the main-session decisions of 2026-11-25 (local scratch). Put the Git probe facts with the versions, the Git Extensions comparison, the decisions, and the review object-write invariant change into research.md R1 to R5. Depends on nothing.
- [x] T002 Align `specs/012-revert-from-history/spec.md` with plan.md: Shift+R for action 2, the FR-018 rename refusal with unstaged changes, the `shallow` reason, FR-050 (`merge` attribute) and FR-051 (`merge.renormalize`), and the missing refusal texts. Record each change in "Session 2026-11-25 (plan)". Mark the Shift+R key and all texts as pending the user's mockup review. Depends on T001.
- [x] T003 Add the plan.md D14 notes "Superseded in part by 012 (2026-11-25): …" at the end of each cited line, and change no test file: `specs/005-inspection-file-actions/spec.md:338` and `:391` (FR-014); `specs/005-inspection-file-actions/contracts/operations.md:52` (Δ3 `readCommitFile` result), `:255` (Δ6 `fileDelete` rules), and `:296` (Δ8); `specs/008-discard-changes/spec.md:33`, `:161`, `:193`, and `:229` (FR-006); the reference fix and a note at `specs/008-discard-changes/spec.md:217` (005 `spec.md:266` becomes `spec.md:338`); `specs/008-discard-changes/contracts/operations.md:28` (Δ3), `:49` (run result), `:74` (Δ6), and `:102` (Δ9); `specs/001-desktop-qualification/contracts/operations.md:893`; `docs/project-brief.md:49` and `:54`. Depends on T001.
- [x] T004 Build the mockup through the `arbareto-ux` skill: the History file-list row menu with the "Copy path" group and the destructive group (R), the multi-select marks, the hunk "More actions" group, the three modals with the action 2 `local` and `later` lists, the refusal states of plan.md D11, and the results, in the light theme (boards 1 to 9). Present it to the user. Record the user's answer in spec.md Clarifications and plan.md D11. The user approved boards 1 to 9 on 2026-11-25 ("i am ok with design", spec Session 2026-11-25 (scope)). In the same reply, the user accepted the defaults list, which holds the Shift+R key. No board shows Shift+R or the progress states. plan.md D11 lists the texts that the boards show. T066 holds Shift+R, the progress states, the pending texts, the dark theme, the forced-colors theme, the full menu, and the forward items and modals. Depends on T002.
- [x] T005 Run `/speckit-analyze` for 012 with `SPECIFY_FEATURE_DIRECTORY=specs/012-revert-from-history` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 012 documents. Depends on T001 to T003.

### WPd0: forward direction documents (scope session 2026-11-25)

- [x] T053 Apply the forward-direction delta design (local scratch, sections 1 to 7 and the decisions of section 9) to `specs/012-revert-from-history/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, and `tasks.md`: FR-052 to FR-066, the changed FRs and SCs, User Stories 5 and 6, the mirrored "rename already reverted" row, the mode wording of data-model §5.1, the action 2 no-write rule, tasks T053 to T066, and the grown task texts. Record the mockup approval and the scope request in spec.md "Session 2026-11-25 (scope)". Depends on T005.
- [x] T054 Extend the "Superseded in part by 012" notes for actions 3 and 4, and change no test file: `specs/005-inspection-file-actions/spec.md:338`, `specs/008-discard-changes/spec.md:193`, `specs/008-discard-changes/contracts/operations.md:28`, and `docs/project-brief.md:49` and `:54`. `specs/010-commit-menu/spec.md:169` stays unchanged. Depends on T053.
- [ ] T055 Run `/speckit-analyze` for 012 with `SPECIFY_FEATURE_DIRECTORY=specs/012-revert-from-history` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 012 documents. Depends on T053, T054.
- [ ] T066 Build the follow-up boards through the `arbareto-ux` skill: the dark theme and the forced-colors theme of the approved boards, the full row menu with all four file actions (R, S, Shift+R, Shift+S), the progress states, the forward hunk items, and the action 3, forward hunk, forward lines, and action 4 modals with their refusals and results. Redraw board 7(b): the binary text of spec FR-019 is a status-bar review refusal, not a menu reason. Show the board 7(b) change to the user next to the approved board. Show every text of plan.md D11 "Not shown (pending the user's review)". Put these items on the user-review list: the board 7(b) change; the Shift+R key on a board; each pending text, with the folder texts of spec FR-045 for S, Shift+R, and Shift+S and the action 3 `binary` text of spec FR-059; the approved binary text of spec FR-019, which lacks "Arbareto changed nothing."; the S and Shift+S keys; and the action 4 delete above 1 MiB, which binds only the size and the last-write time (contract gaps). Present them to the user. Record the answers in spec.md Clarifications and plan.md D11. This task is no approval gate: WP5 does not wait for it. Depends on T053.

---

## Phase 2: WP1 — contracts

**Agent**: implementer.

- [x] T006 Write failing contract tests in `tests/contracts/history-revert-contract.test.ts` and the vectors `tests/vectors/valid/history-revert-*.json` and `tests/vectors/invalid/history-revert-*.json`. Cover the 3 payloads of data-model §1 (1 to 10,000 unique `fileIds`, `hunk` at least 0, ascending `lines`), the 3 plans of data-model §7 (`parent`, `outside`, `local`, `later`), `RevertRun` with `fileId` items for the 012 actions (data-model §9), `readCommitFile` `patchId`, the new reasons of contract Δ9 in `REVERT_FILE_REASONS` and `WORKBENCH_UNAVAILABLE_REASONS`, and the invalid vectors of contract Δ10. Add the file to `tests/groups.json` `parallel`. Depends on T005.
- [x] T007 Implement the contracts in `src/contracts/envelope.ts` and `src/contracts/errors.ts`, then run `bun run export:schemas` for `src/contracts/schemas/`. The marker actions in `src/contracts/channel.ts` stay unchanged (contract Δ2). Depends on T006.
- [x] T008 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, and `bun run test:fast`. Control mutation: remove `history-revert-lines` from the action enum in `envelope.ts`; `test:contracts` must turn red. Depends on T007. Done in d688072d. Evidence: the WP1 report recorded the control mutation. `history-revert-lines` was removed from `HISTORY_REVERT_ACTIONS` in `envelope.ts`, and 3 tests failed. After the restore, the tests were green. The T058 green runs also covered the T006 suite.

### WPd1: forward direction contracts

- [x] T056 Write failing contract tests in `tests/contracts/history-pick-contract.test.ts` and the vectors `tests/vectors/valid/history-pick-*.json` and `tests/vectors/invalid/history-pick-*.json`: the payloads of `history-cherry-pick-files`, `history-reset-to-commit-files`, and `history-cherry-pick-lines` (data-model §1, no direction field); `HistoryRevertFilesPlan` and `HistoryRevertLinesPlan` for the forward actions; `HistoryResetCommitPlan` (data-model §7: first paths, `deleted + renamed <= count`, `unchanged < count`, no `added` and no `later`); the run result with `fileId` items, one file for `history-cherry-pick-lines`, and `revert-changed`; `WORKBENCH_ACTIONS` gains the 3 names, and `WORKBENCH_STARTED_ACTIONS` does not; `WORKBENCH_TRUST` gives null. Add the file to `tests/groups.json` `parallel`. Depends on T008, T053.
- [x] T057 Implement contract Δ1 to Δ3 for the forward actions in `src/contracts/envelope.ts`, `src/contracts/channel.ts`, and `src/frontend/trust/ask.ts`, then run `bun run export:schemas`. Depends on T056.
- [x] T058 WPd1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, and `bun run test:fast`. Control mutation: remove `history-cherry-pick-lines` from the run-action enum in `envelope.ts`; `test:contracts` must turn red, then green after the restore. Depends on T057.

---

## Phase 3: WP2 — service foundation and the 008 run-loop refactor

**Agent**: implementer-xhigh. The 008 git and contract suites stay the gate.

### Probes (write first)

- [x] T009 Write the Git probes in `tests/git/history-revert-facts.test.ts` on the selected Git: the `merge-file --object-id` exits of research.md R2 P1 (clean, 1 and 2 conflicts, binary 255, bad option 129); the `cat-file --batch --filters` header trap of P4 with `autocrlf` and `ident`; whether `update-index --index-info` accepts an entry whose object is missing; an oracle fixture with `merge.renormalize=true` (merge-file result against `git revert --no-commit`); a fixture with a `merge=union` attribute (merge-file result against `git revert --no-commit`); a search for a fixture where `--diff-algorithm=myers` and `histogram` give different exits. Forward rows (research.md R6): `merge-file` with base P and theirs C against `git cherry-pick --no-commit`, also with a dirty index (two copies); an add/add case; a directory rename; `git restore --source=C --staged --worktree` that deletes a path; the chmod mode rule (Git keeps ours); a partial pick on ours = C. Binary row (plan.md D7): the numstat-versus-`diff`-attribute probe only. Run `commitNumstatArgs` on a binary file and on a text file, each with `-diff`, with `diff=<driver>`, and without the attribute, and record the numstat counts. Add the file to `tests/groups.json` `parallel`. Depends on T008, T058. Done in e2966179. Evidence: the probes ran on Windows (13 pass, 0 fail) and in `Ubuntu-26.04` (12 pass, 0 fail); research.md R7 holds the `OBSERVATION` lines. Deviation: the binary row did not run in WP2; T067 runs it.
- [x] T010 Fact gate: run T009 on Windows and in `Ubuntu-26.04`. Copy every `OBSERVATION` line into research.md R7 (new) with the date and the versions. Update research.md R6. When the `merge.renormalize` fixture equals `git revert`, record the fixture and ask the user before plan.md drops FR-051. When `update-index` accepts a missing object, keep the run rewrite of plan.md invariant 6 as the guard. When a `myers` and `histogram` fixture exists, give it to T019 for control mutation 10. Then run `/speckit-analyze`. Depends on T009. Agent: scout runs, implementer edits. Done in e2966179 and the 2026-11-26 doc pass. Evidence: research.md R7 "T010 Git fact gate". The `merge.renormalize` fixture differs from `git revert`, so FR-051 stays. `update-index` accepts a missing object, so the invariant 6 rewrite stays the guard. Trial 15 is the `myers` and `histogram` fixture for T019. R6 holds the results. A separate agent runs `/speckit-analyze` after the doc pass.

### Tests (write first)

- [x] T011 [P] Write failing tests in `tests/git/commit-changes.test.ts` for `readCommitFile` `patchId`: a read returns a `patchId`; the service retains the returned section; a second read of the same file gives a new `patchId` and replaces the section; a History refresh that drops the listing drops the section (contract Δ3, Δ8). Depends on T010. Done in e2966179. Evidence: the tests are green in the `test:git` run of T015. Deviation: the test was written after the code, not before it. Its red run was a crash, not a failed assert.
- [x] T012 [P] Write failing tests in `tests/git/revert-write-kinds.test.ts` that drive `runRevert` with a bound that a test helper builds: a `write: bytes` path (the run re-reads the bytes, checks the SHA-256, and sends `fileReplace` `bytes`); a `write: delete` path after all writes (permanent `fileDelete`); a path whose entry stays as an index-part item (`indexPartOf` fallback); the outcome fold per `fileId` of data-model §9 for a rename with two paths; `started()` gives the marker `revert-files` for `history-revert-files`, `history-reset-files`, `history-cherry-pick-files`, and `history-reset-to-commit-files`, and `revert-lines` for `history-revert-lines` and `history-cherry-pick-lines` (contract Δ2). Use the 008 shell test double. Depends on T010. Done in e2966179. Evidence: the T015 runs and the T015 control mutation.
- [x] T013 Add `tests/git/revert-write-kinds.test.ts` to `tests/groups.json` `parallel`. Depends on T012. Done in e2966179.

### Implementation

- [x] T014 Implement plan.md "Phases" WP2 changes in `src/git-service/revert.ts` (per-file `write`, the merged-bytes loop and the permanent-delete step after the D5a loop, the fold per `fileId`, `indexPartOf` fallback, `FileItem.entry` as a `Pick`, `prepareFiles` mode read only when staging, `targetFacts()` from `wholeFiles`), `src/git-service/multi-publish.ts`, `src/git-service/workbench-review.ts` (`REVERT_ACTIONS` gains the 6 actions; `started()` maps them to the 008 markers of contract Δ2; the context gains `commits: {entry, shown}`), `src/git-service/commit-changes.ts` (`patchId`, retained section), `src/git-service/commands.ts` (`merge-file --object-id --diff-algorithm=histogram`, `hash-object -w --stdin --path`, `hash-object -w --no-filters --stdin`, `check-attr` with `merge`, `ls-files -z --stage -v --` with paths, `config get --type=bool -z merge.renormalize`), and `src/git-service/session.ts` (the `commits` wiring). Depends on T011, T013. Done in e2966179.
- [x] T015 WP2 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git` with every 008 suite `tests/git/revert-*.test.ts` green. Control mutation: fold `reverted` when any path of a file reverted; T012 must turn red. Depends on T014. Done in e2966179. Evidence: `test:git` 3032 pass, 0 fail, 26 skip in 146 files; `test:contracts` 7180 pass, 0 fail. The control mutation (fold on any path) turned T012 red with 4 pass and 1 fail. After the restore, it was green. The 008 WSL revert suites did not run after WP2; T026 runs them.

---

## Phase 4: WP3 — History revert service

**Agent**: implementer-xhigh. `src/git-service/history-revert.ts` is new. The dispatch of the 6 actions in `src/git-service/workbench-review.ts` belongs to this phase too, after WP2.

### Probe

- [ ] T067 Run the T009 binary row that WP2 did not run: in `tests/git/history-revert-facts.ts`, run `commitNumstatArgs` and `merge-file` on a binary file and on a text file, each with `-diff`, with `diff=<driver>`, and without the attribute. Print the numstat counts and the `merge-file` exit as `OBSERVATION T067` lines on Windows and in `Ubuntu-26.04`. The facts files are already in `tests/groups.json`. Record the lines in research.md R7 and update research.md R6. The plan.md D7 rule gives `binary` only when numstat gives `-` and `diff` is `unspecified`. When the probe shows another way to mislabel a file, plan.md D7 needs a `-text` or content proof for the binary text, or the row falls back to `cannot-merge`. Depends on T015. Agent: implementer writes; scout runs the WSL case.

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T016 [P] [US1] Write failing oracle tests in `tests/git/history-revert-files.test.ts` (spec US1, SC-001, SC-002, SC-005): the P2 cases a to h2; the P4 settings (`autocrlf`, `eol=crlf`, `-text`, `ident`, `ident` with `autocrlf`); staged and unstaged edits far from the change (index and working sides separate, spec FR-013); added, deleted, and renamed rows; a binary file through the shortcuts; a root commit; merge parent 2; a commit outside HEAD (`outside`); 4 marked rows of mixed status; a set with an unchanged file. Depends on T015.
- [ ] T017 [P] [US2] Write failing oracle tests in `tests/git/history-revert-reset.test.ts` (spec US2, SC-003): modified and deleted files against `git checkout P -- path`; added and renamed files against `git restore --source=P --staged --worktree -- <old> <new>`; binary and CRLF files; a tracked file at a deleted path; the `local` and `later` plan lists; an added file above 1 MiB (size and last-write binding); a restored file in a missing folder, and an empty folder that stays after a delete (spec FR-038); a 1 GiB file (capability skip on low disk). Depends on T015.
- [ ] T018 [P] [US3] Write failing tests in `tests/git/history-revert-lines.test.ts` (spec US3, SC-004): the P3 cases i to x against the stated bytes and `git apply -R --index` of the sub-hunk on a copy; every hunk in turn equals the file revert; a repeat refuses `nothing-to-revert`; the `subHunk` refusals; status `R` refuses `rename`; the fit proof gives `MALFORMED_GIT_OUTPUT` on a forged patch; a hunk on a file with a `merge` attribute and a later change that needs `merge-file` refuses `merge-attribute` (spec FR-050). Depends on T015.
- [ ] T019 [P] Write failing tests in `tests/git/history-revert-refusal.test.ts` (SC-006): each reason of data-model §8 in the plan.md D7 order, with the index digest and every working byte unchanged; the D7 order of the proofs: the round-trip proof refuses `line-endings` before the merge step runs, and the check-in proof runs only after the merge results; a line review on a file with a `merge` attribute whose selected change is already reverted refuses `nothing-to-revert`, not `merge-attribute` (spec FR-050); `shallow`; `merge-attribute`; `merge-renormalize`; `nested-repository`; an index folder and file conflict; letter-case names; a blocked rename back; `not-tracked`; `ident` with unstaged changes; a promisor clone with a missing object (`OBJECT_MISSING`); `encoding` (`working-tree-encoding`, spec FR-020); `size` for P, C, the index blob, or an unstaged working file above 1 MiB (spec FR-021); an unfinished merge and unmerged entries (spec FR-002); the 10,000-file limit; a multi-file set with one refused file refuses the whole set and lists the first 20 refused files in tree order (spec FR-034); the service log of each fixture holds no file content and no diff text (spec FR-049); the T010 `myers` and `histogram` fixture (research.md R7, `algorithms.verdict-differs`); an added file without an index entry and with a file on disk refuses `untracked` (spec FR-016); a binary row with a later change refuses `binary` (spec FR-019); binary content with `-diff` gives `cannot-merge`; binary content with `diff=<driver>` gives `cannot-merge`; a text file with `-diff` completes normally (the T067 probe decides these three cases); `*.png binary` unchanged since C: the revert succeeds (spec FR-050); `*.png binary` changed since C: `merge-attribute`; a numstat output without the record of the row gives `MALFORMED_GIT_OUTPUT`; a repository-program fixture (spec FR-003) with a hook, a `core.fsmonitor` command, and a textconv driver that each write a marker file: a hook and a textconv driver that 012 does not refuse give a completed action, and a `post-index-change` hook and the monitor setting give their D7 refusal; in each case no marker file appears. Depends on T015, T067.
- [ ] T020 [P] Write failing tests in `tests/git/history-revert-races.test.ts` (SC-007, SC-008) with `revertCheckpoint`: a file, index entry, HEAD, attribute, or "Compare with" change between the review and the run; an edit at the before-index checkpoint; a `patchId` from an older read; an interrupt between the index part and the working part (spec FR-039); Cancel during the working part, with the outcome from a fresh read (spec FR-040); a token after 60 s; a `merge` attribute added between the review and the run gives `STALE_REVIEW` with `revert-changed`, because the run collects all facts and compares the bound with `Bun.deepEquals` before any refusal (plan.md D7); one stale fixture for each forward action (`history-cherry-pick-files`, `history-reset-to-commit-files`, `history-cherry-pick-lines`). Depends on T015.
- [ ] T059 [P] [US5] Write failing oracle tests in `tests/git/history-pick-files.test.ts` (spec FR-052 to FR-059, SC-001, SC-002, SC-005): the mirror of the P2 cases a to h2; the P4 settings; add/add; modify/delete; a root commit; merge parent 2; an already applied change; a later chmod; staged and unstaged edits far from the change (two copies); a renamed row (spec FR-058): the merge at the old path, the delete of the old path, the write of the new path, and `size` when the old path is above 1 MiB; a binary file (spec FR-059) whose current content equals P gets C, one that equals C refuses `nothing-to-revert`, and one with a third content refuses `binary`; a commit in the history of HEAD whose change a later commit reverted. Depends on T015.
- [ ] T060 [P] [US6] Write failing oracle tests in `tests/git/history-reset-commit.test.ts` (spec FR-063 to FR-065, SC-003): `M`, `A`, `D`, and `R` rows (the old path stays unchanged); binary; CRLF; `ident`; `working-tree-encoding`; a `D` file above 1 MiB; a missing folder; a nested `.git`; letter case; the no-write refusal of action 4 and of action 2. Depends on T015.
- [ ] T061 [P] [US5] Write failing tests in `tests/git/history-pick-lines.test.ts` (spec FR-062, SC-004): the mirror of the P3 cases i to x; a partial selection on ours = C; a pick of every hunk in turn equals the whole-file pick; the fit proof gives `MALFORMED_GIT_OUTPUT` on a forged patch; the `A`, `D`, and `R` refusals. Depends on T015.
- [ ] T062 [P] Write failing tests in `tests/git/history-pick-refusal.test.ts` (SC-006): each forward reason in the plan.md D7 order, with the index digest and every working byte unchanged; `*.png binary` unchanged since P: the cherry-pick succeeds through the shortcut (spec FR-050, FR-059); `*.png binary` changed since P: `merge-attribute`; a forward line review on a file with a `merge` attribute whose selected change is already applied refuses `nothing-to-revert`, not `merge-attribute`; the service log of each fixture holds no file content and no diff text (spec FR-049); the T019 repository-program fixture for actions 3 and 4 and forward lines, with no marker file in each case (spec FR-003). Depends on T015.
- [ ] T021 Add the files of T016 to T020 and T059 to T062 to `tests/groups.json` (`parallel`, or `serial` with a reason). Depends on T016 to T020, T059 to T062.

### Implementation

- [ ] T022 [US1] Implement action 1 (`history-revert-files`) in `src/git-service/history-revert.ts` and its dispatch in `src/git-service/workbench-review.ts`: data-model §5.1 and §5.3, plan.md D3, D4, D7, and D8, and the object rewrite before the publication (plan.md invariant 6), and the `commitNumstatArgs` read of the exit-255 rows with the `diff` attribute condition for the `binary` refusal (plan.md D7, contract Δ3). Depends on T021.
- [ ] T023 [US2] Implement action 2 (`history-reset-files`) in `src/git-service/history-revert.ts`: data-model §5.2, plan.md D6. Depends on T022.
- [ ] T024 [US3] Implement `history-revert-lines` in `src/git-service/history-revert.ts`: data-model §6, plan.md D5. Depends on T023.
- [ ] T063 [US5] Implement action 3 (`history-cherry-pick-files`) in `src/git-service/history-revert.ts` and its dispatch: data-model §5.4, plan.md D3 and D3a, the mirrored "rename already reverted" row of data-model §5.1, and the `binary` rule of plan.md D7 (spec FR-059). Depends on T024.
- [ ] T064 [US6] Implement action 4 (`history-reset-to-commit-files`) and the action 2 no-write rule in `src/git-service/history-revert.ts`: data-model §5.2 and §5.5, plan.md D6 and D6a. Depends on T063.
- [ ] T065 [US5] Implement `history-cherry-pick-lines` in `src/git-service/history-revert.ts`, with the `A` refusal in `subHunk(…, "stage")` of `src/git-service/line-patch.ts`: data-model §6.1, plan.md D5. Depends on T064.
- [ ] T025 Implement the remaining refusals and race checks in `src/git-service/history-revert.ts` until T019, T020, and T062 pass. Depends on T065.
- [ ] T068 Bound the retained `readCommitFile` patches (contract Δ3, Δ5; data-model §3): each listing keeps only the patch of its last read. Write a failing test in `tests/git/commit-changes.test.ts` first: a read of file 1, then a read of file 2, drops the patch of file 1, and a review with the first `patchId` gives `STALE_SELECTION`. Then change `src/git-service/commit-changes.ts`: each read drops every retained patch of the listing before it starts. Depends on T015.
- [ ] T026 WP3 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git`. Rerun the 008 WSL revert suites (`tests/wsl/revert-wsl.test.ts`, `tests/wsl/revert-wsl-files.test.ts`) alone on the host, because they did not run after WP2. `Local: WSL`. Run the control mutations of plan.md D13, one at a time, and record each red result in research.md R7: 1 (swap ours and theirs), 2 (exit 1 as clean), 3 (skip the round-trip proof, mixed-EOL fixture), 4 (`--batch --filters` header size, `autocrlf` fixture), 5 (delete an added file that was edited later), 6 (skip the review status re-read, edit at the before-index checkpoint), 7 (drop the `patchId` check), and 10 (drop `--diff-algorithm=histogram`, with the T010 trial 15 fixture); and the forward controls 11 (swap base and theirs in the pick direction), 12 (`subHunk` `unstage` for forward lines), 13 (delete a `D` row whose index entry differs from P), 14 (action 4 deletes the old path of a rename), 15 (the new entry takes the base mode), and 17 (drop the `A` refusal for forward lines). Depends on T025, T068.

---

## Phase 5: WP4 — Rust gate

**Agent**: implementer. `Local: Rust`. No dependency on WP1 to WP3.

- [x] T027 [P] Write a failing cargo unit test in `src-tauri/src/process_requests.rs`: `fileDelete` `permanent` under a `started` marker `Mutation::RevertFiles` passes the gate; under `Mutation::RevertLines` it gets `INVALID_REQUEST`; `recycle` under `RevertFiles` gets `INVALID_REQUEST`. `Local: Rust`. Depends on nothing.
- [x] T028 Implement the gate in `src-tauri/src/process_requests.rs` (the `fileDelete` marker check accepts `Mutation::DeleteFiles` or `Mutation::RevertFiles`; `recycle` keeps `DeleteFiles` only, contract Δ6). Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` and `cargo check --locked --manifest-path src-tauri/Cargo.toml`. Control mutation 8: revert the gate; T027 must turn red. `Local: Rust`. Depends on T027. Done in 8ec83d43. Evidence: the WP4 report recorded `cargo test` with 693 passed, 0 failed, and 16 ignored, and `cargo check` with exit 0. It also recorded control mutation 8: the test turned red with the gate reverted and green after the restore.

---

## Phase 6: WP5 — frontend

**Agent**: frontend-implementer (preloads `vercel-react-best-practices` and `web-design-guidelines`). Depends on T008, T058, and the mockup T004.

### Probe

- [ ] T029 Probe research.md R6 "The History view always holds a current `snapshotId`": read `src/frontend/app/Workbench.tsx` and the History dock, and write a failing DOM test in `tests/contracts/history-revert-keys.test.tsx` for R in History while a workspace read runs. Record the result in research.md R7. When the snapshot can be stale or absent, the renderer shows the 008 busy state and sends no review until the read ends; record this rule in plan.md D10. Depends on T008, T058, T004. Agent: investigator reads, frontend-implementer writes.

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T030 [P] Write failing tests in `tests/contracts/shortcuts-012.test.ts`: `scopedAction` gives `revertCommitChange` for R, `resetToParent` for Shift+R, `cherryPickChange` for S, and `resetToCommit` for Shift+S in the new scope `commitFileList`; R in scope `diff` keeps `revertLines`; S in scope `diff` keeps `stageLines`, and scope `diff` holds exactly one S entry; a composing event gives null; each new `KEYS` entry has its `aria` and `text`. Depends on T029.
- [ ] T031 [P] [US1] Add failing tests to `tests/contracts/history-revert-keys.test.tsx`: R, Shift+R, S, and Shift+S in the file list with marks and without; R and S in the History diff with lines, with a hunk, and with neither ("No hunk is selected."); S in the Commit view diff still stages lines; a held R, Shift+R, S, and Shift+S (spec FR-007, SC-009); IME composition; an editable field; R, S, Shift+R, and Shift+S on a folder row, each with its spec FR-045 reason; Ctrl+click, Shift+click, Shift+Up, and Shift+Down marks; the focused row unmarked while 2 or more other rows are marked, and exactly one marked row: each key acts on the focused row alone (spec FR-022a). Depends on T029.
- [ ] T032 [P] [US1] Write failing tests in `tests/contracts/history-revert-menus.test.tsx`: the row menu by right click, Shift+F10, and the Menu key; the "Copy path" group with one item without a key (spec FR-022a): the menu row path, the new path of a rename row, and the marked paths joined with "\n" in tree order; on a marked file row, the same set as the destructive items of that menu; on a folder row with marks elsewhere, only the folder's own path, and the four destructive items show disabled with the spec FR-045 folder reason; an unmarked file row while 2 or more other rows are marked: "Copy path" and the four destructive items act on that row alone, with the one-file labels (spec FR-022a); exactly one marked row: the menu on that row or on another row acts on the menu row alone, with the one-file labels; then the destructive group with the four items in the order revert (R), cherry-pick (S), reset to the parent (Shift+R), reset to this commit (Shift+S); the unavailable reasons (unfinished operation, unmerged entries, submodule, link, type, shallow); the hunk "More actions" group with "Revert hunk…", "Revert <n> lines…", "Cherry-pick hunk…", and "Cherry-pick <n> lines…"; for added, deleted, and renamed files, the hunk items of both directions show disabled with the spec FR-032 and FR-062 reason; no item in the commit details or the Commit view (spec FR-005); each item has a tooltip with its key, an accessible name, and visible focus (spec FR-044). Depends on T029.
- [ ] T033 [P] [US2] Write failing tests in `tests/contracts/history-revert-confirm.test.tsx` (SC-009): the modal texts of plan.md D11 from each plan field (`parent`, `outside`, `added`, `deleted`, `renamed`, `unchanged`, `local`, `later`, more than 20 paths), for the four file actions and both line directions; the action 3 line "This commit is already in the history of the current branch." with `outside` false, also in the forward hunk and line modals, and never the "not in the history" line there (spec FR-004); the action 1 and action 3 `binary` refusal texts in the status region, not in the menu (spec FR-019, FR-059); the action 4 modal with `HistoryResetCommitPlan` and only the `local` list; Cancel has the first focus; Enter right after the open, Escape, and Cancel change nothing; focus returns to the opener; the refusal texts by reason; the result texts in the status region (spec FR-047); the modal is an alert dialog; after a run, Changes refreshes, and the History selection, "Compare with", and the list focus stay (spec FR-042); the line selection clears on success. Depends on T029.
- [ ] T034 Flip the old tests on purpose: `tests/contracts/revert-keys.test.tsx` "R in the History diff does nothing" now expects the 012 review; `tests/contracts/inspection-history.test.tsx` "PatchView gets no hunk action and no line selection" now expects the hunk action and the line selection; `tests/contracts/shortcuts-005.test.ts` key loop includes the scope `commitFileList` with R, Shift+R, S, and Shift+S; `tests/contracts/shortcuts-008.test.ts` stays green, because scope `diff` gets no second S entry. Depends on T029.
- [ ] T035 Add the files of T030 to T033 to `tests/groups.json` `parallel`. Depends on T030 to T034.

### Implementation

- [ ] T036 Move the pure mark calculation from `src/frontend/changes/ChangesPane.tsx` into `markIds()` in `src/frontend/changes/file-tree.ts`, and use it in `ChangesPane.tsx`. The existing Changes list tests stay green. Depends on T035.
- [ ] T037 [P] Implement the scope `commitFileList` with `revertCommitChange` (R), `resetToParent` (Shift+R), `cherryPickChange` (S), and `resetToCommit` (Shift+S) in `src/frontend/keyboard/shortcuts.ts`. Scope `diff` gets no new entry: S reuses `stageLines`. Depends on T035.
- [ ] T038 [P] Implement the texts of plan.md D11 in `src/frontend/history/history-revert-text.ts` (new): both lists, "Shown on boards 1 to 9 (approved)" and "Not shown (pending the user's review)", with the forward texts. Depends on T035.
- [ ] T039 Implement plan.md D10 in `src/frontend/history/CommitChanges.tsx` (multi-select with `markIds()`, the row menu with `ActionMenu`, the "Copy path" item of spec FR-022a through the `ChangesPane.tsx` copy item and `useCopy`, `PatchView` `hunkAction`, `lines`, and `onLines`, `pickLines(…, "unstage", change)` and `pickLines(…, "stage", change)` with the status `A` refusal in `src/frontend/changes/hunk-mapping.ts`, the Shift+R and Shift+S handling before the early Shift return, the `AlertConfirm` modals), and `src/frontend/app/Workbench.tsx` (the `revert` prop with `trackRevertReview` and `trackRevertRun`). `src/frontend/trust/ask.ts` already holds the 6 actions (T007, T057). Depends on T036, T037, T038.
- [ ] T040 WP5 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:fast`. Control mutation 9: let Enter activate the danger button; T033 must turn red. Control mutation 16: add a second S entry to scope `diff`; T030 and T034 must turn red. Depends on T039.

---

## Phase 7: WP6 — packaged tests through an app-folder copy

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T026, T028, T040.

- [ ] T041 Probe research.md R6 "A copied app folder runs without an install": run `bun run package` (it builds the installer and does not install it), copy `arbareto.exe` and its service sidecar from `src-tauri/target/x86_64-pc-windows-msvc/release/` into a scratch folder under `%LOCALAPPDATA%`, and start it with `ARBARETO_PROFILE_ROOT` set. Record whether the service sidecar starts, as `OBSERVATION T041`, in research.md R7. Check the uninstall entry and the SHA-256 of the installed `arbareto.exe` before and after: both stay unchanged. `Local: package`. Depends on T026, T028, T040.
- [ ] T042 Write failing tests in `tests/windows/installed-app.test.ts` for a new `readAppFolder()` in `tests/windows/installed-app.ts`: with `ARBARETO_APP_DIR` set, it returns `{installLocation: "\"<dir>\"", mainBinaryName: "arbareto.exe"}` for `findInstalledApp(read)`; without it, `readUninstallEntry` applies. `findInstalledApp` keeps its `%LOCALAPPDATA%` check and prints `ORIGIN` with the SHA-256. A folder outside `%LOCALAPPDATA%` refuses `OUTSIDE_LOCALAPPDATA`. Depends on T041.
- [x] T043 Fix the budgets: present plan.md "Budgets" B1 to B8 to the user before any measurement. Record the fixed values in spec.md SC-010 and plan.md "Budgets", and the approval in research.md R7 (constitution VII). Depends on T041. Done on 2026-11-26, before T041 and before any measurement. Evidence: the user answered "Approve all as proposed" on 2026-11-26 (spec.md Session 2026-11-26). plan.md "Budgets" and spec.md SC-010 hold the fixed values. The research.md R7 row waits until WP3 ends ("Open research.md fixes").
- [ ] T044 Implement `readAppFolder()` in `tests/windows/installed-app.ts` (reuse the `read` parameter of `findInstalledApp`; no new seam). Depends on T042.
- [ ] T045 [P] Write `tests/windows/history-revert-packaged.test.ts` through `findInstalledApp(readAppFolder)`, `ARBARETO_PROFILE_ROOT`, CDP, and UIA, with no OS input: R, Shift+R, S, Shift+S, and the menus by right click, Shift+F10, and the Menu key; the modal focus; Enter right after the open; the four file actions and the hunk and line actions in both directions on a fixture repository; a file in use (008 FR-041 text); text sizes 150% and 225% and a contrast theme (SC-012); an IME composition with R, Shift+R, S, and Shift+S does nothing (spec FR-045, constitution VI). Drive the composition through CDP `Input.imeSetComposition`. Control mutation 18 (plan.md D13, run in T049) must turn the IME case red. Row VI passes only with this CDP evidence and the red mutation 18. When the harness cannot drive the composition, or the case stays green under mutation 18, stop and ask the user for a waiver; the test does not skip silently. Then row VI reads "VI not met: packaged IME unverified", not Pass. The row adds "; user waiver recorded" only after a user waiver exists, with its date in research.md R7. Row VI not met blocks the 012 merge. Only the T045 CDP evidence with a red mutation 18, or a constitution amendment that the user approves, unblocks it. A waiver alone records the gap. Record the result, the mutation 18 result, or the waiver in research.md R7. research.md R6 holds the IME row. Tick T045 only after T049 gives the mutation 18 result. Depends on T044.
- [ ] T046 [P] Write `tests/windows/history-revert-perf.test.ts` with the T043 budgets and the 008 method (research R12 of 008): busy state, confirmation, merged files, run at 1, 100, 1,000, and 10,000 files for actions 1 and 3, Cancel, memory, and one 1 GiB reset for actions 2 and 4; the 001 SC-005 input targets during every review and run (spec FR-048). Depends on T043, T044.

---

## Phase 8: WP7 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T026, T028.

- [ ] T047 [US4] Write `tests/wsl/history-revert-wsl.test.ts` on `tests/wsl/workbench-wsl-harness.ts` in `Ubuntu-26.04` (spec US4, SC-011): the fixtures of T016 to T018 and T059 to T061 with the oracles and the hashes inside the distro; mode 0755 kept; another distro user's file refuses `owner`; `core.sharedRepository` refuses `shared-repository`; a delete through the WSL `delete` mode; the mode bits, the owner, and the link count of each written file. Add the file to `tests/groups.json` `serial` with the reason "WSL revert in the distro". Depends on T026, T028.

---

## Phase 9: Review, qualification runs, converge, and analyze

- [ ] T048 Independent review: dispatch `reviewer` on the WP1 to WP7 diff. It runs `ponytail-review` and a manual correctness, security, and heuristics review with explicit safety scrutiny of the destructive paths, plus `web-design-guidelines` for the UI diff. Record the findings, causes, remedies, and unverified claims in research.md R7. Fix CRITICAL and HIGH findings before T049. Depends on T040, T046, T047.
- [ ] T049 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder under `%LOCALAPPDATA%` as T041 recorded it, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for `tests/windows/history-revert-packaged.test.ts`, `tests/windows/history-revert-perf.test.ts`, and the 008 packaged tests. Each run prints `ORIGIN` with the SHA-256. Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged. Control mutation 18 (plan.md D13): copy the source to a scratch folder, and drop the `isComposing` check on the History key path there: `scopedAction` in `src/frontend/keyboard/shortcuts.ts`, which the `CommitChanges.tsx` key handler calls. Never change a tracked file. Package the mutated copy, and run the T045 IME case once on it. Then package the unmutated source again, and rerun the IME case on that build. Each run prints `ORIGIN` with the SHA-256 of its app, and the two SHA-256 values must differ. After the runs, `git diff --exit-code` in the checkout under test exits 0. The IME case must turn red on the mutated build and green on the unmutated rebuild. When it stays green under mutation 18, stop and ask the user for a waiver; row VI then reads "VI not met: packaged IME unverified", and "; user waiver recorded" follows only after the waiver exists. Record the results, or the waiver with its date, in research.md R7. `Local: package`. Depends on T048. Agent: implementer (it builds the scratch copy; the runs stay alone on the host).
- [ ] T050 WSL run: `bun run test:all` serial group with `tests/wsl/history-revert-wsl.test.ts` and the 008 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T048. Agent: scout.
- [ ] T051 Run `/speckit-converge` for 012 with `SPECIFY_FEATURE_DIRECTORY=specs/012-revert-from-history` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T049, T050.
- [ ] T052 Run `/speckit-analyze` for 012 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T051.

---

## Dependencies and parallel work

- WP0 (T001 to T005) blocks everything. T004 (mockup) blocks WP5 only. T066 (follow-up boards) blocks nothing.
- WPd0 (T053 to T055) follows WP0. WPd1 (T056 to T058) follows WP1 and T053.
- WP1 (T006 to T008) and WPd1 block WP2 and WP5.
- WP2 (T009 to T015) blocks WP3.
- WP3 (T016 to T026, T059 to T065, T067, and T068) blocks WP6 and WP7. T067 comes before T019. The order is T022, T023, T024, T063, T064, T065, then T025, T068, and T026.
- T045 writes the IME case, and T049 runs it. Tick T045 only after T049 gives the control mutation 18 result.
- WP4 (T027, T028) runs beside WP1 to WP3. It blocks WP6 and WP7.
- WP5 (T029 to T040) runs beside WP2 and WP3 after T008 and T004. It blocks WP6.
- WP6 (T041 to T046) and WP7 (T047) block Phase 9.
- Parallel groups: T011 and T012; T016 to T020 and T059 to T062; T027 beside WP1 to WP3; T030 to T033; T037 and T038; T045 and T046.
- WSL tasks (T047, T050) and packaged runs (T049) run alone on the host.
- `tests/groups.json`: T006, T009, T013, T021, T035, T047, and T056 each add lines. When two work packages run at the same time, the orchestrator merges these one-line additions. Otherwise run them in sequence.

## Open research.md fixes (after WP2)

The doc pass of 2026-11-26 fixed M1, M3, N5, the R6 table, and the R6 IME row. The R7 rows below wait until WP3 ends, because WP3 edits research.md R7 now.
- R7 gets the T028, T043, T045, and IME rows. T028 gives the WP4 evidence of 8ec83d43. T043 gives the budget approval of 2026-11-26 ("Approve all as proposed"). T045 gives the packaged IME result through CDP. T049 gives the control mutation 18 result. The IME row records row VI: Pass with both, else "VI not met: packaged IME unverified". The row adds "; user waiver recorded" only after a user waiver exists, with its date.

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001, SC-013 (authoritative facts only) | T009, T019, T048, T062 |
| FR-002, FR-003 (mutation block, no repository program) | T019, T032, T062 |
| FR-004, FR-009 (commit, parent, root, outside, shallow, path list) | T016, T019, T022, T033 |
| FR-005, FR-022, FR-022a, FR-044 to FR-047 (placement, keys, menus, Copy path, accessibility, modal) | T004, T030 to T034, T036 to T039, T045, T066 |
| FR-006 to FR-008 (review, confirmation, run checks, expiry) | T011, T014, T020, T022, T033, T068 |
| FR-010 to FR-023 (action 1) | T016, T019, T022, T025, T067 |
| FR-024 to FR-028 (action 2, with the no-write rule) | T017, T023, T033, T060, T064 |
| FR-029 to FR-033 (hunks and lines) | T018, T024, T031, T032, T039 |
| FR-034, FR-035 (several files) | T012, T014, T019, T056 |
| FR-036, FR-037, FR-050, FR-051 (refusals) | T009, T010, T019, T025, T062 |
| FR-052 to FR-060 (action 3) | T009, T056 to T059, T062, T063, T026 |
| FR-061, FR-062, FR-065, FR-066 (forward menus, keys, modals, hunks, and lines) | T030 to T033, T037 to T039, T061, T065, T066 |
| FR-063 to FR-065 (action 4) | T009, T056, T060, T064, T033 |
| FR-038 to FR-041 (write safety, outcomes, texts) | T012, T014, T017, T020, T027, T028, T033, T038 |
| FR-042 (refresh and focus) | T033, T039 |
| FR-043, SC-011 (WSL) | T047, T050 |
| FR-048, SC-010 (budgets) | T043, T046, T049 |
| FR-049 (logs) | T019, T062 |
| SC-001 to SC-008 (Git results and safety) | T016 to T020, T026, T059 to T062 |
| SC-009, SC-012 (confirmation, keyboard, contrast, text size) | T031, T033, T045, T049 |

## Implementation strategy

- MVP: US1 (action 1 for files) through WP1, WP2, WP3 T016 and T022, WP4, and WP5. Then US2, US3, US5, US6, and US4.
- Keep the 008 suites green at every step. The WP2 refactor of the 008 run loop is the main risk.
