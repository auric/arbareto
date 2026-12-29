# Implementation Plan: File History and File Tree

**Branch**: `014-file-history-tree` | **Date**: 2026-11-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/014-file-history-tree/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: boards 16 to 20 on the 012 mockup canvas (canvas version 1796930702-de73), with the 013 group 2 on boards 10 and 12. The user approved the mockup on 2026-12-10 (task T005, spec Clarifications). Every D9 text that a board draws is final. The spec defaults that a board draws are final; the others stay defaults ("Open items").

## Summary

The History file-list menu gets three read-only items. "Filter file in grid" (F) and "File history" (H) add a path filter to the existing 002 `searchHistory` mechanism. They do not add a second history view. "Show in File tree" (T) adds a "File tree" tab to the 005 changed-files region. It lists the commit tree folder by folder and shows the raw blob of the selected file.

Five facts drive the design (research R2, R3):
- `--follow` breaks the graph: no prune, no parent rewrite, one path only, and porcelain log only. So renames continue through an explicit "Add <old> to the filter" action (main-session decision 1).
- Git's default simplification gives the commit set of `git log -- <path>`. `--full-history` gives 2 to 4 times the rows, mostly merges (main-session decision 2).
- Default simplification drops parent edges of a TREESAME merge. So the match stream need not follow the full-history order, and the 002 order rule would make the view stale. Path searches use an unordered merge (D3).
- The 002 reduced graph needs only the match state of each row. The topology keeps the real Git parents, so the 005 diff base and the 012 parent stay correct.
- `ls-tree -z <tree-oid>` gives one folder. `ls-tree -l` is not used: in a blobless clone it prints the size `BAD` for a missing blob and exits 0 (research R2 P4). The size of the selected blob comes from `cat-file --batch-check`, for the content and for Blame from the tree. The 005 blame steps already read a blob without filters.

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun `1.4.4` (exact, `packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package and no new crate. Git commands only: `rev-list` with a pathspec, `ls-tree -z`, `cat-file --batch-check`, `diff --numstat`, and `cat-file blob`.

**Storage**: None. Every 014 step reads. The service retains one tree per view and the search state of 002.

**Testing**: Bun tests in real disposable repositories with Git oracles (`tests/git`). Contract and DOM tests (`tests/contracts`, `tests/vectors`). A local `cargo check` for the schema export. Packaged tests through the 012 app-folder override (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: The budgets in "Budgets" below. The user approved them as proposed on 2026-11-26 in task T047, before any implementation task (constitution VII).

**Constraints**: No 014 step loads the index, writes a file, or runs a repository program. The renderer sends a view ID, row OIDs, and path text that the service validates. No file content enters a log (spec FR-037).

**Scale/Scope**: At most 32 paths per filter. At most 100,000 tree entries retained per view. History scale as 002: 1,000,000 commits.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Every 014 operation reads. No index load, no ref change, no file write. | Pass |
| II. TypeScript/Bun | The path search, the tree reads, and the UI are TypeScript. Rust adds two thin command wrappers (D7). | Pass |
| III. Validated boundaries | `searchHistory` gains bounded `paths`. Two new read operations with zod schemas (contract Δ3). The service validates every path before any Git process (D2). Every read has a bound, a deadline, and Cancel. | Pass |
| IV. Real Git verification | Every story test compares with `git rev-list` or `git log -- <path>`, `git ls-tree`, and `git cat-file blob` in real disposable repositories (D8). | Pass |
| V. Untrusted repositories | Global `--literal-pathspecs`, then `--`, then the paths. Raw blob reads with no `--filters`, so no smudge or process driver runs. Names show as plain text. | Pass, note N-1 |
| VI. Platform evidence | Packaged Windows tests through an app-folder copy, so the installed 0.1.5 package stays (WP7). H, F, and T act only on a non-editable focus, the file list. Constitution 4.1.0 VI sets their IME evidence: T039 records through CDP that `Input.imeSetComposition` on a file row starts no composition, and that H, F, and T arrive with `isComposing` false. The record cites the engine source. No IME guard and no control mutation apply. Ctrl+Shift+H also acts in the editable message filter field, so the full VI rule applies there: a guard that ignores the key while `isComposing` is true, control mutation 9 that drops the guard and turns the packaged CDP case red, and a CDP record of a real composition in the field (T053). WSL tests on `Ubuntu-26.04` (WP8). Each unverified item of research R5 has a probe task. | Pass (2026-12-13): the T039 CDP record meets constitution 4.1.0 VI (T050), and T053 gives the filter-field guard, a red control mutation 9, a green unmutated rebuild, and its CDP record (note N-3; research.md R7). |
| VII. Accessible and measured | Every control has a label, a tooltip with its key, an accessible name, and visible focus. The tree is one Tab stop with roving focus. The user approved budgets B1 to B10 as proposed on 2026-11-26 (T047), before T007. B1, B2, B5 to B8, and B10 also record CPU and complete process-tree memory by the 002 rule, and B10 bounds the File tree memory. T037 and T040 measure them after the T038 gate. 0.1.7 has release waivers for T040 misses on app copy c4 ("Budgets", Release 0.1.7); the B3 miss on H1MP is waived on 2026-12-13. | Not verified (v0.1.8). Note (2026-12-20): the SC-008 150% and 225% text-size and contrast checks (T043, T056) were skipped in 0.1.8, and no waiver covers them. The budget misses are waived (plan.md "Budgets" Release 0.1.8, and Release 0.1.9 of 2026-12-29); T054 is open. Target: the next version. Status 2026-12-24: the 150% and 225% cases of T056 passed on 2026-12-21 (research.md R7). Open: the real Windows contrast theme (T056) and the widths of T067. |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/014-file-history-tree`. The contract lists only deltas. Earlier specs get "Superseded in part by 014" notes (D10). | Pass |

Notes from the second check:
- **N-1 (V, environment)**: `git-environment.json` did not remove `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`, `GIT_ICASE_PATHSPECS`, and `GIT_LITERAL_PATHSPECS`. A value from the user's environment can change the meaning of a path or fail a read. T012 closed this for the service host on 2026-11-26: every policy removes the four variables. The WSL wrapper still clears none of them (contracts/operations.md "Contract gaps"). Task T051 probes whether a product source passes them into the distro. T010 probed the effect, and T011 observed it on 2026-11-26. T012 then removed the variables for the service host (main-session decision 6).
- **N-2 (Delivery Gates)**: correctness oracles (SC-001 to SC-006), the trust boundary (no repository program, spec FR-002), accessibility (SC-008), budgets (SC-007), and platform qualification (WP7, WP8) are defined here. Task T042 is the independent review.
- **N-3 (VI, packaged IME)**: H, F, and T act only on a non-editable focus. Under constitution 4.1.0 VI, Row VI is not met until the T039 CDP record shows that `Input.imeSetComposition` on a file row starts no composition, and that H, F, and T arrive with `isComposing` false. The record cites the engine source that disables the IME for a non-editable focus, as 012 research R7 "T045 IME record under constitution 4.1.0 VI" does. No IME guard and no control mutation apply (D8 item 8). When the harness cannot take the record, T039 stops and asks the user. Ctrl+Shift+H also acts in the editable message filter field, so the full VI rule applies there: a guard that ignores the key while `isComposing` is true, control mutation 9 that drops the guard and turns the packaged CDP case red, and a CDP record of a real composition in the field (T053). When the harness cannot drive that composition, T053 stops and asks the user. Row VI not met blocks the 014 merge. Take the records again when the WebView2 major version changes. Closed 2026-12-13: T039, T050, and T053 hold the records on WebView2 158 (research.md R7).

Row VI passes since 2026-12-13: note N-3 is closed. Complexity Tracking holds no open violation.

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
- The View keeps no path field. The checked paths go to `runSearch` as its `filterPaths` argument (`src/git-service/history-view.ts`). `View.paths` holds the shallow and graft paths.
- The matching probe runs only when text is present (`history-view.ts`, the probe skip near line 591).
- A nonzero exit ends only the search, by the 001 §7 promisor rule: `OBJECT_MISSING` with the remedy under a promisor remote, else `GIT_FAILED`. The view stays fresh, so loads and a text search still run (data-model §2). A treeless partial clone gives `OBJECT_MISSING` with the remedy.
- Refresh and a scope switch keep `filterPaths` in the renderer view state (`src/frontend/state/history-view.ts`).

### D2 Path safety (spec FR-003 to FR-005)

- `READ_OPTIONS` (`commands.ts:7`) already holds `--literal-pathspecs`. Then `--`, then the paths as argv items.
- Each path check has one layer. The tests of that layer own it:
  - Renderer (T031, T032): a non-UTF-8 row path makes the item unavailable with the 001 `path` reason, as `CommitChanges.tsx` does for `PATH_TEXT`. The renderer has no host-OS fact, so H and F stay available for a row path that `windowsPathspecRefusal` refuses. On a Windows host without a WSL route, the service refusal is the answer (`searchHistory`, `readTreeFile`, and `BlameTreeFile` reason `path`), and the renderer shows it. The renderer never infers the host from `location.kind` or `osBuild` (main-session default 2026-11-29, accepted by the user 2026-12-01, research.md R7). T stays available: `readTree` compares the reveal components with the tree entry names byte for byte (`commit-tree.ts` `readTree`) and runs `ls-tree` on tree OIDs only, with no pathspec. The renderer removes repeated paths. F and "Add <old> to the filter" are available only for 1 to 32 distinct paths.
  - Schema (T007, contract vectors): `paths` is an array of strings with 1 to 32 items (`HISTORY_FILTER_PATHS`). At least one of `text` and `paths` is present. No unknown field.
  - Service (T014, zero Git processes): an empty path, a string that is not well-formed UTF-8, a NUL, a leading or trailing `/`, and an empty, `.`, or `..` component give reason `path`. On a native Windows route, a path that `windowsPathspecRefusal` refuses also gives reason `path` (contract Δ3 "Path names"; research R7: `rev-list --literal-pathspecs -- 'x\..\other'` returned the history of `other`). The WSL route checks only `repoPathRefusal`. A repeated path gives `path-repeat`. A path above 4,096 bytes or a total above 16,384 bytes (`HISTORY_FILTER_PATH_BYTES`) gives `length`.
- The total keeps the argv below `WINDOWS_COMMAND_LINE_UNITS` 32,767 (`limits.ts:111`).
- A folder row gives a folder pathspec, which matches its subtree. Matching is byte-exact.
- Environment: N-1 above. T012 closed it for the service host. For the WSL wrapper, T051 first probes for a variable source that the product passes into the distro, because the shell sets `WSLENV` empty. Closed 2026-12-11 by T051 (research.md R7): no gap, no code change.

### D3 Unordered merge (spec FR-011, FR-012, FR-015)

- `SearchMerge` (`history-search.ts:66`) gets an unordered mode for any search with paths.
- Each match sets a flag in a `Uint8Array` indexed by topology ID. `topology.intern` (`history-topology.ts:163`) already admits match IDs. The JS `Set` at `history-search.ts:73` is not used in this mode.
- At most `HISTORY_VIEW_COMMITS` flags. One more sets `broken`.
- A repeated OID sets a separate `malformed` signal. Today the ordered mode sets `broken` for a repeat (`history-search.ts:140`), which gives `HISTORY_CHANGED`. The unordered mode gives `MALFORMED_GIT_OUTPUT` and makes the view stale instead (spec FR-015).
- `known` stays 0 until the stream ends. After the end, `advance` steps every served row with `flag[idOf(row)]`.
- The end check runs after both the stream and the search-owned load end (`history-view.ts:683`, `Promise.all`). Every flagged ID must have a row below `served`. Otherwise the search fails with `HISTORY_CHANGED` reason `order`, as the ordered mode does (`history-view.ts:701`, `orderBroken`). The view becomes stale.
- Cost: rows and the final count show only after Git's path walk ends. Until then the renderer shows the searching state, never the FR-013 text.
- The edges come from the existing reduced graph (002 FR-033, FR-034) over the real parents. Never from `rev-list --parents -- <path>`.

### D4 File history, sticky file, and rename notice (spec FR-017 to FR-021)

- H sets `filterPaths` to the row path, plus `oldPathBytes` of a rename row, and keeps commit B selected.
- When B is not in the set, 002 FR-042 moves the selection. The renderer shows the FR-018 notice.
- "In the set": a path whose bytes equal a filter path, or start with the bytes of a filter path followed by `/` (spec FR-020). So a path below a filtered folder is in the set.
- Sticky file: while `filterPaths` is non-empty, the file list selects the first entry whose path or old path is in the set (`CommitChanges.tsx`, the first-file rule near line 230).
- Rename notice: the 005 listing already holds `diff-tree -z -M -l1000` records (`commands.ts`, the commit changes arguments). A record with the new path in the set and the old path outside gives the notice. No extra Git read. The chain stops at 32 distinct paths.

### D5 File tree (spec FR-022 to FR-030)

- Tab strip "Changed files (n) | File tree" inside the changed-files region. The right region shows the diff or the content. There is no new F6 section. It reuses the `changedFiles` and `historyDiff` sections of `CommitChanges.tsx`.
- Amended (2026-12-24): a History Refresh with the same selected commit keeps the shown tree, the selection, and the open file. They stay until the new tree loads (data-model.md, 1bf95485).
- Listing: the root runs `ls-tree -z <commit-oid>`. Each folder runs `ls-tree -z <tree-oid>`, with the tree OID from the parent record. Each listing runs without a pathspec, so its argv omits `--literal-pathspecs`, as `blobArgs` (`commands.ts:297`) does. The listing and the size step use new builders on the `blobArgs` pattern, never `read()`, `objectCheckArgs`, or `commitTreeArgs` (tasks.md T023).
- No `-l`: in a blobless clone, `git --no-lazy-fetch ls-tree -z -l` prints the size `BAD` for a missing blob and exits 0 (research R2 P4). The no-heuristics rule forbids a parse of that field.
- A nonzero `ls-tree` exit takes the 005 missing-object rule (001 contract §7 "Missing objects", `hasPromisor` in `commit-changes.ts` near line 376): in a promisor repository it gives `OBJECT_MISSING` with the remedy, else `GIT_FAILED`. A treeless partial clone (`--filter=tree:0`) gives this exit for the tree of an old commit (T021).
- Record: `<mode> SP <type> SP <oid> TAB <name> NUL` (git-ls-tree(1) default format). Generalize `treeRecord` (`blame.ts:68`) to this form without the size field.
- Accept `040000 tree`, `100644 blob`, `100755 blob`, `120000 blob` (link), and `160000 commit` (submodule). Anything else, or a `/` in a name, gives `MALFORMED_GIT_OUTPUT`.
- Sort: folders first, then `compareNames` (`src/contracts/tree-order.ts:11`, 005 FR-015).
- T from the row menu: `readTree {viewId, oid, reveal: path}`. Before the depth check and before any Git process, the service checks `reveal` by the data-model §1 `RepoPath` form and the 4,096-byte bound. A bad `reveal` gives `INVALID_REQUEST` (data-model §5). The service lists the root and each folder of the path in one request: at most depth + 1 listings, with the depth of data-model §5. `revealed` has three states (data-model §5): `{folderId, record}`, `absent`, or `{state: "limited", folderId}`.
  - `{folderId, record}`: the renderer expands, selects, scrolls to, and focuses the entry.
  - `absent`: the renderer shows the root and the D9 "Path missing" text (spec FR-025).
  - `limited`: the reveal stopped at a `limited` folder of the path. `folderId` names that folder: the root, or the deepest folder that the service added. The renderer expands each folder above it, selects, scrolls to, and focuses that folder, and shows the D9 "Reveal stopped" text. When `folderId` is the root, there is no folder above it: the renderer shows the D9 "Tree limit" text in the root. After T, the renderer moves the focus to that text row. After a commit step or a reload, the focus stays where it is, for example in the History list (user decision 2026-12-14, T073). It sends no further read for the path.
- Content, in this order:
  1. Size: `--no-lazy-fetch --no-optional-locks cat-file --batch-check` with the blob OID on stdin. The documented line `<oid> SP <type> SP <size>` gives the size. The documented line `<object> SP missing` (git-cat-file(1) "BATCH OUTPUT") takes the 005 missing-object rule (`blame.ts` `failed`, near line 116): in a promisor repository (`hasPromisor`) it gives `OBJECT_MISSING` with the remedy, else `GIT_FAILED`. Above 4 MiB the service refuses with no content read.
  2. Binary: blame step 2, `diff --numstat --no-textconv --no-ext-diff <empty tree> <commit> -- <p>` (`blameNumstatArgs`).
  3. Read: blame step 3, `cat-file blob <oid>` (`commands.ts:297` `blobArgs`), raw, with no `--filters`. Smudge and process drivers are repository programs (005 FR-003). This also matches the History diff.
- `cat-file` takes no pathspec, so its argv omits `--literal-pathspecs`. The binary step names a pathspec, so it keeps `--literal-pathspecs`.
- Closed check (T021, 2026-11-28, Git 2.56.0.windows.2): the binary step reads the `binary` attribute only from the work-tree `.gitattributes`. A `.gitattributes` only in the index or only in the commit leaves the file text (research.md R7). So a binary attribute that exists only in the commit does not make the content binary. The NUL check of Git's own numstat still applies.
- A link shows its target as text. A submodule shows "Submodule at <short id>" and reads nothing. A binary file shows a notice.
- Lines are plain, selectable, and virtualized, as `BlameView.tsx` renders them.
- "Blame" opens the 005 `BlameView` with the source `{treeId, folderId, record}` (`BlameTreeFile`). This source replaces 005 step 1. No `ls-tree -l` runs on this path. The retained record gives the kind and the blob OID. A submodule gives the 005 reason `submodule` with no Git process. An entry path that is not valid UTF-8, or that the contract Δ3 "Path names" rule refuses, gives `BLAME_UNAVAILABLE` reason `path` with no Git process, before the size step. The text is "This path name is not supported.". The WSL route checks only `repoPathRefusal`. The size comes from the content step 1 above: `--no-lazy-fetch --no-optional-locks cat-file --batch-check` with the blob OID on stdin. The `missing` line takes the same `hasPromisor` rule: `OBJECT_MISSING` with the remedy in a promisor repository, else `GIT_FAILED` (spec FR-002). Above 4 MiB gives the 005 reason `size`. Then the 005 steps 2 to 6 run unchanged. Later sources of the shown result (`{blameId}`, `{blameId, line}`) run the 005 steps, so the 005 open item (T048) stays.
- Focus: one Tab stop with roving focus, the `FileTree` pattern of `CommitChanges.tsx`. Both panes scroll on their own. The splitter stays.
- Bounds: each folder listing at most 100,000 records and 32 MiB (`STATUS_LISTING_*`). Retained: one commit per view, at most 100,000 records in total (`FILE_TREE_RETAINED_RECORDS`). Reveal depth 64 (`FILE_TREE_REVEAL_DEPTH`, data-model §5). Encoded result at most 8 MiB (`COMMIT_CHANGES_RESULT_BYTES`).
- Folder completeness copies the 005 `ChangesLimited` form (`src/contracts/envelope.ts`, `COMMIT_CHANGES_BOUNDS` and `ChangesLimited`): `{state: "complete"}` or `{state: "limited", code: "OUTPUT_LIMIT", reason, shown}`. The reason enum is `STATUS_LISTING_BYTES`, `STATUS_LISTING_RECORDS`, `FILE_TREE_RETAINED_RECORDS`, and `COMMIT_CHANGES_RESULT_BYTES`. A `limited` folder holds no entries, so `shown` is 0 and equals the entry count, as the 005 refine requires.
- Bound order for one folder: (1) `STATUS_LISTING_BYTES`, (2) `STATUS_LISTING_RECORDS`, (3) `FILE_TREE_RETAINED_RECORDS`, (4) `COMMIT_CHANGES_RESULT_BYTES`. The first bound that the folder breaks gives the reason. Bounds 1 and 2 follow the 005 order (`commit-changes.ts` near line 422). A listing of 100,001 entries breaks bounds 2 and 3, so its reason is `STATUS_LISTING_RECORDS`.
- `FILE_TREE_REVEAL_DEPTH` is not a folder reason. A reveal above 64 components refuses the whole request with `OUTPUT_LIMIT` and runs no Git process (data-model §5).
- Worst-case result size: the entry has no size field. Its fixed JSON is at most 52 bytes with its comma: `{"record":99999,"kind":"executable","nameBytes":""},`. 100,000 entries give 5,200,000 bytes before the names. The names cross in base64, so a name of n bytes takes 4 × ceil(n / 3) characters. A listing can hold up to 32 MiB of names, which is about 43 MiB in base64. A reveal returns up to 65 folders. So the result can exceed 8 MiB. Rule: the service adds folders in path order. The first folder that would push the encoded result above 8 MiB is `limited` with reason `COMMIT_CHANGES_RESULT_BYTES` and no entries. The reveal stops there. 8 MiB leaves 3,188,608 bytes after 100,000 fixed entries, less the small result frame. So 100,000 entries fit when each name has at most 21 bytes (28 base64 characters). The B6, B10, and T021 fixture uses such names.
- Retained records count every loaded folder, the root included. So a folder of 100,000 entries fits only as the root. A subfolder fits with at most 99,999 entries, when the root holds one entry: that subfolder. T021 tests both: the root folder of 100,000 entries, and a subfolder of 99,999 entries below a root of one entry. B6 and B10 measure only the root folder of 100,000 entries.
- Tree reads and freshness follow the 005 generation rule (005 contracts/operations.md:17). `readTree {viewId, oid}` carries `repositoryGeneration` and gives `REPOSITORY_CHANGED` at acceptance when it is not the workspace generation, as `readCommitChanges` does. Another view, a released view, or no row gives `UNKNOWN_TARGET`. `readTree {treeId, …}`, `readTreeFile`, and `BlameTreeFile` name a retained tree and check no generation, as `readCommitFile` and `readBlame` do. A dropped tree gives `UNKNOWN_TARGET`.
- Renderer after a failed tree read (spec FR-030). Task T029 implements these rules in `state/commit-tree.ts`, and task T035 wires them to the selected commit:
  - Stale responses: the renderer keeps the current `treeId` and the current `readTree {viewId, oid}` request. The current `treeId` becomes older when the renderer sends a new `readTree {viewId, oid}`, not when the response arrives. The renderer drops every late response of an older request or of a read on an older `treeId`, success or failure: it changes nothing, starts no read, and shows no text. The rules below apply only to the current request or the current `treeId`.
  - `REPOSITORY_CHANGED` from `readTree {viewId, oid}`: the renderer sends one new `readTree {viewId, oid, reveal}` for the selected commit with the current generation and the current tree path, as `readChanges` does (`src/frontend/state/history-view.ts`, the 001 contract §9 rule). A second `REPOSITORY_CHANGED`, from that one reload, shows the 005 changed-files failure state and sends no further tree read, as `readChanges` does (`history-view.ts:854`, `:859`).
  - `UNKNOWN_TARGET` from `readTree {viewId, oid}`: the commit is no longer a row of the view. The renderer shows the 005 changed-files failure state for this read, as `readChanges` does for `UNKNOWN_TARGET` (`changes.state` `failed`), and sends no further tree read. A new commit selection or a Refresh starts the next read.
  - `UNKNOWN_TARGET` from a read inside the current tree: the renderer sends one `readTree {viewId, oid, reveal}` for the selected commit with the current tree path, and shows the D9 "Tree reloaded" text. This rule applies only while no `readTree {viewId, oid}` is pending: a sent `readTree` makes the current `treeId` older, so its late failures are dropped. With no current path, it sends no `reveal`. A second `UNKNOWN_TARGET` takes the rule above, so no loop starts.
  - `reveal` input: the renderer builds the current path from the folder `pathBytes` and the entry `nameBytes` with `TextDecoder("utf-8", {fatal: true})`. A decode failure gives no `reveal`. The renderer sends `reveal` only when the decode succeeds and the shared contract check `repoPathRefusal` (`src/contracts/repo-path.ts`, tasks.md T024) gives null for the current path. That module loads no zod, so the renderer can import it. Otherwise it loads the root with no `reveal` and shows the D9 "Path missing" text. An `INVALID_REQUEST` answer is a defect: the renderer shows the 005 changed-files failure state and sends no further read (data-model §8).
  - `OUTPUT_LIMIT` reason `FILE_TREE_REVEAL_DEPTH`: the renderer loads the root with `readTree {viewId, oid}` and no `reveal`, and shows the D9 "Reveal limit" text. This reload carries no path, so the chain ends there.

### D6 Contracts

Contract Δ1 to Δ11 and data-model §1 to §8. Limits: `HISTORY_FILTER_PATHS` 32, `HISTORY_FILTER_PATH_BYTES` 16,384, `FILE_TREE_RETAINED_RECORDS` 100,000, `FILE_TREE_REVEAL_DEPTH` 64. Reused: `STATUS_LISTING_*`, `COMMIT_CHANGES_RESULT_BYTES`, `BLAME_FILE_*`.

### D7 Rust shell

Two `#[tauri::command]` wrappers on the `read_blame` pattern: `src-tauri/src/ipc.rs`, `src-tauri/src/lib.rs`, `src-tauri/build.rs`, and `src-tauri/capabilities/main.json`. The schema export regenerates `renderer-envelope.schema.json`, which `build.rs` reads, so run a local `cargo check`. The argv gate in `process_requests.rs` does not change.

### D8 Tests and oracles

- `tests/git/history-path.test.ts`: the match set equals `rev-list` with the same flags, also when a merge commit or the root commit is in the set and when it is out of it. The edges equal the 002 FR-033 rule from the full `rev-list --parents`. Text plus path. Commit-graph on and off. Fixtures: the order-break topology (a kept side ref merged with `-s ours`, a side tip dated at or after the merge, a path commit between them); `git mv` renames; the names `a*b[1].txt`, `:(glob)x`, and `-x`; `A.txt` beside `a.txt`; a non-UTF-8 name; a folder; a shallow clone; a treeless partial clone.
- `tests/git/history-path-argv.test.ts`: no `--follow` and no `--parents` in path searches; `--literal-pathspecs` present; `--` before the paths.
- `tests/git/commit-tree.test.ts`: listings equal `ls-tree -z`; sizes equal `cat-file --batch-check`; content equals `cat-file blob`; a smudge-filter fixture proves that no filter runs; the binary attribute, a link, a submodule, the size bound, the four folder bounds in their D5 order, the result bound; a blobless clone (the listing shows, the content gives `OBJECT_MISSING`, and `BlameTreeFile` gives `OBJECT_MISSING` with no `ls-tree -l`); a treeless clone (the listing of an old commit gives `OBJECT_MISSING`); no promisor remote and one blob removed (the content and `BlameTreeFile` give `GIT_FAILED`); the root commit; a submodule path.
- Contract tests: schema vectors only (D2 "Schema"): 1 and 32 paths, 0 and 33 paths, no `text` and no `paths`, a non-string path, an unknown field; the tree results; `BlameTreeFile`. The service path checks of D2 are `tests/git` cases.
- DOM tests: the H, F, and T items with keys and reasons; the chip and Ctrl+Shift+H; AND with the message text; the sticky file and the rename notice; the paths that H and F take from a merge row and from the root commit row; the moved-selection notice when a merge row leaves the set; the searching state; File tree roving focus, lazy expansion, the T reveal with its three `revealed` states, the FR-030 recovery rules with stale responses, the content states, Blame from the tree; H, F, and T only inside `commitFileList` (004 FR-087); the Working directory and Index rows above a path-filtered list.
- Packaged tests through the 012 app-folder override, never the installed 0.1.5 package. UIA and CDP. WebView2 delivery of Ctrl+Shift+H. The constitution 4.1.0 VI IME record: CDP `Input.imeSetComposition` with the focus on a file row starts no composition, and H, F, and T arrive with `isComposing` false, with the engine source cited. No silent skip: when the harness cannot take the record, T039 stops and asks the user. Row VI of the Constitution Check passes only with this record (note N-3). Budgets, CPU, and process-tree memory.
- WSL: the same oracles on `Ubuntu-26.04`.

Control mutations (one per verification run; each must turn its suite red):
1. Restore the ordered rule for path searches (T020).
2. Drop `--literal-pathspecs` from the path search (T020).
3. Add `--filters` to the content read (T025).
4. Sort files before folders (T030).
5. Use the first file instead of the sticky file (T036).
6. Remove the probe skip for path-only searches (T020).
7. Contract mutation: raise the `paths` maximum to 33 (T009). WP4 adds a capability mutation (T027).
8. Not needed under constitution 4.1.0 VI. H, F, and T act only on a non-editable focus, so they need no IME guard and no control mutation. The T039 CDP record is their IME evidence (note N-3). T050 runs no mutation 8.
9. Drop the `isComposing` guard of the Ctrl+Shift+H handler in the message filter field (`shortcuts.ts`, from T035). The mutation runs in a scratch copy of the source, never in a tracked file. The T053 CDP case must turn red in a packaged build of the mutated copy and stay green in a rebuild of the unmutated copy. Both builds print `ORIGIN` and the SHA-256 (T053).

### D9 Texts (approved by the user 2026-12-10, T005)

The user approved boards 16 to 20 on 2026-12-10. Each row names its board. "Filter <n> files in grid" has no board; it stays a proposal.

| Place | Text |
|---|---|
| Menu items | "Show in File tree" (T), "Filter file in grid" (F), "Filter <n> files in grid" (F), "File history" (H). Order T, F, H at the end of the 013 group 2, after "Find file…" (boards 10, 12, 16) |
| Chip | "File: <path> ✕"; "Files: <n> ✕" with a tooltip that lists every path of the filter. The chip sits beside the branch scope chip. Its clear button has the tooltip "Show all files (Ctrl+Shift+H)" (boards 16, 17) |
| Clear | "Show all files" (Ctrl+Shift+H), an item of the View menu below "Current branch only" (Ctrl+Shift+B) (board 16) |
| Searching state | "Searching the history of the selected files…" with the button "Cancel". Until Git ends its walk, the bar shows no count and no no-match text, and the list holds only the Working directory and Index rows (board 17 a) |
| Message text and paths | The 002 line for the message text stays: "Only commits whose message contains "<text>" show." No line names the paths; the chip tooltip lists them (board 17 b, e) |
| No match | "No commit changes the selected files."; with text: "No commit changes the selected files with a message that contains the text." The bar shows "0 matches, search complete" (board 17 c, d) |
| Moved selection | "<short ID> is not in the simplified history of this file. Arbareto selected the next commit that changes it." ("these files" for several paths) (board 18 b) |
| Moved selection, to the last match | "<short ID> is not in the simplified history of this file. Arbareto selected the last commit that changes it." ("these files" for several paths; board 18 c draws "these files" with "changes it", word for word) |
| Rename notice | "Renamed from <old>" and the button "Add <old> to the filter", above the file list. The file list keeps the sticky file selected (board 18 a) |
| Limit | "A filter holds at most 32 paths." (32 distinct paths, old paths of renamed rows included) (board 18 note) |
| Group row (no board; approved by the user 2026-12-11) | "This row is a group, not a path." (T, F, and H on a group row of the extension or status order) |
| Byte limit (no board; approved by the user 2026-12-11) | "A filter holds at most 16,384 bytes of paths and 4,096 bytes per path." (UTF-8 bytes, contract Δ3 reason `length`; the renderer checks before it sends) |
| Tabs | "Changed files (<n>)", "File tree" (boards 16, 18, 19) |
| T unavailable | "This file is not in this commit." (board 20 l) |
| Path missing | "<path> is not in this commit." (board 20 j) |
| Entry kinds | A tree entry shows its kind after the name: "executable file", "link", "submodule" (boards 19, 20) |
| Content | "Submodule at <short ID>"; "Binary file. Arbareto shows no content."; "This file is larger than 4 MiB. Arbareto shows no content."; "This file has more than 100,000 lines. Arbareto shows no content."; "This path name is not supported." (reason `path`: a path that is not valid UTF-8, or that the contract Δ3 "Path names" rule refuses; the WSL route checks only `repoPathRefusal`. The text matches the 005 hotfix.) A link shows its target as text (board 20 a to f) |
| Blame from the tree | The 005 reasons: "This path is a submodule. Open the submodule to blame its files."; "Arbareto does not blame a binary file."; "Arbareto does not blame a file larger than 4 MiB."; "Arbareto does not blame a file with more than 100,000 lines." Reason `path`: "This path name is not supported." (board 20 b to f) |
| Loading (no board; the 001 plan.md "Loading" rule) | "Loading…" in the File tree while `readTree {viewId, oid}` is pending, and in the content pane while `readTreeFile` is pending. Muted text, no motion |
| Tree limit | "This folder is too large for Arbareto to show." (any folder bound: listing bytes, entries, retained records, or the 8 MiB result) (board 20 g) |
| Reveal limit | "<path> has more than 64 folder levels. Arbareto cannot reveal it." (reason `FILE_TREE_REVEAL_DEPTH`; the full path shows) (board 20 i) |
| Reveal stopped | "<path> is in a folder that is too large for Arbareto to show." (`revealed` state `limited`) (board 20 h) |
| Tree reloaded | "The tree of this commit is no longer loaded. Arbareto loaded it again." (`UNKNOWN_TARGET` inside the current tree; the reload reveals the current path; spec FR-030) (board 20 k) |
| Accessible names (no board; approved by the user on 2026-12-11) | Tab list: "Files of the commit". Tree: "File tree". Content pane: "Content of the selected file". Content lines: "File content". Screen readers speak these names; no board draws them. |

### D10 Earlier spec lines and docs

The WP0 doc pass (T002 to T004) appends "Superseded in part by 014 (2026-11-25): …" at the end of each cited line, after any 012 or 013 note present at that time. This includes 005 `spec.md:338`, which 013 also notes. It changes no test file. Each cite names a rule line, never a heading. The 002, 005, and 004 line numbers are as of commit c80fcf8f. At 2cb01a04 the 002 and 004 files are unchanged. The 012 merge changed the text of 005 `spec.md:338` and `docs/project-brief.md:54` (012 notes), but no line number moved. The later Windows path name hotfix (005 T131) moved the 005 `contracts/operations.md` lines to `:58` and `:224` at f6c84ba8.
- 002: `spec.md:133`, `:181` (FR-025), `:183` (FR-027), `:185` (FR-029), `:192` to `:194` (FR-033 to FR-035), `:201` (FR-039); `contracts/operations.md:126` (empty text), `:128` (the matching probe), `:129` (the command), `:137` (the merge break rule); `data-model.md:117` (§6 `text`), `:118` (§6 `matches`), `:125` (§6 known match state).
- 005: `spec.md:338`, `:382` (FR-005), `:384` (FR-007), `:448` (FR-053); `contracts/operations.md:58` (Δ3 `readBlame` source) and `:224` (Δ5 retained listings per view); `data-model.md:119` (§10 request `source`).
- 004: `spec.md:582` (FR-118).
- 012 (T003 added these notes on 2026-12-03): spec FR-022 (group order) and FR-022a (Copy path item), and FR-045 (the History file-list keys); plan D10 ("Frontend": the `commitFileList` key scope and the menu group order) and D12 ("UI, keys, and menus"). Cite these by ID, because the 012 branch still moves.
- 013, after the 013 merge into this branch (T004). 013 is being edited again, so find each line by its FR, section, or task ID first. Lines as of 013 commit f3a2268a: `spec.md:234` (Scope Boundaries, H, F, and T excluded), `:341` (FR-050), `:435` (default "The 014 items are not shown in 013"), `plan.md:271` (D11 group 2, "Reserved for 014, not rendered"), `:279` (`commitFileList` reserved keys), `tasks.md:161` (T050, "H, F, T, and Ctrl+Shift+F do nothing") and `:163` (T052, "no 014 item rendered").
- Menu placement: WP6 depends on 013 WP5a, so the 014 items always sit in the 013 group 2 (spec FR-031). No layout without 013 exists.
- `docs/project-brief.md:54`.

### Invariants

1. The topology parents are Git parents. Never replace them.
2. A search loads the whole view inside its own operation (002 contracts/operations.md:138).
3. The reduced graph needs only each row's match state.
4. The 005 listing holds the rename records (`-M -l1000`).
5. No 014 step loads the index or runs a repository program.
6. The shell admits the new arrays unchanged.

## Budgets

Fixed. The user approved B1 to B10 as proposed on 2026-11-26 ("Approve all as proposed"; task T047, a WP0 task, before any implementation task T007; constitution VII). They are the SC-007 values. Task T037 measures B7, and task T040 measures the others. Both run after the T038 gate. B1, B2, B5 to B8, and B10 record CPU and complete process-tree memory by the rule below.

The 002 rule for CPU and memory (002 plan.md:61 N-3 and :264; 002 spec.md:254 SC-002; constitution VII, constitution.md:67):
- CPU: the CPU time of each process in the tree, from the WPR CPU trace of each workload run. Git processes are recorded apart. The budgets set no CPU bound, as 002 sets none. The user approved this in T047.
- Memory: private bytes over the complete process tree, sampled every 100 ms. The budget sums only the Arbareto processes: the shell, the service, and the WebView2 processes. Git processes are recorded apart and have no bound. The base is the same worktree with a one-commit history.
  - User decision 2026-12-11: for the B1 to B3 memory, the base is the loaded History in the same session before the first search ("Budget rules" below). B10 keeps its own base.
  - User decision 2026-12-16: that loaded History is the complete History ("Budget rules" below).

Fixture gap: the 002 large fixtures touch a file only in commit 1 (`tests/git/history-fixtures.ts:466`). WP2 adds H200KP and H1MP: each commit changes one file in a two-level tree, plus a "hot" file every 200th commit. H1MP has 1,000,000 commits and is built on demand. H200K and H1M stay.

| ID | Budget | Value |
| --- | --- | --- |
| B1 | F or H final count on H200KP | Git's own `rev-list` time with the same paths, plus max(10%, 500 ms) (the 002 SC-006 rule). Cold and warm, with and without a commit-graph. No first-match time. CPU recorded by the 002 rule. Memory: the view adds at most 128 MiB during the search (002 SC-002 search checkpoint). |
| B2 | F or H final count on H1MP | as B1, with CPU and memory |
| B3 | Memory of a root-folder filter on H1MP | within the 002 SC-002 bound of 128 MiB (the flag array is 4 MB at 4,000,000 commits) |
| B4 | Cancel | as 002 SC-010: stop within 1 s; no process 5 s later |
| B5 | File tree root or folder up to 1,000 entries | within 300 ms (005 SC-001). Cold and warm runs. CPU recorded by the 002 rule. Memory within B10. |
| B6 | The measured fixture is the root folder of 100,000 entries, with names of at most 21 bytes (D5 result and retained bounds). T021 also tests the subfolder of 99,999 entries; B6 does not measure it. | within 1 s. Cold and warm runs. CPU recorded by the 002 rule. Memory within B10. |
| B7 | T reveal of depth up to 8 on Windows | within 500 ms. Cold and warm runs. CPU recorded by the 002 rule. Memory within B10. T037 checks it against the T047 value, after the T038 gate. |
| B8 | Content up to 4 MiB | within 150 ms plus Git's time. Cold and warm runs. CPU recorded by the 002 rule. Memory within B10. |
| B9 | Responsiveness | the 001 SC-005 targets during every search and tree read (002 FR-052) |
| B10 | File tree memory: 100,000 retained records (the B6 fixture) and one content read of 4 MiB | the File tree adds at most 64 MiB to the Arbareto processes by the 002 rule. CPU recorded by the 002 rule. Base: the same view and commit with the "Changed files" tab. Estimate behind the value: the encoded tree result is at most 8 MiB (D5); the 4 MiB content crosses as about 5.4 MiB of base64 and shows as about 8 MiB of UTF-16 text; the service keeps 100,000 records of a name and an OID. The value leaves room for the parsed copies in the service and the renderer. |

Release 0.1.7 (user decision of 2026-12-11): the T040 misses measured up to that date move to 0.1.8: the B1 memory on H200KP, the B6, B8, and B10 memory of the 100,000-entry root, and the B8 content time. On app copy c4 (2026-12-12) the same cases miss again. B1 memory on H200KP: 219.8 MiB to 264.3 MiB against 128 MiB; the B1 times pass. 100,000-entry root: B10 490.5 MiB, B8 cold 677.1 ms against 321 ms, B8 memory 372 MiB to 559 MiB, B6 memory 499 MiB to 711 MiB; B6 time 888.7 ms passes. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged.

Release 0.1.7 (user decision of 2026-12-13): three more T040 misses on app copy c4 are waived for 0.1.7. The fixes move to 0.1.8. The budgets above stay unchanged.
- B5 memory, root of 1,000 entries: run 7 added 64.9 MiB against 64 MiB (B10 bound). The B5 times pass: root about 100 ms, folder about 57 ms, budget 300 ms.
- B2 on H1MP, time and memory. Without a commit-graph: F cold 12003 ms against 10156.1 ms; warm median F 11423 ms and H 11473.7 ms against 10040.7 ms; memory F 485.8 MiB and H 496.2 MiB against 128 MiB. With a commit-graph: F cold 7787.6 ms against 5782.8 ms; warm median F 7337 ms and H 7363.7 ms against 5816.5 ms; memory F 519.5 MiB and H 530.6 MiB. A rerun gave cold 12153.2 ms, medians 11487 ms and 11456.4 ms, and memory 471.5 MiB and 483.0 MiB without a commit-graph; cold 7931.7 ms, medians 7297.4 ms and 7374.5 ms, and memory 537.3 MiB and 554.8 MiB with one.
- The same H1MP cases also miss B3: the folder filter on d17 added 373.4 MiB without and 448.8 MiB with a commit-graph, against 128 MiB. The user waived this miss on 2026-12-13 (about 12:20). The fix moves to 0.1.8.
- B9 passed in every H1MP case: input p95 at most 16 ms.

Release 0.1.8 (user decision of 2026-12-15): the B2 filter lays out its rows on demand (commits 35879245 and 130da9db; tasks.md T054). The remaining B2 time miss on H1MP is waived to 0.1.9. This is a waiver for the release, not a changed target. The budgets above stay unchanged, and T054 stays open.

Release 0.1.8 (user decision of 2026-12-16): the T040 misses below are waived to 0.1.9. Each line gives the value of 2026-12-16, the v0.1.7 value of the same day, and the fix plan. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged.
- B8 content time on the 100,000-entry root: warm 396.2 ms against 319.2 ms (v0.1.7 670.7 ms); cold 469.2 ms against 331.4 ms (v0.1.7 721.9 ms). Fix: plan 2b (T059, T060) and plan 2c (T061).
- B1 cold time on H200KP without a commit-graph: 2256.6 ms against 2114.5 ms, rerun 2247.4 ms against 2109.6 ms (v0.1.7 2435.6 ms). With a commit-graph: 1393.4 ms against 1390.6 ms, rerun 1429.6 ms against 1372.3 ms (v0.1.7 1425.9 ms). Cause: the first search also completes the History load (D6). Fix: a background History load, decided in 0.1.9 (T075).
- B5, B6, and B8 peak memory of all Arbareto processes: B5 78.0 MiB; B6 399 MiB to 760 MiB; B8 228 MiB to 309 MiB; the B10 bound is 64 MiB. These are peaks. The held B10 rule ("Budget rules") is separate. Fix: T061 and plan C5 (T064).
- The service peak of +249.9 MiB is a record only. It is working set and Bun garbage, not retained memory.
- Release package gate values (freeze #4 31bb570b, app copy e9c7500d, G1 2026-12-18): no new 014 red. Only waived measures miss: B8 content cold 461.6 ms, warm median 372.5 ms; H200KP B1 F cold 2128.1 ms without a commit-graph and 1404.4 ms with one; the H1MP B2 time; B5, B6, and B8 peak memory (research.md R7).
- Gate values (freeze #3 gate G1, 6660f454, app copy 229d62ca, 2026-12-16/17; not the release package). Only the waived measures above miss. B1 cold on H200KP without a commit-graph: 2152 ms against 2097.2 ms; with a commit-graph it passed (1317.2 ms against 1368.6 ms). B2 on H1MP without a commit-graph: F cold 10840.3 ms against 9895.6 ms, warm medians F 10161.5 ms and H 10150.9 ms against 9926.2 ms. With a commit-graph: F cold 6855.1 ms against 5738.6 ms, warm medians F 6042.2 ms and H 6105.1 ms against 5804.1 ms. B8 content on the 100,000-entry root: cold 419.4 ms against 318.2 ms, warm median 381.4 ms against 312.1 ms. Peak memory: B8 161.8 MiB to 228.5 MiB, B6 339.1 MiB to 555.0 MiB; B5 peak +4.5 MiB is inside 64 MiB. B6 time, B10 held memory (+29.4 MiB), and B4 pass.
- B1 to B3 memory on the gate app copy with commit cbca410f (per-target base, tasks.md T065): the view added 23.2 MiB to 83.5 MiB for all 10 targets against 128 MiB. The full file run missed only the waived B1 cold time (2267.4 ms and 1386.3 ms) and the waived H1MP B2 times.

Release 0.1.9 (user decision of 2026-12-29): the T040 misses below are waived for 0.1.9 only. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and the misses stay failures. The values are from app copy `163b9e82…` (902692b8, 2026-12-28 and 2026-12-29). Tasks.md T054 holds the runs.
- B6 peak memory on the 100,000-entry root: 247.0 MiB to 424.5 MiB, cold 131.5 MiB, against 64 MiB.
- B8 content time on the 100,000-entry root: cold 510.5 ms against 341 ms, warm median 394.9 ms against 346 ms.
- B8 peak memory on the 100,000-entry root: 169.6 MiB to 274.5 MiB, cold 268.7 MiB, against 64 MiB.
- B1 cold time (F) on H200KP without a commit-graph: 2337.4 ms against 2100.3 ms.
- B2 time on H1MP without a commit-graph: F cold 12265.5 ms against 9896.3 ms. The warm medians are F 10363.9 ms and H 10378.9 ms against 9939.4 ms.
- B2 time on H1MP with a commit-graph: F cold 6790.3 ms against 6091.4 ms. The warm medians are F 6213.7 ms and H 6201.5 ms against 5797.9 ms.
- B2 memory (F) on H1MP with a commit-graph: 161.6 MiB against 128 MiB. In 8 fresh sessions, the maximum values of the first 12 searches were 104.4 MiB to 201.9 MiB. One session reached 212.7 MiB during 100 searches.

Budget rules (User decision 2026-12-11; the values do not change):
- B10 counts the held memory after a forced garbage collection, not the peak. Each run records the peak apart.
- The B1 to B3 memory is measured within the same session. The base is the loaded History before the first search, not a one-commit session.
- User decision 2026-12-16: the B1 to B3 memory base is the complete History in the same session. The History loads rows on demand (D6), and the first path search loads all rows. The test presses End in the History list and waits for the `load_history` reply with `complete: true`. Then it takes the base. The cost of the full load is a RECORD line with no budget. The cold B1 and B2 time stays the first search of a separate session, which includes the full load. Tasks.md T065 holds the evidence. User decision 2026-12-17: the base is per target, from its own session (F, H, B3). After `complete: true`, the test also waits until End selects the last row, because a Home key before that select loses the race.
- Tasks.md T065 re-derives B10 and the B1 to B3 bound with these rules. A miss stays a failure until the user sets a new value.
- User decision 2026-12-14: approved (main-session decision of 2026-12-11). The held-after-GC rule of B10 applies to the renderer only. The service and the shell are counted by the existing 002 private-bytes peak and recorded apart. Neither can force a garbage collection in the packaged build, because `src-tauri/src/env_sanitize.rs` removes `BUN_INSPECT` and `BUN_JSC_*`.

## 0.1.8 speed and memory (plan of 2026-12-11)

Added 2026-12-11 for tasks.md Phase 11. The source is the 0.1.8 speed and memory plan of 2026-12-11 (local scratch). This section keeps its 014 items, so the tasks do not depend on the scratch file. The user approved only the items that "User decision 2026-12-11" marks (spec.md "Session 2026-12-11"). Every gain is an estimate and stays unverified until T063.

Status 2026-12-20: 2a (T072), C2 (T062), and C3 and C4 (T064) shipped in v0.1.8. 2b, 2c, and C5 are 0.1.9 work ("Budgets" Release 0.1.8 of 2026-12-16). T063, T065, T069, T070, and T071 did not run for 0.1.8. Target: 0.1.9 (orchestrator default 2026-12-20).

- 2a, renderer decode (T072; no contract change): a preallocated loop replaces `Uint8Array.from(atob(b64), mapFn)` in `textOf` (`state/history-view.ts`) and `bytesOf` (`state/commit-tree.ts`). Blame and the 005 content use `textOf` too.
- 2b, raw `readTreeFile` response (T068, T059, T060; precedent `readDictionary`): when `result.content` is a string, the shell `read_tree_file` returns `tauri::ipc::Response` with the header length (4 bytes, little-endian), the response JSON without `content`, and then the decoded bytes. Every other response stays JSON. `bridge.ts` rebuilds `content` as a `Uint8Array` view, and the store keeps no base64 string. Contract: Δ1, line of 2026-12-11. The service schema `TreeFile` does not change. Risk: the renderer type of `content` changes, so T060 checks every reader.
- 2c, binary `output` frame (T061): tasks.md T061 gives the frame. It changes the 001 contract §1 and §6, which is outside 014. A JSON frame body is an object, so byte 0x00 never starts one. `readFrames` allocates a new body for each frame, so a view of the body is stable. Risk: 2c is on the hot path of every Git read, WSL included.
- 2d, not planned: a binary `public` response frame from the service to the shell, only if B8 still misses after 2a to 2c (T064).
- Constitution II (note of 2026-12-11, not from the scratch plan): only the shell can return a raw Tauri IPC response (2b). 2c changes the frame codec on both sides of the service pipe, in the shell and in `transport.ts`. Both change existing shell code and add no shell feature.
- C1 is 2a to 2c. C2 (T062): the folder byte count uses exact arithmetic in place of `encodedBytes(value)`. Each entry has a fixed JSON form, and a unit test proves equality with `encodedBytes`.
- C3 to C5 wait for the T071 heap records (T064). C3 keeps one name form for each renderer entry; a BOM name keeps its bytes. C4 builds row keys on demand. C5 keeps the raw `ls-tree` bytes with offset arrays. The `Plan` step of T064 decides each one from the records.
- C6 (item U4): "Open items".
- Measurement (T069 to T071): the instrument control comes first. The renderer heap comes through CDP after `HeapProfiler.collectGarbage`, with one heap snapshot for each scenario. The packaged service has no inspector, because the shell removes `BUN_INSPECT` and `BUN_JSC_*`; this stays. So T070 measures the service modules in process with `bun:jsc`, for attribution only. A forced garbage collection changes timing, so memory runs and time runs stay apart.
- "0.1.8 WP<n>" names a work package of the plan of 2026-12-11: WP0 T068; WP1 T069; WP2 T070; WP3 T071; WP5 T059; WP6 T072 and T060; WP7 T061; WP8 T062; WP10 T063.

## Open items and reviewer defaults

- The user approved the mockup on 2026-12-10 (T005). The boards do not draw these items, so they stay defaults or proposals: "Filter <n> files in grid"; the dark and forced-colors themes (the boards show the light theme only); main-session decision 2 (Git's default simplification only; spec Clarifications); the spec defaults that no board draws.
- T011 observed the order break in default mode on both hosts on 2026-11-26 (research.md R7). The unordered merge stays, because Git documents no order for this mode.
- The revision.c anchors are read at v2.52.0. T010 checks the behavior on the selected Git, not the line numbers.
- 005 follow-up, not changed here: 005 `readBlame` step 1 runs `ls-tree -z -l` (`commands.ts:288`) and parses the size. In a blobless clone it can meet the `BAD` size of research R2 P4. `BlameTreeFile` does not run step 1: it reads the size through `cat-file --batch-check` (D5 "Blame"). The 005 sources keep the exposure. Task T048 records it as a feature 005 follow-up. Closed 2026-12-10 by 005 T137: step 1 runs `ls-tree -z` without `-l`, and `cat-file --batch-check` gives the size.
- Closed (from the fix 4e8163be, 2026-12-11): after a commit whose reveal gives `absent`, the tree has no selection. So the next commit loads the root without a `reveal` and does not reveal the path again (`currentPath` in `src/frontend/state/commit-tree.ts`). Spec FR-025 says "When the commit holds the same path, the tree MUST reveal it." User decision 2026-12-14: the path the user chose last (by T or by a tree selection) stays the reveal target after a commit whose reveal gives `absent`. The next commit that holds the path reveals it again (FR-025). The target ends when the user chooses another path, or closes the File tree tab. Orchestrator refinement 2026-12-14 of the user decision: a tree selection also sets the target, and a "Reveal limit" result clears it, because that path can never reveal. Tasks.md T074 changes the code.
- Skipped on purpose: automatic rename following, a full-history toggle, a tree filter, a tree row menu, the B key in the tree, opening the tree at the diff line, syntax highlighting, and git-grep. Superseded in part by 026 (2026-12-14): 026 adds "Find in files…" with git-grep.
- Open (0.1.8 plan of 2026-12-11, item U4): C6, the windowed folder. The renderer holds a window, and the service gives pages. This changes the `readTree` contract. Plan it only if the re-derived B10 needs it. The user decides (tasks.md T064).
- Closed (note of 2026-12-11): the held value of B10 for the service and the shell. The held rule needs a forced garbage collection. In the packaged build, only the renderer has one (CDP). The service code has no garbage collection call, the shell removes `BUN_INSPECT` and `BUN_JSC_*` (`env_sanitize.rs`), and the T070 numbers are not for a budget. The user decides how B10 counts these processes before T065. User decision 2026-12-14: the held rule applies to the renderer only (approved). The service and the shell are counted by the existing 002 private-bytes peak and recorded apart ("Budget rules").
- Closed (note of 2026-12-11): T069 starts with a decision on the unmerged sampler commit d0405b81 (001 T426). The user or the main session decides before T069 runs. Main-session decision 2026-12-11 (delegated): d0405b81 gets a review and merges before T069. Its CDP buffer bounds are the instrument control. Its 001 task line uses the ID T426, and this branch already has another T426, so the merge needs a new ID for that line.
- Main-session decision 2026-12-11 (delegated): the 001 contract §1 and §6 change for the binary `output` frame (2c) is 001 tasks.md T430. T430 is done before T061.

## Phases

### Work packages, in run order

| WP | Scope | Depends on | Agent |
| --- | --- | --- | --- |
| WP0 | specs/014 documents, the D10 notes, the mockup, the budgets (T047), the 005 follow-up note (T048), the Ctrl+Shift+H delivery probe (T049) | — | implementer; mockup frontend-implementer; the user fixed the budgets on 2026-11-26; T049: scout runs |
| WP1 | `envelope.ts`, `operations.ts`, `limits.ts`, `errors.ts`, schemas, contract tests and vectors; local `cargo check` | WP0 | implementer |
| WP2 | `commands.ts` (path search), `history-search.ts`, `history-view.ts`, `tests/git/history-path*.ts`, H200KP and H1MP in `history-fixtures.ts`, argv tests | WP1 | implementer-xhigh |
| WP3 | `commit-tree.ts` (new), `blame.ts`, `session.ts`, `commands.ts` (`treeListArgs`), `tests/git/commit-tree.test.ts` | WP2 | implementer |
| WP4 | `ipc.rs`, `lib.rs`, `build.rs`, `capabilities/main.json` | WP1 | implementer (local Rust) |
| WP5 | `history/TreeBrowser.tsx`, `history/TreeFileView.tsx`, `state/commit-tree.ts` (all new), tests | WP1, T005 | frontend-implementer |
| WP6 | `state/history-view.ts`, `HistoryList.tsx`, `HistoryFilter.tsx`, `CommitChanges.tsx`, `shortcuts.ts`, `Workbench.tsx`, `bridge.ts`, DOM and key tests | WP3, WP4, WP5, T003, T004, T005, T049; 012 WP5; 013 WP5a | frontend-implementer |
| WP7 | `tests/windows/history-path-*`, `file-tree-*`, perf | WP6; 012 WP6 | implementer writes, scout runs; T050 (checks the T039 IME record): scout |
| WP8 | `tests/wsl/history-path-wsl.test.ts`, `file-tree-wsl.test.ts` | WP6 | implementer (WSL alone) |

Deviation from the design table: WP5 also waits for the mockup review (T005), not only WP6. The tree layout and its texts are part of the mockup.

012 WP5 delivers the History file-list row menu, the `commitFileList` key scope, and multi-select. 012 WP6 delivers the app-folder override (`readAppFolder` in `tests/windows/installed-app.ts`). 013 WP5a delivers the `shortcuts.ts` and `action-menu.tsx` changes with group 2. On 2026-12-03, 012 WP5 and 012 WP6 have landed: `commitFileList` and `BY_KEY` exist, and `readAppFolder` exists in `tests/windows/installed-app.ts` (012 commit f2e5c578, merged by 748e4cf3). `action-menu.tsx` exists since feature 004. 013 WP5a landed on 2026-12-11 (013 tasks T050 to T057 done).

Main risks: the unordered merge in WP2 (the 002 suites stay the gate), and the WP6 merge with the 012 and 013 frontend changes.

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

Row VI of the Constitution Check passes since 2026-12-13 (note N-3 closed). The row below is closed.

| Violation | Why needed | Simpler alternative rejected because |
|---|---|---|
| VI not met: packaged IME unverified (closed 2026-12-13: T039, T050, and T053 records in research.md R7) | No T039 CDP record and no T053 evidence existed then. Constitution 4.1.0 VI sets the evidence for H, F, and T on the non-editable file list: the CDP record with no composition, `isComposing` false, and the cited engine source. No guard and no control mutation apply there. Ctrl+Shift+H in the editable message filter field keeps the full rule: the guard, a red control mutation 9, and the CDP record of T053 (note N-3). When the harness cannot take the record, record here the cause and the research.md R7 line. | No other packaged signal shows that H, F, and T do nothing during a composition. The row closes when the T039 record meets constitution 4.1.0 VI and T053 closes with a red mutation 9 and a green unmutated rebuild. |
