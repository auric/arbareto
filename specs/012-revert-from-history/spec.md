# Feature Specification: Revert from History

**Feature Branch**: `012-revert-from-history`

**Feature Directory**: `specs/012-revert-from-history`

**Created**: 2026-11-25

**Status**: Shipped in 0.1.6; open verification tasks in tasks.md (status updated 2026-12-24)

**Input**: User description (2026-11-25): "Revert from History" as feature 012. In the History commit view, the user removes the change of one commit from selected files, hunks, or lines. The user can also reset selected files to their version before that commit. The result goes into the working files and the index. Inputs: the user decisions of 2026-11-25 and three reports of 2026-11-25 (local scratch). The reports are the Git Extensions research, the Arbareto facts, and the Git probes.

**Scope update** (2026-11-25): The user asked for the other items of the Git Extensions menu. Action 3, "Cherry-pick this commit's change", applies the change of the commit to selected files, hunks, or lines. Action 4, "Reset file to the version in this commit", gives selected files their version in the commit (Session 2026-11-25 (scope)).

## Clarifications

### Session 2026-11-25

The user gave these decisions on 2026-11-25.

- Q: What does a History revert make of the working file? → A: "Offer both, as two menu items". Action 1, "Revert this commit's change", removes only that commit's change to the file. Later commits' changes and local edits stay. When the change overlaps later or local changes, Arbareto refuses and changes nothing. Action 2, "Reset file to the version before this commit", gives the file its version in the parent. Later commits' changes and local edits to that file are lost (FR-010 to FR-028).
- Q: How much can the user revert at once? → A: "Files, hunks and selected lines". File rows of the commit's file list get both actions, with multi-select, a key, and a row menu. The History commit diff gets hunk actions and line selection, as the Changes diff has. Hunks and lines get only action 1 (FR-005, FR-029 to FR-033).
- Q: Where does the result go? → A: "Working files and the index, like Git Extensions". Arbareto stages the result at once (FR-013, FR-024).
- Q: Which confirmation rules apply? → A: The 008 rules of 2026-10-27 carry over. The user does not answer again. Arbareto always asks. Cancel has the first focus. Enter alone never runs the action. Arbareto keeps no backup (FR-007).
- Q: What stays out of scope? → A: Cherry pick changes, which is the forward direction. "Reset file to this commit's own version". A combined diff of a merge commit (Scope Boundaries). Superseded in part by Session 2026-11-25 (scope): Cherry pick changes and "Reset file to this commit's own version" are now in scope. The combined diff stays out of scope.

### Session 2026-11-25 (plan)

The plan design and the main-session decisions of 2026-11-25 changed these lines. The user approved the Shift+R key through the defaults list of Session 2026-11-25 (scope), not through a board. Only the texts that boards 1 to 9 show are approved. plan.md D11 lists the approved texts and the texts that wait for the user's review (Session 2026-11-25 (analyze)).

- Shift+R opens the action 2 review in the History file list (main-session decision 3). "Action 2 has no key" is gone (Scope Boundaries, User Story 2, FR-028, FR-045, SC-010, Defaults).
- A renamed file with unstaged changes at its new path refuses action 1 with `unstaged-changes` (main-session decision 6). A new path without an index entry refuses with `not-tracked` (FR-018).
- A modified file without an index entry now refuses action 1 with `not-tracked`, not as an overlap. A modified file with an index entry and no working file still refuses as an overlap (Edge Cases, FR-018).
- A listing without the parent refuses the review with the reason `shallow` and its text (FR-004, Edge Cases).
- A `merge` attribute refuses actions 1 and 3, and hunks and lines in both directions, only when a real merge is needed. The exact shortcuts run first (FR-050, Session 2026-11-25 (analyze), item 13). A `merge.renormalize` value of true refuses the same actions (FR-051, main-session decision 2).
- A file with unstaged changes and the `ident` attribute refuses action 1 with `ident` (FR-014). Files without edits keep the `ident` support.
- Action 1 deletes an added file only up to 1 MiB, because the delete binds a digest only up to 1 MiB. A larger file refuses with the size reason (FR-016).
- The binary refusal of FR-019 becomes the `cannot-merge` text. Git's exit code 255 does not tell a binary file from another merge error. Superseded by Session 2026-11-25 (analyze): a binary file gets the approved mockup text again, from Git's diff output.
- New refusal texts: several files without the change (FR-015), `not-tracked` (FR-018), `unstaged-changes` for a rename (FR-018), `nested-repository` (FR-036), `shallow` (FR-004), `merge-attribute` (FR-050), `merge-renormalize` (FR-051), and the line texts for added, deleted, and renamed files (FR-032).
- A deleted file whose tracked file already equals the parent's version is no overlap. FR-015 applies (FR-017).
- In a multi-file action 1, a file without a change gets no write. The action refuses only when no file changes (FR-015).
- The success texts get one-file forms (FR-041).
- SC-006 covers FR-050 and FR-051. The Assumptions name the 005 permanent delete for deletes.
- SC-010 gets the plan budget proposals. The user fixes them before the measurement (tasks.md T043).
- The project brief and the earlier specs get "Superseded in part by 012" notes (Supersedes).

### Session 2026-11-25 (scope)

The user gave these answers on 2026-11-25.

- Q: Does the user accept the mockup of tasks.md T004? → A: "i am ok with design". This approves boards 1 to 9 of the mockup, in the light theme only. In the same reply, the user accepted the defaults list of the main-session message: R and Shift+R; action 2 deletes the files that the commit added; the all-or-nothing rule for several files; adjacent lines count as overlap; commits outside the current branch stay allowed; the "Copy path" item of the row menu; and the action 2 body text. No board shows Shift+R. Shift+R is approved through that list. The texts that no board shows stay pending the user's review (plan.md D11).
- Q: Why does the feature hold only the revert direction? → The user asked: "why you implemented only revert? we could implement the rest of the features from the menu?" This adds action 3, "Cherry-pick this commit's change", for files, hunks, and lines. It also adds action 4, "Reset file to the version in this commit", for files. This answer supersedes the Q5 answer of Session 2026-11-25 for these two items. The combined diff of a merge commit stays out of scope.

The main session decided these points on 2026-11-25. They are decisions, not user answers ("scope decisions 1 to 8").

1. Action 4 on a renamed file writes only the new path. The old path stays unchanged. This never removes a file without a write of the commit's content (FR-064).
2. The close prompt shows "Revert files" or "Revert lines" during an action 3, action 4, or forward line run (contract Δ2).
3. S opens the action 3 review, and Shift+S opens the action 4 review, in the History file list. S in the History diff opens the forward review of the selected lines or hunk. Git Extensions uses S for forward lines on a commit diff (FR-066). Confirmed by the user on 2026-12-04 ("do recommendations").
4. The action 3 modal states "This commit is already in the history of the current branch." when the commit is in the history of HEAD (FR-061).
5. Action 2 gets the action 4 no-write rule. A path that already equals the parent's version gets no write. A set without a write refuses `nothing-to-revert` (FR-024).
6. Action 1 treats an already reverted rename as a no-op (FR-018). A merged index entry keeps the current index mode (FR-052).
7. The work runs in this order: the documents and the contracts, then WP2, WP3, WP5, WP6, and WP7 (tasks.md).
8. The approved mockup is light-only. The dark, forced-colors, and full-menu boards are a follow-up, not an approval gate (tasks.md T066).

The user has not seen the texts of actions 3 and 4, of the forward hunks and lines, of the action 2 no-write refusal, and of the new limit text. They stay pending the user's review. The revert-direction texts that no board shows also stay pending (plan.md D11, "Not shown (pending the user's review)"). research.md R6 gives the state of each forward Git claim.

Superseded: Session 2026-12-03 (texts) approved every text. plan.md D11 holds them.

### Session 2026-11-25 (analyze)

The analyze pass of tasks.md T055 found gaps. The main session decided these points on 2026-11-25. They are decisions, not user answers.

1. FR-019: a binary file gets the approved board text "<file> is a binary file that changed after this commit. Use Reset file to the version before this commit." A refused merge on a file that Git's diff marks as binary gets this text. The `binary` flag of the History file read comes from the same Git output (plan.md D7). Every other merge error keeps the `cannot-merge` text. The text shows as a review refusal in the status bar, never as a menu reason. Item 9 adds the `diff` attribute condition. Superseded (2026-12-03): the text now contains "Arbareto changed nothing.". FR-019 and Session 2026-12-03 (texts) give the current text.
2. The approval covers boards 1 to 9 and the defaults list of the same reply (Session 2026-11-25 (scope)). plan.md D11 splits the texts into "Shown on boards 1 to 9 (approved)" and "Not shown (pending the user's review)". Tasks.md T066 presents the pending texts.
3. FR-022a defines the "Copy path" item: one item without a key, the focused row path, the new path of a rename, and one path per line for several marked rows.
4. FR-004 names each modal that states the history fact. The forward hunk and line modals follow the action 3 rule. The main session confirmed this point in the second analyze round.
5. FR-016 refuses an added file without an index entry and with a file on disk with the 008 `untracked` reason.
6. FR-032 and FR-062: the hunk items stay visible and show disabled with their reason.
7. FR-045 gives S, Shift+R, and Shift+S on a folder row their own folder texts (pending the user's review). The main session confirmed this point in the second analyze round, with the texts of item 11 below. Approved by the user on 2026-12-03 (Session 2026-12-03 (texts)).

The second analyze round of 2026-11-25 found more gaps. The main session decided these points on 2026-11-25. They are decisions, not user answers.

8. FR-022a reuses `useCopy` and the "Copy path" label of the Changes row menu. The join of several marked paths is new behavior. On a folder row, "Copy path" copies the folder's own path, as the Changes menu does, and ignores the marks. Marks hold only file rows. On a marked file row, "Copy path" copies the same set that the destructive items of that menu act on. On a folder row, the destructive items show as disabled with the FR-045 folder reason.
9. FR-019: the `binary` text needs two facts. Git's numstat record of the commit marks the file as binary, and the file has no `diff` attribute value (set, unset, or a driver name). Every other merge error keeps `cannot-merge`. A tasks.md T009 probe checks whether the `diff` attribute changes the numstat binary mark. Tasks.md T067 ran it on 2026-11-26: no row mislabels a file (research.md R7).
10. FR-059: action 3 mirrors the FR-019 rule with its own text "<file> is a binary file that differs from its version before this commit. Use Reset file to the version in this commit." (pending the user's review). Superseded (2026-12-03): the user approved the text with "Arbareto changed nothing.". FR-059 and Session 2026-12-03 (texts) give the current text.
11. FR-045 folder texts: R keeps the 008 text "Arbareto does not revert a folder. Select its files." S gets "Arbareto does not cherry-pick a folder. Select its files." Shift+R and Shift+S get "Arbareto does not reset a folder. Select its files." The new texts are pending the user's review (tasks.md T066). Approved by the user on 2026-12-03 (Session 2026-12-03 (texts)).
12. FR-034: a refusal of several files gives the 008 `files` list, the first 20 refused files in tree order, each with its reason.

The third analyze round of 2026-11-25 found more gaps. The main session decided these points on 2026-11-25. They are decisions, not user answers.

13. FR-019, FR-050, FR-059: the exact shortcuts run before the `merge-attribute` refusal. A shortcut runs no merge, so the `merge` attribute does not apply. `merge-attribute` refuses only when a real merge is needed. A file under `*.png binary` that is unchanged since the commit reverts or cherry-picks exactly. This supersedes the old position of `merge-attribute` in plan.md D7.
14. FR-022a: the marks apply only when the target row is one of 2 or more marked rows. Otherwise every item and every key acts on the target row alone. This covers "Copy path" and the four destructive items, as the 008 `revertSet` and the 005 `deleteSet` of the Changes list do. This supersedes the marked-set sentences of items 3 and 8.
15. FR-030 holds "Revert line…" for 1 selected line (pending the user's review).

### Session 2026-11-26

- Q: Does the user accept the budgets B1 to B8 of plan.md "Budgets"? → A: "Approve all as proposed". The budgets are fixed before any measurement (SC-010, tasks.md T043).

The fourth analyze round and the WP2 results of 2026-11-26 changed these points. They are main-session decisions, not user answers.

- FR-050: the line shortcut (the current content equals the parent's version for a revert, or the commit's version for a cherry-pick) refuses with FR-015 or FR-055 before the `merge` attribute refusal.
- A target path that is part of a staged rename outside the row's own old and new paths refuses as stale (Edge Cases, research.md R5). A staged rename that pairs exactly the row's old and new paths follows the rename rules (fifth analyze round). Actions 2 and 4 then follow their `R` rows and the no-write rule, so an already equal pair refuses `nothing-to-revert` (sixth analyze round).
- FR-039: a delete path whose index part is done and whose file keeps its reviewed bytes gives `unstaged-only` (fifth analyze round, data-model §9). A Cancel or a stop before the deletes gives no code. A stale earlier write that blocked the deletes gives the code `stale`. A delete that went out gives the code of its own reply (sixth analyze round).
- FR-051 stays: the Git oracle fixture with `merge.renormalize` gives another result than Git's own revert (research.md R7).

### Session 2026-11-26 (WP3 and WP5)

The WP3 and WP5 results of 2026-11-26 changed these points. They are main-session decisions, not user answers.

- FR-031: a partial line selection keeps the 004 `subHunk` order, the order of 008 "Revert lines". In a replaced block, the kept lines stay in the order of the hunk body (research.md R7 "WP3 findings").
- SC-007: a "Compare with" change between the review and the run gives `UNKNOWN_TARGET`, not `STALE_REVIEW`. The History refresh drops the reviewed listing (plan.md D2).
- FR-034: a `nested-repository` refusal refuses the whole set without a file list. The refused-file schema has no `nested-repository` reason. This is a known limit.
- FR-062: the forward `A` refusal comes from the listing status. The 004 line code stays unchanged, so Commit-view staging of intent-to-add files keeps working (FR-066).
- FR-042: the six actions never change refs, so the run end does not refresh History.
- The History actions bind the shown status read. Without a complete read, every action shows the 008 busy reason and sends no review (plan.md D10, tasks.md T029).
- FR-025, FR-026, FR-063: actions 2 and 4 delete files of any size. The general path list of FR-009 names a delete above 1 MiB, which binds only the size and the last-write time. This point is on the tasks.md T066 user-review list. Confirmed by the user on 2026-12-04 ("do recommendations").
- FR-022a: a collapsed folder keeps the marks of the rows that it hides, as the Changes list does (004 multi-select rule). R or S on a visible marked row acts on all marked rows.
- R, Shift+R, S, and Shift+S act only on a non-editable focus. Their IME evidence follows constitution 4.1.0 VI: no composition starts on that focus, and no control mutation applies (plan.md D13 item 18).

### Session 2026-12-01

- Q: Which line item does the hunk "More actions" group show for a selection of context lines only (tasks.md T073)? → A: Hide the line item. A selection of context lines only gets no line item (FR-030, FR-062; research.md R7 "User decisions (2026-12-01)").

### Session 2026-12-03

- Q: How does SC-010 B7 judge the retained memory after a missed run in one session (tasks.md T095)? → A: "do your recommendations", option A, an explicit product trade-off under constitution VII. The median of runs 1 to 10 keeps at most 32 MiB 30 s after a revert of 10,000 files, and no run keeps more than 64 MiB. The method, the windows, the run 0 bound, and the peak budgets do not change (SC-010; research.md R7 "User decisions (2026-12-03)").

### Session 2026-12-03 (texts)

- Q: Does the user approve the 012 texts of the T066 boards (tasks.md T066)? → A: "texts OK with your recommendations". Every text is approved with 9 changes: "Arbareto changed nothing." in each Git-state refusal, the action word in a mixed outcome, the action kind in the refusal heading, the folder row labels kept, the new action 4 text, one-file forms with "it", the next step of the `shallow` text, no double path in a refusal list, and the "already in the history" line kept (plan.md D11; research.md R7 "User decisions (2026-12-03)").

### Session 2026-12-04

- Q: Does the user approve the S and Shift+S keys of the T066 boards (tasks.md T066)? → A: "do recommendations". S opens action 3 and Shift+S opens action 4 in the History file list. S in the History diff opens the forward review of the selected lines or hunk (FR-066, scope decision 3).
- Q: Does the user approve the decision on deletes above 1 MiB (tasks.md T066)? → A: "do recommendations". Actions 2 and 4 delete files of any size. The general path list of FR-009 names each delete above 1 MiB, which binds only the size and the last-write time (FR-025, FR-063, decision 2026-11-26).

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
14. **Given** 4 marked rows: an added, a deleted, a renamed, and a modified file, each without overlap, and the focus on one of them. **When** I press R. **Then** one modal lists the 4 files with the lines for added, deleted, and renamed files. "Revert change" reverts all 4 in one action.
15. **Given** 3 marked rows, one is a submodule, and the focus is on one of them. **When** I press R. **Then** no modal opens, nothing changes, and the reason names the submodule row and its reason.
16. **Given** an open modal. **When** I press Enter or Escape, or select Cancel. **Then** the modal closes, nothing changes, and the focus returns to the file list.
17. **Given** an open modal. **When** another program changes login.ts, the index, or HEAD before I confirm. **Then** the run changes nothing. The result names the changed fact.
18. **Given** a merge, a rebase, or another unfinished operation, or unmerged entries. **When** I open the row menu. **Then** every action is unavailable with the 001 FR-016 reason.
19. **Given** the change of C2 in login.ts is already reverted. **When** I press R on login.ts again. **Then** no modal opens, and the reason states that login.ts does not hold this change.
20. **Given** the root commit, and its file readme.md is unchanged since. **When** I revert the change of the root commit in readme.md. **Then** the modal states that this commit added the file. "Revert change" deletes readme.md from the index and the disk.
21. **Given** a shallow clone, and a commit whose parent the clone does not hold. **When** I select the commit. **Then** the file list shows no file, as 005 FR-009 states, and no action is available. A review of such a listing refuses with "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again."

---

### User Story 2 - Reset files to the version before this commit (Priority: P1)

A developer selects one or more files in the commit's file list. The developer presses Shift+R, or selects "Reset file to the version before this commit…" in the row menu. A confirmation lists the files. It names each file whose local edits get lost. After the action, each file equals its parent version, in the index and in the working file.

**Why this priority**: When the change overlaps later work, action 1 refuses. The developer then needs a clear way to take the old file back. Git Extensions offers the same reset to the parent.

**Independent Test**: Reset files in disposable fixtures. The fixtures have later commits and staged and unstaged edits. They also have added, deleted, renamed, binary, CRLF, and Unicode-path files. On a copy, run Git's own restore of the same paths from the parent. The restore covers the index and the working tree. Compare the index and the working files with that copy. Check that no other path and no other index entry changes.

**Acceptance Scenarios**:

1. **Given** 2 marked files, one has a staged edit and one has an unstaged edit, and the menu is on one of them. **When** I select "Reset 2 files to the version before this commit…" in the row menu. **Then** the modal "Reset 2 files to the version before C2?" opens with Cancel focused. It names both files as files whose staged or unstaged changes get lost. It states "You cannot undo this."
2. **Given** that modal. **When** I select "Reset files". **Then** each file equals its parent version in the index and on disk. The staged and unstaged edits are gone. The status bar states "Arbareto reset 2 files to the version before C2."
3. **Given** a file whose C2 change overlaps a later commit. **When** I reset it. **Then** it gets its parent version, and the later change to it is gone.
4. **Given** C2 added new.ts. **When** I reset it. **Then** new.ts leaves the index and the disk. The modal stated "1 of these files did not exist before this commit. Arbareto deletes it."
5. **Given** C2 deleted old.ts. **When** I reset it. **Then** old.ts comes back with its parent version.
6. **Given** C2 renamed a.ts to b.ts. **When** I reset that row. **Then** a.ts gets its parent version, and b.ts leaves the index and the disk. The modal names both paths.
7. **Given** a binary file or a file with CRLF line endings. **When** I reset it. **Then** its bytes equal Git's own restore from the parent on a copy.
8. **Given** a symbolic link or a submodule row. **When** I open its row menu. **Then** every action is unavailable with the reason.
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

A developer uses the four file actions, hunks, and lines in both directions in a WSL repository. Each written file keeps its mode bits.

**Why this priority**: Feature 001 promises WSL parity. Windows qualification comes first, so WSL follows the Windows stories.

**Independent Test**: On Ubuntu-26.04, run the fixtures of User Stories 1 to 3, 5, and 6 in an owned distro folder. Compare each result with Git's own commands on a copy in the same distro. Check the mode bits, the owner, and the link count of each written file.

**Acceptance Scenarios**:

1. **Given** a WSL file with the mode 0755, and a commit that changed its content. **When** I revert the change of the commit. **Then** the bytes equal Git's own revert on a copy, and the mode stays 0755.
2. **Given** a WSL file that another distro user owns. **When** I press R. **Then** the review refuses before any change with the 008 `owner` reason.
3. **Given** a WSL repository with `core.sharedRepository` set. **When** I press R. **Then** the action is unavailable with the 001 shared-repository reason.

---

### User Story 5 - Cherry-pick this commit's change in files, hunks, and lines (Priority: P2)

A developer selects files in the commit's file list and presses S. A confirmation lists the files. After the action, each file holds the change of this commit in addition to its current content. In the History diff, S applies a selected hunk or selected lines in the same way.

**Why this priority**: A developer often needs one fix from another branch in some files only. Git Extensions offers "Cherry pick changes" and "Stage selected line(s)" on a commit diff.

**Independent Test**: In disposable fixtures, HEAD is on a branch from the parent with distant later edits, and the commit is on a side branch. For a file without local edits, run `git cherry-pick --no-commit` of the commit on a clean copy. Compare the index and the working file with that copy. For dirty fixtures and renames, compare with stated bytes. Check that no other path changes.

**Acceptance Scenarios**:

1. **Given** commit C5 on another branch that changed line 5 of login.ts, and the file list has focus on login.ts. **When** I press S. **Then** the modal "Cherry-pick the change of C5 to login.ts?" opens, and Cancel has the focus. "Cherry-pick change" applies the change of line 5 to the index and the working file. Other changes and local edits stay.
2. **Given** a local edit or a later change on line 4, 5, or 6 of login.ts. **When** I press S. **Then** no modal opens, nothing changes, and the reason names the overlap.
3. **Given** C5 added new.ts, and the path is free. **When** I cherry-pick it. **Then** new.ts gets its C5 version in the index and on disk.
4. **Given** C5 deleted old.ts, and old.ts still equals its parent version. **When** I cherry-pick it. **Then** old.ts leaves the index and the disk.
5. **Given** login.ts already holds the change of C5. **When** I press S. **Then** no modal opens, and the reason states that login.ts already holds this change.
6. **Given** the History diff of login.ts with 2 hunks, and the first hunk selected. **When** I press S. **Then** the modal "Cherry-pick this hunk of C5 to login.ts?" opens. "Cherry-pick hunk" applies only that hunk.
7. **Given** the diff of a file that C5 added, deleted, or renamed. **When** I press S. **Then** no modal opens, and the reason points to the whole-file action.
8. **Given** a commit that is already in the history of the current branch, and a later commit removed its change from login.ts. **When** I press S. **Then** the modal states "This commit is already in the history of the current branch."

---

### User Story 6 - Reset files to the version in this commit (Priority: P2)

A developer selects files in the commit's file list and presses Shift+S, or selects "Reset file to the version in this commit…" in the row menu. A confirmation lists the files and names each file whose local edits get lost. After the action, each file equals its version in the commit, in the index and in the working file.

**Why this priority**: When action 3 refuses an overlap, the developer needs a clear way to take the commit's version. Git Extensions offers "Reset file(s) to" the selected revision.

**Independent Test**: Reset files in disposable fixtures with later commits and local edits. On a copy, run `git checkout C -- <path>` for modified and added files, and `git restore --source=C --staged --worktree -- <path>` for deleted files. Compare the index and the working files with that copy. Check that the old path of a rename and every other path stay unchanged.

**Acceptance Scenarios**:

1. **Given** 2 marked files with local edits, and the focus is on one of them. **When** I press Shift+S. **Then** the modal "Reset 2 files to the version in C5?" opens with Cancel focused. It names both files as files whose staged or unstaged changes get lost.
2. **Given** that modal. **When** I select "Reset files". **Then** each file equals its C5 version in the index and on disk. The status bar states "Arbareto reset 2 files to the version in C5."
3. **Given** C5 deleted old.ts. **When** I reset it. **Then** old.ts leaves the index and the disk.
4. **Given** C5 renamed a.ts to b.ts. **When** I reset that row. **Then** b.ts gets its C5 version, and a.ts stays unchanged.
5. **Given** every selected file already equals its C5 version. **When** I press Shift+S. **Then** no modal opens, and the reason states that the files already equal their version in this commit.

---

### Edge Cases

- The commit is the root commit. Feature 005 compares it with an empty tree, so every file is added. Every file action follows the added-file rules (FR-016, FR-026, FR-056, FR-063).
- The clone is shallow, and it lacks the parent. The file list shows no file (005 FR-009), so no action is available. A review of such a listing refuses with the reason `shallow` (FR-004). A parent object that is missing for another reason refuses with the 001 missing-object remedy.
- The commit is not in the history of the current branch. Every action stays available. The modals of actions 1, 2, and 4, and the revert hunk and line modals, add "This commit is not in the history of the current branch." (FR-004)
- The commit is already in the history of the current branch. Action 3 and forward hunks and lines stay available. Their modals add "This commit is already in the history of the current branch." (FR-004, FR-061)
- The user changes "Compare with" while the modal is open. The History refresh drops the reviewed listing, so the run refuses with `UNKNOWN_TARGET` and changes nothing.
- The user presses R, S, Shift+R, or Shift+S in the History file list on a folder row. Nothing changes, and the FR-045 folder reason shows. R states "Arbareto does not revert a folder. Select its files." S states "Arbareto does not cherry-pick a folder. Select its files." Shift+R and Shift+S state "Arbareto does not reset a folder. Select its files."
- The user holds R, Shift+R, S, or Shift+S. The key repeat opens at most one modal, and no repeat confirms it.
- The user presses R, Shift+R, S, or Shift+S during an IME composition or in an editable field. Nothing happens.
- The confirmation stays open for more than 60 seconds. The review expires, and the run changes nothing (008 FR-011).
- The selected lines include Git's marker "No newline at end of file". Only the whole hunk can revert (008 FR-013).
- A change of the commit removed only the final newline, or added it. Action 1 gives back the parent's form exactly.
- A later commit inserted lines above the change, so the change moved. Action 1 still finds it, as Git's own revert does.
- The file has the `ident` attribute or a line-ending conversion. The result bytes equal Git's own revert on a clean copy. A file with the `ident` attribute and unstaged changes refuses action 1 with the 008 `ident` reason (FR-014).
- The file has a `merge` attribute, or the configuration sets `merge.renormalize` to true. Actions 1 and 3, and hunks and lines in both directions, refuse (FR-050, FR-051, FR-060). The `merge` attribute refuses only when a real merge is needed (FR-050). Actions 2 and 4 stay available.
- The file has a filter driver, Git LFS, or other attribute values in the working files than in the index. Every action refuses with the 008 reasons `filter`, `LFS`, or `attributes`.
- The path has the skip-worktree or assume-unchanged flag. Every action refuses with the 001 `index-flag` reason. An intent-to-add entry also refuses `index-flag` (001 contract §3, 013 T097).
- The current index entry or working file at the path is a link, a junction, a folder, or a submodule. Every action refuses with the 008 reason.
- The commit changes only the mode, or changes the type. Every action refuses with the 001 `mode` or `type` reason.
- A file is above the 001 comparison bounds. Actions 1 and 3, and hunks and lines in both directions, refuse with the size reason. Actions 2 and 4 stay available (FR-060).
- The current content already holds the change of the commit. Action 3 refuses with "already holds this change" and does not report a success (FR-055).
- A later commit on the current branch renamed the file. Action 3 does not follow the rename and refuses with `not-tracked` (FR-058).
- The selection holds more files than the 004 multi-file limit (10,000). The action is unavailable with the limit stated.
- A file that the commit modified has no index entry now. Action 1 refuses with "<file> is not in the index now. Arbareto changed nothing." Arbareto does not follow later renames. A file that the commit modified has an index entry but no working file. Action 1 refuses as an overlap. In both cases, action 2 restores the parent version, and the modal names the file. When an untracked or ignored file stands at the path, action 2 refuses with FR-036.
- C2 deleted a file, and a tracked file exists at the path now. Action 1 refuses. Action 2 replaces it, and the modal names it as a file whose content gets lost.
- A target path is part of a staged rename outside the row's own old and new paths. Every action refuses it as stale, and nothing changes. This is a known limit (research.md R5). A staged rename that pairs exactly the row's old and new paths follows the rename rules of FR-018 and FR-058. Actions 2 and 4 follow their rename rows and the no-write rule (FR-024, FR-065). An uncommitted revert, cherry-pick, or reset of that rename gives such a pair. An already reverted or applied rename then refuses with FR-015 or FR-055. An already equal pair refuses action 2 or 4 with `nothing-to-revert`.
- The index lock exists at the review or at the start of the run. Every action refuses with the 001 lock guidance.
- A working-file write stops after the index part. The index part stays, and the result names the exact state of each file (FR-039).
- Another program holds the file open without write sharing. The file stays unchanged, and the result shows the 008 FR-041 text.
- The application ends during a write. Each target holds its old bytes or its new bytes, never a part.

## Requirements *(mandatory)*

### Scope Boundaries

Include four file actions on rows of the History commit file list: "Revert this commit's change" (action 1), "Reset file to the version before this commit" (action 2), "Cherry-pick this commit's change" (action 3), and "Reset file to the version in this commit" (action 4). Include multi-select, the keys R, Shift+R, S, and Shift+S, and the row menu for these rows. Include "Revert hunk", "Revert lines", "Cherry-pick hunk", and "Cherry-pick lines" in the History commit diff, for actions 1 and 3 only. Include their reviews, confirmations, refusals, results, and WSL parity.

Exclude a reset to any revision other than the selected parent or the commit itself. Exclude a combined diff of a merge commit. Exclude a backup, an undo, and a Recycle Bin copy of the lost content. Exclude a revert of a folder, a submodule, a symbolic link, a mode change, and a type change. Exclude a revert or a cherry-pick that writes a commit: feature 010 "Revert commit…" and "Cherry-pick commit…" cover the whole commit. Exclude stage and unstage actions in the History diff. Exclude the Linux qualification (feature 009).

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. These are exact parses of machine-readable Git output and Git exit codes that the Git documentation defines for that command. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome.

### Dependencies

- Feature 001 provides the read gate, the operation registry with Cancel, and the mutation block (FR-015, FR-016). It also provides the outcome reconciliation (FR-023), the comparison bounds, and the WSL rules.
- Feature 004 provides multi-select (FR-034) and the one-step index update for several files (FR-038). It also provides the multi-file limit (FR-040) and the line selection rules (FR-043, FR-044).
- Feature 005 provides the History commit view with its file list and "Compare with" (FR-008). It also provides the root and shallow rules (FR-009), the list bound (FR-012), and the tree order (FR-015).
- Feature 008 provides the confirmation modal (FR-008), the review lifetime (FR-011), and the write safety rules (FR-032 to FR-037). It also provides the refusal reasons (FR-038), the result texts (FR-041), and the WSL write rules (FR-043, FR-044).
- Feature 010 provides the commit menu. Its "Revert commit…" and "Cherry-pick commit…" items stay the whole-commit actions.

### Supersedes

This feature changes these texts for builds that include it. Since 2026-11-25, each earlier line carries a short "Superseded in part by 012" note at its end (plan.md D14). The rest of each earlier text stays unchanged.

- **005 spec.md:338**: The exclusion "Reset file to a revision" goes for the parent of the selected commit and for the commit itself. A reset to any other revision stays excluded. The exclusion of a combined diff of a merge commit stays. Since the scope session of 2026-11-25, the earlier note "Reset to this commit's own version stays excluded" is wrong, and tasks.md T054 changes it.
- **005 FR-014** (spec.md:391): "The History diff MUST hold no stage, unstage, or hunk action." The History diff gets "Revert hunk", "Revert lines", "Cherry-pick hunk", and "Cherry-pick lines". Stage and unstage actions stay excluded.
- **008 spec.md:33** (Clarification "History offers no revert"): History offers the actions of this feature.
- **008 spec.md:161** (edge case "R in the History commit diff does nothing"): R opens the review of the selected hunk or lines.
- **008 spec.md:193** (scope exclusions "a revert to another revision" and "any revert action in History"): Both exclusions go for the actions of this feature. The 008 actions stay out of History.
- **008 FR-006** (spec.md:229): "History, the History commit diff, and the commit details MUST NOT offer one." The History file list and the History diff offer the actions of this feature. The commit details offer none.

These texts stay unchanged:

- **010 spec.md:169** excludes `--no-commit` for the whole-commit "Revert commit…" item. This feature adds no option to that item or to "Cherry-pick commit…", so the two do not conflict.
- **Project brief, docs/project-brief.md:49 and :54** place cherry-pick, revert and reset variants, and historical file viewing in the power-user release. The rows keep their phase. Each row gets a "Superseded in part by 012" note for the 012 actions (plan.md D14). Tasks.md T054 adds actions 3 and 4 to the notes of 005 spec.md:338, 008 spec.md:193, 008 contracts/operations.md:28, and the two brief rows.

### Functional Requirements

#### Common rules

- **FR-001**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read. The application MUST NOT classify any result by Git's message text.
- **FR-002**: Each action MUST count as a mutation for 001 FR-015, FR-016, FR-023, and FR-024. During a merge, a rebase, or another unfinished operation, every action MUST be unavailable. The same applies with unmerged entries. The reason MUST be the 001 FR-016 reason.
- **FR-003**: An action MUST run no repository program. This covers hooks, filter drivers, textconv drivers, external diffs, and a `core.fsmonitor` command. It MUST NOT need trust approval. It MUST NOT download objects. A missing object MUST refuse the action before any change.
- **FR-004**: The commit and the parent MUST come from the History read and from "Compare with", never from the renderer alone. The parent MUST be the parent that "Compare with" shows when the review starts. A root commit MUST use the empty tree as its parent (005 FR-009), so every file counts as added. A missing parent MUST leave no action available. A review of a listing without the parent MUST refuse with the reason `shallow` and the text "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again." When the commit is not in the history of HEAD, every action MUST stay available. The modals of actions 1, 2, and 4, the revert hunk modal, and the revert line modal MUST then add "This commit is not in the history of the current branch." The action 3 modal, the forward hunk modal, and the forward line modal MUST NOT add this line. They add the FR-061 line "This commit is already in the history of the current branch." when the commit is in the history of HEAD. Git's ancestry check decides this fact by its exit code.
- **FR-005**: Only the History commit file list and the History commit diff MUST offer the four file actions and the hunk and line actions in both directions. The commit details and the Commit view MUST NOT offer them.

#### Review, confirmation, and run

- **FR-006**: Each action MUST have a review step and a run step. The review MUST bind every fact that the action uses. These facts are the commit, the parent, HEAD, and the operation state. They also cover the index entry, the working-file facts, and the attributes of each touched path. The review MUST fix each new index entry and each new working file, or the absence of the path. The review MUST end before the confirmation opens. A refused review MUST show its reason, and no modal opens.
- **FR-007**: Each action MUST ask in the 008 modal, every time (008 FR-008). Cancel MUST have the first focus. The modal MUST have no default button and no access key for its run button. Enter with Cancel focused, Escape, and a close MUST cancel. R, Shift+R, S, and Shift+S and their repeats MUST NOT confirm. Every modal MUST state "You cannot undo this." Arbareto MUST keep no backup.
- **FR-008**: The run MUST use its review once. It MUST check the bound facts again before the index update and before each working-file write. A difference MUST stop that part before it starts, and the result MUST name the changed fact. A review MUST expire after 60 s (008 FR-011).
- **FR-009**: A file confirmation MUST list the first 20 paths in the 005 tree order. It MUST state "and <m> more files." for the rest. Each path MUST show as untrusted plain text, under the 001 path display rules. The modal MUST name the commit by its short ID. For a merge commit, it MUST also name the parent as "Parent <i> <short ID>".

#### Action 1: Revert this commit's change

- **FR-010**: Action 1 MUST remove exactly the commit's change of each path from the current content. Every later change and every local edit that does not overlap MUST stay.
- **FR-011**: Overlap MUST mean that Git's three-way file merge reports a conflict. The merge takes the current content, the commit's version as the base, and the parent's version as the other side. A change on a directly adjacent line MUST count as overlap. One unchanged line between two changes is enough to keep them apart.
- **FR-012**: Action 1 MUST refuse before any change when any touched path overlaps. This applies to the index side and to the working side. The reason MUST state "<file> has later changes or local edits at or next to this change. Arbareto changed nothing. Use Reset file to the version before this commit, or edit the file by hand."
- **FR-013**: Action 1 MUST remove the commit's change from the index entry and from the working file, separately. A staged edit MUST stay staged. An unstaged edit MUST stay unstaged. The revert itself MUST be staged. This differs on purpose from 008 FR-016, which refuses staged lines with unstaged changes.
- **FR-014**: Take a file without staged or unstaged edits. Run Git's own revert of the commit on a clean copy, without a commit. The action 1 result for that path MUST equal that copy. This MUST hold for every line-ending conversion and for the `ident` attribute. A file with the `ident` attribute and unstaged changes MUST refuse with the 008 `ident` reason, because its working form names no blob.
- **FR-015**: When the current content already equals the result, action 1 MUST refuse before any change. The reason MUST state "<file> does not hold this change. Arbareto changed nothing." For several files, it MUST state "The files do not hold this commit's change. Arbareto changed nothing." A multi-file action refuses only when no file of the set changes. A file of the set without a change gets no write.
- **FR-016**: For a file that the commit added, action 1 MUST delete the index entry and the working file. The index entry MUST equal the commit's version. Git's check-in form of the working file MUST also equal it: the status shows no worktree change. The working file MUST be at most 1 MiB, because the delete binds a digest only up to 1 MiB. A larger file MUST refuse with the size reason. A file without an index entry and with a file on disk MUST refuse with the 008 `untracked` reason. Otherwise, action 1 MUST refuse with "<file> changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit." A file that is absent from the index and the working tree falls under FR-015.
- **FR-017**: For a file that the commit deleted, action 1 MUST restore the parent's version. The index and the working tree both get it. The path MUST be absent from both. A tracked file at the path MUST refuse as an overlap. A tracked file that already equals the parent's version, in the index and with no worktree change, falls under FR-015. Any other object at the path MUST refuse with FR-036.
- **FR-018**: For a renamed file, action 1 MUST move the content back to the old path. The new path's current content MUST pass FR-011 against the commit's new-path version and the parent's old-path version. The old path MUST then get that result, and the new path MUST leave the index and the working tree. The old path MUST be absent before the action, else FR-017 and FR-036 apply. The new path MUST have no unstaged change, else action 1 MUST refuse with "<file> has unstaged changes. Arbareto does not move a renamed file with unstaged changes. Arbareto changed nothing." A new path without an index entry MUST refuse with "<file> is not in the index now. Arbareto changed nothing." Arbareto does not follow later renames. A rename that is already reverted is a no-op for FR-015: the new path is absent from the index and the disk, and the old path equals the parent's version with no worktree change (scope decision 6).
- **FR-019**: For a binary file, action 1 MUST run only when the current content equals the commit's version byte for byte. The file then MUST get the parent's version exactly. This shortcut and the "no change" shortcut (current content equal to the parent's version) run no merge. They run before the FR-050 refusal, so a `merge` attribute does not refuse them. Every other binary case MUST refuse, because Git's three-way file merge refuses binary content. When the merge refuses, Git's numstat record of the commit marks the file as binary, and the file has no `diff` attribute value (set, unset, or a driver name), the reason MUST be the 001 `binary` reason with the text "<file> is a binary file that changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit." (approved board text). plan.md D7 names the Git fact. The refusal MUST show in the status bar as a review refusal, never as a menu reason. Every other merge error MUST refuse with `cannot-merge` and "Git cannot merge the later changes in <file>. Arbareto changed nothing. Use Reset file to the version before this commit.", because Git's exit code does not tell these errors apart.
- **FR-020**: Action 1 MUST refuse a file with a `working-tree-encoding` attribute with the 001 `encoding` reason. Action 2 stays available for it.
- **FR-021**: Action 1 MUST stay within the 001 comparison bounds for each compared version and for the working file. Above them, it MUST refuse with the size reason.
- **FR-022**: In the file list, R MUST open the action 1 review of the FR-022a target set. The focused row is the target. The row menu MUST hold a "Copy path" group first (FR-022a), then a separate destructive group (approved board). The destructive group MUST hold these items in this order: "Revert this commit's change…" (R), or "Revert this commit's change in <n> files…" (R); the action 3 item (FR-061); the action 2 item (FR-028); the action 4 item (FR-065). Superseded in part by 014 (2026-11-25): H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031). Superseded in part by 026 (2026-12-10): the row menu also has "Find in files…" after "Find file…" (026 FR-002).
- **FR-022a**: The "Copy path" group MUST hold one non-destructive item "Copy path", without a key. Target set rule: the marks MUST apply only when the target row is one of 2 or more marked rows. Otherwise every item and every key MUST act on the target row alone. The target row is the row of the menu. For a key, it is the focused row. The rule covers "Copy path", the four destructive items, and R, Shift+R, S, and Shift+S. The 008 `revertSet` and the 005 `deleteSet` of the Changes list use the same rule. The "<n> files" labels and the modal titles count the target set. "Copy path" MUST copy one path per row of the target set as plain text, joined with "\n", in the 005 tree order. A rename row MUST copy its new path. Marks hold only file rows, so a folder row is never a marked row. On a folder row, "Copy path" MUST copy the folder's own path, as the Changes row menu does. On a folder row, the destructive items MUST show as disabled with the FR-045 folder reason. The item MUST reuse `useCopy` and the "Copy path" label of the Changes row menu. The join of several marked paths is new behavior. A collapsed folder MUST keep the marks of the rows that it hides, as the Changes list does (004 multi-select rule). R or S on a visible marked row MUST also act on the hidden marked rows, and the modal path list MUST show them all. Feature 013 replaces this item with its "Copy path(s) ▸" submenu. Superseded in part by 014 (2026-11-25): H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031).
- **FR-023**: The action 1 modal texts MUST be as follows. Title "Revert the change of <commit> in <n> files?", or "… in <file>?" for one file. Text "Arbareto removes this commit's change from each file, in the index and in the working file. Later changes and local edits stay. Arbareto stages the result." Button "Revert change". Added lines, when they apply: "This commit added <k> of these files. Arbareto deletes them.", "This commit deleted <k> of these files. Arbareto restores them.", and "This commit renamed <k> of these files. Arbareto moves them back to their old paths." For <k> equal to 1, each line uses its one-file form (plan.md D11), for example "This commit added 1 of these files. Arbareto deletes it."

#### Action 2: Reset file to the version before this commit

- **FR-024**: Action 2 MUST give each path its parent version, in the index and in the working tree. The bytes MUST equal Git's own restore of the path from the parent on a copy. Staged edits, unstaged edits, and later changes of these paths are lost. A path that already equals its parent version, in the index and in the working tree, MUST get no write. When no path of the set needs a write, action 2 MUST refuse with `nothing-to-revert` and the text "<file> already equals its version before this commit. Arbareto changed nothing.", or "The files already equal their version before this commit. Arbareto changed nothing." for several files (scope decision 5).
- **FR-025**: The modal MUST list each file whose index entry or working file differs from HEAD. The list heading MUST be "These files have staged or unstaged changes. They are lost:". The modal MUST also list each file whose current content differs from the commit's version. That heading MUST be "These files changed after this commit. The later changes are lost:". Each list follows FR-009. Action 2 deletes a file of any size. Above 1 MiB, the delete binds only the size and the last-write time. The general path list of FR-009 names these deletes (decision, pending the user's review, tasks.md T066). Confirmed by the user on 2026-12-04 ("do recommendations").
- **FR-026**: A path that the parent lacks MUST leave the index and the working tree. This covers a file that the commit added and the new path of a rename. The modal MUST state "<k> of these files did not exist before this commit. Arbareto deletes them." For <k> equal to 1, the line uses its one-file form (plan.md D11): "1 of these files did not exist before this commit. Arbareto deletes it." FR-025 gives the rule for a delete above 1 MiB.
- **FR-027**: A rename row MUST reset both paths. The old path gets its parent version, and the new path follows FR-026. The modal MUST name both paths.
- **FR-028**: Action 2 MUST support binary files, line-ending conversions, `ident`, and `working-tree-encoding`. It MUST have no size limit per file. The destructive group of FR-022 MUST also hold "Reset file to the version before this commit…". For several files, the item is "Reset <n> files to the version before this commit…". Its key is Shift+R in the History file list (approved through the defaults list, Session 2026-11-25 (scope)). The modal title MUST be "Reset <n> files to the version before <commit>?". For one file, it is "Reset <file> to the version before <commit>?". The text MUST be "Arbareto sets each file to its version before this commit, in the index and in the working file." The button MUST be "Reset files", or "Reset file" for one file.

#### Hunks and lines

- **FR-029**: The History commit diff MUST offer line selection by the 004 rules (004 FR-043, FR-044). With the diff focused, R MUST open the action 1 review of the selected lines. Without a line selection, R MUST open the review of the selected hunk. Without either, R MUST change nothing and show "No hunk is selected.". S MUST act in the same way for the forward review (FR-062).
- **FR-030**: Each hunk MUST offer a "More actions" menu with a separate destructive group. The group MUST hold "Revert hunk…" (R). With selected lines in that hunk, it MUST also hold "Revert <n> lines…" (R), or "Revert line…" (R) for 1 selected line. A selection of context lines only MUST get no line item (Session 2026-12-01, tasks.md T073). The group MUST then hold the forward items of FR-062. The diff MUST NOT offer action 2 or action 4 for a hunk or lines. Superseded in part by 016 (2026-12-10): Revert and cherry-pick of hunks and lines are unavailable in a non-default view (016 FR-020).
- **FR-031**: A hunk or line revert MUST remove only the selected part of the commit's change. A selected added line MUST go. A selected removed line MUST come back. The 004 line rule sets the byte order, as 008 "Revert lines" does. In a replaced block, the result keeps the hunk body order: the old-side lines of the block come before its new-side lines. Example: the commit replaced lines 5 to 7 with c5 to c7. A revert of line 6 gives "line 6, c5, c7". A cherry-pick of line 6 gives "line 5, line 7, c6". Every unselected change MUST stay. FR-010 to FR-013 and FR-015 apply to the selected part.
- **FR-032**: Hunks and lines MUST be unavailable for a binary file, a link, a submodule, and a mode or type change. They MUST also be unavailable for a file that the commit added, deleted, or renamed. The hunk items MUST stay in the "More actions" group, show as disabled, and state the reason. The reason MUST point to the file action. The 008 line reasons MUST apply. They cover only context lines, lines of two hunks, and the "No newline at end of file" marker. The texts MUST be "Arbareto does not revert lines of a file that this commit added. Revert the whole file.", "… that this commit deleted. …", and "… that this commit renamed. …". Hunks and lines MUST stay within the 001 comparison bounds, as FR-021 states. FR-062 gives the forward rules and texts. Superseded in part by 016 (2026-12-10): Revert and cherry-pick of hunks and lines are unavailable in a non-default view (016 FR-020).
- **FR-033**: The hunk modal MUST have the title "Revert this hunk of <commit> in <file>?" and the button "Revert hunk". The line modal MUST have the title "Revert <n> lines of <commit> in <file>?" and the button "Revert lines". The text MUST be "Arbareto removes this change from the index and from the working file. Later changes and local edits stay." With <n> equal to 1, the texts MUST use "1 line" and "Revert line".

#### Several files

- **FR-034**: A multi-file action MUST be all-or-nothing at the review. One refused file MUST refuse the whole action. The refusal MUST give the 008 `files` list: the first 20 refused files in the 005 tree order, each with its reason, and the count of the other refused files. The top-level reason MUST be the reason of the first refused file. Known limit: a `nested-repository` refusal refuses the whole set without the `files` list, because the refused-file schema has no such reason. One action MUST cover at most the 004 multi-file limit, with "Arbareto changes at most 10,000 files at a time. Select fewer files." above it. This text holds for all four file actions.
- **FR-035**: A multi-file action MUST update the index in one step for all its files, or change nothing (004 FR-038). Then it MUST write or delete each working file in its own atomic step.

#### Refusals

- **FR-036**: This rule covers every path that an action writes or deletes. When the path has no index entry, nothing may exist at it on disk. An untracked file, an ignored file, a folder, or a nested repository MUST refuse. A name that differs only in letter case MUST also refuse. The reason MUST state "Something that Git does not track exists at <path>. Arbareto changed nothing." For an absent target, a `.git` name in an existing parent folder MUST refuse with "A folder on the path of <file> holds another Git repository. Arbareto does not write into it. Arbareto changed nothing."
- **FR-037**: Every action MUST refuse a link, a submodule, a mode change, and a type change. This applies to the commit and to the current content. The reason MUST use the 001 support text. Every action MUST refuse a path with a filter driver or Git LFS, with the 001 `filter` or `LFS` reason. They MUST refuse a path with the skip-worktree or assume-unchanged flag, with the 001 `index-flag` reason. The 008 FR-038 reasons MUST also apply. They cover file facts, attributes, the index lock, the index read, and WSL. On WSL, every action MUST refuse with `shared-repository` when any scope sets `core.sharedRepository`. Each refusal MUST change nothing.
- **FR-050**: Actions 1 and 3, and hunks and lines in both directions, MUST refuse a path whose `merge` attribute has any value other than unspecified, in the working files or in the index. This covers `merge`, `-merge`, and `merge=<driver>`. Git's three-way file merge ignores the attribute, so the result could differ from Git's own revert or cherry-pick. The refusal MUST apply only when a real merge is needed: at least one side of the path, the index or the working file, needs Git's three-way file merge. The exact shortcuts of FR-019 and FR-059, and the "no change" shortcut, run first and run no merge. For hunks and lines, a current content equal to the parent's version (revert) or to the commit's version (cherry-pick) refuses with FR-015 or FR-055 before this refusal. Example: a file under `*.png binary` that is unchanged since the commit reverts or cherry-picks exactly. The same file with a later change refuses with `merge-attribute`. The reason MUST state "<file> has a merge attribute. Arbareto changed nothing. Use git revert in a terminal." For action 3 and forward hunks and lines, it MUST state "… Use git cherry-pick in a terminal." Actions 2 and 4 stay available.
- **FR-051**: Actions 1 and 3, and hunks and lines in both directions, MUST refuse when the repository configuration sets `merge.renormalize` to true. Git's typed configuration read decides the value. The reason MUST state "This repository sets merge.renormalize. Arbareto changed nothing. Use git revert in a terminal." For action 3 and forward hunks and lines, it MUST state "… Use git cherry-pick in a terminal." Actions 2 and 4 stay available. The plan may drop this refusal only when an oracle fixture shows equal results to Git's own revert.

#### Action 3: Cherry-pick this commit's change

research.md R6 lists the forward claims that stay unverified.

- **FR-052**: Action 3 MUST apply exactly the commit's change of each path to the current content. Every later change and every local edit that does not overlap MUST stay. Action 3 MUST apply the change to the index entry and to the working file separately, as FR-013 states for action 1. A staged edit MUST stay staged, and an unstaged edit MUST stay unstaged. The cherry-pick itself MUST be staged. A merged index entry MUST keep the current index mode. A mode change in the commit MUST refuse with the 001 `mode` reason.
- **FR-053**: Overlap for action 3 MUST mean that Git's three-way file merge reports a conflict. The merge takes the current content, the parent's version as the base, and the commit's version as the other side. FR-011 gives the adjacent-line rule. The reason MUST state "<file> has other changes at or next to this change. Arbareto changed nothing. Use Reset file to the version in this commit, or edit the file by hand."
- **FR-054**: Take a file without staged or unstaged edits. Run `git cherry-pick --no-commit` of the commit on a clean copy, with the parent number for a merge commit. The action 3 result for that path MUST equal that copy. This MUST hold for every line-ending conversion and for the `ident` attribute. A file with the `ident` attribute and unstaged changes MUST refuse with the 008 `ident` reason.
- **FR-055**: When the current content already holds the change, action 3 MUST refuse before any change with `nothing-to-revert`. The reason MUST state "<file> already holds this change. Arbareto changed nothing." For several files, it MUST state "The files already hold this commit's change. Arbareto changed nothing." A multi-file action refuses only when no file of the set changes. A file of the set without a change gets no write.
- **FR-056**: For a file that the commit added, action 3 MUST create the commit's version in the index and on disk. The path MUST be absent from both, and the run MUST create missing folders. An index entry that equals the commit's version with no worktree change falls under FR-055. A name on disk without an index entry MUST refuse with FR-036. Any other state MUST refuse as an overlap with "<file> exists with other content. Arbareto changed nothing. Use Reset file to the version in this commit."
- **FR-057**: For a file that the commit deleted, action 3 MUST delete the index entry and the working file. The index entry MUST equal the parent's version, the status MUST show no worktree change, and the file MUST be at most 1 MiB. A larger file MUST refuse with the size reason. A path that is absent from the index and the disk falls under FR-055. A file without an index entry MUST refuse with `untracked`. Any other state MUST refuse as an overlap with "<file> differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit."
- **FR-058**: For a renamed file, action 3 MUST merge at the old path and move the result to the new path. The old path MUST be tracked and MUST have no worktree change. The new path MUST be free (FR-036). The old path then leaves the index and the disk, within the 1 MiB delete rule of FR-057. The new path gets the merge result. A worktree change at the old path MUST refuse with `unstaged-changes`. An old path without an index entry MUST refuse with `not-tracked`. A rename that is already applied is a no-op for FR-055: the old path is absent from the index and the disk, and the new path equals the commit's version with no worktree change. Arbareto does not follow later renames.
- **FR-059**: For a binary file, action 3 MUST run only through two exact identities. A current content equal to the parent's version gets the commit's version. A current content equal to the commit's version falls under FR-055. Both identities run no merge. They run before the FR-050 refusal, so a `merge` attribute does not refuse them. Every other binary case MUST refuse. The FR-019 rule decides the reason. With both facts of FR-019, the reason MUST be the 001 `binary` reason with the text "<file> is a binary file that differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit.". It shows in the status bar as a review refusal. Every other merge error MUST refuse with `cannot-merge` and "Git cannot merge this change into <file>. Arbareto changed nothing. Use Reset file to the version in this commit."
- **FR-060**: FR-020, FR-021, FR-050, and FR-051 MUST also hold for action 3 and for forward hunks and lines. For action 3, the bounds cover the parent's version, the commit's version, the index blob, and an unstaged working file. For forward hunks and lines, they cover the parent's version.
- **FR-061**: In the file list, S MUST open the action 3 review of the FR-022a target set. The focused row is the target. The item MUST be "Cherry-pick this commit's change…" (S), or "Cherry-pick this commit's change to <n> files…" (S). The modal title MUST be "Cherry-pick the change of <commit> to <file>?", or "… to <n> files?". The text MUST be "Arbareto applies this commit's change to each file, in the index and in the working file. Other changes and local edits stay. Arbareto stages the result." The button MUST be "Cherry-pick change". Added lines, when they apply: "This commit added <k> of these files. Arbareto creates them.", "This commit deleted <k> of these files. Arbareto deletes them.", and "This commit renamed <k> of these files. Arbareto moves them to their new paths." For <k> equal to 1, each line uses its one-file form (plan.md D11): "This commit added 1 of these files. Arbareto creates it.", "This commit deleted 1 of these files. Arbareto deletes it.", and "This commit renamed 1 of these files. Arbareto moves it to its new path." When the commit is in the history of HEAD, the modal MUST add "This commit is already in the history of the current branch." The forward hunk and line modals (FR-062) MUST add the same line by the same rule. FR-009 and "You cannot undo this." apply.
- **FR-062**: With the History diff focused, S MUST open the forward review of the selected lines, else of the selected hunk, else show "No hunk is selected." The hunk "More actions" group MUST hold "Cherry-pick hunk…" (S), and "Cherry-pick <n> lines…" (S) with selected lines ("Cherry-pick line…" for 1 line). A selection of context lines only MUST get no line item (Session 2026-12-01, tasks.md T073). A forward selection MUST apply only the selected part of the commit's change. FR-052, FR-053, and FR-055 apply to that part. Forward hunks and lines MUST be unavailable for a binary file, a link, a submodule, a mode or type change, and a file that the commit added, deleted, or renamed. The forward hunk items MUST show as disabled with the reason, as FR-032 states. The texts MUST be "Arbareto does not cherry-pick lines of a file that this commit added. Cherry-pick the whole file.", "… that this commit deleted. …", and "… that this commit renamed. …". The 008 line reasons apply. The hunk modal MUST have the title "Cherry-pick this hunk of <commit> to <file>?" and the button "Cherry-pick hunk". The line modal MUST have the title "Cherry-pick <n> lines of <commit> to <file>?" and the button "Cherry-pick lines" ("1 line", "Cherry-pick line"). The text MUST be "Arbareto applies this change to the index and to the working file. Other changes and local edits stay." Superseded in part by 016 (2026-12-10): Revert and cherry-pick of hunks and lines are unavailable in a non-default view (016 FR-020).

#### Action 4: Reset file to the version in this commit

- **FR-063**: Action 4 MUST give each path its version in the commit, in the index and in the working tree. For a modified or added file, the bytes MUST equal `git checkout <commit> -- <path>` on a copy. For a file that the commit deleted, the path MUST leave the index and the disk, and the result MUST equal `git restore --source=<commit> --staged --worktree -- <path>` on a copy. An absent target gets its missing folders. A name on disk without an index entry MUST refuse with FR-036. A deleted path with an untracked file MUST refuse with `untracked`. Action 4 MUST support binary files, line-ending conversions, `ident`, and `working-tree-encoding`, with no size limit per file. A delete of a file above 1 MiB binds its size and last-write time, as action 2 does. No merge reason applies.
- **FR-064**: A rename row MUST give the new path its version in the commit, for a present or an absent target. The result MUST equal `git checkout <commit> -- <new>` on a copy. The old path MUST stay unchanged (scope decision 1).
- **FR-065**: The destructive group MUST hold "Reset file to the version in this commit…" (Shift+S), or "Reset <n> files to the version in this commit…" (Shift+S). The modal title MUST be "Reset <file> to the version in <commit>?", or "Reset <n> files to the version in <commit>?". The text MUST be "Arbareto sets each file to its version in this commit, in the index and in the working file. All other changes to these files are lost." The button MUST be "Reset file", or "Reset files". The modal MUST show the FR-025 list "These files have staged or unstaged changes. They are lost:" and the FR-004 line. Added lines, when they apply: "This commit deleted <k> of these files. Arbareto deletes them." and "This commit renamed <k> of these files. Arbareto writes only the new paths. The old paths stay." For <k> equal to 1, each line uses its one-file form (plan.md D11): "This commit deleted 1 of these files. Arbareto deletes it." and "This commit renamed 1 of these files. Arbareto writes only the new path. The old path stays." A path that already equals its version in the commit, in the index and in the working tree, MUST get no write. When no path needs a write, action 4 MUST refuse with `nothing-to-revert` and "<file> already equals its version in this commit. Arbareto changed nothing.", or "The files already equal their version in this commit. Arbareto changed nothing."
- **FR-066**: S opens action 3, and Shift+S opens action 4, in the History file list. S in the History diff opens the forward review. S MUST keep its Commit-view meaning: it stages the selected lines in the Changes diff (004). The key table holds one action per scope and key, so the History diff reuses the existing `stageLines` key action for S, as R reuses `revertLines`.

#### Write safety and outcomes

- **FR-038**: Each working-file write and each delete MUST follow 008 FR-032 to FR-037. A write is one atomic replace that the run checks against the review immediately before. A delete MUST also check the target against the review immediately before. The run MUST create a missing folder on the path of a restored file, as 008 FR-020 does. It MUST NOT remove a folder that a delete leaves empty.
- **FR-039**: The run MUST update the index first and write the working files second. When a working-file part stops, the index part MUST stay. The result MUST name the exact state of each file. A path whose index part is done and whose working file keeps its reviewed bytes MUST show as `unstaged-only` with the code of the reply. This also holds for a delete path (data-model §9). A delete path is `reverted` only after a `deleted` reply. When the file and the entry are gone after any other reply, the path is `changed-outside`. A delete path whose delete never went out gets no code after a Cancel or a stop, and the code `stale` after a stale earlier write that stopped the whole run. The run MUST NOT send the delete of a renamed file when the write of its other path did not get a `replaced` reply. The kept delete path then shows as `unstaged-only` with no code. The path of the failed write shows the outcome of the file with the code of its own reply. Arbareto MUST NOT undo a finished part, and it MUST NOT retry by itself.
- **FR-040**: After every run, a fresh read MUST decide the result, as 008 FR-039 states. This applies after success, failure, and Cancel. The result MUST NOT report Cancel as an undo.
- **FR-041**: The success texts MUST be:
  - Action 1: "Arbareto reverted the change of <commit> in <n> files.", or "… in <file>." for one file.
  - Action 2: "Arbareto reset <n> files to the version before <commit>.", or "Arbareto reset <file> to the version before <commit>." for one file.
  - Hunk: "Arbareto reverted a hunk of <commit> in <file>."
  - Lines: "Arbareto reverted <n> lines of <commit> in <file>."
  - Action 3: "Arbareto applied the change of <commit> to <n> files.", or "… to <file>." for one file.
  - Forward hunk: "Arbareto applied a hunk of <commit> to <file>." Forward lines: "Arbareto applied <n> lines of <commit> to <file>."
  - Action 4: "Arbareto reset <n> files to the version in <commit>.", or "Arbareto reset <file> to the version in <commit>." for one file.
  - A mixed outcome MUST use the 008 count forms with the word of the action for the done files: "reverted" (action 1), "applied" (action 3), "reset" (actions 2 and 4), for example "2 files applied. 1 file not changed." (plan.md D11).
  - Failures MUST use the 008 FR-040 and FR-041 forms.
- **FR-042**: After a run, the Commit view MUST refresh. The six actions never change refs, so the end of their run MUST NOT refresh History. The History selection, the "Compare with" choice, the commit listing, the marks, the diff, and the file-list focus MUST stay. Only the line selection MUST clear on success. After Cancel of the modal, the focus MUST return to the control that opened it. When that control is gone, the focus MUST go to the Tab stop of the file tree.

#### WSL repositories

- **FR-043**: Every action MUST work for WSL repositories under the 001 WSL rules and 008 FR-043. Each written file MUST keep its mode bits. WSL tests MUST follow 008 FR-044.

#### Visible controls and keyboard

- **FR-044**: Every new control and menu item MUST follow 004 FR-085 and FR-087. It MUST have a label, a tooltip with its key, an accessible name, and visible focus. An unavailable item MUST state its reason. The items MUST stay in separate destructive groups. This covers the items of all four file actions and of the hunks and lines in both directions.
- **FR-045**: R, Shift+R, S, and Shift+S MUST act only while the History file list or the History diff has focus. Shift+R and Shift+S act only in the History file list. They MUST NOT act during an IME composition or in an editable field. A held key MUST open at most one modal. On a folder row, each of these keys MUST change nothing and show a reason. R MUST show the 008 text "Arbareto does not revert a folder. Select its files." S MUST show "Arbareto does not cherry-pick a folder. Select its files." Shift+R and Shift+S MUST show "Arbareto does not reset a folder. Select its files." Superseded in part by 014 (2026-11-25): H, F, and T join this History file-list key scope. H, F, and T sit in the 013 group 2, not in a group of their own (014 FR-031). Superseded in part by 026 (2026-12-10): Ctrl+Shift+F opens the search view while the file list has the focus (026 FR-001).
- **FR-046**: The History file list MUST support multi-select by 004 FR-034. The row menu MUST open with a right click, Shift+F10, and the context menu key.
- **FR-047**: The modal MUST be an alert dialog, as 008 FR-047 states. The result MUST show in the status region.
- **FR-048**: The window MUST keep the 001 SC-005 response targets during every review and run.
- **FR-049**: Logs and diagnostics MUST NOT hold file content or diff text. They MAY hold the action, the commit ID, the paths, the outcomes, and the codes.

### Key Entities *(include if feature involves data)*

- **History revert review**: The action kind (one of the four file actions, or hunks and lines in one direction), the repository, the commit, the parent, HEAD, and the operation state. It holds one path plan per touched path. It is single-use and expires after 60 s.
- **Path plan**: One path with its bound index entry and working-file facts, or "absent". It also holds the new index entry or "remove", and the new working bytes or "delete".
- **Commit change selection**: The whole file, one hunk, or the selected lines of one hunk of the commit's diff against the parent.
- **History revert result**: The outcome of each path from the fresh read, the index part state, and the failure code where one applies.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In every action 1 fixture without local edits, each selected path equals Git's own revert on a clean copy. This covers the index and the working file. The fixtures cover line-ending conversions, `ident`, a moved change, and a final-newline change. They also cover added and deleted files, a root commit, and each parent of a merge commit. Every other path stays unchanged. In every action 3 fixture without local edits, each selected path equals `git cherry-pick --no-commit` on a clean copy, with the same coverage (FR-054).
- **SC-002**: Take every action 1 and action 3 fixture with staged or unstaged edits. The index and the working file equal the stated expected bytes, or the two-copy oracle of plan.md D13. Every edit without overlap stays. Renamed files also use stated expected bytes, because Git's own revert and cherry-pick can detect renames by other rules than 005 FR-006.
- **SC-003**: In every action 2 fixture, the index and the working files equal Git's own restore on a copy. That restore takes the same paths from the parent, in the index and the working tree. In every action 4 fixture, they equal `git checkout <commit> -- <path>` or `git restore --source=<commit> --staged --worktree -- <path>` on a copy, and the old path of a rename stays unchanged (FR-063, FR-064).
- **SC-004**: In every hunk and line fixture, the result equals the stated expected bytes. A revert of every hunk in turn equals action 1 on the whole file. A second revert of the same hunk refuses with FR-015. Forward fixtures with at least 3 unchanged context lines around the change also equal `git apply --index` of the sub-hunk on a copy. A cherry-pick of every hunk in turn equals action 3 on the whole file. A second cherry-pick of the same hunk refuses with FR-055.
- **SC-005**: In every overlap fixture, the action refuses before any change. The fixtures cover the same line, a directly adjacent line, a later commit, a staged edit, and an unstaged edit, for actions 1 and 3 and for hunks and lines in both directions. A fixture with one unchanged line between the changes succeeds.
- **SC-006**: Every refusal fixture keeps the index digest and every working-file byte unchanged. The fixtures cover FR-012, FR-015 to FR-021, FR-024, FR-032, FR-034, FR-036, FR-037, FR-050, FR-051, FR-053, FR-055 to FR-060, FR-062, and FR-065.
- **SC-007**: In every stale fixture, nothing changes, and the result names the changed fact. The fixtures change the file, the index entry, HEAD, the attributes, or "Compare with" between the review and the run. A "Compare with" change drops the reviewed listing, so the result is `UNKNOWN_TARGET`.
- **SC-008**: In the interruption fixtures, each target holds exactly its old bytes or its new bytes, and no file is missing. The result names the state of each file. A Cancel before the deletes gives `unstaged-only` with no code, and a stale earlier write that stops the whole run before the deletes gives `unstaged-only` with the code `stale`, for each delete path that keeps its file. A renamed file whose other path did not get a `replaced` write reply keeps its delete path: that path gives `unstaged-only` with no code, and the path of the failed write gives the outcome of the file with its own code.
- **SC-009**: In every confirmation test, Enter right after the open, Escape, Cancel, and a held R, Shift+R, S, or Shift+S change nothing. Only an activation of the run button runs the action.
- **SC-010**: On the packaged build, R, Shift+R, S, and Shift+S show a busy state within 100 ms. The time to the modal or the refusal, the run time for one file, for 100 files, and at the multi-file limit, the Cancel time, and the process-tree memory rise MUST meet plan.md "Budgets" B1 to B8. The user fixed these budgets on 2026-11-26, before the measurement (Session 2026-11-26, tasks.md T043). After the measurement, on 2026-12-03, the user changed the B7 retained rule as a product trade-off (Session 2026-12-03): the median of runs 1 to 10 keeps at most 32 MiB 30 s after a revert of 10,000 files, and no run keeps more than 64 MiB. The run 0 bound of 164 MiB and the peak budgets do not change. During every review and run, the window keeps the 001 SC-005 targets.
- **SC-011**: In every WSL fixture on Ubuntu-26.04, the results equal Git's own commands on a copy in the distro. The mode bits, the owner, and the link count of each written file stay unchanged.
- **SC-012**: Keyboard-only users complete User Stories 1 to 3, 5, and 6. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1. The modal and the menus stay usable in a Windows contrast theme and at the Windows text sizes 150% and 225%.
- **SC-013**: A review of the requirement-to-test map finds no outcome that Git message text, timing, retry counts, or a name pattern decides.

## Assumptions

- The user knows Git's terms index, parent, hunk, and merge commit. The texts use them, as features 005 and 008 do.
- The 008 write path covers restored and merged files, and the 005 permanent delete covers deletes, with the same checked steps (plan.md D8, D9).
- The list bound of 005 FR-012 limits the rows that the user can select. A file beyond the bound gets no action.
- The user approved the texts that boards 1 to 9 show (T004). On 2026-12-03 the user approved every other text with 9 changes (Session 2026-12-03 (texts)). plan.md D11 records them, as every visible text comes from plan.md.
- The user approved boards 1 to 9 of the light-theme mockup of 2026-11-25 (arbareto-ux skill): the row menu groups, the hunk "More actions" menu, the modals of actions 1 and 2, and the lines modal. The dark, forced-colors, and full-menu boards followed in tasks.md T066.
- Actions 3 and 4 use the action 1 and action 2 write paths. They add no write kind, no Rust change, and no refusal reason.

## Defaults chosen

These defaults close gaps that the user decisions do not cover. The user approved the defaults list of actions 1 and 2 in the reply that approved boards 1 to 9 on 2026-11-25 (Session 2026-11-25 (scope)). The defaults of actions 3 and 4 come from the scope decisions of 2026-11-25. The user has not seen them.

- R in the History file list and the History diff opens action 1. Shift+R in the History file list opens action 2 (FR-022, FR-028). Git Extensions gives R to the reset to the parent. The user approved the Shift+R key through the defaults list. No board shows it.
- S opens action 3, and Shift+S opens action 4, in the History file list. S in the History diff opens the forward review (FR-066, scope decision 3).
- Action 3 applies the change to the index and to the working file separately, and refuses every overlap, as action 1 does (FR-052, FR-053).
- Action 3 creates the files that the commit added and deletes the files that the commit deleted, within the 1 MiB delete rule (FR-056, FR-057).
- An already applied change refuses with "already holds this change". It does not report a success (FR-055).
- Action 4 on a renamed file writes only the new path. The old path stays (FR-064, scope decision 1).
- Action 2 and action 4 refuse a set that needs no write (FR-024, FR-065, scope decision 5).
- Action 2 deletes a file that the parent lacks (FR-026). The file leaves the index and the disk. 008 FR-021 keeps such a file as untracked instead.
- The root commit uses the empty tree as its parent. Every file action follows the added-file rules and does not refuse (FR-004).
- A commit outside the history of HEAD stays allowed. The modal states this fact (FR-004).
- A multi-file action is all-or-nothing at the review. The refusal lists the first 20 refused files in tree order with their reasons, as the 008 `files` list does (FR-034).
- An overlap on the index side or on the working side refuses the whole action for that path (FR-012).
- A change on a directly adjacent line counts as overlap, as Git's three-way file merge decides (FR-011).
- Action 1 refuses a modified file that is absent from the index (`not-tracked`) or from the working tree (overlap) now (Edge Cases, FR-018).
- Action 1 supports line-ending conversions and the `ident` attribute. The Git probes of 2026-11-25 showed equal bytes to Git's own revert (FR-014).
- Action 1 on a binary file runs only when the current content equals the commit's version byte for byte (FR-019).
- An already reverted change refuses with "does not hold this change". It does not report a success (FR-015).
- Action 1 on a renamed file moves the content back to the old path. The old path must be free (FR-018).
- Action 2 on a deleted file replaces a tracked file that now stands at the path. The modal names it (FR-025, Edge Cases).
- A path without an index entry must be free. Every file action refuses an untracked or ignored file, a folder, a nested repository, or a letter-case twin there (FR-036).
- Every action refuses mode changes, type changes, links, and submodules (FR-037).
- Every action refuses a filter driver, Git LFS, an attributes difference, or an index flag, as 008 does (FR-037).
- On WSL, every action refuses when `core.sharedRepository` is set. 008 refuses only its staged parts (FR-037).
- Actions 1 and 3, and hunks and lines in both directions, refuse a `working-tree-encoding` file. Actions 2 and 4 support it (FR-020, FR-028, FR-060, FR-063).
- Actions 1 and 3, and hunks and lines in both directions, stay within the 001 comparison bounds. Actions 2 and 4 have no size limit (FR-021, FR-028, FR-032, FR-060, FR-063).
- Hunks and lines are unavailable for files that the commit added, deleted, or renamed (FR-032).
- One action covers at most 10,000 files, the 004 multi-file limit (FR-034).
- R, S, Shift+R, and Shift+S on a folder row change nothing. R states the 008 folder text. S, Shift+R, and Shift+S state their own folder texts (FR-045).
- The run updates the index first and the working files second. A stopped working part keeps the index part (FR-039).
- A delete leaves an empty folder in place. A restore creates missing folders (FR-038).
- The four file actions sit in one separate destructive group of the row menu, after a "Copy path" group. Hunk actions sit in a "More actions" menu, as in 008 (FR-022, FR-022a, FR-030).
- The user approved the labels and texts that boards 1 to 9 show (T004). On 2026-12-03 the user approved every other label and text with 9 changes (Session 2026-12-03 (texts), plan.md D11). This covers the texts of actions 3 and 4, of forward hunks and lines, of the action 2 no-write refusal, of FR-050 and FR-051, the limit text of FR-034, and the revert-direction texts that no board shows.
- The review expires after 60 s, as in 008 (FR-008).
- The History selection, "Compare with", and the list focus stay after a run (FR-042).
- The busy-state target of 100 ms comes from 008. The plan proposed every other time and memory budget. The user fixed them on 2026-11-26, before the measurement (SC-010). On 2026-12-03 the user changed the B7 retained rule as a product trade-off (Session 2026-12-03).
- Renamed files use stated expected bytes instead of Git's own revert or cherry-pick as the oracle (SC-002).
