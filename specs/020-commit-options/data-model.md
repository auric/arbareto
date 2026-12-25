# Data Model: Commit Options

**Feature**: [spec.md](spec.md) | **Contracts**: [contracts/operations.md](contracts/operations.md)

No new service storage. Git is the authority for every value except the sign-off choice.

## 1. Commit options (renderer, per worktree)

| Field | Type | Lifetime | Source |
|---|---|---|---|
| `signoff` | boolean | per worktree (`worktreeKey`), persisted in `arbareto.signoff.v1` (research.md R10) | user |
| `author` | `{ name, email }` or null | window session, reset after a started commit (FR-002) | user, prefilled from `readCommitIdentity` Commit also uses a valid value that the user typed without Enter (T048, user decision 2026-12-21). |
| `authorText` | string | as `author` | the raw field text; `author` is set only when `validAuthor` passes |
| `fixup` | `{ kind, oid, shortId, subject, branch }` or null | window session, cleared at the commit end (see below), by Remove, by Amend, or by a branch switch | History menu |

State changes:

- Commit request sent and Git started (any terminal state, including `interrupted` and `unknown`) → `author = null`, `authorText = ""`. Amended 2026-12-25: `fixup = null` too, but `failed` and `canceled` keep the target (note of 2026-12-22 below).
- Refusal before the start (`STALE_REVIEW`, trust refused, `AMEND_PUSH_REFUSED`, `FIXUP_NOT_CONTAINED`, validation) → no change, except `FIXUP_NOT_CONTAINED` and a stale target, which clear `fixup` and show the reason.
- Amend checked → `fixup = null`. Fixup set → Amend unchecked; the amend text goes back to the draft rule of 004 FR-098.
- Amended (2026-12-22, T031): `branch` is the full ref of HEAD at the choice, or the commit ID of a detached HEAD. A HEAD with another value clears `fixup` and shows a notice. The check waits while a commit runs, because the commit itself moves a detached HEAD.
- Amended (2026-12-22, T031): an amend text that the user changed blocks both History items with a reason, so no typed text is lost.
- Amended (2026-12-22, T031): a failed `readFixupTarget` blocks both History items with a sentence and shows no error code.
- Amended (2026-12-22, T031): a fixup keeps the draft and the loaded template text, so an unchanged template still blocks the next normal commit.
- Amended (2026-12-22, T031): the last mode choice counts. A choice of another target, Remove, Amend, or a changed amend text before the commit run stops that commit with the stale text. A commit clears only its own target. `failed` and `canceled` keep the target, because no commit exists. `unknown` and `failed-with-effects` clear it and show a notice. An amend whose rewrite confirmation cannot show, because History or another worktree shows, stops. A notice then asks the user to select Commit again. Commit and Commit and push are unavailable while the Amend check loads. An amend text that changes during the commit run stays and belongs to the new commit. A notice shows only in the worktree of its commit.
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
- Amended (2026-12-25): the stored copy of a draft that equals `loadedText` is blank, so a restart brings back no untouched template. The automatic insert needs a completed read of the stored draft. `draft` false marks a template that went only into the amend text, so the draft shows no note.

## 5. Insert rule (picker and template)

| Message box | Amend checked | Action |
|---|---|---|
| empty (only white space counts as empty, as `BLANK` in `CommitTray.tsx`) | no | insert at once into the draft |
| non-empty, equal to the new text | any | no change |
| non-empty, other text | no | confirmation, Cancel focused; Replace writes the draft |
| any | yes | confirmation when the amend text is not equal; Replace writes the amend text, the draft stays |

Automatic template insert (FR-025) uses only the first row and never asks.
Amended (2026-12-25): the confirmation and the Earlier messages list belong to the worktree in which they opened. A worktree switch closes them and changes no draft.

## 6. Commit review binding (service)

The 004 review token binds `{ snapshot, amend, options }`, with `options.fixup` included. A commit request whose `options` differ refuses with `STALE_REVIEW`. A fixup or squash run checks `--is-ancestor` again before Git starts.
