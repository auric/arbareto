# Implementation Plan: File History and File Tree

**Branch**: `014-file-history-tree` | **Date**: 2026-11-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/014-file-history-tree/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: pending (task T005). Every text of D9 and the defaults of spec.md wait for the user's mockup review.

## Summary

The History file-list menu gets three read-only items. "Filter file in grid" (F) and "File history" (H) add a path filter to the existing 002 `searchHistory` mechanism. They do not add a second history view. "Show in File tree" (T) adds a "File tree" tab to the 005 changed-files region. It lists the commit tree folder by folder and shows the raw blob of the selected file.

Five facts drive the design (research R2, R3):
- `--follow` breaks the graph: no prune, no parent rewrite, one path only, and porcelain log only. So renames continue through an explicit "Add <old> to the filter" action (main-session decision 1).
- Git's default simplification gives the commit set of `git log -- <path>`. `--full-history` gives 2 to 4 times the rows, mostly merges (main-session decision 2).
- Default simplification drops parent edges of a TREESAME merge. So the match stream need not follow the full-history order, and the 002 order rule would make the view stale. Path searches use an unordered merge (D3).
- The 002 reduced graph needs only the match state of each row. The topology keeps the real Git parents, so the 005 diff base and the 012 parent stay correct.
- `ls-tree -z -l <tree-oid>` gives one folder with sizes. The 005 blame steps already read a blob without filters.

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun `1.4.4` (exact, `packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package and no new crate. Git commands only: `rev-list` with a pathspec, `ls-tree -z -l`, `diff --numstat`, and `cat-file blob`.

**Storage**: None. Every 014 step reads. The service retains one tree per view and the search state of 002.

**Testing**: Bun tests in real disposable repositories with Git oracles (`tests/git`). Contract and DOM tests (`tests/contracts`, `tests/vectors`). A local `cargo check` for the schema export. Packaged tests through the 012 app-folder override (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: The budgets in "Budgets" below. They are proposals. Fix them before measuring (constitution VII, task T038).

**Constraints**: No 014 step loads the index, writes a file, or runs a repository program. The renderer sends a view ID, row OIDs, and path text that the service validates. No file content enters a log (spec FR-037).

**Scale/Scope**: At most 32 paths per filter. At most 100,000 tree entries retained per view. History scale as 002: 1,000,000 commits.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.0.1 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-10-24", before research and again after Phase 1.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Every 014 operation reads. No index load, no ref change, no file write. | Pass |
| II. TypeScript/Bun | The path search, the tree reads, and the UI are TypeScript. Rust adds two thin command wrappers (D7). | Pass |
| III. Validated boundaries | `searchHistory` gains bounded `paths`. Two new read operations with zod schemas (contract Δ3). The service validates every path before any Git process (D2). Every read has a bound, a deadline, and Cancel. | Pass |
| IV. Real Git verification | Every story test compares with `git rev-list` or `git log -- <path>`, `git ls-tree`, and `git cat-file blob` in real disposable repositories (D8). | Pass |
| V. Untrusted repositories | Global `--literal-pathspecs`, then `--`, then the paths. Raw blob reads with no `--filters`, so no smudge or process driver runs. Names show as plain text. | Pass, note N-1 |
| VI. Platform evidence | Packaged Windows tests through an app-folder copy, so the installed 0.1.5 package stays (WP7). WSL tests on `Ubuntu-26.04` (WP8). Each unverified item of research R5 has a probe task. | Pass |
| VII. Accessible and measured | Every control has a label, a tooltip with its key, an accessible name, and visible focus. The tree is one Tab stop with roving focus. The budgets are proposals until T038. | Pass, after T038 |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/014-file-history-tree`. The contract lists only deltas. Earlier specs get "Superseded in part by 014" notes (D10). | Pass |

Notes from the second check:
- **N-1 (V, environment)**: `git-environment.json` does not remove `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`, `GIT_ICASE_PATHSPECS`, and `GIT_LITERAL_PATHSPECS`. A value from the user's environment can change the meaning of a path or fail a read. Task T010 probes the effect. Task T012 removes the variables when the probe confirms it (main-session decision 6).
- **N-2 (Delivery Gates)**: correctness oracles (SC-001 to SC-006), the trust boundary (no repository program, spec FR-002), accessibility (SC-008), budgets (SC-007), and platform qualification (WP7, WP8) are defined here. Task T042 is the independent review.

No violation, so Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/014-file-history-tree/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/operations.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/contracts/        envelope.ts, operations.ts, limits.ts, errors.ts, schemas/, git-environment.json (WP1, T012)
src/git-service/      commands.ts, history-search.ts, history-view.ts (WP2); commit-tree.ts (new), blame.ts, session.ts (WP3)
src-tauri/src/        ipc.rs, lib.rs; src-tauri/build.rs, src-tauri/capabilities/main.json (WP4)
src/frontend/         history/TreeBrowser.tsx (new), history/TreeFileView.tsx (new), state/commit-tree.ts (new) (WP5)
src/frontend/         state/history-view.ts, history/HistoryList.tsx, history/HistoryFilter.tsx, history/CommitChanges.tsx, keyboard/shortcuts.ts, app/Workbench.tsx, bridge.ts (WP6)
tests/contracts/      history-path-contract.test.ts, file-tree-contract.test.ts (WP1); file-tree-browser.test.tsx (WP5); history-path-menu.test.tsx, shortcuts-014.test.ts, history-path-filter.test.tsx, history-sticky-file.test.tsx, commit-tree-tab.test.tsx (WP6)
tests/git/            history-path-facts.test.ts, history-path.test.ts, history-path-argv.test.ts, history-fixtures.ts (WP2); commit-tree.test.ts (WP3)
tests/windows/        history-path-packaged.test.ts, file-tree-packaged.test.ts, history-path-perf.test.ts, file-tree-perf.test.ts (WP7)
tests/wsl/            history-path-wsl.test.ts, file-tree-wsl.test.ts (WP8)
```

**Structure Decision**: The existing layout stays. One new service module (`commit-tree.ts`), two new components, and one new renderer state module.

## Design

### Steps (riskiest proof first)

1. WP2 builds the order-break fixture and the unordered merge first. The 002 git suites stay the gate.
2. WP3 proves the tree listings and the raw content against `ls-tree` and `cat-file blob`.
3. WP5 and WP6 build the UI after the mockup review (T005), after 012 WP5 and 013 WP5a.

### D1 Path search (spec FR-006 to FR-016)

- `searchHistory` payload: `{viewId, text?, paths?}` with at least one field (contract Δ3). The result is unchanged. Policy `search`.
- Command: `--no-lazy-fetch --no-optional-locks --literal-pathspecs [-c i18n.logOutputEncoding=UTF-8] rev-list --date-order [--fixed-strings --regexp-ignore-case --grep=<text>] --stdin -- <path>…` (contract Δ3). The `-c` and grep items come only with text. Start points go on stdin, as today.
- No `--follow`, no `--parents`, no `--full-history`, and no `--simplify-merges` (research R2).
- The View field is `filterPaths`, because `View.paths` already holds the shallow and graft paths (`src/git-service/history-view.ts`).
- The matching probe runs only when text is present (`history-view.ts`, the `probes` map near line 539).
- A nonzero exit takes the `failedRead` path (`history-view.ts`, near line 346 and its use near line 682). A treeless partial clone gives `OBJECT_MISSING` with the remedy.
- Refresh and a scope switch keep `filterPaths` in the renderer view state (`src/frontend/state/history-view.ts`).

### D2 Path safety (spec FR-003 to FR-005)

- `READ_OPTIONS` (`commands.ts:7`) already holds `--literal-pathspecs`. Then `--`, then the paths as argv items.
- The renderer sends UTF-8 text. The service refuses, before any Git process: an empty path, a leading or trailing `/`, an empty, `.`, or `..` component, a NUL, and a repeated path.
- Bounds: at most 32 paths (`HISTORY_FILTER_PATHS`), 4,096 bytes each, 16,384 bytes in total (`HISTORY_FILTER_PATH_BYTES`). The total keeps the argv below `WINDOWS_COMMAND_LINE_UNITS` 32,767 (`limits.ts:111`).
- A non-UTF-8 row path makes the item unavailable with the 001 `path` reason, as `CommitChanges.tsx` does for `PATH_TEXT`.
- A folder row gives a folder pathspec, which matches its subtree. Matching is byte-exact.
- Environment gap: N-1 above, tasks T010 and T012.

### D3 Unordered merge (spec FR-011, FR-012, FR-015)

- `SearchMerge` (`history-search.ts:66`) gets an unordered mode for any search with paths.
- Each match sets a flag in a `Uint8Array` indexed by topology ID. `topology.intern` (`history-topology.ts:163`) already admits match IDs. The JS `Set` at `history-search.ts:73` is not used in this mode.
- A repeated OID gives `MALFORMED_GIT_OUTPUT`.
- `known` stays 0 until the stream ends. After the end, `advance` steps every served row with `flag[idOf(row)]`.
- When the search-owned load completes, every flagged ID must be a row. Otherwise the search fails with `HISTORY_CHANGED` reason `order`, as the ordered mode does (`history-view.ts`, `orderBroken`).
- Cost: rows and the final count show only after Git's path walk ends. Until then the renderer shows the searching state, never the FR-013 text.
- The edges come from the existing reduced graph (002 FR-033, FR-034) over the real parents. Never from `rev-list --parents -- <path>`.

### D4 File history, sticky file, and rename notice (spec FR-017 to FR-021)

- H sets `filterPaths` to the row path, plus `oldPathBytes` of a rename row, and keeps commit B selected.
- When B is not in the set, 002 FR-042 moves the selection. The renderer shows the FR-018 notice.
- Sticky file: while `filterPaths` is non-empty, the file list selects the first entry whose path or old path is in the set (`CommitChanges.tsx`, the first-file rule near line 188).
- Rename notice: the 005 listing already holds `diff-tree -z -M -l1000` records (`commands.ts`, the commit changes arguments). A record with the new path in the set and the old path outside gives the notice. No extra Git read. The chain stops at 32 paths.

### D5 File tree (spec FR-022 to FR-030)

- Tab strip "Changed files (n) | File tree" inside the changed-files region. The right region shows the diff or the content. There is no new F6 section. It reuses the `changedFiles` and `historyDiff` sections of `CommitChanges.tsx`.
- Listing: the root runs `ls-tree -z -l <commit-oid>`. Each folder runs `ls-tree -z -l <tree-oid>`, with the tree OID from the parent record. No pathspec.
- Record: `<mode> SP <type> SP <oid> SP <%7s size> TAB <name> NUL`. Generalize `treeRecord` (`blame.ts:68`).
- Accept `040000 tree`, `100644 blob`, `100755 blob`, `120000 blob` (link), and `160000 commit` (submodule). Anything else, or a `/` in a name, gives `MALFORMED_GIT_OUTPUT`.
- Sort: folders first, then `compareNames` (`src/contracts/tree-order.ts:11`, 005 FR-015).
- T from the row menu: `readTree {viewId, oid, reveal: path}`. The service lists the root and each ancestor in one request: depth + 1 processes, at most 64 levels. The renderer then expands, selects, scrolls to, and focuses the entry.
- Content: blame steps 2 and 3 (`blame.ts` `blobOf`, `commands.ts:294` `blobArgs`). The size comes from the record. Above 4 MiB the service refuses with no read. Binary: `diff --numstat --no-textconv --no-ext-diff` against the empty tree. Read: `cat-file blob <oid>`, raw, with no `--filters`. Smudge and process drivers are repository programs (005 FR-003). This also matches the History diff.
- A link shows its target as text. A submodule shows "Submodule at <short id>" and reads nothing. A binary file shows a notice.
- Lines are plain, selectable, and virtualized, as `BlameView.tsx` renders them.
- "Blame" opens the 005 `BlameView` with the source `{treeId, folderId, record}`.
- Focus: one Tab stop with roving focus, the `FileTree` pattern of `CommitChanges.tsx`. Both panes scroll on their own. The splitter stays.
- Bounds: each folder listing at most 100,000 records and 32 MiB (`STATUS_LISTING_*`). Retained: one commit per view, at most 100,000 records in total (`FILE_TREE_RETAINED_RECORDS`). Reveal depth 64 (`FILE_TREE_REVEAL_DEPTH`). Over a bound: `OUTPUT_LIMIT` with the limit name as reason.

### D6 Contracts

Contract Δ1 to Δ10 and data-model §1 to §8. Limits: `HISTORY_FILTER_PATHS` 32, `HISTORY_FILTER_PATH_BYTES` 16,384, `FILE_TREE_RETAINED_RECORDS` 100,000, `FILE_TREE_REVEAL_DEPTH` 64. Reused: `STATUS_LISTING_*`, `COMMIT_CHANGES_RESULT_BYTES`, `BLAME_FILE_*`.

### D7 Rust shell

Two `#[tauri::command]` wrappers on the `read_blame` pattern: `src-tauri/src/ipc.rs`, `src-tauri/src/lib.rs`, `src-tauri/build.rs`, and `src-tauri/capabilities/main.json`. The schema export regenerates `renderer-envelope.schema.json`, which `build.rs` reads, so run a local `cargo check`. The argv gate in `process_requests.rs` does not change.

### D8 Tests and oracles

- `tests/git/history-path.test.ts`: the match set equals `rev-list` with the same flags. The edges equal the 002 FR-033 rule from the full `rev-list --parents`. Text plus path. Commit-graph on and off. Fixtures: the order-break topology (a kept side ref merged with `-s ours`, a side tip dated at or after the merge, a path commit between them); `git mv` renames; the names `a*b[1].txt`, `:(glob)x`, and `-x`; `A.txt` beside `a.txt`; a non-UTF-8 name; a folder; a shallow clone; a treeless partial clone.
- `tests/git/history-path-argv.test.ts`: no `--follow` and no `--parents` in path searches; `--literal-pathspecs` present; `--` before the paths.
- `tests/git/commit-tree.test.ts`: listings equal `ls-tree`; content equals `cat-file blob`; a smudge-filter fixture proves that no filter runs; the binary attribute, a link, a submodule, the size bound, the retained bound.
- Contract tests: vectors for 33 paths, `..`, a leading `/`, NUL, the total bytes; the tree results; `BlameTreeFile`.
- DOM tests: the H, F, and T items with keys and reasons; the chip and Ctrl+Shift+H; AND with the message text; the sticky file and the rename notice; the searching state; File tree roving focus, lazy expansion, the T reveal, the content states, Blame from the tree; H, F, and T only inside `commitFileList` (004 FR-087); the Working directory and Index rows above a path-filtered list.
- Packaged tests through the 012 app-folder override, never the installed 0.1.5 package. UIA and CDP. WebView2 delivery of Ctrl+Shift+H. Budgets and memory.
- WSL: the same oracles on `Ubuntu-26.04`.

Control mutations (one per verification run; each must turn its suite red):
1. Restore the ordered rule for path searches (T020).
2. Drop `--literal-pathspecs` from the path search (T020).
3. Add `--filters` to the content read (T025).
4. Sort files before folders (T030).
5. Use the first file instead of the sticky file (T036).
6. Remove the probe skip for path-only searches (T020).
7. Contract mutation: raise the `paths` maximum to 33 (T009). WP4 adds a capability mutation (T027).

### D9 Texts (proposals, pending T005)

| Place | Text |
|---|---|
| Menu items | "Show in File tree" (T), "Filter file in grid" (F), "Filter <n> files in grid" (F), "File history" (H) |
| Chip | "File: <path> ✕"; "Files: <n> ✕" with a tooltip that lists the paths |
| Clear | "Show all files" (Ctrl+Shift+H) |
| Searching state | "Searching the history of the selected files…" |
| No match | "No commit changes the selected files."; with text: "No commit changes the selected files with a message that contains the text." |
| Moved selection | "<short ID> is not in the simplified history of this file. Arbareto selected the next commit that changes it." ("these files" for several paths) |
| Rename notice | "Renamed from <old>" and the button "Add <old> to the filter" |
| Limit | "A filter holds at most 32 paths." |
| Tabs | "Changed files (<n>)", "File tree" |
| T unavailable | "This file is not in this commit." |
| Path missing | "<path> is not in this commit." |
| Content | "Submodule at <short ID>"; "Binary file. Arbareto shows no content."; "This file is larger than 4 MiB. Arbareto shows no content."; "This file has more than 100,000 lines. Arbareto shows no content." |
| Tree limit | "This folder holds more entries than Arbareto shows." |

### D10 Earlier spec lines and docs

The WP0 doc pass (T002 to T004) appends "Superseded in part by 014 (2026-11-25): …" at the end of each cited line, after any 012 or 013 note. It changes no test file. Line numbers are as of commit 1d1090e9.
- 002: `spec.md:133`, `:183` (FR-027), `:185` (FR-029), `:192` to `:194` (FR-033 to FR-035), `:201` (FR-039); `contracts/operations.md:117` (Δ3 `searchHistory`); `data-model.md:7` (§1, `filterPaths`) and `:112` (§6).
- 005: `spec.md:338`, `:382` (FR-005), `:384` (FR-007), `:448` (FR-053); `contracts/operations.md:56` (Δ3 `readBlame` source) and `:214` (Δ5 limits); `data-model.md:116` (§10, the tree blame source).
- 004: `spec.md:582` (FR-118).
- 012: `spec.md:238` (FR-022), `:289` (FR-045); `plan.md:171` (D10 key scope) and `:215` (D12 menu groups).
- 013: the group 2 "reserved, not rendered" line, in the 013 documents. Its location is not fixed yet. Task T004 waits for the 013 merge and blocks only WP6.
- Deviation from design G: G places the 012 fallback group "after Copy path". The 012 documents at 1d1090e9 hold no "Copy path" item, so the fallback group sits before the 012 destructive group.
- `docs/project-brief.md:54`.

### Invariants

1. The topology parents are Git parents. Never replace them.
2. A search loads the whole view inside its own operation (002 contracts/operations.md:138).
3. The reduced graph needs only each row's match state.
4. The 005 listing holds the rename records (`-M -l1000`).
5. No 014 step loads the index or runs a repository program.
6. The shell admits the new arrays unchanged.

## Budgets

Proposals: fix before measuring. The user fixes them in task T038 (constitution VII). They become SC-007 values only after T038.

Fixture gap: the 002 large fixtures touch a file only in commit 1 (`tests/git/history-fixtures.ts:466`). WP2 adds H200KP and H1MP: each commit changes one file in a two-level tree, plus a "hot" file every 200th commit. H1MP has 1,000,000 commits and is built on demand. H200K and H1M stay.

| ID | Budget | Proposal |
| --- | --- | --- |
| B1 | F or H final count on H200KP | Git's own `rev-list` time with the same paths, plus max(10%, 500 ms) (the 002 SC-006 rule). Cold and warm, with and without a commit-graph. No first-match time. |
| B2 | F or H final count on H1MP | as B1 |
| B3 | Memory of a root-folder filter on H1MP | within the 002 SC-002 bound of 128 MiB (the flag array is 4 MB at 4,000,000 commits) |
| B4 | Cancel | as 002 SC-010: stop within 1 s; no process 5 s later |
| B5 | File tree root or folder up to 1,000 entries | within 300 ms (005 SC-001) |
| B6 | Folder of 100,000 entries | within 1 s |
| B7 | T reveal of depth up to 8 on Windows | within 500 ms (spawn cost unverified, T037) |
| B8 | Content up to 4 MiB | within 150 ms plus Git's time |
| B9 | Responsiveness | the 001 SC-005 targets during every search and tree read (002 FR-052) |

## Open items and reviewer defaults

- Every text of D9 and the spec defaults wait for the mockup review (T005).
- The order break in default mode is unverified until T010 builds the fixture. The unordered merge stays either way, because Git documents no order for this mode.
- The revision.c anchors are read at v2.52.0. T010 checks the behavior on the selected Git, not the line numbers.
- Skipped on purpose: automatic rename following, a full-history toggle, a tree filter, a tree row menu, the B key in the tree, opening the tree at the diff line, syntax highlighting, and git-grep.

## Phases

### Work packages, in run order

| WP | Scope | Depends on | Agent |
| --- | --- | --- | --- |
| WP0 | specs/014 documents, the D10 notes, the mockup | — | implementer; mockup frontend-implementer |
| WP1 | `envelope.ts`, `operations.ts`, `limits.ts`, `errors.ts`, schemas, contract tests and vectors; local `cargo check` | WP0 | implementer |
| WP2 | `commands.ts` (path search), `history-search.ts`, `history-view.ts`, `tests/git/history-path*.ts`, H200KP and H1MP in `history-fixtures.ts`, argv tests | WP1 | implementer-xhigh |
| WP3 | `commit-tree.ts` (new), `blame.ts`, `session.ts`, `commands.ts` (`treeListArgs`), `tests/git/commit-tree.test.ts` | WP2 | implementer |
| WP4 | `ipc.rs`, `lib.rs`, `build.rs`, `capabilities/main.json` | WP1 | implementer (local Rust) |
| WP5 | `history/TreeBrowser.tsx`, `history/TreeFileView.tsx`, `state/commit-tree.ts` (all new), tests | WP1, T005 | frontend-implementer |
| WP6 | `state/history-view.ts`, `HistoryList.tsx`, `HistoryFilter.tsx`, `CommitChanges.tsx`, `shortcuts.ts`, `Workbench.tsx`, `bridge.ts`, DOM and key tests | WP3, WP4, WP5, T005; 012 WP5; 013 WP5a | frontend-implementer |
| WP7 | `tests/windows/history-path-*`, `file-tree-*`, perf | WP6; 012 WP6 | implementer writes, scout runs |
| WP8 | `tests/wsl/history-path-wsl.test.ts`, `file-tree-wsl.test.ts` | WP6 | implementer (WSL alone) |

Deviation from the design table: WP5 also waits for the mockup review (T005), not only WP6. The tree layout and its texts are part of the mockup.

012 WP5 delivers the History file-list row menu, the `commitFileList` key scope, and multi-select. 012 WP6 delivers the app-folder override (`readAppFolder` in `tests/windows/installed-app.ts`). 013 WP5a delivers the `shortcuts.ts` and `action-menu.tsx` changes with group 2. At commit 1d1090e9 none of these exist in this branch.

Main risks: the unordered merge in WP2 (the 002 suites stay the gate), and the WP6 merge with the 012 and 013 frontend changes.

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

No violation.
