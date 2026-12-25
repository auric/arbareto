# Feature Specification: Bisect

**Feature Branch**: `024-bisect`

**Feature Directory**: `specs/024-bisect`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8; open verification tasks in tasks.md (status updated 2026-12-24)

**Input**: User description (2026-12-10): bisect as feature 024. Start a bisect from History: mark good and bad commits from the commit menu. Mark the current commit good, bad, or skip. Show the remaining range in the History list. Stop the bisect (bisect reset) and show the result. Git reports the first bad commit only as message text, so the result must come from the bisect refs. `bisect run` with a user script is out of scope. Inputs: the Git Extensions gap analysis of 2026-12-10 (local scratch, row "Bisect"), specs 002, 004, and 010, and `docs/project-brief.md`.

## Clarifications

### Session 2026-12-10

The user decided on 2026-12-10 to add all missing Git Extensions features and to let the orchestrator pick the recommended defaults. Each answer below is a default chosen by the orchestrator, 2026-12-10. The user approved defaults 1 to 5 on 2026-12-11 (session 2026-12-11). Git facts settle questions 6 and 7. Note (2026-12-11): the old text was "open for the user".

- Q: Does each mark ask for a confirmation? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Only the start asks (FR-010). The start confirmation states that Git checks out commits and that Stop returns. Later marks run at once, as `git bisect good` and `git bisect bad` do.
- Q: Can a mark run with uncommitted changes to tracked files? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Git carries changes that do not conflict into each tested commit, so the test result would not belong to that commit. The start, each mark, Next, and Stop with "Return to the start" refuse with `dirty-tree` (FR-005).
- Q: Where does Stop leave HEAD? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: The Stop dialog preselects "Return to the start" (`git bisect reset`). The second choice is "Stay at the current commit" (`git bisect reset HEAD`). The git-bisect(1) documentation defines both forms (FR-030).
- Q: Does the History list filter to the remaining range automatically? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. The bisect labels always show. The toggle "Show bisect range only" in the bisect bar filters the list. It starts off, and the History scope of feature 002 does not change by itself (FR-020, FR-021). Superseded by user decision 2026-12-11: the toggle is dropped, and History never filters to the range.
- Q: Does Arbareto continue a bisect that a terminal started with custom terms, a path filter, `--first-parent`, `--no-checkout`, or `--reset-when-found`? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Arbareto shows the bisect bar with the reason, and only Stop is available. The result rule of FR-024 holds only for a plain session (research R4).
- Q: Can a good commit be a commit that is not an ancestor of the bad commit? → Settled from Git facts, no user decision needed: Yes, as Git allows. Merge histories make this normal (probe P2). Git then checks the merge bases once (bisect.c `check_good_are_ancestors_of_bad`) and records the pass in `BISECT_ANCESTORS_OK`. Arbareto follows the same rule to derive the state (FR-024, FR-026, research R3).
- Q: Can Arbareto read the first bad commit from Git's output? → Settled from Git facts, no user decision needed: No. Git prints the result as text only, and git-bisect(1) defines no exit code for it. git-bisect(1) states that `refs/bisect/bad` points at the first bad commit when no revision is left to test. git-rev-list(1) defines that end as a commit chain of length one. So a fresh ref and range read decides the result (FR-024, research R3).

### Session 2026-12-11

The user reviewed the batched decision pack (local scratch). The mockup boards B1 to B4 (plan.md U-6) are not part of the first two decisions. The user approved them later on 2026-12-11.

- User decision 2026-12-11: approved as stated: U-1 (only the start asks), U-2 (refuse marks with uncommitted tracked changes), U-3 (Stop preselects "Return to the start"), U-4 (no automatic History filter), U-5 (no continue of a terminal bisect with custom terms or options).
- User decision 2026-12-11: approved as stated: SC-007 budgets (mark to bar median at most 1 s, `readBisect` median at most 150 ms).
- User decision 2026-12-11: approved the mockup boards B1 to B4 (local scratch mockup) as recommended (plan.md U-6). The approval covers the boards, their texts as drawn, and the five answers below.
- User decision 2026-12-11: drop "Show bisect range only". The 002 History page reader cannot filter to the range (research R8 O-1), so the toggle could only refuse. FR-021, US1 scenario 5 (last sentence), US2 scenario 2, and the 002 FR-049 change are dropped.
- User decision 2026-12-11: the bisect bar can wrap to two rows at 225% text scale or in a narrow pane. At normal size, it stays one row (FR-041).
- User decision 2026-12-11: the bisect labels get colors as an extra cue next to the text and the icon. Bad uses the removed red, good uses the added green, and skip uses a grey dashed border. Forced colors use the system text and canvas colors and keep the dashed border (FR-022).
- User decision 2026-12-11: the skip outcome reads "Marked <short ID> as skipped." (plan.md D11 `OUTCOME_MARKED`).
- User decision 2026-12-11: "Stop bisect" is not a danger (red) button. Stop only ends the bisect session (plan.md D8).

### Session 2026-12-11 (late batch)

- Q: Which words do the six texts get that the approved mockup marks "TEXT NEEDS APPROVAL"? → User decision 2026-12-11 (late batch): the wordings of the local scratch wording pack, as recommended. `OPERATION_IN_PROGRESS` names the running operation, with the NoticeBand fallback for an unknown operation. plan.md D11 "Approved texts (late batch)" records all six (FR-005, FR-006, FR-015).

## User Scenarios & Testing *(mandatory)*

Feature 002 shows the full history. Feature 004 provides the detached switch and the workbench review and run frame. Feature 010 provides the commit menu. Git Extensions offers bisect through the Commands menu and the revision grid menu. Arbareto puts the bisect actions into the 010 commit menu and a bisect bar above the History list.

### User Story 1 - Start a bisect and test commits (Priority: P1)

A developer knows a commit with a bug and an older commit without it. In History, the developer marks the first as bad and the second as good from the commit menu. Git checks out a commit in the middle. The developer tests it and selects Good, Bad, or Skip in the bisect bar until Arbareto shows the first bad commit.

**Why this priority**: This is the whole bisect workflow. Without it, the feature has no value.

**Independent Test**: On a 64-commit linear fixture with a known first bad commit, start from the commit menu, mark each tested commit by the fixture rule, and compare the result and every HEAD with Git's own `git bisect` on a copy.

**Acceptance Scenarios**:

1. **Given** no bisect and a clean tree. **When** I select "Start bisect: mark as bad…" on a commit row. **Then** the start confirmation shows. After Start bisect, the bisect bar states that a good commit is needed. HEAD does not move.
2. **Given** a bisect with a bad mark only. **When** I select "Mark as good" on an ancestor of the bad commit. **Then** Git checks out the next commit to test. The bar shows the count of commits left and the commit to test.
3. **Given** a bisect in the testing state. **When** I select Good, Bad, or Skip in the bar. **Then** Git marks HEAD and checks out the next commit. The bar and the History labels update from a fresh read.
4. **Given** the last mark. **When** one commit is left in the range. **Then** the bar shows "First bad commit:" with its short ID and subject, and "Select commit" selects its row.
5. **Given** a bisect where only skipped commits are left. **When** the bar updates. **Then** it states that Git cannot decide and names the count of possible commits. "Show bisect range only" lists them. (Last sentence dropped by user decision 2026-12-11.)
6. **Given** a merge history where a good commit is not an ancestor of the bad commit. **When** Git must test a merge base first. **Then** the bar states that Git tests a merge base, and the marks work on that commit.
7. **Given** a commit with a mark. **When** I open the commit menu on it. **Then** each mark item is unavailable with the reason.

---

### User Story 2 - See the bisect state in History (Priority: P1)

While a bisect runs, each marked commit shows a label in History. The bisect bar shows the state. The developer can show only the remaining range. (Last sentence dropped by user decision 2026-12-11.)

**Why this priority**: The developer must see which commits are marked and how many are left.

**Independent Test**: With a bisect from a terminal and from Arbareto, the labels equal `for-each-ref refs/bisect/`. The range filter rows equal `git rev-list <bad> --not <good>...` on a copy. (Last sentence dropped by user decision 2026-12-11.)

**Acceptance Scenarios**:

1. **Given** a bisect with marks. **When** History loads. **Then** each commit with a mark shows the label "bad", "good", or "skip". The label does not depend on color.
2. Dropped by user decision 2026-12-11. **Given** the testing state. **When** I turn on "Show bisect range only". **Then** History shows only the commits of the range, with the 002 paging and graph.
3. **Given** a bisect that a terminal changes. **When** the next workspace read runs. **Then** the bar and the labels show the new state.
4. **Given** a linked worktree without a bisect. **When** the main worktree bisects. **Then** the linked worktree shows no bisect bar and no bisect labels.

---

### User Story 3 - Stop a bisect (Priority: P1)

The developer stops the bisect at any time. Arbareto asks once. Git removes the bisect state and moves HEAD back to the start, or keeps HEAD.

**Why this priority**: Stop is the only way out, and it removes Git state.

**Independent Test**: Stop with each choice, then compare HEAD, the bisect refs, and the bisect files with `git bisect reset` and `git bisect reset HEAD` on a copy.

**Acceptance Scenarios**:

1. **Given** any bisect state. **When** I select "Stop bisect…". **Then** the Stop dialog shows. Cancel has the first focus. "Return to the start" is preselected.
2. **Given** tracked changes. **When** the Stop dialog opens. **Then** "Return to the start" is unavailable with the `dirty-tree` reason, and "Stay at the current commit" is available.
3. **Given** the result state. **When** I stop with "Stay at the current commit". **Then** HEAD stays, and no bisect ref or bisect file remains.

---

### User Story 4 - Recover from a failed step (Priority: P2)

A mark writes its ref and then Git fails to check out the next commit. An untracked file in the way causes this, for example. The developer fixes the cause and continues.

**Why this priority**: The step changes Git state in two parts. The app must show the real state after the failure.

**Independent Test**: An untracked file that the next commit tracks makes the checkout fail. The fresh read shows the new mark and the old HEAD. "Check out next commit" continues after the file is removed.

**Acceptance Scenarios**:

1. **Given** a mark whose checkout fails. **When** the step ends. **Then** the outcome shows the bounded output tail. The bar shows the new mark, and HEAD stays. "Check out next commit" is available.
2. **Given** Cancel during a mark. **When** the step stops. **Then** a fresh read reports the actual marks and HEAD. The outcome does not report a rollback.

---

### User Story 5 - Bisect in a WSL repository (Priority: P2)

**Why this priority**: WSL repositories are supported since feature 006.

**Independent Test**: The P1 scenarios on a WSL repository give the same refs, HEAD, and result as Git's own commands in the distro on a copy.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I start, mark, and stop. **Then** each result equals Git's own commands in the distro on a copy.

---

### Edge Cases

- A bisect from a terminal with custom terms, a path filter, `--first-parent`, `--no-checkout`, or `--reset-when-found`: the bar names the reason, and only Stop is available (FR-025).
- The bisect files disagree (`BISECT_LOG` without a non-empty `BISECT_START`, or the reverse): the state is unknown, and only Stop is available (FR-026).
- The good set and the bad commit contradict each other (empty range, or the bad commit is a merge base, so the change is a fix and not a bug): the bar states it, and only Stop is available (FR-026).
- A bare `git bisect start` from a terminal: no `BISECT_TERMS` exists yet. The state is waiting for both marks (research R4).
- A merge, rebase, cherry-pick, or revert stops during a bisect: the bisect actions refuse with `OPERATION_IN_PROGRESS`. The bar stays.
- Unborn HEAD: the start items are unavailable.
- A shallow repository: the range can end at the shallow boundary. Git's own bisect has the same limit. Arbareto adds no rule.
- Another worktree bisects: each worktree has its own bisect refs (git-worktree(1) "Refs") and bisect files (`rev-parse --git-path`, probe P1), so its state does not show here.
- The user checks out another commit during a bisect: Git allows it. The bar shows the new HEAD as the commit to test, with its mark if it has one.
- Submodules: Git's checkout moves a submodule only when `submodule.recurse` is true. Arbareto passes no override.

## Requirements *(mandatory)*

### Scope Boundaries

- In scope: start, mark good, mark bad, skip, next, stop, the bisect bar, the History labels, and the result. The range filter is dropped by user decision 2026-12-11.
- Out of scope: a History filter to the bisect range (FR-021). `git bisect run` and any user script (no arbitrary shell). `git bisect replay`, `git bisect log` view, custom terms, path filters, `--first-parent`, `--no-checkout`, `--reset-when-found`, and skip of a range.

### Dependencies

- Feature 002: History pages, graph, labels, and scopes.
- Feature 004: the workbench review and run frame, the `dirty-tree` refusal, and trust class `workbench`.
- Feature 010: the commit menu and its availability rules.
- Feature 006: WSL repositories.

### Changes to earlier requirements

These changes apply when feature 024 ships. Task T003 adds a note to each earlier spec.

- 002 FR-047: the ref capture also holds the refs under `refs/bisect/` of the current worktree. These refs give labels only. They add no start point to any scope.
- 002 FR-049: a third scope "bisect range" exists only while a plain bisect has a bad mark and a good mark. The toggle of FR-021 selects it. Dropped by user decision 2026-12-11: 002 FR-049 does not change.
- 002 FR-050: the labels "bad", "good", and "skip" join the label kinds.
- 004 workspace read: the read adds the bisect fact of FR-001. It is not an operation state, because Git checks bisect apart from merge, rebase, cherry-pick, and revert (wt-status.c `wt_status_get_state`).
- 010 FR-011: a new group "Bisect" comes before the "Copy commit ID" group (FR-011 here).
- 010 FR-012: the bisect items follow FR-012 here. During a bisect, the other 010 items keep their 010 rules.

### Functional Requirements

#### Common rules

- **FR-001**: The workspace read MUST give the bisect fact `none`, `active`, or `unknown`. `active` needs a non-empty `BISECT_START` and an existing `BISECT_LOG` in the Git path of the current worktree. `none` needs neither. Any other combination or a failed file read MUST give `unknown`.
- **FR-002**: Every outcome MUST come from fresh reads after the step. The git-bisect(1) documentation defines no exit code for start, good, bad, skip, next, or reset. So an exit of 0 or non-zero MUST NOT decide the outcome. A non-zero exit MUST show the bounded output tail (001 contract §6). Git message text MUST NOT decide anything.
- **FR-003**: Start, each mark, Next, and Stop MUST use the 004 review and run frame with trust class `workbench`, because each step can run `git checkout` with hooks and filters. A repository program MUST NOT run before approval.
- **FR-004**: The review MUST bind HEAD, the operation state, the bisect fact, the bisect refs, and the trust listing. The run MUST observe them again. A difference MUST give `STALE_REVIEW` with reason `bisect-changed`. Amended (2026-12-25, 2f7ea016): Stop MUST also refuse when HEAD or the bad commit differs from the shown bisect.
- **FR-005**: Start, each mark, Next, and Stop with "Return to the start" MUST refuse with `dirty-tree` when a fresh status read shows tracked changes. The 004 untracked-path check does not apply: Git's own checkout refuses to overwrite an untracked file and changes nothing (research R7). Note (2026-12-11, late batch): the reason texts `dirty-tree` and `stop-dirty-tree` are approved (plan.md D11).
- **FR-006**: Every bisect action, Stop included, MUST refuse with `OPERATION_IN_PROGRESS` during a merge, rebase, cherry-pick, revert, or sequencer state, and with `CONFLICTED` for unmerged entries. Note (2026-12-11, late batch): the reason text `OPERATION_IN_PROGRESS` is approved and names the running operation (plan.md D11). Note (2026-12-11, main-session decision): the operation state `unknown` refuses with `WORKBENCH_UNAVAILABLE` `unknown-operation`, as the shared workbench review does. Note (2026-12-11, main-session decision): unmerged entries refuse with the distinct code `CONFLICTED`, which the service already returns before `dirty-tree`. They do not use the `dirty-tree` reason (plan.md D11). Its reason is the NoticeBand sentence alone: "Arbareto cannot identify the Git operation in progress." It does not add the sentence "Finish or abort it first."
- **FR-007**: Cancel MUST stop the step. A fresh read MUST report the marks and HEAD. The outcome MUST NOT report Cancel as a rollback.
- **FR-008**: The actions MUST pass no hook bypass and write no configuration. They MUST pass `--no-lazy-fetch` to reads.
- **FR-009**: Each action MUST name the commit by its full object ID, never by a ref name or a list position.

#### Start and marks

- **FR-010**: While the bisect fact is `none`, the commit menu MUST offer "Start bisect: mark as bad…" and "Start bisect: mark as good…". Each MUST open the start confirmation. Start bisect MUST run `git bisect start` and then the mark of that commit.
- **FR-011**: While the bisect fact is `active`, the commit menu MUST offer "Mark as bad", "Mark as good", "Skip this commit", and "Stop bisect…". The marks MUST run at once without a confirmation. The group MUST come before the "Copy commit ID" group. The items MUST NOT get new keys. User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…" (015 FR-005, tasks.md T092). Amended (2026-12-25, 6da3f455): a mark asks first when it leaves a commit of the user on no branch. "Check out next commit" and Stop ask in the same case.
- **FR-012**: The bisect bar MUST offer Good, Bad, and Skip for HEAD in the testing state. These buttons MUST be the same actions as the menu marks with HEAD as the commit.
- **FR-013**: A commit that carries a bisect mark MUST make each mark item unavailable for that commit (reason `already-marked`). Skip MUST need a bad mark and a good mark. In the result, only-skipped, unsupported, inconsistent, and unknown states, every mark MUST be unavailable. Each unavailable item MUST state its reason. The service review MUST check each rule again.
- **FR-014**: "Check out next commit" MUST run `git bisect next`. It MUST be available in the testing state.
- **FR-015**: The start items MUST be unavailable on an unborn HEAD, during a mutation, and while the state is unknown or refreshing. Note (2026-12-11, late batch): the reason texts `running` and `refreshing` and the busy mark name `BUSY` are approved (plan.md D11).

#### Bar, labels, and range

- **FR-020**: While the bisect fact is not `none`, History MUST show the bisect bar above the list. The bar MUST show one state of plan.md D6: waiting, testing, result, only skipped, unsupported, inconsistent, or unknown.
- **FR-021**: The toggle "Show bisect range only" MUST show only the range rows with the 002 pages and graph. It MUST be available in the testing and only-skipped states. It MUST start off. Stop MUST turn it off. Dropped by user decision 2026-12-11: History has no "Show bisect range only" toggle and no bisect scope. The 002 page reader cannot filter to the range (research R8 O-1).
- **FR-022**: Each commit with a bisect ref MUST show the label "bad", "good", or "skip" with an icon. The label MUST NOT depend on color. User decision 2026-12-11: the label MUST also have a color cue: bad the removed red, good the added green, skip a grey dashed border. Forced colors MUST use the system text and canvas colors and keep the dashed border.
- **FR-023**: The bar MUST show the count of commits left to test. The count MUST be the range size minus 1 (the bad commit).
- **FR-024**: The result MUST be shown only when Git's ancestor check has passed (`BISECT_ANCESTORS_OK` exists) and the range is exactly the bad commit. The first bad commit MUST be the commit of `refs/bisect/bad`. The only-skipped state MUST need the same check, and every range commit except the bad commit MUST have a skip ref. Without the passed check, the state MUST be testing, with the merge base to test when one exists (research R3).
- **FR-025**: A session with terms other than `bad` and `good`, a path filter, `--first-parent`, `--no-checkout`, or `--reset-when-found` MUST give the unsupported state with its reason. Only Stop MUST be available.
- **FR-026**: An empty range or a bad commit that is a merge base of the bad and good commits MUST give the inconsistent state. The bisect fact `unknown` or a failed read MUST give the unknown state. Only Stop MUST be available. Arbareto MUST NOT guess a result.

#### Stop

- **FR-030**: "Stop bisect…" MUST open a modal dialog with two choices: "Return to the start" (`git bisect reset`, preselected) and "Stay at the current commit" (`git bisect reset HEAD`). Cancel MUST have the first focus. The dialog MUST state that Git removes the bisect marks.
- **FR-031**: After Stop, a fresh read MUST show the bisect fact `none`. Otherwise the outcome MUST show the actual state and keep Stop available. Amended 2026-12-24: a Stop from an unreadable state reports `canceled` or `failed` when nothing changed.

#### WSL and accessibility

- **FR-040**: A WSL repository MUST run the same Git commands in the distro, with the 006 routes.
- **FR-041**: The bar MUST be a labelled region. A state change MUST be announced once. Each control MUST have a label, an icon, and an accessible name. The controls MUST work with the keyboard, in forced colors, both themes, both densities, and at 150% and 225% text scale. User decision 2026-12-11: the bar MAY wrap to two rows at 225% text scale or in a narrow pane. At 100% text scale in a normal pane, it MUST stay one row.

### Key Entities *(include if feature involves data)*

- **Bisect fact**: `none`, `active`, or `unknown`, from the bisect files of the current worktree.
- **Bisect state**: the session shape, the marks, the range count, and the derived state of plan.md D6.
- **Bisect mark**: a ref `refs/bisect/bad`, `refs/bisect/good-<oid>`, or `refs/bisect/skip-<oid>`, with its commit.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On the linear and merge fixtures of plan.md D10, the result and each HEAD equal Git's own `git bisect` with the same marks on a copy.
- **SC-002**: The labels equal `for-each-ref refs/bisect/`, and the range rows equal `rev-list <bad> --not <good>...` on a copy, for app and terminal sessions. The range-rows part is dropped by user decision 2026-12-11 (FR-021).
- **SC-003**: Each refusal of FR-005, FR-006, FR-013, FR-025, and FR-026 changes no ref, no HEAD, and no file. The test compares refs, HEAD, index bytes, and working-file bytes before and after.
- **SC-004**: After a failed checkout or Cancel, the fresh read equals Git's own state on the same repository.
- **SC-005**: Stop with each choice equals `git bisect reset` and `git bisect reset HEAD` on a copy. No bisect ref or bisect file remains.
- **SC-006**: No outcome depends on Git message text or on the value of a non-zero exit. A test that asserts a refusal asserts its code and reason only.
- **SC-007**: Mark button to updated bar: median at most 1 s on fixture M, 10 warm runs and 1 warm-up run, packaged build. The bisect state read: median at most 150 ms on fixture M. Budget approved by the user 2026-12-11.
- **SC-008**: The WSL scenarios give the same refs, HEAD, and result as Git in the distro.
- **SC-009**: Keyboard, forced colors, both themes, both densities, and 150% and 225% text scale pass on the packaged build.

## Assumptions

- Git 2.55.0 is the minimum (README). Research R1 cites the Git 2.55.0 sources and documentation.
- `refs/bisect/` refs are per worktree (git-worktree(1) "Refs"). The bisect files are per worktree too (`rev-parse --git-path`, probe P1).
- The commit menu items of features 017, 019, and 023 can change the menu groups. The group order of FR-011 stays relative to "Copy commit ID".

## Research inputs

- research.md R1 to R9, and the probes P1 and P2 of 2026-12-10 (Git 2.56.0.windows.2, local scratch).
