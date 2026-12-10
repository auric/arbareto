# Operation Contract Deltas: Remotes Management

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and to the 003, 004, and 011 deltas. "001 §n" and "00n Δn" name those sections. Every rule that no delta replaces stays in force. Line numbers of `envelope.ts` and `channel.ts` are fixed in T005, after the mockup gate.

## Δ1 Transport (001 §1)

- New read operation `listRemotes`. New mutation operation `changeRemote`. New network operations `checkPrune` and `applyPrune`.
- `checkPrune` reuses the 003 `started` and progress frames with the step text "Checking <remote>…".
- No new `TRUST_ACTIONS` value. `checkPrune` asks through the 003 fetch trust action. `applyPrune` asks through the action that covers the `reference-transaction` hook.

## Δ2 Envelope (001 §2)

- `MUTATIONS` gains `changeRemote` and `applyPrune`. `checkPrune` changes no reference and is not a mutation, but it holds the repository network slot like 003 Fetch.
- Events carry no URL and no Git text.

## Δ3 Public operations (001 §3)

`L` stands for `--no-lazy-fetch`. Reads add `--no-optional-locks`.

### `listRemotes`

- Payload: `{ repositoryId }`.
- Git: `L config list --show-scope --show-origin -z`, `L remote`, `L for-each-ref --format=%(refname)%00%(objectname)%00%(symref) refs/remotes/`.
- Result: `RemotesView` (data-model §2). Every URL is redacted. No raw configuration value leaves the service.

### `changeRemote`

- Payload: `{ repositoryId, remote: RemoteName, token, change }`. `change` is one of:
  - `{ kind: "add", name: RemoteName, url: RemoteUrl }` (`remote` and `token` absent).
  - `{ kind: "set-url", url: RemoteUrl }`, `{ kind: "set-push-url", url: RemoteUrl }`, `{ kind: "clear-push-url" }`.
  - `{ kind: "rename", name: RemoteName }`, `{ kind: "remove" }`.
  - `{ kind: "push-default", value: boolean }`.
- `RemoteName`: 1 to 255 UTF-8 bytes, no NUL. Git's name check runs in the service (spec FR-012).
- `RemoteUrl`: 1 to 8,192 bytes, no NUL, no CR, no LF. The service applies spec FR-011.
- Git (argument arrays, data in literal arguments):
  - add: `L remote add -- <name> <url>`
  - set-url: `L remote set-url -- <remote> <url>`
  - set-push-url: `L remote set-url --push -- <remote> <url>`
  - clear-push-url: `L config unset --local --all -- remote.<remote>.pushurl`
  - rename: `L remote rename -- <remote> <name>`
  - remove: `L remote remove -- <remote>`
  - push-default: `L config set --local -- remote.pushDefault <remote>` or `L config unset --local -- remote.pushDefault`
  - name check: `L check-ref-format refs/remotes/<name>/test`
- Result: `{ outcome: "done" | "refused" | "failed" | "cancelled", code?, view: RemotesView, output?: BoundedRedactedText }`. `view` always comes from a fresh read (spec FR-010).

### `checkPrune`

- Payload: `{ repositoryId, remote: RemoteName, token }`.
- Git: `L fetch --prune --no-prune-tags --dry-run --porcelain --no-recurse-submodules -- <remote>`, with the 003 environment (PuTTY, stall rules, `GIT_TERMINAL_PROMPT=0`).
- Result: `{ outcome: "empty" | "ready" | "refused" | "failed" | "cancelled", planId?, candidates?: { shortName }[], count?, code?, connectTarget? }`.

### `applyPrune`

- Payload: `{ repositoryId, planId, count }`. `count` must equal the plan count.
- Git: `L update-ref --stdin -z`. Input per candidate: `option no-deref` NUL, `delete <ref>` NUL `<old-oid>` NUL.
- Result: `{ outcome: "done" | "refused" | "failed" | "cancelled", code?: "prune-stale" | …, deleted: number, view: RemotesView }`. A plan is used once and expires when the repository closes.

## Δ4 Redaction (001 §5 output rules)

- Each command record and each bounded output passes through `redactUrlUserInfo` before it leaves the service or reaches a log.
- Argument arrays that hold a URL are never logged as raw text.

## Δ5 Settings store (003 Δ settings)

- No new field. Rename rewrites `remoteKeyFiles[].remote`. Remove deletes the entries. Both use the existing settings write path and its bound `KEY_FILE_ENTRIES`.
