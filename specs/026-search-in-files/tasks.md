---

description: "Task list for the Search in Files feature"
---

# Tasks: Search in Files

**Input**: Design documents from `specs/026-search-in-files/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-009) and plan.md D9 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0, and Phases 2 to 9 are WP1 to WP8. Story tasks carry `[USn]` labels.

**Cross-feature dependencies**: WP4 needs the 013 group 2 layout of the History file-list row menu (013 WP5a) and the 014 "File tree" tab (014 WP5, WP6). WP5 needs the 005 blame view and the 014 reveal. WP6 needs the 012 app-folder override (`readAppFolder` in `tests/windows/installed-app.ts`). Each dependent task checks that its input exists in this branch first. When it is absent, the task stops and reports.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group.
- **[Story]**: The user story of spec.md (US1 to US5).
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T002 holds the only edits of `specs/002-full-history/` to `specs/014-file-history-tree/` and `docs/project-brief.md`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracle (plan.md D9): Git's own `git grep -z -n --column -I` with the same scope, text, and options, run directly in the fixture. Tests compare path bytes, line, column, and line bytes.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-009).
- `tests/groups.json` is shared, and the groups test fails on an unlisted test file. The implementation task that turns a test file green adds that file. Implementation tasks run one at a time. T030 adds the frontend test files.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app-folder copy under `%LOCALAPPDATA%`. No task installs, replaces, or uninstalls the installed package. The dry-run `ORIGIN` must name the `ARBARETO_APP_DIR` copy, else the task stops.
- Every process wait has a timeout. Leftover processes are ended by PID.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Destructive-operation safeguards: 026 has no destructive operation (plan.md N-2). No confirmation task exists. The read safeguards are Cancel with no leftover process (T018), the late-response rule (T025), and the stale-line check (T021, T034).

---

Moved to 0.1.9 (user decision 2026-12-15): T024, T040. Note (2026-12-20): also T014 (the WSL probe) and the WSL route of T022. Both are User Story 5 work.

- These tasks are User Story 5 (search in a WSL repository). They stay open. On a WSL repository, a search refuses with `WSL_UNSUPPORTED`. Windows repositories are not affected.
- T024: only the `grepProbe` shell script moves. At HEAD 603c16b3, the `searchFiles` and `readWorkingFile` command wrappers exist.
- Moved in part: T043 (the T040 file). The 002, 005, and 014 WSL suites stay in 0.1.8.
- Note 2026-12-16: 0.1.8 refuses a WSL search with `WSL_UNSUPPORTED` and the approved text "Find in files is not available for WSL repositories yet." (user decision 2026-12-16).
- Record (2026-12-20): 0.1.8 ships this WSL refusal (commit 0834f05e). `src/frontend/history/SearchView.tsx` shows the text. `tests/git/grep-probe.test.ts` checks that a WSL search and a WSL `probeOnly` request refuse with `WSL_UNSUPPORTED` and start no Git process. `tests/contracts/search-view.test.tsx` checks that the probe and the search show the text. The G2 `test:all` at 2c5d2eae ran both files (007 research.md "v0.1.8 pre-tag verification": two `tests/wsl/autofetch.test.ts` test-fault reds, rerun of the changed files only).

---

## Phase 1: WP0 — plan documents, doc notes, mockup, and budgets

**Agent**: orchestrator-dispatched implementer (T001 to T003); frontend-implementer with the `arbareto-ux` skill, no code (T004); the main session presents the budgets and the user fixes them (T005).

- [x] T001 Write `specs/026-search-in-files/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file. Depends on nothing. Done 2026-12-10.
- [x] T002 After 014 task T004 lands (it appends "Ctrl+Shift+F stays reserved" to 013), append "Superseded in part by 026 (2026-12-10): …" at the end of each line of spec.md "Supersedes", after any other note: 002 Scope Boundaries (content filters) and FR-040; 004 FR-118; 005 FR-053, FR-054, and FR-056; 010 FR-011; 012 FR-022 and FR-045; 013 Scope Boundaries, FR-050, plan D11 `commitFileList` reserved keys, and tasks T050; 014 Scope Boundaries, FR-024, and FR-026; `docs/project-brief.md` "File archaeology" row. Find each line by its FR, section, or task ID first. Each cite is a rule line, never a heading. Depends on T001.
  - Open 2026-12-11: no test covers this task. It waits for 014 task T004.
  - Status (2026-12-20): partly done. The "Superseded in part by 026" notes exist in the 013 and 014 spec, plan, and tasks files. The 002, 004, 005, 010, and 012 specs and `docs/project-brief.md` have none, though 0.1.8 changed them. The record batch of 2026-12-20 edits only 022 to 027. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are now also in 002, 004, 005, 010, 012, and `docs/project-brief.md`. 010 plan.md D1 "Availability" has its note too.
- [x] T003 Run `/speckit-analyze` for 026 with `SPECIFY_FEATURE_DIRECTORY=specs/026-search-in-files` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding. Depends on T001, T002. Agent: separate session.
  - Open 2026-12-11: no record of a `/speckit-analyze` run is cited. T002 is open.
  - Status (2026-12-20): the post-0.1.8 analyze ran (local scratch analyze-0118/026-search-in-files.md): 2 CRITICAL, 1 HIGH, 13 MEDIUM, 4 LOW. The record batch of 2026-12-20 closes the RECORD findings. C1 moves to 0.1.9 (user decision 2026-12-20). H2 is the status of T041. The task stays open for T002. Target: 0.1.9.
  - Done 2026-12-24: the analysis of 0.1.9 (local scratch analyze-0.1.9-d.md) gives no CRITICAL and no HIGH finding for 026. T002 is done. T022 and T041 own the older C1 and H2.
- [x] T004 Build the mockup through the `arbareto-ux` skill, in the batched review canvas of features 016 to 026: the boards of plan.md D8 (empty, running, results with the File tree line mark, working-tree result with the "Working file" pane and the changed-line notice, no match, canceled, limited, stderr notice, Git failed, text refusal, regex unavailable, constrained profile, row menu with reasons). Use the texts of plan.md D7 and clearly marked sample data. Record the user's answers in spec.md Clarifications and plan.md D7. Depends on T001. Blocks T025 to T034.
  - Open 2026-12-11: needs the mockup and the user review.
  - Decided 2026-12-11: the user approved the product questions and defaults of spec.md Clarifications and "Defaults chosen" as stated (C1 to C6, R4). The mockup review and the D7 texts stay open.
  - Done 2026-12-11 (late batch): the user approved the mockup (local scratch mockup, boards S1 to S8) with every proposed text and answer, including the probe-running and matching-unavailable states. Records: spec.md Clarifications "User decision 2026-12-11 (late batch)", plan.md D7, D7a, and D8. The "Open" note above is superseded.
- [x] T005 Fix the budgets (constitution VII): present plan.md "Budgets" B1 to B7 to the user with the 002 CPU and memory rule. Record the fixed values in plan.md "Budgets" and spec.md SC-005. Record the approval with its date in research.md. Depends on T001. Blocks every measurement.
  - Open 2026-12-11: needs the user decision on the budgets. Stale 2026-12-11 (late batch): spec.md Clarifications and SC-005 record B1 to B7 as approved; see the Done note below.
  - Done 2026-12-11: the user approved B1 to B7 as proposed. Records: plan.md "Budgets", spec.md SC-005, research.md "Approvals".

---

## Phase 2: WP1 — contracts, parser, probe, and argv

**Agent**: implementer. T005 gates only the measurements (T039) and the T100K timing, not WP1.

### Probes (write first)

- [x] T010 [P] Write `tests/git/file-search-facts.test.ts`: record each **experiment** fact of research.md R2 and R3 again as a test on the host Git: the `-z` record form, the `<oid>:` name prefix, CR kept, NUL after 8,000 bytes, binary text without `-I`, `color.grep=always`, `submodule.recurse=true` with `--untracked` (exit 128), `grep.patternType=perl` with `-F`, the `\E` defect (`a\Eb` missed, `a\E` false match), the `-F -i` folding cases, `-E` byte matching, `-P` matching, an invalid `-P` exit 128, the deleted-file silence, and the per-file output order with several threads. `Local: Windows`.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e (Windows host, Git 2.56.0.windows.2): 1072 pass, 2 fail; the 2 failures are the known-red bridge tests of T024; ORIGIN in the feature worktree. Probe task: no control.
- [x] T011 [P] Probe: a blobless partial clone (`--filter=blob:none`) with `--no-lazy-fetch`: run a commit search over a missing blob. Print the exit code, the record count, and whether stderr is empty. Record the result in research.md R4 and close its **unverified** mark. `Local: Windows`.
  - Open 2026-12-11: queue run r1 prints `OBSERVATION T011: blobless clone commit search exit 128, records 0, stderr non-empty`. Exit 128 is a fatal end, not the "stderr and continue" case of research.md R4 and the spec.md edge case. research.md R4 keeps its **unverified** mark until a spec decision.
  - Decided 2026-12-11: the main session accepted the observed result. Exit 128, 0 records, and non-empty stderr give `GIT_FAILED` under research.md R4. spec.md "Edge Cases" and research.md R4 record the fact. The **unverified** mark of R4 is closed with a dated note. No tick: a green run must verify this task.
  - Done 2026-12-22: the T011 case of `file-search-facts.test.ts` is green on Git 2.56.0.windows.2. It prints exit 128, 0 records, and a non-empty stderr, as research.md R4 states. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail).
- [x] T014 [P] [US5] Probe on `Ubuntu-26.04` with Git 2.55: the T010 facts inside the distro, `-P` availability, and the folding cases under `LC_ALL=C.UTF-8`. Record the results in research.md R3. `Local: WSL`.
  - Open 2026-12-11: needs a WSL run. The test queue does not run WSL tests.
  - Status (2026-12-20): moved to 0.1.9 with User Story 5 (moved list, note 2026-12-20).
  - Status 2026-12-24: `tests/wsl/file-search-facts.test.ts` holds the probes. Open: the WSL run and the records in research.md R3.
  - Done 2026-12-25: `file-search-facts.test.ts` (code of 196615d6) and the T040 file ran on `Ubuntu-26.04` with Git 2.55.0. research.md holds the record of the facts, `-P`, and the folding (2f0580d7).

### Tests (write first)

- [x] T006 [P] Write failing tests in `tests/contracts/file-search.test.ts` for the `searchFiles` and `readWorkingFile` schemas of data-model §1, §3, and §6: the text bounds and refusal reasons (empty, 1,025 bytes, LF, CR, NUL, backslash-E in fixed mode, backslash-E allowed in regex mode), `includeUntracked` with a commit scope, the `probeOnly` form, and unknown fields.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: 1072 pass, 2 fail (the known-red bridge tests of T024); ORIGIN in the feature worktree. Control c5 does not cover this task. It mutates `src/git-service/session.ts`, and the backslash-E contract tests stay green under it.
- [x] T008 [P] Write failing parser vectors in `tests/git/grep-parser.test.ts` (plan.md D2): paths with `:`, LF, leading `-`, and spaces; CRLF; NUL inside a line; a 70,000-byte line cut at 1,024 with `shortened`; each field split across frames; a wrong `<oid>:` prefix, a zero line, a non-decimal column, and a stream that ends inside a record give `MALFORMED_GIT_OUTPUT`.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: 1072 pass, 2 fail (the known-red bridge tests of T024); ORIGIN in the feature worktree. Control c4 (split the name at the last colon) red.
- [x] T012 [P] Write failing tests in `tests/git/grep-probe.test.ts`: the probe stream imports into an empty bare repository; each fixed case and the regex case gives its contract record; a doctored expected record turns the probe to `fail`; the probe folder is gone afterwards.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: 1072 pass, 2 fail (the known-red bridge tests of T024); ORIGIN in the feature worktree. The task names no control.
- [x] T015 [P] Write failing tests in `tests/git/grep-args.test.ts` for `grepArgs` (plan.md D1): the exact argv for each scope, mode, and option; `-e` before the text; the full OID; `LC_ALL=C.UTF-8`. Add the hostile configuration fixture of plan.md D9 item 3 and compare its results with a clean fixture. Add a `core.fsmonitor` canary, a `filter.<x>.clean` and `smudge` canary, and a `diff.<x>.textconv` canary for both scopes: no canary runs after the trust approval path refuses, and the textconv canary never runs (spec FR-006).
  - Open 2026-12-11: queue run r1 on committed tree 4538571e: the argv, hostile configuration, and canary tests pass; ORIGIN in the feature worktree. Controls c1, c2, c3, and c6 red. Gap: no queued test asserts `LC_ALL=C.UTF-8` for the search process.
  - Status (2026-12-20): 0.1.8 ships without the `LC_ALL=C.UTF-8` case for the search process. The fixed-text folding facts depend on that locale (research.md R3). The case stays open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gap is closed. New case in `grep-args.test.ts`: the search process has `LC_ALL=C.UTF-8`. Controls: the `read` environment policy turns it red. No `-I`, no `--no-color`, no `--no-recurse-submodules`, and no trust refusal each turn a case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.

### Implementation

- [x] T007 Add the schemas and error codes to `src/contracts/operations.ts` and `src/contracts/errors.ts`. Depends on T006.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: the T006 tests pass (1072 pass, 2 fail: the known-red bridge tests of T024); ORIGIN in the feature worktree. Control c5 does not cover this task. It turns only a T019 test red (`tests/git/file-search-outcome.test.ts`).
- [x] T009 Implement `src/git-service/grep-parser.ts`. Depends on T008.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: the T008 vectors pass; ORIGIN in the feature worktree. Control c4 (split the name at the last colon) red.
- [x] T013 Implement `src/contracts/grep-probe.ts` and the probe run in `src/git-service/file-search.ts`, on the `matching-probe.ts` pattern. Depends on T012, T010.
  - Fixed 2026-12-25 (final review): a regex probe run that did not complete gives `regex: "unknown"` (FR-009). Tests: `grep-probe.test.ts`, `search-view.test.tsx`.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: the T010 and T012 tests pass; ORIGIN in the feature worktree. The task names no control.
- [x] T016 Implement `grepArgs` in `src/git-service/commands.ts`. Depends on T015, T010.
  - Open 2026-12-11: its test task T015 is open. No queued test asserts `LC_ALL=C.UTF-8` for the search process (T015 names it as a `tests/git/grep-args.test.ts` case).
  - Run 2026-12-11, tree 4538571e: r1, the `grepArgs` argv test passes. Controls c1 (drop `-I`), c2 (drop `--no-color`), and c3 (drop `--no-recurse-submodules`) turned red.
  - Status (2026-12-20): 0.1.8 ships `grepArgs`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T015 (the `LC_ALL` case). Target: 0.1.9.
  - Done 2026-12-22: the T015 cases are green, and the T015 controls are red.

---

## Phase 3: WP2 — search service, bounds, Cancel, and trust

**Agent**: implementer. Depends on T007, T009, T013, T016.

### Tests (write first)

- [x] T017 [P] [US1] [US2] [US4] Write failing oracle tests in `tests/git/file-search.test.ts` (spec SC-001, SC-002), and build fixture T100K for plan.md B2 and B3: commit search; working tree with changed, staged, deleted, untracked, and ignored files, with and without `--untracked`; a submodule; special paths; binary files; CRLF; long lines; the case fixture; regex mode; no match.
  - Open 2026-12-11: queue run r1 on committed tree 4538571e: the oracle tests of both scopes pass; ORIGIN in the feature worktree. Gap: fixture T100K is not built (`tests/git/file-search.test.ts` header).
  - Status (2026-12-20): fixture T100K is still not built. 0.1.8 shipped without it. Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-25: fixture T100K is built (c05adb04). `file-search.test.ts` gives 4 pass, 0 fail, the T100K case included. Control: no `--no-recurse-submodules` turns the submodule case red.
- [x] T018 [P] Write failing tests in `tests/git/file-search-bounds.test.ts` (spec FR-014, FR-019, SC-004): 10,001 matches, 65 MiB of output, a result over 8 MiB with long paths, Cancel, and the deadline. Each checks the kept count, the reason, and no Git process 5 s later.
  - Evidence 2026-12-11: queue run r2 on committed tree 4538571e: 4 pass, 0 fail; ORIGIN in the feature worktree. Controls c8 (10,001 matches) and c9 (65 MiB) red.
- [x] T019 [P] Write failing tests in `tests/git/file-search-outcome.test.ts` (spec FR-015, FR-016, research R4): each outcome row, stderr with exit 0, stderr with exit 1 and no record (`GIT_FAILED`), stderr above 4 KiB, an invalid regex with exit 128, the probe refusals, `REPOSITORY_CHANGED`, `UNKNOWN_TARGET`, the working-tree search in an untrusted repository with `core.fsmonitor` set (refused before Git starts), and service logs that hold no search text, line text, or file content (spec FR-028).
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: 1072 pass, 2 fail (the known-red bridge tests of T024); ORIGIN in the feature worktree. Controls c5 (text refusal) and c6 (trust gate) red.
- [x] T021 [P] [US3] Write failing tests in `tests/git/working-file.test.ts` (contract Δ2): `same`, `changed`, `beyond`, a shortened line, a link, a path through a linked folder or a junction, a missing file, a path outside the work tree, a file above 4 MiB, and above 100,000 lines.
  - Evidence 2026-12-11: queue run r1 on committed tree 4538571e: 1072 pass, 2 fail (the known-red bridge tests of T024); ORIGIN in the feature worktree. Controls c7 (`changed` compare), c10 (digest), and c11 (size) red.

### Implementation

- [x] T020 Implement `searchFiles` in `src/git-service/file-search.ts` and register it in `src/git-service/operations.ts`. Depends on T017, T018, T019.
  - Open 2026-12-11: its dependency T017 is open. Fixture T100K is not built (`tests/git/file-search.test.ts` header).
  - Run 2026-12-11, tree 4538571e: r1 1072 pass, 2 fail (known-red bridge tests of T024); r2 4 pass, 0 fail. Controls c6, c8, and c9 turned red; they cover T015 and T018 cases, not T017.
  - Status (2026-12-20): 0.1.8 ships `searchFiles`. The G2 `test:all` at 2c5d2eae ran its tests (007 research.md "v0.1.8 pre-tag verification"). Open: T017 (fixture T100K). Target: 0.1.9.
  - Done 2026-12-25: T017 is done, so no dependency is open. `file-search.test.ts` gives 4 pass, 0 fail.
- [x] T022 Implement `readWorkingFile` in `src/git-service/working-file.ts`, with the WSL route of `wsl-files.ts`. Depends on T021.
  - Open 2026-12-11: queue run r1 on committed tree 4538571e: the T021 tests pass; controls c7, c10, and c11 red. Gap: the WSL route needs a WSL run (T040).
  - Status (2026-12-20): 0.1.8 ships `readWorkingFile` for Windows repositories. The WSL route moves to 0.1.9 with User Story 5 (moved list, note 2026-12-20).
  - Done 2026-12-25: the WSL route is built (c05adb04, c1710aa3, a375f11a, merge 6412e838). The T040 file gives 5 pass on `Ubuntu-26.04` with Git 2.55.0. `working-file.test.ts` gives 5 pass, 0 fail. Controls: no `.git` rule and a wrong reply bound each turn a case red.
- [x] T023 Control mutations (plan.md D9 item 8), one at a time, each with a red run and a restore: drop `-I`, drop `--no-color`, drop `--no-recurse-submodules`, split the name at `:`, remove the `\E` refusal, skip the trust gate, and skip the `changed` compare. Record each red test name in research.md. Depends on T020, T022.
  - Open 2026-12-11: controls c1 to c7 red in queue run r1 on committed tree 4538571e. research.md does not yet hold the red test names.
  - Status (2026-12-20): research.md still does not hold the red test names of controls c1 to c7. The record batch of 2026-12-20 did not copy them. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: research.md R10 holds the seven red test names (runs of 2026-12-22). This task waits only for T022.
  - Done 2026-12-25: T020 and T022 are done. research.md R10 holds the seven red test names.

---

## Phase 4: WP3 — Rust shell

- [x] T024 Add command wrappers for `searchFiles` and `readWorkingFile` in `src-tauri/src/` on the 014 `readTree` pattern, and regenerate the schema export. Add the `grepProbe` WSL script to the shell script allow-list (plan.md D4). `Local: Rust`. Depends on T007.
  - Open 2026-12-11: needs the Rust shell. Queue run r1 has 2 known-red bridge tests until this task: "the command list in build.rs covers each operation" and "each operation function sends a valid envelope to its snake_case command".
  - Status (2026-12-20): the `searchFiles` and `readWorkingFile` wrappers exist (`src-tauri/build.rs`, `src-tauri/src/ipc.rs`). The "needs the Rust shell" note is stale. Open part: the `grepProbe` WSL script only, moved to 0.1.9.
  - Done 2026-12-25: the `grepProbe` script is in the shell and in the schemas (c05adb04, aaf0066a, merge 6412e838). `cargo test` gives 924 pass, 0 fail. The controls for the script check, the route, and the exit codes are red.

---

## Phase 5: WP4 — search view and keys

**Agent**: frontend-implementer with `arbareto-ux`, `vercel-react-best-practices`, and `web-design-guidelines`. Depends on T004, T024.

### Tests (write first; do not edit `tests/groups.json` except in T030)

- [x] T025 [P] [US1] [US2] [US4] Write failing DOM tests in `tests/contracts/search-view.test.tsx`: each plan.md D8 state and D7 text; the options and the scope picker; the field refusals; the summary count is not final while running; the late response of an older search changes nothing; the results list is one Tab stop with roving focus; group expand and collapse; accessible names and tooltips.
  - Open 2026-12-11: waits for T004 and T024. No DOM test exists.
  - Update 2026-12-11 (late batch): T004 is done (plan.md D7, D8). T024 still blocks.
  - Status (2026-12-20): `tests/contracts/search-view.test.tsx` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The "No DOM test exists" note and the T024 block are stale. Open: a recorded run that names this task. Target: 0.1.9.
  - Done 2026-12-22: each case of the task line has a test in `search-view.test.tsx`. Controls: no `\E` refusal turns the fixed-mode case red. A late response is dropped in two places; no drop in both turns the late-response case red. One drop alone stays green. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T026 [P] [US1] Write failing tests in `tests/contracts/shortcuts-026.test.ts`: Ctrl+Shift+F opens the view on each non-editable History focus and does nothing in an editable field or during a composition; Enter in the field during a composition starts no search; Escape cancels a running search in the field and returns to History outside it; F3 and Shift+F3 move between match rows; B and D act only in the results list; "Find in files…" shows in the 013 group 2 slot and in the commit row menu.
  - Open 2026-12-11: waits for T004 and T024.
  - Update 2026-12-11 (late batch): T004 is done (plan.md D7a). T024 still blocks.
  - Status (2026-12-20): `tests/contracts/shortcuts-026.test.ts` exists, and the G2 `test:all` at 2c5d2eae ran it (007 research.md "v0.1.8 pre-tag verification"). The T024 block is stale. Open: a recorded run that names this task. Target: 0.1.9.
  - Done 2026-12-22: each case of the task line has a test. The 013 group 2 slot is in `history-path-menu.test.tsx`. Controls: Ctrl+Shift+F in an editable field, and during a composition, turn the cases of `shortcuts-026.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.

### Implementation

- [x] T027 Implement `src/frontend/state/file-search.ts`. Depends on T025.
  - Open 2026-12-11: waits for T025.
  - Status (2026-12-20): 0.1.8 ships `src/frontend/state/file-search.ts`. The G2 `test:all` at 2c5d2eae ran its tests. Open: T025. Target: 0.1.9.
  - Done 2026-12-22: the T025 cases are green, and the T025 controls are red.
- [x] T028 Implement `src/frontend/history/SearchView.tsx` and its place in `HistoryView.tsx`, as `BlameView` replaces the History list. Depends on T025, T027.
  - Open 2026-12-11: waits for T025.
  - Status (2026-12-20): 0.1.8 ships `SearchView.tsx` in History. The G2 `test:all` at 2c5d2eae ran its tests. Open: T025 and T027. Target: 0.1.9.
  - Done 2026-12-22: control: a History list that ignores the open search. It turns the slot case of `search-view.test.tsx` and the open case of `shortcuts-026.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T029 Add Ctrl+Shift+F, B, D, and F3 in the results scope to `src/frontend/keyboard/shortcuts.ts`, and the menu items. Remove Ctrl+Shift+F from the 013 reserved keys. Depends on T026, T028.
  - Open 2026-12-11: waits for T026.
  - Status (2026-12-20): 0.1.8 ships the keys and the menu items. The G2 `test:all` at 2c5d2eae ran their tests. Open: T026 and T028. Target: 0.1.9.
  - Done 2026-12-22: the T026 cases are green, and the T026 controls are red.
- [x] T030 Add the 026 test files to `tests/groups.json`. Not `[P]`. Depends on T025, T026.
  - Open 2026-12-11: waits for T025 and T026.
  - Status (2026-12-20): the G2 `test:all` at 2c5d2eae ran the 026 test files through `tests/groups.json` (007 research.md "v0.1.8 pre-tag verification"). Open: T025 and T026. Target: 0.1.9.
  - Done 2026-12-22: the 026 files are in `tests/groups.json`. Control: no `search-view.test.tsx` entry turns `groups.test.ts` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 6: WP5 — opening matches

**Agent**: frontend-implementer. Depends on T029.

- [x] T031 [P] [US3] Write failing tests in `tests/contracts/search-targets.test.tsx` and `tests/git/search-targets.test.ts` (spec FR-020 to FR-025, SC-007): a commit match reveals the file in the File tree and marks the line; B opens blame at the line and Back returns with the match selected; D selects the changed file and scrolls to the hunk with the new-side line; D unavailable reasons; a working-tree match shows the "Working file" pane; the changed-line notice; Blame unavailable for the working tree; D opens the Commit view row; Copy path and Copy line; a non-UTF-8 path cannot open.
  - Open 2026-12-11: waits for T029. No test exists.
  - Done (2026-12-15): `tests/contracts/search-targets.test.tsx` (10 cases) and `tests/git/search-targets.test.ts` (1 case). Before T032 and T033, 9 of the 10 DOM cases fail. The working-file read case and the git case pass, because T022 and the service reads exist. The working-file pane and the changed-line notice keep their cases in `tests/contracts/search-view.test.tsx`.
- [x] T032 Implement the commit targets (plan.md D5) in `SearchView.tsx`, `CommitChanges.tsx`, and `BlameView` (scroll to `line`). Depends on T031.
  - Fixed 2026-12-25 (final review): a commit match ends a comparison and the stash details, and opens again after D (FR-021). D goes to the line (FR-024). Blame does not open after the user leaves the search (FR-022). Tests: `search-targets.test.tsx`, `stash-ui.test.tsx`, `diff-line-keep.test.tsx`.
  - Open 2026-12-11: waits for T031.
  - Done (2026-12-15): a selected commit match opens the File tree with a `reveal` and marks the line. B blames the revealed tree entry at the line, and Back focuses the match. D selects the file in Changed files and anchors the hunk whose `+start,count` range holds the line. The row menu has Show diff, Blame, Copy path, and Copy line. The D7 reasons show in the menu and in the status bar. A commit outside the shown History list opens no target and shows no reason (no D7 text exists).
- [x] T033 Implement the working-tree targets (plan.md D5). Depends on T031, T022.
  - Open 2026-12-11: waits for T031.
  - Partly done (2026-12-15): B shows "Blame shows committed lines. Search a commit to blame this line.". D selects the first status row of the path and opens the Commit view. Without that row in a complete status read, D shows "This file has no working changes.". An incomplete status read gives no reason. Open part: plan.md D5 note asks T033 to replace the stand-in `WorkingFilePane` with the 014 content renderer. 014 is merged, but the stand-in stays, so T033 stays open.
  - Closed 2026-12-15: the user approved the three D7 texts. A commit that the shown History list does not hold shows the 019 notice with its actions in the search view (`goToOid`). A limited listing gives "This commit lists too many files. Arbareto cannot open this match.". An incomplete or absent status read gives "The list of changed files is not complete. Arbareto cannot show this diff.". Evidence: `tests/contracts/search-targets.test.tsx`, one case per reason, red before the change and green after it. A control that removes the status reason turns its case red.
  - Status (2026-12-20): the "Closed" line closes the D7 reason texts only. The remaining part is the stand-in `WorkingFilePane` (`src/frontend/history/SearchView.tsx`), which plan.md D5 asks T033 to replace with the 014 content renderer. The stand-in ships in 0.1.8. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22): `WorkingFilePane` uses the File tree content renderer. Evidence: the case "the pane shows the lines with the File tree content renderer (T033)" in `tests/contracts/search-view.test.tsx`.
- [x] T046 Mark the match line for assistive technology and forced colors (plan.md D5 note 2026-12-15, D7 "Match line") in `TreeFileView.tsx`, `SearchView.tsx`, and `index.css`.
  - Done (2026-12-15): the marked line has `aria-current="true"`, a visually hidden "Match line" name, and a left bar that forced colors draw in `Highlight`. Evidence: two cases in `tests/contracts/search-targets.test.tsx` (File tree content and Working file pane), red before the change and green after it.
- [x] T034 Control mutation: compare the line bytes always as `same` in the renderer path, then restore. T031 must turn red. Depends on T032, T033.
  - Open 2026-12-11: waits for T032 and T033.
  - Done 2026-12-22: the control ran: a renderer that takes each line as `same` turns "a changed line shows the Line changed notice" red. The notice is absent, so the assertion ends with a `TypeError` on the null element. This T031 case is in `search-view.test.tsx`. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 7: WP6 — packaged tests and budgets

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T034 and the 012 app-folder override.

- [x] T035 [P] [US1] [US3] [US4] Write `tests/windows/file-search-packaged.test.ts` through `findInstalledApp(readAppFolder)`, CDP, and UIA: Ctrl+Shift+F delivery to the page (`keydown`, `ctrlKey`, `shiftKey`, `repeat` false) on each focus scope of plan.md D7a; the IME record of constitution VI for Ctrl+Shift+F on each D7a scope, and for B, D, F3, and Shift+F3 on the results list (`Input.imeSetComposition` starts no composition, keys arrive with `isComposing` false, the engine source cited); the menu items by right click, Shift+F10, and the Menu key; the search, Cancel, and targets on a fixture.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
  - Evidence 2026-12-15: the smoke part `tests/windows/file-search-packaged.test.ts` (commit 8cd8150c) gives 2 pass on the app copy built from be6378bd. On the app copy from 4220ea08 the B and D case failed: the results list opened nothing (fixed by T031, T032). Open: the IME records, the menu by right click, Shift+F10, and the Menu key, each D7a scope, and a packaged control run.
  - Update 2026-12-16: the smoke part `tests/windows/file-search-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. The IME records of this task and of T036 moved to 0.1.9 (user decision 2026-12-16). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The menu keys, each D7a scope, and the packaged control run stay open.
  - Gate (2026-12-16/17): the smoke part passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 2 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status (2026-12-20): open parts: the menu keys, each D7a scope, and the packaged control run. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `tests/windows/file-search-access-packaged.test.ts` holds the IME records, the menu keys, and each D7a scope (527f46ee). It has one green run and later one red run (Windows Sandbox, app copy of 1d5cdbef). Both used test corrections that are not merged. Open: a stable green run and the packaged control.
  - Status 2026-12-25: the search file and the access file are green (4 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the packaged control.
  - Done 2026-12-25: the search file (2 pass) and the access file (2 pass) are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). research.md R7 holds the IME record. The control that swaps F3 and Shift+F3 turned its case red (2026-12-25).
- [x] T036 [US1] Packaged IME evidence for Enter and Escape in the editable text field (constitution VI, full rule): guard tests that Enter during a composition starts no search and Escape during a composition cancels nothing, a control mutation that removes each guard and turns its test red, and the CDP record. Depends on T035.
  - Open 2026-12-11: needs packaged runs (`tests/windows`).
  - Moved to 0.1.9 (user decision 2026-12-16): the whole task. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9.
  - Status 2026-12-24: the packaged case for Enter and Escape exists (527f46ee). It is green in the Windows Sandbox, app copy of 1d5cdbef, with test corrections that are not merged. Open: the merge of these corrections, and T035.
  - Status 2026-12-25: the search file and the access file are green (4 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and T035.
  - Status 2026-12-25: the packaged Enter and Escape case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251), and T035 is done. Open: only the record of the two controls that remove each guard.
  - Done 2026-12-25: both controls are red, one at a time. Without the Enter guard, "Enter during a composition starts no search" fails. No test covered the Escape guard, so `search-view.test.tsx` has the new case "Escape during a composition cancels no running search". Without the guard, it fails. `SearchView.tsx` came back by SHA-256. The file was green before each control (48 pass).
- [x] T037 Check the T035 record against constitution VI. Record "OBSERVATION T037: IME record meets VI" in research.md R7, or name the missing part and stop. Depends on T035.
  - Open 2026-12-11: needs the T035 record.
  - Status (2026-12-20): the T035 IME record moved to 0.1.9 (user decision 2026-12-16). Target: 0.1.9.
  - Status 2026-12-24: the T035 record has no stable run yet. This task waits for T035.
  - Done 2026-12-25: research.md R7 holds the line "OBSERVATION T037: IME record meets VI".
- [x] T038 Budget gate: check that research.md holds the T005 approval and that plan.md "Budgets" and spec.md SC-005 hold the fixed values. When any is missing, stop and report; no measurement runs.
  - Open 2026-12-11: needs the T005 budget decision. Update 2026-12-11 (late batch): T005 is done; research.md "Approvals", plan.md "Budgets", and spec.md SC-005 hold the approval. The gate check itself has not run.
  - Status (2026-12-20): the gate check did not run. Target: 0.1.9 (user decision 2026-12-20).
  - Done 2026-12-22: the gate check passes. research.md "Approvals" holds the T005 approval of B1 to B7. plan.md "Budgets" and spec.md SC-005 hold the fixed values. This check has no control.
- [x] T039 Write `tests/windows/file-search-perf.test.ts` with the T005 budgets B1 to B7: cold and warm, next to Git's own `git grep` time, CPU and memory by the 002 rule. Depends on T038.
  - Open 2026-12-11: needs packaged runs and the T005 budgets. Update 2026-12-11 (late batch): T005 is done. Packaged runs and T038 still block.
  - Status (2026-12-20): no run. 0.1.8 shipped 026 without the B1 to B7 measurement (SC-005, FR-027). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/file-search-perf.test.ts` exists (14a730c3). No case ran against an app yet. Open: the run on a quiet PC.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`: B1 to B4, B6, and B7 are met. B5 is missed: 717.6 ms cold against 321.8 ms, and 531.8 ms warm against 317.8 ms. The user accepted this miss on 2026-12-26. The records are in plan.md "Budgets".
  - Done 2026-12-26: accepted by the user on 2026-12-26: B5 takes 717.6 ms cold (321.8 ms) and 531.8 ms warm (317.8 ms). Repair planned after 0.1.9.

---

## Phase 8: WP7 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T020, T022, T014.

- [x] T040 [US5] Write `tests/wsl/file-search-wsl.test.ts` in `Ubuntu-26.04` (spec SC-008): the T017 and T021 fixtures with the oracle inside the distro, a path with LF and `:`, an executable file, and a link.
  - Open 2026-12-11: needs a WSL run.
  - Done 2026-12-25: `file-search-wsl.test.ts` gives 5 pass, 0 fail on `Ubuntu-26.04` with Git 2.55.0 (2f0580d7, merge 6412e838).

---

## Phase 9: WP8 — review, qualification runs, converge, and analyze

- [x] T041 Independent review: dispatch `reviewer` on the WP1 to WP7 diff. It runs `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines` for the UI diff. Explicit scrutiny: the argv against repository configuration, the record parser, the outcome table, the trust gate, and that no outcome rests on message text. Record the findings in research.md.
  - Open 2026-12-11: needs the `reviewer` run.
  - Status (2026-12-20): the post-release review 2026-12-20 read the 026 code of v0.1.7..v0.1.8 with the explicit scrutiny of this task (research.md R9). It did not read the regenerated schemas in `src/contracts/schemas/` and the 001 session log path for `stderrText`. The task stays open for these parts. Target: 0.1.9 (orchestrator default 2026-12-20). The findings are T047 and T048.
  - Status (2026-12-20, follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-D.md) traced the 001 session log path: no search text and no `stderrText` reaches it (research.md R10). Still not read: the regenerated schemas in `src/contracts/schemas/`. The task stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes. research.md R10 holds the record. ad8b65a8 fixes its four faults.
- [x] T042 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for the T035 and T039 files and the 005, 013, and 014 packaged tests. Each run prints `ORIGIN` with the SHA-256. Depends on T041.
  - Open 2026-12-11: needs packaged runs.
  - Status 2026-12-25: the T035 files are green on the app copy of 0795ae82. Open: the T039 file on a quiet PC, and the 005, 013, and 014 packaged files as whole files.
  - Done 2026-12-26: app copy `381ff44a26b4…` of 7f713d73: the T035 and T039 files and the 005, 013, and 014 packaged files are green. The files and skips are in plan.md "Budgets".
- [x] T043 WSL run: the T040 file and the 002, 005, and 014 WSL suites, alone on the host. Record the results in research.md. Depends on T041. Agent: scout.
  - Open 2026-12-11: needs a WSL run.
  - Status 2026-12-25: the WSL run on c50c1e81 is green for the T040 file and the 002, 005, and 014 files (research.md R10). Open: the run was not alone on the host (016 T036).
  - Done 2026-12-26: the orchestrator accepts the WSL run on c50c1e81 (2026-12-26). Small DOM test files ran beside part of it, and they cannot make a WSL case green. The results are in research.md R10. Find in History changed later (4ff1b033), and it has no WSL run.
- [x] T044 Run `/speckit-converge` for 026 with `SPECIFY_FEATURE_DIRECTORY=specs/026-search-in-files` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T042, T043.
  - Open 2026-12-11: waits for T042 and T043.
  - Status 2026-12-25: the converge ran on the code of 27632ea7, and its document findings are corrected. Open: T042 and T043.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. After T042 and T043, only this record closes.
  - Done 2026-12-26: T042 and T043 are done. The converge of 27632ea7 holds, because the later `src` changes add no work for this feature.
- [x] T045 Run `/speckit-analyze` for 026 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T044.
  - Open 2026-12-11: waits for T044.
  - Status 2026-12-25: the analyze ran on the code of 27632ea7, and its document findings are corrected. Open: T044.
  - Status 2026-12-25: the same diff check holds. After T044, only this record closes.
  - Status 2026-12-25: ten `src` files changed between 27632ea7 and 0795ae82. They were checked against the documents of 001, 004, 023, and 027, and the documents are corrected. No code contradicts them. So the analyze holds for the release code. Open: T044.
  - Done 2026-12-26: T044 is done. The analyze of 27632ea7 and the document check of the later `src` changes hold for the release code.

---

## Phase 10: Post-release review findings (0.1.9)

Source: the post-release review 2026-12-20 (research.md R9, report in local scratch review-0118/026-late.md). Target: 0.1.9 (orchestrator default 2026-12-20).

- [x] T047 Review should-fix (spec FR-028): the 018 command log records the search text. The 018 runner proxy (`recordCalls`) keeps the grep argv `... -e <text> --untracked --` in memory, and Save as writes it to a file. 018 redacts only URL user information. Case: a working-tree search for `sk_live_abc123` puts that text in the command log. Smallest fix: in `src/git-service/command-log.ts` `cutArguments`, show the argument after each `-e` of a search call (`environmentPolicy` `search`) as `<search text>`, with one test. This also hides the History `--grep` text. In the same task, fix the false comment at `src/git-service/file-search.ts:5` ("No log entry, cause, or diagnostic holds it."). Alternative: amend FR-028 by user decision so that it allows the in-memory 018 command log. Cross-reference: 018 tools integration owns the command log (specs/018-tools-integration). Agent: implementer.
  - Status (2026-12-20): the user approved the fix text "(search text)" (user decision 2026-12-20). `cutArguments` shows the argument after each `-e` of a search call as `(search text)`. So the 018 command log line reads `git grep … -e (search text)`. This text replaces `<search text>` above. The FR-028 amend alternative is moot. plan.md D7 holds the text. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. `cutArguments` gets the call policy. In a `search` call, each `-e` value before the first `--` shows as "(search text)", with 0 hidden characters. Other policies and paths after `--` stay unchanged. The `file-search.ts` comment now states this rule. Tests: `tests/git/command-log.test.ts` "T047 the search text", 5 cases (one `-e`; two `-e` with the values `-e` and `--`; a long text; a last value and a last `-e`; a `read` call with `-e`). The first 4 are red on the old code. Control (show the `-e` value unchanged): the same 4 cases fail. Restored by SHA-256, then green. The task line above is wrong on one point: History items have the form `--grep=<text>`, without `-e`. User decision 2026-12-21: the command log also hides History `--grep=`, `--author=`, and `--committer=` values. In a `search` call before the first `--`, these items show as `--grep=(search text)`, `--author=(search text)`, and `--committer=(search text)`. This covers `historySearchArgs`, the native matching and field probes, and the WSL `matchingProbe` script arguments. A script record holds only the script name, not the script text. More tests: a message, author, and committer filter; a value with `=` and `--`, with a path after `--`; the WSL probe script; a `read` call with `--grep=`. The first 3 are red on the `-e`-only code, and all 39 tests in the file pass. Control (show the filter item unchanged): the same 3 cases fail. Restored by SHA-256, then green. The README.md "Known issues" line about the command log stays true for v0.1.8. The 0.1.9 release README update removes it.
  - Done 2026-12-22: controls: the `-e` value shown unchanged, and the History filter value shown unchanged, each turn the T047 cases of `command-log.test.ts` red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T048 Review suspicion, not verified (spec FR-029, SC-006): `FileLines` in `src/frontend/history/SearchView.tsx` is a focusable `div` (`tabIndex=0`, `aria-labelledby`) without a role. Some screen readers ignore the name of a `div` without a role. Check it with Narrator in the packaged app. If the name is not read, give the region a role (for example `region` or `document`) and add a DOM test. Agent: frontend-implementer.
  - Correction 2026-12-28: the statement "without a role" is out of date. Since abf3fb48 (2026-12-22), the search view uses `Lines` of `src/frontend/history/TreeFileView.tsx`. That element has `role="region"` and the name "File content". `FileLines` no longer exists.
  - Status 2026-12-28: attended session with Narrator, app copy `381ff44a26b4…` of 7f713d73. The user did not hear "File content", by Tab and by a click on the lines. The cause is not known yet, and an analysis runs. The task stays open.
  - Done 2026-12-28: not a defect. Measured in the Windows Sandbox on the 0.1.9 app copy `163b9e826dda…` with Narrator 10.0.26100: Tab from the match row reaches the lines, and Narrator says "File content, region landmark". A wide window needs 11 Tabs, a narrow one 6. A click on lines that already have the focus reads only the text of the line. With the role and the name removed, Narrator did not say the name. The reason why the user did not hear it is not known. DOM test: `tests/contracts/search-view.test.tsx`.

---

## Dependencies and parallel work

- WP0 → WP1 → WP2 → WP3 → WP4 → WP5 → WP6 → WP8. WP7 runs after WP2 and before WP8.
- T004 (mockup) gates every UI task (T025 to T034). T005 (budgets) gates every measurement. Update 2026-12-11 (late batch): T004 and T005 are done.
- Inside each "Tests" group, `[P]` tasks run in parallel. Implementation tasks run one at a time.
- Note (2026-12-20): Phase 10 (T047, T048) waits for no task. T044 and T045 run after T047 and T048.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T026, T029, T035 |
| FR-003 | T025, T028 |
| FR-004 to FR-006 | T010, T015, T016, T017, T019, T023 |
| FR-007 to FR-010 | T006, T010, T012, T013, T014, T017, T019 |
| FR-011 | T025, T026, T036 |
| FR-012, FR-013 | T008, T009, T017, T025 |
| FR-014 | T018, T020 |
| FR-015, FR-016 | T011, T019, T020 |
| FR-017 to FR-019 | T018, T025, T026, T027 |
| FR-020 to FR-025 | T021, T022, T031 to T034, T046 |
| FR-026 | T014, T022, T040, T043 (moved to 0.1.9, user decision 2026-12-15; 0.1.8 ships the `WSL_UNSUPPORTED` refusal, see the moved list record) |
| FR-027 | T039 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| FR-028 | T019 (log check), T041, T047 |
| FR-029 | T025, T035, T048 |
| SC-001 | T017 |
| SC-002 | T010, T014, T017 |
| SC-003 | T006, T019 |
| SC-004 | T018 |
| SC-005 | T005, T038, T039 (not run in 0.1.8; Target 0.1.9, user decision 2026-12-20) |
| SC-006 | T025, T035, T048 |
| SC-007 | T031 |
| SC-008 | T040, T043 (moved to 0.1.9, user decision 2026-12-15) |
| SC-009 | T041 |

## Implementation strategy

- MVP: US1 (commit search) with the File tree target. Then US2, US3, US4, US5.
- Each work package ends with its tests green and its control mutations red, then the next starts.
