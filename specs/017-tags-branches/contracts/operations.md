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

## Δ4 Conflict actions

- `skip` accepts `cherry-picking` with the sequencer marker. Step `[L, "cherry-pick", "--skip"]`. The plan names `skippedCommit` from `CHERRY_PICK_HEAD` (research.md D-4).
- `skip` and `abort` during `cherry-picking` bind the index fingerprint and the file facts of each path that `diff-files --name-only -z` lists. A change after the review gives `STALE_REVIEW` (research.md D-6).
- `abort` and `continue` accept `cherry-picking` with the sequencer marker. `reverting` with the marker keeps `sequence`. `sequencer-active` keeps `no-operation` (research.md Q-US6-1).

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
- G3: the kind of a sequence without `CHERRY_PICK_HEAD` is in an undocumented file. Arbareto keeps the `sequence` refusal.
