# Implementation Plan: History Navigation

**Branch**: `019-history-navigation` | **Date**: 2026-12-10 | **Spec**: `specs/019-history-navigation/spec.md`

**Input**: Feature specification from `specs/019-history-navigation/spec.md`

## Summary

History gets Go to commit, Back and Forward, author, committer, and date filter fields, a first-parent view, a selected-branches scope, and find by typing. Each item extends an existing mechanism. The filter fields extend the 002 and 014 `searchHistory`. The first-parent flag and the selected scope extend the 002 `openHistory`. Go to and Back use the 005 `revealOid`. Two new operations exist: `resolveRevision` and `findHistoryRow`. The feature writes no repository data.

## Technical Context

**Language/Version**: TypeScript on Bun (service and renderer), Rust (Tauri 2 shell, command registration only).

**Primary Dependencies**: React, shadcn 4.21.0 and Base UI (popover, menu, checkbox), zod contracts. No new dependency.

**Storage**: none. The view options and the navigation list live in renderer memory for one window session.

**Testing**: `bun test` suites of README "Development": contracts, Git fixtures in disposable repositories, DOM tests, `tests/windows` packaged tests, `tests/wsl` in `Ubuntu-26.04`.

**Target Platform**: Windows 11 first, WSL2 repositories through `Ubuntu-26.04` with Git 2.55.

**Project Type**: desktop application (Tauri shell, Bun Git service, React renderer).

**Performance Goals**: 001 SC-005 response targets. Budgets B1 to B5 below.

**Constraints**: no heuristics; bounded output; Cancel; no repository writes.

**Scale/Scope**: the 002 fixtures up to 1,000,000 commits.

## Constitution Check

Constitution 4.1.0.

| Principle | Status |
|---|---|
| I. Preserve User Data | Pass. Every 019 operation is a read. No ref, index, file, or configuration changes (FR-005). SC-012 checks byte identity. |
| II. TypeScript/Bun and Minimal Native Code | Pass. All logic is TypeScript. The shell only registers two commands. |
| III. Validated Operation Boundaries | Pass. Typed payloads with bounds (contract Δ1 to Δ6). Argument arrays. `--end-of-options` for the revision text. Dates reach Git only as integers in the app-built form. |
| IV. Real Git State Verification | Pass. Oracles are Git's own `rev-parse` and `rev-list` on real disposable repositories (D13). |
| V. Untrusted Repositories | Pass. `rev-parse` and `rev-list` run no repository program. The 001 trust gate `reads` applies. Subjects and ref names are text, not markup. |
| VI. Platform-Specific Evidence | Not verified (v0.1.8): T038 open parts, T039, T040, T041, T044, T045. Update 2026-12-25: the T044 file is green in WSL. Packaged Windows tests for the keys, the pointer buttons, and the IME record of the History list (constitution VI non-editable rule, T041). WSL runs in `Ubuntu-26.04`. |
| VII. Accessible and Measured Interface | Not verified (v0.1.8): T042, T043 (B1 to B5 not measured). Keyboard access, live regions, non-color merge mark, budgets B1 to B5 fixed by the user before measurement (T005). |
| VIII. Locked Dependencies and Qualified Shell Selection | Pass. 019 adds no dependency. `git log --no-merges v0.1.7..v0.1.8` over `package.json`, `bun.lock`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` names three commits: the 0.1.8 release version (7394b784), a 027 `windows` crate feature (c3c8ce8d), and a 016 test script (151dc071). None is a 019 commit. |
| IX. One Upstream Planning Process | Pass. 019 uses the Spec Kit artifacts only (spec, plan, tasks, research, data model, contracts, quickstart, checklists). Rows VIII and IX added 2026-12-20 (local scratch analyze-0118b/019-history-navigation.md, N2). |

## Project Structure

### Documentation (this feature)

```text
specs/019-history-navigation/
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
src/contracts/            envelope.ts, operations.ts, limits.ts, errors.ts, schemas/
src/git-service/          commands.ts, history-view.ts, history-search.ts, history-layout.ts, history-reduced.ts, history.ts, matching probe (src/contracts/matching-probe.ts), session.ts
src/frontend/state/       history-view.ts, navigation.ts (new)
src/frontend/history/     HistoryList.tsx, HistoryFilter.tsx, FilterOptions.tsx (new), GoToCommit.tsx (new), history texts
src/frontend/refs/        ReferencesSidebar.tsx
src/frontend/keyboard/    shortcuts.ts
src/frontend/bridge.ts
src-tauri/src/            command registration
tests/contracts, tests/git, tests/dom, tests/windows, tests/wsl
```

## Design

### D1 Contracts

Contract Δ1 to Δ6. `openHistory` gains `firstParent` and the `selected` scope. `searchHistory` gains `author`, `committer`, `since`, and `until`. New `resolveRevision` and `findHistoryRow`. New codes and limits in Δ6.

### D2 Go to commit, service (FR-011, FR-012)

- `resolveRevisionArgs(text)` in `commands.ts`: `[NO_LAZY_FETCH, "--no-optional-locks", "rev-parse", "--verify", "-q", "--end-of-options", text]`, contract Δ3 step 1. `peelCommitArgs(oid)` is the same array with `oid + "^{commit}"`, contract Δ3 step 2. Step 1 takes the text without a suffix, because Git reads all text after `:/` as the message pattern (research.md R1). Step 2 names the exact step 1 ID, so a ref move between the steps cannot change the answer. A non-zero exit of either step gives `REVISION_NOT_RESOLVED`. The command names no pathspec, so it carries no `--literal-pathspecs` (the `refsArgs` rule). The text checks run first and throw no Git process.
- Parse: stdout must be one object ID of `objectFormat` and one LF. Exit 0 of step 1 with exactly `^<object ID>` and one LF is an exclusion (gitrevisions(7)) and gives `REVISION_NOT_RESOLVED`. Exit 0 with other output: `MALFORMED_GIT_OUTPUT`. Non-zero: `REVISION_NOT_RESOLVED`.
- WSL: the same argv through the 006 route.

### D3 Go to commit, renderer (FR-010, FR-013 to FR-015)

- `GoToCommit.tsx`: a Base UI popover anchored on the heading button. One text field, label "Commit ID or reference". Enter runs. The field keeps its text after a refusal.
- Flow: `resolveRevision` → in full mode `revealOid(oid)`; in filter mode `selectOid(oid)`.
- `found`: select, add a navigation entry, close the popover. Approved 2026-12-11 (late batch): the popover closes at `found`. The existing 002 load row with Cancel shows a long load (FR-013, FR-015).
- `none` or `unknown` on a complete list: the FR-014 notice. Causes come from the view options: scope not `all`, `firstParent` true, an active search. A view stopped at `HISTORY_VIEW_COMMITS` gives the limit text.
- Filter mode with a running search and target `unknown`: the notice "The filter search is still running. Arbareto goes to the commit when it ends.".
- Notice actions apply the named change only when the user selects them. After the change, the renderer runs Go to again with the same commit ID.
- User decision 2026-12-14: approved. "Clear filter" also clears the feature 014 path filter. Without it, the path search can still hide the commit (FR-014).
- User decision 2026-12-22 (T060): a click on a branch, tag, parent, child, stash commit, or blame line uses `goToOid` too. It loads the commit or gives the FR-014 notice.

### D4 Navigation list (FR-020 to FR-026)

- `src/frontend/state/navigation.ts`: a pure reducer for data-model §3, with unit tests.
- `history-view.ts` `select` gains a `source` value: `step` for Up, Down, Page Up, Page Down, and Home; `back` and `forward` for list moves; `store` for the selections that the store makes (open, Refresh keep or fallback, mode-switch move, kept selection of a switch); `user` for every other selection. Only `step` and `user` call `navigation.select`.
- Back and Forward call `revealOid` in full mode and `selectOid` in filter mode. A target that is not in the list gives the D3 notice and keeps the selection. Changed (2026-12-24): Back and Forward call `goToOid` (T060). It loads the commit or gives the D3 notice.
- Keys and buttons: D11.

### D5 Filter fields, service (FR-031 to FR-036)

- `historySearchArgs(text, paths = null)` gains the trailing parameters `fields = {}` and `firstParent = false` and builds the contract Δ2 item order. The existing argv tests keep their 002 and 014 shapes for text-only and path-only payloads.
- The author and committer checks reuse the 002 text check function, with the field name.
- Merge rule: unchanged choice by `paths`.
- Decision 2026-12-11: the renderer store sends no 014 `paths`. The path filter depends on the 014 merge and stays out of 019 scope. Superseded 2026-12-25: 014 is merged. The store sends the 014 paths with each search (spec FR-032).

### D6 Matching probe, header cases (FR-031, research.md R3)

- The 002 probe import gains commits with authors and committers "Євген <e@example.org>", "ЄВГЕН <E2@example.org>", a legacy-encoded author (`encoding ISO-8859-5`), and a commit whose author time digits equal a probe text.
- New checks: `--author` folds case for the 002 probe pairs; `--author` and `--committer` with pattern characters match literally; the legacy author matches its UTF-8 text; the timestamp text matches nothing; `--author` with `--grep` gives only commits that match both.
- A failed check gives `SEARCH_UNSUPPORTED`, as a failed 002 check does. The probe runs only when the search has text, author, or committer.

### D7 Date fields and date probe (FR-033 to FR-035)

- Renderer: `localDayStart(y, m, d) = new Date(y, m - 1, d, 0, 0, 0).getTime() / 1000` and `localDayEnd(y, m, d) = new Date(y, m - 1, d, 23, 59, 59).getTime() / 1000`. Both are integers because the seconds part is zero. Input elements are `type="date"`.
- Service: contract Δ4 probe. The answer lives for the search of one view.
- Decision 2026-12-11: a date outside 1970-01-01 to 9999-12-31 refuses with the renderer reason `date-bounds` (contract Δ6) and its "Texts" line. The option needs no new text. `until` clamps to `HISTORY_DATE_MAX_SECONDS`, as `since` clamps to 0, so a negative UTC offset does not refuse 9999-12-31.

### D8 First-parent view (FR-040 to FR-043)

- `historyLoadArgs(firstParent)` adds `--first-parent`.
- `history-topology.ts` with `firstParent`: only the first parent of a line becomes a pending parent and a graph parent. The other parents go to a side list, as the 015 stash parents do for `rawParents`. `end()` then expects no pending parent other than first parents. The children lookup uses first parents only.
- `history-layout.ts` and `history-reduced.ts` see only the graph parents, so they need no flag.
- Row and details reads give the full parent list. The merge mark comes from its length.
- Memory: the side list grows with the merge count. The 002 SC-002 bounds apply to the first-parent view too (T042).
- The renderer View menu gains the checkbox. A switch calls `open(scope, keep)` with the new flag.

### D9 Selected-branches scope (FR-050 to FR-054)

- Service: contract Δ1 capture rule. `history-view.ts` `open` filters the records by exact name.
- Renderer: `Scope` becomes `"all" | "current" | "selected"`, with `refs`. The chip and the menu items read the view options.
- `ReferencesSidebar.tsx`: the 004 FR-014 branch menus of local and remote-tracking rows gain the FR-051 items. The current branch keeps the 002 item and gains Add and Remove in the selected scope. Tag rows have no menu at commit c669d6df; 019 adds one with only the FR-051 items. Feature 017 adds tag commands in parallel, so the later merge joins both item groups.
- Approved 2026-12-11 (late batch): "Show only this branch's history" stays in the menu in the selected-branches scope (FR-051).
- Decision 2026-12-11: a repository open or close selects all branches and drops the selected refs. Refs are facts of one repository (data-model §1).

### D10 Find by typing (FR-060 to FR-065)

- `HistoryList.tsx` `onKeyDown`: a key with `event.key` of one code point, without Ctrl, Alt, or Meta, and not `isComposing`, goes to the find text. Space counts only when the text is not empty. Backspace edits. Escape clears. Alt+Down and Alt+Up search with direction. Other keys clear the text and keep their 002 meaning.
- Service: contract Δ5 `findHistoryRow`, in `history-view.ts`, with the 002 text read and a page loop.
- The heading region shows "Find: <text>". A separate, always mounted screen-reader-only region with `aria-live="polite"` holds the same text.
- Decision 2026-12-11: find by typing is built in WP4, because T032 and T035 list it.

### D11 Keys and pointer buttons

| Key | Action | Focus |
|---|---|---|
| Ctrl+Shift+G | Go to commit | History view, except editable fields |
| Alt+Left | Back | History list, commit details, changed-file list (not the Blame list) |
| Alt+Right | Forward | Same as Alt+Left |
| Escape | Cancel a running find search, else clear the find text, else the 002 meaning | History list |
| Alt+Down | Next find match | History list with find text |
| Alt+Up | Previous find match | History list with find text |
| Printable character | Find text | History list |
| Mouse button 3 / 4 | Back / Forward | History view |

- Each handler calls `preventDefault` so WebView2 starts no page navigation. Buttons 3 and 4 also cancel `mouseup`, where Chromium navigates.
- `KEYS` in `shortcuts.ts` gains `goToCommit`, `back`, `forward`, `findNext`, and `findPrevious` with `aria` values for `aria-keyshortcuts`.

### D12 UI states

- History heading: Back and Forward icon buttons, the Go to commit icon button, the 002 filter box, the Filter options button, the chip row (scope, first parent, 014 path, author, committer, date), and the find indicator. Approved 2026-12-11 (late batch): the chips go on their own second heading row, which wraps. Chip dates use the ISO form (2026-11-01).
- Filter options popover: four fields, Apply, Clear. Inline refusal text under the field that caused it. Accepted default, approved 2026-12-14: the popover closes when the search of Apply finishes. A refused, failed, or stopped search keeps it open.
- WSL refusal (2026-12-16): a `WSL_UNSUPPORTED` refusal shows in the note below all fields. Each field points to that note with `aria-describedby`. Note 2026-12-24: removed, because T022 is built.
- Menu icons (004 rule: each menu item has a 16 px icon from `@hugeicons/core-free-icons`), approved 2026-12-14: `ListFilterIcon` on "Show only this branch's history" and on the 002 current-branch item, `ListPlusIcon` on "Add to shown history", `ListMinusIcon` on "Remove from shown history". "Show only this tag's history" also takes `ListFilterIcon` (orchestrator default; waits for the user's approval, tasks.md T062).
- History label menus: accepted default, approved 2026-12-14. A History branch label keeps the 019 items, because 004 FR-014 makes it the sidebar menu (spec FR-051).
- Go to popover states: idle, resolving (spinner and Cancel), refused (text under the field), closed after a selection. Approved 2026-12-11 (late batch): the popover closes at `found`; the existing 002 load row with Cancel shows a long load.
- Notice band (FR-014, FR-024): text and the action buttons that apply. Approved 2026-12-11 (late batch): the notice shows in the History notes area and clears on the next selection.
- Graph: a merge in the first-parent view shows the merge mark next to the node.
- Find indicator states: text, searching (progress and "Esc to stop"), wrapped, no match.
- Selected-branches empty state: text and "Show all branches".

### D13 Tests and oracles

- Go to oracle: the two steps of plan.md D2: `rev-parse --verify -q --end-of-options <text>`, then `rev-parse --verify -q --end-of-options <oid>^{commit}` on the exact step 1 ID, for: full ID, 7-digit short ID, ambiguous short ID, branch, remote-tracking branch, annotated tag, nested tag, tag of a tree, tree ID, `HEAD~2`, `M8^2`, `stash@{0}`, `HEAD@{1}`, `:/<subject>`, `-x`, `nosuch`, and a non-ASCII branch name.
- Filter oracle: `git rev-list` with the contract Δ2 argv over the same start points, compared as an ordered list.
- First-parent oracle: `git rev-list --first-parent --date-order --parents`, edge = first parent.
- Selected oracle: `git rev-list --date-order` over the selected commits.
- Find oracle: a reference function over the subjects of `git log --format=%s` for the loaded rows.
- Control mutations, one per suite: drop `--end-of-options` (the `-x` case turns red); drop `--fixed-strings` for author (the pattern case turns red); use plain `--since` (the skew case turns red); read `parents[1]` in the first-parent layout (the edge case turns red); add the HEAD OID to `selected` start points (the selected case turns red); skip the wrap in `findHistoryRow` (the wrap case turns red); remove the `step` replace rule (the navigation model case turns red).

### D14 Earlier spec lines

- T003 appends "Changed by 019 (2026-12-10): …" notes to the lines that spec.md "Changes to earlier requirements" names. It finds each line by its text first, because sibling branches edit the same files.

### Invariants

- No 019 operation writes repository data or Git configuration.
- No user text reaches `--since-as-filter` or `--until`.
- Every revision text reaches Git after `--end-of-options`.
- The first-parent layout reads only the first parent.

## Budgets

Proposed values. The user fixes them in T005 before any measurement.

User decision 2026-12-11: approved as stated: B1 to B5.

- B1: a find search with no match over 200,000 loaded rows ends within 3,000 ms warm in the packaged app, with Cancel within 500 ms.
- B2: Go to of a loaded commit selects it within 500 ms after Enter, plus Git's own `rev-parse` time, which is recorded beside it.
- B3: an author search on the 200,000-commit fixture adds at most 10% or 500 ms to Git's own time (002 SC-006 rule).
- B4: the first-parent view shows its first rows within the 002 SC-005 rule: no fixed target; the added time is recorded beside Git's time.
- B5: CPU and memory (constitution VII). Each B1 to B4 record states the CPU time and the peak private memory of the complete Arbareto process tree, and each Git process apart, as 002 SC-002 does. A find search over 200,000 loaded rows adds at most 16 MiB to the Arbareto processes. The first-parent view and the selected scope keep the 002 SC-002 bounds on the 1,000,000-commit fixture.

## User decisions

Each item is a default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11.

1. Back and Forward record every selection; step keys replace the step entry (FR-021).
2. Go to and Back never change the scope or filter by themselves; a notice offers the change (FR-014).
3. The date filter uses the committer date and whole local days (FR-033).
4. Find by typing matches the subject prefix over the loaded rows, wraps, and has no timer (FR-060 to FR-064).
5. Selected branches come from the sidebar menu, with no pattern box (FR-051).
6. Filter fields live in a non-modal popover with chips, not in a dialog (FR-030).
7. Keys: Ctrl+Shift+G, Alt+Left, Alt+Right, Alt+Up, Alt+Down, and the mouse buttons (D11).
8. Budgets B1 to B5.
9. Go to commit sends the text without trimming spaces.

User decision 2026-12-11: approved as stated: 1 to 7.

User decision 2026-12-11: approved as stated: 8 and 9.

User decisions 2026-12-14: the FR-064 note text is the 002 text "More commits exist.", and the FR-051 items have the D12 menu icons. Accepted defaults, approved 2026-12-14: History label menus keep the 019 items, and the Filter options popover closes when the search of Apply finishes (D12).

## Mockup boards (mockup needed, one batched review)

Approved 2026-12-11 (late batch): the user approved boards M1 to M6 as recommended (local scratch mockup), with every proposed text and every recommended answer. D3, D9, D12, and "Texts" hold the answers.

- M1: Go to commit popover in each D12 state, and the FR-014 notice with each action.
- M2: History heading with Back, Forward, and Go to buttons, and the chip row with every chip.
- M3: Filter options popover with the refusals and the no-match text.
- M4: First-parent view with the merge mark and its tooltip.
- M5: Sidebar menu items of FR-051, the "Branches" chip tooltip with a missing ref, and the empty state.
- M6: Find indicator states.
- Each board in the light theme, the dark theme, and a forced-colors theme.

## Texts

All texts are ASD-STE100. Placeholders are in angle brackets.

- "Go to commit" (button, popover title). Tooltip: "Go to commit (Ctrl+Shift+G)".
- "Commit ID or reference" (field label).
- "Git did not resolve "<text>" to a commit."
- "The text has a line break. Remove it." / "The text has a NUL character. Remove it." / "The text is longer than 1,024 bytes."
- "Commit <short ID> is not in the shown history."
- "The history stopped at its limit before commit <short ID>."
- "The filter search is still running. Arbareto goes to the commit when it ends."
- Actions: "Show all branches", "Show all parents", "Clear filter".
- "Back (Alt+Left)", "Forward (Alt+Right)".
- "Filter options", "Author", "Committer", "Committed on or after", "Committed on or before", "Apply", "Clear".
- Tooltip of Author and Committer: "Matches the name and the email address."
- "The start date is after the end date."
- "Git on this computer does not give exact date filters. Arbareto cannot filter by date."
- WSL_UNSUPPORTED of an author, committer, or date search: "Filter options are not available for WSL repositories yet." (approved by the user 2026-12-16) Note 2026-12-24: removed, because T022 is built.
- Chips: "Author: <text> ✕", "Committer: <text> ✕", "Committed: <from> to <to> ✕", "Committed: on or after <from> ✕", "Committed: on or before <to> ✕", "First parent only ✕", "Branches: <name> ✕", "Branches: <n> ✕".
- "No commit matches the filter."
- "First parent only" (View menu).
- "Merge: <n> parents" (merge mark name and tooltip).
- "Show only this branch's history", "Show only this tag's history", "Add to shown history", "Remove from shown history".
- Tag row menu accessible name: "Actions for tag <name>", the feature 017 text G4a. Merge note 2026-12-14 (merge of 017 and 019): the tag menu is the 017 menu, and the 019 group follows its groups (D9). The 019 text "Actions for <tag>" is dropped.
- "<name> (missing)", "None of the selected branches exists."
- "Find: <text>", "Search continued from the top.", "Search continued from the bottom.", "No loaded row starts with "<text>".", then "More commits exist." (the 002 text) while the find result is not complete, by the 002 heading rule: no text at the history limit or in filter mode (approved 2026-12-14), "Searching loaded rows. Press Esc to stop."
- "Resolving…" (Go to popover, with the spinner and Cancel) (approved 2026-12-11).
- "Type a commit ID or a reference." (Go to, Enter with an empty field) (approved 2026-12-11).
- "Git gave output that Arbareto cannot read: MALFORMED_GIT_OUTPUT." (approved 2026-12-11).
- Chip ✕ accessible names: "Clear author filter", "Clear committer filter", "Clear date filter" (approved 2026-12-11).
- "The date must lie between 1970-01-01 and 9999-12-31." (approved 2026-12-11).
- Author or committer refusal: the 002 wording with the field name, for example "Cannot search the author text. It holds a line break. Remove it and press Enter again." (approved 2026-12-11).

## Phases

- WP0: documents, notes on earlier specs, budgets, mockup (T001 to T006).
- WPR: Git fact probes on Windows and WSL (T010, T011).
- WP1: contracts (T012 to T014).
- WP2: service (T015 to T026).
- WP3: renderer state (T027 to T030).
- WP4: UI after the mockup approval (T031 to T037).
- WP5: packaged Windows tests (T038 to T043).
- WP6: WSL tests (T044, T045).
- WP7: docs and converge (T046 to T049).

## Complexity Tracking

No constitution violation needs a justification.
