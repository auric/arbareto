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
- Probe: a parent-local `url.<base>.insteadOf` did not apply to the clone. Which other parent-local settings the clone reads is not probed. T004 probes it.
- Probe: a clean filter for `.gitmodules` from the parent local settings ran during add. Add then runs `git add` on `.gitmodules` and the gitlink. So 001 FR-025 trust applies (spec FR-016), as for Stage file.
- Alternatives: a self-made `clone` plus `config` plus `update-index`. Rejected: it copies Git's internal name and layout rules.

## R2. Add input and state checks

- URL: RFC 3986 parse for a `scheme://` form. The scp-like form `user@host:path` has no scheme and keeps its user name. Git writes the URL into `.gitmodules` (tracked). So a password, or any user information in `http` and `https`, refuses (spec FR-011).
- Branch: `git check-ref-format --branch <name>`. git-check-ref-format(1): a valid name exits 0, an invalid name exits non-zero. Probe: `-x` gave exit 128, `feat/a` exit 0.
- Ignored path: `git check-ignore --stdin -z` with the path on stdin. git-check-ignore(1) "EXIT STATUS": 0 ignored, 1 not ignored, 128 fatal. Probe: `-z` without `--stdin` is a fatal error (exit 128).
- Tracked path: `git ls-files -z --stage -- <literal path>` gives no record. Inside another submodule: a mode 160000 record of the parent index is a proper prefix of the path, followed by `/`.
- `.gitmodules` state: the porcelain v2 `-z` record of `.gitmodules`. `Y` other than `.`, or a `u` record, refuses.
- `.gitmodules` sections: `git config --file .gitmodules -z --list`, exact parse of `submodule.<name>.<key>`.
- Folder: OS facts (`lstat`): absent, or a folder with no entry. A symbolic link or junction on any part of the path refuses.

## R3. Remove checks

- Local changes: inside the submodule, `git status --porcelain=v2 -z --branch --untracked-files=all --ignore-submodules=none`. A `1`, `2`, `u`, or `?` record refuses `local-changes`. `# branch.oid` gives HEAD.
- Moved: `# branch.oid` differs from the parent index gitlink commit (`ls-files -z --stage`). Refuses `moved`.
- Ignored files: `git ls-files -z --others --ignored --exclude-standard` inside the submodule. Exit 0. Each record is one file that Git deletes. Probe: `deinit` exited 0 and deleted an ignored file. git-rm(1) "SUBMODULES" states that `git rm` also deletes ignored files.
- Unpushed: `git rev-list --count HEAD --not --remotes` inside the submodule. git-rev-list(1) defines `--count`. Above 0 refuses `unpushed`. Probe: 0 on a fresh clone, 1 after one local commit.
- Nested: a mode 160000 record in `git ls-files -z --stage` inside the submodule refuses `nested`.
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
- Contract gap: Git resolves a relative URL (`./`, `../`) inside `submodule--helper`, which has no public contract. So the confirmation shows the `.gitmodules` value as written, not a predicted value. The result shows the value that Git wrote.
- Open probe (T005, T006): which programs `sync`, `init`, `deinit`, and `rm` start in the parent (clean filter of `.gitmodules`, `core.fsmonitor`) and in the submodule. Until the probes pass, each action uses 001 FR-025 for the parent and the 001 FR-050 program list for the submodules.

## R6. `git submodule init`

- Decision: `git submodule init -- <path>` for an inactive row only.
- Probe: with `submodule.m1.active=false`, init exited 0 and set `true`. It also writes the URL and the update mode from `.gitmodules`.
- Refusal: an update mode that 001 FR-049 refuses (`!command`, unknown value) refuses Initialize. Git `submodule-config.c` dies on it.

## R7. Why no separate Deinitialize

- Probe: after `deinit`, `git submodule update --init` with no `submodule.active` set initialized the submodule again (exit 0, files back). Update submodules runs this command (001 FR-047). So a Deinitialize does not hold. See spec Clarifications.

## R8. Remove leftovers after a failed Add

- Decision: extend the 005 `fileDelete` shell op with a whole-tree mode (plan.md D7, open design item). The 005 op deletes reviewed status entries only. The Add review records both folders as absent. Only such a folder can be a leftover.
- WSL: delete inside the distro through `src/git-service/wsl-files.ts`, as 005 FR-029 does.

## R9. Contract gaps

1. git-submodule(1) has no exit codes: fresh reads decide (spec FR-004).
2. No public resolver for relative submodule URLs (R5).
3. No machine-readable list of the programs that `submodule sync` can start (R5, WPR probe).
