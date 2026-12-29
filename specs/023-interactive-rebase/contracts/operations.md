# Operation Contract Deltas: Interactive Rebase

Deltas to the 001 contract (`specs/001-desktop-qualification/contracts/`), the 003 deltas (`specs/003-remote-sync/contracts/`), the 004 deltas (`specs/004-workbench-ux/contracts/`), and the 006 WSL route. Field forms: data-model.md.

## Δ1 Transport (001 §1)

- The shell allow-list gains the read `readRebaseRange`. No other transport change.

## Δ2 Envelope (001 §2)

- `readRebaseRange` request {repositoryId, base: ObjectId}. Result: data-model §2, or a refusal (Δ9).
- Closing `--` (2026-12-25, 0.1.9): each `rev-list` command with a range ends with `--`. Without it, Git looks for a file with the name of the range. On Windows, that path is too long from a repository root of 177 characters, and the editor did not open.
- Known limit (2026-12-25): from a repository root of about 178 characters, the editor opens, but Git's own rebase fails with "Filename too long". The operation then ends with `not-started`. The setting `core.longpaths` removes the limit.
- Known limit (2026-12-25): HEAD can name its branch in another letter case, for example `MAIN` for the file `main`. The editor then refuses with `GIT_FAILED` and changes nothing.
- `reviewWorkbench` union gains `interactive-rebase` (data-model §3). `rows` holds at most `INTERACTIVE_REBASE_COMMITS` items. `messages[].text` is a `CommitMessage` without NUL.
- `readWorkspace` result gains the optional `rebase` object (data-model §7). The object is absent when `amend`, `done`, the plan marker, or the value of `REBASE_HEAD` is unreadable. An unreadable `msgnum` or `end` gives `step` null. An unreadable `meta.json` gives `planPresent` false. An unreadable `head-name` leaves `branch` and `autostash` out. `kept` is present only at an Edit stop (plan.md D8), and an unreadable `amend`, `done`, or `HEAD` gives false there. An unreadable `messages` folder, `reword` file, or `git-rebase-todo` of an own rebase leaves the object out. A read with an unreadable file keeps no stat tuple (001 §8 "Change check"). An absent file is a fact.
- `RebaseFacts` and the results of `runWorkbench` and `sync` gain the optional `messagesMaybeMissing` (data-model §7 and §8): 1 to `INTERACTIVE_REBASE_COMMITS` object IDs. Each ID is the old commit ID of a plan row whose reviewed message has no proof of delivery. The field never states that a message was delivered. `readWorkspace` leaves the field out while the service runs Git for that plan, and such a read keeps no stat tuple.

## Δ3 Public operations (001 §3)

### `readRebaseRange`

- Gate: `reads`. It runs no repository program. Steps: plan.md D2, in order. It holds no mutation lock.
- The result carries `digest`. The review compares a fresh digest with the payload digest. `RangeCommit` gains the optional field `encodingUnsupported: true` (data-model §2, added 2026-12-26).

### `reviewWorkbench` and `runWorkbench` (004 Δ3) — `interactive-rebase`

- Trust class `workbench`. The review runs plan.md D4 "Observe" and returns the 004 review token and the summary counts.
- The run observes again, writes the plan (plan.md D5), runs plan.md D7, and concludes with plan.md D8. A changed `i18n.commitEncoding` gives `COMMIT_ENCODING_UNSUPPORTED`, not `STALE_REVIEW`, when the plan holds a message (added 2026-12-26).
- Phase `interactive-rebase` without counters. Started action `interactive-rebase` (shell close prompt).
- Result: data-model §8, decided by the plan.md D8 Start table.
- A failed plan write gives `not-started` with `GIT_FAILED`. A plan above `REBASE_PLAN_BYTES` gives `not-started` with `INVALID_REQUEST`. No plan stays.

### `reviewSync` and `sync` (003 Δ3) — `continue`, `skip`, `abort`

- While rebasing, the review reads the own-rebase marker (plan.md D5). With an own plan, the bound gains `plan: {id, branch, oldTip}` from the plan ID and its `meta.json`, and `sync` runs with the `rebase` policy and that plan. Without the plan: `continue` and `skip` refuse `rebase-plan-missing`.
- `continue` and `skip` of every rebase bind the stop kind (plan.md D8). An unreadable `amend` or `done` binds null. A change of the kind gives `STALE_REVIEW` (added 2026-12-24).
- `continue` and `skip` of an own rebase give the data-model §8 outcome `done`, `unchanged`, or `stopped` in place of `integration` (plan.md D8). `done` and `unchanged` hold `messagesMaybeMissing` beside the tips. `stopped` holds it only in `rebase`.
- No operation returns the text of a reviewed message. The text stays in the plan file `messages/<ID>` until the service removes the plan, which a `done` or `unchanged` result and an Abort do.
- `continue` refuses `unstaged-changes` during every rebase (plan.md D9).
- `continue` and `skip` of an own rebase refuse `COMMIT_ENCODING_UNSUPPORTED` at the review and at `sync` while a prepared message waits and `i18n.commitEncoding` names another encoding (plan.md D9, added 2026-12-26).
- `abort` binds the plan ID of an own rebase, so the plan goes when the rebase ends. The 017 contract Δ4 fields apply (amended 2026-12-22).

### Staging operations (001 §3, 003 Δ4)

- File, hunk, and line staging accept the state `rebasing` when the stop kind is `edit` (plan.md D10). The kind is part of their bound.

## Δ5 Finite bounds (001 §5)

- New: `INTERACTIVE_REBASE_COMMITS` = 1,000; `REBASE_RANGE_BYTES` = 4 MiB; `REBASE_PLAN_BYTES` = 8 MiB; `REBASE_STATE_LINE_BYTES` = 1 KiB.
- Reused: `COMMIT_MESSAGE_BYTES` (each message), `SYNC_REBASE_TODO_BYTES` (`done`, `git-rebase-todo`, `git-rebase-todo.backup`), `DIAGNOSTIC_RETAINED_BYTES_PER_STREAM` (the output tail).

## Δ6 Shell (001 §6)

- `wslFiles` mode `rebasePlan` {planId, files: {name, bytes}[]}: create `<plan root>/<planId>` with mode 0700. Write `editor.sh` from the shell's embedded contract text, then each request file, with mode 0600. Results: `written` {folder: the Linux path of the plan} or `error`. A folder of the last three path levels with another owner gives `error` before any file. A write bit for others on a parent, or a mode bit for others on the plan folder, gives the same `error`. It refuses an existing folder, a request file named `editor.sh`, a name outside the data-model §4 list, a link in the path, and a total above `REBASE_PLAN_BYTES`.
- `wslFiles` mode `rebasePlanRemove` {planId}: remove that folder. Results: `removed`, `absent`, or `error`.
- The plan root is `${XDG_STATE_HOME:-$HOME/.local/state}/arbareto/rebase-plans` as the distro user's shell resolves it.

## Δ7 Startup, trust, and environment (001 §7)

- Policy `rebase` in `src/contracts/git-environment.json`: the `integrate` remove list plus `GIT_SEQUENCE_EDITOR`; `set` = {`GIT_TERMINAL_PROMPT`: `0`, `GIT_EDITOR`: `sh "$ARBARETO_REBASE_PLAN/editor.sh" message`, `GIT_SEQUENCE_EDITOR`: `sh "$ARBARETO_REBASE_PLAN/editor.sh" todo`}; `planVariable` = `ARBARETO_REBASE_PLAN`.
- A Git run request with policy `rebase` carries `planId`. The shell derives the plan folder, writes `editor.sh` from its embedded contract text, and sets `ARBARETO_REBASE_PLAN` (plan.md D13). A `planId` with another policy, or `rebase` without a `planId`, gives `INVALID_REQUEST`. Every other policy removes `ARBARETO_REBASE_PLAN`.
- Trust sentence for `interactive-rebase`: plan.md D13.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- No outcome reads the `rebase` exit code (research G4). Conclude reads: plan.md D8.
- Cancel kills the tree, then the same conclude reads run. The result never states a rollback.

## Δ9 Error codes (001 §9)

- `WORKBENCH_UNAVAILABLE` reasons: data-model §6 (new: `at-head`, `not-ancestor`, `range-limit`, `rows-mismatch`, `fold-first`, `message-keys`, `message-empty`, `message-cut`, `merges-present`, `merges-rules`, `published-unconfirmed`, `nothing-to-change`).
- `STALE_REVIEW_REASONS` gains `range-changed`.
- `COMMIT_ENCODING_UNSUPPORTED` (existing code) gains the uses of Δ3 (added 2026-12-26).
- `SYNC_UNAVAILABLE_REASONS` gains `rebase-plan-missing` and `unstaged-changes`.

## Δ10 Required contract checks (001 §10)

- Schema tests for every new field and reason. `bun run export:schemas --check`.
- A contract test runs `editor.sh` under `sh` (Git for Windows) and `/bin/sh` (WSL) against each exit code of data-model §5.
- `cargo test`: the `rebase` policy values, the plan path rule, the wrapper mode, and the `wslFiles` modes.

## Δ11 WSL repositories (001 §11)

- The wrapper gains mode `rebase` and argument `plan` (plan.md D11). The program and the plan live in the distro. The state file reads use the 003 path route.

## Contract gaps

- G1 to G6 of research.md R9. Each one refuses or omits text. None turns an unknown into a success.
