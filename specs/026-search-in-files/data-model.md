# Data Model: Search in Files

**Feature**: `specs/026-search-in-files` | **Date**: 2026-12-10 | **Plan**: [plan.md](plan.md)

All shapes cross the service boundary as zod schemas in `src/contracts/operations.ts`. Byte strings cross in base64, as 014 data-model §1 states for `RepoPath` bytes.

## §1 SearchRequest

| Field | Type | Rule |
|---|---|---|
| `repositoryId` | registered repository ID | 001 rule |
| `repositoryGeneration` | number | gives `REPOSITORY_CHANGED` at acceptance when it is not the workspace generation (005 rule) |
| `scope` | `{kind: "commit", viewId, oid}` or `{kind: "workingTree"}` | the commit is a row of the view, else `UNKNOWN_TARGET` |
| `text` | string | 1 to 1,024 UTF-8 bytes; no U+000A, U+000D, or U+0000; fixed mode also refuses a backslash followed by `E` (spec FR-010) |
| `mode` | `"fixed"` or `"regex"` | `"regex"` refuses with `SEARCH_UNSUPPORTED` reason `regex` when the probe regex case failed |
| `matchCase` | boolean | false adds `-i` |
| `includeUntracked` | boolean | only with `workingTree`; with `commit` it gives `INVALID_REQUEST` |
| `probeOnly` | `true` | the payload is only `{probeOnly: true}`; the envelope keeps `repositoryId` and `repositoryGeneration`; the response is §5 |

Empty text fails the schema with `INVALID_REQUEST`. The other text refusals are the 002 code `UNSUPPORTED_FILTER_TEXT` with reason `length`, `line-break`, `nul`, or `quote-end` (002 FR-026, FR-028). Regex mode never gives `quote-end`.

## §2 Match and FileGroup

- `Match`: `{line: number ≥ 1, column: number ≥ 1, lineBytes: base64 (≤ 1,024 bytes), shortened: boolean}`.
- `FileGroup`: `{pathBytes: base64, pathText: string | null, matches: Match[]}`. `pathText` is null when the path is not valid UTF-8 (`TextDecoder` with `fatal: true`). Such a group cannot open a target (001 path reason).
- The service never merges two groups. Two records with the same path in two places of the stream give two groups. This keeps Git's order (research R2).

## §3 SearchResult

```
{
  searchId,
  scope,
  groups: FileGroup[],
  matchCount, fileCount,
  state: {kind: "complete"}
       | {kind: "limited", reason: "SEARCH_MATCHES" | "SEARCH_OUTPUT_BYTES" | "SEARCH_RESULT_BYTES"}
       | {kind: "noMatches"},
  stderrText: string | null   // ≤ 4 KiB, plain text, spec FR-016
}
```

A canceled search gives the 001 `CANCELED` outcome and no `SearchResult`. A failed search gives `GIT_FAILED` with `stderrText`, or `MALFORMED_GIT_OUTPUT`.

## §4 Bounds

| Name | Value | Source |
|---|---|---|
| `SEARCH_TEXT_BYTES` | 1,024 | 002 FR-026 |
| `SEARCH_MATCHES` | 10,000 | spec FR-014 |
| `SEARCH_OUTPUT_BYTES` | 64 MiB | spec FR-014 |
| `SEARCH_LINE_BYTES` | 1,024 | spec FR-014 |
| `SEARCH_STDERR_BYTES` | 4 KiB | spec FR-016 |
| `SEARCH_RESULT_BYTES` | 8 MiB, the encoded `groups` array | 005 `COMMIT_CHANGES_RESULT_BYTES` |
| `WORKING_FILE_BYTES` | 4 MiB | 014 FR-026 content bound |
| `WORKING_FILE_LINES` | 100,000 | 014 FR-026 |

Bound order for one search: (1) `SEARCH_OUTPUT_BYTES`, (2) `SEARCH_MATCHES`, (3) `SEARCH_RESULT_BYTES`. The first bound that a record breaks gives the reason. That record is not kept.

## §5 GrepProbeResult

`{installationId, fixed: "pass" | "fail", regex: "pass" | "fail" | "unknown"}`. One per Git installation per service session. `fixed: "fail"` refuses every search with `SEARCH_UNSUPPORTED` reason `matching`, as 002 does.
Changed 2026-12-25: `regex: "unknown"` means that the regex run did not complete. The service does not keep this answer (contract Δ3).

A WSL repository runs no probe yet. The probe and every search give `WSL_UNSUPPORTED` without a result value (contract Δ3, task T024).
Note 2026-12-24: T024 is built. A WSL repository runs the probe and the search. No request gives `WSL_UNSUPPORTED` now.

## §6 WorkingFileRequest and result

- Request: `{repositoryId, pathBytes, line, expectedLineBytes, shortened}`. The path passes the 014 `repoPathRefusal` check.
- Result: the content state `text`, `tooLarge` (above `WORKING_FILE_BYTES`), `tooManyLines`, `link` (the path is a link; no target read), or `missing`, plus `lineState: "same" | "changed" | "beyond"`. `"changed"` means the line bytes differ from `expectedLineBytes` (first 1,024 bytes when `shortened`). `"beyond"` means the file has fewer lines.
- Refusal: `WORKTREE_CHANGING` with `{reason: "size" | "digest"}` when the read bytes differ from the file facts (contract Δ2).

## §7 Renderer state

- `searchView`: `{scope, text, options, state: "idle" | "running" | "done" | "canceled" | "failed", result, selected: {group, match} | null}`.
- Options keep their values for the window session.
- A late response of an older `searchId` changes nothing.
