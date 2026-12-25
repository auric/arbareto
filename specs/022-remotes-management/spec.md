# Feature Specification: Remotes Management

**Feature Branch**: `022-remotes-management`

**Feature Directory**: `specs/022-remotes-management`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8; open verification tasks in tasks.md (status updated 2026-12-24)

**Input**: User description (2026-12-10, Git Extensions parity): a Remotes manager. List the remotes with their fetch and push URLs. Add a remote, rename it, and remove it. Change the URL and the push URL. Set the default push remote (`remote.pushDefault`). Prune stale remote-tracking branches of one remote, with a preview. Show URLs without credentials. Treat add and URL changes as trust-sensitive. Extend features 003, 004, and 011.

## Clarifications

### Session 2026-12-10

Each answer is a default chosen by the orchestrator, 2026-12-10, open for the user.

Note (2026-12-11): the session 2026-12-11 records the user approval of Q1 to Q3, the SC-008 budgets, the mockup, and plan.md D10 to D13. No record shows an approval of the other answers of this session. Note (2026-12-11, late batch): the session line "User decision 2026-12-11 (late batch)" approves the other answers of this session and FR-006.

- Q: Where does the Remotes manager live? → A: As the page "Remotes" in the 004 Settings view, in the repository part. The References sidebar "Remotes" group header and each remote row offer "Manage remotes…". Each remote row also offers Prune…, Rename…, and Remove…. Each action applies at once and does not wait for the Settings Save (plan.md D2). Approved by the user 2026-12-11 (plan.md Q3); the mockup review (T002) still decides the final layout. Note (2026-12-11): the mockup review is done, and plan.md D10 sets the layout (session 2026-12-11).
- Q: Does Add remote fetch the new remote? → A: No. Add writes configuration only. The user starts Fetch from the 003 controls. So Add uses no network and runs no remote program (FR-008). Approved by the user 2026-12-11 (late batch).
- Q: Can the user store a password in a URL? → A: No. Add and Change URL refuse a URL whose user information holds a password, with the reason `credentials-in-url`. A user name without a password stays allowed (FR-011). Approved by the user 2026-12-11 (plan.md Q1).
- Q: How does the preview of Prune work? → A: Arbareto runs Git's own fetch with prune as a dry run, in Git's machine-readable output. It lists each remote-tracking branch that Git would prune. After the confirmation, Arbareto deletes exactly those references in one atomic Git transaction, bound to the shown values (FR-018 to FR-021). `git remote prune --dry-run` prints only human text, so Arbareto does not use it (research.md R4). Approved by the user 2026-12-11 (late batch).
- Q: Does Prune also prune tags? → A: No. Prune passes `--no-prune-tags`, and it refuses any pruned reference outside `refs/remotes/` (FR-019). Approved by the user 2026-12-11 (late batch).
- Q: Which remotes can the user edit? → A: Only a remote whose every `remote.<name>.*` entry comes from the repository configuration file itself. A remote from the global, system, worktree, or command scope, from an included file, or from the legacy `.git/remotes` or `.git/branches` folders is read-only with its reason (FR-004). Note (2026-12-11): on Git 2.56, `git remote` does not list a legacy remote, so the list omits it (research.md R8). Approved by the user 2026-12-11 (late batch).
- Q: How does Rename handle a custom fetch refspec? → A: Git rewrites a fetch refspec only when it holds `:refs/remotes/<old>/`. It reports any other refspec only in human text. So Rename refuses a remote with such another refspec with the reason `custom-fetch-refspec` and offers the terminal command (FR-014, research.md R3). Approved by the user 2026-12-11 (late batch).
- Q: Does the per-remote PuTTY key file need new work? → A: No new setting. Feature 003 FR-035 already stores one key file for each repository and remote. This feature shows it on the remote row and keeps it correct on Rename and Remove (FR-024). Approved by the user 2026-12-11 (late batch).
- Q: Does a merge, rebase, cherry-pick, or revert in progress block the actions? → A: Yes. The actions follow the 003 change of 001 FR-016 and refuse with `OPERATION_IN_PROGRESS`. The list stays available. Approved by the user 2026-12-11 (late batch).
- Q: Which budgets apply? → A: The budgets of SC-008, proposed by the orchestrator. The packaged baseline run confirms them before code review. Budgets approved by the user 2026-12-11. Note (2026-12-11): Decision 2026-12-11 in session 2026-12-11 adds the constitution VII budgets (plan.md "Budgets").

### Session 2026-12-11

The user reviewed the batched decision pack (local scratch). The mockup boards (T001) are not part of this decision.

- User decision 2026-12-11: approved as stated: Q1 (refuse a password in a URL), Q2 (keep: no new trust prompt for a new helper URL in a trusted repository), Q3 (Settings page "Remotes").
- User decision 2026-12-11: approved as stated: the SC-008 budgets.
- User decision 2026-12-11: the user approved the mockup boards (T001, local scratch mockup) as recommended. The approval includes each marked text exactly as drawn (plan.md "Visible texts"). This entry supersedes the open mockup review of the entries above.
- User decision 2026-12-11: Q: Where do the row actions live? → A: In a page toolbar for the selected remote, plus a "More actions" menu (plan.md D10, FR-026).
- User decision 2026-12-11: Q: Does the sidebar split a remote name that holds "/"? → A: No. The sidebar never splits a remote name. It splits only the branch names below a remote (plan.md D11, FR-025).
- User decision 2026-12-11: Q: Can Prune run on a read-only remote, for example a global one? → A: Yes. Prune deletes remote-tracking branches and changes no configuration (plan.md D12, FR-004, FR-018).
- User decision 2026-12-11: Q: How does Clear push URL show when the remote has no push URL? → A: Unavailable, with its reason, so keyboard users find out why (plan.md D13, FR-007).
- User decision 2026-12-11: Q: Which close-prompt names apply? → A: "Change remote" (`remote-change`), "Prune branches" (`remote-prune`), and "Prune" (`prune-check`). Commit 34162862 put them in `src-tauri/src/close.rs` (FR-013).
- Decision 2026-12-11 (main session, technical default under the user's delegation): Q: Which budgets apply to input latency, UI stalls, CPU, and memory (constitution VII)? → A: Input latency and UI stalls use the 001 SC-005 targets. CPU and process-tree memory use the 001 CPU and memory rows as budgets, as feature 003 does. A cold run gets at most 2 times the warm budget (SC-008, plan.md "Budgets").
- Decision 2026-12-11 (main session, technical default under the user's delegation): Q: How many Tab stops does the page have, now that D10 adds a toolbar? → A: Two. The remotes list has one Tab stop, and the page toolbar has one (FR-026, plan.md D10).
- User decision 2026-12-11 (late batch): the user approved every recommendation of the leftover decision list (local scratch) and the wording pack (local scratch) for this feature:
  - Q: Does a remote-tracking ref that the fetch refspecs of two remotes match count for either remote? → A: No, it counts for neither. `git remote remove` keeps such a ref (FR-006).
  - Q: Does Add remote fetch the new remote? → A: No. Add writes configuration only, with no network and no remote program (FR-008).
  - Q: How does the Prune preview work? → A: Through `git fetch --prune --dry-run --porcelain`, then one atomic ref transaction. `git remote prune --dry-run` prints only human text (FR-018 to FR-021).
  - Q: Does Prune prune tags? → A: No. Prune passes `--no-prune-tags` and refuses any reference outside `refs/remotes/` (FR-019).
  - Q: Which remotes can the user edit? → A: Only a remote fully in the repository configuration file. Other remotes are read-only (FR-004).
  - Q: Does Rename accept a custom fetch refspec? → A: No. Rename refuses with `custom-fetch-refspec` (FR-014).
  - Q: Does the PuTTY key file need a new setting? → A: No. The 003 per-remote key file stays correct across Rename and Remove (FR-024).
  - Q: Does a merge, rebase, cherry-pick, or revert in progress block remote changes? → A: Yes, with `OPERATION_IN_PROGRESS` (001 FR-016, 003).
  - Q: Which wording do the seven texts without drawn wording get? → A: The wording pack texts, with the own Prune check failure text (plan.md "Visible texts").
- Decision 2026-12-11 (main session): Q: Which fixture is the base of the idle-memory budget B8? → A: Fixture M, so the limit is 500 MiB. The Remotes page reads only the Git configuration, the `git remote` list, and the `refs/remotes/` refs (SC-008, plan.md "Budgets"). This unblocks T025.

### Session 2026-12-13

- Decision 2026-12-13 (main session, technical default under the user's delegation): Q: How does the sidebar show refs that map to no remote node? → A: One row each below "Remotes", with the full name. A remote with a `refused` tracking map gets no node (plan.md D15, FR-025).
- Decision 2026-12-13 (main session, technical default under the user's delegation): Q: When does the sidebar read the remotes? → A: After the first reference list, after a change of the remote-tracking names, after Refresh, and after each Settings run (plan.md D14).

## User Scenarios & Testing *(mandatory)*

Feature 003 fetches, pulls, and pushes, but it excludes remote management. Feature 004 shows Git settings by scope, but it offers no remote keys. Feature 011 deletes one remote branch. Today the user must leave Arbareto to add a fork remote, to fix a moved server URL, or to clean up stale remote-tracking branches.

### User Story 1 - See the remotes and their URLs (Priority: P1)

A developer opens Settings, Remotes. Each remote shows its name, its fetch URLs, its push URLs, the default push mark, and the PuTTY key file. Credentials in a URL never show.

**Why this priority**: Every other story starts from this list. The list alone answers "where does this repository push?".

**Independent Test**: In a fixture with three remotes, one with `https://user:secret@host/r.git`, one with a separate push URL, and one from the global scope, the page shows each value from Git's configuration read. No text in the page, the accessible tree, the service log, or the diagnostics holds `secret` or `user:`.

**Acceptance Scenarios**:

1. **Given** a remote with the URL `https://user:secret@host/r.git`. **When** I open Remotes. **Then** the URL shows as `https://<redacted>@host/r.git`.
2. **Given** a remote with a push URL. **When** I open Remotes. **Then** the row shows Fetch and Push URLs separately. A remote without a push URL shows "Push: same as fetch".
3. **Given** `remote.pushDefault=upstream` in the repository configuration. **When** I open Remotes. **Then** the row of `upstream` shows "Default push remote" and its scope.
4. **Given** a remote from the global configuration. **When** I open Remotes. **Then** its row is read-only and states "Defined in the global Git configuration. Arbareto changes only this repository's configuration.".
5. **Given** a remote whose URL selects a remote helper, such as `hg::https://host/r`. **When** I open Remotes. **Then** the row shows only the helper name and the text "Git runs the program git-remote-hg for this remote.".

---

### User Story 2 - Add a remote and change its URLs (Priority: P1)

A developer adds the remote `upstream` for a fork, then changes the URL of `origin` after a server move. The developer can also set and clear a separate push URL.

**Why this priority**: Add and Change URL are the most frequent remote edits.

**Independent Test**: For each action, the repository configuration bytes equal those of Git's own `git remote add`, `git remote set-url`, or `git remote set-url --push` on a copy of the fixture. No fetch runs.

**Acceptance Scenarios**:

1. **Given** the Add remote form with name `upstream` and a URL. **When** I select Add. **Then** Git adds the remote, no network access happens, and the list shows the new row.
2. **Given** a name that exists. **When** I select Add. **Then** the form states "A remote with this name exists." and nothing changes.
3. **Given** a URL with `user:password@`. **When** I select Add or Save URL. **Then** the form states "Remove the password from the URL. Arbareto does not store passwords in Git configuration." and nothing changes. Note (2026-12-11): the approved button of the Change URL form is "Change URL", not "Save URL" (plan.md "Visible texts").
4. **Given** a stored URL with user information. **When** I select Change URL. **Then** the field is empty and states "The stored URL holds sign-in data. Arbareto does not show it. Enter the full new URL.".
5. **Given** a remote changed outside Arbareto after the page read it. **When** I save a change. **Then** Arbareto refuses with "The remote changed outside Arbareto. Review the new values." and reads the list again.
6. **Given** a remote with a push URL. **When** I select Clear push URL. **Then** Git removes `remote.<name>.pushurl`, and push uses the fetch URL again.

---

### User Story 3 - Rename and remove a remote (Priority: P2)

A developer renames `origin` to `upstream` after a fork, or removes an obsolete remote.

**Why this priority**: Less frequent than Add, but Git Extensions offers both. Remove is destructive and needs a confirmation.

**Independent Test**: The resulting configuration bytes and `for-each-ref` output equal those of Git's own `git remote rename` and `git remote remove` on a copy.

**Acceptance Scenarios**:

1. **Given** the remote `origin` with Git's default refspec. **When** I rename it to `upstream`. **Then** Git renames the remote, its remote-tracking branches, and the upstream settings of the local branches, and the PuTTY key file entry moves to `upstream`.
2. **Given** a remote with a custom fetch refspec. **When** I select Rename. **Then** Rename is unavailable with the reason and offers the terminal command.
3. **Given** Remove on `fork`. **When** the confirmation opens. **Then** it names the remote, the number of its remote-tracking branches, the local branches that lose their upstream, and a default push remote that goes. Cancel has the first focus.
4. **Given** the confirmation and a fetch outside Arbareto that added a branch of `fork`. **When** I confirm. **Then** Arbareto refuses with the stale reason and changes nothing.
5. **Given** `remote.pushDefault` in the global configuration names the remote. **When** I rename or remove it. **Then** the review states "The global Git configuration still names this remote as the default push remote. Arbareto does not change it.".

---

### User Story 4 - Set the default push remote (Priority: P2)

A developer in a fork workflow fetches from `upstream` and pushes to `origin`. The developer sets `origin` as the default push remote.

**Why this priority**: It completes the fork workflow, but Git's defaults work for most users.

**Independent Test**: The repository configuration bytes equal those of `git config set --local remote.pushDefault <name>` and `git config unset --local remote.pushDefault` on a copy.

**Acceptance Scenarios**:

1. **Given** no default push remote. **When** I select "Use as default push remote" on `origin`. **Then** Git writes `remote.pushDefault=origin` into the repository configuration.
2. **Given** a default push remote. **When** I select "Stop using as default push remote". **Then** Git removes the key from the repository configuration.
3. **Given** `remote.pushDefault` with several values in the repository configuration. **When** I open Remotes. **Then** the action is unavailable and lists the values with the reason. Proposed amendment (2026-12-24, waits for the user's approval, tasks.md T048): the page shows the reason only. It does not list the values (FR-023).

---

### User Story 5 - Prune stale remote-tracking branches (Priority: P2)

A developer sees many remote-tracking branches whose remote branches were deleted after merges. The developer selects Prune… on a remote, reviews the list, and confirms.

**Why this priority**: The sidebar gets long without it. Feature 003 prunes only when the user's configuration selects it.

**Independent Test**: After the confirmation, the remaining `for-each-ref` output equals Git's own `git fetch --prune --dry-run` result applied by `update-ref` on a copy. A remote-tracking branch that changed after the preview stays, and the action refuses.

**Acceptance Scenarios**:

1. **Given** a remote with two deleted remote branches. **When** I select Prune…. **Then** Arbareto shows "Checking origin…" with Cancel, then a confirmation that lists both remote-tracking branches. Cancel has the first focus.
2. **Given** no stale branch. **When** the check ends. **Then** the result states "No remote-tracking branches to prune for origin." and nothing changes.
3. **Given** the confirmation and an external fetch that moved one listed branch. **When** I confirm. **Then** Git deletes nothing, and the result states that the branches changed since the check.
4. **Given** a remote whose fetch refspec writes outside `refs/remotes/`. **When** the check lists such a reference. **Then** Prune refuses with `prune-outside-remote-tracking` and deletes nothing.

---

### Edge Cases

- A remote name can start with a dash or hold a dot or a slash. Arbareto passes it after `--` and splits configuration keys by Git's own subsection rule.
- A remote name can be invalid as a reference component. Add and Rename check it with Git's own name check before the start.
- A remote has several URLs or several push URLs. Change URL, Set push URL, and Clear push URL are unavailable for that key with the reason `multiple-values`. The row lists all values.
- A remote is listed by `git remote` but has no configuration section (legacy `.git/remotes` or `.git/branches`). Its row is read-only with `legacy-remote`. Note (2026-12-11): on Git 2.56, `git remote` lists no such remote, so the list omits it. `legacy-remote` stays for a Git that lists one (research.md R8).
- `url.<base>.insteadOf` or `pushInsteadOf` entries exist. The row states that Git can rewrite the URL and shows the number of such entries. Arbareto does not compute the rewrite.
- The repository has more remotes than the documented bound. The page shows the bound and the count and offers no edit.
- The prune preview lists more references than the documented bound. Prune refuses and offers the terminal command `git remote prune <name>`. Note (2026-12-11): the approved command text is `git remote prune -- <remote>` (plan.md "Visible texts").
- The check of Prune fails, stalls, or is cancelled. 003 FR-003 and FR-004 apply. Nothing is deleted. Note (user decision 2026-12-11, late batch): the Prune dialog shows its own failure and cancel texts, not the 003 texts (plan.md "Texts approved with the wording pack"). The 003 stall and cancel behavior still applies.
- A WSL repository. Every action runs through the distro's Git. The PuTTY key file is not shown, as 003 FR-032 states.
- The remote is the upstream of the current branch. Remove names the current branch in the confirmation.
- A remote helper or transport program can run during the Prune check. The 004 trust rules apply before the check starts. Amended (2026-12-25, 658e9c35): Prune, Rename, and Remove in Settings > Remotes open the trust question, as in the sidebar.

## Requirements *(mandatory)*

### Scope Boundaries

Include the Remotes page with the list, Add remote, Change URL, Set and Clear push URL, Rename, Remove, the default push remote, and Prune of one remote. Include "Manage remotes…" and the remote row actions in the References sidebar. Include the display of the 003 PuTTY key file on each row.

Exclude Fetch and Fetch all remotes (003). Exclude auto-fetch (027). Exclude set and unset upstream of a branch (017). Exclude tag push and tag prune (017). Exclude remote branch delete (011). Exclude edits of fetch refspecs, `remote.<name>.tagOpt`, `remote.<name>.mirror`, `remote.<name>.prune`, `remote.<name>.proxy`, `remote.<name>.vcs`, `remote.<name>.uploadpack`, and `remote.<name>.receivepack`. Exclude `git remote set-head`, `set-branches`, `update`, and `show`. Exclude multi-URL editing (`set-url --add` and `--delete`). Exclude credential storage and the Git command log (018).

### Changes to earlier feature requirements

These earlier texts stay unchanged in their own specs until the doc pass (tasks.md T040).

- **001 FR-003 and 003 FR-008**: Add remote, Change URL, Set and Clear push URL, Rename, Remove, and the default push remote are named configuration selections. Each writes only the keys that its Git command writes (FR-007).
- **003 Scope Boundaries**: "Exclude remote management: add, rename, remove, and edit URLs" goes. This feature includes them.
- **003 FR-041**: The Prune check is also a network action. Only an explicit Prune… starts it.
- **003 FR-035**: Rename and Remove keep the key file entries correct (FR-024).
- **004 FR-058**: The Settings view gets the repository page Remotes. Its actions do not use Save (FR-001).

### Functional Requirements

#### List

- **FR-001**: The 004 Settings view MUST offer the repository page "Remotes". Without an open repository, the page MUST state that it needs an open repository. Each action of the page MUST apply at once and MUST NOT wait for Save. Close MUST write nothing.
- **FR-002**: The list MUST come from one `git config list --show-scope --show-origin -z` read and one `git remote` read. Each remote MUST show its name, each `remote.<name>.url` value, each `remote.<name>.pushurl` value, and the scope of each value. A remote without a push URL MUST show "Push: same as fetch". The list MUST keep Git's configuration order.
- **FR-003**: Every URL MUST show with its user information replaced by `<redacted>`, by the rule of `redactUrlUserInfo`. The service MUST NOT send an unredacted URL to the renderer. Logs, diagnostics, outcomes, and accessible names MUST NOT contain the unredacted URL.
- **FR-004**: A remote MUST be editable only when each of its `remote.<name>.*` entries has the scope `local` and the origin of the repository configuration file. Otherwise its row MUST be read-only with one reason: `remote-outside-repository-config` or `legacy-remote`. Note (user decision 2026-12-11): read-only applies to the configuration changes. Prune… MUST stay available on a read-only remote (plan.md D12).
- **FR-005**: A URL that `urlHelper` classifies MUST show only the helper name and the text of acceptance scenario US1-5. When `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` entries exist, the page MUST state their number and that Git can rewrite the URLs. It MUST NOT compute the rewrite.
- **FR-006**: Each row MUST show the default push mark when `remote.pushDefault` names it, with the scope of that value. Each row MUST show the remote-tracking branch count from one `for-each-ref` read of `refs/remotes/`. A reference counts for a remote when it matches the destination side of a `remote.<name>.fetch` value by Git's refspec rules (research.md R1). The count MUST NOT come from a name prefix, because a remote name can hold a slash. A reference that the fetch refspecs of more than one remote match counts for none of them, as `git remote remove` keeps it (builtin/remote.c `rm`). Default, awaiting the user. Note (user decision 2026-12-11, late batch): the user approved this default.

#### Common rules for changes

- **FR-007**: Each change MUST run one Git command with an argument array, the remote name after `--`, and the URL as a literal value. Add MUST run `git remote add`. Change URL MUST run `git remote set-url`. Set push URL MUST run `git remote set-url --push`. Clear push URL MUST run `git config unset --local --all`. Rename MUST run `git remote rename`. Remove MUST run `git remote remove`. The default push remote MUST run `git config set --local` or `git config unset --local`. Note (user decision 2026-12-11): when the remote has no push URL, Clear push URL MUST show as unavailable with the reason "no push URL" (plan.md D13).
- **FR-008**: Add and Change URL MUST NOT start a fetch or any network access. Add, the URL changes, and the default push remote MUST NOT run a hook. Rename, Remove, and the Prune apply step run the `reference-transaction` hook, so they MUST need the 004 `workbench` trust approval (research.md R6). The review MUST follow the 004 trust rules (FR-069 to FR-075) for the later network actions on that remote: a URL that selects a remote helper MUST be named in the review with its program.
- **FR-009**: Each change request MUST carry the snapshot token of the remote from the list read. Immediately before the start, the service MUST read the configuration again and MUST refuse with `stale-remote` when the token differs. Rename and Remove tokens MUST also cover the remote-tracking references of the remote. Prune carries no token: the `update-ref` lease of each candidate refuses a moved or deleted reference (plan.md D3).
- **FR-010**: The outcome MUST come from the exit codes that the Git documentation defines. For `git remote`: 0 success, 2 `remote-missing`, 3 `remote-exists`. For `git config unset`: 5 `stale-remote`, because the key is absent. Any other exit code MUST give `git-failed` with Git's bounded, redacted output. After every outcome, including cancellation, the service MUST read the configuration and the remote-tracking references again and report the observed state.
- **FR-011**: Add and Change URL MUST refuse a URL whose user information holds a `:` with `credentials-in-url`. They MUST refuse an empty URL and a URL with a NUL or a line break with `invalid-url`.
- **FR-012**: Add and Rename MUST check the new name with `git check-ref-format refs/remotes/<name>/test`, the check that Git's own remote name validation uses. A non-zero exit MUST refuse with `invalid-remote-name`. A name that the list already holds MUST refuse with `remote-exists`. A name N MUST refuse with `remote-name-overlap` when an existing name M gives N = M + "/" + text or M = N + "/" + text. Git's own Add refuses such a name with exit 128 and human text only, and Git's own Rename does not check it (research.md R2). For Rename, M includes the remote itself. Rename MUST also refuse in two cases, because Git then stops after the configuration change or adopts references without a message (research.md R2):
  - `remote-name-case`: `core.ignoreCase` is true, the reference format is `files`, and both names can be one path. The review reads both facts. ASCII letters fold. A pair that differs in a non-ASCII character is undecided and MUST refuse. The refusal names the way out: Rename to a temporary name first.
  - `remote-refs-exist`: a reference exists at, below, or above `refs/remotes/<new name>`. The case rule above applies to this comparison too.
  - One rule for Add and Rename: both MUST also refuse with `remote-name-overlap` when the case rule above gives the new name and another remote one path, or one name a path below the other. Add does not check leftover references.
  - Known limit: two different names of equal length that differ only in non-ASCII characters are undecided. Add and Rename refuse such a pair, also when the file system keeps the names apart.
- **FR-013**: Every change MUST count as a mutation for 001 FR-015, FR-016, FR-023, and FR-024. A merge, rebase, cherry-pick, or revert in progress MUST refuse it with `OPERATION_IN_PROGRESS`. Note (user decision 2026-12-11): the close prompt names `remote-change` "Change remote", `remote-prune` "Prune branches", and `prune-check` "Prune".

#### Rename and Remove

- **FR-014**: Rename MUST be available only when each `remote.<name>.fetch` value holds the text `:refs/remotes/<name>/`, the condition under which Git's own rename rewrites it (research.md R3). Otherwise it MUST refuse with `custom-fetch-refspec` and offer the copyable terminal command.
- **FR-015**: Remove MUST open a modal confirmation. It MUST name the remote, the count of its remote-tracking branches, each local branch whose `branch.<b>.remote` names it, and the default push remote when it names it. It MUST state that Git deletes the remote-tracking branches and their reflogs. Cancel MUST have the first focus. Enter on the dialog MUST NOT confirm.
- **FR-016**: The review of Rename and Remove MUST state when `remote.pushDefault` outside the repository configuration names the remote. Git changes only the repository configuration value (research.md R3).
- **FR-017**: Rename MUST show its progress with Cancel when it runs longer than the 001 stall bound. A cancelled or failed Rename MUST give the re-read state of FR-010. It MUST NOT claim rollback.

#### Prune

- **FR-018**: Prune… MUST start a check: `git fetch --prune --no-prune-tags --dry-run --porcelain --no-recurse-submodules -- <name>`. It MUST follow the 003 network rules FR-002 to FR-006, FR-009, and FR-010. It MUST use the 003 PuTTY rules for a Windows repository. Note (user decision 2026-12-11): Prune… MUST be available on a read-only remote of FR-004 (plan.md D12).
- **FR-019**: The check MUST take the candidate list only from the porcelain lines with the flag `-`. Any such reference outside `refs/remotes/` MUST refuse the whole action with `prune-outside-remote-tracking`. More candidates than the documented bound MUST refuse with `prune-too-many` and offer the terminal command.
- **FR-020**: The confirmation MUST list each candidate by its short name, with the count. Cancel MUST have the first focus. When the list is empty, no confirmation MUST open, and the result MUST state that nothing needs pruning.
- **FR-021**: After the confirmation, the service MUST delete the listed references in one `git update-ref --stdin -z` transaction. Each delete MUST carry `no-deref` and the old object ID from the check. When any reference changed before the run, Git MUST delete none, and the result MUST give `prune-stale` and state "The remote-tracking branches changed since the check. Nothing was deleted. Select Prune… again.". When Git fails after some deletions, the result MUST be `failed-with-effects` with a count from the re-read. The count says how many of the reviewed references are gone. It does not say who deleted them. Limit: another program can delete a reference between the last read and Git's lock, and the count includes it.
- **FR-022**: After Prune, the references sidebar and the history view MUST refresh as after a 003 fetch (003 FR-013).

#### Default push remote

- **FR-023**: Each editable row MUST offer "Use as default push remote", or "Stop using as default push remote" when the repository value names it. The action MUST be unavailable with the reason `multiple-values` when the repository configuration holds several values. A value in another scope MUST show as read-only text with its scope.

#### PuTTY key file

- **FR-024**: In a Windows repository, each row MUST show the 003 FR-035 key file of that remote, or "No key file", and a link to its setting. After a successful Rename, the application MUST move the key file entries of the old name to the new name for each worktree of the repository. After a successful Remove, it MUST delete them. A failed action MUST keep them. Limit: an entry holds no URL, and Arbareto does not see a removal outside the application. The old entry then stays, and a later remote with that name uses it. The row of that remote shows the key file. Note (2026-12-20): 0.1.8 ships this rule: the shell handler of commit 1ffe8f78, contracts/operations.md Δ5, and the T013 cases in `tests/git/remotes.test.ts`.

#### Sidebar and keyboard

- **FR-025**: The References sidebar "Remotes" group and each remote row MUST offer "Manage remotes…". Each remote row MUST also offer Prune…, Rename…, and Remove…, with the same availability and reasons as the page. Note (user decision 2026-12-11): the sidebar MUST NOT split a remote name at "/". It splits only the branch names below a remote (plan.md D11). Note 2026-12-13: plan.md D15 and D16 define the remote nodes, the flat rows for refs that map to no node, and the item reasons.
- **FR-026**: The page MUST be one list with roving focus and two Tab stops: the list and the page toolbar. Each row action MUST be reachable from the keyboard and from the row context menu. Status MUST NOT depend on color alone. Note (user decision 2026-12-11): the page MUST also offer a toolbar for the selected remote, plus a "More actions" menu (plan.md D10). Decision 2026-12-11 (main session): the page MUST have two Tab stops: one for the remotes list and one for the page toolbar. This replaced the earlier "one Tab stop" text (in place since 2026-12-20).

### Key Entities

- **Remote row**: Name, fetch URLs (redacted), push URLs (redacted), scopes, helper name, default push mark with scope, remote-tracking branch count, key file path, editable flag or read-only reason, and the snapshot token.
- **Snapshot token**: A SHA-256 digest of the raw configuration entries of the remote and, where FR-009 names it, of its remote-tracking references. It never leaves the service as raw values.
- **Prune candidate**: Full reference name, short name, and the old object ID from the check.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For each action, the configuration bytes (SHA-256) and the `for-each-ref` output equal those of Git's own command on a copy of the fixture, in 100% of the fixture cases.
- **SC-002**: In every test fixture with `user:secret@` URLs, the string `secret` occurs in no renderer message, accessible name, service log line, or diagnostics file.
- **SC-003**: Every refusal names its code. No outcome comes from Git's message text. A test asserts the code, never a message text.
- **SC-004**: An external change between the read and the action gives `stale-remote` and an unchanged configuration in 100% of the external-change tests.
- **SC-005**: A Prune whose candidate moved after the check deletes no reference, in 100% of the runs.
- **SC-006**: Add and Change URL make no network connection. A test with an unreachable URL and no network access passes.
- **SC-007**: Every action and both confirmations work from the keyboard alone. The packaged UIA run verifies first focus on Cancel for Remove and Prune.
- **SC-008**: Packaged reference host, warm: the Remotes page shows 20 remotes and 10,000 remote-tracking branches within 200 ms. Add, Change URL, and the default push remote finish within 300 ms. Cold runs have twice the warm budget. Rename and the Prune check are recorded only, because they depend on reference count and network. Budgets approved by the user 2026-12-11. Decision 2026-12-11 (main session, constitution VII): each SC-008 workload also measures input latency, UI stalls, CPU, and process-tree memory. Input latency and UI stalls MUST meet the 001 SC-005 targets. CPU and process-tree memory MUST meet the 001 CPU and memory rows. A cold run gets at most 2 times the warm budget. plan.md "Budgets" lists each value. Decision 2026-12-11 (main session): the idle-memory budget B8 uses fixture M, so its limit is 500 MiB. The Remotes page reads Git configuration only. Clarified 2026-12-24 (orchestrator decision): each counted run MUST meet its limit. "Cold" means the first run after a new app start, as in 024 plan.md "Budgets".

## Assumptions

- The selected Git supports `git config set` and `git config unset` (Git 2.46 or later), as features 004 and 010 already need.
- `git fetch --porcelain` (Git 2.41 or later) prints the flag `-` for a pruned reference also with `--dry-run`. research.md R4 records the check on Git 2.56.0.windows.2. The WSL task checks Git 2.55.
- Git's `git remote rename` and `git remote remove` update `remote.pushDefault` only in the repository configuration (research.md R3, checked on Git 2.56.0.windows.2).
- The mockup review (tasks.md T002) decides the final placement and texts. Code tasks wait for it.
- Note (2026-12-11): T002 is done. The user approved the placement and the drawn texts. Seven texts have no drawn wording and stay open (plan.md "Wording open"). Note (2026-12-11, late batch): the user approved the wording of the seven texts (plan.md "Visible texts").
