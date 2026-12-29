# Research: Auto-fetch

Each entry gives the decision, the authoritative source, and the probes that still must confirm it on the reference host. "documented" marks a fact from Git, OpenSSH, GCM, or Microsoft documentation. "source" marks a fact from upstream code. "probe" marks a fact that a task must observe. "gap" marks a case without an authoritative signal: the feature refuses or skips it.

## R1 Starting point (018 research R9, 001, 003)

- 003 FR-041 forbids a fetch on a timer, at open, at focus return, or in the background. The user decision of 2026-12-10 makes an opt-in exception. FR-001 amends FR-041.
- 018 research R9 (branch `018-tools-integration`, commit f3163d0f) names three open parts: trust, sign-in windows, and serialization. 018 recommended the number 019 for this feature. The orchestrator gave it the number 027.
- Every environment policy sets `GIT_TERMINAL_PROMPT=0` (`src-tauri/src/git_env.rs`, test `every_policy_sets_git_terminal_prompt_to_zero`). No policy sets or removes authentication variables (test `no_policy_sets_or_removes_authentication_variables`). The application has no askpass program of its own. It passes `GIT_ASKPASS`, `SSH_ASKPASS`, and `GCM_INTERACTIVE` from its own environment unchanged.
- User Fetch is two calls (003 contract Δ3): `reviewSync` (one read slot: trust listing, HEAD capture, `remote`), then `sync` with the review token (mutation exclusion, recovery marker kind `sync`, re-read of the bound values, `pageant` under plink, then `fetch --porcelain --progress --no-recurse-submodules -- <remote>` with the `remote` policy).

## R2 Trust

- Decision: the background fetch runs the 003 `reviewSync` for action `fetch` and one remote. 003 contract Δ3 `reviewSync`: missing or changed trust refuses with `TRUST_REQUIRED` or `TRUST_CHANGED` before any token goes out. So a returned token means that no trust prompt is due. `TRUST_REQUIRED` and `TRUST_CHANGED` skip with reason `trust`. Every other code skips with reason `review`. In `sync` step 2, `TRUST_CHANGED` can still come from the re-read; the run then ends with that code and shows the `trust` line.
- Deviation from the brief: the brief names a stored approval. The review also accepts a session approval that the user gave after a failed store. The background fetch follows the review, because the user gave that approval for this repository. Product question P9 in plan.md covers the scope.
- Source: `src/git-service/trust.ts` keeps stored records and session approvals ("A session approval after a failed store. It takes precedence over a stored record."). `TRUST_ACTIONS` holds `fetch` (`src/contracts/channel.ts`). So the review already decides from the same approvals as a user Fetch. The background path adds no trust rule. It only never opens the prompt.
- The review covers the 003 FR-009 programs: `core.fsmonitor`, the reference-transaction hook, `core.sshCommand`, `core.gitProxy`, `core.askPass`, `credential.helper`, `remote.<name>.uploadpack`, remote helpers, and `insteadOf` entries.
- Gap: trust approval says that the user accepts these programs. It does not say that a program never opens a window. R3 to R5 cover the authentication programs. Other approved programs (for example a command-valued `core.fsmonitor` or a hook) can still open a window. No switch exists for them. The approval stays the user's decision, as for Fetch.

## R3 Sign-in: Git's own prompt and credential helpers

- `credential.interactive=never`: documented in Git `Documentation/config/credential.adoc` ("To avoid the possibility of user interactivity from Git, set `credential.interactive=false`. Some credential helpers respect this option as well."). Source: `credential.c` `credential_getpass` returns -1 when the value is false or equals `never`, before any askpass or terminal prompt. Git 2.47.0 release notes describe the change for background maintenance (topic `ds/background-maintenance-with-credential`). The project minimum Git 2.55.0 has it. The value covers only Git's own username and password prompt. It is not a switch for every helper.
- Decision: pass it on the command line as `-c credential.interactive=never`. Git exports `-c` values to child processes in `GIT_CONFIG_PARAMETERS`, so a helper that reads Git configuration sees it. Probe P2 checks this for GCM.
- `GCM_INTERACTIVE`: documented in GCM `docs/environment.md`. The values `never` and `false` mean "Never prompt – fail if interaction is required" in old and new GCM versions. GCM documents: "Environment variables take precedence over configuration options". Decision: set `GCM_INTERACTIVE=never`.
- Helper allow list (FR-012): `manager` (Git Credential Manager in Git for Windows; honors `GCM_INTERACTIVE`), `store`, and `cache`. git-credential-store(1) and git-credential-cache(1) document helpers that only store and return credentials. `wincred` is left out, because Git documents no behavior for it. Probe P2 confirms that `manager` runs the GCM of the selected Git. Every other value, an absolute helper path, a value with arguments, and a shell snippet (`!...`) skip the repository.
- Read rule: `git config list -z --show-scope --show-origin --includes` (one read), then take every key `credential.helper` and `credential.<url>.helper`. The rule does not apply Git's URL matching. It checks every value of every URL section. This is a superset of the helpers that Git can run, so it can skip more but never fewer remotes. An empty value (the list reset of gitcredentials(7)) is ignored.
- Gap: a helper outside the list has no documented non-interactive switch. The repository is skipped with reason `helper`. Git Credential Manager under an absolute path (for example the WSL `/mnt/c/...` form) is outside the list. Product question P5 asks whether to accept it by its exact installed path.
- Probe P2 result (T007, `tests/windows/autofetch-gcm.test.ts`): the 0.1.8 release gate G1 (freeze 6660f454, app copy 229d62ca, 2026-12-16/17) gave 2 pass, 0 fail, 0 skip. The gate results hold only these counts.
- Probe P2 record (2026-12-25, T007, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251): 2 pass. GCM 2.9.1. One GCM process ran, and it was in the app Job. New windows: none. Prompt marker: none. The fetch ended with exit code 128.
- Not used: an empty `GIT_ASKPASS`. `prompt.c` `git_prompt` skips every askpass program when `GIT_ASKPASS` is set and empty, but this is not documented. `credential.interactive=never` stops the same prompt before `git_prompt`, and it is documented.
- Probe P1 result (T006, 2026-12-15): trunk full run on merge 4220ea08, `tests/git/autofetch-probes.test.ts` 1 pass, 0 fail. Git 2.56.0.windows.2, local HTTP server with Basic auth, marker askpass in `GIT_ASKPASS`. `OBSERVATION T006 user argv: exit 128, askpass called true, requests 2`. `OBSERVATION T006 background argv: exit 128, askpass called false, requests 1`. The background argv with `-c credential.interactive=never` gives no askpass call and a non-zero exit, as P1 expects.

## R4 Remote URL classes

- Source of the URL: `git ls-remote --get-url -- <remote>` ("Expand the URL of the given remote repository taking into account any `url.<base>.insteadOf` config setting", git-ls-remote(1)). One URL per remote, the first `remote.<name>.url`, as fetch uses.
- Rules from Git `Documentation/urls.adoc`, `connect.c`, and `transport.c`. Not fetched for this research: probe P4 confirms every rule against Git's own trace before T027 uses it.
  - `<transport>::<address>`: Git runs `git-remote-<transport>`. Class `helper`. Skip.
  - `remote.<name>.vcs` set: Git runs `git-remote-<vcs>`. Class `helper`. Skip.
  - `http://`, `https://`: class `http`. Credential helpers apply (R3).
  - `ssh://`, `git+ssh://`, `ssh+git://`: class `ssh` (R5).
  - `git://`: class `git`. connect.c `git_use_proxy` runs `GIT_PROXY_COMMAND`, else `core.gitProxy`, when set. Skip when either is set, and for a WSL Git (FR-015).
  - `file://`: class `local`.
  - Any other `<scheme>://`: class `other`. Skip. url.c `is_url` accepts an alphanumeric first scheme character, so `1x://` is a scheme too.
  - No `://`: an scp-like `[user@]host:path` when a colon comes before the first slash, and the part before the colon is not one drive letter on Windows (`has_dos_drive_prefix`). Class `ssh`. Else class `local`.
- Vectors: task T009 builds one real remote per class and compare the class with a Git trace of the started transport (`GIT_TRACE=1`, `run_command` lines). The trace is the oracle in the test only. The product never reads a trace.
- Probe P4 result (T009, 2026-12-10, Git for Windows of the reference host, `tests/git/autofetch-url.test.ts`): 14 of 15 vectors matched in the first run. The `git://` row failed because of the test oracle, not the class. The test queue of 2026-12-11 ran the fixed oracle on committed tree 611970f4: all 15 vectors matched. `foo::bar` remote-helper; `http://` and `https://` http; `ssh://`, `git+ssh://`, `ssh+git://`, `localhost:r.git`, and `user@localhost:r.git` ssh; `git://` git; `file://`, `../bare.git`, a drive path with `/`, and a drive path with `\` local; `foo://` scheme; `C:/con/r.git` ssh, because `is_valid_win32_path` refuses the reserved name. connect.c `git_proxy_connect` starts `core.gitProxy` without a shell, so the oracle for `git://` is the `run_command` trace line, not a marker file. Not covered: `ftp://` (curl helper, class `scheme`) and the Linux Git of a WSL repository.

## R5 SSH

- 001 FR-051 forbids the application to set or override SSH settings. OpenSSH `BatchMode=yes` needs a command-line option, so the application would have to replace the user's SSH command. Decision: do not add `BatchMode`.
- `SSH_ASKPASS_REQUIRE=never`: documented in ssh(1): "If this variable is set to `never` then ssh will never attempt to use one [an askpass program]." The OpenSSH 8.4 release notes add the variable. Decision: set it. Probe P3 records the OpenSSH version of Git for Windows.
- Without a terminal and without askpass, OpenSSH cannot read a passphrase or a host-key answer. The service starts Git without a console (001 FR-051 already depends on this: "An SSH passphrase or unknown-host prompt that Git starts directly MUST fail"). Probe P3 confirms both prompts fail and open no window with the OpenSSH of Git for Windows 2.55 and later. The probe records `ssh -V`.
- Default program only (FR-014): git(1) documents that `GIT_SSH` or `GIT_SSH_COMMAND` replaces `ssh`, and that `GIT_SSH_COMMAND` takes precedence over `GIT_SSH`. git-config(1) documents `core.sshCommand` in the same form. The rule needs no precedence: any of the three skips. A user program has no documented non-interactive switch. Gap: skip with reason `ssh-program`.
- Gap with the default `ssh`: an `ssh_config` `ProxyCommand`, a security-key touch, or an agent confirmation runs outside Git. They can wait or open a window. No switch exists without a change of the user's SSH settings (001 FR-051). SC-002 leaves these cases out. Product question P8.
- PuTTY (plink): 003 FR-033 sets `-batch`. PuTTY manual §7.2.3.1: "If you use the -batch option, Plink will never give an interactive prompt while establishing the connection." But the 003 `pageant` step starts Pageant. PuTTY manual §9.3.1: `--encrypted` defers the decryption of keys (§9.5). Not fetched: §9.5 states when Pageant then asks for the passphrase. Probe P8 confirms the window. No switch stops it. Decision: no `pageant` request in the background (FR-011), and skip SSH remotes under plink (reason `putty`). Product question P4.
- Probe P3 result (T008, `tests/windows/autofetch-ssh.test.ts`): the 0.1.8 release gate G1 (freeze 6660f454, app copy 229d62ca, 2026-12-16/17) gave 2 pass, 0 fail, 0 skip. The gate results hold only these counts.
- Probe P3 record (2026-12-25, T008, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251): 2 pass. `ssh -V` gives OpenSSH_10.5p1, OpenSSL 3.5.9. The unknown host key and the passphrase key each made one connection. New windows: none. Prompt marker: none. Each remote ended with exit code 128.
- Probe P8 result (T051, `tests/windows/autofetch-facts.test.ts`, Windows Sandbox): G1 (freeze 6660f454, app copy 229d62ca) skipped the case, because no Windows Sandbox was available. A skip is not a result. The run records the plink exit code and the new windows of Pageant and plink.
- Probe P8 record (2026-12-25, T051, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251): 2 pass, the window control included. Pageant opened one visible window at the first use of the `--encrypted` key. `plink -batch` waited until the test ended it after 20 s (exit 143). This confirms the skip with reason `putty`.
- WSL: the distro OpenSSH applies. PuTTY never applies (003 contract Δ11). The same default-program rule applies inside the distro.

## R6 Serialization and yield

- 001 FR-015 and 001 plan "Serialize application mutations by resolved common-directory identity. Reject overlapping submissions rather than queueing approvals that can become stale." A second mutation gets `BUSY` or `OPERATION_IN_PROGRESS`. Cross-instance exclusion is a `Local\` named mutex per common-directory identity that the shell takes at each `started` frame (001 contract §6).
- Decision, same instance: a user mutation request that finds the slot held by a background fetch makes the service cancel it through the 001 cancel path (process tree end through the job object). The service waits at most `BACKGROUND_YIELD_MS` = 5,000 ms. Then the 003 Δ8 re-read runs, the marker resolves, and the user mutation enters the slot. The user mutation never sees `BUSY` from a yielded fetch.
- Decision, other instance: the holder shell creates a named event `Local\Arbareto.FetchYield.<suffix>` with the suffix of the 001 mutex name before it takes the mutex. It releases the mutex before it closes the event (contracts/operations.md Δ4). A shell that finds the mutex held opens that event. When the event exists, it sets the event and waits on the mutex for at most 5,000 ms. When the event does not exist, a user mutation holds the mutex, and the 001 `BUSY` refusal applies unchanged. Windows facts: `CreateEventW`, `OpenEventW`, `SetEvent`, `WaitForSingleObject` (Microsoft Learn, synchapi.h). `WAIT_ABANDONED` counts as taken, as in `src-tauri/src/settings.rs`.
- Race: the event exists for the whole time that the background run can hold the mutex. A user shell that finds the mutex held and no event knows that a user mutation holds it. A user shell that sets the event before the holder takes the mutex makes the holder cancel at once. A user shell that sets the event of an ended run waits on a free mutex and takes it.
- Lock files: a process tree end can leave a Git `*.lock` file under the Git folder. The application never deletes it (constitution I). The next Git process reports it with its own exit code, and the 001 rules apply. Probe P5 measures how often a yield at a random time leaves a lock file. A result above 0 of 200 is recorded in this file and in plan.md "Product questions".
- Probe P5 result (T010, `tests/windows/autofetch-yield-probe.test.ts`): the 0.1.8 release gate G1 (freeze 6660f454, app copy 229d62ca) ran it on 2026-12-16/17: 1 pass on the first run. All 200 yield attempts stopped a running fetch. 115 of 200 attempts left reference lock files after the yield: 2 to 1,986 each, in total 117,363 `refs/remotes/origin/b*.lock` and 46 `refs/remotes/origin/main.lock`. The fixture fetches 2,000 refs on purpose, so this rate is far above the rate in normal repositories. A plain Git check shows that a stale reference lock makes every later fetch exit 1 until the user removes the file. The result is above 0 of 200, so plan.md P7 records it. User decision 2026-12-17: keep the yield (T061).
- Probe P6 result (T044, `tests/windows/autofetch-perf.test.ts`): the 0.1.8 release gate (freeze 6660f454, app copy 229d62ca, 2026-12-17) gave 20 of 20 yields within 5,000 ms in one instance (median 263 ms, max 298 ms) and 20 of 20 across two app copies (median 291 ms, max 332 ms). The T045 rerun with commit 9678c961 gave 20 of 20 in one instance again (median 261 ms, max 297 ms).
- Stall notice: the 003 FR-003 15-second notice offers Cancel to the user. A background fetch has no user to see it, so the notice does not show (FR-016). The 5-minute and 4-hour ends stay.
- Close: `src-tauri/src/close.rs` names each running mutation in the close confirmation. The background fetch has its own name and does not join the confirmation list (FR-020).
- 2026-12-26, T044, two app copies, quiet PC, app copy `ca00c2d8…`, night to 2026-12-26: yields 1 to 15 are green. At yield 16, the test saw no matching process sample within 35 s. The test could not tell which step was missing, so yield 16 has no verdict.
- 2026-12-26, T044, search for that fault with four pairs of the same app copy: all 112 yields stopped the background fetch within 1,308 ms. The last run gave 100 of 100 (median 479 ms). Two earlier runs ended red after 12 yields at the ref listing check. A newer read cancels an older one, and the test read the canceled one. 54b21ff6 repairs that check.
- 2026-12-26, T044 and T068, quiet PC, app copy `381ff44a26b4…` of 7f713d73. One app gave 20 of 20 yields (median 269 ms, max 322 ms). Two app copies gave 20 of 20 (median 297 ms, max 328 ms). The old red yield 16 did not come back. Its cause stays unknown.

## R7 Remote selection

- Default remote: 003 research D3 `defaultRemote` follows Git `remote.c` `remotes_remote_for_branch`: `branch.<name>.remote`, else the only remote, else `origin`.
- All remotes: 003 contract Δ3 `fetch-all` already fetches once per remote in `git remote` order, without the remotes whose last value of `skipFetchAll` and `skipDefaultUpdate`, taken over both names, is true (003 O-4). Source: `remote.c` sets `skip_default_update` from both keys. Decision: reuse that remote list. Each remote gets its own review and `sync` with action `fetch`, so a skip of one remote does not stop the others.

## R8 Network cost and window state (Windows)

- Microsoft Learn `Windows.Networking.Connectivity.NetworkCostType` and `ConnectionCost` (fetched): the base operating mode is `NetworkCostType == Unrestricted && !Roaming && !BackgroundDataUsageRestricted`. Else "enter conservative mode (... deferred background work)". `OverDataLimit`: pause. Not fetched: `NetworkInformation.GetInternetConnectionProfile()` returns null without an internet connection. Probe P7 confirms it. Fetched 2026-12-14: Microsoft Learn `NetworkInformation.GetInternetConnectionProfile` documents the null return: "`null` if there's no connection profile with a suitable connection". It also states that the returned profile "might or might not have internet access". So `profile: true` does not prove internet access; the fetch then fails as Git reports.
- Probe P7 result (T051, `tests/windows/autofetch-facts.test.ts`, adapters off by the user): G1 (freeze 6660f454, app copy 229d62ca) skipped the case, because no offline host was available. A skip is not a result. The run records the `GetInternetConnectionProfile` result and the pause reason.
- Probe P7 record (2026-12-25, T051, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251, no network): 1 pass. `GetInternetConnectionProfile` gives null, and the attempt pauses with reason `offline`.
- Decision (FR-021): run only for Unrestricted with Roaming, OverDataLimit, and BackgroundDataUsageRestricted all false. Unknown cost type pauses with reason `cost-unknown`. Null profile pauses with reason `offline`. No guess from adapter names or speeds.
- Dependency: the shell `windows` crate needs the `Networking_Connectivity` feature. No new crate is expected. Constitution VIII: record the feature change. T037 checks with `cargo check --locked` whether Cargo.lock changes, and commits the regenerated lock file if it does.
- Window state: Tauri 2 `WebviewWindow::is_minimized` and `is_visible` (not checked against the Tauri source in this research; T037 confirms them, else it calls Win32 `IsIconic` and `IsWindowVisible`). Finish plan design 2026-12-14: the shell calls `IsIconic` and `IsWindowVisible` on its window handle. Source, not re-checked here: tao 0.38.0 sends `Resized` for every `WM_SIZE`, also for minimize and restore. Tauri 2.13 has no minimize event. So T055 reads the window state at `Resized` and `Focused(true)`. The application has one window (`MAIN_WINDOW`, `src-tauri/src/lib.rs`). Decision: pause when minimized or not visible. Occlusion by another window does not pause, because no documented API gives it as a fact for a top-level window.
- Recorded 2026-12-15 (T037): `src-tauri/Cargo.toml` adds the `windows` crate feature `Networking_Connectivity`. Cargo.lock does not change, and `cargo test --locked` passes (854 pass, 0 fail, 16 ignored). The shell reads the window state with Win32 `IsIconic` and `IsWindowVisible`, not with the Tauri window calls. The `network.rs` tests inject the facts. The packaged runs of 2026-12-25 used the real WinRT read and window state (T037).
- WSL: the host fact applies, because WSL 2 uses the host network.
- Other platforms: no qualified fact. Gap: the setting is unavailable (FR-023).

## R9 Timer location

- WebView2 throttles timers of hidden pages. The schedule runs in the service (Bun), which has no such throttle. The shell sends window-state and cost facts on request. The renderer only names the active repository and shows the line.

## Probes

| ID | Question | Method | Pass |
|---|---|---|---|
| P1 | Does `-c credential.interactive=never` stop Git's own prompt with `GIT_ASKPASS` set? | Local HTTP server with Basic auth, test askpass that writes a marker file. | No marker, non-zero exit. |
| P2 | Does GCM without a stored credential open a window with `GCM_INTERACTIVE=never`? | Packaged, real GCM, local HTTPS server. Window enumeration of the process tree. | Zero windows, non-zero exit. |
| P3 | Do an unknown host key and a passphrase key fail without a window under `SSH_ASKPASS_REQUIRE=never`? | Local OpenSSH server in WSL or a test container on the host only, test askpass marker. | Zero windows, no marker, non-zero exit. |
| P4 | Does the URL class match the transport that Git starts? | R4 vectors with `GIT_TRACE=1`. | Class equals the trace in every vector. |
| P5 | How often does a yield leave a lock file? | 200 yields at random times against a slow local remote. | Recorded count. |
| P6 | Does the cross-instance yield meet 5 s? | Two packaged app copies, one repository. | 20 of 20 within 5 s. |
| P7 | Is the connection profile null without a connection? | Packaged, network adapter disabled on the reference host by the user. | `offline` reason. |
| P8 | Does Pageant with `--encrypted` keys open a passphrase window on first use through plink? | Local SSH server, app-started Pageant. | Recorded; confirms the `putty` skip. |

## R10 Post-release review 2026-12-20

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 027 parts (611970f4, 6b300e1f, eddc37b8, 1f329fee, 0820d475, f19d362e, ebdd3537, 8f8bbf23, 21fae043, 748abc35, 618e6976). Static review, no runs. Skills: `ponytail-review`, `web-design-guidelines`.
- Not read: the `fetch_yield.rs` and `settings.rs` mutex code beyond the earlier review-l33, and the WSL wrapper script text. So tasks.md T050 stays open.
- Verdict: ship (already shipped). 027 counts: must-fix 0, should-fix 0, nit 3, suspicions 2 (not verified). No heuristic found. Focus checks hold: no prompt or window during a background fetch, no credential in the command log, classification by exit codes, porcelain flags, and contract reasons.
- Nits 1 to 3 are tasks.md T064. The suspicions are T065 (`run()` without a catch) and T066 (`setBackgroundTarget` reply not handled).
- Verify-fixed, early review 2026-12-10 (`027.md`, 11 items): must-fix 1 and 2, should-fix 3 to 8, and nits 10 and 11 are fixed. Nit 9 is fixed in part; its second part (the unconsumed fetch-all token) is T064 nit 2. The gated-queue items (review-l33 item 1, early yield S2) are closed.
- Report in local scratch review-0118/018-027.md.

## R11 Follow-up review 2026-12-20

- Scope: the 027 shell lock, the yield event, and the WSL wrapper: `fetch_yield.rs` in full, `settings.rs` lines 1520-2006, `service.rs` lines 345-357, the `git_env.rs` and `wsl.rs` diffs, the `wsl-process.json` `wrapper` array, the `process_requests.rs` mode map, and `background-fetch.ts` lines 30-121. Static review, no runs.
- Not read: `src-tauri/src/network.rs` and the `process_requests.rs` side of the `started` frame beyond the mode map. So tasks.md T050 stays open.
- Verdict: ship (already shipped). 027 counts: must-fix 0, should-fix 0, nit 0, suspicions 1 (T067). No heuristic found.
- Checked with no defect: a background take creates the event before the mutex and drops it when the take fails. One thread owns all mutexes, and a full wait set gives BUSY, never a lost wait. A service exit during a yield wait fails the waiting take. The WSL wrapper sets `GIT_TERMINAL_PROMPT=0` in every mode, and `background` adds `GCM_INTERACTIVE=never` and `SSH_ASKPASS_REQUIRE=never`. So no Windows GCM window opens from a WSL background fetch.
- Report in local scratch review-0118/followup-D.md.
- 2026-12-25, formal review of the 027 code on 9019e8c3 (T003, T050), `network.rs` and the `started` frame included. Verdict: pass, nothing blocks the release.

## R12 T046 Windows contrast theme in a Sandbox run (2026-12-21)

- Run 20261221-154610 with the Windows Sandbox kit in local scratch `sb-tests`. User decision 2026-12-21: a Sandbox pass can tick the contrast and live-input cases.
- Sandbox: Windows 10 Enterprise 24H2, build 26100.10251. WebView2 159.0.4402.72, Git 2.56.0.windows.2, Bun 1.5.0.
- Repository: trunk commit 19d84d53, clean. The guest copy matched HEAD with 0 path or blob differences.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this Sandbox app copy.
- Settings: the Windows contrast theme was on. The read-back gave `dwFlags=1 HCF_HIGHCONTRASTON=1`. Text size was 100%.
- "T046 B1 in a Windows contrast theme" of `tests/windows/autofetch-settings-packaged.test.ts`: 1 pass. The case asserts `(forced-colors: active)` true, no unnamed control, 4.5:1 texts, and the keyboard walk.
- The case covers B1 in the default density only. B2 and the Comfortable density have no real-theme case.
