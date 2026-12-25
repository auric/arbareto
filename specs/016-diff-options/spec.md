# Feature Specification: Diff View Options and Comparisons

**Feature Branch**: `016-diff-options`

**Feature Directory**: `specs/016-diff-options`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8 (open verification tasks in tasks.md; status updated 2026-12-20)

**Input**: Orchestrator description (2026-12-10), from the Git Extensions gap scan of the commit dialog, diff, and references areas (local scratch). The user decided on 2026-12-10 to implement all missing Git Extensions features in parallel. The orchestrator picks recommended defaults and asks only real product choices. Scope: ignore-whitespace modes in diffs, with line actions blocked while a whitespace mode is on; more and fewer context lines; show the entire file; word diff; compare two arbitrary commits or branches; compare a commit with the working tree. Range diff is out, because Git gives no machine-readable range-diff output.

## Clarifications

### Session 2026-12-10

The orchestrator answered each question below with a researched default. Each answer is a "default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11". The user sees them in the mockup review (tasks.md T004).

- Q: Which hunk and line actions stay available in a view that is not the default view? → A: None. Every hunk and line action needs the default view: all whitespace shown, 3 context lines, no word diff. File actions stay available. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Reason: a patch that Git prints with `--ignore-*` options holds context lines of one side only (research.md R2 P1), so it does not apply to the other side. A `-U0` patch needs `git apply --unidiff-zero`. An entire-file patch is one hunk for all changes. The current hunk actions apply the retained patch bytes (`hunk-publish.ts` `admit`), so no current check proves them safe for other context counts (FR-020, FR-021). Differs from Git Extensions: Git Extensions keeps line actions under ignore-whitespace and blocks them only for its word-diff view (research.md R1, unverified).
- Q: Do the view options persist? → A: Yes. One set of options applies to every diff view. The set persists across restarts in the profile preferences, as Git Extensions does with its "remember" settings (research.md R1). The toolbar always shows the active options, and "Default view" resets them. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-016).
- Q: How does the user pick two commits to compare? → A: Through the 010 commit menu: "Mark for comparison" on one row, then "Compare with marked commit" on another row. The History list has single selection only (`HistoryList.tsx`), so the menu flow adds no multi-select. Git Extensions uses Ctrl+click on two rows and also has a base-commit item (research.md R1). Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-030, FR-032).
- Q: What does "Compare with current branch" compare? → A: The two-tree comparison of the HEAD commit (left) and the branch tip (right). No merge-base option. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-031, FR-034).
- Q: What is the context-line range and step? → A: Minimum 0, maximum 20,000, step 1, default 3. Git prints 3 context lines by default (git-diff(1) `-U<n>`). 20,000 is the 001 displayed-line bound (`CANONICAL_DIFF_LINES`). Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-013).
- Q: How does "Show entire file" get its context count? → A: It asks Git for 20,000 context lines, the 001 displayed-line bound. When both versions have at most 20,000 lines, all lines fall in one hunk. The shown result is then the entire file when the printed diff fits the 001 line bound, and the 001 limit text otherwise. A version of more than 20,000 lines always prints more than 20,000 lines, so the limit text shows (research.md R3). Git Extensions passes a fixed 9000; Arbareto derives the value from its own bound. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-014).
- Q: Which word boundary does word diff use? → A: Git's documented default word: a run of non-whitespace characters. Arbareto passes it explicitly. A `wordRegex` of a repository diff driver reaches the plumbing reads (research.md R2 P5), so an explicit value keeps repository content from changing the view. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-015).
- Q: Do word-diff rows show line numbers? → A: No. Git's porcelain word diff joins words across line ends, so a row has no proven line number on each side (research.md R2 P2). Each hunk header shows the line ranges. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-015).
- Q: Does the working-tree comparison show untracked files? → A: No. Git's tree-to-working-tree comparison covers tracked paths only. The view states this. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-035).
- Q: Do the view options get keyboard shortcuts? → A: No. The toolbar buttons are in the diff toolbar, with tooltips and accessible names. A new single key would collide with S, U, and R in the diff and needs a packaged IME record (constitution 4.1.0 VI). Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-017).
- Q: Are comparison views read-only? → A: Yes. They have no hunk, line, or file actions in this feature. Copy path stays available. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-036).
- Q: Do the 013 diff-tool keys (F3, Alt+F3, Shift+Alt+F3) act in a comparison view? → A: No. They need a parent and a commit (013 FR-009). A comparison view has two arbitrary sides, so the keys do nothing there in this feature. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-036).
- Q: Do stash rows get the "Compare" group? → A: No. The group shows on commit rows of the History list only. A stash entry is a commit with 2 or 3 parents, and 015 FR-009 defines its own change lists. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-030).
- Q: What happens when the user changes an option while a diff read runs? → A: The service cancels the earlier read, and the new read starts. Only the newest read may show. Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (FR-018).

### Session 2026-12-11

- User decision 2026-12-11: approved as stated: Q1, Q2, Q3, Q4, Q5 (plan.md "Open items").
- User decision 2026-12-11: approved as stated: the other defaults of Session 2026-12-10 (context range, entire file, word regex, word-diff line numbers, untracked files, read-only comparison views, 013 diff-tool keys, stash rows, option change cancels the read), and budgets B1 to B7 (plan.md "Budgets").
- Q6 (gap G5) stays open. A probe is pending. The mockup review (tasks.md T004) stays open. Closed 2026-12-11 (late batch): see below.

### User decision 2026-12-11 (late batch)

- Q: Q6 (gap G5): how does the working-tree comparison read? → A: Option C2: a read-only listing on the repository index. No private index, no `GIT_INDEX_FILE`, no index write, no hook. User decision 2026-12-11 (FR-035, contract Δ3).
- Q: Which step-2 form does C2 use? → A: "C2-diff": `diff-index --numstat` on the candidate paths, then a patch for `-` `-` rows. Technical refinement 2026-12-11 that keeps the user's read-only choice. It replaces `hash-object`, which loads no index and is wrong under `core.autocrlf` with CRLF blobs (research.md R7, finding F1).
- Q: What is budget B5? → A: ≤ 2.5 s for 2,000 stat-dirty files with the exact C2-diff method, re-measured on a quiet PC. Clean repositories keep the existing B5 budget. User decision 2026-12-11 (plan.md "Budgets", SC-007).
- Q: Does the user approve the mockup boards M1 to M7 (tasks.md T004)? → A: Yes, as recommended, with every proposed text (plan.md D9). User decision 2026-12-11.
- Q: Mockup answer 1: do the index-write refusals of the working-tree comparison stay? → A: No. C2 writes no index, so they go away. `CONFLICTED` stays, because Git lists an unmerged path as `M` with the zero ID, not as an unmerged record (FR-035; corrected 2026-12-11, research.md R7). Corrected 2026-12-25 (T008, 36963584): a path deleted in `HEAD` and changed on the other side is listed as `A`. The user sees neither, because the `CONFLICTED` refusal comes first.
- Q: Mockup answer 2: what do Fewer and More do while "Show entire file" is on? → A: "Show entire file" turns off, and the stored count steps by 1 (FR-014).
- Q: Mockup answer 3: which comparisons offer "Swap sides"? → A: Only the two-commit comparison, not the branch with HEAD (FR-033).
- Q: Mockup answer 4: what does the working-tree header state? → A: The plan text "Comparing <ID> <subject> with the working tree" (CMP_HEADER_WT). FR-033 is aligned to it.
- Q: Mockup answer 5: what does "Default view" do when the view is already the default? → A: It is unavailable, with the reason "The default view is on." (FR-016).
- Q: Retire gaps G3 and G4? → A: Yes. No refresh and no private index exist (research.md R6). User decision 2026-12-11 (leftover decisions).

## User Scenarios & Testing *(mandatory)*

Feature 001 shows the diff of a Commit view file. Feature 005 shows the diff of a History commit, with a parent picker for a merge (005 FR-008). Feature 015 shows stash entries through the same History diff. Every diff today shows all whitespace and 3 context lines (001 research.md: the plumbing reads ignore `diff.context`). No feature compares two arbitrary commits, a branch with the current branch, or a whole commit with the working tree. Feature 013 compares one file at a time in an external diff tool (013 FR-009 to FR-021). Git Extensions is the reference. Its diff toolbar has ignore-whitespace modes, more and fewer context lines, "Show entire file", and a word-diff view. Its History list compares two selected commits and a commit with the working directory.

In these stories, "a diff view" is any of these: the Commit view diff (unstaged, staged, and untracked rows), the History commit diff (stash entries included), and the comparison views of this feature. "The default view" means: all whitespace shown, 3 context lines, and no word diff.

### User Story 1 - Ignore whitespace in a diff (Priority: P1)

A developer reviews a change that also re-indents code. They pick "Ignore whitespace changes" in the diff toolbar. The diff shows only the real changes. The stage and revert actions for hunks and lines show why they are unavailable, with a button that restores the default view.

**Why this priority**: Re-indented code hides the real change. Git Extensions users expect this option in every diff.

**Independent Test**: In disposable repositories with whitespace-only changes, mixed changes, CRLF files, and trailing spaces, select each mode in each diff view. Compare each shown hunk with Git's own patch with the same option. Try every hunk and line action in a non-default view, and check that the index digest and every working-file byte stay unchanged.

**Acceptance Scenarios**:

1. **Given** a modified file with re-indented lines and one real change. **When** I pick "Ignore whitespace changes". **Then** the diff shows only the real change, and it equals Git's patch with the same option.
2. **Given** a file whose changes are only whitespace. **When** I pick "Ignore all whitespace". **Then** the diff states "No changes remain when whitespace is ignored." The file row stays in the list.
3. **Given** a whitespace mode is on and the focus is in the Commit view diff. **When** I press S, U, or R, or select lines. **Then** nothing changes, no modal opens, and the reason shows with the "Default view" button.
4. **Given** the reason shows. **When** I select "Default view". **Then** the diff shows all whitespace, and the hunk and line actions return.
5. **Given** a whitespace mode is on. **When** I select another file, another commit, or a stash entry. **Then** the new diff uses the same mode.
6. **Given** a whitespace mode is on. **When** I restart Arbareto. **Then** the mode is still on, and the toolbar shows it.

---

### User Story 2 - Show more or fewer context lines, or the entire file (Priority: P1)

A developer needs more surrounding code to understand a hunk. They select "More context lines" until the hunk shows enough. For a short file, they select "Show entire file" and read the whole file with the changes marked.

**Why this priority**: Three lines of context often hide the function that a change belongs to.

**Independent Test**: In fixtures with changes near the start, the middle, and the end of files of 10, 19,990, 20,000, and 20,001 lines, set context counts 0, 1, 3, 10, and 20,000. Compare each shown hunk with Git's patch with the same `-U<n>`. Check that "Show entire file" shows every line when the printed diff fits the 001 line bound (10 and 19,990 lines with one changed line), and the 001 limit text otherwise (20,000 lines with one modified line, 20,001 lines).

**Acceptance Scenarios**:

1. **Given** the default view. **When** I select "More context lines" twice. **Then** the toolbar shows "5 context lines", and the hunks equal Git's patch with 5 context lines.
2. **Given** 0 context lines. **When** I look at "Fewer context lines". **Then** it is unavailable and states that 0 is the minimum.
3. **Given** a file of 400 lines with 2 changes. **When** I select "Show entire file". **Then** the diff shows all 400 lines as one hunk with both changes.
4. **Given** a file of 30,000 lines. **When** I select "Show entire file". **Then** the diff shows the 001 limit text, and no partial result shows as complete.
5. **Given** "Show entire file" is on. **When** I select it again. **Then** the diff returns to the context count of the toolbar.
6. **Given** a context count other than 3. **When** I try a hunk or line action. **Then** the FR-020 reason shows, as in User Story 1.

---

### User Story 3 - Read a word diff (Priority: P2)

A developer reviews a change in long prose or a long line. They turn on "Word diff". Each changed line shows the removed words and the added words inline, with marks that do not depend on color.

**Why this priority**: A one-word change in a long line is hard to find in a line diff. It is less frequent than whitespace and context needs.

**Independent Test**: In fixtures with changed words, joined lines, split lines, CRLF files, and Unicode text, turn on word diff in each diff view. Compare the shown segments with Git's porcelain word diff of the same comparison.

**Acceptance Scenarios**:

1. **Given** a line where one word changed. **When** I turn on "Word diff". **Then** the row shows the unchanged words, the removed word with its removed mark, and the added word with its added mark.
2. **Given** forced colors. **When** I view a word diff. **Then** removed and added words stay distinguishable without color.
3. **Given** word diff is on and a whitespace mode is on. **When** I view the diff. **Then** the segments equal Git's word diff with the same whitespace option.
4. **Given** word diff is on. **When** I look at the rows. **Then** the rows show no line numbers, and each hunk header states its line ranges.
5. **Given** a repository whose attributes set a diff driver with its own word pattern. **When** I view a word diff. **Then** the segments follow Git's default word definition, not the repository pattern.

---

### User Story 4 - Compare two commits, or a branch with the current branch (Priority: P1)

A developer wants to see everything that changed between two commits. They open the commit menu on the first commit and select "Mark for comparison". Then they open the commit menu on the second commit and select "Compare with marked commit". The History details pane shows the changed files and the diff between the two commits. From the References tree, they can also select "Compare with current branch" on a branch.

**Why this priority**: Release reviews and branch reviews need the total change between two points. Git Extensions users rely on it daily.

**Independent Test**: In fixtures with renames, binary files, submodules, merges, and more files than the 005 list bound, compare pairs of commits and branches. Compare each list with Git's two-tree comparison with the same fixed rename limit, and each diff with Git's patch of the pair.

**Acceptance Scenarios**:

1. **Given** commit A is marked. **When** I select "Compare with marked commit (A)" on commit B. **Then** the details pane states "Comparing A with B" with both short IDs and subjects, and the list equals Git's two-tree comparison of A and B.
2. **Given** a comparison of A with B. **When** I select "Swap sides". **Then** the comparison shows B with A.
3. **Given** a comparison. **When** I select a file. **Then** its diff shows with the current view options, within the 005 diff time.
4. **Given** a comparison. **When** I select another History row or "Close comparison". **Then** the details pane shows the selected commit again.
5. **Given** the branch `feature` and the current branch `main`. **When** I select "Compare with current branch (main)" on `feature`. **Then** the comparison shows the HEAD commit on the left and the tip of `feature` on the right, with both commit IDs.
6. **Given** the current branch. **When** I open its menu. **Then** "Compare with current branch" is unavailable, with its reason.
7. **Given** the marked commit is the same commit as the target. **When** I compare. **Then** the view states "Both sides are the same commit." and shows no file.

---

### User Story 5 - Compare a commit with the working tree (Priority: P2)

A developer wants to see how the files on disk differ from an older commit. They select "Compare with working tree" in the commit menu. The details pane lists every tracked file that differs, and the diff of the selected file.

**Why this priority**: It answers "what did I change since that commit" in one view. 013 gives it only per file in an external tool.

**Independent Test**: In fixtures with staged and unstaged edits, deleted files, renames, stat-only changes (a rewritten file with the same bytes), untracked files, and submodules, compare the list with Git's own comparison of the commit and the working tree on a copy. Check that the repository index file bytes stay unchanged.

**Acceptance Scenarios**:

1. **Given** staged and unstaged edits since commit C. **When** I select "Compare with working tree" on C. **Then** the list holds every tracked file whose working content differs from C, and it equals Git's own comparison on a copy.
2. **Given** a tracked file that was rewritten with the same bytes. **When** I compare. **Then** the file is not in the list.
3. **Given** untracked files. **When** I compare. **Then** they are not in the list, and the view states "Untracked files are not shown."
4. **Given** the comparison is open. **When** a working file changes. **Then** the view re-reads on the next status change, as the Commit view does.
5. **Given** any comparison read. **When** it ends. **Then** the repository index file bytes are unchanged.

---

### User Story 6 - Diff options and comparisons in a WSL repository (Priority: P3)

A developer works in a repository inside a WSL distro. Every option and comparison of this feature works there, through the distro's Git.

**Why this priority**: Feature 006 gives WSL parity for the other diff views.

**Independent Test**: Run the fixtures of User Stories 1 to 5 inside `Ubuntu-26.04` with the oracles inside the distro.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I use each option and each comparison. **Then** each result equals the distro Git oracle.

---

### Edge Cases

- A binary file, a submodule entry, a symbolic link, or a mode change. The view options do not apply. The 005 and 001 states show unchanged.
- An untracked file in the Commit view. The options apply to its comparison with an empty version (001 FR-009).
- A conflicted file. The conflict view of feature 004 shows. The options do not apply.
- A file with mixed line endings. The options apply to the view. Hunk actions stay unavailable by 001 FR-010.
- The diff is above the 001 bounds with the chosen options. The 001 limit text shows (001 FR-012).
- The marked commit leaves the loaded History page or the History view reloads. The mark stays, because it holds the commit ID. A missing object gives the 005 FR-011 remedy.
- The user opens another repository. The mark and an open comparison end. They belong to the repository view.
- A branch moves after a comparison read. The view keeps the commit IDs of the read. Refresh resolves the branch again.
- The HEAD is detached. "Compare with current branch" reads "Compare with HEAD" and compares with the HEAD commit.
- The HEAD is unborn. "Compare with current branch" is unavailable, with its reason. "Compare with working tree" stays available on each commit row.
- A partial or shallow clone lacks the object of one side. The read ends with the 005 FR-011 remedy. Arbareto downloads nothing.
- The working-tree comparison meets a split index, a sparse index, a registered post-index-change hook, or a `core.fsmonitor` setting. It reads as usual. It writes no index, so no hook runs. A command-valued `core.fsmonitor` and a clean filter wait for the 001 trust approval (FR-003). Changed 2026-12-11: option C2 replaces the index-mode refusals.
- A merge, rebase, cherry-pick, or revert left unmerged entries. The working-tree comparison refuses with `CONFLICTED`, as revert does. Git lists an unmerged path as `M` with the zero ID, not as an unmerged record, so the list cannot show that state (research.md R2 P4; corrected 2026-12-11, research.md R7). Corrected 2026-12-25 (T008, 36963584): a path deleted in `HEAD` and changed on the other side is listed as `A`. The user sees neither, because the `CONFLICTED` refusal comes first.
- A file changes or is deleted between two steps of the working-tree listing. Each step reads the live tree. A deleted candidate stays listed; a reverted file is dropped (contract Δ3). The next status change reads the list again.
- A path filter of 014 is active. It limits the History list only. The comparison list is never filtered.
- The repository has a `filter` attribute. The working-tree comparison waits behind the 001 read gate and takes the trust decision of the Commit view status read.
- The comparison list is above the 005 list bound. The view states the 005 FR-012 text. Changed 2026-12-11 (approved mockup text): the comparison states "This comparison holds more changed files than Arbareto shows. Arbareto shows the first <n>."
- A whitespace mode and "Show entire file" are on together. The diff equals Git's patch with both options.

## Requirements *(mandatory)*

### Scope Boundaries

Include four view options in the toolbar of every diff view: a whitespace mode, the context-line count, "Show entire file", and "Word diff". Include "Default view". Include the block of every hunk and line action in a non-default view, in the renderer and in the service. Include three comparison entry points: "Mark for comparison" and "Compare with marked commit" in the 010 commit menu, "Compare with working tree" in the 010 commit menu, and "Compare with current branch" in the 004 branch menu. Include the comparison view in the History details pane. Include WSL parity.

Exclude range diff: Git prints `range-diff` only as text for people (research.md R2 P7, contract gap G1). Exclude a merge-base comparison, Ctrl+click multi-select in the History list, and comparison of a stash entry with another commit. Exclude syntax highlighting, encoding choice, "treat as text", and visible nonprinting characters (gap scan rows, later). Exclude the ignore-blank-lines option. Exclude hunk, line, and file actions in comparison views. Exclude untracked files in the working-tree comparison. Exclude new keyboard shortcuts. Exclude the Linux qualification (feature 009).

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. Two are exact parses of machine-readable Git output and the Git exit codes that the Git documentation defines. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the Commit view comparison read, the hunk actions, the read gate, the comparison bounds (FR-010 to FR-012), Cancel, and the WSL rules.
- Feature 004 provides line staging (FR-042 to FR-044), the branch menu (FR-014), and the diff key scope.
- Feature 005 provides the History commit view, the changed-file list and its bound (FR-005 to FR-012), the read rules (FR-001 to FR-004), and the submodule preview.
- Feature 008 provides revert of hunks and lines in the Commit view (FR-013).
- Feature 010 provides the commit menu (FR-010 to FR-015).
- Feature 012 provides revert and cherry-pick of hunks and lines from History (FR-030, FR-032, FR-062) and the app-folder override for packaged tests.
- Feature 015 provides stash entries in the History details pane (FR-009).

### Supersedes

This feature changes these texts for builds that include it. Each earlier rule gets a short "Superseded in part by 016 (2026-12-10)" note at its end through tasks.md T002. Find each line by its ID, because other branches still edit those files. The rest of each earlier text stays unchanged.

- **001 FR-011**: A comparison read with a non-default view is a comparison without hunk support (FR-020, FR-021).
- **004 FR-043 and FR-044**: Line selection and line staging are unavailable in a non-default view, with the FR-020 reason.
- **005 FR-005**: The details pane can show a comparison in place of a commit (FR-033).
- **008 FR-013**: Revert of lines and hunks is unavailable in a non-default view.
- **010 FR-011**: The commit menu gains the "Compare" group of FR-030.
- **004 FR-014**: The branch menu gains "Compare with current branch" (FR-031).
- **012 FR-030, FR-032, and FR-062**: Revert and cherry-pick of hunks and lines are unavailable in a non-default view.

### Functional Requirements

#### Common rules

- **FR-001**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read. The Git documentation MUST define that exit code for that command. The application MUST NOT classify any result by Git's message text.
- **FR-002**: Every path and revision MUST pass to Git as a literal value after an end-of-options marker where Git supports one.
- **FR-003**: The reads of this feature MUST NOT run a textconv driver, an external diff, or a hook. A read that loads the index MUST wait behind the 001 read gate, as 005 FR-003 states. The working-tree comparison MUST follow the trust rules of the 001 Commit view status read.
- **FR-004**: Every read MUST offer Cancel. Each diff MUST stay inside the 001 FR-010 bounds. Each list MUST stay inside the 005 FR-012 bound. A limit MUST show its limit text (001 FR-012), never an empty or complete result. Changed 2026-12-11: a comparison list at its bound MUST show CMP_LIMIT (plan.md), not the 001 limit text.
- **FR-005**: The reads of this feature MUST NOT write the repository index, a ref, a working file, or the Git configuration.
- **FR-006**: File content and diff text MUST NOT enter a log.

#### View options

- **FR-010**: The toolbar of every diff view MUST hold the view options. Diff views are the Commit view diff (unstaged, staged, untracked rows), the History commit diff (stash entries included), and the comparison views. Blame, the File tree content, the conflict view, the submodule preview, and the binary state MUST NOT show the options.
- **FR-011**: A "Whitespace" menu button MUST offer four radio items: "Show all whitespace" (default), "Ignore whitespace at line end", "Ignore whitespace changes", and "Ignore all whitespace". Each MUST map to the Git diff option of the same meaning (research.md R2).
- **FR-012**: When a whitespace mode leaves no change in a file that the list shows, the diff MUST state "No changes remain when whitespace is ignored." The fact is: the numstat read without view options counts added or removed lines for the path, and the patch read with the whitespace mode holds no hunk for it (research.md R2 P1). A rename or a mode change keeps its 005 FR-010 statement above the text.
- **FR-013**: "Fewer context lines" and "More context lines" MUST change the context count by 1. The toolbar MUST show "<n> context lines". The default MUST be 3, the minimum 0, and the maximum 20,000. A button at its limit MUST stay focusable and state the limit.
- **FR-014**: "Show entire file" MUST be a toggle. On, it MUST ask Git for 20,000 context lines. Above the 001 displayed-line bound, the 001 limit text MUST show. Off, the toolbar count MUST apply again. Fewer or More while it is on MUST turn it off and step the stored count by 1 (mockup answer 2, approved 2026-12-11).
- **FR-015**: "Word diff" MUST be a toggle. On, each row MUST show unchanged, removed, and added words inline. Removed and added words MUST have marks that do not depend on color, and MUST stay distinct in forced colors. The rows MUST show no line numbers. Each hunk header MUST show its line ranges. The word definition MUST be Git's default: a run of non-whitespace characters. Repository attributes MUST NOT change it.
- **FR-016**: The options MUST combine. One set MUST apply to every diff view of every repository. The set MUST persist across restarts in the profile preferences. "Default view" MUST restore the default view. When the view is already the default, "Default view" MUST be unavailable with the reason "The default view is on." (mockup answer 5, approved 2026-12-11). A stored value outside its range MUST give the default value.
- **FR-017**: Each option control MUST have a label or icon, a tooltip, an accessible name, and its pressed or checked state. The toolbar MUST show each non-default option as text as well. The options MUST have no keyboard shortcut. A change MUST show the new diff at once, with no motion. Proposed amendment (2026-12-24, waits for the user's approval, T042): Word diff shows its state by its pressed icon button and its tooltip (plan.md D4).
- **FR-018**: A change of an option MUST read the selected file again and keep the file selection and the focus. A change during a running read MUST cancel that read. Only the result of the newest read MUST show.

#### Hunk and line actions in a non-default view

- **FR-020**: In a non-default view, every hunk and line action MUST be unavailable, with the reason "Hunk and line actions need the default view." and a "Default view" button. This covers stage and unstage of hunks and lines (001, 004 FR-042 to FR-044), revert of hunks and lines (008 FR-013), and revert and cherry-pick of hunks and lines from History (012 FR-030, FR-032, FR-062). S, U, and R MUST show the reason and open no modal. Approved 2026-12-11: after S or U the reason follows "Stage hunk is unavailable." or "Unstage hunk is unavailable.". Line selection MUST NOT start. File actions MUST stay available.
- **FR-021**: The service MUST refuse a hunk or line action on a comparison that it read with a non-default view. The refusal MUST be `UNSUPPORTED_COMPARISON` with reason `view-options`. It MUST start no Git process and change no index entry and no working byte.

#### Comparisons

- **FR-030**: The 010 commit menu MUST gain a "Compare" group before the "Copy commit ID" group. The group holds "Mark for comparison", "Compare with marked commit (<short ID>)", and "Compare with working tree". On the marked row, "Mark for comparison" MUST read "Clear comparison mark". "Compare with marked commit" MUST be unavailable, with its reason, while no commit is marked. Approved 2026-12-11: the item then reads "Compare with marked commit" without the short ID, with the reason "No commit is marked.", and the group label is "Compare". The items MUST have no key. The group MUST NOT show on stash rows, the Working directory row, or the Commit index row.
- **FR-031**: The 004 branch menu MUST gain "Compare with current branch (<current>)" for local and remote-tracking branches, after "Add worktree for this branch…" and before the destructive items. On a detached HEAD it MUST read "Compare with HEAD". It MUST be unavailable, with its reason, on the current branch and on an unborn HEAD.
- **FR-032**: The mark MUST hold one commit ID per repository view. It MUST NOT be stored. The marked History row MUST show a mark with an accessible name and a tooltip, not color alone.
- **FR-033**: A comparison MUST open in the History details pane, in place of the commit details. The header MUST state the two sides with short IDs and subjects from Git, or "with the working tree" for the right side (plan.md CMP_HEADER_WT; aligned 2026-12-11, mockup answer 4). The header MUST offer "Swap sides" for the two-commit comparison only, not for a branch with HEAD (mockup answer 3, 2026-12-11), and "Close comparison". The changed-file region and the diff region MUST follow 005 FR-005 to FR-012: tree order, statuses, rename similarity, binary and submodule states, and the list bound. Selecting a History row MUST close the comparison. Refresh MUST read the comparison again and resolve each branch again.
- **FR-034**: A comparison of two commits MUST equal Git's two-tree comparison of the left and the right commit with the fixed rename limit of 005 FR-006. The service MUST resolve a branch to its commit from Git at read time. The header MUST show the resolved commit IDs.
- **FR-035**: The working-tree comparison MUST list every tracked path whose working content differs from the commit. A file that differs only in its file-system timestamps MUST NOT be listed. The read MUST NOT write the repository index. The view MUST state "Untracked files are not shown." The view MUST read again on each status change of the repository. The read MUST use the repository index as an ordinary read, with no private index. A row with equal modes and an unknown working-side ID MUST stay listed only when Git's own content comparison finds a difference. "Git's own comparison" means the records of `git diff --raw -z -M -l1000 --no-abbrev --ignore-submodules=dirty <commit> --` on a disposable copy, without the working-side ID. The comparison MUST refuse with `CONFLICTED` while the index has unmerged entries. A split index, a sparse index, a registered post-index-change hook, and a `core.fsmonitor` setting MUST NOT cause a refusal. A path that cannot be a Git argument (001 reason `path`) stays listed without a content check. Changed 2026-12-11 (user decision, option C2; mockup answer 1): the index-write refusals are removed. Added 2026-12-11 (main-session decision): a file that Git cannot compare, such as a FIFO or an unreadable file, MUST stay listed without a content check and MUST NOT fail the listing. With `core.fsmonitor=true`, the read starts the fsmonitor daemon, as the status read does, and does not refuse.
- **FR-036a**: In a comparison, the changed-files region MUST show no 014 File tree tab. H, F, and T MUST do nothing. In the constrained window profile, the comparison MUST show in the 005 "Changes" tab. A comparison from the branch menu MUST open even when no History row is selected.
- **FR-036**: Comparison views MUST offer no hunk, line, or file action. "Copy path" MUST stay available. The 013 diff-tool keys MUST do nothing there. Clarified 2026-12-25: "Open submodule" also stays, because it is navigation (plan.md, decision 2026-12-11).
- **FR-037**: When both sides are the same commit, the view MUST state "Both sides are the same commit." and show no file. Two different sides with no changed file MUST state "The two sides have no changed file." (approved 2026-12-11).
- **FR-038**: A missing object of either side MUST give the 005 FR-011 remedy. Both sides are named commits, so the 005 FR-009 parent text does not apply. The read MUST NOT fetch objects.

#### WSL repositories

- **FR-040**: Every option and comparison MUST work in a WSL repository through the distro's Git, with the same results as on Windows.
  - Scope note 2026-12-20: not verified in 0.1.8. `tests/wsl/diff-options-wsl.test.ts` does not exist (T033, T036). Target 0.1.9 (user decision 2026-12-20). Update 2026-12-24: the file exists (262164e5). It has no WSL run. Update 2026-12-25: the file is green in WSL (13 pass).

#### Responsiveness

- **FR-045**: An option change MUST show the new diff within the 005 FR-007 file-diff time of 150 ms for the 005 fixtures. The budgets of plan.md "Budgets" MUST be fixed by the user before any measurement (constitution VII).

### Key Entities

- **View options**: whitespace mode, context count, entire-file flag, word-diff flag. Renderer preferences; sent with each diff read.
- **Comparison mark**: one commit ID per repository view, in renderer state only.
- **Comparison**: a left side (a commit) and a right side (a commit or the working tree), resolved to commit IDs by the service, with a retained file listing.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For every whitespace mode, every fixture, and every diff view, the shown hunks equal Git's patch with the same option, byte for byte in the line text.
- **SC-002**: For context counts 0, 1, 3, 10, and 20,000, the shown hunks equal Git's patch with the same count. "Show entire file" shows every line of each fixture whose printed diff fits the 001 line bound, and the limit text for each other fixture. No fixture shows a part of a file as complete.
- **SC-003**: For every word-diff fixture, the shown segments equal Git's porcelain word diff of the same comparison with the default word definition.
- **SC-004**: Every hunk and line action attempted in a non-default view, through the UI and through the service, changes 0 index entries and 0 working-file bytes, and the service refusal carries `view-options`.
- **SC-005**: Each comparison list equals Git's two-tree comparison of the same commits. Each working-tree comparison list equals Git's own comparison on a copy, stat-only fixtures included. The repository index file has the same SHA-256 and the same modification time before and after every comparison read. FR-035 defines Git's own comparison (2026-12-11).
- **SC-006**: Every refusal test asserts its code and reason, never a message text.
- **SC-007**: The budgets of plan.md "Budgets" hold on the packaged build on the reference PC, after the user fixed them. The user approved the plan.md values on 2026-12-11. User decision 2026-12-11 (late batch): B5 is ≤ 2.5 s for 2,000 stat-dirty files with the C2-diff method, re-measured on a quiet PC; clean repositories keep the existing B5 budget. Main-session decision 2026-12-11 (T003): the clean B5 fixture is `PERF_L` (fixture "L": 50,000 files, 100,000 commits, 256 refs) of `tests/windows/perf-fixtures.ts`.
  - Scope note 2026-12-20: not verified in 0.1.8. No 016 perf test exists, and B1 to B7 were never measured (T032). Target 0.1.9 (user decision 2026-12-20). Update 2026-12-25: `tests/windows/diff-options-perf.test.ts` exists. The measurement (T032) is open.
- **SC-008**: Every new control passes keyboard access, visible focus, 4.5:1 text contrast, and the forced-colors check. Word-diff marks stay distinct without color.
  - Scope note 2026-12-20: the 4.5:1 contrast, forced-colors, and 150 % and 225 % text checks moved to 0.1.9 (user decision 2026-12-16, commit 8a773c2d). 0.1.8 does not claim them (T031).
- **SC-009**: The User Story 1 to 5 fixtures give the same results in `Ubuntu-26.04` as the distro Git oracle.
  - Scope note 2026-12-20: not verified in 0.1.8 (T033, T036). Target 0.1.9 (user decision 2026-12-20). Update 2026-12-25: `tests/wsl/diff-options-wsl.test.ts` is green in WSL (13 pass).

## Assumptions

- The History list keeps single selection. The mark flow needs no multi-select.
- Git 2.55.0 is the floor. Every option of research.md R2 exists in Git 2.55.
- The renderer preferences store (`src/frontend/state/preferences.ts`) holds the view options, as it holds the pane sizes.
- The existing retained comparison of the Commit view and the retained listing of the History view carry the view options, so the service can refuse actions on them.

## Defaults chosen (approved by the user 2026-12-11)

Each default in Clarifications "Session 2026-12-10" is approved by the user 2026-12-11. Plan.md "Open items" lists the real product choices for the orchestrator.
