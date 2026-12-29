# Data Model: Remotes Management

**Feature**: `specs/022-remotes-management` | **Date**: 2026-12-10

## 1. RemoteRow (service to renderer)

| Field | Type | Source | Rule |
|---|---|---|---|
| `name` | string | config key subsection, `git remote` | Untrusted text. Shown as plain text. |
| `fetchUrls` | `{ text, scope, hasUserInfo, helper }[]` | `remote.<name>.url` entries | `text` is `redactUrlUserInfo(value)`. `helper` is `urlHelper(value)`; when set, `text` is empty. |
| `pushUrls` | same as `fetchUrls` | `remote.<name>.pushurl` entries | Empty array means "same as fetch". |
| `trackingCount` | number | `for-each-ref refs/remotes/` | References that match the destination of a fetch refspec of this remote and of no other remote (research.md R1, builtin/remote.c `rm`). Excludes a symbolic `HEAD`. |
| `tracking` | `{ prefix } \| { refused }` | `remote.<name>.fetch` entries | Note (main session, 2026-12-11): `prefix` is `refs/remotes/<name>/` when every fetch destination is `refs/remotes/<name>/*` and no destination of another remote can name a ref below it (refspec.c `match_name_with_pattern`). A ref below `prefix` belongs to this remote only, and the rest of its name is the branch name. Else `refused` is `custom-destination` or `shared-destination`, and the renderer maps no ref to the remote (FR-025). Note (main session, 2026-12-13): plan.md D15 shows each ref that maps to no row as one row with its full name. A `refused` row gets no sidebar node. |
| `pushDefault` | `{ scope, effective }[]` | `remote.pushDefault` entries | Each entry that names this remote. `effective` marks Git's last value ("last one wins"). |
| `editable` | `true \| { reason, source? }` | spec FR-004, FR-014 | Reasons: `remote-outside-repository-config`, `legacy-remote`. Only the first has `source`: `global`, `system`, `worktree`, `include`, or `other`. |
| `renameBlocked` | `null \| "custom-fetch-refspec"` | spec FR-014 | Rename only. |
| `token` | string | SHA-256 | See 3. |

The row holds no key file. The page reads it from the app settings (003 `remoteKeyFiles`, FR-024). Corrected 2026-12-25.

## 2. RemotesView

- `rows`: `RemoteRow[]`, bound `MAX_REMOTES` = 256 (plan.md D6). Above it: `overBound: { count }` and no rows editable.
- `rewriteRules`: number of `url.<base>.insteadOf` and `url.<base>.pushInsteadOf` entries.
- `pushDefaultMultiple`: values list when the local scope holds several values (spec FR-023).
- `legacyNames`: names from `git remote` without a configuration section. Git 2.56 `git remote` lists configured remotes only, so this list and `legacy-remote` stay empty there (research.md R8). The typed refusal stays for a Git that lists such a name.

## 3. Snapshot token

- Config part: SHA-256 over the raw `-z` bytes of each entry whose key is `remote.<name>.*`, `remote.pushDefault`, or `branch.<b>.remote` naming the remote, in Git's order, with scope and origin.
- Ref part (Rename, Remove): SHA-256 over the `for-each-ref` records that match the remote's fetch refspec destinations (research.md R1).
- The service computes it on read and again before the start. It never sends raw values.

## 4. PrunePlan

| Field | Rule |
|---|---|
| `remote` | name |
| `candidates` | `{ ref, shortName, oldOid }[]`, from porcelain lines with flag `-`, bound 5,000 |
| `planId` | service-held id. The renderer sends only `planId` and the confirmed count. The service keeps the object IDs. |

States: `checking` → `empty` | `ready` | `refused(code)` | `failed` | `cancelled`. `ready` → `applied` | `stale` | `failed`.

## 5. Refusal codes

`stale-remote`, `remote-missing`, `remote-exists`, `remote-name-overlap`, `remote-name-case`, `remote-refs-exist`, `invalid-remote-name`, `invalid-url`, `credentials-in-url`, `multiple-values`, `custom-fetch-refspec`, `remote-outside-repository-config`, `legacy-remote`, `prune-outside-remote-tracking`, `prune-too-many`, `prune-stale`, `limit` (more than 256 remotes), `OPERATION_IN_PROGRESS`, busy (001), `git-failed`.

## 6. Key file entry (003, unchanged shape)

`{ worktreeKey, remote, path }`. Rename rewrites `remote`. Remove deletes the entry. Both only after Git exit 0 and the re-read shows the new state.
