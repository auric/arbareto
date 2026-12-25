# Feature Specification: Stash Management

**Feature Branch**: `015-stash-management`

**Feature Directory**: `specs/015-stash-management`

**Created**: 2026-12-03

**Status**: Shipped in 0.1.6; open verification tasks in tasks.md (status updated 2026-12-24)

**Input**: User description (2026-12-03): stash management as feature 015. Create, list, show, apply, pop, drop, and branch from a stash entry. Git Extensions offers most of these actions. Inputs: the gap analysis of 2026-12-02, brief section "A. Stash management" (local scratch), the Git Extensions comparison rows for stash (local scratch), and `docs/project-brief.md`.

## Clarifications

### Session 2026-12-03

The brief of 2026-12-02 recommends a default for each question. The user confirmed all five defaults on 2026-12-03.

- Q: Do older stash entries show as rows in History, as Git Extensions shows them? → Confirmed by the user on 2026-12-03 ("do your recommendations"): No. Older entries show only in the Stashes group of the References sidebar. History hides the index commit and the untracked-files commit of each stash entry (FR-026).
- Q: Does the drop confirmation offer "Don't ask again", as Git Extensions does? → Confirmed by the user on 2026-12-03 ("do your recommendations"): No. The confirmation always shows. The application cannot restore a dropped entry from its own views (FR-021).
- Q: Can the user stash only some files (a path selection)? → Confirmed by the user on 2026-12-03 ("do your recommendations"): No, not in this feature. A later feature can add it from the Commit view selection.
- Q: Does Apply and Pop restore the staged state (the index) of the entry by default? → Confirmed by the user on 2026-12-03 ("do your recommendations"): Yes. A check box "Restore staged changes" is checked by default, and the user can clear it (FR-015).
- Q: Can the stash include ignored files? → Confirmed by the user on 2026-12-03 ("do your recommendations"): No. The create panel offers no option for ignored files.

### Session 2026-12-04

The user was not available. Git facts settle questions 1, 2, and 5. Questions 3 and 4 carried recommended defaults. The user confirmed both in Session 2026-12-04 (review).

- Q: Can Stash delete untracked content that the entry does not hold? → Settled from Git facts, no user decision needed: Yes. Without "Include untracked files", a push and a push with "Keep staged changes" delete an untracked folder in place of a tracked file (probe 2026-12-04, 004 FR-011, 010 research R2 P17 and P18). So the review compares the untracked paths with the HEAD tree first and refuses with `UNTRACKED_IN_WAY` (FR-013).
- Q: Can Apply, Pop, or Create branch from stash run while the index has unmerged entries? → Settled from Git facts, no user decision needed: No. Git refuses all three (probe 2026-12-04). The review refuses first with `CONFLICTED` (FR-035).
- Q: Can Apply and Pop run when the working tree has local changes? → Confirmed by the user on 2026-12-04 ("do recommendations", U-1): Yes. Arbareto requires no clean tree, as Git Extensions does not. Git refuses and changes no file when the entry touches a changed file (probe 2026-12-04). With untracked files in the entry, Git still restores them after that failure (research R18 M2-j). Fresh reads decide the outcome (FR-036).
- Q: Where does a selected stash entry show its changes? → Confirmed by the user on 2026-12-04 ("do recommendations", U-2): In the details pane of the History view, with the 005 details and diff. Git Extensions shows a stash selected in its left panel through the main revision grid and its diff views. The mockup confirms the layout (FR-009).
- Q: Does a stash hold submodule changes? → Settled from Git facts, no user decision needed: Only a staged gitlink change, and Git never moves a submodule checkout (probe 2026-12-04). A gitlink change alone gives no entry. The panel and the outcome state that submodule changes stay in place (FR-013, FR-037). Correction (research R4, 2026-12-04): with `submodule.recurse=true`, `stash push --keep-index` moved the submodule checkout. FR-037 now requires a per-command override.

### Session 2026-12-04 (plan)

The plan step aligned this spec with plan.md. No user decision changed.

- FR-020: for Pop and Create branch from stash, a fresh read before the removal that does not show the reviewed ID once does not give a `STALE_REVIEW` refusal. The apply already ran, so the outcome reports the applied changes and keeps the entry (plan.md D8, FR-030).

### Session 2026-12-04 (review)

The main session showed the T004 mockup (local scratch `stash-mockup`, `review.html` version 3, 22 boards) and plan.md "User decisions". The user replied "do recommendations". So the user accepts every recommended answer. plan.md "User decisions" and "Texts" record each answer.

- Q: U-1: Do Apply and Pop run on a tree with local changes, and Git's overwrite check decides? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes (option A). FR-036 stays as written.
- Q: U-2: Does a selected stash entry show in the History details dock? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes. FR-009 stays as written.
- Q: U-3 / M1: Three stacked lists, or a "Show" radio group? → Confirmed by the user on 2026-12-04 ("do recommendations"): Option A, three stacked lists with one shared diff. FR-009 and US2.3 stay as written.
- Q: U-4: With "Include untracked files", does Stash refuse an untracked path in the way? → Confirmed by the user on 2026-12-04 ("do recommendations"): Option A, refuse with `UNTRACKED_IN_WAY` (FR-013).
- Q: U-5: Does Create branch from stash need a working tree without tracked changes, plus the 004 in-the-way check? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes. A tracked change refuses with `local-changes` (FR-025).
- Q: U-6: Do you accept budgets B1 to B8 before any measurement? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes. plan.md "Budgets" holds them as fixed values.
- Q: U-7: For an entry with fewer than 2 parents, is there no Drop, or does Drop run `git reflog delete`? → Confirmed by the user on 2026-12-04 ("do recommendations"): Option (a), no Drop. The Drop item stays focusable and states the `not-stash-like` reason (FR-006).
- Q: M2 to M10: toolbar button, History row menu group, docked panel, Enter on a row, outcomes and drop remedy, relative date, Apply and Pop popover, empty and limit texts, FR-019 retry? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes, as drawn. M7 reuses the 005 relative date form word for word. M8 is option A, a popover.
- Q: O-10: Does a missing object get its own reason? → Confirmed by the user on 2026-12-04 ("do recommendations"): Option A. `UNKNOWN_TARGET` gains the reason `missing-object` with its own text (FR-032).
- Q: Do you approve the draft texts and the D13 trust sentence? → Confirmed by the user on 2026-12-04 ("do recommendations"): Yes, as shown on the boards, with option A of D13 (a new trust action `stash` with its own sentence).
- Text gaps: the main session decided three gaps under the same reply. These are not the user's own words. (1) Board 13 gains an outcome text for a push that stored an entry, failed, and changed working files. (2) The trust sentence names all five actions, because the trust action `stash` covers them (plan.md D10, D13). (3) `nothing-to-stash` keeps one text that also covers the case "only untracked files changed". The separate board 11 text goes, and the contract does not change.

### Session 2026-12-05

- Q: Are the draft stash texts, N10, N11, and the FR-040 list limit approved? → A: Yes ("stash texts OK").

### Session 2026-12-08

- Q: `apply --index` with other staged changes loses their staged state (Git 2.56 and 2.55). Does the review refuse it, and only on some Git versions? → Confirmed by the user on 2026-12-08: Refusal option (a), with no Git version gate. The refusal and remedy texts are approved word for word (FR-015, plan.md "Texts").
- Q: A HEAD or operation-state change between review and run gives `STALE_REVIEW` with no reason for a stash action. Which reason and text apply? → Confirmed by the user on 2026-12-08: option A. The reason `stash-changed` also covers a HEAD change, an operation-state change, and every other refusal of the run re-check. The text is "The repository or the stash list changed after the review. Nothing changed." (data-model.md, contract Δ8, plan.md D2 and "Texts").

### Session 2026-12-11

- Q: Which form does the 0.1.8 speed-up F6 take for Stash and Create branch (T110)? → A: Both actions change. Stash takes option A: `runWorkbench` carries `message`. Create branch takes option B: the popover reviews at open with no name, and the run carries `name` (contract Δ3 "Run input", data-model §5 to §7, plan.md D1, D2, D10).
- Q: D-1, where does B3 of Create branch end? → A: (a) At the popover with the focused name field (plan.md "Budgets").
- Q: D-2, what does Close do during a sent run? → A: (a) Close closes the panel, the sent run goes on, and no fallback starts (plan.md D10).
- Q: Which run responses start the automatic fallback? → A: `APPROVAL_EXPIRED`, `UNKNOWN_TARGET`, and `STALE_REVIEW` (plan.md D10).
- Q: Are the new text placements approved? → A: Yes. They reuse existing texts: T-1 for a changed fallback plan, and "Arbareto reads the Git facts." on the Create branch popover during the open review (plan.md "Texts").

## User Scenarios & Testing *(mandatory)*

Today the user can stash only through two flows. The 004 switch offers "Stash and reapply", and the 004 rebase offers Autostash. No view lists the stash entries. The References sidebar hides the stash (001 FR-056, 004 Scope Boundaries). History shows only the newest entry through `refs/stash` (002 FR-047). That row also pulls in the index commit and the untracked-files commit of the entry. `docs/project-brief.md` puts stash create, inspect, apply, pop, and drop in the daily-use scope. Git Extensions offers stash all, stash staged, a stash list, apply, pop, and drop.

### User Story 1 - Stash the current changes (Priority: P1)

A developer must leave the current work for a short time. The developer opens the stash panel from the toolbar, types an optional message, and selects Stash. The changes go into a new stash entry. The working files return to the state of HEAD.

**Why this priority**: This is the most frequent stash action. Every other story needs an entry that this story creates.

**Independent Test**: In disposable repositories, compare each result with Git's own `stash push` and the same options on a copy. Compare HEAD, the index, the working-file bytes, the untracked files, and the stash list.

**Acceptance Scenarios**:

1. **Given** 3 changed tracked files and 1 untracked file. **When** I open the stash panel and select Stash with the defaults. **Then** a new entry holds the 3 tracked changes. The untracked file stays in the folder. The Stashes group shows the new entry at the top.
2. **Given** the same changes. **When** I check "Include untracked files" and select Stash. **Then** the new entry also holds the untracked file, and the file leaves the folder.
3. **Given** staged and unstaged changes in different files. **When** I check "Keep staged changes" and select Stash. **Then** the entry holds all changes, and the staged changes stay in the index and the working files.
4. **Given** staged and unstaged changes in different files. **When** I check "Stash staged changes only" and select Stash. **Then** the entry holds only the staged changes. The unstaged changes stay in the working files.
5. **Given** a clean working tree. **When** I open the stash panel. **Then** Stash is unavailable and states the reason.
6. **Given** a branch with no commit yet. **When** I open the stash panel. **Then** Stash is unavailable and states that Git needs a first commit.

---

### User Story 2 - See the stash entries and their changes (Priority: P1)

A developer wants to know what each stash entry holds. The Stashes group of the References sidebar lists all entries, newest first. A selected entry shows its changes in the commit details and the diff view.

**Why this priority**: The user must see an entry before applying or dropping it. Without the list, older entries stay invisible in Arbareto.

**Independent Test**: Use fixtures with 0, 1, and 200 entries. The group equals Git's `stash list` in order, selector, message, and commit ID. The changes of each entry equal Git's own `stash show` output for the same parts.

**Acceptance Scenarios**:

1. **Given** 3 stash entries. **When** the repository opens. **Then** the Stashes group lists 3 rows, newest first. Each row shows the selector, the message, and the relative date.
2. **Given** no stash entry. **When** the repository opens. **Then** the Stashes group shows its empty text.
3. **Given** an entry with staged, unstaged, and untracked parts. **When** I select its row. **Then** the details show three change lists: staged changes, working-file changes, and untracked files.
4. **Given** a selected file in one of those lists. **When** I select it. **Then** the diff view shows its diff with the 005 rules.
5. **Given** History open on the default scope with a stash entry. **When** the list paints. **Then** the newest stash commit shows with its `stash` label. Its index commit and its untracked-files commit do not show as rows.

---

### User Story 3 - Apply or pop a stash entry (Priority: P1)

A developer returns to the earlier work. The developer selects Apply or Pop on an entry. Git applies the changes. Pop also removes the entry when the apply has no conflict.

**Why this priority**: This action brings the saved work back. Without it, a stash entry is a dead end in Arbareto.

**Independent Test**: In disposable repositories, compare each result with Git's own `stash apply` or `stash pop` on a copy. Fixtures include conflicts, an untracked file in the way, and an index that Git cannot restore. Other fixtures change the stash list after the review.

**Acceptance Scenarios**:

1. **Given** an entry and a clean tree. **When** I select Apply. **Then** the changes return to the working files and the index. The entry stays in the list.
2. **Given** an entry and a clean tree. **When** I select Pop. **Then** the changes return, and the entry leaves the list.
3. **Given** an entry whose changes conflict with HEAD. **When** I select Pop. **Then** the conflicted files show in the Conflicted list. The entry stays, and the outcome names its commit ID.
4. **Given** an entry with untracked files, and a file with one of those names already exists. **When** I select Apply or Pop. **Then** the review refuses before Git starts and names the files.
5. **Given** another program pushed a new stash entry after the review. **When** I confirm Pop on the reviewed entry. **Then** Arbareto applies the reviewed entry by its commit ID and removes only that entry.
6. **Given** another program dropped the reviewed entry after the review. **When** I confirm Apply or Pop. **Then** the action refuses as stale, and nothing changes.
7. **Given** an entry that changes a file with a local change. **When** I select Apply. **Then** Git refuses, the outcome states that nothing changed, and the entry stays.

---

### User Story 4 - Drop a stash entry (Priority: P2)

A developer no longer needs an entry. The developer selects Drop, reads the confirmation, and confirms. The entry leaves the list.

**Why this priority**: The list must stay manageable. Drop is destructive, so it comes after the safe actions.

**Independent Test**: In disposable repositories, the list after Drop equals Git's own `stash drop` of the same entry on a copy. A fixture that moves or removes the entry after the review keeps every other entry.

**Acceptance Scenarios**:

1. **Given** a stash row. **When** I select Drop or press Del. **Then** a confirmation opens with Cancel focused. It names the entry and its commit ID, and states the recovery limit.
2. **Given** that confirmation. **When** I press Enter on Cancel or press Escape. **Then** the dialog closes, and nothing changes.
3. **Given** that confirmation. **When** I select "Drop stash". **Then** the entry leaves the list. The outcome names the dropped commit ID.
4. **Given** another program pushed an entry after the review. **When** I confirm. **Then** Arbareto drops the reviewed entry at its new position. All other entries stay.
5. **Given** another program dropped the reviewed entry after the review. **When** I confirm. **Then** the drop refuses as stale, and the list keeps every entry.

---

### User Story 5 - Create a branch from a stash entry (Priority: P3)

A developer cannot apply an entry cleanly because the branch moved on. The developer creates a new branch at the commit where the entry was made. Arbareto switches to it and applies the entry there.

**Why this priority**: This is a recovery path for an entry that conflicts. It is less frequent than the other actions.

**Independent Test**: In disposable repositories under default configuration, the result equals Git's own `stash branch <name> <entry>` on a copy. Compare HEAD, the branch, the index, the working-file bytes, and the stash list. With `submodule.recurse=true`, the submodule checkout stays, but `git stash branch` moves it (FR-037, research R4d).

**Acceptance Scenarios**:

1. **Given** an entry and a clean tree. **When** I select "Create branch from stash…", type a valid new name, and confirm. **Then** the new branch starts at the first parent of the entry. HEAD moves to it, the changes apply, and the entry leaves the list.
2. **Given** a name that an existing branch has. **When** I type it. **Then** the popover refuses the name before Git starts.

---

### User Story 6 - Stash in a WSL repository (Priority: P2)

A developer works in a repository inside a WSL distro. All stash actions give the same results as on Windows.

**Why this priority**: Feature 006 requires parity for WSL repositories.

**Independent Test**: Repeat the fixtures of User Stories 1 to 5 in `Ubuntu-26.04` with its own Git. Compare the results with the same Git commands run in the distro on a copy.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I run each action of User Stories 1 to 5. **Then** each result equals the Windows result for the same fixture.

---

### Edge Cases

- Git creates no entry when there is nothing to stash. Git exits 0 and prints a message (verified, Git 2.56.0.windows.2). Arbareto reads `refs/stash` before and after. An unchanged value gives the outcome "Nothing to stash".
- Git can exit non-zero after it created an entry. A probe ran `stash push --staged` with a staged and an unstaged change in one file. Git exited non-zero, created an entry, and left the index and the working files unchanged. The outcome names the new entry and states that the working files did not change.
- Linked worktrees share `refs/stash` and its reflog. A probe pushed an entry in a linked worktree, and the main worktree listed it. So every worktree of a repository shows the same Stashes group, and a fixture covers this case.
- An apply with an untracked file in the way can still change files. In a probe, Git failed, applied the tracked changes, and restored no untracked file. The entry stayed. So the review refuses this case before Git starts (FR-014).
- Git cannot restore the index of the entry. In a probe, `apply --index` failed and changed no file. The outcome states that nothing changed, and suggests a retry with "Restore staged changes" cleared. If the index has staged changes, Git resets the index and then stops. The staged state is lost. The review refuses this case (FR-015).
- The index has unmerged entries. Git refuses a stash push (verified). Apply and Pop fail and keep the entry, and `stash branch` fails and creates no branch (verified). The review refuses each action first with `CONFLICTED` (FR-035).
- An untracked folder sits in place of a tracked file. A push without "Include untracked files" deletes the folder and its files, and the entry does not hold them (verified). A push with that option stores them in parent 3 (verified). The review refuses the first case with `UNTRACKED_IN_WAY` (FR-013).
- The working tree has local changes. An apply that touches a changed file fails and changes no file (verified with one and with two touched files). With untracked files in the entry, Git still restores them after that failure (verified, research R18 M2-j). An apply that touches only other files succeeds (verified). Fresh reads decide the outcome (FR-036).
- A submodule has a changed checkout. A push with only gitlink changes exits 0 and creates no entry (verified). With other changes, the entry holds a staged gitlink change, and the submodule still shows as changed after the push (verified, FR-037).
- A submodule with `submodule.<name>.ignore` set to `none`, `untracked`, or `dirty` makes Git stash a gitlink-only change. The review still refuses with "Nothing to stash" (known limit, research R4e P7). With `ignore = all`, Git skips a staged gitlink with "Stash staged changes only", and the outcome shows no new entry (R4e P13).
- The branch has no commit yet. Git refuses the push (verified). Stash is unavailable with its reason.
- `refs/stash` is absent. The group shows its empty text. Arbareto starts the ref check and the reflog read together. Git refuses the reflog read (verified), so Arbareto discards only its exit code and output. A Cancel, a deadline, a runner refusal, or the diagnostic bound of either read still ends the read.
- Git exit codes for the same failure differ between Git versions. The same `error:` failures exit 128 on Git 2.56.0.windows.2 and 1 on Git 2.55.0 in WSL (verified, 21 commands). So a non-zero exit only means failure, and fresh reads decide the outcome.
- An untracked nested repository sits in place of a tracked file. A push with "Include untracked files" deletes it, and parent 3 holds none of it (verified, Windows and WSL). The review refuses it for every option (FR-013).
- A merge with resolved conflicts is in progress. A push exits 0 and removes `MERGE_HEAD`, so Git ends the merge (verified). The review refuses every stash action while an operation is in progress.
- A blob of the entry is missing, as in a partial clone. With a missing untracked-file blob, Git changes tracked files before it fails (verified). The review checks every object of the entry, parent 3 included. It also checks each blob of the stash base that Git reads (research R18). It refuses with `UNKNOWN_TARGET` reason `missing-object` (FR-032).
- An entry has fewer than 2 parents. Git refuses apply, drop, and store for it (verified). The row shows. Apply, Pop, Create branch from stash, and Drop state the reason `not-stash-like`. Copy commit ID works (user decision U-7, 2026-12-04). Its details show the entry facts and no change lists.
- A replace ref replaces a stash commit. Git then reports the parents of the replacement (verified). The stash list read, the review object reads, and the apply and drop steps do not follow replace refs. The part lists, file changes, and Blame of a replaced entry do not follow replace refs either (plan O-8).
- Another program pushes or drops an entry after the review. The `stash@{n}` selector then names another entry. Each action binds to the reviewed commit ID (FR-020).
- A branch or tag points at the index commit or the untracked-files commit of an entry. History shows that commit as a row, because another ref reaches it (FR-026).
- The stash list holds more entries than the reflog bound. The group shows the entries up to the bound and a limit text. Entries beyond the bound do not show.
- A copy of a stash entry beyond the newest 10,000 entries is not detected. An action on the shown copy still names that record by its position (known limit).
- The stash messages or author fields make the list read larger than 8 MiB. The group shows a limit text and no list (FR-040).
- A stash message holds bytes that are not valid UTF-8, or control characters. The row shows the replacement form of the 002 text rules, and the full text in the tooltip.
- The user cancels a running action. The application re-reads the state and reports the actual result. It never reports Cancel as rollback.

## Requirements *(mandatory)*

### Scope Boundaries

Include the Stashes group of the References sidebar, the toolbar Stash button, and the stash panel. Include Show, Apply, Pop, Drop, and Create branch from stash. Include the History row rule for stash commits, the refusals, the outcomes, and WSL parity.

Exclude a stash of selected paths, of selected hunks, and of ignored files. Exclude Clear all, a rename of a stash message, and the export and import of stash entries. Exclude older stash entries as History rows. Exclude "Don't ask again" on the drop confirmation. Exclude a recovery view for dropped entries.

The no-heuristics rule applies to every requirement. Every decision comes from one of four sources. These are exact parses of machine-readable Git output and Git exit codes that the Git documentation defines for that command. The others are OS facts and contract-defined values. Git message text, timing, retry counts, and name patterns never decide an outcome. `git-stash(1)` documents no exit-code table. So fresh reads decide each stash outcome, never the exit code alone. The reads cover `refs/stash`, the stash reflog, the index, and the working files.

### Dependencies

- Feature 001 provides the operation registry with Cancel and the outcome reconciliation (FR-023). It also provides the mutation block (FR-015, FR-016), the trust approval, and the stall notice.
- Feature 002 provides the History ref set (FR-047), the stash label, and the text rules for refs and messages.
- Feature 004 provides the References sidebar and the switch stash protocol (FR-010 to FR-012). It also provides the `workbench` trust class and the Create branch name rules (FR-014).
- Feature 005 provides the commit details, the changed-file list, and the diff view.
- Feature 006 provides the WSL route.
- Feature 008 provides the alert dialog of a destructive confirmation (008 FR-008, 008 FR-047).

### Changes to earlier requirements

This feature changes these requirements for builds that include it. The plan names the task that amends each earlier text.

- **001 FR-056** (`specs/001-desktop-qualification/spec.md:474`): the Stash control becomes visible.
- **002 FR-047** (`specs/002-full-history/spec.md:221`): the set still holds `refs/stash`. History no longer shows the index commit and the untracked-files commit of a stash entry (015 FR-026).
- **004 Scope Boundaries** (`specs/004-workbench-ux/spec.md:374`): "stash management other than the stash of the switch choice" goes.
- **004 Changes to 001 FR-056** (`specs/004-workbench-ux/spec.md:402`): "Stash stays hidden as a control" goes.
- **002 contract** (`specs/002-full-history/contracts/operations.md:163`): "The sidebar does not show it" goes. The sidebar shows the Stashes group.
- README "Features" and the CHANGELOG section of the release: the user-visible change only.

### Functional Requirements

#### Entry points

- **FR-001**: The References sidebar MUST show a Stashes group after the existing groups. It MUST list every entry of the stash reflog, newest first, up to the reflog bound.
- **FR-002**: Each row MUST show the selector, such as `stash@{0}`, the message, and the relative date. The tooltip and the accessible name MUST give the full message, the commit ID, and the absolute date.
- **FR-003**: The toolbar MUST offer a Stash button with an icon, a tooltip, and an accessible name. It MUST open the stash panel.
- **FR-004**: A stash row MUST offer a menu. The items are Apply, Pop, "Create branch from stash…", Copy commit ID, and "Drop stash…". Drop MUST sit in its own last group, in the danger style, with the key text "Del". Del on a focused stash row MUST open the drop review.
- **FR-005**: The `stash` label on the History row MUST offer the same menu for the newest entry. The menu shows when the row commit ID equals the ID of position 0 in the last `readStashes` list. Note 2026-12-14: on a History stash row, the 016 "Compare" group does not show (016 spec Clarifications: chosen 2026-12-10, approved by the user 2026-12-11; `CommitActions.tsx` `compareGroup`). Note 2026-12-14: the 026 "Find in files…" group of the commit row menu shows on a stash row too; the file-row menu of a stash commit offers no "Find in files…" (026 spec Clarifications). User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…" (024 tasks.md T092).
- **FR-006**: An item that cannot run MUST stay focusable and state its reason.

#### List and show

- **FR-007**: The list MUST come from one exact read of the stash reflog with NUL-separated fields. The fields are the commit ID, the selector, the message, the commit time, and the parent IDs.
- **FR-008**: The parent count MUST decide which parts an entry has. Parent 1 is HEAD at stash time, and parent 2 is the index commit. A parent 3 holds the untracked files (git-stash(1) "DISCUSSION", verified).
- **FR-009**: A selected row MUST show the commit details of the entry and three change lists in the details pane of the History view. Staged changes compare parent 1 with parent 2. Working-file changes compare parent 1 with the entry commit, as `stash show` does. So this list also holds the staged changes. Untracked files list the tree of parent 3.
- **FR-010**: Each list MUST use the 005 changed-file list and diff view, with their bounds and their text rules. An absent part MUST show an empty text, not an empty list. The stash lists use the 005 changed-file list without its filter field and layout buttons (mockup board 03).

#### Create

- **FR-011**: The stash panel MUST be a docked, non-modal panel. It MUST offer the field Message and three check boxes. These are "Include untracked files", "Keep staged changes", and "Stash staged changes only". All check boxes MUST start cleared each time.
- **FR-012**: "Stash staged changes only" MUST clear and disable the two other check boxes. Git refuses `--staged` with `--include-untracked` (verified). Git accepts `--staged` with `--keep-index`, but the combination has no documented effect, so the panel excludes it.
- **FR-013**: Stash MUST be unavailable, with its reason, in these states. HEAD has no commit. The index has unmerged entries. A fresh status read shows no change in the scope of the chosen options. A submodule gitlink change does not count as a change in that scope (FR-037). With "Stash staged changes only", a fresh status read also shows no staged change. A staged gitlink change counts as a staged change, because Git stores it (research R4e). The message MUST be strict UTF-8, at most 8 KiB, and within the command-line bound. When "Include untracked files" is cleared, the review MUST run the 004 FR-011 comparison of the untracked paths with the HEAD tree before Git starts. A path in the way MUST refuse with `UNTRACKED_IN_WAY` and list the first 100 paths. This comparison also runs with "Stash staged changes only". The plan research step found that Git deletes no file in that case (R1), so a later change can remove it. With "Include untracked files" checked, the entry holds those files (verified). The comparison still runs and refuses a path in the way (user decision U-4, 2026-12-04). The nested-repository check of 010 research R2 P18 MUST run for every option, because the entry never holds ignored files. An untracked nested repository in place of a tracked file MUST refuse for every option too, because Git deletes it and the entry does not hold it (verified). Amended (2026-12-25, 6da3f455): Stash MUST refuse with `index-flag` while Git would lose an edit of an assume-unchanged file. This rule does not apply to "Stash staged changes only".

#### Apply and Pop

- **FR-014**: An entry can hold untracked files. Then the review MUST compare the tree paths of parent 3 with the working tree that Git's tracked step leaves. For Apply and Pop, that step is the merge. For Create branch from stash, it is the checkout to parent 1 and then the merge. A path MUST refuse with `UNTRACKED_IN_WAY` when that step keeps or writes an entry there. A leading folder MUST refuse when that step keeps or writes a file there. The refusal lists the first 100 paths. A folder at such a path MUST refuse, also when the step empties it (known limit, research R18). The review MUST count a tracked file with the assume-unchanged or the skip-worktree bit as kept by the step. So it refuses also when that file is unchanged and Git's apply exits 0 (known limit, research R18 M2-i). With no parent 3, Create branch MUST NOT refuse an edited file with either bit that the entry changes: Git's own `git stash branch` switches to the new branch and exits 128 at the merge, and the edit and the bit stay. Create branch runs the same steps and reports the new branch as an effect with `kept-failed-apply` (known limit, research R18, decision 2026-12-06). No user data is lost.
- **FR-015**: Apply and Pop MUST offer the check box "Restore staged changes", checked by default. When it is checked, Git MUST restore the index of the entry. When it is checked, the review MUST refuse with `staged-changes` when three facts hold. The index has a staged change. The index commit of the entry differs from its base. The index tree differs from the index commit. Git then resets the index to HEAD and stops, so the staged state is lost (plan.md D6 step 8). User decision 2026-12-08: refusal option (a), with no Git version gate. Clearing the check box lifts the refusal.
- **FR-016**: Apply MUST name the entry by its commit ID. Git accepts any stash-like commit for apply (git-stash(1) "apply").
- **FR-017**: Pop MUST apply the entry by its commit ID first. It MUST then remove that entry with the FR-020 binding. The removal MUST run only after an apply with exit 0 and a fresh index read with no unmerged entry. Any other apply result MUST keep the entry and name its commit ID. Git refuses a commit ID for `pop` and `drop` (verified).
- **FR-018**: After Apply or Pop, fresh reads MUST decide the outcome. The outcome MUST state the changed files, the conflicted files, and whether the entry stays. A kept entry MUST be named by its commit ID.
- **FR-019**: A failed apply that changed no file MUST state that nothing changed. When "Restore staged changes" was checked, the outcome MUST offer a retry with it cleared.

#### Drop

- **FR-020**: Each action MUST bind to the reviewed commit ID. Just before Git starts, a fresh reflog read MUST show that ID exactly once. Otherwise the action MUST refuse with `STALE_REVIEW`. For Pop and Create branch from stash, the apply already ran at that point, so the removal MUST NOT run and the outcome MUST report the applied changes and keep the entry. A removal MUST use the position of that read, not the reviewed position. After Git ends, a fresh read MUST show the ID absent and all other entries in order. Any other result MUST be reported exactly, with each removed commit ID. Known limit (plan.md D8, decision 2026-12-04): with the reviewed entry at position 0, a push by another program inside that window lets Git remove the new entry. No read sees that entry, so the outcome cannot name it. The exact report holds only when the reviewed entry is at position 1 or later.
- **FR-021**: Drop MUST open the 008 alert dialog. Cancel MUST have the first focus. The dialog MUST name the selector, the message, and the commit ID. It MUST state that Arbareto cannot restore the entry. The action button MUST read "Drop stash".
- **FR-022**: The drop outcome MUST name the dropped commit ID and Git's own command that stores it again, `git stash store <commit ID>`. The outcome MUST state that this works only until Git removes unreachable objects. Known limit: with more than 10,000 entries, the result can end as unknown and then names no commit ID. Known limit: during the drop, another writer can add more than 9,999 entries and store a listed commit ID again. The result can then name live entries as removed and offer store commands for them; such a command adds a duplicate entry and loses no data. For Pop and Create branch, an unknown result does not list the applied changes; the next workspace read shows them, and a Refresh clears the block (FR-030). Amendment (task T091): a Cancel can stop the drop after Git empties the reflog and before Git deletes `refs/stash`. `refs/stash` then still holds the removed commit ID, and `git stash store <commit ID>` changes nothing. When the fresh list is complete and empty, the outcome MUST offer `git update-ref -d refs/stash <commit ID>` and then `git stash store -m <subject> <commit ID>` instead. On WSL the outcome names the two commands without `-m <subject>` (text D1), so the stored entry gets Git's default message. When the list still holds other entries, the outcome MUST offer no command, because the delete would remove them too. Amendment (task T092): these two rules apply after any drop step that leaves `refs/stash` at a removed commit ID. The fresh reads decide, never the exit code. A `reference-transaction` hook that rejects the delete gives the empty-list case. Known limit: with Git exit 0, another writer can leave a duplicate entry at the `refs/stash` value. The outcome shows no line for the removed duplicate. The result still names its commit ID.

#### Create branch from stash

- **FR-023**: The branch name MUST pass the 004 Create branch rules. An existing branch name MUST refuse before Git starts.
- **FR-024**: The action MUST create the branch at parent 1 of the entry and switch to it. It MUST then apply the entry by its commit ID. After an apply with exit 0 and no unmerged entry, it MUST remove the entry with the FR-020 binding. Any other result MUST keep the entry and name its commit ID. Git removes no entry for `stash branch` with a commit ID (verified).
- **FR-025**: The switch to parent 1 can overwrite changes in the working tree. Then the review MUST refuse with the 004 switch rules. An edited file with the assume-unchanged or the skip-worktree bit is a known limit (FR-014).

#### History rows

- **FR-026**: History MUST NOT show parent 2 or parent 3 of a stash entry commit as a row. This holds only when no ref of the 002 FR-047 set other than `refs/stash` reaches that commit. A parent that another parent of the stash commit reaches also shows. The rule MUST use the exact parent IDs of FR-007, never the commit subject.
- **FR-027**: The newest stash commit MUST keep its row and its `stash` label (002 FR-047).

#### Common rules

- **FR-028**: Every stash mutation MUST count as a mutation for the 001 mutation block. It MUST read `refs/stash` before and after.
- **FR-029**: Every stash mutation MUST run only after trust approval of the `workbench` class. Stash push, apply, and pop run the `reference-transaction` and `post-index-change` hooks. Drop runs `reference-transaction` only when it removes the last entry. Create branch from stash also runs `post-checkout` (verified by probe, Windows and WSL). Arbareto MUST pass no hook bypass.
- **FR-030**: Cancel MUST NOT be reported as rollback. After Cancel, failure, or interruption, the application MUST re-read the state and report the actual result (001 FR-023).
- **FR-031**: A failed step MUST show its bounded output tail as plain text (001 contract §6).
- **FR-032**: An action MUST NOT download objects. A missing object MUST refuse with `UNKNOWN_TARGET` reason `missing-object` before any change (O-10, 2026-12-04).
- **FR-033**: WSL repositories MUST give the same results through the Git of the distro (feature 006).
- **FR-034**: Every visible text MUST come from the plan. Keyboard access and visible focus MUST hold for every new control. The Stashes group MUST be one Tab stop with roving focus. The controls MUST work in forced colors, both themes, both densities, and at 150% and 225% text scale.
- **FR-035**: Apply, Pop, and Create branch from stash MUST refuse with `CONFLICTED` before Git starts when a fresh index read shows unmerged entries. Git refuses all three in that state (verified).
- **FR-036**: Apply and Pop MUST NOT require a clean working tree. Git's own overwrite check decides. Exceptions: the FR-015 `staged-changes` refusal, and the FR-038 `dirty-tree` refusal. The FR-018 fresh reads MUST decide the outcome, and FR-019 applies when no file changed.
- **FR-037**: A stash action MUST NOT move a submodule checkout. Under default configuration, Git stash does not move it. With `submodule.recurse=true`, a push with "Keep staged changes" moved it (verified). So each push and apply step MUST override that setting for the one command, and MUST NOT change the user configuration. The entry holds a staged gitlink change and leaves out an unstaged one (verified). When a fresh status read shows a submodule change, the stash panel MUST state that submodule changes stay in place. The Stash outcome MUST state it too when a submodule change remains after Git ends.
- **FR-038**: When Git replaces ignored files in the way of the stash, the stash panel MUST state their count before Stash runs (plan.md O-16). Note (2026-12-22): the Apply, Pop, and Create branch popovers MUST also state the count of the ignored files that Git replaces with files of the entry, before the run. A submodule with a checkout, or a nested Git repository, in the place of a file of the entry MUST refuse with `UNTRACKED_IN_WAY` and its folder path, because Git deletes it. A file on the disk at a skip-worktree path of the entry MUST refuse the same way. Status does not show its edits, and Git can write over it. When HEAD or the entry renamed a folder, Git can write a new file into the renamed folder. The count MUST include an ignored file there. With a staged change in this state, the Apply and Pop reviews MUST refuse with `dirty-tree`, because no read gives the files that Git writes. Changed (2026-12-22): Apply, Pop, and Create branch MUST NOT refuse a folder only because Git cannot list its files. The popover MUST then state that Arbareto could not check all files, with the 017 G60 sentence. The user decides.
- **FR-039**: An entry with more than 64 parents MUST make the list read refuse with `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT`, as the history read does (known limit).
- **FR-040**: A list read whose Git output or encoded result is above 8 MiB MUST refuse with `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES` (known limit, approved by the user on 2026-12-05).

### Key Entities *(include if feature involves data)*

- **Stash entry**: The commit ID, the selector, the message, the commit time, and the parent IDs. The parent count gives its parts.
- **Stash review**: The action, the entry commit ID with its position, `refs/stash`, HEAD, the status digest, and the options. It is single-use.
- **Stash outcome**: The new, kept, or removed commit IDs and the changed and conflicted files. It also holds the remedy where one applies.
- **Panel state**: The message and the check boxes. It lives in the renderer only.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Each create fixture gives the same result as Git's own `stash push` with the same options on a copy. The check compares HEAD, the index, the working-file bytes, the untracked files, and the stash list.
- **SC-002**: In every apply, pop, and branch fixture, the same comparison holds against Git's own commands on a copy. No change is lost: it is in the working files or in a named entry.
- **SC-003**: In every stale fixture, the action removes only the reviewed entry. When that entry left the list, the action refuses, and the list keeps every entry.
- **SC-004**: In every refusal fixture, the index digest, the working-file bytes, and the stash list stay unchanged.
- **SC-005**: For 0, 1, and 200 entries, the Stashes group equals Git's `stash list`. The check compares order, selector, message, and commit ID.
- **SC-006**: In every History fixture, the index and untracked-files commits of stash entries show no row. A commit that another ref reaches still shows.
- **SC-007**: Hooks run only after approval.
- **SC-008**: Keyboard-only users complete User Stories 1 to 5. Each new control has an accessible name, visible focus, and a contrast of at least 4.5:1. This also holds in a contrast theme and at 150% and 225% text.
- **SC-009a**: Measure: input to menu paint on a stash row, for right-click and Shift+F10. Fixture: 200 stash entries. Samples: 40 opens per run on distinct rows (20 + 20). Budget: p95 at most 100 ms, and every open at most 500 ms (001 SC-005).
- **SC-009b**: Measure: menu item or Stash button to the panel or confirmation with its review or refusal. Fixture: M (5,000 commits, 10,000 files) with 100 changed files. Samples: 10 warm runs and 1 warm-up run per action. Budget: median at most 300 ms, and every run at most 500 ms (010 SC-010b).
- **SC-009c**: Measure: action button to outcome text for Stash, Apply, Pop, Drop, and Create branch (note 2026-12-14: Create branch added to match plan.md "Budgets" B4, from the table that the user accepted on 2026-12-04, U-6). Fixture: M with 100 changed files. Samples: 10 warm runs and 1 warm-up run per action. Budget: median at most 1.5 s, and every run at most 3 s (011 SC-009c).
- **SC-009d**: Measure: stash row selection to the first change list. Fixture: an entry with 1,000 changed files. Samples: 10 warm runs and 1 warm-up run. Budget: the list within 300 ms, and the first diff within 150 ms more (005 SC-001).
- **SC-009e**: During each SC-009c run, typing in the history filter keeps the 001 SC-005 targets. Each run has at least 20 inputs.
- **SC-010**: The WSL fixtures give the SC-001 to SC-004 results, and no process remains in the distro after Cancel.
- **SC-011**: Each outcome traces to an exit code, a porcelain field, or a repository read. The requirement-to-test map finds no decision by message text, timing, retry counts, or name patterns.

The SC-009 runs use the packaged Windows build, warm, on the agreed hardware. The warm-up run counts for the every-run bound, never for the median (001 spec.md:95). The same runs record CPU seconds and process-tree private bytes, with no budget. Each SC-009a to SC-009d measure also measures one cold run after a new app start. Each cold run has a budget of 2 times its warm budget. The WSL times of SC-009b and SC-009c on `Ubuntu-26.04` (1 warm-up and 3 runs each) are recorded, with no budget. These budgets copy features 005, 010, and 011. The user accepted them on 2026-12-04 (U-6, plan.md "Budgets"). Note 2026-12-14: aligned with plan.md "Budgets".

## Assumptions

- The reflog bound is the existing bound of 10,000 entries for reflog scans. This is a reviewer default.
- Drop, Pop, and Create branch use the `workbench` trust class of feature 004, like the switch stash steps. This is a reviewer default.
- The texts in this spec are proposals. The plan records the final texts, and a mockup confirms the layout before code.
- The supported Git versions accept `stash push --staged`. Git 2.35.0 added it (Git RelNotes 2.35.0). Arbareto admits Git 2.55.0.windows.3 or later on Windows and Git 2.55.0 or later in WSL.
- The commit time of the entry commit is the stash time. Git sets it at stash creation.

## Research inputs

- Git facts come from git-stash(1) and githooks(5) of Git 2.56.0.windows.2. Probes in temporary repositories in local scratch confirmed them on 2026-12-03.
- Probes on Git 2.56.0.windows.2 verified these facts:
  - A push with nothing to stash exits 0 and creates no entry.
  - The entry has 2 parents, or 3 parents with `--include-untracked`.
  - `rev-list refs/stash` reaches the entry, its index commit, and its untracked-files commit.
  - An apply with an untracked file in the way fails but applies the tracked changes. The entry stays.
  - A pop with conflicts exits 1, and the entry stays.
  - A failed index restore changes no file.
  - Git refuses a push with unmerged entries, and a push on a branch with no commit.
  - `pop` and `drop` refuse a commit ID. `stash branch` with a commit ID removes no entry.
  - Git refuses `--staged` with `--include-untracked`, and accepts `--staged` with `--keep-index`.
  - A failed `--staged` push can still create an entry.
  - Push, apply, and pop run `reference-transaction` and `post-index-change`. `stash branch` also runs `post-checkout`.
  - `stash store <commit ID>` restores a dropped entry.
  - Drop runs `reference-transaction`. The 2026-12-04 repeat found that this holds only for the drop of the last entry; a drop that leaves entries runs no hook (research.md R16).
  - Linked worktrees share `refs/stash` and its reflog.
- Probes on Git 2.56.0.windows.2 on 2026-12-04 verified these facts:
  - A push without `--include-untracked`, also with `--keep-index`, deletes an untracked folder in place of a tracked file. The entry does not hold its files.
  - A push with `--include-untracked` stores that folder in parent 3. A push with `--staged` kept that folder in the probe case.
  - With unmerged entries, `apply` and `pop` fail and keep the entry. `stash branch` fails and creates no branch.
  - An apply that touches a locally changed file fails and changes no file, with one and with two touched files. With untracked files in the entry, Git still restores them after that failure (research R18 M2-j). An apply that touches only other files exits 0.
  - A push with only gitlink changes, staged or unstaged, exits 0 and creates no entry. With other changes, the entry holds a staged gitlink change and leaves out an unstaged one. The submodule checkout does not move under default configuration (with `submodule.recurse=true`, see FR-037).
- The plan research step (research.md R1 to R17, 2026-12-04) verified an untracked path in the way of a `--staged` push and repeated every fact on WSL Git 2.55.0 in `Ubuntu-26.04`. The effects are the same. The failures exit 128 on Windows and 1 in WSL.
- Git Extensions facts come from DeepWiki for gitextensions/gitextensions. Git Extensions is GPL-3.0, so Arbareto takes ideas only. Branch from stash in Git Extensions is not verified. DeepWiki stated on 2026-12-04 that Git Extensions runs `stash apply` and `stash pop` with no clean-tree check. A stash selected in its left panel selects the revision in the main grid, and a double-click opens its stash dialog.
