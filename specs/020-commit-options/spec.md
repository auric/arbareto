# Feature Specification: Commit Options

**Feature Branch**: `020-commit-options`

**Feature Directory**: `specs/020-commit-options`

**Created**: 2026-12-10

**Status**: User Stories 1, 2, 3, and 5 shipped in 0.1.8. User Story 6 shipped in 0.1.8 without the FR-031 refusal. User Story 4 and that refusal (T036) are on the trunk for 0.1.9 (status updated 2026-12-24)

**Input**: User description (2026-12-10, Git Extensions parity, feature 020): commit options in the commit workspace. Pick a message from the user's own earlier commit messages of the current repository, with a bound. Add a Signed-off-by trailer through Git's own sign-off. Set the author for one commit with a validated "Name <email>" value. Start the message from the `commit.template` file that Git configuration names, read with a size bound. Add Commit and push only if features 003 and 004 lack it, and define the state of the Commit and push button. Check and extend 001 (commit), 003 (push), 004 (commit workspace, amend), and 006 (spell check in the message editor). Keep the decision of 2026-11-07: the message editor uses the code font. Scope correction of 2026-12-10 by the orchestrator: drop Skip commit hooks (`--no-verify`), because constitution principle I forbids a hook bypass; add a fixup or squash commit for a selected History commit (`git commit --fixup=<oid>`, `--squash=<oid>`); the autosquash rebase already ships (004 FR-025). Inputs: the Git Extensions gap scan of 2026-12-10 (local scratch), and `docs/project-brief.md` row "Commit" (message composition, author identity).

## Clarifications

### Session 2026-12-10

Each answer below is a default chosen by the orchestrator, 2026-12-10, open for the user, unless it says otherwise. research.md gives the Git facts behind each one.

- Q: Does Arbareto offer Skip commit hooks (`--no-verify`), as Git Extensions does? → A: Decided by the orchestrator, 2026-12-10 (scope correction). No. Constitution 4.1.0 principle I says "Operations MUST NOT bypass Git hooks." This feature proposes no amendment. Skip commit hooks is a rejected option (Scope Boundaries).
- Q: Which earlier messages does the picker list? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Only the messages of commits that HEAD reaches, newest first, whose raw author email is byte-equal to the author email that Git configuration gives. Arbareto reads at most 500 commits and lists at most 30 distinct messages. The reflog is not a source, because its entry texts are messages and not a contract (FR-017).
- Q: Where does the user identity for the picker, the sign-off line, and the author prefill come from? → A: Decided by the orchestrator, 2026-12-10 (contract rule). From a configuration read of the identity keys, with Git's documented order. Git reports a missing identity only as message text, so Arbareto checks the keys first and refuses with a typed reason (FR-036).
- Q: Does the sign-off choice stay after a commit and after a restart? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Yes. Arbareto keeps it for each worktree in its own profile, keyed as the 003 PuTTY key setting is. It never writes Git configuration (FR-003).
- Q: Does the author override stay after a commit? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. No. It applies to one commit. It resets after each commit that Git started, whatever the result (FR-002).
- Q: How does the user give the author? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. One text field in the form `Name <email>`. Arbareto refuses every value that Git would treat as a search pattern or would change (FR-008).
- Q: When does the template text go into the message editor? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Automatically only for a template from global, system, or command settings, and only when the message box is empty, no amend, fixup, or squash is active, and no merge or rebase is in progress. This is checked at workspace open and after each commit that empties the box. Start from template inserts it at any other time, behind the replace confirmation (FR-025, FR-019).
- Q: Does Arbareto remove comment lines (`#`) of the template before the commit? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. No. The editor shows the text that Git gets. Git's own cleanup rules and `commit.cleanup` apply unchanged (FR-029).
- Q: Can a repository-local `commit.template` make Arbareto read any file? → A: Decided by the orchestrator, 2026-12-10. It can name any path, as for Git. Trust approval does not cover this key. So Arbareto shows the path and the scope of a local or worktree template and reads it only when the user selects Start from template. It reads only a regular file and caps the bytes at 64 KiB (FR-024, FR-026, FR-028).
- Q: What does Commit and push do with an amend of a commit that the upstream holds? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. It refuses before the commit. The user selects Commit, then pushes with the 003 Force push with lease flow. Arbareto never starts a force push from Commit and push (FR-031).
- Q: Which fixup forms does Arbareto offer? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Plain `--fixup=<oid>` and `--squash=<oid>` only. `--fixup=amend:` and `--fixup=reword:` stay out. A squash commit takes an optional extra message; a plain fixup takes none, because Git refuses `-F` with `--fixup` (FR-013, FR-014).
- Q: For which History commits is Create fixup commit available? → A: Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. Only for a commit that HEAD contains, by Git's `merge-base --is-ancestor` exit code. Autosquash can use only such a commit (FR-015).

### Session 2026-12-11

The user reviewed the batched decision pack (local scratch). The mockup boards (T004) are not part of this decision. Update 2026-12-11: the session "User decision 2026-12-11 (late batch)" below approves the boards.

- User decision 2026-12-11: approved as stated: U-2 (picker source and bounds), U-3 (sign-off per worktree), U-4 (template comment lines kept), U-5 (Commit and push refuses a rewriting amend), U-7 (empty author email refused), U-8 (plain fixup and squash only).
- User decision 2026-12-11: approved as stated: the other Clarifications of session 2026-12-10 (author override for one commit, the `Name <email>` field, the template auto-insert rules, fixup only for HEAD ancestors) and U-6 (budgets B1 300 ms, B2 150 ms, B3 the 010 menu budget).

### User decision 2026-12-11 (late batch)

The user approved the mockup (local scratch mockup, boards M1 to M6) as recommended, about 23:30. This covers the proposed texts and the recommended answers of the mockup review, and the recommendations of the leftover-decision list (local scratch) for 020. The wording pack of the same date has no 020 item.

- Q: Are the mockup boards M1 to M6 approved? → A: Yes, as recommended. M1 workspace with Amend, Earlier messages, and Commit options; M2 Earlier messages picker; M3 options menu and author field; M4 option line; M5 History fixup and squash items; M6 Commit and push refusal (T004, T005).
- Q: Which text shows while the picker loads, and while the History fixup and squash items run their check? → A: The existing "Loading…" (plan.md `T-earlier-loading`, `T-fixup-loading`).
- Q: Which reason shows for Start from template while a fixup is active? → A: The existing "A fixup commit uses no message." (plan.md `T-template-fixup`; FR-025).
- Q: Which accessible name does the remove button of the squash chip have? → A: "Remove squash target" (plan.md `T-squash-remove`; FR-013).
- Q: Which reason does Commit show while the author value is invalid? → A: The same text as the field error (FR-008).
- Q: Where does the option line sit? → A: Directly below the message editor, in the left column (FR-004, plan.md D8).
- Q: Which style does Replace in the replace confirmation use? → A: The danger style, because it discards typed text (FR-019, plan.md D8).
- Q: Does the Commit options button show an "options active" mark? → A: No. The option line already shows the active options (plan.md D8).
- Q: How does an unavailable Earlier messages button show its reason? → A: A tooltip with the button name and the reason (FR-019, plan.md D8).
- Q: Does the identity read count the `GIT_AUTHOR_*`, `GIT_COMMITTER_*`, and `EMAIL` environment variables? → A: Yes, in Git's documented order, for a Windows repository only. A WSL repository reads none (FR-036, research.md R11).
- Q: Are the two changed-result warnings approved? → A: Yes, as written in plan.md `T-changed-signoff` and `T-changed-author` (FR-006, FR-010). Note (2026-12-11): approved by the user 2026-12-11.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Reuse an earlier commit message (Priority: P1)

A developer opens a list of their own recent commit messages and puts one into the message editor. Then the developer edits it and commits.

**Why this priority**: Git Extensions users use the message history often. It saves typing for repeated work and is the gap with the highest value in the scan.

**Independent Test**: In a disposable repository with commits by two authors, open Earlier messages. Compare the list with a `git log` read of the same bound. Select an entry with an empty box and with a filled box.

**Acceptance Scenarios**:

1. **Given** commits by me and by another author. **When** I open Earlier messages. **Then** I see only my messages, newest first, each one once, at most 30.
2. **Given** an empty message box. **When** I select an entry. **Then** the editor holds its full text, and spell check marks it as for typed text.
3. **Given** a message box with my own text. **When** I select an entry. **Then** a confirmation asks before it replaces my text. Cancel has the first focus and keeps my text.
4. **Given** a branch with no commits, no `user.email` in the configuration, or none of my commits in the last 500. **When** I open Earlier messages. **Then** I see the reason and no entry.

---

### User Story 2 - Add my sign-off (Priority: P1)

A developer on a project that needs the Developer Certificate of Origin turns on sign-off. Each commit then gets Git's own Signed-off-by trailer for the committer.

**Why this priority**: Many open-source projects refuse commits without it. Today the user must type the trailer or use the command line.

**Independent Test**: Commit with Add Signed-off-by on, in a disposable repository. Compare the commit message with Git's own `commit --signoff` on a copy.

**Acceptance Scenarios**:

1. **Given** Add Signed-off-by is on. **When** I commit. **Then** the new commit ends with Git's Signed-off-by trailer for my committer identity, and the workspace showed that trailer line before the commit.
2. **Given** my message already ends with that exact trailer. **When** I commit with sign-off. **Then** Git adds no second copy.
3. **Given** I turned sign-off on in this worktree. **When** I restart Arbareto. **Then** sign-off is still on for this worktree and off for other worktrees and repositories.

---

### User Story 3 - Commit for another author (Priority: P2)

A developer commits a change that another person wrote, for example a patch from mail. The developer sets that person as the author for this one commit.

**Why this priority**: It is a frequent pair and patch flow, and the project brief names author identity for the commit area.

**Independent Test**: Commit with an author override. Read the author and the committer of the new commit with Git. Repeat with each refused form.

**Acceptance Scenarios**:

1. **Given** the author `Ada Lovelace <ada@example.org>`. **When** I commit. **Then** the new commit has that author and my committer identity.
2. **Given** a value without `<email>`, or with a character that Git removes at an edge. **When** I type it. **Then** Commit is unavailable, and the field states the reason.
3. **Given** a commit with an author override ended. **When** I look at the options. **Then** the override is gone, and the next commit uses my own identity.

---

### User Story 4 - Create a fixup or squash commit for a History commit (Priority: P2)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

A developer finds a small mistake in an earlier commit of the branch. The developer stages the fix, selects that commit in History, and creates a fixup commit. A later rebase with Autosquash folds it into the earlier commit.

**Why this priority**: It is the safe first half of a history clean-up. It rewrites nothing. The autosquash rebase already exists (004 FR-025).

**Independent Test**: In a disposable repository, stage a change, select an earlier commit, and create a fixup commit and a squash commit. Compare each with Git's own `commit --fixup` and `commit --squash` on a copy. Then run the 004 rebase with Autosquash and compare with Git's own `rebase --autosquash`.

**Acceptance Scenarios**:

1. **Given** staged changes and a History commit that HEAD contains. **When** I select Create fixup commit and then Commit. **Then** a new commit with the subject "fixup! " and the subject of that commit holds the staged changes.
2. **Given** the same state. **When** I select Create squash commit, type an extra message, and Commit. **Then** the new commit starts with "squash! " and the subject of that commit, and then holds my message.
3. **Given** a History commit that HEAD does not contain. **When** I open its menu. **Then** both items are unavailable with the reason.
4. **Given** a fixup is active and HEAD moves so that it no longer contains the target. **When** I select Commit. **Then** Arbareto refuses as stale and creates no commit.

---

### User Story 5 - Start the message from the commit template (Priority: P2)

A team sets `commit.template` to a file with a message skeleton. Arbareto starts each new message from that file, as `git commit` does in an editor.

**Why this priority**: The 004 settings page edits `commit.template`, but the editor ignores it. Teams use templates for ticket keys and checklists.

**Independent Test**: Set `commit.template` in each scope to a disposable file. Open the commit workspace. Compare the editor text with the file bytes. Repeat with a missing, oversized, non-UTF-8, and non-regular file.

**Acceptance Scenarios**:

1. **Given** `commit.template` names a readable file and the message box is empty. **When** the commit workspace shows. **Then** the editor holds the template text, and a note names the path and the settings scope.
2. **Given** the message is still the unchanged template text. **When** I look at Commit. **Then** Commit is unavailable with the reason.
3. **Given** a template path that does not exist, a folder, or a file over 64 KiB. **When** Arbareto loads it. **Then** the note states the reason, and the editor stays empty.
4. **Given** a template set in the repository's own settings. **When** the workspace shows. **Then** Arbareto does not read the file. The note shows its path and scope, and the file loads only when I select Start from template.

---

### User Story 6 - Commit and push with the options (Priority: P2)

A developer uses the new options with Commit and push. The push follows feature 003 unchanged. Commit and push never pushes an amend that rewrites the upstream.

**Why this priority**: Commit and push exists (003 FR-038). The options must not make it push a rewritten commit by surprise.

**Independent Test**: Commit and push with each option into a local bare remote. Then amend a pushed commit and select Commit and push.

**Acceptance Scenarios**:

1. **Given** sign-off and an author override. **When** I select Commit and push. **Then** the commit carries both, and the push runs as feature 003 defines.
2. **Given** Amend last commit on a commit that the upstream holds. **When** I select Commit and push. **Then** Arbareto refuses before the commit, creates no commit, and tells me to commit and then use Force push with lease.

---

### User Story 7 - The same options in a WSL repository (Priority: P2)

A developer uses every option in a repository inside a WSL distro. The distro's Git runs each step.

**Independent Test**: Repeat the tests of stories 1 to 6 in an `Ubuntu-26.04` repository.

**Acceptance Scenarios**:

1. **Given** a WSL repository with a template path in Linux form. **When** the workspace shows. **Then** Arbareto reads the file inside the distro with the same bound and the same refusals.

---

### Edge Cases

- A commit message can be larger than 64 KiB. The picker leaves it out and states the count of such messages.
- A commit message can hold a NUL byte. Git prints it only up to the NUL. The picker shows the text that Git prints (research.md R5).
- A commit can hold a message in an encoding that does not convert to UTF-8. The picker leaves it out and counts it.
- The author email can differ only in letter case from the configured email. The picker compares bytes and lists no such commit.
- `author.email` can override `user.email`. The picker and the prefill use Git's documented order (research.md R11).
- `commit.template` can be relative. Git resolves it against the top of the worktree. Arbareto uses the same base (research.md R6).
- `commit.template` can start with `~`. Git expands it. Arbareto reads the expanded path that Git prints.
- `commit.template` can name a pipe, a device, a secret file, or a link. Arbareto reads only a regular file, shows the path and the scope, and caps the bytes.
- A merge or a rebase in progress has its own message. The template never replaces it. Fixup and squash are unavailable then.
- An approved hook can change the author or the message after the review. The reconcile read reports a changed result.
- The target of a fixup can be a merge commit or a root commit. Git accepts both. Arbareto adds no rule.
- The target subject can itself start with "fixup! ". Git builds the subject. Arbareto shows the result of Git.
- The repository can change `commit.template` between the load and the commit. The editor keeps its text. The unchanged-template check uses the text that the editor loaded.

## Requirements *(mandatory)*

### Scope Boundaries

Include the Earlier messages picker, Add Signed-off-by, the one-commit author override, Start from template, Create fixup commit and Create squash commit from History, and the state rules of Commit and push for these options and for an amend. Include WSL parity.

Rejected option: Skip commit hooks (`--no-verify`). Constitution 4.1.0 principle I ("Operations MUST NOT bypass Git hooks", `.specify/memory/constitution.md` section I) forbids it. This feature proposes no amendment.

Exclude a GPG or SSH signing toggle (commit signing configuration still works through Git, 001 FR-019). Exclude automatic wrapping of the message body. Exclude `--reset-author`, a date override, other trailers such as Co-authored-by, and an editor for trailers. Exclude `--fixup=amend:` and `--fixup=reword:`. Exclude the rebase itself (004 FR-025 has Autosquash; feature 023 owns interactive rebase). Exclude messages of other authors, of other branches, and of the reflog (feature 021 owns the reflog). Exclude edits of `commit.template` (004 FR-060 has them). Exclude a change of the message editor font.

### Dependencies

- 001: the commit pipeline, the review, trust, the reconcile read, and the outcome texts.
- 003: Push and Commit and push (FR-014, FR-017, FR-023, FR-024, FR-038).
- 004: the commit workspace, the message editor (FR-047), Amend last commit (FR-098 to FR-100), the rebase panel with Autosquash (FR-025), and the config read and settings page (FR-060).
- 005: the bounded file read of the ignore editor, with its WSL form (contract Δ6 and Δ11).
- 006: spell check of the message editor (FR-002).
- 010: the History commit menu, which gains two items.

### Changes to earlier requirements

- **001 identity check**: the 001 `git var` check stays for the commit. The new reads take the identity from the configuration read first (FR-036).
- **003 FR-038**: Commit and push refuses an amend whose review reports that the upstream holds HEAD's commit, or that Arbareto cannot tell (FR-031).
- **004 FR-098 and FR-099**: the commit options apply to an amend too. An amend without an author override keeps the author of the amended commit, as Git does. Amend, fixup, and squash exclude each other.
- **006 FR-002**: unchanged. Text from the picker or the template is editor text, so spell check covers it.
- **010 History commit menu**: gains Create fixup commit and Create squash commit (FR-013).

### Functional Requirements

#### Options entry point

- **FR-001**: The commit workspace MUST offer a Commit options menu button next to Amend last commit. The menu MUST hold Add Signed-off-by, Set author, and Start from template. The options MUST apply to Commit, Commit and push, Amend last commit, fixup, and squash in the same way.
- **FR-002**: The author override MUST hold for each worktree in the window session. Amended 2026-12-26 (user decision, tasks.md T052): it MUST reset after a commit that ends `succeeded`, `canceled`, `completed-with-effects`, `failed-with-effects`, or `unknown`. After `rejected` or `failed`, it MUST stay.
  - Known defects in 0.1.8 (2026-12-20): a valid author that the user typed but did not apply is dropped with no notice (T048). The author override and the template guard are lost when the Commit view closes, so the untouched template can be committed (T049). Both are fixed on the trunk for 0.1.9 (T048 and T049, amended 2026-12-24).
- **FR-003**: Add Signed-off-by MUST be off by default. Arbareto MUST keep its state for each worktree in the application profile. Arbareto MUST NOT write Git configuration for any option.
- **FR-004**: The commit workspace MUST show each active option next to the message editor: the trailer line for sign-off, the author for the override, and the target for a fixup or squash. User decision 2026-12-11 (late batch): the option line sits directly below the message editor, in the left column. The Commit options button shows no "options active" mark.

#### Sign-off

- **FR-005**: With Add Signed-off-by on, the commit MUST pass Git's `--signoff`. Arbareto MUST NOT add the trailer to the message text itself. The shown trailer line MUST use the committer identity from FR-036.
- **FR-006**: After a successful commit with sign-off, the reconcile read MUST check that the new commit holds a Signed-off-by trailer equal to the committer name and email of that commit, through Git's trailer parse. A missing trailer MUST give a changed-result warning.

#### Author override

- **FR-007**: Set author MUST open one text field, prefilled with the author name and email from FR-036 when the configuration gives both.
- **FR-008**: The field MUST accept only the form `Name <email>`. The name and the email MUST NOT be empty. They MUST NOT hold `<`, `>`, a line feed, a carriage return, or NUL. They MUST NOT start or end with a character that Git's identity code removes (research.md R3). The value MUST NOT exceed 1,024 UTF-8 bytes. While the value is invalid, Commit and Commit and push MUST be unavailable, and the field MUST state the reason. User decision 2026-12-11 (late batch): the Commit reason is the same text as the field error.
- **FR-009**: The commit MUST pass `--author=<Name> <<email>>`. The value always holds `>`, so Git never treats it as a search pattern.
- **FR-010**: After a successful commit with an override, the reconcile read MUST compare the author name and email of the new commit with the override, byte for byte. A difference MUST give a changed-result warning.
- **FR-011**: The author override MUST NOT change the committer. The commit workspace MUST keep showing the committer identity.
- **FR-012**: An amend with an override MUST set that author on the new commit. An amend without an override MUST keep the author of the amended commit, as Git does.

#### Fixup and squash

- **FR-013**: The History commit menu MUST offer Create fixup commit and Create squash commit. Each MUST open the commit workspace with the target shown: its short ID and its subject. The target MUST stay until Commit starts, the user removes it, or the user checks Amend last commit. User decision 2026-12-11 (late batch): the remove button of the squash chip has the name "Remove squash target". While the check of FR-015 runs, both items show the existing "Loading…". Amended (2026-12-22, T031): a branch switch also removes the target and shows a notice. An amend text that the user changed blocks both items with a reason. A failed check of FR-015 blocks both items with a sentence and shows no error code. A fixup keeps the draft, so an unchanged template still blocks the next normal commit. The target stays after a commit that ends `failed` or `canceled`.
- **FR-014**: A fixup MUST run `git commit --no-edit --fixup=<oid>` with no message input, and the message editor MUST be unavailable with its reason. A squash MUST run `git commit --squash=<oid> --file=-` with the editor text, which can be empty. Git builds the subject. Sign-off and the author override MUST apply.
- **FR-015**: Both items MUST be available only when HEAD contains the target, by `git merge-base --is-ancestor <oid> HEAD` exit 0. Exit 1 MUST make them unavailable with the reason. Any other exit MUST refuse with its code. Both MUST be unavailable for an unborn branch and while a merge or a rebase is in progress.
- **FR-016**: The commit review MUST bind the target and check FR-015 again. A failed check at the run MUST refuse as stale and create no commit. The staged changes MUST NOT be empty.

#### Earlier messages

- **FR-017**: Earlier messages MUST list the messages of the commits that HEAD reaches, newest first. It MUST read at most 500 commits. It MUST list a message only when the raw author email of its commit is byte-equal to the author email from FR-036. It MUST list each exact text once and at most 30 texts.
- **FR-018**: Each row MUST show the summary line as plain text in the code font. The full text MUST be available as the accessible description and in a preview.
- **FR-019**: A selected entry MUST go into an empty message box at once. When the box holds other text, a confirmation MUST ask first, with Cancel focused. With Amend last commit checked, the entry MUST replace the amend text under the same rule. During a fixup, Earlier messages MUST be unavailable. User decision 2026-12-11 (late batch): Replace in the confirmation uses the danger style. An unavailable Earlier messages button shows a tooltip with its name and the reason.
- **FR-020**: The read MUST show loading, the list, no commits on the branch, no author email in the configuration, no own message in the bound, a partial read, and a failure with its code. The read MUST run no repository program and MUST NOT use the network.
- **FR-021**: A message over 64 KiB or not convertible to UTF-8 MUST stay out of the list. The list MUST state the count of such messages.

#### Commit template

- **FR-022**: Arbareto MUST read the value of `commit.template` that Git uses, with its scope, its origin, and Git's path expansion. An unset key MUST make Start from template unavailable with its reason.
- **FR-023**: Arbareto MUST resolve a relative path against the top of the worktree, as Git does. In a WSL repository, the path is a distro path, and the distro reads the file.
- **FR-024**: Arbareto MUST read only a regular file of at most 64 KiB that decodes as strict UTF-8 without NUL. Each other case MUST give a typed reason: missing, not a regular file, too large, not UTF-8 text, and read failure.
- **FR-025**: A template from global, system, or command settings MUST go into the editor automatically when the message box is empty, no amend, fixup, or squash is active, and no merge or rebase is in progress. Arbareto MUST check this at workspace open and after each commit that empties the box. Start from template MUST insert any template at any time except during a fixup, behind the FR-019 confirmation. User decision 2026-12-11 (late batch): during a fixup, Start from template shows the existing reason "A fixup commit uses no message." Amended 2026-12-24 (security review): the automatic insert also needs a fixed path. A relative value names a file that the repository can provide, so FR-028 applies to it in every scope. Amended 2026-12-25 (final review): the automatic insert waits for the read of the stored draft. When that read fails, Arbareto inserts no template and shows the save-failure text of feature 001. The user can still type and commit.
- **FR-026**: While the editor started from the template, a note MUST name the template path and its settings scope. Amended 2026-12-25 (final review): during Amend, the note is hidden. It shows again after Amend is cleared, when the draft started from the template.
- **FR-027**: While the message equals the loaded template text exactly, Commit and Commit and push MUST be unavailable with the reason. This holds for a squash text too. Amended 2026-12-25 (final review): this also holds after a restart. The draft store keeps no untouched template. A stored draft that equals the template text of the open read also blocks both buttons. Known limit 2026-12-25: 0.1.8 stored an untouched template as the draft. For a template of FR-028, the open read gives no text to compare. The user can commit such an old draft once after the update to 0.1.9.
- **FR-028**: A template set in the repository's local or worktree settings MUST NOT be read until the user selects Start from template. Before that, the note MUST show its path and scope. Trust approval does not replace this action, because the trust fingerprint does not cover `commit.template`. Amended 2026-12-24: the same rule holds for a relative path in any scope. The repository can ship that file as a link to a private file.
- **FR-029**: Arbareto MUST NOT remove or change template lines. Git's cleanup rules apply unchanged.

#### Commit and push

- **FR-030**: The options MUST apply only to the commit step of Commit and push. The push MUST stay as feature 003 defines.
- **FR-031**: Commit and push with Amend last commit MUST refuse before the commit when the amend review reports that the upstream holds HEAD's commit, or that Arbareto cannot tell. The refusal MUST create no commit and MUST name the two steps: Commit, then Force push with lease.
  - Scope note 2026-12-20 (orchestrator default 2026-12-20): 0.1.8 does not build this refusal. The renderer sends no `push`, so the refusal never runs. Git rejects the plain push, so the remote stays safe. T036 fixed it on the trunk for 0.1.9 (amended 2026-12-24).

#### Common rules

- **FR-032**: The commit review MUST bind the options and the fixup or squash target. A commit request with other options or another target than the review MUST be refused as stale.
- **FR-033**: Every read and every option MUST work in WSL repositories through the distro's Git, under the 001 and 006 WSL rules.
- **FR-034**: The message editor MUST keep the code font of the 2026-11-07 decision. Spell check (006) MUST cover inserted text as typed text.
- **FR-035**: The menus, the picker, the author field, and the confirmation MUST work by keyboard alone, with one Tab stop for each list and visible focus. Every refusal MUST be announced to assistive technology.
- **FR-036**: The author and committer identity for the picker, the sign-off line, and the prefill MUST come from one configuration read of `author.name`, `author.email`, `committer.name`, `committer.email`, `user.name`, and `user.email`, plus the environment variables `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`, and `EMAIL`, in Git's documented order (research.md R11). User decision 2026-12-11 (late batch): the environment variables count for a Windows repository, because the T010 probes show that they reach Git. A WSL repository reads none. A missing name or email MUST give a typed reason that names the key or variable that blocks Git. An empty email is used as Git uses it. Arbareto MUST NOT decide from Git's identity error text.

### Key Entities *(include if feature involves data)*

- **Commit options**: sign-off (per worktree, persisted), author override (one commit).
- **Fixup target**: kind (fixup or squash), object ID, short ID, subject. One per worktree in the window session.
- **Earlier message**: commit ID, summary line, full text. Derived from Git at each open. Not stored.
- **Commit template**: path, scope, origin, text, or a typed refusal reason. Read at each load. Not stored.
- **Configured identity**: author name and email, committer name and email, each with its key, or a missing-key reason.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): SC-005 moves to 0.1.9 with User Story 4. 0.1.8 does not claim it. In 0.1.8, SC-008 and SC-009 exclude the fixup and squash parts.

Scope note 2026-12-20: SC-008 is not verified in 0.1.8. `tests/wsl/commit-options-wsl.test.ts` exists, but its cases are not complete (T039). The T011 WSL probes did not run (T011). SC-002 is not verified in 0.1.8: B1 to B3 were never measured (T041). Target 0.1.9 (user decision 2026-12-20). Update 2026-12-24: the file has 17 cases, and all pass in `Ubuntu-26.04` (bc1c46e8). The T011 probes ran on 2026-12-25, and every observation matches.

- **SC-001**: In each picker fixture, the list equals the expected list from the stated rules over a `git log` read of the same 500 commits, in order and in text, with zero extra and zero missing entries.
- **SC-002**: On the moderate fixture, the Earlier messages list shows within 300 ms after the button press at the 95th percentile on the packaged build.
- **SC-003**: For each sign-off fixture, the new commit message is byte-equal to the result of Git's own `commit --signoff` with the same input on a copy.
- **SC-004**: For each valid author value, the new commit's author name and email equal the value byte for byte, and the committer is the user's identity. Each refused form in research.md R3 makes Commit unavailable, and no Git process starts.
- **SC-005**: For each fixup and squash fixture, the new commit's message and tree equal those of Git's own `commit --fixup` or `commit --squash` on a copy. A later 004 rebase with Autosquash gives the same result as Git's own `rebase --autosquash`. A target that HEAD does not contain creates zero commits.
- **SC-006**: For each template fixture, the editor text equals the file text, or the note states the expected typed reason and the editor stays empty. A local or worktree template, and a relative path of any scope, is read zero times before Start from template.
- **SC-007**: A Commit and push of an amend that rewrites the upstream creates zero commits and starts zero push processes.
- **SC-008**: Every story test passes in an `Ubuntu-26.04` WSL repository with the same results.
- **SC-009**: Every new control works by keyboard alone in the packaged build. Focus returns to the message editor after each picker, menu, and confirmation action.

## Assumptions

- Git 2.55 in WSL and the selected Git for Windows support `git config get --show-scope --show-origin --type=path -z`, the `%(trailers)` format, and `--signoff`, `--author`, `--fixup`, and `--squash` for `commit`. research.md lists the probes.
- The 500-commit bound and the 30-entry limit are orchestrator defaults, approved by the user 2026-12-11 (plan.md U-2). The gap scan gives no numbers.

## Research inputs

- Gap scan 2026-12-10, commit dialog rows (local scratch).
- git-commit(1), githooks(5), git-config(1), git-log(1) "PRETTY FORMATS", git-merge-base(1), Git `ident.c` and `builtin/commit.c` (research.md).
