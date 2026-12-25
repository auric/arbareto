# Contract changes: Bisect

**Feature**: `specs/024-bisect` | **Date**: 2026-12-10

These deltas extend the 001 contract, the 002 history contract, the 004 workbench contract (Δ3, Δ7, Δ9), and the 010 commit menu contract. Every Git process uses an argument array, the selected Git executable, `--no-optional-locks` for reads, bounded output, and Cancel.

## Δ1 `readWorkspace`

- The result adds `bisect: "none" | "active" | "unknown"` (data-model §1).
- `markerPathArgs` adds `--git-path` for `BISECT_START`, `BISECT_LOG`, `BISECT_NAMES`, `BISECT_TERMS`, `BISECT_FIRST_PARENT`, `BISECT_RESET_WHEN_FOUND`, and `BISECT_ANCESTORS_OK`. Only the first two decide the fact. The others feed `readBisect`.
- The bisect fact does not change `operationState`.

## Δ2 `readBisect` (new read)

- Request: `{ repositoryId, generation }`. Read slot of 001. Trust class: none, because no step runs a repository program.
- Steps, in order. A failed Git step gives the state `unknown`. A Cancel or a deadline stops the read. A failed HEAD read or file stat gives its error code. The bounds of steps 1 and 4 give `OUTPUT_LIMIT`.
  0. The stat facts of Δ1 and a bounded read (64 KiB) of `BISECT_NAMES`. Only one LF byte passes (research R4).
  1. `for-each-ref --format=%(refname)%00%(objectname)%00%(symref) refs/bisect/`.
  2. Only when `BISECT_TERMS` exists: `bisect terms --term-good`, then `bisect terms --term-bad`. Exact bytes `good` LF and `bad` LF. A missing file means the default terms (research R4).
  3. `show-ref --exists BISECT_HEAD`. Exit 0 or 2 only.
  4. With `bad` and at least one good: `rev-list --count --stdin` with `<bad>` and `^<good>` lines. Only when `BISECT_ANCESTORS_OK` is missing: `merge-base --all <bad> <good>...`, with the output bound `REF_LISTING_BYTES`, because two commits can have more than one merge base (git-merge-base(1)). Above that bound: `OUTPUT_LIMIT` with `REF_LISTING_BYTES`. Above the command-line bound: `UNSUPPORTED_BISECT` `too-many-marks`. Note (analyze 2026-12-11): this is the state `unsupported` with reason `too-many-marks`, not a refusal (Result below, data-model §3 step 8). Decision 2026-12-11 (H3): the code `UNSUPPORTED_BISECT` is removed (Δ5).
  5. Only when `rangeCount - 1` is at most the skip count: `rev-list --stdin` with the same input.
  6. Decision 2026-12-11: only at `rangeCount` 1: `log -z --format=%H%x00%s --max-count=1 <bad>`, with the bound `HISTORY_COMMIT_OBJECT_BYTES`. It gives `subject`. A failed, malformed, or over-bound read gives the state `unknown`.
- Result: the bisect state of data-model §2. An unsupported session is the state `unsupported` with its `reason`, not a refusal. A failed Git read gives the state `unknown`. A ref listing above a 001 bound gives `OUTPUT_LIMIT` with the bound name (`REF_LISTING_RECORDS` or `REF_LISTING_BYTES`).
- The read never runs `git bisect visualize`, `git bisect log`, or `rev-list --bisect*`.

## Δ3 Workbench actions

| Action | Review checks (in order) | Run steps |
|---|---|---|
| `bisect-start` | fact `none` (else `bisect-active`), HEAD born (`unborn`), operation state normal, no unmerged entries, no tracked changes (`dirty-tree`), commit exists (`UNKNOWN_TARGET`) | `bisect start`; `bisect <mark> <commit>` |
| `bisect-mark` | fact `active` (`no-bisect`), shape `plain`, state not `unknown`/`unsupported`/`inconsistent`/`result`/`only-skipped` (`not-markable`), commit without a mark (`already-marked`), skip only with both marks (`needs-both-marks`), operation state normal, no unmerged entries, no tracked changes | `bisect <mark> <commit>` |
| `bisect-next` | state `testing` (`not-testing`), operation state normal, no unmerged entries, no tracked changes | `bisect next` |
| `bisect-stop` | fact not `none` (`no-bisect`), operation state normal, no unmerged entries; without `stay`, no tracked changes | `bisect reset` or `bisect reset HEAD` |

- Trust class `workbench` for all four (Δ7). No action joins `IN_PROGRESS_ALLOWED`.
- The run observes the bound again. A difference gives `STALE_REVIEW` `bisect-changed`.
- Tasks.md T095: the bisect bar sends `bisect-mark` with the optional full object ID `expectHead`. Another HEAD gives `STALE_REVIEW` `bisect-changed` first. The Stop dialog sends `bisect-stop` with the optional `expect`: the HEAD and the bad commit of the shown bisect. Another value gives the same refusal.
- After the last step, the run reads the workspace and `readBisect` again. The outcome holds both reads. The exit codes only select whether the output tail shows (spec FR-002).
- `bisect-mark`, `bisect-next`, and `bisect-stop` plans carry the optional `unreachable` (0.1.9, data-model §4).
- Cancel stops the step. The outcome reports the fresh reads and never a rollback.
- `bisect-next` has no intended fact (research G6). A HEAD change gives `COMPLETED_WITH_EFFECTS`.
- `bisect-start` runs its second step only when a fresh `readBisect` after the first step gives `waiting-both`.

## Δ4 History (002)

- The ref capture adds `refs/bisect/` of the current worktree. These refs give labels of kind `bisect-bad`, `bisect-good`, and `bisect-skip`. They are not start points of scope `all`. A symbolic ref under `refs/bisect/`, or HEAD on such a ref, gives no label and does not stop the capture.
- Dropped by user decision 2026-12-11: `openHistory` gets no scope `bisect`, and `UNSUPPORTED_BISECT` gets no reason `range-unavailable`. The next bullet stays as the record. Tasks T021 and T051 remove the existing scope code. Decision 2026-12-11 (H3): the code `UNSUPPORTED_BISECT` itself is removed (Δ5).
- `openHistory` scope adds `bisect`. The service takes `bad` and `good` from the capture, not from the request. A scope `bisect` without a plain session with both marks refuses with `UNSUPPORTED_BISECT` `range-unavailable`. Research O-1: the 002 page reader does not accept excluded start points, so every scope `bisect` request refuses with this reason.

## Δ5 Errors

- Add `UNSUPPORTED_BISECT` to `repositoryState`. Removed by decision 2026-12-11 (H3): no new error code. An unsupported session is the `readBisect` state `unsupported` with its `reason` (Δ2, data-model §2). Task T021 removes the code next to the scope `bisect` removal.
- Add `bisect-changed` to `STALE_REVIEW_REASONS`.
- Add the review reasons of data-model §6.
- Regenerate `src/contracts/schemas/*.schema.json` with the existing export script.
