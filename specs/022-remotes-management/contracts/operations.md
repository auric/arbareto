# Operation Contract Deltas: Remotes Management

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and to the 003, 004, and 011 deltas. "001 §n" and "00n Δn" name those sections. Every rule that no delta replaces stays in force. Line numbers of `envelope.ts` and `channel.ts` are fixed in T005, after the mockup gate.

## Δ1 Transport (001 §1)

- New read operation `listRemotes`. The changes use the existing 003 `sync` and 004 workbench operations. They add no operation.
- New 004 workbench actions `remote-change` and `remote-prune`. They use `reviewWorkbench` and `runWorkbench`, and their `started` actions have the same names.
- New 003 sync action `prune-check`. It uses `reviewSync` and `sync`, and it reuses the 003 `started` and progress frames with the step text "Prune".
- No new `TRUST_ACTIONS` value. `prune-check` asks through the 003 fetch trust action.
- `remote-change` with `rename` or `remove`, and `remote-prune`, need the 004 `workbench` trust class. Git runs the `reference-transaction` hook for them (research.md R6). The frontend asks through the `branch` trust action. Other `remote-change` kinds need no trust class.

## Δ2 Envelope (001 §2)

- `MUTATIONS` gains nothing. `runWorkbench` and `sync` are already mutations, so `remote-change`, `remote-prune`, and `prune-check` hold the mutation slot and write the existing recovery markers.
- `prune-check` changes no reference, but it runs as `sync` and so holds the repository network slot like 003 Fetch.
- Events carry no URL and no Git text.

## Δ3 Public operations (001 §3)

`L` stands for `--no-lazy-fetch`. Reads add `--no-optional-locks`.

Error codes (data-model §5): the 14 `REMOTE_REASONS` are `WORKBENCH_UNAVAILABLE` reasons, and a `remote-change` review refusal gives `WORKBENCH_UNAVAILABLE` with its reason. `prune-check` gives `prune-outside-remote-tracking` and `prune-too-many` only in its `prune` result `{ state: "refused" }`, with no error code. `stale-remote` and `prune-stale` are `STALE_REVIEW` reasons.

### `listRemotes`

- Payload: `{ repositoryId }`.
- Git: `L config list --show-scope --show-origin -z`, `L remote`, `L for-each-ref --format=%(refname)%00%(objectname)%00%(symref) refs/remotes/`. When a local entry exists, also `L config list --local --no-includes --show-scope --show-origin -z` (spec FR-004).
- Result: `RemotesView` (data-model §2). Every URL is redacted. No raw configuration value leaves the service.
- Note (main session, 2026-12-11): each row holds `tracking` (data-model §1). The renderer maps a remote-tracking ref to a remote only by `prefix`. It never splits a ref name at "/" (plan.md D11).
- Note (main session, 2026-12-13): the workbench store also reads `listRemotes` for the References sidebar (plan.md D14). A ref that maps to no row shows with its full name (plan.md D15).

### `reviewWorkbench` and `runWorkbench` action `remote-change`

- Review payload: `{ action: "remote-change", remote?: RemoteName, token?, change }`. `remote` and `token` are absent for `add` and present for every other kind. `change` is one of:
  - `{ kind: "add", name: RemoteName, url: RemoteUrl }`.
  - `{ kind: "set-url", url: RemoteUrl }`, `{ kind: "set-push-url", url: RemoteUrl }`, `{ kind: "clear-push-url" }`.
  - `{ kind: "rename", name: RemoteName }`, `{ kind: "remove" }`.
  - `{ kind: "push-default", value: boolean }`.
- `RemoteName`: 1 to 255 UTF-8 bytes, no NUL. Git's name check runs in the service (spec FR-012).
- `RemoteUrl`: 1 to 8,192 UTF-8 bytes and no Unicode Cc character, as `CloneUrl`. The service applies spec FR-011.
- Git (argument arrays, data in literal arguments):
  - add: `L remote add -- <name> <url>`
  - set-url: `L remote set-url -- <remote> <url>`
  - set-push-url: `L remote set-url --push -- <remote> <url>`
  - clear-push-url: `L config unset --local --all -- remote.<remote>.pushurl`
  - rename: `L remote rename -- <remote> <name>`
  - remove: `L remote remove -- <remote>`
  - push-default: `L config set --local -- remote.pushDefault <remote>` or `L config unset --local -- remote.pushDefault`
  - name check: `L check-ref-format refs/remotes/<name>/test`
- Review result: the plan `RemoteChangePlan` (data-model §3).
- Run result: `RemoteChangeRun { action, view: RemotesView, reason?: "remote-missing" | "remote-exists" | "stale-remote", outputTail? }`. `view` always comes from a fresh read (spec FR-010). A documented Git exit code gives `STALE_REVIEW` with its `reason`. A change of the bound config or refs token after the review gives `STALE_REVIEW` with `stale-remote` and no view.
- Note (main session, 2026-12-11): the run result also holds `keyFiles?: "save-failed" | ErrorCode` (spec FR-024). It is set only after a Rename or Remove with Git exit 0 and a re-read that shows the new state, when the key file entries stay. `save-failed`: the shell reply was `failed`. An error code: the worktree read or the `keyFiles` frame failed. The outcome is then `completed-with-effects`.

### `reviewSync` and `sync` action `prune-check`

- Payload: `{ action: "prune-check", remote: RemoteName }`. It carries no token. The apply step uses the `update-ref` lease instead (plan.md D3).
- Git: `L fetch --prune --no-prune-tags --dry-run --porcelain --no-recurse-submodules -- <remote>`, with the 003 environment (PuTTY, stall rules, `GIT_TERMINAL_PROMPT=0`).
- Result: the 003 `SyncResult` with `prune: { state: "empty" } | { state: "ready", planId, count, candidates: { shortName }[] } | { state: "refused", reason, count }`.

### `reviewWorkbench` and `runWorkbench` action `remote-prune`

- Review payload: `{ action: "remote-prune", planId, count }`. `count` must equal the plan count.
- Git: `L update-ref --stdin -z`. Input per candidate: `option no-deref` NUL, `delete <ref>` NUL `<old-oid>` NUL.
- Run result: `RemotePruneRun { action, deleted, view: RemotesView, reason?: "prune-stale", outputTail? }`. `deleted` counts the reviewed references that are gone, also with `failed-with-effects` (spec FR-021). A plan is used once and expires when the repository closes.

## Δ4 Redaction (001 §5 output rules)

- Each command record and each bounded output passes through `redactUrlUserInfo` before it leaves the service or reaches a log.
- Argument arrays that hold a URL are never logged as raw text.
- The stall notice of a `remote-change` step with URL user information carries no command, as in 003 `sync`.

## Δ5 Settings store (003 Δ settings)

- No new field. Rename rewrites `remoteKeyFiles[].remote`. Remove deletes the entries. Both use the existing settings write path and its bound `KEY_FILE_ENTRIES`.
- Note (main session, 2026-12-11): the service sends the private process frame `{ type: "keyFiles", callId, operationId, repositoryId, worktreeKeys, remote, to }` (research.md R7). `worktreeKeys` holds 1 to `WORKTREE_RECORDS` keys of 64 lowercase hex digits. `remote` is the old name. `to` is the new name for Rename, or null for Remove.
- The shell accepts the frame only under a `started` `remote-change` marker, and only for a Windows Git with no WSL root. Else it replies `refused` with `INVALID_REQUEST`. An inactive operation or an unknown repository gives `UNKNOWN_TARGET`.
- Rename sets `remote` to `to` in each entry of a listed key and `remote`. A moved entry replaces the entry of the same key and `to`, as `set_key_file` does. Remove deletes the entries of each listed key and `remote`. Entries of other keys stay.
- Reply: `{ type: "keyFiles", callId, result: "saved", count }` after the settings file write, with `count` the number of moved or deleted entries. `{ type: "keyFiles", callId, result: "failed" }` when the write fails. The shell then keeps every entry.
- Note (main session, 2026-12-12): a 003 `chooseSyncPath` pick with target `remoteKey` refuses with `UNKNOWN_TARGET` when a `keyFiles` frame for its worktree key and remote arrives while the picker is open. The picked remote name then names no remote, so the shell writes no entry. The shell keeps the last 256 moves. A pick that started before an older move also refuses.
