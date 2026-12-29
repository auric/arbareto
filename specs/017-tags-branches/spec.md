# Feature Specification: Tags and Branch Commands

**Feature Branch**: `017-tags-branches`

**Feature Directory**: `specs/017-tags-branches`

**Created**: 2026-12-10

**Status**: Stories 1 to 5 shipped in 0.1.8, without the tag menu on History tag labels. That menu is on the trunk for 0.1.9 (FR-001, T010). User Story 6 is in 0.1.9 (status updated 2026-12-24)

**Input**: User description (2026-12-10): close the Git Extensions gaps for tags and branches, as feature 017. Delete a tag. Push one selected tag. Delete a tag on a remote. Create annotated and signed tags if not already shipped. Delete merged branches as a batch. Set or unset the upstream of any branch. Merge options (no fast-forward, squash, don't commit). Cherry-pick several commits with `-x` and a mainline. User decision 2026-12-10: tag push and remote tag delete are explicit only, from the tag's own menu, with a confirmation. A branch push never sends tags. This amends 010 FR-034. User decision 2026-12-10: implement all missing Git Extensions features in parallel; the orchestrator picks recommended defaults and asks only real product choices. Input: the Git Extensions gap scan of 2026-12-10 (local scratch).

## Clarifications

### Session 2026-12-10

The user gave these decisions on 2026-12-10. Each decision is binding.

- Q: How do tags reach a remote? → A: Only through an explicit action on one tag, from the tag's own menu, with a confirmation. A branch push never sends tags (FR-010, FR-016).
- Q: Which Git Extensions gaps does this feature close? → A: All missing items of the input. The orchestrator picks defaults. Only real product choices go to the user.

Each answer below is a default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11.

- Q: Which items of the input are already shipped? → A: Merge options are shipped (004 FR-022, merge panel). Annotated tags are shipped (010 FR-030). Signed tags are shipped through the user's `tag.gpgSign` and `tag.forceSignAnnotated` configuration (010 FR-032). A cherry-pick of one merge commit with a parent choice is shipped (010 FR-050). This feature adds none of them again. An explicit Sign option and a key chooser stay out (product question PQ-1).
- Q: Where do the tag actions start? → A: From a new tag menu on a tag row of the References sidebar and on a History tag label (FR-001).
- Q: How does a remote tag delete bind its target? → A: To the object ID of the local tag of the same name, through the Git lease. The item is available only while that local tag exists. The review uses no network (FR-020, FR-021).
- Q: Which remote does a tag action use? → A: The user picks the remote in the confirmation. The preselected remote is the remote of the current branch's upstream. Without one, a single configured remote is preselected. Otherwise no remote is preselected (FR-012).
- Q: Does a tag push replace a different tag on the remote? → A: No. Git refuses it, and Arbareto reports the refusal. No force option exists (FR-014).
- Q: Where does the batch delete of merged branches start, and which target applies? → A: From the branch menu of the target: "Delete branches merged into <branch>…" on a local branch or a remote-tracking branch (FR-030).
- Q: Which branches does the batch preselect? → A: Every listed branch, except a branch whose upstream is the default branch of its remote. That row stays unchecked with a note (FR-032).
- Q: Does the batch also delete remote branches or branches with a gone upstream? → A: No (product questions PQ-2, PQ-3).
- Q: Which upstreams can the user set? → A: A remote-tracking branch that exactly one fetch refspec maps (011 FR-003 rule). A local branch as upstream stays out (FR-041).
- Q: Can a cherry-pick of several commits hold a merge commit? → A: No. The review refuses it. A single merge commit keeps the 010 parent choice (FR-052).
- Q: In which order does Git apply several commits? → A: Oldest first: the reverse of the History row order (FR-053).
- Q: Is "-x" on by default? → A: No. The check box "Add a 'cherry picked from' line" starts unchecked each time (FR-055).
- Q: What happens when a multi-commit cherry-pick stops? → A: The notices band offers Resolve conflicts, Skip, Abort, and Continue. Abort states that Git returns the branch to the state before the sequence (FR-060 to FR-062).
- Q: Which budgets apply? → A: SC-008a to SC-008f, proposed before any measured run (product question PQ-5).
- Q: Is the tag push confirmation a modal dialog? → A: No. It is a popover anchored to the tag row, as the 010 Create tag popover. A push replaces nothing, so constitution VII asks for no alert dialog. The two delete confirmations stay modal (FR-004, FR-010, FR-024).
- Q: How does a multi-selection end? → A: A plain click or a plain arrow key selects one row. Escape keeps only the focused row. Ctrl+A selects nothing, because History can hold 100,000 rows and FR-054 caps a pick at 100 (FR-050).
- Q: What does the batch panel do with no checked row? → A: Delete stays unavailable with the reason "Check at least one branch." (FR-034).

### Session 2026-12-11

- User decision 2026-12-11: approved as stated: PQ-1, PQ-2, PQ-3, PQ-4 (the answer to each is no).
- User decision 2026-12-11: approved as stated: the research.md P7 `config-in-include` refusal, the orchestrator defaults of Session 2026-12-10, and PQ-5 (budgets SC-008a to SC-008f).
- The mockup review of boards B1 to B4 (tasks.md T002) stays open.

### User decision 2026-12-11 (late batch)

The user approved these items on 2026-12-11, about 23:30, as recommended. Each decision is binding.

- Q: Are the mockup boards B1 to B4 approved? → A: Yes, as recommended, with every proposed text and every recommended answer of the review (local scratch mockup). plan.md D12 holds the texts, D13 the approval (tasks.md T001, T002).
- Q: Which accessible names do the new menus get? → A: "Actions for tag <name>" and "Actions for <n> commits" (plan D12 G4a, G41a).
- Q: Which reason shows on an item while another Git action runs? → A: The existing app text, quoted in the review as "Another Git action runs. Wait until it ends." (plan D12 G56).
  - Note 2026-12-11 (user decision): the app has no such text. G56 is the existing app text `RUNNING_REASON`: "A Git operation is running. Its progress and Cancel are in the status bar." (src/frontend/components/running-tooltip.tsx, plan D12 G56).
- Q: What does the Delete tag dialog state for a tag of a tree? → A: "The tag points to <oid>, a tree. It points to no commit." (plan D12 G6a).
- Q: How do push and remote delete state the FR-013 refusals? → A: "<remote> is a mirror remote. Arbareto does not push one tag to it." Several push URLs and a remote helper use the same form (plan D12 G13b to G13d).
  - Note 2026-12-11 (user decision): the user approved the exact words "<remote> has several push URLs. Arbareto does not push one tag to it." and "<remote> uses a remote helper. Arbareto does not push one tag to it." (plan D12 G13c, G13d).
- Q: What is the Delete on remote title with no preselected remote? → A: "Delete tag <name> on a remote?" (plan D12 G21a).
- Q: How does the user choose the remote for Delete on remote? → A: Radio buttons inside the dialog. The title names the chosen remote (FR-020, plan D4).
- Q: Which texts does the upstream panel use? → A: "Current upstream", badge "missing", filter "Filter remote-tracking branches", "<branch> has no upstream.", "Reading the upstream of <branch>…", and the `config-in-include` sentence of plan D12 G54a.
- Q: Which texts does the merged branches panel use? → A: "Delete…", "Close", "Delete branches", "Reading merged branches…", "Deleting branches: <i> of <n>", headings Deleted, Failed, Untouched, and the Cancel result "Stopped. Git deleted <n> branches. <m> branches stay." (plan D12 G31a to G35a).
- Q: Does the batch delete confirmation mention remote branches? → A: Yes. It adds "The remote branches stay." (FR-034, plan D12 G33e).
- Q: Which texts does the multi-commit pick use? → A: Title "Cherry-pick <n> commits to <branch>?", announcement "<n> commits selected.", and the Skip tooltip "Skip leaves the current commit out. Git goes on with the next commit." (plan D12 G40b, G40c, G47a).
- Q: In which order does the sequence band show its buttons? → A: The current order: Resolve conflicts or Continue, Abort, Skip, as for a rebase (FR-060, plan D8).
- Q: Does Skip commit ask for a confirmation? → A: No. Skip runs at once (FR-061, plan D8). Amended (2026-12-22): Skip asks first when files are lost or not checked (FR-061).
- Q: How do texts with a count of 1 read? → A: In the singular form, for example "1 branch stays." (FR-074, plan D12).
- Q: Does a cherry-pick sequence that stopped between two commits offer Continue (research.md Q-US6-1)? → A: No. A `sequencer-active` state without `CHERRY_PICK_HEAD` keeps the `no-operation` refusal. Only the undocumented `.git/sequencer/opts` names the sequence kind (FR-062, research.md Q-US6-1).

### User decision 2026-12-14

- Q: Is Copy tag name available for a tag name that is not valid UTF-8? → A: No. The item is unavailable with the reason "The tag name is not valid UTF-8, so Arbareto cannot use it." The name has no exact UTF-8 text to copy (FR-002, plan D12 G4b).

## User Scenarios & Testing *(mandatory)*

Feature 010 creates tags but cannot delete or push them. 010 FR-034 forbids a tag push. Feature 004 deletes one branch at a time and sets an upstream only through the 003 first push. Feature 010 cherry-picks one commit. Git Extensions offers each of these actions. Today the user must leave Arbareto for them.

### User Story 1 - Delete a local tag (Priority: P1)

A developer right-clicks a tag row or a History tag label and selects "Delete tag…". A confirmation names the tag and its commit. Git deletes the tag here. The remote copy stays.

**Why this priority**: A wrong tag blocks the next release tag. Every other tag story reuses the tag menu of this story.

**Independent Test**: In disposable repositories, each delete equals Git's own `update-ref -d refs/tags/<name> <oid>` on a copy. A tag that moved after the review stays.

**Acceptance Scenarios**:

1. **Given** a tag row `v1.0`. **When** I open its menu. **Then** it shows Push tag, Delete tag, Delete tag on remote, and Copy tag name, with Delete items in the danger style.
2. **Given** a focused tag row. **When** I press Del. **Then** the delete confirmation opens with Cancel focused.
3. **Given** an annotated tag that alone holds 2 commits. **When** the confirmation opens. **Then** it states the 2 commits, that the tag message is lost, and that the remote keeps its copy.
4. **Given** the confirmation. **When** another process moves the tag before I confirm. **Then** Git deletes nothing, and the outcome states that the tag changed.

---

### User Story 2 - Push one tag to a remote (Priority: P1)

A developer selects "Push tag…" on a tag. The confirmation names the tag, the commit, and the remote. Git pushes only that tag.

**Why this priority**: A release tag must reach the remote. This is the action that 010 FR-034 forbade.

**Independent Test**: In fixtures with a local bare remote, each push equals Git's own `push --porcelain --no-follow-tags <remote> refs/tags/<name>:refs/tags/<name>` on a copy. No other ref changes on the remote.

**Acceptance Scenarios**:

1. **Given** two remotes and a current branch that tracks `origin/main`. **When** the confirmation opens. **Then** `origin` is preselected, and the other remote is a choice.
2. **Given** `push.followTags=true` and other annotated tags on the same history. **When** I push `v1.0`. **Then** the remote gets only `v1.0`.
3. **Given** the remote holds a different `v1.0`. **When** I push. **Then** Git refuses, the remote keeps its tag, and the outcome states the refusal.
4. **Given** the remote holds the same `v1.0`. **When** I push. **Then** the outcome states that the remote already has this tag.
5. **Given** a current branch with tags on its commits. **When** I push the branch. **Then** no tag reaches the remote (003 FR-014, FR-016 of this feature).

---

### User Story 3 - Delete a tag on a remote (Priority: P2)

A developer selects "Delete tag on remote…" on a local tag. The confirmation names the remote and the tag object ID. Git deletes the remote tag only when it equals the local tag.

**Why this priority**: A wrong pushed tag must go. It is rarer than a push.

**Independent Test**: In fixtures with a local bare remote, each delete equals Git's own `push --porcelain --force-with-lease=refs/tags/<name>:<oid> <remote> :refs/tags/<name>` on a copy. A remote tag with another object ID stays.

**Acceptance Scenarios**:

1. **Given** a local tag `v1.0` and a remote with the same tag. **When** I confirm. **Then** Git deletes the remote tag, and the local tag stays.
2. **Given** the remote tag points elsewhere. **When** I confirm. **Then** Git deletes nothing, and the outcome states that the remote tag differs.
3. **Given** the remote has no `v1.0`. **When** I confirm. **Then** the outcome states that the remote has no such tag.

---

### User Story 4 - Delete merged branches as a batch (Priority: P2)

A developer opens the menu of `main` or `origin/main` and selects "Delete branches merged into <branch>…". A panel lists the local branches whose tips that branch holds. The developer checks rows and confirms once.

**Why this priority**: After many merged pull requests, one-by-one delete is slow. It reuses the 004 delete.

**Independent Test**: In disposable repositories with 100 local branches, the result equals Git's own `update-ref -d` of each selected branch with its reviewed object ID. Unselected branches and the target stay.

**Acceptance Scenarios**:

1. **Given** 5 branches merged into `main` and 2 not merged. **When** the panel opens. **Then** it lists the 5 and not the 2.
2. **Given** the current branch, the target, and a branch that another worktree holds are merged. **When** the panel opens. **Then** the current branch and the target are not listed, and the worktree branch shows unavailable with its reason.
3. **Given** a listed branch whose upstream is `origin/HEAD`'s branch. **When** the panel opens. **Then** that row is unchecked with its note.
4. **Given** a branch moved after the review. **When** I confirm. **Then** the run stops at that branch, earlier deletes stay, and the outcome lists deleted, failed, and untouched branches.

---

### User Story 5 - Set or remove the upstream of a branch (Priority: P2)

A developer selects "Set upstream…" on a local branch. A docked panel lists the remote-tracking branches with a filter. The developer selects one and selects Set upstream, or selects Remove upstream.

**Why this priority**: Pull, Push, and the ahead and behind counts depend on the upstream. Today only the first push sets it.

**Independent Test**: In disposable repositories, each result equals Git's own `branch --set-upstream-to` or `branch --unset-upstream` on a copy. The configuration bytes match.

**Acceptance Scenarios**:

1. **Given** `feature` without an upstream. **When** I set `origin/feature`. **Then** the sidebar shows the ahead and behind counts of `feature`.
2. **Given** `feature` with an upstream. **When** I select Remove upstream. **Then** the counts change to "No upstream", and other `branch.feature.*` keys stay.
3. **Given** another process changed the upstream after the panel opened. **When** I select Set upstream. **Then** nothing changes, and the panel states that the upstream changed.

---

### User Story 6 - Cherry-pick several commits (Priority: P2)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

Status 2026-12-20: 0.1.8 contains the service part of this story with no screen (commit 4d0157c0): `PICK_COMMITS`, the `merge-in-selection` reason, the widened `cherry-pick` with `commits`, and the Skip step. The renderer sends one commit only, so no 0.1.8 screen reaches this story.

A developer selects several commits in History with Ctrl or Shift and opens the commit menu. "Cherry-pick 3 commits…" opens a popover. The developer optionally checks "Add a 'cherry picked from' line" and confirms. Git applies the commits oldest first.

**Why this priority**: Backports take several commits. Git Extensions offers it.

**Independent Test**: In disposable repositories, each result equals Git's own `cherry-pick [-x] <oldest> … <newest>` on a copy. A stop with conflicts shows the sequence row.

**Acceptance Scenarios**:

1. **Given** History with rows A, B, C, newest first. **When** I Ctrl+click A and C and pick. **Then** Git applies C, then A.
2. **Given** a selection with a merge commit. **When** the review runs. **Then** it refuses with the reason, and nothing changes.
3. **Given** a selection of 1 commit. **When** I check the "-x" box. **Then** the new commit message ends with Git's "cherry picked from commit" line.
4. **Given** the second of three commits conflicts. **When** Git stops. **Then** the band shows Resolve conflicts, Skip, Abort, and Continue.
5. **Given** that stop. **When** I select Abort and confirm. **Then** the branch returns to its commit before the sequence.

---

### User Story 7 - Use the actions in a WSL repository (Priority: P3)

The same actions work with the WSL Git selection with the same results (006).

Scope note 2026-12-20: not verified in 0.1.8. Amended 2026-12-24: `tests/wsl/tags-branches-wsl.test.ts` exists, and T043 is done.

**Why this priority**: WSL parity is a product rule. It adds no new action.

**Independent Test**: In Ubuntu-26.04 with Git 2.55, each Git fixture of stories 1 to 6 gives the same result through the distro's Git.

**Acceptance Scenarios**:

1. **Given** a WSL repository. **When** I run each action of stories 1 to 6. **Then** each result equals the Windows result for the same fixture.

### Edge Cases

- A tag that points to a tree or a blob: the tag menu works. The commit count is zero. The History label does not exist (002 FR-050).
- A nested tag (a tag object that points to a tag): the delete states the outer tag object ID. The commit is the end of the chain.
- A tag name that is also a branch name: every step uses the full ref `refs/tags/<name>`.
- A remote with several push URLs, a mirror remote, or a remote helper: push and remote delete refuse (011 FR-005, FR-017).
- A tag push during an operation in progress: Git allows it. Arbareto also allows it, because no working file changes (FR-017).
- The batch target is a remote-tracking branch that a fetch moved after the review: the run refuses with `STALE_REVIEW` before any delete.
- A branch merged by squash or rebase: Git does not count it as merged. The panel does not list it. No heuristic adds it.
- An upstream that names a remote that no longer exists: the panel shows the configured value as "missing" and offers Remove upstream.
- An upstream key in an included file or in the global file: Git cannot change it, so Set upstream and Remove upstream refuse with `config-in-include` (research P7). Default, awaiting the user. Note 2026-12-11: the user approved this default (Session 2026-12-11). The refusal text is plan D12 G54a (late batch).
- A cherry-pick selection across a History filter: only the selected rows count. Hidden rows never join.
- A cherry-pick selection above 100 commits: the menu item is unavailable with the limit.
- A cherry-pick sequence started outside Arbareto: Abort, Skip, and Continue work as for an app sequence, because Git's documented sequence rules apply to both.

## Requirements *(mandatory)*

### Scope Boundaries

- In scope: the tag menu; local tag delete; one-tag push; remote tag delete; batch delete of merged local branches; set and remove upstream; History multi-select of commits; cherry-pick of several commits; the `-x` option for every cherry-pick; Skip, Abort, and Continue for a cherry-pick sequence.
- Already shipped, no new requirement: merge options (004 FR-022), annotated tags (010 FR-030), configuration-driven tag signing (010 FR-032), one merge-commit cherry-pick with a parent choice (010 FR-050).
- Out of scope: explicit sign and key choice for tags (PQ-1); remote branch delete in the batch (PQ-2); the gone-upstream filter (PQ-3); push of all tags; tag replace (`-f`); a local branch as upstream; merge commits in a multi-commit pick; revert of several commits; an editable cherry-pick message; the remaining-commit count of a sequence (contract gap, research R6).

### Dependencies

- 004: branch menu (FR-014), delete rules (FR-017 to FR-019), trust (FR-069 to FR-075).
- 003: push porcelain outcome (FR-015), remote choice panel (FR-016), network rule (FR-041), conflict band (FR-030).
- 010: commit menu (FR-010 to FR-015), cherry-pick review and steps (FR-050 to FR-053), finish rules (FR-060 to FR-062), tag name rule (FR-031).
- 011: push URL, mirror, and remote helper refusals (FR-002, FR-005, FR-017); lease delete and the rejected-delete check (FR-007, FR-008, FR-012).
- 006: WSL route.

### Changes to earlier requirements

- **010 FR-034**: Arbareto pushes a tag only through FR-010 to FR-015 and FR-020 to FR-025 of this feature. Every other push sends no tag.
- **010 FR-051, FR-052, plan D5**: The cherry-pick step can carry `-x` (FR-055). A cherry-pick can take several commits (FR-050 to FR-054).
- **010 FR-060 to FR-062, plan D6**: During `cherry-picking` with a `.git/sequencer` folder, Abort, Skip, and Continue run (FR-060 to FR-062 of this feature). A revert sequence keeps the `sequence` refusal.
- **010 Scope Boundaries**: "Exclude actions on several selected commits" changes. Cherry-pick and Copy commit IDs act on several commits.
- **004 FR-014**: The local branch menu gains "Set upstream…" and "Delete branches merged into <branch>…". The remote-tracking branch menu gains "Delete branches merged into <branch>…".
- **001 FR-057**: Tag rows of the References sidebar get the tag menu (FR-001).
- **002 History list**: The list gains multi-select of commit rows (FR-050).

### Functional Requirements

#### Tag menu

- **FR-001**: A tag row in the References sidebar and a tag label in History MUST open a tag menu by right-click, Shift+F10, and the Menu key. The items are, in this order: "Push tag…", "Delete tag…" (Del), "Delete tag on remote…", "Copy tag name". Both delete items MUST use the danger style. An unavailable item MUST stay focusable and state its reason. The menu MUST follow 010 FR-014 for focus, names, and display rules. Note 2026-12-14: the 010 commit menu item "Create tag here…" stays on a History stash row. User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…" (015 FR-005, 024 tasks.md T092).
- **FR-002**: Copy tag name MUST copy the short tag name. It MUST be available for every tag whose name is valid UTF-8. For a tag name that is not valid UTF-8, it MUST be unavailable with the reason G4b (plan D12; user decision 2026-12-14).

#### Delete tag

- **FR-003**: The review MUST bind the full tag ref and its object ID. It MUST count the commits that only this tag holds, with Git's commit count. It MUST state whether the tag is annotated, from Git's object type.
- **FR-004**: The confirmation MUST be a modal alert dialog with Cancel focused and no default button. It MUST name the tag, its object ID, its commit, and the commit count. It MUST state that the remote copy stays. For an annotated tag, it MUST state that the tag message is lost.
- **FR-005**: The step MUST delete the tag only when the ref still holds the reviewed object ID. Otherwise Git MUST change nothing, and the outcome MUST state the change. Amended 2026-12-25: a tag whose ref file belongs to a tag in another letter case MUST refuse with `letter-case` (contract Δ6).
- **FR-006**: The review MUST refuse while a mutation runs. It MUST use trust class `workbench`.

#### Push one tag

- **FR-010**: "Push tag…" MUST open a confirmation popover anchored to the tag row or label, with Cancel and Push. It names the tag, its object ID, its commit, and the remote choice. Push MUST send only `refs/tags/<name>` to `refs/tags/<name>`. Amended (2026-12-25, 2f7ea016): When the tag moves before the push, the popover MUST show the tag that Push sends.
- **FR-011**: The step MUST pass no follow-tags, no force, and no lease. Git's configuration MUST NOT add another ref.
- **FR-012**: The remote choice MUST list the configured remotes from Git's configuration read. The preselected remote MUST be the remote of the current branch's upstream. Without one, a single remote MUST be preselected. Otherwise no remote is preselected, and Push MUST stay unavailable until the user picks one.
- **FR-013**: The review MUST apply the 011 refusals for the chosen remote: several push URLs, a mirror remote, and a remote helper. The review MUST NOT use the network.
- **FR-014**: The outcome MUST come from the push porcelain flag of the tag ref and the exit code. Flag `*` gives pushed. Flag `=` gives "already on the remote". Flag `!` gives refused. Git message text MUST NOT decide the outcome.
- **FR-015**: Push MUST use trust class `sync`. Network use MUST follow 003 FR-041. Note 2026-12-14 (user decision E, constitution 4.2.1 principle V): a remote URL can be a local path or a `file://` URL. Then `git push` runs the hooks of the target repository on this PC: `pre-receive`, `update`, and `post-receive`. These hooks belong to the remote. The trust gate covers only the hooks, filters, previews, and tools of the open repository. It does not ask for these hooks. Only Git configuration can name such a URL. A clone sets `remote.origin.url` to the URL that the user gives. A submodule clone copies the `.gitmodules` URL into the submodule's `origin`. Git refuses a local URL there unless the user's configuration sets `protocol.file.allow`. The application never sets that key.
- **FR-016**: A branch push MUST keep `--no-follow-tags` (003 FR-014). A branch push MUST NOT send a tag.
- **FR-017**: Tag push and remote tag delete MUST NOT be refused for an operation in progress. They MUST be refused while another mutation runs (001 FR-015).

#### Delete tag on remote

- **FR-020**: "Delete tag on remote…" MUST be available only for a local tag. The confirmation MUST name the remote choice (FR-012), the tag, and the local object ID. It MUST state that Git deletes the remote tag only when it equals that object ID. Note 2026-12-11 (user decision, late batch): the remote choice is a radio group inside the dialog. The title names the chosen remote (plan D12 G21). With no choice, the title is G21a.
- **FR-021**: The step MUST delete `refs/tags/<name>` on the remote with a lease on the local object ID. The review MUST NOT use the network.
- **FR-022**: The outcome MUST come from the push porcelain flag and the exit code. Flag `-` gives deleted. After flag `!`, the application MUST check the remote ref with Git's exit-code listing, as 011 FR-012 does. No ref gives "the remote has no such tag". Another value gives "the remote tag differs". A failed check gives the refusal without a reason.
- **FR-023**: The remote tag delete MUST NOT change any local ref.
- **FR-024**: The confirmation MUST be a modal alert dialog with Cancel focused and no default button. The FR-013 refusals and trust class `sync` apply.
- **FR-025**: Cancel during the network step MUST NOT be reported as rollback. The outcome MUST state that the remote can hold the delete.

#### Delete merged branches

- **FR-030**: Each local branch and each remote-tracking branch menu MUST offer "Delete branches merged into <branch>…". It MUST open a docked panel for that target.
- **FR-031**: The panel MUST list the local branches whose tips the target holds, from one Git ref listing with a merged filter on the target object ID. The current branch and the target MUST NOT be listed. A branch that another worktree holds MUST show unavailable with the 004 FR-017 reason. Amended 2026-12-25: a branch whose ref file belongs to another letter case MUST show unavailable with `letter-case` (contract Δ6).
- **FR-032**: Every available row MUST start checked. A row whose upstream is the branch that `refs/remotes/<remote>/HEAD` names MUST start unchecked and show the note from plan D12.
- **FR-033**: The panel MUST list at most 1,000 branches. More MUST refuse with the limit.
- **FR-034**: Delete MUST open one modal alert dialog that states the count and names each checked branch. Cancel MUST have the first focus. With no checked row, Delete MUST stay unavailable with its reason. Note 2026-12-11 (user decision, late batch): the dialog also states "The remote branches stay." (plan D12 G33e).
- **FR-035**: Each delete MUST be the 004 FR-019 delete, bound to the reviewed object ID, with the removal of its `branch.<name>` section. Just before Git starts, the target MUST still hold the reviewed object ID. Otherwise the run MUST refuse with `STALE_REVIEW` before any delete.
- **FR-036**: The run MUST delete in list order and stop at the first failure. The outcome MUST list the deleted, failed, and untouched branches.
- **FR-037**: The panel MUST NOT list a branch that is merged by squash or by rebase. Only Git's merged filter decides.
- **FR-038**: Each delete MUST use trust class `workbench`.
- **FR-039**: Cancel in the status bar MUST stop the run after the current branch step ends. A fresh ref read MUST then give the deleted and untouched lists. The outcome MUST NOT report Cancel as a rollback.

#### Set or remove upstream

- **FR-040**: A local branch menu MUST offer "Set upstream…". It MUST open a docked panel with the current upstream, a filter, and the list of remote-tracking branches.
- **FR-041**: Set upstream MUST accept only a remote-tracking branch that exactly one fetch refspec maps (011 FR-003). Other refs MUST refuse with `no-remote-branch`.
- **FR-042**: The panel MUST state the configuration keys that the action writes or removes: `branch.<name>.remote` and `branch.<name>.merge`.
- **FR-043**: Remove upstream MUST be unavailable when no upstream exists. It MUST remove only those two keys. The panel MUST show the current values before the click. The Set upstream and Remove upstream buttons count as the explicit confirmation of constitution I, as the 004 FR-026 panel button does.
- **FR-044**: The review MUST bind the configured upstream. A change before Git starts MUST give `STALE_REVIEW`.
- **FR-045**: The outcome MUST come from a fresh upstream read of the branch. The exit code alone MUST NOT confirm.
- **FR-046**: The action MUST ask for trust only when research R4 shows that the step can run a repository program (004 FR-069).

#### Cherry-pick several commits

- **FR-050**: The History list MUST support selection of several commit rows with Ctrl+click, Shift+click, and Shift+Up and Shift+Down. The list MUST stay one Tab stop. The details dock MUST show the focused row. A plain click or a plain arrow key MUST select one row. Escape MUST keep only the focused row. Ctrl+A MUST NOT select rows. The Working directory, Commit index, "More commits exist.", Loading, and stash rows MUST NOT join a selection. Shift+Up and Shift+Down MUST step over stash rows.
- **FR-051**: With several rows selected, the commit menu MUST show "Cherry-pick <n> commits…" and "Copy commit IDs". Every other item MUST be unavailable with the reason "Select one commit.".
- **FR-052**: The review MUST refuse a merge commit in a selection of two or more with `merge-in-selection`. It MUST refuse each commit that HEAD holds with `already-on-branch` and name it. The other 010 FR-051 refusals apply. Amended (2026-12-22): the review MUST also refuse a commit after its descendant, an untracked file in the way, and a selection above a review bound (contract Δ3).
- **FR-053**: Git MUST apply the commits in the reverse History row order, oldest first.
- **FR-054**: A selection MUST hold at most 100 commits.
- **FR-055**: Every cherry-pick popover MUST offer the check box "Add a 'cherry picked from' line". It MUST start unchecked. When checked, the step MUST pass `-x`.
- **FR-056**: The outcome MUST be confirmed only when the branch gained exactly one new commit per selected commit on its first-parent line, the state is normal, and no tracked change exists. Other results follow the 010 plan D5 mapping.
- **FR-057**: Copy commit IDs MUST copy the full object IDs in History row order, one per line.

#### Cherry-pick sequence

- **FR-060**: During `cherry-picking` with a `.git/sequencer` folder, the notices band MUST show Resolve conflicts, Skip, Abort, and Continue. The 004 FR-102 order rule applies. Note 2026-12-11 (user decision, late batch): the band keeps the current order, Resolve conflicts or Continue, Abort, Skip, as for a rebase.
- **FR-061**: Skip, Abort, and Continue MUST run Git's own sequence commands. The Abort confirmation MUST state that Git returns the branch to the state before the sequence started. Note 2026-12-11 (user decision, late batch): Skip runs at once, with no confirmation. Its tooltip is plan D12 G47a. Amended (2026-12-22, 017 T035 to T038): Skip MUST ask first when the review lists local changes that Git discards, a resolved or hand-edited conflict included, or counts ignored files that Git replaces. Otherwise it MUST run at once. The Abort confirmation MUST name the listed files. Both MUST state the count of the files that the list does not show, and the count of the replaced ignored files. Skip and Continue MUST also ask first when the review holds `laterUnchecked`. Continue MUST ask first when the review counts replaced ignored files. After a stale Skip or Abort of a sequence, Arbareto MUST review again and ask.
- **FR-062**: A revert sequence and a `sequencer-active` state without `CHERRY_PICK_HEAD` MUST keep the 010 `sequence` refusal. Note 2026-12-11 (user decision, late batch, research.md Q-US6-1): a `sequencer-active` state without `CHERRY_PICK_HEAD` keeps the 010 `no-operation` refusal, not `sequence`. It offers no Continue. A revert sequence keeps `sequence`. Amended (2026-12-22, 017 T035 to T038): The `sequencer-active` state MUST offer an end of the operation (`git cherry-pick --quit`). It keeps HEAD, the index, and the files. The text MUST state that the commits already made stay.

#### Common rules

- **FR-070**: Every outcome MUST come from a documented Git exit code, Git's machine-readable output, an OS fact, or a fresh read (010 FR-001). A gap MUST give a typed refusal.
- **FR-071**: Each action MUST have a review step and a run step. Each MUST count as a mutation for 001 FR-015 and FR-016. A review MUST expire after 60 s.
- **FR-072**: Each action MUST respect hooks and signing. It MUST pass no hook bypass and no signing override.
- **FR-073**: A failed step MUST show its bounded output tail as plain text (16 KiB). Changed 2026-12-24 (orchestrator decision; the user is told): the earlier limit was 64 KiB. The 001 contract (`outputTail`) and the code stop at 16 KiB.
- **FR-074**: Every visible text MUST come from plan D12. Every new control MUST have keyboard access, visible focus, and an accessible name. It MUST work in forced colors, both themes, both densities, and at 150% and 225% text scale. Note 2026-12-11 (user decision, late batch): plan D12 holds the approved mockup texts. A text with a count of 1 uses the singular form.
- **FR-075**: Every action MUST work with the WSL Git selection with the same argument arrays and outcome rules (006).
- **FR-076**: A credential MUST NOT show in any display, diagnostic, log, or command (003 SC-005).

### Key Entities

- **Tag target**: full tag ref, object ID, object type, peeled commit, commits that only it holds.
- **Remote choice**: remote name, one push URL, mirror flag, helper flag.
- **Merged batch**: target ref and object ID, rows with branch ref, object ID, availability, preselection, and note.
- **Upstream binding**: branch ref, configured remote and merge values, chosen remote-tracking ref.
- **Pick set**: ordered commit IDs, `-x` flag, HEAD before the run.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): SC-006 and SC-008e move to 0.1.9 with User Story 6. 0.1.8 does not claim them. SC-007 covers stories 1 to 5 in 0.1.8.

Scope note 2026-12-20: the contrast-theme and 150% and 225% text parts of SC-007 moved to 0.1.9 (user decision 2026-12-16, commit 8a773c2d). SC-008a to SC-008d and SC-008f are not verified in 0.1.8: no 017 perf test exists (T044, T046). Target 0.1.9 (user decision 2026-12-20).

- **SC-001**: Each tag delete, tag push, and remote tag delete fixture matches the same Git command on a copy. The check compares local refs, remote refs, and configuration bytes.
- **SC-002**: In every moved-target fixture (tag, remote tag, batch branch, upstream), no ref and no configuration key changes.
- **SC-003**: No branch push in the 003 and 017 suites sends a tag, with `push.followTags=true` set.
- **SC-004**: Each batch fixture with up to 1,000 branches matches the same Git deletes on a copy. Unselected branches stay byte-identical.
- **SC-005**: Each set and remove fixture leaves the configuration file byte-identical to Git's own `branch` command on a copy.
- **SC-006**: Each multi-commit pick fixture matches Git's own cherry-pick on a copy, for clean runs, stops, Skip, Abort, and Continue.
- **SC-007**: Keyboard-only users complete stories 1 to 6. Each control has an accessible name, visible focus, and a contrast of at least 4.5:1, also in a contrast theme and at 150% and 225% text.
- **SC-008a**: Tag menu and branch menu open: p95 at most 100 ms, every open at most 500 ms (001 SC-005).
- **SC-008b**: Menu item to confirmation with its review: median at most 500 ms, every run at most 1 s.
- **SC-008c**: Local tag delete, confirm to outcome: median at most 500 ms.
- **SC-008d**: Batch panel open with 1,000 local branches: median at most 1 s. Batch delete of 100 branches: median at most 5 s.
- **SC-008e**: History multi-select response per Ctrl+click or Shift+arrow: p95 at most 100 ms on the 001 large fixture.
- **SC-008f**: Tag push and remote tag delete to a local bare remote over a file path: median at most 1.5 s.

## Assumptions

- Git for Windows 2.55.0 and distro Git 2.55.0 are the minimum versions (001). They support the push porcelain output, the lease option with an explicit value, the merged filter, `--end-of-options`, and `cherry-pick --skip`.
- A tag has no remote-tracking ref. The local tag is the only local fact about the remote tag.
- The mockup boards B1 to B4 of plan D13 gate every UI task. Note 2026-12-11: the user approved the boards (late batch), so the gate is open.
- Budgets SC-008a to SC-008f are proposals until the user approves them (PQ-5). The user approved them as stated on 2026-12-11.

## Product questions

- **PQ-1**: Add an explicit "Sign tag" check box and a key chooser? Recommended: no. Configuration-driven signing is shipped (010 FR-032). Git gives no key list, and 010 FR-005 forbids a signing override. Approved by the user 2026-12-11: no.
- **PQ-2**: Offer "Also delete the remote branches" in the merged batch? Recommended: no for 017. 011 deletes one remote branch with its lease. A batch of network deletes needs its own partial-failure design. Approved by the user 2026-12-11: no for 017.
- **PQ-3**: Offer a filter for branches whose upstream is gone? Recommended: no for 017. Git reports "gone" only through a bracketed track text, which needs a contract review. Approved by the user 2026-12-11: no for 017.
- **PQ-4**: Allow merge commits in a multi-commit pick with one parent number for all? Recommended: no. Git applies one `-m` to every commit, and a non-merge commit accepts only parent 1. Approved by the user 2026-12-11: no.
- **PQ-5**: Approve budgets SC-008a to SC-008f? Recommended: yes, as proposed. Approved by the user 2026-12-11: yes, as proposed.
