# Implementation Plan: Bisect

**Branch**: `024-bisect` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/024-bisect/spec.md`

## Summary

Arbareto adds bisect to History. The 010 commit menu starts a bisect and marks commits. A bisect bar above the History list shows the state, marks HEAD, and stops the bisect. Labels show the bisect refs. The range toggle is dropped by user decision 2026-12-11 (spec FR-021). Git gives the result only as text, so a fresh ref and range read decides it (research R3). The feature reuses the 004 review and run frame, the 002 page reader, and the 010 menu. It adds one read (`readBisect`), four workbench actions, and no new error code (decision 2026-12-11, H3: `UNSUPPORTED_BISECT` is removed; an unsupported session is a `readBisect` state with a `reason`). It adds no History scope (user decision 2026-12-11).

## Technical Context

**Language/Version**: TypeScript on Bun (pinned in `package.json`), Rust only for the existing Tauri shell. No Rust change.

**Primary Dependencies**: existing only. React, shadcn 4.21.0 components, Base UI, zod contracts. No new dependency.

**Storage**: none. Git refs and Git files are the only state.

**Testing**: `bun test` groups of `tests/groups.json`: `tests/git` (real temporary repositories), `tests/contracts`, DOM tests, `tests/windows` (packaged, CDP and UIA), `tests/wsl` (`Ubuntu-26.04`, Git 2.55).

**Target Platform**: Windows packaged build first. WSL repositories through the 006 routes. Shared code stays portable.

**Project Type**: desktop app (Tauri 2 shell, React frontend, compiled Bun Git service).

**Performance Goals**: spec SC-007: mark to updated bar median at most 1 s, `readBisect` median at most 150 ms, on fixture M of 010. Approved by the user 2026-12-11.

**Constraints**: no heuristics, no Git message text, no exit code as an outcome (research R1). Bounded outputs through the 001 limits.

**Scale/Scope**: up to `REF_LISTING_RECORDS` bisect refs. Range counts up to the full history.

## Constitution Check

| Principle | Status |
|---|---|
| I. Preserve User Data | Pass. Stop needs a modal confirmation with its effect. Marks refuse tracked changes. Fresh reads after each step and after Cancel. No rollback claim. |
| II. TypeScript/Bun | Pass. Service and frontend only. |
| III. Validated Operation Boundaries | Pass for 0.1.9 (2026-12-25): T095 is done. Not verified in 0.1.8. Typed payloads with full object IDs, review and run with bound facts, argument arrays, `--stdin` for long lists, bounded output, Cancel. Note (2026-12-20): `bisect-mark` never compares the commit with HEAD, so a mark can hit an old HEAD (T095, first item). Target: 0.1.9 (orchestrator default 2026-12-20). Status 2026-12-24: T095 is done (2026-12-22). A bar mark sends its expected HEAD, and a difference gives `STALE_REVIEW`. |
| IV. Real Git State Verification | Pass for 0.1.9 (2026-12-25): T041 is done. Not verified in 0.1.8. Tests in real temporary repositories compare refs, HEAD, index bytes, and working-file bytes with Git's own `git bisect` on a copy (D10). Note (2026-12-20): the interruption cover is partial (T041). Target: 0.1.9 (orchestrator default 2026-12-20). |
| V. Untrusted Repositories | Pass for 0.1.9 (2026-12-25): T042 is done. Not verified in 0.1.8. Every step that can check out needs the `workbench` trust approval. Reads run no repository program. Note (2026-12-20): no test covers the trust refusal before any step (T042). Target: 0.1.9 (orchestrator default 2026-12-20). Status 2026-12-24: T042 is done. It covers the trust refusal of Stop before any step. |
| VI. Platform Evidence | Not verified (v0.1.8). Packaged Windows tasks and WSL tasks (Phase 8, Phase 9). Note (2026-12-20): open tasks T070, T080, and the Git 2.55 probes T010 to T012. Update 2026-12-24: the T080 file is green in WSL, but its control has no run. Update 2026-12-25: T010 to T012 are done. The T080 control is red, so T080 is done. The T070 visual parts moved to 0.1.9 (user decision 2026-12-16). The code has no WSL refusal, so 0.1.8 runs bisect on WSL repositories untested. The 0.1.8 README.md recorded it (user decision 2026-12-20). Update 2026-12-25: T080 verifies bisect in WSL, so README.md has no such entry now. T070 is open. Target: 0.1.9 (user decision 2026-12-20). |
| VII. Accessible and Measured Interface | Not verified (v0.1.8). Note (2026-12-20): no SC-007 measurement ran (T071 open). The T070 forced colors, contrast, themes, densities, and text scale moved to 0.1.9 (user decision 2026-12-16). Target: 0.1.9 (user decision 2026-12-20). Labels without color dependence, keyboard, forced colors, densities, text scale, and budgets set before testing (SC-007). |
| VIII. Locked Dependencies | Pass. No dependency change. |
| IX. One Upstream Planning Process | Pass. Spec Kit artifacts only. |

No-heuristics rule: research R1 to R6 name the source of each decision. Gaps G1 to G6 refuse, report an unconfirmed effect, or use a documented replacement. G7 is withdrawn (research.md R7).

## Project Structure

### Documentation (this feature)

```text
specs/024-bisect/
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
src/contracts/        envelope.ts, errors.ts, operations.ts, schemas/ (regenerated)
src/git-service/      commands.ts (marker paths, bisect argv), status.ts (bisect fact),
                      bisect.ts (new: readBisect and the four actions), history-view.ts (labels)
src/frontend/history/ HistoryList.tsx (labels), CommitActions.tsx (menu group),
                      BisectBar.tsx (new), bisect-texts.ts (new)
tests/git/            bisect-*.test.ts (new)
tests/windows/        bisect-packaged.test.ts (new), bisect-perf.test.ts (new)
tests/wsl/            bisect-wsl.test.ts (new)
```

Note (2026-12-11): the "scope" entries of `history-view.ts` and `HistoryList.tsx` are removed from this list. Scope `bisect` is dropped by user decision 2026-12-11 (spec FR-021).

**Structure Decision**: the existing three boundaries. One new service module and one new frontend component. No shell change.

Note (2026-12-11, T065): the shell needs one change. `readBisect` joins the shell command list (`build.rs`, the capability, `ipc.rs`, `lib.rs`), as `readStashes` did. No other Rust change.

## Design

### D1 Contracts

contracts/operations.md Δ1 to Δ5. One schema regeneration.

### D2 Bisect fact (spec FR-001)

- `OPERATION_MARKERS` stays as is. A second list `BISECT_MARKERS` (`BISECT_START`, `BISECT_LOG`, `BISECT_NAMES`, `BISECT_TERMS`, `BISECT_FIRST_PARENT`, `BISECT_RESET_WHEN_FOUND`, `BISECT_ANCESTORS_OK`) joins the same `rev-parse --git-path` call. `stateOf` does not change.
- The `BISECT_START` fact needs the file size, so the stat keeps `size`.

### D3 `readBisect` (spec FR-020 to FR-026)

- Steps of contract Δ2. Derived state of data-model §3. All reads run in the read slot with the read deadline.
- The frontend runs `readBisect` after each workspace read whose fact is not `none`, and after each bisect outcome. Added 2026-12-24 (T098): when the marks differ from the last known marks, the frontend opens a new History view.
- Note (2026-12-11, T065): only the facts `active` and `unknown` start `readBisect`. Another fact clears the shown state. A `retained` workspace reply repeats the fact of the kept full read (001 contract §3), so it starts no `readBisect`. The reconcile read after each bisect outcome starts it. A failed `readBisect` shows the state `unknown` (data-model §3 rule 1).
- `BISECT_NAMES` bytes come from a bounded file read of at most 64 KiB. Only the exact single LF passes.

### D4 Actions (spec FR-003 to FR-015, FR-030, FR-031)

- `registerWorkbenchAction` for `bisect-start`, `bisect-mark`, `bisect-next`, `bisect-stop`, as `switch.ts` does. Class `workbench`.
- Precheck: payload shape and full object IDs. Observe: HEAD, operation state, bisect fact, sorted bisect refs, tracked-change count, and the FR-013 mark checks.
- `bisect-start` runs two steps. A Cancel or failure between them leaves a session with no mark. The fresh read shows `waiting-both`, and the bar offers Stop. Amended 2026-12-24 (T041): this failure or Cancel gives `failed-with-effects`, not `failed` or `canceled`. The service compares the bisect state before and after the run. An unreadable state with no other change gives `unknown`.
- The run always ends with the workspace read and `readBisect`. The outcome text comes from the fresh state (D11 "Outcomes").

### D5 History (spec FR-021, FR-022)

- `history-view.ts`: the capture lists `refs/bisect/` with the other refs. Labels of the new kinds. They never enter `starts`.
- Dropped by user decision 2026-12-11: scope `bisect` and the scope toggle. The 002 page reader cannot filter to the range (research R8 O-1). Tasks T021 and T051 remove the existing scope `bisect` code and its `range-unavailable` refusal. The next two bullets stay as the record.
- Scope `bisect`: `starts = [bad]`, `excluded = good`. The page reader passes `^<oid>` lines. Probe T013 (research O-1) checks the 002 paging rule first.
- The scope toggle lives in the bar, not in the View menu. Stop and every state other than `testing` and `only-skipped` set the scope back to the earlier scope.
- Label colors (user decision 2026-12-11): `bisect-bad` uses the removed red, `bisect-good` the added green, and `bisect-skip` a grey dashed border. The color comes next to the text and the icon, never instead of them. Forced colors: `CanvasText` on `Canvas`, and the skip border stays dashed.
- Label icons (record 2026-12-20, tasks.md T064): each label uses the icon of the bar button of the same mark (Bad, Good, Skip in `BisectBar.tsx`). A label kind that the renderer does not know shows its name without an icon.

### D6 Bar states (spec FR-020)

The bar is one row above the History list, under the History heading (it can wrap to two rows; see the user decision of 2026-12-11 below). It is a region named "Bisect". It never scrolls with the list.

| State | Text | Controls |
|---|---|---|
| `waiting-good` | `WAIT_GOOD` | Stop |
| `waiting-bad` | `WAIT_BAD` | Stop |
| `waiting-both` | `WAIT_BOTH` | Stop |
| `testing` | `TESTING`; with `mergeBase`: `MERGE_BASE` after it | Good, Bad, Skip, Check out next commit, Stop. With `headMarked`: `HEAD_MARKED`, and Good, Bad, and Skip are unavailable with `already-marked`. |
| `result` | `RESULT` | Select commit, Stop |
| `only-skipped` | `ONLY_SKIPPED` | Stop |
| `unsupported` | `UNSUPPORTED` with the reason text | Stop |
| `inconsistent` | `INCONSISTENT` | Stop |
| `unknown` | `UNKNOWN` | Refresh, Stop |

- Loading: the bar keeps its last text and shows a busy mark. A running mutation makes every control unavailable except the 001 Cancel in the status bar.
- User decision 2026-12-11: "Show bisect range only" is dropped from the `testing` and `only-skipped` rows.
- User decision 2026-12-11: the bar can wrap to two rows at 225% text scale or in a narrow pane. At 100% text scale in a normal pane, it stays one row.
- Mockup needed: board B1 (bar in each state, both themes, compact and comfortable), board B2 (commit menu with the Bisect group, both fact values), board B3 (start confirmation and Stop dialog), board B4 (History labels and the range filter).
- Mockup approved by the user 2026-12-11 (local scratch mockup, B1 to B4, U-6). The B4 range-filter part is dropped.

### D7 Commit menu (spec FR-010, FR-011, FR-013, FR-015)

- New group before "Copy commit ID". Fact `none`: `ITEM_START_BAD`, `ITEM_START_GOOD`. Fact `active`: `ITEM_BAD`, `ITEM_GOOD`, `ITEM_SKIP`, `ITEM_STOP`. Fact `unknown`: `ITEM_STOP` only.
- Stash rows: User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…". The group is hidden for every bisect fact when `stash` is set, with the pattern of the 016 `compareGroup` filter in `CommitActions.tsx` (tasks.md T092).
- Availability reasons come from the last `readBisect` state and the review. The menu shows the reason as the item description, as 010 does.

### D8 Dialogs

- Start confirmation: a popover anchored to the menu row, as 010 Check out does. Cancel has the first focus.
- Stop dialog: modal, because Stop removes Git state (constitution I). Radio group with the two choices, Cancel first focus, the action button "Stop bisect". User decision 2026-12-11: "Stop bisect" is a normal button, not a danger (red) button.

### D9 Cancel and interruption (spec FR-007, US4)

- Cancel during a mark: Git may have written the ref. The fresh read shows it. The outcome uses `OUTCOME_CANCELED`.
- Checkout failure after the ref write: the state is `testing` with `headMarked`. The bar offers Check out next commit. It is available in the whole `testing` state, so a manual checkout outside the range cannot block the user.
- External change during review: `STALE_REVIEW` `bisect-changed`.

### D10 Tests and oracles

- Fixtures: L64 (linear, 64 commits, first bad at commit 37), MG (merges on both sides of the first bad commit), M (010 perf fixture). Each owned, under the 001 fixture root rules.
- Oracle: Git's own `git bisect` with the same marks on a copy. Compare `for-each-ref refs/bisect/`, HEAD, `ls-files -z --stage`, working-file SHA-256, and the bisect files' existence.
- Control mutations: each verification gets one mutation that must turn it red (for example, result rule `rangeCount === 2`, or a dropped `dirty-tree` check).
- No test asserts a Git message text (SC-006).

### D11 Texts

ASD-STE100. Mockup review can change them. Note (2026-12-11): closed. The user approved the mockup (U-6) and the six late texts, so these texts are final.

- Menu: `ITEM_START_BAD` "Start bisect: mark as bad…", `ITEM_START_GOOD` "Start bisect: mark as good…", `ITEM_BAD` "Mark as bad", `ITEM_GOOD` "Mark as good", `ITEM_SKIP` "Skip this commit", `ITEM_STOP` "Stop bisect…".
- Reasons: `bisect-active` "A bisect is already running.", `no-bisect` "No bisect is running.", `already-marked` "This commit already has a bisect mark.", `needs-both-marks` "Mark a good commit and a bad commit first.", `not-markable` "The bisect cannot take more marks. See the bisect bar.", `not-testing` "No commit is waiting for a test.", `unborn` "This branch has no commits.", `dirty-tree` (004 text). Note (analyze 2026-12-11): no single 004 `dirty-tree` text exists, so `dirty-tree` is one of the six open texts in "Texts with no wording". Note (2026-12-11, late batch): `dirty-tree` now has its own approved text, see "Approved texts (late batch)" below.
- Start confirmation: title "Start bisect?". Body "Git checks out commits to test. Your branches do not change. Use Stop bisect to return." Buttons "Start bisect", "Cancel".
- Bar: `WAIT_GOOD` "Bisect: mark a good commit.", `WAIT_BAD` "Bisect: mark a bad commit.", `WAIT_BOTH` "Bisect: mark a bad commit and a good commit.", `TESTING` "Bisect: test the current commit <short ID>. <n> commits left." ("1 commit left"), `HEAD_MARKED` "Git did not check out the next commit.", `MERGE_BASE` "Git tests a merge base first: <short ID>.", `RESULT` "First bad commit: <short ID> <subject>", `ONLY_SKIPPED` "Bisect cannot find one commit. The first bad commit is one of <n> commits.", `UNSUPPORTED` "Continue this bisect in a terminal. Reason: <reason>.", `INCONSISTENT` "The bisect marks do not agree. A good commit can be newer than the bad commit. Stop the bisect.", `UNKNOWN` "Arbareto cannot read the bisect state."
- Unsupported reasons: `too-many-marks` "it has too many good marks for Arbareto", `custom-terms` "it uses other terms than good and bad", `path-filter` "it uses a path filter", `first-parent` "it follows first parents only", `no-checkout` "it does not check out commits", `reset-when-found` "it stops by itself when it finds the commit".
- Buttons: "Good", "Bad", "Skip", "Check out next commit", "Select commit", "Refresh", "Stop bisect…". Tooltips: Good "Mark the current commit as good.", Bad "Mark the current commit as bad.", Skip "Skip the current commit. Git selects another commit."
- Stop dialog: title "Stop bisect?". Body "Git removes the bisect marks and the bisect log." Choices "Return to the start" with "Git checks out the branch or commit where the bisect started.", and "Stay at the current commit". Buttons "Stop bisect", "Cancel".
- Commit of the user on no branch (0.1.9, approved 2026-12-26): a confirmation shows before a mark, the next commit, or a stop. Titles "Mark commit?", "Check out next commit?", "Stop bisect?". The body is the Switch text "Commit <short id> is on no branch. After the switch, only the reflog keeps it." The buttons are the run name and "Cancel".
- Labels: "bad", "good", "skip". Accessible names "Bisect mark: bad", "Bisect mark: good", "Bisect mark: skipped". Commit details list them as "bisect mark: bad", "bisect mark: good", and "bisect mark: skipped". Colors: see D5 (user decision 2026-12-11).
- Outcomes: `OUTCOME_MARKED` "Marked <short ID> as <mark>." with `<mark>` "bad", "good", or "skipped" (user decision 2026-12-11: "Marked <short ID> as skipped."), `OUTCOME_STARTED` "Bisect started.", `OUTCOME_STOPPED` "Bisect stopped.", `OUTCOME_FAILED` "Git stopped. See the output.", `OUTCOME_CANCELED` "Canceled. The marks and HEAD show the current state."
- Announcements: the bar text of the new state, once per change.
- Dropped by user decision 2026-12-11: the button "Show bisect range only" and the reason `range-unavailable`.
- Texts with no wording (2026-12-11): the approved mockup marks six places "TEXT NEEDS APPROVAL" but draws no words for them. Each needs a wording and a user approval before T062: `BUSY` (accessible name of the busy mark, B1), `running` (reason for the unavailable controls during a running step, B1), `dirty-tree` (reason for the marks, Next, and the start items, B1 and B2; no single 004 text exists), `refreshing` (reason for the start items while the state is unknown or refreshing, FR-015, B2), `OPERATION_IN_PROGRESS` (reason for every bisect item, B2), `stop-dirty-tree` (reason for the unavailable "Return to the start", B3). Closed (2026-12-11, late batch): the user approved the six wordings of the local scratch wording pack, see the next bullet.
- Approved texts (late batch):
  - `BUSY` "Bisect step running" (approved 2026-12-11).
  - `running` "A Git operation is running. Its progress and Cancel are in the status bar." (approved 2026-12-11). It reuses `RUNNING_REASON` of `src/frontend/components/running-tooltip.tsx`.
  - `dirty-tree` "You have changes to tracked files. Commit or stash them first." (approved 2026-12-11).
  - `refreshing` "Arbareto is reading the bisect state. Wait for the result." (approved 2026-12-11).
  - `OPERATION_IN_PROGRESS` "A {operation} is in progress. Finish or abort it first." (approved 2026-12-11). The text names the running operation. `{operation}` is the operation name of `src/frontend/app/NoticeBand.tsx` `OPERATION`: "merge", "rebase", "cherry-pick", "revert", or, for `sequencer-active`, "cherry-pick or revert sequence". For the state `unknown`, the reason is the NoticeBand fallback "Arbareto cannot identify the Git operation in progress."
  - `stop-dirty-tree` "You have changes to tracked files. Git cannot check out the start commit." (approved 2026-12-11).
  - `bisect-changed` "The current commit changed outside Arbareto. Arbareto marked nothing. Check the bisect bar, then mark again." (approved by the user 2026-12-21). It is the text of a bar mark that the review refuses with `STALE_REVIEW` `bisect-changed` (tasks.md T095).
- Main-session decision 2026-12-11 (result subject): `RESULT` needs the subject of the first bad commit. `readBisect` returns `subject` only in the state `result` (contract Δ2, data-model §2). One bounded read gives it: `log -z --format=%H%x00%s --max-count=1 <firstBad>`, with the 001 bound `HISTORY_COMMIT_OBJECT_BYTES`. A failed, malformed, or over-bound read gives the state `unknown` (data-model §3 rule 1). So `RESULT` always has a subject.
- Main-session decision 2026-12-11 (`CONFLICTED`): unmerged paths are tracked changes in the index. The service already refuses them with the distinct code `CONFLICTED`, before `dirty-tree` (`bisect.ts` review reads, spec FR-006). So that case applies. The frontend shows the 004 `CONFLICTED` text from the review. Its `dirty-tree` reason counts only staged and unstaged entries, and none while a conflicted entry exists.
- Runs: each bisect run has one name. The name is the close name of `src-tauri/src/close.rs` and the status-bar name. The output heading uses the 004 form "<name> details".
  - `bisect-start`: name "Start bisect", running text "Starting bisect", heading "Start bisect details" (approved 2026-12-12).
  - `bisect-mark`: name "Mark commit", running text "Marking commit", heading "Mark commit details", for bad, good, and skip (approved 2026-12-12). "Mark commit" replaces the close name "Bisect mark". The outcome `OUTCOME_MARKED` names the mark, so the `started` frame has no `mark` field.
  - `bisect-next`: name "Check out next commit", running text "Checking out next commit", heading "Check out next commit details" (approved 2026-12-12).
  - `bisect-stop`: name "Stop bisect", running text "Stopping bisect", heading "Stop bisect details" (approved 2026-12-12).
- Closed (2026-12-11, T063; answered 2026-12-12): D11 had no status-bar name or running text for the bisect runs. The code used the menu and button labels. The user approved the names and running texts of "Runs" above. The menu labels "Mark as bad", "Mark as good", and "Skip this commit" are not run names.
- Closed (2026-12-11, T063; answered 2026-12-12): while the fact is `active` and no `readBisect` state has arrived, the mark items use `refreshing` "Arbareto is reading the bisect state. Wait for the result." (approved 2026-12-12).

## Budgets

- SC-007: mark to updated bar median at most 1 s; `readBisect` median at most 150 ms. Fixture M, packaged build, 10 warm runs and 1 warm-up run. A miss stays a failure. Approved by the user 2026-12-11.
- Constitution VII record (analyze 2026-12-11): T071 also records, per run, CPU seconds, process-tree private bytes, the cold time of each SC-007 measure (first run after a new app start), and the input response while each run goes. These records have no budget, as in 010 D9. A budget for them needs a user decision.
- Decision 2026-12-11 (technical default under the user's delegation), for the constitution VII records of T071:
  - Cold time: the first run after a new app start gets at most 2 times the warm median budget of its SC-007 measure, as in 010 D9.
  - Input response while each run goes: the 001 SC-005 targets, as 010 SC-011 uses them.
  - CPU seconds and process-tree private bytes per run: recorded, no budget, as in 010 D9.
- Release 0.1.8 (2026-12-20): 0.1.8 shipped 024 with no packaged SC-007 measurement (T071 open). The run moves to 0.1.9 (user decision 2026-12-20). It must close before the 0.1.9 release gate.
- 2026-12-26, T071, SC-007, quiet PC, app copy `381ff44a26b4…` of 7f713d73. Mark to updated bar is missed: median 2,100.0 ms against 1,000 ms, cold 5,780.2 ms against 2,000 ms. `readBisect` is missed warm: median 286.6 ms against 150 ms. It is met cold: 295.4 ms against 300 ms.
- 2026-12-26, T071, same run: the input targets are met (p95 at most 16 ms). The control app `2f7a4c94ae42…` waits 2 s more in `readBisect`. It gave medians of 9,948.7 ms and 2,249.9 ms.

## User decisions

- U-1 to U-5: spec Clarifications Q1 to Q5, defaults chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11.
- User decision 2026-12-11: approved as stated: U-1, U-2, U-3, U-4, U-5.
- User decision 2026-12-11: approved as stated: SC-007 budgets.
- U-6: the mockup boards B1 to B4 need one batched user review. Task T005 gates all UI tasks.
- User decision 2026-12-11: U-6 approved as recommended: the mockup boards B1 to B4 (local scratch mockup) with their texts as drawn, and these answers:
  1. Drop "Show bisect range only". The 002 History page reader cannot filter to the range (spec FR-021, D5, D6).
  2. The bar can wrap to two rows at 225% text scale or in a narrow pane. It stays one row at normal size (D6, spec FR-041).
  3. The bisect labels get colors next to the text and the icon: bad the removed red, good the added green, skip grey dashed. Forced colors have a fallback (D5, spec FR-022).
  4. The skip outcome reads "Marked <short ID> as skipped." (D11).
  5. "Stop bisect" is not a danger (red) button (D8).
- Open after U-6: six texts have keys but no wording (D11 "Texts with no wording").
- User decision 2026-12-11 (late batch): approved the six texts of the local scratch wording pack, with the recommended option: `OPERATION_IN_PROGRESS` names the running operation (D11 "Approved texts (late batch)"). Nothing stays open after U-6.

## Left out (smallest design)

- No steps estimate ("roughly N steps"). Git prints it as text only.
- No bisect log view, no replay, no skip of a range, no `bisect run`.
- No History filter to the bisect range (dropped by user decision 2026-12-11).
- No support for terminal sessions of other shapes. Stop only.

## Phases

1. WP0: notes in earlier specs, mockup, user review (T001 to T005).
2. WPR: probes (T010 to T012). Note (2026-12-11): T013 is dropped (spec FR-021); the old text was "T010 to T013".
3. WP1: contracts.
4. WP2: bisect fact and `readBisect`.
5. WP3: actions.
6. WP4: History labels. Note (2026-12-11): the scope part is dropped by user decision 2026-12-11 (spec FR-021); the old text was "History labels and scope".
7. WP5: frontend.
8. WP6: packaged tests.
9. WP7: WSL.
10. WP8: docs, analyze, converge.

### Risks

- R-1: the 002 paging rule may not accept excluded start points (research O-1). Fallback is a typed refusal, not a guess. Result: the rule does not accept them, so scope `bisect` refuses with `range-unavailable`. Closed by user decision 2026-12-11: the scope is dropped.
- R-2: features 017, 019, and 023 also add commit menu items. The group order can conflict. The merge of the later feature resolves it.
- R-3: Git 2.56 `branch -d` reports a branch that a bisect uses. The 004 and 011 delete flows decide by exit code and fresh reads, so no change is expected. T012 checks it.
- R-4: `BISECT_ANCESTORS_OK` and the session-shape files are Git source facts (research G3, G4). A Git change can move them. Probes T010 and T011 run on each supported Git version.

## Complexity Tracking

None. No constitution violation.
