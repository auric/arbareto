# Implementation Plan: Auto-fetch

**Branch**: `027-auto-fetch` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/027-auto-fetch/spec.md`

## Summary

Add an opt-in background fetch of the active repository. A service schedule runs the 003 Fetch review and fetch with a new `background` environment policy that forbids every prompt with documented switches. A gate skips each case without a documented switch. The fetch takes the 001 mutation exclusion and yields to every user mutation, also across instances, through a named event. Windows network-cost and window-state facts pause it. Results show as one quiet status line.

## Technical Context

**Language/Version**: TypeScript on Bun (exact pin of 001 plan.md), Rust stable for the Tauri 2 shell, React in WebView2.

**Primary Dependencies**: Existing only. The shell `windows` crate gets the `Networking_Connectivity` feature (research R8). No new crate or package. Cargo.lock does not change.

**Storage**: The setting in the shell settings file (`src-tauri/src/settings.rs`). Schedule and results in memory only.

**Testing**: `bun test` (service, contracts), `cargo test --locked` (shell), DOM tests, packaged tests in `tests/windows`, WSL tests in `tests/wsl` on `Ubuntu-26.04`. All remotes are local (bare repositories, a local HTTP server, a local SSH server). No test uses an outside network.

**Target Platform**: Windows 11 x64. Other platforms keep the setting unavailable (FR-023).

**Project Type**: Desktop application: frontend, Bun Git service, shared contracts, thin Tauri shell.

**Constraints**: No heuristics. No prompt, window, or trust dialog from a background fetch. A user mutation never waits more than 5 seconds for it.

**Scale/Scope**: 4 user stories, 29 functional requirements (FR-001 to FR-028 and FR-020a), 8 success criteria.

## Constitution Check

| Principle | Status | Evidence or plan |
|---|---|---|
| I. Preserve User Data | Pass | A background fetch writes the same references as a user Fetch (refspecs, tags, prune), plus nothing: `--no-auto-maintenance` keeps maintenance out. A yield never deletes lock files (R6). The 003 Δ8 re-read follows each end. |
| II. TypeScript/Bun and Minimal Native Code | Pass | Schedule, gate, and URL rules are TypeScript. Native code only for network cost, window state, and the named event, at the shell boundary. |
| III. Validated Operation Boundaries | Pass | New operations take a registered repository ID or fixed setting values. argv arrays only. The yield uses the existing cancel path. |
| IV. Real Git State Verification | Pass with tasks | Real disposable repositories and local remotes. Reference listings compared with Git after each yield (SC-004). |
| V. Untrusted Repositories and Credential Protection | Pass | Trust decides through the unchanged 003 review (R2). No trust prompt in the background. Helper values are redacted in lines. |
| VI. Platform-Specific Evidence | Not verified (v0.1.8) | Packaged probes P2, P3, P5, P6 and the SC-001 to SC-003 runs. No new editable field except the minutes field, which keeps the full IME evidence rule (T041). Note (2026-12-20): waived or moved: the T041 IME evidence (user decision 2026-12-16). Open: the T051 probes P7 and P8 (not run), the T007 and T008 records, and the T043 PuTTY skip. Target: 0.1.9 (orchestrator default 2026-12-20). |
| VII. Accessible and Measured Interface | Not verified (v0.1.8) | Status line in a polite status region, no focus move. Budgets below. Note (2026-12-20): moved: the T046 contrast, forced colors, and densities (user decision 2026-12-16). Unmeasured: the network facts budget (user decision 2026-12-17, T062; note 2026-12-24: the observation point is built, the packaged run is open). Open with no waiver: the T046 keyboard and accessible names, skipped in 0.1.8 (Target 0.1.9, first items). Target: 0.1.9 (orchestrator default 2026-12-20). |
| VIII. Locked Dependencies | Pass | One feature added to an existing crate, recorded in R8. |
| IX. One Upstream Planning Process | Pass | Spec Kit artifacts only. Earlier spec notes through T003. |

## Project Structure

### Documentation (this feature)

```text
specs/027-auto-fetch/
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
src/contracts/            # operations, envelope, channel, limits, git-environment.json
src/git-service/          # background-fetch.ts (schedule, gate), sync-commands.ts (argv)
src/frontend/settings/    # BackgroundFetchPage.tsx
src/frontend/status/      # status line of the background result (OperationStatus.tsx, the 004 FR-048 status bar)
src/frontend/app/         # Workbench.tsx: setBackgroundTarget caller (T058)
src-tauri/src/            # settings.rs, git_env.rs, close.rs, network.rs (cost, window state), yield event
tests/git/, tests/contracts/, tests/dom/, tests/windows/, tests/wsl/
```

## Design

### D1 Contracts

contracts/operations.md Δ1 to Δ7, and "Contract gaps".

### D2 Schedule (FR-004, FR-007, FR-022)

The service keeps one data-model §2 entry for the active repository. One service timer wakes at `due`. At wake-up the gate runs in this order: setting on, slot free (else `silent`, wait for the free slot), network facts (pause), configuration rules (skip), then per remote the review (skip). The data-model §2 table sets the next attempt. The shell sends `windowShown`, and a waiting entry runs then. The service clock is injectable for tests.

User decision 2026-12-14: approved. A 022 prune-check (`fetch --prune --dry-run`) does not reset the background schedule. A dry run changes nothing. FR-004 and data-model §2 state this rule.

User decision 2026-12-14: approved. A cross-instance `BUSY` ends the attempt without a line, and the next interval counts from the attempt end (FR-007).

Orchestrator default 2026-12-14: the shell sends `windowShown` only when the operating system window state changes from not shown to shown. The shell reads the start state from the operating system when the window handle binds. Without this sender, one `hidden` pause stops the schedule until the target changes (tasks.md T055).

### D3 Gate rules (FR-008, FR-012 to FR-015)

1. One `config list -z --show-scope --show-origin --includes` read. Helper rule R3. The remote list of R7 (Default remote, or the 003 fetch-all list).
2. Per remote: `ls-remote --get-url -- <remote>`, URL class R4, SSH rule R5, `core.gitProxy` rule. Amended 2026-12-25: also the network path rule (`connection`, FR-013) and the remote group rule (`review`, FR-013). No approval changes them.
3. Per remote, just before its run: `reviewSync` action `fetch` with that remote. `TRUST_REQUIRED` or `TRUST_CHANGED` gives `trust`. Another code gives `review`.
All reads use the read policy and the 30 s read deadline of 001. A failed read gives `review`.

### D4 Fetch run (FR-006, FR-010, FR-011, FR-016, FR-017)

Per remote: `sync` with the review token, `background: true`, policy `background`, argv of Δ5 (contracts/operations.md Δ4). No `pageant` step. No stall notice. The 003 limits and the outcome rules apply. Each remote has its own exclusion and marker. A yield ends the whole attempt; the remaining remotes wait for the next attempt.

User decision 2026-12-14: approved. The 018 command log records the Git processes of a background fetch under policy `background`, with no credential (FR-027).

User decision 2026-12-14 (Q2 of 2026-12-14): the service sends one result event per attempt, at the attempt end. The count is the sum of the changed remote-tracking references of all remotes, over every porcelain line, not over the bounded 003 listing. A failed remote makes the attempt a failure. Details name each failed remote. The 003 `FetchRemote` result gets the Git exit code of each remote (contract gap G4). User decision 2026-12-14: a `failed` event carries `failures`, one entry per failed remote (data-model §4, contract gap G7 closed). User decision 2026-12-14: the end event also carries `skipped`, one entry per skipped remote, and the end line names their count (data-model §4, contract gap G8 closed). The per-remote skip lines still show while the attempt runs.

Orchestrator default 2026-12-14 (Q3 of 2026-12-14): a deadline or a cancel has no Git exit code. The result then carries no exit code, and Details leave out the Git exit code.

### D5 Yield (FR-018 to FR-020a)

Same instance: the service mutation entry checks the slot holder. A background holder gets the 001 cancel. The entry waits for the `ended` frame for at most `BACKGROUND_YIELD_MS`, then runs the 003 Δ8 re-read and continues. Other instance: Δ4 named event. The asking shell waits on the mutex with the same bound. A timeout gives `BUSY` reason `yield`. Stop trusting, `openSubmodule`, and a registration that releases the workspace use the same cancel and wait (spec Q3, contract gap G6). Their timeout gives plain `BUSY`. A 022 prune-check is a `sync` mutation, so the mutation-entry rule applies to it (FR-020a).

### D6 Network facts (FR-021, FR-022, FR-023)

`src-tauri/src/network.rs`: `NetworkInformation::GetInternetConnectionProfile`, then `GetConnectionCost` (`NetworkCostType`, `Roaming`, `OverDataLimit`, `BackgroundDataUsageRestricted`). Window state from the Tauri window (`is_minimized`, `is_visible`). Tests inject the facts through a trait. Non-Windows builds reply `unsupported`.

Finish plan design 2026-12-14: the reader calls `GetInternetConnectionProfile`, then `GetConnectionCost`. A null profile gives `profile: false` (research R8). Another error and an unknown `NetworkCostType` value give `failed`. The window facts come from Win32 `IsIconic` and `IsWindowVisible` on the window handle of the shell. No handle reads as not visible. Tests inject the facts through a seam, as for the owner window. The `backgroundSettings` signal sends `enabled` as `enabled && NETWORK_FACTS` (FR-023, spec Q6 of 2026-12-14).

### D7 Settings page and status line (FR-001 to FR-005, FR-024 to FR-026)

A new app page "Background fetch" follows "SSH" in `APP_PAGES`. It holds the checkbox, the minutes field, and the Remotes radio group. The controls under the checkbox are unavailable while it is off. The status line is a text area of the 004 FR-048 status bar. It holds the latest background line in a `role="status"` region. Details opens the 003 output view with the bounded output. No focus move.

User decision 2026-12-11 (T004 mockup review, recorded 2026-12-14): the page uses a checkbox, not a switch, as the other settings pages do. The background line has its own area to the right of the operation line. Each outcome has an icon: the warning colour for a pause and a skip, red for a failure. The running line has no Cancel; any user action makes the fetch yield. The time shows as a short local time, for example 14:32.

### D8 Earlier spec notes

Task T003 adds dated notes, and removes no earlier text: 003 FR-041 (background fetch joins the network list when on), 001 FR-051 (the background policy sets `GCM_INTERACTIVE` and `SSH_ASKPASS_REQUIRE`, and passes `credential.interactive`), 003 FR-003 (no stall notice in the background), 003 contract Δ11 (the `background` wrapper mode exports), and 001 contract §6 (the yield event). 018 research R9 gets a note that feature 027 takes auto-fetch; that note goes into the 018 branch by its own owner, not by this feature.

Note 2026-12-14: 018 is on this trunk now. The 018 research R9 note is in place.

### D9 Tests and oracles

- Gate: one real disposable repository per reason of data-model §3. Oracle: the typed reason and zero started `fetch` processes (runner record). Control mutation: accept every helper; the `helper` case turns red.
- URL classes: research R4 vectors with real local remotes. Oracle: `GIT_TRACE` of a real fetch in the test. Control mutation: treat scp-like as local; its vector turns red.
- No interaction: P1 to P3 with marker askpass programs and window enumeration. Control mutation: drop `GCM_INTERACTIVE` from the policy; P2 turns red.
- Yield: slow local remote (`uploadpack` wrapper that waits). Oracle: start time of the user mutation, and `for-each-ref` equality. Control mutation: remove the yield check; the user mutation gets `BUSY` and the test turns red.
- Network facts: injected facts for each cost row. Control mutation: accept `fixed`; its case turns red.
- Every refusal and reason test asserts the code, never a text.

## Budgets

Set before testing (constitution VII). Approved by the user 2026-12-11. Packaged runs on the reference host.

| Measure | Budget |
|---|---|
| Gate reads before the fetch, service | ≤ 300 ms for one remote, warm |
| Yield to user mutation start | ≤ 5 s (hard bound), median ≤ 500 ms |
| Status line after fetch end | ≤ 100 ms |
| Renderer long task from a background result | none above 50 ms |
| Service memory for the schedule | ≤ 64 KiB per window |
| Network facts request, shell | ≤ 50 ms |

Release 0.1.8 (user decision 2026-12-17): the network facts request budget is unmeasured. The packaged test records only an upper bound of 211 to 222 ms and asserts nothing. T062 adds the observation point in 0.1.9. Note 2026-12-24: T062 is built. `readCommandLog` gives the time of the request, and the packaged test asserts the budget. That test did not run yet.

T045 measure (commit 9678c961): the status line span starts at the Git fetch end in the command log. Each part of the span uses one clock, because the page performance clock drifts from the system clock. The re-read time from the fetch end to the result event is recorded, not asserted.
- 2026-12-26, T045 and T062, quiet PC, app copy `381ff44a26b4…` of 7f713d73, 3 runs. Line at most 92 ms against 100 ms, and gate reads at most 178 ms against 300 ms. Network facts at most 7 ms against 50 ms. No long task. Yield median 269 ms. One schedule takes 1,146 bytes against 64 KiB.

## Product questions

Each has a recommended answer. The orchestrator used it as the default. The user approved each recommended answer on 2026-12-11.

- **P1** Global setting or per repository? Recommended: global, active repository only (spec Q4). The user approved the recommended answer on 2026-12-11.
- **P2** Default remote or all remotes by default? Recommended: Default remote (spec Q5). The user approved the recommended answer on 2026-12-11.
- **P3** Interval default and bounds? Recommended: 15 minutes, 5 to 1,440. No authoritative source exists. The user approved the recommended answer on 2026-12-11.
- **P4** Under PuTTY (plink), skip SSH remotes? Recommended: Yes, because Pageant can open a passphrase window (R5). Alternative: run them when the user turns on "Pageant has no encrypted keys", which the application cannot check. The user approved the recommended answer on 2026-12-11.
- **P5** Accept Git Credential Manager under an absolute path? Recommended: No for now. Later, accept the exact path of the GCM of the selected Git installation. The user approved the recommended answer on 2026-12-11.
- **P6** Pause on a metered connection, or ask? Recommended: pause, as Microsoft documents for background sync (R8). The user approved the recommended answer on 2026-12-11.
- **P7** If probe P5 shows lock files after a yield: keep the yield, or let the fetch finish when it has started its reference update? Git gives no phase signal, so the recommended answer is keep the yield and report Git's own result. The user approved the recommended answer on 2026-12-11. Probe P5 count (T010, 0.1.8 release gate G1): 115 of 200 yields left reference lock files, in total 117,363 `refs/remotes/origin/b*.lock` and 46 `refs/remotes/origin/main.lock` (research.md R6). The fixture fetches 2,000 refs on purpose. A stale reference lock makes every later fetch exit 1 until the user removes the file. User decision 2026-12-17: keep the yield, as approved on 2026-12-11. In 0.1.9, the failure details of a background fetch add one fixed line (T061).
- **P8** With Git's default `ssh`, an `ssh_config` `ProxyCommand`, a security-key touch, or an agent confirmation can still wait or open a window (contract gap). Accept this, or skip every SSH remote? Recommended: accept, and state it in the setting help. The 003 time limits end a wait. The user approved the recommended answer on 2026-12-11.
- **P9** Session trust approvals count, where the brief names stored approvals (research R2). Recommended: count them, as a user Fetch does. The user approved the recommended answer on 2026-12-11.

## Mockup boards

The mockup task (T004) gates every UI task. Sample data only, marked as sample.

User decision 2026-12-11: the user approved boards B1 and B2 (local scratch mockup files). The mockup gate is open.

- **B1** Settings > Background fetch: off (default), on with 15 minutes and Default remote, an out-of-range value, and the unavailable platform state.
- **B2** Status line: fetched with changes, no change, failed with Details, each skip and pause line, stopped for a user action; the Details view; forced colors and both densities.

## Texts

ASD-STE100. `{x}` marks a value. Every visible text of this feature comes from this list.

### Settings > Background fetch

- Page name: "Background fetch"
- Checkbox: "Fetch in the background" (a checkbox, not a switch: user decision 2026-12-11, T004 mockup review)
- Scope note: "Arbareto setting for all repositories. Not stored in Git configuration." (user decision 2026-12-11, T004 mockup review)
- Help: "Arbareto fetches the active repository at this interval. It never asks for a password, a passphrase, or a trust approval in the background. It does not fetch on a metered connection or while the window is minimized. Programs from your SSH configuration can still wait for input."
- Minutes field: "Interval (minutes)"
- Range refusal: "Type a whole number from 5 to 1,440."
- Remotes: "Remotes", "Default remote", "All remotes"
- Unavailable: "Background fetch needs a network cost check. Arbareto does not have this check on this platform yet."

### Status line

- Time format: `{time}` is a short local time, for example "14:32" (user decision 2026-12-11, T004 mockup review).
- Running: "Fetching {remote} in the background…"
- Fetched: "Background fetch at {time}: {n} references changed." For one: "Background fetch at {time}: 1 reference changed."
- No change: "Background fetch at {time}: no change."
- Failed: "Background fetch of {remote} failed at {time}." Button: "Details"
- Failed, 2 or more remotes in one attempt: "Background fetch of {n} remotes failed at {time}." (user decision 2026-12-14, text corrected the same day)
- Skipped remotes at the attempt end: the end line adds "{k} remotes skipped." (user decision 2026-12-14). For one: "1 remote skipped." (orchestrator default 2026-12-14; the plan had no singular rule for this sentence).
- All remotes skipped (orchestrator default 2026-12-14): an "All remotes" attempt that skips every remote has no fetched or failed line. The end line is the skip line of the first skipped remote, plus "{k} remotes skipped." when k is 2 or more.
- Details of skipped remotes: Details list each entry of `skipped`, in fetch order, with its skip line of this list (user decision 2026-12-14).
  - Orchestrator default 2026-12-14: each entry starts with the heading "Background fetch of {remote}", then its skip line, for every skip reason. A `helper` entry shows the helper skip line with the `value` of its entry (data-model §4).
  - Orchestrator default 2026-12-14: open Details keep the event that they opened for until "Hide details" or Escape. A new event changes only the status line, so focus never falls to the page body.
- Details button accessible name: "Background fetch details" (user decision 2026-12-14)
- Details heading: "Background fetch of {remote}, Git exit code {code}". Details show one heading and the output for each entry of `failures`, in fetch order (user decision 2026-12-14).
  - Orchestrator default 2026-12-14 (Q3 of 2026-12-14): without a Git exit code, Details leave out ", Git exit code {code}", so the heading is "Background fetch of {remote}". The user decision 2026-12-14 on G7 confirms this rule.
- Details close button: "Hide details" (user decision 2026-12-11, T004 mockup review)
- Stopped: "Background fetch stopped for another Git action." (user decision 2026-12-14, Q1 of 2026-12-14)
- Skip `trust`: "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve."
- Skip `review`: "Background fetch skipped. Select Fetch to see the reason."
- Skip `helper`: "Background fetch skipped. The credential helper {helper} can open a sign-in window."
- Skip `helper` without a value (Q5 of 2026-12-14): "Background fetch skipped: a credential.helper setting has no value." (user decision 2026-12-14)
- Skip `remote-helper`: "Background fetch skipped {remote}. Git starts a remote helper program for it."
- Skip `scheme`: "Background fetch skipped {remote}. Arbareto cannot fetch this URL type in the background."
- Skip `ssh-program`: "Background fetch skipped {remote}. A custom SSH program can ask for input."
- Skip `putty`: "Background fetch skipped {remote}. PuTTY can ask for a key passphrase."
- Skip `git-proxy`: "Background fetch skipped {remote}. A Git proxy program can ask for input."
- Skip `connection` (2026-12-25): "Background fetch skipped {remote}. Its URL is a network path. Check it, then select Fetch." (approved 2026-12-26)
- Pause `offline`: "Background fetch paused. Windows reports no internet connection."
- Pause `cost-unknown`: "Background fetch paused. Windows reports no network cost."
- Pause `metered`: "Background fetch paused. The network connection is metered."
- Yield timeout (`BUSY` reason `yield`), same instance: "The background fetch did not stop in 5 seconds. Try again."
- Yield timeout (`BUSY` reason `yield`), other instance (`started` reply `busy` reason `yield`): "Another Arbareto window did not release this repository in 5 seconds. Try again."
- Recovery name (001 marker): "Background fetch"
  - Orchestrator default 2026-12-14 (Q4 of 2026-12-14): recovery does not show this name. It shows the generic marker of an interrupted fetch. The close rule keeps the mutation name `BackgroundFetch`.
- Pause `unsupported`: no text. Orchestrator default 2026-12-14 (Q6 of 2026-12-14): the shell never turns the setting on without network facts.

## Complexity Tracking

| Item | Why needed | Simpler option rejected because |
|---|---|---|
| Named yield event across instances | FR-019: a user action never waits behind a background fetch of another window. | `BUSY` across instances would block the user action, which the user decision forbids. |
| Helper allow list | No general Git switch stops a helper window (R3). | Running every helper breaks the no-prompt decision. |

## Open items

- User decision 2026-12-14: finish 027 for 0.1.8. The 0.1.8 release waits for 027. Note 2026-12-14: tasks.md T055 to T059 add the implementation tasks. Land the shell first (T054, T055, T056), then the service (T052, T057), then the frontend (T058).
- Closed 2026-12-14: contract gaps G7 and G8 (user decisions 2026-12-14).
