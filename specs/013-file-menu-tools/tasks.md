---

description: "Task list for the File menu: tools and OS actions feature"
---

# Tasks: File menu: tools and OS actions

**Input**: Design documents from `specs/013-file-menu-tools/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-013) and plan.md D14 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe of research.md R7 comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow the work packages of plan.md "Phases": Phase 1 is WP0, and Phases 2 to 10 are WP1 to WP7 (WP4 and WP5 have two parts each). Phase 11 is WP8: the review, the qualification runs, the converge, and the analyze. Story tasks carry `[USn]` labels.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US7).
- **Agent**: The phase heading names the agent of its work package.
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **012 dependencies**: "012 Tnnn" names a task of `specs/012-revert-from-history/tasks.md` (IDs as of commit 1d1090e9). A task that names one starts only after that 012 task is merged into the 013 branch.
- **Earlier specs**: T002 and T080 hold the only edits of `specs/001-desktop-qualification/` to `specs/012-revert-from-history/`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` (an empty scratch file) and `GIT_CONFIG_NOSYSTEM=1`. The diff tool is the repository-local stub `difftool.stub.cmd='sh stub.sh "$LOCAL" "$REMOTE" "$MERGED"'`, which logs its arguments and the SHA-256 of each side. No test touches a real repository, the user's configuration, or a real distro user's files.
- No test starts a real diff tool, editor, or console tool. A test that could reach Git's tool guess sets `--tool` or asserts that no process starts.
- A test that asserts a refusal asserts its code and reason, never a message text (spec SC-013).
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, Bun, or distro version, the OS build, and the architecture. A failed probe is a finding, not a red task.
- The Git probes (T004 to T007, T010 to T012) are cases of T013. Only T013 writes `tests/git/file-tools-facts.test.ts`.
- The Windows API probes (T008, T009, T079) are tracked tests in `tests/windows/file-tools-facts.test.ts`. T008 creates the file, and T009 and T079 add cases in that order. They call Win32 through FFI, as the `tests/windows` UIA harness does. They print `OBSERVATION` lines and skip with a reason off Windows. They never open or run a file.
- A scratch run of a probe is evidence for research.md R8 only. The probe task is ticked after its tracked test runs green with `ORIGIN` lines.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed 0.1.5 package. Packaged runs use an app-folder copy under `%LOCALAPPDATA%`.
- A test-only HKCU file association is removed in `finally`. Its removal is checked after the run.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

## Phase 1: WP0 — plan documents, doc notes, mockup, and probes

**Agent**: implementer (T001, T002, T080, and the doc fixes of T014); frontend-implementer with the `arbareto-ux` skill, no code (T003); implementer writes and scout runs the probes (T004 to T013, T066, T079); the main session presents the budgets to the user (T065).

### Documents and mockup

- [x] T001 Write `specs/013-file-menu-tools/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file from the plan design and the main-session decisions of 2026-11-25 (local scratch). Depends on nothing.
- [ ] T002 Add the plan.md D15 notes "Superseded in part by 013 (2026-11-25): …" at the end of each cited line, and change no test file: `specs/005-inspection-file-actions/spec.md:338` (exclusions; File history and the Files tab stay until 014), `:377` (FR-003, smudge filters under trust), `:390` (FR-013, Find file), `:395` and `:396` (FR-015, FR-016, History orders), `:401` (FR-018, History rows), and `:448` (FR-053, the B key and the row item); `specs/002-full-history/spec.md:202` (FR-040) and `specs/002-full-history/plan.md:232` (D6: F3 and Shift+F3 superseded in the file-list and diff scopes); `specs/004-workbench-ux/spec.md:469` (FR-097), `:527` (FR-062, presets also serve difftool), `:537` (FR-069), `:538` (FR-070, new classes, the trust action `open`, and texts), and `:580` (FR-087, B is region-scoped); `specs/001-desktop-qualification/contracts/operations.md:386` (§5 limits of contract Δ5), `:681` (§6 channel frames `shellOpen`, `fileMove`, and policy `difftool`), `:1045` (value display allowlist), and `:1097` (repository-controlled resolution). T080 holds the 012 notes that wait for the 012 scope update, and the S/Shift+S check. Re-read each line number before the edit. Depends on T001.
- [ ] T080 After the 012 tip b3dd9b8c or later (holds the scope update) is merged into the 013 branch: add the plan.md D15 notes to the `specs/012-revert-from-history/plan.md` D10 row-menu line and to `specs/012-revert-from-history/tasks.md` T032 (the "Copy path" group gives way to the 013 group 2). At that 012 tip, check whether the S/Shift+S inconsistency between the 012 plan and tasks that the 013 design noted still exists. When it does, fix it and record the exact lines in research.md R8; else record "not found at <012 tip>" there. Re-read each line number before the edit. Change no test file. Depends on T002 and the 012 tip b3dd9b8c or later (holds the scope update).
- [ ] T003 Build the mockup through the `arbareto-ux` skill on the 012 mockup canvas (main-session decision M5; the main session gives the link in the dispatch): one full-menu board for the History file list (groups 1 to 5 of plan.md D11, with the submenus open), one for the Commit view row menu, the rename dialog, the status "<n> diff tools open" with Close, the close prompt line for diff tools only and for a running mutation with diff tools (spec FR-019), the trust dialog lines, and the refusal texts of plan.md D12 with the Save as `unreadable` text, in the light theme, the dark theme, and a forced-colors theme. Present it to the user. Record the answers on the keys (M1) and each text in spec.md Clarifications and plan.md D11 and D12. Include the texts of the user answers of 2026-11-25 (close prompt buttons, `in-repository`) and the pending trust line of the action `open`. Status 2026-11-25: boards 10 to 15 are published on the 012 canvas; the user has not approved them yet. Depends on T001.

### Probes (research.md R7)

- [ ] T004 Probe P1, a case of T013 in `tests/git/file-tools-facts.test.ts`: a `diff=<x>` attribute with `diff.<x>.command` set; run `git difftool --tool=stub --no-prompt` on a modified file; record whether the stub or the `diff.<x>.command` program runs. Depends on T001. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T005 Probe P2, a case of T013 in `tests/git/file-tools-facts.test.ts`: `--tool=nosuch` and `--tool=tortoisemerge` with no command and no installed tool, stdin closed; record the exit code and the process records of the Job, which show that no process other than Git and its helper starts. Depends on T004. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T006 Probe P3, a case of T013 in `tests/git/file-tools-facts.test.ts`: `git diff --quiet --no-ext-diff --no-textconv -M -l1000 <rev> -- <p>` on a file with a clean filter and an equal working file; record the exit code. Depends on T005. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T007 Probe P4, a case of T013 in `tests/git/file-tools-facts.test.ts`: `git difftool --tool=stub --no-prompt -M -l1000 <base> -- <new> <old>` on a renamed file; record whether one call pairs the old and the new path. Depends on T006. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T008 Probe P5 and U3 in `tests/windows/file-tools-facts.test.ts` (new; FFI, skip off Windows): `AssocIsDangerous` and `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")` with the HRESULT for `.bat .cmd .exe .lnk .url .js .ps1 .hta .txt .docm`; also `.vbs` and `.msi`. For each type with an edit verb that `AssocIsDangerous` marks, print the edit command string from `AssocQueryStringW` only. The test never starts the command and never opens a file. Record the OS build and the architecture. `Local: Windows`. Depends on T001. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines. The scratch run showed an editor for every unsafe type with an edit verb, so FR-025 and note N-2 stay.
- [ ] T009 Probe P6: add a case to `tests/windows/file-tools-facts.test.ts`: the HRESULT of `SHOpenWithDialog` with `OAIF_EXEC` after Cancel, driven by UIA within a timeout, on a fixture file with inert text. The Job process records must show that no process starts. The case runs only when the implementer shows that it cannot open the file; otherwise T009 drops it and records P6 as unverified in research.md R7. The zone-prompt Cancel probe is dropped: `ShellExecuteExW` opens the file when no prompt shows. Its HRESULT stays unverified, and T037 and T040 handle it through fakes. `Local: Windows`. Depends on T008.
- [ ] T010 Probe P8, a case of T013 in `tests/git/file-tools-facts.test.ts`: with `GIT_DIFFTOOL_EXTCMD` set in the environment, record whether `git difftool --tool=stub` runs the stub or the `EXTCMD` program. Depends on T007. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T011 Probe P9, a case of T013 in `tests/git/file-tools-facts.test.ts`: a type-changed row (file to symbolic link); record the number of helper calls and the sides. Depends on T010. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T012 Probe P10, a case of T013 in `tests/git/file-tools-facts.test.ts`: a stub that exits 1; record the `git difftool` exit code with and without `--trust-exit-code`. Depends on T011. Scratch run 2026-11-25 (research.md R8); tick after the tracked test runs green with ORIGIN lines.
- [ ] T013 Fact gate: write the Git probes P1 to P4 and P8 to P10 as `tests/git/file-tools-facts.test.ts` (new) with the cases of T004 to T007 and T010 to T012, and add it to `tests/groups.json` `parallel`. Run it on Windows and in `Ubuntu-26.04`. Each run prints `ORIGIN`, the Git version, the OS build, and the architecture. P2 also prints the Job process records. The Windows scratch run of 2026-11-25 is in research.md R8; the tracked runs are open. Tick T004 to T007 and T010 to T012 after the green tracked runs. Copy every new `OBSERVATION` line into research.md R8 with the date and the versions. Update research.md R7 and plan.md D2 to D5 when a WSL result differs from the Windows result. When P2 shows a launch in WSL, stop and report before WP2. Depends on T001. T004 to T007 and T010 to T012 are its cases, not its prerequisites: they are ticked only after T013 is green. Agent: scout runs, implementer edits.
- [ ] T066 Probe P7 (moved from WP6 to WP0): build this branch with `bun run build:service` and `bun run package`, copy the resulting app folder under `%LOCALAPPDATA%` (harness rule), and start the copy's executable by its path. Never use the installed 0.1.5 candidate or its folder. Start it with `ARBARETO_PROFILE_ROOT` set to a scratch folder; change no installed file. Through CDP, attach a `keydown` listener to the page and record which of F3, Shift+F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, and B reach the page as `keydown`, with `key`, the modifier flags, and `repeat`. Print `OBSERVATION T066:` lines with the app version and the WebView2 version, and record them in research.md R8. A key that does not arrive goes back to the user with the mockup texts. Remove the listener and end the app by PID with a timeout. `Local: package`. Depends on T001.
- [ ] T079 Probe P11 (research.md R7): add cases to `tests/windows/file-tools-facts.test.ts`. Cover a junction (`mklink /J`, no admin rights), a symbolic-link folder (skip with a reason when the host cannot create one), a mounted-volume folder (skip with a reason when none exists), an SMB share (skip with a reason when none is reachable), and a OneDrive folder if one exists. Open each folder with `FILE_FLAG_BACKUP_SEMANTICS` and without `FILE_FLAG_OPEN_REPARSE_POINT`. Call `GetFinalPathNameByHandleW(FILE_NAME_NORMALIZED | VOLUME_NAME_GUID)` and print the returned path or the Win32 error. The test removes its own links in `finally`. Add a `shellOpen` OneDrive-folder case (skip with a reason when no OneDrive folder with a placeholder subfolder exists): through FFI, open the placeholder subfolder with `FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT`, read `FileAttributeTagInfo` with `GetFileInformationByHandleEx`, and print the attributes and the reparse tag. The result shows whether the reveal walk that `shellOpen` reuses (plan.md D5, `file_facts.rs:1277-1297`) stops at that folder. When it stops, record it as a user decision in plan.md "Open items" and do not change the rule. WSL cases (`Local: WSL`, in `Ubuntu-26.04`, alone on the host; skip with a reason when the distro is absent): in an owned fixture folder of the distro, a directory symlink with a relative target and one with an absolute target; open each through the WSL share as above and print the returned path or the Win32 error, so the result shows whether Windows follows a distro symlink over the share; also a Windows directory symlink to the share root of the distro (skip with a reason when the host cannot create one), opened the same way. For a handle on the WSL share, print the result of both `VOLUME_NAME_GUID` and `VOLUME_NAME_DOS`. Remove the distro fixture and the Windows link in `finally`. Record the results in research.md R8, and update plan.md D7 and D13 and the T070 cases when a kind gives no path or Windows does not follow a distro symlink. `Local: Windows`. Depends on T009. Runs before WP4a.

### Budgets

- [x] T065 Fix the budgets (moved from WP6 to WP0, main-session decision M8): present plan.md "Budgets" B1 to B8 to the user before WP1 starts. Record the fixed values in spec.md SC-010 and plan.md "Budgets", and the approval in research.md R8 (constitution VII). Depends on T001. Done 2026-11-26: the user approved B1 to B8 as proposed ("Approve all as proposed"). Recorded in spec.md SC-010 and M8, plan.md "Budgets" and row VII, and research.md R8.

### Analysis

- [ ] T014 Run `/speckit-analyze` for 013 with `SPECIFY_FEATURE_DIRECTORY=specs/013-file-menu-tools` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding in the 013 documents. Depends on T002, T008, T009, T013, T065, T066, T079.

---

## Phase 2: WP1 — contracts

**Agent**: implementer. Depends on T014, T065 (budgets fixed), and 012 T008.

- [ ] T015 Write failing contract tests in `tests/contracts/file-tools-contract.test.ts` and the vectors `tests/vectors/valid/file-tools-*.json` and `tests/vectors/invalid/file-tools-*.json`: the payloads of data-model §1 (`openDifftool` History and Commit-view sources, `openFile`, `saveFiles`, the `revealPath` union, `rename-file`, `stop-tracking`), the results of data-model §9, the reasons of data-model §8, the limits of contract Δ5, the `difftool` environment policy of contract Δ6, `saveFiles` in `NATIVE_FIRST`, the `TrustAction` values `difftool`, `revision`, and `open`, the reasons `in-repository`, `target-name`, and `both-names`, and the invalid vectors of contract Δ8. Update the exact `EnvironmentPolicy` list in `tests/contracts/history-contract.test.ts:265` to hold `difftool`. Decide the open items of contract Δ2 (marker actions), Δ4 (the Save as byte frame from the service to the shell), and Δ7 (refusal carrier) and record them in contracts/operations.md. For the Δ4 frame, record its bounds (the bytes per frame, at most `REVISION_FILE_BYTES` per file, at most `SAVE_TOTAL_BYTES` per action) and its Cancel behavior (which side ends the stream, and that the shell then removes every file and empty folder that the action created), and the reason for a frame above its byte bound: the existing reason `limit` (`OUTPUT_LIMIT`, data-model §8), which the shell gives in its `saveFiles` reply. Add the Save as byte frame to the T002 note for `specs/001-desktop-qualification/contracts/operations.md:681` (§6 channel frames). Add the file to `tests/groups.json` `parallel`. Depends on T014, T065.
- [ ] T016 Implement the contracts in `src/contracts/operations.ts`, `src/contracts/envelope.ts`, `src/contracts/channel.ts` (`EnvironmentPolicy` `difftool`, the `rename-file` and `stop-tracking` marker actions), `src/contracts/limits.ts`, `src/contracts/errors.ts`, and `src/contracts/git-environment.json`. Then run `bun run export:schemas` for `src/contracts/schemas/`. Depends on T015.
- [ ] T017 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, and `bun run test:fast`. Control mutation: remove `GIT_DIFFTOOL_EXTCMD` coverage (the `GIT_DIFFTOOL_` prefix) from the `difftool` policy in `git-environment.json`; `test:contracts` must turn red. Depends on T016.

---

## Phase 3: WP2 — service: diff tool, revision copies, save, reveal

**Agent**: implementer-xhigh. Depends on T017, T013, 012 T015, and 012 T026.

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T018 [P] [US1] Write failing tests in `tests/git/file-tools-difftool.test.ts` (SC-001): the stub's sides for each variant of plan.md D3 on modified, added (`/dev/null` left), deleted (`/dev/null` right), renamed, binary, root-commit, and merge-parent-2 rows; Commit-view unstaged and staged rows with a rename; the `submodule`, `link`, and `type-changed` refusals for all three History variants and both Commit-view lists; `shallow` for "Parent → this commit" and "Parent → working file"; the `added`, `deleted`, `untracked`, and `conflicted` refusals; the equality check (exit 0 refuses `no-difference`, exit 1 launches, other gives `GIT_FAILED`); a tool save lands in the working file; one process per file in one Job; 11 files refuse `difftool-limit`; Cancel ends every child; the 4-hour ceiling (test override of the limit) ends every child with `ended{ceiling}`; a Git error gives `GIT_FAILED` with the stderr tail as text; every argument array holds `--tool=<name>` and `--no-prompt`; every `difftool` call has a closed stdin, and its run limits equal `CeilingLimits`. Depends on T017.
- [ ] T019 [P] [US1] Write failing tests in `tests/git/file-tools-resolve.test.ts` (SC-002): the key order of plan.md D2; the last entry wins; an empty value skips; an inexact entry refuses `unreadable`; `a/b`, `a\b`, `.`, `..`, and `CON` refuse `difftool-name`; the exec-path branch (`bc3` through `bc`); `difftool.<x>.path` alone refuses `unknown-difftool`; no tool refuses `no-difftool`; in each refusal, zero processes start (process records of the Job). Depends on T017.
- [ ] T020 [P] [US1] [US2] Write failing tests in `tests/git/file-tools-trust.test.ts` (SC-003): a local `difftool.stub.cmd`, `diff.tool`, `filter.<x>.smudge`, `core.fsmonitor`, and `diff.<x>.command` ask for class `difftool`; the same keys from the owned global file do not ask; a local smudge filter asks for class `revision` on "Open this version" and Save as; in an untrusted repository with a local smudge filter, "Open this version" gives exactly one prompt that names both the class `revision` and the trust action `open`, and a denial starts no Git process and sends no `shellOpen`; the trust action `open` for each of Open working file, Open working file with…, Edit working file, Open this version, and Open this version with… (`{changesId, fileId}`), and for Commit-view Edit file, Open file, and Open file with… (`{entryId}`): the states `untrusted` and `changed` ask, a stored and a session approval do not ask, and an input-limited listing refuses with the existing trust text; a denied prompt starts no process and sends no `shellOpen`; `valueShown` lists the new keys. Depends on T017.
- [ ] T021 [P] [US2] Write failing tests in `tests/git/file-tools-revision.test.ts` (SC-006): the copy bytes equal `git cat-file --filters --path=<p> <blob>` with `core.autocrlf=true`, `eol=crlf`, and a smudge filter; the path `revisions/<sessionId>/<uuid>/<name>`; `CON.txt` and a non-UTF-8 name refuse `name`; a blob above `REVISION_FILE_BYTES` (test override of the limit) gives `OUTPUT_LIMIT` and leaves no file; deleted, submodule, and link rows refuse; the service log holds no file content (spec FR-004). Depends on T017.
- [ ] T022 [P] [US3] Write failing tests in `tests/git/file-tools-save.test.ts` (SC-007) through a fake native runner that returns the dialog result and records the streamed bytes: the streamed bytes of each file equal `git cat-file --filters --path=<p> <blob>`; the forwarded request holds the worktree root, the Git directory, and the common directory; the shell refusals `in-repository`, `unreadable`, `exists`, and `name` reach the result, and no byte is streamed (T038 tests the shell check and the writes); Cancel stops the stream; the count, per-file, and total limits refuse; the Δ4 byte frame of T015: no frame exceeds its byte bound, the frames of a file sum to its streamed size, a file above `REVISION_FILE_BYTES` or an action above `SAVE_TOTAL_BYTES` sends no further frame, and Cancel in the middle of a file sends no frame after it; submodule, link, deleted, and folder rows refuse. Depends on T017.
- [ ] T023 [P] [US6] Write failing tests in `tests/git/file-tools-paths.test.ts` and add cases to `tests/contracts/wsl-route.test.ts`: `revealPath` with `source` resolves through the listing; `absent` retries once with the parent folder; a second `absent` gives the existing reason; `linuxPathOf` inverts `identityOf` for distro paths and refuses non-UTF-8. Depends on T017.
- [ ] T024 Add the files of T018 to T023 to `tests/groups.json` `parallel`. Depends on T018 to T023.

### Implementation

- [ ] T025 [US1] Implement plan.md D2 and D3 in `src/git-service/file-tools.ts` (new): tool resolution, the usable-tool check, the argument arrays, the equality check, one Job per operation, the stderr tail. Add the commands to `src/git-service/commands.ts`, the `difftool` policy to `CONTEXT_POLICIES.registeredOperation` in `src/git-service/git-runner.ts` with the `mergetool` rules for a closed stdin (`git-runner.ts:484`) and `CeilingLimits` (`:487`), and the `openDifftool` registration outside the read scheduler in `src/git-service/session.ts`. Depends on T024.
- [ ] T026 [US1] [US2] Implement the trust classes `difftool` and `revision` and the trust action `open` of plan.md D4 in `src/git-service/trust.ts` (`ProgramKey`, key classification, `valueShown`, `approvalRequired`). Depends on T025.
- [ ] T027 [US2] [US3] Implement plan.md D6 and D7 in `src/git-service/file-tools.ts` (revision streaming, `openFile` with the trust action `open` before `shellOpen`, the `saveFiles` service part: the three repository paths in the forwarded request and the byte stream to the shell), `src/git-service/session.ts`, and `src/git-service/native-runner.ts` (`shellOpen` and the `saveFiles` forward). Depends on T026.
- [ ] T028 [US6] Implement the `revealPath` union and the parent-folder retry in `src/git-service/session.ts`, and `linuxPathOf` in `src/contracts/wsl-route.ts`. Depends on T027.
- [ ] T029 WP2 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git`. Control mutation 1: drop `--tool` from the argument arrays; T018 or T019 must turn red. Control mutation 7: drop the size bound; T021 must turn red. Record both in research.md R8. Depends on T028.

---

## Phase 4: WP3 — service: Rename / move and Stop tracking

**Agent**: implementer-xhigh. `src/git-service/file-move.ts` is new. Depends on T029.

### Tests (write first)

- [ ] T030 [US4] Write failing tests in `tests/git/file-move.test.ts` (SC-008) for `rename-file`: each refusal of plan.md D8 (`untracked`, `link`, `submodule`, `index-flag`, unmerged, unfinished operation, `absent`, `same-path`, `path` for a target that is not strict UTF-8, `target-name` for `CON.txt`, `target-tracked`, `target-folder`, `target-exists`, `case-only` on Windows), each with the index digest and every working byte unchanged; a `.git/x` target and the protectNTFS target `sub/git~1` (the fixture creates the folder `sub/`, so the review passes and Git's index update runs) give `GIT_FAILED` with the stderr tail, nothing published, and the index digest and every working byte unchanged (never `path`); a success with staged and unstaged changes: the index entry moves with the same mode and oid, and the working SHA-256 stays; the index result equals `git mv` on a copy (index bytes only); a publish fault injection; a `fileMove` failure after the publication gives `index-only`; the 008 `index-change-hook` refusal; a change between the review and the run refuses. Depends on T029.
- [ ] T031 [US5] Add failing tests to `tests/git/file-move.test.ts` for `stop-tracking`: an entry equal to HEAD leaves the index (equals `git rm --cached` on a copy) and the working SHA-256 stays; a staged entry refuses `staged`; `untracked`, `submodule`, `index-flag`, `unborn`, unmerged, an unfinished operation, the index lock, and the 008 `index-change-hook` refuse, each with the index digest and the working bytes unchanged; an injected `update-index` failure gives `GIT_FAILED` with nothing published; a change between the review and the run refuses; the working file is never opened for write. Depends on T030.
- [ ] T032 Add `tests/git/file-move.test.ts` to `tests/groups.json` `parallel`. Depends on T031.

### Implementation

- [ ] T033 [US4] Implement `rename-file` in `src/git-service/file-move.ts` (new): the review of data-model §7, the candidate lines, `publishPart`, the `fileMove` request, and the fresh read. Export the needed helpers from `src/git-service/revert.ts` (`indexEntriesOf`, `factsOf`, `lockRefusal`, `publishPart`) without behavior change, and dispatch the action in `src/git-service/workbench-review.ts`. Depends on T032.
- [ ] T034 [US5] Implement `stop-tracking` in `src/git-service/file-move.ts`: plan.md D9. Depends on T033.
- [ ] T035 WP3 verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:git` with every 008 and 012 suite green. Control mutation 5: drop the staged check in Stop tracking; T031 must turn red. Record it in research.md R8. Depends on T034.

---

## Phase 5: WP4a — Rust: open, dialogs, close prompt

**Agent**: implementer. `Local: Rust`. Depends on T017 and T079 (probe P11). Runs beside WP2 and WP5a.

- [ ] T036 Check research.md R7 U4: list the `windows` crate features that `IFileSaveDialog`, `SHOpenWithDialog`, `AssocIsDangerous`, `AssocQueryStringW`, and `PathFindExtensionW` need, and add the missing ones to `src-tauri/Cargo.toml`. Run `cargo check --locked --manifest-path src-tauri/Cargo.toml`. When `Cargo.lock` must change, regenerate it in the same change and report it. Record the result in research.md R8. `Local: Rust`. Depends on T017.
- [ ] T037 [P] [US2] Write failing cargo unit tests in `src-tauri/src/open_file.rs` (new) with a fake Win32 trait: a dangerous type makes no `ShellExecuteExW` call and no `SHOpenWithDialog` call, below the worktree root and below the revisions folder; a link in the final component replies `link`; a missing edit verb refuses `no-edit-verb`; the mask never holds `SEE_MASK_NOZONECHECKS`; `lpDirectory` is null; `lpVerb` is null for `open` and "edit" for `edit`; `openWith` passes `OAIF_EXEC`; the T009 Cancel HRESULTs give `canceled`. `Local: Rust`. Depends on T036.
- [ ] T038 [P] [US3] Write failing cargo unit tests in `src-tauri/src/dialogs.rs` for `Native::pick_save_file(name)` through the fake `Native`: `Some(path)`, `None` on Cancel, and `Err`; the options hold `FOS_OVERWRITEPROMPT`, `FOS_NOREADONLYRETURN`, and `FOS_FORCEFILESYSTEM`. Test the `in-repository` check of plan.md D7 with fake final paths: a chosen folder equal to the worktree root, a subfolder of it, the Git directory, and the common directory refuse `in-repository`; a folder whose final path only shares a name prefix with a root (`repo2` beside `repo`) passes; a junction or a link whose final path lies outside passes, and one whose final path lies inside refuses `in-repository`; a failed open or final-path read refuses `unreadable`; the chosen-folder handle stays open until the write ends; no refusal writes a file. Test the writes relative to the kept handle: one file writes the sibling temp file and replaces the target only after the complete write; a failure mid-write leaves the target unchanged and no temp file; several files keep the layout below the longest common folder; Cancel and an injected create failure remove every created file and empty folder. Test the Δ4 byte frame of T015 on the shell side: a frame above its byte bound, a file whose frames exceed `REVISION_FILE_BYTES`, and an action whose frames exceed `SAVE_TOTAL_BYTES` each end the action with the reason `limit`, leave the target unchanged, and remove every created file and empty folder; a Cancel between frames does the same. Also test the trust dialog texts for the classes `difftool` and `revision` and the action `open` (plan.md D12). `Local: Rust`. Depends on T036.
- [ ] T039 [P] [US1] Write failing cargo unit tests in `src-tauri/src/close.rs`: with only diff tools open, the close prompt names the `openDifftool` operation with its count, and its buttons are "Close tools and exit" and "Stay open", with "Stay open" as the default; with a running mutation and open diff tools, the existing mutation prompt keeps "Interrupt and close" and "Stay open" and adds the line "<n> diff tools are open. Save your changes in them first." `Local: Rust`. Depends on T036.
- [ ] T040 [US2] Implement `src-tauri/src/open_file.rs` (plan.md D5: the STA thread of the `links.rs` pattern, the injectable trait) and its registration in `src-tauri/src/lib.rs`. Depends on T037.
- [ ] T041 [US3] Implement `pick_save_file` in `src-tauri/src/dialogs.rs`, and the `saveFiles` native-first prepare in `src-tauri/src/service.rs`: the kept chosen-folder handle, the `in-repository` and `unreadable` checks of plan.md D7, and the writes relative to that handle with `file_facts::create_relative` (the service streams only the bytes), the trust dialog texts of plan.md D12 in `src-tauri/src/dialogs.rs`, and the IPC entry in `src-tauri/src/ipc.rs`. Depends on T038, T040.
- [ ] T042 [US1] Implement the close prompt line and both button sets of spec FR-019 in `src-tauri/src/close.rs`. Depends on T039.
- [ ] T043 WP4a verification: `cargo test --locked --manifest-path src-tauri/Cargo.toml` and `cargo check --locked --manifest-path src-tauri/Cargo.toml`. Control mutation 2: drop the `AssocIsDangerous` check; T037 must turn red. Control mutation 3: add `SEE_MASK_NOZONECHECKS`; T037 must turn red. Record both in research.md R8. `Local: Rust`. Depends on T041, T042.

---

## Phase 6: WP4b — Rust: shellOpen, fileMove, policy, cleanup

**Agent**: implementer-xhigh. `Local: Rust`. Depends on T043. Runs beside WP3.

- [ ] T044 [P] Write failing cargo unit tests in `src-tauri/src/process_requests.rs`: `shellOpen` walks the path as reveal does and refuses a link in the final component, a folder, an absent path, and a path outside its root; a junction at a folder component refuses `path`; with a faked reparse tag without the name-surrogate bit, the tag at a folder component refuses `path`, and the same tag at the final component gives a file fact and opens (spec FR-026); `fileMove` refuses without a `started` `rename-file` marker, refuses an existing target (`target-exists`), an identity mismatch (`identity`), and `case-only`; `policy_fits` admits `difftool`, and its `Limits::Ceiling` pairing (`process_requests.rs:4783`, `:4792`) admits `difftool` as it admits `mergetool`; the revisions cleanup removes a folder whose mutex it can take and keeps a folder whose mutex is held. `Local: Rust`. Depends on T043.
- [ ] T045 [P] Write failing cargo unit tests in `src-tauri/src/git_env.rs`: the `difftool` environment sets `GIT_EDITOR=:` and `GIT_TERMINAL_PROMPT=0` and strips `GIT_DIFFTOOL_EXTCMD`, every `GIT_DIFFTOOL_` variable, `GIT_DIFF_TOOL`, `GIT_MERGETOOL_GUI`, and `GIT_EXTERNAL_DIFF`. `Local: Rust`. Depends on T043.
- [ ] T046 [P] Write failing cargo unit tests in `src-tauri/src/file_replace.rs`: `rename_as` with `replace=false` on the verified handle refuses an existing target and leaves both files unchanged. `Local: Rust`. Depends on T043.
- [ ] T047 Implement the non-replacing move in `src-tauri/src/file_replace.rs` (`rename_as`, `:318-345`, `:459`). Depends on T046.
- [ ] T048 Implement `shellOpen`, `fileMove`, the `difftool` `policy_fits` entry with the `Limits::Ceiling` pairing of `mergetool`, and the revisions cleanup at shell start (`take_mutex` of `src-tauri/src/settings.rs`) in `src-tauri/src/process_requests.rs`, and the `difftool` environment in `src-tauri/src/git_env.rs`. Depends on T044, T045, T047.
- [ ] T049 WP4b verification: `cargo test --locked --manifest-path src-tauri/Cargo.toml` and `cargo check --locked --manifest-path src-tauri/Cargo.toml`. Control mutation 4: `replace=true` in `fileMove`; T044 or T046 must turn red. Record it in research.md R8. `Local: Rust`. Depends on T048.

---

## Phase 7: WP5a — frontend: keys, submenus, menu model

**Agent**: frontend-implementer (preloads `vercel-react-best-practices` and `web-design-guidelines`). Depends on T017, the mockup T003, probe P7 (T066, in WP0), and 012 T037 (scope `commitFileList`).

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T050 [P] [US1] Write failing tests in `tests/contracts/shortcuts-013.test.ts` (SC-009): `scopedAction` gives the actions of plan.md D11 for every key in `commitFileList`, `diff`, `changesList`, and `stagedList`; the page handler returns null for F3 and Shift+F3 inside `FILE_TOOL_SCOPE` and keeps the 002 match action in the Filter files input, the History filter, and elsewhere; Shift+F3 does nothing in the scopes; H, F, T, and Ctrl+Shift+F do nothing; a composing event gives null; in an editable field, also inside `FILE_TOOL_SCOPE`, F3 keeps the 002 match action and starts no diff tool; a held F3 (one keydown, then keydown events with `repeat: true`) starts exactly one action; each new `KEYS` entry has its `aria` (order "Shift+Alt+F3") and `text`; `BY_KEY` holds one action per scope and key. Depends on T017, T003, T066.
- [ ] T051 [P] Write failing tests in `tests/contracts/action-menu-submenu.test.tsx`: a submenu opens with ArrowRight and Enter and closes with ArrowLeft and Escape; focus returns to the parent item; radio items show the checked state with `aria-checked`; an unavailable item shows its reason; each item has a tooltip with its key. Depends on T017, T003.
- [ ] T052 [P] Write failing tests in `tests/contracts/file-menu.test.ts` for `src/frontend/history/file-menu.ts`: the groups and order of plan.md D11 for History rows and Commit-view rows; the availability reason per row kind (modified, added, deleted, renamed, binary, submodule, link, type change, folder, shallow listing, unfinished operation), with submodule, link, and type change unavailable in all three difftool variants and on Commit-view rows, and `shallow` on both parent variants; "Parent <i> → this commit" for a merge commit; "Save <n> files…" for several rows; no 014 item rendered; no Rename, Stop tracking, or Copy path(s) in the Commit view. Depends on T017, T003.
- [ ] T053 Add the files of T050 to T052 to `tests/groups.json` `parallel`. Depends on T050 to T052.

### Implementation

- [ ] T054 [P] Implement plan.md D11 keys in `src/frontend/keyboard/shortcuts.ts`: `FILE_TOOL_SCOPE`, the F3 line change of the page handler, and the scope entries. Depends on T053.
- [ ] T055 [P] Implement submenus and radio items in `src/frontend/components/action-menu.tsx`. Depends on T053.
- [ ] T056 [P] Implement the menu model in `src/frontend/history/file-menu.ts` (new). Depends on T053.
- [ ] T057 WP5a verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:fast`. Control mutation 6: let the page handler claim F3 inside `FILE_TOOL_SCOPE`; T050 must turn red. Record it in research.md R8. Depends on T054, T055, T056.

---

## Phase 8: WP5b — frontend: wiring, dialogs, texts

**Agent**: frontend-implementer. Depends on T057, T029, T035, and 012 T040 (012 WP5 merged).

### Tests (write first; do not edit `tests/groups.json`)

- [ ] T058 [P] [US1] Write failing tests in `tests/contracts/file-tools-menus.test.tsx` (SC-009, SC-012): the History row menu and the Commit-view row menu by right click, Shift+F10, and the Menu key; every item sends the payload of data-model §1 and no path; the status "<n> diff tools open" with Close sends Cancel; the trust prompt for `difftool`, `revision`, and `open` (`trust/ask.ts`); the refusal texts of plan.md D12 by reason, with the two `dangerous` texts by version, `in-repository`, the Save as `unreadable` text, `target-name`, `both-names`, and the 4-hour text; Copy path(s) texts for relative, full, and WSL forms, distinct and joined with a line feed; Show in Explorer with `source`; B opens blame; Find file… focuses the Filter files field; Sort and group by orders rows by path, extension, and status, as tree and flat, and the choice survives a remount and a profile reload (the saved pane layout read back from the profile); F4, Shift+F4, Ctrl+Shift+F4, and F3 on Commit-view rows. Depends on T057.
- [ ] T059 [P] [US4] Write failing tests in `tests/contracts/rename-dialog.test.tsx`: the field "New path" prefilled; Enter runs the review; Escape cancels and returns focus; the line on staged and unstaged changes; the service refusal shows its reason; the dialog has an accessible name and visible focus. Depends on T057.
- [ ] T060 Flip the old tests on purpose: in `tests/contracts/history-revert-menus.test.tsx`, the 012 "Copy path" group now expects the 013 group 2 (only after the 012 scope update is merged); in `tests/contracts/shortcuts-005.test.ts`, the key loop includes the 013 keys. Add the files of T058 and T059 to `tests/groups.json` `parallel`. Depends on T058, T059, and T080 for the 012 "Copy path" flip.

### Implementation

- [ ] T061 [P] Implement the texts of plan.md D12 in `src/frontend/history/file-tools-text.ts` (new). Depends on T060.
- [ ] T062 [P] [US4] Implement `src/frontend/history/RenameDialog.tsx` (new) as a house dialog. Depends on T060.
- [ ] T063 Implement the wiring in `src/frontend/history/CommitChanges.tsx` (the row menu from `file-menu.ts`, the keys before the modifier early return at `:394`, `HistoryPanes.order`, `commitRows` group level), `src/frontend/changes/ChangesPane.tsx` (Commit-view items of plan.md D11), `src/frontend/app/Workbench.tsx` (operation tracking, the diff tool status, Find file focus), and `src/frontend/trust/ask.ts` (classes `difftool` and `revision`, action `open`). Depends on T061, T062.
- [ ] T064 WP5b verification: `bun run typecheck`, `bun run test:contracts`, and `bun run test:fast`. Control mutation: send a path from the renderer in `openFile`; T058 must turn red. Depends on T063.

---

## Phase 9: WP6 — packaged tests through an app-folder copy

**Agent**: implementer writes; scout runs. `Local: Windows`, `Local: package`. Depends on T049, T064, and 012 T044 (`readAppFolder` and `ARBARETO_APP_DIR`).

T065 (budgets) and T066 (probe P7) moved to Phase 1; their IDs stay.

- [ ] T067 Probe U2: register a test-only HKCU association for a test extension that starts the GUI stub from `tests/windows/merge-tool-fixture.ts`, with an "edit" verb; record whether `ShellExecuteExW` sees it without a restart; remove it in `finally` and check the removal. Record the result in research.md R8. `Local: Windows`. Depends on T049, T064.
- [ ] T068 [P] Write `tests/windows/file-tools-packaged.test.ts` through `findInstalledApp(readAppFolder)`, `ARBARETO_PROFILE_ROOT`, CDP, and UIA: F3 starts the GUI stub from `tests/windows/merge-tool-fixture.ts` in the operation Job, and the stub is gone 5 s after Close and after app close (SC-004); a stub save to the working file shows in the Commit view after its refresh (spec FR-015); Open and Edit reach the stub through the T067 association; a `.bat` file starts nothing through Open and through Ctrl+F3 (SC-005); F3, F2, and B during an IME composition do nothing (spec FR-052, constitution VI): drive the composition through CDP `Input.imeSetComposition` on the app-folder copy, with the focus on the file list, not on an editable field; control mutation 8 (plan.md D14, run in T075) must turn this case red; row VI of plan.md passes only with this CDP evidence and the red mutation 8; when the harness cannot drive the composition, stop and ask the user for a waiver, and do not skip silently; row VI then stays "VI not met: packaged IME unverified", and it adds "user waiver recorded" only after the user gives a waiver, with its date in research.md R7; a waiver does not unblock the 013 merge (plan.md note N-5); record the result, or the waiver, in research.md R7 (IME row) and R8; UIA drives the native Save dialog and the folder dialog; Save as into a real junction (created with `mklink /J`, no admin rights, removed in `finally`) that points into the worktree refuses `in-repository`, and one that points outside the repository saves; the rename dialog; the menus by right click, Shift+F10, and the Menu key; text sizes 150% and 225% and a contrast theme (SC-012). Depends on T067.
- [ ] T069 [P] Write `tests/windows/file-tools-perf.test.ts` with the T065 budgets and the 008 method: busy state, tool start, equality check, open, a 512 MiB copy, a 1,000-file save, rename, stop tracking, Close; the 001 SC-005 input targets during every action (spec FR-058). Depends on T065, T067.

---

## Phase 10: WP7 — WSL

**Agent**: implementer-xhigh. `Local: WSL`, alone on the host. Depends on T035 and T049.

- [ ] T070 [US7] Write failing tests in `tests/wsl/file-tools-wsl.test.ts` on `tests/wsl/workbench-wsl-harness.ts` in `Ubuntu-26.04` (SC-011): the difftool stub in the distro for each variant; the exec-path check with `test -f`; `difftool` policy and `GIT_EDITOR=:`; the copy and save bytes equal the distro `cat-file --filters`; the `ln`/`rm` rename keeps mode 0755, the owner, and the link count, and refuses an existing target; a changed inode or size refuses `identity`; an injected `rm` failure gives `both-names` with both names on disk; the `in-repository` check of plan.md D13: the rule follows the final path of the opened chosen-folder handle, never the dialog text; a chosen folder in the distro at the worktree root, below it, in the Git directory, or in the common directory refuses `in-repository` through `realpath -e` and the 001 §11 identity probe of the canonical path and its parents; a distro directory symlink to the worktree root with a relative target, and one with an absolute target, each refuse `in-repository`; a Windows directory symlink to the share root of the distro, with the chosen folder below it at the worktree root, refuses `in-repository` (skip with a reason when the host cannot create a symbolic link; a skip never counts as a pass); a chosen folder on another file system in the distro (a tmpfs mount below the worktree root, whose identity reply is `mixed-location` or `no-fs-uuid`) counts as no match for that path, and its parents still compare, so it refuses `in-repository` (001 contracts/operations.md:1663; skip with a reason when the test cannot mount one, and a skip never counts as a pass); a `realpath` failure and a probe reply without an `id` line refuse `unreadable`; a Windows folder outside the distro passes; a Linux name without an exact Windows form refuses `path`; the Copy WSL path(s) text. Add the file to `tests/groups.json` `serial` with the reason "WSL file tools in the distro". Depends on T035, T049.
- [ ] T071 Probe U1: in `Ubuntu-26.04`, record whether a distro GUI diff tool started by `git difftool` opens a window through WSLg or interop, and what Git returns when it cannot. Record the result in research.md R8. `Local: WSL`. Depends on T070.
- [ ] T072 [US7] Implement plan.md D13: `Mode::Difftool` in `src-tauri/src/wsl.rs`, `difftool) export GIT_EDITOR=: ;;` in `src/contracts/wsl-process.json`, and the WSL branches in `src/git-service/file-tools.ts` and `src/git-service/file-move.ts` (the move script). T072 owns the WSL `in-repository` check of plan.md D13: the WSL rule selection on the chosen-folder handle that T041 opens and keeps, in `src-tauri/src/service.rs`; `realpath -e` inside the existing `identity` script, with `found realpath "$(readlink -f -- /usr/bin/realpath)"` in the `probe` script, pinned as `stat` is (`src/contracts/wsl-process.json:82-89`), `realpath` in `PROBED`, and a `REALPATH` argument beside `STAT` and `PERL` in `wsl::identities` (`src-tauri/src/wsl.rs`); and the identity probe on the path and its parents through `wsl_identity` in `src-tauri/src/process_requests.rs`. Depends on T071.
- [ ] T073 WP7 verification: `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `bun run typecheck`, and `bun run test:all` for `tests/wsl/file-tools-wsl.test.ts`, alone on the host. `Local: WSL`. Depends on T072.

---

## Phase 11: WP8 — review, qualification runs, converge, and analyze

- [ ] T074 Independent review: dispatch `reviewer` on the WP1 to WP7 diff. It runs `ponytail-review` and a manual correctness, security, and heuristics review, with explicit scrutiny of the trust classes, the environment policy, the open guards, and the rename publication, plus `web-design-guidelines` for the UI diff. Record the findings, causes, remedies, and unverified claims in research.md R8. Fix CRITICAL and HIGH findings before T075. Depends on T068, T069, T073.
- [ ] T075 Packaged run through an app-folder copy: `bun run build:service`, `bun run package`, copy the app folder under `%LOCALAPPDATA%` as 012 T041 recorded it, set `ARBARETO_APP_DIR`, and run `bun run test:windows` for `tests/windows/file-tools-packaged.test.ts`, `tests/windows/file-tools-perf.test.ts`, and the 012 packaged tests. Each run prints `ORIGIN` with the SHA-256. Check that the installed 0.1.5 uninstall entry and the SHA-256 of its `arbareto.exe` stay unchanged, and that no test HKCU association stays. Control mutation 8 (plan.md D14): apply the mutation (drop the composing guard of the region handlers) in a scratch copy of the source, never in a tracked file. The scratch copy is a git worktree or an exported tree outside the repository's tracked paths. Package a build of the mutated copy and run the T068 IME case once on it. The case must turn red. Then package the unmutated source again and rerun the T068 IME case on that build. Both runs print `ORIGIN` and the SHA-256 of their app. The SHA-256 of the unmutated rebuild must equal the SHA-256 of the evidence run (the first packaged run of T075, which gives the T068 evidence). When mutation 8 stays green, stop and ask the user for a waiver; row VI stays "VI not met: packaged IME unverified" (plan.md note N-5). Record the results and the mutation 8 result in research.md R8, and update the research.md R7 IME row. `Local: package`. Depends on T074. Agent: implementer.
- [ ] T076 WSL run: `bun run test:all` serial group with `tests/wsl/file-tools-wsl.test.ts` and the 012 WSL suites, alone on the host. Record the results in research.md R8. `Local: WSL`. Depends on T074. Agent: scout.
- [ ] T077 Run `/speckit-converge` for 013 with `SPECIFY_FEATURE_DIRECTORY=specs/013-file-menu-tools` and `SPECIFY_FEATURE_NO_PERSIST=1`. Depends on T075, T076.
- [ ] T078 Run `/speckit-analyze` for 013 with the same variables. Fix every CRITICAL and HIGH finding. Depends on T077.

---

## Dependencies and parallel work

- WP0 (T001 to T014, T065, T066, T079) blocks everything. T080 waits for the 012 tip b3dd9b8c or later (holds the scope update) and blocks T060 and so WP5b. T003 (mockup) blocks WP5a and WP5b only. T013 (fact gate) blocks WP2. T065 (budgets) blocks WP1. T066 (probe P7) blocks T050. T079 (probe P11) blocks WP4a.
- WP1 (T015 to T017) blocks WP2, WP4a, and WP5a. It also waits for 012 T008.
- WP2 (T018 to T029) waits for 012 T015 and 012 T026. It blocks WP3 and WP5b.
- WP3 (T030 to T035) blocks WP5b and WP7.
- WP4a (T036 to T043) runs beside WP2 and WP5a. It blocks WP4b.
- WP4b (T044 to T049) runs beside WP3. It blocks WP6 and WP7.
- WP5a (T050 to T057) waits for 012 T037. WP5b (T058 to T064) waits for 012 T040. WP5b blocks WP6.
- WP6 (T067 to T069) waits for 012 T044. WP6 and WP7 (T070 to T073) block Phase 11.
- Parallel groups: T013 holds the Git probes in one file, beside the Windows facts chain T008, T009, T079 and beside T066; T018 to T023; T037 to T039; T044 to T046; T050 to T052; T054 to T056; T058 and T059; T061 and T062; T068 and T069.
- WSL tasks (T070 to T073, T076), the WSL cases of T079, and packaged runs (T066, T075) run alone on the host.
- `tests/groups.json`: T013, T015, T024, T032, T053, T060, and T070 each add lines. When two work packages run at the same time, the orchestrator merges these one-line additions. Otherwise run them in sequence.

## Requirement coverage

| Requirements | Tasks |
| --- | --- |
| FR-001, SC-013 (authoritative facts only) | T004 to T013, T079, T018, T019, T074 |
| FR-002 (IDs only) | T015, T058, T064 |
| FR-003, FR-016, FR-059, SC-003 (trust) | T004, T006, T020, T026, T027, T038, T041, T058, T063 |
| FR-004 (logs) | T021 |
| FR-005 to FR-008, SC-002 (tool resolution) | T005, T019, T025 |
| FR-009 to FR-015, SC-001 (variants, sides, equality) | T004, T006, T007, T011, T018, T025 |
| FR-017 to FR-020, SC-004 (processes, status, close) | T012, T018, T039, T042, T058, T068 |
| FR-021, FR-050, FR-052, SC-009 (keys) | T050, T054, T057, T066, T068, T075 |
| FR-022, FR-028 to FR-030, SC-006 (revision copies) | T009, T021, T027, T037, T044, T048 |
| FR-023 to FR-027, SC-005 (open guards) | T008, T009, T079, T037, T040, T043, T044, T068 |
| FR-031 to FR-034, SC-007 (Save as, `in-repository`) | T079, T015, T022, T027, T038, T041, T068, T070, T072 |
| FR-035 to FR-040, FR-048, SC-008 (rename) | T030, T033, T046, T047, T049, T059, T062 |
| FR-041, FR-042 (stop tracking) | T031, T034, T035 |
| FR-043 to FR-047 (reused items) | T023, T028, T058, T063 |
| FR-049, FR-051, FR-053, FR-054, SC-012 (menus, accessibility) | T003, T051, T052, T055, T056, T058, T063, T068 |
| FR-055 to FR-057, SC-011 (WSL) | T070 to T073, T076 |
| FR-058, SC-010 (budgets) | T065 (WP0), T069, T075 |

## Implementation strategy

- MVP: US1 (F3 in History and the Commit view) through WP0, WP1, WP2 (T018 to T020, T025, T026), WP4a (T039, T042), WP4b (the policy), WP5a, and the F3 parts of WP5b. Then US2 and US3, then US4 to US7.
- Keep the 008 and 012 suites green at every step. WP4b (the path walk and the handle rename) and WP3 (the publication order) are the main risks.
