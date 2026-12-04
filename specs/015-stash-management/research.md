# Research: Stash Management

**Feature**: `specs/015-stash-management` | **Plan**: [plan.md](plan.md) | **Date**: 2026-12-04

Each fact carries one of three labels:

- **Windows probe**: a probe on Git 2.56.0.windows.2 in a temporary repository verified it. spec.md "Research inputs" records it (2026-12-03 and 2026-12-04). It is not verified in WSL until R13.
- **Source read**: a read of upstream `builtin/stash.c` at tag v2.52.0 or of the Arbareto code at b4a2aa2a. Nothing ran it.
- **Open**: no probe ran yet. The probe below states the exact steps.

A probe has no implementation. It runs in a disposable repository with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`, on Windows Git 2.56 and in `Ubuntu-26.04` Git 2.55 (R13 repeats all in WSL). Scripts and outputs stay in local scratch. Each probe prints `OBSERVATION <task ID>: <probe> <result>` with the Git and OS version. A failed probe is a finding, not a red task.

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

Added at b4a2aa2a: `WORKBENCH_ACTIONS` (`channel.ts:894`) also needs the 5 stash names, as 012 added its names at `channel.ts:919-925`. The 012 option `observeBefore: false` (`workbench-review.ts:108`, `:377`) skips the run re-observe; the stash actions do not set it. The 012 History actions take a listing by `changesId` (`history-revert.ts:506-507`); plan O-7.

Checked by content and unchanged: `limits.ts:68`, `:111`, `:169`, `:171`; `workbench-commands.ts:12`, `:239`, `:275`, `:296`, `:305-308`, `:310`; `workbench-parsers.ts:157`, `:201`; `switch.ts:45`, `:63`, `:95`, `:139`, `:151-159`, `:164`, `:177-189`, `:226-246`, `:250`, `:260`, `:271`, `:301`, `:362`, `:387`; `commit-actions.ts:33`, `:65`, `:120`; `src/contracts/operations.ts:183`, `:215`, `:223`; `ipc.rs:757`; `dialogs.rs:439`, `:1702`; `schema.rs:2304` (phase list), `:2318`, `:2375`; `src/git-service/history-view.ts:788`, `:869-880`, `:1009-1015`; `history-topology.ts:212`; `history-search.ts:121`, `:143`; `watch.ts:109`; `branch-ops.ts:40-41`; `trust/ask.ts:47`; `commands.ts:210`; `errors.ts:63`; `envelope.ts:130`; `CommitActions.tsx:67` (`BLANK`), `:70`; `components/action-menu.tsx:53`; `components/confirm-popover.tsx:37`; `components/docked-panel.tsx:42`; `changes/RevertConfirm.tsx:63`; `WorktreesGroup.tsx:17`; `switch-check.ts:14`; the five D14 spec lines (001 `spec.md:474`, 002 `spec.md:221`, 002 `contracts/operations.md:163`, 004 `spec.md:374` and `:402`).

The `builtin/stash.c` lines are a v2.52.0 source read. Nothing ran them.

## Facts already recorded

Windows probe (spec.md "Research inputs"): nothing to stash exits 0 with no entry; 2 parents, or 3 with `--include-untracked`; `apply` with an untracked file in the way exits 128 after the tracked changes; a pop with conflicts exits 1 and keeps the entry; a failed index restore exits 128 and changes no file; push refuses unmerged entries and an unborn branch; `pop` and `drop` refuse a commit ID; `stash branch` with a commit ID removes no entry; `--staged` with `--include-untracked` refuses; `--staged` with `--keep-index` is accepted; a failed `--staged` push can create an entry; hook lists for push, apply, pop, branch, and drop; `stash store <oid>` restores a dropped entry; linked worktrees share the list; push without `--include-untracked` deletes an untracked folder in place of a tracked file; with `--include-untracked` it goes to parent 3; with unmerged entries `apply` and `pop` exit 128 and `stash branch` exits 1; an apply on a locally changed touched file exits 128 with no change; gitlink-only changes give no entry.

Code read (b4a2aa2a): `refExists` runs `show-ref --exists` (`branch-ops.ts:40-41`). `readSubmoduleChange` with a commit source uses only the retained listing (`session.ts:1029`).

## Open probes

### R1 `stash push --staged` with untracked content in the way

- Status: Open (spec "Not verified").
- Probe: in four repositories with a tracked file `x` at HEAD: (a) `git rm x`, then make folder `x/` with two files; (b) delete `x` unstaged, then make folder `x/`; (c) stage a type change of `x` (file to link); (d) `git mv x y`, then make an untracked file `x`. In each, run `git stash push --staged --quiet`. Record the exit, `git rev-parse -q --verify refs/stash` before and after, and the SHA-256 of every file under `x`.
- Decides: whether `staged` keeps the FR-013 interim in-the-way check (plan D4 step 6).

### R2 Position versus record ordinal

- Status: Open.
- Probe: push 3 entries. Make the middle entry commit missing (delete its loose object and its index and untracked commits), then run `git log -g -z --format=%H%x00%gD%x00%gd refs/stash --` and record exit, output, and stderr. If Git can write a reflog record with a null new ID (`update-ref` with `--create-reflog`), repeat with that record. Compare `%gD` with the record ordinal. Run `git stash drop refs/stash@{n}` with the `%gD` number and record which OID left the list.
- Decides: whether the 004 switch drop (`switch.ts:362`) needs the `%gD` fix, and whether control mutation 10 runs.

### R3 Missing objects

- Status: Open.
- Probe: a partial clone (`--filter=blob:none`) from a local bare repository with `uploadpack.allowFilter`. Make a stash whose tree holds a blob that the clone lacks, with and without `--include-untracked`. Run `git --no-lazy-fetch stash apply <oid>`. Record the exit, the index digest, and every working-file SHA-256 before and after.
- Decides: if any file changes before Git fails, the review adds `rev-list --objects --missing=print W I U --not H` (FR-032).

### R4 `submodule.recurse=true`

- Status: Open.
- Probe: a superproject with one submodule, `submodule.recurse=true` in the owned global config, a moved submodule checkout plus one file change. Run push (default), push `--keep-index`, apply, and the composed Create branch (`switch -c <name> --no-recurse-submodules <H>`, then `stash apply --index <W>`). Record `git -C sub rev-parse HEAD` before and after each.
- R4b: an untracked nested repository in place of a tracked file, then `git stash push --include-untracked`. Record the exit and whether the nested repository still exists.
- Decides: FR-037 notes and U-4.

### R5 Push during a merge with resolved conflicts

- Status: Open.
- Probe: start a merge with one conflict, resolve and stage it, run `git stash push`. Record the exit, `.git/MERGE_HEAD` before and after, and `git stash list`.
- Decides: nothing new expected; it supports the `OPERATION_IN_PROGRESS` refusal (plan D2).

### R6 List format and ambiguity

- Status: Open.
- Probe: (a) 3 entries: run the plan D3 `log -g -z --format=...` command and check that each record ends with NUL; (b) `git stash store -m $'\xff\x01bad'` of a valid stash commit; record `%gs` bytes; (c) 10,001 entries with `-n 10001`; record the count; (d) set `log.date=relative` in the owned config; record `%gd` and `%gD`; (e) create `refs/heads/stash`, then repeat with `refs/tags/stash`; record `%gd`, `%gD`, `git stash list`, and the exit and effect of `git stash drop stash@{0}` and of `git stash drop refs/stash@{0}`.
- Decides: the parser rules and the `refs/stash@{n}` drop argument (plan D3).

### R7 Non-stash-like entries

- Status: Open.
- Probe: make a one-parent commit and write it with `git update-ref --create-reflog refs/stash <oid>`. Record `git stash list`, `git stash apply <oid>` (exit and change), `git stash drop refs/stash@{0}`, and `git stash store <oid>`.
- Decides: U-7 behavior.

### R8 History reachability read

- Status: Open.
- Probe correctness: in fixtures with a branch at W, a branch at I, a branch at a child of I, HEAD detached at W, and a replace ref on W, run `git rev-list --topo-order -n 1 --stdin` with stdin `c LF` plus `^s LF` per other start. Record the output per case.
- Probe cost: on fixtures M and H200K with a stash 1 day and 1 year older than the tips, time both reads (10 + 1 runs) on the packaged reference host.
- Decides: plan D9 and the B8 value.

### R9 Message argv

- Status: Open.
- Probe: `git stash push --quiet --no-keep-index "--message=<m>"` with m of 8 KiB, with LF, and with a leading `-`. Record the exit and `%gs`. Measure the longest message that `stepUnits` admits on Windows and in WSL.
- Decides: the `message-size` bound (plan D4 step 5).

### R10 Apply untracked check

- Status: Open.
- Probe: an entry with parent 3 that holds `a/b.txt`. Before `git stash apply <oid>`, put in the way: an ignored file `a/b.txt`; a folder `a/b.txt/`; a link `a/b.txt`; a file `a`. Record the exit, the index digest, and the working-file SHA-256 per case.
- Decides: confirms that each case needs the review refusal (plan D6 step 5).

### R11 Composed Create branch

- Status: Open.
- Probe: on two copies under default config: copy A runs `git stash branch <name> <oid>`; copy B runs `git switch -c <name> --no-recurse-submodules <H>`, `git stash apply --index <W>`, then `git stash drop refs/stash@{n}`. Compare HEAD, the branch, `ls-files -z --stage`, working-file SHA-256, and the stash list. Record hook markers and their order.
- Decides: plan D7.

### R12 Freshness

- Status: Open. It needs the running app copy (task T067).
- Probe: with the app open on a Windows repository with 3 entries, run `git stash drop stash@{1}` outside the app. Record the hint, the full read, `readRefs`, and `readStashes` events. In WSL, confirm that the list updates only at the next focus return or Refresh.
- Decides: plan D3 freshness facts.

### R13 WSL repeat

- Status: Open.
- Probe: in `Ubuntu-26.04` (Git 2.55), alone on the host, repeat every Windows probe fact of "Facts already recorded". Also run the absent `refs/stash` reflog read (expect 128), `show-ref --exists` with an absent and a present `refs/stash`, and `stash apply --quiet` output. Then repeat R1 to R11.
- Decides: WSL parity (FR-033) and O-3, O-4.

### R14 Blame with a stash listing

- Status: Open (code check in task T034).
- Probe: read `readBlame` `BlameCommitFile` at WP3 time. Record whether it needs only the retained listing. If not, the stash details hide Blame (no new code).

### R15 Group render

- Status: Open. It needs the app copy (task T060).
- Probe: 200 and 10,000 entries in plain rows. Record paint time and input stall.
- Decides: virtualization (plan D10) against B7.

### R16 Hooks

- Status: Open for the composed forms and WSL.
- Probe: hooks `reference-transaction`, `post-index-change`, and `post-checkout` that append their name and arguments to a marker file. Run push, apply, pop (as apply plus drop), drop, and the composed Create branch, plus `git stash branch` for comparison. Record the marker lines on Windows and in WSL.
- Decides: the FR-029 lists and the D13 trust sentence.

### R17 Push without pathspec

- Status: Open.
- Probe: `git stash push --quiet --no-keep-index` without `--` and without a pathspec, on 2.55 and 2.56. Record the exit and the entry.
- Decides: the plan D4 argv.

## Decisions

- Decision: one new read `readStashes`; the parts reuse `readCommitChanges` through stash view IDs. Rationale: no new diff code. Alternative rejected: a new `readStashChanges` read (duplicate diff code).
- Decision: Pop is apply by commit ID plus a bound drop. Rationale: Git refuses `pop <oid>` (Windows probe), and a position can change. Alternative rejected: `git stash pop stash@{n}` (binds to a position).
- Decision: Create branch is a composed switch plus apply plus bound drop. Rationale: `git stash branch` has no `--no-recurse-submodules` (source read). Alternative rejected: `git stash branch` (can move submodule checkouts).
- Decision: History hides parents 2 and 3 of W with a reachability read before the walk. Rationale: exact. Alternative rejected: a zero-process rule while streaming (not exact, plan D9).
