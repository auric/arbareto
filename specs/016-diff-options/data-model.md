# Data Model: Diff View Options and Comparisons

**Feature**: `specs/016-diff-options` | **Plan**: [plan.md](plan.md) | **Contract**: [contracts/operations.md](contracts/operations.md)

## 1. Diff view (renderer to service)

| Field | Type | Rule |
|---|---|---|
| `whitespace` | `"all" \| "eol" \| "change" \| "ignore-all"` | `"all"` is the default. Maps to research.md R2. |
| `context` | integer 0 to 20,000 | 3 is the default. 20,000 is `CANONICAL_DIFF_LINES`. |
| `words` | boolean | `false` is the default. |

- The default view is `{whitespace: "all", context: 3, words: false}`. `isDefaultView` checks the three fields.
- An absent `view` in a request means the default view, so old requests keep their meaning.

## 2. Diff view preference (renderer, stored)

`Preferences.diffView = {whitespace, context, entireFile, words}`.

- `entireFile: true` sends `context: 20000`. The stored `context` keeps the toolbar count for the next "off".
- A stored value out of range or of the wrong type gives the field default, as `PANE_BOUNDS` does for panes.
- One value for all repositories and all diff views (spec FR-016).

## 3. Retained comparison (changes 001 data-model comparison and 005 retained listing)

- The retained Commit view comparison gains `view`. The existing `support` field stays unchanged, because the renderer uses it to show the 001 limitation text. The action admits check `isDefaultView(view)` separately and refuse with `UNSUPPORTED_COMPARISON` reason `view-options`. The display still shows the hunks.
- A `readCommitFile` result gains `view`. The 012 revert and cherry-pick admits read it.

## 4. Diff content forms (service to renderer)

- `lines` (existing): hunks of lines with old and new numbers.
- `words` (new): hunks with `oldStart`, `oldCount`, `newStart`, `newCount`, and rows. A row is a list of segments `{kind: "same" | "removed" | "added", text}`. Rows have no line numbers.
- Segment `text` is a lossy UTF-8 decode: an invalid byte becomes U+FFFD. The base64 `patch` keeps the exact bytes.
- `whitespace-only` (new state): no hunk. Shown with the WS_EMPTY text.

## 5. Comparison side

| Kind | Fields | Side |
|---|---|---|
| `commit` | `oid` | left or right |
| `branch` | `ref` (full name, `refs/heads/…` or `refs/remotes/…`) | left or right |
| `head` | none | left only |
| `working-tree` | none | right only |

The service resolves each side to a commit ID and a subject. The result names the resolved IDs.

## 6. Comparison listing (service, per History view)

- `changesId`, `left {oid, subject}`, `right {oid, subject} | {workingTree: true}`, the 005 entries, and the 005 completeness.
- Two commits: the 005 retained listing with `base = left.oid` and `oid = right.oid`.
- Working tree: the listing only. It holds no file (changed 2026-12-11, option C2: no private index). A new comparison or a view close removes the old listing.
- At most one comparison listing per History view, beside the 005 commit listing.
- State `same-commit`: no entries.

## 7. Comparison mark (renderer, not stored)

- `{repositoryId, viewId, oid}`. One per repository view. Ends with the view.

## 8. Comparison view state (renderer)

- `idle` → `reading` (Cancel) → `shown` | `same-commit` | `refused {code, reason}` | `failed`.
- Cancel in `reading` gives `stopped`, with the text CMP_CANCELED (plan.md D9, approved 2026-12-11). Refresh leaves `stopped` for `reading`.
- `shown` with no entries states CMP_EMPTY; a list at its bound states CMP_LIMIT (approved 2026-12-11).
- `shown` → `reading` on Swap sides, on Refresh, and, for the working tree, on each status change.
- Selecting a History row or Close comparison returns to the commit details.
