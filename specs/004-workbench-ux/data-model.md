# Data Model: Workbench UX

Each section names its source. Field names are contract names. "001 data-model §n" and "003 data-model §n" name the earlier models.

## 1. Branch entry (`readBranches` result)

- `ref`: the full reference name, `refs/heads/<name>` or `refs/remotes/<remote>/<name>`.
- `kind`: `local` or `remote`.
- `name`: the short name. Display text only; actions send `ref`.
- `oid`: the commit of the ref.
- `upstream`: the full upstream ref, or null. From `%(upstream)`.
- `tracking`: the 003 data-model §1 entry when three facts hold, else null (003 FR-021 pairing rule). Its `objectId` equals the `%(objectname)` ref value of this ref in this read. Its `upstream` equals this entry's `upstream`. Its `upstreamObjectId` equals the `%(objectname)` ref value of that upstream ref in this read, or both are null. The pairing compares the ref values, not the peeled `oid` (contract Δ3).
- `heldBy`: the worktree path whose record has `branch <ref>`, or null. A `headUnresolved` record (§8) names no branch, so null then does not prove that the branch is free. The worktree list shows HEAD unknown, and each held-branch mutation refuses with `head-unresolved`.
- `current`: true for the `*` record of `%(HEAD)`.
- `localName`: for a remote ref, the D3 refspec mapping result, or null when zero or several refspecs map it.
- Validation: the 003 `readTracking` record checks, plus the worktree record checks of §8.
- Order: local entries first, then remote entries, each by `ref` bytes (spec FR-008).

## 2. Workbench review (retained, one use)

- `workbenchToken`: a contract §2 identifier. Lifetime 60 s (001 `APPROVAL_LIFETIME_MS`).
- `action`: one of the contract Δ3 actions.
- `bound`: the values that `runWorkbench` re-reads. A difference gives `STALE_REVIEW`.
  - always: the HEAD target and OID, the operation markers, the trust state and class flag, the repository generation;
  - `switch`: the target ref and OID, the tracked status digest, `refs/stash`, the choice, and for Discard the in-the-way result;
  - `create-branch`, `rename-branch`: the name, the start OID, the absent target ref. Amended (2026-12-22): `create-branch` with `switchTo`, and `merge`, also bind the count and the digest of the ignored files in the way;
  - `delete-branch`: the ref and OID, the unmerged count, the worktree list digest, and whether the local file holds a `branch.<name>` key;
  - `merge`, `rebase`: the source ref and OID, the counts, the options, the message digest;
  - `choose-side`, `mergetool`: the path, its index stages with modes and OIDs, the working file identity and SHA-256, the operation state;
  - `ignore`: the target file state (`absent`, or size and SHA-256), the line;
  - `worktree-add`: the path facts, the branch or OID; for `track`, the remote ref, the new name, and the start commit of the remote ref;
  - `worktree-remove`: the worktree record, its status digest, the force flag, the branch delete facts, the object IDs that only facts of that worktree name, `ownCommits`, `operation`, `bisect`. The plan holds `ownCommits` (count), `operation` (the operation state), and `bisect` (`active` or `unknown`). Each is absent when it names nothing;
  - `worktree-prune`: the prunable records;
  - `config-save`: each changed key with its scope, earlier entries, and new value or unset.
- Amend review (contract Δ3 `reviewCommit` with `amend`): the 001 commit review token also binds the parents of the HEAD commit, `upstream` (`{name, present}` or null), and `rewritesUpstream`. The commit preflight reads them again. A different upstream name gives `STALE_REVIEW`, also when the new upstream holds HEAD (constitution I).
- Consumption: only after validation, as 003 data-model §2.
- In use: an accepted `runWorkbench` holds the token until it consumes the token or ends. Meanwhile a second `runWorkbench` with that token gets the contract §2 repeat answer with the first operation.

## 3. Switch plan and result

- Plan: `target` (`{local: ref}`, `{track: {ref, name}}`, or `{detach: oid}`), `trackedChanges` (count), `trackedDigest` (SHA-256 of the tracked status records, so other files with the same count differ), `unreachable` (the detached commit OID or null), `heldBy`, `choice`, `inTheWay` (up to 100 paths, with `more` count), `ignoredReplaced` (the count of ignored files that Git replaces; absent when 0), and `laterUnchecked` (`true` when Git can replace files that the count does not hold; else absent). The `create-branch` and `merge` plans hold the last two fields also.
  - Assume-unchanged files (0.1.9): `git status` hides their edits, and `git stash push` overwrites them without a stash. With another change to stash, `trackedChanges` of `discard` counts them. `stash` refuses with `index-flag`, `files`, and `more`.
- Result: the 001 outcome state plus:
  - `head`: the observed HEAD target and OID;
  - `stash`: `null`, or `{oid, state}` with `state` one of `dropped`, `kept-conflicts`, `kept-failed-apply`, `kept-failed-checkout`, `kept-not-found`, `kept-stash-changed`;
  - `kept-stash-changed`: the plan D3 stash protocol saw another observation, so no S exists; `oid` is the observed `refs/stash` value or null;
  - Cancel: S stays with the state of the first step that did not finish: `kept-failed-checkout`, `kept-failed-apply`, or `kept-not-found` for the drop;
  - `conflicted`: the unmerged count from the fresh index read;
  - `remedy`: for a kept stash, `& '<git>' --no-lazy-fetch -C '<worktree>' stash apply '<oid>'`, by the 001 §4 quoting rule.
- State transitions: `reviewed` → `stashing` → `checking-out` → `reapplying` → `dropping` → `reconciling` → terminal. Discard: `stashing` → `checking-out` → (`dropping` on success | `restoring` on refusal) → `reconciling`.

## 4. Branch delete check

- `ref`, `oid`, `onlyHere` (the unmerged count), `reflogKeeps` (true, false), `heldBy` (null, else the action is refused), `current` (false, else refused).
- Text rules: `onlyHere > 0` gives "<branch> has <n> commits that no other branch has. Deleting the branch loses them." `onlyHere = 0` gives "Deleting <branch> loses no commit." `reflogKeeps` gives the D4 reflog sentence.
- `reflogKeeps` is false when the tip is not in the first 10,000 HEAD reflog entries (`REFLOG_SCAN_ENTRIES`). False is the cautious direction: the confirmation then states that no reflog keeps the commit.
- A local `branch.<name>` key from an included file gives `WORKBENCH_UNAVAILABLE` reason `config-in-include` (plan D4).

## 5. Merge and rebase requests

- Merge: `source` (ref and OID), `result` (`merge` or `squash`), `noFastForward`, `noCommit`, `preview` (the `fmt-merge-msg` text, bound by digest), `message` (null for the preview, else the edited text, 1 to 8 KiB (`MERGE_MESSAGE_BYTES`, contract Δ5), so the `-m` item fits the 001 §6 command line, and otherwise the 001 commit message rule; a longer preview gives `message-size`; with `result: merge`, the argv sends the preview without its final LF or the edited text with `--no-log -m`; with `squash`, the argv sends no `-m`, because Git ignores it (research R21 F30)), `facts` (`ahead`, `behind`, `fastForward`, `mergeFf` with source).
- A longer edited `message` fails the request schema with `INVALID_REQUEST`, so only a longer preview gives `message-size`.
- Rebase: `onto` (ref and OID), `moved`, `rewritten`, `held`, `forceNote` (`{trackingRef}` or null), `movedBranches` (refs, when `rebase.updateRefs` is true: the current branch when `<oid>..HEAD` is not empty, and each branch of an `update-ref` line of Git's todo list without the branches that other worktrees check out (plan D6); the branches may move, because the list can name a branch that Git leaves (contract gap)), `autostash` (value plus `{scope, origin}` or `default`), `autosquash` (false at review; the user sets it).
- Squash: with `result: squash`, `noFastForward` and `noCommit` are false and `message` is null, else `INVALID_REQUEST`. Git refuses `--squash --no-ff`, a squash never commits, and Git ignores `-m` (plan D5, research R21 F30). The UI shows Don't commit as unavailable with "Squash never commits".
- Validation: `merge` refuses a detached HEAD, an unborn branch, the current branch as source, and an operation in progress (spec FR-028).
- Don't commit without No fast-forward, when a fast-forward is possible and the effective `merge.ff` is not false, gives `INVALID_REQUEST`, because the panel locks No fast-forward (plan D5). A missing source ref gives `UNKNOWN_TARGET`.
- Outcome: a stop with conflicts gives `failed-with-effects`. A rebase whose autostash Git cannot reapply exits 0 with unmerged entries and a new `refs/stash` entry, so it gives `completed-with-effects` and names that stash commit. A Cancel during the `pre-rebase` hook leaves the edits only in `rebase-merge/autostash`. `stash` then names that commit (0.1.9).

## 6. File selection and line selection

- File selection: `snapshotId`, `entryIds` (1 to 10,000, unique, all from one list of that snapshot), `direction` (`stage` or `unstage`), `kind` (`selected`, `folder`, `all-untracked`, `all-changes`, `all-staged`), and for `folder` the folder path bytes.
- Line selection: the 001 hunk approval key (`comparisonId`, `hunkId`, `direction`) plus `lines`: ascending unique ordinals of `+` or `-` lines in the body of that retained hunk, 1 to the hunk line count.
- Validation: an ordinal that names a context line, an incomplete-line marker, or a line outside the hunk gives `INVALID_REQUEST`. The renderer refuses a selection in two hunks with `several-hunks` and sends no request (contract Δ4). The refusals of plan D8 give `UNSUPPORTED_COMPARISON` with their reason.

## 7. Ignore line

- `target`: `gitignore` or `exclude`.
- `path`: the worktree-relative path bytes of the entry, and `folder` (true for an Untracked folder row).
- `line`: the escaped, anchored text without its LF.
- `prefixNewline`: true when the target does not end with LF.
- `expected`: `absent`, or `{size, sha256}`.

## 8. Worktree entry (`readWorktrees` result)

- `path`: the bytes of the `worktree` attribute.
- `head`: the OID, or null for `bare` and for `headUnresolved`.
- `branch`: the full ref, or null with `detached`, `bare`, or `headUnresolved` true.
- `bare`, `detached`: booleans.
- `headUnresolved`: true for a record that is not `bare` and has neither `branch` nor `detached`. Git prints this form when it cannot resolve the HEAD of the worktree, such as a ref path of 260 or more UTF-16 units without `core.longpaths` (worktree.c `add_head_info`). The `HEAD` line then holds the null object ID, and the service drops it. The record lines decide this state, never the zero value. An unborn branch prints the null object ID together with `branch`, so it is no unresolved record. Such a record can hold any branch, so a check of a branch in another worktree refuses with reason `head-unresolved` (contract Δ9). This covers Switch, Delete, Rename, Add worktree with an existing branch, Remove with Also delete the branch, and the moved-branch list of a rebase under `rebase.updateRefs`. Rename refuses because builtin/branch.c `replace_each_worktree_head_symref` skips a worktree without `head_ref`, so that HEAD would keep the old name.
- `locked`: null, or `{reason}` where `reason` is null or the untrusted text.
- `prunable`: null, or `{reason}` with untrusted text.
- `main`: true for the first record. `current`: true when the path identity equals the workspace worktree identity.
- Record checks: the first line starts with `worktree `; each other line is one of the attribute forms; `HEAD` holds an OID of the object format; at most one of `branch` and `detached`, and neither gives `headUnresolved`; the record ends with an empty line. A failed check gives `MALFORMED_GIT_OUTPUT`.
- Bound: 1,000 records (`WORKTREE_RECORDS`) and 4 MiB (`WORKTREE_LISTING_BYTES`).

## 9. Configuration value (`readGitSettings` result)

- `key`: the canonical key as Git prints it.
- `entries`: each `{scope, origin, value}` in listing order. `value` is null for a key without `=`.
- `scopes`: per scope (`system`, `global`, `local`, `worktree`, `command`) the entries of that scope.
- `effective`: the last entry, or null.
- `type`: `bool`, `enum` with the values of plan D11, or `text`.
- `readOnly`: for `local` and `global`, the contract Δ9 reason that makes the scope read-only, or null: `multi-value` for several entries in the scope, `included` when the one entry comes from a file that the scope file includes, and `unreadable-value` for a bool value that Git cannot read. A `config-save` of a read-only key gets that reason.
- `files`: `local` (the common-directory `config` path), `global` (the plan D11 file), `system` (the `git var GIT_CONFIG_SYSTEM` result or null).
- `appSettings`: the 003 `defaultPullAction` and the `switchChoice`, marked "Arbareto setting, not in Git configuration" (spec FR-066, FR-068).

## 10. Trust approval record, version 2

- `policyVersion`: 2.
- `commonDirectory` with its `FileIdInfo` identity, `worktreeRoot` and `adminDirectory` with their identities (001 contract §7 "Trust approval store").
- `gitSelectedPath`.
- `approvedAt`.
- No fingerprint and no program digest.
- State rules: plan D12. A version 1 record gives `changed`.
- `readTrust` result: `state`, `approvalRequired` with the 001 `read` and `commit`, the 003 `sync`, and the new `workbench` and `mergetool` flags, and `programs` (hook events with folders, filter drivers with scopes, monitors, merge drivers, merge tools, signing programs, by name only).

## 11. Resolve request

- `path` bytes, `kind` (the porcelain v2 XY code and its text), `stages` (1 to 3, each with mode and OID), `side` (`ours` or `theirs`) or `tool` (the effective `merge.tool` with its scope and origin), `names` (`ours` and `theirs` labels by plan D7), `working` (existence, identity, SHA-256), `operation` (`merging` or `rebasing`).
- Kind texts: UU "Both modified", AA "Both added", AU "Added by us", UA "Added by them", DU "Deleted by us", UD "Deleted by them", DD "Both deleted".
- Stage refusal: reason `side-missing`, `stages-missing`, or `side-not-regular` carries `names` with the same form as the plan field (contract Δ3). The service reads them right after the stages. A DD conflict refuses every review, so only this field names its sides. A side without a commit fact is null.

## 12. Submodule row state (renderer)

- `path`, `depth`, `state` (`waiting`, `fetching`, `updating`, `done`, `failed`, `refused`), `percent` (from the 001 progress counter, or null), `observed` (the 001 row result), `exitCode` and `outputTail` for a failure. Amended by feature 004 (2026-11-04): a failed row past the 4 MiB tail total has an empty `outputTail` (001 contract §12 "Output tail").
- Host line: the review `hosts` list, with one `{path, fetch, settings}` entry for each row (contract Δ12), and Update anyway. `fetch` and `settings` each have the contract Δ12 form: `{kind: "host", name}`, `{kind: "local"}`, or `{kind: "unknown"}`.
- Tree node (spec FR-107 to FR-111, plan D20; added 2026-11-03). The renderer builds the nodes from `parentRowId`, `depth`, and `pathBytes`. It never depends on the service row order.
  - `kind`: `folder` or `submodule`.
  - `key`: `f:` and the latin1 full folder path for a folder. `s:` and `pathBytes` for a submodule row. Full paths are unique, because an index cannot hold a gitlink at a path and entries below it.
  - `level`: the tree level, 1 at the root. It gives `aria-level`.
  - `label`: the folder segment, or the last part of the submodule path. Found rows without a plan row show their full path at the end of the root level.
  - `count`: for a folder, the submodule rows in its subtree, nested ones included.
  - `open`: true at first. The group keeps the closed keys per repository for the window session (`worktreeKey`). It does not store them.
  - Checks: a nested row needs `depth` = parent `depth` + 1 and `pathBytes` = parent bytes + 0x2F + local bytes. The display path and the bytes need the same count of `/`. A failed check gives the plan D15 "Malformed result" state.
  - Bound: above `SUBMODULE_TREE_FOLDERS` (1,024) folder nodes, the tree has no folder nodes. Each nested row stays below its parent row, with its path below the parent as label (spec FR-111).

## 13. Shell settings additions

- `switchChoice`: `keep` (default) or `stash`. Any other value reads as `keep`. The 003 `readSyncSettings` result and the `setSwitchChoice` result carry it (contract Δ3, Δ14).
- The 003 `defaultPullAction` stays.
- Trust records: version 2 (§10). The 256-record bound and 4 KiB per record stay (001 §5).

## 14. View state (renderer, not stored)

- Per worktree for the window session: `view` (`history`, `commit`, `settings`), `settingsScope`, `settingsPage`, `commitLayout` (`tree` or `flat` per list), `untrackedExpanded` (false at open), the multi-selection per list, the line selection of the shown diff, and `amend` (null at open). While the box is checked, `amend` is `{headOid, message, text}`: the HEAD commit, the HEAD message from the review, and the editor text. The draft that the HEAD message replaced stays in the drafts store, and clearing the box restores it (spec FR-098).
- A new snapshot keeps the selection of entries whose list, category, and path bytes still exist, and drops the others. This also applies to the multi-selection and its Shift anchor. Each status read gives new entry IDs, so the entry ID does not identify an entry across snapshots.

## 15. Submodule branch mark (`reviewSubmodules` result `branches`)

- Added 2026-11-03 (spec FR-109, FR-110, plan D20, contract Δ12). One entry for each row that the list review reads as checked out. A scoped review gives an empty list.
- `SubmoduleBranch`, strict, by `state`:
  - `{rowId, state: "detached"}`: `symbolic-ref -q HEAD` exits 1.
  - `{rowId, state: "branch", ref, upstream, track}`: `ref` is the full HEAD ref. `upstream` is the full upstream ref, or null. `track` is the shared `TrackState` of the 003 `TrackingEntry`. `upstream` is null exactly when `track.state` is `none`.
  - `{rowId, state: "unread", ref, code}`: the track read failed. `code` is `GIT_FAILED`, `OUTPUT_LIMIT`, `MALFORMED_GIT_OUTPUT`, `STATE_UNKNOWN`, or the runner refusal code. A track read deadline gives no entry, because it fails the whole review with `DEADLINE` (contract Δ12 "Job close", changed 2026-11-07, review decision).
- A HEAD ref outside `refs/heads/` gives `branch` with `upstream` null and track `none`, with no process. Git sets `%(upstream)` only for `refs/heads/` refs (research R31).
- `STATE_UNKNOWN`: no record has `refname` equal to the HEAD ref with `%(HEAD)` set. HEAD moved between the two reads. A HEAD record with a name that is not valid UTF-8 also gives `STATE_UNKNOWN`.
- The marks never enter the observed rows, the program inputs, or the review token binding.
