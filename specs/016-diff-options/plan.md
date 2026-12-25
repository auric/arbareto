# Implementation Plan: Diff View Options and Comparisons

**Branch**: `016-diff-options` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/016-diff-options/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: approved by the user 2026-12-11, as recommended (local scratch mockup, boards M1 to M7; task T004). Every text of D9 and every default of spec.md Clarifications is approved.

## Summary

Every diff view gets four view options: a whitespace mode, the context count, "Show entire file", and "Word diff". The service adds Git's own options to the existing patch reads. It parses a new word-diff form. It refuses every hunk and line action on a comparison that it read with a non-default view. The History details pane gets a comparison view for two commits, a branch and HEAD, and a commit and the working tree. The listings reuse the 005 changed-file machinery.

Five facts drive the design (research.md R2 to R4):
- Plumbing reads take `--ignore-*`, `--unified=<n>`, and `--word-diff=porcelain` and ignore the UI keys. So no user configuration changes the view.
- Under `--ignore-space-change` and `--ignore-all-space`, a whitespace-only file prints no record (P1). That absence is the "No changes remain" signal.
- Non-default patches do not apply (P3, P8), and the actions apply the retained patch (R4). So actions need the default view, checked again in the service.
- The plumbing working-tree listing holds false rows for stat-only changes. Porcelain `git diff` drops them but writes the index (P4). Option C2 (user decision 2026-12-11) keeps the plumbing listing on the repository index and drops a candidate row only when Git's own content comparison (`diff-index --numstat`, then a patch for `-` `-` rows) finds no difference. No step writes an index.
- `--unified=20000` gives the whole file or a stated limit under the 001 bound (R3).

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun `1.5.0` (exact, `packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package and no new crate. Git commands only: `diff-files`, `diff-index`, `diff-tree`, `diff --no-index`, and `for-each-ref`. The working-tree listing uses `diff-index` on the repository index only (C2, 2026-12-11).

**Storage**: The renderer profile preferences (`src/frontend/state/preferences.ts`) hold the view options. The comparison mark is renderer state only. The service retains one comparison listing per view, as 005 retains commit listings.

**Testing**: Bun tests in real disposable repositories with Git oracles (`tests/git`). Contract and DOM tests (`tests/contracts`, `tests/vectors`). `cargo check` and `cargo test` for the new shell command. Packaged tests through the 012 app-folder override (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: "Budgets" below. They are proposals until the user fixes them in task T003, before any measurement (constitution VII). The user approved them as stated on 2026-12-11.

**Constraints**: No read writes the repository index, a ref, a working file, or the configuration (spec FR-005). No read runs textconv, an external diff, or a hook. The renderer sends option values, commit IDs, and full ref names; the service validates each.

**Scale/Scope**: Diff bounds of 001 FR-010 (1 MiB per version, 20,000 shown lines). List bound of 005 FR-012. One comparison listing per History view.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Every 016 operation reads. The working-tree listing reads the repository index with `diff-index` only; no step writes an index or runs a hook (research.md P4, C2 probes 2026-12-11). It refuses with `CONFLICTED` on unmerged entries. Hunk and line actions refuse in a non-default view, in the renderer and the service (D5). | Pass |
| II. TypeScript/Bun | Argument builders, the word-diff parser, the comparison reads, and the UI are TypeScript. Rust adds one thin command wrapper for `readCompareChanges` (D7). | Pass |
| III. Validated boundaries | The view options are a strict zod object with bounded values (contract Δ1). The new operation validates commit IDs and full ref names. Every read has a bound, a deadline, and Cancel. | Pass |
| IV. Real Git verification | Every story test compares with Git's own patch, word diff, two-tree listing, or working-tree comparison on a copy, in real disposable repositories (D8). The block tests check the index digest and every working byte. | Pass |
| V. Untrusted repositories | The explicit `--word-diff-regex` keeps repository attributes out (P5). `--no-textconv --no-ext-diff` stay. The working-tree listing takes the 001 read gate, trust class `reads`, as the status read (R5). | Pass, note N-1 |
| VI. Platform evidence | Packaged Windows tests through an app-folder copy (WP6). The feature adds no keyboard shortcut, so no new IME record applies (spec FR-017). S, U, and R keep their earlier records; T031 checks that they still arrive and now show the reason. WSL tests on `Ubuntu-26.04` (WP7). | Not verified (v0.1.8): T031 open parts, T033, T035, T036; note N-2. Update 2026-12-25: the T033 file is green in WSL |
| VII. Accessible and measured | Each control has a label, a tooltip, an accessible name, a pressed or checked state, and visible focus. Word-diff marks do not depend on color (D4). Budgets B1 to B7 cover timings, CPU, complete process-tree memory, input latency, and UI stalls. The user fixed them on 2026-12-11, B5 in the late batch. | Not verified (v0.1.8): T032 (B1 to B7 not measured), T031 (contrast, forced colors, 150 % and 225 % text sizes) |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/016-diff-options`. The contract lists only deltas. Earlier specs get "Superseded in part by 016" notes (T002). | Pass |

Notes from the second check:
- **N-1 (V)**: steps 2 and 3 of the working-tree listing run the clean conversion on candidate files. The read takes trust class `reads`, as the 001 status read. Task T009 records the code facts in research.md R7 before WP3. Changed 2026-12-11: gap G4 is retired; no private index exists.
- **N-2 (VI)**: The packaged run checks S, U, and R in a non-default view show the reason. Their key delivery records from 004, 008, and 012 stay valid until the WebView2 major version changes.

## Project Structure

### Documentation (this feature)

```text
specs/016-diff-options/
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
src/contracts/        envelope.ts (DiffView, readComparison, readCommitFile, readCompareChanges), operations.ts, limits.ts, errors.ts, schemas/
src/git-service/      commands.ts (view arguments, compare and working-tree forms), diff-view.ts (new: argument builder), word-diff-parser.ts (new),
                      comparison.ts, commit-changes.ts, compare-changes.ts (new), hunk-publish.ts, revert.ts, history-revert.ts
src-tauri/src/        ipc.rs (one command wrapper), schema.rs (generated schema read)
src/frontend/         state/preferences.ts, changes/ (toolbar, PatchView, word rows, HunkControls), history/ (CommitChanges, CommitActions, comparison pane),
                      branches/BranchActions.tsx, bridge.ts
tests/contracts/      diff-view-contract.test.ts, compare-contract.test.ts, DOM tests
tests/git/            diff-view.test.ts, word-diff.test.ts, compare-changes.test.ts, view-block.test.ts
tests/windows/        diff-options-packaged.test.ts, diff-options-perf.test.ts
tests/wsl/            diff-options-wsl.test.ts
```

**Structure Decision**: Keep the existing layers. The view options travel with each existing diff read. One new service module holds the comparison listings. No new view; the comparison uses the History details pane.

## Design

### Steps (riskiest proof first)

1. Probes T006 to T008 repeat research.md P1 to P6 on Git 2.55 and 2.56. The T008 C2 probes (2026-12-11) prove the working-tree steps. T009 records the trust code facts.
2. Contracts (WP1), then the service view options and the block (WP2), then the comparisons (WP3).
3. The mockup review (T004) gates the UI packages WP4 and WP5.

### D1 View arguments (spec FR-010 to FR-016)

- `diffViewArgs(view)` returns the view arguments of research.md R2 "Common argument rules" in a fixed order: whitespace, `--unified=<n>`, `--inter-hunk-context=0`, then the two word-diff options.
- The default view returns `--unified=3 --inter-hunk-context=0`. The tests compare it with today's output, so the default view does not change any existing diff (control: any byte difference turns the existing 001 and 005 suites red).
- Every patch builder that a diff view uses takes the view: `stagedPatchArgs`, `unstagedPatchArgs`, `untrackedPatchArgs`, `commitPatchArgs`, and the new working-tree patch form. The numstat builders do not.
- "Show entire file" is the renderer flag; the service gets `context: 20000` (research.md R3).

### D2 Empty result under a whitespace mode (spec FR-012)

- The patch read with view arguments ends with exit 0 and no file record for the path. The file list holds the path. The result is the state `whitespace-only`. No hunk shows.
- Any other empty record keeps its existing meaning.

### D3 Word diff (spec FR-015)

- New parser `word-diff-parser.ts`: file header as the existing parser; `@@` header ranges; then lines that start with ` `, `-`, `+`, or `~`. A `~` line ends a row. Any other first byte is `MALFORMED_GIT_OUTPUT`.
- A row is a list of segments `{kind: "same" | "removed" | "added", text}`. Text is UTF-8 checked as today; invalid bytes keep the 001 rule.
- The row count counts against `CANONICAL_DIFF_LINES`. The patch byte bound stays.

### D4 Toolbar and rows (spec FR-010 to FR-018)

- The toolbar sits in the existing diff header of `PatchView`, in this order: Whitespace menu button, Fewer context lines, the count text, More context lines, Show entire file, Word diff, Default view. One Tab stop with roving focus, as other toolbars.
- The Whitespace button shows an icon and, in a non-default mode, the mode text. The toggles use `aria-pressed`.
- Word rows: removed words have a line-through and a "−" prefix mark in the removed color; added words have an underline and a "+" prefix mark in the added color. In forced colors, the marks and the text decorations stay; the colors map to `Mark` and `Highlight` system colors. Screen readers get "removed: <text>" and "added: <text>" through visually hidden text.
- An option change sends a new read. The previous read is canceled (spec FR-018). The diff region keeps the scroll position at the first changed line of the selected hunk when the hunk still exists, else at the top. Built 2026-12-24 (T043; 0cb6af2e, ac20c602, 55e0e35d): Previous hunk and Next hunk scroll only when the hunk is not fully in view. Its first line then goes to the top edge. In Word diff, History and Compare now also show the hunk count and the two hunk buttons. Known limit: Word diff with Show entire file goes to the first change of the file.
- Preferences: `diffView: {whitespace, context, entireFile, words}` joins `Preferences` with the same range checks as `PANE_BOUNDS`.
- Mockup answer 2 (approved 2026-12-11): Fewer or More while Entire file is on turns Entire file off, and the stored count steps by 1.
- Mockup answer 5 (approved 2026-12-11): "Default view" is unavailable with DEFAULT_VIEW_ON when the view is already the default.
- Accepted default (user decision 2026-12-14): the Whitespace menu stays open after a choice, as the Pull menu "Set default action" radio group does (`PullSplitButton.tsx`). Both use radio items of the Base UI menu, which keep the menu open by default (`closeOnClick` false).
- Placement (user decision 2026-12-17): the toolbar sits in the diff header, not in a row of its own. On freeze #3 (6660f454), a separate toolbar row cost History diff lines at 720 DIPs wide (012 tasks.md T090 note). Commit e0bb7500 moves the toolbar into the header.
- Default (main session, 2026-12-18): the History diff header wraps its controls only when they do not fit. The path shrinks first.
- Default (main session, 2026-12-18): in the Commit view diff header, the reason line goes last. The toolbar joins the heading line from about 950 DIPs wide.
- Measurement (test app, 2026-12-18): at 1280x800, the History header is 70.8 px high when it wraps. No control overflows in 16 cases.

### D5 Block of hunk and line actions (spec FR-020, FR-021)

- Renderer: `HunkControls` and the History hunk group read `isDefaultView(view)`. In a non-default view, each hunk and line item shows the D9 reason and the "Default view" button. S, U, and R show the reason. Line selection does not start.
- Service: the retained comparison (`comparison.ts`) and the retained commit listing file read (`commit-changes.ts`) record the view. `hunk-publish.ts` `admit` and the revert and cherry-pick admits of 008 and 012 refuse a non-default view with `UNSUPPORTED_COMPARISON` reason `view-options` before any approval or Git process.
- Tests send the action request directly to the service for a non-default comparison and assert the code, the reason, the index digest, and every working byte (SC-004).

### D6 Comparisons (spec FR-030 to FR-038)

- `readCompareChanges` takes `left` and `right` sides (contract Δ3). The service resolves a branch through `for-each-ref` with the exact-name check (research.md P6), and HEAD from the status snapshot.
- Two commits: the 005 two-tree listing and file read with `base = left` and `oid = right`. The retained listing gets a `changesId`, so `readCommitFile` reads its files with a view.
- Working tree: the three C2-diff steps of contract Δ3 on the repository index (user decision 2026-12-11). No private index and no `GIT_INDEX_FILE`. The unmerged-entry refusal `CONFLICTED` comes first, from the status snapshot, before any Git process. The file read follows contract Δ4. The view re-reads on each 001 status change event.
- Same commit: the service returns the state `same-commit` and no listing.
- Mockup answers (approved 2026-12-11): 1. No index-write refusal under C2; `CONFLICTED` stays. 3. "Swap sides" shows only for the two-commit comparison, not for a branch with HEAD. 4. The working-tree header uses CMP_HEADER_WT; spec FR-033 is aligned to it.
- The renderer holds the mark per repository view. The History details pane shows the comparison header, the 005 changed-file region, and the diff region. Selecting a History row or "Close comparison" ends it.
- Menu: 010 commit menu gains the "Compare" group before "Copy commit ID" (spec FR-030). 004 branch menu gains the item after "Add worktree for this branch…" (spec FR-031). No item has a key.
- Decision 2026-12-11 (main session): the marked commit is the left side. "Compare with marked commit" reads `left` = the marked commit and `right` = the row commit.
- Decision 2026-12-11 (main session): "Open submodule" stays in the comparison. It is navigation. Spec FR-036 bans only the 012, 013, blame, and difftool actions.
- Orchestrator default (2026-12-14, merge): the commit menu order is Bisect (024), then Compare (016), then "Find in files…" (026), then "Copy commit ID".
- Orchestrator default (2026-12-14, merge): the History pane layout saves the tree or flat choice of the Compare list, as it does for the other History lists.

### D7 Rust shell

- `ipc.rs` gains the `readCompareChanges` command wrapper on the pattern of `readCommitChanges`. `schema.rs` reads the regenerated schema.

### D8 Tests, oracles, and control mutations

Oracles: Git's own commands with the same options, run by the test on the same fixture: `diff-files`, `diff-index --cached`, `diff-tree`, `diff --no-index` with each view; `--word-diff=porcelain` with the explicit regex; `diff-tree -r --raw -M -l1000` for two commits; the FR-035 command (porcelain `git diff --raw -z -M -l1000 --no-abbrev --ignore-submodules=dirty <commit> --`) on a disposable copy made before the read, for the working-tree listing (it may write the copy's index; the test never runs it on the fixture under test).

Control mutations (each turns the named test red, then is reverted):
1. Drop the whitespace argument from `diffViewArgs`: `diff-view.test.ts` mode cases.
2. Remove the service `view-options` refusal: `view-block.test.ts` direct-request cases.
3. Replace the working-tree listing with porcelain `git diff --raw`: the index SHA-256, modification-time, and hook-marker cases of `compare-changes.test.ts` (changed 2026-12-11).
4. Drop the explicit `--word-diff-regex`: the P5 attribute case of `word-diff.test.ts`.
5. Change the entire-file count to 9000: the 20,000-line case of `diff-view.test.ts`.
6. Drop the exact-refname check: the `refs/heads/x` versus `refs/heads/x/y` case of `compare-changes.test.ts`.
7. Show a stale read result: the newest-read DOM case.
8. Keep every candidate (skip step 2): the stat-only cases of `compare-changes.test.ts` (added 2026-12-11).
9. Replace step 2 with `hash-object --stdin-paths`: the two CRLF-in-index cases (F1 cases A and B).
10. Keep each `-` `-` record (skip step 3): the stat-only binary case.
11. Remove the `reads` gate of `readCompareChanges`: the unapproved clean-filter case (the filter marker appears).
12. Remove the unmerged check: the `CONFLICTED` case.

### D9 Texts (approved 2026-12-11)

All texts follow ASD-STE100.

| ID | Text |
|---|---|
| WS_BUTTON | "Whitespace" (tooltip "Whitespace: <mode>") (approved 2026-12-11) |
| WS_ALL | "Show all whitespace" (approved 2026-12-11) |
| WS_EOL | "Ignore whitespace at line end" (approved 2026-12-11) |
| WS_CHANGE | "Ignore whitespace changes" (approved 2026-12-11) |
| WS_ALL_IGNORE | "Ignore all whitespace" (approved 2026-12-11) |
| CTX_FEWER | "Fewer context lines" (approved 2026-12-11) |
| CTX_MORE | "More context lines" (approved 2026-12-11) |
| CTX_COUNT | "<n> context lines" / "1 context line" (approved 2026-12-11) |
| CTX_MIN | "0 context lines is the minimum." (approved 2026-12-11) |
| CTX_MAX | "20,000 context lines is the maximum." (approved 2026-12-11) |
| ENTIRE | "Show entire file" (count text while on: "Entire file") (approved 2026-12-11) |
| WORDS | "Word diff" (tooltip "Show changed words in the line. Rows show no line numbers.") (approved 2026-12-11) |
| DEFAULT_VIEW | "Default view" (tooltip "Show all whitespace, 3 context lines, and no word diff.") (approved 2026-12-11) |
| WS_EMPTY | "No changes remain when whitespace is ignored." (approved 2026-12-11) |
| VIEW_BLOCK | "Hunk and line actions need the default view." (approved 2026-12-11) |
| WORD_REMOVED / WORD_ADDED | "removed:" / "added:" (screen reader text) (approved 2026-12-11) |
| MARK | "Mark for comparison" (approved 2026-12-11) |
| UNMARK | "Clear comparison mark" (approved 2026-12-11) |
| MARK_BADGE | "Marked for comparison" (accessible name and tooltip of the row mark) (approved 2026-12-11) |
| CMP_MARKED | "Compare with marked commit (<short ID>)" (approved 2026-12-11) |
| CMP_NO_MARK | "No commit is marked." (approved 2026-12-11; replaces "Mark a commit for comparison first.", mockup text 2) |
| CMP_SELF | "This commit is the marked commit." (approved 2026-12-11) |
| CMP_WORKTREE | "Compare with working tree" (approved 2026-12-11) |
| CMP_BRANCH | "Compare with current branch (<current>)" / "Compare with HEAD" (approved 2026-12-11) |
| CMP_BRANCH_CURRENT | "This branch is the current branch." (approved 2026-12-11) |
| CMP_BRANCH_UNBORN | "The current branch has no commit yet." (approved 2026-12-11) |
| CMP_HEADER | "Comparing <left ID> <left subject> with <right ID> <right subject>" (approved 2026-12-11) |
| CMP_HEADER_WT | "Comparing <ID> <subject> with the working tree" (approved 2026-12-11) |
| CMP_SWAP | "Swap sides" (approved 2026-12-11) |
| CMP_CLOSE | "Close comparison" (approved 2026-12-11) |
| CMP_UNTRACKED | "Untracked files are not shown." (approved 2026-12-11) |
| CMP_SAME | "Both sides are the same commit." (approved 2026-12-11) |
| CMP_READING | "Reading the comparison…" (with Cancel) (approved 2026-12-11) |
| CMP_GROUP | "Compare" (commit-menu group label) (approved 2026-12-11) |
| CMP_MARKED_NONE | "Compare with marked commit" (no short ID part while nothing is marked; unavailable with CMP_NO_MARK) (approved 2026-12-11) |
| TOOLBAR_NAME | "Diff view options" (toolbar accessible name) (approved 2026-12-11) |
| DEFAULT_VIEW_ON | "The default view is on." (reason when "Default view" is unavailable) (approved 2026-12-11) |
| VIEW_BLOCK_S / VIEW_BLOCK_U | "Stage hunk is unavailable." / "Unstage hunk is unavailable." plus VIEW_BLOCK, after S or U in a non-default view (approved 2026-12-11) |
| CMP_CANCELED | "The read stopped. Use Refresh to read the comparison again." (approved 2026-12-11) |
| CMP_EMPTY | "The two sides have no changed file." (approved 2026-12-11) |
| CMP_LIMIT | "This comparison holds more changed files than Arbareto shows. Arbareto shows the first <n>." (approved 2026-12-11) |
| CMP_PANE | "Comparison" (pane heading while the read runs or fails; CMP_HEADER replaces it with the result) (approved 2026-12-12) |
| CMP_FILES | "Changed files (<n>)" (005 heading, reused) (approved 2026-12-12) |
| CMP_GONE | "<branch> no longer exists here. Select Close comparison." (`UNKNOWN_TARGET` with cause `branch-missing` on a branch side, contract Δ3) (approved 2026-12-12; see the note below) |
| CMP_OUTPUT_LIMIT | "Git lists more than Arbareto reads for this comparison. Use Git in a terminal." (`OUTPUT_LIMIT`) (approved 2026-12-12) |
| CMP_INVALID | "Arbareto cannot read the changed files: INVALID_REQUEST." (005 code form, reused) (approved 2026-12-12) |
| WS_NAME | "Whitespace" in the default mode, else "Whitespace: <mode>" (accessible name of WS_BUTTON) (approved 2026-12-12) |
| VIEW_BLOCK_R | "Revert hunk is unavailable." With selected lines: "Revert <n> lines is unavailable." or "Revert line is unavailable." Plus VIEW_BLOCK, after R in the Commit view in a non-default view (approved 2026-12-12) |
| VIEW_BLOCK_HS / VIEW_BLOCK_HR | "Cherry-pick hunk is unavailable." / "Revert hunk is unavailable." plus VIEW_BLOCK, after S or R in History in a non-default view. With selected lines, the lead uses the 012 line item label, for example "Revert 3 lines" or "Cherry-pick line" (approved 2026-12-12) |

CMP_GONE note: the `UNKNOWN_TARGET` value of `readCompareChanges` names the failing side and its cause (contract Δ3, added 2026-12-12). Only the cause `branch-missing` on a branch side shows CMP_GONE, with the short branch name. The causes `not-commit`, `commit-missing`, and `unborn-head` keep the 005 code form.

VIEW_BLOCK_R note: the Commit view lead uses the 008 item label (`revertLinesLabel`). For one line it gives "Revert 1 line is unavailable.", not "Revert line is unavailable." This one-word difference is open (waits for the user's approval, 2026-12-24, tasks.md T042).

### D10 Earlier spec lines

T002 appends "Superseded in part by 016 (2026-12-10): …" to each rule of spec.md "Supersedes". Find each rule by its ID.

### Invariants

- The default view gives byte-equal hunks to today's reads.
- No 016 read writes `.git/index` (SHA-256 and modification time equal before and after) or runs a hook.
- Steps 2 and 3 use Git's conversion with the index loaded. A row is dropped only on Git's own "equal content" result; every unknown stays listed (research.md R7).
- A non-default comparison never reaches `git apply`.

## Mockup boards (batched user review, task T004)

Mockup needed for each board. Light, dark, and forced-colors themes; compact and comfortable density.

- **M1 Diff toolbar**: default; each whitespace mode; 0 and 20,000 context lines at their limits; Entire file on; Word diff on; all options on together.
- **M2 Action block**: the Commit view hunk with the VIEW_BLOCK reason and "Default view"; the History hunk "More actions" group with the reason; the reason after S, U, and R.
- **M3 Empty and limit states**: WS_EMPTY; the 001 limit text with Entire file on.
- **M4 Word rows**: unchanged, removed, and added segments; joined rows; forced colors.
- **M5 Commit menu**: the "Compare" group in 010 order; the marked row badge; the unavailable items with reasons.
- **M6 Branch menu**: the new item, on a local branch, a remote-tracking branch, the current branch, and a detached HEAD.
- **M7 Comparison pane**: two commits, branch with HEAD, working tree with CMP_UNTRACKED, same commit, reading with Cancel, list at its bound, missing object, unmerged entries (`CONFLICTED`; changed 2026-12-11 from "an index-write refusal"), and the constrained window profile ("Changes" tab).

## Budgets (approved by the user 2026-12-11)

User decision 2026-12-11: approved as stated: B1 to B7. The next decision fixes the B5 fixture name.

Main-session decision 2026-12-11 (T003): the clean B5 fixture is `PERF_L` (fixture "L": 50,000 files, 100,000 commits, 256 refs) of `tests/windows/perf-fixtures.ts`. It is the largest fixture of that file, and `tests/git/poll-cost.test.ts` uses it for status.

User decision 2026-12-11 (late batch): B5 is ≤ 2.5 s for 2,000 stat-dirty files with the exact C2-diff method, re-measured on a quiet PC. Clean repositories keep the existing B5 budget. Reason: no C2 step refreshes the index, so each read checks every stat-dirty file again (C2 probes: about 2.0 s on the reference PC, 2.3 s to 5.9 s under other load).

Measured on the packaged build on the reference PC, cold and warm. B1 to B5 record CPU and complete process-tree memory by the 002 rule. B6 records input latency and UI stalls (constitution VII).

| ID | Measure | Proposal |
|---|---|---|
| B1 | Option change to the new diff shown, 005 fixture files | ≤ 150 ms (005 FR-007) |
| B2 | Entire file of a 20,000-line file shown | ≤ 400 ms cold, ≤ 250 ms warm |
| B3 | Word diff of a 5,000-line changed file shown | ≤ 300 ms |
| B4 | Two-commit listing of 1,000 changed files shown | ≤ 300 ms (005 FR-007 list time) |
| B5 | Working-tree listing. Clean: `PERF_L` (fixture "L": 50,000 files, 100,000 commits, 256 refs) of `tests/windows/perf-fixtures.ts`, the largest existing status perf fixture (fixed 2026-12-11, T003). Stat-dirty: 2,000 stat-dirty files, C2-diff method, quiet PC | Clean: ≤ Git's own `git diff --raw` time on a copy + 150 ms. Stat-dirty: ≤ 2.5 s (user decision 2026-12-11) |
| B6 | Input latency and UI stalls during every read of B1 to B5 | 001 SC-005: 95% of inputs acknowledged within 100 ms, each within 500 ms, no interface task above 500 ms |
| B7 | Median time ratio to Git Extensions 7.2.1 under matched conditions, for a whitespace-mode change and a two-commit comparison | ≤ 1.0 (001 SC-015) |

## Open items and product questions

Defaults chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11 (spec Clarifications):
- Q1: Hunk and line actions only in the default view (recommended), or also with other context counts after a later qualification.
- Q2: Options persist across restarts (recommended), or reset per session.
- Q3: Two commits through the mark flow (recommended), or Ctrl+click multi-select in the History list.
- Q4: Branch comparison as two trees (recommended), or also a merge-base option.
- Q5: No keys for the options (recommended), or keys after a key and IME review.
- Closed 2026-12-11: Q6: Gap G5 (contracts/operations.md): pick option A, B, or C for the working-tree comparison read. No default. G5 blocks T022 and WP3.
- User decision 2026-12-11: approved as stated: Q1, Q2, Q3, Q4, Q5. Q6 stays open; a probe is pending.
- User decision 2026-12-11 (late batch): Q6 closed with option C2, the read-only listing on the repository index. Technical refinement: the C2-diff step 2 (contract Δ3). G5 no longer blocks T022 or WP3.

## Phases

### Work packages, in run order

- **WP0** (T001 to T009): documents, supersede notes, budgets, mockup, analyze, probes.
- **WP1** (T010 to T013): contracts, schema export, Rust wrapper, bridge.
- **WP2** (T014 to T020): service view options, word-diff parser, empty state, the service block.
- **WP3** (T021 to T023): comparison listings and file reads. Gated by WP1 and T009 (Q6 closed 2026-12-11).
- **WP4** (T024 to T026): toolbar, preferences, word rows, the renderer block. Gated by T004.
- **WP5** (T027 to T029): menus, mark, comparison pane. Gated by T004.
- **WP6** (T030 to T032): packaged tests and budgets.
- **WP7** (T033): WSL.
- **WP8** (T034 to T038): review, runs, converge, analyze.

## Agent context

No agent context file changes.

## Complexity Tracking

No violation. Row VII passed 2026-12-11, when the user fixed B1 to B7.
