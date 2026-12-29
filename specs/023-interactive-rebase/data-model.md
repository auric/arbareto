# Data Model: Interactive Rebase

**Feature**: `specs/023-interactive-rebase` | **Plan**: [plan.md](plan.md)

## 1. Editor state (renderer, not stored)

- `range`: the last `readRebaseRange` result (§2).
- `rows`: ordered {oid, action}. `action` ∈ `pick`, `reword`, `edit`, `squash`, `fixup`, `fixup-c`, `drop`.
- `messages`: map from commit ID to text, for the keys of §3.
- `autosquash`: boolean. Starts from `range.autoSquash.value` (false when null).
- `rebaseMerges`: boolean. Starts false. Shown only when `range.merges` > 0.
- `confirmPublished`: boolean. Starts false. Shown only when `range.published.count` > 0.
- `opening`: the rows and messages at open, for Reset list and Close. They include the autosquash order and actions. "Nothing to change" uses the commit order instead (plan.md D3).
- `stale`: true after a `STALE_REVIEW` `range-changed` result.
- Derived: groups, group ends, required message keys, validation reasons per row, the summary counts.

## 2. Range read result (`readRebaseRange`)

| Field | Type | Source (plan.md D2) |
|---|---|---|
| `head` | {branch, oid} | 001 status read |
| `base` | ObjectId | payload |
| `commits` | RangeCommit[], oldest first | `log -z --reverse --topo-order <base>..<head>` |
| `merges` | integer | `rev-list --count --min-parents=2` |
| `published` | {count, ids} | `rev-list <base>..<head> --not --remotes --` complement |
| `forceNote` | {tracking} or null | 004 D6 rule |
| `otherBranches` | string[] | the `refs/heads` records of the step 1 ref listing |
| `clean` | boolean | porcelain v2 without untracked and submodules |
| `autoSquash` | {value, scope, file} or null | the trust listing (`--show-scope --show-origin`), last value of `rebase.autoSquash` |
| `autosquashOrder` | {oid, action}[] or null | `autosquash.ts` (plan.md D3); null when `cat-file --batch-check` stops on a name (research R6). The editor then offers no Autosquash order (approved 2026-12-11). |
| `digest` | SHA-256 hex | canonical JSON of all fields but `clean`, `autosquashOrder`, and the `encodingUnsupported` mark of the setting (§2 RangeCommit) |

RangeCommit: {oid, parents: ObjectId[], title, author, message, messageCut, invalidUtf8, encodingUnsupported?}. `title` follows Git's `format_subject`. `message` is the raw message up to `COMMIT_MESSAGE_BYTES`; `messageCut` marks a longer one. `invalidUtf8` marks a name, email, title, or full message that is not UTF-8. The text fields keep a leading BOM. `%B` ends at a NUL byte, so `message` holds only the part before the first NUL, and `messageCut` stays false (shortcut, research R15 "Probe results"). `encodingUnsupported` is true when the message is not UTF-8 or `i18n.commitEncoding` names another encoding. Else it is absent. The digest does not cover the mark of the setting (added 2026-12-26).

## 3. Review payload and bound facts (`interactive-rebase`)

- Payload: {action: `interactive-rebase`, base, digest, rows, messages: {oid, text}[], rebaseMerges, confirmPublished}.
- Message keys: each Reword row that is not the head of a group with a Squash; each group end of a group with a Squash. No other key is allowed.
- Bound: {head, branch, base, digest, rows, messages, rebaseMerges, trust listing, operation state}. The 004 frame adds HEAD and the operation state.

## 4. Plan (store)

Windows store: `<launch directory>/rebase-plans/<plan ID>/`. WSL: the same names under `${XDG_STATE_HOME:-$HOME/.local/state}/arbareto/rebase-plans/<plan ID>/` in the distro, and `meta.json` in the Windows store.

| File | Content | Writer |
|---|---|---|
| `meta.json` | plan ID, worktree Git directory, branch, base, old tip, rows, rebaseMerges, WSL distro name or null, service process ID, created time. The service writes this file first. | service |
| `wsl-folder` | only in the Windows record of a WSL plan: the UNC form of the plan folder in the distro. The record holds empty `messages/<ID>` files (plan.md D11). | service |
| `editor.sh` | the program text (`src/contracts/rebase-editor.json`) | shell, from its embedded copy (plan.md D13) |
| `id` | plan ID, LF | service |
| `expect` | `refs/heads/<branch>` LF, base ID LF, HEAD ID LF | service |
| `rebase-dir` | absolute `rebase-merge` path, LF | service |
| `todo` | linear mode: one `<command> <ID>` line per row (`fixup -C <ID>` for `fixup-c`), LF | service |
| `commands/<ID>` | Rebase merges mode: the command word for a changed row, LF | service |
| `messages/<ID>` | the reviewed `messages[].text` as UTF-8, byte for byte. The service adds no final LF and changes no line end. Git's message cleanup runs after the program, as with its own editor. | service |
| `reword` | only after a failed amend at a Reword: `<HEAD ID> <ID of the Reword row>`, LF. This HEAD commit waits for its typed message (plan.md D9). | service |
| `uncommitted` | only after a stop at a Reword with MERGE_MSG, when HEAD is not the row: the same line form as `reword`. The row has no commit yet (plan.md D9). | service |
| `offered` | the row ID of each message that the program wrote for Git in the current run, one per line, LF. The file exists only during a run, or after a run without its conclude reads. | service (before each run: empty, or the `uncommitted` row that Skip drops), program (lines) |
| `delivered` | the row IDs whose message a commit has, or whose row a Skip dropped without a commit, one per line, LF (plan.md D9) | service |
| `result` | `written`, `stale`, `mismatch`, `unreadable`, or `unwritten`, LF | program |

Every file and the total are bounded (`REBASE_PLAN_BYTES`). The plan ID is a lowercase UUID.

## 5. Program contract (`editor.sh`)

- Inputs: environment `ARBARETO_REBASE_PLAN` (the plan folder), argument 1 (`todo` or `message`), argument 2 (the file that Git appends).
- Outputs: the file of argument 2; in `todo` mode also `rebase-merge/arbareto-plan` and `result`; in `message` mode also a line in `offered`.
- Exit codes: 0 written or unchanged; 3 stale; 4 mismatch; 5 unreadable; 6 unwritten.
- It runs no other program and evaluates no file content.

## 6. Reasons

`WORKBENCH_UNAVAILABLE` reasons of the range read and the review:

| Reason | Fact |
|---|---|
| `detached`, `unborn` | 001 status read (existing) |
| `at-head` | base equals HEAD |
| `not-ancestor` | `merge-base --is-ancestor` exit 1 |
| `range-limit` | count above `INTERACTIVE_REBASE_COMMITS`, or result above `REBASE_RANGE_BYTES` |
| `invalid-config` | invalid `rebase.autoSquash` (existing reason) |
| `unknown-operation` | state `unknown` (existing) |
| `rows-mismatch` | the payload rows are not exactly the range commits |
| `fold-first` | the first row that is not Drop folds |
| `message-keys`, `message-empty`, `message-cut` | the message keys differ from the §3 keys, a message holds only white space, or a Reword or group needs a cut message |
| code `COMMIT_ENCODING_UNSUPPORTED`, no reason | a Reword or a group with a Squash needs a commit with `encodingUnsupported` (added 2026-12-26) |
| `merges-present` | `merges` > 0 and `rebaseMerges` false |
| `merges-rules` | with Rebase merges, a moved row, a changed merge row, or a fold action |
| `published-unconfirmed` | `published.count` > 0 and `confirmPublished` false |
| `dirty-tree` | `clean` false (existing reason of the 004 Rebase panel) |
| `nothing-to-change` | every row Pick in the range order |

`STALE_REVIEW` reason: `range-changed`. `SYNC_UNAVAILABLE` reasons: `rebase-plan-missing`, `unstaged-changes`. Existing `OPERATION_IN_PROGRESS` stays.

## 7. Workspace rebase facts (`readWorkspace`)

`rebase` (only while the state is `rebasing`): {kind, stopped: {oid, title} or null, step: {n, m} or null, own, planPresent, kept?, branch?, autostash?, messagesMaybeMissing?}. `branch` is the full name of the branch that the rebase moves (`head-name`). It is absent for a detached start, and for an absent, unreadable, or invalid `head-name`. `autostash` (0.1.9) is the commit that holds the edits of the user when Git stopped after Autostash and before it wrote `head-name`. Only `abort` with `quit: true` ends that stop. `kept` tells whether Skip surely keeps the stopped commit. Facts: plan.md D8.

`messagesMaybeMissing`: the old commit IDs of the rows with a `messages/<ID>` file, without a line in `delivered`, that do not wait in `git-rebase-todo`. The row of the last `done` line is left out while Continue still delivers its message: MERGE_MSG exists, or the `reword` file names HEAD and this row. The field is absent when no such row exists, and when `planPresent` is false. It is also absent while this service process runs Git for the plan: no fact tells the running row from a lost message. The result of the run holds it.

## 8. Run result

- `done`: {oldTip, newTip, messagesMaybeMissing?}. The field names each row with a `messages/<ID>` file and without a line in `delivered`. A row that the user skipped after a failed amend is in it, because its commit keeps the old message. A row whose commit became empty is in it. A Reword that the user skipped before it had a commit is not.
- `unchanged`: {tip, messagesMaybeMissing?}. The rebase ended, and the branch did not move.
- `stopped`: the §7 object and the output tail. A stop of kind `stopped` is the typed result for research.md gap G1 and G3.
- `not-started`: the output tail. It is the typed result for research.md gap G2.
- `STALE_REVIEW` `range-changed`.

plan.md D8 gives the facts for each outcome.

The output tail is plain text with the 001 diagnostic bound.
