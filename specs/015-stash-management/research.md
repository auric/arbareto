# Research: Stash Management

**Feature**: `specs/015-stash-management` | **Plan**: [plan.md](plan.md) | **Date**: 2026-12-04

Each R item carries one or more of these statuses:

- **Verified Windows**: a probe on Git 2.56.0.windows.2 in a temporary repository verified it.
- **Verified WSL**: a probe on Git 2.55.0 in `Ubuntu-26.04` verified it.
- **Source read**: a read of upstream `builtin/stash.c` at tag v2.52.0, of the Git documentation, or of the Arbareto code at b4a2aa2a. Nothing ran it.
- **Not run** or **Open**: no probe ran yet. The item states the reason and the exact steps.

A probe has no implementation. It runs in a disposable repository with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`, on Windows Git 2.56 and in `Ubuntu-26.04` Git 2.55 (R13 repeats all in WSL). Scripts and outputs stay in local scratch. Each probe prints `OBSERVATION <task ID>: <probe> <result>` with the Git and OS version. A failed probe is a finding, not a red task.

Probe run 2 (2026-12-04, local scratch `f015-probes`, script `t021.sh`, `results-2.md`) ran R4c, R4d, R7b, and R8b on Windows and in WSL. Method: each repository copy is made with `cp -r`, then `git update-index -q --refresh` runs in the superproject and in the submodule. Without the refresh, the stat data of the copy is stale. A first Windows R4d copy A then failed with exit 1 and "not uptodate"; that is a copy effect, not a Git result. Run 2 masks the object IDs and compares the two outputs: exits, status records, and submodule HEAD moves are equal.

## R0 Citation check (2026-12-04)

The plan design was written at 99716c96 (constitution 4.0.1, no 012 code). Commit b4a2aa2a merged 012 into 015. Every Arbareto file:line of the design was checked again at b4a2aa2a. The check mapped each line through `git diff -U0 99716c96 b4a2aa2a` and compared the symbol at the new line. Files that 012 did not change kept their lines; those lines were compared by content too.

Corrected because 012 moved the lines:

| File | Design line | Line at b4a2aa2a | Symbol |
|---|---|---|---|
| `src/git-service/workbench-review.ts` | 41-53 | 42-56 | `RevertCheckpoint`, `WorkbenchContext` |
| | 112 | 115 | `registerWorkbenchAction` |
| | 118 | 123 | `IN_PROGRESS_ALLOWED` |
| | 126 | 142 | `classOf` |
| | 131 | 147 | `STALE_REASONS` |
| | 139 | 155 | `killed` |
| | 142 | 158 | `conclude` |
| | 143 | 159 | output tail |
| | 256 | 273 | `OPERATION_IN_PROGRESS` refusal |
| | 270-271 | 287-288 | `FACT_REFUSALS` at the run |
| | 274-277 | 291-294 | `Bun.deepEquals` bound check |
| | 285-289 | 302-306 | `remedy` |
| | 308 | 325 | Cancel before a step |
| | 334-339 | 351-356 | `reconcile` |
| | 351-353, 351-363 | 368-370, 368-380 | run re-observe |
| `src/git-service/commit-changes.ts` | 339-347 | 348-356 | `byView` |
| | 359-365 | 368-374 | `gate` |
| | 400 | 409 | empty-tree base |
| | 559 | 579 | release per repository |
| `src/contracts/envelope.ts` | 339-377 | 342-403 | `reviewWorkbench` union |
| `src/contracts/channel.ts` | 921 | 928 | `WORKBENCH_STARTED_ACTIONS` |
| `src/contracts/errors.ts` | 119 | 138 | `WORKBENCH_UNAVAILABLE_REASONS` |
| | 183 | 205 | `STASH_KEPT_REASONS` |
| | 192 | 214 | `STALE_REVIEW_REASONS` |
| | 193 | 215 | `UNKNOWN_TARGET_REASONS` |
| `src/frontend/state/requests.ts` | 278-280, 280 | 282-284, 284 | `readRefs` after a full status |
| | 404-411 | 408-415 | `onRefs` |
| `src/git-service/session.ts` | 261 | 262 | watcher start |
| | 893-913 | 894-914 | `readCommitChanges` |
| | 1028 | 1029 | `submoduleRecord` |
| `src/frontend/state/history-view.ts` | 830 | 840 | `createInspection` |
| `src/frontend/state/workbench.ts` | 47 | 50 | `createWorkbench` |
| `src/frontend/history/CommitChanges.tsx` | 166-345 | 198-470 | `CommitChanges` (012 added row menus, `HistoryConfirm`, line actions) |
| | 232-240 | 369-377 | "Compare with" group |
| `src/frontend/app/Workbench.tsx` | 2122-2152 | 2148-2179 | details dock |
| | 2188-2196 | 2216-2224 | `SidebarAfter` |
| | 2464 | 2492 | Refresh button |

Corrected because the design line named another symbol:

| File | Design line | Correct line | Symbol |
|---|---|---|---|
| `src/contracts/channel.ts` | 1032 | 1001 | `TRUST_ACTIONS` definition (1039 is its `z.enum` use) |
| `src/frontend/refs/ReferencesSidebar.tsx` | 44-46 | 228 | `useVirtualizer` (44 is `SHOW_BRANCH_HISTORY`) |
| `src/git-service/history.ts` | 285-310 | 298 | `checkFailedRead` (285 is its input comment) |
| `src/git-service/history-view.ts` | 898 | 896-898 | `HistoryLayout` parents |

Added at b4a2aa2a: `WORKBENCH_ACTIONS` (`channel.ts:894`) also needs the 5 stash names, as 012 added its names at `channel.ts:919-925`. The 012 option `observeBefore: false` (`workbench-review.ts:108`, `:377`) skips the run re-observe; the stash actions do not set it. Correction (2026-12-10): the option skips only the `before` read after the run re-check (now `workbench-review.ts:397-398`). The run re-check at `:388` stays. `stash-push` and `stash-drop` set the option (plan.md D2, task T104). The 012 History actions take a listing by `changesId` (`history-revert.ts:506-507`); plan O-7.

Checked by content and unchanged: `limits.ts:68`, `:111`, `:169`, `:171`; `workbench-commands.ts:12`, `:239`, `:275`, `:296`, `:305-308`, `:310`; `workbench-parsers.ts:157`, `:201`; `switch.ts:45`, `:63`, `:95`, `:139`, `:151-159`, `:164`, `:177-189`, `:226-246`, `:250`, `:260`, `:271`, `:301`, `:362`, `:387`; `commit-actions.ts:33`, `:65`, `:120`; `src/contracts/operations.ts:183`, `:215`, `:223`; `ipc.rs:757`; `dialogs.rs:439`, `:1702`; `schema.rs:2304` (phase list), `:2318`, `:2375`; `src/git-service/history-view.ts:788`, `:869-880`, `:1009-1015`; `history-topology.ts:212`; `history-search.ts:121`, `:143`; `watch.ts:109`; `branch-ops.ts:40-41`; `trust/ask.ts:47`; `commands.ts:210`; `errors.ts:63`; `envelope.ts:130`; `CommitActions.tsx:67` (`BLANK`), `:70`; `components/action-menu.tsx:53`; `components/confirm-popover.tsx:37`; `components/docked-panel.tsx:42`; `changes/RevertConfirm.tsx:63`; `WorktreesGroup.tsx:17`; `switch-check.ts:14`; the five D14 spec lines (001 `spec.md:474`, 002 `spec.md:221`, 002 `contracts/operations.md:163`, 004 `spec.md:374` and `:402`).

The `builtin/stash.c` lines are a v2.52.0 source read. Nothing ran them.

## Probe run of 2026-12-04 (tasks T007 to T020)

- Windows: Git 2.56.0.windows.2, Windows 11 Pro 10.0.26300, Git Bash.
- WSL: `Ubuntu-26.04`, Git 2.55.0, kernel 6.18.58.1-microsoft-standard-WSL2. The probe folder was in the distro file system.
- Every call used `GIT_CONFIG_NOSYSTEM=1` and an owned `GIT_CONFIG_GLOBAL` (`init.defaultBranch=main`, `core.autocrlf=false`). All repositories were disposable.
- Scripts, raw outputs, and the summary are in local scratch `f015-probes` (`results.md`, `out/`, `out/wsl/`). The raw outputs hold no `OBSERVATION` lines. The summary records the versions per platform.

### Exit codes differ between the two Gits

- The same `error:` failure paths exit 128 on Git 2.56.0.windows.2 and exit 1 on Git 2.55.0. Local scratch `f015-probes` `out/exitdiff.txt` lists 21 such commands. Its 3 other lines are R4b reads with no WSL value; they are no exit difference.
- `fatal:` paths exit 128 on both.
- The cause (Git version or Git for Windows patch) is not verified.
- git-stash(1) defines no failure exit code. So no 015 rule depends on 128 or 1. A non-zero exit is a failure, and fresh reads decide the outcome (spec Scope Boundaries).
- The labels of the two R6e lines in `out/exitdiff.txt` name `drop refs/stash@{0}`. The raw output shows that `drop stash@{0}` failed and `drop refs/stash@{0}` exited 0.

## Facts already recorded

Verified Windows (spec.md "Research inputs") and verified WSL (T020, 2026-12-04). Effects are the same on both. Only the `error:` exit code differs (128 on Windows, 1 in WSL).

- Nothing to stash exits 0 with no entry. An entry has 2 parents, or 3 with `--include-untracked`.
- `apply` with an untracked file in the way fails after it applied the tracked changes, and keeps the untracked file.
- A pop with conflicts exits 1 and keeps the entry.
- A failed `apply --index` changes no file and no index byte. Exception (T096, verified on Windows with Git 2.56.0.windows.2 only): with other staged changes, Git can reset the index to HEAD and then fail. The staged state is lost (plan.md D6 step 8).
- Push refuses unmerged entries and an unborn branch. `pop <oid>` and `drop <oid>` refuse and keep the entry.
- `stash branch br <oid>` exits 0 and removes no entry.
- `--staged --include-untracked` refuses. `--staged --keep-index` exits 0 with an entry. A failed `--staged` push can create an entry.
- `stash store -m restored <oid>` restores a dropped entry. Linked worktrees share `refs/stash`.
- Push without `-u` deletes an untracked folder in place of a tracked file. With `-u`, parent 3 holds the folder.
- With unmerged entries, `apply` and `pop` fail and `stash branch` exits 1.
- An apply over a local change of a touched file fails with no change. Gitlink-only changes give no entry.
- `log -g` of an absent `refs/stash` exits 128. `show-ref --exists refs/stash` exits 2 when absent and 0 when present (O-4).
- `stash apply --quiet <oid>` with success exits 0 with empty stdout and stderr (O-3: the output part only).

Code read (b4a2aa2a): `refExists` runs `show-ref --exists` (`branch-ops.ts:40-41`). `readSubmoduleChange` with a commit source uses only the retained listing (`session.ts:1029`).

## Probes

### R1 `stash push --staged` with untracked content in the way

- Status: Verified Windows and WSL (T007, T020).
- Observations: (a) `git rm x` and folder `x/`: exit 128 Windows, 1 WSL; a new entry; no file under `x` changed. (b) `x` deleted unstaged and folder `x/`: exit 128 / 1; no entry; no change. (c) staged type change to a link with file `x` in the work tree: exit 128 / 1; a new entry; no change. (c2) a real link `x`: exit 0; Git restored the HEAD file `x`. (d) `git mv x y` and an untracked file `x`: exit 128 / 1; a new entry; `x` and `y` unchanged.
- Fact: in cases a to d, Git deleted or changed no file under `x`. Cases a, c, and d fail and still create an entry.
- Result for plan D4 step 6: the `staged` check is not necessary for data safety. It stays in this feature; it refuses cases that Git handles.

### R2 Position versus record ordinal

- Status: Verified Windows and WSL (T008, T020).
- Case 1: 3 entries; the W object of the middle entry deleted. `log -g` exits 0 with 2 records, `refs/stash@{0}` and `refs/stash@{2}`. The ordinal of the second record is 1, and its `%gD` is 2. `git stash drop -q refs/stash@{2}` removed the OID that `%gD` named.
- Case 2: `update-ref` to the null ID deletes `refs/stash` and its reflog, so Git commands cannot write a null-new-ID record. A record with a null new ID written by a file edit: `log -g` returns `@{0}`, `@{1}`, `@{3}`, and `drop refs/stash@{3}` removed the OID of `@{3}`.
- Fact: `%gD` and the ordinal differ when `log -g` skips a record. The 004 switch drop needed the `%gD` fix (done in T033, `switch.ts:363-364`), and control mutation 10 runs.

### R3 Missing objects

- Status: Verified Windows and WSL (T009, T020). Not run: a real remote server; the probe used a local bare server over the `file` protocol with `uploadpack.allowFilter=true` and a `--filter=blob:none` clone.
- Observations (`git --no-lazy-fetch stash apply <W>`): W2, missing tracked blobs: exit 128 on both; no change. W3, missing untracked blob only: exit 128 / 1; no change. W3b, both missing: exit 128 on both; no change. W3c, a tracked change with a present blob and a missing untracked blob: exit 128 / 1; the index is unchanged, but `a.txt` changed and `u.txt` stays absent.
- `git --no-lazy-fetch rev-list --objects --missing=print W W^2 [W^3] --not H` exits 0 and prints each missing blob as `?<oid>`. git-rev-list(1) `--missing=print` documents this form.
- Without `--no-lazy-fetch`, the W2 apply exits 0 (the lazy fetch ran).
- Fact: the `info <oid>^{tree}` check does not find a missing blob. With a missing untracked blob, Git changes tracked files before it fails (W3c). Plan D6 step 3 adds the `rev-list --missing=print` read for every part, parent 3 included.
- R18 M1 probes a missing blob of H. The walk misses it, and Git reads it.

### R4 `submodule.recurse=true`

- Status: Verified Windows and WSL (T010, T020), with a limit. R4c and R4d close the limit (probe run 2).
- Setup: `submodule.recurse=true` in the owned global config; the submodule recorded at S1 with its checkout at S2; one file change.
- Observations: `stash push`: S2 stays. `stash push --keep-index`: the checkout moved from S2 to S1. `stash apply <W>`: S2 stays. `switch -c br --no-recurse-submodules <H>` and then `stash apply --index <W>`: S2 stays. `git stash branch br2 <W>`: S2 stays.
- Limit: H was the current HEAD, so no checkout changed the recorded gitlink.
- Fact: under `submodule.recurse=true`, `push --keep-index` moves the submodule checkout. Plain push and apply did not move it in this probe.

### R4b Untracked nested repository in place of a tracked file

- Status: Verified Windows and WSL (T010, T020).
- Observation: tracked file `n` replaced by an untracked nested repository `n/` with its own `.git` and one commit. Status shows `1 .T SC..` with work-tree mode 160000 for `n`: Git reports a type change to a gitlink, not a `?` record. `git stash push --include-untracked` exits 0. After it, `n/.git` is absent and `n` is the HEAD file again. The W tree holds the HEAD blob of `n`; parent 3 has the empty tree.
- Fact: `push -u` deletes the nested repository and stores none of it. Plan D4 step 6 must refuse it for every option.

### R4c Effect of a per-command `-c submodule.recurse=false`

- Status: Verified Windows and WSL (probe run 2).
- Setup: `submodule.recurse=true` in the owned global config.
- Push: the submodule recorded at S1, its checkout at S2, one file change. `git stash push --keep-index` exits 0 and moves the checkout from S2 to S1. `git -c submodule.recurse=false stash push --keep-index` exits 0, and the checkout stays at S2. Status then shows `1 .M SC..` with HEAD and index at S1 for `sub`.
- Apply: W records the gitlink S2 in I and in W. HEAD records S1, and the checkout is at S1. `git stash apply <W>` and `git -c submodule.recurse=false stash apply <W>` each exit 0, and the checkout stays at S1. Status then shows only the file record `f`: the apply did not put the gitlink S2 in the index.
- Fact: the per-command `-c submodule.recurse=false` reaches the internal checkout of `push --keep-index`. Plain apply does not move the checkout, with or without the override. Plan D4 and D11 keep the override on the push and apply steps.
- T041 (Windows, Git 2.56.0.windows.2): `apply --index` of a W with the gitlink S2 staged in I puts S2 in the index. The checkout stays at S1, with and without `-c submodule.recurse=false`. WSL not run.
- Task: the T040 and T041 fixtures with `submodule.recurse=true` repeat it (control: remove the override).

### R4d `git stash branch` with a changed gitlink

- Status: Verified Windows and WSL (probe run 2).
- Setup: `submodule.recurse=true`; H records the submodule at S1; HEAD is one commit past H and records S2, with the checkout at S2; W has parent H and one file change.
- Copy A: `git stash branch nb <W>` exits 0. HEAD is H, and the checkout moves from S2 to S1. The entry stays, because W was given by its object ID.
- Copy B: `git switch -c nb --no-recurse-submodules <H>` and then `git stash apply --index <W>` each exit 0. The checkout stays at S2. Status shows `1 .M SC..` for `sub` and the record of `f`.
- Fact: `git stash branch` moves the submodule checkout under `submodule.recurse=true`; the composed form keeps it. Plan D7 keeps the composed form.
- Limit: copy B used `switch -c`, not the 004 builder `checkout --no-recurse-submodules -b` (R11). Task T043 compares that form.

### R4e Gitlink paths in the push review (2026-12-05)

- Status: Verified on Windows Git 2.56.0.windows.2 only. WSL not run. Temporary repositories, an empty owned global config, and `GIT_CONFIG_NOSYSTEM=1`. Scripts and outputs: local scratch `f015-d4gaps` (probe, probe2 to probe5). The P13 output was not saved in the first run; it was run again and saved on 2026-12-05.
- Setup: a submodule `sub` with commits S1, S2, and S3. The superproject records `sub` at S1. "Status" is `status --porcelain=v2 -z --untracked-files=no --ignore-submodules=dirty`. "Raw" is the `resetCandidatesArgs` or `changedPathsArgs` read with `--raw`.
- Numbering: P11 to P16 are the probe4 cases. P11 is R1, P12 is R2, P13 is R3 with its probe5 rerun, P14 is R4, P15 is R5 and R7, and P16 is R6.
- P1: checkout of `sub` at S2 plus a change of `f.txt`. Status `1 .M SC.. 160000 160000 160000`. Raw `:160000 160000 … M sub`. `--ignore-submodules=all` drops the `sub` record. `stash push` exits 0 and stores an entry; W and I record `sub` at S1. The checkout stays at S2.
- P1b: the gitlink change alone. `stash push` exits 0 and stores no entry.
- P2: the `sub` folder replaced by a file, alone. Status `1 .T S... 160000 160000 100644`. Raw `:100644 160000 … T sub`. `--ignore-submodules=all` drops the record. `stash push` exits 0 and stores no entry. The file stays.
- P2b: P2 plus a change of `f.txt`. `stash push` exits 0 and stores an entry. W records `sub` as the blob of the file, and I records the gitlink S1. After the push, `sub` is an empty folder and status is clean.
- P3: the `sub` folder deleted, alone. Status `1 .D S... 160000 160000 000000`. Raw `:000000 160000 … A sub`. `stash push` exits 0 and stores no entry. `sub` stays absent.
- P3b: P3 plus a change of `f.txt`. `stash push` exits 0 and stores an entry. W holds no `sub`. After the push, `sub` is an empty folder and status is clean.
- P4: `git rm --cached sub`, an untracked file at `sub`, and a change of `f.txt`. Status `1 D. S... 160000 000000 000000` and `? sub`. Raw `:000000 160000 … A sub`; `--ignore-submodules=all` drops it. `stash push` exits 0 and stores an entry; W records `sub` as the blob of the file. After it, `sub` is an empty folder. `push --include-untracked` gives the same result, and U also holds the blob.
- P5: the R4b case alone (`b.txt` replaced by a nested repository). Status `1 .T SC.. 100644 100644 160000`. Raw `:160000 100644 … T b.txt`, so the dst mode is `100644`. `stash push` exits 0, stores an entry, and `b.txt` is the HEAD file again. `push --include-untracked` prints "Ignoring path b.txt/", stores an entry, and gives the same result.
- P6: `x.txt` staged as the gitlink of a nested repository. Status `1 T. S... 100644 160000 160000`. Raw `:160000 100644 … T x.txt`. `stash push` exits 0, stores an entry, and `x.txt` is the HEAD file again. The nested repository is gone.
- P7: `.gitmodules` sets `ignore = dirty`; the gitlink change alone. Status `1 .M SC..`. `stash push` exits 0 and stores an entry. The checkout stays at S2. So with this value Git counts a gitlink-only change.
- P7b: `-c submodule.sub.ignore=none`; the gitlink change alone. `stash push` exits 0 and stores an entry. The value `untracked` was not probed.
- P8: a staged gitlink (`1 M. S... 160000 160000 160000`, index S2) plus an unstaged change of `f.txt`, with `--staged`. `stash push` exits 0 and stores an entry, with the warning "unable to rmdir 'sub'". W and I record `sub` at S2. After it, the checkout stays at S2, `f.txt` keeps its change, and the index records S1 again.
- P9a: 004 switch Stash and reapply with the gitlink change alone, to a branch with `sub` at S3. The raw candidate reads list `M sub`. The push exits 0 and stores no entry; the checkout of the branch exits 0. The submodule checkout stays at S2.
- P9b: P9a plus a change of `f.txt`. The push stores an entry, the checkout and the apply exit 0, the submodule checkout stays at S2, and `f.txt` keeps its change.
- P9c: a clean submodule at S1 plus a change of `f.txt`, to the same branch. `changedPathsArgs` lists `M sub`; `resetCandidatesArgs` lists only `f.txt`. The push stores an entry, the checkout and the apply exit 0, and the submodule checkout stays at S1.
- P10a: 010 Hard reset from the branch (`sub` at S3, checkout at S3) to `main` (S1). `resetCandidatesArgs` lists `M sub`. `reset --hard` exits 0, and the submodule checkout stays at S3.
- P10b: Hard reset to HEAD with the gitlink change alone. `resetCandidatesArgs` lists `M sub`. `reset --hard` exits 0, and the checkout stays at S2.
- P10c: Hard reset to HEAD after `git rm --cached sub` with an untracked file at `sub`. Raw `:000000 160000 … A sub`; `--ignore-submodules=all` gives no record. `reset --hard` exits 0 and deletes the untracked file; `sub` is an empty folder.
- P11: a staged gitlink alone (`1 M. S...`), with `--staged`, with `--keep-index`, and with no option. Each `stash push -q` exits 0 and stores no entry.
- P12: the P8 case again. `stash push -q --staged` exits 0, stores an entry, and prints the same warning.
- P13: `.gitmodules` sets `ignore = all`. `git add sub` skips the gitlink, so the first run staged nothing (status `.M SC..`), and `--staged` exited 128 with no entry. The rerun used `git add --force sub`: status `1 M. S...` for `sub` plus `.M` for `f.txt`. `stash push --staged` exits 128, prints "No staged changes", and stores no entry.
- P14: an unstaged change of `f.txt` alone, with `--staged`. `stash push -q --staged` exits 128 and stores no entry.
- P15: `--include-untracked` with only a folder that holds only an ignored file, and with only an empty untracked folder. Status is empty. `stash push -q -u` exits 0 and stores no entry.
- P16: `--include-untracked` with only an untracked nested repository `n`. Status `? n/`. `stash push -q -u` exits 0, prints "Ignoring path n/", and stores an entry with an empty U tree. `n` stays with its `.git`.
- QA: `git rm --cached sub` with the leftover nested repository at `sub`, plus a change of `f.txt`. Raw `:000000 160000 … A sub`; status `1 D. S... 160000 000000 000000` and `? sub/`. `reset --hard`, `stash push`, `push -u` ("Ignoring path sub/"), and `push --keep-index` ("unable to rmdir 'sub'") each exit 0 and keep the nested repository.
- QB: as QA with a plain folder `sub/k.txt`. `reset --hard`, `stash push`, and `push --keep-index` keep `sub/k.txt`. `push -u` stores `sub/k.txt` in U and removes it.
- QC: `checkout --no-recurse-submodules` to a branch that adds the gitlink `sub2`, with an untracked folder at `sub2`. `changedPathsArgs` lists `:000000 160000 … A sub2`. The checkout exits 0 and keeps the folder, for a plain folder and for a nested repository.
- QD: a submodule with HEAD equal to the gitlink, plus a change of `f.txt`. With an untracked file in the submodule, status shows only `f.txt`; `stash push` and `reset --hard` keep the file. With a modified tracked file in the submodule, status shows only `f.txt`, the raw read without `--ignore-submodules` lists `M sub`, and the read with `--ignore-submodules=dirty` lists only `f.txt`; `stash push` and `reset --hard` keep the change.
- Facts: Git leaves a folder at a gitlink path alone and replaces any other entry there (P2b, P3b, P4, QA to QC). Git decides "nothing to stash" without gitlink records (P1b, P2, P3, P11). With `--staged`, a staged gitlink counts in the second check (P8, P12), unless `ignore = all` (P13). Plan D4 steps 4 and 6 follow these facts.

### R5 Push during a merge with resolved conflicts

- Status: Verified Windows and WSL (T011, T020).
- Observation: `git merge side` exits 1 with a conflict in `c`; `c` resolved and staged; `other` changed. `git stash push` exits 0 and creates an entry. After it, `.git/MERGE_HEAD` is absent, `rev-parse -q --verify MERGE_HEAD` exits 1, and status is empty.
- Fact: Git accepts the push and ends the merge state. Plan D2 refuses every stash action while `MERGE_HEAD` exists (`OPERATION_IN_PROGRESS`, `workbench-review.ts:273`; marker list `commands.ts:124`).

### R6 List format and ambiguity

- Status: Verified Windows and WSL (T012, T020).
- (a) The D3 command with 3 entries: exit 0, 24 NULs (8 per record), each record ends with NUL, no LF.
- (b) `stash store -m $'\xff\x01bad'`: on Windows, `%gs` holds `c3 bf 01 62 61 64` (the argv turned FF into UTF-8 U+00FF). In WSL, `%gs` holds `ff 01 62 61 64`. A raw FF written into the reflog file on Windows comes back as raw FF. So Git passes stored bytes through, and the Windows argv changes them.
- (c) 10,001 records: `log -g -n 10001` returns 10,001 records, the last `%gD` is `refs/stash@{10000}`.
- (d) `log.date=relative` and `log.date=iso`: `%gd` stays `stash@{n}` and `%gD` stays `refs/stash@{n}`.
- (e) With `refs/heads/stash`, then with `refs/tags/stash`: `%gd` stays `stash@{n}`, `%gD` is `refs/stash@{n}`, and `git stash list` prints `stash@{n}`. `git stash drop stash@{0}` fails (128 / 1) and removes nothing. `git stash drop refs/stash@{0}` exits 0, removes the newest entry, and keeps the branch or tag.
- Fact: `%gd` never shows `refs/stash@{n}` in these cases. The drop argument `refs/stash@{n}` is confirmed.

### R7 Non-stash-like entries

- Status: Verified Windows and WSL (T013, T020).
- Observation: a one-parent commit O written with `git update-ref --create-reflog refs/stash O`. `stash list` shows `stash@{0}: ` (empty subject). `%P` gives 1 parent. `git stash apply O`, `git stash drop refs/stash@{0}`, `git stash store O`, and `git stash store -m msg O` each exit 128 (a `fatal:` path on both) and change nothing.
- Fact: Git refuses apply, drop, and store for a one-parent entry. U-7 changes (plan "User decisions").

### R7b Reflog delete of a one-parent record

- Status: Verified Windows and WSL (probe run 2). It mattered only for U-7 option (b). The user picked option (a) on 2026-12-04.
- Setup: the R7 one-parent commit O and 2 valid entries A and B, read with `log -g -z --format=%gD%x00%H%x00%P%x00%gs refs/stash`.
- O in the middle (B, O, A): `git reflog delete --updateref --rewrite refs/stash@{1}` exits 0. After it, `@{0}` is B and `@{1}` is A, with the same OIDs and messages. `refs/stash` is B. `git stash list` shows B, then A.
- O on top (O, B, A): `git reflog delete --updateref --rewrite refs/stash@{0}` exits 0. After it, `@{0}` is B and `@{1}` is A. `refs/stash` moved to B.
- Fact: the command removes exactly the one-parent record and keeps the other records in order.
- Not probed: O as the only record. The state of `refs/stash` after that delete is not known.

### R8 History reachability read

- Status: Correctness verified Windows and WSL (T014, T020). Cost: Windows only, Git from Git Bash, not the app.
- Read: `git rev-list --topo-order -n 1 --stdin` with stdin `c` LF and `^s` LF per start. The starts are every ref except `refs/stash` and `refs/replace/*`, plus HEAD.
- Classification (I, U): only main at H: hidden, hidden. Branch at W: shows, shows. Branch at I: shows, hidden. Branch at a child of I: shows, hidden. HEAD detached at W: shows, shows. Annotated tag at I: shows, hidden. Replace ref on W (replacement parent H only), with or without a branch at W: hidden, hidden.
- Replace ref: `rev-list --parents -n 1 W` gives only H, and `log -g -z --format=%H%x00%P refs/stash` also gives only H. `--no-replace-objects` gives H, I, and U.
- Cost (1 warm-up and 10 runs, Git from Git Bash on this host, fixtures M and H200K through `objects/info/alternates`): M 121 to 194 ms per read; H200K 224 to 320 ms per read. A plain `git version` spawn took 86 to 124 ms. H200K with `-c core.commitGraph=false` took 125 to 154 ms (3 runs). Whether Git loaded the fixture commit-graph through the alternate is not verified.
- T037 spawn timing (2026-12-04, Git 2.56.0.windows.2 from Bun, shared clones of the cached fixtures, 1 warm-up and 10 runs): a `git version` spawn takes 30 ms median, and one `rev-list` read 36 ms. Two reach reads in parallel take 48 ms on M, 151 ms on H200K with a commit-graph, and 51 ms without one.
- Commit-graph effect: with a commit-graph and excluded starts, `--topo-order` uses the incremental walk (`revision.c:432-436`). That walk explores down to the lowest generation of all starts (`revision.c:3916-3936`). So a commit-graph makes the reach read slower.
- T077 probe (2026-12-04, 2.56.0.windows.2): with `--ignore-missing`, stdin `W^3` of a stash without `-u` gives exit 0 and empty output. Without the option, the read exits 128. With a replace ref on W whose replacement has parent H only, the reads for k = 2 and k = 3 give exit 0 and empty output, and the walk line of W names H only. A crafted `refs/stash` W with parents B and A, where A is the parent of B: the read for k = 2 with `^main` alone prints A, but B names A. With `^W^1` and `^W^3` the read gives exit 0 and empty output. For a stash without `-u`, the read for k = 2 with these lines still prints I.
- T112 probe (2026-12-25), Git 2.55.0 in the distro and 2.56.0.windows.2, equal results: `W^3` of a stash without `-u` gives exit 0 and empty output with `--ignore-missing`, and exit 128 without it. With a replace ref on W (replacement parent H only), `W^2` and `W^3` each give exit 0 and empty output with `--ignore-missing`, and exit 128 without it. The "both reads" of plan.md O-22 are thus the `W^2` and `W^3` reads with `--ignore-missing`. The app passes this option. Control: `W^2` without the replace ref prints its object ID. Control: a stash with `-u` prints U.
- T111 probe (2026-12-25), `stash push --staged` with an ignored file in the place of a tracked file: Git prints `already exists in working directory`, stores the entry, keeps the staged deletion, and keeps the ignored bytes, on both versions. The exit code is 1 on 2.55.0 in the distro and 128 on 2.56.0.windows.2. The app reads only zero or not zero (`stash.ts:199`), so `ignoredReplaced` 0 is also correct for WSL.
- These numbers do not set B8. T066 measures B8 on the packaged app.
- Not run: the cost in WSL (no budget needs it).

### R8b Apply and drop under a replace ref

- Status: Verified Windows and WSL (probe run 2).
- Setup: one entry W; `refs/replace/<W>` points at a commit with the tree of W and parent H only.
- Without the option: `git stash apply <W>` exits 128 and changes no file and no index entry. `git stash drop refs/stash@{0}` exits 128 and keeps the entry.
- With the option: `git --no-replace-objects stash apply <W>` exits 0; the working file changes, and the index stays. `git --no-replace-objects stash drop refs/stash@{0}` exits 0 and removes the entry; `refs/stash` is then absent.
- Fact: Git reads W through the replace ref, refuses a replaced W with exit 128, and changes nothing. Plan D3, D6, and D8 keep `--no-replace-objects` on the apply and drop steps.

### R9 Message argv

- Status: Verified Windows and WSL for the argv results (T015, T020). Verified WSL for the `stepUnits` value (T068).
- Observations (`git stash push --quiet --no-keep-index "--message=<m>"`): 8 KiB of `a`: exit 0, `%gs` length 8,201 (`On main: ` plus 8,192). `line1` LF `line2`: exit 0, `%gs` `On main: line1 line2`. `-x --include-untracked`: exit 0, `%gs` `On main: -x --include-untracked`, no parent 3.
- Windows `stepUnits` (`commandLineUnits` of `git-runner.ts`, Git for Windows `git.exe`, args `--no-lazy-fetch stash push --quiet --no-keep-index --message=<m>`): the longest admitted message is 32,650 UTF-16 units without a space and 32,648 with a space (limit 32,767). Git accepted 32,650 characters. 32,700 failed at the spawn.
- WSL `stepUnits` (T068, 2026-12-06, `Ubuntu-26.04`, Git 2.55.0; `wslCommandLineUnits` with the probe paths of the distro, the run operation ID, and an 83-character worktree path): the push step with 8 KiB of `"` takes 17,576 units. The longest admitted message is 31,575 units without a space and 31,573 with a space (limit 32,767). The value falls by one unit per character of the worktree path. So the 8 KiB `MergeMessage` bound refuses first in WSL too, and `message-size` does not fire for a valid payload.

### R10 Apply untracked check

- Status: Verified Windows and WSL (T016, T020).
- Observations: an entry whose parent 3 holds `a/b.txt`, plus a tracked change of `t`. In the way: an ignored file `a/b.txt`; a folder `a/b.txt/`; a link `a/b.txt`; a file `a`. Each case fails (128 / 1), keeps the index, changes `t`, and keeps the item in the way. The control case exits 0 and restores `a/b.txt`.
- Fact: each case needs the review refusal of plan D6 step 5.

### R11 Composed Create branch

- Status: Verified Windows and WSL (T017, T020).
- Observation: target entry `refs/stash@{1}` with a staged change of `s` and an unstaged change of `t`; HEAD one commit past H. Copy A: `git stash branch nb <W>` exits 0. Copy B: `switch -c nb --no-recurse-submodules <H>`, `stash apply --index <W>`, and `stash drop refs/stash@{1}` each exit 0. The 004 builder `createSwitchArgs` runs `checkout --no-recurse-submodules -b <name> <start>` (`workbench-commands.ts:311`), not `switch -c`; T043 compares that form.
- Equal: HEAD, branch `nb`, `ls-files -z --stage`, and the SHA-256 of `s` and `t`. Copy A keeps both entries, because `stash branch` with a commit ID removes none. Copy B keeps only the other entry.
- Hooks: the same sequence for the checkout and the apply. On Windows, A has one more trailing `post-index-change 0 0`. In WSL, A and B are identical.

### R12 Freshness

- Status: Done on Windows (2026-12-09, task T067). Packaged K15 passed on the app copy, and control mutation 55 turned it red. The WSL update at focus return stays unverified, because an agent session never owns the foreground. See the T067 notes in tasks.md.
- Probe: with the app open on a Windows repository with 3 entries, run `git stash drop stash@{1}` outside the app. Record the hint, the full read, `readRefs`, and `readStashes` events. In WSL, confirm that the list updates only at the next focus return or Refresh.
- Decides: plan D3 freshness facts.

### R13 WSL repeat

- Status: Verified WSL (T020) for "Facts already recorded" and R1 to R11, R16, and R17; probe run 2 for R4c, R4d, R7b, and R8b. Not run in WSL: the R8 cost. T068 ran the R9 `stepUnits` value.
- Fact: every Windows effect holds in WSL. Only the `error:` exit code differs.

### R14 Blame with a stash listing

- Status: Verified by a code read (T034, 2026-12-05).
- Probe: read `readBlame` `BlameCommitFile` at WP3 time. Record whether it needs only the retained listing. If not, the stash details hide Blame (no new code).
- Fact: a `BlameCommitFile` source (`envelope.ts:459`) needs only the retained listing. `readBlame` (`session.ts:973-978`) takes the listing and the row through `commitChanges.entry` (`commit-changes.ts:469-477`, `:570`). The target is `listing.oid` and the row path, or `listing.base` for a `D` row. No step calls `views.commitTarget` or reads served History rows.
- Fact: the blame steps (`blame.ts:207`, `:309`) read Git only. `topologyPaths` (`blame.ts:195`, `history-view.ts:146`) reads the shallow and grafts paths from Git, not the History view.
- Fact: the `untracked` listing keeps the empty tree as its base (`commit-changes.ts:409`, `:455`), so `listing.base` is never null for it. All its rows are added, so no `D` row reads the base.
- Decision: the stash details keep Blame. Plan.md D5 needs no hidden Blame.

### R15 Group render

- Status: Measured on app copy m4 (2026-12-10, task T060). User decision 2026-12-10: virtualize the Stashes group list (plan.md D10, task T108). T060 runs R15 again on a new app copy after T108.
- Probe: 200 and 10,000 entries in plain rows. Record paint time and input stall.
- Build: app copy m4 (SHA-256 prefix dba26905), built from 8e717f35 with Bun 1.4.5. Windows 11 Pro x64, packaged, `tests/windows/stash-perf.test.ts` case R15. Logs in local scratch.
- Open paint of 200 rows: 260.5 ms, long tasks [76] ms, `read_stashes` 183 ms.
- Open paint of 10,000 rows: 1914 ms, long tasks [1376, 1163] ms, `read_stashes` 520.6 ms.
- B7-style updates at 10,000 entries (record only): median 2837 ms, max 3507 ms, cold 2404.7 ms, input latency p95 776 ms, long tasks max 1283 ms. This run misses the B7 values. B7 on 200 entries passed (median 122.9 ms in P2, 124.9 ms in the full run).
- WSL open of 200 entries in `Ubuntu-26.04`: the two open `read_stashes` reads took 877.6 ms and 1395.1 ms.
- Decided: virtualization (plan D10, user decision 2026-12-10). The plain-row values above are the baseline.

### R16 Hooks

- Status: Verified Windows and WSL (T018, T020). The marker lines are identical on both.
- push `--quiet --no-keep-index`: `post-index-change`, `reference-transaction` for `refs/stash` (preparing, prepared, committed), `post-index-change`, then the `ORIG_HEAD`, HEAD, and `AUTO_MERGE` transactions.
- apply `--quiet <W>`: `post-index-change`, `reference-transaction` for `AUTO_MERGE`, then `post-index-change`. No `refs/stash` transaction.
- apply `--quiet --index <W>`: `post-index-change`, then `ORIG_HEAD`, HEAD, and `AUTO_MERGE` transactions, then `post-index-change`.
- drop of `refs/stash@{0}` or `@{1}` while other entries remain: no hook ran.
- drop of the last entry: `reference-transaction` for `refs/stash` (preparing, aborted, prepared, committed).
- Create branch (the T045 fixture: one entry without a staged change; the plan D7 steps on Git 2.56.0.windows.2; local scratch `f015-t050`, `probe-hooks.sh`). T045 asserts that the service hook log equals these steps on a copy.
  - `checkout --no-recurse-submodules -b nb H`: `post-index-change 1 0`, `reference-transaction` for `refs/heads/nb`, then for HEAD (preparing, prepared, committed each), then two `AUTO_MERGE` transactions (preparing, aborted, prepared, committed), then `post-checkout <H> <H> 1`.
  - apply `--quiet --index <W>`: `post-index-change 0 0`, `reference-transaction` for `AUTO_MERGE` (preparing, prepared, committed), `post-index-change 1 0`, `post-index-change 0 0`. The entry holds no staged change, so Git skips the --index step.
  - drop of the last entry: as above.
- Fact: a drop that leaves entries runs no hook. Spec FR-029 changes.

### R17 Push without pathspec

- Status: Verified Windows and WSL (T019, T020).
- Observation: `git stash push --quiet --no-keep-index` without `--` and without a pathspec exits 0. The entry has parents H and I, `diff-tree H W` gives `M f` and `M g`, `diff-tree H I` gives `M g`, and the status is clean.
- Fact: the plan D4 argv works on Git 2.55.0 and 2.56.0.windows.2.

### R18 Fix pass: objects that H reaches, the parent-3 restore, and Create branch (2026-12-05)

- Status: Verified on Windows, Git 2.56.0.windows.2 only. WSL and Git 2.55 not run. Temporary repositories, an owned global config, and GIT_CONFIG_NOSYSTEM=1. Scripts and outputs: local scratch `f015-fixpass` (`m1.sh`, `m1b.sh`, `m1e2.sh`, `m2.sh`, `m2b.sh`, `m2c.sh`, `m2d.sh`, `g4.sh`, `g13.sh`, `l2.sh`, each with its log). The T049 probes 1, 1b, 2, and 3 are in local scratch `f015-wp5d`.
- Source (Git v2.56.0): `do_apply_stash` runs the --index step, then the merge, then `restore_untracked`. A merge conflict or a merge error also goes to `restore_untracked`. That function runs `read-tree U` into a temporary index and `checkout-index --all` without -f. `checkout_entry_ca` refuses an existing path. `create_directories` stops at a non-folder. `read_mmblob` stops at a missing blob. `stash_working_tree` keeps a `git rm --cached` path in W. `merge_working_tree` uses the empty tree as the old tree of an unborn HEAD.
- Partial clone setup (M1): a local server with uploadpack.allowFilter, and a `--filter=blob:none` clone of branch C1, which changes `f` after H. Then the server folder was renamed. So H:f is missing in the clone. The probes built each entry in the clone with `read-tree`, `update-index --cacheinfo`, `write-tree --missing-ok`, `commit-tree`, and `stash store`.
- M1-a: W and C1 both change `f`. The walk (`rev-list --objects --missing=print W I --not H`) prints no `?` line. `diff-tree H W` lists `M f` with the source H:f. A `cat-file --batch-command -Z` `info` of H:f answers `missing` and fetches nothing. `stash apply` exits 128 ("could not fetch … from promisor remote"). Status and index stay.
- M1-b: M1-a with parent 3. Exit 128. Git restores no untracked file.
- M1-c: W changes only `g`, which C1 does not change. The `info` of H:g answers `blob`. The apply exits 0.
- M1-d2: I stages a change of `f`; W keeps `f` at H. `diff-tree --no-commit-id --diff-merges=first-parent I` lists `M f` with the source H:f. `apply --index` exits 128 ("could not generate diff") and changes nothing. The apply without --index exits 0.
- M1-e: the Create branch checkout from C1 to H exits 128 ("could not fetch"). HEAD stays.
- M1-e2: H differs from C1 in four files, and only H:f is missing. The checkout exits 128 after it deleted `n`, a file that C1 adds. HEAD and the branch list stay.
- M1-f: branch C2 renames folder `d` to `e` and edits both files. W adds `d/c`. `diff-tree H W` lists only `A d/c`. `diff-index --cached H` lists `D d/a`, `D d/b`, `A e/a`, and `A e/b`. The apply exits 128 on H:d/a (directory rename detection).
- M1-f2: the same clone, but W changes only `g`. The apply exits 0.
- M1-g2: U holds `u.txt` with the object ID of the missing H:f. The walk prints no `?` line. The apply changes `g`, then exits 128 ("unable to read sha1 file of u.txt").
- M1-h2: W adds a gitlink with an absent object ID. Its `info` answers `missing`. The walk prints no `?` line. The apply exits 0.
- The diff-tree form `--no-commit-id --diff-merges=first-parent <commit>` gives the first-parent diff for one or two parents. It gives no record for a root commit, with exit 0.
- M2-a: tracked `d`; `git rm d`, folder `d` with `d/x`, `stash push -u`. After the push, `d` is a file again. `diff-tree H W` lists `D d`. `diff-index --cached H` and status are empty. The apply exits 0 with and without --index. Git removes `d` and restores `d/x`.
- M2-i: M2-a with the skip-worktree bit, then with the assume-unchanged bit, on `d`, and no edit. The result is the same. With either bit and an edit of `d`, status shows nothing. Git's merge then refuses for the local change of `d`, the restore of `d/x` fails, and Git exits 128; with --index, Git also clears the bit (review probe, 2026-12-05). `git stash branch` switches to the new branch first, then fails the same way, also with HEAD one commit past H (local scratch `f015-t050`, `probe-branch.sh`). Before 8eb22b26 the review refused both forms. The fix pass rule passed the edited form, because status showed no record.
- M2-b: `git rm --cached p` with the file kept, then `stash push -u`. W and U both hold `p`. `apply --index` exits 128 ("p already exists, no checkout") after it changed `t`.
- M2-c2: M2-a, then the branch commits a change of `d`. The apply gives a modify/delete conflict on `d`. Git restores `a/u1` and exits 128 ("cannot create directory at 'd'"). With --index, Git stops earlier with no change ("conflicts in index").
- M2-d2: M2-a with an unstaged edit of `d`. The merge refuses for the local change. Git still restores `a/u1` and exits 128.
- M2-j: a local edit of `t`, which W changes, and U holds `u`. The merge refuses for the local change. Git restores `u` and exits 128.
- M2-e and M2-f: an untracked file at a path of U, or a path of U that the branch tracks. Git exits 128 ("already exists") after it changed `t`.
- M2-g: `git rm -r k`, a file `k`, `stash push -u`. After the push, `k` is a folder with `k/y`. The apply exits 0 and restores the file `k`. M2-h: the same with an ignored file in `k`. Git exits 128 ("k already exists") after it changed `t`.
- G4-a (probe 3): HEAD tracks `u.txt`, H does not, and U holds it. `changedPathsArgs(HEAD, H)` lists `D u.txt`. `git stash branch` and the composed form exit 0 and restore `u.txt`.
- G4-b: the M2-a entry, with HEAD one commit past H. Both forms exit 0.
- G4-c: `git rm --cached p`, `stash push -u`, then the branch commits the removal of `p`. `changedPathsArgs(HEAD, H)` lists `A p`. Both Create branch forms exit 128 ("p already exists") after the switch. Apply of the same entry exits 0 and restores `p`.
- G4-d: G4-c with an edit of `p`. `diff-tree H W` lists `M p`. Apply gives a modify/delete conflict on `p` and exits 128 ("p already exists").
- G4-e: G4-c without the commit, so HEAD tracks `p`. Both Create branch forms exit 128 after the switch.
- G1-a: `git switch --orphan o`. `diff-tree <empty tree> H` exits 0 with an `A` record per file of H. `git stash branch` and the composed form exit 0. HEAD, the index, and the bytes of each file are equal.
- G1-b: G1-a with an untracked `a.txt` at a path of H. The checkout exits 1 and changes nothing.
- G3 (probe 1 B setup): a replace ref on H changes `a.txt`. The checkout listing gives another destination blob with and without --no-replace-objects. `git --no-replace-objects checkout --no-recurse-submodules -b nb H` exits 0, and the apply exits 0. The index and the bytes equal `git --no-replace-objects stash branch`. Without the option, the apply exits 128 after the checkout (probe 1b).
- L2: a crafted entry R whose W and I trees equal the tree of H. `stash store` exits 0. `apply --index R` exits 0, and the status bytes and `ls-files --stage -z` stay. Then another writer pushes N with an untracked file, and `drop refs/stash@{0}` exits 0. The list is [R] again, and the status bytes and the index listing still stay.
- Probe 1 (T049): from a clean tracked tree, `git stash branch` and the composed form exit 0 with no unmerged entry. This holds also when HEAD is one commit past H and changes the stashed file. Probe 2: an untracked file at a path that the entry adds. Both forms switch, then the apply exits 128.
- Fact 1: the walk misses each object that H reaches. Git reads such blobs in the merge, in the --index patch, in the Create branch checkout, and in the parent-3 restore (M1-a, M1-d2, M1-e2, M1-f, M1-g2). Plan D6 step 3 adds the blob check.
- Fact 2: Git restores parent 3 after its tracked step, also after a conflict or a refused merge (M2-c2, M2-d2, M2-j). Plan D6 step 5 compares U with the tree that the tracked step leaves.
- Fact 3: the merge can empty a folder at a path of U (M2-g). The review still refuses it (known limit).
- Fact 4: Create branch works from an unborn HEAD (G1-a). It works under a replace ref on H when the checkout passes --no-replace-objects (G3).
- Fact 5: status shows no edit of a file with the assume-unchanged or the skip-worktree bit, but Git's merge checks the file (M2-i). Plan D6 step 5 keeps such a path out of R for Apply, Pop, and Create branch. Known limit: with a bit and no edit, Git's apply works, but the review refuses.
- Not covered by R (same probe): without parent 3, an edited file with either bit that W changes passes the Create branch `local-changes` check. `git stash branch` then switches and exits 128 at the merge; the edit and the bit stay. The run reports the new branch as an effect with `kept-failed-apply`, as T043 does for an untracked file at a path that the entry adds (code read). Decided (2026-12-06): a known limit (spec FR-014). Arbareto follows Git exactly. A refusal for any path with a bit that the entry changes is rejected, because it refuses when the file is unchanged and Git exits 0.
- Not run: WSL, Git 2.55, a sparse checkout, a real remote server, and the 2.55 support of `--diff-merges` in diff-tree.

### R19 Trust and `--git-path` reads per request (T107, 2026-12-11)

- Source: the `OBSERVATION T107` lines of `tests/git/stash-push.test.ts` "stash push trust and --git-path reads per observation (T107)". The test groups the recorded calls of one stash-push review and one run by operation ID.
- Review: 1 trust listing (`config list --show-scope`). One read each of 9 `--git-path` names: `hooks`, `MERGE_HEAD`, `rebase-apply`, `rebase-apply/applying`, `rebase-merge`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `sequencer`, `refs/stash.lock`.
- Run observation (the calls before the step): 1 trust listing. One read each of `hooks` and `refs/stash.lock`.
- Outcome reads (the calls after the step): 0 trust listings and 0 `--git-path` reads.
- No observation repeats a fact, so T107 changes no code.
- Across requests, the review and the run re-check each run the listing and read `hooks` and `refs/stash.lock`. A reuse at the run re-check changes 004 contract Δ3 `runWorkbench` step 2. The user decides it.

### R20 B3 review split and B8 spike (T121, 2026-12-15)

- Source: the investigator's timing split of the P4 Apply and Pop review on app copy c4. The timing scripts are in local scratch.
- B3: about 300 to 311 ms is `review_workbench` in the service. The renderer adds 8 to 16 ms.
- The review runs 13 Git processes in 4 serial steps: the HEAD capture, wave A, wave B, and the blob check.
- Cause 1: `observeAll` (`workbench-review.ts`) waited for the HEAD capture and the operation-state read. Only then did the action reads start.
- Cause 2: wave B of `applyFacts` (`stash.ts`) waited for all of wave A. The step 7 status read is the slowest read of wave A. Wave B needs it only for the Create branch checkout check.
- Fix: T121. The order of the checks and the refusal codes do not change.
- B8 (investigator finding, not rerun): the 1 s change poll (`requests.ts` `tick`, `POLL_MS`) ran into the measured History open of one P7 M pair. User decision 2026-12-15: B8 waits for idle, and the 100 ms max stays.

### R21 Release package gate G1, freeze #4 (T066, T119, 2026-12-18)

- Build: freeze #4 31bb570b, app copy `arbareto.exe` SHA-256 e9c7500d…9abca. This is the v0.1.8 release package. Every app `ORIGIN` line of the stash runs names this app copy. Logs: local scratch `v018-gate`, g1 (stash-perf.log, stash-packaged.log, results.md) and runbook.md section 5.
- The tasks.md "Gate (2026-12-16/17)" notes are the freeze #3 gate (6660f454, app copy 229d62ca), not the release package.
- `tests/windows/stash-perf.test.ts`: 14 pass, 4 fail, 0 skip, 2745.1 s. Each fail is a waived measure only.
- B4 Stash: median 1822.7 ms (max 2027.5 ms, cold 1819.3 ms) against 1500 ms. Waived to 0.1.9 (T124).
- B4 Create branch: median 1759.8 ms (max 1797.3 ms, cold 1737.3 ms) against 1500 ms. Waived to 0.1.9 (T124).
- B4 Pop: median 1532.6 ms (max 1714.5 ms, cold 1471.5 ms) against 1500 ms. Waived to 0.1.9 (T122).
- B3 Apply: median 290.8 ms (max 334.1 ms, cold 308.2 ms) against 300 ms. Pass.
- B3 Pop: median 290.5 ms (max 311 ms, cold 323.9 ms) against 300 ms. Pass.
- P7 M B8 (History open with a stash, B minus A): median 40.9 ms against 40 ms, max 65.8 ms against 100 ms, cold 10.3 ms against 80 ms. Only the median misses. Waived to 0.1.9 (T123).
- SC-009e Create branch cold: p95 104 ms against 100 ms, max 176 ms. Waived to 0.1.9 (T125).
- Pass: P2 B7, SC-009e of Stash, Apply, Pop, and Drop, P6, and the WSL records P8 S200 and P8 M.
- `tests/windows/stash-packaged.test.ts`: 14 pass, 0 fail, 3 skip (K11, K13, and K14 need the user Windows settings). K7 passes. `stash-perf-start`: 15 pass.
- The waivers are in plan.md "Budgets" Release 0.1.8 (2026-12-15 and 2026-12-16).

### R22 Post-release review (T130, 2026-12-20)

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, read only, no runs. 015 commits: 914da532 (selector from the push result, T120), d39cd515 (F6 service, T110, T114 to T116), cb5136b4 (F6 renderer, T117, T118), 93379ec9 (import cycle), 2c19caa9 and 32ac41b7 (B3 one-wave reads, T121), and e8188d47 (Refresh read order). A listing of `src/git-service/stash.ts` and `src/frontend/stash` over v0.1.7..v0.1.8 shows only 914da532, d39cd515, cb5136b4, and 2c19caa9. The report "Files read" list does not name `interactive-rebase.ts`, `merge-rebase.ts`, or `sync-review.ts` of 93379ec9, and no other report in local scratch `review-0118` names them. The other 93379ec9 files and `requests.ts` are named in the 016-019-020, 017-022, 024-025, and 026-late reports.
- Verdict: ship. Counts: 0 must-fix, 0 should-fix, 2 nits, 0 suspicions. The 015 nit: T110 and T114 to T120 stay unticked, but their code shipped in v0.1.8 (f1874fa2). The tasks.md status notes of 2026-12-20 record the open part of each task.
- F6 completeness check (the 2026-12-11 block, which found the F6 half missing): the merged F6 code is complete. `runWorkbench` carries `message` (stash-push) or `name` (stash-branch), never both. A field that does not fit the reviewed action gives `INVALID_REQUEST` before any operation starts, and the token stays unused. The `execute()` precheck runs before any Git process. `staleOf` passes `message-size`, `invalid-name`, and `name-exists` through as `WORKBENCH_UNAVAILABLE` before `accept`, so the token stays usable. `stashOf` takes the OID and `%gd` from one `log -g -n 2` record and proves the new entry by the second record.
- Checked with no defect: the B3 one wave keeps the check order and the refusal codes. `parseStashHeads` refuses a bad field count, OID, `%gD`, or empty `%gd`. Every decision uses `-z` format fields, exit codes, or contract values. `web-design-guidelines` on `StashPanel.tsx` and `StashActions.tsx`: no finding.
- e8188d47 (late-commit part): no finding. Every path through `readWorkspace`, `onWorkspace`, `requestRefs`, `onRefs`, and `requestStashes` calls `onFollowed`, so `followed` always resolves, and `readRemotes` always runs.
- Verify-fixed: the report holds no early 2026-12-10 review item for 015.
- Earlier review of e8188d47 and 6660f454 (2026-12-16, transcript only; local scratch `rev-notifs.txt` and `analyze-0118/reviews-found.md`): no must-fix finding. On F5, the remotes read and the submodule list go out after the stash reply, and 022 D14 and the 025 list-after-Refresh behavior hold. Its lower findings became T126 to T129 (user decision 2026-12-17). No report file holds its full scope or its unverified claims. The 2026-12-20 review did not report T126 to T129 again.
- Reports in local scratch `review-0118/013-015.md` and `review-0118/026-late.md`.

### R23 Follow-up review (T130, 2026-12-20)

- Scope: `git show 93379ec9 -- src/git-service/interactive-rebase.ts src/git-service/merge-rebase.ts src/git-service/sync-review.ts`. `git log 93379ec9..v0.1.8` and `git diff 93379ec9 v0.1.8` on these paths are empty. Static review, no runs.
- Verdict: ship. 015 counts: must-fix 0, should-fix 0, nit 0, suspicions 0.
- Checked with no defect: 93379ec9 is pure moves. `lastBool` moved to `trust.ts` byte for byte, with `import type` for `ConfigSource`, so no runtime cycle returns. `trackedChanges` moved to `sync-review.ts` byte for byte with its imports. No importer still asks `merge-rebase.ts` for either name.
- With R22, the whole 015 scope of T130 is read. T130 is done.
- Report in local scratch review-0118/followup-C.md.

### R24 T131 K11 Sandbox run (2026-12-21)

- Run 20261221-154610 with the Windows Sandbox kit in local scratch `sb-tests`. User decision 2026-12-21: a Sandbox pass can tick the contrast and live-input cases. The record names the Sandbox build.
- Sandbox: Windows 10 Enterprise 24H2, build 26100.10251. WebView2 159.0.4402.72, Git 2.56.0.windows.2, Bun 1.5.0.
- Repository: trunk commit 19d84d53, clean. The guest copy matched HEAD with 0 path or blob differences.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this Sandbox app copy.
- Settings: the Windows contrast theme was on. The read-back gave `dwFlags=1 HCF_HIGHCONTRASTON=1`. Text size was 100%.
- K11 of `tests/windows/stash-packaged.test.ts`: 1 pass. The case logged `(forced-colors: active) true`.
- K13 and K14 did not run. They stay open for a host run at 150% and 225% Text size with the 001 T438 `RECORD` line.

### R25 Host Text size runs (2026-12-21)

- User-attended runs on the host. User decision 2026-12-21: "Run K12–K14 on your PC".
- Host: Windows 11 build 10.0.26300, WebView2 159.0.4402.72, 120 DPI. `devicePixelRatio` was 1.25, and the window inner size was 1280×800.
- Code: worktree l3 at 9f67fa66. `tests/windows` is unchanged since 19d84d53. The source `ORIGIN` lines name worktree l3.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this copy.
- Each case prints the 001 T438 line `RECORD <case>: text-scale registry=N css=M`.
- 001 `text-scale-packaged.test.ts`: 1 pass at each size, with `registry=150 css=1.5` and `registry=225 css=2.25`. So the app applies the Windows Text size on the host. The T108 Sandbox reading (body font 12px at 150% and 225%) stands for the Sandbox.
- K13 at Text size 150%: 1 pass, 0 fail. `RECORD T061 K13: text-scale registry=150 css=1.5`.
- K14 at Text size 225%: 1 pass, 0 fail. `RECORD T061 K14: text-scale registry=225 css=2.25`.
- With R24 (K11), every T131 case passed. T131 is done.
- Logs in local scratch `s150` and `s225`.

### R26 Process and wave counts of T122 and T124 (2026-12-22)

Verified on Windows with one probe on the service harness, two rounds for each action. A wave is one group of Git processes that run at the same time; the next wave starts after all of them exit. The counts start at `runWorkbench`. Two values in one cell are the two rounds. The before column is v0.1.8 behavior.

| Action | Processes before | Processes after | Waves before | Waves after |
|---|---|---|---|---|
| Stash | 21 | 19 | 6 | 5 |
| Stash, first entry | 20 | 18 | 6 | 5 |
| Pop | 31 | 28 | 10 | 10 |
| Apply | 25 | 22 | 7 | 7 |
| Drop | 16 | 16 | 6 | 5, 6 |
| Create branch | 37 | 37 | 12 | 12 |
| Stash and switch | 34 | 32 | 20, 21 | 19 |
| Stash and switch, nothing to stash | 24 | 25 | 12 | 12 |

- Rejected: the status read of Apply, Pop, and Create branch beside the refs, HEAD, and index reads. It saves one wave. A file staged and edited again after the status exit, while a sibling read runs, loses its staged version: `git stash apply --index` resets the index before it refuses.
- `for-each-ref` matches the exact ref name. `cat-file` and `rev-parse` also resolve `refs/tags/refs/stash` for an absent `refs/stash` (gitrevisions(7)).
- Open: the time effect. The packaged P4 rerun of T122 and T124 measures it.

### R27 Stdout frame buffers of the native runner (T113, 2026-12-22)

From a code read, no run. The service process has one runner, `createNativeRunner` in `src/git-service/main.ts:13`, and History uses it.

- `readFrames` (`src/git-service/transport.ts:61`) allocates a new body array for each frame and copies the pipe bytes into it.
- `decodeChunk` (`src/git-service/native-runner.ts:114`) decodes the base64 `data` of each `output` frame with `Uint8Array.fromBase64`. That call returns a new array.
- `native-runner.ts:267` to `:270` gives this array to `stdout.push` and keeps no reference to it. `src/git-service/git-runner.ts` only declares the types and the collectors of this path.
- Result: no later frame writes into a delivered array. The copy in `src/git-service/history-view.ts:567` is not necessary for safety. It also cuts the last held frame at its line end.

## Open after the probe run

- Replace refs: Git applies a replace ref to every object read (git-replace(1)), so `%P` of the list read gives one parent for a replaced W (R8). git(1) documents `--no-replace-objects` as a global option, equal to exporting `GIT_NO_REPLACE_OBJECTS`. Plan D3, D6, and D8 add it to the stash reads and steps. R8b (verified Windows and WSL): without the option, `stash apply` and `stash drop` refuse a replaced W and change nothing; with it, both work. Tasks T028 and T041 add the fixture. The D5 part reads also pass it (plan O-8).
- `-c` pattern: the service already passes per-command `-c` values (`commands.ts:220` of 002, `commands.ts:314` of 005, `commands.ts:678` of 001 T231). No 004 or 012 builder uses `-c`; they pass `--no-recurse-submodules` to commands that take it (`workbench-commands.ts:284-311`, `:403`). `git stash` has no such option.

## Decisions

- Decision: one new read `readStashes`; the parts reuse `readCommitChanges` through stash view IDs. Rationale: no new diff code. Alternative rejected: a new `readStashChanges` read (duplicate diff code).
- Decision: Pop is apply by commit ID plus a bound drop. Rationale: Git refuses `pop <oid>` (verified Windows and WSL), and a position can change. Alternative rejected: `git stash pop stash@{n}` (binds to a position).
- Decision: Create branch is a composed switch plus apply plus bound drop. Rationale: `git stash branch` has no `--no-recurse-submodules` (source read). Alternative rejected: `git stash branch` (source read: its checkout takes no `--no-recurse-submodules`; R4d, verified Windows and WSL: under `submodule.recurse=true` it moves the submodule checkout, and the composed form keeps it).
- Decision: History hides parents 2 and 3 of W with a reachability read before the walk. Rationale: exact. Alternative rejected: a zero-process rule while streaming (not exact, plan D9).
