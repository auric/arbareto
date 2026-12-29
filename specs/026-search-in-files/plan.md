# Implementation Plan: Search in Files

**Branch**: `026-search-in-files` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/026-search-in-files/spec.md`

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Scope note 2026-12-15 (user decision)**: User Story 5 (search in a WSL repository) moves to 0.1.9. 0.1.8 refuses a WSL search and a WSL `probeOnly` request with `WSL_UNSUPPORTED` and the text "Find in files is not available for WSL repositories yet." (user decision 2026-12-16). Moved tasks: T014, T024 (`grepProbe` only), the WSL route of T022, T040, and the T040 part of T043 (tasks.md moved list). Update 2026-12-25: User Story 5 is built, and `file-search-wsl.test.ts` is green (merge 6412e838).

**Mockup**: approved by the user 2026-12-11 (late batch): local scratch mockup, boards S1 to S8 (task T004). The texts of D7 and the answers in D7a and D8 are approved. The user approved the defaults of spec.md on 2026-12-11.

## Summary

Ctrl+Shift+F opens a search view in place of the History list. Git searches the files of one commit or of the working tree with `git grep`. The service parses the NUL-separated records, bounds them, and returns groups per file. A match opens in the 014 File tree content, the 005 blame view, or the 005 diff. Working-tree matches open in a new working-file read and the Commit view.

Four facts drive the design (research R2 to R4):
- `-z -n --column -I` gives one exact record per match. Without `-I`, binary matches print English text.
- Repository configuration can inject color, recurse into submodules, and change the pattern type. Fixed flags override each of them.
- `-F` has the 002 `\E` defect. `-E` matches bytes, not characters. So fixed mode refuses `\E`, and regex mode uses `-P` behind a probe.
- Git documents no exit status except for `-q`. The outcome rests on `builtin/grep.c` and on the parsed records.

## Technical Context

**Language/Version**: TypeScript `^7.0.2`, Bun, version as `package.json` pins (`packageManager`), Rust 1.99.0 (`rust-toolchain.toml`).

**Primary Dependencies**: No new package and no new crate. Git commands: `grep` and, for the probe, `init --bare` and `fast-import`.

**Storage**: None. Every 026 step reads. The service keeps the probe result per Git installation per session.

**Testing**: Bun tests in real disposable repositories with `git grep` oracles (`tests/git`). Contract and DOM tests (`tests/contracts`, `tests/vectors`). Packaged tests through the 012 app-folder override (`tests/windows`). WSL tests in `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.56.0.windows.2 on the reference PC. WSL2 repositories run the distro's Git. The Git floor stays 2.55.0.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: The budgets in "Budgets". The user approves them before any measurement (task T005, constitution VII).

**Constraints**: No 026 step writes a file, changes a ref, or runs a repository program. The renderer sends a scope, text, and flags that the service validates. No search text, line text, or file content enters a log (spec FR-028).

**Scale/Scope**: At most 10,000 matches, 64 MiB of Git output, and an 8 MiB result per search. One search per view at a time.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1. Version 4.2.1 is in force since 2026-12-14. This check is not repeated yet.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Every 026 operation reads. `--no-optional-locks` keeps Git from writing the index. No ref change, no file write. | Pass |
| II. TypeScript/Bun | The search, the parser, the probe, and the UI are TypeScript. Rust adds two thin command wrappers (D6). | Pass |
| III. Validated boundaries | Two new read operations with zod schemas (contract Δ1, Δ2). The service validates the scope, the text, and the flags before any Git process. Each read has a bound, a deadline, and Cancel. | Pass |
| IV. Real Git verification | Every story test compares with Git's own `git grep -z -n --column -I` in real disposable repositories (D8). | Pass |
| V. Untrusted repositories | Fixed flags override color, submodule recursion, textconv, and pattern type (research R2). The commit search reads raw blobs. The working-tree search ran a `core.fsmonitor` canary (research R2), so it needs the trust approval of the `reads` class first (`src/git-service/trust.ts`). Paths and lines show as plain text. Stderr shows as plain text without classification. | Not verified (v0.1.8). Note (2026-12-20): 0.1.8 breaks FR-028. The 018 command log keeps the grep argv with the search text, and Save as writes it to a file (T047). README.md "Known issues" records it (added 2026-12-20). Amended 2026-12-24: T047 fixed this on the trunk for 0.1.9. |
| VI. Platform evidence | Packaged Windows tests through an app-folder copy (WP6). WSL tests on `Ubuntu-26.04` (WP7). Ctrl+Shift+F acts only on a non-editable focus: T035 records the CDP evidence of constitution VI, and T037 checks it. The text field is editable: T036 keeps the full IME evidence for Enter. Note (2026-12-20): 0.1.8 refuses WSL repositories with `WSL_UNSUPPORTED` (user decision 2026-12-16), so the WP7 WSL tests (T040, T043) move to 0.1.9. The IME evidence of T035 and T036 is waived for 0.1.8 (user decision 2026-12-16). | Not verified (v0.1.8): open T035 to T037, T040, T043. Target: 0.1.9. Update 2026-12-25: T040 is done |
| VII. Accessible and measured | Every control has a label, a tooltip with its key, an accessible name, and visible focus. The results list is one Tab stop with roving focus. Budgets B1 to B7 are approved by the user 2026-12-11 (T005), before any measurement. Note (2026-12-20): no B1 to B7 measurement ran, and fixture T100K is not built (T017, T038, T039 open). Update 2026-12-25: the fixture is built, and T039 is open. | Not verified (v0.1.8): open T038, T039. Target: 0.1.9 (user decision 2026-12-20) |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/026-search-in-files`. The contract lists only deltas. Earlier specs get "Superseded in part by 026" notes (T002). | Pass |

Notes:
- **N-1 (Delivery Gates)**: correctness oracles (SC-001 to SC-003, SC-007), the trust boundary (FR-005, FR-006), accessibility (SC-006), budgets (SC-005), and platform qualification (WP6, WP7) are defined here. Task T041 is the independent review.
- **N-2 (destructive safeguards)**: 026 has no destructive operation. No confirmation, no stale-selection refusal of a mutation, and no re-read after an interrupted mutation apply. The read rules apply instead: Cancel leaves no Git process (SC-004), and a late response of an older search changes nothing (data-model §7, task T025).

## Project Structure

### Documentation (this feature)

```text
specs/026-search-in-files/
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
src/contracts/operations.ts        # searchFiles, readWorkingFile schemas
src/contracts/grep-probe.ts        # probe stream and expected records (new)
src/git-service/commands.ts        # grepArgs builder
src/git-service/grep-parser.ts     # record parser (new)
src/git-service/file-search.ts     # searchFiles, probe, bounds (new)
src/git-service/working-file.ts    # readWorkingFile (new)
src/frontend/history/SearchView.tsx  # search view (new)
src/frontend/state/file-search.ts  # renderer state (new)
src/frontend/keyboard/shortcuts.ts # Ctrl+Shift+F, B, D in the results scope
src-tauri/src/                     # two command wrappers
tests/git/file-search*.test.ts, tests/contracts/file-search*.test.ts, tests/windows/file-search-packaged.test.ts, tests/wsl/file-search-wsl.test.ts
```

## Design

### Steps (riskiest proof first)

1. The record parser and the argv against hostile configuration and special paths (WP1).
2. The probe on Windows and on `Ubuntu-26.04` (WP1, WP7).
3. The bounds and Cancel (WP2).
4. The view and the targets (WP4, WP5).

### D1 Argument set (spec FR-004 to FR-006)

- Builder `grepArgs({scope, mode, matchCase, includeUntracked, text})` in `commands.ts`, on the `READ_OPTIONS` pattern: `--no-lazy-fetch --no-optional-locks --literal-pathspecs grep --no-color --no-recurse-submodules --no-textconv --full-name -I -n --column -z`, then `-i` when `matchCase` is false, then `-F` or `-P`, then `-e <text>`, then the commit OID for a commit scope or `--untracked` for the option, then `--`.
- Environment: `LC_ALL=C.UTF-8`, as the 002 search runs. The service runs Git with the work-tree root as its folder, so `--full-name` and the cwd agree.
- The commit OID is the full OID of a view row. The service never passes a ref name.

### D2 Record parser (spec FR-012)

- State machine over bytes: name to NUL, decimal line to NUL, decimal column to NUL, line bytes to LF. A missing field, a non-decimal field, a zero, or a stream that ends inside a record gives `MALFORMED_GIT_OUTPUT`.
- Commit scope: the name must start with the exact bytes `<oid>:`. Else `MALFORMED_GIT_OUTPUT`.
- A record whose path equals the path of the previous record joins its group. Another path starts a group.
- Line bytes above 1,024 are dropped while the parser still reads to LF. `shortened` records the cut.
- Unit vectors in `tests/git/grep-parser.test.ts` (valid and invalid record sets): paths with `:`, LF, `-`, and spaces; CRLF; NUL inside a line; a line of 70,000 bytes; a split of each field across frames.

### D3 Outcome, bounds, and Cancel (spec FR-014 to FR-019)

- Bound order: data-model §4. At a bound, the service sends the process `cancel` and returns `limited` with the kept records.
- Outcome table: research R4. Stderr is read in parallel up to 4 KiB; more bytes are dropped.
- Cancel from the renderer cancels the read slot. The view shows D7 "Canceled". The service returns no partial result.
- Deadline: the 001 read deadline. A deadline end gives the 001 deadline error.

### D4 Grep probe (spec FR-009)

- `src/contracts/grep-probe.ts` holds the fast-import stream (one commit, one file) and the expected records, as `matching-probe.ts` does. The service runs the probe in a session folder, then removes it (002 R4 `fs.rm`).
- Fixed fail: every search refuses with `SEARCH_UNSUPPORTED` reason `matching`. Regex fail: the regex toggle is unavailable. A regex request refuses with `SEARCH_UNSUPPORTED` reason `regex`.
- Added 2026-12-25: regex unknown (the regex run gave `GIT_FAILED`): the toggle stays available, and the next open of the view probes again. A regex request probes again. It refuses with `GIT_FAILED` when that run also fails, and the view shows D7 "Git failed".
- WSL: the probe runs through a `grepProbe` shell script, as the 002 `matchingProbe` script does (T024). Until that script exists, a WSL search refuses with `WSL_UNSUPPORTED` (decision 2026-12-16). Update 2026-12-25: the script exists, and no WSL search refuses for this reason.
- The view asks for the probe result when it opens, through `searchFiles` with `probeOnly: true` (contract Δ3). The answer is data-model §5.

### D5 Targets (spec FR-020 to FR-025)

- Commit match, select: the right region switches to the 014 "File tree" tab and sends `readTree {viewId, oid, reveal: path}`. After the content read, the content scrolls to `line` and marks the line with the `--selected-row` token (`src/frontend/index.css`). The mark is not a selection, so 004 FR-118 text selection stays free.
- Commit match, B: open the 005 `BlameView` with the 014 tree source and `line`. Back returns to the search view, which keeps its result and selection.
- Commit match, D: the right region switches to "Changed files". When the 005 changed-files list holds the path, the renderer selects it and scrolls the diff to the first hunk whose new-side range holds `line`. The list is already loaded for the selected commit. Without the path, D is unavailable with D7 "Not changed (commit)".
  - Amended 2026-12-25 (spec FR-024 wins): the diff scrolls to `line` itself in the first hunk whose new-side range holds it. A line that is already in view does not move. Without such a hunk, the diff does not move. The 016 word diff has no line numbers, so it shows the hunk.
- Working-tree match, select: `readWorkingFile` (contract Δ2). The right region shows a "Working file" pane with the 014 content renderer. `lineState` `changed` or `beyond` shows D7 "Line changed".
- Working-tree match, D: when the 004 status rows hold the path, the window switches to the Commit view with that row selected. Else D7 "No working changes".
- Working-tree match, B: unavailable, D7 "Blame working tree".
- The search view keeps its result when the user goes to Blame or the Commit view and comes back. A new search replaces it.
- Added 2026-12-15 (approved by the user): the marked line has `aria-current="true"` and the visually hidden D7 "Match line" name. A left bar of `--marker-width` in `--accent-role` marks it. Forced colors draw the bar in `Highlight`. This applies to the File tree content and the "Working file" pane.
- Added 2026-12-15 (approved by the user): a commit that the shown History list does not hold, a limited listing, and an incomplete status read each state their D7 reason. The status bar and the row menu show the listing and status reasons.
- Note 2026-12-11: the 014 File tree and its content renderer are not on this branch. Until 014 merges, the "Working file" pane uses a stand-in line view in `SearchView.tsx` (`WorkingFilePane`). After the 014 merge, task T033 replaces it with the 014 content renderer.

### D6 Rust shell

- Two command wrappers for `searchFiles` and `readWorkingFile`, on the pattern of the 014 `readTree` wrapper. The `grepProbe` WSL script joins the shell script allow-list (D4). No other shell change.

### D7 Texts (approved 2026-12-11)

The user approved every text below with the T004 mockup on 2026-12-11 (late batch). Each count takes its singular form at 1. In sentences, `<scope>` reads in lower case: "commit <short ID>" or "the working tree".

| Key | Text |
|---|---|
| Menu item | Find in files… (Ctrl+Shift+F) (approved 2026-12-11) |
| Heading, commit | Find in files: <short ID> (approved 2026-12-11) |
| Heading, working tree | Find in files: working tree (approved 2026-12-11) |
| Field label | Text to find (approved 2026-12-11) |
| Field placeholder | Find text in files (approved 2026-12-11) |
| Search button | Search; tooltip "Search (Enter)" (approved 2026-12-11) |
| Cancel button | Cancel; tooltip "Cancel (Esc)" (approved 2026-12-11) |
| Back button | Back to History; tooltip "Back to History (Esc)" (approved 2026-12-11) |
| Scope label | Search in (approved 2026-12-11) |
| Scope options | Working tree / Commit <short ID>; after the History selection moved, also the current scope as a third option (approved 2026-12-11) |
| Scope in sentences | commit <short ID> / the working tree (approved 2026-12-11) |
| Toggle | Match case (approved 2026-12-11) |
| Toggle | Regular expression (approved 2026-12-11) |
| Toggle | Include untracked files (approved 2026-12-11) |
| Probe running | Checking how this Git searches text… (approved 2026-12-11) |
| Running | Searching… (approved 2026-12-11) |
| Summary | <n> matches in <m> files in <scope>. Binary files are not searched. (approved 2026-12-11) |
| Summary, count 1 | 1 match in 1 file in <scope>. Binary files are not searched. (approved 2026-12-11) |
| No match | No matches in <scope>. (approved 2026-12-11) |
| Canceled | Search canceled. (approved 2026-12-11) |
| Limit, matches | Search stopped at 10,000 matches. (approved 2026-12-11) |
| Limit, output | Search stopped at 64 MiB of Git output. (approved 2026-12-11) |
| Limit, result | Search stopped at the result size limit. (approved 2026-12-11) |
| Limit count, below the limit text | <n> matches in <m> files are shown. (example: 10,000 matches in 1,204 files are shown.) (approved 2026-12-11) |
| Stderr | Git reported problems. The result can be incomplete. (approved 2026-12-11) |
| Git output control (opens the Git error text) | Git output (approved 2026-12-11) |
| Git failed | Git cannot run this search. (GIT_FAILED) (approved 2026-12-11) |
| Regex unavailable | This Git cannot search with regular expressions. (approved 2026-12-11) |
| Matching unavailable | This Git cannot search text with the required case rules. Search is not available. (approved 2026-12-11) |
| WSL unavailable (`WSL_UNSUPPORTED`) | Find in files is not available for WSL repositories yet. (approved by the user 2026-12-16) Update 2026-12-25: removed, because T024 is built. |
| Text refusals | the 002 FR-026 and FR-028 texts (approved 2026-12-11) |
| Command log search text (018 command log, tasks.md T047) | (search text); a search line reads `git grep … -e (search text)` (approved by the user 2026-12-20) |
| Shortened line | Line shortened to 1,024 bytes. (approved 2026-12-11) |
| Working-file pane heading | Working file (approved 2026-12-11) |
| Line changed | This line changed after the search. Search again. (approved 2026-12-11) |
| Blame working tree | Blame shows committed lines. Search a commit to blame this line. (approved 2026-12-11) |
| Not changed (commit) | This commit does not change this file. (approved 2026-12-11) |
| No working changes | This file has no working changes. (approved 2026-12-11) |
| Commit not in the shown History list (select, D, and B) | The 019 notice "Commit <short ID> is not in the shown history." with its actions, in the search view. Its Clear filter also clears the 014 path filter. (approved by the user 2026-12-15) |
| Listing limited (D, the path is not in a limited listing of the commit) | This commit lists too many files. Arbareto cannot open this match. (approved by the user 2026-12-15) |
| Status incomplete (working-tree D, the path is not in a status read that is not complete) | The list of changed files is not complete. Arbareto cannot show this diff. (approved by the user 2026-12-15) |
| Match line, screen-reader name of the marked line | Match line (approved by the user 2026-12-15) |
| Row menu | Show diff (D) / Blame (B) / Copy path / Copy line (approved 2026-12-11) |
| Group heading | <path> (<n>) (approved 2026-12-11) |
| Match row | <line>:<column> <line text> (approved 2026-12-11) |

### D7a Keys and focus scopes

- Ctrl+Shift+F acts on these non-editable focus scopes: the History list, `commitFileList`, the File tree, the History diff body, and the results list (`fileSearchResults`, new). In the results list, it moves the focus to the text field.
- Orchestrator default 2026-12-14: the File tree content region counts as part of the File tree scope.
- In `fileSearchResults`: B (Blame), D (Show diff), Enter (select), Right and Left (expand, collapse), Home, End, the arrow keys.
- While the search view shows: F3 and Shift+F3 move between match rows in the text field and in the results list. Ctrl+F focuses the text field. Ctrl+Shift+B and Ctrl+Shift+H keep their History meaning.
- F3 decision (user decision 2026-12-14): the pane key wins. In Changed files and the History diff, F3 opens the 013 difftool. F3 and Shift+F3 move between matches in the text field and in the results list. The File tree has no F3 key of its own, so F3 there is the global match step: it steps the search matches while the search view shows, else the History match. The code already acts this way. Correction 2026-12-14 (code fact check): the File tree rows and `tree-content` are not in `FILE_TOOL_SCOPE` (`src/frontend/keyboard/shortcuts.ts`), and the `TreeBrowser.tsx` key handler maps no F3.
- In the text field (editable): Enter starts a search and Escape cancels a running search. Both are ignored during an IME composition (full IME rule, task T036).
- History commit row menu: "Find in files…" has its own group, just before "Copy commit ID" (approved 2026-12-11).
- Accepted default (user decision 2026-12-14): the commit menu item "Find in files…" stays available during a merge, a rebase, a cherry-pick, or a revert, and on a detached HEAD. The search only reads (spec.md "Supersedes", 010 FR-012).
- User decision 2026-12-14 (merge of 013, 014, and 026): in the History file-row menu, "Find in files…" sits directly after "Find file…". T, F, and H stay last in group 2 (014 plan.md D9).
- User decision 2026-12-14 (same merge): the file-row menu of a stash commit offers no "Find in files…", because it has no "Find file…". The commit row menu and Ctrl+Shift+F still search a stash commit.
- The buttons show their names only. Each key shows in the tooltip (approved 2026-12-11).

### D8 UI states and boards (mockup approved 2026-12-11)

The search view shows these states. Each is one board of the T004 mockup. The user approved the boards S1 to S8 on 2026-12-11 (late batch), local scratch mockup:
1. Empty: the field, the options, the scope picker, no result. Added 2026-12-11 (approved): the probe-running state, "Checking how this Git searches text…", with the controls waiting (D4). The picker keeps the current scope as a third option after the History selection moved.
2. Running: "Searching…", Cancel, no result (spec FR-017).
3. Results: groups expanded, one match selected, the right region with the File tree content and the marked line.
4. Working-tree result with "Include untracked files" and the "Working file" pane, with the "Line changed" notice.
5. No matches, canceled, limited, stderr notice, Git failed with the Git text.
6. Text refusal in the field (002 texts) and the regex toggle unavailable. Added 2026-12-11 (approved): the matching-unavailable state, D7 "Matching unavailable", after a failed fixed probe. Changed 2026-12-16 (approved): a WSL repository before the `grepProbe` script exists (D4) shows D7 "WSL unavailable" instead.
7. Constrained window profile.
8. Row menu with D, B, Copy path, Copy line, and their unavailable reasons.

### D9 Tests and oracles

1. Parser vectors (D2) and a fuzz run of random paths and lines against Git's own output.
2. Oracle: for each fixture, run `git grep -z -n --column -I` with the same options directly and compare every record (SC-001).
3. Hostile configuration fixture: `color.grep=always`, `grep.patternType=perl`, `grep.extendedRegexp=true`, `grep.fullName=false`, `grep.lineNumber=false`, `grep.column=false`, `submodule.recurse=true`, `core.quotePath=true`.
4. Case fixture (SC-002) and `\E` refusal (SC-003).
5. Bounds: 10,001 matches, a 65 MiB output, a result over 8 MiB with long paths. Each checks the kept count, the reason, and no Git process 5 s later.
6. Cancel and deadline: the 002 SC-010 rule.
7. Trust: the working-tree search in an untrusted repository with `core.fsmonitor` set refuses before Git starts. A control mutation that skips the gate turns the test red.
8. Control mutations: drop `-I`, drop `--no-color`, drop `--no-recurse-submodules`, split the name at `:`, and remove the `\E` refusal. Each turns a named test red.

### D10 Earlier spec lines and docs

Task T002 appends the Supersedes notes of spec.md to 002, 005, 013, 014, and the project brief. Each line is found by its FR, section, or task ID first.

### Invariants

- No 026 step writes a file, a ref, or the index.
- A result never shows as complete unless Git ended with the R4 complete outcome.
- The view never sorts, merges, or filters Git's records.

## Budgets

Proposed values. The user approves or changes them in T005, before any measurement (constitution VII). Approved by the user 2026-12-11 as proposed (T005). CPU and memory follow the 002 rule (014 plan "Budgets").

| ID | Budget | Proposed value |
| --- | --- | --- |
| B1 | Enter to the "Searching…" state | within the 001 SC-005 input response target |
| B2 | Commit search, final result, on fixture T100K (100,000 files of 1 KiB, the text in 1% of them; built by T017) | Git's own `git grep` time plus max(10%, 500 ms). Cold and warm. |
| B3 | Working-tree search, final result, same fixture checked out | as B2 |
| B4 | Cancel | as 002 SC-010: stop within 1 s; no process 5 s later |
| B5 | Select a match, content shown at the line (file up to 4 MiB) | as 014 B8: within 150 ms plus Git's time |
| B6 | Memory of a limited result (10,000 matches) | the view adds at most 64 MiB to the Arbareto processes |
| B7 | Responsiveness | the 001 SC-005 targets during every search (spec FR-027, 002 FR-052) |

Release 0.1.8 (2026-12-20): 0.1.8 shipped 026 with no packaged measurement of B1 to B7, and fixture T100K is not built (T017, T039 open). Update 2026-12-25: the fixture is built (T017). The runs move to 0.1.9 (user decision 2026-12-20). They must close before the 0.1.9 release gate.
- 2026-12-26, T039, quiet PC, app copy `381ff44a26b4…` of 7f713d73. B1 is met: p95 7.9 ms. B2 is met: cold 3,359.9 ms, warm 3,404.1 ms against 3,751.0 ms. B3 is met: cold 5,577.1 ms, warm 5,573.6 ms against 5,882.6 ms.
- 2026-12-26, T039, same run. B4 is met: at most 64.8 ms. B6 is met: 2.4 MiB less in the renderer. B7 is met: input p95 at most 16 ms. B5 is missed: 717.6 ms cold against 321.8 ms, and 531.8 ms warm against 317.8 ms.
- 2026-12-26, T042, app copy `381ff44a26b4…` of 7f713d73, Windows Sandbox build 26100.10251. The T035 files gave 2 and 2 pass, and the access file is also green in the real contrast theme. The T039 file ran on the quiet PC (records above).
- 2026-12-26, T042, 005 `inspection-packaged`: 21 pass, 2 skip. Q11 is green on the host. FR-028 needs a volume without a Recycle Bin.
- 2026-12-26, T042, 013 `file-tools-packaged`: 11 pass, 5 skip. The 150% and 225% cases are green in their own runs. Not run: the T067 file association, P11 OneDrive, and the case with real OS input.
- 2026-12-26, T042, 014 `file-tree-packaged`: 8 pass, 2 skip. 014 `history-path-packaged`: 8 pass, 2 skip. The four skips are the 150% and 225% cases, green in their own runs.

## Open items and orchestrator defaults

- The defaults of spec.md "Defaults chosen" are approved by the user 2026-12-11.
- Product questions: the exit-status gap (research R4), the regex flavor (research R3), and working-tree Blame (research R6). Approved by the user 2026-12-11 as research R4, R3, and R6 state them.

## Phases

### Work packages, in run order

- WP0: plan documents, doc notes, analyze, mockup, budget approval (T001 to T005).
- WP1: contracts, parser, probe, argv (T006 to T016).
- WP2: search service, bounds, Cancel, trust, working-file read, control mutations (T017 to T023).
- WP3: Rust shell (T024).
- WP4: search view and keys (T025 to T030).
- WP5: targets (T031 to T034, after WP4).
- WP6: packaged Windows tests, IME evidence, and budgets (T035 to T039).
- WP7: WSL (T040).
- WP8: review, qualification runs, converge, analyze (T041 to T045).

## Agent context

No agent context file changes.

## Complexity Tracking

| Item | Why | Simpler option rejected because |
|---|---|---|
| Grep probe | No Git signal reports PCRE2 or the case folding (research R3) | Trusting `-P` and `-i` gives wrong answers on another Git build |
| Working-file read | Commit content reads cannot show a working file | Mapping to HEAD lines is wrong after an edit (research R6) |
| Rows VI and VII open | They close in T035 to T037 and T005 | Constitution VI and VII require the evidence before release Update 2026-12-11 (late batch): row VII passes after T005; only row VI stays open until T035 to T037. Note (2026-12-20): row VII is not verified (v0.1.8): T005 approved the budgets, but no measurement ran (T038, T039). Row VI also waits for T040 and T043. Target: 0.1.9. |
