# Feature Specification: File History and File Tree

**Feature Branch**: `014-file-history-tree`

**Feature Directory**: `specs/014-file-history-tree`

**Created**: 2026-11-25

**Status**: Shipped in 0.1.7; open verification tasks in tasks.md (status updated 2026-12-24)

**Input**: User description (2026-11-25): three items of the Git Extensions file-list menu for the History commit view. "File history" (H) and "Filter file in grid" (F) show only the commits that change the selected files. "Show in File tree" (T) shows the whole tree of the commit and reveals the selected file. Inputs: the user decisions of 2026-11-25, the plan design of 2026-11-25, the Git Extensions research, and the Arbareto facts report (local scratch).

## Clarifications

### Session 2026-11-25

The user asked, verbatim: "why you implemented only revert? we could implement the rest of the features from the menu? can't we?"

- Q: Which menu items come next? → A (user, items verbatim): "File history + Filter file in grid (H, F)" and "Show in File tree (T)", right after the main menu work. This feature covers H, F, and T (Scope Boundaries).
- Q: What about "Find in commit files with git-grep"? → A (user): it comes later. This feature excludes it (Scope Boundaries).

The main session reads "the main menu work" as feature 013.

The main session made these decisions on 2026-11-25. They are not user answers. The user saw decisions 1 and 3 on the approved mockup boards 18 and 19 on 2026-12-10 (tasks.md T005, Session 2026-12-10).

- Main-session decision 1 (differs from Git Extensions): A rename does not continue automatically. The changed-files region shows the rename and an "Add <old> to the filter" action. Git Extensions follows renames by default (unverified, research.md R5) (FR-010, FR-021).
- Main-session decision 2 (default): The path filter uses Git's default history simplification only. No full-history option exists (FR-010).
- Main-session decision 3 (differs from Git Extensions): The File tree is a tab inside the "Changed files" region. The commit details stay visible. Git Extensions shows the File tree as a tab beside the Diff tab (FR-022).

### Session 2026-12-01

- Q: Do H and F stay available for a valid UTF-8 path that Git for Windows reads as path syntax (the FR-005 default of 2026-11-29)? → A (user): the user accepted the default on 2026-12-01 (research.md R7). The service refusal is the answer on a Windows host without a WSL route (FR-005).

### Session 2026-12-10

- The user reviewed the mockup canvas (canvas version 1796930702-de73, boards 10 to 20) and answered, verbatim: "mockup looks good to me". This approves the drawn boards (tasks.md T005).
- Final by this approval: the menu order Show in File tree (T), Filter file in grid (F), File history (H) after "Find file…" (FR-031; boards 10, 12, 16); the path chip and its tooltip (FR-008); the "Show all files" item in the View menu (FR-008); the searching state (FR-012); the no-match texts (FR-013); the rename notice (FR-021); the moved-selection notices (FR-018); the File tree tab, its entry kinds, and its content and limit states (FR-022 to FR-030); every plan.md D9 text that a board draws.
- Main-session decisions 1 and 3 are drawn on boards 18 and 19, so the approval covers them. Main-session decision 2 is not drawn.
- Still open, because no board draws them: "Filter <n> files in grid", the dark and forced-colors themes, and the defaults that no board draws (plan.md "Open items").

### Session 2026-12-11

- User decision 2026-12-11: B10 counts the held memory after a forced garbage collection, not the peak. Each run records the peak apart (plan.md "Budgets").
- User decision 2026-12-11: the History memory of B1 to B3 is measured within the same session. The base is the loaded History in that session before the first search (plan.md "Budgets"). User decision 2026-12-16: that base is the complete History.
- No budget value changes. Tasks.md T065 gives the measured values to the user. C6, the windowed folder, stays open (plan.md "Open items").

### Session 2026-12-14

- User decision 2026-12-14 (T041, SC-009): the WSL suite covers only the route-specific cases. Native T014 and T021 cover the route-independent cases. SC-009 needs none of them in WSL (research.md R7).
- User decision 2026-12-14 (T073): arrow-key commit steps in History keep the focus in History. Only T moves the focus into the tree (FR-025).
- User decision 2026-12-14 (T055): the path of the last T request stays the reveal target after a commit whose reveal gives `absent`. The next commit that holds the path reveals it again (FR-025). The target ends when the user picks another path with T, or closes the File tree tab (FR-025, tasks.md T074).
- User decision 2026-12-14 (B10): the held-after-GC rule of B10 counts the renderer only. The service and the shell keep the 002 private-bytes peak, recorded apart (plan.md "Budgets").

### Session 2026-12-16 and 2026-12-17

- User decision 2026-12-16 (SC-007): the B1 to B3 memory base is the complete History in the same session. The test presses End and waits for the `load_history` reply with `complete: true` (plan.md "Budget rules", tasks.md T065).
- User decision 2026-12-17 (SC-007): each target (F, H, B3) takes its base from its own session. The test also waits until End selects the last row (plan.md "Budget rules", tasks.md T065).

## User Scenarios & Testing *(mandatory)*

Feature 002 shows the full history with a commit message filter. Feature 005 shows the changed files and the diff of a History commit. No feature shows only the commits that change one file. No feature shows the files of a commit that it does not change. Git Extensions is the reference. Its file-list menu offers "Filter file in grid", "File history", and "Show in File tree".

In these stories, "the commit" is the selected History commit. "The file list" is the "Changed files" list of feature 005. "The path filter" is the set of paths that limits the History list.

F and H use the same path filter. They differ in these points:

| Item | Rows | Paths | Focus after the action |
|---|---|---|---|
| Filter file in grid (F) | the marked rows, or the focused row | each row path, plus the old path of a renamed row | stays in the file list |
| File history (H) | the focused row only | the row path, plus the old path of a renamed row | moves to the History list |

### User Story 1 - Filter the History list by files (Priority: P1)

A developer marks one or more rows in the file list and presses F. The History list shows only the commits that change these paths. A chip above the list shows the filter. The developer combines it with the message filter, or clears it.

**Why this priority**: Developers often ask "which commits changed this file?". Today they must leave Arbareto. Git Extensions offers this item.

**Independent Test**: In disposable fixtures, apply the filter to one file, several files, and a folder. Compare the commit set with Git's own path-limited log with the same paths and the same message options. Compare the graph edges with the 002 reduced-graph rule on the full parent list.

**Acceptance Scenarios**:

1. **Given** commit C5 and its file list with focus on `src/login.ts`. **When** I press F. **Then** the History list shows only the commits that change `src/login.ts`. A chip "File: src/login.ts ✕" shows beside the branch scope chip. C5 stays selected.
2. **Given** 3 marked rows. **When** I press F. **Then** the list shows the commits that change any of the 3 paths. The chip reads "Files: 3 ✕". Its tooltip lists the 3 paths.
3. **Given** a folder row `src/auth`. **When** I press F. **Then** the list shows the commits that change any file below `src/auth`.
4. **Given** an active path filter. **When** I select ✕ on the chip, select "Show all files", or press Ctrl+Shift+H. **Then** the path filter goes. The list shows the full history, or the message filter alone when message text is present.
5. **Given** the message text "fix" and an active path filter. **When** I press Enter in the message filter. **Then** the list shows only the commits that change the paths and whose message contains "fix".
6. **Given** a search with text and paths. **When** I clear the text and press Enter. **Then** the list shows the commits that change the paths, with no message condition.
7. **Given** a large history. **When** I press F. **Then** the list shows a searching state until Git ends its walk. The view shows no "no match" text and no final count before that end. Then the final count shows.
8. **Given** a path that no commit in the loaded history changes. **When** the search ends. **Then** the view states "No commit changes the selected files." It does not state that no message matches.
9. **Given** an active path filter. **When** I select Refresh, or switch "Current branch only". **Then** the path filter stays, and the search runs again for the new history.
10. **Given** an active path filter. **When** I switch to highlight mode. **Then** the full graph shows, and the commits that change the paths have the 002 match mark.
11. **Given** a search that runs. **When** I select Cancel. **Then** the search stops within one second. The view shows no final count.
12. **Given** a file named `a*b[1].txt` beside `ab1.txt`. **When** I press F on `a*b[1].txt`. **Then** only the commits that change `a*b[1].txt` show. The name has no pattern meaning.
13. **Given** a row whose path is not valid UTF-8. **When** I open the row menu. **Then** F, H, and T are unavailable with the 001 path reason.
14. **Given** marked rows that give 33 distinct paths, old paths of renamed rows included. **When** I open the row menu. **Then** F is unavailable, and the reason states the limit of 32 paths. 32 marked rows with one renamed row also give 33 paths.

---

### User Story 2 - Show the history of one file (Priority: P1)

A developer focuses one row in the file list and presses H. The History list shows only the commits that change this file. The commit stays selected, and the focus moves to the History list. When the developer steps through the commits, the file list keeps the same file selected. A rename shows a notice with an action that adds the old path.

**Why this priority**: The history of one file is the most common archaeology task. The sticky file lets the developer read each change of that file without a new click.

**Independent Test**: In disposable fixtures with renames, merges, and side branches, apply H to one file. Compare the commit set with Git's own path-limited log. Step through the commits and check the selected file in the file list. Add the old path and compare with Git's own log for both paths.

**Acceptance Scenarios**:

1. **Given** commit C5 and the focused row `src/login.ts`. **When** I press H. **Then** the History list shows only the commits that change `src/login.ts`. C5 stays selected, and the History list has the focus.
2. **Given** that file history. **When** I move to the next commit with the Down key. **Then** the file list selects `src/login.ts` and shows its diff, even when other files come first in tree order.
3. **Given** a commit C3 that renamed `src/auth.ts` to `src/login.ts`. **When** I select C3 in the file history. **Then** the file list selects the renamed row. The region shows "Renamed from src/auth.ts" and the button "Add src/auth.ts to the filter".
4. **Given** that notice. **When** I select "Add src/auth.ts to the filter". **Then** the path filter holds both paths. The list also shows the commits before C3 that change `src/auth.ts`. The chip reads "Files: 2 ✕".
5. **Given** a commit C5 on a side branch, and a merge that took the other side's version of the file. **When** I press H on C5. **Then** Git's default simplification does not list C5. The selection moves to the next commit that changes the file, as 002 FR-042 states. A notice states "<C5 short ID> is not in the simplified history of this file. Arbareto selected the next commit that changes it."
6. **Given** a renamed row in the file list. **When** I press H. **Then** the path filter holds the new path and the old path.
7. **Given** 32 paths in the filter. **When** a commit shows a rename notice. **Then** "Add <old> to the filter" is unavailable, and the reason states the limit of 32 paths.
8. **Given** a clone that lacks the trees of old commits. **When** I press H. **Then** the search ends with the missing-object reason and its remedy. Arbareto downloads nothing.
9. **Given** a shallow clone. **When** the search ends. **Then** the count states that the search covered only the commits that the clone holds, as 002 states.

---

### User Story 3 - Show the commit's files in a tree (Priority: P2)

A developer presses T on a row in the file list. The "Changed files" region switches to the "File tree" tab. The tree shows every file of the commit. It expands the folders of the path, and selects and focuses the file. The right region shows the content of the file at that commit. The developer can open Blame from there.

**Why this priority**: Developers need the content of files that the commit did not change. Git Extensions offers the File tree tab and the T item.

**Independent Test**: Build disposable fixtures with folders, links, submodules, binary files, large files, and a filter attribute. Compare each folder listing with Git's own tree listing. Compare each file content with the stored blob bytes. Check that no filter program runs.

**Acceptance Scenarios**:

1. **Given** commit C5 and the focused row `src/auth/login.ts`. **When** I press T. **Then** the region shows the "File tree" tab. The tree expands `src` and `src/auth`, selects `login.ts`, scrolls to it, and focuses it. The right region shows the content of `login.ts` at C5.
2. **Given** the File tree tab. **When** I expand a folder that the tree did not load. **Then** the tree loads that folder only. Folders show first, then files, in the 005 tree order.
3. **Given** the File tree tab with `src/auth/login.ts` selected. **When** I select another commit. **Then** the tree shows that commit and reveals `src/auth/login.ts` when the commit holds it. Otherwise the tree shows its root and states "src/auth/login.ts is not in this commit."
4. **Given** a link in the tree. **When** I select it. **Then** the right region shows the link target as text.
5. **Given** a submodule in the tree. **When** I select it. **Then** the right region shows "Submodule at <short ID>". Arbareto reads nothing more.
6. **Given** a binary file, or a file above 4 MiB. **When** I select it. **Then** the right region states the reason and shows no content.
7. **Given** a text file with a filter attribute that changes the content on checkout. **When** I select it. **Then** the content equals the stored bytes. No filter program runs.
8. **Given** a text file in the tree. **When** I select "Blame". **Then** the 005 blame view opens for that file at that commit.
9. **Given** a row that the commit deleted. **When** I open the row menu. **Then** "Show in File tree" is unavailable with the reason "This file is not in this commit."
10. **Given** a folder row. **When** I press T. **Then** the tree reveals and expands that folder.
11. **Given** the focus in the tree. **When** I use the arrow keys, Home, and End. **Then** the focus moves inside the tree as in the 005 file tree. The tree is one Tab stop.
12. **Given** a folder with more entries, or more name bytes, than the plan bounds. **When** I expand it. **Then** the folder states the limit and shows no partial list.

---

### User Story 4 - File history and File tree in a WSL repository (Priority: P3)

A developer works in a repository inside a WSL distribution. H, F, and T work as in a Windows repository.

**Why this priority**: Feature 001 supports WSL repositories. The new items must not break that support.

**Independent Test**: Run the fixtures of User Stories 1 to 3 in `Ubuntu-26.04`. Compare the results with Git's own commands inside the distro.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I press H, F, or T. **Then** the results equal Git's own path-limited log and tree listing inside the distro.
2. **Given** a WSL repository with an executable file and a link. **When** I select them in the File tree. **Then** the tree shows their kinds, and the link shows its target.

### Edge Cases

- The commit is a merge. The file list compares with the "Compare with" parent (005 FR-008). H and F still filter by path. The simplified history can omit the merge (User Story 2, scenario 5).
- The commit is the root commit. H and F work. T shows the root tree.
- The path is a submodule. H and F filter the commits that change the submodule commit. T selects the submodule entry.
- Two paths differ only in letter case, such as `A.txt` and `a.txt`. The path filter matches the exact bytes. It never folds the case.
- A path starts with `-` or `:`. The path filter takes it as a literal path.
- The view stopped at the 002 commit bound. A path search ends with the 002 limit reason, and no Git process starts.
- The history changes during a path search. The view becomes stale, as 002 states.
- The Working directory and Index rows show above the list (002 FR-013). They stay unchanged above a path-filtered list.
- A path filter is active, and the user opens another repository. The path filter belongs to the view, so the new view has none.
- The user presses H, F, or T during an IME composition or in an editable field. Nothing happens.
- The user presses Ctrl+Shift+H during an IME composition in the message filter field. Nothing happens. After the composition ends, Ctrl+Shift+H clears the path filter.
- The File tree reveals a path with more than 64 components (data-model §5). The tree shows its root and states the limit.
- The clone lacks the blob of the selected file, as a blobless partial clone does. The content read ends with the missing-object reason and its remedy. The folder listing still shows, because it reads no blob. Arbareto downloads nothing.
- A tree record has an unknown kind or a "/" in its name. The read fails with the malformed-output error.
- The file content has more than 100,000 lines. The right region states the limit and shows no content.
- The work-tree `.gitattributes` changes after the content read. The content and the Blame state keep the result of that read until the user selects the file again. Blame runs the 005 binary step again, so a file that Git now calls binary gives the 005 binary reason.
- The File tree and the changed-files tab both stay usable in the constrained window profile, inside the "Changes" tab (005 FR-005).

## Requirements *(mandatory)*

### Scope Boundaries

Include three items in the History file-list row menu, with their keys. They are "Filter file in grid" (F), "File history" (H), and "Show in File tree" (T). Include the path filter chip, "Show all files" with Ctrl+Shift+H, and the AND with the message filter. Include the sticky file, the rename notice with "Add <old> to the filter", and the moved-selection notice. Include the "File tree" tab with lazy folders, the reveal, the content states, and Blame from the tree. Include WSL parity.

Exclude "Find in commit files with git-grep" (user decision of 2026-11-25: later). Exclude automatic rename following and a full-history option (main-session decisions 1 and 2). Exclude a File tree filter or find field, and a File tree row menu. Exclude the B key in the tree, opening the tree at the diff line, and syntax highlighting. Exclude a path filter typed by hand. Exclude H, F, and T in the Commit view. Exclude the Linux qualification (feature 009). Superseded in part by 026 (2026-12-14): 026 adds "Find in files…" (Ctrl+Shift+F), a git-grep search.

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. Two are exact parses of machine-readable Git output and the Git exit codes that the Git documentation defines. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the read slots, Cancel, the WSL rules, the path reason for non-UTF-8 paths, and the missing-object remedy.
- Feature 002 provides the History view, the message search, filter and highlight modes, the reduced graph (FR-033, FR-034), and the selection rule (FR-042).
- Feature 004 provides multi-select (FR-034), the control rules (FR-085, FR-087), and the selectable regions (FR-118).
- Feature 005 provides the History commit view, its file list, and the tree order (FR-015). It also provides the file tree keyboard pattern and the blame view (FR-053 to FR-059).
- Feature 012 provides the History file-list row menu, its key scope, and multi-select (012 WP5). It also provides the app-folder override for packaged tests (012 WP6).
- Feature 013 provides the row menu groups and reserves H, F, and T in its group 2 (013 WP5a).

### Supersedes

This feature changes these texts for builds that include it. Each earlier line gets a short "Superseded in part by 014 (2026-11-25)" note at its end through tasks.md T002 to T004. The rest of each earlier text stays unchanged.

- **002 spec.md:133 (Scope Boundaries)**: The exclusion of path filters goes for H and F. Author, committer, date, and content filters stay excluded.
- **002 FR-025 (spec.md:181)**: A path-only search needs no matching probe, so it never refuses with the FR-025 reason. A search with message text keeps FR-025.
- **002 FR-027 (spec.md:183)**: Empty message text with a path filter means a path-only filter, not the full history.
- **002 FR-029 (spec.md:185)**: F, H, and "Add <old> to the filter" start a search at once. Typed message text still starts a search only at Enter.
- **002 FR-033 to FR-035 and FR-039 (spec.md:192 to :201)**: The reduced graph and the count rules apply to path filters. A path filter adds the no-match text of 014 FR-013. The count stays non-final until Git ends its walk.
- **002 contracts/operations.md Δ3 (:126, :128, :129, :137) and data-model.md §6 (:117, :118, :125)**: The search holds message text, paths, or both. The plan lists the contract changes.
- **005 spec.md:338**: "File history" and "the Files tab of History" go for this feature. "Open with" stays with feature 013.
- **005 FR-005 (spec.md:382)**: The "Changed files" region gets the tab strip of FR-022.
- **005 FR-007 (spec.md:384)**: With an active path filter, the sticky file of FR-020 replaces "the first file in tree order".
- **005 FR-053 (spec.md:448)**: Blame also opens from the File tree (FR-027). The 005 blame sources gain the tree source in the plan contract.
- **005 contracts/operations.md Δ3 (:58) and Δ5 (:224), and data-model.md §10 (:119)**: The `readBlame` source gains the tree source. The retained listings per view gain one tree. The request `source` gains the tree blame source.
- **004 FR-118 (spec.md:582)**: The File tree content region is a selectable region.
- **012 FR-022 (group order), FR-022a (Copy path item), and FR-045; 012 plan D10 and D12**: H, F, and T join the History file-list row menu in the 013 group 2, not in a group of their own. They join the History file-list key scope of FR-045. Task T003 added these notes on 2026-12-03 and cites them by ID, because the 012 line numbers still move.
- **013 (find each line by its ID first, because 013 is being edited again; lines as of 013 commit f3a2268a)**: spec.md:234 (Scope Boundaries, H, F, and T excluded), :341 (FR-050, H, F, and T reserved), :435 (default "The 014 items are not shown"), plan.md:271 (D11 group 2, "Reserved for 014, not rendered"), :279 (`commitFileList` reserved keys), and tasks.md:163 (T052, the "no 014 item rendered" assert). The 013 tasks.md:161 (T050, "H, F, T, and Ctrl+Shift+F do nothing") changes too. The reserved items H, F, and T become rendered items with their keys. Ctrl+Shift+F stays reserved.
- **Project brief, docs/project-brief.md:54**: The "File archaeology" row keeps its phase. It gets a note for file history and historical file viewing.

### Functional Requirements

#### Common rules

- **FR-001**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read. The application MUST NOT classify any result by Git's message text.
- **FR-002**: H, F, and T MUST only read. They MUST NOT change the index, the working files, or a ref. They MUST NOT run a repository program, such as a hook, a filter driver, or a textconv driver. They MUST NOT download objects. A missing object in a clone with a promisor remote MUST give the 001 missing-object reason and its remedy. Without a promisor remote, a missing object MUST give the 001 Git failure result, as 005 blame does.
- **FR-003**: The paths MUST come from the rows of the file list, never from typed text. The path filter MUST match the exact path bytes. It MUST give no wildcard, prefix magic, or letter-case meaning to any character.
- **FR-004**: A path filter MUST hold 1 to 32 paths. Each path MUST be at most 4,096 bytes, and all paths together at most 16,384 bytes. The application MUST refuse an empty path, a repeated path, and a path with a NUL. It MUST refuse a leading or trailing "/" and an empty, ".", or ".." component. The refusal MUST come before any Git process.
- **FR-005**: A row whose path is not valid UTF-8 MUST make H, F, and T unavailable, with the 001 path reason. The renderer has no host-OS fact, so H and F MUST stay available for a path that Git for Windows reads as path syntax. On a Windows host without a WSL route, the service MUST refuse such a path before any Git process (contracts/operations.md Δ3 "Path names"): `searchHistory` with `UNSUPPORTED_FILTER_TEXT` reason `path`, and `readTreeFile` and `BlameTreeFile` with reason `path`. The renderer MUST show that refusal. It MUST NOT infer the host from `location.kind` or `osBuild`. T stays available for a row that the Windows path-syntax rule refuses, because the reveal matches tree entry names exactly and passes no pathspec. The WSL route checks only the `RepoPath` form. This is a main-session default of 2026-11-29, accepted by the user 2026-12-01 (research.md R7).

#### Filter file in grid (F)

- **FR-006**: F MUST set the path filter to the paths of the marked rows, or of the focused row without marks. A renamed row MUST add its old path too. F MUST start the search at once, in filter mode. The focus MUST stay in the file list. The renderer MUST remove repeated paths before it sends them. F MUST be available only when the distinct paths number 1 to 32.
- **FR-007**: A folder row MUST filter every path below the folder.
- **FR-008**: An active path filter MUST show a chip beside the branch scope chip. One path MUST show "File: <path> ✕". Several paths MUST show "Files: <n> ✕", with a tooltip that lists the paths. The chip, a "Show all files" item, and Ctrl+Shift+H MUST clear the path filter. The chip's clear button MUST have the tooltip "Show all files (Ctrl+Shift+H)". The "Show all files" item MUST sit in the View menu, below "Current branch only" (mockup board 16). Note 2026-12-14: the 019 "Clear filter" notice action is a fourth way to clear the path filter (019 FR-014, user decision 2026-12-14).
- **FR-009**: The path filter and the message text MUST combine with AND in one search. Enter MUST run the search with the text and the paths. A clear of the text MUST leave a path-only search. A clear of the path filter MUST leave a text-only search, or the full history without text.
- **FR-010**: The filtered commits MUST equal Git's default history simplification for the paths. This is the commit set of Git's path-limited log. No full-history option and no automatic rename following MUST exist.
- **FR-011**: The graph MUST keep the real parents of every commit. The 002 reduced graph (FR-033, FR-034) MUST join each filtered commit to its nearest filtered ancestors on the full parent list.
- **FR-012**: Until Git ends its walk, the view MUST show a searching state: "Searching the history of the selected files…" with a "Cancel" button. It MUST NOT show the no-match text or a final count before that end. During the walk, the list MUST hold only the Working directory and Index rows (mockup board 17). The matches MAY show only at the end. Cancel MUST stop the walk and clear the path filter: the chip goes away, and the list shows the full history (approved by the user on 2026-12-11).
- **FR-013**: When no commit matches a path-only search, the view MUST state "No commit changes the selected files." With message text, it MUST state "No commit changes the selected files with a message that contains the text."
- **FR-014**: Refresh and a branch scope switch MUST keep the path filter and run the search again. Highlight mode MUST work with a path filter. A path-only search MUST NOT need the 002 matching check (002 FR-025). Extended by 019 (2026-12-14): a first-parent switch and a filter field change also keep the path filter and run the search again.
- **FR-015**: Cancel, a new search, and the view close MUST stop a path search as 002 states. A path search MUST accept the matches in any order. A repeated match MUST fail the search with the malformed-output result and make the view stale. A match that the loaded history does not hold at the end, or more matches than the 002 view bound, MUST fail the search with the history-changed result and make the view stale.
- **FR-016**: A shallow view MUST state that the search covered only the commits that the clone holds. A clone that lacks the needed trees MUST end the search with the missing-object reason and its remedy.

#### File history (H)

- **FR-017**: H MUST act on the focused row only. It MUST set the path filter to the row path, plus the old path of a renamed row. It MUST start the search at once, in filter mode. It MUST keep the commit selected and move the focus to the History list.
- **FR-018**: When the filtered set does not hold the selected commit, the selection MUST move as 002 FR-042 states. A notice MUST state "<short ID> is not in the simplified history of this file. Arbareto selected the next commit that changes it." When 002 FR-042 moves the selection to the last match, because no later match exists, the notice MUST state "<short ID> is not in the simplified history of this file. Arbareto selected the last commit that changes it." For several paths, each notice MUST say "these files".
- **FR-019**: F MUST use the selection rule and the notice of FR-018 too.
- **FR-020**: While a path filter is active, the file list MUST select the "sticky file". This is the first row whose path or old path is in the filter. Without such a row, the 005 FR-007 rule MUST apply. A path is "in the filter" when its bytes equal a filter path, or start with the bytes of a filter path followed by "/". So a path below a filtered folder is in the filter, as for Git's literal pathspec. FR-021 uses the same rule.
- **FR-021**: Take a rename in the commit's file list whose new path is in the filter and whose old path is not. The region MUST then show "Renamed from <old>" and the button "Add <old> to the filter". The rename MUST come from the commit's file list. The button MUST add the old path and run the search again. At 32 paths, the button MUST be unavailable with the limit stated.

#### Show in File tree (T)

- **FR-022**: The "Changed files" region MUST show a tab strip: "Changed files (<n>)" and "File tree". The right region MUST show the diff for the first tab and the file content for the second tab. The commit details MUST stay visible. In the constrained window profile, the tab strip MUST show inside the "Changes" tab. Note 2026-12-14: 016 FR-036a hides the File tree tab in a comparison.
- **FR-023**: The File tree MUST show the whole tree of the commit. Folders MUST load only when the user expands them, or when a reveal needs them. Siblings MUST show folders first, then files, in the 005 FR-015 order. Each entry MUST show its kind: folder, file, executable file, link, or submodule. An entry of another kind, or a name with "/", MUST fail the read with the malformed-output error.
- **FR-024**: T on a file row MUST switch to the "File tree" tab. It MUST expand each folder of the path, then select, scroll to, and focus the file. T on a folder row MUST reveal and expand that folder. When a folder of the path is too large to show (FR-029), T MUST reveal that folder and state "<path> is in a folder that is too large for Arbareto to show." When that folder is the root, T MUST state "This folder is too large for Arbareto to show." and move the focus to the tree. T on a deleted row MUST be unavailable with "This file is not in this commit." Superseded in part by 026 (2026-12-14): a 026 search match can also start the reveal (026 FR-021).
- **FR-025**: While the "File tree" tab shows, a new selected commit MUST load its tree. When the commit holds the same path, the tree MUST reveal it. When a folder of the path is too large to show (FR-029), the tree MUST reveal that folder and state "<path> is in a folder that is too large for Arbareto to show." When that folder is the root, the tree MUST state "This folder is too large for Arbareto to show." The focus MUST stay where it is, for example in the History list. Only T moves the focus into the tree (FR-024; user decision 2026-12-14). Otherwise the tree MUST show its root and state "<path> is not in this commit."
- **FR-026**: The content MUST show the stored bytes of the file at the commit. No filter, line-ending conversion, or encoding conversion MUST apply. Text MUST show as plain, selectable lines. A link MUST show its target as text. A submodule MUST show "Submodule at <short ID>" and read nothing. Git's binary decision without textconv MUST decide "binary". A binary file, a file above 4 MiB, and a file above 100,000 lines MUST show the reason and no content. A file whose path is not valid UTF-8, or whose path the contract Δ3 "Path names" rule refuses, MUST show the text "This path name is not supported." and no content. The WSL route checks only the `RepoPath` form. The size check MUST come before any content read. The size MUST come from Git's object record of the selected file, never from the folder listing. A missing object MUST give the result of FR-002: the missing-object reason and its remedy with a promisor remote, else the Git failure result. The folder listing MUST show no sizes. Superseded in part by 026 (2026-12-14): for a 026 search match, the content scrolls to the match line and marks it (026 FR-021).
- **FR-027**: A "Blame" button MUST open the 005 blame view for the selected file at the commit. For a submodule, a binary file, or a file above the blame bounds, Blame MUST be unavailable with the 005 reason. The size check of Blame from the tree MUST come from Git's object record of the selected file, as in FR-026, never from a folder listing. A file whose path is not valid UTF-8, or whose path the contract Δ3 "Path names" rule refuses, MUST make Blame from the tree unavailable with the text "This path name is not supported.", before any Git process. A missing object MUST give the result of FR-002: the missing-object reason and its remedy with a promisor remote, else the Git failure result. A link MUST blame its stored target text, as the 005 blame does (research.md R7, T021 on 2026-11-28).
- **FR-028**: The tree MUST be one Tab stop with roving focus, as the 005 file tree. The arrow keys, Home, and End MUST move the focus. Right and Left MUST expand and collapse a folder. The tree and the content MUST scroll on their own. The splitter MUST stay.
- **FR-029**: One folder listing MUST hold at most 100,000 entries and 32 MiB of Git output. The view MUST keep the entries of one commit only, at most 100,000 in total. One tree result MUST stay within the 8 MiB result bound, so a folder with fewer entries but long names can also reach the limit (plan.md D5). A reveal path MUST hold at most 64 components (the reveal depth of data-model §5). Above a bound, the tree MUST state the limit and show no partial list for that folder.
- **FR-030**: Each tree read and content read MUST support Cancel and a deadline. The tree load of a commit MUST give the 001 repository-changed result at acceptance when the repository changed since the renderer's view of it, as the 005 changed-files read does. A read inside a loaded tree MUST name a tree that the service still retains, else it MUST fail with the unknown-target result. A view release, a new tree of the view, and a Refresh that replaces the view drop the tree. A read inside a loaded tree makes no repository check, as the 005 file and blame reads do. The commit ID names fixed objects, but the binary decision reads the work-tree `.gitattributes` (research R7 finding (a)), so a later read can give another binary result. After the repository-changed result, the window MUST load the tree of the selected commit again and reveal the current path. A second repository-changed result, from that load, MUST show the 005 changed-files failure state and MUST NOT load again. After the unknown-target result inside the current tree, while no tree load of the view is pending, the window MUST load the tree of the selected commit again, reveal the current path, and state that it loaded the tree again (plan.md D9 "Tree reloaded"). After the unknown-target result of the tree load of a commit, the commit is no longer in the view: the window MUST show the 005 changed-files failure state and MUST NOT load again. A tree becomes older when the window sends a new tree load of the view. The window MUST ignore every result, success or failure, of an older tree or an older tree load, and MUST show no notice for it.

#### Menu items and keys

- **FR-031**: The History file-list row menu MUST offer, in this order, "Show in File tree" (T), "Filter file in grid" (F), and "File history" (H). This is the Git Extensions order. The user approved it with the mockup on 2026-12-10 (tasks.md T005). With several marked rows, F MUST read "Filter <n> files in grid". The items MUST always sit in the slots that 013 reserves in its group 2. This feature builds on feature 013, so no layout without feature 013 exists. Superseded in part by 026 (2026-12-14): "Find in files…" sits between "Find file…" and the T, F, and H items.
- **FR-032**: H, F, and T MUST act only while the "Changed files" list has focus (004 FR-087). While the "File tree" tab shows, they MUST do nothing in the tree. They MUST NOT act during an IME composition or in an editable field. Ctrl+F in the File tree MUST keep the action that it has outside the file list. It MUST NOT open a tree find. Every item MUST follow 004 FR-085, and an unavailable item MUST state its reason. Note 2026-12-14: the File tree has no F3 key of its own. F3 there is the global match step: the 026 search matches while the search view shows, else the History match (`FILE_TOOL_SCOPE` in `src/frontend/keyboard/shortcuts.ts`, `TreeBrowser.tsx`).
- **FR-033**: Ctrl+Shift+H MUST clear the path filter while the History view has focus, also in an editable field of the History view, as Ctrl+Shift+B does. Without a path filter, it MUST do nothing. In the message filter field, it MUST do nothing while an IME composition runs.
- **FR-034**: The File tree content MUST be a selectable region by 004 FR-118.

#### WSL repositories

- **FR-035**: H, F, and T MUST work for WSL repositories under the 001 WSL rules. The results MUST equal Git's own commands inside the distro.

#### Responsiveness and logs

- **FR-036**: The window MUST keep the 001 SC-005 response targets during every path search and tree read (002 FR-052).
- **FR-037**: Logs and diagnostics MUST NOT hold file content. They MAY hold the operation, the commit ID, the paths, the outcomes, and the codes.

### Key Entities *(include if feature involves data)*

- **Path filter**: 1 to 32 literal paths of one History view. It combines with the message text. It stays across Refresh and scope switches, and ends with the view.
- **Path search**: A 002 search with paths, text, or both. It holds the match set, the searching state, and the final count.
- **File tree**: The tree of one commit in one view. It holds the loaded folders and their entries.
- **Tree entry**: One name in one folder, with its kind and its object. The listing holds no size.
- **Tree file content**: The stored bytes of one file entry, or the reason why no content shows.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every path fixture, the filtered commit set equals Git's own path-limited log with the same paths and message options. The fixtures cover one file, several files, a folder, renames, special names, and letter-case twins. They also cover a non-UTF-8 name, a shallow clone, and an order-break topology. Each runs with and without a commit-graph. The non-UTF-8 fixture holds a file with a non-UTF-8 name beside UTF-8 files in one folder. It checks three facts. A filter on that folder equals Git's own path-limited log for the folder. A filter on a UTF-8 sibling equals Git's own log for that sibling. H, F, and T on the non-UTF-8 row are unavailable with the 001 path reason, and no Git process starts.
- **SC-002**: In every path fixture, the graph edges equal the 002 reduced-graph rule on the full parent list. No edge comes from a parent list that Git rewrote for the paths.
- **SC-003**: After "Add <old> to the filter", the commit set equals Git's own path-limited log for both paths. No fixture follows a rename without that action.
- **SC-004**: Every invalid path set of FR-004 refuses before any Git process starts. The special names `a*b[1].txt`, `:(glob)x`, and `-x` match only themselves.
- **SC-005**: In every path fixture, the view shows no no-match text and no final count before Git ends its walk. The order-break fixture ends with the correct set and without a stale view.
- **SC-006**: In every tree fixture, each folder listing equals Git's own tree listing of that folder. Each content equals the stored blob bytes. A smudge-filter fixture proves that no filter program runs. The fixtures cover the kinds, the binary decision, the size bound, the line bound, and the retained bound.
- **SC-007**: The user approved the plan.md budgets B1 to B10 as proposed on 2026-11-26 (tasks.md T047). They cover the final count of H and F, the memory of a root-folder filter, Cancel, the File tree, the File tree memory, and the responsiveness. B1, B2, B5 to B8, and B10 also record CPU time and complete process-tree memory by the 002 rule (constitution VII). A path search has no time to the first match, because matches show only at the end. The 002 large fixtures change files only in their first commit, so they cannot measure a path filter. The plan adds two fixtures, H200KP and H1MP, with path changes in every commit. The user fixed the budgets in tasks.md T047, before any implementation task (T007). Tasks T037 (B7) and T040 (the others) measure them after the budget gate T038.
  - Budget rules (User decision 2026-12-11): B10 counts the held memory after a forced garbage collection, not the peak. The B1 to B3 memory uses a base in the same session. The values do not change (plan.md "Budgets"). User decision 2026-12-16: that base is the complete History. User decision 2026-12-17: each target (F, H, B3) takes its base from its own session (plan.md "Budget rules").
- **SC-008**: Keyboard-only users complete User Stories 1 to 3. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1. The chip, the tabs, the tree, and the notices stay usable in a Windows contrast theme. They also stay usable at the Windows text sizes 150% and 225%. Ctrl+Shift+H works in the packaged build.
  - Waiver (user, 2026-12-11): 0.1.7 ships without the 150% and 225% text-size checks and the real contrast-theme checks. For the 014 surfaces they stay unverified. Tasks T043 and T056 keep them for a later release. 015 tasks.md T108 holds the 2026-12-11 Windows Sandbox facts.
  - Status 2026-12-20: the 0.1.8 gate (freeze #4 31bb570b) did not run the 150% and 225% text-size checks or the contrast-theme check. No 0.1.8 waiver is recorded for them. Target: 0.1.9 (orchestrator default 2026-12-20; T043, T056). Status 2026-12-24: the 150% and 225% cases of T056 passed on 2026-12-21 (research.md R7). Open: the real Windows contrast theme (T056) and the widths of T067.
- **SC-009**: In every WSL fixture on `Ubuntu-26.04`, the results equal Git's own commands inside the distro.
- **SC-010**: A review of the requirement-to-test map finds no outcome that Git message text, timing, retry counts, or a name pattern decides.

## Assumptions

- The user knows Git's terms tree, blob, rename, and history simplification. The texts use them, as features 002 and 005 do.
- Git's default simplification can omit a commit that changes the file on a side branch. The notice of FR-018 explains this case. Git's own path-limited log behaves the same way.
- The commit's file list already holds the rename records, so the rename notice needs no extra Git read.
- The File tree content decodes text as the 005 blame view does.
- The plan records the texts of this spec in D9. The user approved the drawn texts with the mockup on 2026-12-10 (tasks.md T005).
- The mockup came first, through the arbareto-ux skill, on the same canvas as features 012 and 013.

## Defaults chosen (not yet seen by the user)

These defaults close gaps that the user decisions do not cover. The user has not reviewed them.

- F acts on the marked rows, or the focused row without marks. H acts on the focused row only (FR-006, FR-017).
- H moves the focus to the History list. F keeps the focus in the file list (FR-006, FR-017).
- F and H add the old path of a renamed row (FR-006, FR-017).
- F and H on a folder row filter the whole folder. Git Extensions allows the same (FR-007).
- F and H on a deleted row stay available. T on a deleted row is unavailable (FR-024).
- The chip text is "File: <path> ✕" or "Files: <n> ✕". The clear item is "Show all files" with Ctrl+Shift+H, the Git Extensions key (FR-008, FR-033).
- Ctrl+Shift+H acts anywhere in the History view, also in the message filter field (FR-033).
- The no-match texts and the moved-selection notice use the words of FR-013 and FR-018.
- A path search shows its matches only when Git ends its walk (FR-012). The order of Git's output is not guaranteed in this mode, so no partial list shows.
- The three items take the slots that 013 reserves in its group 2, after "Find file…". The order is Show in File tree (T), Filter file in grid (F), File history (H), as in Git Extensions. The user approved this order with the mockup on 2026-12-10 (FR-031). The 013 plan.md D11 records the same order.
- H, F, and T act only in the "Changed files" list. In the File tree they do nothing. Ctrl+F in the File tree keeps its action from outside the file list and opens no tree find (FR-032).
- A path below a filtered folder counts as in the filter, for the sticky file and the rename notice (FR-020, FR-021).
- In the constrained window profile, the tab strip shows inside the "Changes" tab (FR-022).
- When a new commit lacks the revealed path, the tree shows its root and states "<path> is not in this commit." When a folder of the path is too large to show, the tree reveals that folder and states "<path> is in a folder that is too large for Arbareto to show." (FR-025; plan.md D9 "Reveal stopped").
- The renderer removes repeated paths. F is unavailable above 32 distinct paths, old paths of renamed rows included, with the limit stated (FR-004, FR-006).
- A file above 100,000 lines shows the reason and no content (FR-026).
- Blame from the tree stays available for a link. It blames the stored link text (FR-027). Closed by T021 on 2026-11-28: the T021 fact gate recorded the result in research.md R7.
- The File tree tab stays selected when the user selects another commit (FR-025).
- The File tree shows stored bytes. It applies no smudge filter and no line-ending conversion. This matches the History diff (FR-026).
- A file above 4 MiB or 100,000 lines shows no content. These are the 005 blame bounds (FR-026).
- A tree bound breach shows no partial folder (FR-029).
- A reveal path above 64 components shows the tree root and states the limit (Edge Cases; plan.md D9 "Reveal limit").
- After a repository change, the tree of the selected commit loads again and reveals the current path. When the service no longer holds the loaded tree, the tree loads again, reveals the current path, and a notice states it (FR-030; plan.md D9 "Tree reloaded"). Feature 005 has no text for this case. The user approved the text with mockup board 20 on 2026-12-10.
- H, F, and T are not in the Commit view (Scope Boundaries).
- The path filter ends with the view. It is not stored across sessions (Key Entities).
