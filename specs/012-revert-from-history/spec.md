# Feature Specification: Revert from History

**Feature Branch**: `012-revert-from-history`

**Feature Directory**: `specs/012-revert-from-history`

**Created**: 2026-11-25

**Status**: Draft

**Input**: User description (2026-11-25): "Revert from History" as feature 012. In the History commit view, the user removes the change of one commit from selected files, hunks, or lines. The user can also reset selected files to their version before that commit. The result goes into the working files and the index. Inputs: the user decisions of 2026-11-25 and three reports of 2026-11-25 (local scratch). The reports are the Git Extensions research, the Arbareto facts, and the Git probes.

## Clarifications

### Session 2026-11-25

The user gave these decisions on 2026-11-25.

- Q: What does a History revert make of the working file? → A: "Offer both, as two menu items". Action 1, "Revert this commit's change", removes only that commit's change to the file. Later commits' changes and local edits stay. When the change overlaps later or local changes, Arbareto refuses and changes nothing. Action 2, "Reset file to the version before this commit", gives the file its version in the parent. Later commits' changes and local edits to that file are lost (FR-010 to FR-028).
- Q: How much can the user revert at once? → A: "Files, hunks and selected lines". File rows of the commit's file list get both actions, with multi-select, a key, and a row menu. The History commit diff gets hunk actions and line selection, as the Changes diff has. Hunks and lines get only action 1 (FR-005, FR-029 to FR-033).
- Q: Where does the result go? → A: "Working files and the index, like Git Extensions". Arbareto stages the result at once (FR-013, FR-024).
- Q: Which confirmation rules apply? → A: The 008 rules of 2026-10-27 carry over. The user does not answer again. Arbareto always asks. Cancel has the first focus. Enter alone never runs the action. Arbareto keeps no backup (FR-007).
- Q: What stays out of scope? → A: Cherry pick changes, which is the forward direction. "Reset file to this commit's own version". A combined diff of a merge commit (Scope Boundaries).

### Session 2026-11-25 (plan)

The plan design and the main-session decisions of 2026-11-25 changed these lines. The Shift+R key and all texts are pending the user's mockup review (tasks.md T004).

- Shift+R opens the action 2 review in the History file list (main-session decision 3). "Action 2 has no key" is gone (Scope Boundaries, User Story 2, FR-028, FR-045, SC-010, Defaults).
- A renamed file with unstaged changes at its new path refuses action 1 with `unstaged-changes` (main-session decision 6). A new path without an index entry refuses with `not-tracked` (FR-018).
- A modified file without an index entry now refuses action 1 with `not-tracked`, not as an overlap. A modified file with an index entry and no working file still refuses as an overlap (Edge Cases, FR-018).
- A listing without the parent refuses the review with the reason `shallow` and its text (FR-004, Edge Cases).
- A `merge` attribute refuses action 1, hunks, and lines (FR-050). A `merge.renormalize` value of true refuses them too (FR-051, main-session decision 2).
- A file with unstaged changes and the `ident` attribute refuses action 1 with `ident` (FR-014). Files without edits keep the `ident` support.
- Action 1 deletes an added file only up to 1 MiB, because the delete binds a digest only up to 1 MiB. A larger file refuses with the size reason (FR-016).
- The binary refusal of FR-019 becomes the `cannot-merge` text. Git's exit code 255 does not tell a binary file from another merge error.
- New refusal texts: several files without the change (FR-015), `not-tracked` (FR-018), `unstaged-changes` for a rename (FR-018), `nested-repository` (FR-036), `shallow` (FR-004), `merge-attribute` (FR-050), `merge-renormalize` (FR-051), and the line texts for added, deleted, and renamed files (FR-032).
- A deleted file whose tracked file already equals the parent's version is no overlap. FR-015 applies (FR-017).
- In a multi-file action 1, a file without a change gets no write. The action refuses only when no file changes (FR-015).
- The success texts get one-file forms (FR-041).
- SC-006 covers FR-050 and FR-051. The Assumptions name the 005 permanent delete for deletes.
- SC-010 gets the plan budget proposals. The user fixes them before the measurement (tasks.md T043).
- The project brief and the earlier specs get "Superseded in part by 012" notes (Supersedes).

## User Scenarios & Testing *(mandatory)*

Feature 005 shows the changed files and the diff of a History commit. Feature 008 reverts uncommitted changes in the Commit view. Feature 010 reverts a whole commit from the History commit menu, on a clean working tree only. No feature removes the change of one commit from some files, hunks, or lines. Today the user must leave Arbareto or edit the files by hand. Git Extensions is the reference. It offers "Reset file(s) to" the parent in the commit file list, and "Reset selected line(s)" in the commit diff.

In these stories, "the commit" is the selected History commit. "The parent" is the parent that "Compare with" selects (005 FR-008). "The current content" of a path is its index entry and its working file.

### User Story 1 - Revert this commit's change in files (Priority: P1)

A developer selects one or more files in the commit's file list and presses R. A confirmation lists the files. After the action, each file loses exactly the change of this commit. Later changes and local edits stay. The index and the working file both get the result.

**Why this priority**: A developer often finds one bad change in an old commit. A whole-commit revert also touches files that must stay. Git Extensions offers a file-level reset from a commit.

**Independent Test**: In disposable fixtures, revert the change of one commit in single files and in several files. The fixtures have later commits, staged edits, and unstaged edits in other lines. They also have added, deleted, renamed, binary, CRLF, and Unicode-path files. For a file without local edits, run Git's own revert of the commit on a clean copy, without a commit. Compare the index and the working file with that copy. For a file with local edits, compare with the expected bytes of the fixture. Check that no other path and no other index entry changes.

**Acceptance Scenarios**:

1. **Given** commit C2 that changed line 5 of login.ts, and the file list has focus on login.ts. **When** I press R. **Then** the modal "Revert the change of C2 in login.ts?" opens, and Cancel has the focus. The modal states that later changes and local edits stay, that Arbareto stages the result, and "You cannot undo this."
2. **Given** that modal. **When** I select "Revert change". **Then** line 5 gets its text from the parent, in the index and in the working file. The Staged list shows login.ts. The status bar states "Arbareto reverted the change of C2 in login.ts."
3. **Given** a later commit C3 that changed line 40 of login.ts, and an unstaged local edit on line 1. **When** I revert the change of C2. **Then** line 5 gets its parent text. The C3 change and the local edit stay, and the local edit stays unstaged.
4. **Given** a later commit or a local edit that changed line 5, line 4, or line 6. **When** I press R. **Then** no modal opens, and nothing changes. The reason states that login.ts has later changes or local edits at or next to this change.
5. **Given** a local edit on line 3, with line 4 unchanged between it and the change on line 5. **When** I revert the change of C2. **Then** the action runs, and the edit on line 3 stays.
6. **Given** login.ts with a staged edit on line 20 and an unstaged edit on line 30. **When** I revert the change of C2. **Then** the index gets the revert on top of its staged edit. The working file gets the revert on top of both edits. Both edits stay where they were.
7. **Given** a staged edit that is far from the change, and an unstaged edit that overlaps it. **When** I press R. **Then** no modal opens, the reason names the overlap, and neither the index nor the working file changes.
8. **Given** C2 added the file new.ts. Its index entry and its working file still equal its C2 version. **When** I revert the change of C2. **Then** new.ts leaves the index and the disk. The modal stated "This commit added 1 of these files. Arbareto deletes it."
9. **Given** C2 added new.ts, and a later commit or a local edit changed it. **When** I press R. **Then** no modal opens, and the reason states that new.ts changed after this commit.
10. **Given** C2 deleted old.ts, and no file exists at that path now. **When** I revert the change of C2. **Then** old.ts comes back with its parent version, in the index and on disk.
11. **Given** C2 renamed a.ts to b.ts with a small content change, and the path a.ts is free. **When** I revert the change of C2 on that row. **Then** a.ts comes back with the parent's content. Every later change to b.ts that does not overlap stays in a.ts. b.ts leaves the index and the disk.
12. **Given** a binary file that C2 changed, and its current content still equals its C2 version byte for byte. **When** I revert the change of C2. **Then** the file gets its parent version exactly. **Given** the same file with a later change. **When** I press R. **Then** no modal opens, and the reason points to "Reset file to the version before this commit".
13. **Given** a merge commit and "Compare with" set to Parent 2. **When** I revert the change of a file. **Then** the change against Parent 2 goes, and the modal names Parent 2.
14. **Given** 4 marked rows: an added, a deleted, a renamed, and a modified file, each without overlap. **When** I press R. **Then** one modal lists the 4 files with the lines for added, deleted, and renamed files. "Revert change" reverts all 4 in one action.
15. **Given** 3 marked rows, and one is a submodule. **When** I press R. **Then** no modal opens, nothing changes, and the reason names the submodule row and its reason.
16. **Given** an open modal. **When** I press Enter or Escape, or select Cancel. **Then** the modal closes, nothing changes, and the focus returns to the file list.
17. **Given** an open modal. **When** another program changes login.ts, the index, or HEAD before I confirm. **Then** the run changes nothing. The result names the changed fact.
18. **Given** a merge, a rebase, or another unfinished operation, or unmerged entries. **When** I open the row menu. **Then** both actions are unavailable with the 001 FR-016 reason.
19. **Given** the change of C2 in login.ts is already reverted. **When** I press R on login.ts again. **Then** no modal opens, and the reason states that login.ts does not hold this change.
20. **Given** the root commit, and its file readme.md is unchanged since. **When** I revert the change of the root commit in readme.md. **Then** the modal states that this commit added the file. "Revert change" deletes readme.md from the index and the disk.
21. **Given** a shallow clone, and a commit whose parent the clone does not hold. **When** I select the commit. **Then** the file list shows no file, as 005 FR-009 states, and no action is available. A review of such a listing refuses with "This clone does not have the parent of this commit."

---

### User Story 2 - Reset files to the version before this commit (Priority: P1)

A developer selects one or more files in the commit's file list. The developer presses Shift+R, or selects "Reset file to the version before this commit…" in the row menu. A confirmation lists the files. It names each file whose local edits get lost. After the action, each file equals its parent version, in the index and in the working file.

**Why this priority**: When the change overlaps later work, action 1 refuses. The developer then needs a clear way to take the old file back. Git Extensions offers the same reset to the parent.

**Independent Test**: Reset files in disposable fixtures. The fixtures have later commits and staged and unstaged edits. They also have added, deleted, renamed, binary, CRLF, and Unicode-path files. On a copy, run Git's own restore of the same paths from the parent. The restore covers the index and the working tree. Compare the index and the working files with that copy. Check that no other path and no other index entry changes.

**Acceptance Scenarios**:

1. **Given** 2 marked files, and one has a staged edit and one has an unstaged edit. **When** I select "Reset 2 files to the version before this commit…" in the row menu. **Then** the modal "Reset 2 files to the version before C2?" opens with Cancel focused. It names both files as files whose staged or unstaged changes get lost. It states "You cannot undo this."
2. **Given** that modal. **When** I select "Reset files". **Then** each file equals its parent version in the index and on disk. The staged and unstaged edits are gone. The status bar states "Arbareto reset 2 files to the version before C2."
3. **Given** a file whose C2 change overlaps a later commit. **When** I reset it. **Then** it gets its parent version, and the later change to it is gone.
4. **Given** C2 added new.ts. **When** I reset it. **Then** new.ts leaves the index and the disk. The modal stated "1 of these files did not exist before this commit. Arbareto deletes it."
5. **Given** C2 deleted old.ts. **When** I reset it. **Then** old.ts comes back with its parent version.
6. **Given** C2 renamed a.ts to b.ts. **When** I reset that row. **Then** a.ts gets its parent version, and b.ts leaves the index and the disk. The modal names both paths.
7. **Given** a binary file or a file with CRLF line endings. **When** I reset it. **Then** its bytes equal Git's own restore from the parent on a copy.
8. **Given** a symbolic link or a submodule row. **When** I open its row menu. **Then** both actions are unavailable with the reason.
9. **Given** a path that the reset creates. An untracked or ignored file, a nested repository, or a name in another letter case is there. **When** I open the review. **Then** no modal opens, and the reason names the path in the way.

---

### User Story 3 - Revert this commit's change in hunks and lines (Priority: P2)

A developer selects a hunk or some changed lines in the History commit diff and presses R. After the action, only those parts of the commit's change are gone from the index and the working file.

**Why this priority**: A commit often mixes a good change and a bad change in one file. The file action would remove both. Git Extensions offers "Reset selected line(s)" on a commit diff.

**Independent Test**: Use disposable fixtures where the commit has two or more hunks in one file. Revert one hunk, then another hunk, then single lines. Compare the index and the working file with the expected bytes that each fixture states. Revert every hunk of a file in turn, and check that the result equals action 1 on the whole file.

**Acceptance Scenarios**:

1. **Given** the History diff of login.ts with 2 hunks, and the first hunk selected. **When** I press R. **Then** the modal "Revert this hunk of C2 in login.ts?" opens with Cancel focused. "Revert hunk" removes only that hunk's change from the index and the working file.
2. **Given** the first hunk already reverted. **When** I select the second hunk and press R. **Then** the second hunk's change goes too, and the first stays reverted.
3. **Given** the first hunk already reverted. **When** I select it again and press R. **Then** no modal opens, and the reason states that login.ts does not hold this change.
4. **Given** 1 selected changed line inside a hunk of 3 changed lines. **When** I press R. **Then** the modal "Revert 1 line of C2 in login.ts?" opens. "Revert line" removes only that line's change.
5. **Given** a local edit far from the selected hunk. **When** I revert the hunk. **Then** the local edit stays.
6. **Given** a local edit on the selected line or on a directly adjacent line. **When** I press R. **Then** no modal opens, the reason names the overlap, and nothing changes.
7. **Given** a selection with only context lines, or lines of two hunks. **When** I press R. **Then** no modal opens, and the 008 reason shows.
8. **Given** the diff of a binary, added, deleted, or renamed file, a link, or a submodule. **When** I press R. **Then** no modal opens, and the reason shows.
9. **Given** a hunk. **When** I open its "More actions" menu. **Then** a separate group holds "Revert hunk…" with the key R, and "Revert <n> lines…" when lines are selected.

---

### User Story 4 - Revert from History in a WSL repository (Priority: P3)

A developer uses both actions, hunks, and lines in a WSL repository. Each written file keeps its mode bits.

**Why this priority**: Feature 001 promises WSL parity. Windows qualification comes first, so WSL follows the Windows stories.

**Independent Test**: On Ubuntu-26.04, run the fixtures of User Stories 1 to 3 in an owned distro folder. Compare each result with Git's own commands on a copy in the same distro. Check the mode bits, the owner, and the link count of each written file.

**Acceptance Scenarios**:

1. **Given** a WSL file with the mode 0755, and a commit that changed its content. **When** I revert the change of the commit. **Then** the bytes equal Git's own revert on a copy, and the mode stays 0755.
2. **Given** a WSL file that another distro user owns. **When** I press R. **Then** the review refuses before any change with the 008 `owner` reason.
3. **Given** a WSL repository with `core.sharedRepository` set. **When** I press R. **Then** the action is unavailable with the 001 shared-repository reason.

---

### Edge Cases

- The commit is the root commit. Feature 005 compares it with an empty tree, so every file is added. Both actions follow the added-file rules (FR-016, FR-026).
- The clone is shallow, and it lacks the parent. The file list shows no file (005 FR-009), so no action is available. A review of such a listing refuses with the reason `shallow` (FR-004). A parent object that is missing for another reason refuses with the 001 missing-object remedy.
- The commit is not in the history of the current branch. Both actions stay available. The modal adds "This commit is not in the history of the current branch." (FR-004)
- The user changes "Compare with" while the modal is open. The run changes nothing, because the review bound the old parent.
- The user presses R in the History file list on a folder row. Nothing changes, and the reason states "Arbareto does not revert a folder. Select its files."
- The user holds R. The key repeat opens at most one modal, and no repeat confirms it.
- The user presses R during an IME composition or in an editable field. Nothing happens.
- The confirmation stays open for more than 60 seconds. The review expires, and the run changes nothing (008 FR-011).
- The selected lines include Git's marker "No newline at end of file". Only the whole hunk can revert (008 FR-013).
- A change of the commit removed only the final newline, or added it. Action 1 gives back the parent's form exactly.
- A later commit inserted lines above the change, so the change moved. Action 1 still finds it, as Git's own revert does.
- The file has the `ident` attribute or a line-ending conversion. The result bytes equal Git's own revert on a clean copy. A file with the `ident` attribute and unstaged changes refuses action 1 with the 008 `ident` reason (FR-014).
- The file has a `merge` attribute, or the configuration sets `merge.renormalize` to true. Action 1, hunks, and lines refuse (FR-050, FR-051). Action 2 stays available.
- The file has a filter driver, Git LFS, or other attribute values in the working files than in the index. Both actions refuse with the 008 reasons `filter`, `LFS`, or `attributes`.
- The path has the skip-worktree or assume-unchanged flag. Both actions refuse with the 001 `index-flag` reason.
- The current index entry or working file at the path is a link, a junction, a folder, or a submodule. Both actions refuse with the 008 reason.
- The commit changes only the mode, or changes the type. Both actions refuse with the 001 `mode` or `type` reason.
- A file is above the 001 comparison bounds. Action 1, hunks, and lines refuse with the size reason. Action 2 stays available.
- The selection holds more files than the 004 multi-file limit (10,000). The action is unavailable with the limit stated.
- A file that the commit modified has no index entry now. Action 1 refuses with "<file> is not in the index now. Arbareto changed nothing." Arbareto does not follow later renames. A file that the commit modified has an index entry but no working file. Action 1 refuses as an overlap. In both cases, action 2 restores the parent version, and the modal names the file. When an untracked or ignored file stands at the path, action 2 refuses with FR-036.
- C2 deleted a file, and a tracked file exists at the path now. Action 1 refuses. Action 2 replaces it, and the modal names it as a file whose content gets lost.
- The index lock exists at the review or at the start of the run. Both actions refuse with the 001 lock guidance.
- A working-file write stops after the index part. The index part stays, and the result names the exact state of each file (FR-039).
- Another program holds the file open without write sharing. The file stays unchanged, and the result shows the 008 FR-041 text.
- The application ends during a write. Each target holds its old bytes or its new bytes, never a part.

## Requirements *(mandatory)*

### Scope Boundaries

Include two file actions on rows of the History commit file list: "Revert this commit's change" and "Reset file to the version before this commit". Include multi-select, the keys R and Shift+R, and the row menu for these rows. Include "Revert hunk" and "Revert lines" in the History commit diff, for action 1 only. Include their reviews, confirmations, refusals, results, and WSL parity.

Exclude Cherry pick changes, which applies a commit's change forward to files. Exclude "Reset file to this commit's own version". Exclude a reset to any revision other than the selected parent. Exclude a combined diff of a merge commit. Exclude a backup, an undo, and a Recycle Bin copy of the lost content. Exclude a revert of a folder, a submodule, a symbolic link, a mode change, and a type change. Exclude a revert that writes a commit: feature 010 "Revert commit…" covers the whole commit. Exclude stage and unstage actions in the History diff. Exclude the Linux qualification (feature 009).

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. These are exact parses of machine-readable Git output and Git exit codes that the Git documentation defines for that command. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the read gate, the operation registry with Cancel, and the mutation block (FR-015, FR-016). It also provides the outcome reconciliation (FR-023), the comparison bounds, and the WSL rules.
- Feature 004 provides multi-select (FR-034) and the one-step index update for several files (FR-038). It also provides the multi-file limit (FR-040) and the line selection rules (FR-043, FR-044).
- Feature 005 provides the History commit view with its file list and "Compare with" (FR-008). It also provides the root and shallow rules (FR-009), the list bound (FR-012), and the tree order (FR-015).
- Feature 008 provides the confirmation modal (FR-008), the review lifetime (FR-011), and the write safety rules (FR-032 to FR-037). It also provides the refusal reasons (FR-038), the result texts (FR-041), and the WSL write rules (FR-043, FR-044).
- Feature 010 provides the commit menu. Its "Revert commit…" item stays the whole-commit action.

### Supersedes

This feature changes these texts for builds that include it. Since 2026-11-25, each earlier line carries a short "Superseded in part by 012" note at its end (plan.md D14). The rest of each earlier text stays unchanged.

- **005 spec.md:338**: The exclusion "Reset file to a revision" goes for the parent of the selected commit. A reset to any other revision stays excluded. The exclusion of a combined diff of a merge commit stays.
- **005 FR-014** (spec.md:391): "The History diff MUST hold no stage, unstage, or hunk action." The History diff gets "Revert hunk" and "Revert lines". Stage and unstage actions stay excluded.
- **008 spec.md:33** (Clarification "History offers no revert"): History offers the actions of this feature.
- **008 spec.md:161** (edge case "R in the History commit diff does nothing"): R opens the review of the selected hunk or lines.
- **008 spec.md:193** (scope exclusions "a revert to another revision" and "any revert action in History"): Both exclusions go for the actions of this feature. The 008 actions stay out of History.
- **008 FR-006** (spec.md:229): "History, the History commit diff, and the commit details MUST NOT offer one." The History file list and the History diff offer the actions of this feature. The commit details offer none.

These texts stay unchanged:

- **010 spec.md:169** excludes `--no-commit` for the whole-commit "Revert commit…" item. This feature adds no option to that item, so the two do not conflict.
- **Project brief, docs/project-brief.md:49 and :54** place revert and reset variants and historical file viewing in the power-user release. The rows keep their phase. Each row gets a "Superseded in part by 012" note for the 012 actions (plan.md D14).

### Functional Requirements

#### Common rules

- **FR-001**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read. The application MUST NOT classify any result by Git's message text.
- **FR-002**: Each action MUST count as a mutation for 001 FR-015, FR-016, FR-023, and FR-024. During a merge, a rebase, or another unfinished operation, every action MUST be unavailable. The same applies with unmerged entries. The reason MUST be the 001 FR-016 reason.
- **FR-003**: An action MUST run no repository program. This covers hooks, filter drivers, textconv drivers, external diffs, and a `core.fsmonitor` command. It MUST NOT need trust approval. It MUST NOT download objects. A missing object MUST refuse the action before any change.
- **FR-004**: The commit and the parent MUST come from the History read and from "Compare with", never from the renderer alone. The parent MUST be the parent that "Compare with" shows when the review starts. A root commit MUST use the empty tree as its parent (005 FR-009), so every file counts as added. A missing parent MUST leave no action available. A review of a listing without the parent MUST refuse with the reason `shallow` and the text "This clone does not have the parent of this commit." When the commit is not in the history of HEAD, both actions MUST stay available. The modal MUST then add "This commit is not in the history of the current branch." Git's ancestry check decides this fact by its exit code.
- **FR-005**: Only the History commit file list and the History commit diff MUST offer these actions. The commit details and the Commit view MUST NOT offer them.

#### Review, confirmation, and run

- **FR-006**: Each action MUST have a review step and a run step. The review MUST bind every fact that the action uses. These facts are the commit, the parent, HEAD, and the operation state. They also cover the index entry, the working-file facts, and the attributes of each touched path. The review MUST fix each new index entry and each new working file, or the absence of the path. The review MUST end before the confirmation opens. A refused review MUST show its reason, and no modal opens.
- **FR-007**: Each action MUST ask in the 008 modal, every time (008 FR-008). Cancel MUST have the first focus. The modal MUST have no default button and no access key for its run button. Enter with Cancel focused, Escape, and a close MUST cancel. The R key and its repeat MUST NOT confirm. Every modal MUST state "You cannot undo this." Arbareto MUST keep no backup.
- **FR-008**: The run MUST use its review once. It MUST check the bound facts again before the index update and before each working-file write. A difference MUST stop that part before it starts, and the result MUST name the changed fact. A review MUST expire after 60 s (008 FR-011).
- **FR-009**: A file confirmation MUST list the first 20 paths in the 005 tree order. It MUST state "and <m> more files." for the rest. Each path MUST show as untrusted plain text, under the 001 path display rules. The modal MUST name the commit by its short ID. For a merge commit, it MUST also name the parent as "Parent <i> <short ID>".

#### Action 1: Revert this commit's change

- **FR-010**: Action 1 MUST remove exactly the commit's change of each path from the current content. Every later change and every local edit that does not overlap MUST stay.
- **FR-011**: Overlap MUST mean that Git's three-way file merge reports a conflict. The merge takes the current content, the commit's version as the base, and the parent's version as the other side. A change on a directly adjacent line MUST count as overlap. One unchanged line between two changes is enough to keep them apart.
- **FR-012**: Action 1 MUST refuse before any change when any touched path overlaps. This applies to the index side and to the working side. The reason MUST state "<file> has later changes or local edits at or next to this change. Arbareto changed nothing. Use Reset file to the version before this commit, or edit the file by hand."
- **FR-013**: Action 1 MUST remove the commit's change from the index entry and from the working file, separately. A staged edit MUST stay staged. An unstaged edit MUST stay unstaged. The revert itself MUST be staged. This differs on purpose from 008 FR-016, which refuses staged lines with unstaged changes.
- **FR-014**: Take a file without staged or unstaged edits. Run Git's own revert of the commit on a clean copy, without a commit. The action 1 result for that path MUST equal that copy. This MUST hold for every line-ending conversion and for the `ident` attribute. A file with the `ident` attribute and unstaged changes MUST refuse with the 008 `ident` reason, because its working form names no blob.
- **FR-015**: When the current content already equals the result, action 1 MUST refuse before any change. The reason MUST state "<file> does not hold this change. Arbareto changed nothing." For several files, it MUST state "The files do not hold this commit's change. Arbareto changed nothing." A multi-file action refuses only when no file of the set changes. A file of the set without a change gets no write.
- **FR-016**: For a file that the commit added, action 1 MUST delete the index entry and the working file. The index entry MUST equal the commit's version. Git's check-in form of the working file MUST also equal it: the status shows no worktree change. The working file MUST be at most 1 MiB, because the delete binds a digest only up to 1 MiB. A larger file MUST refuse with the size reason. Otherwise, action 1 MUST refuse with "<file> changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit." A file that is absent from the index and the working tree falls under FR-015.
- **FR-017**: For a file that the commit deleted, action 1 MUST restore the parent's version. The index and the working tree both get it. The path MUST be absent from both. A tracked file at the path MUST refuse as an overlap. A tracked file that already equals the parent's version, in the index and with no worktree change, falls under FR-015. Any other object at the path MUST refuse with FR-036.
- **FR-018**: For a renamed file, action 1 MUST move the content back to the old path. The new path's current content MUST pass FR-011 against the commit's new-path version and the parent's old-path version. The old path MUST then get that result, and the new path MUST leave the index and the working tree. The old path MUST be absent before the action, else FR-017 and FR-036 apply. The new path MUST have no unstaged change, else action 1 MUST refuse with "<file> has unstaged changes. Arbareto does not move a renamed file with unstaged changes. Arbareto changed nothing." A new path without an index entry MUST refuse with "<file> is not in the index now. Arbareto changed nothing." Arbareto does not follow later renames.
- **FR-019**: For a binary file, action 1 MUST run only when the current content equals the commit's version byte for byte. The file then MUST get the parent's version exactly. Every other binary case MUST refuse, because Git's three-way file merge refuses binary content. The reason MUST state "Git cannot merge the later changes in <file>. Arbareto changed nothing. Use Reset file to the version before this commit." The same text applies to every other merge error, because Git's exit code does not tell them apart.
- **FR-020**: Action 1 MUST refuse a file with a `working-tree-encoding` attribute with the 001 `encoding` reason. Action 2 stays available for it.
- **FR-021**: Action 1 MUST stay within the 001 comparison bounds for each compared version and for the working file. Above them, it MUST refuse with the size reason.
- **FR-022**: In the file list, R MUST open the action 1 review of the marked rows. Without marks, R MUST open it for the focused row. The row menu MUST hold a separate destructive group. The group MUST hold "Revert this commit's change…" (R), or "Revert this commit's change in <n> files…" (R).
- **FR-023**: The action 1 modal texts MUST be as follows. Title "Revert the change of <commit> in <n> files?", or "… in <file>?" for one file. Text "Arbareto removes this commit's change from each file, in the index and in the working file. Later changes and local edits stay. Arbareto stages the result." Button "Revert change". Added lines, when they apply: "This commit added <k> of these files. Arbareto deletes them.", "This commit deleted <k> of these files. Arbareto restores them.", and "This commit renamed <k> of these files. Arbareto moves them back to their old paths."

#### Action 2: Reset file to the version before this commit

- **FR-024**: Action 2 MUST give each path its parent version, in the index and in the working tree. The bytes MUST equal Git's own restore of the path from the parent on a copy. Staged edits, unstaged edits, and later changes of these paths are lost.
- **FR-025**: The modal MUST list each file whose index entry or working file differs from HEAD. The list heading MUST be "These files have staged or unstaged changes. They are lost:". The modal MUST also list each file whose current content differs from the commit's version. That heading MUST be "These files changed after this commit. The later changes are lost:". Each list follows FR-009.
- **FR-026**: A path that the parent lacks MUST leave the index and the working tree. This covers a file that the commit added and the new path of a rename. The modal MUST state "<k> of these files did not exist before this commit. Arbareto deletes them."
- **FR-027**: A rename row MUST reset both paths. The old path gets its parent version, and the new path follows FR-026. The modal MUST name both paths.
- **FR-028**: Action 2 MUST support binary files, line-ending conversions, `ident`, and `working-tree-encoding`. It MUST have no size limit per file. The destructive group of FR-022 MUST also hold "Reset file to the version before this commit…". For several files, the item is "Reset <n> files to the version before this commit…". Its key is Shift+R in the History file list (pending the user's mockup review). The modal title MUST be "Reset <n> files to the version before <commit>?". For one file, it is "Reset <file> to the version before <commit>?". The button MUST be "Reset files", or "Reset file" for one file.

#### Hunks and lines

- **FR-029**: The History commit diff MUST offer line selection by the 004 rules (004 FR-043, FR-044). With the diff focused, R MUST open the action 1 review of the selected lines. Without a line selection, R MUST open the review of the selected hunk. Without either, R MUST change nothing and show "No hunk is selected."
- **FR-030**: Each hunk MUST offer a "More actions" menu with a separate destructive group. The group MUST hold "Revert hunk…" (R). With selected lines in that hunk, it MUST also hold "Revert <n> lines…" (R). The diff MUST NOT offer action 2 for a hunk or lines.
- **FR-031**: A hunk or line revert MUST remove only the selected part of the commit's change. A selected added line MUST go. A selected removed line MUST come back at its place. Every unselected change MUST stay. FR-010 to FR-013 and FR-015 apply to the selected part.
- **FR-032**: Hunks and lines MUST be unavailable for a binary file, a link, a submodule, and a mode or type change. They MUST also be unavailable for a file that the commit added, deleted, or renamed. The reason MUST point to the file action. The 008 line reasons MUST apply. They cover only context lines, lines of two hunks, and the "No newline at end of file" marker. The texts MUST be "Arbareto does not revert lines of a file that this commit added. Revert the whole file.", "… that this commit deleted. …", and "… that this commit renamed. …". Hunks and lines MUST stay within the 001 comparison bounds, as FR-021 states.
- **FR-033**: The hunk modal MUST have the title "Revert this hunk of <commit> in <file>?" and the button "Revert hunk". The line modal MUST have the title "Revert <n> lines of <commit> in <file>?" and the button "Revert lines". The text MUST be "Arbareto removes this change from the index and from the working file. Later changes and local edits stay." With <n> equal to 1, the texts MUST use "1 line" and "Revert line".

#### Several files

- **FR-034**: A multi-file action MUST be all-or-nothing at the review. One refused file MUST refuse the whole action. The reason MUST name the first blocking file in tree order, with its reason. One action MUST cover at most the 004 multi-file limit, with "Arbareto reverts at most 10,000 files at a time. Select fewer files." above it.
- **FR-035**: A multi-file action MUST update the index in one step for all its files, or change nothing (004 FR-038). Then it MUST write or delete each working file in its own atomic step.

#### Refusals

- **FR-036**: This rule covers every path that an action writes or deletes. When the path has no index entry, nothing may exist at it on disk. An untracked file, an ignored file, a folder, or a nested repository MUST refuse. A name that differs only in letter case MUST also refuse. The reason MUST state "Something that Git does not track exists at <path>. Arbareto changed nothing." For an absent target, a `.git` name in an existing parent folder MUST refuse with "A folder on the path of <file> holds another Git repository. Arbareto does not write into it."
- **FR-037**: Both actions MUST refuse a link, a submodule, a mode change, and a type change. This applies to the commit and to the current content. The reason MUST use the 001 support text. Both actions MUST refuse a path with a filter driver or Git LFS, with the 001 `filter` or `LFS` reason. They MUST refuse a path with the skip-worktree or assume-unchanged flag, with the 001 `index-flag` reason. The 008 FR-038 reasons MUST also apply. They cover file facts, attributes, the index lock, the index read, and WSL. On WSL, every action MUST refuse with `shared-repository` when any scope sets `core.sharedRepository`. Each refusal MUST change nothing.
- **FR-050**: Action 1, hunks, and lines MUST refuse a path whose `merge` attribute has any value other than unspecified, in the working files or in the index. This covers `merge`, `-merge`, and `merge=<driver>`. Git's three-way file merge ignores the attribute, so the result could differ from Git's own revert. The reason MUST state "<file> has a merge attribute. Use git revert in a terminal." Action 2 stays available.
- **FR-051**: Action 1, hunks, and lines MUST refuse when the repository configuration sets `merge.renormalize` to true. Git's typed configuration read decides the value. The reason MUST state "This repository sets merge.renormalize. Use git revert in a terminal." Action 2 stays available. The plan may drop this refusal only when an oracle fixture shows equal results to Git's own revert.

#### Write safety and outcomes

- **FR-038**: Each working-file write and each delete MUST follow 008 FR-032 to FR-037. A write is one atomic replace that the run checks against the review immediately before. A delete MUST also check the target against the review immediately before. The run MUST create a missing folder on the path of a restored file, as 008 FR-020 does. It MUST NOT remove a folder that a delete leaves empty.
- **FR-039**: The run MUST update the index first and write the working files second. When a working-file part stops, the index part MUST stay. The result MUST name the exact state of each file. Arbareto MUST NOT undo a finished part, and it MUST NOT retry by itself.
- **FR-040**: After every run, a fresh read MUST decide the result, as 008 FR-039 states. This applies after success, failure, and Cancel. The result MUST NOT report Cancel as an undo.
- **FR-041**: The success texts MUST be:
  - Action 1: "Arbareto reverted the change of <commit> in <n> files.", or "… in <file>." for one file.
  - Action 2: "Arbareto reset <n> files to the version before <commit>.", or "Arbareto reset <file> to the version before <commit>." for one file.
  - Hunk: "Arbareto reverted a hunk of <commit> in <file>."
  - Lines: "Arbareto reverted <n> lines of <commit> in <file>."
  - Failures MUST use the 008 FR-040 and FR-041 forms.
- **FR-042**: After a run, the Commit view MUST refresh. The History selection, the "Compare with" choice, and the file-list focus MUST stay. After Cancel of the modal, the focus MUST return to the control that opened it.

#### WSL repositories

- **FR-043**: Every action MUST work for WSL repositories under the 001 WSL rules and 008 FR-043. Each written file MUST keep its mode bits. WSL tests MUST follow 008 FR-044.

#### Visible controls and keyboard

- **FR-044**: Every new control and menu item MUST follow 004 FR-085 and FR-087. It MUST have a label, a tooltip with its key, an accessible name, and visible focus. An unavailable item MUST state its reason. The items MUST stay in separate destructive groups.
- **FR-045**: R and Shift+R MUST act only while the History file list or the History diff has focus. Shift+R acts only in the History file list. They MUST NOT act during an IME composition or in an editable field. A held R or Shift+R MUST open at most one modal. On a folder row, R MUST change nothing and show "Arbareto does not revert a folder. Select its files."
- **FR-046**: The History file list MUST support multi-select by 004 FR-034. The row menu MUST open with a right click, Shift+F10, and the context menu key.
- **FR-047**: The modal MUST be an alert dialog, as 008 FR-047 states. The result MUST show in the status region.
- **FR-048**: The window MUST keep the 001 SC-005 response targets during every review and run.
- **FR-049**: Logs and diagnostics MUST NOT hold file content or diff text. They MAY hold the action, the commit ID, the paths, the outcomes, and the codes.

### Key Entities *(include if feature involves data)*

- **History revert review**: The action kind, the repository, the commit, the parent, HEAD, and the operation state. It holds one path plan per touched path. It is single-use and expires after 60 s.
- **Path plan**: One path with its bound index entry and working-file facts, or "absent". It also holds the new index entry or "remove", and the new working bytes or "delete".
- **Commit change selection**: The whole file, one hunk, or the selected lines of one hunk of the commit's diff against the parent.
- **History revert result**: The outcome of each path from the fresh read, the index part state, and the failure code where one applies.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every action 1 fixture without local edits, each selected path equals Git's own revert on a clean copy. This covers the index and the working file. The fixtures cover line-ending conversions, `ident`, a moved change, and a final-newline change. They also cover added and deleted files, a root commit, and each parent of a merge commit. Every other path stays unchanged.
- **SC-002**: Take every action 1 fixture with staged or unstaged edits. The index and the working file equal the stated expected bytes. Every edit without overlap stays. Renamed files also use stated expected bytes, because Git's own revert can detect renames by other rules than 005 FR-006.
- **SC-003**: In every action 2 fixture, the index and the working files equal Git's own restore on a copy. That restore takes the same paths from the parent, in the index and the working tree.
- **SC-004**: In every hunk and line fixture, the result equals the stated expected bytes. A revert of every hunk in turn equals action 1 on the whole file. A second revert of the same hunk refuses with FR-015.
- **SC-005**: In every overlap fixture, the action refuses before any change. The fixtures cover the same line, a directly adjacent line, a later commit, a staged edit, and an unstaged edit. A fixture with one unchanged line between the changes succeeds.
- **SC-006**: Every refusal fixture keeps the index digest and every working-file byte unchanged. The fixtures cover FR-012, FR-015 to FR-021, FR-032, FR-034, FR-036, FR-037, FR-050, and FR-051.
- **SC-007**: In every stale fixture, nothing changes, and the result names the changed fact. The fixtures change the file, the index entry, HEAD, the attributes, or "Compare with" between the review and the run.
- **SC-008**: In the interruption fixtures, each target holds exactly its old bytes or its new bytes, and no file is missing. The result names the state of each file.
- **SC-009**: In every confirmation test, Enter right after the open, Escape, Cancel, and a held R change nothing. Only an activation of the run button runs the action.
- **SC-010**: On the packaged build, R and Shift+R show a busy state within 100 ms. The time to the modal or the refusal, the run time for one file, for 100 files, and at the multi-file limit, the Cancel time, and the process-tree memory rise MUST meet plan.md "Budgets" B1 to B8. These budgets are proposals until the user fixes them before the measurement (tasks.md T043). During every review and run, the window keeps the 001 SC-005 targets.
- **SC-011**: In every WSL fixture on Ubuntu-26.04, the results equal Git's own commands on a copy in the distro. The mode bits, the owner, and the link count of each written file stay unchanged.
- **SC-012**: Keyboard-only users complete User Stories 1 to 3. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1. The modal and the menus stay usable in a Windows contrast theme and at the Windows text sizes 150% and 225%.
- **SC-013**: A review of the requirement-to-test map finds no outcome that Git message text, timing, retry counts, or a name pattern decides.

## Assumptions

- The user knows Git's terms index, parent, hunk, and merge commit. The texts use them, as features 005 and 008 do.
- The 008 write path covers restored and merged files, and the 005 permanent delete covers deletes, with the same checked steps (plan.md D8, D9).
- The list bound of 005 FR-012 limits the rows that the user can select. A file beyond the bound gets no action.
- The modal and result texts are proposals. The plan records them, as every visible text comes from plan.md.
- The mockup comes first, through the arbareto-ux skill: the row menu group, the hunk "More actions" menu, and the modals.

## Defaults chosen (not yet seen by the user)

These defaults close gaps that the user decisions do not cover. The user has not reviewed them.

- R in the History file list and the History diff opens action 1. Shift+R in the History file list opens action 2 (FR-022, FR-028). Git Extensions gives R to the reset to the parent. The Shift+R key is pending the user's mockup review (Session 2026-11-25 (plan)).
- Action 2 deletes a file that the parent lacks (FR-026). The file leaves the index and the disk. 008 FR-021 keeps such a file as untracked instead.
- The root commit uses the empty tree as its parent. Both actions follow the added-file rules and do not refuse (FR-004).
- A commit outside the history of HEAD stays allowed. The modal states this fact (FR-004).
- A multi-file action is all-or-nothing at the review. The refusal names the first blocking file, in line with 008 Revert all (FR-034).
- An overlap on the index side or on the working side refuses the whole action for that path (FR-012).
- A change on a directly adjacent line counts as overlap, as Git's three-way file merge decides (FR-011).
- Action 1 refuses a modified file that is absent from the index (`not-tracked`) or from the working tree (overlap) now (Edge Cases, FR-011).
- Action 1 supports line-ending conversions and the `ident` attribute. The Git probes of 2026-11-25 showed equal bytes to Git's own revert (FR-014).
- Action 1 on a binary file runs only when the current content equals the commit's version byte for byte (FR-019).
- An already reverted change refuses with "does not hold this change". It does not report a success (FR-015).
- Action 1 on a renamed file moves the content back to the old path. The old path must be free (FR-018).
- Action 2 on a deleted file replaces a tracked file that now stands at the path. The modal names it (FR-025, Edge Cases).
- A path without an index entry must be free. Both actions refuse an untracked or ignored file, a folder, a nested repository, or a letter-case twin there (FR-036).
- Both actions refuse mode changes, type changes, links, and submodules (FR-037).
- Both actions refuse a filter driver, Git LFS, an attributes difference, or an index flag, as 008 does (FR-037).
- On WSL, every action refuses when `core.sharedRepository` is set. 008 refuses only its staged parts (FR-037).
- Action 1, hunks, and lines refuse a `working-tree-encoding` file. Action 2 supports it (FR-020, FR-028).
- Action 1, hunks, and lines stay within the 001 comparison bounds. Action 2 has no size limit (FR-021, FR-028, FR-032).
- Hunks and lines are unavailable for files that the commit added, deleted, or renamed (FR-032).
- One action covers at most 10,000 files, the 004 multi-file limit (FR-034).
- R on a folder row changes nothing and states the 008 folder text (FR-045).
- The run updates the index first and the working files second. A stopped working part keeps the index part (FR-039).
- A delete leaves an empty folder in place. A restore creates missing folders (FR-038).
- Both file actions sit in one separate destructive group of the row menu. Hunk actions sit in a "More actions" menu, as in 008 (FR-022, FR-030).
- All labels and texts are proposals, pending the user's mockup review: menu items, modal titles and texts, buttons, refusals, and results. See FR-004, FR-009, FR-012, FR-015, FR-016, FR-018, FR-019, FR-023, FR-025 to FR-028, FR-032, FR-033, FR-036, FR-041, FR-050, and FR-051.
- The review expires after 60 s, as in 008 (FR-008).
- The History selection, "Compare with", and the list focus stay after a run (FR-042).
- The busy-state target of 100 ms comes from 008. The plan proposes every other time and memory budget, and the user fixes them before the measurement (SC-010).
- Renamed files use stated expected bytes instead of Git's own revert as the oracle (SC-002).
