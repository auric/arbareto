# Feature Specification: File menu: tools and OS actions

**Feature Branch**: `013-file-menu-tools`

**Feature Directory**: `specs/013-file-menu-tools`

**Created**: 2026-11-25

**Status**: Draft

**Input**: User description (2026-11-25): add the remaining items of the Git Extensions file menu to the History commit file list, and open the diff tool for a file with F3. Inputs: the user's requests and scope answer of 2026-11-25, the plan design with the main-session decisions of 2026-11-25, and three reports of 2026-11-25 (local scratch). The reports are the Git Extensions file-menu research, the Arbareto file-menu facts, and the Windows API facts with the `git difftool` probes.

## Clarifications

### Session 2026-11-25

The user gave these requests and answers on 2026-11-25.

- The user asked: "why you implemented only revert? we could implement the rest of the features from the menu? can't we?" → This feature adds the file-menu items that the user's scope answer puts into 013 (Scope Boundaries).
- The user asked: "please add possibility to open the diff app view for the file with F3 button, do research on Git Extensions first" → F3 opens the configured diff tool for the selected files (User Story 1, FR-005 to FR-021). The Git Extensions research of 2026-11-25 is in research.md R4.
- Q: Which menu items come next? → A: Build "File history + Filter file in grid (H, F)", "Edit working file (F4)" and "Show in File tree (T)" next. Edit (F4) is in 013. It uses the Windows "edit" verb (FR-025). File history, Filter file in grid and Show in File tree go to feature 014. "Find in commit files with git-grep" comes later. Run script and Open in Visual Studio are skipped (Scope Boundaries).

### Session 2026-11-25 (user answers after the analysis)

The user gave these answers on 2026-11-25. The quoted questions and answers are verbatim.

- Q: "Open in a repository you have not trusted yet?" → A: "Ask trust once per repo". In an untrusted repository, the first Open, Open with…, Open this version, or Open this version with… (Edit added by M6) shows the existing "Do you trust this repository?" prompt. After the user trusts the repository, Open works directly and still refuses the types that Windows marks as unsafe. This is a new trust action `open`, which follows the existing trust design (FR-059).
- Q: "Save as… to a target inside the repository?" → A: "Refuse inside the repository". Save as refuses a target inside the working folder (worktree root), the Git directory, or the common directory. Arbareto decides this from the normalized final path of an open handle to the chosen folder, which Windows gives for that handle (FR-032). A link or a junction is never refused as such. The new reason is `in-repository`. Its text points to "Reset file to the version in this commit". Arbareto always refuses a write into `.git` (FR-032, FR-033).
- Q: "Close prompt labels with open diff tools?" → A: "Close tools and exit" / "Stay open". "Stay open" stays the default button (FR-019).
- Mockup: the 013 boards 10 to 15 are published on the same canvas as 012. The user approved them on 2026-12-10 (Session 2026-12-10).

### Session 2026-11-26

- The user fixed the budgets B1 to B8 of plan.md "Budgets" as proposed ("Approve all as proposed"; M8, SC-010, tasks.md T065).

### Session 2026-12-10

- The user reviewed the mockup canvas (canvas version 1796930702-de73, boards 10 to 20) and answered, verbatim: "mockup looks good to me". This approves the drawn boards (tasks.md T003).
- Final by this approval: the menus and keys of boards 10 to 12 and 15 (plan.md D11); the reserved 014 slots of group 2 in the order Show in File tree (T), Filter file in grid (F), File history (H), after Find file…; the four Commit-view items at the end of group 1 (board 11); each plan.md D12 text that carries a board mark.
- Texts that the boards marked "Proposed" are final now: the stash entry reason "Files of a stash entry are read-only." (FR-062), "The index moved. The file did not move: <path> exists already.", and "The index moved. The file did not move: WSL could not move the file (<error>)." (FR-039).
- Also final: the trust line of the action `open` (M6, board 14), the folder dialog title "Choose the folder for the saved files" (board 14), and the `index-only` `code` text "Arbareto got no move result (<code>)." (board 15).
- Still open, because no board draws them: the singular close prompt line, the D12 texts without a board mark, the dark and forced-colors themes, and the undrawn items of a stash entry row menu (plan.md "Open items"). The case-variant parent rename is not refused (D8); the main session accepted this default on 2026-12-11 under the delegated-decision rule.

### Session 2026-12-11

- User decision 2026-12-11: the busy-line texts are approved: "Opening the diff tool…", "Opening the file…", "Copying this version…", "Saving…", and "Saving <n> files…" (FR-063, plan.md D12 "Busy line", tasks.md T105 and T106).
- User decision 2026-12-11: Save as gets Cancel in 0.1.8, as User Story 3 scenario 5 requires. The save shows as a status operation with Cancel. Other Git actions wait during a save. A later work package holds this change (tasks.md T108).
- User decision 2026-12-11: the time of the Save as dialog is a record, not a budget (plan.md "Budgets").
- User decision 2026-12-11: Save as does not use `git cat-file --batch`. With `--filters`, the header gives the raw size, not the size of the filtered bytes, so the stream has no exact frame (research.md R8 "2026-12-11: 0.1.8 plan decisions", F1).
- User decision 2026-12-11 (later round): Rename / move and Stop tracking show the action label as the busy line, as the 013 code does (FR-063, plan.md D12 "Busy line").
- Main-session decision 2026-12-11 (delegated): the Save as busy line shows from the key through the dialog. When the dialog returns, the status operation with Cancel takes over with the same text, and the busy line clears (FR-063, plan.md D7 and D12, tasks.md T108).

### Main-session decisions of 2026-11-25

The main session made these decisions. They are not user answers. "Defaults chosen" lists each one, so the user can see it.

- M1: The keys follow Git Extensions exactly. F3 compares the parent with this commit. Alt+F3 compares the parent with the working file. Shift+Alt+F3 compares this commit with the working file. An earlier message to the user had Alt+F3 and Shift+Alt+F3 the other way round. The reason for the change is parity with Git Extensions (FR-010).
- M2: Diff tools close when Arbareto closes (001 SC-008 holds). The close prompt names the open diff tools, so the user can save edits in a tool first (FR-019).
- M3: The Commit view also gets Edit (F4), Open (Shift+F4) and Open with… (Ctrl+Shift+F4), besides F3 (FR-054).
- M4: 013 has its own feature directory, `specs/013-file-menu-tools`. Its branch starts from the 012 branch. Its work that touches 012 files waits for the 012 work that it names (tasks.md).
- M5: A menu mockup goes to the user for an OK before the frontend work (tasks.md T003).
- M6: Edit (F4) is in the trust action `open` too, because the edit verb can start any program. The trust dialog text for `open` is "Arbareto opens files of this repository with their Windows programs." Done: the user approved this text with mockup board 14 on 2026-12-10 (FR-059).
- M7: A non-zero exit of `git update-index --index-info` in Rename or Stop tracking gives `GIT_FAILED` with the tail of Git's error output (FR-020). Nothing is published. Arbareto never classifies this exit as `path` (FR-038). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): Git's index update ignores a `.git` target or a name that Git protects on NTFS and exits 0 (research R8). The 008 candidate compare then refuses the publication, so the result is `GIT_FAILED` with the cause `verification` and no output tail, and nothing is published. The tail comes only from a non-zero exit.
- M8: The user fixes the budgets B1 to B8 of plan.md before work package WP1 starts (tasks.md T065). Done: the user approved B1 to B8 as proposed on 2026-11-26.

## User Scenarios & Testing *(mandatory)*

Feature 005 shows the changed files and the diff of a History commit. Feature 012 adds revert and reset actions to the History commit file list. Feature 004 lets the user set a diff tool and a merge tool in Settings. No feature opens the diff tool, opens a file in its Windows program, saves a file version to disk, or renames a file. Git Extensions is the reference. Its commit file menu offers these items, and F3 opens the diff tool.

In these stories, "the commit" is the selected History commit. "The parent" is the parent that "Compare with" selects (005 FR-008). "The working file" is the file at the same path in the working tree. "The diff tool" is the tool that the Git configuration names (FR-005).

### User Story 1 - Open a file in the diff tool (Priority: P1)

A developer selects files in the History commit file list and presses F3. Arbareto starts the configured diff tool for each file, with the parent version on the left and this commit's version on the right. Alt+F3 compares the parent version with the working file. Shift+Alt+F3 compares this commit's version with the working file. In the Commit view, F3 compares the staged or unstaged change of the selected files.

**Why this priority**: The user asked for F3 directly. A diff tool shows large changes better than the built-in diff. Git Extensions offers this item and key.

**Independent Test**: In disposable repositories with only repository-local configuration, set a stub diff tool that logs its arguments and the bytes of each side. Press each key on modified, added, deleted, renamed, binary, root-commit, and merge-commit rows, and on Commit-view rows. Compare the logged sides with the expected versions. Check that no tool starts when no tool is set or the tool name is not valid.

**Acceptance Scenarios**:

1. **Given** a diff tool in the configuration and a modified file in the commit. **When** I press F3 on the file row. **Then** the tool opens with the parent version on the left and this commit's version on the right.
2. **Given** the same file. **When** I press Alt+F3. **Then** the tool opens with the parent version on the left and the working file on the right. **When** I press Shift+Alt+F3. **Then** the tool opens with this commit's version on the left and the working file on the right.
3. **Given** a working variant and a working file that equals the compared version. **When** I press the key. **Then** no tool opens, and the status region states "The versions are equal. Git opens no diff tool."
4. **Given** no diff tool in any configuration scope. **When** I press F3. **Then** no diff tool process starts, and the reason states "Set a diff tool in Settings."
5. **Given** a diff tool that only the repository configuration sets, in a repository that I do not trust yet. **When** I press F3. **Then** the trust prompt names the diff tool keys, and nothing runs until I approve.
6. **Given** a renamed file. **When** I press F3. **Then** the tool compares the old path in the parent with the new path in the commit.
7. **Given** a file that the commit added. **When** I press F3. **Then** the tool opens with an empty left side. **And** Alt+F3 is unavailable with its reason.
8. **Given** a file that the commit deleted. **When** I press F3. **Then** the tool opens with an empty right side. **And** Shift+Alt+F3 is unavailable with its reason.
9. **Given** a submodule, a symbolic link, or a type change row, in the History file list or in a Commit-view list. **When** I open the menu. **Then** "Open with difftool" and each of its variants are unavailable with their reason.
10. **Given** three marked files. **When** I press F3. **Then** one tool opens for each file. **And** the status region shows "3 diff tools open" with Close.
11. **Given** open diff tools. **When** I select Close in the status region, or I close Arbareto and confirm. **Then** every tool process ends. **And** the close prompt names the open diff tools before Arbareto closes.
12. **Given** the Commit view with a file in the unstaged list. **When** I press F3 on it. **Then** the tool compares the index version with the working file. **Given** a file in the staged list. **When** I press F3. **Then** the tool compares the HEAD version with the index version.
13. **Given** the Filter files field, the History filter, or another editable field has focus. **When** I press F3. **Then** F3 keeps its feature 002 meaning, and no diff tool starts.
14. **Given** a diff tool that writes to the working file. **When** I save in the tool. **Then** the working file changes, and the Commit view shows the change after its refresh.
15. **Given** the History diff body of a file has focus. **When** I press F3. **Then** the tool opens "Parent → this commit" for the file that the diff shows. **When** I press Alt+F3 there. **Then** nothing happens.

---

### User Story 2 - Open and edit files (Priority: P2)

A developer opens the working file of a selected row in its Windows program (Shift+F4), picks a program with Open with… (Ctrl+Shift+F4), or edits it (F4). The developer can also open the file as it was in this commit (Ctrl+F3), or pick a program for that version (Ctrl+Shift+F3). The commit version opens from a private copy.

**Why this priority**: The user chose Edit (F4) for 013. Opening a file without leaving Arbareto saves steps. Git Extensions offers these items.

**Independent Test**: On the packaged build, give test file types a test association that starts a logging stub. Run each item on a working file and on a commit version. Check the stub's argument and the bytes of the opened file. Check that a type that Windows marks as unsafe starts nothing through Open.

**Acceptance Scenarios**:

1. **Given** a row whose working file exists. **When** I press Shift+F4. **Then** Windows opens the working file in the default program of its type.
2. **Given** the same row. **When** I press Ctrl+Shift+F4. **Then** the Windows "Open with" dialog opens for the working file.
3. **Given** a file type with a Windows edit action. **When** I press F4. **Then** Windows starts the edit action of that type for the working file.
4. **Given** a file type without a Windows edit action. **When** I press F4. **Then** nothing starts, and the reason states that the type has no edit program and names "Open with…".
5. **Given** a file type that Windows marks as unsafe, for example a batch file. **When** I select Open working file or Open working file with…. **Then** nothing starts, and the reason states "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer." **When** I press Ctrl+F3 or Ctrl+Shift+F3 on the same file. **Then** nothing starts, and the reason states "Windows marks this file type as unsafe to open. Use Save as… to get a copy."
6. **Given** a row whose working file is absent, a folder, or a symbolic link. **When** I open the menu. **Then** the working-file items are unavailable with their reasons.
7. **Given** a modified file in the commit. **When** I press Ctrl+F3. **Then** Windows opens a private copy of this commit's version, with the file's own name, in the default program.
8. **Given** a file with a filter driver from the repository configuration in an untrusted repository. **When** I press Ctrl+F3. **Then** the trust prompt asks first, because Git runs the filter to make the copy.
9. **Given** a file that the commit deleted, a submodule, or a symbolic link. **When** I open the menu. **Then** "Open this version" is unavailable with its reason.
10. **Given** a commit version above the size limit. **When** I press Ctrl+F3. **Then** nothing opens, the reason states the limit, and no partial copy stays.
11. **Given** the Commit view. **When** I press F4, Shift+F4, or Ctrl+Shift+F4 on a row. **Then** the action runs on the working file of that row.
12. **Given** a repository that I do not trust yet. **When** I select Open working file, Open working file with…, Edit working file, Open this version, or Open this version with… for the first time. **Then** the "Do you trust this repository?" prompt opens, and nothing starts until I approve. **Given** that I approved. **When** I select the item again. **Then** it acts without the prompt, and it still refuses the types that Windows marks as unsafe.

---

### User Story 3 - Save versions as files (Priority: P2)

A developer selects files in the commit file list and presses Ctrl+S. For one file, a Windows save dialog asks for the target. For several files, a folder dialog asks for the target folder. Arbareto writes this commit's version of each file.

**Why this priority**: A developer often needs an old version of a file next to the current one. Git Extensions offers this item.

**Independent Test**: Save one file and several files from fixtures with CRLF settings, a smudge filter, nested folders, and Unicode names. Compare the bytes with Git's own working-form output. Cancel the dialog and fail the write on purpose, and check that no target changes.

**Acceptance Scenarios**:

1. **Given** one selected file. **When** I press Ctrl+S, pick a target, and confirm. **Then** the target holds this commit's version in its working form.
2. **Given** a target that exists. **When** I pick it. **Then** the Windows dialog asks before it replaces the target. **And** the target changes only after the complete write.
3. **Given** several selected files in different folders. **When** I press Ctrl+S and pick a folder. **Then** each file gets the same folder layout below the deepest folder that all paths share.
4. **Given** several files, and one target that exists. **When** I pick the folder. **Then** Arbareto writes nothing and lists the targets that exist.
5. **Given** a save of several files in progress. **When** I select Cancel. **Then** every file and every empty folder that this save created goes away.
6. **Given** a selection with a submodule, a symbolic link, a deleted file, or a folder row. **When** I open the menu. **Then** Save as is unavailable with its reason.
7. **Given** a selection above the file count or size limits. **When** I press Ctrl+S. **Then** nothing is written, and the reason states the limit.
8. **Given** one file or several files. **When** I pick a target file or folder inside the working folder, the Git directory, or the common directory. **Then** nothing is written, and the reason states "Save as does not write into this repository. Use Reset file to the version in this commit."

---

### User Story 4 - Rename or move a file (Priority: P3)

A developer selects one tracked file and presses F2. A dialog asks for the new path. Arbareto moves the file in the index and in the working tree. The staged and unstaged changes of the file move with it.

**Why this priority**: Git Extensions offers Rename / move. A rename through Git keeps the history link of the file.

**Independent Test**: Rename tracked files with staged and unstaged changes, to a new folder, and to an invalid target. Compare the index entry and the working-file SHA-256 before and after. Check that no refusal changes the index digest or any working byte, and that an existing target never gets replaced.

**Acceptance Scenarios**:

1. **Given** one tracked file. **When** I press F2. **Then** a dialog opens with the field "New path", filled with the current path.
2. **Given** a new path in an existing folder. **When** I press Enter. **Then** the index entry moves to the new path with the same mode and object, and the working file moves with the same bytes.
3. **Given** a file with staged and unstaged changes. **When** I rename it. **Then** both kinds of changes stay with the file, as the dialog states.
4. **Given** a target path that exists, or a target that Git tracks. **When** I confirm. **Then** nothing changes, and the reason names the target.
5. **Given** a target that differs from the source only in letter case, on Windows. **When** I confirm. **Then** nothing changes, and the reason states that Arbareto does not rename by letter case only.
6. **Given** a target with a component that is not a valid file name, for example a name that Windows reserves. **When** I confirm. **Then** nothing changes, and the reason `target-name` names the target. **Given** a target with a `.git` component or a name that Git protects on NTFS. **When** I confirm. **Then** nothing changes, nothing is published, and the result is `GIT_FAILED` (FR-038). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): Git's index update ignores such a path with exit 0, so the result has no output text (M7).
7. **Given** an untracked file, a symbolic link, a submodule, or a file with an index flag. **When** I open the menu. **Then** Rename / move is unavailable with its reason.
8. **Given** the index part succeeded and the file move fails. **When** the run ends. **Then** the result states "The index moved. The file did not move: <reason>."

---

### User Story 5 - Stop tracking a file (Priority: P3)

A developer selects one tracked file and selects Stop tracking. Git removes the file from the index. The file stays on disk.

**Why this priority**: Git Extensions offers this item. Users need it after they add a file to `.gitignore`.

**Independent Test**: Stop tracking files whose index entry equals HEAD, and files with staged changes. Check that the working file keeps its SHA-256 and that the index loses only that entry.

**Acceptance Scenarios**:

1. **Given** a tracked file whose index entry equals HEAD. **When** I select Stop tracking. **Then** the index loses the entry, the file stays on disk, and the result states "Git no longer tracks <path>. The file stays on disk. Commit to remove it from the repository."
2. **Given** a file with staged changes. **When** I select Stop tracking. **Then** nothing changes, and the reason states "Unstage the file first."
3. **Given** a submodule, a file with an index flag, an unborn branch, or unmerged entries. **When** I open the menu. **Then** Stop tracking is unavailable with its reason.

---

### User Story 6 - Copy paths, show, blame, find, and sort (Priority: P3)

A developer copies the paths of selected rows in three forms, shows a History row in Explorer, opens blame with B, finds a file in the list, and sorts and groups the list.

**Why this priority**: These items exist in parts of Arbareto already. Git Extensions groups them in the same menu.

**Independent Test**: In DOM tests and on the packaged build, run each item on single and marked rows. Check the clipboard text, the selected Explorer item, the blame view, the focused field, and the row order.

**Acceptance Scenarios**:

1. **Given** two marked rows. **When** I select Copy path(s) ▸ Copy relative path(s). **Then** the clipboard holds the two repository-relative paths with forward slashes, one per line.
2. **Given** the same rows. **When** I select Copy full path(s). **Then** the clipboard holds the two full Windows paths.
3. **Given** a WSL repository. **When** I open Copy path(s). **Then** "Copy WSL path(s)" shows and gives the Linux paths.
4. **Given** a History row whose working file exists. **When** I select Show in Explorer. **Then** Explorer opens the folder and selects the file. **Given** a row whose working file is absent but whose folder exists. **Then** Explorer opens the folder.
5. **Given** a file row. **When** I press B. **Then** the blame view opens for the file at this commit.
6. **Given** the file list. **When** I select Find file…. **Then** the Filter files field gets focus.
7. **Given** the file list. **When** I select Sort and group by ▸ Extension, tree. **Then** the rows group by file extension. **And** the choice stays after a restart.

---

### User Story 7 - WSL repositories (Priority: P3)

A developer uses the same items in a repository inside a WSL distro.

**Why this priority**: Arbareto supports WSL repositories (006). Each new item needs the same safety there.

**Independent Test**: In `Ubuntu-26.04`, run the diff tool with a stub, rename a file, save versions, and copy WSL paths. Compare the results with Git's own commands inside the distro.

**Acceptance Scenarios**:

1. **Given** a WSL repository with a diff tool in the distro configuration. **When** I press F3. **Then** the distro's Git starts the tool for the file.
2. **Given** a WSL file. **When** I rename it. **Then** the file moves, an existing target stays, and the mode bits and the owner stay unchanged. **Given** that the old name cannot be removed after the new name exists. **When** the run ends. **Then** the result states that the file has both names (FR-057).
3. **Given** a WSL file whose Linux name has no exact Windows form or is no valid Windows file name, such as `aux`. **When** I open the menu. **Then** the Windows open items are unavailable with `WORKBENCH_UNAVAILABLE` and the reason `path`.
4. **Given** a WSL repository. **When** I save a commit version. **Then** the bytes equal the distro Git's working form.

---

### Edge Cases

- No diff tool is set, or the name holds a slash, a backslash, "." or "..". No diff tool process starts (FR-006, FR-007).
- The tool name is set, but Git knows no tool of that name and no command is set. No diff tool process starts, and the reason names the tool (FR-008).
- Git exits with an error code. The status region shows the last lines of Git's error output as plain text. Arbareto does not classify them (FR-020).
- The diff tool exits with an error. Git reports success in this case. Arbareto states only that the tool ended.
- More files are marked than the diff tool limit. The item is unavailable with the limit stated (FR-017).
- The user holds F3. The key repeat starts at most one action. The region handlers ignore repeated key events (FR-052).
- The user presses F3 during an IME composition. Nothing happens. The user presses F3 in an editable field. F3 keeps its 002 meaning there, and no diff tool starts (FR-021, FR-052).
- A diff tool is still open after 4 hours. Arbareto ends it at the 001 process time limit. The status region states "Arbareto ended the diff tool after 4 hours. Changes that you did not save in the tool are lost." (FR-018).
- The commit is a root commit. The parent side is empty for F3 and Alt+F3.
- The clone is shallow and lacks the parent. F3 and Alt+F3 are unavailable with the reason `shallow`.
- A merge commit. The parent is the parent that "Compare with" selects, and the menu names it "Parent <i> → this commit".
- The file has a filter driver from the repository. Git runs the filter for the diff tool sides and for the copy of "Open this version". The trust prompt asks first.
- The working file changes while the diff tool runs. Git does not stop the tool. The Commit view refreshes.
- Arbareto closes while diff tools run. The close prompt names them. The tools end after the user confirms.
- A commit version's name is a Windows reserved name, such as `CON.txt`. "Open this version" refuses with the reason `name`.
- The temporary copies of an ended session stay on disk. The next start removes them.
- The Windows "Open with" dialog or a Windows security prompt is canceled. Nothing opens, and Arbareto reports no error.
- Save as targets a file or a folder inside the working folder, the Git directory, or the common directory. Arbareto refuses with the reason `in-repository` and writes nothing (FR-032, FR-033).
- The repository is not trusted yet, or its trust state is `changed`, and the user selects an open item. The trust prompt asks first (FR-059).
- Arbareto closes while a mutation runs and diff tools are open. The mutation prompt keeps its buttons and adds the diff tool line (FR-019).
- A rename target folder does not exist. Arbareto refuses with the reason `target-folder`. It does not create folders.
- A rename target has a component that fails the component rule. Arbareto refuses with the reason `target-name`. A target that Git refuses, such as `.git/x`, gives `GIT_FAILED` (FR-038). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): Git's index update ignores the path with exit 0, and the candidate compare refuses the publication, so the result has no output text.
- A WSL rename made the new name, but the old name stays. The result states that the file has both names (FR-057).
- A rename target exists only in another letter case on Windows, or opens to the same file. Arbareto refuses with the reason `case-only`.
- The index lock exists, or an unfinished operation runs. Rename and Stop tracking are unavailable with the 001 reason.
- A WSL distro has no Linux GUI support. The distro diff tool cannot open a window. Git's error output shows as text.
- The paths are not valid UTF-8. Copy path(s) and the Windows open items are unavailable with the reason `path`.
- A commit or index name holds `\`, a drive prefix, or a `.` or `..` component, such as `sub\b` or `C:\x`. On Windows outside WSL, the diff tool, "Open this version", and Save as refuse before any Git process. "Open this version" refuses a bad file name with `name` first, and Save as of several files refuses a bad layout name with `name` first. Every other case refuses with `path` (FR-060, 005 contract Δ3 "Windows path names").

## Requirements *(mandatory)*

### Scope Boundaries

Include these items in the History commit file list: Open with difftool with three variants (F3, Alt+F3, Shift+Alt+F3), Edit working file (F4), Open working file (Shift+F4), Open working file with… (Ctrl+Shift+F4), Open this version (Ctrl+F3), Open this version with… (Ctrl+Shift+F3), Save as… (Ctrl+S), Rename / move… (F2), Stop tracking, Copy path(s), Show in Explorer, Blame (B), Find file…, and Sort and group by. Include F3 in the History diff. Include Open with difftool (F3), Edit (F4), Open (Shift+F4), and Open with… (Ctrl+Shift+F4) in the Commit view lists. Include WSL parity.

Exclude File history (H), Filter file in grid (F), and Show in File tree (T): feature 014 adds them. Their keys stay reserved and do nothing in 013. Exclude Find in commit files with git-grep (Ctrl+Shift+F), which comes later. Exclude Run script and Open in Visual Studio. Exclude Cherry pick changes and Reset file to, which 012 covers. Exclude Git Extensions' "Diff the selected files", "Remember for diff", the per-tool dropdowns, and a folder diff. Exclude an internal editor: Edit uses the Windows edit action. Exclude a rename of a folder, a symbolic link, or a submodule. Exclude Rename, Stop tracking, and Copy path(s) in the Commit view. Exclude the Linux qualification (feature 009). Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved. Superseded in part by 026 (Find in files, Ctrl+Shift+F), 2026-12-14: Ctrl+Shift+F opens Find in files.

The no-heuristics rule applies to every requirement. Every decision comes from an exact parse of machine-readable Git output, a Git exit code that the Git documentation defines for that command, an OS fact, or a contract-defined value. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the operation registry with Cancel, the process jobs that end at close (SC-008), the trust and environment rules (contract §7), the mutation block (FR-015, FR-016), and the WSL rules.
- Feature 002 provides F3 and Shift+F3 for the next and the previous match (FR-040).
- Feature 004 provides the diff tool and merge tool settings with presets (FR-060 to FR-062), the trust prompt (FR-069 to FR-075), the merge tool launch (FR-097), multi-select (FR-034), and the region key rule (FR-087).
- Feature 005 provides the History commit view, its file list, "Compare with" (FR-008), the root and shallow rules (FR-009), the Filter files field (FR-013), the tree order (FR-015, FR-016), Show in Explorer (FR-018), and blame (FR-053).
- Feature 008 provides the index publication with its checks and the index-change hook refusal.
- Feature 012 provides the History file-list key scope, multi-select, the row menu, and the destructive group.

### Supersedes

This feature changes these texts for builds that include it. Each earlier line gets a short "Superseded in part by 013" note at its end (plan.md D15, tasks.md T002). The rest of each earlier text stays unchanged.

- **005 spec.md:338**: The exclusions "Open with", "internal edit", "difftool", "Rename or Move", and "Stop tracking" go. Edit uses the Windows edit action, not an internal editor. "File history" and "the Files tab of History" stay excluded until feature 014.
- **005 FR-003** (spec.md:377): "Open this version" and "Save as" run the repository's smudge filters to make the working form. They ask for trust first (FR-022, FR-031). The 005 reads keep FR-003.
- **005 FR-013** (spec.md:390): The row menu gets "Find file…", which focuses the Filter files field.
- **005 FR-015 and FR-016** (spec.md:395, :396): The History file list gets the orders "Extension" and "Status", each as tree or flat. "Path" keeps the 005 order. The Commit view keeps the 005 order.
- **005 FR-018** (spec.md:401): Show in Explorer also works for History rows (FR-043).
- **005 FR-053** (spec.md:448): Blame also opens with B and from the row menu of the History file list (FR-044).
- **002 FR-040** (spec.md:202) and **002 plan.md:232**: F3 and Shift+F3 keep their match meaning, except while the History file list, the History diff, the comparison body, or a Commit-view file list has focus. There, F3 opens the diff tool, and Shift+F3 does nothing (FR-021).
- **004 FR-069, FR-070, and FR-097** (spec.md:537, :538, :469): The trust prompt also covers the diff tool keys and the filters that the diff tool and the version copies run, with the text "Git runs them when you open a diff tool." It also covers the open items through the trust action `open` (FR-059).
- **004 FR-062** (spec.md:527): The diff tool presets also serve "Open with difftool".
- **004 FR-087** (spec.md:580): B acts only while the History file list has focus. FR-087 stays unchanged and covers B.
- **001 contracts/operations.md** §5 (finite bounds), §6 (private native process requests), and §7 (the value display allowlist at :1045 and the repository-controlled resolution at :1097) gain the 013 limits, requests, and keys. §11 (the bootstrap probe) gains the `found realpath` line. An absent `realpath` refuses only the WSL Save as check (contract Δ6).
- **012 plan.md D10 and tasks.md T032**, after the 012 scope update: The 012 "Copy path" group in the History row menu gives way to the 013 group with Show in Explorer, Copy path(s), Blame, and Find file….

### Functional Requirements

#### Common rules

- **FR-001**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read. Arbareto MUST NOT classify a result by Git's message text.
- **FR-002**: The renderer MUST send only identifiers of rows and listings. Arbareto MUST resolve every path and every object from its own retained reads. The renderer MUST NOT send a file path, a tool name, or a command.
- **FR-003**: An action that can run a repository program MUST follow the 004 trust rules (FR-069 to FR-075). This covers the diff tool, its filters, and the version copies (FR-016, FR-022, FR-031). The open items follow FR-059.
- **FR-004**: Logs and diagnostics MUST NOT hold file content. They MAY hold the action, the commit ID, the paths, the tool name, the outcomes, and the codes.

#### Open with difftool

- **FR-005**: Arbareto MUST read the diff tool name from these keys, in this order: `diff.guitool`, `merge.guitool`, `diff.tool`, `merge.tool`. In each key, the last entry MUST win. An empty value MUST skip to the next key. An entry that Arbareto cannot read exactly MUST refuse with `unreadable`.
- **FR-006**: With no tool name, the action MUST refuse with `no-difftool` and the text "Set a diff tool in Settings." No diff tool process MUST start.
- **FR-007**: A tool name with a slash or a backslash, the names "." and "..", and a name that is not a valid single path component MUST refuse with `difftool-name`.
- **FR-008**: A tool name MUST count as usable only when its configured command is not empty, or when the selected Git installation ships a tool of that name. Otherwise the action MUST refuse with `unknown-difftool` and name the tool. Arbareto MUST always name the tool to Git, so Git never chooses a tool on its own.
- **FR-009**: The History file list MUST offer "Open with difftool" with three variants. A click on the item itself MUST run the first variant.
- **FR-010**: The variants and keys MUST be: F3 "Parent → this commit" (for a merge commit: "Parent <i> → this commit"); Alt+F3 "Parent → working file"; Shift+Alt+F3 "This commit → working file". The parent MUST be the parent that "Compare with" shows. A root commit MUST use the empty tree.
- **FR-011**: A renamed file MUST pair the old path and the new path in each variant that compares the parent. An added side or a deleted side MUST reach the tool as Git's empty side, and the variant MUST stay available.
- **FR-012**: All three variants MUST be unavailable for a submodule, a symbolic link, and a type change. "Parent → this commit" and "Parent → working file" MUST be unavailable for a shallow listing that lacks the parent (`shallow`). "This commit → working file" MUST be unavailable for a file that the commit deleted. "Parent → working file" MUST be unavailable for a file that the commit added.
- **FR-013**: Before a working variant starts, Arbareto MUST ask Git whether the two sides differ. Git's documented exit code 0 MUST refuse with `no-difference` and the text "The versions are equal. Git opens no diff tool." Exit code 1 MUST start the tool. Any other exit code MUST give `GIT_FAILED`.
- **FR-014**: In the Commit view, F3 on an unstaged row MUST compare the index with the working file. F3 on a staged row MUST compare HEAD with the index, with rename pairing. Untracked rows, conflicted rows, submodule rows, symbolic-link rows, and type-change rows MUST refuse.
- **FR-015**: The working-file side MUST be the real working file. A save in the tool MUST change the working file. The Commit view MUST show such a change after its refresh. For a renamed row, Git passes MERGED as the old path. In probe P4 ("Parent → working file"), that path is absent in the working tree. Every variant keeps the rename pairing, and Arbareto writes nothing at the old path. A tool command that writes `$MERGED` for a renamed row writes the old path, because Git's difftool works that way (plan D3). For an unstaged row, and for a staged row whose index equals the working file, Git gives the real working file as REMOTE (research R3 B6). A save in the tool there changes the working file, not the index. History "Parent → this commit" rows always get temporary files, also when a blob equals the working file.
- **FR-016**: A diff tool from repository configuration, and a filter, a `diff.<driver>.command`, or a `core.fsmonitor` command that Git runs for the sides, MUST ask for trust first. Probe P1 showed that Git runs a `diff.<driver>.command` in place of the named tool (research.md R8). A tool from the global or system configuration MUST NOT ask.
- **FR-017**: One action MUST start one diff tool per selected file, up to the plan's file limit. Above the limit, the action MUST be unavailable with the limit stated.
- **FR-018**: While diff tools run, the status region MUST show "<n> diff tools open" with a Close control. Close MUST end every tool of the action. A tool that reaches the 001 process time limit of 4 hours MUST end, and the status region MUST state "Arbareto ended the diff tool after 4 hours. Changes that you did not save in the tool are lost."
- **FR-019**: When Arbareto closes, every diff tool process MUST end (001 SC-008). The close prompt MUST name the open diff tools before Arbareto closes. When only diff tools are open, its buttons MUST be "Close tools and exit" and "Stay open". "Stay open" MUST be the default button. When a mutation also runs, the existing mutation prompt MUST keep its own buttons, "Interrupt and close" and "Stay open", and MUST add one line: "<n> diff tools are open. Save your changes in them first."
- **FR-020**: When Git exits with an error, the status region MUST show the last lines of Git's error output as plain text. Arbareto MUST NOT classify that text.
- **FR-021**: F3 MUST open the diff tool only while the History file list, the History diff body, the comparison body, or a Commit-view file list has focus. In the History diff body and the comparison body, F3 MUST run the variant of the file that the body shows: "Parent → this commit" for a History diff, and the staged or unstaged Commit-view variant for a Commit-view comparison. Alt+F3 and Shift+Alt+F3 MUST act only in the History file list. In these four places, Shift+F3 MUST do nothing. In the Filter files field, the History filter, every other editable field, and every other place, F3 and Shift+F3 MUST keep their 002 meaning, and F3 MUST NOT start a diff tool. FR-052 gives the IME and key-repeat rules. Note 2026-12-14: "comparison body" means the Commit-view comparison of staged and unstaged variants. In a 016 comparison view, the 013 keys do nothing (016 FR-036, FR-036a). The 014 File tree has no F3 key of its own; F3 there is the global match step (014 FR-032).

#### Open, Open with…, and Edit

- **FR-022**: "Open this version" (Ctrl+F3) and "Open this version with…" (Ctrl+Shift+F3) MUST write this commit's version of the file in its working form into a private folder of the current Arbareto session. The copy MUST have the file's own name. Then Windows MUST open it. The working form needs the repository's smudge filters, so FR-016 trust applies.
- **FR-023**: "Open working file" (Shift+F4) MUST open the working file in the default Windows program of its type. "Open working file with…" (Ctrl+Shift+F4) MUST show the Windows "Open with" dialog for the working file.
- **FR-024**: "Open working file", "Open working file with…", "Open this version", and "Open this version with…" MUST refuse with `dangerous` when Windows marks the file type as unsafe. Nothing MUST start. For the two working-file items, the text MUST be "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer." For the two version items, the text MUST be "Windows marks this file type as unsafe to open. Use Save as… to get a copy."
- **FR-025**: "Edit working file" (F4) MUST start the Windows edit action of the file type. When the type has no edit action, it MUST refuse with `no-edit-verb`, and the reason MUST name "Open with…". Arbareto MUST NOT fall back to another action. Edit stays available for types that Windows marks as unsafe. Probe P5 showed that their edit actions start an editor on the reference PC (research.md R8).
- **FR-026**: Each open item MUST refuse an absent path and a folder. It MUST refuse a name-surrogate reparse point (a symbolic link, a junction, or another reparse point whose tag has the name-surrogate bit) at any component of the path below its root (the working folder, or the private folder of the version copies), the final component included. Other reparse tags, such as a OneDrive placeholder or a WOF-compressed file, MUST NOT be refused for their tag at the final component. A reparse point of another tag at a folder component MUST refuse with `path`, as reveal does. At the final component it gets the fact of its type. A link or junction in the final component MUST refuse with `link`; one in a folder component MUST refuse with `path`. A WSL path whose Linux name has no exact Windows form, or with a component that is no valid Windows file name (an empty, `.`, or `..` component, `aux`, or a name that ends in a dot), MUST refuse with `WORKBENCH_UNAVAILABLE` and reason `path` before any shell call. Windows reaches these files through UNC paths (accepted by the user 2026-12-01). On the native Windows route, a listing path with a component that is no valid Windows file name MUST refuse with `UNKNOWN_TARGET` and reason `path`. FR-028 adds the rules for the version items.
- **FR-027**: Arbareto MUST keep the Windows security zone checks on. It MUST NOT start the file with the repository folder as the working folder.
- **FR-028**: "Open this version" MUST refuse a deleted file, a submodule, and a symbolic link. A name that is not valid strict UTF-8 or not a valid Windows file name MUST refuse with `name`. A version above the plan's size limit MUST refuse with the limit, and no partial copy MUST stay.
- **FR-029**: Arbareto MUST remove the private folders of ended sessions at the next start. It MUST NOT remove the folder of a running session.
- **FR-030**: A canceled Windows dialog or a canceled Windows security prompt MUST end the action with no error.

#### Save as…

- **FR-031**: "Save as…" (Ctrl+S) MUST write this commit's version of each selected file in its working form. FR-016 trust applies. Arbareto MUST show the Windows dialog itself. The renderer MUST NOT send a target path.
- **FR-032**: Save as MUST refuse with `in-repository` a target inside the working folder (worktree root), the Git directory, or the common directory. The text MUST be "Save as does not write into this repository. Use Reset file to the version in this commit." Arbareto MUST decide this from the normalized final paths that Windows gives for open handles, not from the path text of the dialog. Arbareto MUST open the chosen folder and follow links and junctions as the write does, and MUST keep that handle open until the write ends. On the native Windows route, for the chosen folder, Arbareto MUST read the final path in the volume GUID form, and in the DOS form when the GUID form fails. On that route, for the worktree root, the Git directory, and the common directory, Arbareto MUST read both forms where each read succeeds (plan.md D7). It MUST compare two folders only in the same form. A repository folder that has no form in common with the chosen folder MUST count as no match. It MUST refuse with `in-repository` when the final path of the worktree root, the Git directory, or the common directory equals the final path of the chosen folder or is a component prefix of it. Arbareto MUST NOT refuse a link or a junction as such. Save as MUST refuse with `unreadable` and the text "Arbareto cannot check this folder. Pick another folder." when Arbareto cannot open a folder, for example a path through a distro symbolic link on the WSL share; when it cannot read either form of a folder's final path; or, for a folder in the repository's distro, when it cannot resolve or identify that folder (plan.md D13). Nothing MUST be written. Arbareto MUST write the files relative to the folder handle that it checked. For a WSL repository, Arbareto MUST select the rule from the DOS final path of the opened chosen-folder handle, never from the dialog text. It MUST read the DOS form of each folder that it checks, and MUST refuse with `unreadable` when that read fails. For a folder inside the repository's distro, Arbareto MUST resolve the path in the distro with `realpath -e` and MUST compare the identity of that canonical path and of each parent with the repository roots (plan.md D13). For one file, Arbareto MUST show the Windows save dialog with the file name preset and an overwrite prompt. It MUST write the complete version beside the target first and then replace the target. A Cancel or a failure MUST leave the target unchanged and remove the partial file. Known limit: Arbareto does not detect an unrelated repository inside the chosen folder, such as a sibling `x.git`. No authoritative check exists without Git message text. Git exit code 128 means both "not a repository" and "dubious ownership" (research.md R8). The user accepted this residual risk of Save as of several files as a known limit on 2026-12-01.
- **FR-033**: For several files, Arbareto MUST show the Windows folder dialog. FR-032 `in-repository` applies to the folder. Each file MUST keep its folder layout below the deepest folder that all paths share. Every component of each target MUST pass the component rule, else the action MUST refuse with `name` before any write. When any target exists, the action MUST refuse with `exists` and list the targets before any write. Before any write, each existing folder on the way to a target MUST pass the FR-032 check. A folder that is absent passes, because the write creates it. Any other failed open MUST refuse with `unreadable`. The writes MUST use the no-reparse walk. Each existing folder that a write opens MUST pass the FR-032 check again, else that write MUST refuse with `in-repository` or `unreadable`. Cancel, a refusal during the write, or a failure to create a file or a folder, MUST remove every file and every empty folder that this action created.
- **FR-034**: Save as MUST refuse submodule rows, symbolic links, deleted files, and folder rows, as FR-028 does for "Open this version". It MUST keep within the plan's limits for the file count, the size of one file, and the total size. The view makes Save as unavailable on a folder row; the service gets only file rows of a History listing (research R8).

#### Rename / move

- **FR-035**: "Rename / move…" (F2) MUST be offered for one selected file of the History file list. It MUST move the file of the current working tree and its index entry.
- **FR-036**: The dialog MUST have the field "New path", filled with the current path. Enter MUST run the rename, and Escape MUST cancel. The dialog MUST state that staged and unstaged changes move with the file. The checks in the dialog only help: the service decides.
- **FR-037**: The rename MUST refuse when the path has no single tracked entry, when the entry is a symbolic link or a submodule, when the entry has an index flag, when unmerged entries or an unfinished operation exist (FR-048), or when the working file is absent or not a regular file.
- **FR-038**: The rename MUST refuse a target that is not valid strict UTF-8, that equals the source (`same-path`), that Git tracks at the target or below it, that exists on disk, or whose parent chain holds anything but folders. A target with a component that fails the component rule MUST refuse with `target-name`. This rule also applies in WSL repositories, because Windows reaches their files through UNC paths. On Windows, a target that opens to the source file MUST refuse with `case-only`. When Git's index update exits with a code other than 0, the rename MUST give `GIT_FAILED` with the tail of Git's error output (FR-020). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): for a `.git` component or a name that Git protects on NTFS, Git's index update ignores the path and exits 0 (research R8). The 008 candidate compare then refuses the publication, and the rename MUST give `GIT_FAILED` with the cause `verification` and no output tail. Nothing MUST be published, and Arbareto MUST NOT classify that exit.
- **FR-039**: The rename MUST update the index first and move the working file second. The move MUST NOT replace an existing file. When the move fails after the index part, the result MUST state "The index moved. The file did not move: <reason>". `<reason>` MUST be one sentence with its own period, from the one field of the `index-only` result (plan.md D12). Examples: "The index moved. The file did not move: src/main.ts exists already." and "The index moved. The file did not move: WSL could not move the file (access-denied)." A fresh read MUST decide the outcome.
- **FR-040**: The working file MUST keep its bytes. Git MUST NOT rewrite the working file.

#### Stop tracking

- **FR-041**: "Stop tracking" MUST remove the index entry of one selected file. The working file MUST stay unchanged. No confirmation MUST open.
- **FR-042**: Stop tracking MUST refuse with `staged` and the text "Unstage the file first." when the index entry differs from HEAD. It MUST also refuse a submodule, an index flag, an unborn branch, and unmerged entries (FR-048). A non-zero exit of Git's index update MUST give `GIT_FAILED` as FR-038 states, with nothing published. The result text MUST be "Git no longer tracks <path>. The file stays on disk. Commit to remove it from the repository."

#### Reused items

- **FR-043**: Show in Explorer MUST work for History rows. When the working file is absent, Explorer MUST open its folder once. When the folder is absent too, the existing 005 text MUST show.
- **FR-044**: Blame (B) MUST open the 005 blame view for the file at this commit, with the 005 availability rules.
- **FR-045**: "Copy path(s)" MUST offer "Copy relative path(s)" (repository-relative, forward slashes) and "Copy full path(s)" (Windows form). WSL repositories MUST also offer "Copy WSL path(s)" (Linux form). The paths MUST be distinct and joined with a line feed. A path that is not valid UTF-8 MUST make the item unavailable with `path`.
- **FR-046**: "Find file…" MUST focus the Filter files field and show its key Ctrl+F.
- **FR-047**: "Sort and group by" MUST offer Path, Extension, and Status, each as tree or flat. The choice MUST stay like the pane layout. The extension MUST be the text after the last "." of the last path component, when that "." is not its first character. The order MUST only change the display.

#### Mutations

- **FR-048**: Rename and Stop tracking MUST count as mutations for 001 FR-015, FR-016, FR-023, and FR-024. During an unfinished operation, with unmerged entries, or with the index lock, they MUST be unavailable with the 001 reason. The 008 index-change hook refusal MUST apply. FR-037 and FR-042 list the other refusals.

#### Menus and keys

- **FR-049**: The History row menu MUST hold these groups, in this order: (1) Open with difftool ▸, Edit working file, Open working file, Open working file with…, Open this version, Open this version with…, Save as…; (2) Show in Explorer, Copy path(s) ▸, Blame, Find file…; (3) Rename / move…, Stop tracking; (4) Sort and group by ▸; (5) the 012 destructive group, unchanged.
- **FR-050**: The History file list MUST map these keys: F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, and B. The History diff MUST map F3. The keys H, F, T, and Ctrl+Shift+F MUST stay reserved and do nothing in 013. Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved. Superseded in part by 026 (Find in files, Ctrl+Shift+F), 2026-12-14: Ctrl+Shift+F opens Find in files.
- **FR-051**: Every new item MUST follow 004 FR-085 and FR-087. It MUST have a label, a tooltip with its key, an accessible name, and visible focus. An unavailable item MUST state its reason. Submenus MUST open and close with the keyboard.
- **FR-052**: The keys MUST NOT act during an IME composition or in an editable field. In an editable field, F3 keeps its 002 meaning (FR-021). A held key MUST start at most one action: the region handlers MUST ignore a key event that the browser marks as a repeat.
- **FR-053**: The row menu MUST open with a right click, Shift+F10, and the context menu key.
- **FR-054**: The Commit view row menu MUST add "Open with difftool" (F3), "Edit file" (F4), "Open file" (Shift+F4), and "Open file with…" (Ctrl+Shift+F4) to its first group.

#### WSL repositories

- **FR-055**: In a WSL repository, the distro's Git MUST start the diff tool, with the same tool rules. The usable-tool check MUST run inside the distro.
- **FR-056**: In a WSL repository, the Windows open items MUST use the exact Windows form of the WSL path. The version copies and Save as MUST take their bytes from the distro's Git.
- **FR-057**: A WSL rename MUST NOT replace an existing target. The mode bits and the owner of the file MUST stay unchanged. The move MUST bind the inode and the size of the reviewed file and refuse when either differs. When the new name exists and the old name cannot be removed, the result MUST be `both-names` with the text "The index moved. The file now has two names: <old> and <new>. Remove <old> yourself." A fresh read MUST decide the outcome.

#### Response

- **FR-058**: The window MUST keep the 001 SC-005 response targets during every action.

#### Trust for open items

- **FR-059**: "Open working file", "Open working file with…", "Edit working file", "Open this version", and "Open this version with…" in the History file list, and "Edit file", "Open file", and "Open file with…" in the Commit view (FR-054), MUST follow the trust action `open` and the trust v2 state of the repository. A stored or a session approval MUST let the items act without the prompt. In a repository that the user has not trusted, and in the state `changed`, the item MUST show the existing 004 trust prompt, with the line "Arbareto opens files of this repository with their Windows programs.", before anything starts. A trust listing whose input hit its limit MUST refuse with the existing trust text, and nothing MUST start. FR-024 still applies after the approval. A denied prompt MUST start nothing.

#### Windows path names

- **FR-060**: On the native Windows route (a Windows host and no WSL route), a listing path that 005 contract Δ3 "Windows path names" refuses (`windowsPathspecRefusal`) MUST refuse with `path` before any Git process. This covers "Open with difftool" for History rows and Commit-view rows, old paths included, "Open this version", and each Save as item. "Open this version" checks `name` first (FR-028). Save as checks the layout names of FR-033 first. A WSL route keeps its own rules (FR-026).

#### Stash entries

- **FR-061**: The read-only tools MUST accept a file of a stash entry listing (feature 015) and read the blob of that stash entry. These tools are `openFile`, `openDifftool`, `saveFiles`, and `revealPath`. "Rename / move" (`rename-file`) and "Stop tracking" (`stop-tracking`) change the index or the working tree. They MUST refuse a stash entry listing with `UNKNOWN_TARGET` and change nothing (015 plan.md D5 and O-7).
- **FR-062**: A file row of a stash entry part MUST open a row menu by FR-053 (mockup board 15 e). The menu MUST hold "Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…", "Show in Explorer", "Rename / move…", and "Stop tracking", in this order. "Rename / move…" and "Stop tracking" MUST be unavailable with the reason "Files of a stash entry are read-only." The menu MUST NOT show a 012 item (015 plan.md D5, O-7). The other items of FR-049 stay undecided for a stash part (plan.md "Open items").

#### Busy state

- **FR-063**: Open with difftool, Open, Open with…, Edit, Open this version, Open this version with…, and Save as MUST show a busy line in the status bar notice slot from the key or menu item to the clear point of plan.md D12 "Busy line". The texts are "Opening the diff tool…" (Open with difftool), "Opening the file…" (Open, Open with…, and Edit of the working file), "Copying this version…" (Open this version and Open this version with…), and "Saving…" for one file or "Saving <n> files…" for several (Save as). User decision 2026-12-11: these texts are approved. This line is the SC-010 busy state.
  - User decision 2026-12-11 (later round): Rename / move and Stop tracking show the action label as the busy line until the run starts, as the 013 code does (plan.md D12 "Busy line"). This line is their SC-010 busy state.
  - Main-session decision 2026-12-11 (delegated): for Save as, the status operation with Cancel takes over the same text when the dialog returns (plan.md D7 and D12 "Busy line", tasks.md T108).

### Key Entities *(include if feature involves data)*

- **Diff tool request**: The listing, the selected rows, the variant, and the resolved tool name. It holds one Git process per file and ends when all of them end.
- **Open request**: One row, the version (working or revision), and the action (open, open with, edit).
- **Revision copy**: A private file of the current session that holds one version in its working form.
- **Save request**: The listing, the selected rows, and the target that the Windows dialog returned.
- **Rename review**: The source entry with its mode and object, the working-file identity and digest, and the target path.
- **Stop-tracking review**: The index entry, which equals HEAD.
- **File list order**: Path, Extension, or Status, as tree or flat.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every diff tool fixture, the stub tool gets the expected sides for each variant. The fixtures cover modified, added, deleted, renamed, binary, root-commit, merge-parent, staged, and unstaged rows.
- **SC-002**: In every fixture with no tool, an invalid tool name, or an unknown tool, no diff tool process starts, and the stub log stays empty.
- **SC-003**: A diff tool, a filter, or a `core.fsmonitor` command from the repository configuration asks for trust in every fixture. The same keys from the global configuration do not ask. In an untrusted repository and in the trust state `changed`, every open item of FR-059 asks before it starts anything, and an approved repository does not ask. A denied prompt starts no diff tool process and no `cat-file` copy, and sends no `shellOpen`.
- **SC-004**: After Close, and after the application closes, no diff tool process of the action stays after 5 s (001 SC-008).
- **SC-005**: For each type that Windows marks as unsafe, the four open items of FR-024 start nothing. No open request turns off the Windows zone check. Absent, folder, and link paths start nothing.
- **SC-006**: Every version copy and every saved file equals Git's own working-form output of that version, byte for byte. Above a limit, no partial file stays.
- **SC-007**: In every save fixture, the target changes only after a complete write. An existing target in a multi-file save refuses before any write. A target inside the repository refuses before any write. Cancel and a create failure remove every file and empty folder that the save created.
- **SC-008**: In every rename and stop-tracking fixture, the working file keeps its SHA-256. A rename moves the index entry with the same mode and object. A refusal keeps the index digest and every working byte unchanged. No rename replaces an existing file.
- **SC-009**: Every key of FR-050 and FR-054 acts in its scope and nowhere else. F3 and Shift+F3 keep the 002 meaning outside the FR-021 scopes.
- **SC-010**: On the packaged build, each key shows a busy state within 100 ms. The other times and the memory rise MUST meet plan.md "Budgets" B1 to B8. The user approved B1 to B8 as proposed on 2026-11-26 (tasks.md T065). The statistic follows the 008 method: B1 to B7 apply to the warm median of 10 runs. B1 and B8 (every process gone within 5 s, and the service memory cap) also bound every run, including the cold run, which is the first run after app start (001 spec.md:95). A median never includes the cold run. During every action, the window keeps the 001 SC-005 targets.
  - Busy state (tasks.md T114): the busy state is the FR-063 busy line. User decision 2026-12-11: the Save as dialog time is a record, not a budget.
- **SC-011**: In every WSL fixture on `Ubuntu-26.04`, the results equal Git's own commands in the distro. A rename keeps the mode bits and the owner.
- **SC-012**: Keyboard-only users complete User Stories 1 to 6. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1. The menus and the rename dialog stay usable in a Windows contrast theme and at the Windows text sizes 150% and 225%.
  - Waiver (user, 2026-12-11): 0.1.7 ships without the 150% and 225% text-size checks and the real contrast-theme checks. For the 013 surfaces they stay unverified. Task T068 keeps them for a later release. 015 tasks.md T108 holds the 2026-12-11 Windows Sandbox facts.
  - Status 2026-12-20: the 0.1.8 gate (freeze #4 31bb570b) did not run the 150% and 225% text-size checks or the contrast-theme check. No 0.1.8 waiver is recorded for them. Target: 0.1.9 (orchestrator default 2026-12-20; T068).
- **SC-013**: A review of the requirement-to-test map finds no outcome that Git message text, timing, retry counts, or a name pattern decides.

## Assumptions

- The user knows the Git terms index, parent, HEAD, and diff tool. The texts use them, as features 005 and 012 do.
- Windows' list of unsafe file types is a risk signal. It is not a complete list of types that can run code. Arbareto uses it as the one consistent guard (research.md R2).
- A Windows edit action of an unsafe type opens an editor. Probe P5 showed this on the reference PC on 2026-11-25: `.bat`, `.cmd`, `.js`, and `.vbs` open Notepad, and `.ps1` opens PowerShell ISE (research.md R8). This is a machine fact, not a Windows contract.
- Diff tools in a WSL distro need Linux GUI support in that distro. Arbareto does not check for it.
- The texts are proposals. The plan records them, and the mockup shows them to the user (tasks.md T003).
- Working files carry no Windows download mark, so Arbareto adds none to its version copies.
- Save as does not detect a loopback alias of a local repository, such as a `\\localhost\C$\…` path (FR-032, plan.md D7). The user picks that path on purpose in the dialog. The `in-repository` rule guards against an accidental overwrite.
- The causes of the Save as `unreadable` refusal are: Arbareto cannot open a folder, cannot read either form of its final path, or cannot resolve or identify a folder in the repository's distro (FR-032, plan.md D7 and D13).

## Defaults chosen (not yet seen by the user)

These defaults close gaps that the user decisions do not cover. The user has not reviewed them.

- The keys follow Git Extensions: F3 = parent → this commit, Alt+F3 = parent → working file, Shift+Alt+F3 = this commit → working file. This swaps Alt+F3 and Shift+Alt+F3 against the earlier message to the user (main-session decision M1).
- Diff tools end when Arbareto closes. The close prompt names them first (M2). The user chose its button labels (Clarifications). When a mutation also runs, the mutation prompt keeps "Interrupt and close" and "Stay open" and adds the diff tool line (FR-019, main-session decision of 2026-11-25).
- The Commit view gets Edit (F4), Open (Shift+F4), and Open with… (Ctrl+Shift+F4) besides F3 (M3).
- Shift+F3 does nothing in the file lists and the diff bodies. F3 in the filter fields keeps the 002 match meaning (FR-021).
- A click on "Open with difftool" runs "Parent → this commit" (FR-009).
- Arbareto always names the tool to Git. Git never guesses a tool, and Arbareto refuses when no tool is set (FR-006, FR-008).
- The working variants refuse when the two sides are equal (FR-013).
- Added and deleted sides stay available for F3. The tool gets an empty side (FR-011).
- One action opens at most 10 diff tools (FR-017, plan proposal).
- The four open items refuse types that Windows marks as unsafe. Edit stays available for them (FR-024, FR-025).
- Edit (F4) is in the trust action `open`, like the other open items. The user approved the trust dialog line "Arbareto opens files of this repository with their Windows programs." on 2026-12-10 (M6, FR-059).
- The version items give their own `dangerous` text, which names Save as… (FR-024).
- Edit refuses a type without an edit action and names Open with…. It does not fall back to Open (FR-025).
- "Open this version" copies live in a private folder per session. The next start removes the folders of ended sessions. Arbareto removes nothing at exit (FR-029).
- "Open this version" refuses copies above 512 MiB (FR-028, plan proposal).
- Save as writes the working form, with filters and line-ending conversion (FR-031).
- Save as for one file replaces an existing target outside the repository after the Windows overwrite prompt (FR-032). A target inside the repository refuses, as the user decided (Clarifications).
- Save as follows a link or a junction in the chosen folder path and checks the final path of the folder that the write uses. It refuses with `unreadable` only when Arbareto cannot open a folder (for example a path through a distro symbolic link on the WSL share), cannot read either form of its final path, or, for a folder in the repository's distro, cannot resolve or identify it (plan.md D13). Probe P11 recorded which folder kinds give which form (FR-032, research.md R7, R8).
- Save as for several files refuses the whole action when any target exists. Git Extensions has no check here (FR-033).
- A rename target with a component that fails the component rule refuses with `target-name`. A target that Git's index update refuses gives `GIT_FAILED` (M7, FR-038). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): for a `.git` or protectNTFS target, Git ignores the path with exit 0, so the result has no output text.
- A WSL rename that leaves both names gives `both-names` (FR-057).
- A diff tool that reaches the 4-hour process limit ends with a stated text (FR-018).
- Save as keeps within 1,000 files, 512 MiB per file, and 2 GiB in total (FR-034, plan proposals).
- Rename moves staged and unstaged changes with the file (FR-036).
- Rename refuses a target folder that does not exist. It creates no folder (FR-038).
- Rename refuses a letter-case-only rename on Windows (FR-038).
- Stop tracking needs an index entry that equals HEAD. This is stricter than Git's own command (FR-042).
- Stop tracking opens no confirmation, as in Git Extensions (FR-041).
- Rename, Stop tracking, and Copy path(s) are not in the Commit view (Scope Boundaries).
- Copy path(s) offers three forms and joins them with a line feed. Git Extensions offers five forms and uses CRLF (FR-045).
- Find file… focuses the Filter files field. It opens no search window (FR-046).
- The sort and group choice stays like the pane layout (FR-047).
- The 014 items are not shown in 013. Their keys do nothing (FR-050). Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved. Superseded in part by 026 (Find in files, Ctrl+Shift+F), 2026-12-14: Ctrl+Shift+F opens Find in files.
- The trust prompt for diff tools also covers filters, `diff.<driver>.command`, and `core.fsmonitor`, with the text "Git runs them when you open a diff tool." (FR-016).
- A Git error shows the last lines of Git's error output as plain text (FR-020).
