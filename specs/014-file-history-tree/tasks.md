---

description: "Task list for the File History and File Tree feature"
---

# Tasks: File History and File Tree

**Input**: Design documents from `specs/014-file-history-tree/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-010) and plan.md D8 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe of research.md R5 comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0, and Phases 2 to 9 are WP1 to WP8. Phase 10 holds the review, the qualification runs, the converge, and the analyze. Story tasks carry `[USn]` labels. WP4 depends only on WP1, so it can run beside WP2 and WP3.

**Cross-feature dependencies**: WP6 needs 012 WP5 (the History file-list row menu, the `commitFileList` scope, and multi-select; 012 tasks T029 to T040) and 013 WP5a (`shortcuts.ts`, `action-menu.tsx`, and the group 2 layout). WP7 needs 012 WP6 (the app-folder override; 012 tasks T041, T042, and T044). At commit 1d1090e9 none of these exist in this branch. Paths that they create carry "(from 012 WP5)", "(from 012 WP6)", or "(from 013 WP5a)".

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US4).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T002 to T004 hold the only edits of `specs/002-full-history/` to `specs/013-file-menu-tools/` and `docs/project-brief.md`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles (plan.md D8): `git rev-list` with the same paths and flags, the full `git rev-list --parents` for the edges, `git ls-tree -z -l`, and `git cat-file blob`. Tests compare OID sets, edge sets, listing records, and content by SHA-256.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-010).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed 0.1.5 package.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, and mockup

**Agent**: implementer (T001 to T004); frontend-implementer with the `arbareto-ux` skill, no code (T005); a separate agent runs analyze (T006).

- [ ] T001 Write `specs/014-file-history-tree/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file from the plan design and the main-session decisions of 2026-11-25 (local scratch). Depends on nothing.
- [ ] T002 Append "Superseded in part by 014 (2026-11-25): …" at the end of each cited 002 line, after any 012 or 013 note, as plan.md D10 states. Lines as of commit 1d1090e9: `specs/002-full-history/spec.md:133` (Scope Boundaries, path filters in scope), `:183` (FR-027, empty text with paths filters), `:185` (FR-029, a menu action starts the search), `:192` to `:194` (FR-033 to FR-035, the path no-match text), `:201` (FR-039, the count stays non-final until Git ends); `specs/002-full-history/contracts/operations.md:117` (Δ3 `searchHistory`: the new payload, the argv, the probe only with text, the unordered merge); `specs/002-full-history/data-model.md:7` (§1, the `filterPaths` field) and `:112` (§6, text and/or paths). Change no test file. Depends on T001.
- [ ] T003 Append the same notes for 005, 004, 012, and the brief: `specs/005-inspection-file-actions/spec.md:338` (File history and the Files tab go to 014; Open with stays with 013), `:382` (FR-005, the tab strip), `:384` (FR-007, the sticky file), `:448` (FR-053, Blame from the tree); `specs/005-inspection-file-actions/contracts/operations.md:56` (Δ3 `readBlame` source `BlameTreeFile`) and `:214` (Δ5, the tree limits); `specs/005-inspection-file-actions/data-model.md:116` (§10, the tree blame source); `specs/004-workbench-ux/spec.md:582` (FR-118, the File tree content region); `specs/012-revert-from-history/spec.md:238` (FR-022, the navigation group before the destructive group) and `:289` (FR-045, H, F, and T join `commitFileList`); `specs/012-revert-from-history/plan.md:171` (D10 key scope) and `:215` (D12 menu groups); `docs/project-brief.md:54` (the "File archaeology" row). Depends on T001.
- [ ] T004 After 013 merges into this branch: find the group 2 line "Reserved for 014, not rendered" in `specs/013-file-menu-tools/spec.md` and `specs/013-file-menu-tools/plan.md`. Append the note "Superseded in part by 014 (2026-11-25): the items are rendered." after any other note. This task blocks only WP6. Depends on T001 and the 013 merge.
- [ ] T005 Build the mockup through the `arbareto-ux` skill on the same canvas as 012 and 013: the 013 group 2 with H, F, and T; the path chip with one and several paths; the searching state; the no-match texts; the sticky file with the rename notice and "Add <old> to the filter"; the moved-selection notice; the "File tree" tab with the reveal, a folder at its limit, and the content states (text, link, submodule, binary, size, lines); Blame from the tree. Show the light theme, the dark theme, and a forced-colors theme. Present it to the user with the spec "Defaults chosen" list and main-session decisions 1 and 3, which differ from Git Extensions. Record the answers in spec.md Clarifications and plan.md D9. Depends on T001.
- [ ] T006 Run `/speckit-analyze` for 014 with `SPECIFY_FEATURE_DIRECTORY=specs/014-file-history-tree` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 014 documents. Depends on T001 to T003. Agent: separate session.

---

## Phase 2: WP1 — contracts

**Agent**: implementer.

- [ ] T007 Write failing contract tests in `tests/contracts/history-path-contract.test.ts` and `tests/contracts/file-tree-contract.test.ts`, and the vectors `tests/vectors/valid/history-path-*.json`, `tests/vectors/invalid/history-path-*.json`, `tests/vectors/valid/file-tree-*.json`, and `tests/vectors/invalid/file-tree-*.json` (contract Δ10): `searchHistory` with `paths` (1 and 32 items), with `text` and `paths`, without both; 33 paths; `readTree` both payloads; `readTreeFile`; `BlameTreeFile`; the tree and content results; the new reasons of contract Δ9; the limits of contract Δ5. Add both files to `tests/groups.json` `parallel`. Depends on T006.
- [ ] T008 Implement the contracts in `src/contracts/envelope.ts` (`SearchHistory` near line 172, `BlameSource` near line 435, `ReadTree`, `ReadTreeFile`, `RepoPath`), `src/contracts/operations.ts`, `src/contracts/limits.ts` (`HISTORY_FILTER_PATHS`, `HISTORY_FILTER_PATH_BYTES`, `FILE_TREE_RETAINED_RECORDS`, `FILE_TREE_REVEAL_DEPTH`), and `src/contracts/errors.ts` (`UNSUPPORTED_FILTER_TEXT_REASONS`, the `OUTPUT_LIMIT` reasons). Then run `bun run export:schemas` for `src/contracts/schemas/`. Depends on T007.
- [ ] T009 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, `bun run test:fast`, then `bun run build` and `cargo check --locked --manifest-path src-tauri/Cargo.toml` (`build.rs` reads the regenerated schema; `Local: Rust`). Control mutation: raise the `paths` maximum to 33 in `envelope.ts`; `test:contracts` must turn red. Depends on T008.

---

## Phase 3: WP2 — path search service

**Agent**: implementer-xhigh. The 002 git and contract suites stay the gate.

### Probes (write first)

- [ ] T010 Write the probes in `tests/git/history-path-facts.test.ts` on the selected Git (research.md R5): (a) the order-break fixture of plan.md D8 (a kept side ref merged with `-s ours`, a side tip dated at or after the merge, a path commit between them); print whether the default-mode `rev-list --date-order -- <path>` stream is a subsequence of the full `rev-list --date-order` order; (b) each of `GIT_ICASE_PATHSPECS=1`, `GIT_GLOB_PATHSPECS=1`, `GIT_NOGLOB_PATHSPECS=1`, and `GIT_LITERAL_PATHSPECS=0` set in the Git child environment with global `--literal-pathspecs`; print the exit code and the match set for `A.txt` beside `a.txt` and for `a*b[1].txt`; (c) the TREESAME merge edge drop and the `--follow` facts of research.md R2 P1 to P3 on this Git. Add the file to `tests/groups.json` `parallel`. Depends on T009.
- [ ] T011 Fact gate: run T010 on Windows and in `Ubuntu-26.04`. Copy every `OBSERVATION` line into research.md R7 with the date and the versions. Update research.md R2 P3 and R5. Then run `/speckit-analyze`. Depends on T010. Agent: scout runs, implementer edits.
- [ ] T012 Only when T011 shows an effect of a `GIT_*_PATHSPECS` variable: write a failing test in `tests/contracts/history-contract.test.ts` (it already reads `git-environment.json`) that the remove list holds the 4 variables, then add them to the remove list in `src/contracts/git-environment.json`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` for `git_env.rs` (`Local: Rust`). When T011 shows no effect, record that in research.md R5 and close this task without a change. Depends on T011.

### Tests (write first)

- [ ] T013 [US1] Add the large fixtures H200KP and H1MP to `tests/git/history-fixtures.ts` beside `H200K` and `H1M` (near line 393): each commit changes one file in a two-level tree, plus a "hot" file every 200th commit; H1MP not cached by default (research.md R6). Add a shape test in `tests/git/history-path.test.ts` that counts the commits that change the hot file. Depends on T011.
- [ ] T014 [P] [US1] [US2] Write failing tests in `tests/git/history-path.test.ts` (plan.md D8): the match set equals `rev-list` with the same paths and flags; the edges equal the 002 FR-033 rule from the full `rev-list --parents`; text plus path; commit-graph on and off; the fixtures order-break, `git mv` renames, `a*b[1].txt`, `:(glob)x`, `-x`, `A.txt` beside `a.txt`, a non-UTF-8 name, a folder, a shallow clone, a treeless partial clone (`OBJECT_MISSING` with the remedy); every invalid path set of contract Δ3 refuses with zero Git processes; a repeated OID gives `MALFORMED_GIT_OUTPUT`; a path-only search runs no matching probe; the searching state (`known` 0 and no final count before the stream ends); Cancel stops the search and its load as 002 SC-010; the service log lines hold no file content (spec FR-037). Depends on T013.
- [ ] T015 [P] [US1] Write failing argv tests in `tests/git/history-path-argv.test.ts`: no `--follow` and no `--parents` in a path search; `--literal-pathspecs` present; `--` before the paths; the grep items only with text. Depends on T011.
- [ ] T016 Add `tests/git/history-path.test.ts` and `tests/git/history-path-argv.test.ts` to `tests/groups.json` `parallel`. Depends on T014, T015.

### Implementation

- [ ] T017 Implement the path search argv in `src/git-service/commands.ts` (contract Δ3 command; `READ_OPTIONS` at line 7). Depends on T016.
- [ ] T018 Implement the unordered mode of `SearchMerge` in `src/git-service/history-search.ts` (class at line 66): the `Uint8Array` flags by topology ID, `known` 0 until the end, the repeated-OID failure, the end check (data-model §2). Depends on T017.
- [ ] T019 Implement `filterPaths`, the path validation, the probe skip, and the `failedRead` mapping in `src/git-service/history-view.ts` (`probes` near line 539, `failedRead` near line 346, `orderBroken` near line 674). Depends on T018.
- [ ] T020 WP2 verification: `bun run typecheck`, `bun run test:git`, `bun run test:contracts`. Control mutations, one per run, each must turn `test:git` red: (1) restore the ordered rule for path searches in `history-search.ts`; (2) drop `--literal-pathspecs` from the path search in `commands.ts`; (6) remove the probe skip for path-only searches in `history-view.ts`. Depends on T019.

---

## Phase 4: WP3 — commit tree service

**Agent**: implementer.

- [ ] T021 [P] [US3] Write failing tests in `tests/git/commit-tree.test.ts` (plan.md D8): each root and folder listing equals `ls-tree -z -l`; folders first, then `compareNames`; the T reveal lists depth + 1 folders and gives `revealed`; a missing path gives `absent`; depth 65 gives `FILE_TREE_REVEAL_DEPTH`; content equals `cat-file blob` by SHA-256; a smudge-filter fixture proves that no filter runs (the filter writes a marker file that must not exist); `autocrlf`, `ident`, and `working-tree-encoding` fixtures show stored bytes; the binary attribute; a link target; a submodule reads nothing; the 4 MiB size refuses with no read; the line bound; the retained bound; an unknown mode or a `/` in a name gives `MALFORMED_GIT_OUTPUT`; a row outside the view gives `UNKNOWN_TARGET`; another generation gives `REPOSITORY_CHANGED`; `BlameTreeFile` equals the 005 blame of the same commit and path; `BlameTreeFile` on a link (record whether 005 blame accepts it, spec default for FR-027); Cancel and the 30 s deadline of `readTree` and `readTreeFile` leave no process (spec FR-030); the log lines hold no file content (spec FR-037). Depends on T020.
- [ ] T022 Add `tests/git/commit-tree.test.ts` to `tests/groups.json` `parallel`. Depends on T021.
- [ ] T023 Implement `src/git-service/commit-tree.ts` (new): `readTree` and `readTreeFile` (contract Δ3), and the tree listing arguments `treeListArgs` in `src/git-service/commands.ts`. Generalize `treeRecord` (`src/git-service/blame.ts:68`) and reuse `blobOf` (`blame.ts:127`) and `blobArgs` (`commands.ts:294`). Depends on T022.
- [ ] T024 Wire `readTree`, `readTreeFile`, and the `BlameTreeFile` source in `src/git-service/session.ts` and `src/git-service/blame.ts`. Depends on T023.
- [ ] T025 WP3 verification: `bun run typecheck`, `bun run test:git`. Control mutation (3): add `--filters` to the content read; `test:git` must turn red. Depends on T024.

---

## Phase 5: WP4 — Rust shell

**Agent**: implementer. `Local: Rust`. Depends on T009.

- [ ] T026 Add the `read_tree` and `read_tree_file` `#[tauri::command]` wrappers on the `read_blame` pattern in `src-tauri/src/ipc.rs` and `src-tauri/src/lib.rs`, and their entries in `src-tauri/build.rs` and `src-tauri/capabilities/main.json`. Do not change the argv gate in `src-tauri/src/process_requests.rs`. Depends on T009.
- [ ] T027 WP4 verification: `bun run build`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: remove `read_tree` from `capabilities/main.json`; the build or test must turn red. Depends on T026.

---

## Phase 6: WP5 — File tree components

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T009 and T005 (deviation from the design table: the mockup blocks WP5 too).

- [ ] T028 [US3] Write failing DOM tests in `tests/contracts/file-tree-browser.test.tsx` for `TreeBrowser` and `TreeFileView` with a fake bridge: one Tab stop with roving focus; arrows, Home, End, Right expands, Left collapses; lazy expansion sends one `readTree` per folder; folders first; the reveal expands, selects, scrolls to, and focuses; the `limited` folder text; the content states (text, link, submodule, binary, size, lines) with the plan.md D9 texts; the content region is selectable (004 FR-118); the "Blame" button and its unavailable reasons. Add the file to `tests/groups.json` `parallel`. Depends on T009, T005.
- [ ] T029 Implement `src/frontend/history/TreeBrowser.tsx`, `src/frontend/history/TreeFileView.tsx`, and `src/frontend/state/commit-tree.ts` (all new). Reuse the `FileTree` roving pattern of `src/frontend/history/CommitChanges.tsx` (near line 350) and the virtual lines of `src/frontend/blame/BlameView.tsx`. Depends on T028.
- [ ] T030 WP5 verification: `bun run typecheck`, `bun run test:contracts`. Control mutation (4): sort files before folders in `TreeBrowser.tsx`; `test:contracts` must turn red. Depends on T029.

---

## Phase 7: WP6 — History integration

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T025, T027, T030, T005, T004; 012 WP5 (012 T029 to T040); 013 WP5a.

### Tests (write first; do not edit `tests/groups.json` except in T033)

- [ ] T031 [P] [US1] [US2] [US3] Write failing tests in `tests/contracts/history-path-menu.test.tsx` and `tests/contracts/shortcuts-014.test.ts`: the items "Show in File tree" (T), "Filter file in grid" or "Filter <n> files in grid" (F), and "File history" (H) in the 013 group 2 order of spec FR-031; without 013 group 2, the navigation group before the 012 destructive group; the reasons (non-UTF-8 path, 33 rows, deleted row for T); `aria-keyshortcuts`; H, F, and T only in `commitFileList` (from 012 WP5), not during an IME composition or in an editable field; Ctrl+Shift+H in the History view; no conflict in `BY_KEY` (from 013 WP5a). Depends on T030.
- [ ] T032 [P] [US1] [US2] [US3] Write failing tests in `tests/contracts/history-path-filter.test.tsx`, `tests/contracts/history-sticky-file.test.tsx`, and `tests/contracts/commit-tree-tab.test.tsx`: the chip for one and several paths with its tooltip; ✕, "Show all files", and Ctrl+Shift+H clear it; AND with the message text; Enter with text and paths; text cleared leaves paths; chip cleared leaves text or the full view; Refresh and a scope switch keep the paths; highlight mode; the searching state shows no no-match text and no final count before the end; the FR-013 texts; H moves the focus to the History list and F keeps it; the sticky file over tree order; the rename notice and "Add <old> to the filter"; the button at 32 paths; the moved-selection notice; the Working directory and Index rows above a path-filtered list stay unchanged; the tab strip "Changed files (<n>) | File tree"; T switches the tab and reveals; a new commit re-reveals the path or shows the FR-025 text; the constrained window profile. Depends on T030.
- [ ] T033 Add the T031 and T032 files to `tests/groups.json` `parallel`. Depends on T031, T032.

### Implementation

- [ ] T034 Implement `filterPaths` in `src/frontend/state/history-view.ts` (kept on Refresh and scope switch), the chip and "Show all files" in `src/frontend/history/HistoryList.tsx` (beside the scope chip), the AND with the text in `src/frontend/history/HistoryFilter.tsx`, the searching state, and the `searchHistory` and tree calls in `src/frontend/bridge.ts`. Depends on T033.
- [ ] T035 Implement the menu items and the tab strip, the sticky file (the first-file rule near line 188), the rename notice, and the moved-selection notice in `src/frontend/history/CommitChanges.tsx`; the H, F, T, and Ctrl+Shift+H actions in `src/frontend/keyboard/shortcuts.ts` (`KEYS` near line 176; `commitFileList` from 012 WP5); the wiring in `src/frontend/app/Workbench.tsx`. Depends on T034.
- [ ] T036 WP6 verification: `bun run typecheck`, `bun run test:contracts`, `bun run test:fast`. Control mutation (5): use the first file in tree order instead of the sticky file in `CommitChanges.tsx`; `test:contracts` must turn red. Depends on T035.

---

## Phase 8: WP7 — packaged tests through an app-folder copy

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T036 and 012 WP6 (`readAppFolder` in `tests/windows/installed-app.ts`, from 012 WP6).

- [ ] T037 Probe in the packaged build through `findInstalledApp(readAppFolder)` (from 012 WP6) and `ARBARETO_PROFILE_ROOT`: whether WebView2 delivers Ctrl+Shift+H to the page; the T reveal time at depth 1, 8, and 64. Record `OBSERVATION T037` lines in research.md R7. Check the uninstall entry and the SHA-256 of the installed `arbareto.exe` before and after: both stay unchanged. Depends on T036.
- [ ] T038 Fix the budgets: present plan.md "Budgets" B1 to B9 with the T037 results to the user before any measurement. Record the fixed values in spec.md SC-007 and plan.md "Budgets", and the approval in research.md R7 (constitution VII). Depends on T037.
- [ ] T039 [P] [US1] [US2] [US3] Write `tests/windows/history-path-packaged.test.ts` and `tests/windows/file-tree-packaged.test.ts` through `findInstalledApp(readAppFolder)`, CDP, and UIA, with no OS input: H, F, and T by key and by the row menu (right click, Shift+F10, the Menu key); the chip and Ctrl+Shift+H; the sticky file and the rename notice; the File tree keyboard, the reveal, and Blame; text sizes 150% and 225% and a contrast theme (SC-008). Depends on T037.
- [ ] T040 [P] Write `tests/windows/history-path-perf.test.ts` and `tests/windows/file-tree-perf.test.ts` with the T038 budgets: B1 on H200KP and B2 on H1MP (cold and warm, with and without a commit-graph, next to Git's own `rev-list` time); B3 memory; B4 Cancel; B5 to B8 on tree fixtures; B9 input targets during every search and tree read. Record the results in research.md R7. Depends on T038.

---

## Phase 9: WP8 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T036.

- [ ] T041 [US4] Write `tests/wsl/history-path-wsl.test.ts` and `tests/wsl/file-tree-wsl.test.ts` in `Ubuntu-26.04` (spec US4, SC-009): the fixtures of T014 and T021 with the oracles inside the distro; an executable file and a link; mode 0755 shows as executable. Add both files to `tests/groups.json` `serial` with the reason "WSL path search and tree reads in the distro". Depends on T036.

---

## Phase 10: Review, qualification runs, converge, and analyze

- [ ] T042 Independent review: dispatch `reviewer` on the WP1 to WP8 diff. It runs `ponytail-review` and a manual correctness, security, and heuristics review, plus `web-design-guidelines` for the UI diff. Explicit scrutiny: path safety (argv, `--literal-pathspecs`, the environment), no filter in the content read, and the unordered merge. Record the findings in research.md R7. Fix CRITICAL and HIGH findings before T043. Depends on T039, T040, T041.
- [ ] T043 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder under `%LOCALAPPDATA%` as 012 T041 recorded it, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for the T039 and T040 files and the 002 and 005 packaged tests. Each run prints `ORIGIN` with the SHA-256. Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged. Record the results in research.md R7. `Local: package`. Depends on T042. Agent: scout.
- [ ] T044 WSL run: `bun run test:all` serial group with the T041 files and the 002 and 005 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T042. Agent: scout.
- [ ] T045 Run `/speckit-converge` for 014 with `SPECIFY_FEATURE_DIRECTORY=specs/014-file-history-tree` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T043, T044.
- [ ] T046 Run `/speckit-analyze` for 014 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T045.

---

## Dependencies and parallel work

- WP0 (T001 to T003, T006) blocks everything. T005 (mockup) blocks WP5 and WP6. T004 (the 013 note) blocks only WP6.
- WP1 (T007 to T009) blocks WP2, WP4, and WP5.
- WP2 (T010 to T020) blocks WP3.
- WP3 (T021 to T025) blocks WP6.
- WP4 (T026, T027) runs beside WP2 and WP3. It blocks WP6.
- WP5 (T028 to T030) runs beside WP2 to WP4 after T009 and T005. It blocks WP6.
- WP6 (T031 to T036) also waits for 012 WP5 and 013 WP5a. It blocks WP7 and WP8.
- WP7 (T037 to T040) also waits for 012 WP6.
- WP7 and WP8 (T041) block Phase 10.
- Parallel groups: T014 and T015; T031 and T032; T039 and T040; WP4 beside WP2 and WP3; WP5 beside WP2 to WP4.
- WSL tasks (T041, T044) and packaged runs (T037, T043) run alone on the host.
- `tests/groups.json`: T007, T010, T016, T022, T028, T033, and T041 each add lines. When two work packages run at the same time, the orchestrator merges these one-line additions. Otherwise run them in sequence.

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001, SC-010 (authoritative facts only) | T010, T014, T042 |
| FR-002 (read only, no repository program, no download) | T014, T021, T042 |
| FR-003, FR-004, SC-004 (literal paths, bounds) | T007, T010, T012, T014, T015 |
| FR-005 (non-UTF-8 path) | T014, T031 |
| FR-006 to FR-009, FR-013, FR-014 (F, chip, AND, texts, refresh) | T014, T031, T032, T034 |
| FR-010, FR-011, SC-001, SC-002 (commit set, graph) | T010, T013, T014, T018 |
| FR-012, FR-015, SC-005 (searching state, order, Cancel) | T014, T018, T019, T032 |
| FR-016 (shallow, partial clone) | T014, T019 |
| FR-017 to FR-021, SC-003 (H, sticky file, rename notice) | T014, T032, T035 |
| FR-022 to FR-030, SC-006 (File tree) | T021, T023, T028, T029, T032, T035 |
| FR-031 to FR-034 (menu, keys, selectable content) | T005, T031, T035, T037, T039 |
| FR-035, SC-009 (WSL) | T041, T044 |
| FR-036, SC-007 (budgets, responsiveness) | T038, T040, T043 |
| FR-037 (logs) | T014, T021, T042 |
| SC-008 (keyboard, contrast, text size) | T028, T031, T039, T043 |

## Implementation strategy

- MVP: US1 (F) through WP1, WP2, WP4, and the WP6 filter parts. Then US2 (H), US3 (T), and US4.
- Keep the 002 and 005 suites green at every step. The unordered merge in WP2 is the main risk.
