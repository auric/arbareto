# Research: Submodule Add, Sync, and Remove

**Feature**: `specs/025-submodule-add-remove` | **Date**: 2026-12-10

Probes ran on Git 2.56.0.windows.2 in disposable repositories in local scratch, on 2026-12-10. Each probe used a fixture global setting `protocol.file.allow=always` only where it says so. WPR tasks repeat each probe as a test on Windows and on Ubuntu-26.04.

## R0. Existing code and specs (base c669d6df)

- Shipped: Update submodules (001 US7, FR-047 to FR-054; 004 US8, FR-076 to FR-082; 004 US12, FR-107 to FR-116). Code: `src/git-service/submodule-review.ts`, `submodule-update.ts`, `src/contracts/submodules.ts`, `src/frontend/submodules/SubmodulesGroup.tsx`.
- Shipped: Open submodule (005 US6), submodule preview (005 US10), Stage a moved submodule (005 US11).
- Init is a partial false gap. Update already runs `git submodule update --init` for active rows and `git submodule init` (the `register` step, `submoduleRegisterArgs` in `src/git-service/commands.ts`) for active rows with update mode `none`. The gap is a row that Git reads as not active: Update skips it, and the row Update refuses it with `inactive` and a copyable command (004 contract Δ12). 025 Initialize covers only that row.
- Missing, confirmed in code and specs 001 to 015: `submodule add`, `submodule sync`, `submodule deinit`, and `git rm` of a submodule. No source file runs them. 001 FR-047 forbids them in Update.
- Pattern for new mutations: `registerWorkbenchAction(action, { observe, started, run })` in `src/git-service/workbench-review.ts:119`. 015 `stash.ts` is the newest example. The action names sit in `WORKBENCH_ACTIONS` and `WORKBENCH_STARTED_ACTIONS` in `src/contracts/channel.ts`. The shell reads them through the generated schemas (`src-tauri/src/schema.rs`, `close.rs`, `dialogs.rs`).
- Name clash: the mutation kind `sync` means 003 remote sync (`src/contracts/operations.ts`). 025 uses the names `submodule-sync` and friends.
- 005 Delete: `src/git-service/file-delete.ts` and the shell op `fileDelete` (`src-tauri/src/file_delete.rs`) delete reviewed files with a Recycle Bin mode. 025 Remove leftovers reuses it (plan.md D7).

## R1. `git submodule add`

- Decision: run `git submodule add --progress [-b <branch>] -- <url> <path>` from the worktree root, with the service's usual hardening options and no `-c` that enables a transport. No `--force`, `--name`, `--depth`, or `--reference`.
- Signal: git-submodule(1) defines no exit-code table. Exit 0 plus a fresh read decides success: the index has a mode 160000 entry at the path, `.gitmodules` has `submodule.<path>.path` and `.url`, and the settings have `submodule.<path>.url`. Any other end is a failure, and the fresh read names each part that exists (spec FR-018).
- Probe: without `protocol.file.allow=always`, a local path URL ends with exit 128. Git sets `GIT_PROTOCOL_FROM_USER=0` for the clone. Tests use the fixture global file of `tests/git/fixtures.ts:1514`. The product passes no override (001 FR-051).
- Probe: with an unstaged edit in `.gitmodules`, add exits 0 and stages that edit together with the new section (`1 M.` for `.gitmodules`). So Add refuses `gitmodules-changed` first.
- Probe: when the stored repository folder for the name exists, add exits 128. Git reuses it only with `--force`. So Add refuses `kept-git-folder` first.
- Probe: in a linked worktree, Git puts the stored repository at `<worktree git dir>/modules/<name>`. `git rev-parse --path-format=absolute --git-path modules/<name>` gives the same path in the main worktree and in a linked worktree. This read is the authority for the folder. A custom location (`submodule.<name>.gitdir`, Git 2.52 and later) refuses as `gitdir-config`, as 001 FR-049 does.
- Probe: a parent-local `url.<base>.insteadOf` did not apply to the clone. The "Trust class" probe below names the other settings.
- Trust class (probe, Git 2.56.0.windows.2, owned global file, no system file, loopback only): the clone did not read the parent-local settings. A parent-local `protocol.file.allow=never` over a global `always` gave exit 0. A parent-local `protocol.file.allow=always` without a global value gave exit 128. A parent-local `core.sshCommand` and a parent-local `credential.helper` did not run; the same values in the global file ran. A parent `ls-remote` ran the parent-local helper (control). A parent-local `http.extraHeader` did not reach the server; the same value in the global file did (T004, 2026-12-22). Decision: Add keeps the `workbench` trust class. The `sync` class gates repository-controlled transport keys, and the clone reads none.
- Probe: a clean filter for `.gitmodules` from the parent local settings ran during add. Add then runs `git add` on `.gitmodules` and the gitlink. So 001 FR-025 trust applies (spec FR-016), as for Stage file.
- Alternatives: a self-made `clone` plus `config` plus `update-index`. Rejected: it copies Git's internal name and layout rules.

## R2. Add input and state checks

- URL: RFC 3986 parse for a `scheme://` form. The scp-like form `user@host:path` has no scheme and keeps its user name. Git writes the URL into `.gitmodules` (tracked). So a password, or any user information in `http` and `https`, refuses (spec FR-011).
- Branch: `git check-ref-format --branch <name>`. git-check-ref-format(1): a valid name exits 0, an invalid name exits non-zero. Probe: `-x` gave exit 128, `feat/a` exit 0.
- Ignored path: `git check-ignore --stdin -z` with the path on stdin. git-check-ignore(1) "EXIT STATUS": 0 ignored, 1 not ignored, 128 fatal. Probe: `-z` without `--stdin` is a fatal error (exit 128).
- Tracked path: `git ls-files -z --stage -- <literal path>` gives no record. Inside another submodule: a mode 160000 record of the parent index is a proper prefix of the path, followed by `/`.
- `.gitmodules` state: the porcelain v2 `-z` record of `.gitmodules`. `Y` other than `.`, or a `u` record, refuses.
- `.gitmodules` sections: `git config --file .gitmodules -z --list`, exact parse of `submodule.<name>.<key>`.
- Folder: OS facts (`lstat`): only an absent path passes. Any entry, an empty folder included, refuses `folder-exists` (R9 item 4). A symbolic link or junction on any part of the path refuses `path-link`.

## R3. Remove checks

- Local changes: inside the submodule, `git status --porcelain=v2 -z --branch --untracked-files=all --ignore-submodules=none`. A `1`, `2`, `u`, or `?` record refuses `local-changes`. `# branch.oid` gives HEAD.
- Index bits: git-update-index(1): Git does not check a file with the assume-unchanged or the skip-worktree bit, so the status shows no edit of it. `git ls-files -z --stage -v` gives the bits: a lowercase tag is assume-unchanged, `S` is skip-worktree. Either bit refuses `local-changes`. A sparse checkout sets skip-worktree on each file outside the cone, so Remove refuses there too.
- Moved: `# branch.oid` differs from the parent index gitlink commit (`ls-files -z --stage`). Refuses `moved`.
- Ignored files: `git ls-files -z --others --ignored --exclude-standard` inside the submodule. Exit 0. Each record is one file that Git deletes. Probe: `deinit` exited 0 and deleted an ignored file. git-rm(1) "SUBMODULES" states that `git rm` also deletes ignored files.
- Unpushed: `git rev-list --count HEAD --not --remotes` inside the submodule. git-rev-list(1) defines `--count`. Above 0 refuses `unpushed`. Probe: 0 on a fresh clone, 1 after one local commit.
- Nested: a mode 160000 record in `git ls-files -z --stage -v` inside the submodule refuses `nested`. This read comes before the status, so the recursive status never walks a nested submodule.
- Unpushed: the `rev-list` arguments end with `--`. gitcli(7): without it, a file named `HEAD` makes the revision ambiguous, and Git stops.
- Git directory inside: `lstat` of `<path>/.git` is a directory. Probe: deinit then moved it into the stored repository (absorbgitdirs) and exited 0. Refuses `git-directory`.
- Staged: the parent porcelain v2 record of the path has `X` other than `.`. Probe: `git rm` exited 1 for a gitlink added and not committed.
- Programs: probe: deinit ran the submodule's command-valued `core.fsmonitor`. The 001 FR-050 program list of `submodule-review.ts` (`rowPrograms`) applies.

## R4. Remove steps

- Step 1: `git submodule deinit -- <path>`, no `-f`. Probe: exit 0; the folder is empty; the `submodule.<name>` section of the settings is gone; `core.worktree` is gone from the stored repository settings. With an untracked or a modified file, deinit exited 128. The probe did not check that it changed nothing. T005 checks it. Spec FR-023 refuses first.
- Probe: deinit of a submodule that is not checked out printed an error about the stored repository settings and exited 0. So step 1 runs only for a checked-out row (a `.git` file at the path and `rev-parse` succeeds there).
- Step 2: `git rm -- <path>`, no `-f`. Probe after a good deinit: exit 0; `1 D.` for the gitlink and `1 M.` for `.gitmodules`; the folder is gone; the stored repository stays. With an unstaged `.gitmodules` edit, `git rm` exits 128.
- Step 3: `git config --local --remove-section submodule.<name>`, only when a fresh `git config --local -z --list` read still shows a `submodule.<name>.` key. git-config(1) lists exit codes 1 to 6 and 0 for success; any non-zero is a failure.
- Step done facts: step 1 done = no `submodule.<name>.url` in the settings and no entry in the folder; step 2 done = no index entry at the path and no `.gitmodules` section; step 3 done = no `submodule.<name>.` key.

## R5. `git submodule sync`

- Decision: `git submodule sync --recursive`, with `-- <path>` for one row. No network.
- Probe: Git wrote the `.gitmodules` URL into `submodule.<name>.url` and into the submodule's `remote.origin.url`. A deinitialized row: exit 0, no write.
- Signal: no exit-code table. Before and after the run, read `git config --local -z --get-regexp ^submodule\..*\.url$` in the parent and `git config --local -z --get-regexp ^remote\..*\.url$` in each checked-out submodule. The result lists each changed value (spec FR-043).
- Compare: the row state and the result compare the raw URLs. `redactUrlUserInfo` gives `ssh://alice@host/x.git` and `ssh://bob@host/x.git` the same text, so only the shown values are redacted.
- Default remote: Git `remote.c` dies on a `branch.<name>.remote` key without a value or with an empty branch name. The review refuses such a submodule with `remote-config`. User decision 2026-12-11 (late batch): approved (spec FR-042).
- Active rule: Git `submodule.c` `is_submodule_active`, as for Initialize (R6).
- Contract gap: Git resolves a relative URL (`./`, `../`) inside `submodule--helper`, which has no public contract. So the confirmation shows the `.gitmodules` value as written, not a predicted value. The result shows the value that Git wrote.
- Probes (T005, T006, Git 2.56.0.windows.2): `sync` ran the parent `core.fsmonitor` and the submodule `core.fsmonitor`, not the parent clean filter of `.gitmodules`. `init` ran the parent `core.fsmonitor` only. `deinit` and `rm` ran both parent programs. Each action uses 001 FR-025 for the parent and the 001 FR-050 program list for the submodules.
- Trust: the parent trust gate refuses only when the parent has a repository-controlled program that the `workbench` class counts, such as a command-valued `core.fsmonitor`. A parent without such a program needs no approval.

## R6. `git submodule init`

- Decision: `git submodule init -- <path>` for an inactive row only.
- Probe: with `submodule.m1.active=false`, init exited 0 and set `true`. It also writes the URL and the update mode from `.gitmodules`.
- Refusal: an update mode that 001 FR-049 refuses (`!command`, unknown value) refuses Initialize. Git `submodule-config.c` dies on it.
- Active rule (spec FR-050, default approved by the user on 2026-12-11): Git `submodule.c` `is_submodule_active`. The explicit `submodule.<name>.active` value wins. Without it, a set `submodule.active` decides by its pathspecs (`ls-files` matches them). Without both, a `submodule.<name>.url` setting makes the row active. A value that is no boolean refuses `active-value`, because `repo_config_get_bool` dies on it. User decision 2026-12-11 (late batch): approved.
- Programs: probe: `submodule init` ran the parent `core.fsmonitor` (parent trust, FR-007) and no submodule program. So Initialize asks no FR-050 confirmation. User decision 2026-12-11 (late batch): approved; plan.md D8 has no Initialize program dialog sentence.

## R7. Why no separate Deinitialize

- Probe: after `deinit`, `git submodule update --init` with no `submodule.active` set initialized the submodule again (exit 0, files back). Update submodules runs this command (001 FR-047). So a Deinitialize does not hold. See spec Clarifications.

## R8. Remove leftovers after a failed Add

- Decision (T010, settled): reuse the 005 `fileDelete` request and its per-item identity checks. Do not add a request that deletes a folder without them. The service walks the leftover folder with `fileFacts` and sends each file as an entry with its expected facts, then the folders deepest first, as the 005 folder Delete does (005 contract Δ3 `delete`).
- Why: the 005 shell checks each item (`PreDeleteItem` file ID, the held folder handle). A whole-folder delete without these checks can delete a file that another process wrote after the review.
- Gap in the 005 op: it accepts only the `delete-files` and `revert-files` markers and only paths below the worktree root (`file_facts::below`). The stored repository lies below the repository Git folder, and in a linked worktree below `<common dir>/worktrees/<id>`. So the tree mode adds two rules: the `submodule-leftovers` marker, and a `tree` field whose `root` (`worktree` or `gitDirectory`) moves the `below` rule to the Git folder of the workspace. Link and junction rules stay. Amended (2026-12-22, T011).
- Bound: at most `MULTI_FILE_ACTION_FILES` files and folders in each folder, and at most that many files in both. Above the bound, the failed Add makes no record, so no offer exists. Amended (2026-12-22, T020).
- Only a folder that the Add review recorded absent qualifies, and only when the Add run ended without `added`. The service records the full state at the end of the failed Add, and the review and the run compare it. A difference refuses `STALE_SELECTION`. Reason: a safety review showed with real Git that a user can finish the submodule and commit in it after the failed Add. Amended (2026-12-22, T017, T020).
- Change time (2026-12-22): on Ubuntu-26.04, `lstat` through the WSL share gives the Linux `ctime` of `/usr/bin/perl` and `/usr/bin/git` with a step of 100 ns, and not their write time. So one read serves Windows and WSL.
- Windows: `recycle`. WSL: `permanent` through `src/git-service/wsl-files.ts`, as 005 FR-029 does.
- Status (2026-12-22): the shell part (T010, T011) and the service handler (T017, T020) are built. The real Recycle Bin (T040) and a real WSL distro (T038) have no run. Update 2026-12-24: T038 is green in a WSL distro (bc1c46e8). The real Recycle Bin case has a first green run (T040).

## R9. Contract gaps

1. git-submodule(1) has no exit codes: fresh reads decide (spec FR-004).
2. No public resolver for relative submodule URLs (R5).
3. No machine-readable list of the programs that `submodule sync` can start (R5, WPR probe).
4. Git 2.56.0.windows.2: `submodule add` exits 128 for an existing empty folder ("already exists and is not a valid git repo"). So the review refuses any entry at the path with `folder-exists` (spec edge case and FR-014). T015 checks it. User decision 2026-12-11 (late batch): approved.
5. 004 `inactive`: the 004 reviewer reads a row as inactive only when `submodule.active` is set. Initialize and Sync use Git's own rule instead (R6). So a row with only `submodule.<name>.active=false` is initializable (US4 scenario 3). This rule is a default that awaits the user (spec FR-050). User decision 2026-12-11 (late batch): approved.
6. Remove and status programs: every read inside the submodule loads its index, so it can start a command of `core.fsmonitor` or a `filter.*.clean` or `filter.*.process` (005 contract Δ3 `readSubmoduleWork`). The R3 checks would start it before the FR-050 confirmation. So Remove refuses with the new reason `programs`. The FR-026 confirmation covers every other listed program. Cost: `git lfs install --local` sets `filter.lfs.process`, so Remove always refuses a submodule with local Git LFS settings. The user removes it with Git. User decision 2026-12-11 (late batch): the `programs` refusal is approved, with a Git LFS remedy; the approved text ends with "Use Git in a terminal." (plan.md "Texts" `programs`). Note 2026-12-11: the approved text adds "Git LFS settings also count." after it.
7. Deinit edits the stored repository `config` (it drops `core.worktree`). Every other file of the stored repository keeps its bytes (T005, T023).
8. `errors.ts` has no `INVALID_INPUT`. An input refusal of Add uses `UNSUPPORTED_SUBMODULE` with the input reason (`url-*`, `path`, `path-name`, `branch`). A URL above 2,048 bytes gets `INVALID_REQUEST` from the payload schema.
9. Phases: Remove, Sync, and Initialize steps use the new phase `integrate` (counters `step`, `stepCount`). Add uses phase `update` with the row path and the percent, so its step runs under the `network` policy.
10. Probed (R1 "Trust class"): the clone reads no parent-local `core.sshCommand`, `credential.*`, `protocol.*.allow`, `url.*.insteadOf`, or `http.extraHeader` setting. Not probed: each other `http.*` key.

## R10. Post-release review 2026-12-20

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 025 parts (693e335e, 69a5bfec, dd521282, 4e0ef070, bc5f0c3e, 6e9056df, 9bc6a0ab, abe73c68, 38a00490, merge 2d79594a, 7b208a7d, dd25b103, e0bb7500). Static review, no runs. Skills: `ponytail-review`, `web-design-guidelines`. Destructive-operation scrutiny of Remove.
- Not read: the `SubmodulesGroup.tsx` row-menu gating, `src/frontend/submodules/texts.ts`, `AddSubmodulePanel.tsx` lines 60 to 111, the workbench mutation lock (FR-003 busy), and `reconcile`. Remove leftovers (FR-019) is not built, so the review did not count it. So tasks.md T045 stays open.
- Verdict: ship (already shipped). 025 counts: must-fix 0, should-fix 0, nit 4, suspicions 1 (not verified). No heuristic found.
- Nits 4 to 7 are tasks.md T050. Suspicion S1 (a WSL path that starts with `:(`) is T051. Closed 2026-12-24: the path never reaches Git (T051).
- Verify-fixed, early review 2026-12-10 (must-fix 2, should-fix 9, nit 3): M1, M2, S3, S5, S6, S7, S9, S11, N12, N13, and N14 are fixed. S4 is resolved by the R1 probe; `http.*` is not probed. S8 holds in the shipped code (`READ_OPTIONS` carries `--literal-pathspecs`). S10 is mitigated: the renderer never offers Remove leftovers. The lean `confirmPrograms` copy is not fixed (T050 nit 5).
- Report in local scratch review-0118/024-025.md.

## R11. Follow-up review 2026-12-20

- Scope: the 025 parts that R10 did not read: the `SubmodulesGroup.tsx` diff (row-menu gating), and `src/frontend/submodules/texts.ts`, `AddSubmodulePanel.tsx`, and `manage.tsx` in full. Static review, no runs.
- Not read: the workbench mutation lock (FR-003 busy) and `reconcile`. So tasks.md T045 stays open.
- Verdict: ship stays (already shipped); T052 is a 0.1.9 first item. 025 counts: must-fix 0, should-fix 1 (T052), nit 1 (T053), suspicions 1 (T054). No heuristic found.
- Should-fix 2 (T052): a nested row offers Synchronize URL… and Remove submodule… with no reason up front, against FR-002. Nit 4 of the report (the Cancel focus return of the Add step in `docked-panel.tsx`) belongs to 004 (004 T186).
- Checked with no defect: the list rule after a refresh, the busy ref around `run`, the Add panel labels, `aria-invalid`, and the percent `role="status"`.
- Report in local scratch review-0118/followup-B.md.
- 2026-12-25, formal review of the 025 code on 9019e8c3 (T045), the mutation lock, `reconcile`, and Remove leftovers included. Verdict: pass, nothing blocks the release.

## R12. Probe observations of T004 to T006 (T007)

Run 2026-12-22 on Git 2.56.0.windows.2. Each line is one `OBSERVATION` of `tests/git/submodule-manage-facts.test.ts`, `submodule-manage-facts-remove.test.ts`, or `submodule-manage-facts-sync.test.ts`. No line contradicts R1 to R7.

- `T005: deinit with an ignored file: exit, file left = [0,false]`
- `T005: deinit with a untracked file: exit, bytes unchanged = [128,true]`
- `T005: deinit with a modified file: exit, bytes unchanged = [128,true]`
- `T005: deinit: exit, submodule core.fsmonitor ran = [0,true]`
- `T005: deinit with a .git directory: exit, stored repository created, folder entries = [0,true,0]`
- `T005: deinit of a row that is not checked out: exit, stderr has an error line = [0,true]`
- `T005: rev-list --count after the clone and after one commit = ["0","1"]`
- `T005: deinit and rm exits = [0,0]`
- `T005: stored repository files changed by deinit = ["config"]`
- `T005: stored repository files changed by rm = []`
- `T005: parent records after rm = ["1 M. .gitmodules","1 D. libs/core"]`
- `T005: git rm exit for an added gitlink and for an unstaged .gitmodules edit = [1,128]`
- `T005: step: [exit, parent clean filter ran, parent core.fsmonitor ran] = {"init":[0,false,true],"deinit":[0,true,true],"rm":[0,true,true]}`
- `T005: init: exit, active values, url set = [0,["true"],true]`
- `T005: update --init after deinit: exit, files back = [0,true]`
- `T006: sync: exit, settings URL, remote URL equal the resolved .gitmodules URL = [0,true,true]`
- `T006: sync of an inactive row: exit, settings URL unchanged = [0,true]`
- `T006: sync: exit and the programs that ran = [0,{"parentClean":false,"parentFsmonitor":true,"subFsmonitor":true}]`
- `T004: add without protocol.file.allow exit = 128`
- `T004: files changed by the refused add = []`
- `T004: add with an unstaged .gitmodules edit: exit, edit staged, unstaged diff exit = [0,true,0]`
- `T004: add with a stored repository exit = 128`
- `T004: add into an empty folder: exit, files changed, folder entries = [128,[],0]`
- `T004: git-path in the main worktree equals the submodule Git folder = true`
- `T004: git-path in a linked worktree is below its own Git folder and equals the submodule Git folder = [true,true]`
- `T004: add with a parent-local insteadOf that names a missing folder: exit, settings URL kept as typed = [0,true]`
- `T004: parent-local http.extraHeader, credential.helper, core.sshCommand in the clone: add exits, requests, seen = [[128,128],true,{"header":false,"helper":false,"ssh":false}]`
- `T004: global http.extraHeader, credential.helper, core.sshCommand in the clone: add exits, requests, seen = [[128,128],true,{"header":true,"helper":true,"ssh":true}]`
- `T004: add: exit, clean filter ran = [0,true]`
- `T004: check-ignore exit for ignored, not ignored, -z without --stdin = [0,1,128]`
- `T004: check-ref-format --branch exit for feat/a, -x, a..b = [0,128,128]`
