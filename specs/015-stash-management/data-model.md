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
| `parents` | ObjectId[] | `%P`, read with `--no-replace-objects` (R8). 2 or more: stash-like. Parent 3 holds the untracked files. Fewer than 2: not stash-like; Git refuses apply and drop for it (R7). Every action but Copy commit ID refuses (U-7 (a)). Such an entry has no part (§3). |
| `author` | {name, email} | `%an`, `%ae`, same text rule. |

Validation: 8 NUL-separated fields per record. Any other count, a bad OID, a bad time, or a bad `%gD` gives `MALFORMED_GIT_OUTPUT`.

Parent bound (known limit, main-session decision 2026-12-04): the contract caps `parents` at `HISTORY_PARENTS_PER_COMMIT` (64, `limits.ts:32`). The parser keeps all parents (T031). An entry with more than 64 parents makes the whole read refuse with `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT`. The 002 history read uses the same code and reason (`history-topology.ts:18`, `:217`; `history-parser.ts:135`). The Stashes group then shows no list. Task T032 maps it, and T028 tests it.

## 2. Stash list (`readStashes` result)

| Field | Type | Rule |
|---|---|---|
| `entries` | StashEntry[] | In reflog order, newest first. At most `REFLOG_SCAN_ENTRIES` (10,000). |
| `complete` | boolean | False when record 10,001 exists. |
| `views` | {working, staged, untracked} | Three UUIDs per workspace registration. They name the stash listings of `readCommitChanges` (§4). |

An absent `refs/stash` gives `{entries: [], complete: true}`. The ref check and the reflog read start together. The service discards only the exit code and the output of the reflog read. A Cancel, a deadline, a runner refusal, or the diagnostic bound of either read still ends the read.

Byte bound (known limit, main-session decision 2026-12-05): the `log -g` output and the encoded result each hold at most `STASH_LISTING_BYTES` (8 MiB, `HISTORY_PAGE_BYTES`). Above either bound, the read refuses with `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES` and gives no list. Git bounds no `%gs`, `%an`, or `%ae`. `complete` stays a fact of the entry count only. The Stashes group then shows no list (plan D3).

Limit result: `{reason}` with the response code `OUTPUT_LIMIT`. The reason is `HISTORY_PARENTS_PER_COMMIT` (§1 parent bound), `STASH_LISTING_BYTES` (§2 byte bound), or `UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION` (the diagnostic bound of each Git step). Pattern: `WorktreeListLimited` (`envelope.ts:2086`). The committed `ReadStashesResult` holds this variant as `StashListLimited` (tasks T075, T076, T079, and T080).

Uniqueness: an OID can show more than once. `stash store` writes a reflog record only when it changes the `refs/stash` value. So `stash store` W while W is `stash@{0}` writes no record (probe, Git 2.56.0.windows.2, T032; source read: Git v2.56.0 `builtin/stash.c:1142-1143`, `refs/files-backend.c:2857-2865` and `:3355-3356`). A duplicate comes from `stash store` W after another entry, or from two W records in the reflog file. Actions require exactly one match (`stash-duplicate`).

## 3. Entry parts

| Part | Commit | Parents given to `readCommitChanges` | View |
|---|---|---|---|
| Working-file changes | W (the entry) | [H] (parent 1) | `working` |
| Staged changes | I (parent 2) | [H] | `staged` |
| Untracked files | U (parent 3), optional | [] (empty tree) | `untracked` |

Only a stash-like entry (§1) has parts. The `staged` view needs exactly one parent 1 among the served entries that hold its OID as parent 2. Git makes I with parent H (plan "Invariants"), so only crafted entries can differ. The `untracked` view takes no parent 1, so one served stash-like entry with its OID as parent 3 is enough. Any other view and OID pair gives `UNKNOWN_TARGET`. An OID not in the last served list gives `UNKNOWN_TARGET`.

The stash views read with the global option `--no-replace-objects`, as `readStashes` and the steps do. This covers `readCommitFile` and Blame of a stash listing (plan O-8).

## 4. Service state (memory only)

- Last served list per repository. Only a `succeeded` `readStashes` result replaces it, also the empty list of an absent `refs/stash`. A failed, limited, canceled, or deadline read keeps it. Released with the workspace (pattern `commit-changes.ts:579`).
- Three view UUIDs per workspace. Each view keeps its own retained listing in `commit-changes.ts` (`byView`, `:348-356`). A retained listing stays readable by its `changesId` after its entry leaves the list, until the next `readCommitChanges` of that view.
- A 012 History action with a stash listing `changesId` refuses with `UNKNOWN_TARGET` (plan O-7).

## 5. Review payloads (renderer to service)

| Action | Fields | Rules |
|---|---|---|
| `stash-push` | `message`: MergeMessage or null; `includeUntracked`, `keepIndex`, `staged`: boolean | `staged` needs `includeUntracked` and `keepIndex` false (FR-012). Blank message gives null. |
| `stash-apply` | `stash`: ObjectId; `restoreIndex`: boolean | `restoreIndex` default true in the UI (FR-015). |
| `stash-pop` | `stash`: ObjectId; `restoreIndex`: boolean | as Apply. |
| `stash-drop` | `stash`: ObjectId | |
| `stash-branch` | `stash`: ObjectId; `name`: BranchName or null | 004 name rules (FR-023). Null (0.1.8, T110): the open review of the Create branch popover checks no name. |

The renderer never sends a position, a parent, or a path.

Run input (0.1.8, T110, user decision 2026-12-11). The `runWorkbench` payload can carry one field beside the token (contract Δ3 `runWorkbench` "Run input"):

| Token action | Field | Rules |
|---|---|---|
| `stash-push` | `message`: MergeMessage or null | Replaces the reviewed `message`. Null means no message. |
| `stash-branch` | `name`: BranchName | Replaces the reviewed `name`. Required when the reviewed `name` is null. |
| any other | none | A field gives `INVALID_REQUEST`. |

The service never stores the carried field with the token. Step 2 observes the reviewed payload with the carried field in its place.

## 6. Review bounds and plans (service)

| Action | Bound (checked again at the run) | Plan (shown in the confirmation) |
|---|---|---|
| `stash-push` | {stash: `refs/stash` value P, digest of the status bytes, ignoredReplaced} | {submodules, ignoredReplaced} |
| `stash-apply`, `stash-pop` | {oid, restoreIndex, digest, ignoredReplaced} | {selector, message, localChanges, ignoredReplaced?, laterUnchecked?} |
| `stash-drop` | {oid} | {selector, message} |
| `stash-branch` | {oid, start, digest, ignoredReplaced} | {selector, message, start, ignoredReplaced?, laterUnchecked?} |

A position is never part of a bound or a plan (plan D2). The run reads the list again before a removal (plan D8).

0.1.8 (T110): the `stash-branch` bound holds no `name`. The name check runs again at the run on the run payload, and the run takes the name from the run payload. So a nameless review and a run with a carried name compare equal bounds. No bound holds the push message; the reviewed payload binds the three push options.

A plan holds only the facts that a step or an approved text reads (plan "Texts"). The run compares the bound, not the plan (`workbench-review.ts:294`). So `submodules` and `localChanges` come from the bytes of the bound digest. The status digest does not cover ignored files, so the push bound holds `ignoredReplaced` itself (O-16). `start` comes from the reviewed commit. `selector` and `message` come from the fresh list of the review. A concurrent push can change them and does not stale the review (plan D2).

Plan field types (tasks T075 and T076). Each plan is a strict object, as every review plan of `envelope.ts` is. Pop uses the Apply plan form. `Count` is `operations.ts:135`.

| Plan | Field | Type | Source |
|---|---|---|---|
| `stash-push` | `submodules` | boolean | Plan D4 step 4: true when the status read holds a submodule record, an out-of-scope record with `<mW>` `160000`. Only the panel note reads it (plan D11). Pattern: `WorktreeRemovePlan.submodules`. |
| | `ignoredReplaced` | Count | Plan D4 step 6, the `ignored` value of `inTheWayCheck` with `countFolders` true, as 010 does (`commit-actions.ts:85`). It is 0 with Stash staged changes only (plan O-21). Only the panel note reads it (plan "Texts", item 19). Pattern: 010 `ResetPlan.ignoredReplaced`. |
| `stash-apply`, `stash-pop` | `selector` | string, at least 1 character | `StashEntry.selector` (§1) of the plan D6 step 1 read. The title, the entry line, and the outcome texts read it. |
| | `message` | string | `StashEntry.message` (§1). The entry line reads it. |
| | `localChanges` | boolean | Plan D6 step 7 status bytes: true when a record is not a `?` record (`parseWorktreeStatus`, `tracked` above 0). Plan D7 reads the same records for `local-changes`. Only the popover information line reads it (plan D6 step 6). |
| | `ignoredReplaced` | Count above 0, optional | Plan D6 step 9: the ignored files that Git replaces with files of the entry. Absent: none. The bound always holds the number and a digest of the paths, so another file gives `STALE_REVIEW`. The same holds for `stash-push` and `stash-branch`. |
| | `laterUnchecked` | `true`, optional | Plan D6 step 9: Git can replace files that the count does not hold. Absent: the check is complete. The popover shows the 017 G60 sentence. |
| `stash-drop` | `selector` | string, at least 1 character | `StashEntry.selector` (§1). |
| | `message` | string | `StashEntry.message` (§1). |
| `stash-branch` | `selector` | string, at least 1 character | As Apply. |
| | `message` | string | As Apply. |
| | `start` | ObjectId | Parent 1, H (plan D7). The information line and the outcome read it. Pattern: 004 `CreateBranchPlan.start`. |
| | `ignoredReplaced` | Count above 0, optional | As Apply. The candidates also hold the paths of the checkout. |
| | `laterUnchecked` | `true`, optional | Plan D6 step 9: Git can replace files that the count does not hold. Absent: the check is complete. The popover shows the 017 G60 sentence. |

The `nothing-to-stash` refusal carries the push plan, as the `worktree-remove` refusal carries its plan (`envelope.ts:1915-1916`; O-20). So the panel note of FR-037 shows for a gitlink-only tree. In that plan `ignoredReplaced` is 0: Git stops before its reset when it finds no change to save (`builtin/stash.c` `do_push_stash`, source read; task T040 tests it).

No plan holds a position, a part list, a change count, the push options, or a path list. The bounds stay in the service and are not part of the contract.

## 7. Refusal reasons

| Code | Reason | When |
|---|---|---|
| `WORKBENCH_UNAVAILABLE` | `unborn` | HEAD has no commit (push). |
| | `nothing-to-stash` | Scope count is 0 (plan D4 step 4). The refusal carries the push plan (§6, O-20). |
| | `nothing-staged` | Staged only, with a scope count above 0 and no record whose X is not `.`. A staged gitlink counts (plan D4 step 4, research R4e P8). |
| | `index-flag` | Without Staged only: an assume-unchanged file has an edit. `reset --hard` of Git's push overwrites it, and the entry does not hold it. `files` and `more` name the files (0.1.9). |
| | `message-size` | The step exceeds `WINDOWS_COMMAND_LINE_UNITS`. Also at the run, for a carried message (0.1.8). |
| | `not-stash-like` | Fewer than 2 parents (Apply, Pop, Create branch, and Drop; U-7 option (a), 2026-12-04). |
| | `stash-duplicate` | The OID shows more than once. |
| | `local-changes` | Create branch with tracked changes (U-5, 2026-12-04). Apply and Pop do not use it (U-1, FR-036). |
| | `staged-changes` | Apply and Pop with `restoreIndex` true: a staged change, an I tree other than the H tree, and an index tree other than the I tree (plan D6 step 8, FR-015, 2026-12-08). |
| | `dirty-tree` | Apply and Pop: a staged change, when one side renamed a folder and the other side added a file in it (plan D6 step 9, FR-038, 2026-12-22). |
| | `limit` | OID absent from an incomplete list (`complete` false, record 10,001 exists). Known limit: a copy of the same OID beyond the newest `REFLOG_SCAN_ENTRIES` entries is not detected (plan D6 step 1). A plan D6 step 3 listing (L1 to L5), the missing-object walk, the blob-check `cat-file` answers, or the step 5 `ls-files -v` read over its bound. |
| | `path` | A parent-3 path that the channel cannot carry. |
| | `invalid-name`, `reserved-name`, `name-exists` | Create branch name (004 rules). Also at the run, for a carried name (0.1.8). |
| `CONFLICTED` | | Unmerged index entries (FR-035, push too). |
| `UNTRACKED_IN_WAY` | | Push in-the-way check (FR-013), with an untracked nested repository refused for every option (R4b); parent-3 restore check after the tracked step (FR-014, plan D6 step 5); Create branch checkout check. First 100 paths. |
| `UNKNOWN_TARGET` | `absent` | Reviewed OID not in the list. |
| | `missing-object` | Missing object, also a missing blob of parent 3, and a missing blob that the stash base reaches and Git reads (FR-032, R3, R18). New reason (O-10 option A, 2026-12-04). |
| `STALE_REVIEW` | `stash-changed` | A bound fact, HEAD, or the operation state changed between review and run. |
| `OPERATION_IN_PROGRESS` | | An operation marker exists (plan D2). |
| `LOCKED` | | `refs/stash.lock` exists, at each stash review and run start (task T091). The result holds the `--git-path` path and the 001 lock remedy. A stale lock blocks every stash write of Git. |
| `OUTPUT_LIMIT` | `STASH_LISTING_BYTES` | The list read or its result is above the bound (plan D3). The review or the run fails with no partial list (FR-040 known limit). It does not map to `WORKBENCH_UNAVAILABLE` `limit`. The review response carries no reason: `ReviewWorkbenchResult` has no form for a `limits.ts` name, as for `reviewSync` (001 contract §9 names the reason for a `limited` read and for a mutation only). |

Run input refusals (0.1.8, T110). With a carried field, the run gives `WORKBENCH_UNAVAILABLE` with the result `WorkbenchInputRefused`: `{reason: "message-size" | "invalid-name" | "reserved-name" | "name-exists", ref?: FullRef}`. `ref` comes only with `name-exists`. The state is `failed`, no step starts, and the token stays unused. Every other run refusal keeps the rule of plan D2.

## 8. Run results

| Action | Result |
|---|---|
| `stash-push` | {created: oid or null, selector: `%gd` or null, workingUnchanged, remaining: {submodules}} (`selector` from 0.1.8, user decision 2026-12-11: the `%gd` of the `stashOf` reflog record of the new entry; null when `created` is null or another writer changed `refs/stash`) |
| `stash-apply` | {stash: {oid, state}, changed: {count, paths}, conflicted: {count, paths}, retryWithoutIndex} |
| `stash-pop` | {stash: {oid, state}, changed, conflicted, retryWithoutIndex, removed, locks?} |
| `stash-drop` | {removed, reviewedRemoved, locks?} |
| `stash-branch` | {head, refs, stash: {oid, state}, changed, conflicted, removed, locks?} |

`paths` holds the first 100 paths as display text. `state` takes a `STASH_STATES` value (`envelope.ts:2068`): `dropped` or `kept-<reason>` from `STASH_KEPT_REASONS` (`errors.ts:205`: `conflicts`, `failed-apply`, `failed-checkout`, `not-found`, `stash-changed`). Apply keeps the entry by design, so WP1 adds the state `kept` for Apply. `removed` holds only the entries that the after list proves gone (plan D8 step 3). With a complete after list, it is the multiset difference of the step-1 list minus the after list, in step-1 order. An incomplete after list proves fewer entries gone (plan D8 step 3, T086). It is empty when no removal step ran. It is also empty after the position-0 race of plan D8 (O-28). The reads then show every step-1 entry. It holds at most `REFLOG_SCAN_ENTRIES` items. Drop, Pop, and Create branch use the same form, because each runs the D8 removal (FR-020). For Pop and Create branch, `stash.state` is `dropped` exactly when `removed` holds `stash.oid`.

`remaining` keeps only the fact that a text reads: the FR-037 outcome note reads `submodules`, the submodule record count of the fresh status read (plan D4 step 4, O-19).

Removal remedy item (tasks T075 and T076): each item of `removed` is {oid: ObjectId, command: string or null}. `command` is the `r.remedy` result for `git stash store <oid>` (`workbench-review.ts:97`, `:302`). The remedy forms `SyncRemedy` and `ViewRemedy` (`envelope.ts`) also carry `command: string or null`. The renderer holds the lead and limit texts, so the item has no `text`. The committed schema `StashRemoved` holds these items on Drop, Pop, and Create branch (tasks T075 and T076). The command form follows the 004 switch stash remedy (O-17). The template is `& {git} --no-lazy-fetch -C {root} stash store {oid}`, as `switch.ts:386` builds `stash apply {oid}`. For a Windows Git, `buildRemedyCommand` quotes each value in single quotes (`remedy-command.ts:41-55`): `& '<Git path>' --no-lazy-fetch -C '<worktree root>' stash store '<oid>'`. For a WSL Git or with no selected Git, `command` is null (`workbench-review.ts:302-305`). It is also null when the quoting refuses a value (`remedy-command.ts:66`). With a null command, 004 shows its remedy text and no command (`BranchActions.tsx:612-617`). The 015 item has no text. With a null command, the renderer shows the plan "Texts" item 22 line and the limit text, and no command. A `ref-kept` item shows the plan "Texts" D1 line instead; a `ref-kept-listed` item shows no line (task T091). The status bar keeps its coded line only when that item is the reviewed entry.

Ref-kept item (task T091). A Cancel can kill the drop after Git empties the reflog and before Git deletes `refs/stash` (Git 2.55 and 2.56 probes, 2026-12-06). `refs/stash` then still holds the removed commit ID. `git stash store` of the current value writes no record, because the ref does not change. So after a killed drop step, the service reads `refs/stash` (`stashValue`) when `removed` is not empty. After a drop step that exits, the service takes `refs/stash` from the `observe` refs listing (task T092). An item whose `oid` equals that value carries `state`:

- `ref-kept`: the after list is complete and empty. `command` is the template `& {git} --no-lazy-fetch -C {root} update-ref -d refs/stash {oid}; & {git} --no-lazy-fetch -C {root} stash store -m {subject} {oid}`. `{subject}` is the step-1 `%gs` of the entry. The delete passes the old value. The list then equals the step-1 list (probe 2026-12-06, Git 2.56.0.windows.2).
- `ref-kept-listed`: the list holds other entries. The delete would also remove their records, so `command` is null. An exit 0 drop gives this state when another writer left a duplicate entry at the `refs/stash` value.

`command` is also null for a WSL Git, for an entry with `invalidUtf8`, and when the quoting refuses a value. Other items have no `state`. The rule holds for the files ref backend; reftable is unverified (plan.md D12).

`locks` (Drop, Pop, and Create branch; task T091): after a killed drop step, each of `refs/stash.lock`, `logs/refs/stash.lock`, and `packed-refs.lock` that exists. Each item is {path, remedy: {text}}: the `rev-parse --path-format=absolute --git-path` path and the 001 lock remedy (`LOCKED_REMEDY`). The field is absent when no lock exists.

## 9. Outcome classes (fresh reads only)

| Action | Intended | No effects | Failed with effects | Differing effects |
|---|---|---|---|---|
| Push | exit 0 and a new entry | no new entry ("Nothing to stash") | exit not 0 and a new entry | `refs/stash` changed by another writer |
| Apply | exit 0, no unmerged entry | exit not 0, digest and index unchanged; or a Cancel before the apply step. A Cancel at the step gives the state `kept-failed-apply`. A Cancel in a read before it gives no state (contract Δ8). | exit not 0 with a change | |
| Pop | Apply intended, then removal case (a) | as Apply | as Apply; or Apply intended, then removal case (b), (d), or (f) | Apply intended, then removal case (c) or (e) |
| Drop | removal = [oid], rest in order | list changed before the step | exit not 0 with a removal; or exit 0 and a removal other than [oid], also an empty one in the position-0 race; or a killed step that leaves `refs/stash.lock`, `logs/refs/stash.lock`, or `packed-refs.lock` and removes no entry (`locks`, §8). Stash drop takes no `index.lock`. `removed` lists the entries that left. `reviewedRemoved` says whether the reviewed entry left (plan D8 step 4, O-28). | |
| Create branch | switch and apply intended, HEAD on the new branch at H, then removal case (a) | the switch failed or did not start, and nothing changed | any step failed after the switch; or the apply is intended, then removal case (b), (d), or (f) | the apply is intended, then removal case (c) or (e) |

Drop, Pop, and Create branch end as unknown when the list bound hides the fate of the reviewed entry (case (g)).

A ref lock after a killed drop step makes Drop, Pop, and Create branch failed-with-effects, never canceled (task T091).

The `state` of a `removed` item (§8) never changes the class.

Removal cases after an intended apply (Pop and Create branch, plan D8):

- (a) The drop exits 0. `removed` is [oid], and the rest keeps its order. State `dropped`.
- (b) The drop exits 0. `removed` holds the oid, but another entry left too, or the order changed. State `dropped`.
- (c) The drop exits 0. `removed` holds other entries, but not the oid (position 1 or later). State `kept-stash-changed` (O-18, "Texts" item 20).
- (d) The drop exits 0. `removed` is empty, and the reviewed entry stays. The reads show every step-1 entry. The position-0 race gives this case (plan D8 known limit). State `kept-stash-changed` (O-28; main-session decision 2026-12-05).
- (e) The plan D8 step 1 list does not hold the oid exactly once, so no drop runs. State `kept-stash-changed`.
- (f) A Cancel before the drop, or a drop that exits non-zero. State `kept-not-found`, or `dropped` when `removed` holds the oid.
- (g) The after list is incomplete (more than 10,000 entries), and it does not prove a missing step-1 entry gone. The list does not hold the reviewed entry, or it shows a changed order. The list bound then hides the fate of the reviewed entry. The run ends as unknown with `OUTPUT_LIMIT` and names no `removed` and no state (plan D8 step 3, T086). Drop uses this case too.

## 10. View state (renderer, not stored)

- Stashes group: the last list, the focused row, the selected entry, the heading state (collapsed or open).
- Stash panel: message text and three check boxes, all cleared on each open (FR-011). The staged check box clears and disables the two others.
- Apply and Pop popover: "Restore staged changes", checked on each open.
- Details: three `createInspection` instances, one per stash view.

## 11. State transitions of an entry

```text
listed --Apply--> listed (kept)
listed --Apply: conflicts--> listed (kept-conflicts)
listed --Pop: apply ok, no unmerged, removal ok--> removed (dropped)
listed --Pop: conflicts--> listed (kept-conflicts)
listed --Apply or Pop: apply failed, or Cancel before the apply step--> listed (kept-failed-apply)
listed --Pop: list changed before the drop, or the drop removed another entry--> listed (kept-stash-changed)
listed --Pop: Cancel before the drop, or a drop that did not finish--> listed (kept-not-found)
listed --Drop: removal ok--> removed
listed --Create branch: switch, apply, removal ok--> removed (dropped)
listed --Create branch: switch failed, or Cancel before the switch--> listed (kept-failed-checkout)
listed --Create branch: apply failed, or Cancel between the switch and the apply--> listed (kept-failed-apply)
listed --Create branch: conflicts--> listed (kept-conflicts)
listed --Create branch: list changed before the drop, or the drop removed another entry--> listed (kept-stash-changed)
listed --Create branch: Cancel before the drop, or a drop that did not finish--> listed (kept-not-found)
removed --git stash store <oid> (outside the app)--> listed, until Git prunes the objects
removed (ref-kept) --git update-ref -d refs/stash <oid>, then git stash store -m <subject> <oid> (outside the app)--> listed, until Git prunes the objects
```
