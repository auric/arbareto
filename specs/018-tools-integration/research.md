# Research: Tools and Integration

**Feature**: `specs/018-tools-integration` | **Date**: 2026-12-10

Each item names the authoritative signal that a rule uses. Items marked "Probe" need a run before the dependent tasks start (tasks.md Phase 2). A failed probe is a finding, not a red task.

## R1 Git command log: the record point and the 001 log rules

- Every Git process of the service goes through one `GitCall` in `src/git-service/git-runner.ts` (fields `operationId`, `context`, `arguments`, `environmentPolicy`, `script`, `limits`, `signal`). The exit reply `GitExit` carries `exitCode`, `deadline`, and `diagnosticLimit`. `exitKind()` in the same file maps an exit to `deadline`, `diagnosticLimit`, `exited`, `stopped`, or `jobClosed`. These are the runner's own facts, so the record end comes from them (spec FR-001).
- A call with `script` (`matchingProbe`, `submoduleWork`) runs a fixed WSL shell script, and `arguments` are the script arguments (feature 002 contract Δ6, feature 005 contract Δ6). The record shows `script <name>` and those arguments. It never shows the `wsl.exe` launch arguments (spec FR-008).
- 001 contracts/operations.md §7 (line 1194) limits the existing session log to allowlisted kinds, IDs, durations, codes, causes, counts, and effects. Arguments are not on that list. So the command log is a separate store with its own rule, and the session log stays unchanged (spec FR-002).
- 001 contracts/operations.md §7 "URL user information" defines the redaction: for each `://`, the authority runs to the next `/`; text before its last `@` becomes `<redacted>`. `redactUrlUserInfo` in `src/contracts/submodules.ts` implements it. The 001 Clarifications state that redaction cannot find every secret form.
- Argument sources that hold user content: a merge message (`-m`, `src/git-service/sync-commands.ts:154`), a stash message (`workbench-commands.ts:318`), a `core.excludesFile` path (`ignore-preview.ts:91`), and clone and remote URLs. A commit message goes through standard input (`commit --file=-`, `commands.ts:449`), and history search patterns go through `--stdin` (`commands.ts:228`). The record never holds standard input, so these stay out.
- Bound: 001 contracts/operations.md §5 "Session log entries" uses 1,000 entries. The command log uses the same number. One call can carry many path arguments (multi-file staging), so each record keeps at most 1,024 characters per argument and 4,096 characters of arguments in total. 1,000 records then hold at most about 8 MiB of UTF-16 text; the typical record is below 300 characters. plan.md "Budgets" sets the measured memory check.

## R2 Terminal programs and the folder argument

- Windows Terminal: `wt.exe` is an App Execution Alias in `%LOCALAPPDATA%\Microsoft\WindowsApps` (host check 2026-12-10). The Windows executable search (`SearchPathW`, the `CreateProcessW` rules) finds it. Microsoft Learn "Windows Terminal command line arguments" documents `-d, --startingDirectory` and the example `wt -d .`. It also documents that `;` separates commands and that `\;` escapes it. Rule: start `wt.exe -d .` with the process working folder set to the top-level folder, so the folder never goes through wt's command-line parse. Probe P1: `wt -d .` opens the tab in the caller's working folder, also for a folder with `;`, spaces, and non-ASCII characters. Passed 2026-12-22 (Windows Terminal 1.25.2611.9001): names with a space, `;`, `&`, `%`, `'`, and non-ASCII letters, with another Terminal window open.
- PowerShell 7: `pwsh.exe` is found by the same search (host check: an App Execution Alias for the Store package, or `C:\Program Files\PowerShell\7\pwsh.exe`). Start it with no arguments, in a new console, with the working folder set.
- Windows PowerShell: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`. The Windows folder comes from `GetSystemDirectoryW`. Same start rule.
- Git Bash: 001 contract §6 "Startup contexts" defines the installation root as the folder two levels above the selected Git file (`insideInstallation`, `src/git-service/git-installation.ts:62`). Git for Windows puts `git-bash.exe` in that root (host check 2026-12-10: Git 2.56.0.windows.2, root `C:\Program Files\Git`). The rule: `<root>\git-bash.exe` must be a regular file by a stat fact, else the refusal `PROGRAM_MISSING`. Git for Windows 2.56 moved `--exec-path` from `mingw64` to `ucrt64` (host check: `C:/Program Files/Git/ucrt64/libexec/git-core`), so the rule MUST NOT derive the root from `--exec-path`. `git-bash.exe` accepts `--cd=<folder>` (Git for Windows `git-wrapper.c`). Probe P2: `git-bash.exe --cd=<folder>` opens in that folder, with the same folder names as P1. Passed 2026-12-22 (Git 2.56.0.windows.2).
- Command Prompt is not offered. `cmd.exe` does not accept a UNC working folder and starts in the Windows folder (Microsoft Learn "cmd"). A network-share repository would open in the wrong folder.
- WSL: `wsl.exe --distribution <name> --cd <path>` (Microsoft Learn "Basic commands for WSL"). The Linux path is the registration's Linux top level (001 FR-040). Inside Windows Terminal, the shell starts `wt.exe wsl.exe --distribution <name> --cd <path>`, with the full path of `wsl.exe`. Probe P3: a distro path with a space and a `;`. Passed 2026-12-22 (WSL 3.0.5.0), with `\;` for each `;`. The shell now refuses `;`, see the next rule.
- WSL refusal `FOLDER_REFUSED` (Terminal source 1.25.3131.0, read 2026-12-22):
  - `%` through `wt.exe`: Terminal expands `%NAME%` after it quotes (`ConptyConnection.cpp`), so a path can start a command.
  - `;` through `wt.exe`: for a profile with `elevate: true`, `NewTerminalArgs::ToCommandline` builds a second command line without `\;`. The elevated window splits it at `;` and runs the rest as Administrator. This comes from the source and a model of the split. No elevated window was started.
  - `"`, `\`, and control characters in the path, for each choice. A distro name outside `A-Z a-z 0-9 . _ -`, for each choice.
  - Direct `wsl.exe` accepts `;` and `%`.
- Known limit (read from the source, not run): with `elevate: true`, no WSL path opens a shell in Windows Terminal. Arbareto reports a start, because Windows Terminal gives no result. The second command line puts the WSL command in plain quotes, so the elevated window reads `wsl.exe`, its options, and the path up to its first space as one program name. No such file exists. The name stays below the system folder, because the registered Linux path has no `..` segment (`wsl::linux_path`) and `"` is refused. A Windows folder is safe: Terminal escapes `;` in `--startingDirectory`.
- Environment: the connect terminal of 003 FR-034 (`src-tauri/src/process_requests.rs:1274`, `putty::Terminal`) shows the existing pattern for a visible console start from the shell. The new start reuses its process-start code. The service environment rules of 001 §7 apply only to the service and to Git children. The terminal gets the shell's own start environment.

## R3 Open in Explorer of a folder

- `reveal.rs` uses `SHOpenFolderAndSelectItems`, which opens the parent folder and selects the item. That is Show in Explorer (004, 005). Open in Explorer needs the folder itself.
- Microsoft Learn `SHELLEXECUTEINFOW`: the verb `explore` "Explores a folder specified by lpFile". The shell calls `ShellExecuteExW` with `explore` and the literal folder path, on the STA thread pattern of `links.rs`. No `explorer.exe` command line is built, because `explorer.exe` parses commas in its arguments as switches.
- Probe P4 passed 2026-12-22 for local, UNC, and `\\wsl.localhost\` folders. The path needs a separator at the end, or a `name.exe` beside the folder makes the call fail.
- Explorer shows a system view, not the files, for `name.{CLSID}` and for a read-only folder with a CLSID in `desktop.ini`. The shell refuses each folder whose Shell class is not `ShellFSFolder` with `FOLDER_REFUSED`. The local, UNC, and WSL folders of P4 have the class `ShellFSFolder`.
- A WSL top level opens as its `\\wsl.localhost\<distro>\…` path, which the 001 registration holds.

## R4 Fonts

- `src/frontend/index.css:30` holds the code font list of the user decision of 2026-11-07: `"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, Menlo, Monaco, "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", monospace`. Lines 139-140 and 215-216 set `--font-ui` and `--font-code` per density (12 px and 13 px). Line 295 multiplies by `--text-scale`, the Windows text size factor (`src-tauri/src/text_scale.rs`).
- The commit message box uses `font-mono` (`CommitTray.tsx`, user decision 2026-11-07). The spell check mirror copies the computed font of the box (006). So a change of `--font-mono` reaches the message, the mirror, and the 72-column guide, which uses `ch`.
- Installed fonts: `document.fonts.check()` returns true when no font of the list needs a load, also for a missing local font (CSS Font Loading Module Level 3, `check()` steps). The Local Font Access API needs a permission prompt. So no authoritative installed-font signal exists in the renderer, and the page states the fallback instead (spec FR-020).
- Safety: the name goes into `style.setProperty("--font-mono", …)` as a CSS string. CSSOM `setProperty` parses the value as one declaration value and drops an invalid value. The forbidden characters of FR-018 keep the name inside one quoted CSS string. The name is user input, not repository content.

## R5 Create pull request: Git facts and the host URL contract

- `git for-each-ref` documents `push`, `push:remotename`, and `push:remoteref` (Git `Documentation/git-for-each-ref.adoc`). `%(push)` names the local remote-tracking reference of the `@{push}` location. It does not prove that the reference exists, so a second `for-each-ref` read of that name decides `NOT_PUSHED`.
- `git remote get-url --push --all <name>`: "Configurations for insteadOf and pushInsteadOf are expanded here." `--all` lists every URL (Git `Documentation/git-remote.adoc`).
- `refs/remotes/<remote>/HEAD` is a symbolic reference that `git clone` writes and `git remote set-head` changes (Git `Documentation/git-remote.adoc` "set-head"). `git symbolic-ref --quiet refs/remotes/<remote>/HEAD` exits 1 when it is not a symbolic reference (Git `Documentation/git-symbolic-ref.adoc`).
- URL grammar: `urlHost` in `src/git-service/workbench-parsers.ts:534` already parses the host by Git's own rules (`transport.c`, `connect.c`). The new parser reuses it and adds the path: the URL forms `https://github.com/<owner>/<repository>[.git][/]`, `ssh://[user@]github.com[:port]/<owner>/<repository>[.git][/]`, and `[user@]github.com:<owner>/<repository>[.git][/]`. Owner and repository are two non-empty path parts, neither `.` nor `..`. An `https` URL with a port other than 443, a query, or a fragment gives `UNKNOWN_URL_FORM`.
- GitHub documents the page URL in "Using query parameters to create a pull request" (docs.github.com, checked 2026-12-10): `https://github.com/octo-org/octo-repo/compare/main...my-branch?quick_pull=1`. The form needs the base branch, so the base comes from `refs/remotes/<remote>/HEAD`.
- GitLab: the current docs.gitlab.com pages document no URL form for a new merge request page (checked 2026-12-10). GitLab prints such a URL after a push, but that is server message text, not a contract. Bitbucket Cloud: the Atlassian docs document no `pull-requests/new` URL form (checked 2026-12-10). Both hosts therefore refuse with `UNKNOWN_HOST` (spec Clarifications Q5).
- URL vectors (SC-007), each with its expected page URL or code: `git@github.com:o/r.git`; `https://github.com/o/r`; `https://user:pw@github.com/o/r.git` (no user information in the page URL); `ssh://git@github.com:22/o/r.git`; `https://GitHub.com/o/r.git/`; `https://github.com:8443/o/r` (`UNKNOWN_URL_FORM`); `https://github.com/o` (`UNKNOWN_URL_FORM`); `https://github.com/o/r/extra` (`UNKNOWN_URL_FORM`); `https://gitlab.com/g/s/r.git` (`UNKNOWN_HOST`); `C:/repos/r` and `file:///r` (`UNKNOWN_URL_FORM`); `hg::https://github.com/o/r` (`UNKNOWN_URL_FORM`); branch `feature/a b#c%` (encoded as `feature/a%20b%23c%25`).
- Probe P5 (T010, 2026-12-25), Git 2.55.0 in the distro and Git 2.56.0.windows.2: the 39 result lines are equal. Git for Windows 2.55.0.windows.3 is not checked, because no copy was found on the test PC.
  - `%(push:remotename)` names the push remote: `branch.<name>.pushRemote`, then `remote.pushDefault`, then the upstream remote. It is empty for a branch with no upstream and no push remote setting, also when `origin` exists. For such a branch, `%(push)` is still `refs/remotes/origin/<name>` with `push.default` `current` or `matching`.
  - `%(push:remoteref)` is empty without a matching `remote.<name>.push` refspec. With `refs/heads/*:refs/heads/me/*` it is `refs/heads/me/topic`.
  - `%(push)` is empty for `push.default` `nothing`, for `simple` or unset with a fork as push remote, and for `simple` or unset with an upstream of another name. For `upstream` with a fork as push remote it names the reference of the upstream remote.
  - `%(push)` names the remote-tracking reference also when that reference does not exist.
  - `remote get-url --push --all`: `pushInsteadOf` changes the fetch URL when no `pushurl` exists. With `pushurl` values, Git ignores `pushInsteadOf`, applies `insteadOf`, and lists every value. An unknown remote exits 2.

## R6 Update check

- GitHub REST "List releases" `GET /repos/{owner}/{repo}/releases` (docs.github.com, API version 2022-11-28, checked 2026-12-10): each entry has `tag_name`, `draft`, and `prerelease`. "Only users with push access will receive listings for draft releases." `per_page` defaults to 30. "Get the latest release" returns "the most recent non-prerelease, non-draft release", so it cannot see an Arbareto pre-release (007 FR-001). The check uses the list and its own numeric order.
- GitHub requires a `User-Agent` header for REST requests. The check sends `Arbareto`, with no version, so the request does not tell the version. It also sends `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`.
- An unauthenticated client gets 60 requests per hour per IP address (GitHub REST "Rate limits"). One request per start stays far below it. HTTP 403 or 429 gives `Check failed` with the code `HTTP_STATUS`, from the status number, not from the body text.
- Network rules: 006 FR-010 and its implementation (`src/git-service/dictionaries.ts:51`, the only service `fetch` call site, injected for tests) give the pattern: `redirect: "manual"` with a refusal of every 3xx, HTTPS only, no proxy variables, bundled roots. The update check adds a second injected `fetch` call site. `tests/windows/no-network.test.ts` counts call sites and requests, so it changes (tasks.md).
- Owner and repository: `release_link.rs` builds release URLs from `CARGO_PKG_REPOSITORY`, the channel, and the version (007 plan.md D7). A `local` build has no release. The service gets these values from the shell at start (plan.md D8).
- Preview marker: 007 FR-002 takes it from the build configuration. It decides whether pre-release entries count.
- Constitution "Delivery Gates": the update authenticity gate covers an in-app updater. The check downloads and runs nothing, so the gate stays as it is.

## R7 `http.proxy`

- Git `Documentation/config/http.adoc`: `http.proxy` "Override the HTTP proxy, normally configured using the http_proxy, https_proxy, and all_proxy environment variables." The value can hold `user:password@`. Git asks the credential helper for proxy credentials when the URL has no password (`http.c` `proxy_auth`, `credential_fill`, Git 2.8 and later).
- The 004 view reads values with scope and origin through one machine-readable read (004 FR-059) and writes through `git config` (004 FR-064). The key joins the FR-060 list. Amended (2026-12-22, T037): each `@` in the value counts as user information (contract Δ6). Changed (2026-12-24): `%40` and `%2540` count too. A `%2540` in an IPv6 zone does not count (FR-023, contract Δ6).

## R8 Fonts and the settings store

- Application settings live in the shell (`src-tauri/src/settings.rs`, struct `Settings`, about 4,450 lines with tests). A missing or invalid entry is `None`, its documented default (line 43). New entries: `terminal`, `fonts`, and `update_check`. No migration is needed, because a missing entry is the default.

## R9 Auto-fetch: facts for its own feature

- 003 FR-041 forbids a fetch on a timer, at open, at focus return, or in the background. The user decision of 2026-12-10 asks for an opt-in auto-fetch, off by default.
- Every environment policy sets `GIT_TERMINAL_PROMPT=0` (`src-tauri/src/git_env.rs:349`). No policy sets or removes authentication variables (`git_env.rs:549`), so `GIT_ASKPASS`, `SSH_ASKPASS`, and `GCM_INTERACTIVE` pass unchanged. A configured credential helper can show its own window (001 FR-051). Git has no general switch that stops a helper's window. Git Credential Manager documents `GCM_INTERACTIVE` and `credential.interactive`, but that covers one helper only.
- A fetch can run repository programs that need trust (003 FR-009: `core.fsmonitor`, `credential.helper`, transport programs, the reference-transaction hook). The trust prompt cannot show in the background.
- A fetch writes references, so it needs the 001 FR-015 serialization against user mutations.
- Result: auto-fetch needs its own design for prompts, trust, serialization, and the status line. Spec Clarifications Q1 moves it to its own feature.
- Note 2026-12-14: feature 027 (`specs/027-auto-fetch`) takes auto-fetch. It solves trust, sign-in windows, and serialization (027 plan.md D8).

## R10 Contract gaps found in implementation (2026-12-10)

- `http.proxy` without `://`: the 001 §7 parse starts an authority only after `://`. Git `Documentation/config/http.adoc` gives the form `[protocol://][user[:password]@]proxyhost[:port][/path]`, so `user:pw@host:3128` holds user information. The service applies the 001 §7 parse to the value with a prefix `x://`. This follows the Git grammar and changes no other key.
- Public operation wiring: each name in `OPERATION_NAMES` needs a bridge function (`src/frontend/bridge.ts`), a shell command (`src-tauri/src/ipc.rs`, `lib.rs`, `build.rs`, `capabilities/main.json`), and the exhaustive test maps (`tests/contracts/bridge.test.ts`, `envelope.test.ts`). tasks.md has no task for these pass-throughs of `readCommandLog`, `clearCommandLog`, `openTerminal`, `openRepositoryFolder`, `reviewPullRequest`, and `checkUpdate`. Feature 013 moved such pass-throughs into its contract work package.
- `checkUpdate` is a shell-to-service operation. The contract has no category for an operation that only the shell sends to the service. `SHELL_ONLY` is the opposite direction.
- Data-model §1 `repository` is a string. A Git probe, a discovery, and a clone name no registered repository, so the record holds null there.
- `readCommandLog { after }` returns only records with a higher sequence. A record that was `running` at the last read never comes back with its end. plan.md D4 now gives the panel rule: `after` is the lowest running sequence minus 1.
- The runner rejects a call before the start (`checkCall`) and after a possible start (a malformed exit reply, a broken channel, a `refused` reply after output). The rejection itself carries no start fact. The log re-runs `checkCall` on a rejected call: a refusal there proves that no frame reached the shell (`notStarted`). Every other rejection gives `unknown`.
- `wslProbe` starts a Linux Git without a `GitCall`. The log records it with no arguments and the `probe` policy.

## R11 Post-release records (2026-12-20)

- 2026-12-20, budgets and WSL not verified in 0.1.8: User Story 1 shipped in 0.1.8, but the T016 timing test does not exist, and T055 (1,000-record panel, first paint, status refresh) and T058 did not run. FR-009, SC-003, and the US1 rows of plan.md "Budgets" are not verified in 0.1.8. No waiver exists for them; the 0.1.8 release record lists perf waivers only for 001, 008, 010, and 012 to 015. `tests/wsl/tools-wsl.test.ts` does not exist, so the command log part of SC-010 is not verified either. T016, T055, T058, and T059 have Target 0.1.9 (user decision 2026-12-20). Update 2026-12-25: T059 is done.
- 2026-12-20, update check code in 0.1.8: the service `checkUpdate`, the shell `checkForUpdate`, and the `updateCheck` setting (default off) ship in 0.1.8 with no screen. No renderer calls them. The shell answers `skipped` for a local build or the setting off before any service call (`src-tauri/src/update_check.rs:69-92`, `src-tauri/src/service.rs:1105-1123`). So 0.1.8 sends no update request.
- 2026-12-20, post-release review (orchestrator default 2026-12-20). Report in local scratch review-0118/018-027.md.
  - Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 018 parts: the command log (23f2f59c, 336ae202, 37b5cff8, fd5daf66, f79df8dc, 9a946f86), the update check with no screen (1f4479a6, 4860887f), and the `http.proxy` credentials rule. Static review, no runs.
  - Verdict: ship (already shipped). Counts for 018: must-fix 0, should-fix 0, nit 1 (nit 4, CommandLogPanel time format: T064), suspicions 0. Nits 1 to 3 and both suspicions of the report belong to 027.
  - Verify-fixed, early review 2026-12-10 (018): all 9 items fixed (2 must-fix, 4 should-fix, 3 nits).
  - Not checked: the `update-check.ts` body beyond the early review, the test bodies, and the `DockedPanel` focus return. T062 stays open (Target: 0.1.9).
  - Cross-reference: the 026 post-release review (local scratch review-0118/026-late.md) found that `cutArguments` in `src/git-service/command-log.ts` keeps working-tree search text after each `-e`, against 026 spec FR-028. The fix lands in this 018 file; the task lives in 026.
- 2026-12-20, follow-up review (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-B.md.
  - Scope: `src/git-service/update-check.ts`, `src/contracts/update-check.ts`, and `src/frontend/components/docked-panel.tsx` in full. Static review, no runs.
  - Verdict: ship (already shipped). Counts for 018: must-fix 0, should-fix 0, nit 1 (nit 5, T065), suspicions 0. Nit 4 of the report (the Cancel focus return of `DockedPanel`) belongs to 004 (004 T186).
  - Correction (2026-12-20, orchestrator default 2026-12-20): for nit 5, the releases request reads every page of the list (GitHub `Link` header `rel="next"`, with a page bound), or the check ends with a typed unknown result when the list is incomplete. The check never gives `upToDate` without proof that it saw every release (CLAUDE.md "No heuristics"). A plain `?per_page=100` keeps the same defect at 100 releases. Add the full-page case to the test (tasks.md T065).
  - Checked with no defect: the update check uses manual redirects, no proxy, system roots, a 1 MiB stream cut, a fatal UTF-8 decode, and BigInt order, and it removes the cancel and deadline listeners. `DockedPanel` captures the opener once, and unmount restores focus only when focus was inside the panel or on the body.
  - Still not read: the test bodies. T062 stays open (Target: 0.1.9).
  - 026 T047 fix text (user decision 2026-12-20): the command log shows the search text as "(search text)", so a line reads `git grep … -e (search text)`.
- 2026-12-25, formal review of the 018 code on 9019e8c3 (T062), the test bodies included. Verdict: pass, nothing blocks the release. 05da502b adds the tests that the review missed (T021).
- 2026-12-26, T057, app copy `381ff44a26b4…` of 7f713d73, Windows Sandbox: 5 pass, 3 skip. The skips are Windows Terminal, PowerShell 7, and Open in Explorer. The last two are green on the host.
