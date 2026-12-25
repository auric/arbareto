# Feature Specification: History Navigation

**Feature Branch**: `019-history-navigation`

**Feature Directory**: `specs/019-history-navigation`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8; the WSL header and date probes and the open verification tasks in 0.1.9 (status updated 2026-12-20)

**Input**: User decision (2026-12-10): implement all missing Git Extensions features, in parallel. Scope of 019: go to a commit by ID or ref, back and forward through the commits the user looked at, quick search by typing in the History list, a first-parent view, author and committer filters, a date range filter, and a history of selected branches. Inputs: the Git Extensions gap scan of 2026-12-10 (local scratch, "grid-window"), specs 002, 004, 005, 014, and 015, and `docs/project-brief.md`.

## Clarifications

### Session 2026-12-10

The orchestrator answered each question with a researched default. Each answer is a default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. plan.md "User decisions" lists the real product choices.

- Q: Which selections add an entry to the Back and Forward list? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: every commit selection adds an entry. A selection by Up, Down, Page Up, Page Down, or Home replaces the newest entry when that entry also came from one of these keys. So a walk with the arrow keys gives one entry, not one entry per row (FR-021). Note 2026-12-11: FR-021 and data-model §3 say the "current" entry, and that rule holds. Commit e89f387d builds "current". "Current" and "newest" differ only after Back.
- Q: What happens when Go to commit or Back finds a commit that the shown list does not hold? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: the selection stays. An inline notice names the commit and offers the change that can show it, such as "Show all branches". The application never changes the scope, the filter, or the first-parent view by itself (FR-014, FR-024).
- Q: Which date does the date filter use, and with which precision? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: the committer date, because Git's `--since-as-filter` and `--until` compare the committer date (research.md R4). The fields take whole days in the time zone of the operating system. Both ends are inclusive. The labels say "Committed" (FR-033).
- Q: Over which rows does the quick search by typing look, and does it wrap? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: over the loaded rows of the shown list, from the selected row down, then from the first row. A subject matches when it starts with the typed text, with case ignored. The typed text stays until the user changes it; no timer clears it (FR-061 to FR-064).
- Q: How does the user select the branches of a selected-branches history? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: through the branch context menu of the References sidebar, on any local branch, remote-tracking branch, or tag. No pattern box (FR-051).
- Q: Does Go to commit trim spaces around a pasted text? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: no. The application sends the text unchanged, because a ref name can hold no space but Git, not the application, decides what the text names (FR-012).
- Q: Where do the author, committer, and date fields live? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: in a non-modal "Filter options" popover beside the 002 filter box. Each active field shows a removable chip (FR-030, FR-037).

### Session 2026-12-11

- User decision 2026-12-11: approved as stated: plan.md "User decisions" 1 to 7.
- User decision 2026-12-11: approved as stated: plan.md "User decisions" 8 (budgets B1 to B5) and 9 (no trim in Go to commit).
- The mockup review (tasks.md T006) stays open. Update 2026-12-11 (late batch): the user approved the mockup; see the next session.

### Session 2026-12-11: User decision 2026-12-11 (late batch)

The user approved the mockup boards M1 to M6 as recommended, about 23:30. This covers every proposed text and every recommended answer of the mockup review. plan.md "Texts" and D12 hold them.

- Q: Are mockup boards M1 to M6 approved? → User decision 2026-12-11 (late batch): yes, as recommended (local scratch mockup; tasks.md T006).
- Q: Which text shows while Go to resolves? → User decision 2026-12-11 (late batch): "Resolving…", with the spinner and Cancel (FR-010, plan.md D12).
- Q: Which text shows when Enter runs Go to with an empty field? → User decision 2026-12-11 (late batch): "Type a commit ID or a reference." (FR-012).
- Q: Which text shows for `MALFORMED_GIT_OUTPUT`? → User decision 2026-12-11 (late batch): "Git gave output that Arbareto cannot read: MALFORMED_GIT_OUTPUT." (FR-011).
- Q: Which accessible names do the chip ✕ buttons have? → User decision 2026-12-11 (late batch): "Clear author filter", "Clear committer filter", "Clear date filter" (FR-037).
- Q: Which text shows for a date outside the allowed range? → User decision 2026-12-11 (late batch): "The date must lie between 1970-01-01 and 9999-12-31." (FR-033).
- Q: Which text shows for a refused author or committer text? → User decision 2026-12-11 (late batch): the 002 wording with the field name, for example "Cannot search the author text. It holds a line break. Remove it and press Enter again." (FR-031).
- Q: Where do the filter chips go? → User decision 2026-12-11 (late batch): on their own second heading row, which wraps (FR-037, plan.md D12).
- Q: Which date form do the chips use? → User decision 2026-12-11 (late batch): the ISO form, for example 2026-11-01 (FR-037).
- Q: Where does the "found but not loaded" notice show, and when does it clear? → User decision 2026-12-11 (late batch): in the History notes area. It clears on the next selection (FR-014, FR-024).
- Q: Does "Show only this branch's history" stay in the selected-branches scope? → User decision 2026-12-11 (late batch): yes (FR-051).
- Q: When does the Go to popover close, and what shows a long load? → User decision 2026-12-11 (late batch): the popover closes when Git finds the commit. The existing 002 load row with Cancel shows the long load (FR-013, FR-015).

### Session 2026-12-14: User decisions 2026-12-14

- Q: Which text follows "No loaded row starts with …" while the view is not complete? → User decision 2026-12-14: the 002 text "More commits exist.". The note follows the 002 heading rule, so a list at the history limit or in filter mode shows no such text. No authoritative row total exists while the view is not complete, so the count text "<n> rows are not loaded yet." is dropped (FR-064).
- Q: Which icons do the FR-051 menu items show? → User decision 2026-12-14: the 004 rule gives each menu item a 16 px icon. "Show only this branch's history" and the 002 current-branch item show list-filter, "Add to shown history" shows list-plus, and "Remove from shown history" shows list-minus (FR-051, plan.md D12). The tag item takes list-filter as an orchestrator default that is not yet approved.
- Q: Do History label menus keep the 019 items? → Accepted default, approved by the user 2026-12-14: yes. 004 FR-014 makes the label menu and the sidebar menu one menu (FR-051).
- Q: When does the Filter options popover close? → Accepted default, approved by the user 2026-12-14: when the search of Apply finishes. A refused, failed, or stopped search keeps it open (FR-030, plan.md D12).
- Q: What does "Clear filter" do when a feature 014 path filter is active? → User decision 2026-12-14: approved. It also clears the path filter, so Go to can show the commit (FR-014, plan.md D3).

## User Scenarios & Testing *(mandatory)*

The stories use one sample repository. `main` is the current branch. It holds C1 to C7, the merge commit M8 (first parent C7, second parent L3), and C9. `feature/login` branches at C4 and holds L1 to L3. Tag `v1.0` points at C5. Author "Олена Коваль <olena@example.org>" made C2 and C6. C3 was committed on 2026-03-01 in the local time zone.

### User Story 1 - Go to a commit by ID or ref (Priority: P1)

A developer reads a commit ID in a review comment. She opens Go to commit, pastes the ID, and presses Enter. History selects that commit and shows its details, even when the row is far below the loaded rows.

**Why this priority**: It is the fastest way to reach a known commit. Git Extensions has it (Ctrl+Shift+G), and Arbareto has no equal.

**Independent Test**: In the sample repository, open Go to commit, enter each of a full ID, a short ID, `v1.0`, `feature/login`, and `HEAD~2`. Compare each selected commit with the two steps of plan.md D2: `rev-parse --verify -q --end-of-options <text>`, then `rev-parse --verify -q --end-of-options <oid>^{commit}` on the exact step 1 ID.

**Acceptance Scenarios**:

1. **Given** the History list. **When** I press Ctrl+Shift+G. **Then** a popover "Go to commit" opens with focus in its text field.
2. **Given** the popover. **When** I enter `v1.0` and press Enter. **Then** History selects C5, the details show C5, and the popover closes.
3. **Given** a 200,000-commit history with 2,000 loaded rows. **When** I go to the root commit. **Then** the list loads up to it with progress and Cancel, then selects it.
4. **Given** the popover. **When** I enter `nosuch` and press Enter. **Then** the popover stays open and states "Git did not resolve "nosuch" to a commit." The selection does not change.
5. **Given** the scope "Current branch only" on `main`. **When** I go to L3. **Then** the selection stays. A notice states "Commit <short ID> is not in the shown history." with the action "Show all branches".
6. **Given** a tree ID. **When** I go to it. **Then** the popover states that Git did not resolve it to a commit.

---

### User Story 2 - Go back and forward through looked-at commits (Priority: P1)

A developer follows a parent link, then a ref, then Go to commit. She presses Alt+Left to return to each earlier commit, and Alt+Right to go forward again.

**Why this priority**: Long history reviews jump between commits. Without Back, the user loses her place.

**Independent Test**: Select C9, click the parent link to M8, go to `v1.0`, and press Alt+Left twice. The selection is M8, then C9. Alt+Right selects M8 again.

**Acceptance Scenarios**:

1. **Given** the selections C9, M8, C5 in this order. **When** I press Alt+Left. **Then** M8 is selected. **When** I press Alt+Left again. **Then** C9 is selected, and Back is unavailable.
2. **Given** I went back to C9. **When** I select C2. **Then** Forward becomes unavailable, and the entries after C9 go.
3. **Given** I click C9 and then press Down five times. **When** I press Alt+Left. **Then** C9 is selected. Back skips the rows between, because the five key moves form one entry.
4. **Given** an entry for L3 and the scope "Current branch only". **When** I press Back to L3. **Then** the selection stays, and the notice of US1 scenario 5 shows.
5. **Given** the History heading. **When** I look at it. **Then** it shows Back and Forward icon buttons with the tooltips "Back (Alt+Left)" and "Forward (Alt+Right)".
6. **Given** a mouse with back and forward buttons. **When** I press its back button over History. **Then** Back runs.

---

### User Story 3 - Filter by author, committer, and date (Priority: P2)

A developer wants the commits that Олена made in March. She opens Filter options, enters "олена" as Author, and enters 2026-03-01 to 2026-03-31. History shows only the matching commits, with the reduced graph.

**Why this priority**: Reviews often ask "what did this person change in this period". Git can answer over the whole history.

**Independent Test**: For each field combination, compare the shown matches with `git rev-list` with the same flags over the same start points.

**Acceptance Scenarios**:

1. **Given** Filter options. **When** I enter Author "олена" and press Enter. **Then** filter mode shows C2 and C6. A chip "Author: олена ✕" shows.
2. **Given** Author "OLENA@EXAMPLE". **When** the search ends. **Then** it shows the same commits, because the text matches the name and the email address with case ignored.
3. **Given** Committed on or after 2026-03-01 and on or before 2026-03-01. **When** the search ends. **Then** it shows C3, and no commit committed on another local day.
4. **Given** an on-or-after date later than the on-or-before date. **When** I press Enter. **Then** the popover states "The start date is after the end date." and no search starts.
5. **Given** the message text "fix" and Author "олена". **When** the search ends. **Then** each shown commit matches both.
6. **Given** active author and date chips. **When** I select ✕ on the author chip. **Then** the author field clears, and the search runs again with the dates only.
7. **Given** highlight mode. **When** I apply an author. **Then** the full history shows, and Next match and Previous match move over the author matches.

---

### User Story 4 - Show the first-parent history (Priority: P2)

A developer wants the history of `main` as a list of merges and direct commits, without the commits of merged branches. She checks View ▸ First parent only.

**Why this priority**: The view gives a short overview of a busy main branch. Git Extensions offers it.

**Independent Test**: Compare the rows with `git rev-list --first-parent --date-order` over the same start points. Compare each edge with the first parent of its row.

**Acceptance Scenarios**:

1. **Given** the scope "Current branch only" on `main`. **When** I check First parent only. **Then** the rows are C9, M8, and C7 to C1. L1 to L3 do not show. A chip "First parent only ✕" shows.
2. **Given** that view. **When** I look at M8. **Then** its graph edge goes only to C7. Its row states "Merge: 2 parents" in its accessible name and tooltip, without color.
3. **Given** M8 selected. **When** I look at the details. **Then** both parents C7 and L3 show with their links.
4. **Given** a message filter. **When** I check First parent only. **Then** the search runs again over the first-parent history.

---

### User Story 5 - Show the history of selected branches (Priority: P2)

A developer wants to compare `main` and `feature/login` only. She selects Show only this branch's history on `feature/login`, then Add to shown history on `main`.

**Why this priority**: Repositories with many branches give a dense graph. Git Extensions offers a branch filter. 002 offers only all branches or the current branch.

**Independent Test**: Compare the rows with `git rev-list --date-order` over the commits of the selected refs.

**Acceptance Scenarios**:

1. **Given** the References sidebar. **When** I select Show only this branch's history on `feature/login`, which is not the current branch. **Then** History shows only the commits that `feature/login` reaches. A chip "Branches: feature/login ✕" shows.
2. **Given** that view. **When** I select Add to shown history on `main`, the current branch. **Then** History shows the commits of both. The chip states "Branches: 2 ✕", and its tooltip lists both names.
3. **Given** that view. **When** another tool deletes `feature/login`, and I select Refresh. **Then** the view shows `main` only, and the chip tooltip states "feature/login (missing)".
4. **Given** that view. **When** I select ✕ on the chip. **Then** History shows all branches.
5. **Given** the scope all branches and the current branch row. **When** I open its menu. **Then** Show only this branch's history selects the 002 scope "Current branch only", as before.

---

### User Story 6 - Find a row by typing (Priority: P3)

A developer has the History list focused. She types "upd". The selection moves to the next loaded row whose subject starts with "upd". Alt+Down moves to the next such row.

**Why this priority**: It is a small speed-up for keyboard users. Git Extensions offers it.

**Independent Test**: For a scripted key sequence, compare each selected row with a reference function over the loaded subjects.

**Acceptance Scenarios**:

1. **Given** focus in the History list. **When** I type "upd". **Then** the heading shows "Find: upd", and the first loaded row from the selection down whose subject starts with "upd" is selected.
2. **Given** "Find: upd". **When** I press Alt+Down. **Then** the next such row is selected. After the last one, the search continues from the first row and states that.
3. **Given** "Find: upd". **When** I press Backspace. **Then** the text becomes "up". **When** I press Escape. **Then** the text clears and the selection stays.
4. **Given** no loaded row starts with "zzz" and more rows exist. **When** I type "zzz". **Then** the selection stays, and the heading states "No loaded row starts with "zzz"." and "More commits exist.".

---

### User Story 7 - Use the features in a WSL repository (Priority: P3)

Scope note 2026-12-15 (user decision): the WSL header and date probes move to 0.1.9 (task T022). In 0.1.8, an author, committer, or date search in a WSL repository refuses with `WSL_UNSUPPORTED` and shows "Filter options are not available for WSL repositories yet." (user decision 2026-12-16). The other US1 to US6 features work in WSL. Windows repositories are not affected. The requirements stay. Note 2026-12-24: T022 is built. These searches now work in a WSL repository, and the text is removed.

A developer opens a repository inside `Ubuntu-26.04`. Every feature of US1 to US6 works through the distro's Git with the same results.

**Why this priority**: 006 requires WSL parity for History.

**Independent Test**: Run the US1 to US6 oracle cases in `Ubuntu-26.04` with Git 2.55.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I go to `v1.0`, filter by author and dates, and check First parent only. **Then** each result equals the distro Git's output.

### Edge Cases

- The Go to text is an ambiguous short ID. Git does not resolve it, so the popover states the refusal of FR-011.
- The Go to text starts with "-". `--end-of-options` makes Git read it as a revision, never as an option.
- The Go to text uses reflog syntax, such as `HEAD@{1}` or `main@{yesterday}`. Git resolves it by its own rules. The application adds no rule.
- The Go to text is `:/fix`. Git searches the messages for it. The read keeps Cancel and the deadline of FR-002.
- Go to finds a commit beyond the 002 commit bound of the view. The view cannot reach it. The notice states that the view stopped at its limit.
- A Back entry names a commit that another tool removed. The read finds no row, so the notice of FR-024 shows.
- The repository changes during Go to. The 002 stale and notice rules apply to the view. The resolved ID stays valid for that one read only.
- An author text holds pattern characters, quotes, or a leading "-". They match as plain text (002 FR-022).
- The author is stored in a legacy encoding. The search compares the UTF-8 form, as 002 FR-024 does for messages.
- A daylight-saving change makes a local day 23 or 25 hours long. The day bounds come from the operating system time zone, so the range covers that whole day.
- A commit has a committer date in the future, or clock skew. `--since-as-filter` visits every commit, so the date test applies to each commit alone.
- First parent only on a history that holds only merges. Each row shows its merge mark.
- First parent only with a 014 path filter. Git simplifies the first-parent history by the paths. The 014 unordered merge applies.
- Selected branches hold a tag that ends at a tree. It gives no start point, as 002 FR-050 states.
- All selected branches are gone at Refresh. The list is empty and states "None of the selected branches exists." with the action "Show all branches".
- Type-ahead on a CJK layout. The list is not editable, so WebView2 starts no IME composition there (constitution VI). Characters that need composition do not reach the search.
- Type-ahead while a load or a search runs. The search covers the rows loaded when it starts.

## Requirements *(mandatory)*

### Scope Boundaries

Include Go to commit, Back and Forward, the author, committer, and date filter fields, the first-parent view, the selected-branches scope, and type-ahead in the History list. Include WSL parity, the refusals, and the keys.

Exclude a branch name pattern box, author-date filtering, a time of day in the date fields, and a mailmap option. Exclude a persistent navigation list across sessions. Exclude "highlight selected branch" and "gray non-relatives". Exclude Go to parent and Go to child keys; 002 and 005 already give parent and child links. Exclude the reflog view (feature 021) and the diff options (feature 016).

The no-heuristics rule applies to every requirement. Every decision comes from exact parses of machine-readable Git output, Git exit codes that the Git documentation defines, OS facts, or contract-defined values. `git-rev-parse(1)` defines only zero and non-zero for `--verify -q`. So Go to has one refusal for every non-zero exit, with no sub-classification. The Git documentation defines no format for the `--since` and `--until` dates, so a probe on each Git installation proves the date form before use (FR-035, research.md R4).

### Dependencies

- Feature 001 provides the operation registry with Cancel, the deadlines, the trust gate, and the response targets of SC-005.
- Feature 002 provides the history view, the ref set, the progressive load, the message search, filter mode and highlight mode, the reduced graph, the matching probe, and the scope switch.
- Feature 004 provides the References sidebar and its branch context menu.
- Feature 005 provides `revealOid` (005 FR-056) and the commit details links.
- Feature 006 provides the WSL route.
- Feature 014 provides the path filter, its chip row, and the unordered search merge.
- Feature 015 provides the stash row rule (015 FR-026).

### Changes to earlier requirements

This feature changes these requirements for builds that include it. Task T003 appends a note to each cited line.

- **002 FR-015** (`specs/002-full-history/spec.md:164`): in the first-parent view, edges follow the first parent of each row only (019 FR-042).
- **002 FR-001** (`specs/002-full-history/spec.md:143`): a third ref set exists, the selected-branches set of 019 FR-050.
- **002 FR-025** (`specs/002-full-history/spec.md:181`): the matching probe also runs for a search with author or committer text, and it gains header cases (019 FR-031).
- **002 FR-027** (`specs/002-full-history/spec.md:183`): empty text with an author, committer, or date field is a search, not the full history (019 FR-036).
- **002 FR-035** (`specs/002-full-history/spec.md:194`): a search with author, committer, or date fields states the 019 no-match text (019 FR-039).
- **002 FR-049** (`specs/002-full-history/spec.md:223`): a third scope "selected branches" exists. The branch context menu shows Show only this branch's history on every branch row and tag row (019 FR-050, FR-051).
- **004 FR-014** (`specs/004-workbench-ux/spec.md:440`): the branch menus of local and remote-tracking branches gain the FR-051 items. Tag rows get a menu with the FR-051 items.
- **002 contract `openHistory`** (`specs/002-full-history/contracts/operations.md:22`): the payload gains `firstParent` and the scope `selected` with `refs` (019 contract Δ1).
- **002 contract `searchHistory`** (`specs/002-full-history/contracts/operations.md:129`): the command gains the 019 filter items and `--first-parent` (019 contract Δ2).
- **014 FR-014** (`specs/014-file-history-tree/spec.md` FR-014): a first-parent switch and a filter field change also keep the path filter and run the search again. The note is in 014 since 2026-12-14.
- README "Features" and the CHANGELOG section of the release: the user-visible change only.

### Functional Requirements

#### Common rules

- **FR-001**: Every decision MUST come from an authoritative fact (Scope Boundaries). Where none exists, the operation MUST refuse with a typed reason.
- **FR-002**: Each new Git read MUST bound its output, support Cancel, and have a deadline, as the 001 operation rules require.
- **FR-003**: Each input refusal MUST happen before any Git process starts.
- **FR-004**: Each feature MUST work for WSL2 repositories through the distro's Git with the same results.
- **FR-005**: The feature MUST change no repository data, no ref, and no Git configuration.

#### Go to commit

- **FR-010**: Ctrl+Shift+G with focus in the History view, and the History heading button "Go to commit", MUST open a non-modal popover with one text field. Enter in the field MUST start the read. Escape MUST close the popover.
- **FR-011**: The service MUST resolve the text in the two steps of plan.md D2: `rev-parse --verify -q --end-of-options <text>`, then `rev-parse --verify -q --end-of-options <oid>^{commit}` on the exact step 1 ID. Exit 0 of both steps with one full object ID line each MUST give the step 2 commit. A non-zero exit of either step MUST give the refusal `REVISION_NOT_RESOLVED`, shown as "Git did not resolve "<text>" to a commit.". Exit 0 of step 1 with exactly `^<object ID>` and one LF is an exclusion (gitrevisions(7)) and MUST give `REVISION_NOT_RESOLVED`. Other output MUST give `MALFORMED_GIT_OUTPUT`. Note 2026-12-11 (late batch): the text of `MALFORMED_GIT_OUTPUT` is "Git gave output that Arbareto cannot read: MALFORMED_GIT_OUTPUT.".
- **FR-012**: The text MUST be well-formed UTF-8 with 1 to 1,024 bytes. A line break or a NUL character MUST give a typed refusal that names the character. The application MUST send the text unchanged, without trimming. Note 2026-12-11 (late batch): Enter with an empty field gives "Type a commit ID or a reference.".
- **FR-013**: A resolved commit MUST be selected in the shown list by the 005 `revealOid` rule. When the full list has not loaded the commit, the list MUST load up to it with progress and Cancel. A stale view MUST keep its 002 stale notice and select nothing until Refresh. Note 2026-12-11 (late batch): the existing 002 load row with Cancel shows the long load.
- **FR-014**: When the shown list does not hold the commit, the selection MUST stay. A notice MUST state "Commit <short ID> is not in the shown history.". It MUST offer each change that applies, from these: "Show all branches" when the scope is not all branches, "Show all parents" when First parent only is on, and "Clear filter" when filter mode shows a search. When the view stopped at the 002 commit bound before the commit, the notice MUST state the limit instead. In filter mode with a running search, when the search has not yet reached the commit, the notice MUST state "The filter search is still running. Arbareto goes to the commit when it ends.". The application MUST NOT apply a change by itself. Note 2026-12-11 (late batch): the notice shows in the History notes area and clears on the next selection. User decision 2026-12-14: "Clear filter" also clears the feature 014 path filter (approved). User decision 2026-12-22: a click on a branch, tag, parent, child, stash commit, or blame line MUST use the same load and the same notice (T060).
- **FR-015**: The popover MUST close after a selection. After a refusal, it MUST stay open with the text. Note 2026-12-11 (late batch): the popover closes when Git finds the commit, before a long load ends (FR-013). Note 2026-12-11 (alignment): this note replaces "after a selection" in the first sentence. The popover MUST close when Git finds the commit (plan.md D3 and D12).

#### Back and Forward

- **FR-020**: Each repository window MUST keep a navigation list of commit IDs, at most 100 entries, and a current position. The oldest entry MUST go when a new entry exceeds the bound. Working directory and Index rows MUST NOT be entries.
- **FR-021**: Each commit selection that the user makes MUST add an entry after the current position, unless the commit equals the current entry. User selections are a pointer selection, a key move, Enter, a details link, a reference in the sidebar or a row label, Next match and Previous match, End, Go to commit, and find by typing. Selections that the application makes add no entry: the selection at view open, the 002 Refresh keep or fallback, the 002 FR-042 mode-switch move, and the kept selection of a scope or first-parent switch. A selection by Up, Down, Page Up, Page Down, or Home MUST replace the current entry when that entry also came from one of these keys. Back and Forward MUST move the position and add no entry.
- **FR-022**: A new entry MUST remove the entries after the current position.
- **FR-023**: Alt+Left MUST run Back and Alt+Right MUST run Forward, with focus in the History list, the commit details, or the changed-file list. The mouse back and forward buttons over the History view MUST do the same. The History heading MUST show Back and Forward icon buttons. Each MUST be unavailable at its end of the list. The keys MUST NOT start WebView2 page navigation. In the Blame view, Alt+Left keeps its 005 meaning.
- **FR-024**: When the shown list does not hold the target commit, the position MUST move, the selection MUST stay, and the FR-014 notice MUST show. Note 2026-12-11 (late batch): the FR-014 placement and clear rule apply.
- **FR-025**: When the full list has not loaded the target, Back and Forward MUST load up to it as FR-013 states.
- **FR-026**: The list MUST stay through Refresh, a scope switch, a first-parent switch, and filter changes. Closing or switching the repository MUST clear it.

#### Author, committer, and date filters

- **FR-030**: A "Filter options" button beside the 002 filter box MUST open a non-modal popover with the fields Author, Committer, Committed on or after, and Committed on or before. Enter in a field, or Apply, MUST start the search. Clear MUST empty the four fields.
- **FR-031**: Author and Committer text MUST follow the 002 message text rules: literal matching (FR-022), case folding (FR-023), locale independence (FR-024), the probe refusal (FR-025), the 1,024-byte bound (FR-026), and the refused characters (FR-028). Git MUST match the text against the name and the email address of the raw commit header, without mailmap. The field tooltip MUST state "Matches the name and the email address.". Note 2026-12-11 (late batch): a refused text uses the 002 wording with the field name, for example "Cannot search the author text. It holds a line break. Remove it and press Enter again.".
- **FR-032**: All active fields, the message text, and the 014 paths MUST combine: a commit matches only when it matches each of them.
- **FR-033**: The date fields MUST take whole days in the operating system time zone. On or after MUST mean from 00:00:00 of that local day. On or before MUST mean up to 23:59:59 of that local day. Both ends MUST be inclusive. The dates MUST apply to the committer date. A start date after the end date MUST give a refusal before any Git process. A date MUST lie between 1970-01-01 and 9999-12-31. When the start of the on-or-after day lies before the Unix epoch in the local time zone, the renderer MUST send 0, because Git stores no commit time below 0. Note 2026-12-11 (late batch): a date outside the range gives "The date must lie between 1970-01-01 and 9999-12-31.".
- **FR-034**: The service MUST pass each date as `@<seconds> +0000` to `--since-as-filter` and `--until`. No user text MUST reach these options.
- **FR-035**: Before the first search with a date in each view, the service MUST run the date probe of research.md R4. A failed probe MUST give the typed refusal `DATE_FILTER_UNSUPPORTED`, with no fallback.
- **FR-036**: The fields MUST form one search with the message text. Filter mode, highlight mode, the reduced graph, the counts, Next match and Previous match, and Cancel MUST follow the 002 rules. Fields without message text MUST form a search; empty text then does not mean no filter.
- **FR-037**: Each active field MUST show a chip beside the scope chip: "Author: <text> ✕", "Committer: <text> ✕", and one date chip "Committed: <from> to <to> ✕", "Committed: on or after <from> ✕", or "Committed: on or before <to> ✕". ✕ MUST clear that field and run the search again. When no field and no text remain, the search MUST end. Note 2026-12-11 (late batch): the chips go on their own second heading row, which wraps. Chip dates use the ISO form (2026-11-01). The ✕ accessible names are "Clear author filter", "Clear committer filter", and "Clear date filter".
- **FR-038**: Refresh, a scope switch, and a first-parent switch MUST keep the fields and run the search again on the new view, in the same mode.
- **FR-039**: When no commit matches a search with a field, filter mode MUST state "No commit matches the filter.".

#### First parent only

- **FR-040**: The View menu MUST hold the checkbox "First parent only", off by default. It MUST combine with every scope. While it is on, the History heading MUST show the removable chip "First parent only ✕". The setting MUST last for the window session only, as the 002 scope does.
- **FR-041**: The view MUST hold exactly the commits of `rev-list --first-parent` over its start points, in the 002 order rules.
- **FR-042**: Each row MUST join only to its first parent. A row with more than one parent MUST state "Merge: <n> parents" in its accessible name and tooltip, with a mark that does not depend on color. The details pane MUST keep every parent and its link.
- **FR-043**: A switch MUST start a new view. It MUST keep the selected commit when the new view holds it. Searches MUST run with `--first-parent` in this view.

#### Selected branches

- **FR-050**: History MUST offer a third scope, selected branches. Its start points MUST be the commits of the selected refs only. Rows MUST show the labels of every captured 002 FR-047 ref.
- **FR-051**: The References sidebar menu of a local branch, a remote-tracking branch, or a tag that is not the current branch MUST show "Show only this branch's history" (for a tag, "Show only this tag's history"). It MUST select the selected-branches scope with that one ref. While that scope is active, each such menu MUST show "Add to shown history" or "Remove from shown history". On the current branch, the 002 FR-049 item stays. While the selected-branches scope is active, the current branch also shows Add to shown history or Remove from shown history. A tag row has no menu before 019; 019 adds one that holds only its items (feature 017 can add tag commands to it). Note 2026-12-11 (late batch): "Show only this branch's history" (or "Show only this tag's history") stays in the menu while the selected-branches scope is active. Note 2026-12-13: A History branch label shows the same items, because 004 FR-014 gives it the same menu as the sidebar. Note 2026-12-14: The user approved this default. Each item shows its 16 px icon: list-filter on "Show only this branch's history" and on the 002 current-branch item, list-plus on Add, and list-minus on Remove. "Show only this tag's history" also shows list-filter, because the 004 rule needs an icon (orchestrator default 2026-12-14; waits for the user's approval, tasks.md T062).
- **FR-052**: The scope MUST show the chip "Branches: <name> ✕" for one ref and "Branches: <n> ✕" for more, with a tooltip that lists every name. ✕ MUST select all branches. Removing the last ref MUST select all branches.
- **FR-053**: The view MUST keep the full ref names. A selected ref that is missing at a capture MUST show as "<name> (missing)" in the chip tooltip. When no selected ref exists, the list MUST be empty and state "None of the selected branches exists." with the action "Show all branches".
- **FR-054**: The View menu checkbox "Current branch only" MUST stay unchecked in this scope. Checking it MUST select the current-branch scope.

#### Find by typing

- **FR-060**: With focus in the History list, a key that gives one printable character, without Ctrl, Alt, or Meta, MUST add the character to the find text. Space MUST count only when the find text is not empty. The find text MUST hold at most 256 UTF-16 code units.
- **FR-061**: A row MUST match when its subject, lower-cased by the ECMAScript `toLowerCase` rule, starts with the lower-cased find text. The search MUST cover the rows of the shown list that the view has loaded, as the 002 loaded row count states. It MUST start at the selected row for a typed character, and at the row after it for Alt+Down. It MUST continue from the first row and end before its start row.
- **FR-062**: Alt+Down MUST select the next match and Alt+Up the previous match. A search that passes the end MUST state "Search continued from the top." (or "from the bottom.").
- **FR-063**: The heading MUST show the find text as "Find: <text>" in a polite live region. Backspace MUST remove the last character. Escape MUST clear the text and keep the selection. With a non-empty find text, Escape acts only on the find text; with an empty find text, Escape keeps its 002 meaning. Any other key, a pointer selection, or focus leaving the list MUST clear the text. No timer MUST clear it.
- **FR-064**: Without a match, the selection MUST stay. The heading MUST state "No loaded row starts with "<text>".". When the find result is not complete (contract Δ5 `complete`), it MUST add the 002 text "More commits exist." by the 002 heading rule: no text at the history limit (`OUTPUT_LIMIT`) or in filter mode (user decision 2026-12-14). No authoritative row total exists while the view is not complete.
- **FR-065**: A long search MUST show progress and support Cancel by Escape. While it runs, Escape MUST cancel it and keep the find text. A new character MUST cancel the running search and start a new one.

#### Responsiveness

- **FR-070**: Every 019 workflow MUST meet the 001 SC-005 response targets. Cancel MUST respond while Git works.

### Key Entities *(include if feature involves data)*

- **Navigation list**: Up to 100 commit IDs, a current position, and for each entry the flag "came from a step key". It lives in the renderer for one repository window.
- **Filter fields**: Author text, committer text, and two optional local dates. Together with the 002 text and the 014 paths, they form one search.
- **View options**: The 002 scope (all, current, or selected), the selected ref names, and the first-parent flag. They bind to one history view.
- **Find text**: Up to 256 UTF-16 code units, the start row, and the search state.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): in 0.1.8, SC-011 excludes the SC-003 author and committer cases and the SC-004 date cases in WSL. These cases move to 0.1.9.

Scope note 2026-12-20: SC-011 is not verified in 0.1.8. `tests/wsl/history-nav-wsl.test.ts` and `tests/wsl/history-nav-facts.test.ts` do not exist, and the T011 WSL fact gate did not run. All of SC-011 has Target 0.1.9 (user decision 2026-12-20). SC-008 and SC-010 are not verified in 0.1.8: B1 to B5 and the SC-010 targets were never measured (T042, T043). Target 0.1.9 (user decision 2026-12-20). Update 2026-12-24: the facts file exists (262164e5). It has no WSL run. Update 2026-12-25: `history-nav-wsl.test.ts` is green in WSL (8 pass). The facts file ran without a UTF-8 locale and needs one more run (T011). The second run with `LC_ALL=C.UTF-8` matches in all 57 observations, so T011 is done.

These outcomes are qualification targets, not measured results. SC-008 values are proposed and need the user's approval (plan.md "Budgets" B1 to B5). The user approved them as stated on 2026-12-11.

- **SC-001**: For every Go to case of plan.md D13, the result equals the two steps of plan.md D2: `rev-parse --verify -q --end-of-options <text>`, then `rev-parse --verify -q --end-of-options <oid>^{commit}` on the exact step 1 ID: the same commit, or a refusal for every non-zero exit. A found commit is selected exactly when Git's list of the view holds it.
- **SC-002**: For a scripted sequence of 150 selections, Back, and Forward, the navigation list equals the reference model of FR-020 to FR-022 after every step.
- **SC-003**: For every filter case of plan.md D13, filter mode shows exactly the commits of `git rev-list` with the same flags and start points, in the full-history order. The cases include Ukrainian names in both cases, an email address, a legacy-encoded author, pattern characters, and each field combination.
- **SC-004**: For every date case, the matches equal Git's for the probe bounds. The cases include commits one second before, at, and after each bound, and a daylight-saving day in two time zones.
- **SC-005**: In the first-parent view, the rows equal `git rev-list --first-parent --date-order` over the start points, and each edge equals the first parent of its row.
- **SC-006**: In the selected-branches scope, the rows equal `git rev-list --date-order` over the commits of the selected refs.
- **SC-007**: For a scripted key sequence on a 10,000-row fixture, every type-ahead selection equals the reference function over the loaded subjects.
- **SC-008**: In the packaged application on the 200,000-commit fixture, a type-ahead search with no match over 200,000 loaded rows ends within the B1 budget, within the B5 memory bound, with CPU and process-tree memory recorded. An author search adds at most 10% or 500 ms to Git's own time, whichever is larger (the 002 SC-006 rule).
- **SC-009**: Each refused input shows its typed reason and starts no Git process.
- **SC-010**: In the packaged application, every 019 workflow meets the 001 SC-005 targets. Windows never reports the window as not responding.
- **SC-011**: In `Ubuntu-26.04` with Git 2.55, SC-001 to SC-007 give the same results.
- **SC-012**: After every fixture run, the repository files are byte-identical to their state before the run.

## Assumptions

- The minimum Git is 2.55 (001). `--since-as-filter` exists since Git 2.37.
- The row date of 002 is the author date. The date filter uses the committer date. The labels say "Committed" so the difference shows.
- The author text in rows comes from the raw header (002 `history.ts`), and `rev-list --author` matches the raw header. `rev-list` rejects `--use-mailmap` (research.md R3). So the filter and the rows agree.
- The navigation list and the view options do not persist across sessions.
- A WSL repository uses the same probes through the distro's Git.
