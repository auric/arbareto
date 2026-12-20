# Contract Deltas: Search in Files

**Feature**: `specs/026-search-in-files` | **Date**: 2026-12-10 | **Base**: the 001 contract and the deltas of 002, 005, and 014.

This file lists only deltas. The shapes are in [data-model.md](../data-model.md).

## Δ1 New operation `searchFiles`

- Kind: read. It takes one 001 read slot. It supports Cancel and the 001 read deadline.
- Request: data-model §1. The service validates every field before any Git process.
- Steps:
  1. Validate. A refusal starts no process.
  2. Run the grep probe when this Git installation has no result in this session (Δ3).
  3. For `workingTree`: require the 001 trust approval of the `reads` class (`trust.ts`). Missing approval gives the 001 trust refusal and starts no process.
  4. Run the argv of research R2 with `LC_ALL=C.UTF-8`.
  5. Parse each record (research R2). Keep records under the bounds of data-model §4.
  6. Decide the outcome by research R4.
- Response: `SearchResult` (data-model §3).
- Errors: `INVALID_REQUEST`, `REPOSITORY_CHANGED`, `UNKNOWN_TARGET`, `UNSUPPORTED_FILTER_TEXT`, `SEARCH_UNSUPPORTED` (reason `matching` or `regex`), `WSL_UNSUPPORTED` (Δ3), `GIT_FAILED`, `MALFORMED_GIT_OUTPUT`, `CANCELED`, and the 001 trust and WSL errors.

## Δ2 New operation `readWorkingFile`

- Kind: read. It reads the bytes of one working file under the 014 content bounds (data-model §6). It makes no binary decision: Git already searched the file as text with `-I`. A NUL byte shows as the replacement character.
- It resolves the path inside the work tree through the 001 path rules. A path that leaves the work tree, or a link, gives the 014 link state and reads no target file.
- WSL repositories read through the 001 WSL file route (`wsl-files.ts`), not through a UNC whole-file read.
- It runs no Git process.
- The read bytes must equal the no-follow file facts: the same size, and the same SHA-256 digest up to 1 MiB (`TRUST_DIGEST_FILE_BYTES`). A difference gives `WORKTREE_CHANGING` with the reason `size` or `digest`.

## Δ3 Grep probe

- The probe imports one commit into an empty bare repository through `fast-import`, as the 002 matching probe does (`src/contracts/matching-probe.ts`). The commit holds one file `probe.txt` with fixed lines.
- Fixed runs: `-F -i` with each pattern of `MATCHING_PROBE_GREPS` (002), lower and upper case, plus `SS` that must not match `ß`. Each run compares the exact records with the contract records.
- Regex run: `-P -i -e 'вИпр.вл'` must give the record of the line "Виправлення".
- `searchFiles` with the payload `{probeOnly: true}` runs only steps 1 and 2 of Δ1 and returns data-model §5. The view sends it when it opens.
- Result: data-model §5. A mismatch, or any exit other than research R4 allows, gives `fail` for that part.
- WSL has no probe route until the `grepProbe` shell script exists (plan D4, task T024). Until then, a WSL search and a WSL `probeOnly` request refuse with `WSL_UNSUPPORTED`, without a result value (decision 2026-12-16). Feature 019 defines the code.

## Δ4 `readTree` and the content view

- `readTree {viewId, oid, reveal}` is unchanged. The renderer adds `line` to its own reveal state, scrolls the content to that line, and marks it. The service needs no change.

## Δ5 `readBlame`

- The renderer adds an optional `line` for the first scroll position. The service needs no change.

## Contract gaps

- No Git signal reports PCRE2 (research R3).
- Exit 1 for "no match" comes from `builtin/grep.c`, not from the documentation (research R4).
- Read problems during a search show only as stderr text (research R4).
- A WSL search refuses with `WSL_UNSUPPORTED` until the `grepProbe` shell script exists (Δ3, task T024).
- The facts give no digest above 1 MiB. A working file from 1 MiB to 4 MiB gets the size check only (Δ2).
