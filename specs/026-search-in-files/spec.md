# Feature Specification: Search in Files

**Feature Branch**: `026-search-in-files`

**Feature Directory**: `specs/026-search-in-files`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8 for Windows repositories. In 0.1.9, the search also works in WSL repositories (merge 6412e838) (status updated 2026-12-25)

**Input**: Main-session description (2026-12-10): find text in the files of a commit or of the working tree with `git grep`. Use fixed strings by default, with a regular-expression option and a case option. The working-tree search has an option for untracked files. Results are grouped by file. A match opens in the file view, in Blame, or in the diff. Output is bounded and the search supports Cancel. The Ctrl+Shift+F key that 013 reserved starts the search. Inputs: the user answer of 2026-11-25 ("it comes later"), the user decision of 2026-12-10 (implement all missing Git Extensions features), 013 spec.md Scope Boundaries and FR-050, 014 spec.md Scope Boundaries, and the 002 research R4 on filter text.

## Clarifications

### Session 2026-11-25

- Q: Does 013 or 014 include "Find in commit files with git-grep"? → A (user): "it comes later". 013 and 014 exclude it. 013 FR-050 reserves Ctrl+Shift+F for it.

### Session 2026-12-10

The user decided on 2026-12-10 to implement all missing Git Extensions features. This feature is the later step of the 2026-11-25 answer.

Each answer below is a default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. The user sees them in the mockup review (tasks.md T004).

- Q: Where does the search show? → A: In place of the History list, as Blame does (005 FR-054). The heading reads "Find in files: <short ID>" or "Find in files: working tree". Escape and Back return to the History list with the same row selected. The right region keeps its role (FR-020).
- Q: Which regular-expression flavor does the regex option use? → A: Perl-compatible regular expressions (`git grep -P`). POSIX extended expressions (`-E`) match bytes, not characters: on Git 2.56.0.windows.2, `Випр.вл` with `-E` does not match "Виправлення" (research R3). A probe checks `-P` once per Git installation per service session. When the probe fails, the regex option is unavailable with a typed reason. No fallback to `-E` exists (FR-008).
- Q: Does the search ignore case by default? → A: Yes. "Match case" starts off. This matches the 002 message filter, which always ignores case (FR-007).
- Q: Which targets does a working-tree match offer? → A: The file view reads the current working file. The diff opens when the file is a changed row of the Commit view. Blame is unavailable, because 005 blames committed content only and a working line number does not map to a committed line (FR-023).
- Q: How large can a result be? → A: At most 10,000 matches, 64 MiB of Git output, and an 8 MiB encoded result. Each kept line holds at most 1,024 bytes. A larger result stops Git and shows the kept matches with "Search stopped at 10,000 matches." (FR-014).
- Q: Does the working-tree search include ignored files or submodules? → A: No. "Include untracked files" adds untracked files that `.gitignore` does not exclude. Submodule content is never searched (FR-005, FR-006).
- User decision 2026-12-11: approved as stated: C1 (the search replaces the History list), C2 (`git grep -P` with the probe, no `-E` fallback), C3 (ignore case by default), C4 (working-tree matches open the file view and the diff, no Blame), C6 (no ignored files, no submodule content).
- User decision 2026-12-11: approved as stated: C5 (the result bounds), R4 (the `git grep` exit-status rule, research.md R4), the "Defaults chosen" list, budgets B1 to B7 (plan.md "Budgets"). The mockup review of T004 stays open. Superseded 2026-12-11 (late batch): the user approved the T004 mockup; see the session below.

### User decision 2026-12-11 (late batch)

The user approved the T004 mockup (local scratch mockup, boards S1 to S8) as recommended, with every proposed text and every recommended answer. plan.md D7, D7a, and D8 hold the records.

- Q: Does the user approve the T004 mockup? → A (user): Yes. This includes two states that the mockup added to plan D8: the probe-running state and the matching-unavailable state.
- Q: What does the view show while the grep probe runs? → A (user): "Checking how this Git searches text…". The controls wait for the probe answer (FR-009).
- Q: How does the summary read for one match? → A (user): "1 match in 1 file in <scope>. Binary files are not searched." Each count takes its singular form at 1 (FR-017).
- Q: What is the heading of the working-tree file pane? → A (user): "Working file" (FR-021).
- Q: Which count does a limited result show? → A (user): "10,000 matches in 1,204 files are shown.", with the kept counts, below the limit text (FR-014).
- Q: Which control opens the Git error text? → A (user): "Git output" (FR-015, FR-016).
- Q: How does the scope read in sentences? → A (user): In lower case: "in commit 4e0d8a6", "in the working tree". The scope picker keeps "Working tree" and "Commit <short ID>" (FR-017).
- Q: Does "Git failed" show its code? → A (user): Yes, after the text, for example "(GIT_FAILED)" (FR-015).
- Q: What does the scope picker offer after the History selection moves? → A (user): It keeps the current scope as a third option (FR-003).
- Q: Where does "Find in files…" go in the History commit row menu? → A (user): In its own group, just before "Copy commit ID" (FR-002).
- Q: What do the buttons show? → A (user): "Search", "Cancel", and "Back to History". The key shows in the tooltip (FR-029).

### Session 2026-12-14

- Q: Which meaning does F3 have while the search view shows and the focus is in a History pane? → A (user): The pane key wins. In Changed files and the History diff, F3 opens the 013 difftool. F3 and Shift+F3 move between matches in the text field and in the results list. The File tree has no F3 key of its own, so F3 there is the global match step: it steps the search matches while the search view shows, else the History match. The code already acts this way (FR-018, plan.md D7a). Correction 2026-12-14 (code fact check): the File tree rows and `tree-content` are not in `FILE_TOOL_SCOPE` (`src/frontend/keyboard/shortcuts.ts`), and the `TreeBrowser.tsx` key handler maps no F3.
- User decision 2026-12-14 (merge of 013, 014, and 026): in the History file-row menu, "Find in files…" sits directly after "Find file…". T, F, and H stay last in group 2 (014 plan.md D9) (FR-002).
- User decision 2026-12-14 (same merge): the file-row menu of a stash commit offers no "Find in files…", because it has no "Find file…". The commit row menu and Ctrl+Shift+F still search a stash commit (FR-002).

## User Scenarios & Testing *(mandatory)*

Feature 002 filters commit messages. Feature 014 shows the files of a commit. No feature finds text inside the files. Git Extensions offers "Find in commit files using git-grep" with Ctrl+Shift+F. 013 reserved that key.

In these stories, "the search view" is the view that replaces the History list. "The scope" is the commit or the working tree that the search reads.

### User Story 1 - Find text in the files of a commit (Priority: P1)

A developer selects a commit in History and presses Ctrl+Shift+F. The search view opens with the scope "Commit <short ID>". The developer types text and presses Enter. Git searches every file of the commit. The results show one group per file, with the line number, the column, and the line text of each match.

**Why this priority**: Developers often ask "where was this text in that release?". Today they must leave Arbareto. Git Extensions offers this item.

**Independent Test**: In disposable fixtures, search a commit. Compare each match (path, line, column, line bytes) with Git's own `git grep -z -n --column` for the same commit, text, and options.

**Acceptance Scenarios**:

1. **Given** commit C5 selected in History. **When** I press Ctrl+Shift+F. **Then** the search view replaces the History list. The heading reads "Find in files: <short ID of C5>". The focus moves to the text field.
2. **Given** the search view of C5. **When** I type `login(` and press Enter. **Then** the results show the files of C5 that hold `login(` as plain text. Each group heading shows the path and the match count. Each match row shows "<line>:<column>" and the line text.
3. **Given** a search that runs. **When** I select Cancel or press Escape in the text field. **Then** Git stops within the 001 cancel bound. The view states "Search canceled." and shows no partial result as complete.
4. **Given** text with no match. **When** I press Enter. **Then** the view states "No matches in <scope>."
5. **Given** a binary file that holds the text. **When** I search. **Then** the file does not show. The summary states "Binary files are not searched."
6. **Given** the search view. **When** I press Escape outside the text field, or select Back. **Then** the History list returns with C5 selected and focused.

---

### User Story 2 - Find text in the working tree (Priority: P1)

A developer selects the Working directory row and presses Ctrl+Shift+F. The scope is "Working tree". Git searches the tracked files as they are on disk. With "Include untracked files", Git also searches untracked files that `.gitignore` does not exclude.

**Why this priority**: Developers search their current work more often than old commits.

**Independent Test**: In disposable repositories with changed, staged, deleted, untracked, and ignored files, compare each match with Git's own `git grep -z -n --column` with and without `--untracked`.

**Acceptance Scenarios**:

1. **Given** the Working directory row or the Index row selected. **When** I press Ctrl+Shift+F. **Then** the search view opens with the scope "Working tree".
2. **Given** a tracked file with an unstaged edit that adds the text. **When** I search the working tree. **Then** the match shows from the file on disk.
3. **Given** an untracked file and an ignored file that hold the text. **When** I search with "Include untracked files" off. **Then** neither shows. **When** I turn it on and search again. **Then** the untracked file shows, and the ignored file does not.
4. **Given** a tracked file that is deleted on disk. **When** I search. **Then** the file does not show.
5. **Given** the scope picker. **When** I select "Commit <short ID>" for the selected History commit, or "Working tree". **Then** the next search uses that scope. "Include untracked files" shows only for the working tree.

---

### User Story 3 - Open a match (Priority: P1)

A developer selects a match. The right region shows the file at that line at once. The developer can open Blame at that line or the diff of that file.

**Why this priority**: A match is useful only when the developer can see its context.

**Independent Test**: For each target, compare the shown content and line with the stored blob bytes, the working-file bytes, Git's blame, or the 005 diff.

**Acceptance Scenarios**:

1. **Given** a match in `src/a.ts` at line 120 in commit C5. **When** I select the match row. **Then** the right region shows the 014 "File tree" tab with `src/a.ts` revealed. The content scrolls to line 120 and marks the match line.
2. **Given** the same match. **When** I select "Blame" (B). **Then** the 005 blame view opens for `src/a.ts` at C5 and scrolls to line 120. Escape returns to the search view with the same match selected.
3. **Given** the same match, and `src/a.ts` is a changed file of C5. **When** I select "Show diff" (D). **Then** the right region shows the "Changed files" tab with that file selected. When a hunk holds new-side line 120, the diff scrolls to it.
4. **Given** a match in a file that C5 does not change. **When** I open the row menu. **Then** "Show diff" is unavailable with the reason "This commit does not change this file."
5. **Given** a working-tree match. **When** I select the match row. **Then** the right region shows the current working file at the match line.
6. **Given** a working-tree match whose line changed on disk after the search. **When** I select it. **Then** the content shows the current file and states "This line changed after the search. Search again."
7. **Given** a working-tree match. **When** I open the row menu. **Then** "Blame" is unavailable with the reason "Blame shows committed lines. Search a commit to blame this line."
8. **Given** a working-tree match in a changed file. **When** I select "Show diff" (D). **Then** the window switches to the Commit view with that file selected.

---

### User Story 4 - Match case and regular expressions (Priority: P2)

A developer turns on "Match case" or "Regular expression" before a search.

**Why this priority**: Fixed text covers most searches. Patterns help with names that vary.

**Independent Test**: Compare each option with Git's own `git grep` with `-i` and `-P`.

**Acceptance Scenarios**:

1. **Given** "Match case" off. **When** I search `виправлення`. **Then** lines with "ВИПРАВЛЕННЯ" match. `є` matches "Є", and `ß` matches "ẞ". `ß` does not match "SS".
2. **Given** "Match case" on. **When** I search `Alpha`. **Then** "alpha" does not match.
3. **Given** "Regular expression" on. **When** I search `log(in|out)\(`. **Then** the results equal Git's own `git grep -P` for that text.
4. **Given** "Regular expression" on and text that is not a valid expression. **When** I press Enter. **Then** the view states "Git cannot run this search." and shows Git's message as plain text. Git gives no exit code for an invalid expression alone, so the view does not name the cause.
5. **Given** "Regular expression" off and text with a backslash followed by "E". **When** I press Enter. **Then** no search starts. The field states the 002 FR-028 reason.
6. **Given** a Git installation where the regex probe failed. **When** I open the search view. **Then** "Regular expression" is unavailable with the reason "This Git cannot search with regular expressions."

---

### User Story 5 - Search in a WSL repository (Priority: P3)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9 (tasks T024 and T040; note 2026-12-20: also T014, the WSL route of T022, and the T040 part of T043). In 0.1.8, a search in a WSL repository refuses with `WSL_UNSUPPORTED` and shows "Find in files is not available for WSL repositories yet." (user decision 2026-12-16). Windows repositories are not affected. The requirements of this story stay. Update 2026-12-25: User Story 5 is built, and `file-search-wsl.test.ts` is green (merge 6412e838).

A developer works in a repository inside a WSL distribution. The search works as in a Windows repository.

**Why this priority**: Feature 001 supports WSL repositories. The new view must not break that support.

**Independent Test**: Run the fixtures of User Stories 1 to 4 in `Ubuntu-26.04`. Compare with Git's own `git grep` inside the distro.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I search a commit or the working tree. **Then** the results equal Git's own `git grep` inside the distro.
2. **Given** a WSL repository with a path that holds a newline or a colon. **When** I search. **Then** the path shows exactly.

### Edge Cases

- A path holds `:`, a newline, or a leading `-`. The parse reads fields in sequence and strips the known `<oid>:` prefix, so the path shows exactly (research R2).
- A path is not valid UTF-8. The group shows the 001 path reason. Its matches stay countable but cannot open.
- A line holds bytes that are not valid UTF-8. The row shows the replacement character for each bad sequence. The kept bytes stay exact for the stale check.
- A line ends with CR. Git keeps the CR (research R2). The row shows the text without that one final CR.
- A line is longer than 1,024 bytes. The row shows the first 1,024 bytes and an ellipsis. The tooltip states "Line shortened to 1,024 bytes."
- The column is past 1,024 bytes. The row shows the column number. The mark shows at the line start.
- A file holds a NUL byte after the first 8,000 bytes. Git treats it as text (research R2). The NUL shows as the replacement character.
- The commit is a merge. The search reads the tree of the merge commit. "Show diff" uses the 005 "Compare with" parent.
- The tree holds a submodule. Git does not search inside it.
- The clone lacks a blob, as a blobless partial clone does. Git ends the search with exit 128, no record, and a non-empty stderr. By research R4 the result is `GIT_FAILED` (FR-015). "Git output" shows the stderr text. Arbareto downloads nothing. Note 2026-12-11: task T011 observed this result on Git 2.56.0.windows.2. It replaces the earlier expected "stderr and continue" result.
- A file that LFS manages holds a pointer in the commit. The search reads the pointer text, not the LFS content.
- The repository changes during a search. The search finishes on the scope it started with. A commit scope is fixed by its OID. A working-tree result shows the files as Git read them. The stale check of FR-021 shows later edits.
- The user selects another History row while the search view shows. The search view keeps its scope. The scope picker offers the new commit. Note 2026-12-11 (late batch): the picker also keeps the current scope as a third option (Clarifications).
- The user presses Ctrl+Shift+F during an IME composition or in an editable field. Nothing happens.
- The user presses Enter in the text field during an IME composition. No search starts.
- The repository has `color.grep=always`, `grep.patternType=perl`, `grep.fullName`, or `submodule.recurse=true`. The results do not change (FR-004, research R2).
- The window uses the constrained profile. The search view replaces the History list, as Blame does.

## Requirements *(mandatory)*

### Scope Boundaries

Include a search view for the text of one commit tree or of the working tree, opened with Ctrl+Shift+F, from the History file-list row menu, and from the History commit row menu. Include fixed text, "Match case", "Regular expression", and "Include untracked files". Include results grouped by file, the match targets file view, Blame, and diff, the bounds, Cancel, and WSL parity. Scope note 2026-12-15: WSL parity moves to 0.1.9; 0.1.8 refuses a WSL search with `WSL_UNSUPPORTED` (user decision 2026-12-16).

Exclude a search of the index (`--cached`), of several commits, or of the history (pickaxe `-S` and `-G`). The 002 exclusion of content filters stays. Exclude a path limit, context lines, whole-word matching, `--and`/`--or` expressions, replace, and a search inside submodules. Exclude ignored files. Exclude Blame of working-tree lines. Exclude the Commit view as a start point, and the Linux qualification (feature 009). Exclude the scopes of features 016 to 025.

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. Two are exact parses of machine-readable Git output and the Git exit codes that Git defines. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the read slots, Cancel, deadlines, the trust approval of the `reads` class, the WSL rules, the path reason for non-UTF-8 paths, and the missing-object remedy.
- Feature 002 provides the History view, the filter-text rules (FR-022, FR-026, FR-028), the matching probe pattern (contract Δ3), and the F3 match action (FR-040).
- Feature 004 provides the control rules (FR-085, FR-087), the selectable regions (FR-118), and the Commit view.
- Feature 005 provides the History diff, the "Compare with" parent, the blame view (FR-053 to FR-059), and the in-place view pattern (FR-054).
- Feature 012 provides the History file-list row menu and the app-folder override for packaged tests.
- Feature 013 reserves Ctrl+Shift+F in its group 2 and in FR-050.
- Feature 014 provides the "File tree" tab, the reveal, and the content read (FR-022 to FR-030).

### Supersedes

This feature changes these texts for builds that include it. Each earlier line gets a short "Superseded in part by 026 (2026-12-10)" note at its end through tasks.md T002. The rest of each earlier text stays unchanged. Lines move on other branches, so each task finds the line by its FR, section, or task ID first.

- **002 Scope Boundaries (content filters)**: History content filters stay excluded. A search of the files of one commit or of the working tree is feature 026.
- **002 FR-040**: While the search view shows, F3 and Shift+F3 move between match rows from the text field and the results list. In Changed files and the History diff, F3 opens the 013 difftool. In the File tree, F3 is the global match step (FR-018, correction 2026-12-14).
- **004 FR-118**: The search results list and the "Working file" pane are selectable regions (FR-029).
- **005 FR-053**: Blame also opens from a commit match of the search view (FR-022).
- **005 FR-054**: Blame also opens from the search view. Escape and Back then return to the search view.
- **005 FR-056 and the blame view**: Blame can open at a given line (FR-022).
- **013 Scope Boundaries and FR-050; 013 plan D11 `commitFileList` reserved keys; 013 tasks T050**: Ctrl+Shift+F becomes a rendered item "Find in files…" with its key.
- **010 FR-011**: The commit menu gets "Find in files…" (FR-002). The plan places it.
- **010 FR-012 and 010 plan D1 "Availability"**: "Find in files…" joins the items that stay available in every state, as Copy commit ID does. Every 026 operation only reads.
- **012 FR-022 and FR-045**: "Find in files…" joins the History file-list row menu in the 013 group 2, and Ctrl+Shift+F joins the file-list key scope.
- **014 Scope Boundaries ("Find in commit files with git-grep")**: The exclusion goes for feature 026.
- **014 FR-024 and FR-026**: The File tree reveal can also come from a search match. The content can scroll to a given line and mark it (FR-021).
- **Project brief, "File archaeology" row**: It gets a note for the search in files.

### Functional Requirements

**Start and scope**

- **FR-001**: Ctrl+Shift+F MUST open the search view while one of these non-editable History focus scopes has focus: the History list, the History file list, the File tree, the History diff body, or the search results list. In the results list, it MUST move the focus to the text field. It MUST NOT act during an IME composition or in an editable field.
- **FR-002**: The History file-list row menu MUST offer "Find in files…" (Ctrl+Shift+F) in the slot that 013 reserved in its group 2. The History commit row menu MUST also offer "Find in files…". Note 2026-12-11 (late batch): in the commit row menu, the item has its own group just before "Copy commit ID" (Clarifications). Note 2026-12-14 (user decisions): in the file-list row menu, the item sits directly after "Find file…", and T, F, and H stay last in group 2. The file-list row menu of a stash commit has no "Find file…" and no "Find in files…". The commit row menu and Ctrl+Shift+F still search a stash commit.
- **FR-003**: The first scope MUST be the selected commit. With the Working directory row or the Index row selected, it MUST be the working tree. A scope picker MUST offer "Working tree" and "Commit <short ID>" for the selected History commit. Note 2026-12-11 (late batch): when the History selection moved, the picker also keeps the current scope as a third option (Clarifications).

**Git command**

- **FR-004**: The service MUST run `git grep` with fixed flags that override repository configuration: no color, no submodule recursion, no textconv, full names, binary files skipped, line numbers, columns, and NUL separators (research R2). The commit scope MUST name the full commit OID. The text MUST follow `-e`.
- **FR-005**: The working-tree search MUST search tracked files on disk. With "Include untracked files", it MUST add `--untracked`. It MUST NOT search ignored files. It MUST require the 001 trust approval of the `reads` class first, because Git can run `core.fsmonitor` during this search (research R2).
- **FR-006**: The search MUST NOT search inside submodules. It MUST NOT run a filter, textconv, or any other repository program.

**Text and options**

- **FR-007**: Fixed mode MUST match literal text. "Match case" off MUST add `-i`. Case folding MUST follow 002 FR-023: "є" matches "Є", "ß" matches "ẞ", and "ß" does not match "SS". The grep probe (FR-009) verifies these cases.
- **FR-008**: "Regular expression" MUST use Perl-compatible expressions (`-P`). It MUST NOT fall back to another flavor.
- **FR-009**: A grep probe MUST run once per Git installation per service session, before the first search. It MUST check the FR-007 cases in fixed mode and one non-ASCII case in regex mode. A failed fixed case MUST refuse every search with a typed reason. A failed regex case MUST make only "Regular expression" unavailable. Note 2026-12-11 (late batch): while the probe runs, the view shows "Checking how this Git searches text…" and the controls wait (Clarifications, plan D8 state 1). Fixed 2026-12-25: a regex run that does not complete is not a failed regex case. "Regular expression" stays available, and the view probes again at the next open.
- **FR-010**: The text MUST hold 1 to 1,024 bytes in UTF-8. A line break or a NUL MUST get a typed refusal that names the character (002 FR-026, FR-028). In fixed mode, a backslash followed by "E" MUST also get the 002 FR-028 refusal. This refusal also applies with "Match case" on. Git quotes the text with `\Q...\E` only for `-F -i` with non-ASCII text. The refusal is stricter than needed but safe. No Git process MUST start after a refusal.
- **FR-011**: The search MUST start only at Enter or at the Search button. A pause in typing MUST NOT start a search.

**Results**

- **FR-012**: Each match MUST come from one exact record of the NUL-separated Git output: path, line number, column, and line bytes (research R2). A record that does not parse MUST fail the search with `MALFORMED_GIT_OUTPUT`.
- **FR-013**: The results MUST show one group per file, in Git's output order. Each group heading MUST show the path and the match count. Each match row MUST show "<line>:<column>" and the line text. The column is Git's 1-based byte offset of the first match in the line.
- **FR-014**: The service MUST stop Git at 10,000 matches, at 64 MiB of Git output, or when the encoded result reaches 8 MiB. It MUST keep at most 1,024 bytes of each line. A stopped result MUST state its limit: "Search stopped at 10,000 matches.", "Search stopped at 64 MiB of Git output.", or "Search stopped at the result size limit." It MUST keep the matches before the limit and MUST never show as complete. Note 2026-12-11 (late batch): below the limit text, the view shows the kept counts, for example "10,000 matches in 1,204 files are shown." (Clarifications).
- **FR-015**: The result outcome MUST follow research R4. Exit 0 with at least one record is a result. Exit 1 with no record and empty stderr is "No matches". Any other exit or combination is `GIT_FAILED`, with Git's stderr as plain text. Note 2026-12-11 (late batch): the failed state shows its code, for example "(GIT_FAILED)", and "Git output" opens the stderr text (Clarifications).
- **FR-016**: When Git writes to stderr and exits 0 with records, the result MUST state "Git reported problems. The result can be incomplete." It MUST show the stderr text as plain text, at most 4 KiB. Arbareto MUST NOT classify that text. Note 2026-12-11 (late batch): "Git output" opens the stderr text (Clarifications).
- **FR-017**: The service MUST return the result once, after Git ends or a bound stops it. While the search runs, the view MUST show "Searching…" and Cancel, and no result. The summary MUST show the match count, the file count, the scope, and "Binary files are not searched." Note 2026-12-11 (late batch): each count takes its singular form at 1, and the scope reads in lower case in sentences (Clarifications).
- **FR-018**: The results list MUST be one Tab stop with roving focus. Arrow keys, Home, and End MUST move the focus. Right and Left MUST expand and collapse a group. While the search view shows, F3 and Shift+F3 MUST move to the next and previous match row when the focus is in the text field or in the results list (002 FR-040). In Changed files and the History diff, F3 MUST keep its pane meaning and open the 013 difftool (user decision 2026-12-14). In the File tree, F3 MUST give the global match step: the next search match while the search view shows, else the History match (correction 2026-12-14: the File tree has no F3 key of its own). Ctrl+F MUST focus the text field. Ctrl+Shift+B and Ctrl+Shift+H MUST keep their History meaning; the hidden History list updates. Note 2026-12-13: this conflicts with 005 plan.md D15 when the focus is in Changed files or in the History diff. There, D15 gives Ctrl+F to Filter files. The code keeps the D15 meaning in those two regions (`focusFilter` in `src/frontend/app/Workbench.tsx`). Ctrl+F focuses the text field elsewhere in History.
- **FR-019**: Each search MUST support Cancel and a deadline. Cancel MUST end the Git process tree. A canceled search MUST show "Search canceled." and no partial result.

**Opening a match**

- **FR-020**: The search view MUST keep the commit details and the right region of History. Selecting a match row MUST show the file view of FR-021 at once.
- **FR-021**: For a commit match, the file view MUST be the 014 "File tree" tab: the reveal of the path, the content of the stored blob, a scroll to the line, and a line mark. For a working-tree match, the file view MUST show the current bytes of the working file under the 014 FR-026 size and line bounds. It MUST make no binary decision, because Git searched the file as text. When the bytes of the match line differ from the kept line bytes, it MUST state "This line changed after the search. Search again." A kept line that was shortened MUST compare its first 1,024 bytes only. Note 2026-12-11 (late batch): the working-file pane has the heading "Working file" (Clarifications). Fixed 2026-12-25: a commit match also ends a 016 comparison and closes the stash details. After D, a click or Enter on the same commit match shows the File tree again.
- **FR-022**: "Blame" (B) MUST open the 005 blame view for a commit match at that commit, scrolled to the line. Escape and Back MUST return to the search view with the match selected. Amended (2026-12-25, 7122df02): Back from Blame keeps the file that the user selected last. Fixed 2026-12-25: Blame does not open when the user leaves the search view during the tree read.
- **FR-023**: For a working-tree match, Blame MUST be unavailable with the reason "Blame shows committed lines. Search a commit to blame this line."
- **FR-024**: "Show diff" (D) MUST select the file in the 005 "Changed files" tab for a commit match, when the file is a changed row of the commit. It MUST scroll to the new-side line when a hunk holds it. For a working-tree match, it MUST open the Commit view with that row selected, when the file is a changed row there. Otherwise it MUST be unavailable with the reason "This commit does not change this file." or "This file has no working changes." Note (2026-12-15): plan.md D7 now holds two more reasons and the 019 notice, all approved by the user. A limited listing gives "This commit lists too many files. Arbareto cannot open this match.". An incomplete status read gives "The list of changed files is not complete. Arbareto cannot show this diff.". A commit that the shown History list does not hold shows the 019 notice "Commit <short ID> is not in the shown history." with its actions. Amended (2026-12-25, 7122df02, 86bd820f): The line jump belongs to the commit and the file of the match. It runs once. Another commit or file cancels it, and a Refresh keeps it. Fixed 2026-12-25: D goes to the new-side line, not to the hunk start. D on a commit match also ends a 016 comparison and closes the stash details.
- **FR-025**: "Copy path" and "Copy line" MUST copy the path or the kept line text as plain text.

**Platform, safety, and logs**

- **FR-026**: The search MUST work for WSL repositories under the 001 WSL rules. The results MUST equal Git's own `git grep` inside the distro. Scope note 2026-12-15: moves to 0.1.9; 0.1.8 refuses with `WSL_UNSUPPORTED` (user decision 2026-12-16). Update 2026-12-25: built (merge 6412e838).
- **FR-027**: The window MUST keep the 001 SC-005 response targets during every search (002 FR-052).
- **FR-028**: Logs and diagnostics MUST NOT hold the search text, line text, or file content. They MAY hold the operation, the scope OID, the option flags, the counts, the outcomes, and the codes. Note 2026-12-20 (user decision 2026-12-20): when the user sets `GIT_TRACE` or a trace2 target, Git writes the search argv, with the search text, to that file. The user accepts this. Arbareto keeps the user's trace settings. This file is the user's own Git configuration, not an Arbareto log (research.md R10).
  - Note 2026-12-20 (orchestrator default 2026-12-20): 0.1.8 breaks FR-028. The 018 command log keeps the grep argv with the search text, and its Save as writes that text to a file. T047 fixed it on the trunk for 0.1.9 (amended 2026-12-24). README.md "Known issues" records the 0.1.8 defect.
- **FR-029**: The search view, its options, and the results MUST be keyboard accessible, with accessible names, tooltips with their keys, and visible focus. The results list and the file view MUST be selectable regions (004 FR-118). Note 2026-12-11 (late batch): the buttons show "Search", "Cancel", and "Back to History"; the key shows in the tooltip (Clarifications).

### Key Entities *(include if feature involves data)*

- **Search request**: scope (commit OID or working tree), text, mode (fixed or regex), match case, include untracked.
- **Match**: path bytes, line number, column, kept line bytes, a shortened flag.
- **File group**: path bytes, its matches in Git's order.
- **Search result**: groups, match count, file count, state (complete, limited, canceled, failed), stderr text when present.
- **Grep probe result**: fixed cases pass or fail, regex case pass, fail, or unknown, per Git installation per session.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): SC-008 moves to 0.1.9 with User Story 5. 0.1.8 does not claim it.

- **SC-001**: In every search fixture, each match (path bytes, line, column, line bytes up to 1,024) equals Git's own `git grep -z -n --column -I` record for the same scope, text, and options. The fixtures cover a commit, the working tree with and without untracked files, special path names, CRLF lines, long lines, binary files, and a hostile configuration.
- **SC-002**: The case fixture agrees with FR-007 on Windows and on `Ubuntu-26.04`: "Виправлення" in lower and upper case, the pairs є/Є, і/І, ї/Ї, ґ/Ґ, and ß against ẞ and "SS". Characters outside the probe stay unverified.
- **SC-003**: Every refused text of FR-010 refuses before any Git process starts. A fixed search for `a\Eb` never runs.
- **SC-004**: In the 10,001-match fixture, the result keeps exactly 10,000 matches, states the limit, and no Git process remains 5 s later.
- **SC-005**: The user approves the plan.md budgets B1 to B7 before any measurement (tasks.md T005). The packaged runs meet the approved values. Approved by the user 2026-12-11: B1 to B7 as plan.md "Budgets" states them.
- **SC-006**: Keyboard-only users complete User Stories 1 to 4. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1.
- **SC-007**: Every match target of FR-021 to FR-024 opens the content, blame line, or diff line that the Git oracle gives for that match.
- **SC-008**: In every WSL fixture on `Ubuntu-26.04`, the results equal Git's own `git grep` inside the distro.
- **SC-009**: A review of the requirement-to-test map finds no outcome that Git message text, timing, retry counts, or a name pattern decides.

## Assumptions

- The Git floor stays 2.55.0. Task T014 checks the argv of research R2 on Git 2.55 in `Ubuntu-26.04`.
- Git for Windows 2.56.0.windows.2 links PCRE2: `-P` works on the reference PC (research R3). No Git signal reports PCRE2, so the probe decides.
- Git gave grep output in path order with 1 and 8 threads (research R2, experiment). Git does not promise it.
- The 002 locale rule (`LC_ALL=C.UTF-8`) applies to the grep runs.

## Defaults chosen (approved by the user 2026-12-11)

- The search view replaces the History list, as Blame does (Clarifications).
- "Match case" starts off. "Regular expression" starts off. "Include untracked files" starts off. The options keep their state for the window session.
- The regex flavor is Perl-compatible, gated by the probe.
- The bounds are 10,000 matches, 64 MiB of output, an 8 MiB encoded result, and 1,024 bytes per kept line.
- Working-tree matches have no Blame target.
- The match mark covers the whole line, with the column in the row text. Git gives no match length, so no span highlight exists (research R2).
- Show diff uses D, and Blame uses B in the results list. Both are free in that new scope.
