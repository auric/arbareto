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
- Oracles (plan.md D8): `git rev-list` with the same paths and flags, the full `git rev-list --parents` for the edges, `git ls-tree -z`, `git cat-file --batch-check` for sizes, and `git cat-file blob`. Tests compare OID sets, edge sets, listing records, and content by SHA-256.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-010).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed 0.1.5 package. Packaged runs use an app-folder copy under `%LOCALAPPDATA%`, as 013 does.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, and mockup

**Agent**: implementer (T001 to T004, T048); frontend-implementer with the `arbareto-ux` skill, no code (T005); the main session presents the budgets and the user fixes them (T047); scout runs the key probe (T049); a separate agent runs analyze (T006). The IDs T047 to T049 come after T046, because the task list existed before them; "Depends on" gives the order.

- [ ] T001 Write `specs/014-file-history-tree/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file from the plan design and the main-session decisions of 2026-11-25 (local scratch). Depends on nothing.
- [ ] T002 Append "Superseded in part by 014 (2026-11-25): …" at the end of each cited 002 line, after any 012 or 013 note, as plan.md D10 states. Each cite is a rule line, never a heading. Lines as of commit c80fcf8f (unchanged since 1d1090e9): `specs/002-full-history/spec.md:133` (Scope Boundaries, path filters in scope), `:181` (FR-025, a path-only search needs no matching probe), `:183` (FR-027, empty text with paths filters), `:185` (FR-029, a menu action starts the search), `:192` to `:194` (FR-033 to FR-035, the path no-match text), `:201` (FR-039, the count stays non-final until Git ends); `specs/002-full-history/contracts/operations.md:126` (empty text with paths is a search), `:128` (the probe only with text), `:129` (the command gains `-- <p>…`), `:137` (with paths, the unordered merge replaces the order rule); `specs/002-full-history/data-model.md:117` (§6 `text` optional with paths), `:118` (§6 `matches`: flags in unordered mode), `:125` (§6 known state: no row known until the stream ends). Change no test file. Depends on T001.
- [ ] T003 After 012 merges into this branch: append the same notes for 005, 004, 012, and the brief. Lines as of commit c80fcf8f: `specs/005-inspection-file-actions/spec.md:338` (File history and the Files tab go to 014; Open with stays with 013), `:382` (FR-005, the tab strip), `:384` (FR-007, the sticky file), `:448` (FR-053, Blame from the tree); `specs/005-inspection-file-actions/contracts/operations.md:56` (Δ3 `readBlame` source `BlameTreeFile`) and `:222` (Δ5 retained listings: plus one tree per view); `specs/005-inspection-file-actions/data-model.md:119` (§10 request `source`, the tree blame source); `specs/004-workbench-ux/spec.md:582` (FR-118, the File tree content region); `docs/project-brief.md:54` (the "File archaeology" row). Each note goes after any 012 or 013 note present at that time; 013 also notes 005 `spec.md:338`. For 012, cite by ID, not by line, because the 012 branch still moves: `specs/012-revert-from-history/spec.md` FR-022 (group order), FR-022a (Copy path item), and FR-045 (H, F, and T join `commitFileList`); `specs/012-revert-from-history/plan.md` D10 ("Frontend": key scope and menu group order) and D12 ("UI, keys, and menus"). The note states that H, F, and T sit in the 013 group 2. The 012 merge can move the 005 lines too; check each line text before the note. This task blocks only WP6. Depends on T001 and the 012 merge.
- [ ] T004 After 013 merges into this branch: append the note "Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved." after any other note, on each 013 line of spec.md "Supersedes". 013 is being edited again, so find each line by its FR, section, or task ID first. Lines as of 013 commit f3a2268a: `specs/013-file-menu-tools/spec.md:234` (Scope Boundaries), `:341` (FR-050), `:435` (default "The 014 items are not shown in 013"); `specs/013-file-menu-tools/plan.md:271` (D11 group 2, "Reserved for 014, not rendered"), `:279` (`commitFileList` reserved keys); `specs/013-file-menu-tools/tasks.md:161` (T050, "H, F, T, and Ctrl+Shift+F do nothing") and `:163` (T052, "no 014 item rendered"). Change no test file; T031 flips the 013 asserts. This task blocks only WP6. Depends on T001 and the 013 merge.
- [ ] T005 Build the mockup through the `arbareto-ux` skill on the same canvas as 012 and 013: the 013 group 2 with H, F, and T; the path chip with one and several paths; the searching state; the no-match texts; the sticky file with the rename notice and "Add <old> to the filter"; the moved-selection notice; the "File tree" tab with the reveal, a folder at its limit, and the content states (text, link, submodule, binary, size, lines); the plan.md D9 states "Path missing" ("<path> is not in this commit."), "Reveal stopped" (the `limited` reveal), "Reveal limit", and "Tree reloaded"; Blame from the tree. Show the light theme, the dark theme, and a forced-colors theme. Present it to the user with the spec "Defaults chosen" list and main-session decisions 1 and 3, which differ from Git Extensions. Record the answers in spec.md Clarifications and plan.md D9. Show the menu order T, F, H (spec FR-031) as the pending default. Depends on T001.
- [ ] T047 Fix the budgets (constitution VII): present plan.md "Budgets" B1 to B10 to the user, with the 002 CPU and memory rule and the B10 estimate. The user fixes every value, B7 included. Record the fixed values in spec.md SC-007 and plan.md "Budgets", and the approval with the date in research.md R7. No measurement runs before this task. Depends on T001. Blocks T007.
- [ ] T048 Note task, no code: keep the research.md R5 open item that 005 `readBlame` step 1 (`ls-tree -z -l`, `src/git-service/commands.ts:285`) can meet the `BAD` size in a blobless clone (research.md R2 P4). Report it to the user as a separate feature 005 follow-up. `BlameTreeFile` does not inherit it: it reads the size through `cat-file --batch-check` (plan.md D5 "Blame"). Change no 005 file. Depends on T001.
- [ ] T049 Probe on the 013 T066 pattern, before T035: run `bun run build:service` and `bun run package` in this branch, copy the app folder of that packaged build under `%LOCALAPPDATA%` as 012 T041 recorded it (harness rule above), and start the copy's executable by its path with `ARBARETO_PROFILE_ROOT` set to a scratch folder. Never use the installed 0.1.5 candidate, and change no installed file. Through CDP, attach a `keydown` listener to the page and record whether WebView2 delivers Ctrl+Shift+H as `keydown`, with `key`, the modifier flags, and `repeat`. The probe needs no 014 code. Print `OBSERVATION T049:` with the app version, the WebView2 version, and the Windows version, and copy it into research.md R7. When the key does not arrive, stop and report; FR-033 then needs a user decision before T035. Check the uninstall entry and the SHA-256 of the installed `arbareto.exe` before and after: both stay unchanged. Remove the listener and end the app by PID with a timeout. `Local: Windows`, `Local: package`. Depends on T001. Agent: scout.
- [ ] T006 Run `/speckit-analyze` for 014 with `SPECIFY_FEATURE_DIRECTORY=specs/014-file-history-tree` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 014 documents. Depends on T001, T002, and T048. Agent: separate session.

---

## Phase 2: WP1 — contracts

**Agent**: implementer.

- [ ] T007 Write failing contract tests in `tests/contracts/history-path-contract.test.ts` and `tests/contracts/file-tree-contract.test.ts`, and the vectors `tests/vectors/valid/history-path-*.json`, `tests/vectors/invalid/history-path-*.json`, `tests/vectors/valid/file-tree-*.json`, and `tests/vectors/invalid/file-tree-*.json` (contract Δ10): only the schema layer of plan.md D2: `searchHistory` with `paths` (1 and 32 items), with `text` and `paths`, without both; 0 and 33 paths; a path that is not a string; an unknown field; `readTree` both payloads; `readTreeFile`; `BlameTreeFile`; the tree results without a size field and the content results; the folder `completeness` vectors of contract Δ10 (the 005 `ChangesLimited` form `{state: "limited", code: "OUTPUT_LIMIT", reason, shown}` with each of `STATUS_LISTING_BYTES`, `STATUS_LISTING_RECORDS`, `FILE_TREE_RETAINED_RECORDS`, and `COMMIT_CHANGES_RESULT_BYTES`, `shown` 0, and no entries; invalid without a reason, with `FILE_TREE_REVEAL_DEPTH`, with `shown` not equal to the entry count, or with entries); the three `revealed` states of data-model §5, `limited` with its `folderId`; the new reasons of contract Δ9; the limits of contract Δ5. The service path checks belong to T014. Add both files to `tests/groups.json` `parallel`. Depends on T006 and T047.
- [ ] T008 Implement the contracts in `src/contracts/envelope.ts` (`SearchHistory` near line 172, `BlameSource` near line 435, `ReadTree`, `ReadTreeFile`, `RepoPath`), `src/contracts/operations.ts`, `src/contracts/limits.ts` (`HISTORY_FILTER_PATHS`, `HISTORY_FILTER_PATH_BYTES`, `FILE_TREE_RETAINED_RECORDS`, `FILE_TREE_REVEAL_DEPTH`), and `src/contracts/errors.ts` (`UNSUPPORTED_FILTER_TEXT_REASONS`, the `OUTPUT_LIMIT` reasons). Then run `bun run export:schemas` for `src/contracts/schemas/`. Depends on T007.
- [ ] T009 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, `bun run test:fast`, then `bun run build` and `cargo check --locked --manifest-path src-tauri/Cargo.toml` (`build.rs` reads the regenerated schema; `Local: Rust`). Control mutation: raise the `paths` maximum to 33 in `envelope.ts`; `test:contracts` must turn red. Depends on T008.

---

## Phase 3: WP2 — path search service

**Agent**: implementer-xhigh. The 002 git and contract suites stay the gate.

### Probes (write first)

- [ ] T010 Write the probes in `tests/git/history-path-facts.test.ts` on the selected Git (research.md R5): (a) the order-break fixture of plan.md D8 (a kept side ref merged with `-s ours`, a side tip dated at or after the merge, a path commit between them); print whether the default-mode `rev-list --date-order -- <path>` stream is a subsequence of the full `rev-list --date-order` order; (b) each of `GIT_ICASE_PATHSPECS=1`, `GIT_GLOB_PATHSPECS=1`, `GIT_NOGLOB_PATHSPECS=1`, and `GIT_LITERAL_PATHSPECS=0` set in the Git child environment with global `--literal-pathspecs`; print the exit code and the match set for `A.txt` beside `a.txt` and for `a*b[1].txt`; (c) the TREESAME merge edge drop and the `--follow` facts of research.md R2 P1 to P3 on this Git. Add the file to `tests/groups.json` `parallel`. Depends on T009.
- [ ] T011 Fact gate: run T010 on Windows and in `Ubuntu-26.04`. Copy every `OBSERVATION` line into research.md R7 with the date and the versions. Update research.md R2 P3 and R5. When probe (a) observes no order break, add to T014 a test that feeds `SearchMerge` a synthetic match stream in reversed view order, so control mutation 1 stays red without a real break. Then run `/speckit-analyze`. Depends on T010. Agent: scout runs, implementer edits.
- [ ] T012 Only when T011 shows an effect of a `GIT_*_PATHSPECS` variable: write a failing test in `tests/contracts/history-contract.test.ts` (it already reads `git-environment.json`) that the remove list holds the 4 variables, then add them to the remove list in `src/contracts/git-environment.json`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` for `git_env.rs` (`Local: Rust`). When T011 shows no effect, record that in research.md R5 and close this task without a change. Depends on T011.

### Tests (write first)

- [ ] T013 [US1] Add the large fixtures H200KP and H1MP to `tests/git/history-fixtures.ts` beside `H200K` and `H1M` (near line 393): each commit changes one file in a two-level tree, plus a "hot" file every 200th commit; H1MP not cached by default (research.md R6). Add a shape test in `tests/git/history-path.test.ts` that counts the commits that change the hot file. Depends on T011.
- [ ] T014 [P] [US1] [US2] Write failing tests in `tests/git/history-path.test.ts` (plan.md D8): the match set equals `rev-list` with the same paths and flags; the edges equal the 002 FR-033 rule from the full `rev-list --parents`; text plus path; commit-graph on and off; the fixtures order-break, `git mv` renames, `a*b[1].txt`, `:(glob)x`, `-x`, `A.txt` beside `a.txt`, a non-UTF-8 name (spec SC-001: the folder and a UTF-8 sibling equal Git's log; the service refuses a path that is not well-formed UTF-8 with reason `path` and zero Git processes), a folder, a submodule path (the match set equals `rev-list` for the gitlink path), a merge commit and the root commit (the match set equals `rev-list` when the merge or the root commit is in the set and when it is out of it; the row cases are in T032), a shallow clone, a treeless partial clone (`OBJECT_MISSING` with the remedy); a view stopped at the 002 commit bound: a path search ends with the 002 limit reason and starts no Git process; a synthetic stream fed to `SearchMerge` with one flag more than `HISTORY_VIEW_COMMITS` gives `HISTORY_CHANGED` reason `order` and a stale view (spec FR-015); every service path check of plan.md D2 (empty, not well-formed UTF-8, NUL, leading or trailing `/`, empty, `.`, or `..` component, repeat, 4,097 bytes, a total of 16,385 bytes) refuses with its reason and zero Git processes; a repeated OID in a synthetic stream gives `MALFORMED_GIT_OUTPUT` and a stale view; a stream OID outside the view (no row below `served` at the end check) gives `HISTORY_CHANGED` reason `order` and a stale view; the end check runs only after both the stream and the load end; a path-only search runs no matching probe; the searching state (`known` 0 and no final count before the stream ends); Cancel stops the search and its load as 002 SC-010; the service log lines hold no file content (spec FR-037). Depends on T013.
- [ ] T015 [P] [US1] Write failing argv tests in `tests/git/history-path-argv.test.ts`: no `--follow` and no `--parents` in a path search; `--literal-pathspecs` present; `--` before the paths; the grep items only with text. Depends on T011.
- [ ] T016 Add `tests/git/history-path.test.ts` and `tests/git/history-path-argv.test.ts` to `tests/groups.json` `parallel`. Depends on T014, T015.

### Implementation

- [ ] T017 Implement the path search argv in `src/git-service/commands.ts` (contract Δ3 command; `READ_OPTIONS` at line 7). Depends on T016.
- [ ] T018 Implement the unordered mode of `SearchMerge` in `src/git-service/history-search.ts` (class at line 66): the `Uint8Array` flags by topology ID with the `HISTORY_VIEW_COMMITS` bound, `known` 0 until the end, the `malformed` signal for a repeated OID, the end check after both the stream and the load (data-model §2). Depends on T017.
- [ ] T019 Implement `filterPaths`, the path validation, the probe skip, and the `failedRead` mapping in `src/git-service/history-view.ts` (`probes` near line 539, `failedRead` near line 346, `orderBroken` near line 674). Depends on T018.
- [ ] T020 WP2 verification: `bun run typecheck`, `bun run test:git`, `bun run test:contracts`. Control mutations, one per run, each must turn `test:git` red: (1) restore the ordered rule for path searches in `history-search.ts`; (2) drop `--literal-pathspecs` from the path search in `commands.ts`; (6) remove the probe skip for path-only searches in `history-view.ts`. Depends on T019.

---

## Phase 4: WP3 — commit tree service

**Agent**: implementer.

- [ ] T021 [P] [US3] Write failing tests in `tests/git/commit-tree.test.ts` (plan.md D8): each root and folder listing equals `ls-tree -z`, and no listing argv holds `-l`; folders first, then `compareNames`; the T reveal runs at most depth + 1 listings (data-model §5) and gives `revealed`; a missing path gives `absent`; a reveal through a `limited` folder stops there and gives `{state: "limited", folderId}` with the ID of that folder, for the root and for a subfolder; depth 64 passes and depth 65 gives `FILE_TREE_REVEAL_DEPTH` with no Git process; each `limited` folder carries `{state: "limited", code: "OUTPUT_LIMIT", reason, shown: 0}` and no entries (data-model §4.1); a folder whose entries push the encoded result above 8 MiB gives reason `COMMIT_CHANGES_RESULT_BYTES`; a root folder of 100,000 entries with 21-byte names fits, and a subfolder of 99,999 such entries below a root of one entry fits (plan.md D5); a subfolder of 100,000 entries below a root of one entry gives `FILE_TREE_RETAINED_RECORDS`; a root folder of 100,001 entries gives `STATUS_LISTING_RECORDS` (bound order of plan.md D5); a folder of fewer than 100,000 entries whose listing output exceeds 32 MiB (long names, built with `git mktree`) gives `STATUS_LISTING_BYTES`; the size equals `cat-file --batch-check`; a blobless clone (`--filter=blob:none` from a local fixture): the listing of an old commit shows, the content of a missing blob gives `OBJECT_MISSING` with the remedy and runs no `cat-file blob`, and `BlameTreeFile` of a missing blob gives `OBJECT_MISSING` with the remedy and runs no `ls-tree` with `-l` (assert on the recorded argv); a treeless clone (`--filter=tree:0` from a local fixture): `readTree` of an old commit gives `OBJECT_MISSING` with the remedy and runs no fetch; in a fixture without a promisor remote and with one tree object removed, the nonzero `ls-tree` exit gives `GIT_FAILED`; in a fixture without a promisor remote and with one blob removed, the `cat-file --batch-check` `missing` line gives `GIT_FAILED` for the content and for `BlameTreeFile`, and no `cat-file blob` runs; the root commit lists its tree; T on a submodule path reveals and selects the submodule entry; content equals `cat-file blob` by SHA-256; a smudge-filter fixture proves that no filter runs (the filter writes a marker file that must not exist); `autocrlf`, `ident`, and `working-tree-encoding` fixtures show stored bytes; the binary attribute; a probe that prints `OBSERVATION T021` with the attribute source of the binary step: a `.gitattributes` that marks the file binary only in the work tree, only in the index, or only in the commit; a link target; a submodule reads nothing; a non-UTF-8 entry path gives reason `path` with no Git process; the 4 MiB size refuses with no content read; the line bound; the retained bound; an unknown mode or a `/` in a name gives `MALFORMED_GIT_OUTPUT`; `readTree {viewId, oid}` with another repository generation gives `REPOSITORY_CHANGED` at acceptance; a commit that is no row of the view, a released view, and a dropped `treeId` each give `UNKNOWN_TARGET`; `readTree {treeId, …}`, `readTreeFile`, and `BlameTreeFile` never give `REPOSITORY_CHANGED` (contract Δ8); `BlameTreeFile` equals the 005 blame of the same commit and path; `BlameTreeFile` on a link (record whether 005 blame accepts it, spec default for FR-027); Cancel and the 30 s deadline of `readTree` and `readTreeFile` leave no process (spec FR-030); the log lines hold no file content (spec FR-037). Depends on T020.
- [ ] T022 Add `tests/git/commit-tree.test.ts` to `tests/groups.json` `parallel`. Depends on T021.
- [ ] T023 Implement `src/git-service/commit-tree.ts` (new): `readTree` and `readTreeFile` (contract Δ3), and the tree listing arguments `treeListArgs` (`ls-tree -z`, no `-l`) and the size arguments (`cat-file --batch-check`) in `src/git-service/commands.ts`. Generalize `treeRecord` (`src/git-service/blame.ts:68`) to the record form without the size field, and keep the 005 step 1 parse unchanged. Map a nonzero `ls-tree` exit and the `cat-file --batch-check` `missing` line by the `hasPromisor` rule (contract Δ3 `readTree` and `readTreeFile`; the 005 `failed` helper in `blame.ts` near line 115). Return `revealed` in its three states (data-model §5). Reuse `blobOf` (`blame.ts:127`), `blameNumstatArgs`, and `blobArgs` (`commands.ts:294`). Depends on T022.
- [ ] T024 Wire `readTree`, `readTreeFile`, and the `BlameTreeFile` source in `src/git-service/session.ts` and `src/git-service/blame.ts`. `BlameTreeFile` replaces 005 step 1 with the retained record and the `cat-file --batch-check` size step of contract Δ3 `readBlame`, then runs steps 2 to 6. Its `missing` line takes the `hasPromisor` rule: `OBJECT_MISSING` with the remedy in a promisor repository, else `GIT_FAILED`. Depends on T023.
- [ ] T025 WP3 verification: `bun run typecheck`, `bun run test:git`. Control mutation (3): add `--filters` to the content read; `test:git` must turn red. Depends on T024.

---

## Phase 5: WP4 — Rust shell

**Agent**: implementer. `Local: Rust`. Depends on T009.

- [ ] T026 Add the `read_tree` and `read_tree_file` `#[tauri::command]` wrappers on the `read_blame` pattern in `src-tauri/src/ipc.rs` and `src-tauri/src/lib.rs`, and their entries in `src-tauri/build.rs` and `src-tauri/capabilities/main.json`. Do not change the argv gate in `src-tauri/src/process_requests.rs`. Depends on T009.
- [ ] T027 WP4 verification: `bun run build`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Control mutation: remove `read_tree` from `capabilities/main.json`; the build or test must turn red. Depends on T026.

---

## Phase 6: WP5 — File tree components

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T009 and T005 (deviation from the design table: the mockup blocks WP5 too).

- [ ] T028 [US3] Write failing DOM tests in `tests/contracts/file-tree-browser.test.tsx` for `TreeBrowser` and `TreeFileView` with a fake bridge: one Tab stop with roving focus; arrows, Home, End, Right expands, Left collapses; lazy expansion sends one `readTree` per folder; folders first; the reveal expands, selects, scrolls to, and focuses; the `limited` folder text; a `revealed` state `limited` expands each folder above its `folderId`, selects and focuses that folder, shows the plan.md D9 "Reveal stopped" text, and sends no further read; `absent` shows the root and the D9 "Path missing" text; the content states (text, link, submodule, binary, size, lines, path) with the plan.md D9 texts; the reveal-depth refusal (`OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH`) loads the root and shows the D9 "Reveal limit" text; the entries show no size; the content region is selectable (004 FR-118); the "Blame" button and its unavailable reasons. Add the file to `tests/groups.json` `parallel`. Depends on T009, T005.
- [ ] T029 Implement `src/frontend/history/TreeBrowser.tsx`, `src/frontend/history/TreeFileView.tsx`, and `src/frontend/state/commit-tree.ts` (all new). `state/commit-tree.ts` implements the FR-030 recovery of plan.md D5 "Renderer after a failed tree read": the current-request and current-`treeId` check that drops stale responses, the reload with `reveal` of the current path, the stop on `UNKNOWN_TARGET` from `readTree {viewId, oid}`, and the root-only reload after `FILE_TREE_REVEAL_DEPTH`. Reuse the `FileTree` roving pattern of `src/frontend/history/CommitChanges.tsx` (near line 350) and the virtual lines of `src/frontend/blame/BlameView.tsx`. Depends on T028.
- [ ] T030 WP5 verification: `bun run typecheck`, `bun run test:contracts`. Control mutation (4): sort files before folders in `TreeBrowser.tsx`; `test:contracts` must turn red. Depends on T029.

---

## Phase 7: WP6 — History integration

**Agent**: frontend-implementer with `vercel-react-best-practices` and `web-design-guidelines`. Depends on T025, T027, T030, T005, T003, T004, T049; 012 WP5 (012 T029 to T040); 013 WP5a.

### Tests (write first; do not edit `tests/groups.json` except in T033)

- [ ] T031 [P] [US1] [US2] [US3] Write failing tests in `tests/contracts/history-path-menu.test.tsx` and `tests/contracts/shortcuts-014.test.ts`: the items "Show in File tree" (T), "Filter file in grid" or "Filter <n> files in grid" (F), and "File history" (H) in the order T, F, H of spec FR-031, always in the 013 group 2 slots; the reasons (non-UTF-8 path; 33 distinct paths from 33 rows, and from 32 rows with one renamed row; deleted row for T); repeated paths are removed before the count, so 32 rows with one renamed row whose old path equals another row path give 32 paths, and F stays available; `aria-keyshortcuts`; H, F, and T only in `commitFileList` (from 012 WP5), not in the File tree, not during an IME composition, and not in an editable field; Ctrl+F in the File tree keeps its action from outside the file list; Ctrl+Shift+H in the History view, also in the message filter field; no conflict in `BY_KEY` (from 013 WP5a). Flip the 013 asserts on purpose, as 012 T034 did: the "no 014 item rendered" assert in `tests/contracts/file-menu.test.ts` (from 013 T052) now expects the three items; the "H, F, T, and Ctrl+Shift+F do nothing" assert in `tests/contracts/shortcuts-013.test.ts` (from 013 T050) now expects the 014 actions for H, F, and T, and keeps Ctrl+Shift+F reserved. Depends on T030.
- [ ] T032 [P] [US1] [US2] [US3] Write failing tests in `tests/contracts/history-path-filter.test.tsx`, `tests/contracts/history-sticky-file.test.tsx`, and `tests/contracts/commit-tree-tab.test.tsx`: the chip for one and several paths with its tooltip; ✕, "Show all files", and Ctrl+Shift+H clear it; AND with the message text; Enter with text and paths; text cleared leaves paths; chip cleared leaves text or the full view; Refresh and a scope switch keep the paths; highlight mode; the searching state shows no no-match text and no final count before the end; the FR-013 texts; H moves the focus to the History list and F keeps it; the sticky file over tree order; a file below a filtered folder counts as in the filter for the sticky file and the rename notice (spec FR-020); the rename notice and "Add <old> to the filter"; the button at 32 distinct paths; the moved-selection notice for the next match and, with no later match, the last-match text of spec FR-018; the Working directory and Index rows above a path-filtered list stay unchanged; the tab strip "Changed files (<n>) | File tree"; T switches the tab and reveals; a new commit re-reveals the path or shows the FR-025 text; `REPOSITORY_CHANGED` from `readTree {viewId, oid}` sends one new `readTree` with `reveal` of the current path (spec FR-030); `UNKNOWN_TARGET` from a read inside the current tree (a Refresh dropped the tree) sends one `readTree {viewId, oid, reveal}` with the current path, reveals it, and shows the plan.md D9 "Tree reloaded" text; `UNKNOWN_TARGET` from `readTree {viewId, oid}` (the commit left the view) shows the 005 changed-files failure state and sends no further read, also when it answers the reload above, so no loop starts; a failure of a read on an older `treeId`, and a late response of an older `readTree {viewId, oid}` after a new commit selection, change nothing and start no read; the paths that H and F take from a merge commit row and from the root commit row; the moved-selection notice when the selected merge commit is not in the set; another repository opens and its view has no path filter and no chip; the constrained window profile. Depends on T030.
- [ ] T033 Add the T031 and T032 files to `tests/groups.json` `parallel`. Depends on T031, T032.

### Implementation

- [ ] T034 Implement `filterPaths` in `src/frontend/state/history-view.ts` (kept on Refresh and scope switch), the chip and "Show all files" in `src/frontend/history/HistoryList.tsx` (beside the scope chip), the AND with the text in `src/frontend/history/HistoryFilter.tsx`, the searching state, and the `searchHistory` and tree calls in `src/frontend/bridge.ts`. Depends on T033.
- [ ] T035 Implement the menu items and the tab strip, the sticky file (the first-file rule near line 188), the rename notice, and the moved-selection notice in `src/frontend/history/CommitChanges.tsx`; the H, F, and T actions in `src/frontend/keyboard/shortcuts.ts` (`KEYS` near line 176; `commitFileList` from 012 WP5); Ctrl+Shift+H in the page handler of `shortcuts.ts`: it resolves before the `editable` return (line 121), next to Ctrl+Shift+B (line 120), and acts only with a new History-view context field, so it works in the message filter field too; the wiring in `src/frontend/app/Workbench.tsx`, including the FR-030 recovery of `state/commit-tree.ts` (T029) for the selected commit. Depends on T034 and T049.
- [ ] T036 WP6 verification: `bun run typecheck`, `bun run test:contracts`, `bun run test:fast`. Control mutation (5): use the first file in tree order instead of the sticky file in `CommitChanges.tsx`; `test:contracts` must turn red. Depends on T035.

---

## Phase 8: WP7 — packaged tests through an app-folder copy

**Agent**: implementer writes; scout runs; T050 runs with implementer, because control mutation 8 edits the source. `Local: Windows`, `Local: package`. Depends on T036 and 012 WP6 (`readAppFolder` in `tests/windows/installed-app.ts`, from 012 WP6). The early key probe T049 sits in Phase 1 (WP0), before T035. The ID T050 comes after T049, because the task list existed before it; "Depends on" gives the order.

- [ ] T038 Budget gate: before T037 and T040 measure anything, check that research.md R7 holds the T047 approval and that spec.md SC-007 and plan.md "Budgets" hold the fixed values of B1 to B10. When any is missing, stop and report; no measurement runs. Depends on T047 and T036.
- [ ] T037 Check in the packaged build through `findInstalledApp(readAppFolder)` (from 012 WP6) and `ARBARETO_PROFILE_ROOT`: Ctrl+Shift+H clears the path filter in the 014 build (the T049 delivery, now with the real action); the T reveal time at depth 1, 8, and 64, cold and warm, with depth 8 checked against the B7 value that the user fixed in T047; CPU and complete process-tree memory of the B7 runs by the 002 rule (plan.md "Budgets"). Record `OBSERVATION T037` lines in research.md R7. Check the uninstall entry and the SHA-256 of the installed `arbareto.exe` before and after: both stay unchanged. Depends on T038.
- [ ] T039 [P] [US1] [US2] [US3] Write `tests/windows/history-path-packaged.test.ts` and `tests/windows/file-tree-packaged.test.ts` through `findInstalledApp(readAppFolder)`, CDP, and UIA, with no OS input: H, F, and T by key and by the row menu (right click, Shift+F10, the Menu key); H, F, and T during an IME composition do nothing (spec FR-032; constitution VI): drive the composition through CDP `Input.imeSetComposition` with the focus on the History file list, not on an editable field; there is no silent skip: when the harness cannot drive the composition, stop and ask the user for a waiver, record the waiver in research.md R7 and in the plan.md Complexity Tracking row, and set plan.md row VI to "VI not met: packaged IME unverified; user waiver recorded"; the IME case is green on the clean build of T043, and T050 runs control mutation 8 on it; the chip and Ctrl+Shift+H; the sticky file and the rename notice; the File tree keyboard, the reveal, and Blame; text sizes 150% and 225% and a contrast theme (SC-008). Depends on T037.
- [ ] T040 [P] Write `tests/windows/history-path-perf.test.ts` and `tests/windows/file-tree-perf.test.ts` with the T047 budgets: B1 on H200KP and B2 on H1MP (cold and warm, with and without a commit-graph, next to Git's own `rev-list` time); B3 memory; B4 Cancel; B5, B6, and B8 on tree fixtures, cold and warm, B6 on the root folder of 100,000 entries with names of at most 21 bytes (the subfolder of 99,999 entries is a T021 case, not measured) (T037 measures B7); B9 input targets during every search and tree read; B10 File tree memory with the B6 fixture (the root folder of 100,000 entries, 100,000 retained records) and a 4 MiB content read. For B1, B2, B5, B6, B8, and B10, record CPU and complete process-tree memory by the 002 rule (plan.md "Budgets": WPR CPU time per process with Git apart; private bytes every 100 ms, the shell, the service, and the WebView2 processes summed, Git apart). Record the results in research.md R7. Depends on T038.
- [ ] T050 [US1] [US2] [US3] Control mutation 8 (plan.md D8; constitution VI), on the 012 T049 pattern. Skip this task only when T039 recorded a user waiver. (1) Drop the composing guard of the handler that resolves H, F, and T in `commitFileList` (`src/frontend/keyboard/shortcuts.ts`, from T035). (2) Run `bun run build:service` and `bun run package`, copy the app folder under `%LOCALAPPDATA%` as 012 T041 recorded it, set `ARBARETO_APP_DIR`, and start it with `ARBARETO_PROFILE_ROOT` set to a scratch folder. Print `ORIGIN` with the SHA-256 of the mutated `arbareto.exe`. (3) Run the T039 IME case once. It must turn red. (4) Reverse the edit by hand. `git diff --exit-code -- src/frontend/keyboard/shortcuts.ts` must exit 0. (5) Package the clean source again and print `ORIGIN` with its SHA-256. The mutated and the clean SHA-256 values must differ; equal values void the run. When the IME case stays green under the mutation, stop and ask the user for a waiver. Record the waiver in research.md R7 and in the plan.md Complexity Tracking row, and set plan.md row VI to "VI not met: packaged IME unverified; user waiver recorded". Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged. End the app by PID with a timeout. Record `OBSERVATION T050` with both SHA-256 values, the case result, the `git diff` exit code, and the versions in research.md R7. T043 gives the green IME case on the clean build. `Local: Windows`, `Local: package`. Depends on T039. Agent: implementer (the task edits the source).

---

## Phase 9: WP8 — WSL

**Agent**: implementer. `Local: WSL`, alone on the host. Depends on T036.

- [ ] T041 [US4] Write `tests/wsl/history-path-wsl.test.ts` and `tests/wsl/file-tree-wsl.test.ts` in `Ubuntu-26.04` (spec US4, SC-009): the fixtures of T014 and T021 with the oracles inside the distro, the blobless clone included (the listing shows, and the missing blob gives `OBJECT_MISSING` for the content and for `BlameTreeFile`), and the treeless clone (the listing of an old commit gives `OBJECT_MISSING`); an executable file and a link; mode 0755 shows as executable. Add both files to `tests/groups.json` `serial` with the reason "WSL path search and tree reads in the distro". Depends on T036.

---

## Phase 10: Review, qualification runs, converge, and analyze

- [ ] T042 Independent review: dispatch `reviewer` on the WP1 to WP8 diff. It runs `ponytail-review` and a manual correctness, security, and heuristics review, plus `web-design-guidelines` for the UI diff. Explicit scrutiny: path safety (argv, `--literal-pathspecs`, the environment), no filter in the content read, and the unordered merge. Record the findings in research.md R7. Fix CRITICAL and HIGH findings before T043. Depends on T039, T040, T041, T050.
- [ ] T043 Packaged run through the app-folder override: `bun run build:service`, `bun run package`, copy the app folder under `%LOCALAPPDATA%` as 012 T041 recorded it, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for the T039 and T040 files and the 002 and 005 packaged tests. Each run prints `ORIGIN` with the SHA-256. Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged. Record the results in research.md R7. Plan.md row VI: with the T039 IME case green here and control mutation 8 red in T050, it reads Pass; otherwise it reads "VI not met: packaged IME unverified; user waiver recorded", and the plan.md Complexity Tracking row holds the waiver. `Local: package`. Depends on T042. Agent: scout.
- [ ] T044 WSL run: `bun run test:all` serial group with the T041 files and the 002 and 005 WSL suites, alone on the host. Record the results in research.md R7. `Local: WSL`. Depends on T042. Agent: scout.
- [ ] T045 Run `/speckit-converge` for 014 with `SPECIFY_FEATURE_DIRECTORY=specs/014-file-history-tree` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T043, T044.
- [ ] T046 Run `/speckit-analyze` for 014 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T045.

---

## Dependencies and parallel work

- WP0 (T001, T002, T048, T006, and T047) blocks everything. T047 (the user fixes B1 to B10) blocks T007. T005 (mockup) blocks WP5 and WP6. T003 (after the 012 merge) and T004 (after the 013 merge) block only WP6.
- T049 (Ctrl+Shift+H delivery probe, WP0, on the 013 T066 pattern) blocks WP6 and so T035. It needs only T001 and a package built from this branch.
- T038 (budget gate) blocks T037 and T040. T037 blocks T039. T039 blocks T050 (control mutation 8), and T050 blocks T042.
- WP1 (T007 to T009) blocks WP2, WP4, and WP5.
- WP2 (T010 to T020) blocks WP3.
- WP3 (T021 to T025) blocks WP6.
- WP4 (T026, T027) runs beside WP2 and WP3. It blocks WP6.
- WP5 (T028 to T030) runs beside WP2 to WP4 after T009 and T005. It blocks WP6.
- WP6 (T031 to T036) also waits for 012 WP5 and 013 WP5a. It blocks WP7 and WP8.
- WP7 (T038, T037, T039, T040, T050) also waits for 012 WP6.
- WP7 and WP8 (T041) block Phase 10.
- Parallel groups: T014 and T015; T031 and T032; T039 and T040; WP4 beside WP2 and WP3; WP5 beside WP2 to WP4.
- WSL tasks (T041, T044) and packaged runs (T049, T037, T050, T043) run alone on the host.
- `tests/groups.json`: T007, T010, T016, T022, T028, T033, and T041 each add lines. When two work packages run at the same time, the orchestrator merges these one-line additions. Otherwise run them in sequence.

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001, SC-010 (authoritative facts only) | T010, T014, T042 |
| FR-002 (read only, no repository program, no download, missing-object rule) | T014, T021, T023, T024, T042 |
| FR-003, FR-004, SC-004 (literal paths, bounds) | T007, T010, T012, T014, T015 |
| FR-005 (non-UTF-8 path) | T014, T031 |
| FR-006 to FR-009, FR-013, FR-014 (F, chip, AND, texts, refresh) | T014, T031, T032, T034 |
| FR-010, FR-011, SC-001, SC-002 (commit set, graph) | T010, T013, T014, T018 |
| FR-012, FR-015, SC-005 (searching state, order, Cancel) | T014, T018, T019, T032 |
| FR-016 (shallow, partial clone) | T014, T019 |
| FR-017 to FR-021, SC-003 (H, sticky file, rename notice) | T014, T032, T035 |
| FR-022 to FR-030, SC-006 (File tree, reveal states, FR-030 recovery) | T007, T021, T023, T024, T028, T029, T032, T035, T041 |
| FR-031 to FR-034 (menu, keys, IME, selectable content) | T005, T028, T031, T035, T049, T037, T039, T050, T043 |
| FR-035, SC-009 (WSL) | T041, T044 |
| FR-036, SC-007 (budgets, CPU, memory, responsiveness) | T047, T038, T037, T040, T043 |
| Edge cases (merge and root commit, submodule path, 002 commit bound, another repository, reveal depth, treeless clone) | T014, T021, T028, T032, T041 |
| FR-037 (logs) | T014, T021, T042 |
| SC-008 (keyboard, contrast, text size) | T028, T031, T039, T043 |

## Implementation strategy

- No separate MVP: WP6 needs WP3 to WP5, so US1 (F) ships with US2 (H) and US3 (T). US4 follows in WP8.
- Keep the 002 and 005 suites green at every step. The unordered merge in WP2 is the main risk.
