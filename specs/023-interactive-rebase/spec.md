# Feature Specification: Interactive Rebase

**Feature Branch**: `023-interactive-rebase`

**Feature Directory**: `specs/023-interactive-rebase`

**Created**: 2026-12-10

**Status**: Built on the trunk for 0.1.9. Packaged, speed, and final WSL evidence is open (status updated 2026-12-24)

Scope note 2026-12-15 (user decision): the whole feature moves to 0.1.9. 0.1.8 does not ship interactive rebase. The Integrate panel keeps its "Interactive" option with the reason "Not in this version". The requirements stay. Note (2026-12-20): T028 (commit 73592107) put the D10 service rule into 0.1.8. The 0.1.8 service allows file, hunk, and line staging at an Edit stop of any rebase (`file-publish.ts`, `hunk-publish.ts`, `editStop`). The 0.1.8 renderer blocks staging in every rebasing state (`src/frontend/changes/HunkControls.tsx:54-57`), so users cannot reach it until 0.1.9. No 001 FR-016 note records the service rule (T051). No CHANGELOG line is due: users cannot reach it. Also in the 0.1.8 tree: 06f91ca7 (contracts, the run-plan service, `readRebaseRange`, the autosquash port) and the T027 part of 73592107 (`rebase-state.ts`, the `sync-review.ts` D9 plan-marker read). Users cannot start the run-plan service in 0.1.8. One 06f91ca7 part is reachable: the FR-044 Continue pre-check runs for every rebase (follow-up review F 2026-12-20, must-fix T061). Amended (2026-12-24): the trunk holds the editor, the shell parts, the FR-003 reason, and the WSL route. The Rebase panel shows the FR-003 reason. T043 and T044 are still open.

**Input**: User description (2026-12-10, Git Extensions parity decision): "Interactive rebase from a History commit. An in-app todo editor with pick, reword, edit, squash, fixup, and drop, and reorder by keyboard and drag. Then run `git rebase -i` with `GIT_SEQUENCE_EDITOR` set to an app-owned program that writes the prepared todo, never a user shell string. Reword through a `GIT_EDITOR` that the app controls. Autosquash support. The stop states: conflict (reuse the 004 conflict guidance), `edit` stop, and failed `exec` (out of scope: no exec lines), with Continue, Skip, and Abort. State detection comes only from authoritative facts. Refuse a range with merges unless the user selects Rebase merges. Rewrite published commits only after an explicit confirmation. Read Git state again after any interruption."

## Clarifications

### Session 2026-12-10

Each answer below is a default chosen by the orchestrator, 2026-12-10. The user approved all five on 2026-12-11. Research inputs: the Git v2.56.0 source and documentation (research.md R0 to R14) and the specs 003, 004, 010, and 012.

- Q: Which commits does "Rebase interactively onto here" list: the commits after the selected commit, or the selected commit and the commits after it? → A: The commits after the selected commit. This is Git's own `git rebase -i <commit>`: the selected commit is the new base and stays unchanged. To change the selected commit itself, the user selects its parent. The root commit cannot be changed, because that needs `--root` (Scope Boundaries).
- Q: Git moves other local branches that point into the range when `rebase.updateRefs` is true. Does the app do that? → A: No. The run passes `--no-update-refs`. The editor lists each other local branch that points at a commit of the range and states that it keeps pointing at the old commit. Reason: after a reorder, a drop, or a squash, the new place of such a branch is a choice that the editor does not offer.
- Q: What can the user do at an `edit` stop? → A: Change files outside the app, then stage and unstage files, hunks, and lines in the Commit view. Continue then amends the staged changes into the stopped commit and keeps its message (Git's own `rebase --continue`). Commit and Amend last commit stay unavailable at the stop. Reword covers a message change.
- Q: What does the editor allow with Rebase merges? → A: Merge rows stay as Git writes them. Other rows take Pick, Reword, Edit, or Drop. No reorder, no squash, no fixup, and no autosquash. The app keeps Git's own todo lines and changes only the command word of a commit line.
- Q: How does autosquash work in the editor? → A: The editor starts with Git's autosquash order when the effective `rebase.autoSquash` is true, as `git rebase -i` does. An Autosquash switch in the editor applies or removes that order. The order must equal Git's own `--autosquash` todo. An `amend!` commit gets the action "Fixup, use message" (Git's `fixup -C`), as Git's autosquash gives it.

## User Scenarios & Testing *(mandatory)*

Feature 004 rebases the current branch onto another branch without a todo editor, and its Rebase panel shows Interactive as unavailable. Feature 003 offers Abort, Continue, and Skip for every rebase in progress. Feature 010 adds the History commit menu. No feature lets the user reorder, reword, squash, edit, or drop commits of the current branch. Today the user needs a terminal and a text editor for that.

### User Story 1 - Reorder, squash, fixup, and drop commits (Priority: P1)

A developer right-clicks a commit in History and selects "Rebase current branch (<branch>) interactively onto here…". An editor lists the later commits of the branch, oldest first. The developer moves commits up and down with the keyboard or by drag, sets Squash, Fixup, or Drop on some rows, and starts the rebase. The branch then holds the new commits.

**Why this priority**: Clean-up of local commits before a push is the main use of an interactive rebase.

**Independent Test**: In a disposable repository with a linear branch of 6 commits, run the editor with a reorder, a squash, a fixup, and a drop. Compare the branch commits (trees, messages, authors, parents) with Git's own `git rebase -i` of the same todo with a test editor.

**Acceptance Scenarios**:

1. **Given** a clean branch with commits A to F, **When** I open the editor on A, **Then** it lists B to F, oldest first, each with Pick, its short ID, subject, and author.
2. **Given** the editor, **When** I press Alt+Down on C, **Then** C moves one row down, the focus stays on C, and the screen reader announces the new position.
3. **Given** the editor, **When** I set Squash on D and Fixup on E, **Then** D and E show as part of the group of the row above them, and the group shows its message field with the messages of C and D.
4. **Given** the first row that is not Drop, **When** I set Squash or Fixup on it, **Then** Start is unavailable with the reason that a squash or a fixup needs an earlier commit.
5. **Given** an unchanged list, **When** I look at Start, **Then** it is unavailable with the reason "Nothing to change.".
6. **Given** a valid list, **When** I select Start, **Then** the rebase runs and the result states the old tip, the new tip, and that the reflog keeps the old commits.

---

### User Story 2 - Reword a commit message (Priority: P1)

A developer sets Reword on a commit, edits its message in the editor, and starts the rebase. The commit gets the new message. Git runs the commit hooks as for its own reword.

**Why this priority**: A message fix is the most frequent single change.

**Independent Test**: Reword two commits of a fixture branch. Compare the messages and the hook records with Git's own `git rebase -i` and a test editor that writes the same messages.

**Acceptance Scenarios**:

1. **Given** the editor, **When** I set Reword on C, **Then** a message field opens with the full message of C.
2. **Given** a Reword row with only spaces in its message, **When** I look at Start, **Then** it is unavailable with the reason that the message is empty.
3. **Given** a reword of C and a `commit-msg` hook that the trust approval allows, **When** the rebase runs, **Then** the hook runs for C, as in Git's own reword.
4. **Given** a reword that stops on a conflict, **When** I resolve and select Continue, **Then** C gets the message from the editor.

---

### User Story 3 - Stop to edit a commit and finish the rebase (Priority: P2)

A developer sets Edit on a commit. The rebase stops after that commit. The developer changes files outside the app, stages them in the Commit view, and selects Continue. A conflict stop shows the 004 conflict guidance. The developer can also Skip or Abort.

**Why this priority**: Edit and conflict stops make the rebase complete. Without them the user needs a terminal again.

**Independent Test**: Run fixtures with an edit stop, a conflict stop, a hook failure at a reword, and an untracked file in the way. Check the stop kind and the actions against the fact table of plan.md D8. Check Continue, Skip, and Abort against Git's own commands.

**Acceptance Scenarios**:

1. **Given** Edit on C, **When** the rebase stops, **Then** the Notices band states "Stopped to edit <short ID> <subject>. Step <n> of <m>." with Continue, Skip, and Abort.
2. **Given** the edit stop, **When** I change a tracked file and stage it, **Then** Continue amends the change into C and keeps the message of C.
3. **Given** the edit stop with an unstaged change to a tracked file, **When** I look at Continue, **Then** it is unavailable with the reason that Git needs the change staged or reverted.
4. **Given** a conflict stop, **When** it stops, **Then** the band shows the 004 conflict row with Resolve conflicts, and the Conflicted section lists exactly the unmerged paths.
5. **Given** a stop for which Git gives the reason only in message text, **When** it stops, **Then** the band states that Git stopped the rebase at that commit and shows the bounded output tail of the step as plain text. The band offers Continue, Skip, and Abort.
6. **Given** any stop, **When** I select Abort and confirm, **Then** the branch, the index, and the working files return to their state before the rebase.

---

### User Story 4 - Arrange fixup! and squash! commits with autosquash (Priority: P2)

A developer made `fixup!`, `squash!`, and `amend!` commits. The editor puts each one after its target with the action that Git's autosquash gives it.

**Why this priority**: Autosquash is the standard way to fold review fixes into their commits.

**Independent Test**: For a set of autosquash fixtures, compare the editor order and actions with the todo of Git's own `git rebase -i --autosquash`.

**Acceptance Scenarios**:

1. **Given** `rebase.autoSquash` true and a `fixup! B` commit, **When** I open the editor, **Then** the `fixup!` row stands after B with Fixup.
2. **Given** the editor with Autosquash on, **When** I turn it off, **Then** the list returns to the commit order with Pick on every row.
3. **Given** an `amend! B` commit, **When** Autosquash is on, **Then** its row stands after B with "Fixup, use message".

---

### User Story 5 - Keep merges or refuse them (Priority: P3)

A developer opens the editor on a range that holds merge commits. The editor states the number of merges and keeps Start unavailable until the developer selects Rebase merges. With Rebase merges, the merges stay, and only Pick, Reword, Edit, and Drop apply.

**Why this priority**: A plain interactive rebase drops merges, which loses the branch shape. The refusal protects the user. Merges in a local range are less frequent.

**Independent Test**: In a fixture with one merge in the range, check the refusal. With Rebase merges, reword one commit and drop one commit, and compare with Git's own `git rebase -i --rebase-merges` and a test editor that changes the same command words.

**Acceptance Scenarios**:

1. **Given** a range with 2 merges, **When** the editor opens, **Then** it states "The range holds 2 merge commits. Select Rebase merges to keep them." and Start is unavailable.
2. **Given** Rebase merges selected, **When** I look at the rows, **Then** merge rows show no action choice, and the other rows offer only Pick, Reword, Edit, and Drop, with no move.

---

### User Story 6 - Rewrite published commits only after confirmation (Priority: P2)

A developer opens the editor on a range that a remote-tracking branch already holds. The editor states how many commits are published and that the next push needs Force push with lease. Start stays unavailable until the developer checks "Rewrite published commits".

**Why this priority**: Rewriting pushed commits affects other people. Constitution principle I asks for an explicit confirmation.

**Independent Test**: In fixtures where `origin/<branch>` holds 0, some, or all commits of the range, check the count, the note, and the check box gate. Move the remote-tracking ref after the editor opened, and check that Start gives a stale result.

**Acceptance Scenarios**:

1. **Given** 3 of 5 commits on `origin/main`, **When** the editor opens, **Then** it states "3 of these commits are on a remote-tracking branch." and shows the unchecked check box "Rewrite published commits".
2. **Given** that state, **When** I check the box, **Then** Start becomes available.

---

### User Story 7 - Interactive rebase in a WSL repository (Priority: P3)

A developer works in a repository inside WSL. The editor, the run, the stops, and Continue, Skip, and Abort work as on Windows, with the distro's Git.

**Why this priority**: Feature 006 promises WSL parity for Git actions.

**Independent Test**: Run the US1 to US3 fixtures in `Ubuntu-26.04` with its Git.

**Acceptance Scenarios**:

1. **Given** a WSL repository, **When** I reword and squash commits, **Then** the result equals Git's own `git rebase -i` in the distro.

---

### Edge Cases

- The selected commit is HEAD. The item is unavailable: "No commits come after this commit."
- The selected commit is not an ancestor of HEAD, such as a commit of another branch. The editor opens with the reason "This commit is not on the current branch." and no list.
- HEAD is detached or unborn. The item is unavailable with the operation reason, as Reset in 010 FR-012.
- A merge, a rebase, a cherry-pick, or a revert is in progress. The item is unavailable (010 FR-012).
- The working tree has tracked changes in the index or in working files. Start is unavailable: "Commit or stash your changes first." Untracked files do not block, as in Git.
- The range holds more commits than the editor bound (plan.md "Budgets"). The editor opens with the reason that states the bound, and no list.
- HEAD, the branch, or the range changes after the editor opened, for example by a commit in a terminal. Start gives a stale result. Reload lists the new range and discards the edits after a confirmation.
- HEAD changes after Start and before Git reads it. The app-owned sequence editor sees the difference in Git's rebase state, writes nothing, and fails. Git then ends without a change, and the app reports a stale result.
- A rebase that another tool started is in progress. Continue, Skip, and Abort keep the 003 rules. The app passes no prepared message to it.
- The app closes or crashes during the rebase. The next start reads Git state, finds its own rebase by its marker, and shows the stop. The prepared messages stay in the app's private store until the rebase ends.
- The prepared messages of an app rebase are missing, for example after the user deleted the store. Continue and Skip refuse with a typed reason. Abort stays available.
- The user runs `git rebase --continue` or `--edit-todo` in a terminal. Git uses the user's own editor. A later Continue in the app passes a prepared message only for a commit whose line the app prepared.
- A reword or squash message holds lines that start with the comment character. Git's message cleanup removes them, as with its own editor. The editor states this rule.
- Every row is Drop. Git then resets the branch to the selected commit. The summary states the number of dropped commits before Start.
- A commit becomes empty during the rebase. Git stops (`--empty=stop`, Git's default for an interactive rebase). The stop kind is "Stopped" with the Git output.
- The pre-rebase hook refuses. Git changes nothing. The result states that Git stopped before the rebase started and shows the output tail.
- Cancel during the run. The app stops the Git process tree, reads Git state again, and reports the actual state. It never reports a rollback.

## Requirements *(mandatory)*

### Scope Boundaries

Include the History commit menu item, the todo editor with seven actions, reorder by keyboard and drag, reword and squash messages, autosquash order, Rebase merges, the published-commit and merge refusals, the run with the app-owned sequence editor and message editor, stop detection, the edit-stop staging rule, the 003 actions for an app rebase, the app's plan store and marker, and WSL parity.

Exclude `exec`, `break`, `label`, `reset`, `merge`, and `update-ref` lines written by the app. Exclude `--root` and a change of the root commit. Exclude `--onto` with another base, and an interactive rebase onto another branch from the 004 Rebase panel. Exclude moving other branches (`--update-refs`). Exclude `--autostash`, `--committer-date-is-author-date`, `--ignore-date`, `--signoff`, and `--exec`. Exclude `fixup -c`, the edit of the remaining todo during a stop (`--edit-todo`), and `--quit`. Exclude a merge commit reword with Rebase merges. Exclude splitting a commit at an edit stop (Commit and Amend stay unavailable there). Exclude "Create fixup commit" and other commit options (feature 020). Exclude the reflog view and recovery actions (feature 021).

The no-heuristics rule applies to every requirement. Every decision comes from exact parses of machine-readable Git output, Git exit codes that the Git documentation defines for that command, OS facts, or contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome. Where Git gives a fact only in message text, the app refuses with a typed reason and research.md records the contract gap.

### Dependencies

- Feature 001 provides the operation registry with Cancel, the outcome reconciliation (FR-023), the mutation block (FR-015, FR-016), the operation markers, the trust approval, and the WSL rules.
- Feature 002 provides the History list and its commit rows.
- Feature 003 provides the Notices band conflict row, Abort, Continue, and Skip (FR-030, FR-042 to FR-045), the exec-line refusal (plan D7), and the `sync` trust class.
- Feature 004 provides the review and run frame of workbench actions (contract Δ3), the Rebase panel (FR-024 to FR-028), the held count and the force note (plan D6), the conflict tools (FR-089 to FR-097), and the Conflicted section and Resolve conflicts (FR-102 to FR-105).
- Feature 006 provides the WSL route.
- Feature 008 provides the alert dialog of a destructive confirmation.
- Feature 010 provides the commit menu (FR-010 to FR-015) and its availability rules (FR-012).
- Feature 012 provides the History file actions. They stay unavailable during a rebase.
- Features 017 and 020 can add commit menu items in parallel. The group order of FR-001 applies after their merge.

### Changes to earlier requirements

This feature changes these requirements for builds that include it. The earlier texts stay unchanged in their own files until the task of plan.md D14 amends them.

- **001 FR-016** and its 003 delta (`specs/003-remote-sync/spec.md:233`): at an edit stop of a rebase (plan.md D8), Stage and Unstage of files, hunks, and lines also run (FR-043).
- **003 FR-043** (`specs/003-remote-sync/spec.md:293`): Continue of an Arbareto interactive rebase passes the prepared messages through the app-owned message editor (FR-033). It still opens no visible editor and uses no user editor. During every rebase, Continue is also unavailable while a tracked path has an unstaged change (FR-044).
- **003 plan D7** (`specs/003-remote-sync/plan.md:267`): Continue and Skip of an Arbareto interactive rebase use the `rebase` environment policy with the plan, in place of `GIT_EDITOR=:`. A rebase that another tool started keeps D7.
- **004 FR-025** (`specs/004-workbench-ux/spec.md:454`): Interactive in the Rebase panel stays unavailable. Its reason changes from "Not in this version" to the FR-003 text.
- **010 FR-011** (`specs/010-commit-menu/spec.md:212`): group 3 gains the FR-001 item after Reset. The item gets no key.

### Functional Requirements

#### Entry and availability

- **FR-001**: The History commit menu MUST hold the item "Rebase current branch (<branch>) interactively onto here…" in group 3, after the Reset item. With a detached HEAD, the item MUST show "Rebase current branch interactively onto here…" and stay unavailable with its reason (FR-002). The item MUST NOT get a key.
- **FR-002**: The item MUST apply the 010 FR-012 rules. It MUST also be unavailable, with its reason, when HEAD is detached or unborn and when the commit is HEAD. When the editor opens, the range read MUST refuse, and the editor MUST show the reason and no list, when the commit is not an ancestor of HEAD or the range holds more commits than the editor bound. The service MUST check every rule again when the editor opens and at Start.
- **FR-003**: Interactive in the 004 Rebase panel MUST stay unavailable with the reason "Use Rebase current branch interactively onto here in the History commit menu.".

#### Editor

- **FR-010**: The item MUST open the todo editor. The editor MUST list the commits of the range from Git, oldest first. Each row MUST show the action, the short commit ID, the subject, and the author name. Each row MUST start with Pick, or with the autosquash action of FR-018.
- **FR-011**: Each row MUST offer the actions Pick, Reword, Edit, Squash, Fixup, "Fixup, use message", and Drop. Each action MUST show as a text label and an icon, never by color alone.
- **FR-012**: The list MUST be one Tab stop with roving focus. Up, Down, Home, and End MUST move the focus. Alt+Up and Alt+Down MUST move the focused row and keep the focus on it. The keys P, R, E, S, F, C, and D MUST set Pick, Reword, Edit, Squash, Fixup, "Fixup, use message", and Drop on the focused row. Enter on a row with a message field MUST move the focus into that field. Ctrl+Enter MUST start the rebase when Start is available. A pointer MUST move a row by drag of its handle. Each move and each action change MUST be announced in a polite live region.
- **FR-013**: A Reword row MUST show a message field with the full commit message. In a group with a Squash row (FR-014), the group message replaces the message field of a Reword head. The message MUST be the text that Git gives in UTF-8, for each `i18n.logOutputEncoding` and `i18n.commitEncoding` (amended 2026-12-26).
- **FR-014**: A group is a row with Pick, Reword, or Edit and the Squash, Fixup, and "Fixup, use message" rows after it. Drop rows between them do not end the group, because Git skips them. A group with at least one Squash row MUST show one group message field. The field MUST start with the message that Git's own editor gets for that group, without its comment lines (research.md R7). A group without a Squash row MUST state which commit gives the message, as Git decides it.
- **FR-015**: Start MUST be unavailable, with the reason and a mark on the row, when the first row that is not Drop is Squash, Fixup, or "Fixup, use message", or when a message field holds no character other than white space.
- **FR-016**: Start MUST be unavailable with the reason "Nothing to change." while every row is Pick in the commit order.
- **FR-017**: Reset list MUST return the editor to its opening state. That state includes the autosquash order and actions of FR-018. Reset list MUST be off while the list equals that state. When the list differs from that state, Reset list and Close MUST first ask for confirmation.
- **FR-018**: The editor MUST start with Git's autosquash order and actions when the effective `rebase.autoSquash` value is true. An Autosquash switch MUST apply or remove that order. A switch change on an edited list MUST first ask for confirmation, because it rebuilds the list. The order and the actions MUST equal the todo of Git's own `git rebase -i --autosquash` for the same range.
- **FR-019**: When the range holds merge commits, the editor MUST state their number and keep Start unavailable until the user selects Rebase merges. With Rebase merges, merge rows MUST show no action choice, other rows MUST offer only Pick, Reword, Edit, and Drop, rows MUST NOT move, and Autosquash MUST be off and unavailable.
- **FR-020**: When a remote-tracking branch holds at least one commit of the range, the editor MUST state the number. It MUST show the 004 force note when the tracking ref of the 003 push destination holds a commit of the range. It MUST show the check box "Rewrite published commits", unchecked. Start MUST be unavailable until the user checks it.
- **FR-021**: The editor MUST list each other local branch that points at a commit of the range, and MUST state that these branches keep pointing at the old commits.
- **FR-022**: Above Start, the editor MUST state the effect: the number of rewritten commits, of dropped commits, of commits that a group folds, of reworded commits, and of edit stops, and that the reflog keeps the old commits. This summary MUST hide only while every row is Pick and the rows are in Git's base order. An autosquash order at opening MUST show it. Start MUST count as the confirmation of the history rewrite that constitution principle I asks for, as 004 FR-026.
- **FR-023**: Start MUST be unavailable with "Commit or stash your changes first." while the index or a working file of a tracked path differs from HEAD. Submodule changes and untracked files MUST NOT block, as in Git's own check.
- **FR-024**: At Start, the service MUST read the range facts again. A different HEAD, branch, range, merge count, published set, or other-branch list MUST give a stale result, and the editor MUST show the new facts. Reload MUST read the range again and discard the edits after a confirmation.

#### Run

- **FR-030**: Start MUST run `git rebase --interactive` on the selected commit with explicit options for autosquash, update refs, Rebase merges, autostash, and empty commits (plan.md D7). The user's Git configuration MUST NOT change. A `-c` override MUST NOT be used, with one exception (amended 2026-12-25): `-c rebase.instructionFormat= -c i18n.logOutputEncoding=UTF-8`. Both keys change only the text of the todo list. A repository value of either key can add an `exec` line, and Git runs that line (001 research R16).
- **FR-031**: `GIT_SEQUENCE_EDITOR` MUST name only the app-owned rebase editor program. Its value MUST hold no text from the user, the repository, or the Git configuration. The user's `sequence.editor` and `core.editor` MUST NOT run.
- **FR-032**: Before it writes, the program MUST compare Git's rebase state (the branch name, the base, and the original HEAD) with the bound values. On a difference, it MUST write nothing to the todo and MUST fail, so Git ends without a change. The app MUST then report a stale result from fresh reads.
- **FR-033**: Reword and group messages MUST reach Git through the same program as `GIT_EDITOR`, for each Git process that the app starts for this rebase. The program MUST write a prepared message only when Git processes the todo line of that message. Every other editor call MUST keep the message that Git prepared. Amended 2026-12-26: a prepared message MUST NOT get another encoding label or changed bytes. When `i18n.commitEncoding` names an encoding other than UTF-8, or when a needed message is not UTF-8, Reword and each group with a Squash row MUST refuse with `COMMIT_ENCODING_UNSUPPORTED`. The other actions and the order MUST stay available. The editor, the review, and the run MUST apply this rule. Continue and Skip MUST refuse with the same code while a prepared message waits. Abort MUST stay available.
- **FR-034**: The prepared todo MUST hold one line for each row, with the full commit ID, and an explicit `drop` line for each Drop row. With Rebase merges, the program MUST keep Git's own todo lines and change only the command word of the lines of changed rows.
- **FR-035**: Hooks and signing MUST run as Git runs them (001 FR-019, 004 FR-023). The start MUST use the trust class `workbench`. Abort, Continue, and Skip MUST keep the class `sync`. No repository program MUST run before the approval.
- **FR-036**: The app MUST keep the plan (the bound facts, the prepared todo, and the messages) in an app-private store until a fresh read shows that the rebase ended. The app MUST mark the rebase as its own with a record that Git removes together with its rebase state.
- **FR-037**: Cancel in the status bar MUST stop the Git process tree. Fresh reads MUST report the actual state. The result MUST NOT report Cancel as a rollback.

#### Stops and the end

- **FR-040**: The stop kind MUST come only from the facts of plan.md D8: Conflict, Edit, or Stopped. Stopped MUST state that Git gives the reason only in its output, and MUST show the bounded output tail of the app's last step as plain text when the app ran that step.
- **FR-041**: The band MUST state "Step <n> of <m>" from Git's step records when both are readable decimal numbers. Otherwise it MUST show no step text.
- **FR-042**: A Conflict stop MUST show the 004 conflict row, the Conflicted section, and the conflict tools. The FR-041 step text and the FR-049 line MUST be the only additions (amended 2026-12-22).
- **FR-043**: At an Edit stop, the Commit view MUST allow Stage and Unstage of files, hunks, and lines. Commit and Amend last commit MUST stay unavailable with the reason "Continue the rebase to amend the stopped commit with the staged changes.".
- **FR-044**: Abort, Continue, and Skip MUST keep 003 FR-042 to FR-045. During every rebase, Continue MUST be unavailable while a tracked path outside submodules has an unstaged change, with the reason "Stage or revert the changes first.", because Git's own Continue stops on that fact. For an Arbareto rebase, Continue and Skip MUST pass the prepared messages (FR-033). When the plan of an Arbareto rebase is missing, Continue and Skip MUST refuse with the reason "Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal.". Abort MUST stay available. Amended (2026-12-22): the Skip confirmation MUST say if the commit stays, goes, or can go (data-model.md §7 `kept` and the stop kind).
- **FR-045**: A rebase that Arbareto did not start MUST keep the 003 behavior, with only the FR-044 Continue rule added. It MUST get no prepared message.
- **FR-046**: After each step, after Cancel, at app start, and after an external change, the app MUST read Git state again and show the actual state.
- **FR-047**: When the rebase ends, the result MUST state the old tip and the new tip of the branch from fresh reads, and that the reflog keeps the old commits. When Git ends without a change, the result MUST state that and show the output tail.
- **FR-048**: The app MUST NOT write `exec` lines. A rebase with `exec` lines keeps the 003 refusal of Continue and Skip.
- **FR-049**: When a typed message may not be in its commit, the stop and the result MUST name the commit. With more than three such commits, they MUST name the first three and the count of the others. The app MUST NOT say that the message is lost. (Added 2026-12-22, data-model.md §7 and §8.)

#### WSL

- **FR-050**: Every requirement MUST hold for a WSL repository with the distro's Git. The rebase editor program and the plan MUST live inside the distro.

#### Common rules

- **FR-060**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, a Git state file of the research.md R1 table, an OS fact, or a contract value. Git message text MUST NOT decide an outcome.
- **FR-061**: Start and the stop actions MUST count as mutations for 001 FR-015, FR-016, FR-023, and FR-024. The start MUST have a review step and a run step (004 contract Δ3).
- **FR-062**: Every read and every file of the plan MUST be bounded (plan.md D1, "Budgets").
- **FR-063**: The editor MUST meet keyboard access, visible focus, accessible names, non-color status cues, and both densities. The editor, the stop band texts, and the results MUST follow the approved mockup.
- **FR-064**: All visible texts MUST follow ASD-STE100 and the plan.md "Texts" section.

### Key Entities *(include if feature involves data)*

- **Range**: The selected commit (base), the branch, HEAD, the ordered commits after the base with ID, parents, subject, full message, and author, the merge count, the published set, and the other branches that point into it.
- **Todo row**: A commit and its action. A row can hold a message.
- **Group**: A head row and the Squash, Fixup, and "Fixup, use message" rows after it, with Drop rows skipped. It has a group message when it holds a Squash.
- **Plan**: The bound facts, the prepared todo or the command map, the prepared messages by commit ID, and the plan ID. It lives in the app-private store.
- **Stop**: The kind (Conflict, Edit, Stopped), the stopped commit, the step numbers, and the actions.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): SC-001 to SC-011 move to 0.1.9 with the feature. 0.1.8 does not claim them.

- **SC-001**: In every fixture of the oracle set (plan.md D15), the branch commits after the rebase (trees, messages, authors, parents) equal Git's own `git rebase -i` with the same todo and a test editor that writes the same messages.
- **SC-002**: In every autosquash fixture (at least 12 cases), the editor order and actions equal the todo of Git's own `git rebase -i --autosquash`.
- **SC-003**: In every stale fixture (a change after the editor opened, and a change between the run's re-check and Git's start through a test seam), the rebase changes no ref, index entry, or working file after the fixture's own change, and the result is stale.
- **SC-004**: In every stop fixture, the stop kind equals the plan.md D8 fact table. Under a German Git locale with the same fixtures, the kinds stay the same.
- **SC-005**: After Cancel at each step phase, fresh reads report the state that Git's own commands report, and Abort returns branch, index, and working files to the state before the rebase.
- **SC-006**: In every published-commit fixture, Start never runs while the check box is unchecked.
- **SC-007**: In every fixture, the Git configuration files are byte-equal before and after, and a fixture `core.editor` and `sequence.editor` that would write a marker file never run.
- **SC-008**: No repository hook runs before the trust approval in any fixture. After the approval, the hook records equal those of Git's own rebase.
- **SC-009**: Every editor action works without a pointer. Packaged tests prove the keys, the focus, and the announcements.
- **SC-010**: The packaged editor meets budgets B1 to B4 of plan.md "Budgets".
- **SC-011**: The WSL subset of SC-001 to SC-005 passes in `Ubuntu-26.04` with its Git.

## Assumptions

- The selected Git is at least 2.55.0 (`MINIMUM_GIT_VERSION`). Git for Windows provides `sh`, which Git already uses for hooks.
- The rebase uses the merge backend, which `--interactive` always selects.
- The app's private store survives an app restart. A WSL distro store survives `wsl --shutdown`.
- An interactive rebase from the 004 Rebase panel and a change of the root commit can come in a later feature.

## Research inputs

- Git v2.56.0 source and documentation: `sequencer.c`, `rebase-interactive.c`, `builtin/rebase.c`, `editor.c`, `run-command.c`, `wt-status.c`, `contrib/completion/git-prompt.sh`, git-rebase(1), git-var(1), gitrevisions(7), git-status(1) (research.md R0).
- Specs 003 (D7, R4, R18), 004 (D6, FR-024 to FR-028, FR-089 to FR-105), 010 (FR-010 to FR-015), and 012.
- The Git Extensions gap note of 2026-12-10 (local scratch). Git Extensions is a reference for ideas only.
