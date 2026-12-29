# Data Model: Bisect

**Feature**: `specs/024-bisect` | **Date**: 2026-12-10

## §1 Bisect fact (workspace read)

- Field `bisect` of the workspace result: `"none" | "active" | "unknown"` (spec FR-001, research R2).
- It is separate from `WorkspaceOperationState`. A merge stop and a bisect can exist together.
- Sources: OS stat of `BISECT_START` (size > 0) and `BISECT_LOG` (exists), at the Git-resolved paths of the current worktree. The same path read resolves `BISECT_NAMES`, `BISECT_TERMS`, `BISECT_FIRST_PARENT`, `BISECT_RESET_WHEN_FOUND`, and `BISECT_ANCESTORS_OK` for §2.

## §2 Bisect state (read `readBisect`)

With the fact `none`, the read gives the state `none` and reads no ref.

| Field | Type | Source |
|---|---|---|
| `reason` | only in state `unsupported`: `custom-terms`, `path-filter`, `first-parent`, `no-checkout`, `reset-when-found`, or `too-many-marks` (G5). A plain session has no `reason`. | research R4 |
| `bad` | object ID or null | `refs/bisect/bad` |
| `good` | object IDs, ascending | `refs/bisect/good-*` |
| `skip` | object IDs, ascending | `refs/bisect/skip-*` |
| `head` | object ID | the workspace read |
| `rangeCount` | integer or null | `rev-list --count`, only with `bad` and at least one good |
| `ancestorsOk` | boolean | `BISECT_ANCESTORS_OK` exists (research R3) |
| `mergeBase` | object ID or null | `merge-base --all`, only when `ancestorsOk` is false |
| `state` | see §3 | derived |
| `firstBad` | object ID or null | `bad`, only in state `result` |
| `subject` | text or null | `log -z --format=%H%x00%s --max-count=1 <firstBad>`, only in state `result` (decision 2026-12-11, plan.md D11) |
| `possible` | object IDs or null | the commits of the range R, only in state `only-skipped` |
| `headMarked` | boolean | `head` equals `bad`, a good, or a skip commit |

Bounds: the ref listing bounds of 001 (`REF_LISTING_RECORDS`, `REF_LISTING_BYTES`). A larger listing gives `OUTPUT_LIMIT`.

## §3 Derived state (plan.md D6)

Evaluated in this order. The first match wins (research R3, R4).

1. `none`: the fact is `none`, for example after Stop.
2. `unknown`: the fact is `unknown`, a read failed, or bisect refs exist without `BISECT_TERMS`.
3. `unsupported` `custom-terms`: `BISECT_TERMS` exists and its terms are not the default terms. This check comes before the ref names, because custom terms give other ref names.
4. `unknown`: with the default terms, a ref name under `refs/bisect/` is not one of the three forms.
5. `unsupported`: any other session shape of research R4.
6. `waiting-good`: `bad` set, no good. `waiting-bad`: good set, no `bad`. `waiting-both`: no marks.
7. `inconsistent`: `rangeCount` is 0, or `ancestorsOk` is false and `merge-base --all` prints `bad`.
8. `testing` with `mergeBase`: `ancestorsOk` is false. `mergeBase` is the first merge base that is neither good nor skipped, or null. Above the command-line bound, the state is `unsupported` `too-many-marks` (research G5).
9. `result`: `rangeCount` is 1.
10. `only-skipped`: every commit of R except `bad` has a skip ref.
11. `testing`: every other case. `headMarked` is true when `head` equals `bad`, a good, or a skip commit.

## §4 Workbench actions (review and run)

| Action | Payload | Git steps | Moves HEAD |
|---|---|---|---|
| `bisect-start` | `{ commit, mark: "bad" \| "good" }` | `bisect start`, then `bisect <mark> <commit>` | no (one mark only) |
| `bisect-mark` | `{ commit, mark: "bad" \| "good" \| "skip" }` | `bisect <mark> <commit>` | yes, when both marks exist |
| `bisect-next` | `{}` | `bisect next` | yes |
| `bisect-stop` | `{ stay: boolean, expect?: { head, bad } }` | `bisect reset`, or `bisect reset HEAD` with `stay` | only without `stay` |

Bound of each review (spec FR-004): HEAD, operation state, bisect fact, the sorted bisect refs, the tracked-change count, `unreachable`, and the trust listing.

`unreachable` (0.1.9): the plans of `bisect-mark`, `bisect-next`, and `bisect-stop` name the detached HEAD commit when no ref outside `refs/bisect/` holds it and Git can check out another commit. It is absent otherwise. `git bisect reset` deletes `refs/bisect/`. The app shows the 004 Switch text and asks before the run.

## §5 History labels

- Label kinds `bisect-bad`, `bisect-good`, `bisect-skip` join the 002 label kinds. A label adds no start point.
- View scope `bisect` joins `all` and `current`: start points `[bad]`, excluded points `good`. Dropped by user decision 2026-12-11: no scope `bisect` (spec FR-021).

## §6 Errors

- New code `UNSUPPORTED_BISECT` (category repositoryState). Reasons: the five shape reasons of §2, `inconsistent`, `unknown`, `range-unavailable`, `too-many-marks`. Dropped by user decision 2026-12-11: `range-unavailable` (spec FR-021).
- Decision 2026-12-11 (H3): no new error code. `UNSUPPORTED_BISECT` is removed, because no step refuses with it. Task T021 removes it next to the scope `bisect` removal. The reason list stays only on the `readBisect` state field `reason`: the six reasons of §2. Note (2026-12-11): the line above says "five shape reasons"; §2 lists six, with `too-many-marks`.
- New `STALE_REVIEW` reason `bisect-changed`.
- Review refusal reasons (Δ9 style): `already-marked`, `needs-both-marks`, `not-markable`, `not-testing`, `bisect-active`, `no-bisect`, `dirty-tree` (004), `unborn`.
