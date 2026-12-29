# Feature Specification: Auto-fetch

**Feature Branch**: `027-auto-fetch`

**Feature Directory**: `specs/027-auto-fetch`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8. The open parts are in 0.1.9 (tasks.md) (status updated 2026-12-24)

**Input**: User decision (2026-12-10): add an opt-in background fetch, as Git Extensions offers. It is off by default. It never asks for a password, a passphrase, or a host key in the background. A failed background fetch shows a quiet status line only. This amends 003 FR-041. Feature 018 moved auto-fetch out of its scope (018 spec Clarifications Q1 and research R9, branch `018-tools-integration`, commit f3163d0f) because of three hard parts: trust, sign-in windows, and serialization. This feature solves each part.

## Clarifications

### Session 2026-12-10

The user was not available. The orchestrator chose each answer from research (research.md). Each answer is a default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11. plan.md "Product questions" lists the real product choices separately.

- Q1: When does a background fetch run when the repository needs trust for its programs? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: Only when the 003 fetch review of that repository gives a review token without a trust refusal. That is, a trust approval for the programs that the fetch can start already exists (stored, or given in this session, as for a user Fetch). A `TRUST_REQUIRED` or `TRUST_CHANGED` refusal skips the repository and shows a quiet line that names the reason. It never shows the trust prompt (FR-008, research R2).
- Q2: How does the background fetch stop sign-in windows and prompts? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: It passes `-c credential.interactive=never` to Git (Git's own prompts), `GCM_INTERACTIVE=never` (Git Credential Manager), and `SSH_ASKPASS_REQUIRE=never` (OpenSSH). It runs only with credential helpers that have a documented non-interactive mode (`manager`) or only store credentials (`store`, `cache`). It runs an SSH remote only with Git's default `ssh` program. Every other case skips that remote with a quiet line, and research.md records the gap (FR-010 to FR-015, research R3 to R5).
- Q3: What happens when the user starts an action while a background fetch runs? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: The background fetch yields. The application cancels it, waits at most 5 seconds for its process tree to end, re-reads the references, and then starts the user action. The user action never queues behind a background fetch. It gets `BUSY` from it only when the process tree does not end within 5 seconds (FR-017 to FR-020, research R6). The same yield applies to Stop trusting, to Open submodule, and to a registration that releases the workspace. A user mutation that holds the repository still gives these actions `BUSY`. Approved by the user 2026-12-11.
- Q4: Is the setting global or per repository? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: One global setting in the application settings. It applies only to the active repository of the application window. Other open repositories are not fetched (FR-002, FR-004).
- Q5: Which remotes does a background fetch use? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: The default is "Default remote", the remote that 003 Fetch selects for the current branch (003 FR-011, research D3 `defaultRemote`). The other choice is "All remotes": the remotes of 003 Fetch all remotes, with its `skipFetchAll` and `skipDefaultUpdate` rule (FR-005, research R7).
- Q6: What is the interval? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: 15 minutes. The user can set 5 to 1,440 whole minutes. No authoritative source gives a value, so plan.md P3 asks the user (FR-003).
- Q7: What happens on a metered connection or when the window is hidden? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: A background fetch runs only when Windows reports the cost type Unrestricted, no roaming, no exceeded data limit, and no background data restriction. Unknown cost or no connection also pauses it. A minimized or hidden window pauses it. Only Windows facts decide (FR-021 to FR-023, research R8).
- Q8: Does the background fetch use PuTTY (plink) when the user selected it? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Pageant can ask for a key passphrase in its own window, and no switch stops it. With PuTTY (plink) selected, the background fetch skips every SSH remote (FR-014, research R5).
- User decision 2026-12-11: approved as stated: P1, P2, P3, P4, P6, P8, P9 (plan.md "Product questions", the recommended answers).
- User decision 2026-12-11: approved as stated: P5, P7, Q2 (the non-interactive environment), Q3 (the 5 s yield), Q7 (the Windows cost facts), and the plan.md budgets.
- User decision 2026-12-11: the user approved the T004 mockup boards and their review texts as recommended (local scratch mockup files). Records 2026-12-14: plan.md "Texts" and D7, tasks.md T004 and T005.

### Session 2026-12-14

- User decision 2026-12-14: finish 027 for the 0.1.8 release. The release waits for 027.
- Q1 (2026-12-14): Which text shows when a background fetch stops for a user action? → User decision 2026-12-14: one fixed text, "Background fetch stopped for another Git action." It replaces "Background fetch stopped for {action}.". No contract change.
- Q2 (2026-12-14): How does "All remotes" report its result? → User decision 2026-12-14: the service sums the changed remote-tracking references of all remotes. It sends one result event per attempt, at the attempt end. A failed remote makes the attempt a failure line. Details name each failed remote (FR-024 to FR-026, data-model §4).
- Q3 (2026-12-14): A deadline or a cancel has no Git exit code. → Orchestrator default 2026-12-14: Details then leave out the "Git exit code {code}" part.
- Q4 (2026-12-14): What does recovery show after a crash during a background fetch? → Orchestrator default 2026-12-14: the recovery marker keeps only its `kind`. Recovery shows the generic marker of an interrupted fetch (Edge Cases). The 001 marker contract does not change.
- Q5 (2026-12-14): A `credential.helper` key has no value that Git gives. → Orchestrator default 2026-12-14: the gate skips the attempt with reason `helper`, and the event carries no `value` (FR-012, data-model §4).
- Q6 (2026-12-14): Does the pause reason `unsupported` need a status text? → Orchestrator default 2026-12-14: no. The shell sends `enabled` as `enabled && NETWORK_FACTS`, so a build without network facts never turns the setting on (FR-023).
- Orchestrator default 2026-12-14: the shell sends `windowShown` when the operating system window state changes from not shown to shown (FR-022, tasks.md T055).
- User decision 2026-12-14 (contract gap G7): 2 or more failed remotes show "Background fetch of {n} remotes failed at {time}.". Details list each failed remote with its Git exit code and output. The Q5 line is "Background fetch skipped: a credential.helper setting has no value.". The Details button name is "Background fetch details". The orchestrator chose the wire form `failures` (data-model §4). Text corrected 2026-12-14 (user decision 2026-12-14): the earlier text "Background fetch failed for {n} remotes." is replaced.
- User decision 2026-12-14 (contract gap G8): when remotes were skipped in an attempt, the end line adds "{k} remotes skipped.". Details list each skipped remote with its skip line. The per-remote skip lines still show while the attempt runs (FR-013 to FR-015). Orchestrator defaults 2026-12-14: the wire form `skipped` (data-model §4), the singular "1 remote skipped.", and the end line of an attempt that skips every remote (plan.md "Texts").

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Turn on background fetch (Priority: P1)

A user wants the remote-tracking branches to stay current without selecting Fetch. The user turns on the setting and sets the interval.

**Why this priority**: Git Extensions offers a periodic fetch. Arbareto fetches only when the user starts it (003 FR-041).

**Independent Test**: In a disposable repository with a local bare remote, turn on Background fetch with an interval of 5 minutes and an injected clock. Add a commit to the remote. Advance the clock by 5 minutes. The remote-tracking branch moves, and the status line shows the result.

**Acceptance Scenarios**:

1. **Given** a new profile, **When** the user opens Settings > Background fetch, **Then** the setting is off, and the application sends no background network request.
2. **Given** the setting is on with 15 minutes, **When** 15 minutes pass after the repository becomes active, **Then** one fetch of the default remote runs, and the status line states the result.
3. **Given** the user ran Fetch 10 minutes ago, **When** the interval of 15 minutes is counted, **Then** the next background fetch runs 15 minutes after the end of that Fetch.
4. **Given** the setting "All remotes", **When** the background fetch runs, **Then** each remote that 003 Fetch all remotes selects is fetched one at a time, each with its own review. At the attempt end, one line states the sum of the changed references of all remotes (user decision 2026-12-14, Q2 of 2026-12-14).

---

### User Story 2 - No prompt in the background (Priority: P1)

A user with credentials, SSH keys, and trust settings wants no window, prompt, or trust dialog to appear from a fetch that the user did not start.

**Why this priority**: The user decision forbids background prompts. 001 FR-051 allows a credential helper window for user actions only.

**Independent Test**: Configure a remote that needs a password and no stored credential. Run a background fetch. No window opens, the fetch fails, and the status line shows the quiet failure line.

**Acceptance Scenarios**:

1. **Given** a repository whose fetch programs need a trust approval that does not exist, **When** the interval passes, **Then** no trust dialog shows, no Git network process starts, and the status line names the reason.
2. **Given** an HTTPS remote without a stored credential and Git Credential Manager as the helper, **When** the background fetch runs, **Then** no sign-in window opens, and the line shows the failure.
3. **Given** a credential helper outside the allowed list, **When** the interval passes, **Then** the repository is skipped, and the line names the helper.
4. **Given** an SSH remote with an unknown host key, **When** the background fetch runs, **Then** no prompt shows, and the line shows the failure.
5. **Given** PuTTY (plink) is the SSH client, **When** the interval passes for an SSH remote, **Then** no Pageant or plink window shows, and the line names the reason.

---

### User Story 3 - User actions never wait (Priority: P1)

A user starts Pull, Commit, or another action while a background fetch runs. The action starts at once.

**Why this priority**: A background task must not block the user. 001 FR-015 refuses overlapping mutations with `BUSY`.

**Independent Test**: Start a background fetch against a slow local remote (a delayed `upload-pack`). Select Commit. The fetch ends within 5 seconds, the references are re-read, and the commit runs.

**Acceptance Scenarios**:

1. **Given** a background fetch runs, **When** the user starts any mutation of the same repository, **Then** the fetch is canceled, the user action starts within 5 seconds, and no `BUSY` refusal shows.
2. **Given** a background fetch runs in another Arbareto window of the same logon session, **When** the user starts a mutation of the same repository, **Then** the other window cancels its fetch, and the user action starts within 5 seconds.
3. **Given** a canceled background fetch, **When** the user action ends, **Then** the references show the state from Git, and the status line states that the background fetch stopped.
4. **Given** a background fetch runs, **When** the user closes the window, **Then** no close confirmation names the fetch, and the fetch ends.

---

### User Story 4 - Metered and hidden (Priority: P2)

A user on a metered connection, or with the window minimized, wants no background network use.

**Why this priority**: Microsoft documents that apps defer background sync on costed connections (research R8).

**Independent Test**: With an injected network-cost fact of Fixed, advance the clock past the interval. No Git network process starts, and the line states the pause.

**Acceptance Scenarios**:

1. **Given** Windows reports the cost type Fixed or Variable, roaming, an exceeded data limit, or a background data restriction, **When** the interval passes, **Then** no fetch runs, and the line states that the connection is metered.
2. **Given** Windows reports no internet connection profile or the cost type Unknown, **When** the interval passes, **Then** no fetch runs, and the line states the reason.
3. **Given** the window is minimized, **When** the interval passes, **Then** no fetch runs. **When** the window is restored, **Then** the pending fetch runs.

---

### Edge Cases

- No remote, or the default remote does not exist: no fetch runs and no line shows.
- An operation is in progress (merge, rebase): the fetch runs, because the 003 review allows Fetch then (003 contract Δ3). The fetch writes the references that the remote's fetch refspecs, tag rules, and prune settings name, as a user Fetch does.
- A user mutation or another background fetch holds the repository: the attempt waits silently and runs when the repository is free.
- The user changes the interval: the next fetch counts from the last fetch end with the new interval.
- A WSL repository: the distro Git runs the fetch. PuTTY never applies (003 contract Δ11). The Windows network-cost fact of the host decides.
- A canceled fetch can leave a Git lock file. The application never deletes it. The next Git process reports it as Git does (001 FR-015).
- The application crashes during a background fetch: the 001 recovery re-reads the state and shows the outcome as unknown with the generic marker of an interrupted fetch. The recovery marker keeps only its `kind`, and the 001 marker contract does not change (orchestrator default 2026-12-14, Q4 of 2026-12-14).

## Requirements *(mandatory)*

### Functional Requirements

**Setting and schedule**

- **FR-001**: This amends 003 FR-041. Settings MUST offer "Fetch in the background", off by default. When it is on, the background fetch of this feature joins the network list of 003 FR-041. When it is off, the application MUST start no background network process.
- **FR-002**: The setting MUST be one global value in the application settings, never in Git configuration.
- **FR-003**: Settings MUST offer the interval in whole minutes, from 5 to 1,440, with the default 15. A value outside the range MUST be refused with the range.
- **FR-004**: The background fetch MUST apply only to the active repository of the application window. The schedule MUST run in the service, not in the renderer. The next attempt MUST come one interval after the end of the last fetch of that repository by the user or in the background, after the repository became active, or after a skip or a pause line (data-model §2). A 022 prune-check (`fetch --prune --dry-run`) is no fetch end and MUST NOT change the next attempt (plan.md D2). User decision 2026-12-14: approved.
- **FR-005**: Settings MUST offer "Remotes": "Default remote" (the default) or "All remotes". Default remote MUST select the remote of 003 FR-011 Fetch. All remotes MUST select the remotes of 003 Fetch all remotes (003 contract Δ3, skip rule O-4). Each selected remote MUST get its own review and fetch, one at a time.
- **FR-006**: The background fetch MUST use the 003 Fetch argv (`fetch --porcelain --progress --no-recurse-submodules -- <remote>`) with two additions only: the FR-010 value and `--no-auto-maintenance`, so that no maintenance runs in the background or is cut by a yield. It MUST follow the user's configuration for pruning and tags, as 003 FR-011 does.
- **FR-007**: The background fetch MUST NOT start when a mutation holds the repository. The attempt MUST wait silently and run when the repository is free. When another instance holds the repository (cross-instance `BUSY`), the attempt MUST show no line and MUST count the next interval from its end, because no frame signals a freed slot (contract gap G1). User decision 2026-12-14: approved.

**Trust**

- **FR-008**: Before each background fetch, the service MUST run the 003 fetch review (`reviewSync` action `fetch`). When the review refuses, the background fetch MUST NOT start and MUST NOT show a trust prompt. `TRUST_REQUIRED` and `TRUST_CHANGED` give the reason `trust`. Every other code gives the reason `review`. The status line MUST show the reason line of plan.md "Texts".
- **FR-009**: The trust and program rules of 003 FR-009 MUST apply unchanged. A trust approval that the user gave in this session counts, as for Fetch.

**No interaction**

- **FR-010**: This amends 001 FR-051 for the background fetch only. The background fetch MUST pass `-c credential.interactive=never` before the Git command. Its environment MUST add `GCM_INTERACTIVE=never` and `SSH_ASKPASS_REQUIRE=never` to the 003 `remote` policy. It MUST NOT set, change, or remove any other credential, SSH, or transport value.
- **FR-011**: The background fetch MUST NOT send the 003 `pageant` request and MUST NOT start Pageant.
- **FR-012**: Before each background fetch, the service MUST read every `credential.helper` and `credential.<url>.helper` value of every scope. Each non-empty value MUST be one of `manager`, `store`, or `cache`. Else the background fetch MUST skip the repository, and the line MUST name the first other value, redacted by the 001 §7 rule.
  - Orchestrator default 2026-12-14 (Q5 of 2026-12-14): a helper key whose value Git does not give also skips the attempt with reason `helper`. The event then carries no `value`. User decision 2026-12-14: the line is "Background fetch skipped: a credential.helper setting has no value."
- **FR-013**: The service MUST read the fetch URL of each selected remote with `ls-remote --get-url -- <remote>`. It MUST classify the URL by the Git URL rules (research R4). A remote with `remote.<name>.vcs`, a `<transport>::<address>` URL, or a URL scheme other than `http`, `https`, `git`, `file`, `ssh`, `git+ssh`, and `ssh+git` MUST be skipped with its reason line. Amended 2026-12-25: with a Windows Git, a resolved URL can name a network path. Such a remote MUST always be skipped with its reason line (`connection`, data-model.md §3, 001 research R16). An approval of the repository does not change that. A remote with a remote group of the same name MUST be skipped too (`review`), because Git then fetches from the members of the group.
- **FR-014**: An SSH remote MUST be fetched only when Git uses its default `ssh` program: the service environment holds neither `GIT_SSH` nor `GIT_SSH_COMMAND`, the configuration holds no `core.sshCommand`, and the SSH client setting of 003 is not PuTTY (plink). Else the remote MUST be skipped with its reason line.
- **FR-015**: A `git` URL MUST be fetched only when the service environment holds no `GIT_PROXY_COMMAND` and the configuration holds no `core.gitProxy` (connect.c `git_use_proxy`). A WSL Git reads the distro environment, so its `git` URL MUST be skipped (contract gap G3). Else the remote MUST be skipped with its reason line.
- **FR-016**: The background fetch MUST NOT show the 15-second stall notice of 003 FR-003. The 5-minute and 4-hour limits of 003 FR-003 MUST still end it.

**Serialization and yield**

- **FR-017**: Each background fetch of one remote MUST take the 001 FR-015 mutation exclusion and the 001 recovery marker, as Fetch does, with the mutation name "Background fetch".
  - Orchestrator default 2026-12-14 (Q4 of 2026-12-14): the recovery marker keeps only its `kind`, so recovery shows the generic marker of an interrupted fetch. The mutation name stays for the close rule (FR-020).
- **FR-018**: When a user mutation of the same shared repository arrives in the same instance while a background fetch holds it, the service MUST cancel the background fetch, wait for the end of its process tree for at most 5 seconds, resolve its marker, and re-read the references. Then it MUST start the user mutation. A process tree that does not end within 5 seconds MUST give the user mutation the 001 `BUSY` refusal with the yield reason line.
- **FR-019**: When a user mutation in another instance of the same logon session finds the exclusion held by a background fetch, that instance MUST signal the holder through the named yield event of contracts/operations.md Δ4. The holder MUST cancel as in FR-018. The asking instance MUST wait for the exclusion for at most 5 seconds. Then it MUST start the mutation or refuse with `BUSY`.
- **FR-020**: A user Fetch, Fetch all remotes, or Pull MUST also make a running background fetch yield. A close of the window MUST cancel the background fetch without a close confirmation (001 close rules).
- **FR-020a**: Stop trusting, `openSubmodule`, a registration that releases the workspace, and a 022 prune-check MUST also make a running background fetch yield as in FR-018, with the same 5-second bound (spec Q3, plan.md D5, contract gap G6). For Stop trusting, `openSubmodule`, and the registration, a timeout gives the plain `BUSY` of their own contracts. A prune-check runs as a 003 `sync` mutation (022 contracts/operations.md), so the FR-018 rule applies to it.

**Network cost and window state**

- **FR-021**: Before each background fetch, the shell MUST read the Windows internet connection profile and its connection cost. The fetch MUST run only when the profile exists, the cost type is Unrestricted, and Roaming, OverDataLimit, and BackgroundDataUsageRestricted are false.
- **FR-022**: The fetch MUST run only when the window of the repository is visible and not minimized, from the operating system window state. A fetch that comes due while the window is hidden or minimized MUST run when the window is visible again.
- **FR-023**: On a platform without a qualified network-cost fact, the setting MUST be unavailable with the reason text of plan.md. This feature qualifies Windows first. Linux and macOS facts come with their platform qualification.
  - Orchestrator default 2026-12-14 (Q6 of 2026-12-14): the shell sends `enabled` to the service as `enabled && NETWORK_FACTS`. The pause reason `unsupported` thus needs no status text. The Settings text "Unavailable" of plan.md stays.

**Status line**

- **FR-024**: Each background fetch result MUST show one line in the status line, a text area of the 004 FR-048 status bar, from plan.md "Texts". The line MUST NOT move focus, open a dialog, or show a notice band. A new line replaces the earlier background line.
  - User decision 2026-12-14 (Q2 of 2026-12-14): the service sends one result event per attempt, at the attempt end, also for "All remotes". The result line covers all remotes of the attempt (data-model §4, contracts/operations.md Δ1).
  - User decision 2026-12-14 (G8): when remotes were skipped, the end line adds "{k} remotes skipped.", and Details list each skipped remote with its skip line. The per-remote skip lines of FR-013 to FR-015 still show while the attempt runs. Orchestrator default 2026-12-14: when every remote of an "All remotes" attempt is skipped, the end line is the skip line of the first skipped remote, plus "{k} remotes skipped." when k is 2 or more.
- **FR-025**: A failed background fetch MUST show the failure line with Details. Details MUST show the remote, the Git exit code, and the bounded output of 003 FR-006. The line MUST NOT name a cause from Git's output text.
  - User decision 2026-12-14 (Q2 of 2026-12-14): one failed remote makes the whole attempt a failure line. Details name each failed remote.
  - User decision 2026-12-14 (G7): with 2 or more failed remotes, the line is "Background fetch of {n} remotes failed at {time}." (plan.md "Texts"). Details list each failed remote with its Git exit code and its output. The Details button has the accessible name "Background fetch details".
  - Orchestrator default 2026-12-14 (Q3 of 2026-12-14): a deadline or a cancel has no Git exit code. Details then leave out the Git exit code.
- **FR-026**: A successful background fetch MUST refresh the history and the references as 003 contract Δ8 states for Fetch. The line MUST state the count of changed remote-tracking references from Git's porcelain output (003 FR-012). The count excludes the flags `=` (up to date) and `!` (rejected). Git exits 1 after a rejected update, so such a run ends as a failure.
  - User decision 2026-12-14 (Q2 of 2026-12-14): the count is the sum over all remotes of the attempt. It counts every porcelain line, not only the listed references of the 003 result bound.
- **FR-027**: Logs and diagnostics of the background fetch MUST follow 001 FR-026: no credentials.
  - Note 2026-12-14: the 018 command log records each Git process of a background fetch with policy `background` and no credential (plan.md D4). User decision 2026-12-14: approved.

**WSL**

- **FR-028**: In a WSL repository, the distro Git MUST run the background fetch with the same additions, exported in the new `background` wrapper mode (contracts/operations.md Δ6). This amends 003 contract Δ11 ("no export beyond `GIT_TERMINAL_PROMPT=0`") for the background fetch only. FR-014 PuTTY does not apply. The host network-cost fact applies.

### Key Entities

- **Background fetch setting**: on or off, the interval in minutes, and the remote choice. Global, in the application settings.
- **Schedule entry**: for the active repository, the next attempt time and the wait flags. Service memory only.
- **Gate result**: one of run, skip (with a reason), or pause (with a reason), from authoritative facts only.
- **Background line**: the latest result line.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the setting off, a packaged run of 60 minutes with an open repository starts zero Git network processes (process records).
- **SC-002**: In each case of the US2 matrix (no trust, GCM without a credential, other helper, unknown host key, passphrase key, custom SSH program, PuTTY), a packaged run shows zero new top-level windows from any process of the fetch tree, and zero prompts. The matrix leaves out the SSH cases of contracts/operations.md "Contract gaps".
- **SC-003**: A user mutation that arrives during a background fetch starts within 5 seconds in 20 of 20 runs, in the same instance and across two instances. No run shows `BUSY`.
- **SC-004**: After each yield, the reference listing equals a fresh `for-each-ref` of Git in 20 of 20 runs.
- **SC-005**: With each injected cost fact other than Unrestricted without flags, zero fetches start.
- **SC-006**: A background fetch adds no renderer long task above 50 ms, and the status line shows within 100 ms of the fetch end.
- **SC-007**: Every skip and pause reason has a test that asserts its typed reason code, and each test turns red under its control mutation.
- **SC-008**: The WSL run on `Ubuntu-26.04` passes the US1, US2, and US3 cases that apply to WSL.

## Assumptions

- Git for Windows 2.55.0 and distro Git 2.55.0 are the minimum (003). `credential.interactive` exists in these versions (Git `Documentation/config/credential.adoc`, `credential.c`).
- Git Credential Manager is the helper `manager` of Git for Windows. Its documented `GCM_INTERACTIVE=never` value fails instead of showing a window.
- The 003 Fetch flow, its review, and its outcome rules stay unchanged for user actions.
- 018 also amends 003 FR-041 (update check). The amendments are independent. The merge order does not matter for the requirement text.
- Linux and macOS network-cost facts are out of scope. FR-023 keeps the setting unavailable there.
