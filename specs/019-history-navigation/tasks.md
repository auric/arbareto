---

description: "Task list for the History Navigation feature"
---

# Tasks: History Navigation

**Input**: Design documents from `specs/019-history-navigation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md, and checklists/requirements.md.

**Tests**: The spec (SC-001 to SC-012) and plan.md D13 require tests. A failing-test task comes before each implementation task, and the implementation task depends on it. Each probe comes before the tasks that depend on it. No test passes by default.

**Organization**: The phases follow plan.md "Phases". Story tasks carry `[USn]` labels.

**Safeguards**: 019 has no destructive operation, so it needs no confirmation. Each Git test checks byte identity of the repository after the run (SC-012). A stale view refuses Go to, Back, and find with the 002 stale codes (T028). After Cancel, the view keeps its loaded rows and runs the 002 re-read rules; no 019 operation claims a rollback.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group.
- **[Story]**: The user story of spec.md (US1 to US7).
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T003 holds the only edits of `specs/002-full-history/` and `specs/014-file-history-tree/`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository or the user's configuration.
- Oracles: plan.md D13. A refusal test asserts the code and the reason, never a message text.
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task prints `OBSERVATION <task ID>: <probe> <result>` with the Git, Windows, and distro versions. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. No task installs, replaces, or uninstalls the installed package. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.
- Verification tasks use only the README "Development" commands.

---

Moved to 0.1.9 (user decision 2026-12-15): T022. Also 0.1.9: T041 (user decision 2026-12-16), T050 (user decision 2026-12-17), T051 (main-session default 2026-12-18), T052 to T055 (post-release review, added 2026-12-20), and T056 to T059 (follow-up review, added 2026-12-20). The perf and WSL tasks T011, T042, T043, T044, and T045 did not run before the 0.1.8 release: Target 0.1.9 (user decision 2026-12-20). Status 2026-12-24: T050 and T053 to T057 are done. T051 waits for its control record. T058 and T059 wait for the packaged checks.

- T022 holds the WSL header and date probes. It stays open. Superseded 2026-12-16 (next note): on a WSL repository, an author, committer, or date search refuses with `SEARCH_UNSUPPORTED` or `DATE_FILTER_UNSUPPORTED`. Windows repositories are not affected.
- Note 2026-12-16: this note replaces the codes above. 0.1.8 refuses a WSL author, committer, or date search with `WSL_UNSUPPORTED` and the approved text "Filter options are not available for WSL repositories yet." (user decision 2026-12-16).
- Moved in part: T044 and T045 (the header and date cases and the `dateProbe` script). The other WSL cases stay in 0.1.8.
- Status 2026-12-20: the other WSL cases did not run before the 0.1.8 release. All of T044 and T045 have Target 0.1.9 (user decision 2026-12-20).

---

## Phase 1: WP0 — documents, notes, budgets, mockup

**Agent**: implementer (T001 to T003); main session with the user (T004, T005); frontend-implementer with the `arbareto-ux` skill, no code (T006).

- [x] T001 Write `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, `checklists/requirements.md`, and this file. Done 2026-12-10.
- [x] T002 Run `/speckit-analyze` with `SPECIFY_FEATURE_DIRECTORY=specs/019-history-navigation` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding. Depends on T001. Status 2026-12-10: the writer session ran analyze once. It found no CRITICAL item and two HIGH items (the 002 FR-025 and FR-027 changes were missing; the "Clear filter" cause named highlight mode). Both are fixed. A separate session ran analyze on 2026-12-10: no CRITICAL item; five HIGH items, all fixed: SC-001 and SC-003 cited plan.md D9 for the D13 cases; plan.md D2 added `--literal-pathspecs` against contract Δ3; plan.md D5 changed the `historySearchArgs` arity that the 002 and 014 argv tests pin; research.md R2 stated that a second parent never becomes a row; T022 had no shell task for the WSL header and date probe scripts. MEDIUM items fixed: the find rule for a `textLimit` row (contract Δ5), the `tests/groups.json` owner of T015 to T019 (T026), and the `Local: Rust` tag of T013.
- [x] T003 Append "Changed by 019 (2026-12-10): <rule>" at the end of each line that spec.md "Changes to earlier requirements" names: 002 FR-001, FR-015, FR-025, FR-027, FR-035, FR-049, 002 contract `openHistory` payload and `searchHistory` command, 004 FR-014, and 014 FR-014. Find each line by its text first; sibling branches edit the same files. Change no test file. Depends on T002.
  - Open 2026-12-11: the notes in the earlier specs are not written.
  - Status 2026-12-20: 019 shipped in 0.1.8, and the notes are still not written. They go into specs outside 019, so the 2026-12-20 record batch did not write them. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are in the 002 spec and contract and in 004 FR-014. 014 FR-014 has its note since 2026-12-14.
- [x] T004 Present the spec Clarifications defaults and plan.md "User decisions" 1 to 7 to the user. Record each answer in spec.md Clarifications and plan.md. Depends on T002.
  - (closed) Open 2026-12-11: needs a user decision.
  - Done 2026-12-11: the user approved decisions 1 to 7, decision 9, and the spec.md Clarifications defaults as stated (spec.md Clarifications, Session 2026-12-11; plan.md "User decisions").
- [x] T005 Present budgets B1 to B5 (constitution VII). The user fixes each value. Record them in spec.md SC-008 and plan.md "Budgets". No measurement runs before this task. Depends on T002.
  - (closed) Open 2026-12-11: needs a user decision on the budgets.
  - Done 2026-12-11: the user approved budgets B1 to B5 as stated (plan.md "Budgets", spec.md SC-008).
- [x] T006 Build the mockup boards M1 to M6 of plan.md through the `arbareto-ux` skill, with clearly marked sample data, in the light, dark, and forced-colors themes. Present them in one batched review. Record the answers in plan.md D12 and "Texts". This task gates T031 to T037. Depends on T004.
  - (closed) Open 2026-12-11: needs the mockup boards and the user review.
  - Decided 2026-12-11: T004 is done, so the T004 dependency is met. The mockup boards and their review stay open.
  - Done 2026-12-11 (late batch): the user approved boards M1 to M6 as recommended (local scratch mockup), with every proposed text and answer. plan.md D3, D9, D12, and "Texts" record them (spec.md Clarifications, late batch session).

---

## Phase 2: WPR — Git fact probes

**Agent**: implementer writes, scout runs.

Note 2026-12-20: task IDs T007 to T009 are not used.

- [x] T010 Write the probes in `tests/git/history-nav-facts.test.ts`, with the facts in `tests/git/history-nav-facts.ts` for reuse by WSL (research.md R1 to R4): (a) `rev-parse --verify -q --end-of-options` for the D13 Go to cases, with the exit code and stdout; (b) `rev-list --first-parent --parents` prints all parents of a merge; (c) `--author` with `--grep` gives AND, two `--author` items give OR, `--author` with `--committer` gives AND; (d) the author timestamp text matches nothing; (e) Ukrainian case pairs of 002 SC-007 in author and committer; (f) a legacy-encoded author (`encoding ISO-8859-5`) matches its UTF-8 text with `-c i18n.logOutputEncoding=UTF-8`; (g) `rev-list --use-mailmap` fails and `.mailmap` does not change the match; (h) the contract Δ4 date probe checks, plus `@5 +0000`, and a skew fixture where plain `--since` hides a commit and `--since-as-filter` shows it; (i) the author, committer, and date match streams are subsequences of the full `rev-list --date-order` order. Add the file to `tests/groups.json` `parallel`. Depends on T002.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 72395639. Run r1: exit 1, 2427 pass, 2 fail. The 2 fails are the knownRed `bridge.test.ts` build.rs checks of T013. Probes a to i of `history-nav-facts.test.ts` passed. ORIGIN lines name files in the worktree under test (`src/git-service/history-view.ts`). The task names no control.
- [x] T011 Fact gate: run T010 on Windows and as `tests/wsl/history-nav-facts.test.ts` in `Ubuntu-26.04`. Copy every `OBSERVATION` line into research.md "Observations" with the date and the versions. When a probe contradicts research.md, stop and report before WP2. `Local: Windows`, `Local: WSL`. Depends on T010.
  - Open 2026-12-11: needs the `Local: WSL` run. The Windows part passed in run r1 (T010).
  - Status 2026-12-20: the WSL part did not run before the 0.1.8 release. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/wsl/history-nav-facts.test.ts` exists (262164e5). The Windows facts are green again (5 pass). Open: the WSL run and the research.md records.
  - Status 2026-12-25: the probe ran on `Ubuntu-26.04` with Git 2.55.0. Of 57 observations, 40 match and 17 do not. The probe does not set a UTF-8 locale, so Git does not fold Cyrillic letters. A check of one name gave 0 commits by default, and 4 with `LC_ALL=C.UTF-8`. The app sets this locale. Open: one run of the probe with `LC_ALL=C.UTF-8`.
  - Done 2026-12-25: the second run with `LC_ALL=C.UTF-8` matches in all 57 observations (5 pass, 36963584). Without the locale, the test is red. research.md "Observations" holds the lines.

---

## Phase 3: WP1 — contracts

**Agent**: implementer.

- [x] T012 Write failing contract tests in `tests/contracts/history-nav-contract.test.ts` and vectors `tests/vectors/valid/history-nav-*.json` and `tests/vectors/invalid/history-nav-*.json` (contract Δ1 to Δ6): `openHistory` with each scope and `firstParent`; `selected` with 0, 1, and 10,001 refs, a repeated ref, a ref outside the three namespaces, a ref with NUL; `searchHistory` with each field alone and combined, no field, `since` above the maximum, a non-integer `since`; `resolveRevision` text bounds; `findHistoryRow` prefix bounds and `from`; the new codes, the `date-range` reason, and the `field` value. Add the file to `tests/groups.json` `parallel`. Depends on T011.
  - Evidence 2026-12-11: batch test queue (local scratch), tree 72395639. Run r1: exit 1, 2427 pass, 2 fail. The 2 fails are the knownRed `bridge.test.ts` build.rs checks of T013. All `history-nav-contract.test.ts` tests and the `history-nav-*` vectors passed. ORIGIN lines name files in the worktree under test. Control c6 turned red.
- [x] T013 Implement the contracts in `src/contracts/envelope.ts`, `operations.ts`, `limits.ts`, and `errors.ts`. Run `bun run export:schemas`. Register `resolveRevision` and `findHistoryRow` in `src-tauri/src/` (`Local: Rust`) and `src/frontend/bridge.ts`. Depends on T012.
  - Evidence 2026-12-13: commit 72395639 adds the contracts. Commit 7a1f5b7c registers `resolveRevision` and `findHistoryRow` in `src-tauri/build.rs`, `ipc.rs`, `lib.rs`, and `src/frontend/bridge.ts`. Commit 7cef656e fixes the envelope union order and regenerates the schemas. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. `tests/contracts/history-nav-contract.test.ts` and the two `bridge.test.ts` build.rs checks pass. ORIGIN lines name files in the worktree under test. No cargo run on 7cef656e is recorded. T014 holds it.
- [x] T014 WP1 verification: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:contracts`, `bun run test:fast`, `bun run build`, and `cargo check --locked --manifest-path src-tauri/Cargo.toml` (`Local: Rust`). Control mutation: raise the `refs` maximum to 10,001; `test:contracts` turns red. Depends on T013.
  - Done part 2026-12-13: `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test.
  - Open 2026-12-13: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:fast`, `bun run build`, `cargo check`, and the `refs` 10,001 control have no recorded run on 7cef656e.
  - Status 2026-12-20: no task record names these runs before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the `refs` 10,001 control is red with 2 cases, and the contract file is green (15 pass). Open: one run of `export:schemas --check`, `test:fast`, `build`, and `cargo check`.
  - Status 2026-12-25: `test:contracts` on 7c265d4d: 11,558 pass, 0 fail. `typecheck`, `export:schemas --check`, and `build` are green there too. Missing: `test:fast` and `cargo check`.
  - Status 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. Open: `cargo check`. No Rust file changed after 7c265d4d.
  - Status 2026-12-25: `typecheck` and the schema check are green on 0795ae82, the release code.
  - Done 2026-12-25: `cargo check --locked` is green on 9f2c8ee7. `src-tauri` is equal to 0795ae82. The other commands and the control are recorded above.

---

## Phase 4: WP2 — service

**Agent**: implementer-xhigh. The 002 and 014 Git suites stay the gate.

### Tests (write first)

- T015 to T019 do not edit `tests/groups.json`. Their five files are already in it: four in `parallel`, and `history-find.test.ts` in `serial` with its timing reason (commit 72395639).

- [x] T015 [P] [US1] Write failing tests in `tests/git/history-goto.test.ts`: each D13 Go to case equals the oracle; refusals start no Git process; the argv holds `--end-of-options` before the text; a WSL-route argv test. Depends on T014.
  - Open 2026-12-11: no WSL-route argv test exists. `tests/git/history-goto.test.ts:40` holds only a comment; the tests at :35 and :41 call the native `resolveRevisionArgs`. No file under tests/ references `resolveRevision`.
  - Run 2026-12-11, tree 72395639: r1 2427 pass, 2 fail (the knownRed `bridge.test.ts` build.rs checks of T013); the other `history-goto.test.ts` cases passed. Controls c1, c8, and c9 turned red.
  - Status 2026-12-20: Go to shipped in 0.1.8 without the WSL-route argv test. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the gap is closed. New case in `history-goto.test.ts`: a WSL workspace sends the same two argv arrays as a native workspace. This case uses a shell double, not a WSL run. Controls: no `--end-of-options`, a trimmed text, and a trimmed text for WSL only each turn a case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T016 [P] [US3] Write failing tests in `tests/git/history-filter-fields.test.ts`: the match set and order equal `git rev-list` with the contract Δ2 argv for author, committer, dates, each pair, all with text, and each with 014 paths; the matching probe header cases of plan.md D6 refuse with `SEARCH_UNSUPPORTED` when a forced probe answer differs; the date probe refuses with `DATE_FILTER_UNSUPPORTED` when forced to fail; the `date-range` refusal and the field refusals start no Git process; Cancel ends the search as 002 SC-010; the argv tests of 002 and 014 stay unchanged. Depends on T014.
  - Open 2026-12-11: no test shows that Cancel ends the search as 002 SC-010. `tests/git/history-filter-fields.test.ts:263` accepts `canceled` or `succeeded`, with no one-second check and no leftover-process check. Compare `tests/git/history-find.test.ts:151`. No control covers this case.
  - Run 2026-12-11, tree 72395639: r1 2427 pass, 2 fail (knownRed T013); r3 (`history.test.ts`, the 002 argv tests) 37 pass, 0 fail. Controls c2 and c7 turned red.
  - Status 2026-12-20: the filter fields shipped in 0.1.8 without the Cancel case. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the trunk already has the Cancel case in `history-filter-fields.test.ts`. It requires `canceled` within the time limit, and no live process after it. Controls: no `--fixed-strings`, `--since` in place of `--since-as-filter`, and no abort listener each turn a case red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T017 [P] [US4] Write failing tests in `tests/git/history-first-parent.test.ts`: a first-parent load of a history with merges ends without `MALFORMED_GIT_OUTPUT` (no pending second parent); the rows equal `git rev-list --first-parent --date-order` for all, current, and selected scopes; layout edges equal first parents; the reduced graph of a search joins along first parents; the details keep all parents; the 015 stash fixture shows no index or untracked commit; a history of only merges. Depends on T014.
  - Evidence 2026-12-11: run r1 of the batch test queue (local scratch), tree 72395639: exit 1, 2427 pass, 2 fail (the knownRed `bridge.test.ts` build.rs checks of T013). All `history-first-parent.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c3 turned red (reused log).
- [x] T018 [P] [US5] Write failing tests in `tests/git/history-selected.test.ts`: the rows equal `git rev-list --date-order` over the selected commits; labels of all 002 FR-047 refs show; `missingRefs` for a deleted ref; all refs missing gives `startCount` 0; a tag that ends at a tree gives no start point. Depends on T014.
  - Evidence 2026-12-11: run r1 of the batch test queue (local scratch), tree 72395639: exit 1, 2427 pass, 2 fail (the knownRed `bridge.test.ts` build.rs checks of T013). All `history-selected.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c4 turned red (reused log).
- [x] T019 [P] [US6] Write failing tests in `tests/git/history-find.test.ts`: `findHistoryRow` equals the reference function on a 10,000-row fixture for down, up, wrap, no match, filter mode, and an incomplete view; invalid UTF-8 subjects; "ẞ" against "ß" and "SS"; Cancel within one second; a newer call cancels the older one. Depends on T014.
  - Evidence 2026-12-11: run r2 of the batch test queue (local scratch), tree 72395639: exit 0, 3 pass, 0 fail. All `history-find.test.ts` tests passed. ORIGIN lines name files in the worktree under test. Control c5 turned red (reused log).

### Implementation

- [x] T020 [US1] Implement `resolveRevisionArgs` and the `resolveRevision` handler (plan.md D2) in `src/git-service/commands.ts` and `session.ts`. Depends on T015.
  - Open 2026-12-11: its test task T015 is open. No WSL-route argv test exists (`tests/git/history-goto.test.ts:40` holds only a comment).
  - Run 2026-12-11, tree 72395639: r1 2427 pass, 2 fail (knownRed T013). Controls c1, c8, and c9 turned red.
  - Status 2026-12-20: shipped in 0.1.8 (merge 40b949f8). Open: the T015 gap. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T015 cases are green, and the T015 controls are red.
- [x] T021 [US3] Implement the contract Δ2 argv in `historySearchArgs` and the field checks (plan.md D5). Depends on T016.
  - Open 2026-12-11: its test task T016 is open. The Cancel case at `tests/git/history-filter-fields.test.ts:263` passes when the search completes.
  - Run 2026-12-11, tree 72395639: r1 2427 pass, 2 fail (knownRed T013). Controls c2 and c7 turned red.
  - Status 2026-12-20: shipped in 0.1.8 (merge 40b949f8). Open: the T016 gap. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T016 cases are green, and the T016 controls are red.
- [x] T022 [US3] Extend the matching probe with the header cases (plan.md D6) and add the date probe (plan.md D7, contract Δ4), with the WSL `dateProbe` script and the header runs of the WSL `matchingProbe` script in `src-tauri/src/wsl.rs` (`Local: Rust`). Until the shell has both scripts, the WSL route refuses a header or date search with `WSL_UNSUPPORTED` (decision 2026-12-16) and runs no probe. Depends on T016 and T021.
  - Open 2026-12-11: needs the Rust shell (`src-tauri/src/wsl.rs`, `Local: Rust`).
  - Status 2026-12-20: the WSL scripts are still not built. 0.1.8 ships the `WSL_UNSUPPORTED` refusal: commit 0834f05e (Filter options refusal and its text) and commit b63a9ae5 (every Filter options field points to the WSL note), merged in 1c128b06. The post-release review found no finding in them (local scratch review-0118/026-late.md). Target: 0.1.9 (user decision 2026-12-15).
  - Done 2026-12-25: the WSL runs are built (c05adb04, aaf0066a, merge 6412e838). `history-nav-wsl.test.ts` gives 8 pass in `Ubuntu-26.04`. Three controls are red: probe fields that always pass, a broken one-run check, and the shell checks. `cargo test` gives 924 pass, 0 fail.
- [x] T023 [US4] Implement `firstParent` in `openHistory`, `historyLoadArgs`, `history-layout.ts`, and `history-reduced.ts` (plan.md D8). Depends on T017.
  - Evidence 2026-12-11: the T017 tests passed in run r1 (exit 1, 2427 pass, 2 fail; the knownRed `bridge.test.ts` build.rs checks of T013). Run r3 (`history.test.ts`): exit 0, 37 pass. Run r4 (`external-changes.test.ts`): exit 0, 58 pass. Batch test queue (local scratch), tree 72395639. ORIGIN lines name files in the worktree under test. Control c3 turned red (reused log).
- [x] T024 [US5] Implement the `selected` scope capture (plan.md D9, contract Δ1). Depends on T018.
  - Evidence 2026-12-11: the T018 tests passed in run r1 (exit 1, 2427 pass, 2 fail; the knownRed `bridge.test.ts` build.rs checks of T013) of the batch test queue (local scratch), tree 72395639. ORIGIN lines name files in the worktree under test. Controls c4 (reused log) and c6 turned red.
- [x] T025 [US6] Implement `findHistoryRow` (plan.md D10, contract Δ5). Depends on T019.
  - Evidence 2026-12-11: the T019 tests passed in run r2 (exit 0, 3 pass, 0 fail) of the batch test queue (local scratch), tree 72395639. ORIGIN lines name files in the worktree under test. Control c5 turned red (reused log).
- [x] T026 WP2 verification: `bun run typecheck`, `bun run test:contracts`, `bun run test:git` for the T015 to T019 files and the 002, 014, and 015 history files. Run each plan.md D13 service control mutation once; each turns its suite red. Depends on T020 to T025.
  - Open 2026-12-11: the queue did not run the full `test:contracts` or the 014 and 015 history files. Controls c1 to c9 turned red.
  - Status 2026-12-20: no task record names the full runs before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the control of this task is red (Done notes of 2026-12-22). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). Open: the record of the other named commands.
  - Status 2026-12-25: `test:contracts` on 7c265d4d: 11,558 pass, 0 fail. `typecheck` is green on 7c265d4d. Missing: the `test:git` run of the named files.
  - Done 2026-12-25: `test:contracts` is green on 0795ae82 (11,562 pass, 0 fail). The named Git files are in the parallel Git group, which is green on c5b4483b (4,386 pass). No History code of the service changed later. `typecheck` is green on 7c265d4d. `typecheck` and the schema check are also green on 0795ae82, the release code.

---

## Phase 5: WP3 — renderer state

**Agent**: frontend-implementer.

- [x] T027 [P] [US2] Write failing tests in `tests/contracts/history-navigation-model.test.ts` for `src/frontend/state/navigation.ts` (data-model §3): the 150-step script of SC-002, the bound of 100, the step replace rule, the forward discard, and `clear`. Depends on T026.
  - Open 2026-12-11: the test file does not exist.
  - Update 2026-12-11: commits f1e9b852 and e89f387d add the file with 7 tests: the SC-002 150-step script, the bound of 100, the forward discard, the same-entry rule, the step replace rule on the current entry, Back and Forward at the ends, and `clear`. The gated test run is pending, so the task stays open.
  - Status 2026-12-20: the file shipped in the 0.1.8 tree and passes in `test:contracts` (T029 evidence). Not ticked: nobody recorded a per-case check or a control run for this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `history-navigation-model.test.ts`. Control: no step replace rule turns the SC-002 script and the step case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T028 [P] [US1] [US2] [US4] [US5] Write failing DOM tests in `tests/contracts/history-nav-state.test.tsx` for `history-view.ts`: the `source` of each selection, and no entry from the store's own selections (view open, Refresh keep and fallback, mode-switch move, switch keep); Go to and Back with targets found, not in the list, not loaded, and beyond the view limit; the FR-014 causes for each scope, first parent, and filter; the filter-mode running-search notice; scope `selected` transitions of data-model §1; a first-parent switch keeps the selection and runs the search again; the filter fields keep through Refresh, a scope switch, and a first-parent switch; the navigation list stays through them and clears on a repository switch (FR-026); "Current branch only" stays unchecked in the `selected` scope, and checking it selects `current` (FR-054); a stale view selects nothing on Go to and Back. Depends on T026.
  - Evidence 2026-12-13: commit 7a1f5b7c adds `tests/contracts/history-nav-state.test.tsx` with every case of this task. Commit 7cef656e adds the Refresh case at the load limit. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test. T026 stays open for its WP2 runs, which this file does not use.
- [x] T029 Implement `navigation.ts` and the `history-view.ts` changes (plan.md D3, D4, D7 renderer part, D8, D9). Depends on T027 and T028.
  - Decided 2026-12-11: the user approved T004 decision 1 (plan.md "User decisions" 1, FR-021). The step replace rule of `src/frontend/state/navigation.ts` can now be built.
  - Model part 2026-12-11: commit e89f387d builds the step replace rule in `src/frontend/state/navigation.ts`: a step selection replaces the current entry when that entry is a step entry (FR-021, data-model §3). The 7 tests of T027 cover it.
  - Evidence 2026-12-13: commit 7a1f5b7c builds the `history-view.ts` parts for Back, Forward, Go to, the date bounds, the first-parent switch, and scope `selected`. Commit 7cef656e keeps a loaded commit on Refresh and Go to after the load limit. The T027 tests (`tests/contracts/history-navigation-model.test.ts`) and the T028 tests pass. T027 is not ticked yet, but its tests pass in the same run. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test.
- [x] T030 WP3 verification: `bun run typecheck`, `bun run test:fast`. Control mutation: remove the step replace rule; T027 turns red. Depends on T029.
  - Open 2026-12-13: the WP3 code is built (7a1f5b7c, 7cef656e). `bun run typecheck`, `bun run test:fast`, and the step replace control have no recorded run.
  - Status 2026-12-20: no record before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the control of this task is red (Done notes of 2026-12-22). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). Open: the record of the other named commands.
  - Status 2026-12-25: `typecheck` is green on 7c265d4d. Missing: `test:fast`.
  - Done 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. `typecheck` is green on 7c265d4d. The control was red (Done notes of 2026-12-22). `typecheck` and the schema check are also green on 0795ae82, the release code.

---

## Phase 6: WP4 — UI

**Agent**: frontend-implementer with `arbareto-ux`, `vercel-react-best-practices`, and `web-design-guidelines`. Every visible text comes from plan.md "Texts". Blocked by T006. Update 2026-12-11 (late batch): T006 is done; T031 to T033 now wait only for T030.

- [x] T031 [P] [US1] Write failing DOM tests in `tests/contracts/history-goto.test.tsx`: Ctrl+Shift+G opens the popover with focus in the field; Enter resolves; a refusal keeps the popover and the text; Escape closes it; the notice actions; `aria-keyshortcuts`. Depends on T006 and T030.
  - Update 2026-12-11 (late batch): T006 is done. It still needs T030.
  - Evidence 2026-12-13: commit 9a096064 adds `tests/contracts/history-goto.test.tsx` with every case of this task. Commit 7cef656e fixes the button lookup and the setup of three cases. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test. T030 has no recorded run.
- [x] T032 [P] [US2] [US6] Write failing DOM tests in `tests/contracts/history-nav-keys.test.tsx`: Alt+Left, Alt+Right, and the mouse buttons 3 and 4 call `preventDefault` and run Back and Forward in the FR-023 regions; the Blame list keeps its Alt+Left; the Back and Forward buttons are unavailable at the ends; find text input, Space rule, Backspace, the Escape precedence of plan.md D11, other keys, pointer selection, and focus leave; Alt+Up and Alt+Down; the live region texts; no single-letter key of 002 to 015 changes meaning. Depends on T006 and T030.
  - Update 2026-12-13: commit 9a096064 adds `tests/contracts/history-nav-keys.test.tsx`. It passes in `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. Nobody checked it against each case of this task yet.
  - Update 2026-12-11 (late batch): T006 is done. It still needs T030 and the T040 probe for T035.
  - Status 2026-12-20: the per-case check is still not recorded. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `history-nav-keys.test.tsx`. Controls: no `preventDefault` turns the two key cases red. A live region that mounts with its text turns the live region case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T033 [P] [US3] [US4] [US5] Write failing DOM tests in `tests/contracts/history-filter-options.test.tsx`: the Filter options popover fields, Apply, Clear, the date refusal, the chips and their ✕, the merge mark name, the View menu checkbox, the sidebar menu items of FR-051 for each row kind, the "Branches" chip tooltip with a missing ref, and the empty state. Depends on T006 and T030.
  - Update 2026-12-13: commit 9a096064 adds `tests/contracts/history-filter-options.test.tsx`. It passes in `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. Nobody checked it against each case of this task yet.
  - Update 2026-12-11 (late batch): T006 is done. It still needs T030.
  - Status 2026-12-20: the per-case check is still not recorded. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: each case of the task line has a test in `history-filter-options.test.tsx`. The View menu checkbox had none; its new case is in `history-path-menu.test.tsx`. Controls: Apply without the author turns the Apply case red. An inverted checkbox turns the new case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T034 [US1] Implement `GoToCommit.tsx`, the heading button, and the notice band. Depends on T031.
  - Evidence 2026-12-13: commit 9a096064 adds `src/frontend/history/GoToCommit.tsx`, the heading button, and the notice band. The T031 tests pass. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test.
- [x] T035 [US2] [US6] Implement the keys and buttons of plan.md D11 in `HistoryList.tsx`, the details pane, the changed-file list, and `shortcuts.ts`, and the find indicator. Depends on T032 and T040.
  - Evidence 2026-12-13: commit 9a096064 adds the D11 keys and mouse buttons (`src/frontend/views/HistoryView.tsx`), the Back and Forward buttons, the `KEYS` entries in `src/frontend/keyboard/shortcuts.ts`, and the find indicator. Commit 7cef656e lets F6 skip a disabled History button. `tests/contracts/history-nav-keys.test.tsx` passes. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test. T032 is not ticked yet, but its test file passes in the same run. The T040 probe is open, so no packaged run checks the WebView2 keys and mouse buttons yet.
  - Update 2026-12-14: the user decision of 2026-12-14 replaces the FR-064 count text with "More commits exist.". `HistoryList.tsx` adds it when the find result is not complete. `tests/contracts/history-nav-keys.test.tsx` covers both cases.
- [x] T036 [US3] [US4] [US5] Implement `FilterOptions.tsx`, the chips, the View menu checkbox, the merge mark, and the `ReferencesSidebar.tsx` items. Depends on T033.
  - Update 2026-12-13: commit 9a096064 adds `src/frontend/history/FilterOptions.tsx` and the chips. Commit 04eadf70 fixes a stopped or removed Apply. Nobody checked the task parts one by one yet.
  - Update 2026-12-14: the FR-051 items and the 002 current-branch item have the plan.md D12 menu icons (user decision 2026-12-14). `tests/contracts/history-filter-options.test.tsx` and `tests/contracts/history-notices.test.tsx` cover them.
  - Status 2026-12-20: shipped in 0.1.8. The part-by-part check is still not recorded. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the T033 cases are green, and the T033 controls are red.
- [x] T037 WP4 verification: `bun run typecheck`, `bun run test:fast`, `bun run build`. Control mutation: drop `preventDefault` on Alt+Left; T032 turns red. Depends on T034 to T036.
  - Done part 2026-12-13: commits 9a096064 and 7cef656e build the WP4 code. `test:contracts` on 7cef656e (local scratch): exit 0, 7920 pass, 37 skip, 0 fail. ORIGIN lines name files in the worktree under test.
  - Open 2026-12-13: `bun run typecheck`, `bun run test:fast`, `bun run build`, and the Alt+Left `preventDefault` control have no recorded run on 7cef656e.
  - Status 2026-12-20: no record before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the control of this task is red (Done notes of 2026-12-22). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). Open: the record of the other named commands.
  - Status 2026-12-25: `typecheck` and `build` are green on 7c265d4d. Missing: `test:fast`.
  - Done 2026-12-25: The files of `test:fast` are green. `tests/contracts` ran on 0795ae82 (11,562 pass, 0 fail). The two parser files ran in the parallel Git group on c5b4483b, and their code did not change later. `typecheck` and `build` are green on 7c265d4d. The control was red (Done notes of 2026-12-22). `typecheck` and the schema check are also green on 0795ae82, the release code.

---

## Phase 7: WP5 — packaged Windows tests

**Agent**: implementer writes, scout runs. `Local: Windows`, `Local: package`.

- [x] T038 Write `tests/windows/history-nav-packaged.test.ts`: through UIA and CDP on the app copy, Go to of `v1.0`, Back and Forward by keys and buttons, the filter fields with an author and dates, First parent only, the selected scope from the sidebar menu, and find by typing. Each result equals the Git oracle. The repository stays byte-identical (SC-012). Add the file to `tests/groups.json` `windows`. Depends on T037.
  - Open 2026-12-11: needs a packaged build (`tests/windows`).
  - Evidence 2026-12-15 (commit 8cd8150c, app copy built from 4220ea08): the smoke part `tests/windows/history-nav-packaged.test.ts` gives 3 pass: Go to of `v1.0` with Back and Forward by keys and buttons, the author filter and First parent only against `git rev-list`, and find by typing. Its control build (`onNavigate?.("back")`) fails at the mutated step. Open: the date filters, the sidebar scope, and the SC-012 byte-identical check.
  - Note 2026-12-15: `tests/groups.json` has no `tests/windows` roots by design (001 tasks.md rule: the groups hold `tests/contracts`, `tests/git`, and `tests/wsl`). The groups.json part of this task does not apply.
  - Update 2026-12-16: the smoke part `tests/windows/history-nav-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. The IME record of T041 moved to 0.1.9 (user decision 2026-12-16). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The date filters, the sidebar scope, and the SC-012 check stay open.
  - Gate (2026-12-16/17): the smoke part passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 3 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status 2026-12-20: the date filters, the sidebar scope, and the SC-012 byte-identical check did not run before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `history-nav-packaged.test.ts` now has 6 cases, with the date filters, the sidebar scope, and the SC-012 check (262164e5). The new cases never ran against an app. This task waits for that run.
  - Status 2026-12-25: `history-nav-packaged.test.ts` is green (7 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: `history-nav-packaged.test.ts` gave 6 pass, 1 fail on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The fail was a test fault in the branch menu step (84957f59). The repeat of this case is green on the same app copy: 1 pass, 0 fail.
- [x] T039 Run T038 on a packaged build (`bun run build:service`, `bun run package`, app-folder copy). Record the results in research.md "Observations". Depends on T038.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-20: only the T038 smoke part ran (G1). Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-25: `history-nav-packaged.test.ts` is green (7 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: the T038 runs used the packaged app copy of 0795ae82. research.md "Observations" holds the results.
- [x] T040 Probe on the 014 T049 pattern, before WP4; it needs no 019 code: on a packaged build of this branch (app-folder copy), attach a `keydown` and `mousedown` listener through CDP. Record whether WebView2 delivers Ctrl+Shift+G, Alt+Left, Alt+Right, Alt+Up, Alt+Down, and mouse buttons 3 and 4 to the page, and whether a default navigation happens after `preventDefault`. Print `OBSERVATION T040:` with the app, WebView2, and Windows versions. When a key does not arrive, stop and report; spec FR-023 then needs a user decision. End the app by PID with a timeout. Depends on T002. Blocks T035.
  - Open 2026-12-11: needs a packaged build.
  - Status 2026-12-20: the T038 smoke part sent Ctrl+Shift+G, Alt+Left, and Alt+Right by keys on the packaged app and passed (T038 evidence 2026-12-15 and the G1 gate records). So WebView2 delivers these three keys. Alt+Up, Alt+Down, and mouse buttons 3 and 4 have no packaged record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: the packaged case of T040, T058, T059, and T061 exists (527f46ee). It has one green run and later one red run (Windows Sandbox, app copy of 1d5cdbef). Both used test corrections that are not merged. Open: a stable green run, and real key and mouse input in an attended run.
  - Status 2026-12-25: the shared case is red 1 time, green 4 times in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the open parts above.
  - Status 2026-12-25: the shared case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). It sends CDP input, so it proves only the page side. Open: the delivery of real OS keys and of mouse buttons 3 and 4, in an attended run.
  - Done 2026-12-26: real OS keys through `SendInput`, app copy `381ff44a26b4…` of 7f713d73, WebView2 159.0.4402.72, Windows 10.0.26100 (Sandbox). The page receives all five keys, and each key acts once. No page navigation follows. Mouse buttons 3 and 4 arrive too (T059).
- [x] T041 IME record (constitution VI): through CDP, `Input.imeSetComposition` with focus in the History list starts no composition, and the find keys arrive with `isComposing` false. Cite the engine source that disables the IME on a non-editable focus. Depends on T037.
  - Open 2026-12-11: needs a packaged build.
  - Moved to 0.1.9 (user decision 2026-12-16): the whole task. Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9.
  - Status 2026-12-20: the user decision 2026-12-16 (commit 8a773c2d) moves the IME, forced-colors, theme, density, text-size, and contrast checks of 016 to 027 to 0.1.9. Target: 0.1.9.
  - Status 2026-12-24: `history-nav-packaged.test.ts` has the IME case (262164e5). It never ran against an app.
  - Status 2026-12-25: `history-nav-packaged.test.ts` is green (7 pass) in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy.
  - Done 2026-12-25: the IME case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). No composition starts, and each find key has `isComposing` false. research.md "Observations" holds the record and the engine source.
- [x] T042 Measure B1 to B5 in the packaged app (cold and warm, 001 rules): B1 to B4 on the 200,000-commit fixture, the B5 memory bounds on the 1,000,000-commit fixture, with CPU time and complete process-tree memory in every record, and the 001 SC-005 targets of SC-010. Record every value in research.md. A miss is a failure. Depends on T005 and T039.
  - Open 2026-12-11: needs a packaged run and the T005 budgets.
  - Status 2026-12-20: B1 to B5 were never measured. 019 shipped in 0.1.8 with SC-008 not verified (research.md "Observations"). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/history-nav-perf.test.ts` exists (262164e5). No case ran against an app yet. The two cases of 1,000,000 commits skip until that fixture exists. Open: the fixture, and the run on a quiet PC.
  - Status 2026-12-25: T039 is done. Open: the 1,000,000-commit fixture, and the run on a quiet PC.
  - Status 2026-12-26: the quiet run on the old code missed B1 (11,965 ms against 3,000 ms). 4ff1b033 makes the service part about four times faster, near 3,000 ms (research.md "Observations"). Open: the packaged B1 number on the new app copy, B5 of the find (16 MiB), and the other rows. No waiver exists.
  - Status 2026-12-26: quiet PC, app copy `381ff44a26b4…`: B1 (2,962.8 ms against 3,000 ms), B2, B4, and SC-010 are met. B3 cold (2,607.8 ms against 2,569.6 ms) and B5 are missed. B5: a find adds up to 230.9 MiB against 16 MiB. The first-parent view and the selected scope add up to 221.8 MiB against 128 MiB. The user accepted each miss on 2026-12-26. The records are in research.md "Observations".
  - Done 2026-12-26: accepted by the user on 2026-12-26. B3 cold: 2,607.8 ms (2,569.6 ms). B5 of a find: up to 230.9 MiB (16 MiB). B5 of the first-parent view: 21.8 MiB (16 MiB) and 221.8 MiB (128 MiB). B5 of the selected scope: 189.0 MiB (128 MiB). Repair planned after 0.1.9.
- [x] T043 Responsiveness under slow Git: a delayed `rev-parse` and a slow find search keep the window responsive, and Cancel responds within the 001 targets. Depends on T039.
  - Open 2026-12-11: needs a packaged run.
  - Status 2026-12-20: not run; SC-010 is not verified in 0.1.8. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: the slow-Git cases are in `tests/windows/history-nav-perf.test.ts` (262164e5). No case ran against an app yet.
  - Done 2026-12-26: quiet PC, app copy `381ff44a26b4…`. A slow `rev-parse` keeps the input p95 at 72 ms and the max at 176 ms. A find over 200,002 rows keeps it at 16 ms and 24 ms. Cancel takes at most 81 ms against 500 ms. The records are in research.md "Observations".

---

## Phase 8: WP6 — WSL

**Agent**: implementer writes, scout runs. `Local: WSL`.

- [x] T044 [US7] Write `tests/wsl/history-nav-wsl.test.ts`: the T015 to T019 oracle cases through the 006 route in `Ubuntu-26.04`, the WSL `dateProbe` script, and Cancel of each new operation ends the distro process. Add the file to `tests/groups.json` `wsl`. Depends on T026.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: the file does not exist. All of T044 moves to 0.1.9. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the file exists, and it gives 8 pass, 0 fail on `Ubuntu-26.04` with Git 2.55.0 (code of aaf0066a to a375f11a). This task waits only for T026.
  - Done 2026-12-25: T026 is done. The WSL file gave 8 pass, 0 fail (status above).
- [x] T045 [US7] Run T044 alone on the host. Record the results in research.md "Observations". Depends on T044.
  - Open 2026-12-11: needs a `Local: WSL` run.
  - Status 2026-12-20: not run. All of T045 moves to 0.1.9. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-25: the T044 file ran alone and is green. research.md "Observations" holds the result. This task waits only for T044.
  - Done 2026-12-25: T044 is done. research.md "Observations" holds the result.

---

## Phase 9: WP7 — docs and converge

**Agent**: implementer; separate session for analyze and converge.

- [x] T046 Update README "Features" and the CHANGELOG section of the release with the user-visible change only. Depends on T039 and T045.
  - Open 2026-12-11: needs T039 and T045.
  - Status 2026-12-20: the 0.1.8 part is done: CHANGELOG.md 0.1.8 lines 22 to 27 and 42, and README.md line 56 list the 019 items. The 0.1.9 part is open.
  - Done 2026-12-25: README.md "Features" and the CHANGELOG 0.1.9 section name the user-visible 019 changes. T039 and T045 are done.
- [x] T047 Run `/speckit-analyze` again. Fix every CRITICAL and HIGH finding. Depends on T046.
  - Open 2026-12-11: needs T046.
  - Status 2026-12-25: the analyze ran on the code of 27632ea7, and its document findings are corrected. Open: T046.
  - Done 2026-12-25: T046 is done. The analyze ran on 27632ea7, after the last README and CHANGELOG change for 019. Its findings are corrected.
- [x] T048 Run `/speckit-converge`. Depends on T047.
  - Open 2026-12-11: needs T047.
  - Status 2026-12-25: the converge ran on the code of 27632ea7, and its document findings are corrected. Open: T047.
  - Done 2026-12-25: T047 is done. The converge ran on 27632ea7, and its findings are corrected. No 019 code changed later.
- [x] T049 Final check: `bun run typecheck`, `bun run export:schemas --check`, `bun run test:fast`, `bun run test:contracts`, and the history files of `bun run test:git`, with `ORIGIN` lines. Depends on T048.
  - Open 2026-12-11: needs T048.
  - Status 2026-12-20: no record before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-25: T048 is done. Open: `typecheck`, `export:schemas --check`, `test:fast`, `test:contracts`, and the history Git files on one commit.
  - Done 2026-12-25: `typecheck` and the schema check are green on 0795ae82, and `tests/contracts` too (11,562 pass, 0 fail). The parallel Git group is green on c5b4483b (4,386 pass). The serial group on 389af54b has no fault in a history file. Later commits changed no parser and no History code of the service. The runs printed `ORIGIN` lines.

## Phase 10: 0.1.9 follow-ups

Gate status: freeze #3 (6660f454) gate found no 019 red (`history-nav-packaged.test.ts` 3 pass); freeze #4 (31bb570b) gate G1 (app copy e9c7500d…, 2026-12-18) gave `history-nav-packaged.test.ts` 3 pass, 0 fail.

- [x] T050 0.1.9 History End key: a later selection key wins. `end()` in `src/frontend/state/history-view.ts` (about lines 484 to 501) waits for its reads and then selects the last row. A selection key that comes during these reads loses, because End selects after it. User decision 2026-12-17: the later key wins, so a later selection key cancels the pending End select. A fix comes with a failing test first and a control mutation. Moved to 0.1.9 (user decision 2026-12-17).
  - Done 2026-12-22: a later selection key cancels the pending End select. Controls: End without its turn check turns the cases of `history-nav-state.test.tsx` and `history-nav-keys.test.tsx` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T051 0.1.9 History: F5 and then ArrowDown within about 160 ms moves the selection to the Index row. While F5 opens the view again, the view has 0 rows, and `go()` in `src/frontend/history/HistoryList.tsx` clamps the step to `lastItem`. With 0 rows, `lastItem` is the last special row. v0.1.7 has the same defect. Fix idea, not decided: ignore move keys while the view is null. A fix comes with a failing test first and a control mutation. Source: the 012 T093 test race (012 tasks.md T093 note, commit 31bb570b). 0.1.9 (main-session default 2026-12-18).
  - Status 2026-12-24: done in code. A key other than Home and End waits until the row of the kept commit is known (d24be07f to c53111fc). Tests: `history-notices.test.tsx`. Open: the control record.
  - Done 2026-12-25: the control is red. With no wait in `HistoryList.tsx`, a move key acts before the rows arrive, and the ArrowDown case and others fail. It came back by SHA-256, and the file was green before the control (43 pass).
- [x] T052 Independent review of the 019 batch (added 2026-12-20 under orchestrator default 2026-12-20; constitution Delivery Gates). A post-release review of v0.1.7..v0.1.8 ran (research.md "Observations", 2026-12-20; report in local scratch review-0118/016-019-020.md). It did not read these 019 parts: `HistoryView.tsx`, the 019 notice and chip UI, the Back and Forward key handlers, `history-topology.ts`, `history-reduced.ts`, `history-search.ts` (first-parent diffs), the 019 contract documents, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. Dispatch `reviewer` for these parts with `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines`. Record the findings in research.md "Observations". Target: 0.1.9.
  - Status 2026-12-20 (follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md) read the `HistoryView.tsx` diff, the whole `HistoryList.tsx` diff, `navigation.ts`, `nav-texts.ts`, the `history-topology.ts`, `history-reduced.ts`, and `history-search.ts` diffs, and the store `select`, `revealOid`, `goToOid`, `move`, `applyNotice`, and `find` (research.md "Observations"). Still not read for a tick: the 019 contract documents, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. T052 stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes, and nothing blocks the release (research.md "Observations").
- [x] T053 [US1] Should-fix from the post-release review (local scratch review-0118/016-019-020.md, S1): Go to commit navigates after Cancel. Case: the user presses Cancel in "Resolving..." or Escape (`cancelResolve`). If the read ends before the cancel reaches the service, or before the first progress event gives the operation ID, the response is `succeeded`. `resolve` in `src/frontend/state/history-view.ts:841-854` returns `resolved`, and `run()` in `src/frontend/history/GoToCommit.tsx:76-87` closes the popover, selects the commit, and adds a navigation entry. `find` already checks `mine.cancel`. Smallest fix: after the bridge call, `if (mine.cancel) return { state: "canceled" };` before the success branch. Write the failing DOM test first, with a control. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. `resolve` returns `canceled` after a Cancel, also when the response is `succeeded`. Test in `tests/contracts/history-goto.test.tsx`: "Cancel in Resolving… wins over a read that still succeeds: no selection, no navigation entry, the popover stays (T053)" (red on the old code). Control: removal of the `mine.cancel` check turns it red.
  - Done 2026-12-22: control: no `mine.cancel` check turns the T053 case of `history-goto.test.tsx` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T054 [US3] Nit from the post-release review (local scratch review-0118/016-019-020.md, N2): in `src/frontend/history/FilterOptions.tsx:77-83`, a refusal that comes after Apply (the date probe, `WSL_UNSUPPORTED`) shows under the field without a live region, so screen readers do not announce it. `GoToCommit.tsx` uses `role="alert"` for the same kind of text. Smallest fix: add `role="alert"` to the note `<p>`. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: no `role="alert"`. Commit 16fb295e proves that the list status announces the refusal, so an alert would repeat it. A reviewer confirmed this on 2026-12-22. `history-filter-options.test.tsx` is green.
- [x] T055 [US1] Suspicion from the post-release review (local scratch review-0118/016-019-020.md), not verified: from a read of Git `builtin/rev-parse.c` only, Go to `^HEAD` may exit 0 with `^<oid>`. The one-ID regex at `src/git-service/history-view.ts:1304` then gives `MALFORMED_GIT_OUTPUT` instead of `REVISION_NOT_RESOLVED`: a safe typed refusal with the wrong text. Add a `^HEAD` case to the D13 test in `tests/git/history-goto.test.ts`. Smallest fix if it holds: map that output per contract. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the suspicion holds, and the fix is in: `^HEAD` gives `REVISION_NOT_RESOLVED`. Control: no `^` rule turns "an exclusion ^<rev>" of `history-goto.test.ts` red. The unmutated Git files are green on 43911f83 with the new cases (15 files, 194 pass, 2 skip, 0 fail). Each file came back by SHA-256.
- [x] T056 [US6] Nit from the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md), N2: the find indicator span with `aria-live="polite"` in `src/frontend/history/HistoryList.tsx:1099` mounts together with its first text. So screen readers usually do not announce the first "Find: a". Smallest fix: keep an always-mounted screen-reader-only live span for the find text. Target: 0.1.9.
  - Done 2026-12-22: the live region is always mounted. Control: a region that mounts again with its first text turns the T056 case of `history-nav-keys.test.tsx` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T057 [US2] Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-A.md)): two fast Alt+Left presses start two `goToOid` calls in `move` (`src/frontend/state/history-view.ts:888-894`). If the first target needs a load and ends after the second, its `select` wins. Then the shown commit differs from the navigation position. The review did not reproduce it; it depends on the read order in the bridge. Prove or refute it with a DOM test that orders the two reads. The report gives no fix. Target: 0.1.9.
  - Done 2026-12-22: the suspicion holds, and the fix is in: the newest move wins. Control: no turn check in the reads of a move turns two of the three named cases of `history-nav-state.test.tsx` red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T058 [US2] Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-A.md)): Back and Forward in `src/frontend/history/HistoryList.tsx` are `IconButton`s with native `disabled`. A keyboard user who presses Enter on Back until position 0 can lose focus to the body when the button disables. `bindLeaving` acts only on unmount. Check it in the packaged app (WebView2). The report gives no fix. Target: 0.1.9.
  - Status 2026-12-24: Back and Forward keep the focus while they are unavailable (`focusableWhenDisabled`, 16fb295e). Case: `history-nav-keys.test.tsx`. Open: the packaged check and the control record.
  - Status 2026-12-24: the packaged case of T040, T058, T059, and T061 exists (527f46ee). It has one green run and later one red run (Windows Sandbox, app copy of 1d5cdbef). Both used test corrections that are not merged. Open: a stable green run and the control record.
  - Status 2026-12-25: the shared case is red 1 time, green 4 times in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the open parts above.
  - Status 2026-12-25: the packaged check is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). Enter on Back keeps the focus at the first position. Open: only the control record.
  - Done 2026-12-25: the control is red. Without `focusableWhenDisabled` on Back, the case "Enter on Back at the list start keeps focus" and 2 others fail. It came back by SHA-256, and the file was green before the control (27 pass).
- [x] T059 [US2] Suspicion, not verified (follow-up review 2026-12-20 (local scratch review-0118/followup-A.md), third suspicion; orchestrator default 2026-12-20): `src/frontend/views/HistoryView.tsx:52-57` handles mouse Back and Forward on `mousedown` with `preventDefault`, but Chromium navigates on `mouseup`. React portal events from menus also reach this handler. Prove or refute it with a packaged mouse-button case (buttons 3 and 4 in WebView2), which also closes the T040 gap for buttons 3 and 4. If it holds, write a failing test first, then the fix. Target: 0.1.9.
  - Status 2026-12-24: `HistoryView.tsx` also cancels `mouseup` of buttons 3 and 4, and one event acts once (16fb295e). Cases: `history-nav-keys.test.tsx`. Open: the packaged mouse case and the control record.
  - Status 2026-12-24: the packaged case of T040, T058, T059, and T061 exists (527f46ee). It has one green run and later one red run (Windows Sandbox, app copy of 1d5cdbef). Both used test corrections that are not merged. Open: a stable green run and the control record.
  - Status 2026-12-25: the shared case is red 1 time, green 4 times in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the open parts above.
  - Status 2026-12-25: the packaged mouse case is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251), with CDP input. Open: the OS mouse buttons in an attended run, and the control record.
  - Done 2026-12-26: real OS buttons 3 and 4 through `SendInput`, app copy `381ff44a26b4…`: the selection moves once, and no page navigation follows. The control in the same case is positive. Button 3 outside the History view changes the page history.

## Dependencies

- WP0 → WPR → WP1 → WP2 → WP3 → WP4 (also after T006) → WP5. WP6 needs only WP2. WP7 needs WP5 and WP6.
- US1 and US2 are the MVP: T015, T020, T027 to T030, T031, T032, T034, T035.
- Note 2026-12-20: T052 to T055 (post-release review, 0.1.9) and T056 to T059 (follow-up review, 0.1.9) need no other open task. T053 and T055 change the US1 Go to path; run them one after the other. Status 2026-12-24: T050 and T053 to T057 are done. T051 waits for its control record. T058 and T059 wait for the packaged checks.

## Requirement coverage

| Requirement | Tasks |
|---|---|
| FR-001, FR-002 | T010, T011, T015 to T025 |
| FR-003, SC-009 | T012, T015, T016, T031, T033 |
| FR-004, SC-011 | T011, T044, T045 |
| FR-005, SC-012 | T038, T039 |
| FR-010 | T031, T034, T040 |
| FR-011, FR-012 | T010, T015, T020, T055 |
| FR-013, FR-014 | T028, T029, T034, T060 |
| FR-015 | T031, T034, T053 |
| FR-020 to FR-022 | T027, T029, T050 |
| FR-023 | T032, T035, T040, T058, T059 |
| FR-024, FR-025 | T028, T029, T057 |
| FR-026 | T027 to T029 |
| FR-030 | T033, T036, T054, T061 |
| FR-031, FR-032, FR-034, FR-036 | T010, T016, T021, T022, T028, T029 |
| FR-033, FR-035 | T010, T016, T021, T022, T029, T033 |
| FR-037 to FR-039 | T028, T029, T033, T036 |
| FR-040, FR-042 | T017, T023, T033, T036 |
| FR-041 | T010, T017, T023 |
| FR-043 | T028, T029 |
| FR-050, FR-053 | T018, T024, T028, T029, T033 |
| FR-051, FR-052 | T033, T036, T062 |
| FR-054 | T028, T029, T036 |
| FR-060 to FR-065 | T019, T025, T032, T035, T041, T056 |
| FR-070, SC-010 | T042, T043 |
| SC-001 | T015, T038, T039 |
| SC-002 | T027 |
| SC-003, SC-004 | T016 |
| SC-005 | T017 |
| SC-006 | T018 |
| SC-007 | T019 |
| SC-008 | T005, T042 |
| 0.1.9 follow-ups | T050 to T062 |

## Parallel examples

- T015 to T019 run in parallel: each writes its own test file.
- T031 to T033 run in parallel after T006 and T030.

## Phase 11: 0.1.9 UX changes (user decision 2026-12-22)

**Source**: the UX audit of 2026-12-22 (local scratch ux-audit). The user approved the list UX1 to UX20i on 2026-12-22. A text marked "Draft" is not approved.

- [x] T060 [US1] UX8: a click on a branch, tag, parent, child, stash commit, or blame line uses the Go to commit function. Today `selectOid` loads nothing, so a click can do nothing visible. Call `goToOid` of `src/frontend/state/history-view.ts` from `src/frontend/refs/ReferencesSidebar.tsx`, `src/frontend/history/CommitDetails.tsx`, `src/frontend/blame/BlameView.tsx`, and `src/frontend/app/Workbench.tsx`. It loads the commit, or the FR-014 notice gives the reason. The blame view shows that notice too. T053 changes the same path, and 017 T010 adds the menu of a tag label; neither covers these clicks. Red test first in `tests/contracts/history-goto.test.tsx` and `tests/contracts/inspection-blame.test.tsx`: each click source with a commit that is not loaded, and with a commit that the filter hides. Spec: FR-013, FR-014. Plan: D3. Agent: frontend-implementer. Target: 0.1.9.
  - Done 2026-12-22: the cases are in `stash-ui.test.tsx`, `commit-details.test.tsx`, `inspection-blame.test.tsx`, and `history-goto.test.tsx`. Branch and tag rows share one handler. Controls: a wrong commit from the sidebar or the blame view turns a case red. No move from a parent, child, or stash parent link turns a case red. The unmutated DOM and contract files are green on 43911f83 with the new cases (26 files, 632 pass, 0 fail). Each file came back by SHA-256.
- [x] T061 [US3] UX20f: the tooltip in Filter options does not cover the label Author. File: `src/frontend/history/FilterOptions.tsx`. The tooltip text does not change. Red test first in `tests/contracts/history-filter-options.test.tsx`: the tooltip opens on a side that has no label. Check the real position in the packaged app, because a DOM test has no layout. Spec: FR-030. Plan: "Texts", tooltip of Author and Committer. Agent: frontend-implementer. Target: 0.1.9.
  - Status 2026-12-24: the tooltip opens on the left side (8dd28725). Case: `history-filter-options.test.tsx`. Open: the position check in the packaged app and the control record.
  - Status 2026-12-24: the packaged case of T040, T058, T059, and T061 exists (527f46ee). It has one green run and later one red run (Windows Sandbox, app copy of 1d5cdbef). Both used test corrections that are not merged. Open: a stable green run and the control record.
  - Status 2026-12-25: the shared case is red 1 time, green 4 times in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the open parts above.
  - Status 2026-12-25: the position check of the Author tooltip is green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). Open: only the control record.
  - Done 2026-12-25: the control is red. With the tooltip on the top side, the case "UX20f" fails. It came back by SHA-256, and the file was green before the control (21 pass).
- [x] T062 Ask the user to approve the icon `ListFilterIcon` of "Show only this tag's history" (spec.md FR-051, plan.md). Record the answer and the date. The user answered on 2026-12-26. Target: 0.1.9.
  - Done 2026-12-26: the user approved `ListFilterIcon`.
