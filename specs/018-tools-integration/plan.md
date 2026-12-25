# Implementation Plan: Tools and Integration

**Branch**: `018-tools-integration` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/018-tools-integration/spec.md`

## Summary

Add six Git Extensions tools: a bounded, redacted, in-memory Git command log; Open terminal and Open in Explorer for the repository top level; font settings; the `http.proxy` Git settings key; Create pull request for GitHub; and an opt-in, notify-only update check. Auto-fetch moves to its own feature (spec Clarifications Q1, research R9). The service records each `GitCall` in a ring buffer. The shell starts the terminal programs, opens Explorer and the browser, and stores the new settings. The service sends the one update request through the 006 network rules.

## Technical Context

**Language/Version**: TypeScript on Bun (exact pin of 001 plan.md), Rust stable for the Tauri 2 shell (`rust-toolchain.toml`), React in WebView2.

**Primary Dependencies**: Existing only. No new package and no new crate. The update request uses the service `fetch` of Bun, as 006 does. Windows calls use the existing `windows` crate features of the shell (`ShellExecuteExW`, `SearchPathW`, `GetSystemDirectoryW`, `CreateProcessW`).

**Storage**: Command records in service memory only. Settings in the shell settings file (`src-tauri/src/settings.rs`).

**Testing**: `bun test` (service and contracts), `cargo test --locked` (shell), DOM tests, packaged tests in `tests/windows` through an app-folder copy, WSL tests in `tests/wsl` on `Ubuntu-26.04`.

**Target Platform**: Windows 11 x64 first. Shared code stays portable (FR-038).

**Project Type**: Desktop application: frontend, Bun Git service, shared contracts, thin Tauri shell.

**Performance Goals**: See "Budgets".

**Constraints**: No heuristics. No new network use except the opt-in update request. No credentials in records, texts, or files. No arbitrary command from the renderer.

**Scale/Scope**: 6 user stories, 38 functional requirements, 10 success criteria.

## Constitution Check

| Principle | Status | Evidence or plan |
|---|---|---|
| I. Preserve User Data | Pass | No action writes repository data except Save of `http.proxy`, which uses the 004 save frame (FR-064). Clear empties only app memory. |
| II. TypeScript/Bun and Minimal Native Code | Pass | Record, parse, URL build, and update compare are TypeScript. Native code only for program search, process start, Explorer, browser, and settings, which already live in the shell. |
| III. Validated Operation Boundaries | Pass | New operations take a registered repository ID or a fixed setting value. The renderer never passes a program, a folder, or a URL to open (D4, D6, D8). |
| IV. Real Git State Verification | Pass | Create pull request and `http.proxy` tests use real disposable repositories and compare configuration bytes (SC-006, SC-007). |
| V. Untrusted Repositories and Credential Protection | Pass | Records pass the 001 §7 redaction (FR-003). `http.proxy` values pass the contract Δ6 redaction (FR-023). The page URL never carries user information (FR-028). No new repository program runs. Amended 2026-12-25: a repository-level `http.proxy` needs a trust approval for sync, workbench, merge tool, diff tool, and revision actions (001 research R16). |
| VI. Platform-Specific Evidence | Not verified (v0.1.8): T055 open parts, T059 (US1); the other stories are 0.1.9. Update 2026-12-25: T059 is done. | Packaged runs for terminal start, Explorer, fonts, and the no-network count (SC-004, SC-005, SC-008). The font name field is a new editable target, so it keeps the full IME evidence rule: packaged IME composition in the field must not apply the name or start another action (T054). |
| VII. Accessible and Measured Interface | Not verified (v0.1.8): T016, T055, T057, T058 | Keyboard, names, contrast, forced colors, both densities (SC-009). Budgets below. |
| VIII. Locked Dependencies | Pass | No dependency change. |
| IX. One Upstream Planning Process | Pass | Spec Kit artifacts only. Earlier spec notes go through task T003. |
| Delivery gate: update authenticity | Not affected | The check installs nothing (research R6). |

## Project Structure

### Documentation (this feature)

```text
specs/018-tools-integration/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/operations.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/contracts/            command-log.ts, pull-request.ts, update-check.ts, operation schemas
src/git-service/          command-log.ts (ring buffer), git-runner.ts (record hook), pull-request.ts, update-check.ts, git-settings.ts (http.proxy)
src/frontend/             tools/CommandLogPanel.tsx, settings/AppearancePage.tsx, settings/ToolsPage.tsx, app menus, status line notice, about/AboutDialog.tsx
src-tauri/src/            terminal.rs, folder_open.rs, settings.rs (new entries), ipc.rs, process_requests.rs, links.rs (pull request URL check), release_link.rs (tag target)
tests/git/                command-log, pull-request, git-settings proxy tests
tests/contracts/          schema and vector tests
tests/windows/            tools-packaged.test.ts, no-network.test.ts (changed)
tests/wsl/                tools-wsl.test.ts
```

## Design

### D1 Contracts

contracts/operations.md lists each new operation and process request with its fields and refusal codes. All codes are closed enums. The schemas join `src/contracts/schemas/` and the generated renderer and service envelopes.

### D2 Command record (FR-001 to FR-009)

- `createCommandLog()` in `src/git-service/command-log.ts` holds a ring of 1,000 records and a sequence number. `git-runner.ts` calls `begin(call)` before the spawn request and `end(handle, exit | notStarted)` after the exit reply. `begin` copies the context repository path, the policy, the WSL distro, and the arguments.
- Order per argument: redact by `redactUrlUserInfo` first, then cut to 1,024 characters, then add to the 4,096-character record total. Redaction before the cut keeps a split URL from showing its user information. Amended 2026-12-25: before these steps, "(search text)" replaces search text, and repository proxy values are hidden (FR-003).
- The end comes from `exitKind()` and the cancel signal: `exited`, `canceled` (the call's `signal` aborted before the exit), `deadline`, `stopped`, or `jobClosed`. `diagnosticLimit` maps to `stopped`. A rejected call gives `canceled` when its signal aborted, `notStarted` when `checkCall` refuses it (no frame reached the shell), and `unknown` otherwise. The runner can reject after a start (a malformed exit reply, a broken channel), so only the `checkCall` refusal proves that no Git ran (Default 2026-12-10. Approved by the user 2026-12-11.)
- The hook wraps `run` and the WSL Git probe `wslProbe`. A probe record has no arguments, the `probe` policy, and the distro of the probe. A context with only `gitInstallationId` (`globalConfig`, `clone`, discovery) gets the distro of that WSL Git.
- Duration: `performance.now()` difference, whole milliseconds.
- `readCommandLog({ after })` returns the records with a sequence above `after`, newest first, and `firstSequence`, so the panel knows about dropped records. `clearCommandLog` empties the ring and keeps the sequence counter.
- Note 2026-12-11: the encoded result has a bound of 8 MiB, `COMMAND_LOG_RESULT_BYTES` (contract Δ1). `read()` keeps the newest records that fit, without gaps, and sets `cut: true` when an older record above `after` does not fit. A newest record above the bound gives `records: []` and `cut: true`. The fixed fields count with `"cut":true`; an uncut result must fit with `"cut":false`. The state stays `succeeded`.

### D3 Command display rule (FR-007)

- One line: `git` or `git (WSL <distro>)`, then each argument separated by one space. A `script` call shows `script <name>` in place of `git`.
- An argument that is empty, or holds a space, a tab, `"`, or `'`, shows in double quotes, with each `"` and `\` before a `"` doubled by the Windows `CommandLineToArgvW` rule. The display is for reading and copying. It is not a promise that the line runs unchanged in every shell, and the panel note says so.
- A control character (U+0000 to U+001F, U+007F, U+0080 to U+009F) shows as `\u{XX}`.

### D4 Command log panel (FR-004 to FR-006)

- The View menu gets "Git command log". The panel uses `components/docked-panel.tsx` below the main view, with its own scrollbar and a splitter.
- The panel reads at open and then every 1 second while open. `after` is the lowest sequence of its `running` rows minus 1, or the last sequence when no row runs. The panel replaces rows by sequence. No read runs while the panel is closed (Default 2026-12-10. User decision 2026-12-11: approved as stated.)
- One Tab stop for the list, roving focus, Enter or Ctrl+C copies the focused row. Buttons: Copy, Copy all, Save as…, Clear, Close.
- Save as… calls the shell command `saveTextFile` with the text and a suggested name `git-command-log.txt`. The shell opens the native save dialog (`dialogs.rs`) and writes UTF-8 bytes to the chosen path only. Cancel writes nothing.
- Note 2026-12-11 (approved 2026-12-12): before Save as… sends, the panel counts the exact UTF-8 bytes of the text. Above 8 MiB it sends nothing and shows the text T1 ("Texts"). The shell request bound is `SAVE_TEXT_REQUEST_BYTES` (contract Δ3).
- Note 2026-12-11 (approved 2026-12-12): a result with `cut: true` shows the text T2 below the oldest row. `{n}` is the count of sequences from `max(after + 1, firstSequence)` to the lowest returned sequence minus 1. With no returned record, the upper end is `lastSequence`. The result carries no count of its own. The T2 line is not a Tab stop. It describes the list (`aria-describedby`). It also ends the text of Copy all and Save as….
- Note 2026-12-12 (T022, user decision 2026-12-14: approved as stated): the cut line stays after later reads without a cut, until Clear or Close. `{n}` is then the count of sequences from `firstSequence` to `lastSequence` that have no row. It equals the count above when the cut read overlaps no shown row. A shown row that the cut read did not return counts as included.
- Note 2026-12-15 (default set by the main session 2026-12-15): when Clear succeeds with the focus on Clear or on a row, the focus moves to the list. The list has `tabindex="-1"`, so Tab does not stop on it. Clear stays disabled while nothing is left. 004 plan.md "Docked panel" and 001 plan.md "Keyboard and focus" name no target for this case. Close is not the target: its focus tooltip takes the first Escape, so Escape would not close the panel.

### D5 Open terminal and Open in Explorer (FR-010 to FR-016)

- Renderer → service `openTerminal { repositoryId }` or `openRepositoryFolder { repositoryId }`. The service checks the registration and sends the process request `openTerminal` or `openFolder` with the top-level folder, the kind (`windows` or `wsl`), the distro and Linux path for WSL, and the selected Git installation root for Windows. Changed (2026-12-24): the request holds no Git root. The shell derives it from the selected Git file (contract Δ2).
- `src-tauri/src/terminal.rs` resolves the program by research R2, checks that the folder is a directory by a stat fact, and starts it with `CREATE_NEW_CONSOLE` and the working folder. It returns `started`, `programMissing { program, searched }`, `folderMissing`, or `startFailed { code }`. A test-injected `Start` records each call, as `TerminalStart` does in `process_requests.rs:166`. Added (2026-12-24): `folderRefused { program }`. `folder_open.rs` also returns `folderRefused` (contract Δ2).
- `src-tauri/src/folder_open.rs` calls `ShellExecuteExW` with the verb `explore` on the STA thread pattern of `links.rs`. A false result of `ShellExecuteExW` gives `startFailed` with its `GetLastError` code.
- The terminal gets the shell's own start environment (research R2).

### D6 Create pull request (FR-024 to FR-029)

- Renderer → shell command `openPullRequest { repositoryId, branch }`. The shell asks the service `resolvePullRequest`, gets `{ url, pushUrlCount }` or a refusal, checks that `url` starts with `https://github.com/` and holds only RFC 3986 unreserved, `%`, `/`, `.`, `?`, `=`, and the literal `...`, and then opens it through `links.rs`. The renderer never supplies a URL.
- Service steps, each a `read` policy Git process: (1) the 003 push record `for-each-ref`, `config list --show-scope --show-origin -z`, and `remote`, then the 003 push destination rule; (2) `for-each-ref` of the remote-tracking reference for existence; (3) `symbolic-ref --quiet refs/remotes/<remote>/HEAD` (exit 1 gives `NO_REMOTE_HEAD`), and `for-each-ref refs/remotes/<remote>/HEAD`, which lists nothing when the target does not exist (`NO_REMOTE_HEAD`); (4) `remote get-url --push --all <remote>`. The parse of research R5 then builds the URL.
- The References sidebar local-branch menu and the Repository menu both call it. The menu item shows its unavailable reason from a `reviewPullRequest` read when the menu opens, so the user sees the reason before a selection.

### D7 Fonts (FR-017 to FR-020)

- Shell settings entry `fonts { uiSize: null | 10..20, codeSize: null | 10..20, codeFont: null | string }`. The shell validates the same rules as the renderer and stores nothing invalid.
- The renderer sets `--font-ui`, `--font-code`, and `--font-mono` on the root element after load and after each change. A null size keeps the density rule in `index.css`. A font name becomes `"<name>", <default list>`.

### D8 Update check (FR-030 to FR-035)

- Shell settings entry `updateCheck: bool`, default false.
- After the main window shows, the renderer calls the shell command `checkForUpdate`. The shell returns `skipped { reason: "off" | "local" }` without a service call, or forwards `{ owner, repository, version, preview }` from its build facts (`release_link.rs`, 007 FR-002) to the service operation `checkForUpdate`. The shell keeps the result for About.
- `src/git-service/update-check.ts` takes an injected `fetch` like `dictionaries.ts`. It sends one GET to `https://api.github.com/repos/<owner>/<repository>/releases?per_page=100`, with `redirect: "manual"`, a 10-second abort, and a streamed body read that stops above 4 MiB. It parses JSON with a schema, applies the compare of FR-033, and returns `upToDate`, `available { version }`, or `failed { code }`. Amended (2026-12-22, T065): the page size of 100 and the 4 MiB bound. A list with a next page and no newer version on the read page gives `TOO_LARGE`, never `upToDate`.
- Release page: the 007 `openReleaseLink` gets a target `tag` with a version that the shell checks against `^\d+\.\d+\.\d+$`. Changed (2026-12-24): the check also refuses a leading zero (contract version pattern).
- Note 2026-12-11: the service operation is `checkForUpdate` (the saveFiles pattern), not `checkUpdate`. The shell guard and the payload replacement keep the renderer from calling it without the guard.
- Note 2026-12-11: The 018 update check (`update-check.ts`) is the second network site. It is opt-in and off by default (user decision 2026-12-10).

### D9 `http.proxy` (FR-021 to FR-023)

- `src/git-service/git-settings.ts` adds the key to the Advanced page list. Read-only rule: a value that holds an `@` is read-only (contract Δ6) in its scope with the reason `credentials-in-value`. Save refuses such a new value with `WORKBENCH_UNAVAILABLE { reason: "credentials-in-value" }`, as for the 004 reasons `multi-value` and `included`, before Git runs. Changed (2026-12-24): `%40` and `%2540` count too. A `%2540` in an IPv6 zone does not count (FR-023, contract Δ6). Amended 2026-12-25: a proxy in the repository settings opens the trust question at the next Fetch (001 research R16).

### D10 Earlier spec notes

Task T003 adds dated notes: 003 FR-041 (the update request joins the network list), 004 FR-060 (`http.proxy`), 007 FR-005 (notify-only update check), and 001 contracts/operations.md §7 (the command log is a separate in-memory store with its own rule). No earlier requirement text is removed.

### D11 Tests and oracles

- Command log: the runner test double records each call. Oracle: the call list. Control mutation: skip `end()` for `notStarted`; the refused-call test turns red. Control mutation: record `notStarted` for every rejection; the `unknown` test turns red.
- Redaction: planted `https://u:secretpw@host/r` in clone and `ls-remote`. Oracle: the byte search for `secretpw` in the records, the panel text, the clipboard, and the saved file. Control mutation: cut before redact; the long-URL test turns red.
- Terminal: Rust unit tests with the injected `Start`. Packaged oracle: the CIM `Win32_Process` record of the started process (image path, command line, parent). Each process ends by PID. Control mutation: drop `-d .`; the wt argument test turns red.
- Pull request: the R5 vectors against real disposable repositories with real remotes configured (no network). Oracle: the exact URL string. Control mutation: accept `gitlab.com`; its vector turns red.
- Fonts: packaged CDP `getComputedStyle` of the message box, a diff line, and an ID cell. Control mutation: skip the message box; its case turns red.
- Update check: an injected `fetch` with fixture responses. Oracle: the result enum. Packaged no-network test: zero requests with the setting off and in a local build. Control mutation: follow redirects; the redirect case turns red.
- `http.proxy`: configuration file bytes before and after. Control mutation: drop the user-information check on save; the refusal case turns red.
- Every refusal test asserts the code, never a text.
- Command log result bound (note 2026-12-11): records with ASCII repository paths of exact lengths. Oracle: `encodedBytes` of the result against `COMMAND_LOG_RESULT_BYTES`, and the sequences. Cases: exactly the bound is not cut; 1 byte more cuts and drops the oldest record; a window that fits only with `"cut":true` stays whole at exactly the bound; a newest record of 9 MiB gives `records: []`; the records stay newest first without gaps. Session case: 1,000 records of 4 × 1,024 U+0001 answer `succeeded` with `cut: true`, and `encodeFrame` accepts the response frame. Control mutations: return the whole result; measure the fixed fields with `"cut":false`; keep the oldest records.
- Save size (note 2026-12-11): T055 saves a text of 2 to 8 MiB in the packaged app. Oracle: the saved file bytes against the sent text, and the time from Save to the done text.

## Budgets

Set before testing (constitution VII). Packaged runs on the reference host.

User decision 2026-12-11: approved as stated: every row of this table.

| Measure | Budget |
|---|---|
| One record append, service, 95th percentile | ≤ 0.1 ms |
| Panel open with 1,000 records, first paint | ≤ 100 ms |
| Panel poll read with 50 new records, service | ≤ 5 ms |
| Service heap growth for 1,000 typical records | ≤ 2 MiB |
| Status refresh with the panel open | 001 SC-005 targets unchanged |
| Open terminal or Open in Explorer to process start | ≤ 1 s |
| Font change applied to all views | ≤ 100 ms, no long task above 50 ms |
| Update check | ends within 10 s; no long task above 50 ms in the renderer |

## Product questions

Each has a recommended answer. The orchestrator used it as the default. Accepted by the user, 2026-12-10: every recommended answer, and the mockup boards B1 to B6 (T005). P5 is menu only.

- **P1** Auto-fetch: own feature 019, or in 018 with a narrower rule? Recommended: own feature (research R9).
- **P2** GitLab and Bitbucket Cloud have no documented page URL. Use their observed URL forms anyway? Recommended: No. It would break the no-heuristics rule.
- **P3** A per-remote host setting for GitHub Enterprise Server? Recommended: Later, with the provider integration of the project brief.
- **P4** A "Check now" button in About? Recommended: No. The user decision names a check at start only.
- **P5** A toolbar icon for Open terminal, as Git Extensions has? Recommended: Decide on mockup board B2. Default: menu only.

## Mockup boards

The mockup task (T004) gates every UI task. Sample data only, marked as sample.

- **B1** Git command log panel: populated (reads, a failed process, a canceled process, a WSL row, a redacted URL, a cut argument), empty, and keyboard focus.
- **B2** Repository menu with Open terminal, Open in Explorer, and Create pull request; the References sidebar branch menu; unavailable reasons; the optional toolbar icon (P5).
- **B3** Settings > Appearance: the three controls, the preview, a refused name.
- **B4** Settings > Tools: Terminal choice; Settings > Updates: on, off, and local build.

Mockup decisions, accepted by the user, 2026-12-10:

- The app settings page is "Tools". It is a different name from the Git settings page "Editor and tools" of feature 004, so the names do not clash.
- The `http.proxy` read-only reason uses the long form of "Texts": "This value holds credentials. Change it in a terminal." spec FR-023 uses the same text.
- **B5** Status line: update notice, Opened URL notice, terminal refusal; About with the update check row.
- **B6** Git settings > Advanced with `http.proxy`: Not set, set, redacted read-only, and save refusal.

## Texts

ASD-STE100. `{x}` marks a value. Every visible text of this feature comes from this list.

### Command log

- Menu item: "Git command log"
- Panel title: "Git command log"
- Columns: "Time", "Repository", "Command", "Exit code", "End", "Duration"
- Ends: "Running", "Exited", "Canceled", "Deadline", "Stopped", "Job closed", "Not started", "Unknown" (approved 2026-12-11: a typed unknown state, never a success)
- Duration: "{n} ms"
- Buttons: "Copy", "Copy all", "Save as…", "Clear", "Close"
- Empty: "No Git commands ran in this session."
- Note: "Arbareto removes user names and passwords from URLs. It cannot find every secret. Check the text before you share it. The quoting follows Windows rules."
- Cuts: "… {n} more characters", "… {n} more arguments"
- Save done: "Saved the Git command log to {path}."
- Save failed: "Arbareto could not save the file. Windows error {code}."
- T1 Save too large (approved 2026-12-12): "Arbareto could not save the file. The text is larger than 8 MiB."
- T2 Records cut (approved 2026-12-12): "… {n} older records are not included." Count of 1: "… 1 older record is not included."

### Terminal and Explorer

- Menu items: "Open terminal", "Open in Explorer"
- Settings heading: "Terminal"
- Choices: "Windows Terminal", "PowerShell 7", "Windows PowerShell", "Git Bash"
- Note: "A WSL repository opens the shell of its distro."
- Refusal `PROGRAM_MISSING`: "Arbareto did not find {program}. It searched {searched}."
- Action: "Terminal settings"
- Refusal `FOLDER_MISSING`: "The folder {path} does not exist."
- Refusal `START_FAILED`: "{program} did not start. Windows error {code}."
- Refusal `FOLDER_REFUSED`, terminal: "{program} did not start. The path {path} has a character that can change its command." For `wt.exe` it adds "Select another terminal in Settings > Tools." Waits for the user's approval (2026-12-24).
- Refusal `FOLDER_REFUSED`, Explorer: "Explorer did not open {path}. Windows shows a special view for this folder, not its files." Waits for the user's approval (2026-12-24).
- `PROGRAM_MISSING` without a searched path: {searched} is "the folders of PATH". Waits for the user's approval (2026-12-24).
- Each other failure: "{item} did not complete: {code}." {item} is the menu item or "Release page" (pattern of 001 plan.md). Waits for the user's approval (2026-12-24).

### Fonts

- Page: "Appearance"
- Labels: "Interface text size", "Code text size", "Code font"
- Choices: "Density default", "{n} px", "Default"
- Field label: "Font name"
- Buttons: "Apply", "Reset"
- Preview, interface: "Interface text: Commit, Push, History"
- Preview, code: "Code text: git commit --file=- 0O1lI {}[]"
- Note: "If this font is not installed, the next font of the list shows. Arbareto does not check installed fonts."
- Refusal `FONT_NAME_CHARACTER`: "The font name cannot contain {character}."
- Refusal `FONT_NAME_LENGTH`: "Enter 1 to 64 characters."
- Refusal `FONT_NAME_SPACE`: "Remove the space at the start or the end."

### Proxy key

- Label: "HTTP proxy (http.proxy)"
- Note: "Git uses this proxy for HTTP and HTTPS remotes. It overrides the http_proxy, https_proxy, and all_proxy environment variables. Arbareto's own downloads and the update check do not use it."
- Read-only reason `credentials-in-value`: "This value holds credentials. Change it in a terminal."
- Save refusal `WORKBENCH_UNAVAILABLE` with reason `credentials-in-value`: "Do not put a user name or a password in the proxy URL. Git asks your credential helper for them."

### Create pull request

- Menu item: "Create pull request"
- Status: "Opened {url} in the browser."
- Note, several URLs: "{remote} has {n} push URLs. Arbareto used the first."
- `DETACHED`: "HEAD is not on a branch."
- `NO_PUSH_TARGET`: "This branch has no push target. Push it first."
- `NOT_PUSHED`: "This branch is not on {remote}. Push it first."
- `NOT_PUSHED` without a remote name: "This branch has no named push remote. Set a push remote first." Waits for the user's approval (2026-12-24).
- `NOT_A_BRANCH`: "The push target {ref} is not a branch."
- `NOT_A_BRANCH` without a reference: "The push target is not a branch." Waits for the user's approval (2026-12-24).
- Without a remote name, {remote} is "the push remote". `NO_REMOTE_HEAD` shows no command without a remote name, or when the name is not plain. `UNKNOWN_HOST` without a remote name or a host shows only its first sentence. Waits for the user's approval (2026-12-24).
- `NO_REMOTE_HEAD`: "Arbareto does not know the default branch of {remote}. Run this command: git remote set-head {remote} --auto"
- `SAME_BRANCH`: "This branch is the default branch of {remote}."
- `UNKNOWN_HOST`: "Arbareto opens pull requests only on github.com. {remote} is on {host}."
- `UNKNOWN_URL_FORM`: "Arbareto cannot find a GitHub repository in the URL of {remote}."
- `START_FAILED` with a Windows error: "The browser did not start. Windows error {n}." (waits for the approval of the user, 2026-12-22)

### Update check

- Settings page: "Updates"
- Setting: "Check for updates at start"
- Note: "Arbareto then sends one request to api.github.com at each start. GitHub sees the IP address of this computer. Arbareto sends no account and no data about your repositories. Arbareto does not download or install updates. A change takes effect at the next start." The last sentence (T049, 2026-12-24) waits for the approval of the user.
- Unavailable: "This build has no release channel."
- Notice: "Arbareto {version} is available."
- Notice actions: "Release page", "Dismiss"
- About row label: "Update check"
- About values: "Not checked", "Up to date", "Version {version} is available", "Check failed ({code})"
- About value while the check runs, 2026-12-22: "Checking…". This text waits for the user approval.
- User decision 2026-12-11: a check without a service result shows "Check failed (NO_RESULT)", never "Not checked".
- Codes: `NETWORK`, `TIMEOUT`, `REDIRECT`, `HTTP_STATUS {n}`, `TOO_LARGE`, `BAD_RESPONSE`

## Complexity Tracking

No violation. Auto-fetch moved out to keep this feature within one review.
