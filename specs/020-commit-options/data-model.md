# Data Model: Commit Options

**Feature**: [spec.md](spec.md) | **Contracts**: [contracts/operations.md](contracts/operations.md)

No new service storage. Git is the authority for every value except the sign-off choice.

## 1. Commit options (renderer, per worktree)

| Field | Type | Lifetime | Source |
|---|---|---|---|
| `signoff` | boolean | per worktree (`worktreeKey`), persisted in `arbareto.signoff.v1` (research.md R10) | user |
| `author` | `{ name, email }` or null | window session, reset after a started commit (FR-002) | user, prefilled from `readCommitIdentity` |
| `authorText` | string | as `author` | the raw field text; `author` is set only when `validAuthor` passes |
| `fixup` | `{ kind, oid, shortId, subject }` or null | window session, cleared at the commit start, by Remove, or by Amend | History menu |

State changes:

- Commit request sent and Git started (any terminal state, including `interrupted` and `unknown`) → `author = null`, `authorText = ""`, `fixup = null`.
- Refusal before the start (`STALE_REVIEW`, trust refused, `AMEND_PUSH_REFUSED`, `FIXUP_NOT_CONTAINED`, validation) → no change, except `FIXUP_NOT_CONTAINED` and a stale target, which clear `fixup` and show the reason.
- Amend checked → `fixup = null`. Fixup set → Amend unchecked; the amend text goes back to the draft rule of 004 FR-098.
- Worktree switch → the options of the other worktree show. Each worktree keeps its own.

## 2. Message input by mode

| Mode | Editor | Message sent | Template auto-insert | Earlier messages |
|---|---|---|---|---|
| normal | draft | draft | yes (FR-025) | yes |
| amend | amend text | amend text | no | yes |
| fixup | unavailable with reason | none | no | no |
| squash | draft, can be empty | draft | no | yes |

## 3. Earlier messages list (renderer, transient)

- States: `idle` → `loading` → `listed` | `unborn` | `noIdentity(keys)` | `failed(code)`.
- The list is read at each open of the picker. It is never cached across opens, because HEAD can move.
- `entries` order: newest first, as Git prints them.

## 4. Template state (renderer, per worktree)

- States: `unknown` → `unset` | `repositoryScoped(path, scope)` | `loaded(path, scope, text)` | `refused(path, scope, reason)` | `failed(code)`.
- Read at workspace open, after each commit that empties the box, after a Git settings save, and at Start from template (with `load: true`).
- `loadedText`: the text that went into the editor last, after LF conversion. FR-027 compares the editor text with it. It stays until the next started commit or the next load. So an edit back to the template text blocks Commit again.

## 5. Insert rule (picker and template)

| Message box | Amend checked | Action |
|---|---|---|
| empty (only white space counts as empty, as `BLANK` in `CommitTray.tsx`) | no | insert at once into the draft |
| non-empty, equal to the new text | any | no change |
| non-empty, other text | no | confirmation, Cancel focused; Replace writes the draft |
| any | yes | confirmation when the amend text is not equal; Replace writes the amend text, the draft stays |

Automatic template insert (FR-025) uses only the first row and never asks.

## 6. Commit review binding (service)

The 004 review token binds `{ snapshot, amend, options, push }`, with `options.fixup` included. A commit request whose `options` differ refuses with `STALE_REVIEW`. A fixup or squash run checks `--is-ancestor` again before Git starts.
