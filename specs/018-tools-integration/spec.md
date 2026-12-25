# Feature Specification: Tools and Integration

**Feature Branch**: `018-tools-integration`

**Feature Directory**: `specs/018-tools-integration`

**Created**: 2026-12-10

**Status**: User Story 1 and the User Story 4 service part shipped in 0.1.8; the rest in 0.1.9 (status updated 2026-12-20)

**Input**: User decision (2026-12-10): implement the missing Git Extensions features in parallel, with recommended defaults. This feature takes the tools and integration rows of the Git Extensions gap scan of 2026-12-10 (local scratch `gitext-gaps`, files `settings-tools.md` and `grid-window.md`): a Git command log, Open terminal and Open in Explorer for the repository, font settings, the `http.proxy` key, Create pull request, a notify-only update check, and an opt-in auto-fetch. Auto-fetch moves to its own feature (Clarifications, Session 2026-12-10, Q1).

## Clarifications

### Session 2026-12-10

The user was not available when the spec was written. The orchestrator chose each answer from research (research.md). The user accepted each answer on 2026-12-10. plan.md "Product questions" lists the real product choices separately.

- Q1: Does auto-fetch stay in this feature? → Accepted by the user, 2026-12-10: No. Auto-fetch moves to its own feature (recommended number 019). A background fetch can start a repository program that needs trust (003 FR-009), and the trust prompt cannot show in the background. A configured credential helper can open its own sign-in window (001 FR-051), and Git has no general switch that stops it. A fetch also changes references, so it needs the mutation serialization of 001 FR-015 against user operations. Each of these needs its own design, probes, and packaged runs. research.md R9 records the facts for that feature.
- Q2: Which Git processes does the command log show? → Accepted by the user, 2026-12-10: Every Git process that the service starts, reads included, as the Git Extensions command log does. The log shows the arguments, the exit code, the end kind, and the duration. It never shows standard input, output, or environment values (FR-001 to FR-003).
- Q3: How many entries does the command log keep? → Accepted by the user, 2026-12-10: 1,000, the bound of the 001 session log (001 contracts/operations.md §5 "Session log entries"). The oldest entry goes first (FR-002).
- Q4: Which terminals can the user select? → Accepted by the user, 2026-12-10: Windows Terminal (the default), PowerShell 7, Windows PowerShell, and Git Bash. A WSL repository always opens the distro shell through `wsl.exe` (FR-011, FR-014). Command Prompt is out, because it cannot use a UNC folder as its working folder (research R3).
- Q5: Which hosts does Create pull request know? → Accepted by the user, 2026-12-10: only `github.com`, by an exact host match. GitHub documents its compare URL with `quick_pull=1` (research R5). GitLab and Bitbucket Cloud document no current URL form for a new merge or pull request page, so they refuse like every other host. Self-hosted servers refuse, because the URL does not name the server product (FR-027). plan.md "Product questions" P2 asks about GitLab and Bitbucket.
- Q6: Which releases does the update check compare? → Accepted by the user, 2026-12-10: Non-draft releases with a tag `v<major>.<minor>.<patch>`. A pre-release counts only when the running build is a preview build (007 FR-002). Every Arbareto release so far is a GitHub pre-release (007 FR-001), so a preview build compares all of them (FR-033).
- Q7: Does the update check use a proxy? → Accepted by the user, 2026-12-10: No. It follows the network rules of the dictionary download (006 FR-010): HTTPS only, no redirect, no proxy, and only the bundled root certificates (FR-032).
- Q8: Which font settings does Appearance offer? → Accepted by the user, 2026-12-10: Interface text size, Code text size, and Code font. The interface font family stays fixed. A code font that the user names goes before the default code font list of 2026-11-07, and that list stays the fallback. The commit message keeps the code font (FR-017 to FR-020).
- Q9: Can `http.proxy` hold a user name and a password? → Accepted by the user, 2026-12-10: Arbareto shows such a value only redacted, makes it read-only, and refuses to save one. Git asks the credential helper for proxy credentials (research R7). The 001 FR-026 rule keeps credentials out of the view (FR-023).

### Session 2026-12-11

User decision 2026-12-11 (late batch). The user approved the recommendation for the one open 018 item. This batch has no 018 mockup and no 018 wording item.

- Q10: Does a Git process end that the service cannot classify show as "Unknown"? → User decision 2026-12-11 (late batch): Yes. The end is the typed state `unknown` with no exit code, never a success. Only the `checkCall` refusal proves that no Git ran, so every other rejected call is `unknown` (FR-001, plan.md D2 and "Texts").
- Q11: What does About show when an update check ends with no service result (a failed forward, a service exit, a canceled or unknown answer)? → User decision 2026-12-11: "Check failed (NO_RESULT)", never "Not checked". The result is the typed failed state with code `NO_RESULT`.
- Q12: When does the command log panel read the log? → User decision 2026-12-11: once when it opens, then every 1 second while it is open, and never while it is closed (plan.md D4).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Git command log (Priority: P1)

A user wants to see which Git commands Arbareto ran, with their exit codes and durations, to understand a result or to repeat a command in a terminal.

**Why this priority**: Git Extensions offers this log, and it explains every other result of the application. The gap scan rates it high value and small effort.

**Independent Test**: Open a disposable repository, stage a file, and open View > Git command log. The panel lists the `status`, `diff`, and `apply` processes with their arguments, exit codes, and durations, newest first.

**Acceptance Scenarios**:

1. **Given** the application ran Git processes in this session, **When** the user opens the Git command log, **Then** each process shows its time, repository, command, exit code, end, and duration.
2. **Given** a clone URL with a user name and a password, **When** the clone runs, **Then** the log shows `<redacted>` in place of the user information, also in Copy and in Save as.
3. **Given** 1,000 entries, **When** a new Git process starts, **Then** the oldest entry goes, and the log holds 1,000 entries.
4. **Given** the log is open, **When** the user selects Clear, **Then** the log is empty, and no file changes.
5. **Given** the application closes, **When** it starts again, **Then** the log is empty, and no log file exists in the profile folder.

---

### User Story 2 - Open terminal and Open in Explorer (Priority: P1)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

A user wants to open a terminal or File Explorer in the folder of the open repository with one command.

**Why this priority**: Git Extensions has these commands in its toolbar and Repository menu. Arbareto has only the connect terminal of 003 FR-034 and Show in Explorer for single paths (005).

**Independent Test**: Open a disposable repository, select Repository > Open terminal, and check that the selected terminal program starts with the top-level folder as its working folder.

**Acceptance Scenarios**:

1. **Given** a Windows repository and the default setting, **When** the user selects Open terminal, **Then** Windows Terminal opens in the top-level folder of the worktree.
2. **Given** the setting Git Bash, **When** the user selects Open terminal, **Then** the Git Bash of the selected Git for Windows installation opens in the top-level folder.
3. **Given** the selected program is missing, **When** the user selects Open terminal, **Then** a refusal names the program and offers the Terminal setting. No other program starts.
4. **Given** a WSL repository, **When** the user selects Open terminal, **Then** the distro shell opens in the Linux top-level folder.
5. **Given** any repository, **When** the user selects Open in Explorer, **Then** File Explorer opens the top-level folder.

---

### User Story 3 - Font settings (Priority: P2)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

A user wants larger or smaller text, or another code font.

**Why this priority**: Git Extensions offers font settings. Arbareto has only the two densities and the Windows text size.

**Independent Test**: Set Code font to a named font and Code text size to 15 px. The diff, the commit message, and the history IDs show that font first, at 15 px multiplied by the Windows text size.

**Acceptance Scenarios**:

1. **Given** the default settings, **When** the user opens Settings > Appearance, **Then** Interface text size and Code text size show "Density default", and Code font shows "Default".
2. **Given** the user types a font name, **When** the user applies it, **Then** all code text, the commit message included, uses that font first and the default list after it.
3. **Given** a font name with a forbidden character, **When** the user applies it, **Then** the page refuses it and names the character.
4. **Given** changed font settings, **When** the application starts again, **Then** the settings stay.

---

### User Story 4 - Proxy key in Git settings (Priority: P3)

Scope note 2026-12-15 (user decision): the service part ships in 0.1.8. The service reads, redacts, and refuses `http.proxy` values. Page Advanced does not list the key, so a user cannot see or set it in 0.1.8. The page row moves to 0.1.9. The requirements of this story stay.

A user behind a proxy wants to set `http.proxy` in Arbareto's Git settings.

**Why this priority**: Small value, and the 004 settings view already holds the editing frame.

**Independent Test**: Set `http.proxy` in This repository and save. The repository configuration file changes only in that key.

**Acceptance Scenarios**:

1. **Given** the Advanced page, **When** the user sets `http.proxy` and saves, **Then** Git writes only that key into the selected scope.
2. **Given** a value with a user name and a password in a scope, **When** the page shows it, **Then** the value shows redacted, and the key is read-only in that scope with the reason.
3. **Given** a new value with user information, **When** the user saves, **Then** the save refuses, and no file changes.

---

### User Story 5 - Create pull request (Priority: P2)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

A user pushed a branch and wants to open the pull request page of the host in the browser.

**Why this priority**: Git Extensions offers it through host plugins. Opening the host's own page needs no token and no API. GitHub is the only host with a documented URL form (research R5).

**Independent Test**: In a repository whose push remote is `git@github.com:owner/repo.git` with `refs/remotes/origin/HEAD` on `main`, push branch `feature/x`, and select Create pull request. The browser opens `https://github.com/owner/repo/compare/main...feature/x?quick_pull=1`.

**Acceptance Scenarios**:

1. **Given** the current branch was pushed to a GitHub remote, **When** the user selects Create pull request, **Then** the default browser opens GitHub's new pull request page from that branch into the remote's default branch.
2. **Given** a remote on another host, **When** the user opens the menu, **Then** the item is unavailable with a reason that names the host.
3. **Given** a branch without a push target or without a remote-tracking branch, **When** the user opens the menu, **Then** the item is unavailable with the reason.
4. **Given** a remote URL with user information, **When** the browser opens, **Then** the opened URL holds no user information.

---

### User Story 6 - Update check (Priority: P2)

Scope note 2026-12-15 (user decision): this story moves to 0.1.9. 0.1.8 does not ship it. The requirements of this story stay.

A user wants to know when a newer Arbareto version exists, without an automatic download.

**Why this priority**: User decision 2026-12-10. It amends 007 FR-005.

**Independent Test**: Turn on Check for updates at start, start the application against an injected release list with a newer version, and see "Arbareto 0.2.0 is available." with a Release page link.

**Acceptance Scenarios**:

1. **Given** the setting is off (the default), **When** the application starts, **Then** it sends no update request.
2. **Given** the setting is on and a newer release exists, **When** the application starts, **Then** the status line shows the version and a Release page link.
3. **Given** the setting is on and the check fails, **When** the application starts, **Then** no notice shows, and About shows the failure.
4. **Given** a local build, **When** the user opens the setting, **Then** it is unavailable with the reason.

---

### Edge Cases

- A Git process that never starts (the service refuses the call before it reaches the shell) gives a log entry with the end `not started` and no exit code. A call that the runner refuses after a possible start gives the end `unknown` and no exit code (Default 2026-12-10. Approved by the user 2026-12-11.)
- A canceled process gives the end `canceled`. A process stopped at its deadline gives `deadline`.
- An argument with a line break or another control character shows as an escape, so one entry stays one line.
- An argument longer than 1,024 characters shows cut, with the count of hidden characters. A call with many paths shows cut after 4,096 characters, with the count of hidden arguments.
- The top-level folder was deleted outside Arbareto: Open terminal and Open in Explorer refuse and name the folder.
- A branch name with `#`, `?`, `%`, or a space: Create pull request encodes it in the URL.
- A push remote with several push URLs: Create pull request uses the first URL that `git remote get-url --push --all` prints and states that the remote has several URLs.
- A detached HEAD: Create pull request for the current branch is unavailable.
- The release list answers with HTTP 403 (rate limit): the check fails quietly.
- A release list with a malformed entry: the check ignores that entry and compares the others.
- Two running Arbareto instances: each instance checks once at its own start.

## Requirements *(mandatory)*

### Functional Requirements

#### Git command log (US1)

- **FR-001**: The service MUST record each Git process that it starts, for every repository and every operation, reads included. A record MUST hold the start time, the repository path that the user opened, the Git arguments, the environment policy name, the end, the exit code, and the duration in milliseconds. The end MUST be one of `exited`, `canceled`, `deadline`, `stopped`, `job closed`, `not started`, and `unknown`, from the runner's own facts. `unknown` means that the runner refused the call after a possible start, so it is open whether Git ran (Default 2026-12-10. Approved by the user 2026-12-11.)
- **FR-002**: The records MUST stay in the memory of the service, at most 1,000 per service session. A new record above 1,000 MUST drop the oldest record. The service MUST NOT write records to a file, and MUST NOT copy them into the 001 session log (001 contracts/operations.md §7).
- **FR-003**: Before a record enters memory, each argument MUST pass the 001 §7 "URL user information" redaction. A record MUST NOT hold standard input bytes, output bytes, or environment values. This extends 001 FR-026 to a new display. Redaction cannot find every secret form (001 contracts/operations.md §7, research R5 of 001), and the panel MUST state this. The redaction ends an authority at the first `/`, as Git `credential_from_url` does. So a password that holds `/` before the `@` stays visible, and a token in a URL query stays visible. Amended 2026-12-25: the log shows "(search text)" for the text of a search and of the History filters (026 FR-028). It also hides the proxy values of the repository.
- **FR-004**: View > Git command log MUST open a docked panel below the main view, with Close. The panel MUST list the records newest first. Each row MUST show the time, the repository, the command as one line, the exit code, the end, and the duration. The command MUST start with `git` for a Windows repository and with `git (WSL <distro>)` for a WSL repository. A process that has not ended MUST show the end "Running" and no exit code.
- **FR-005**: The panel MUST add new records while it is open, without moving the focus or the selected row. It MUST offer Clear, which empties the records of this session without a confirmation.
- **FR-006**: The panel MUST offer Copy for the selected row, Copy all, and Save as…. Save as… MUST open the native save dialog and MUST write a UTF-8 text file only to the path that the user selects. The copied and saved text MUST equal the shown text.
- **FR-007**: The panel MUST show each argument as plain, untrusted text. An argument with a space, a quote, or no characters MUST show in double quotes by the display rule of plan.md D3. A control character MUST show as a `\u{…}` escape. An argument longer than 1,024 characters MUST keep its first 1,024 characters and show "… <n> more characters". A record MUST keep at most 4,096 characters of arguments in total and show "… <n> more arguments" for the rest. The cut MUST happen before the record enters memory.
- **FR-008**: For a WSL repository, the record MUST hold the arguments of the Linux Git process, not the `wsl.exe` launch arguments.
- **FR-009**: Recording MUST NOT wait for the panel or for any file or network step. The 001 SC-005 response targets MUST hold while the panel is open.

#### Open terminal and Open in Explorer (US2)

- **FR-010**: The Repository menu MUST offer Open terminal and Open in Explorer for the open worktree. Both MUST act on the top-level folder that the 001 registration resolved through Git (001 FR-006).
- **FR-011**: Settings MUST offer a Terminal choice for Windows repositories: Windows Terminal (default), PowerShell 7, Windows PowerShell, and Git Bash. The setting MUST state that a WSL repository opens the distro shell.
- **FR-012**: The shell MUST find the program of the choice only by the rules of research R2: `wt.exe` and `pwsh.exe` by the Windows executable search, `powershell.exe` in the System32 folder, and `git-bash.exe` in the installation root of the selected Git for Windows. A missing program MUST give a refusal that names the program and offers the Terminal setting. The shell MUST NOT start another program in its place.
- **FR-013**: The terminal MUST start with the top-level folder as its working folder. The shell MUST pass the folder as a literal argument or as the process working folder, never inside a command string. No command MUST run in the terminal. The terminal MUST get the environment that the shell got from Windows at its start, without the variables that Arbareto sets for its service (001 contracts/operations.md §7).
- **FR-014**: For a WSL repository, Open terminal MUST start `wsl.exe --distribution <distro> --cd <Linux top-level folder>`. With the choice Windows Terminal, it MUST start inside Windows Terminal. With another choice, it MUST start in a new console window. Amended (2026-12-24): when a program can read the WSL name or path as another command, Open terminal MUST refuse with `FOLDER_REFUSED`. It MUST start nothing (contracts/operations.md Δ2, research R2).
- **FR-015**: Open in Explorer MUST open the top-level folder itself in File Explorer. For a WSL repository, it MUST open the `\\wsl.localhost\` path of the registration. Amended (2026-12-24): when Explorer shows a system view for the folder and not its files, Open in Explorer MUST refuse with `FOLDER_REFUSED`. It MUST open nothing (contracts/operations.md Δ2, research R3).
- **FR-016**: A top-level folder that does not exist MUST give a refusal that names the folder. Neither action MUST ask for trust, because neither runs a repository program. Neither action starts Git, so neither adds a command log record.

#### Font settings (US3)

- **FR-017**: Settings > Appearance MUST offer Interface text size and Code text size. Each MUST offer "Density default" and the whole pixel sizes 10 to 20. "Density default" MUST keep the size of the active density (12 px compact, 13 px comfortable). The Windows text size factor MUST multiply the chosen size, as it multiplies the density size now.
- **FR-018**: Settings > Appearance MUST offer Code font with "Default" and a font name field. The name MUST have 1 to 64 characters, no leading or trailing space, no control character, and none of `"`, `\`, `;`, `{`, `}`, `<`, and `>`. A refused name MUST name its first forbidden character. An accepted name MUST go first, before the default code font list of 2026-11-07 (001 plan.md typography). That list MUST stay the fallback.
- **FR-019**: The code font MUST apply to all code text, the commit message included (user decision 2026-11-07). The 72-column guide (004 FR-047) and the spell check marks (006) MUST follow the active code font.
- **FR-020**: The page MUST show a preview line in each chosen font and size. It MUST state that a font that is not installed falls back to the next font of the list, and that Arbareto does not check installed fonts. A change MUST apply to every view at once, MUST persist across starts, and Reset MUST restore all three defaults.

#### Proxy key (US4)

- **FR-021**: This amends 004 FR-060: the page Advanced MUST also offer `http.proxy`, as a string key with the 004 FR-061, FR-063, FR-064, and FR-065 rules.
- **FR-022**: The page MUST state that Git uses `http.proxy` for HTTP and HTTPS remotes, and that it overrides the `http_proxy`, `https_proxy`, and `all_proxy` environment variables (Git `Documentation/config/http.adoc`). It MUST state that Arbareto's own downloads and the update check do not use it.
- **FR-023**: Each `@`, `%40`, and `%2540` in an `http.proxy` value counts as user information (amended 2026-12-22). A `%2540` in an IPv6 zone does not count. Such a value MUST show redacted from the start of the authority up to the last of them. The key MUST be read-only in that scope with the reason "This value holds credentials. Change it in a terminal." Save MUST refuse a new value with user information and MUST write nothing. This also refuses a SOCKS socket path with an `@`.

#### Create pull request (US5)

- **FR-024**: The Repository menu MUST offer Create pull request for the current branch. The References sidebar MUST offer it on each local branch. A detached HEAD MUST make the Repository menu item unavailable with `DETACHED`.
- **FR-025**: The service MUST take the push remote and the full push reference from the 003 push destination rule (003 plan.md D4), which Push uses. A proposed destination counts as a destination. No destination MUST give `NO_PUSH_TARGET`. A push remote that is not in the `git remote` list MUST give `NOT_PUSHED`, without the remote when it is not a valid remote name. A push reference outside `refs/heads/` MUST give `NOT_A_BRANCH`. The remote-tracking reference MUST come from the fetch refspecs of the push remote. A missing mapping, or a reference that a fresh read does not find, MUST give `NOT_PUSHED`. A remote-tracking reference that more than one source maps to MUST give `NO_PUSH_TARGET`. Several refspecs of the push remote with the same source count as one source. The base branch MUST come from the symbolic reference `refs/remotes/<remote>/HEAD`, which Clone and `git remote set-head` write. The fetch refspecs of the push remote MUST map its target back to the branch on the remote. A missing symbolic reference, a target that does not exist, or a target without exactly one source branch MUST give `NO_REMOTE_HEAD` with the remedy command `git remote set-head <remote> --auto`. A base equal to the push branch MUST give `SAME_BRANCH`.
- **FR-026**: The service MUST read the push URLs of that remote with `git remote get-url --push --all <remote>`, which expands `insteadOf` and `pushInsteadOf` (Git `Documentation/git-remote.adoc`). It MUST use the first URL and state when the remote has more.
- **FR-027**: The service MUST parse the URL by the rules of research R5. The host MUST equal `github.com` without regard to ASCII case. Another host MUST give `UNKNOWN_HOST` with the host. A local path, a `file://` URL, a remote helper URL, or a path that the host form does not accept MUST give `UNKNOWN_URL_FORM`.
- **FR-028**: The service MUST build the page URL `https://github.com/<owner>/<repository>/compare/<base>...<branch>?quick_pull=1` (contracts/operations.md Δ5). It MUST NOT carry user information, a port, or a query from the remote URL. Each `/`-separated part of the base and the branch MUST be percent-encoded by RFC 3986.
- **FR-029**: The shell MUST open only that URL, through the 006 browser link path. Arbareto MUST NOT send a network request, read a token, or call a host API for this action. The status line MUST show the opened URL.

#### Update check (US6)

- **FR-030**: This amends 007 FR-005 and adds an entry to the network list of 003 FR-041. Settings MUST offer "Check for updates at start", off by default. The setting MUST state the request: one HTTPS request to `api.github.com` at each application start, which shows GitHub the computer's IP address, with no account and no Arbareto data.
- **FR-031**: A build of the `local` channel (007 plan.md D7) MUST NOT check. Its setting MUST be unavailable with the reason "This build has no release channel."
- **FR-032**: With the setting on, the service MUST send one GET request to the releases list of the build's repository, once per application start, after the main window shows. The request MUST follow the 006 FR-010 network rules: HTTPS only, no redirect, no proxy, and only the bundled root certificates. It MUST carry no credentials, no cookies, and no token. Its User-Agent MUST be `Arbareto`. It MUST end after 10 seconds. The service MUST read at most 4 MiB of the response body. Amended (2026-12-22, T065): the bound was 1 MiB. The request MUST ask for 100 releases. When the list has more pages and the read page holds no newer version, the check MUST fail. It MUST NOT report that the build is up to date.
- **FR-033**: The service MUST compare only entries with `draft` false and a `tag_name` of the exact form `v<major>.<minor>.<patch>`, with decimal parts without leading zeros and at most 32 characters after the `v` (2026-12-22). An entry with `prerelease` true MUST count only when the running build is a preview build (007 FR-002). The service MUST ignore every other entry. The newest version MUST come from numeric order of the three parts.
- **FR-034**: When the newest version is above the running version, the status line MUST show "Arbareto <version> is available." with the link Release page and Dismiss. The link MUST open `https://github.com/<owner>/<repository>/releases/tag/v<version>`, built from the build configuration and the checked tag, never from a URL in the response.
- **FR-035**: Arbareto MUST NOT download, install, or run anything for an update. A failed check MUST show no notice at start. About MUST show the result of this session's check: Not checked, Checking while the check runs (2026-12-22), Up to date, Version <version> is available, or Check failed with its code.

#### Common

- **FR-036**: Every visible text MUST come from plan.md "Texts". Every refusal MUST carry a typed code. No outcome MUST come from the text of a Git message, an HTTP status text, or a terminal message.
- **FR-037**: Every new control MUST work by keyboard, with an accessible name, visible focus, AA contrast, forced colors, and both densities (constitution VII).
- **FR-038**: Shared TypeScript code MUST hold no Win32 calls. Program search, process start, Explorer, and browser calls MUST stay in `src-tauri/src/`. Terminal choices for macOS and Linux come with their platform features.

### Key Entities

- **Command record**: one Git process of this session: time, repository, redacted arguments, policy, end, exit code, duration, WSL distro.
- **Terminal choice**: the stored Terminal setting and the resolved program path.
- **Font settings**: Interface text size, Code text size, and Code font, stored in the application settings.
- **Pull request target**: push remote, first push URL, owner, repository, base branch, and branch; or a refusal code.
- **Update check result**: Not checked, Checking (2026-12-22), Up to date, Available with a version, or Failed with a code, for one application start.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Scope note 2026-12-15 (user decision): SC-004, SC-005, SC-007, and SC-008 move to 0.1.9 with User Stories 2, 3, 5, and 6. 0.1.8 does not claim them. In 0.1.8, SC-006 holds for the service only. SC-009 covers the command log controls. SC-010 covers the command log only.

Scope note 2026-12-20: for the command log, the contrast, forced-colors, density, and theme parts of SC-009 moved to 0.1.9 (user decision 2026-12-16, commit 8a773c2d). SC-003 and FR-009 are not verified in 0.1.8: the T016 timing test does not exist, and T055 and T058 did not run. SC-010 (command log part) is not verified in 0.1.8: `tests/wsl/tools-wsl.test.ts` does not exist (T059). Target 0.1.9 (user decision 2026-12-20). 0.1.8 contains the User Story 6 service and shell code with no screen and no caller: the service `checkUpdate`, the shell `checkForUpdate`, and the `updateCheck` setting (default off). 0.1.8 sends no update request (`src-tauri/src/service.rs:1105-1123`; local scratch review-0118/018-027.md). Update 2026-12-25: `tools-wsl.test.ts` exists and is green in WSL (T059, 36963584).

- **SC-001**: In the service test fixtures, every Git process that the runner starts gives exactly one record with arguments equal to the runner call, and the 1,001st record drops the first. Amended 2026-12-25: the comparison applies the FR-003 rules to the runner call first.
- **SC-002**: A planted URL password in clone, `ls-remote`, and remote URL arguments never appears in the records, the panel, Copy, Copy all, or the saved file. The profile folder holds no new file after a session with the panel open.
- **SC-003**: With the panel open, the 001 SC-005 targets hold in the packaged status refresh run, and one record append takes at most 0.1 ms at the 95th percentile in the service test.
- **SC-004**: In packaged runs, each of the four terminal choices starts its program with the top-level folder of a disposable repository, and a missing program gives the refusal within 1 second. Each started process ends by PID after the check.
- **SC-005**: In packaged runs, the computed font family and size of the commit message, the diff, and the history ID column equal the set values after Apply and after a restart. Each forbidden character gives a refusal.
- **SC-006**: Saving `http.proxy` changes the selected configuration file only in that key. A refused value leaves every configuration file byte-identical.
- **SC-007**: Each URL vector of research R5 gives its exact page URL or its refusal code. No Create pull request run starts a network Git process or an HTTP request.
- **SC-008**: Against the injected release source, a newer version shows the notice, and same, older, draft, malformed, and non-counting pre-release entries show none. A redirect, a body above 4 MiB, and a time-out each give Check failed. With the setting off or in a local build, the packaged no-network test counts zero update requests. Amended (2026-12-22, T065): the bound was 1 MiB.
- **SC-009**: Every new control passes the keyboard, name, contrast, and forced-colors checks in both densities and both themes.
- **SC-010**: In the WSL run, the command log records the Linux Git arguments, Open terminal starts `wsl.exe` with the distro and the Linux folder, and Create pull request gives the same URL as for the Windows copy.

## Assumptions

- The terminal is the user's own program. Programs that the user's shell profile or prompt runs, such as a Git status prompt, are outside Arbareto's trust rules.
- The interface font family stays the Segoe UI Variable stack of 001 plan.md.
- GitLab, Bitbucket, self-hosted servers, Azure DevOps, Gerrit, and other hosts are out of scope. plan.md "Product questions" P2 and P3 ask about them.
- Auto-fetch, Git Extensions scripts, hotkey customization, avatars, and the other gap scan rows are out of scope.
- The update check is not an updater. The constitution release gate for update authenticity stays unchanged, because Arbareto installs nothing.
- The command log does not record non-Git programs, such as the terminal, Explorer, Pageant, or PuTTYgen.
