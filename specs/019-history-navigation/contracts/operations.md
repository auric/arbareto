# Contract changes: History Navigation

This file states the changes to the 001 and 002 operation contracts. Rules that this file does not change stay as 002 `contracts/operations.md` and 014 `contracts/operations.md` state them.

## Δ1 `openHistory`

- Payload: `{scope: "all" | "current", firstParent: boolean}` or `{scope: "selected", refs: string[], firstParent: boolean}`. An absent `firstParent` is false, so the 002 payload stays valid.
- `refs`: 1 to 10,000 items (the 002 ref listing bound). Each item is well-formed UTF-8, 1 to 1,024 bytes, without NUL, and starts with `refs/heads/`, `refs/remotes/`, or `refs/tags/`. Items are unique. The service refuses a bad item with `INVALID_REQUEST` before any Git process.
- Capture: the 002 steps. For `selected`, the start points are the unique `commitId` values of the FR-047 records whose name equals an item of `refs`, in ascending lowercase hex. No HEAD OID is added.
- Result: the 002 result plus `firstParent` and `missingRefs: string[]`, the items without an equal record, in payload order. `missingRefs` is empty for the other scopes.
- With `firstParent: true`, every load step runs `historyLoadArgs` with `--first-parent` after `--date-order`. The topology marks only the first parent of a row as pending and as a graph parent, and keeps the other parents in a side list (research.md R2). The re-read compare uses the full parent list. Row and details reads give the full parent list.

## Δ2 `searchHistory`

- Payload: `{viewId, text?, paths?, author?, committer?, since?, until?}`. At least one of them is present. `since` and `until` are integers in seconds, 0 to 253,402,300,799. The renderer sends 0 for a start bound below 0 (research.md R4).
- The service refuses before any Git process:
  - `author` and `committer` by the 002 text checks, with the field name in the refusal: `UNSUPPORTED_FILTER_TEXT` reasons `length`, `line-break`, `nul`, and `quote-end`, plus `field: "author" | "committer"`.
  - `since` above `until`: `UNSUPPORTED_FILTER_TEXT` reason `date-range`.
- The matching probe runs when `text`, `author`, or `committer` is present. The date probe (Δ4) runs when `since` or `until` is present.
- WSL (changed 2026-12-24, T022): the header runs use the 002 script `matchingProbe`. All runs of one frame have the same item count, so the header probe sends two frames. The first frame holds the five runs with one field. The second frame holds the two runs with two fields.
- Command, in this item order: `--no-lazy-fetch --no-optional-locks --literal-pathspecs`, then `-c i18n.logOutputEncoding=UTF-8` when text, author, or committer is present, then `rev-list --date-order`, then `--first-parent` when the view has it, then `--fixed-strings --regexp-ignore-case` when text, author, or committer is present, then `--grep=<text>`, `--author=<author>`, `--committer=<committer>`, `--since-as-filter=@<since> +0000`, and `--until=@<until> +0000` for each present field, then `--stdin`, then `-- <p>…` with paths.
- Merge: without `paths`, `since`, and `until`, the 002 ordered merge. With `paths`, `since`, or `until`, the 014 unordered merge (research.md R3 "Order with dates").
- The reduced graph of a first-parent view uses the first parent of each row only.

## Δ3 `resolveRevision` (new)

- Payload: `{text: string}`. Target: the repository. It takes one read slot. Trust gate class `reads`.
- The service refuses before any Git process: text that is not well-formed UTF-8, empty, or above 1,024 bytes gives `INVALID_REVISION_TEXT` reason `length`; U+000A or U+000D gives reason `line-break`; U+0000 gives reason `nul`.
- Command, step 1: `--no-lazy-fetch --no-optional-locks rev-parse --verify -q --end-of-options <text>`. Step 2: `--no-lazy-fetch --no-optional-locks rev-parse --verify -q --end-of-options <oid>^{commit}`, with `<oid>` the exact step 1 ID. Each step: policy `read`, deadline 30,000 ms, output bound 1 KiB.
- Result: each step must exit 0 with exactly one line that holds one object ID of the repository object format. A non-zero exit of either step gives `REVISION_NOT_RESOLVED`; step 2 runs only after step 1 exits 0. Exit 0 of step 1 with exactly `^<object ID>` and one LF is an exclusion (gitrevisions(7)) and gives `REVISION_NOT_RESOLVED`. Exit 0 with other output gives `MALFORMED_GIT_OUTPUT`. The result `{oid}` is the step 2 ID.
- The result carries no view binding. The renderer then reads the row through `readHistoryRows` with `at: {oid}`.

## Δ4 Date probe

- It runs before the first date search of each view, in its own new probe repository folder, built by the 002 probe steps (`init --bare -q --template= --object-format=sha1`, then `fast-import`). The folder goes after the probe.
- Import: three commits with committer times T-1, T, and T+1 for T = 1,700,000,000, and author times 1,000,000,000.
- Checks: `rev-list --since-as-filter=@T +0000 --all` gives exactly the T and T+1 commits. `rev-list --until=@T +0000 --all` gives exactly the T-1 and T commits.
- Any other result, or a non-zero exit, ends the search with `DATE_FILTER_UNSUPPORTED`. The view stays fresh.
- WSL (changed 2026-12-24, T022): one `run` frame with the 002 script `matchingProbe`, the date stream as `input`, and the two date runs. No separate `dateProbe` script exists, because the steps are equal.

## Δ5 `findHistoryRow` (new)

- Payload: `{viewId, mode: "full" | "filter", searchId?, prefix: string, from: number, direction: "down" | "up"}`.
- `prefix`: 1 to 256 UTF-16 code units, without NUL and line breaks. `from`: a row index below the loaded row count of the list. A `from` at or above that count gives `INVALID_REQUEST` before the operation starts and before any Git process.
- The service reads the subjects of the loaded rows from `from` in the direction, in pages of 1,024 rows, through the 002 row text read. It continues from the other end and stops before `from`.
- Match: `subject.toLowerCase().startsWith(prefix.toLowerCase())`. A row above `HISTORY_COMMIT_OBJECT_BYTES` has no subject (the 002 `textLimit` row), so it never matches. It counts in `searched`.
- Result: `{target: "found", row, wrapped: boolean}` or `{target: "none", searched, complete}`. `searched` is the count of rows read. `complete` is the 002 complete flag of the list.
- It is a cancellable operation with progress phase `history-find` and the counter `searched`. Deadline 120,000 ms. A newer `findHistoryRow` of the view cancels the older one.
- A stale view, an ended `searchId`, or a closed view gives the 002 codes.

## Δ6 Codes and limits

- New codes: `REVISION_NOT_RESOLVED`, `INVALID_REVISION_TEXT`, `DATE_FILTER_UNSUPPORTED`.
- New code 2026-12-16: `WSL_UNSUPPORTED`, with the empty result value `{}`, as `DATE_FILTER_UNSUPPORTED`. A WSL repository gave it for an operation without a WSL probe script (Δ2, Δ4). Since 2026-12-24 (T022, 026 T024), no operation gives it. The code stays in the contract.
- New progress phase: `history-find`, counter `searched` (Δ5).
- New `UNSUPPORTED_FILTER_TEXT` reason: `date-range`. New refusal field: `field`.
- Decision 2026-12-11: the renderer reason `date-bounds` marks a date outside 1970-01-01 to 9999-12-31. The renderer refuses before any request, so the service never sends it, and the schema enum does not hold it. Its text is the plan.md "Texts" line "The date must lie between 1970-01-01 and 9999-12-31.".
- New limits: `HISTORY_REVISION_TEXT_BYTES` 1,024, `HISTORY_FIND_PREFIX_UNITS` 256, `HISTORY_FIND_PAGE_ROWS` 1,024, `HISTORY_NAVIGATION_ENTRIES` 100 (renderer only), `HISTORY_DATE_MAX_SECONDS` 253,402,300,799.
- Both new operations get a Tauri command and a schema in `src/contracts/schemas/`, as 002 Δ1 states.
