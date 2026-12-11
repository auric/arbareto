# Data Model: History Navigation

## §1 View options (renderer and service)

- `scope`: `all`, `current`, or `selected`.
- `refs`: the selected full ref names, in the order the user added them. Only with `selected`.
- `firstParent`: boolean. Default false.
- `missingRefs`: from the `openHistory` result. The chip tooltip marks them "(missing)".
- Lifetime: one window session. A switch of any field starts a new view (002 FR-049 rule).
- Decision 2026-12-11: a repository open or close sets `scope` to `all` and empties `refs`. Refs are facts of one repository. This replaces the window-session lifetime for `scope` and `refs`. `firstParent` keeps the window-session lifetime.
- Transitions: "Show only this branch's history" sets `selected` with one ref. "Add to shown history" appends a ref. "Remove from shown history" removes it; an empty list sets `all`. The chip ✕ sets `all`. "Current branch only" sets `current`.

## §2 Filter fields (renderer)

- `author`, `committer`: strings, empty means absent.
- `from`, `to`: local calendar dates `YYYY-MM-DD` or absent.
- Derived payload: `since` = seconds of local 00:00:00 on `from`, or 0 when that is below 0; `until` = seconds of local 23:59:59 on `to` (research.md R4).
- Validity: `from` after `to` refuses (FR-033). A date outside 1970-01-01 to 9999-12-31 refuses.
- Decision 2026-12-11: a date outside 1970-01-01 to 9999-12-31 gives the renderer reason `date-bounds` (contract Δ6) and the plan.md text "The date must lie between 1970-01-01 and 9999-12-31.". `until` clamps to `HISTORY_DATE_MAX_SECONDS`, as `since` clamps to 0. So 9999-12-31 west of UTC is not refused.
- Decision 2026-12-11: a changed filter text with active fields stops the search and keeps the fields. Enter runs the fields with the new text, or alone with an empty text (FR-036).
- The fields, the 002 text, and the 014 paths form one search. The search mode is the 002 mode.

## §3 Navigation list (renderer)

- `entries`: up to 100 items `{oid, step: boolean}`. `step` is true when a step key made the selection (Up, Down, Page Up, Page Down, Home).
- Only user selections call `select` (spec FR-021). The store's own selections (view open, Refresh keep or fallback, mode-switch move, kept selection of a switch) do not.
- `position`: the index of the current entry, or -1 when the list is empty.
- `select(oid, step)`: no change when `oid` equals the current entry. When `step` and the current entry has `step`, replace the current entry. Otherwise remove the entries after `position`, append, drop the oldest above 100, and point `position` at the new entry.
- `back()`: `position - 1` when above 0. `forward()`: `position + 1` when below the last index.
- `clear()`: on repository close or switch.

## §4 Find text (renderer)

- `text`: up to 256 UTF-16 code units.
- `run`: idle, searching (with `operationId`), found, or none (with `searched` and `complete`).
- Cleared by Escape, a non-character key other than Backspace, Alt+Up, and Alt+Down, a pointer selection, and focus leaving the list.

## §5 Service view state (additions to 002 data-model §2)

- `firstParent`: boolean. When it is true, the topology marks only the first parent as pending and as a graph parent. The other parents of each row go to a side list for the row and details reads (research.md R2).
- `selectedRefs` and `missingRefs`: for `selected` views.
- Probe state: the date probe answer lives only for the search of one view, as the 002 matching probe does.

## §6 Go to state (renderer)

- `text`: the field text, kept after a refusal.
- `state`: idle, resolving (with `operationId`), refused (with code and reason), or resolved (then `revealOid` runs and the popover closes).
- Notice: `{oid, causes: ("scope" | "firstParent" | "filter")[] , limit: boolean}` for FR-014 and FR-024.
