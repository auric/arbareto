# Operation Contract Deltas: Tags and Branch Commands

**Feature**: `specs/017-tags-branches` | **Date**: 2026-12-10

This file lists only deltas to the 001 to 015 contracts. Every argument array starts with `--no-lazy-fetch` (written `L`).

## Δ1 New workbench actions

| Action | Payload | Trust class | Steps |
|---|---|---|---|
| `delete-tag` | `{ ref }` | `workbench` | `[L, "update-ref", "--no-deref", "-d", ref, oid]` |
| `delete-merged-branches` | `{ target, branches[] }` | `workbench` | per branch: `[L, "update-ref", "--no-deref", "-d", ref, oid]`, then `[L, "config", "--remove-section", "branch.<name>"]` when the section exists |
| `set-upstream` | `{ branch, upstream }` | none (research R4) | `[L, "branch", "--set-upstream-to=<upstream>", "--end-of-options", "<name>"]` |
| `unset-upstream` | `{ branch }` | none (research R4) | `[L, "branch", "--unset-upstream", "--end-of-options", "<name>"]` |

## Δ2 New sync actions

| Action | Payload | Trust class | Step |
|---|---|---|---|
| `push-tag` | `{ ref, remote }` | `sync` | `[L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", remote, "<ref>:<ref>"]` |
| `delete-remote-tag` | `{ ref, remote }` | `sync` | `[L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--force-with-lease=<ref>:<oid>", "--", remote, ":<ref>"]` |

Follow-up read after `!` on `delete-remote-tag`: `[L, "ls-remote", "--exit-code", "--", remote, ref]` (011 FR-012 rule).

## Δ3 Widened `cherry-pick`

- Payload: `{ action: "cherry-pick", commits: ObjectId[1..101], mainline: 1..64 | null, recordOrigin: boolean }`. `commits` holds no duplicates. `mainline` non-null requires `commits.length === 1`.
- The schema bound is `PICK_COMMITS` + 1. The review refuses more than `PICK_COMMITS` commits with `WORKBENCH_UNAVAILABLE` `limit` (research.md D-1).
- Plan: `{ commits, parents, mainline, branch }`. `parents` is empty for two or more commits (research.md D-2).
- Step: `[L, "cherry-pick", ...(recordOrigin ? ["-x"] : []), ...(mainline ? ["-m", n] : []), ...commits]`.
- `revert-commit` stays single-commit and gains no `-x`.
- Amended (2026-12-22, 017 T035 to T038): No commit of the list comes after its descendant. The review refuses this order with `INVALID_REQUEST`. One `rev-list --topo-order --parents <commits> --not HEAD` read decides it, so the process count does not grow with the selection or its gaps. A listing above `STATUS_LISTING_BYTES` (32 MiB, about 390,000 commits that the selection reaches and HEAD does not) gives `limit`, also for 100 or fewer commits.
- Amended (2026-12-22, 017 T035 to T038): The review computes the first pick or the revert with `merge-tree --write-tree` on HEAD, and checks each path that Git writes, as Reset Hard does (010 contract Δ3). An untracked file in the way gives `UNTRACKED_IN_WAY`. So a tracked file whose name changes only in case, and a tracked folder that becomes a file, also refuse. At a later commit, Git stops and keeps an untracked file, so it refuses nothing there. But Git deletes a submodule, or a nested repository in an ignored folder, where a commit writes a file, and it does not stop. So a checked-out submodule or such a repository gives `UNTRACKED_IN_WAY` at each commit. More than `DISCARD_CHECK_PATHS` paths give `limit`. The plan holds `ignoredReplaced`, 1 or more, only when Git replaces ignored files. It holds `laterUnchecked: true` (Δ4) when a later commit writes a file at a folder that Git cannot list, for example `Ä` at the folder `ä`. At the first commit, such a folder gives `UNTRACKED_IN_WAY`. Limit: when HEAD renamed a file that a later commit changes, the count includes an ignored file at the old path.

## Δ4 Conflict actions

- `skip` accepts `cherry-picking` with the sequencer marker. Step `[L, "cherry-pick", "--skip"]`. The plan names `skippedCommit` from `CHERRY_PICK_HEAD` (research.md D-4).
- `skip` and `abort` during `cherry-picking` bind the index fingerprint and the file facts of each path that `diff-files --name-only -z` lists. A change after the review gives `STALE_REVIEW` (research.md D-6).
- Amended (2026-12-22, 017 T035 to T038): `skip` and `abort` in every accepted state (`cherry-picking`, `reverting`, `rebasing`, `merging`) bind the index fingerprint and these file facts. They also bind `discards`.
- Amended (2026-12-22, 017 T035 to T038): `discards: { count, paths }` names the tracked paths with local changes that the action discards. `paths` holds at most `IN_THE_WAY_PATHS`. The field is absent without such a path.
- Amended (2026-12-22, 017 T035 to T038): Each staged path counts, except Git's own work. The resolution of a conflict is the user's work, so it counts. For a rebase, each path with an unstaged change counts too, because a rebase resets hard.
- Amended (2026-12-22, 017 T035 to T038): The review computes the stopped step again with `merge-tree --write-tree`: `HEAD` and `MERGE_HEAD` for a merge, and the stopped commit with `--merge-base=<parent>` for a pick, a revert, and a rebase. A staged path is Git's own work only when the computed step has no conflict there and gives the same index entry. The stop does not record the mainline of a merge commit, so the review computes the step for both parents.
- Amended (2026-12-22, 017 T035 to T038): An unmerged path counts when its file differs from `AUTO_MERGE` (`git diff AUTO_MERGE`), when `AUTO_MERGE` is absent, or when the computed step does not give the same three stages. A stash that conflicts in a resolved file gives other stages. A conflict that the user did not touch does not count. Limit: with `core.fileMode=false`, as on Windows, an untouched conflict counts too when a side also changes the file mode.
- Amended (2026-12-22, 017 T035 to T038): The Abort of a merge, a cherry-pick, and a revert, and the Skip of a cherry-pick, act as `git reset --merge`. They keep an unstaged change of a path without a conflict, or Git refuses and changes nothing. So such a change does not count.
- Amended (2026-12-22, 017 T035 to T038): The computed step can differ from the real one: strategy options, changed `merge.*` settings, `rerere`, an octopus merge, a root commit, or unrelated histories. Git computes nothing for the last two. The list can then name Git's own work too. It never omits a content that only the user made, because the hidden paths hold what Git makes from commits.
- Amended (2026-12-22, 017 T035 to T038): `merge-tree` writes unreferenced objects, as the review of feature 012 does, and `git gc` removes them. A custom merge driver runs again. The `sync` trust gate covers it. The minimum Git version of Windows and WSL is 2.55, which has each of these options.
- Amended (2026-12-23): The review of Cherry-pick and Revert runs no merge driver and no filter (004 plan.md D5). When `merge-tree` gives no tree or meets its deadline, the plan holds `laterUnchecked: true`. The review of Skip, Abort, and Continue compares the content of the index, so there the driver of the user still runs.
- Names of conflicts (2026-12-23, Cherry-pick and Revert): beside a folder, or an item of another type, Git writes a file as `<path>~<label>` (merge-ort.c `unique_path`), with `_` for each `/` of the label. The label is `<short ID> (<subject>)`, or `parent of <short ID> (<subject>)` for a revert (sequencer.c `get_message`, the same in Git 2.55 and 2.56). `git log` gives the short ID and the message, and the first line that is not blank is the subject. The plan holds `laterUnchecked: true` when `i18n.commitEncoding` is not UTF-8, when Windows cannot hold the name, and when HEAD, the base, or the commit holds the name.
- Later commits (2026-12-23, also Skip and Continue): no read gives their conflicts. The plan holds `laterUnchecked: true` when a later commit writes a path beside a folder, below a file, or with another type, and when a file is on the disk at a skip-worktree path that it writes. A tracked file does not count when each commit that names it deletes exactly its present blob, or gives it another type.
- Sparse checkout (2026-12-23): a file on the disk at a skip-worktree path of a conflict of the first commit gives `untracked-in-way`. With a merge driver, the plan holds `laterUnchecked: true` instead.
- Amended (2026-12-22, 017 T035 to T038): For a rebase, an assume-unchanged entry counts when its working file differs from the index, because `status` hides it and the reset rewrites it. A deleted file, a link, and a path that `hash-object --stdin-paths` cannot take count without a comparison. When the read fails, the review refuses. Git keeps a skip-worktree file. A merge, a cherry-pick, and a revert keep both kinds, or Git refuses.
- Amended (2026-12-22, 017 T035 to T038): `ignoredReplaced`, 1 or more, counts the ignored files that Skip, Abort, or Continue replaces (010 contract Δ3 read 8). The check reads the paths that the target tree holds and the index does not. For a rebase, it also reads the paths that the working tree does not hold, because the hard reset writes them again. It is the check of Reset Hard. But a tracked file does not refuse when the stopped commit changed only its case, or made a file into a folder, or a folder into a file. Git restores it, as at its own Abort. Only a file that Git does not track, or a repository, refuses there. `discards` names an edit that a hard reset deletes, and Git refuses the other resets. A bound of the check, such as `DISCARD_CHECK_PATHS`, does not refuse Skip or Abort. The plan then holds `laterUnchecked`, and the check names no file of this reset. `discards` stays complete, because it comes from the status. The target is HEAD. For Abort of a rebase it is `orig-head`, and for Abort of a sequence it is `sequencer/head`, as Git reads them. An untracked file or a nested repository in the way of the reset gives `UNTRACKED_IN_WAY` with `{ reason: "untracked-in-way", paths, more }`. For Skip and Continue, the check also reads the paths that each later commit of `sequencer/todo` or `git-rebase-todo` writes. It compares a merge commit with the mainline of `sequencer/opts`. There, only ignored files count. An untracked file in the way of a later commit refuses nothing, because Git stops at that commit and keeps the file. A checked-out submodule, or a nested repository in an ignored folder, at a path that such a commit writes gives `UNTRACKED_IN_WAY`, because Git deletes it and does not stop. Continue resets nothing, so it reads only these paths.
- Amended (2026-12-22, 017 T035 to T038): `laterUnchecked: true` in the plan of `skip`, `abort`, and `continue` means that Arbareto cannot name all files that the action or its later steps write. So they can replace ignored files that `ignoredReplaced` does not count, and the user interface MUST ask first. It comes with a todo line that is not a plain commit line, such as `merge` or `reset` of `--rebase-merges`. It also comes with a remaining patch of an `apply` rebase, a strategy or a strategy option, an unreadable option file, and a check above its bounds. It also comes with an ignored file or a repository at a path that a later commit changes and that the index does not hold. Git writes that path only when HEAD did not rename the file. It also comes when the reset of Skip or Abort is above a bound of the check. Then Git can also delete a nested repository or a submodule with its changes, and the hard reset of a rebase can delete an untracked file. It also comes with a folder in the way whose name has a letter that is not ASCII or a `~`, when Git lists no untracked file there. Git matches such a letter only in its own case, and the file system can match another case. A name with `~` can be the short name of another folder. The review of a pick has no such field, so it does not name this folder. `laterUnchecked` never refuses the action. Known gap: a revert sequence and a stopped `git am`, which Arbareto never starts, have no action, so the user finishes them in a terminal. Limit: when a folder was renamed, Git moves a new file of a later commit into the renamed folder (`merge.directoryRenames`). The check reads only the old path, so Git can replace an ignored file at the new path without a count. The review of several commits has the same limit for the commits after the first.
- Amended (2026-12-22, 017 T035 to T038): Skip and Abort of a merge, a cherry-pick, and a revert run with `-c submodule.recurse=false`. Otherwise `git reset --merge` resets edits inside a submodule. The stopped step did not move the submodule folder. A rebase and Continue do not read this setting.
- Amended (2026-12-22, 017 T035 to T038): `abort` with `quit: true` accepts only `sequencer-active` and runs `[L, "cherry-pick", "--quit"]`. Git documents this command for a cherry-pick and a revert. It keeps HEAD, the index, and the files. Another state gives `no-operation`. The plan carries `quit: true`.
- Amended (2026-12-22, 017 T035 to T038): After an Abort of a merge, a cherry-pick, or a revert, HEAD must equal the bound HEAD. For a sequence, HEAD can also be an ancestor of the bound HEAD on the same branch (`merge-base --is-ancestor`). Otherwise the outcome is `failed-with-effects` with `integration: { state: "refused", outputTail }`.
- Amended (2026-12-22, 017 T035 to T038): The `sync` result of `continue` and `skip` holds `stopCommits: { before, after, advanced? }` while a pick, a revert, or a rebase is still in progress. The IDs come from `CHERRY_PICK_HEAD`, `REVERT_HEAD`, or `REBASE_HEAD`, read before and after the step. `advanced: true` means that Git left the stopped step: the IDs differ, or the todo file changed. So a second todo line of the same commit gives equal IDs with `advanced`. Without it, Git stays at the same step. Null means that Git names no commit, as at a `break` stop.
- Amended (2026-12-22, 017 T035 to T038): The `sync` result of an `abort` that did not succeed holds `abortEnd` when `integration` is `stopped` or `refused`. `head-moved`: HEAD moved outside Arbareto, so Git kept it. `operation-left`: the operation is still in progress. `no-operation-left`: Git exited nonzero and no operation is in progress. An `unknown` state gives neither field.
- Amended (2026-12-22, 017 T035 to T038): An `abort` that ends in `stopped` carries `outputTail` in `integration`. A stop with 0 unmerged paths carries it too (FR-073).
- `abort` and `continue` accept `cherry-picking` with the sequencer marker. `reverting` with the marker keeps `sequence`. `sequencer-active` accepts only `abort` with `quit: true`. Every other action keeps `no-operation` (research.md Q-US6-1).

- Note 2026-12-11 (main session, T041): the `abort`, `continue`, and `skip` plans of `cherry-picking` with the `sequencer` marker carry `sequence: true`. The `readWorkspace` snapshot carries `sequence: true` for the same state. Other states carry no `sequence`.

## Δ5 Outcomes

- Porcelain flag mapping for `push-tag`: `*` pushed, `=` up-to-date, `!` refused. For `delete-remote-tag`: `-` deleted, `!` then the follow-up read. Other flags give `failed-with-effects` with the output tail.
- Fresh reads decide `delete-tag`, `delete-merged-branches`, `set-upstream`, `unset-upstream`, and `cherry-pick` (research R2, R4 to R6).

## Δ6 Limits and reasons

- Limits: `MERGED_BATCH_ROWS` 1,000; `PICK_COMMITS` 100.
- Progress (note 2026-12-11, main session, T029): phase `delete-merged-branches` carries only `branchIndex` and `branchCount` (plan.md D5 G34a). One event follows each branch whose steps all exit 0.
- `WORKBENCH_UNAVAILABLE` reasons: `merge-in-selection` (widened `cherry-pick`), `no-remote-branch` (spec FR-041), `no-upstream` (spec FR-043).
- `WORKBENCH_UNAVAILABLE` `already-on-branch` names the first commit that HEAD holds in the field `commit`. Only that reason has the field (research.md D-3).
- `WORKBENCH_UNAVAILABLE` `config-in-include` (004 reason) also refuses `set-upstream` and `unset-upstream`. It applies when a `branch.<name>.remote` or `branch.<name>.merge` key is outside the local file (research.md P7).
- `STALE_REVIEW` reason: `tag-changed` (`delete-tag`).
- `SYNC_UNAVAILABLE` reasons: `no-remote-choice` (the chosen remote is not in the `git remote` listing), `tag-fetch-refspec` (research.md G-1: a fetch refspec maps the remote tag to a local ref, spec FR-023).
- `PUSH_REJECTED` reasons: `remote-tag-differs`, `remote-tag-absent` (the follow-up read of Δ2).
- `MergedRow` reasons: `other-worktree`, `head-unresolved`, `config-in-include` (004 rules), `invalid-name` (the ref or its remote name is no valid UTF-8).
- `DeleteMergedBranchesRun.failed` reasons: `moved`, `step-failed`. A section step that fails after its ref delete lists the ref in `deleted` and in `failed`.

## Δ7 Contract gaps

- G1: the cause of a refused tag push is message text only. Arbareto states "refused" with the output tail.
- G2: the remaining commits of a sequence are in an undocumented file. Arbareto shows no count.
- G3: the kind of a sequence without `CHERRY_PICK_HEAD` is in an undocumented file. Arbareto keeps the `no-operation` refusal and offers `abort` with `quit: true`, which needs no kind. Amended (2026-12-22, 017 T035 to T038).
