# Implementation Plan: File menu: tools and OS actions

**Branch**: `013-file-menu-tools` | **Date**: 2026-11-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/013-file-menu-tools/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: boards 10 to 15 on the 012 mockup canvas (canvas version 1796930702-de73). The user approved the mockup on 2026-12-10 (task T003, spec Clarifications). The D11 menus and keys and each D12 text that a board draws are final. D12 marks each drawn text with its board. The other D12 texts stay plan proposals ("Open items").

## Summary

The History commit file list gets the remaining Git Extensions file-menu items that the user put into 013. F3 opens the configured diff tool. Open, Open with…, and Edit start Windows programs for the working file or for a private copy of this commit's version. Save as writes versions to disk. Rename / move and Stop tracking change the index and, for a rename, move the working file. Copy path(s), Show in Explorer, Blame, Find file…, and Sort and group by complete the menu. The Commit view gets F3, F4, Shift+F4, and Ctrl+Shift+F4.

Three core choices drive the design (research R6):
- `git difftool` always gets `--tool=<name>`, so Git never guesses a tool (R3 B2, B3).
- Open and Edit use `ShellExecuteExW` or `SHOpenWithDialog` only after the trust action `open`, a reveal-style path walk, and an `AssocIsDangerous` check (R2 A1).
- Rename and Stop tracking reuse the 008/012 index candidate publication. Git never rewrites a working file.

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun `1.4.4` (exact, `packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package. No new crate is planned. The `windows` crate may need more features for `IFileSaveDialog`, `SHOpenWithDialog`, `AssocIsDangerous`, and `AssocQueryStringW`. T036 found that the listed features cover every call. `Cargo.lock` is unchanged (research.md R8). Git commands: `difftool`, `diff --quiet`, `cat-file --filters`, `ls-files --stage -z`, `update-index -z --index-info`, and the 008 index publication.

**Storage**: Revision copies in `<service cwd>/revisions/<sessionId>/<uuid>/<name>` (D6). The pane order setting stays with the pane layout (D10). The index changes only through the owned lock and the 008 publication.

**Testing**: Bun tests in real disposable repositories with a stub diff tool and Git oracles (`tests/git`). Contract and DOM tests (`tests/contracts`, `tests/vectors`). Cargo unit tests with fakes for every Win32 call. Packaged tests through an app-folder copy (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: The budgets in "Budgets" below. The user approved them as proposed on 2026-11-26 (constitution VII, task T065).

**Constraints**: The renderer sends IDs only, never a path, a tool name, or a command (spec FR-002). No log holds file content (spec FR-004). Every outcome comes from an exit code that the Git documentation defines, a machine-readable Git output, an OS fact, or a fresh read. Windows code stays in `src-tauri/src/` and `tests/windows/`; shared TypeScript holds no Win32 FFI.

**Scale/Scope**: At most 10 diff tools per action, 1,000 files per save, 512 MiB per version, and 2 GiB per save (proposals). Rename and Stop tracking act on one file.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.0.1 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-10-24", before research and again after Phase 1. Row VI was checked again against version 4.1.0 (Last Amended 2026-11-28) after the 012 merge.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Rename binds the source entry, the working-file identity, and its digest. It publishes the index atomically and moves the file with a non-replacing rename on the verified handle (D8). Stop tracking needs an index entry equal to HEAD, so no staged content gets lost (D9). Save as refuses every target inside the repository, writes beside the target, and replaces it only after a complete write (D7). A fresh read decides each outcome. Index publications keep the 008 `index-change-hook` refusal (note N-1). Stop tracking is not destructive: it needs an index entry equal to HEAD, keeps the working file, and `git add` restores the entry. The user reviews this default (spec "Defaults chosen"). | Pass, notes N-1, N-3 |
| II. TypeScript/Bun | Tool resolution, arguments, trust, revision streaming, save layout, and the rename and stop-tracking reviews are TypeScript. Rust holds only the Win32 calls (open, Open with, save dialog), the path walk, the Save as folder check and file writes, the handle rename, and the cleanup (D5, D7, D8). | Pass |
| III. Validated boundaries | Three new public operations and two workbench actions with zod schemas (contract Δ1 to Δ3). The renderer sends a listing ID, file IDs, a variant, a version, and a verb. The service resolves every path. The save target comes from the shell's own dialog. Each process has a bound and Cancel. | Pass |
| IV. Real Git verification | Every story test runs in a real disposable repository with a stub diff tool or Git's own commands as the oracle (D14). Refusal fixtures assert an unchanged index digest and unchanged working bytes. | Pass |
| V. Untrusted repositories | Two new trust classes, `difftool` and `revision`, and the new trust action `open` (D4). A repository-set tool, filter, `diff.<x>.command`, or `core.fsmonitor` asks first. Open, Open with…, Edit, and the version items follow the trust v2 state: they ask when the repository is untrusted or changed. The `difftool` environment policy strips `GIT_DIFFTOOL_EXTCMD` and the other overrides. Unsafe file types never open through the default verb (D5). File names and paths show as plain text. | Pass, note N-2 |
| VI. Platform evidence | Packaged Windows tests for the keys, menus, dialogs, process ends, and budgets, through an app-folder copy, so the installed package stays (WP6). WSL tests on `Ubuntu-26.04` (WP7). Each unverified item of research R7 has a probe task. Every plan D11 key acts only on a non-editable focus: the History file list (`commitFileList`: F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, B), the History diff body and the comparison body (`diff`: F3), the Commit-view changes list (`changesList`) and the staged list (`stagedList`: F3, F4, Shift+F4, Ctrl+Shift+F4). T068 takes the constitution 4.1.0 VI record through CDP on the app-folder copy. For each focus, the record has its own line that `Input.imeSetComposition` starts no composition. For each key on each focus where its handler acts, the record has its own line that the key arrives with `isComposing` false. The record cites the engine source. | Pass (the T068 IME record of 2026-12-12, research R7 IME row; recorded 2026-12-14). Take the record again when the WebView2 major version changes. |
| VII. Accessible and measured | Every new item has a label, a tooltip with its key, an accessible name, visible focus, and a stated reason when unavailable. Submenus work with the keyboard (D11). The user approved the budgets below as proposed on 2026-11-26 (WP0 task T065). T069 measures them on the packaged build and records the CPU seconds and the process-tree private bytes with no budget. It records the first run after start (cold) apart from the later runs (warm). 0.1.7 has a release waiver for the T069 misses on app copy c4 ("Budgets", Release 0.1.7), and 0.1.8 has one for B6 and B8 ("Budgets", Release 0.1.8). | Not verified (v0.1.8). Note (2026-12-20): the T068 text-size, contrast, and real-input parts and T075 did not run. The SC-012 text-size checks were skipped in 0.1.8, and no waiver covers them. B6 and B8 are waived (Release 0.1.8, and Release 0.1.9 of 2026-12-29). Open: T068, T075, T110, T115. Target of T068, T110, and T115: the next version. T075 has no target. |
| VIII. Locked dependencies | No new package and no new crate are planned. A `windows` crate feature change regenerates `Cargo.lock` in the same change (T036). | Pass (T036) |
| IX. One planning process | All artifacts stay in `specs/013-file-menu-tools`. The contract lists only deltas. The earlier specs get short "Superseded in part by 013" notes (D15). | Pass |

Notes from the second check:
- **N-1 (I, hooks)**: Rename and Stop tracking run `update-index` on a candidate index. Only `update-index` has a hook (`post-index-change`). The 008 eligibility refuses when that hook exists (`index-change-hook`), so no hook is skipped. `git difftool`, `git diff --quiet`, and `cat-file --filters` run no hook.
- **N-2 (V, edit verb)**: Edit stays available for types that Windows marks as unsafe, because their edit verb opens an editor. Probe P5 (T008, research.md R8) showed this on the reference PC: `.bat`, `.cmd`, `.js`, and `.vbs` open Notepad, and `.ps1` opens PowerShell ISE. `.exe`, `.lnk`, `.url`, `.hta`, and `.msi` have no edit verb. Edit can still start any program that a type registers as its edit verb, so Edit is in the trust action `open` (D4, spec M6).
- **N-3 (I, Save as)**: Save as refuses every target inside the worktree root, the Git directory, or the common directory with `in-repository` (user answer of 2026-11-25). So Save as never replaces a working file or a Git file, and it needs no 008 identity checks. The one known limit is a loopback alias that the user picks on purpose (D7).
- **N-4 (Delivery Gates)**: safety tests (SC-002 to SC-008), trust boundaries (SC-003), accessibility (SC-012), budgets (SC-010), and platform qualification (WP6, WP7) are defined here. Task T074 is the independent review.

- **N-5 (VI, packaged IME)**: Constitution 4.1.0 VI sets the IME evidence for a shortcut on a non-editable focus. Every plan D11 key acts only on a non-editable focus: the History file list (`commitFileList`: F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, B), the History diff body and the comparison body (`diff`: F3), the Commit-view changes list (`changesList`) and the staged list (`stagedList`: F3, F4, Shift+F4, Ctrl+Shift+F4). Their evidence is the T068 CDP record and the cited engine source. For each focus, the record has its own line that `Input.imeSetComposition` starts no composition. For each key on each focus where its handler acts, the record has its own line that the key arrives with `isComposing` false. Research R7 (IME row) holds the record; the engine source is the Chromium source that 012 research R8 cites for T045. No IME guard code and no control mutation are needed; T075 runs no mutation 8. When the harness cannot take the record, T068 stops and asks the user, and does not skip silently. Row VI stays open until the record exists. Update 2026-12-14: the record exists (2026-12-12 G1 gate, research R7 IME row), so row VI passes. Editable fields keep the full rule.

Row VI passed on 2026-12-12 with the T068 IME record (research R7 IME row, recorded 2026-12-14). No row VI violation stays open. Row VII stays "Pass after T068 and T069 run in T075": the 2026-12-12 perf run shows the waived budget misses of T102 (research R8, 2026-12-14).

## Project Structure

### Documentation (this feature)

```text
specs/013-file-menu-tools/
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
src/contracts/        operations.ts, envelope.ts, channel.ts, limits.ts, errors.ts, git-environment.json, wsl-process.json, wsl-route.ts, schemas/ (WP1, WP2, WP7)
src/git-service/      file-tools.ts (new), trust.ts, commands.ts, git-runner.ts, session.ts, native-runner.ts (WP2); file-move.ts (new), revert.ts, workbench-review.ts (WP3)
src-tauri/src/        ipc.rs (WP1); open_file.rs (new), save_as.rs (new), dialogs.rs, service.rs, lib.rs, close.rs, process_requests.rs (the Save as frames, their worker, the diff tool count), schema.rs (the Save as reply encoders), file_replace.rs (shared rename and error helpers) (WP4a); process_requests.rs, file_replace.rs, git_env.rs, schema.rs (reply encoders), settings.rs (`take_mutex`, `release_mutex`), service.rs (the session hold and the shell-start cleanup calls) (WP4b); wsl.rs (WP7)
src/frontend/         keyboard/shortcuts.ts, components/action-menu.tsx, history/file-menu.ts (new) (WP5a); history/CommitChanges.tsx, history/RenameDialog.tsx (new), history/file-tools-text.ts (new), changes/ChangesPane.tsx, app/Workbench.tsx, trust/ask.ts (WP5b)
tests/contracts/      file-tools-contract.test.ts, shortcuts-013.test.ts, action-menu-submenu.test.tsx, file-menu.test.ts, file-tools-menus.test.tsx, rename-dialog.test.tsx, wsl-route.test.ts
tests/git/            file-tools-{facts,difftool,resolve,trust,revision,save,paths}.test.ts, file-move.test.ts
tests/windows/        file-tools-{facts,packaged,perf}.test.ts, cdp.ts (changed)
tests/wsl/            file-tools-{facts,wsl}.test.ts
```

**Structure Decision**: The existing layout stays. New modules: `file-tools.ts` and `file-move.ts` in the service, `open_file.rs` and `save_as.rs` in the shell, and `file-menu.ts`, `file-tools-text.ts`, and `RenameDialog.tsx` in the renderer.

## Design

### Steps (riskiest proof first)

1. WP0 runs the Git and Windows probes before any code depends on them. P1 to P5 and P8 to P10 ran on Windows on 2026-11-25 as scratch scripts (research.md R8). Their tracked tests are green: T013 for the Git probes on Windows and in `Ubuntu-26.04`, T008 for P5, and T079 for P11 (research.md R8, 2026-11-27). P6 (T009) stays unverified; the user waived it 2026-12-01. P7 (T066) has a CDP record on an app-folder copy; real keyboard input stays unverified (research.md R7 P7). The user fixed the budgets in WP0 on 2026-11-26 (T065).
2. WP2 proves the difftool arguments and the "no tool, no diff tool process" rule with the stub tool: the stub log stays empty.
3. WP3 proves the rename and stop-tracking publications against Git's index bytes.
4. WP4a and WP4b prove the Win32 guards with fakes before the packaged tests.
5. WP5a and WP5b build the UI after the mockup review (T003).

### D1 Contracts

- New public operations: `openDifftool`, `openFile`, and `saveFiles`. `saveFiles` is native-first and joins `NATIVE_FIRST`.
- The `revealPath` payload becomes a union: `{entryId}` or `{source: {changesId, fileId}}`, each with `folder?`.
- New workbench actions `rename-file` and `stop-tracking` (`MutationKind` `workbench`, trust null).
- New private frames `shellOpen` and `fileMove`, plus a WSL move script.
- `EnvironmentPolicy` gains `difftool` (`channel.ts:250`, `git-environment.json`, `wsl-process.json`, the Rust `policy_fits`).
- Trust classes `difftool` and `revision`, and the trust action `open`: `ProgramKey`, `approvalRequired`, `TRUST_ACTIONS`, `trust/ask.ts`, and the `dialogs.rs` text.
- Limits (proposals): `DIFFTOOL_FILES_PER_ACTION` 10, `REVISION_FILE_BYTES` 512 MiB, `SAVE_FILES_PER_ACTION` 1,000, `SAVE_TOTAL_BYTES` 2 GiB.
- The refusal reasons of data-model §8.

### D2 Difftool resolution

Tool resolution mirrors `git-mergetool--lib` (Git 2.56.0.windows.2):
- Keys in this order: `diff.guitool`, `merge.guitool`, `diff.tool`, `merge.tool` (`get_configured_merge_tool`, lib:438-475).
- In each key, the last entry wins. An empty value skips to the next key (lib:461).
- An inexact entry refuses `unreadable` (the `resolve.ts:86` precedent).
- A name with `/` or `\`, the names `.` and `..`, or a name that fails `isComponent` refuses `difftool-name` (`resolve.ts:88-90`). This also blocks device names.
- No name refuses `no-difftool`.

A name is usable when it matches one of Git's `setup_tool` branches (lib:245-257):
- `difftool.<name>.cmd` is not empty (`get_merge_tool_cmd`, lib:283-292); or
- `<exec-path>/mergetools/<name>` or `<exec-path>/mergetools/<name without its last digit>` (for `bc3`) is a regular file.
- Else the action refuses `unknown-difftool`.

This matches the 004 presets (`presets.ts:6-31`; 004 R21 F24). The exec path comes from the installation probe (`git-installation.ts:189`). WSL runs `test -f "$(git --exec-path)/mergetools/<name>"` in the distro through the `wslFiles` mode `tool` (T072), as `git-mergetool--lib` does.

The real safety comes from `--tool`: with `GIT_DIFF_TOOL` set, the helper skips the guess (helper:69-76) and exits before a launch when `initialize_merge_tool` fails (helper:88). Probe P2 (T005, research.md R8) confirmed this: `--tool=nosuch` and `--tool=tortoisemerge` launched no tool: Git exited 128, the stub log stayed empty, and the Windows Job counted 16 and 19 processes against 38 for the stub control (research.md R7). The Job gives counts, not image names, so "no process other than Git and its helper starts" stays unverified. `tortoisemerge` passes the exec-path check, because its `mergetools` file exists, but Git refuses it as a diff tool. Arbareto shows that error as text (`GIT_FAILED`). A Git exit other than 0 shows its `outputTail` as text and is never classified.

### D3 Difftool arguments and launch

Every argument array starts with the prefix `--no-lazy-fetch --no-optional-locks --literal-pathspecs` (`commands.ts:7-9`). `<base>` = `Listing.base` (the empty tree for a root; `commit-changes.ts:306-319`). `-M -l1000` is the listing rule (`commands.ts:270-271`).

| Variant | Arguments after the prefix | Refusals |
|---|---|---|
| Parent → this commit (F3) | `difftool --tool=<n> --no-prompt -M -l1000 <base> <oid> -- <path> [<oldPath>]` | shallow, submodule, link, type-changed |
| This commit → working file (Shift+Alt+F3) | `difftool --tool=<n> --no-prompt -M -l1000 <oid> -- <path>` | deleted, submodule, link, type-changed |
| Parent → working file (Alt+F3) | `difftool --tool=<n> --no-prompt -M -l1000 <base> -- <path> [<oldPath>]` | added, shallow, submodule, link, type-changed. Probe P4 (T007) confirmed the rename pairing: one call, LOCAL = the old blob, REMOTE = the working file. |
| Commit view, unstaged row | `difftool --tool=<n> --no-prompt -- <path>` | untracked, conflicted, submodule, link, type-changed |
| Commit view, staged row | `difftool --tool=<n> --no-prompt --cached -M -l1000 -- <path> [<origPath>]` | conflicted, submodule, link, type-changed |

More rules:
- Added and deleted sides pass Git's literal `/dev/null` side (R3 B5). They stay enabled.
- Windows path names (005 contract Δ3, spec FR-060): on the native Windows route, every path of the argument array, old paths included, passes `windowsPathspecRefusal` (`pathspecRefused`, `file-tools.ts`) after the row refusals and before any Git process. A refused path gives `path`.
- The two working variants first run `diff --quiet --no-ext-diff --no-textconv -M -l1000 <rev> -- <paths>`. Exit 0 refuses `no-difference`. Exit 1 launches. Any other exit gives `GIT_FAILED` (`git-diff(1)` `--exit-code`/`--quiet`). Probe P3 (T006) confirmed that Git runs the clean filter here and exits 0 when the cleaned working file equals the blob. So the clean filter is in the trust class `difftool`.
- A type-changed row gives one helper call with the link target text as one side (probe P9, T011). The variants refuse it.
- Git exits 0 when the tool exits 1. Arbareto does not pass `--trust-exit-code` (probe P10, T012), so a tool exit is not a Git failure. A child exit other than 0 is therefore a Git failure.
- Result with several files (main-session decision of 2026-11-27): when any child exits other than 0, the result is `GIT_FAILED`. It carries the `outputTail` of the first failing child in file order. When all children exit 0, the result is `{exits}`.
- For a row that is not renamed, MERGED, and REMOTE in the working variants, is the real working file (R3 B6). A tool save edits the working tree, and the watcher refreshes the view.
- Renamed rows (main-session decision of 2026-11-27): every variant keeps the rename pairing. For a renamed row, Git passes MERGED as the old path (R3 B1 for commit to commit, probe P4 for "Parent → working file"). In P4, that path is absent in the working tree. The staged Commit-view row is not probed; T018 records its MERGED value. REMOTE (working variants) or LOCAL and REMOTE carry the content. A tool command that writes `$MERGED` for a renamed row writes the old path, because Git's difftool works that way. Arbareto writes nothing there and does not refuse the row.

Process lane:
- `openDifftool` is a registered operation outside the read scheduler (like `revealPath`, `session.ts:683-710`) and outside the workbench lock.
- One `git difftool` process per file, all in the operation's single Job. Cap: `DIFFTOOL_FILES_PER_ACTION` = 10.
- stdin is a closed pipe and `CeilingLimits` apply (4 h), as for `mergetool`: the TypeScript checks at `git-runner.ts:484` and `:487`, and the Rust `Limits::Ceiling` pairing in `run_limits` (`process_requests.rs`) admit `difftool` beside `mergetool` (T025, T044, T048). At the ceiling, the Job ends, and the status region shows the 4-hour text of D12 (spec FR-018).
- The operation ends when all children exit. The status region shows "<n> diff tools open" with Close, which cancels the Job.
- When `openDifftool` ends in any state, the renderer runs the fresh workspace status read. A tool can change the working file through REMOTE or MERGED (R3 B6), also after Cancel, a failure, or the ceiling.
- At app close, `close_all` kills the Job (`jobs.rs:786-790`; 001 SC-008). The close prompt names the open diff tools (main-session decision M2). When only diff tools are open, its buttons are "Close tools and exit" and "Stay open", and "Stay open" is the default (user answer of 2026-11-25). When a mutation also runs, the existing mutation prompt keeps its buttons "Interrupt and close" and "Stay open" and adds the line "<n> diff tools are open. Save your changes in them first." (spec FR-019).
- The close prompt count (main-session default of 2026-11-29, accepted by the user 2026-12-01): the shell counts its own `git difftool` child processes, the `run` requests with the `difftool` policy, from the process start to its exit (`close.rs` `Running`). These are OS process facts. A service exit clears the count.

### D4 Trust classes and environment policy

Trust class `difftool` (a new `ProgramKey` flag, `trust.ts:346-358`) covers:
- `diff.guitool`, `merge.guitool`, `diff.tool`, and `merge.tool` (form direct);
- `difftool.<x>.cmd` (toolcmd) and `difftool.<x>.path` (direct);
- `mergetool.<x>.cmd` and `mergetool.<x>.path` (the lib falls back to them, lib:283-292, :487-490);
- `filter.<x>.clean`, `process`, and `smudge` (smudge runs, R3 B4; clean runs on working sides);
- `core.fsmonitor`;
- `diff.<x>.command`. Probe P1 (T004) confirmed that Git runs it in place of the named tool when a `diff=<x>` attribute applies.

Trust class `revision` covers `filter.<x>.smudge` and `filter.<x>.process` only, for "Open this version" and Save as.

Trust action `open` (spec FR-059, user answer of 2026-11-25) covers Open working file, Open working file with…, Edit working file (main-session decision M6), Open this version, and Open this version with… in the History file list, and Edit file, Open file, and Open file with… on Commit-view rows (`{entryId}` source). It depends on no configuration key. It follows the trust v2 state through the existing `gate` (`trust.ts:1758-1770`): a stored or a session approval acts without a prompt; the states `untrusted` and `changed` ask before the service sends `shellOpen` (`TRUST_REQUIRED`, `TRUST_CHANGED`); a listing with `inputLimited` never passes and refuses with the existing trust text, and nothing starts. The `dangerous` check of D5 still runs. Dialog line: "Arbareto opens files of this repository with their Windows programs." (approved with board 14 on 2026-12-10). For a version item, the service asks `revision` and `open` in one prompt when both apply.

Also: extend `valueShown` (`trust.ts:283-297`); add `TrustAction` `difftool`, `revision`, and `open`, and `approvalRequired.difftool`/`revision`/`open`. Dialog text: "Git runs them when you open a diff tool." for `difftool`, and "Git runs them when it writes a file version." for `revision`. Approval is repository-wide in trust v2 (`trust.ts:1759-1769`; 004 plan.md:318-319), so no policy-version bump is needed.

Environment policy `difftool` (`contracts/git-environment.json`):
- It equals `mergetool` (`GIT_EDITOR=:`, `GIT_TERMINAL_PROMPT=0`), plus `removePrefixes` `GIT_DIFFTOOL_` and `remove` `GIT_DIFF_TOOL`, `GIT_MERGETOOL_GUI`, and `GIT_EXTERNAL_DIFF`. `GIT_DIFFTOOL_EXTCMD` replaces the tool (helper:25). Probe P8 (T010) confirmed this: Git ran the `EXTCMD` program with two arguments, and the named tool did not run.
- Admit the policy in `CONTEXT_POLICIES.registeredOperation` (`git-runner.ts:389-398`) and in the Rust `policy_fits`.

### D5 Open, Open with…, and Edit

Guards:
- The service applies the trust action `open` (D4) before it sends `shellOpen`.
- The service checks the working path of a Git listing by route before any process or shell frame (`listingParts`, contract Δ7). On a WSL route, a component that fails the channel `Component` schema, or a path without an exact UNC form (`wslIdentityPath`), gives `WORKBENCH_UNAVAILABLE` with reason `path`. Windows reaches WSL files through UNC paths, so `aux` and a name that ends in a dot refuse there too (main-session decision of 2026-11-30, T086; accepted by the user 2026-12-01). On the native Windows route, a component that fails the channel `Component` schema gives `UNKNOWN_TARGET` with reason `path`.
- The shell walks the path as reveal does (`ProcessRequests::reveal` and `walk_entry` in `process_requests.rs`, `file_facts::below`, the no-reparse walk). It refuses a link in the final component with `link` (reveal accepts one), a name-surrogate reparse point at a folder component with `path` (the walk opens each folder without following a reparse point; see the link comment in `ProcessRequests::reveal`), a folder, and an absent path (spec FR-026).
- The walk classifies a reparse point by the `NAME_SURROGATE` bit of its tag (`file_facts.rs:1277`). A name-surrogate tag gives a link fact. Other tags, such as a OneDrive placeholder or a WOF-compressed file, are not refused for their tag. At the final component they get the fact of their type (`file_facts.rs:1280-1297`). At a folder component where the open stops, the walk gives `Other` (`file_facts.rs:1281`), and `shellOpen` refuses `path`, as reveal refuses a non-file fact (the fact mapping in `ProcessRequests::reveal`). Spec FR-026 makes this rule binding. P11 (T079) records whether a OneDrive placeholder folder stops the walk ("Open items"). On WSL, a Linux name without an exact UNC form refuses `path` (`wslIdentityPath`, `wsl-route.ts:69-74`).
- Open and Open with…, for the working file and for the version copy: `AssocIsDangerous(PathFindExtensionW(name))` TRUE refuses `dangerous` before any launch. Open with… gets the same check, because its dialog preselects the default handler. The reason code is `dangerous` in both cases. The renderer picks the D12 text by the `version` of the request (spec FR-024).
- `ShellExecuteExW` runs with `lpVerb` NULL (the default verb), `SEE_MASK_NOASYNC`, the main-window HWND, and `lpDirectory` NULL. It never passes the repository folder and never sets `SEE_MASK_NOZONECHECKS`. It runs on a new STA thread (the `links.rs:52-59` pattern).
- Open with…: `SHOpenWithDialog(hwnd, {file, OAIF_EXEC})`.
- Edit (F4): `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")`. `S_OK` launches with the verb "edit". Any other HRESULT refuses `no-edit-verb`, and the reason names "Open with…". Probe P5 recorded `0x80070483` for a missing verb on the reference PC (U3); the rule needs only `S_OK`. There is no automatic fallback. The check runs at activation. Edit is allowed for dangerous types, because the edit verb opens an editor (P5, T008; note N-2).
- No Mark of the Web and no `IAttachmentExecute` (research R6.5).
- A canceled dialog or zone prompt answers `canceled`. P6 (T009) probes only the Open with Cancel code. T037 maps `HRESULT_FROM_WIN32(ERROR_CANCELLED)` to `canceled` and every other failure HRESULT to `failed{hresult}`; the Cancel value stays unverified for `SHOpenWithDialog` (research R7 P6). The zone-prompt Cancel code stays unverified (research R7), and T037 and T040 test it through fakes.

Contract:
- Public `openFile {repositoryId, source: {changesId, fileId} | {entryId}, version: "working" | "revision", verb: "open" | "openWith" | "edit"}`. Edit only on `working`. The service resolves the path. The renderer never sends one.
- Private `shellOpen {operationId, repositoryId?, path, verb}` with the root at the worktree or at the revisions folder. Replies: `opened`, `canceled`, `absent`, `refused{reason: link | folder | dangerous | no-edit-verb | path}`, `failed{hresult}`.
- Win32 lives in a new `src-tauri/src/open_file.rs` behind an injectable trait (as `RevealShow` in `process_requests.rs`, and `dialogs::Native`, `dialogs.rs:120-137`). WP4b gives `shellOpen` the hook `ShellLaunch`; T040 registers it through `ProcessRequests::set_shell_launch`.

### D6 Revision copies ("Open this version")

- Location: `<service cwd>/revisions/<sessionId>/<uuid>/<name>`. The service cwd is the launch folder (`main.ts:19`).
- Name: the last component of the entry path, as strict UTF-8, checked by the native `isComponent` rule (001 operations.md:953-958). A failure refuses `name`.
- Bytes: `cat-file --filters --path=<path> <blob>` (`blobFilterProofArgs`, `commands.ts:446-447`) under the `read` policy, gated by trust class `revision`. The output streams into a file opened with `wx`.
- Size: `REVISION_FILE_BYTES` (512 MiB). Above it, `OUTPUT_LIMIT`, and the partial file is removed.
- Refused rows: deleted, submodule, link.
- Windows path names (005 contract Δ3, spec FR-060): the `name` check comes first. On the native Windows route, a valid name then passes `pathspecRefused` on the whole path before `cat-file`, else `path`.
- Cleanup: at shell start, the shell tries a named mutex per `<sessionId>` (`settings::take_mutex`; mutex name `Local\Arbareto-revisions-<sessionId>`, data-model §5). When it gets the mutex, the session is dead, and its folder goes. There is no cleanup at exit. `ProcessRequests::set_session` holds the mutex of the running session from the handshake (`Service::open_session`) to the next service exit. `Service::start` runs `ProcessRequests::remove_ended_revisions` on a new thread that starts before the first handshake.

### D7 Save as… (Ctrl+S)

- Native-first operation `saveFiles {repositoryId, changesId, fileIds, defaultName?}`. The shell's prepare step shows the dialog itself (the `service.rs:661-697` pattern), so the renderer never sends a path.
- Repository check (user answer of 2026-11-25, spec FR-032), before any write:
  - The shell opens the chosen folder (for one file, the parent folder of the dialog target) with `FILE_FLAG_BACKUP_SEMANTICS` and without `FILE_FLAG_OPEN_REPARSE_POINT`, as the write would follow it (the `bootstrap::open` pattern, `bootstrap.rs:103-112`). It keeps this handle open until the action ends.
  - It opens the worktree root, the Git directory, and the common directory the same way. The service sends these three paths in the private `saveOpen.repository {worktreeRoot, gitDirectory, commonDirectory}` frame (`channel.ts` `SaveOpen`, contract Δ4). The forwarded request carries only `target` or `folder`. The renderer sends none of these paths.
  - Final-path rule (main-session decision of 2026-11-27, after P11): for the chosen-folder handle, the shell reads the normalized final path with `GetFinalPathNameByHandleW(FILE_NAME_NORMALIZED | VOLUME_NAME_GUID)`. When that read fails, it reads `FILE_NAME_NORMALIZED | VOLUME_NAME_DOS`. P11 (T079) showed that `VOLUME_NAME_GUID` fails with Win32 error 3 on a loopback SMB share (`\\localhost\<drive>$`) and on the WSL share, and that `VOLUME_NAME_DOS` gives the UNC form there (research R8). A share on a remote server is unverified.
  - For the repository folders, the shell reads both forms where each read succeeds. It compares the chosen folder with each repository folder only in the same form: GUID against GUID, DOS against DOS. A repository folder that has no form in common with the chosen folder counts as no match.
  - A match refuses `in-repository`: a repository final path equals the final path of the chosen folder, or is a prefix of it that ends at a component boundary. The compare is exact, by UTF-16 code units, on the paths that Windows returns.
  - `unreadable`, with the Save as text of D12: the shell cannot open the chosen folder or a repository folder, or it cannot read either form for one of them. For a WSL repository, D13 adds its own `unreadable` causes.
  - Known limit: a loopback alias of a local repository, such as a `\\localhost\C$\…` path, is not detected. Its DOS form is a UNC path, and the repository's DOS form is a drive path, so the forms do not match. The user picks that path on purpose in the dialog. The rule guards against an accidental overwrite (research R6.9, spec Assumptions).
  - Known limit (spec FR-032): Save as does not detect an unrelated repository inside the chosen folder, such as a sibling `x.git`. Git exits 128 for "not a git repository" and for "dubious ownership" (Git v2.55.0 `setup.c`, `usage.c`; research.md R8). Only the message text tells them apart, and that text is not a contract. The user accepted this limit on 2026-12-01.
  - A link or a junction is never refused as such. This replaces the earlier rule that refused a reparse point in the chain with `path`, and the earlier default "Save as may replace a working file" (note N-3).
  - One file: a new `Native::pick_save_file(name)`, an `IFileSaveDialog` with `FOS_OVERWRITEPROMPT|FOS_NOREADONLYRETURN|FOS_FORCEFILESYSTEM`, the name preset, and "All files".
  - Name preset (main-session decision of 2026-11-29; the T003 boards do not draw it, so it stays a proposal): the renderer payload gains the optional `defaultName` (1 to 255 UTF-16 units). The shell uses it only as the default name of the Save dialog of one file. It ignores a name that fails the component rule (`file_facts::is_component`: one component, no separator, no reserved name, bounded length), and the dialog then presets nothing. The written name is always the dialog result, and every check of this section still applies. The forwarded request never carries `defaultName`. The renderer side is WP5b (T063).
  - Several files: the existing `pick_titled_folder`.
  - Cancel answers `canceled` and forwards nothing.
- Who writes: the shell writes every saved file relative to the folder handle that it checked and kept open, with the relative `NtCreateFile` pattern (`file_facts::create_relative`, `file_facts.rs:788-811`, `OBJ_DONT_REPARSE`). The service only streams the bytes to the shell. T015 decided the frames (contract Δ4): `saveOpen`, `saveWrite` (at most 64 KiB per frame, acknowledged), and `saveClose`. The shell bounds each item by `REVISION_FILE_BYTES` and the action by `SAVE_TOTAL_BYTES`. On Cancel, the service sends `saveClose` with `cancel`.
- One file: the shell creates a sibling `.<uuid>.arbareto-save` below the kept handle with create-new, writes the streamed bytes, then renames it over the target (the dialog prompt was the consent). The temp name has a fixed length of 51 UTF-16 units, so every target name of up to 255 units saves (T092). Cancel or a failure removes the temp file, and the target stays unchanged.
- Several files: the layout is the paths below the longest common folder, by component. Every component of each target passes `isComponent`, else the action refuses `name` before any write. Any existing target refuses the whole action with `exists` and lists the targets before any write. Spec FR-032 for the layout (main-session decision of 2026-11-29): the layout names come from repository paths, so before any write the shell runs the D7 check on each existing folder that the no-reparse walk opens on the way to each target (final path against the worktree root, the Git directory, and the common directory, form against form). A match refuses the whole action with `in-repository`, and a folder without a readable form refuses `unreadable`. The walk passes an absent folder (`STATUS_OBJECT_NAME_NOT_FOUND` or `STATUS_OBJECT_PATH_NOT_FOUND`), because the write creates it. Any other failed open, for example a junction that the no-reparse walk does not follow, refuses `unreadable` (main-session decision of 2026-11-30, T089). So a layout such as `proj.git/hooks/pre-commit` never creates a file in a Git directory with another name. The shell writes through the no-reparse walk below the kept folder handle, with create-new, and creates folders. Each existing folder that the write opens passes the same check again, so the checked handle is the handle that the write uses. A match refuses that `saveWrite` with `in-repository` or `unreadable` (T089, contract Δ4; accepted by the user 2026-12-01). Cancel, a refusal, or a failure to create a file or a folder, removes every file and empty folder that this action created.
- The walk checks each layout path once per `saveOpen` (T093). A `cancel` of `saveOpen` or a `closeJob` stops the walk, and no `saveOpen` reply follows. The service then sends `saveClose cancel` and ends `canceled {removed}` (T093, contract Δ4; accepted by the user 2026-12-01).
- Bytes and trust as in D6: class `revision`, the component rule, and refusals for submodule, link, and deleted rows. A folder row never reaches the service: the History listing runs `diff-tree -r` without `-t`, and the view makes Save as unavailable on a folder row.
- Windows path names (005 contract Δ3, spec FR-060): `name` comes first, as for "Open this version". On the native Windows route, every item then passes `pathspecRefused` before `cat-file`, else `path`. This check alone decides for a one-file target and for a shared folder above the layout.
- Limits: `SAVE_FILES_PER_ACTION` 1,000; `REVISION_FILE_BYTES` 512 MiB per file; `SAVE_TOTAL_BYTES` 2 GiB.
- WSL: the bytes stream through the distro Git pipe.
- User decision 2026-12-11: Save as does not use `git cat-file --batch`. With `--filters`, the header gives the raw size, so the stream has no exact frame (research.md R8 "2026-12-11: 0.1.8 plan decisions", F1). Each item keeps one `cat-file --filters --path` process, and its exit ends the content.
- User decision 2026-12-11: Save as gets a status operation with Cancel in 0.1.8 (spec User Story 3 scenario 5, tasks.md T108). Other Git actions wait during a save. The renderer sends `cancel`, and the service ends `canceled {removed}` (contract Δ7).
- Main-session decision 2026-12-11 (delegated), T108: the busy line "Saving…" or "Saving <n> files…" shows from the key through the dialog (D12 "Busy line"). The shell forwards the request only after its dialog returns, with the same `requestId` (`src-tauri/src/ipc.rs`). So the service `accepted` progress event marks the dialog end and carries the `operationId` of Cancel. At that event, the status operation with Cancel takes over with the same text, and the busy line clears. A canceled dialog or a shell refusal sends no event, so the busy line clears at the response.
  - The service checks trust after `accepted`. A `TRUST_REQUIRED` or `TRUST_CHANGED` end removes the status operation while the trust request runs. The second request starts its own operation.
  - The status bar holds one operation. While an operation runs, Save as starts nothing, as the 004 plan.md D15 running rule does for a blocked key. Main-session note 2026-12-11: the menu item follows the same rule. It stays focusable, its tooltip and description give the running reason, and a click or a key sends nothing. Only a running operation blocks Save as, because Save as changes no repository state.
  - User decision 2026-12-14: an `exists` end of a save without Cancel goes to the pane status, because another operation holds the status bar. The pane status holds no list, so it shows "Some target files exist already. Arbareto wrote nothing." in place of the D12 `exists` text. The status area keeps the D12 text and the list in all other cases.
  - The service needed no change. Contract Δ4 and Δ7 already define the Cancel frames and the `canceled {removed}` and `canceled {saved}` results (research.md R8 F4).

### D8 Rename / move (F2)

Workbench action `rename-file {snapshotId, changesId, fileId, to: PathBytes}`, with `WORKBENCH_TRUST` null.

Review refusals:
- one stage-0 entry at the path, else `untracked`. The source read is `ls-files -z --stage -v -- <path> <to>` (`indexListing`, `history-revert.ts`). The fresh read of the run uses `indexEntriesOf` (`revert.ts`);
- mode 100644 or 100755, else `link` or `submodule`;
- no intent-to-add, assume-unchanged, or skip-worktree flag (`index-flag`). `ls-files -v` gives assume-unchanged and skip-worktree. Intent-to-add comes from the index bytes on the native route, because status shows it as `.A`, `DA`, `DD`, or `.D` and `ls-files -v` shows no tag (research R8). A WSL route reads no index bytes, so a status record of the row path without rename detection decides there (T085);
- no unmerged entry and no unfinished operation;
- the working source is a regular file, with its identity and digest bound (`factsOf` in `revert.ts` for the size and SHA-256, the shell `identity` walk for the file ID), else `absent` or `link`. A folder or another non-file source refuses `not-regular`;
- the target is strict UTF-8 (the payload schema refuses any other `to` with `INVALID_REQUEST`, contract Δ8, so the review never reaches it), every component passes `isComponent` (`target-name`), and the target differs from the source (`same-path`). The `isComponent` rule also applies to WSL renames, because Windows reaches the WSL files through UNC paths (main-session decision of 2026-11-25);
- `ls-files --stage -z -- <to>` lists no entry at the target or below it (`target-tracked`);
- the target's parent chain holds only directories (`target-folder`), and the target does not exist (`target-exists`). An absent parent folder refuses `target-folder`, because `fileMove` creates no folder;
- on Windows, a target that opens to the source's file ID refuses `case-only`;
- the row path takes the `revert.ts` `namesOf` check (012 R8, 005 contract Δ3). On a Windows host, `namesOf` applies `isWindowsComponent`, which refuses every name that `windowsPathspecRefusal` refuses. A failed check refuses `path` before any Git process.

Stated behaviour (main session, 2026-11-29, from the WP3 code):
- The memory checks (`path`, `target-name`, `same-path`) run before any Git process.
- A WSL route binds the WSL identity of the source (file-system ID and inode, from the identity probe) and its size. A source on another file system than the worktree root refuses `UNSUPPORTED_REPOSITORY`, because the move script links only within that file system (T072).
- The intent-to-add flag comes from the index bytes on the native route. A WSL route reads no index bytes, so the porcelain v2 record decides there for a path that `ls-files` lists at stage 0: X `D`, or Y `A` (`wt-status.c` and `diff-lib.c` of Git v2.55.0, research R8, T072, T082). A `.D` record is intent-to-add only when the HEAD tree holds no file at the path, or HEAD is unborn (`ls-tree -z --full-tree <HEAD> -- <path>`, T095). The record comes from a fresh `status --porcelain=v2 -z --no-renames -- <path>` read (`statusNoRenamesArgs`). The snapshot read detects renames, and a rename pair puts the source mode in `mI` (`.R`, `DR`), so it can miss the flag (T085). `--find-renames` wins over `--no-renames` (Git v2.55.0 `cmd_status`), so the read carries only `--no-renames`.
- A snapshot HEAD other than the HEAD of the review refuses `STALE_SELECTION` (D9 binds "equals HEAD" to the snapshot).
- A source with hard links, or a source whose disk name differs in letter case, is not refused. An absent target below a parent folder whose disk name differs in letter case is not refused either (research R8; accepted by the main session on 2026-12-11 under the delegated-decision rule).
- `rename-file` and `stop-tracking` take the 008 review refusals at the run (`FACT_REFUSALS`): a changed bound fact gives `STALE_REVIEW`, and `LOCKED` keeps its guidance.

Staged and unstaged changes move with the file, and the dialog says so.

Run:
1. `lockRefusal` (`revert.ts`), through the run's own observation.
2. The candidate gets `update-index -z --index-info` with the lines `0 <zero-oid>\t<old>` and `<mode> <oid>\t<new>`, through the 008 `prepareFiles` (`unstage`). An exit other than 0 gives `GIT_FAILED` with `outputTail` (spec FR-020, main-session decision M7). Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): Git's index update ignores a `.git` or protectNTFS target with exit 0 (research R8). The 008 candidate compare (`changedSet`) then refuses the publication, so the result is `GIT_FAILED` with the cause `verification` and no `outputTail`. Nothing is published, and the exit is never classified as `path`.
3. `publishIndexPart` (`revert.ts`), the publication part of `publishPart`. It reports the 008 phase `revert-index`.
4. The shell `fileMove` = `file_replace::check_move`, then `MoveChecked::rename`: one `rename_as` call with `FileRenameInformation` and no replace, on the verified source handle. A failure gives "The index moved. The file did not move: <reason>." The `<reason>` is the D12 text of the reply `target-exists`, `identity`, or `case-only`, or the HRESULT of `failed`. A generic shell refusal (the walk deadline, a WSL run without a record, `INVALID_REQUEST`) carries its 001 code when the fresh read shows the moved index and the file at the old path (main-session decision of 2026-11-30, T088; accepted by the user 2026-12-01). The shell sends `HRESULT_FROM_WIN32` of the `RtlNtStatusToDosError` code of the rename status.
5. A fresh read decides the outcome. After the publication, the run always sends `fileMove`, also after a Cancel, so a moved index always has a shell reply. A renamed file whose fresh SHA-256 differs from the bound SHA-256 gives `differing-effects`. A fresh state that matches no outcome of data-model §9 ends `unknown`, and the recovery marker stays.

Dialog: a house dialog with the field "New path", prefilled. The inline checks only help; the service decides. Enter = Rename (not destructive). Esc cancels.

WSL (T072): the shell runs the `wslFiles` Perl mode `move` with the bound inode and size. It walks to both parent folders below the worktree root without a link and outside the Git directory and the common directory, as the 008 `replace` mode does. The source `lstat` must be a regular file with the bound inode and size, on the device of the worktree root, else `identity`. Then `link(old, new)` runs; `EEXIST` gives `target-exists`, and nothing moves. A new name with another inode is removed again and gives `identity`. Then `unlink(old)` runs. When it fails, or the old name holds another file, both names exist and the reply is `both-names` (spec FR-057). Another failure before the link gives `error` with its POSIX code, and nothing moves. A fresh read decides the outcome. GNU `ln` and `rm` are not used: `ln` follows a link in a parent folder and links into an existing folder.

`git mv` is rejected (research R6.6).

### D9 Stop tracking (one file)

- Workbench action `stop-tracking {snapshotId, changesId, fileId}`.
- The index entry must equal HEAD: no porcelain v2 record for the path, or X == `.`. Otherwise it refuses `staged` ("Unstage the file first."). This is stricter than `git rm --cached`.
- Other refusals: no stage-0 entry (`untracked`), gitlink (`submodule`), index flags, unborn HEAD, unmerged, an unfinished operation, the index lock, and the 008 `index-change-hook` (spec FR-048).
- The row path takes the `revert.ts` `namesOf` check, as in D8 (012 R8, 005 contract Δ3). A failed check refuses `path` before any Git process.
- Run: the candidate gets `0 <zero-oid>\t<path>`, then the publication, then a fresh read. An `update-index` exit other than 0 gives `GIT_FAILED` with `outputTail`, and nothing is published (as D8). The working file is never touched.
- Stated behaviour (main session, 2026-11-29, from the WP3 code): the review reads no working file. The order is `untracked`, `submodule`, `index-flag`, `unborn`, `staged`. A rename record whose source is the path also counts for `staged`. A fresh read without the entry gives `untracked`; with the bound entry it gives `unchanged`; any other state ends `unknown`. On a WSL route, the porcelain v2 rule of D8 gives the intent-to-add flag, so a `DA` and a `.A` entry refuse `index-flag` (T072), also when the snapshot pairs the entry as a rename (T085). An intent-to-add entry without its working file shows `DD` when HEAD holds the path, and `.D` when it does not. Both refuse `index-flag` (T082, T095). A deleted file of HEAD also shows `.D`, and the HEAD tree read keeps it apart.
- No confirmation.

### D10 Reused items

- Copy path(s) ▸: "Copy relative path(s)" gives repo-relative POSIX paths. "Copy full path(s)" gives `identity.worktreeRoot` plus native separators (UNC for WSL). "Copy WSL path(s)" shows for WSL only. It uses a pure `linuxPathOf(identityPath)` in `src/contracts/wsl-route.ts`, the inverse of `wslIdentityPath` (`trust.ts:511` does it inline). The paths are distinct and joined with `\n`. A non-UTF-8 path makes the item unavailable with reason `path`. Uses `useCopy`.
- Show in Explorer: `revealPath` gains the source `{changesId, fileId}`. The service resolves it through `commitChanges.entry` and `revealTarget` (`session.ts:126`). On `absent`, it retries once with the parent folder (the `folder` prefix rule, `session.ts:690-694`). A second `absent` gives the existing text.
- Blame (B): reuses `onBlame({source:{changesId,fileId}, path, oid})` (`CommitChanges.tsx:285-289`) and the button's availability rules.
- Find file…: focuses `historyFilesRef` and shows the key "Ctrl+F" (`Workbench.tsx:1592-1600`). No new key.
- Sort and group by ▸: radio items Path, Extension, Status, each as tree or flat. `HistoryPanes` gains `order` (`CommitChanges.tsx:161-163`), saved like the layout. `commitRows` gains a group level. Extension = the text after the last "." of the last component, when that "." is not its first character. It only orders the display.

### D11 Frontend: menus and keys

History commit file list. Separators divide the groups.
1. Open with difftool ▸ (a click on the item runs F3): "Parent → this commit" (F3; for a merge, "Parent <i> → this commit"), "Parent → working file" (Alt+F3), "This commit → working file" (Shift+Alt+F3). Then Edit working file (F4), Open working file (Shift+F4), Open working file with… (Ctrl+Shift+F4), Open this version (Ctrl+F3), Open this version with… (Ctrl+Shift+F3), and Save as… / Save <n> files… (Ctrl+S).
2. Show in Explorer · Copy path(s) ▸ · Blame (B) · Find file… (Ctrl+F) · Find in files… (Ctrl+Shift+F; 026, note 2026-12-14). Reserved for 014, not rendered: Show in File tree (T), Filter file in grid (F), File history (H), in this order after Find file… (boards 10 and 12, approved 2026-12-10; 014 plan.md D9). Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved. Superseded in part by 026 (Find in files, Ctrl+Shift+F), 2026-12-14: Ctrl+Shift+F opens Find in files.
3. Rename / move… (F2) · Stop tracking.
4. Sort and group by ▸.
5. The 012 destructive group, unchanged. The 012 "Copy path" group (after the 012 scope update) gives way to group 2.

Commit view rows (`ChangesPane.tsx:545-604`): group 1 gains "Open with difftool" (F3), Edit file (F4), Open file (Shift+F4), and Open file with… (Ctrl+Shift+F4) (main-session decision M3). The four items close group 1, after Show in Explorer and before the 012 Revert file… item (board 11). Rename, Stop tracking, and Copy path(s) are not added there.

Stash entry rows (spec FR-062, board 15 e): the row menu of a file of a stash entry part holds group 1 as for History rows (Open with difftool ▸ to Save as…), then Show in Explorer, then Rename / move… (F2) and Stop tracking. Rename / move… and Stop tracking are unavailable with the reason "Files of a stash entry are read-only." The board does not draw Copy path(s) ▸, Blame, Find file…, T, F, H, Sort and group by ▸, the Open with difftool variants, or the keys in a stash part ("Open items").

Scopes:
- `commitFileList` (created by 012 T037): F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, B. Reserved: T, F, H (014) and Ctrl+Shift+F (git-grep later). Superseded in part by 014 (2026-11-25): H, F, and T are rendered items with their keys; Ctrl+Shift+F stays reserved. Superseded in part by 026 (Find in files, Ctrl+Shift+F), 2026-12-14: Ctrl+Shift+F opens Find in files.
- `diff`: F3.
- `changesList` and `stagedList`: F3, F4, Shift+F4, Ctrl+Shift+F4.

F3 in the page handler:
- The page handler's F3/Shift+F3 line (`shortcuts.ts:117`) returns null when `target.closest(FILE_TOOL_SCOPE)` matches. Precedents: `HISTORY_FILES_SCOPE` and `comparisonPane` (`:127`, `:141`).
- `FILE_TOOL_SCOPE` = the changed-files tree, the History diff body, the Commit-view `[data-file-tree]` lists, and the comparison body. It is not the whole region, so F3 in the Filter files input keeps the 002 meaning.
- Shift+F3 does nothing in these scopes. The region handlers map the keys through `scopedAction`.
- In an editable field (an `input`, a `textarea`, or a `contenteditable` element), even inside `FILE_TOOL_SCOPE`, the page handler keeps the 002 F3 meaning, and no region handler starts a diff tool (spec FR-021, FR-052).
- Every region handler returns at once when `event.repeat` is true or `event.isComposing` is true. So a held key starts at most one action.

Conflicts:
- `BY_KEY` allows one action per scope and key (`shortcuts.ts:199`).
- F2 `rename` is only in `localBranchRow`, and Ctrl+S `save` only in `settingsView` and `ignoreEditor`, so there is no conflict.
- The `KEYS` aria order is "Shift+Alt+F3" (`shortcuts.ts:209`).
- A non-Alt keydown clears the lone-Alt state (`:101`).
- Browser accelerators are off (`webview.rs:187`). Probe P7 (T066) checks WebView2 key delivery in WP0 on an app-folder copy built from this branch, never on the installed 0.1.5 candidate, through a CDP `keydown` listener, before the key tests of WP5a (T050).
- `CommitChanges.tsx:394` returns early on any modifier; handle the modifier keys before it.

`components/action-menu.tsx` gains submenus and radio items with keyboard open and close (ArrowRight, ArrowLeft, Escape).

### D12 Texts

The user approved the boards on 2026-12-10 (T003). "(board <n>)" marks a text that a board draws; that text is final. An unmarked text is a plan proposal ("Open items"). The spec texts win where they exist.

Menu items: as D11 (boards 10, 11, 12, 15). "Save <n> files…" for several rows. "Parent <i> → this commit" for a merge commit (board 10 note, board 9).

Status: "<n> diff tools open" (one: "1 diff tool open") with the button "Close" (board 13). At the 4-hour ceiling: "Arbareto ended the diff tool after 4 hours. Changes that you did not save in the tool are lost." (board 13). Close prompt line: "<n> diff tools are open. Save your changes in them first." Close prompt buttons: "Close tools and exit" and "Stay open"; "Stay open" is the default button (user answer of 2026-11-25; board 13). Close prompt line for one tool: "1 diff tool is open. Save your changes in it first." (proposal; no board draws it; spec FR-019 has only the plural line, so the shell shows the plural line).

Busy line (spec FR-063; User decision 2026-12-11: the texts are approved; tasks.md T105, T106): the status bar notice slot, a `role="status"` live region, shows the line from the key to the clear point.
- Open with difftool: "Opening the diff tool…". It clears at the first `difftool` progress event or at the response.
- Open, Open with…, and Edit of the working file: "Opening the file…". It clears at the response.
- Open this version and Open this version with…: "Copying this version…". It clears at the response.
- Save as: "Saving…" for one file, "Saving <n> files…" for several. It shows during the folder dialog and clears at the response. Main-session decision 2026-12-11 (delegated; D7, tasks.md T108): it shows from the key through the dialog. At the `accepted` event, the status operation with Cancel takes over with the same text, and the line clears. Without that event, the line clears at the response.
- Rename / move and Stop tracking: the action label, which is the running text of the run. It clears when the run starts. User decision 2026-12-11 (later round): this form is approved.
- A trust refusal clears the line while the trust request runs. The second request after the approval shows the line again.
- The line uses neither the refusal slot nor a `StatusOperation`. An open diff tool holds no `StatusOperation`. `Workbench.tsx` counts open diff tools apart (`difftools`), so Save as stays available while a diff tool is open. Correction 2026-12-14 (code fact check).
- Save as status operation (tasks.md T108; no board draws it; user decision 2026-12-14: the texts are approved as written): the name is the menu label without "…", "Save as" or "Save <n> files". The running text is the busy line text. The result line is the "Results" text. `canceled {saved}` shows the "Results" Save text, because the files exist. `canceled {removed}` shows "<name> canceled", the 001 status text form, for example "Save 2 files canceled".
- Main-session note 2026-12-11 (T108 follow-up): the status bar holds one operation at a time. The first progress event of a save decides. When another operation holds the status bar at that event, that operation keeps it. The save then runs without a status operation and without Cancel, because only the status bar sends Cancel. Other Git actions and the repository switch still wait until the save response (D7), with the running reason only in the tooltip. Its busy line stays until the response, unless the busy line of a later action replaces it. Its result text goes to the pane status at the response. Closed by user decision 2026-12-14: an `exists` result while another operation runs shows "Some target files exist already. Arbareto wrote nothing." in the pane status (D7). This follows the Workbench rule that an update changes only its own operation (`onOutcome`, the busy line `clear`).
- Main-session note 2026-12-11 (T108 follow-up): the save status operation always ends at the response. When the result text cannot be built, the operation ends without an outcome and shows the 001 failure text, for example "Save 2 files did not complete: WORKBENCH_UNAVAILABLE exists".

Save as folder dialog title (several files): "Choose the folder for the saved files" (board 14).

Refusals:
- `no-difftool`: "Set a diff tool in Settings." (board 13)
- `difftool-name`: "The diff tool name <name> is not valid. Change it in Settings."
- `unknown-difftool`: "Git does not know the diff tool <name>. Set its command in Settings."
- `unreadable`: the 004 text for an unreadable configuration entry. `unreadable` for Save as: "Arbareto cannot check this folder. Pick another folder."
- `no-difference`: "The versions are equal. Git opens no diff tool." (board 13)
- Renderer message, not a reason (T015 dropped `difftool-limit`; contract Δ8): above `DIFFTOOL_FILES_PER_ACTION` selected files, the renderer sends nothing and shows "Arbareto opens at most 10 diff tools at a time. Select fewer files."
- `shallow`: "This clone does not have the parent of this commit."
- `added`: "This commit added the file. Its parent has no version."
- `deleted`: "This commit deleted the file."
- `submodule`, `link`, `type-changed`, `untracked`, `conflicted`: the 005 and 008 support texts.
- `dangerous`, working file: "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer." (board 14). `dangerous`, version copy: "Windows marks this file type as unsafe to open. Use Save as… to get a copy."
- `no-edit-verb`: "Windows has no edit program for this file type. Use Open with…." (board 14)
- `absent`: "The working file does not exist." `folder`: "This is a folder." `path`: "Windows cannot open this path."
- `path`, diff tool (non-UTF-8 path or Windows path name, spec FR-060): "This path name is not supported." (proposal; boards 10 to 15 do not draw it; board 20 draws the same text for the 014 File tree).
- `path`, Save as (Windows path name, spec FR-060): "This path name is not supported." (proposal, as the diff tool `path` text).
- `link` (reply of `shellOpen`): "This is a symbolic link or a junction. Arbareto does not open it."
- `name`: "Windows cannot use this file name."
- `limit`: "This version is larger than 512 MiB." / "Arbareto saves at most 1,000 files and 2 GiB at a time." (board 14)
- `exists`: "These files exist already. Arbareto wrote nothing:" and the list (first 20, then "and <m> more files.") (board 14). The status bar holds one line, so the text and the list show as an inline notice (board 14 d). In the pane status without the list (D7, approved 2026-12-14): "Some target files exist already. Arbareto wrote nothing."
- `in-repository`: "Save as does not write into this repository. Use Reset file to the version in this commit." (user answer of 2026-11-25; the label must match the 012 item).
- `target-exists`: "<path> exists already." (board 15, inline check of the dialog). `target-tracked`: "Git tracks <path> already." `target-folder`: "A part of <path> is not a folder." `target-name`: "A part of <path> is not a valid file name." `case-only`: "Arbareto does not rename by letter case only." (board 15). `same-path`: "The new path equals the old path."
- `identity` (reply of `fileMove`): "The file changed after the check."
- `index-flag`: the 001 text. `staged`: "Unstage the file first."
- Stash entry (`UNKNOWN_TARGET` of `rename-file` and `stop-tracking` on a stash entry listing, spec FR-061, FR-062): the reason of the unavailable items is "Files of a stash entry are read-only." (board 15 e).
- More than one marked file (spec FR-035, FR-041; renderer reason, no request): the reason of Rename / move… and Stop tracking is "Select one file for this action." (approved by the user 2026-12-11).
- Rename partial: "The index moved. The file did not move: <reason>" (board 15 f). `<reason>` is one full sentence with its own period. It comes from the one field that `index-only` carries (contracts/operations.md, `rename-file` run results):
  - `reason`: the text of that reason above. Example: "The index moved. The file did not move: src/main.ts exists already." (board 15 f).
  - `code` (T088): "Arbareto got no move result (<code>)." Example: "The index moved. The file did not move: Arbareto got no move result (INVALID_REQUEST)." (board 15 f).
  - `error` (WSL, T072): "WSL could not move the file (<error>)." `<error>` is `access-denied`, `io-error`, or `other-error`. Example: "The index moved. The file did not move: WSL could not move the file (access-denied)." (board 15 f).
  - `hresult`: no board draws it; the text stays a proposal ("Open items").
- WSL `both-names`: "The index moved. The file now has two names: <old> and <new>. Remove <old> yourself." (board 15 f)

Results:
- Rename: "Arbareto renamed <old> to <new>." (board 15)
- Stop tracking: "Git no longer tracks <path>. The file stays on disk. Commit to remove it from the repository." (board 15)
- Save: "Arbareto saved <file>." / "Arbareto saved <n> files."
- Git error: "Git stopped: <last lines of Git's error output>."

Rename dialog: title "Rename / move", field "New path", line "Staged and unstaged changes move with the file.", buttons "Rename" and "Cancel" (board 15).

Trust dialog lines: "Git runs them when you open a diff tool." (board 13) and "Git runs them when it writes a file version." For the trust action `open`: "Arbareto opens files of this repository with their Windows programs." (main-session decision M6; board 14).

### D13 WSL

- Run the distro `git difftool`, as 004 does for `mergetool`: a new `Mode::Difftool` beside `Mode::Mergetool` (`wsl.rs`) and `difftool) export GIT_EDITOR=: ;;` beside the `mergetool` line (`wsl-process.json`). WP1 (a8612475) added both. The tool then needs WSLg or interop (unverified, T071).
- The exec-path check uses `test -f` in the distro: the `wslFiles` mode `tool` runs the approved Git with `--exec-path` and tests `<exec-path>/mergetools/<name>` with Perl `-f` (D2).
- Rename: the `wslFiles` Perl mode `move` with the bound inode and size, `link`, then `unlink`, with the `both-names` result (D8).
- Revision copies and Save as: bytes through the distro Git pipe.
- The `in-repository` check for a WSL repository:
  - The shell opens the chosen folder as D7 does and keeps the handle. It selects the rule from the final path of that opened handle (`GetFinalPathNameByHandleW`), never from the dialog text. A Windows directory symlink or junction to the WSL share thus selects the WSL rule.
  - P11 facts (T079, research R8, 2026-11-27): on the WSL share, `VOLUME_NAME_GUID` fails with Win32 error 3, and `VOLUME_NAME_DOS` gives the UNC form. Windows does not follow a distro directory symlink over the WSL share: the open fails with Win32 error 3, for a relative and for an absolute target. A Windows directory symlink to the share root of the distro resolves to the share root.
  - Rule selection: the WSL rule applies when the DOS final path of the chosen folder is a UNC path that `wslIdentityPath` gives in the repository's distro (`wsl-route.ts`). The shell then resolves its Linux path in the distro with `realpath -e --` (an OS fact; argument array, literal path). A new small `canonical` script of `src/contracts/wsl-process.json` does this step, and only the Save as WSL check uses it. The shared `identity` script and its other callers stay unchanged. `canonical` runs through the wrapper in `probe` mode with the pinned `realpath` path and the Linux path as arguments, and runs `<realpath> -e -- <path>`. The `canonical` script itself writes the `canon ` prefix before the `realpath` output; `realpath` writes only the path. Its whole output must be exactly one line `canon <path>`, with a NUL-free absolute path. Any other output, or an exit other than 0, refuses `unreadable`. The `probe` script pins `realpath` as it pins `stat` (`:87-90`): `found realpath "$(readlink -f -- /usr/bin/realpath)"`, with `realpath` added to `PROBED` (`wsl.rs`), else `bind_probe` rejects the unknown name. `bind_probe` stores the pinned path as an optional `realpath` field of `Installation` (`wsl.rs`), beside the pinned `sha256sum`; the shell reads it from there for `canonical`. `realpath` stays out of the required programs (the `stat`, `env`, `perl`, and `sha256sum` check of `bind_probe`). An absent or non-ELF `realpath` therefore binds no `realpath` path: the probe does not fail, it never gives `no-coreutils`, and no other WSL repository fact changes. Only Save as into a folder of the distro then refuses `unreadable`. The shell then runs the existing 001 §11 identity probe (`id <inode> <type>:<fsid>` through `stat --dereference`), unchanged, on the canonical path and on each of its parent folders. A match of any of these with the identity of the worktree root, the Git directory, or the common directory refuses `in-repository`. An identity reply of `mixed-location` or `no-fs-uuid` for one of these paths (another file system, for example tmpfs) counts as no match for that path, and the check still compares its parents (001 contracts/operations.md:1663). An absent `realpath` pin, a `canonical` exit other than 0, a `canonical` reply other than one `canon` line, an identity reply without an `id` line, or a failed probe refuses `unreadable`.
  - Owner: T072. It adds the WSL rule selection on the chosen-folder handle that T041 opens and keeps (`save_as::Save` in `src-tauri/src/save_as.rs`, held by the action worker in `src-tauri/src/process_requests.rs`), the `canonical` step, the unchanged identity probe call on the canonical path and its parents (`wsl::save_check` and `wsl::identities` in `src-tauri/src/wsl.rs`; `ProcessRequests::wsl_identity` replies to a frame, so the check calls `wsl::identities`), the `found realpath` line of the `probe` script, and the new `canonical` script (`src/contracts/wsl-process.json`). It does not change the `identity` script.
  - As built (T072): the shell strips the `\\?\UNC\` prefix of the DOS final path and maps the rest with `wsl::linux_path`, the shell twin of `wslIdentityPath`. A share path of the distro without an exact Linux path refuses `unreadable`. One identity probe reads the canonical path, its parents, and the three repository roots, which must each give an identity, else `unreadable`. A WSL repository opens no repository folder on the Windows side. The several-file layout walk applies the same rule to each folder that it opens. Under this rule, the shell reads only the DOS final path of each folder, and a folder without one refuses `unreadable`. So the rule never depends on a failed GUID read (main-session decision of 2026-11-30, T087).
  - A distro symlink in the chosen path: Windows cannot open a path through it (P11). The D7 open of the chosen folder fails, so Save as refuses `unreadable` with a typed refusal, and nothing is written. The `canonical` step still resolves the chosen folder inside the distro before the identity probe.
  - A Windows directory symlink to the share root of the distro resolves to the share root (P11), so a chosen folder below it follows the share rule above.
  - Any other final path is outside the repository. The final path follows every Windows link and junction, so a Windows path that leads into the distro share has a `wslIdentityPath` form, and the WSL roots lie on ext4 in the distro (001 contracts/operations.md:1663).
  - T070 tests these cases. The shell check is Rust code, so the real distro cases are the cargo test `wsl::tests::the_real_save_as_check_selects_the_distro_rule_and_refuses_the_repository_folders`, and the reply forms are `wsl::tests` cases on a fake host.
- Windows open items: the exact UNC form of the path and the Windows component rule for each component, else `path` (D5, T086).
- "Copy WSL path(s)": `linuxPathOf`.

### D14 Tests and oracles

Service tests (`tests/git`): `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` = an empty scratch file, and a repository-local `difftool.stub.cmd='sh stub.sh "$LOCAL" "$REMOTE" "$MERGED"'`. Cases:
- the argument arrays per variant: rename, added, deleted, root, merge parent, shallow, the command-line bound;
- key order, empty values, inexact entries, separator names, the exec-path branch;
- no tool set: zero processes start;
- `--quiet` exits 0 and 1;
- the smudged bytes;
- trust: a local cmd, smudge filter, or `diff.<x>.command` asks, a global one does not; the trust action `open` asks in the states `untrusted` and `changed` for each open item of both sources (`{changesId, fileId}` and `{entryId}`), does not ask after a stored or a session approval, and refuses on an input-limited listing;
- revision streaming: `OUTPUT_LIMIT`, the `name` refusal for `CON.txt`, no partial file left;
- save (service, through a fake native runner): the streamed bytes equal Git's working form; the shell refusals `in-repository`, `unreadable`, `exists`, and `name` reach the result with nothing streamed; Cancel stops the stream; the limits refuse;
- rename and stop tracking: each refusal; the working-byte SHA-256 unchanged; the index entry's mode and oid moved; a `.git/x` target and the protectNTFS target `sub/git~1` (the fixture creates `sub/`, so the review passes and Git runs) give `GIT_FAILED` with nothing published (accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): the cause is `verification` and there is no `outputTail`, because Git ignores such a path with exit 0; an injected exit other than 0 gives the tail); a reserved name gives `target-name`; publish fault injection.

Oracles: Git's own `cat-file --filters --path=<p> <blob>` output for copies and saves; `ls-files --stage -z` before and after for the index; `git mv` on a copy for the index result of a rename (index bytes only); `git rm --cached` on a copy for Stop tracking.

Rust tests (fakes):
- a dangerous type makes no `ShellExecuteEx` call;
- a missing edit verb refuses;
- the mask never holds `NOZONECHECKS`, and `lpDirectory` is null;
- link and absent paths refuse;
- the save dialog returns `Some`, `None`, or `Err`;
- the save writes, relative to the kept folder handle: the target is replaced only after a complete write; a failure mid-write leaves the target unchanged and no temp file; the several-file layout; Cancel and a create failure remove every created file and empty folder;
- the save target check refuses `in-repository` when a repository final path equals the chosen folder's final path or is a component prefix of it, in the GUID form and in the DOS form; a chosen folder with only a DOS form (loopback SMB share, `\\localhost\<drive>$`) compares against the DOS forms only; passes a link or a junction outside the repository; and refuses `unreadable` when an open fails or neither form can be read;
- `fileMove`: an existing target, an identity mismatch, case-only;
- the revisions cleanup keeps a folder whose mutex is held;
- the `difftool` environment strips `GIT_DIFFTOOL_EXTCMD`.

Frontend tests: `shortcuts-013` (every key in every scope; F3 superseded only inside `FILE_TOOL_SCOPE`; IME; editable fields; a held F3 with `repeat` events starts one action), the menu groups, order, reasons, and keyboard submenus, the copy-path texts, sort and group with a profile reload, and the rename dialog.

Packaged tests (app-folder copy, UIA/CDP):
- F3 starts the GUI stub from `merge-tool-fixture.ts` in the operation Job; the stub is gone 5 s after close (SC-004).
- A stub save to the working file shows in the Commit view after its refresh (spec FR-015).
- Open and Edit go to the stub through a test-only HKCU association, removed in `finally` (T067 showed in a fresh Windows Sandbox session that no restart is needed; research R8 U2). Ctrl+F3 on a `.bat` file starts nothing.
- UIA drives the native Save dialog.
- Every plan D11 key on each non-editable focus where its handler acts: the History file list (`commitFileList`: F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, B), the History diff body and the comparison body (`diff`: F3), the Commit-view changes list (`changesList`) and the staged list (`stagedList`: F3, F4, Shift+F4, Ctrl+Shift+F4). T068 drives CDP `Input.imeSetComposition` on the app-folder copy, never on an editable field. For each focus, the record has its own line that `Input.imeSetComposition` starts no composition. For each key on each focus where its handler acts, the record has its own line that the key arrives with `isComposing` false. The record cites the engine source. (constitution 4.1.0 VI, note N-5). No control mutation applies.
- Keys P7 (T066, WP0) on an app-folder copy built from this branch; the packaged test repeats the key delivery on the 013 build.

WSL (`Ubuntu-26.04`): the difftool stub, the `link`/`unlink` rename of the `wslFiles` mode `move`, the distro `cat-file`, and the Copy WSL path text.

Control mutations (each must turn its suite red):
1. Drop `--tool`.
2. Drop `AssocIsDangerous`.
3. Add `NOZONECHECKS`.
4. `replace=true` in `fileMove`.
5. Drop the staged check in Stop tracking. `file-move.ts` is a new file with no committed version, so the restore is proven by the SHA-256 of a scratch backup.
6. The page handler claims F3 inside `FILE_TOOL_SCOPE`.
7. Drop the size bound.
8. Not needed under constitution 4.1.0 VI. Every plan D11 key acts only on a non-editable focus, so the T068 CDP record is their IME evidence, and no control mutation applies. T075 runs no mutation 8. The `isComposing` check of the region handlers (D11) stays.

### D15 Earlier spec lines and docs

Task T002 adds short "Superseded in part by 013 (2026-11-25): …" notes at the end of these lines. It changes no test file.
- `specs/005-inspection-file-actions/spec.md:338` (exclusions), `:377` (FR-003), `:390` (FR-013), `:395` and `:396` (FR-015, FR-016), `:401` (FR-018), and `:448` (FR-053).
- `specs/002-full-history/spec.md:202` (FR-040) and `specs/002-full-history/plan.md:232` (D6 shortcuts).
- `specs/004-workbench-ux/spec.md:537` (FR-069), `:538` (FR-070), `:469` (FR-097), `:527` (FR-062), and `:580` (FR-087).
- `specs/001-desktop-qualification/contracts/operations.md` §5 (`:386`), §6 "Channel frames" (`:681`), §7 the value display allowlist (`:1045`) and the repository-controlled resolution (`:1097`), §11 the bootstrap probe (`:1523`, the `found realpath` line of D13) and the `no-coreutils` rule (`:1532`, an absent `realpath` is not `no-coreutils`).
- `specs/012-revert-from-history/plan.md` D10 and `tasks.md` T032: the "Copy path" group gives way to the 013 group 2. This line exists only after the 012 scope update (012 tip b3dd9b8c or later, which holds the scope update). Task T080, not T002, adds these 012 notes after that tip is merged into the 013 branch. T080 also checks at that 012 tip whether the S/Shift+S inconsistency that the 013 design noted between the 012 plan and tasks still exists, and fixes it when it does. The 013 docs did not locate it.

### Invariants

1. Exact equality only. A different index digest, entry, file identity, digest, or bound refuses.
2. Git never chooses a diff tool. Every `git difftool` call has `--tool=<name>` and `--no-prompt`.
3. Git never writes a working file for Rename or Stop tracking. The shell moves the file on the verified handle and never replaces a target.
4. The index publication is atomic and verified (`multi-publish.ts`, `file-publish.ts`).
5. A repository program runs only after trust approval (classes `difftool`, `revision`). A Windows program for a repository file starts only after the trust action `open` passes.
6. No open request sets `SEE_MASK_NOZONECHECKS` or passes the repository folder as the working folder.
7. The renderer never sends a path, a tool name, or a save target.
8. Save as never writes inside the worktree root, the Git directory, or the common directory. The one known limit is a loopback alias that the user picks on purpose (D7).
9. A non-zero exit of `update-index` gives `GIT_FAILED` and publishes nothing.

## Budgets

Fixed. The user approved B1 to B8 as proposed on 2026-11-26 ("Approve all as proposed"; WP0 task T065, constitution VII, spec M8). They are the SC-010 values.

Statistic (the 008 method, 008 spec.md SC-007; main-session decision of 2026-11-27):
- B1 to B7 apply to the warm median of 10 runs on the packaged build.
- B1 (busy state) and B8 (every process gone within 5 s, and the service memory cap) also bound every run, the cold run included (001 spec.md:95). For the memory cap, the maximum over all runs counts, as in the 008 memory budgets.
- The cold run is the first run after app start. T069 records it apart. A median never includes it.

| ID | Budget | Value |
| --- | --- | --- |
| B1 | Busy state after a key or a menu item | within 100 ms |
| B2 | Tool resolution and the Git process start for 1 file | Windows 500 ms; WSL 2 s |
| B3 | Equality check before a working variant, 1 file up to 1 MiB | Windows 300 ms; WSL 1 s |
| B4 | Open, Open with…, or Edit to the shell call | within 300 ms |
| B5 | "Open this version" | 1 MiB within 1 s; 512 MiB within 30 s |
| B6 | Save as | 1,000 files with 100 MiB in total within 20 s |
| B7 | Rename or Stop tracking to the refreshed Changes | within 1.5 s |
| B8 | Close of the diff tools | every process gone within 5 s (001 SC-008); service memory rise for a 512 MiB copy at most 64 MiB. This service memory cap is the memory budget. T069 records the private bytes of the whole process tree and the CPU seconds as records with no budget. |

Release 0.1.7 (user decision of 2026-12-11): the T069 misses move to 0.1.8. On packaged app copy c4 (2026-12-12), `tests/windows/file-tools-perf.test.ts` gave 3 pass, 5 fail, 2 skip. B1 median misses: Shift+Alt+F3 126.7 ms, Ctrl+F3 on 1 MiB 136.4 ms, Ctrl+F3 on 512 MiB 4282.4 ms, Ctrl+S on 1,000 files 600 ms, Stop tracking 157.9 ms. B6: Ctrl+S on 1,000 files 53721 ms against 20 s. B8: the 512 MiB copy raised the service memory by up to 82.6 MiB (86609920 bytes, run 0) against 64 MiB; the median was 73.5 MiB. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged. The two skips are `test.skip` in the file: B2 and B3 on WSL, and B4 for Edit and Open with.

Release 0.1.8 (user decision of 2026-12-16): two T069 misses are waived to 0.1.9. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged.
- B6: Ctrl+S on 1,000 files took 55.5 s against 20 s (v0.1.7 on the same day: 55.2 s). Git reads are 71.3% of it, and the hand-off takes 15.4 s (commit fa5038d3). So the T104 gate holds on the trunk package, and the user decided on that basis. The read-ahead (T109) and the shell sink (T111) move to 0.1.9.
- B8: the service memory rise during Ctrl+F3 on 512 MiB has a median of 77.1 MiB against 64 MiB (v0.1.7 80.8 MiB). It is a transient peak that returns to the base. Fix: 014 T061 or T111.
- Release package gate values (freeze #4 31bb570b, app copy e9c7500d, G1 2026-12-18): B6 median 55057.9 ms and B8 median 72.0 MiB. Only these two waived measures miss (research.md R8).
- Gate values (freeze #3 gate G1, 6660f454, app copy 229d62ca, 2026-12-16/17; not the release package): B6 median 55659.3 ms (cold 58282 ms) and B8 median 80.0 MiB (cold 81.2 MiB). Only these two waived measures miss. B1 medians are 9.5 ms to 16.9 ms, cold 9.8 ms to 22.2 ms (budget 100 ms). B5 gives 153.2 ms for 1 MiB and 5422.5 ms for 512 MiB.

Release 0.1.9 (user decision of 2026-12-29): the two T069 misses below are waived for 0.1.9 only. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and the misses stay failures. The values are from app copy `163b9e82…` (902692b8, 2026-12-28).
- B6: Save as of 1,000 files took a median of 57.2 s and 59.3 s cold, against 20 s (v0.1.8 median 55.1 s).
- B8: the service memory rise for a 512 MiB copy has a maximum of 94.8 MiB over all runs against 64 MiB. The maximum counts. The median is 91.2 MiB (v0.1.8 72.0 MiB).

Busy state and dialog time (values unchanged):
- The busy state of B1 is the spec FR-063 busy line (D12 "Busy line", tasks.md T114).
- User decision 2026-12-11: the Save as dialog time is a record, not a budget. Tasks.md T103 records it apart. The 0.1.8 plan reads 661 to 1,183 ms from the T069 logs.

## 0.1.8 speed and memory (plan of 2026-12-11)

Added 2026-12-11 for tasks.md Phase 12. The source is the 0.1.8 speed and memory plan of 2026-12-11 (local scratch). This section keeps its 013 items, so the tasks do not depend on the scratch file. The user approved only the items that "User decision 2026-12-11" marks (spec.md "Session 2026-12-11"). Every gain is an estimate and stays unverified until T110.

Status 2026-12-20: the busy line (1) and Save as Cancel shipped in v0.1.8. T104, T110, and T112 did not run for 0.1.8; 3b and 3c are 0.1.9 work. Target: 0.1.9 (orchestrator default 2026-12-20).

- 1, busy line: D12 "Busy line" (T105 to T107).
- 3a, measure first (T103, T104): the B6 case gets `cpuRecord` for each process, a Git oracle of 50 runs of the same `cat-file --filters --path` argv through `gitRun`, the read time apart from the hand-off time, the renderer heap after a forced garbage collection (014 T069), and the Save as dialog time as a record. It needs no elevation. Method set by the main session 2026-12-16: the Git read time is the sum of the `durationMs` values of the 018 command log `cat-file` records of the save (research.md R8 "2026-12-16: B6 split and B1 arming").
- Gate (T104): 3b runs only if 3a shows that the Git process start time is the main term of B6. If 3a shows one busy Arbareto process (research.md R8 F3), `investigator` analyzes that process first. User decision 2026-12-14: the gate rule is approved ("Open items"). The gate holds when the summed Git read time in the T103 split is more than half of the B6 warm-median time.
- 3b, read-ahead (T109): `saveFiles` runs at most `MULTI_FILE_PROOF_CONCURRENCY` (8) `writeVersion` runs at once, each into its own spool file. The hand-off stays serial and in item order. The first failed item in item order decides the end. No batch process (D7). The argv, the `read` policy, the byte cap of each file, and the exit-code rule do not change. Contract Δ5 then gets: "Save as keeps at most 8 spool files, each at most `REVISION_FILE_BYTES`." The worst case is 4 GiB of spool. The 2 GiB total rule still ends the action at the hand-off.
- 3b keeps these safety rules: one trust gate before any process; path validation before any frame; `saveOpen` refuses `exists` before any write; the shell writes in item order with create-new and flushes each file; each read stops at its byte cap, and the total cap stays; each end but `done` sends `saveClose cancel`; the pool returns only after each started process ends, as `firstOf` does (`multi-publish.ts`). Save as changes no Git state, so no re-read applies.
- 3b risks: 8 Git processes at once need free cores, so a 4-core PC gains less. Unverified: the shell accepts 8 concurrent `read` runs of one operation.
- 3c, shell sink (T111, conditional): only if B6 still misses after 3b, or B8 still misses after 014 plan.md "0.1.8 speed and memory" 2c. `run` gets `stdoutFile` (a path below the session revisions folder, create-new, with a byte cap), `exit` gets `stdoutBytes`, and `saveWrite` gets a `spool` form. No content byte then crosses the pipe. This changes contract Δ4. Constitution II (note of 2026-12-11, not from the scratch plan): the `Plan` step of T111 records the platform need of this shell code before any code.
- "0.1.8 WP<n>" names a work package of the plan of 2026-12-11: WP0 spec text (T114); WP1 measurement helpers (T103); WP3 baseline run (T104); WP4 busy line (T105 to T107); WP9 Save as (T108; T109 moved to 0.1.9, user decision 2026-12-16); WP10 package, runs, and review (T110).

## Open items and reviewer defaults

- The user approved the T003 boards on 2026-12-10. The D11 keys and the D12 texts with a board mark are final.
- The boards do not draw these items, so they stay proposals: the D12 texts without a board mark; the singular close prompt line; the `hresult` form of the rename partial `<reason>`; the 013 `path` texts (board 20 draws the same text for 014 only); the dark and forced-colors themes (the boards show the light theme only); in a stash entry part, Copy path(s) ▸, Blame, Find file…, T, F, H, Sort and group by ▸, the Open with difftool variants, and the keys (spec FR-062).
- Accepted by the main session on 2026-12-11 under the delegated-decision rule (proposed 2026-11-29): the `.git` and protectNTFS target gives `GIT_FAILED` (M7); an absent target below a parent folder whose disk name differs in letter case is not refused (D8, the built behavior above; research R8).
- Still open: the U1 window check (T071) and real keyboard input for the D11 keys (T068). Both need the user's packaged session on app copy c3 (0.1.7 release item U4). T071: Deferred to 0.1.8 by the user on 2026-12-11. Status 2026-12-20: neither ran for 0.1.8. Target: 0.1.9 (orchestrator default 2026-12-20).
- Accepted by the user 2026-12-01 (research.md R8): the `saveWrite` refusals `in-repository` and `unreadable` (T089); the `saveOpen` cancel (T093); the 001 add remedy of the `.R` intent-to-add pair (T082); the P6 waiver (T009).
- Edit on unsafe types stays allowed: P5 (T008) showed editors only (note N-2). The user approved the trust line of the action `open` with board 14 on 2026-12-10 (spec M6).
- The `in-repository` text names "Reset file to the version in this commit". The 012 scope update (merged at 3a82d7a4) names "Reset file to the version in this commit…". No board draws the `in-repository` text, so the label match stays open.
- T015 decisions (2026-11-26, contract Δ2, Δ4, Δ5, Δ7): new `started` marker actions `rename-file` and `stop-tracking` with the `fileMove` gate (no 008 marker reuse); the refusal carrier `WORKBENCH_UNAVAILABLE` with `{reason}` per operation result schema; the Save as frames `saveOpen`, `saveWrite` (64 KiB, acknowledged), and `saveClose`, where the service ends the stream on Cancel; `unknown-difftool`, `same-path`, and `target-tracked` stay; `difftool-limit` is dropped. T044 and T048 cover only the index publication under the two new markers (`publishing`, `process_requests.rs`). The `close.rs` mapping of both markers landed in WP1. The pass-throughs of the three new operations moved into WP1 (tasks.md Phase 2).
- Additions beyond the binding design (proposals; the reviewer confirms or drops each): the `openDifftool` Commit-view payload form; the `revision` trust dialog text; the contract Δ6 allowlist keys; the 4,096-byte bound of `to`; the `outputTail` bound (20 lines, 4 KiB); `tests/windows/file-tools-perf.test.ts`; and `src/frontend/history/file-tools-text.ts`.
- OneDrive placeholder folders: when P11 (T079) shows that they stop the `shellOpen` walk, the open items refuse `path` for every file below them (spec FR-026). The user must then decide whether this rule stays. The placeholder mode of `arbareto.exe` can differ from the mode of the T079 test process, so the OneDrive case of the packaged run (T068, run in T075) confirms the walk result, and its result counts. Until both run, this item is open.
- Sequencing: `tests/contracts/history-contract.test.ts:265` asserts the exact `EnvironmentPolicy` list, so WP1 updates it (T015). `src-tauri/src/git_env.rs` builds the `difftool` policy from `git-environment.json`, and WP1 ran cargo test with 694 pass and 0 fail.
- Skipped on purpose: `--dir-diff`, `--tool-help` parsing, per-tool dropdowns, "Diff the selected files", "Remember for diff", copy detection, Mark of the Web on copies, folder rename.
- Closed by the user on 2026-12-11: the busy-line texts (D12 "Busy line"), Save as Cancel in 0.1.8 (D7, tasks.md T108), the Save as dialog time as a record ("Budgets"), and the refusal of `git cat-file --batch` for Save as (D7).
- User decision 2026-12-11 (later round): the action label on the busy line for Rename / move and Stop tracking is approved (D12 "Busy line").
- Closed (note of 2026-12-11): the T104 gate rule. "The Git process start time is the main term of B6" names no measure and no threshold. The user sets the rule before T104 records its result. User decision 2026-12-14: approved. The gate holds when the summed Git read time in the T103 split is more than half of the B6 warm-median time.

## Phases

### Work packages, in run order

| WP | Scope | Depends on | Agent |
| --- | --- | --- | --- |
| WP0 | 013 spec, plan, tasks, and menu mockup; probes P1 to P11 (the tracked tests of P1 to P5, P8 to P10, and P11 are green; P6 stays unverified and is waived by the user 2026-12-01; P7 has a CDP record; real input is unverified); the user's budget decision (T065); the D15 notes | — | implementer; mockup frontend-implementer; probes scout |
| WP1 | contracts `{operations, envelope, channel, limits, errors}.ts`, `git-environment.json`, schemas, vectors, `tests/contracts` | WP0, including T065; 012 WP1 (T008) | implementer |
| WP2 | git-service: new `file-tools.ts`, `trust.ts`, `commands.ts`, `git-runner.ts`, `session.ts`, `native-runner.ts`, `wsl-route.ts`; `tests/git/file-tools*.test.ts` | WP1; 012 WP2 and WP3 (T015, T026) | implementer-xhigh |
| WP3 | new `file-move.ts` (`rename-file`, `stop-tracking`) + small `revert.ts` exports; `tests/git/file-move.test.ts` | WP2 | implementer-xhigh |
| WP4a | Rust: new `open_file.rs` and `save_as.rs`, `dialogs.rs`, `service.rs`, `lib.rs`, `close.rs`, `process_requests.rs`, `schema.rs`, `file_replace.rs` | WP1; T079 (P11) | implementer |
| WP4b | Rust: `process_requests.rs` (`shellOpen`, `fileMove`, policy, revisions cleanup), `file_replace.rs`, `git_env.rs` tests, `schema.rs` replies, `settings.rs`, the two `service.rs` calls | WP1 (ran before WP4a, main-session decision of 2026-11-29, accepted by the user 2026-12-01) | implementer-xhigh |
| WP5a | `keyboard/shortcuts.ts`, `components/action-menu.tsx` (submenus, radio items), new `history/file-menu.ts` + tests | WP1, T003, T066 (P7); 012 T037 (scope `commitFileList`) | frontend-implementer |
| WP5b | `history/CommitChanges.tsx`, `changes/ChangesPane.tsx`, `app/Workbench.tsx`, `trust/ask.ts`, new `history/RenameDialog.tsx`, new `history/file-tools-text.ts` + tests | WP5a, WP2, WP3; 012 WP5 (T040) | frontend-implementer |
| WP6 | `tests/windows/file-tools-{packaged,perf}.test.ts` | WP2 to WP5b; 012 T044 (`readAppFolder`) | implementer writes; scout runs |
| WP7 | WSL: `wsl.rs`, `wsl-process.json`, the WSL branches (including the D13 `in-repository` check in `save_as.rs`, `process_requests.rs`, and `wsl.rs` `save_check`), `tests/wsl` | WP3, WP4b | implementer-xhigh |
| WP8 | review, packaged run, WSL run, converge, analyze | all | reviewer; implementer (T075); scout (T076) |

WP2, WP4a, and WP5a can run in parallel. WP3 and WP4b can run in parallel.

Main risks:
- WP4b: the path walk and the handle rename.
- WP3: the index publication order.
- WP5b starts only after 012 WP5 merges.
- Edit opens a dangerous type through its own edit verb (note N-2). The trust action `open` limits this to trusted repositories.
- The `in-repository` check of Save as compares the final paths of open handles, GUID form first and DOS form as the fallback (D7). A folder without either form refuses `unreadable`. A loopback alias of a local repository is not detected (D7 known limit). For a WSL repository, the DOS final path of the handle selects the distro rule of D13; a path through a distro symlink fails at the open (P11).

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

| Violation | Why it stays | Exit |
| --- | --- | --- |
| VI. Platform evidence: packaged IME record (closed 2026-12-14: the 2026-12-12 G1 gate holds the record, research R7 IME row) | No T068 record existed then. Constitution 4.1.0 VI sets the evidence for a shortcut on a non-editable focus: a CDP record and the cited engine source, with no control mutation. | T068 takes the record (research R7 IME row). Take it again when the WebView2 major version changes. |
