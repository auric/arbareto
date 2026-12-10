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

Row: `{ ref, oid, upstream: ref | null, available: boolean, reason: "held-elsewhere" | null, checked: boolean, note: "default-branch" | null }`.

Run result: `{ deleted: ref[], failed: { ref, reason } | null, untouched: ref[] }`.

State: open → reviewed → running → done. Done is reached after the last row or the first failure.

## 4. Upstream binding (`set-upstream`, `unset-upstream`)

| Field | Type | Source |
|---|---|---|
| branch | `refs/heads/<name>` | payload |
| upstream | ref \| "" | `for-each-ref --format=%(upstream)` |
| rawRemote, rawMerge | string[] | `config --get-all -z` |
| choices | ref[] | remote-tracking refs that exactly one fetch refspec maps |
| chosen | ref \| null | payload (set only) |

A change of `upstream`, `rawRemote`, or `rawMerge` before the step gives `STALE_REVIEW`.

## 5. Pick set (widened `cherry-pick`)

| Field | Type | Rule |
|---|---|---|
| commits | ObjectId[] 1..`PICK_COMMITS` | oldest first, no duplicates |
| mainline | 1..64 \| null | only with one commit |
| recordOrigin | boolean | adds `-x` |
| oldHead | ObjectId | bound |

Refusals: `merge-in-selection`, `already-on-branch` (with the commit ID), `limit`, and the 010 refusals.

## 6. History selection (renderer only)

`{ selected: Set<ObjectId>, anchor: ObjectId | null, focus: ObjectId | null }`. Only commit rows can join. A plain click or a plain arrow key resets the set to one row. The set clears when the list reloads with a different ref set.

## 7. New reasons and limits

- Reasons: `merge-in-selection`, `tag-changed`, `remote-tag-differs`, `remote-tag-absent`, `no-remote-choice`.
- Limits: `MERGED_BATCH_ROWS` = 1,000, `PICK_COMMITS` = 100.
