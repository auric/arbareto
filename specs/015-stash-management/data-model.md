# Data Model: Stash Management

**Feature**: `specs/015-stash-management` | **Plan**: [plan.md](plan.md) | **Contract**: [contracts/operations.md](contracts/operations.md)

Nothing is stored. Git holds every stash fact. The service keeps the last served list and three view IDs per workspace in memory. The renderer keeps panel and selection state. All names are drafts until WP1 writes the zod schemas.

## 1. Stash entry (`StashEntry`, result of `readStashes`)

| Field | Type | Source and rule |
|---|---|---|
| `oid` | ObjectId | `%H` of the reflog record. Matches the repository object format. |
| `position` | integer >= 0 | From `%gD` = `refs/stash@{<n>}`, decimal, no leading zero. Never the record ordinal (plan D3, R2). |
| `selector` | string | `%gd` as Git prints it (`stash@{n}`, also with a branch or tag named `stash`; R6). Display text only. |
| `message` | string | `%gs` as strict UTF-8, else the 002 replacement form. |
| `invalidUtf8` | boolean | True when `%gs`, `%gd`, `%an`, or `%ae` was not valid UTF-8. |
| `time` | integer | `%ct` (seconds). The stash time (spec Assumptions). |
| `parents` | ObjectId[] | `%P`, read with `--no-replace-objects` (R8). 2 or more: stash-like. Parent 3 holds the untracked files. Fewer than 2: not stash-like; Git refuses apply and drop for it (R7). Every action but Copy commit ID refuses (U-7 (a)). |
| `author` | {name, email} | `%an`, `%ae`, same text rule. |

Validation: 8 NUL-separated fields per record. Any other count, a bad OID, a bad time, or a bad `%gD` gives `MALFORMED_GIT_OUTPUT`.

## 2. Stash list (`readStashes` result)

| Field | Type | Rule |
|---|---|---|
| `entries` | StashEntry[] | In reflog order, newest first. At most `REFLOG_SCAN_ENTRIES` (10,000). |
| `complete` | boolean | False when record 10,001 exists. |
| `views` | {working, staged, untracked} | Three UUIDs per workspace registration. They name the stash listings of `readCommitChanges` (§4). |

An absent `refs/stash` gives `{entries: [], complete: true}` with no reflog read.

Uniqueness: an OID can show more than once (`stash store` twice). Actions require exactly one match (`stash-duplicate`).

## 3. Entry parts

| Part | Commit | Parents given to `readCommitChanges` | View |
|---|---|---|---|
| Working-file changes | W (the entry) | [H] (parent 1) | `working` |
| Staged changes | I (parent 2) | [H] | `staged` |
| Untracked files | U (parent 3), optional | [] (empty tree) | `untracked` |

Any other view and OID pair gives `UNKNOWN_TARGET`. An OID not in the last served list gives `UNKNOWN_TARGET`.

## 4. Service state (memory only)

- Last served list per repository. Replaced by each `readStashes` result. Released with the workspace (pattern `commit-changes.ts:579`).
- Three view UUIDs per workspace. Each view keeps its own retained listing in `commit-changes.ts` (`byView`, `:348-356`).
- A 012 History action with a stash listing `changesId` refuses with `UNKNOWN_TARGET` (plan O-7).

## 5. Review payloads (renderer to service)

| Action | Fields | Rules |
|---|---|---|
| `stash-push` | `message`: MergeMessage or null; `includeUntracked`, `keepIndex`, `staged`: boolean | `staged` needs `includeUntracked` and `keepIndex` false (FR-012). Blank message gives null. |
| `stash-apply` | `stash`: ObjectId; `restoreIndex`: boolean | `restoreIndex` default true in the UI (FR-015). |
| `stash-pop` | `stash`: ObjectId; `restoreIndex`: boolean | as Apply. |
| `stash-drop` | `stash`: ObjectId | |
| `stash-branch` | `stash`: ObjectId; `name`: BranchName | 004 name rules (FR-023). |

The renderer never sends a position, a parent, or a path.

## 6. Review bounds and plans (service)

| Action | Bound (checked again at the run) | Plan (shown in the confirmation) |
|---|---|---|
| `stash-push` | {stash: `refs/stash` value P, digest of the status bytes} | {changes, untracked, submodules, ignoredReplaced, options} |
| `stash-apply`, `stash-pop` | {oid, restoreIndex, digest} | {position, message, parts, localChanges} |
| `stash-drop` | {oid} | {position, selector, message} |
| `stash-branch` | {oid, name, digest} | {position, message, parts, start H} |

A position is never part of a bound (plan D2). The run reads the list again before a removal (plan D8).

Plan field types (contract gap 2 of T023; task T075 writes the schemas). Each plan is a strict object, as every review plan of `envelope.ts` is. Pop uses the Apply plan form. `Count` is `operations.ts:135`. "Open" names a plan.md open item; T075 waits for its answer.

| Plan | Field | Type | Source |
|---|---|---|---|
| `stash-push` | `changes` | Count | Plan D4 step 4 (scope count). Open O-11: with Include untracked files, does it count `?` records? |
| | `untracked` | Count | Plan D4 step 2. Open O-12: without Include untracked files, the status read uses `--untracked-files=no` and gives no count. |
| | `submodules` | Count | Plan D4 step 2 (records whose sub field starts with `S`), D11 note. |
| | `ignoredReplaced` | Count | Plan D4 step 6. Pattern: 010 `ResetPlan.ignoredReplaced` (`envelope.ts`, 010 research R2 P4c). |
| | `options` | {includeUntracked, keepIndex, staged: boolean} | §5 payload, with the same refine: `staged` needs `includeUntracked` and `keepIndex` false (FR-012). |
| `stash-apply`, `stash-pop` | `position` | Count | `StashEntry.position` (§1). |
| | `message` | string | `StashEntry.message` (§1). |
| | `parts` | open | Open O-13: plan D6 step 2 names the parts but gives no shape. |
| | `localChanges` | open | Open O-14: boolean or Count; tracked changes only, or untracked files too. Only the popover information line reads it (plan D6 step 6). |
| `stash-drop` | `position` | Count | `StashEntry.position` (§1). |
| | `selector` | string, at least 1 character | `StashEntry.selector` (§1). |
| | `message` | string | `StashEntry.message` (§1). |
| `stash-branch` | `position` | Count | `StashEntry.position` (§1). |
| | `message` | string | `StashEntry.message` (§1). |
| | `parts` | open | As Apply (O-13). |
| | `start` | ObjectId | Parent 1, H (plan D7). Pattern: 004 `CreateBranchPlan.start`. |

No plan holds a path list. The bounds stay in the service and are not part of the contract.

## 7. Refusal reasons

| Code | Reason | When |
|---|---|---|
| `WORKBENCH_UNAVAILABLE` | `unborn` | HEAD has no commit (push). |
| | `nothing-to-stash` | Scope count is 0 (plan D4 step 4). |
| | `nothing-staged` | Staged only with 0 staged non-submodule records. |
| | `message-size` | The step exceeds `WINDOWS_COMMAND_LINE_UNITS`. |
| | `not-stash-like` | Fewer than 2 parents (Apply, Pop, Create branch, and Drop; U-7 option (a), 2026-12-04). |
| | `stash-duplicate` | The OID shows more than once. |
| | `local-changes` | Create branch with tracked changes (U-5, 2026-12-04). Apply and Pop do not use it (U-1, FR-036). |
| | `limit` | OID absent from an incomplete list; parent-3 listing or the missing-object read over its bound. |
| | `path` | A parent-3 path that the channel cannot carry. |
| | `invalid-name`, `reserved-name`, `name-exists` | Create branch name (004 rules). |
| `CONFLICTED` | | Unmerged index entries (FR-035, push too). |
| `UNTRACKED_IN_WAY` | | Push in-the-way check (FR-013), with an untracked nested repository refused for every option (R4b); parent-3 restore check (FR-014); Create branch checkout check. First 100 paths. |
| `UNKNOWN_TARGET` | `absent` | Reviewed OID not in the list. |
| | `missing-object` | Missing object, also a missing blob of parent 3 (FR-032, R3). New reason (O-10 option A, 2026-12-04). |
| `STALE_REVIEW` | `stash-changed` | A bound fact changed between review and run. |
| `OPERATION_IN_PROGRESS` | | An operation marker exists (plan D2). |

## 8. Run results

| Action | Result |
|---|---|
| `stash-push` | {created: oid or null, workingUnchanged, remaining: {tracked, untracked, submodules}} |
| `stash-apply`, `stash-pop` | {stash: {oid, state}, changed: {count, paths}, conflicted: {count, paths}, retryWithoutIndex} |
| `stash-drop` | {removed: {oid, command}[], reviewedRemoved} |
| `stash-branch` | {head, refs, stash: {oid, state}, changed, conflicted} |

`paths` holds the first 100 paths as display text. `state` takes a `STASH_STATES` value (`envelope.ts:2068`): `dropped` or `kept-<reason>` from `STASH_KEPT_REASONS` (`errors.ts:205`: `conflicts`, `failed-apply`, `failed-checkout`, `not-found`, `stash-changed`). Apply keeps the entry by design, so WP1 adds the state `kept` for Apply. A failed removal adds a remedy `git stash store <oid>` per removed OID (null for WSL).

Removal remedy field (contract gap 2 of T023; task T075): each item of `removed` is {oid: ObjectId, command: string or null}. `command` is the `r.remedy` result for `git stash store <oid>` (`workbench-review.ts:97`, `:302`); it is null for a WSL Git. The intended Drop shows the same command (plan "Texts", Drop remedy). The existing remedy forms `SyncRemedy` and `ViewRemedy` (`envelope.ts`) also carry `command: string or null` (`SyncRemedy`, `ViewRemedy`). The renderer holds the lead and limit texts, so the item has no `text`. The committed schema has `removed: ObjectId[]`; T075 changes it and the T022 vectors. Open O-15: the Pop and Create branch results have no `removed` list, so they cannot carry this remedy (plan D8 step 4).

## 9. Outcome classes (fresh reads only)

| Action | Intended | No effects | Failed with effects | Differing effects |
|---|---|---|---|---|
| Push | exit 0 and a new entry | no new entry ("Nothing to stash") | exit not 0 and a new entry | `refs/stash` changed by another writer |
| Apply | exit 0, no unmerged entry | exit not 0, digest and index unchanged | exit not 0 with a change | |
| Pop | Apply intended plus removal = [oid] | as Apply | as Apply, or removal differs | list changed before the drop: `kept-stash-changed` |
| Drop | removal = [oid], rest in order | list changed before the step | removal differs | |
| Create branch | switch, apply, and removal as expected | as Apply | any step failed after the switch | |

## 10. View state (renderer, not stored)

- Stashes group: the last list, the focused row, the selected entry, the heading state (collapsed or open).
- Stash panel: message text and three check boxes, all cleared on each open (FR-011). The staged check box clears and disables the two others.
- Apply and Pop popover: "Restore staged changes", checked on each open.
- Details: three `createInspection` instances, one per stash view.

## 11. State transitions of an entry

```text
listed --Apply--> listed (kept)
listed --Pop: apply ok, no unmerged, removal ok--> removed (dropped)
listed --Pop: conflicts--> listed (kept-conflicts)
listed --Pop: apply failed--> listed (kept-failed-apply)
listed --Pop: list changed before drop--> listed or gone (kept-stash-changed)
listed --Drop: removal ok--> removed
listed --Create branch: switch, apply, removal ok--> removed (dropped)
removed --git stash store <oid> (outside the app)--> listed, until Git prunes the objects
```
