# Implementation Plan: Remotes Management

**Branch**: `022-remotes-management` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/022-remotes-management/spec.md`

## Summary

Add a Remotes page to the 004 Settings view and remote row actions to the References sidebar. The service lists remotes from one `-z` configuration read, changes them through `git remote` and `git config` with documented exit codes, and prunes one remote through a porcelain dry-run fetch and an atomic `update-ref` transaction. URLs leave the service only in redacted form. research.md gives each Git signal and contract gap.

## Technical Context

**Language/Version**: TypeScript (Bun, version as `package.json` pins), Rust for the Tauri 2 shell (no change expected). Note (2026-12-11): commit 34162862 changed the shell (Decisions "Shell note").

**Primary Dependencies**: Existing only. React, shadcn 4.21.0 components, Base UI, zod contracts. No new dependency.

**Storage**: Git configuration of the repository. The 003 app settings file for `remoteKeyFiles` (no shape change).

**Testing**: `bun test` groups through `tests/groups.json`; `tests/git` real-repository tests with owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`; `tests/windows` packaged UIA and CDP runs; `tests/wsl` on Ubuntu-26.04.

**Target Platform**: Windows 10 and 11 first (packaged). WSL repositories through the distro's Git. macOS and Linux later.

**Project Type**: Desktop app (Tauri shell, Bun Git service, React frontend).

**Performance Goals**: spec SC-008. Budgets approved by the user 2026-12-11. Decision 2026-12-11 (main session): the constitution VII budgets are in "Budgets".

**Constraints**: No heuristics. No raw URL outside the service. No network for Add and Change URL.

**Scale/Scope**: Bound 256 remotes (`MAX_REMOTES`), 5,000 prune candidates (`PRUNE_CANDIDATES`).

## Constitution Check

| Principle | Status | Evidence |
|---|---|---|
| I. Preserve User Data | Pass | Remove and Prune confirm their scope (FR-015, FR-020). Prune binds to old object IDs (FR-021). Re-read after every outcome (FR-010). No claim of rollback (FR-017). Configuration changes only on a named user selection (spec "Changes to earlier feature requirements"). |
| II. TypeScript/Bun | Pass | Service and frontend only. No shell change. Note (2026-12-11): commit 34162862 changed the shell. The shell forwards a renderer operation only when its allowlist and capability name it. So `src-tauri/src/ipc.rs` (`OPERATIONS`, `list_remotes`), `src-tauri/capabilities/main.json`, `src-tauri/build.rs`, and `src-tauri/src/lib.rs` add `listRemotes`. `src-tauri/src/close.rs` names the three new actions, and `src-tauri/src/schema.rs` lists the new schemas. No Git logic moved into Rust (tasks.md T006). |
| III. Validated Boundaries | Pass | Typed operations (contracts Δ3). Argument arrays with `--`. Snapshot token stale check (FR-009). Bounds D6. |
| IV. Real Git State | Not verified (v0.1.8) | Oracle tests on copies (SC-001), external-change and interruption tests (T010, T014, T017). Note (2026-12-20): open: the T010 busy case, the T014 interruption tests, the T015 Cancel and stall cases, and the T017 symbolic HEAD case. Target: 0.1.9 (orchestrator default 2026-12-20). Status 2026-12-24: T010, T014, T015, and T017 are done (2026-12-22). Open for this row: T031 and T032. Update 2026-12-25: T031 is done. |
| V. Untrusted Repos, Credentials | Pass | Redaction at the service boundary (FR-003, contracts Δ4). Helper URLs named (FR-005, FR-008). Trust for the Prune check, and workbench trust for Rename, Remove, and the Prune apply step (R6). Names and URLs render as plain text. |
| VI. Platform Evidence | Not verified (v0.1.8) | Packaged tasks T025 to T030. WSL tasks T031, T032. Note (2026-12-20): open tasks T025 to T029, T031, T032. Update 2026-12-25: T031 is done. T026 forced colors and contrast and T030 IME moved to 0.1.9 (user decision 2026-12-16). The code has no WSL refusal, so 0.1.8 runs the Remotes actions on WSL repositories untested. README.md "Known issues" records it (user decision 2026-12-20). Target: 0.1.9 (user decision 2026-12-20). |
| VII. Accessible, Measured | Not verified (v0.1.8) | Note (2026-12-20): no SC-008 measurement ran (T025, T029 open). T026 forced colors and contrast and T030 IME moved to 0.1.9 (user decision 2026-12-16). Target: 0.1.9 (user decision 2026-12-20). Roving focus, Cancel first focus, non-color status (FR-026). Budgets SC-008 before tests (T025). Decision 2026-12-11 (main session): "Budgets" B1 to B11 cover input latency, UI stalls, cold and warm timings, CPU, and process-tree memory, fixed before T025 runs. The page has two Tab stops (FR-026, D10). Note (2026-12-13): B11 records the sidebar `listRemotes` read (D14). |
| VIII. Locked Dependencies | Pass | No dependency change. |
| IX. One Process | Pass | Spec Kit artifacts only. |

Post-design re-check: no violation. Complexity Tracking stays empty.

## Decisions

- **D1 Read model**: One `config list -z` read plus `git remote` plus one `for-each-ref`. Reuse the `trust.ts` entry parser and the `commands.ts` read. No `git remote -v` (research.md R1).
- **D2 Placement**: Settings view page "Remotes" below the repository Git settings pages. Actions apply at once; they are not pending Settings changes. The sidebar opens the same page. Mockup board decides the final layout (T002). Note (2026-12-11): D10 sets the layout.
- **D3 Stale check**: The snapshot token of data-model §3. The service compares it immediately before each command. Prune uses the stronger `update-ref` lease, so the Prune check carries no token.
- **D4 Helper URLs**: Add and Change URL accept a remote helper URL, and the review names `git-remote-<name>`. Product question Q2 asks the user whether a trusted repository should ask again. Note (2026-12-11): the user approved Q2 (keep), see "Product questions for the user". Added 2026-12-24 (orchestrator default): the form stops, shows the program, and runs after a second press. The value of `remote.<name>.vcs` also counts as a helper (T050).
- **D5 Credentials**: Refuse passwords in URLs (spec FR-011). Product question Q1. Note (2026-12-11): the user approved Q1 (refuse).
- **D6 Bounds**: `MAX_REMOTES` 256, `PRUNE_CANDIDATES` 5,000, URL 8,192 bytes, output per 001 bounds. New constants in `src/contracts/limits.ts`.
- **D7 Prune**: Porcelain dry run, then one `update-ref --stdin -z` transaction (research.md R4). `--no-prune-tags`. Refuse outside `refs/remotes/`.
- **D8 Key files**: Move or delete entries after a confirmed Git success (research.md R7).
- **D9 Earlier specs**: 003 and 004 texts change only in the doc pass T040.
- **D10 Row actions** (user decision 2026-12-11, mockup board Remotes-List): The page has a toolbar for the selected remote: "Add remote", "Change URL…", "Set push URL…", "Rename…", "Prune…", "Remove…", and the icon button "More actions". "More actions" opens the row menu: "Change URL…", "Set push URL…", "Clear push URL", the default push remote action, "Rename…", "Prune…", and "Remove…". The same menu is the row context menu; Shift+F10 and the Menu key open it (FR-026). This decision closes the open layout part of D2. Decision 2026-12-11 (main session): the remotes list has one Tab stop, and the page toolbar has one (FR-026).
- **D11 Sidebar names** (user decision 2026-12-11): The References sidebar never splits a remote name at "/". It splits only the branch names below a remote (FR-025).
- **D12 Prune on a read-only remote** (user decision 2026-12-11, mockup board Remotes-Sidebar): Prune… is available on a read-only remote, for example a remote from the global configuration. Prune deletes remote-tracking branches and changes no configuration (FR-004, FR-018).
- **D13 Clear push URL** (user decision 2026-12-11): When the remote has no push URL, "Clear push URL" shows as unavailable with the reason "no push URL". Keyboard users can find the action and its reason (FR-007, FR-026).
- **D14 Sidebar remotes read** (main-session technical default 2026-12-13): The workbench store reads `listRemotes` for the References sidebar, beside `readBranches`. It reads after the first `readRefs` list of a repository. It reads again when the names of the remote-tracking refs change. It also reads after Refresh (F5) and after each Settings run outcome. Only the newest response of the open repository counts. A working-tree change does not drop it. A failed read gives no view. A `canceled` answer keeps the last view. A `REPOSITORY_CHANGED` answer keeps it, and the store reads once more when the generation moved. The page "Remotes" reads again after its own `canceled` answer and gives each view to the store. The read does not delay the References-ready frame (001 plan.md "Measurements and budgets").
- **D15 Sidebar tree** (main-session technical default 2026-12-13): The "Remotes" group shows one node for each `listRemotes` row with `tracking.prefix`, in name order. The node shows the full remote name and the count of its refs. A ref below the prefix goes below its node, and only the rest of its name splits at "/". Each other remote-tracking ref is one row below "Remotes", after the nodes, with its full name. This includes the refs of a `refused` row and refs below no prefix. It also includes names that are not valid UTF-8 and every ref while no view exists. A `refused` row gets no node. The group item "Manage remotes…" opens its page row (FR-025, D11).
- **D16 Sidebar items** (main-session technical default 2026-12-13): Each node offers "Manage remotes…", then Prune…, Rename…, and Remove… with the page reasons (FR-025, D12). The busy reason comes from the state when the menu opens. An item opens the Settings page "Remotes" with the remote selected. Prune…, Rename…, and Remove… then start once, after the page read. A remote that left the list gives "This remote no longer exists.". An item with a page reason starts nothing. While Settings shows, an item switches it to the page "Remotes". Only the page "Remotes" mounts again, so other pages keep their pending changes. An open form on the page "Remotes" closes. The group item "Manage remotes…" also switches the page and does not mount it again.
- **D17 Narrow fetch settings** (accepted default P1, user decision 2026-12-14): A remote whose fetch destinations are not all `refs/remotes/<name>/*` gets `tracking.refused` (data-model §1) and no sidebar node (D15). This covers a single-branch clone, a shallow clone, and a remote with an extra fetch refspec that writes to another destination. Its refs show as flat rows below "Remotes". `git clone --depth` implies `--single-branch` (git-clone(1)), so a shallow clone has the single-branch fetch refspec. A shallow clone with `--no-single-branch` keeps `refs/remotes/<name>/*` and gets a node.
- **Merge order** (2026-12-13, tasks.md code gate): `main` (11d447aa) has no change to `ReferencesSidebar.tsx`, `SettingsView.tsx`, or `state/workbench.ts` after the 022 merge base. Branch 017 (0fa2582e, af2dd3bc) changes `ReferencesSidebar.tsx`. Branch 019 (9a096064) changes `ReferencesSidebar.tsx` and `Workbench.tsx`. The branch that merges second rebases and resolves the props line and `openMenu`.
- **Shell note** (2026-12-11): Commit 34162862 changed the Tauri shell. It forwards and grants `listRemotes`, and it adds the close-prompt names of the three new actions (tasks.md T006). This supersedes "no change expected" in Technical Context and "No shell change" in Constitution Check row II.

## Product questions for the user

- **Q1**: Refuse a password in a URL (default), or store it as Git does? Recommended: refuse. Git itself warns about it (`transfer.credentialsInUrl`).
- **Q2**: A new remote helper URL in a trusted repository runs at the next fetch without a new trust prompt (004 FR-071). Keep that (default), or ask again? Recommended: keep; the review names the program.
- **Q3**: Placement as a Settings page (default) or a separate docked panel? Recommended: Settings page; the mockup review decides.
- User decision 2026-12-11: approved as stated: Q1 (refuse), Q2 (keep), Q3 (Settings page). The mockup review (T002) still decides the final layout. Note (2026-12-11): the mockup approval below and D10 set the layout.
- User decision 2026-12-11: approved as stated: the spec SC-008 budgets.
- User decision 2026-12-11: the user approved the mockup (local scratch mockup `022-remotes.html`, five boards) as recommended. The approval includes each text with the mark "TEXT NEEDS APPROVAL", exactly as drawn, and the five review answers (D10 to D13, and the close-prompt names in "Visible texts"). The T002 mockup review is done.

## Visible texts (ASD-STE100)

Page and list:

- Page title: "Remotes"
- Empty: "This repository has no remotes. Select Add remote to add one."
- No repository: "Open a repository to manage its remotes."
- Row labels: "Fetch:", "Push:", "Push: same as fetch", "Default push remote", "Default push remote (global)", "<n> remote-tracking branches", "Key file:", "No key file"
- Helper: "Git runs the program git-remote-<helper> for this remote."
- Rewrite note: "<n> URL rewrite rules exist. Git can use another URL than the URL shown."
- Read-only reasons: "Defined in the global Git configuration. Arbareto changes only this repository's configuration." (and "system", "worktree", "an included file"), "Defined in a legacy remotes file. Change it in a terminal.", "This key has several values. Change it in a terminal."
- Over bound: "This repository has <n> remotes. Arbareto shows and changes up to 256."

Actions and forms:

- Buttons: "Add remote", "Change URL…", "Set push URL…", "Clear push URL", "Rename…", "Remove…", "Prune…", "Use as default push remote", "Stop using as default push remote", "Manage remotes…"
- Add form: "Name", "URL", "Add", "Cancel". Note: "Arbareto does not fetch the new remote. Select Fetch to get its branches."
- URL with sign-in data: "The stored URL holds sign-in data. Arbareto does not show it. Enter the full new URL."
- Refusals: "A remote with this name exists.", "This name overlaps the remote <name>. Git cannot keep their remote-tracking branches apart.", "Git does not accept this name for a remote.", "Enter a URL.", "Remove the password from the URL. Arbareto does not store passwords in Git configuration.", "The remote changed outside Arbareto. Review the new values.", "This remote no longer exists.", "Rename is not available. The remote has fetch settings that Git does not rename. Use the command in a terminal.", "Wait for the merge, rebase, cherry-pick, or revert to end."
- Failure: "Git could not change the remote. Git output:" followed by the bounded redacted output.

Remove confirmation (modal, Cancel first focus):

- Title: "Remove remote <name>?"
- Body: "Git deletes the remote and its <n> remote-tracking branches with their reflogs.", "These branches lose their upstream: <list>.", "This remote is the default push remote. Git removes that setting.", global note "The global Git configuration still names this remote as the default push remote. Arbareto does not change it."
- Buttons: "Cancel", "Remove remote"

Rename form: "New name", "Rename", "Cancel". Note: "Git renames the remote-tracking branches and the upstream of local branches."

Prune:

- Step: "Checking <remote>…" with "Cancel"
- Empty: "No remote-tracking branches to prune for <remote>."
- Confirmation title: "Prune <n> remote-tracking branches of <remote>?"
- Body: "The branches no longer exist on the remote. Git deletes these remote-tracking branches and their reflogs:" then the list.
- Buttons: "Cancel", "Prune branches"
- Done: "Pruned <n> remote-tracking branches of <remote>."
- Stale: "The remote-tracking branches changed since the check. Nothing was deleted. Select Prune… again."
- Outside namespace: "Prune is not available. The fetch settings of this remote write outside remote-tracking branches. Use a terminal."
- Too many: "More than 5,000 branches to prune. Use the command in a terminal."

Texts approved with the mockup (user decision 2026-12-11, exactly as drawn):

- Toolbar icon button (accessible name and tooltip): "More actions"
- Key file link on the row: "Change key file…"
- Reason on the unavailable "Clear push URL" item: "no push URL"
- Read error button: "Retry"
- Change URL form: label "URL", button "Change URL"
- Set push URL form: label "Push URL", button "Set push URL"
- Rename refusal `custom-fetch-refspec` command: "git remote rename -- <name> <new name>", with the icon button "Copy". The board shows it with the sample name `fork`.
- Prune refusal `prune-too-many` command: "git remote prune -- <remote>", with the icon button "Copy". The board shows it with the sample name `origin`.
- Close-prompt names (`src-tauri/src/close.rs`, commit 34162862): `remote-change` "Change remote", `remote-prune` "Prune branches", `prune-check` "Prune".
- Remote row menu name in the References sidebar (mockup board Remotes-Sidebar, as drawn): "Actions for <remote>".

Texts approved with the wording pack (user decision 2026-12-11, late batch, local scratch wording pack):

- Busy reason on the page action tooltips; the list stays (approved 2026-12-11): "A Git operation is running. Its progress and Cancel are in the status bar." It reuses `RUNNING_REASON` of `src/frontend/components/running-tooltip.tsx`.
- Read error heading above the bounded Git output, with "Retry" (approved 2026-12-11): "Arbareto cannot read the remotes."
- Rename progress past the 001 stall bound, in the status bar (approved 2026-12-11): "Git may be waiting for input." It reuses `STALL_SENTENCE` of `src/frontend/status/OperationStatus.tsx`.
- Rename cancelled result, in the status bar (approved 2026-12-11): "Rename canceled. Use Refresh to see the remote names."
- Prune applying state, in the Prune dialog (approved 2026-12-11): "Deleting remote-tracking branches of <remote>…"
- Prune check failure, in the Prune dialog (approved 2026-12-11): "Arbareto cannot check <remote>. No branch is deleted. Select Details for the Git output." The user chose this own text, not the 003 code and reason line.
- Prune check cancelled, in the Prune dialog (approved 2026-12-11): "The check stopped. No branch is deleted."

Texts approved with text pack 3 (approved 2026-12-12, local scratch text pack 3, section 1):

- `invalid-url` refusal (approved 2026-12-12): an empty sent URL gives "Enter a URL.". Any other sent URL gives "The URL has a control character." The service gives `invalid-url` only for an empty URL or a URL with NUL, CR, or LF.
- `limit` refusal (approved 2026-12-12): "This repository has more than 256 remotes. Change them in a terminal."
- Default push mark of a scope other than local (approved 2026-12-12): "Default push remote (system)", "Default push remote (global)", "Default push remote (worktree)", "Default push remote (command line)", "Default push remote (submodule)", "Default push remote (unknown scope)". The local scope keeps "Default push remote".
- Group menu name (approved 2026-12-12): "Actions for Remotes" stays.
- Row menu item (approved 2026-12-12): "Change key file…" stays.
- Read-only reasons by the contract field `editable.source` (approved 2026-12-12). The row and the `remote-outside-repository-config` refusal carry `source`. No raw reason code shows:
  - `global`, `system`, `worktree`: "Defined in the <scope> Git configuration. Arbareto changes only this repository's configuration."
  - `include`: "Defined in an included file. Arbareto changes only this repository's configuration."
  - `other` (command line or unknown scope): "Defined outside this repository's configuration. Change it in a terminal."
  - `legacy-remote`: "Defined in a legacy remotes file. Change it in a terminal." The refusal shows it also when the row is gone.
- `editable.source` (main-session technical decision 2026-12-12): the service takes it only from the `-z` parse of `git config list --show-scope --show-origin`. It uses the first `remote.<name>.*` entry, in Git order, that is not in the repository configuration file. Scope `local` gives `include`. Scope `global`, `system`, or `worktree` gives that scope when the `git config list --no-includes --show-scope --show-origin -z` listing holds the same scope and origin, else `include`. That listing has every file of each scope itself, both global files included, and no included file (probe on Git 2.56). Other scopes give `other`. The URL never decides it.
- Busy mark on a remote row (user decision 2026-12-12): the row spinner stays as the 001 plan.md "Motion" sixth part. Under `prefers-reduced-motion: reduce` it is a static mark. Forced colors keep it through `currentColor`. The visible text "Changing <name>…" stays. Only the busy remote row shows the mark: the Prune line "Checking <remote>…" shows its text with no spinner. This replaces the text pack proposal of a static mark only.

Texts approved on 2026-12-14 (user decision 2026-12-14):

- Key file pick refused because the remote changed during the pick (approved 2026-12-14): "The remote changed while the file picker was open. Choose the key file again." It shows in the Settings page "SSH" for a 003 `chooseSyncPath` pick with target `remoteKey` that ends `rejected` with `UNKNOWN_TARGET`. Contract Δ5 (note of 2026-12-12) makes this move check the only `UNKNOWN_TARGET` of that pick. Another `UNKNOWN_TARGET` keeps the 004 text "The setting did not change: <code>.".

Wording open (2026-12-11): the mockup marks these texts but draws no wording. The approval cannot cover them. They need wording and approval before the frontend tasks that show them are ticked: the busy reason and the read error heading for T019 and T020, the other five for T021 and T022. Approved (2026-12-11, late batch): the user approved the wording of all seven texts. "Texts approved with the wording pack" above holds each text. No text of this list stays open:

- The busy reason while another Arbareto operation runs. The board asks whether the 001 busy text applies. → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The read error heading above the bounded Git output. → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The Rename progress text past the 001 stall bound (FR-017). → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The cancelled Rename result text (FR-017). → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The Prune applying state. → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The Prune check failure. The board asks whether the 003 network failure texts apply. → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".
- The cancelled Prune check result ("nothing deleted"). → approved 2026-12-11 (late batch), see "Texts approved with the wording pack".

Approved 2026-12-26 (user decision): these texts (T045, T046, T048).

- Rename refusal `remote-name-case`: "This file system can treat both names as the same name. Rename the remote to a temporary name first, then to <name>."
- Rename refusal `remote-refs-exist`: "Existing remote-tracking branches can conflict with this name. Select another name."
- Prune that Git did not finish, above the bounded Git output: "Git did not finish. <n> of <m> branches are gone."

Approved 2026-12-26 (user decision): these texts are in the code (T049).

- Scope `system`: "The system Git configuration still names this remote as the default push remote. Arbareto does not change it."
- Scope `worktree`: "The worktree Git configuration still names this remote as the default push remote. Arbareto does not change it."

## UI states

- Page: loading (no rows, "Reading remotes…"), ready, empty, over bound, read error (bounded output and Retry), busy (actions unavailable with the busy reason; list stays).
- Row: editable, read-only with reason, current form open (one inline form per page), action running (spinner and accessible "Changing <name>…"), refused (inline reason under the row).
- Prune: checking, empty, confirmation, applying, done, stale, refused, failed, cancelled.
- Remove: confirmation, running, done (row goes, status bar text "Removed remote <name>."), refused, failed.

## Budgets

Decision 2026-12-11 (main session, technical default under the user's delegation, constitution VII). Feature 003 takes the 001 rows the same way (003 plan.md row VII, 003 tasks.md T076). These budgets are fixed before T025 runs.

Packaged Windows build on the reference host. B5 to B10 apply during each SC-008 workload: the page open with 20 remotes and 10,000 remote-tracking branches, Add, Change URL, the default push remote, Rename, and the Prune check. "001 row" means the row of that name in 001 plan.md "Measurements and budgets".

| ID | Measure | Budget |
|---|---|---|
| B1 | Page open, warm | at most 200 ms (SC-008) |
| B2 | Add, Change URL, default push remote, warm | at most 300 ms (SC-008) |
| B3 | Cold run of B1 and B2 | at most 2 times the warm budget |
| B4 | Rename, Prune check | recorded only (SC-008) |
| B5 | Input latency | 001 SC-005 and 001 row "Input acknowledgement": p95 at most 100 ms for each action class |
| B6 | UI stalls | 001 SC-005 and 001 row "UI stalls": no input waits more than 500 ms for its first visible response; no renderer main-thread task runs longer than 500 ms |
| B7 | Active memory | 001 row "Active memory": peak private bytes of the owned process set at most 1 GiB, short-lived process peaks included |
| B8 | Idle memory | 001 row "Idle memory": p95 private bytes at most 500 MiB on M and 750 MiB on L. Decision 2026-12-11: base fixture M, so at most 500 MiB |
| B9 | Idle CPU | 001 row "Idle CPU": mean at most 1% of machine CPU over the 60-second idle interval |
| B10 | Active CPU | 001 row "Active CPU and package size": CPU-seconds and peak usage are reported; the 001 row sets no threshold |
| B11 | Sidebar `listRemotes` read (D14) | recorded only: Git process count, wall time of each process, and response bytes, as the 001 row "Git processes per read" records a read kind. The 001 rows "References after an open" and "Idle CPU" still apply. |

Open (2026-12-11): SC-008 names no M or L base fixture, so B8 has no selected ceiling. The base fixture needs a decision before T025 runs.

Decision 2026-12-11 (main session): the B8 base fixture is M, so the B8 limit is 500 MiB. The Remotes page reads only the Git configuration, the `git remote` list, and the `refs/remotes/` refs. This closes the open B8 item and unblocks T025.

A missed budget stays a failure unless an explicit product trade-off approves a changed target (constitution VII).

Release 0.1.8 (2026-12-20): 0.1.8 shipped 022 with no packaged measurement of B1 to B11 (T025, T029 open). The runs move to 0.1.9 (user decision 2026-12-20). They must close before the 0.1.9 release gate.
- 2026-12-26, T025 and T029, quiet PC, app copy `381ff44a26b4…` of 7f713d73, medians of 10. B1 is missed: 226.1 ms against 200 ms. B2 is missed against 300 ms: Add 1,289.6 ms, Change URL 1,220.5 ms, default push remote 1,221.3 ms.
- 2026-12-26, Same run. B3 is met for the page: 338.6 ms against 400 ms. B3 is missed for the three B2 actions: above 600 ms. B8 is missed: idle p95 593.7 MiB against 500 MiB. B4, recorded only: Rename 6,635.6 ms, Prune check 581.5 ms.
- 2026-12-26, Same run. B5, B6, B7, and B9 are met. Input p95 at most 16 ms, longest task 50 ms, peak 766.5 MiB, idle CPU 0.20%.
- 2026-12-26, Limit of the fixture: History refuses to load above 10,000 references. So the first run waited for History rows that cannot show. The test now waits for the limit text (e5b9a09d).

## Mockup needed

One batched board set for the user review (T002):

- **Remotes-List**: Settings page with three remotes (one redacted, one helper, one global read-only), default push mark, key file column.
- **Remotes-Forms**: Add, Change URL with sign-in data note, Rename inline forms, with refusal texts.
- **Remotes-Remove**: Remove confirmation with branch list and pushDefault notes.
- **Remotes-Prune**: checking, confirmation list, stale result.
- **Remotes-Sidebar**: References sidebar group and row context menus.

Done (2026-12-11): the five boards exist in the local scratch mockup `022-remotes.html`. The user approved them as recommended.

## Work packages

- **WP1** Mockup (T001, T002). Agent: frontend-implementer for the static HTML, user review.
- **WP2** Contracts and limits (T003 to T006). Agent: implementer.
- **WP3** Service list and changes (T007 to T014). Agent: implementer.
- **WP4** Service prune (T015 to T018). Agent: implementer-xhigh (atomic ref transaction and network path).
- **WP5** Frontend page, forms, confirmations, sidebar (T019 to T024). Agent: frontend-implementer.
- **WP6** Packaged Windows qualification and budgets (T025 to T030). Agent: scout for runs.
- **WP7** WSL (T031, T032).
- **WP8** Review and doc pass (T033 to T041).

## Project Structure

### Documentation (this feature)

```text
specs/022-remotes-management/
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
src/contracts/          envelope.ts (listRemotes, workbench and sync actions), limits.ts (D6), errors.ts (codes)
src/git-service/        remotes.ts (new: list, change), remotes-prune.ts (new)
src/frontend/settings/  RemotesPage.tsx (new), SettingsView.tsx (page entry), remote-texts.ts (new: read-only reasons, item reasons)
src/frontend/state/     workbench.ts (D14 read, D16 start)
src/frontend/app/       Workbench.tsx (D14 triggers, sidebar props)
src/frontend/refs/      ReferencesSidebar.tsx (menus)
tests/contracts/        remotes-contract.test.ts
tests/git/              remotes.test.ts, remotes-prune.test.ts
tests/windows/          remotes-packaged.test.ts, remotes-perf.test.ts
tests/wsl/              remotes-wsl.test.ts
```

**Structure Decision**: Keep the existing service, contracts, and frontend split. New service files sit beside `remote-delete.ts` and `sync-commands.ts`, and reuse `trust.ts` parsing, `redactUrlUserInfo`, and the 003 network runner.

## Complexity Tracking

None.
