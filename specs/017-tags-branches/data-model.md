# Data Model: Tags and Branch Commands

**Feature**: `specs/017-tags-branches` | **Date**: 2026-12-10

All object IDs are full IDs in the repository object format. All refs are full ref names that pass `isRefName`.

## 1. Tag target (review of `delete-tag`, `push-tag`, `delete-remote-tag`)

| Field | Type | Source |
|---|---|---|
| ref | `refs/tags/<name>` | payload |
| oid | ObjectId | `rev-parse --verify --quiet` |
| type | `tag` \| `commit` \| `tree` \| `blob` | `cat-file -t` |
| commit | ObjectId \| null | `rev-parse --verify --quiet <oid>^{commit}` |
| subject | string \| null | commit subject, plain text |
| onlyHere | integer ≥ 0 | `rev-list --count` (research R2) |
| onlyHereSubjects | string[] ≤ `SYNC_LEASE_COMMITS` | `rev-list` |

Bound facts: `ref`, `oid`, HEAD, operation state, trust listing. A different `oid` at run gives `STALE_REVIEW`.

## 2. Remote choice (`push-tag`, `delete-remote-tag`)

| Field | Type | Source |
|---|---|---|
| remotes | string[] | configured remotes |
| preselected | string \| null | research R8 |
| remote | string | payload |
| pushUrl | redacted string | `remote get-url --push`, exactly one |
| mirror | boolean | `remote.<name>.mirror` typed read |
| helper | boolean | 011 `urlHelper` rule |

Refusals: `several-push-urls`, `mirror`, `remote-helper`, `UNKNOWN_TARGET` (011).

## 3. Merged batch (`delete-merged-branches`)

| Field | Type | Source |
|---|---|---|
| target | ref | payload |
| targetOid | ObjectId | `rev-parse --verify --quiet` |
| rows | Row[] ≤ `MERGED_BATCH_ROWS` | `for-each-ref --merged=<targetOid> refs/heads/` |

Row: `{ ref, oid, available: boolean, reason, worktree: string | null, checked: boolean, defaultOf: remote | null }`. `available` is true exactly when `reason` is null.

Row reasons: `other-worktree` and `head-unresolved` (004 worktree check), `config-in-include` (an included file sets a `branch.<name>` key, 004 rule), `letter-case` (0.1.9, contract "Shared ref file"), and `invalid-name` (the ref or its remote name is no valid UTF-8). `defaultOf` names the remote whose `HEAD` names the upstream of the row.

Run result: `{ deleted: ref[], failed: { ref, reason: "moved" | "step-failed" } | null, untouched: ref[] }`. The fresh read gives the lists. A section step that fails after its ref delete puts the ref in `deleted` and in `failed` with `step-failed`.

State: open → reviewed → running → done. Done is reached after the last row or the first failure.

## 4. Upstream binding (`set-upstream`, `unset-upstream`)

| Field | Type | Source |
|---|---|---|
| branch | `refs/heads/<name>` | payload |
| upstream | ref \| "" | `for-each-ref --format=%(upstream)` |
| rawRemote, rawMerge | string[] | the trust listing (`config list --show-scope --show-origin -z`) |
| chosen | ref \| null | payload (set only) |

The plan shows `upstream`, the last `remote` and `merge` values, `remoteMissing` (`git remote` does not list `remote`), and `chosen`. The panel takes the remote-tracking refs from its ref listing.

A change of `upstream`, `rawRemote`, or `rawMerge` before the step gives `STALE_REVIEW`. A key of the two names outside the local file refuses both actions with `config-in-include` (research.md P7).

## 5. Pick set (widened `cherry-pick`)

| Field | Type | Rule |
|---|---|---|
| commits | ObjectId[] 1..`PICK_COMMITS` | oldest first, no duplicates; the schema admits `PICK_COMMITS` + 1, and the review refuses it with `limit` |
| mainline | 1..64 \| null | only with one commit |
| recordOrigin | boolean | adds `-x` |
| oldHead | ObjectId | bound |

Refusals: `merge-in-selection`, `already-on-branch` (with the commit ID in `commit`), `limit`, `UNTRACKED_IN_WAY`, `INVALID_REQUEST` for a commit after its descendant, and the 010 refusals.

Plan: `{ commits, parents, mainline, branch, ignoredReplaced?, laterUnchecked? }`. `parents` names the parents of a single commit. It is empty for two or more commits.

The plans of the conflict actions also hold `discards`, `ignoredReplaced`, `laterUnchecked`, and `quit`. Their results also hold `stopCommits` and `abortEnd` (contracts/operations.md Δ4, added 2026-12-22).

## 6. History selection (renderer only)

`{ selected: Set<ObjectId>, anchor: ObjectId | null, focus: ObjectId | null }`. Only commit rows can join. A plain click or a plain arrow key resets the set to one row. The set clears when the list reloads with a different ref set.

## 7. New reasons and limits

- Reasons: see contracts/operations.md Δ6.
- Limits: `MERGED_BATCH_ROWS` = 1,000, `PICK_COMMITS` = 100.
