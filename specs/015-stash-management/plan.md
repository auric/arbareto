# Implementation Plan: Stash Management

**Branch**: `015-stash-management` | **Date**: 2026-12-04 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/015-stash-management/spec.md` (Clarifications 2026-12-03 and 2026-12-04)

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: a draft mockup exists in local scratch (`stash-mockup`, version 3 of 2026-12-04, 22 boards, checked against the probe facts). Task T004 made it for D5, D10, and M1 to M10. The user reviewed it on 2026-12-04 and accepted every recommended answer (T005). The approved texts are in "Texts" (D16, T006). The user approved the texts in its last subsection on 2026-12-05.

**Base**: HEAD b4a2aa2a. It holds main 61493bc5, the 015 spec, all 012 code, and constitution 4.1.0 (merge of 012 into 015). Every file:line citation in this plan is for b4a2aa2a. research.md R0 lists the citations that changed from the design draft.

## Summary

Add a Stashes group to the References sidebar, a toolbar Stash button with a docked stash panel, and Apply, Pop, Drop, and Create branch from stash. A selected entry shows its parts in the History details dock. History hides the index and untracked commits of the newest entry. Every action is a 004 workbench action (`reviewWorkbench` then `runWorkbench`). Fresh reads decide every outcome, because git-stash(1) documents no exit status. Each removal binds to the reviewed commit ID and drops by the position of a fresh reflog read. One new read operation, `readStashes`, lists the entries. The 005 `readCommitChanges` and `readCommitFile` serve the parts through stash view IDs, so no new diff code is needed.

## Technical Context

**Language/Version**: TypeScript on Bun (service, renderer, tests). Rust only for the Tauri shell allow-list entry and command of `readStashes`, the stash phases in the `progress()` no-counter arm, the phase and started-action test lists, and the trust sentence (D13).

**Primary Dependencies**: existing only. zod contracts (`src/contracts/envelope.ts`), React with the Base UI and shadcn 4.21.0 components already in the repo, TanStack Virtual (already imported at `ReferencesSidebar.tsx:6`). No new dependency.

**Storage**: none. Panel state lives in the renderer (spec Key Entities).

**Testing**: `bun run test:contracts`, `bun run test:git` (real temporary repositories, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`), `bun run test:windows` (packaged app copy, CDP and UIA, no OS input, `ARBARETO_PROFILE_ROOT` in scratch), `bun run test:all` for `tests/wsl` on `Ubuntu-26.04` (Git 2.55), `cargo test --locked --manifest-path src-tauri/Cargo.toml` for the shell.

**Target Platform**: Windows 11 packaged build first. WSL repositories through the 006 route.

**Project Type**: desktop app (Tauri 2 shell, compiled Bun Git service, React renderer).

**Performance Goals**: B1 to B8 (section "Budgets"). The user fixed them on 2026-12-04, before any measurement (U-6).

**Constraints**: no heuristics; argument arrays; bounded output; Cancel; re-read after an interrupted step; selected Git only; no config writes; no hook bypass.

**Scale/Scope**: reflog bound `REFLOG_SCAN_ENTRIES` = 10,000 (`src/contracts/limits.ts:169`); 5 workbench actions; 1 new read; 4 UI surfaces (group, panel, popovers, alert dialog) and one History rule.

No item is NEEDS CLARIFICATION. The open Git facts are probes R1 to R17 (research.md). The product choices U-1 to U-7 and M1 to M10 were decided on 2026-12-04 ("User decisions").

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Drop is the only action that removes a stash entry. A push with untracked files can also replace ignored files (O-16). The panel states that effect in the ignored-files note with its count, before Stash, and Stash runs only on the shown count (D10, T088). User decision (2026-12-06): this note with its count is the confirmation of O-16. No separate labeled confirmation exists. This meets principle I. Drop opens the 008 alert dialog with Cancel focused (FR-021) and binds to the reviewed commit ID (D8). Push refuses an untracked path in the way before Git runs its internal `reset --hard` (upstream `builtin/stash.c:1747`, "BUG: this nukes untracked files in the way"). Apply, Pop, and Create branch refuse an untracked path in the way of parent 3 (D6), because Git restores untracked files after the tracked merge (`builtin/stash.c:679-696`). Pop drops only after exit 0 and a fresh index read with no unmerged entry (FR-017). Cancel never reports rollback; `conclude` re-reads (`workbench-review.ts:158`). The drop outcome states the recovery limit (FR-022). No hook bypass: no `--no-verify` and no `core.hooksPath` override. | Pass |
| II. TypeScript/Bun | All logic is in the Bun service and the renderer. Rust gains one allow-list entry and one command for `readStashes`, the three stash phases in the no-counter arm of `progress()`, two test-list updates, and one trust sentence (D13). | Pass |
| III. Validated boundaries | Five typed workbench actions and one read with zod schemas. The renderer sends commit IDs, a message, booleans, and a branch name. The service derives positions, parents, and paths from fresh Git reads. Every read is bounded. Each mutation checks staleness at the run (`workbench-review.ts:368-370`). External processes are not serialized: the drop verifies after the step and claims no serialization (D8). | Pass |
| IV. Real Git verification | Every story test runs in a disposable repository. It compares HEAD, `ls-files -z --stage`, working-file SHA-256, untracked files, and the stash list with Git's own `stash push/apply/pop/drop/branch` on a copy (D15). Race fixtures use a test seam before the drop step. | Pass |
| V. Untrusted repositories | All stash mutations take the `workbench` trust class (`workbench-review.ts:142`), so hooks (`reference-transaction`, `post-index-change`, `post-checkout`) run only after approval (FR-029). `readStashes` takes the `reads` gate, as `commit-changes.ts:368-374` does. Its listing is the 001 §7 shared listing by the `readRefs` rules, else its own listing (contract Δ7, task T100). Messages show as plain text with the 002 rules. | Pass |
| VI. Platform evidence: non-editable focus | Del, ArrowUp/Down, Home/End, Shift+F10, and ContextMenu on a Stashes row act on a non-editable focus. The packaged IME evidence is the CDP record of constitution 4.1.0 VI: `Input.imeSetComposition` on that focus starts no composition, the keys arrive with `isComposing` false, and the record cites the engine source that disables the IME for a non-editable focus (task T062). The record is taken again when the WebView2 major version changes. | Pass, evidence in WP7 |
| VI. Platform evidence: editable targets | Ctrl+Enter in the stash message field and the keys in the Create branch name field act on editable targets. They keep the full packaged IME evidence (task T063). Packaged Windows tests cover the group keys, menus, dialog focus, panel, and B1 to B8 (WP7). WSL tests on `Ubuntu-26.04` cover every probe and story (WP8). | Pass, evidence in WP7 |
| VII. Accessible and measured | One Tab stop with roving focus for the group (WorktreesGroup pattern). Drop sits in its own danger group with the key text "Del" (FR-004). The user fixed B1 to B8 on 2026-12-04, before any measurement (U-6). CPU seconds and process-tree private bytes are recorded in each budget run. A missed budget stays a failure unless the user approves a trade-off. 0.1.6 ships with four P4 misses under a release waiver, with unchanged targets ("Budgets", Release 0.1.6). 0.1.7 has a release waiver for the two B4 misses of app copy c2 and the two B3 misses and the P7 M B8 miss of app copy c4 ("Budgets", Release 0.1.7). | Not verified (v0.1.8). Note (2026-12-20): K11, K13, and K14 (text size and contrast theme) were skipped in 0.1.8, and no waiver covers them (tasks.md T108 note; T131, first items). B4 Stash, Create branch, and Pop, P7 M B8, and SC-009e Create branch are waived (Release 0.1.8); T066 and T109 are open. U-6 was decided 2026-12-04. Target: 0.1.9 (orchestrator default 2026-12-20). Status 2026-12-24: K11, K13, and K14 passed on 2026-12-21 (T131, research.md R24 and R25). Open: the budgets of T066 and T109. |
| VIII. Locked dependencies | T101 moves to Bun 1.4.5 and takes the in-range npm and crate updates. Tauri stays at 2.12. The lock files are regenerated. T101 records the review results and the repeated checks. | Pass |
| IX. One planning process | All artifacts stay in `specs/015-stash-management`. The D14 notes in earlier specs are one task (T003). | Pass |

Post-design re-check (after Phase 1): data-model.md and contracts/operations.md add no process, no dependency, and no native gate beyond D13. All rows stay as above.

## Project Structure

### Documentation (this feature)

```text
specs/015-stash-management/
├── spec.md
├── plan.md              # this file
├── research.md          # R0 citation check, R1 to R17 probes
├── data-model.md
├── quickstart.md
├── contracts/
│   └── operations.md    # deltas to the 001, 004, and 005 contracts
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

Existing layout; new files are marked +.

```text
src/contracts/      envelope.ts, operations.ts, errors.ts, channel.ts, export-schemas.ts (regenerated src/contracts/schemas)
src/git-service/    + stash.ts (readStashes, stash targets, the 5 handlers)
                    workbench-commands.ts (new argv builders), workbench-parsers.ts (stash list parser, status counts, status records)
                    switch.ts (export stashValue, stashOf), commit-actions.ts (export conflicted)
                    workbench-review.ts (STALE_REASONS, stashCheckpoint seam)
                    session.ts (readStashes handler; stash targets for readCommitChanges; stashCheckpoint seam wiring)
                    history-view.ts, history-topology.ts, history-search.ts (FR-026)
src/frontend/       + stash/StashesGroup.tsx, stash/StashPanel.tsx, stash/StashActions.tsx, stash/StashDetails.tsx, stash/texts.ts
                    app/Workbench.tsx, history/CommitChanges.tsx (list and diff parts), history/CommitActions.tsx (stash group),
                    refs/ReferencesSidebar.tsx (comment), trust/ask.ts, bridge.ts, state/requests.ts (readStashes trigger)
src-tauri/src/      ipc.rs, lib.rs (one command), schema.rs (test lists), dialogs.rs (trust sentence)
tests/              contracts/stash-*.test.ts(x), contracts/commit-changes-parts.test.tsx, git/stash-*.test.ts, + git/stash-harness.ts,
                    git/service-harness.ts (stashCheckpoint option),
                    git/history-stash.test.ts, git/history-topology-stash.test.ts, git/history-revert-stash.test.ts,
                    windows/stash-packaged.test.ts, windows/stash-perf.test.ts, wsl/stash-wsl.test.ts
```

**Structure Decision**: keep the 004 workbench frame. Put all stash service code in one new module `stash.ts`, as `commit-actions.ts` does for 010 and `history-revert.ts` does for 012.

## Design

### D1 Contracts

- `reviewWorkbench` union (`envelope.ts:342-403`) gains 5 actions:
  - `stash-push` {message: MergeMessage or null, includeUntracked, keepIndex, staged}. Refine: `staged` needs `includeUntracked` and `keepIndex` false (FR-012). `MergeMessage` (`envelope.ts:130`) gives the 8 KiB bound (`MERGE_MESSAGE_BYTES`, `limits.ts:171`). The renderer sends null for a blank message. The blank rule is the 010 `BLANK` pattern (`CommitActions.tsx:67`).
  - `stash-apply` {stash: ObjectId, restoreIndex: boolean}; `stash-pop` {stash: ObjectId, restoreIndex: boolean}.
  - `stash-drop` {stash: ObjectId}.
  - `stash-branch` {stash: ObjectId, name: BranchName}. 0.1.8 (T110): `name` is BranchName or null. Null is the open review of the Create branch popover.
- 0.1.8 run input (T110, user decision 2026-12-11; option A for Stash, option B for Create branch): the `runWorkbench` payload (`envelope.ts`) is `{workbenchToken, start: true, message?: MergeMessage | null, name?: BranchName}`. Refine: at most one of `message` and `name`. `RunWorkbenchResult` gains `WorkbenchInputRefused` `{reason: "message-size" | "invalid-name" | "reserved-name" | "name-exists", ref?: FullRef}`, with `ref` only for `name-exists` (data-model §7). Before it, the union had no form for a review refusal value. `bun run export:schemas` changes `renderer-envelope`, `service-envelope`, and `run-workbench-result`. No schema of `src-tauri/build.rs` `SCHEMAS` changes, and the shell forwards `runWorkbench` with no field check. Rejected: option C, a review at each name edit, because typing must send no review.
- `WORKBENCH_ACTIONS` (`channel.ts:894`) gains the 5 names, as 012 added its names (`channel.ts:919-925`). `WORKBENCH_TRUST` (`trust/ask.ts:47`) is a record over that list, so it needs the 5 keys (D13).
- New read `readStashes` (snapshot target, empty payload). Result: `{entries: StashEntry[], complete: boolean, views: {working, staged, untracked}}`. `views` are three UUIDs, stable for the workspace registration (D5). An entry with more than 64 parents gives `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT`, as the 002 history read does (data-model §1, §2; known limit). A Git output or an encoded result above `STASH_LISTING_BYTES` gives reason `STASH_LISTING_BYTES` (D3). The diagnostic bound gives reason `UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION` (pattern `WorktreeListLimited`, `envelope.ts:2086`). StashEntry: {oid, position (from `%gD`), selector (the `%gd` text), message, invalidUtf8, time, parents, author: {name, email}}.
- Phases (`src/contracts/operations.ts:183-215`): add `stash-push`, `stash-apply`, and `stash-drop`, all without counters (add them to the no-counter list at `operations.ts:223`). Create branch reuses the 004 phase `branch` for its checkout step. Pop is `stash-apply` then `stash-drop`.
- Started actions (`WORKBENCH_STARTED_ACTIONS`, `channel.ts:928`): add `stash-push`, `stash-apply`, `stash-pop`, `stash-drop`, and `stash-branch`. 012 added none (012 contract Δ1); the stash actions add them because each runs a Git process that the shell close prompt must name.
- Reasons: `WORKBENCH_UNAVAILABLE_REASONS` (`errors.ts:138`) gains `nothing-to-stash`, `nothing-staged`, `not-stash-like`, `stash-duplicate`, `local-changes`, and `staged-changes` (D6 step 8, 2026-12-08). It reuses `unborn`, `message-size`, `limit`, `path`, `unreadable`, `invalid-name`, `reserved-name`, and `name-exists`. `STALE_REVIEW_REASONS` (`errors.ts:214`) gains `stash-changed`. The `UNKNOWN_TARGET` reasons gain `missing-object` (O-10, user decision 2026-12-04). `STASH_KEPT_REASONS` (`errors.ts:205`) and `STASH_STATES` (`envelope.ts:2068`) give the entry state of Pop and Create branch. Apply keeps the entry by design, so it adds the state `kept`. The `UNKNOWN_TARGET` reason `absent` (`errors.ts:215`) exists.
- Run results: Push {created: oid or null, selector: `%gd` or null, workingUnchanged, remaining: {submodules}} (O-19; `selector` from 0.1.8, D4); Apply {stash: {oid, state}, changed: {count, paths}, conflicted: {count, paths}, retryWithoutIndex}, where `paths` holds the first 100 paths as display text (`IN_THE_WAY_PATHS`, `switch-check.ts:14`) (FR-018); Pop the Apply form plus `removed`; Drop {removed, reviewedRemoved}; Create branch {head, refs, stash: {oid, state}, changed, conflicted, removed} with the Apply forms. Each `removed` item is {oid, command} (data-model §8; O-15; tasks T075, T076). A remedy command uses `r.remedy` (`workbench-review.ts:302-306`; null for WSL, as today; O-17).

### D2 Review and run frame (reused, one stash rule)

- `registerWorkbenchAction` (`workbench-review.ts:115`) with `precheck`, `observe`, `started`, and `run`, as `switch.ts:250-403` and `commit-actions.ts:65-120` do. `stash-push` and `stash-drop` set the option `observeBefore: false` (`workbench-review.ts:110`, used at `:397`; task T104). The option skips only the `before` read that the frame runs after the run re-check (`:398`). The run re-check of 004 contract Δ3 `runWorkbench` step 2 stays (`:388`), so each run observes again before its steps. The push and drop runs read no `r.before`. Apply and Pop also set the option (T122). They compare only the index, so they read only the index fingerprint, then the status. Create branch reads `r.before` and does not set the option. The status read is alone and last before the first step of all three actions (D6 step 8). In Create branch, that first step is the checkout, so the checkout runs between the status read and the apply. The FR-028 reads before and after each step stay.
- The class is `workbench` by default (`workbench-review.ts:142`), so every action needs the trust approval (FR-029, SC-007). No `CLASSLESS` change.
- An operation marker refuses with `OPERATION_IN_PROGRESS` (`workbench-review.ts:273`). `MERGE_HEAD` is one of the markers (`commands.ts:124`). No stash action joins `IN_PROGRESS_ALLOWED` (`:123`). Reason: push runs `reset --hard` (`builtin/stash.c:1748`). R5 (verified Windows and WSL): a push during a merge with resolved conflicts exits 0 and removes `MERGE_HEAD`, so Git ends the merge state. The refusal comes before any step.
- Exit codes: the same `error:` failures exit 128 on Git 2.56.0.windows.2 and 1 on Git 2.55.0 (research "Exit codes differ"). No step outcome depends on the value of a non-zero exit. Exit 0 or non-zero, plus fresh reads, decide.
- The token lasts 60 s (`APPROVAL_LIFETIME_MS`, `limits.ts:68`). The run observes again and compares the bound with `Bun.deepEquals` (`workbench-review.ts:291-294`). A refusal at the run becomes `STALE_REVIEW` (`:287-288`), except `CONFLICTED` and the trust codes.
- `STALE_REASONS` (`workbench-review.ts:147`) maps the 5 actions to `stash-changed`. For a stash action, every other refusal of the run re-check, a HEAD change, and an operation-state change give `STALE_REVIEW` `stash-changed` (user decision 2026-12-08, option A). `TRUST_REQUIRED`, `TRUST_CHANGED`, `CONFLICTED`, and `LOCKED` pass through.
- 0.1.8 run input (T110, T115, user decision 2026-12-11): a run can carry `message` (push) or `name` (Create branch); contract Δ3 `runWorkbench` "Run input" holds the rules. The frame gets a table `RUN_INPUT` (`workbench-review.ts`): `stash-push` takes `message` with the reason `message-size`; `stash-branch` takes `name` with the reasons `invalid-name` and `name-exists`. `run()` checks the field against the action of an accepted token of the same repository, after the repeat answer and before `registry.start`. A mismatch, or a `stash-branch` token with no name at all, answers `rejected` `INVALID_REQUEST`, and the token stays unused. The run payload is a local value; `e.payload` keeps the reviewed payload. With a field, `execute()` runs the action precheck on the run payload first, then `observeAll` on the run payload. `staleOf` passes a `WORKBENCH_UNAVAILABLE` refusal through only with a field and only for a `RUN_INPUT` reason of the action. Deviation from the option B text: local changes and the checkout in-the-way check at the run give `STALE_REVIEW` `stash-changed` (option A of 2026-12-08), not a typed refusal. The open review checks both without a name, so a new refusal there is a changed fact. The fallback review then shows it typed.
- A position is never part of a bound. A run reads the list again right before a removal (D8). So a concurrent push does not stale the review (US3.5, US4.4).
- Stash actions skip the generation check of the shared run frame (`workbench-review.ts` `staleOf`), because their bounds hold the exact facts. A concurrent push rewrites `.git/index`, and a later `readWorkspace` raises the generation (packaged run K5, task T095). That push does not stale the review. This is the one frame change. It changes 004 data-model §2 ("always") for the 5 stash actions only. Known limit: the porcelain v2 digest holds no working-file bytes. So a second edit of an already changed file does not stale a stash review. Git's own overwrite check still decides (D6 step 6).

### D3 Stash list read (FR-001, FR-002, FR-007, FR-008)

- Step 1: `show-ref --exists refs/stash` through `refExists` (`branch-ops.ts:41`, used at `switch.ts:64`). Step 2 starts at the same time (task T099, budget B7). Absent (exit 2): empty list, complete. The service discards the exit code and the output of step 2 (spec edge: Git refuses the reflog read; R13). A Cancel, a deadline, a runner refusal, or the diagnostic bound of either step ends the read. A deadline wins, because it closes the Job of the other step (001 §5 "Deadline outcomes"). Any other step 1 exit gives `GIT_FAILED`.
- Replace refs: every stash read and step of D3, D6, and D8 passes the global option `--no-replace-objects` (git(1); git-replace(1)). Reason (R8): under a replace ref on W, `log -g` `%P` gives the parents of the replacement, so a real entry reads as not stash-like. Git's `stash apply` and `stash drop` read W the same way. R8b (verified Windows and WSL): without the option, both exit 128 for a replaced W and change nothing; with it, both work. Tasks T028 and T041 add the fixture. The push step and the D9 History reads keep replace refs, as `git stash push` and `git log` do.
- Step 2: new `stashListArgs()` in `workbench-commands.ts`: `read("--no-replace-objects", "log", "-g", "-z", "--no-show-signature", "--format=%H%x00%gD%x00%gd%x00%gs%x00%ct%x00%P%x00%an%x00%ae", "-n", String(REFLOG_SCAN_ENTRIES + 1), "refs/stash", "--")`. `read` (`workbench-commands.ts:12`) adds `--no-lazy-fetch`, `--no-optional-locks`, and `--literal-pathspecs`.
- Parse (new `parseStashList` in `workbench-parsers.ts`): `--format` is tformat, so each record ends with NUL, as `oidList` already expects (`workbench-parsers.ts:157`). Split on NUL into groups of 8 fields. Another field count, a bad OID, a bad time, or a `%gD` that is not `refs/stash@{<n>}` (decimal, no leading zero) gives `MALFORMED_GIT_OUTPUT`. `%gd` is display text only, shown as Git prints it, so `git stash list` and the row agree (SC-005). R6 (verified Windows and WSL): `%gd` is `stash@{n}`, also with a branch or a tag named `stash` and with `log.date` set. `complete` is false when record 10,001 exists; the result keeps 10,000. R6 verified the NUL end of each record and the 10,001 count.
- Byte bound (main-session decision 2026-12-05): the read collector keeps at most `STASH_LISTING_BYTES` (8 MiB = `HISTORY_PAGE_BYTES`, `limits.ts:37`). A limited collector stops the process, and the bound wins over the exit code (`refs.ts:72-73`). After the parse and the parent bound, the encoded result must fit the same bound (pattern `REF_RESULT_BYTES`, `refs.ts:78`). Either miss gives `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES` and no list. Reason: Git bounds no `%gs`, `%an`, or `%ae`. JSON escapes grow a control byte to 6 bytes. Each kept record encodes to more bytes than Git prints for it, so one value serves both checks. Only a large record 10,001 can make the output bound refuse a list whose result fits. Rejected: a partial list with `complete: false`, because the refine at `envelope.ts:2056` allows it only with 10,000 entries. Rejected: 4 MiB (`REF_LISTING_BYTES`). The fixed fields of a full SHA-256 list with 3 parents take 2.91 MiB. That leaves about 114 bytes per record for `%gs`, `%an`, and `%ae`.
- Position: from `%gD`, never the record ordinal and never the display text. Reason: reflog-walk numbers every record of the reflog, and `stash drop` deletes `refs/stash@{n}` with the same count (`builtin/stash.c:765`, `reflog_delete`). R2 (verified Windows and WSL): with a missing W object or a null-new-ID record, `log -g` skips the record, the ordinal differs from `%gD`, and `drop refs/stash@{<%gD n>}` removes the right OID. So the 004 switch drop (`switch.ts:363-364`), which used the ordinal, gets the same fix (task T033), and control mutation 10 runs.
- Drop argument: `refs/stash@{n}`, not `stash@{n}`. Reason: `get_stash_info` sets `is_stash_ref` only when `repo_dwim_ref` finds exactly one ref (`builtin/stash.c:285-300`). R6 (verified Windows and WSL): with a branch or tag named `stash`, `stash drop stash@{0}` fails and removes nothing; `stash drop refs/stash@{0}` removes the newest entry and keeps the branch or tag. Change `stashDropArgs` (`workbench-commands.ts:322-325`) once, so the 004 switch drop gets the fix too.
- Step 1 present and step 2 exit not 0: run step 1 again. Absent now: empty list. Present: `GIT_FAILED`.
- Parallel start limit: an outside `git stash push` can create the first entry after `log -g` starts and before `show-ref` starts. Then `log -g` exits 128, `show-ref` exits 0, the second check finds the ref, and the read gives `GIT_FAILED`. This result is transient: data-model §4 keeps the last served list, and the stash write starts a new read. Arbareto does not retry, because a retry count is a heuristic.
- Message: `%gs` bytes (and the `%gd` text) as strict UTF-8, else the 002 replacement form with `invalidUtf8: true`. Author `%an` and `%ae` the same way. The `stash list` oracle is `log --format=%gd: %gs -g --first-parent refs/stash --` (`builtin/stash.c:905-909`).
- Parts (FR-008): Git's own rule is `assert_stash_like` (`builtin/stash.c:216-222`): parent 1 and parent 2 must exist; parent 3 gives the untracked part (`:283`). So 2 or more parents (read without replace refs) is stash-like, and parent 3 holds the untracked files. Fewer than 2 parents is `not-stash-like`: Apply, Pop, and Create branch refuse. R7 (verified Windows and WSL): Git also refuses `stash drop refs/stash@{n}` and `stash store` for a one-parent entry, and changes nothing. So Drop through `git stash drop` cannot work for such an entry. Copy commit ID stays. User decision U-7 (a), 2026-12-04: Drop refuses with `not-stash-like` too (D8). Git ignores parents beyond 3, and so does Arbareto.
- Trigger (renderer): on repository open; after each `readRefs` result when the list holds `refs/stash` or the last stash list was not empty (`requests.ts:300-302`, `:426-436`); after each stash outcome (`mutationEnded` starts `readRefs`). A newer read supersedes an older one (contract §5 "Pending reads"). While no list has loaded for the open repository, each `readRefs` result also sends `readStashes`, so a refused open read (for example `TRUST_REQUIRED`) gets a retry. 0.1.8, user decision 2026-12-11: the push result holds the selector (D4). So the renderer sends no early `readStashes` after a push outcome, and the T106 waiter is removed.
- Freshness facts: the watcher is recursive on the common directory (`watch.ts:109`, `session.ts:262`). A write to `logs/refs/stash` gives a hint, then a full read, then `readRefs`, then `readStashes` (R12 verifies). Limit: a WSL poll result sends no `readRefs` (`requests.ts:302`). So an external drop of an older entry in a WSL repository shows at the next focus return or Refresh. D8 keeps every action safe in that state.

### D4 Stash create (FR-011 to FR-013, FR-037)

Observe (task T102): after the HEAD capture, one read wave (`readWave`, as D3) starts the `LOCKED` read (D12), the step 2 status read, the step 6 listing (only when HEAD has a commit), and the step 7 value read. The checks run in the order below, and each refusal stops. A read result decides only at its own step. A deadline of any read decides first, because it closes the Job of the other reads (001 §5 "Deadline outcomes"). This is the one difference from a sequential order. The spec sets no read order.

1. HEAD unborn: `unavailable("unborn")` (Git refuses the push, spec edge).
2. One status read: `status --porcelain=v2 -z --untracked-files=<normal|no> --ignore-submodules=dirty --no-show-stash` (`normal` only with Include untracked files). `statusCounts` (`workbench-parsers.ts`) counts `?` records, staged records, out-of-scope records, and submodule records (step 4). The 004 callers keep their fields. With `status.showStash`, Git prints a `# stash <n>` header, which a stored entry changes. So without `--no-show-stash`, `workingUnchanged` and the push digest would change without a file change (004 T183 made the same fix for the 004 reads).
3. Unmerged > 0: `CONFLICTED` (as `switch.ts:271`).
4. Scope count (FR-013, FR-037). Git decides "No local changes to save" with one check for every option: `check_changes` (`builtin/stash.c`, v2.56.0 `:1285`, called at `:1729-1733`). Git then exits 0 and stores no entry. That check reads the staged and unstaged tracked changes with `ignore_submodules` set (`:1258`). With Include untracked files, it also reads the untracked files (`get_untracked_files`, `:1211`). Git skips a HEAD-to-index change when each mode is `000000` or `160000` (`diff.c:7590`, `:7643-7645`). It also skips the worktree side of a gitlink index entry (`diff-lib.c:94-99`). So a `1` or `2` record is out of scope when two rules hold. Rule 1: X is `.`, or `<mH>` and `<mI>` are each `000000` or `160000`. Rule 2: Y is `.`, or `<mI>` is `160000`. The `<sub>` letter does not decide, because Git sets `S` when any mode is `160000` (`wt-status.c:2414-2417`). The scope count is the `1` and `2` records that are not out of scope, plus the `?` records with Include untracked files. Zero gives `nothing-to-stash` for every option. That refusal carries the push plan with `ignoredReplaced` 0, because Git stops before its reset (O-20, data-model §6). A submodule record is an out-of-scope record with `<mW>` `160000`. Git leaves that folder alone (`entry.c:558-561`), so only these changes stay in place. The plan `submodules` and `remaining.submodules` count submodule records only. Stash staged changes only has a second check after the first: `stash_staged` (`:1339`). It diffs HEAD with the index tree and stops with "No staged changes" when the diff is empty (`:1363`). Git then exits non-zero and stores no entry (`:1744-1747`). That diff does not skip gitlinks, so a staged gitlink change counts (R4e P8, P12). So with Stash staged changes only, a scope count above 0 and no record with X other than `.` gives `nothing-staged`. Keep staged changes and the default option have only the first check. Research R4e records the probes. Known limits: a `submodule.<name>.ignore` value other than `all` makes Git count a gitlink change, and the review still refuses with `nothing-to-stash` (R4e P7). With `ignore = all`, Git skips a staged gitlink in the second check, and the run shows no new entry (R4e P13).
5. Message: `stepUnits(ctx, "step", args) <= WINDOWS_COMMAND_LINE_UNITS` (`limits.ts:111`, pattern of `switch.ts:151-159`), else `message-size`. R9 (verified Windows): with the R9 argv, `stepUnits` admits up to 32,650 UTF-16 units of message without a space (32,648 with a space), so the 8 KiB `MergeMessage` bound refuses first on Windows. T068 (verified WSL): the bound admits up to 31,575 units without a space for an 83-character worktree path, so the 8 KiB bound refuses first in WSL too. 0.1.8 (T110): a run with a carried message runs this step on the run payload. `message-size` there passes through typed, and the token stays unused (contract Δ3 "Run input" rule 6). A schema-valid message cannot reach it (R9, T068), so only a handler double tests the pass-through.
6. In-the-way check: `inTheWayCheck(ctx, [resetCandidatesArgs(head.oid, of)])` (`switch.ts:164`, `workbench-commands.ts:239`) for every option. It is the 004 FR-011 comparison plus the 010 R2 P18 nested-repository check (`switch.ts:226-246`). It passes `countFolders` true, as 010 does (`commit-actions.ts:85`), so `ignored` counts files. That count is the plan and bound field `ignoredReplaced` (O-16). With Stash staged changes only, the field is 0 (O-21). Changed (2026-12-22): the reads below an ignored folder take any letter case, and a submodule there also refuses (`replacedAt`, D6 step 9).
   - Gitlink rule (the 004 shared gitlink rule, 2026-12-05, 004 task T182, shared with the 004 switch and the 010 Hard reset): `resetCandidatesArgs` and `changedPathsArgs` read `--raw` with `--ignore-submodules=dirty`. Each record gives the target mode as its dst mode (git-diff(1) "Raw output format"). A `.gitmodules` `ignore = all` hid the gitlink record without `--ignore-submodules=dirty` (004 research.md R4). A folder at a candidate path counts only when a listing writes a non-gitlink entry there. Reason: `checkout_entry_ca` leaves a folder at a gitlink path alone and removes any other entry (`entry.c:558-561`, `:576-578`). A file, a link, or another entry at a gitlink path keeps the index check, because `reset --hard` deletes an untracked file there (R4e P10c). The leading folders of a gitlink path stay candidates. An assume-unchanged path has no mode in the `-v` read, so it counts as a non-gitlink write.
   - Rejected: `--ignore-submodules=all` on the read, because it drops the P10c record. Rejected: drop each path with index mode `160000`, because Git then deletes the nested repository of R4e P6.
   - Without Include untracked files it is required (upstream `reset --hard`; spec Research inputs, probe of 2026-12-04).
   - With Stash staged changes only it is the FR-013 interim rule. Upstream `--staged` runs `apply -R` of the staged patch and then `reset -q --refresh` (`builtin/stash.c:1793-1818`). R1 (verified Windows and WSL): in cases a to d, Git deleted or changed no file under the path in the way. Cases a, c, and d fail and still create an entry (the D4 outcome covers it). So the check is not needed for data safety with `staged`. It stays in this feature and refuses cases that Git handles; a later change can drop it.
   - With Include untracked files, Git first stores the untracked files in parent 3 (spec Research inputs). The full check then refuses a case that Git handles. It is the smallest safe form: the push uses the shared check without a push-only option. User decision U-4 (2026-12-04): refuse.
   - Nested repository, every option: R4b (verified Windows and WSL): `push --include-untracked` deleted an untracked nested repository in place of a tracked file, and parent 3 held none of it. Without `-u`, `reset --hard` deletes an untracked folder in place of a tracked file (spec edge). So the refusal covers a nested repository for every option, `-u` included, and also under the U-4 "allow" answer. Code read: `inTheWayCheck` counts a folder at a candidate path that the reset writes (`switch-check.ts:53-65`) and refuses it unless `check-ignore` lists it (`switch-check.ts:131-139`, `switch.ts:193-213`). The 010 R2 P18 check refuses a nested repository in an ignored folder (`switch.ts:226-245`). R4e P5 (verified Windows): `resetCandidatesArgs` lists the R4b path as `:160000 100644 … T`. The dst mode is `100644`, so the folder counts and the review refuses. Task T040 tests it for each option.
7. Stash value P: `stashValue` (`switch.ts:63`, export it).

Bound: {stash: P, digest: SHA-256 of the status bytes, ignoredReplaced}. The status digest does not cover ignored files, so the bound holds the step 6 count (O-16). Plan: {submodules, ignoredReplaced} (data-model §6). Changed (2026-12-24): `ignoredReplaced` in the bound holds the count and a digest of the paths.

Step (phase `stash-push`), new `stashCreateArgs(options)`: `[L, "-c", "submodule.recurse=false", "stash", "push", "--quiet", ...(includeUntracked ? ["--include-untracked"] : []), keepIndex ? "--keep-index" : "--no-keep-index", ...(staged ? ["--staged"] : []), ...(message === null ? [] : ["--message=" + message])]`. The message is one argv item, so a leading `-` is no option (R9, verified Windows and WSL: LF becomes a space, and `-x --include-untracked` stays message text). No pathspec (R17, verified on Git 2.55.0 and 2.56.0.windows.2). `-c submodule.recurse=false`: see D11. The 004 `stashPushArgs` (`workbench-commands.ts:296`) stays for the switch.

Outcome (fresh reads only):

- `stashOf(ctx, P, head.oid)` (`switch.ts`, export it): null means no new entry; {oid, selector} means a new entry whose parent 1 is HEAD and whose next entry is P; `changed` means another writer. One `for-each-ref` read gives the `refs/stash` value and parent 1. It starts together with the reflog read (T105, T124). Without a record, `show-ref --exists` decides, because Git omits a broken ref. Stash and switch and Discard treat a new entry as `changed` when the reviewed status has no record that `git stash push` stores (D4 step 4). The push then stores nothing, so the entry belongs to another writer, such as a linked worktree at the same HEAD. The checks keep the T099 order: value, value equals P, absent ref, reflog, parent.
- Reflog read of `stashOf` (0.1.8, user decision 2026-12-11): new `stashHeadsArgs()`: `read("log", "-g", "-z", "--no-show-signature", "--format=%H%x00%gD%x00%gd", "-n", "2", "refs/stash", "--")`. Two records decide both checks: "first is the new value, second is P", and "exactly one record" when P is null. `parseStashHeads` splits the output into groups of 3 NUL-ended fields. Another field count, a bad OID, a `%gD` that is not `refs/stash@{<n>}` (the D3 grammar), or an empty `%gd` gives `MALFORMED_GIT_OUTPUT`. git-log(1) `-g`: without `--date` on the command line, the selector has the index form `ref@{<Nth>}`. git-log(1) `%gD`: "The portion before the @ is the refname as given on the command line". Real run (Git 2.56.0.windows.2, local scratch): with `log.date=iso` and a branch and a tag named `stash`, the read gave `refs/stash@{0}` and `stash@{0}`. The 004 switch S checks use the same read. The 004 drop step keeps `stashReflogArgs`.
- A fresh status read with the same arguments gives `remaining.submodules` for the submodule note (FR-037, O-19).
- 0.1.8, user decision 2026-12-11 (replaces the decision of 2026-12-04): the result `selector` is the `%gd` of the new entry. It comes from the `stashOf` reflog record whose `%H` is the new entry, so one Git process gives the OID and the selector. Only a proven new entry has a selector. Null `created` and `changed` give a null selector. Another push between the push step and the reads gives `changed`: the first record is not the new value, or the second record is not P. The result then names the current `refs/stash` value with no selector (data-model §9). A push after the reads makes the selector old, as any list read. "Stashed as {selector}" uses the result value and waits for no `readStashes`.
- Exit 0 and a new entry: intended. Exit not 0 and a new entry: failed-with-effects; `workingUnchanged` is digest equality (spec edge: a failed `--staged` push with an entry; R1 cases a, c, and d). No new entry: no-effects with `created: null` ("Nothing to stash"). `changed`: differing-effects that names the current `refs/stash` value. `o.lock` is read only after a killed step, and a killed step has no exit 0. So differing effects means `stashOf` gave `changed`.

### D5 Show an entry (FR-009, FR-010)

- No new diff read. `readCommitChanges` (`session.ts:894-914`) resolves its target with `views.commitTarget` (`src/git-service/history-view.ts:1009-1015`). Add a second resolver `stashes.commitTarget(repositoryId, viewId, oid)` in `stash.ts`, used when the History resolver gives null.
- The service keeps the last served `readStashes` list per repository (as History keeps served rows) and three view UUIDs per workspace. Only a succeeded result replaces the list. A failed, limited, canceled, or deadline read keeps it and the view UUIDs. Reason: `readStashes` runs after each `readRefs` (contract Δ8), and a newer read cancels an older one. A drop on each read would refuse the open details reads at each refresh. A failed 002 load also keeps its served rows (`history-view.ts:1127-1133` reads no stale state). `readCommitChanges` takes the `reads` gate again (`commit-changes.ts:408`). Both go with the workspace release (pattern `commit-changes.ts:579`).
- Targets (the parents feed `commit-changes.ts:409`):
  - `working` view, oid W: parents [H]. Gives `diff-tree H W`, which is `stash show` (FR-009).
  - `staged` view, oid I (parent 2): parents [H]. Gives `diff-tree H I`.
  - `untracked` view, oid U (parent 3): parents []. `commit-changes.ts:409` then uses the empty tree, so every file of U shows as added.
  - Only a stash-like entry (2 or more parents) has parts. Each view of an entry with fewer than 2 parents gives `UNKNOWN_TARGET` (FR-008; data-model §3).
  - `staged`: the served entries that hold oid I as parent 2 must share one parent 1, else `UNKNOWN_TARGET`. Git makes I with parent H ("Invariants"), so only crafted entries differ. `untracked` takes no parent 1, so any served holder of U as parent 3 is enough.
  - Any other combination gives `UNKNOWN_TARGET`. An entry that left the last list gives `UNKNOWN_TARGET` ("no longer in the list").
- `readCommitFile`, `readSubmoduleChange` (`session.ts:1029` uses only the retained listing), and blame of a commit file work through the returned `changesId` and `viewId`. Each view keeps its own retained listing (`commit-changes.ts:348-356`), so all three lists stay readable at once. R14 (T034) verified that blame needs only the retained listing.
- 012 interaction (open item O-7): the 012 History actions take a listing by `changesId` alone (`history-revert.ts:506-507`; `WorkbenchContext.commits`, `workbench-review.ts:54`). A stash listing in the same store is then a valid 012 target. The stash parts pass no `revert` prop to the list part (`CommitChanges.tsx:170`, `:277`), so the renderer offers no 012 action on a stash part. The reviewer default: the service refuses a 012 action on a stash listing with `UNKNOWN_TARGET` (task T030).
- Renderer: `StashDetails` shows the entry facts from the list (selector, message, ID, author, date, parent 1 as a 005 commit link, parts) and the changes. Three `createInspection` instances (`state/history-view.ts:840`) hold the three lists; each reads through its stash view ID.
- Layout (spec FR-009 and US2.3; user decision U-3 option A, 2026-12-04; mockup board 03): three stacked lists (Staged changes, Working-file changes, Untracked files), each with its count or its empty text (FR-010), and one shared diff that shows the file selected in any list. `CommitChanges` (`CommitChanges.tsx:242-275` since T053) already holds the file list in `FileTree` (`:580`) and the diff in `CommitDiff` (`:814`). Since 012 it also holds the row menus, `HistoryConfirm` (`:510`), and the line actions. Export two parts, the changed-file list section and the diff region, and keep `CommitChanges` as their composition for History. Each part reads its view ID through a `Pick<HistoryView, "subscribe" | "readView">` adapter, so History passes its view and the stash parts pass a constant. The 005 and 012 DOM and packaged tests guard the split (regression risk, WP6).
- Rejected alternative (U-3, 2026-12-04): a "Show" radio group with one list at a time, like the 005 "Compare with" group (`CommitChanges.tsx:402-417`), with no `CommitChanges` split.
- Mount (FR-009, user decision U-2, 2026-12-04): the History details dock (`Workbench.tsx:2166-2262`) shows `StashDetails` when the selection is a stash entry.
- Built (T058, T087):
  - The shared diff starts on the working list. When the working list is loaded and empty, it starts on the staged list, then on the untracked list (`StashDetails.tsx:35`, `:64`). A focus in a list tree moves the diff to that list (`:69`).
  - F6 stops once at the entry facts (`commitDetails` section, `StashDetails.tsx:77`) and once at the active list (`changedFiles` section, `StashDetails.tsx:70`, `CommitChanges.tsx:393`).
  - The stash lists hide the Filter files field and the layout buttons (board 03; `controls={false}`, `StashDetails.tsx:70`, `CommitChanges.tsx:403`, `:426`).
  - The selection keeps the OID and the position (`Workbench.tsx:1120`). Each new list finds the entry by OID and position, else by OID (`rowOf`, `StashesGroup.tsx:39-42`). The details hide when the entry is gone (`Workbench.tsx:1247`).
  - Each History row activation by click or key closes the details, also on the selected row (`HistoryList.tsx:414`, `:457`; `Workbench.tsx:1245`).

### D6 Apply and Pop (FR-014 to FR-019, FR-035, FR-036)

Observe (task T103), in two read waves. Wave A: the `LOCKED` read (D12), `newName` (Create branch, D7), step 1, the step 4 index read, and the step 7 status read. Wave B starts when steps 1 and 2 pass: the step 3 tree read and walk; L1 to L5 and the step 5 tag read when no unmerged entry exists; for Create branch, the D7 checkout in-the-way check when step 7 holds no tracked record. The blob check, the step 5 facts, and step 8 follow. The checks keep this order, and each refusal stops: `LOCKED`, name, step 1, step 2, trees, walk, step 4, listings, parse, blob check, status failure, step 5, step 8, local changes, checkout check. A read result decides only at its own step, and a deadline decides first (D4). Each observation has one step 7 status read and one `log -g` read. The steps:

1. Fresh stash list (D3). The reviewed OID must show exactly once. Else: absent gives `UNKNOWN_TARGET` `absent` at the review and `STALE_REVIEW` `stash-changed` at the run; twice or more gives `stash-duplicate`; absent from an incomplete list gives `WORKBENCH_UNAVAILABLE` `limit`. "Exactly once" is checked over the entries that the list holds. An OID that the list holds once proceeds, also when the list is not complete (main-session decision 2026-12-05). Known limit: a copy of the same OID beyond the newest `REFLOG_SCAN_ENTRIES` entries is not detected. It is safe: both copies are the same commit, the drop names the found record by its `%gD` position, and the D8 step 3 check still proves that Git removed only that record. `complete` is false only when the read returns record 10,001 (`REFLOG_SCAN_ENTRIES` + 1, `parseStashList`, `workbench-parsers.ts:208-209`). A list read above `STASH_LISTING_BYTES` fails the review or the run with `OUTPUT_LIMIT` and no partial list (D3, FR-040 known limit; `stash.ts:37`, `:69`). It does not map to `WORKBENCH_UNAVAILABLE` `limit`.
2. Parts from `%P`: fewer than 2 parents gives `not-stash-like`.
3. Objects, two reads (both with `--no-replace-objects`):
   - One `cat-file --batch-command` read (`batchCommandArgs`, pattern `switch.ts:138-148`) with `info <oid>^{tree}` for W, H, I, and U. A `missing` answer gives `UNKNOWN_TARGET` `missing-object` (FR-032).
   - One `rev-list --objects --missing=print W I [U] --not H` read (through `read`, so `--no-lazy-fetch` applies). A line `?<oid>` (git-rev-list(1) `--missing=print`) gives `UNKNOWN_TARGET` `missing-object` (FR-032). The output is bounded by `STATUS_LISTING_BYTES` and `STATUS_LISTING_RECORDS`, else `limit`. Reason, R3 (verified Windows and WSL): a missing blob passes the tree check. With a missing untracked blob in parent 3 and a present tracked blob, `stash apply` changed a tracked file before it failed (W3c). The read lists the missing objects of W, I, and U that H does not reach (R3). It misses an object that H reaches (R18 M1).
   - Blob check (R18 M1). The walk leaves out each object that H reaches, but Git reads some of these blobs. Five listings give blob object IDs without blob contents. Each passes `--no-replace-objects`.
     - L1 `changedPathsArgs(H, W, of, true)`: both sides of each record. Git reads them in 3-way merges and renames, and writes the W side.
     - L2 `stashIndexArgs(H, of)`, Apply and Pop only: the destination side of each record whose path L1 holds. Also the source side of each `D` record whose leading folder is also a leading folder of an L1 `A` path. Git reads these for directory rename detection (R18 M1-f).
     - L3 `stashIndexCommitArgs(I, of)`, when the step passes `--index`: both sides of each record. Git reads them for the `W^2^..W^2` patch of `diff_tree_binary` (R18 M1-d2).
     - L4 `changedPathsArgs(base, H, of, true)`, Create branch only: the destination side of each record. The checkout writes these blobs and can stop part way (R18 M1-e2).
     - L5, the step 5 listing: each `blob` record of U (R18 M1-g2).
     A side with mode `000000` or `160000` is no blob. One `cat-file --batch-command -Z` read (`stashTreesArgs`) asks `info <oid>` for each distinct object ID. A `missing` answer gives `UNKNOWN_TARGET` `missing-object` (FR-032). Each listing is bounded by `STATUS_LISTING_BYTES` and `STATUS_LISTING_RECORDS`, else `limit`. The record bound counts NUL-ended fields, and a `--raw` record has two. So a listing of 50,001 changed paths refuses with `limit` (review measurement 2026-12-05; 40,000 paths pass in 2.6 s). The `cat-file` answers are bounded by `STATUS_LISTING_BYTES`, else `limit`. Known limits: Git skips L3 when the index tree equals I, and a sparse checkout does not write all L4 paths. So the check can refuse an apply that Git completes. Branch-side rename destinations (index blobs) are not checked.
4. Unmerged > 0: `CONFLICTED` (`conflicted`, `commit-actions.ts:33`, export it; FR-035).
5. Parent 3 present: untracked restore check (FR-014). `ls-tree -r -z --full-tree U` gives records with the object ID (`stashUntrackedArgs`). The read is bounded by `STATUS_LISTING_BYTES` and `STATUS_LISTING_RECORDS`, else `limit`. Candidates: each path and each leading folder. One `requestFacts` call (`trust.ts`, as `switch.ts:189`) gives the OS facts without following links (O-6). Git restores U with `checkout-index --all` without `-f` after its tracked step (`builtin/stash.c` `restore_untracked`, v2.56.0). It also restores U after a conflict or a refused merge (`goto restore_untracked`; R18 M2-c2, M2-j). So the check compares U with the tree that the tracked step leaves. It uses the step 3 listings L1, L2, and L4, and the step 7 status:
   - Removed (R), Apply and Pop: L1 holds a `D` record at the path. L2 and the step 7 status hold no record there.
   - Removed (R), Create branch: L1 holds a `D` record at the path. Or L4 holds a `D` record there and L1 holds none.
   - R never holds a path whose index entry has the assume-unchanged or the skip-worktree bit (R18 M2-i). Status shows no edit of such a file, but Git's merge checks the file and refuses. The step 3 read wave adds `ls-files -z -v` (`assumedArgs`) when parent 3 exists; a lowercase tag or `S` marks the path. Its bound is `STATUS_LISTING_BYTES` only, else `limit`, because it lists every index entry. Known limit: with a bit and no edit, Git's apply works, but the review refuses. The review before 8eb22b26 refused this case too.
   - Written (E): each L1 record that is not `D`. Create branch adds each L4 record that is not `D`, at a path that L1 does not hold.
   - In the way: an entry that R does not hold. A folder at a path of U. A path of U that E holds, or that has an E path below it. A leading folder that E holds with a mode other than `160000`.
   The result is `UNTRACKED_IN_WAY` with the first 100 paths (`IN_THE_WAY_PATHS`, `switch-check.ts:14`). Known limit: a folder at a path of U refuses, also when the merge empties it (R18 M2-g). R10 (verified Windows and WSL) tested an ignored file, a folder, a link, and a file at a leading folder. Each made the apply fail after Git changed the tracked file, and each still refuses. A path that the channel cannot carry gives `path` (as `switch.ts:177-187`).
6. FR-036 (user decision U-1, 2026-12-04): no clean-tree check. Git's overwrite check decides (spec Research inputs, 2026-12-04). Step 8 is the one exception. `localChanges` in the plan feeds only the information line of the popover (Texts).
7. Status digest: `status --porcelain=v2 -z --untracked-files=all --ignore-submodules=dirty`. It covers the untracked files that the apply restores.
8. Staged changes (FR-015; user decision 2026-12-08, refusal option (a), no Git version gate). Apply and Pop with "Restore staged changes" only. Git 2.56 `builtin/stash.c` `do_apply_stash` (:664-697; v2.55.0 is the same) first writes the index tree C. If the I tree differs from the H tree and from C, Git applies the `W^2^..W^2` patch to the index. Then it runs `git reset --quiet --refresh` (`reset_head`). The merge then refuses, because the index (now HEAD) differs from C (`merge-ort-wrappers.c` `unclean`). Git exits non-zero (128 on Windows) and does not restore C. The review refuses with `WORKBENCH_UNAVAILABLE` `staged-changes` when three facts hold:
   - A step 7 record of kind `1` or `2` has `X` other than `.`. Step 4 refuses unmerged entries first. An intent-to-add entry shows `.A`, and Git's write-tree skips it.
   - The step 3 `cat-file` answers give different trees for H and I. These are Git's `b_tree` (`W^1:`) and `i_tree` (`W^2:`).
   - `diff-index --cached --quiet --ita-invisible-in-index --ignore-submodules=none I` (`stashIndexTreeArgs`) exits 1 (git-diff-index(1) `--exit-code`). It runs only when the first two facts hold. Exit 0 passes, and another exit gives `GIT_FAILED`. L2 and L3 cannot give this fact: L3 diffs I against its own parent, and L2 lists intent-to-add entries.
   With the three facts, Git either fails at the patch and changes nothing, or loses the staged state (local scratch f015-index-loss). So the refusal blocks no apply that Git completes, with one known limit. A submodule with `ignore = all` (`.gitmodules` or config) hides a staged gitlink change from Git's merge check. Git then completes, but the review refuses (local scratch gitlink2.sh, Git 2.56). The run observation repeats the check. A file staged after the review also changes the step 7 digest, so the run gives `STALE_REVIEW` `stash-changed` (D2). Only the status read right before the first step detects that change. No other read of the operation runs beside or after it, because each such read widens the gap in which Git loses the staged version (T122). Create branch never takes this path: D7 refuses each tracked record, and its checkout leaves the index at H.
9. Replaced files (FR-038, 2026-12-22; Apply, Pop, and Create branch). Git's merge refuses an untracked file in the way and changes nothing. With no word, it replaces an ignored file, and it deletes a submodule or a nested repository in a folder in the way. Candidates: each L1 record that is not `D`, and its leading folders. Create branch adds the L4 records. A tracked file with no step 7 record is no candidate, so an entry that changes only such files costs no read. A gitlink stays a candidate, because step 7 leaves out a changed submodule. `replacedAt` (`in-the-way.ts`) counts the ignored files at the candidates and below a folder at a written path. A submodule with a checkout, or a nested repository, gives `UNTRACKED_IN_WAY` with its folder path. The folder reads take any letter case (`:(icase,literal)`), because Windows finds the folder `d` under the name `D`. Git folds only ASCII letters. So a folder whose path has another letter or a `~` (a short name) also gives `UNTRACKED_IN_WAY` when Git lists no file in it that it does not track. Known limit: this also refuses an empty folder, and a folder with only tracked files, at such a path. Changed (2026-12-22): such a folder no longer refuses here. The plan holds `laterUnchecked: true`, and the popover shows the 017 G60 sentence, because `git stash` has no `--no-overwrite-ignore`. The checkout check of Create branch and the 015 stash push keep the refusal. The step 5 index tags give the skip-worktree paths. A file on the disk at such a path of L1 gives `UNTRACKED_IN_WAY`. With `sparse.expectFilesOutsideOfPatterns`, Git's merge does not check that file. The bound holds a digest of the counted paths. This step decides last. For Create branch, it runs only after a checkout check with no refusal. Folder renames (Apply and Pop, 2026-12-22): with `merge.directoryRenames`, Git writes an added file into the new folder when the other side renamed its folder. L1 does not hold this path. Git finds such a rename only for a folder that the other side emptied and where the first side adds a file. In this state only, `git merge-tree` computes the merge on HEAD, and its changes against HEAD replace L1. It runs with the trust gate of the review, as the 017 pick review. `git merge-tree` cannot read the index, so a staged change then refuses with `dirty-tree`. Known limits: Git can give a file a new name when a folder has its path, for example `name~Stashed changes`, and the count does not include an ignored file there. Changed (2026-12-23): the count includes these names, see "Names of conflicts" below. When the branch has tracked files in a folder at the path, Git writes the file under another name, but the review counts or refuses.
   - Amended (2026-12-23): the `git merge-tree` of this step runs no merge driver and no filter (004 D5). When it gives no tree, or meets its deadline, the plan holds `laterUnchecked: true`, and the popover shows the 017 G60 sentence. The count then holds the L1 files.
   - Names of conflicts (2026-12-23): beside a folder, or an item of another type, Git writes a file as `<path>~Stashed changes` or `<path>~Updated upstream` (`do_apply_stash`, the same in Git 2.55 and 2.56). When both sides can meet so, the step also runs `git merge-tree`, and `namedListing` (`in-the-way.ts`) puts these names into its listing. A staged change, or a name that a tree of the step holds, gives `laterUnchecked: true`.
   - Sparse checkout (2026-12-23): when HEAD deleted or renamed a file that the entry changes, the step also runs `git merge-tree`. A file on the disk at a skip-worktree path of its result refuses, as at the paths of the entry.

Bound: {oid, restoreIndex, digest, ignoredReplaced}. Plan: {selector, message, localChanges}, and `ignoredReplaced` when it is above 0 (data-model §6). `localChanges` is `parseWorktreeStatus(bytes).tracked > 0` on the step 7 bytes (`workbench-parsers.ts:233`; O-14). The details dock reads the parts from `StashEntry.parents` (O-13). Added (2026-12-24): the plan also holds `laterUnchecked: true` when the check is not complete (step 9).

Steps:

- Apply (phase `stash-apply`): new `stashApplyOidArgs(oid, of, index)`: `[L, "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", ...(index ? ["--index"] : []), oid]`. `--quiet` skips the `git status` child (`builtin/stash.c:699-715`; O-3). `-c submodule.recurse=false`: see D11. The 004 `stashApplyArgs` stays unchanged.
- Pop: the same apply step. Then, only when the exit is 0 and `indexState` (`sync-review.ts`) shows no unmerged entry, the D8 removal. Git refuses `pop` with a commit ID (spec Research inputs), so Pop never runs `git stash pop`.

Outcome (fresh reads; `conclude`, `workbench-review.ts:158`):

- Exit 0, no unmerged entry, and (Pop) a verified removal: intended. Entry state `dropped` (Pop) or kept (Apply).
- Unmerged > 0: the entry stays as `kept-conflicts`, named by its OID, with the conflicted count (US3.3).
- Exit not 0, digest and index fingerprint unchanged: no-effects, "nothing changed", and `retryWithoutIndex` when `restoreIndex` was true (FR-019; spec edge: a failed `apply --index` changes no file).
- Exit not 0 with a change: failed-with-effects, `kept-failed-apply`, with the changed count.
- Pop with a changed list before the drop: `kept-stash-changed`; the apply stays reported. The same state holds when another entry left and the reviewed entry stays (D8 step 4, O-18). A drop that exits 0 and removes no entry that a read saw gives failed-with-effects with `kept-stash-changed` (D8 step 4, decision 2026-12-05).
- `changed`: the paths whose status record differs between the two parsed reads; `conflicted`: the paths of unmerged records. Both carry the count and the first 100 paths (FR-018). This needs a status parse that keeps each record path (new `statusRecords` beside `statusCounts`, `workbench-parsers.ts:201`).

### D7 Create branch from stash (FR-023 to FR-025)

- Precheck: `nameRefusal` (`branch-ops.ts`, as `switch.ts:260`). Observe: `newName` (an existing name gives `name-exists`, FR-023), then D6 steps 1 to 5. The D6 read waves hold `newName` and the checkout in-the-way check (task T103).
- FR-025 reading (user decision U-5, 2026-12-04): a tracked record of the D6 step 7 status read gives `local-changes`. That read is `stashApplyStatusArgs`, and `localChanges` uses the same rule (O-14). It passes `--no-show-stash`, so a concurrent push does not stale the review (T048). The checkout in-the-way check runs as for the 004 Discard switch: `inTheWayCheck(ctx, [changedPathsArgs(base, H, of, true)])` (`switch.ts:301`). Known limit (decision 2026-12-06, spec FR-014): status shows no edit of a file with either bit, so `local-changes` does not fire. Git's own `git stash branch` then switches and exits 128 at the merge. The run follows Git and reports `kept-failed-apply`.
- Unborn HEAD (R18 G1): Git's checkout uses the empty tree as the old tree (`builtin/checkout.c` `merge_working_tree`). So `base` is `EMPTY_TREE` of the object format in place of HEAD, for the checkout listing and the D6 step 3 blob check. The composed form then equals `git stash branch`. A large H can exceed `DISCARD_CHECK_PATHS` or `STATUS_LISTING_RECORDS`; the review then refuses with `limit`.
- Steps: `createSwitchArgs(name, H, of, true)` (phase `branch`; the value `true` adds `--no-replace-objects`, so the checkout writes the tree that the apply reads, R18 G3; the 004 switch keeps its argv), then `stashApplyOidArgs(W, of, true)` (phase `stash-apply`), then the D8 removal. Not `git stash branch`: its internal `checkout -b` has no `--no-recurse-submodules` (`builtin/stash.c:875-877`, source read). Settled by R4d (verified Windows and WSL): with `submodule.recurse=true` and a gitlink at H that differs from HEAD, `git stash branch` moved the submodule checkout from S2 to S1. The composed form (`switch -c --no-recurse-submodules`, then `stash apply --index`) kept it at S2. So the composed form stays. Task T043 repeats R4d with the 004 `checkout --no-recurse-submodules -b` form. R11 (verified Windows and WSL): under default config, the composed form gives the same HEAD, branch, index, and working bytes as `git stash branch <name> <oid>`; only the list differs, because `stash branch` with a commit ID removes no entry.
- Git removes no entry for `stash branch` with a commit ID (spec Research inputs). The composed form removes the entry only through D8.
- Outcome: head, new ref, conflicted count, entry state, as the switch result (`switch.ts:387`), plus the D8 `removed` list (O-15).
- 0.1.8 (T110, T116, option B of 2026-12-11): the popover reviews at open with `name` null. Precheck gives null for a null name, and `applyFacts` skips `newName` for null. The bound is {oid, start, digest}, without `name`. The run carries `name`. Step 2 runs the precheck on it, then `newName` in the D6 wave, so `reserved-name`, `invalid-name`, and `name-exists` with `ref` come typed before any step (contract Δ3 "Run input" rule 6). `applyRun` takes the name from the run payload. A null name there throws; the `run()` check makes it unreachable.

### D8 Removal binding (FR-020 to FR-022)

Drop, Pop, and Create branch use it.

Drop review: D6 step 1 (fresh list, exactly once), then D6 step 2. Fewer than 2 parents gives `not-stash-like` (user decision U-7 (a), 2026-12-04). Git refuses `stash drop` for such an entry (R7).

1. Fresh list read (D3) just before the step. The OID must show exactly once, at position n. Else no step runs: Drop gives no-effects with `STALE_REVIEW` `stash-changed`. For Pop and Create branch, the apply already ran, so a refusal would hide its effects (FR-030). The removal step does not run, and the outcome reports the applied changes with the entry state `kept-stash-changed` (spec FR-020, Session 2026-12-04 (plan)). "Exactly once" is checked over the entries that the list holds, as in D6 step 1, with the same known limit. The run keeps `STALE_REVIEW` when its step-1 list does not hold the OID exactly once (FR-020, `dropStep`). A list read above `STASH_LISTING_BYTES` fails the run with `OUTPUT_LIMIT` and no partial list (FR-040 known limit).
2. Step (phase `stash-drop`): `stashDropArgs(n)` (`workbench-commands.ts:322-325`), changed to the argument `refs/stash@{n}` and the global option `--no-replace-objects` (D3).
3. Fresh list read after `r.reconcile`. Expected: the step-1 list without position n, in order. Removed: the multiset difference of the step-1 list minus the after list. Entries that another writer added do not count.
   - An incomplete after list (D3) holds only the newest records. Git keeps the order of the entries that stay. So the list proves a missing step-1 entry gone only with a listed older step-1 entry. A listed record older than all step-1 entries also proves it. `removed` names only proven entries. An unproven entry with an unlisted reviewed entry or a changed order gives unknown with `OUTPUT_LIMIT` (T086). Limit: the OID identifies the entry, so another writer's `stash store` of a step-1 OID can count as that entry. With an incomplete after list, such a store during the drop can make the proof match the stored copy. The result can then name live entries as removed and offer store commands for them. Such a command adds a duplicate entry and loses no data. The case needs another writer to add more than 9,999 entries during the drop (main-session decision 2026-12-06, review MEDIUM-1).
   - For Pop and Create branch, the apply ran before the unknown result. The result does not carry the applied changes. A workspace read (Refresh or poll) shows them. Only a Refresh (`readWorkspace` with `refresh: true`, `session.ts:545`) clears the mutation block (`recovery.ts` `recover`). `stash-races.test.ts` holds the Pop case (review LOW-2).
4. Removed equals [OID] and the rest keeps its order: intended. Any other result: failed-with-effects with every removed OID and, per removed OID, the remedy `git stash store <oid>` (FR-022, `r.remedy`). The text states the limit: it works until Git removes unreachable objects. Pop and Create branch carry `removed` in the Drop item form (O-15). When another entry left and the reviewed entry stays, the state is `kept-stash-changed` (O-18; "Texts" item 20). The state is `dropped` exactly when `removed` holds the reviewed OID (data-model §8).
   - Drop, exit 0, a removal other than [OID] (also an empty one in the position-0 race): failed-with-effects; `removed` lists the entries that left; `reviewedRemoved` says whether the reviewed entry left (main-session decision 2026-12-05, T047; O-28).
   - Pop and Create branch, exit 0, an empty removal, and the reviewed entry stays (the position-0 race): failed-with-effects with the state `kept-stash-changed` and an empty `removed`, as Drop (main-session decision 2026-12-05; O-28). A removal of other named entries (position 1 or later) stays differing effects with `kept-stash-changed` (O-18). data-model §9 lists the removal cases (a) to (f).
   - The outcome fact `changed` includes "the drop exited 0", for Drop, Pop, and Create branch. Reason: the reads then show every step-1 entry, but the position-0 race can remove an entry that no read saw.
    - `changed` is the effects flag. The outcome class comes from the fresh reads (spec.md:205).
   - Ref kept (tasks T091, T092): a drop step can leave `refs/stash` at a removed OID with an empty reflog. `git stash store` of that value then writes no record. When `removed` is not empty, the service takes the `refs/stash` value. After a killed drop step, it reads `refs/stash` again. After a drop step that exits, it takes `refs/stash` from the refs listing of the post-step `observe` read. The exit code does not matter, and no read is added (`stash.ts` `removal`). A removed OID equal to that value gets `ref-kept` when the after list is complete and empty. Its remedy has two steps: delete with the old value, then store with the step-1 subject. The command is null for a WSL Git, an invalid UTF-8 subject, or a refused value ("Texts" D1). With other entries listed, it gets `ref-kept-listed` and no command (data-model §8, spec.md:205).

- The race between step 1 and step 2 cannot close: `stash drop` takes no expected value (`reflog_delete`, `builtin/stash.c:765`). Constitution III: the design claims no serialization; step 4 reports the exact result.
- Known limit (decision 2026-12-04): with the reviewed entry at position 0, a push inside the window makes `drop refs/stash@{0}` remove the new entry. No read sees that entry, so `removed` stays empty and the result does not name it. The exact report holds only when the reviewed entry is at position 1 or later. Pop and Create branch then give failed-with-effects with the state `kept-stash-changed` and an empty `removed`, as Drop (decision 2026-12-05). This is part of the known limit (spec FR-020). The outcome texts are "Texts" R-D, R-P, and R-B (O-28).
- Test seam: `WorkbenchContext.stashCheckpoint?(step: "before-drop")`, like the 012 `revertCheckpoint` (`RevertCheckpoint`, `workbench-review.ts:42-56`; option at `:230`, `:236`; calls at `revert.ts:900`, `:1026`, `:1094`). Production passes none.
- When the reflog becomes empty, Git deletes `refs/stash` (`builtin/stash.c:776-777`). The after read then takes the D3 absent path.

### D9 History rows (FR-026, FR-027)

Today the walk is `rev-list --parents --date-order --stdin` (`commands.ts:210`) from every ref commit and HEAD (`src/git-service/history-view.ts:869-880`). The newest stash commit W pulls in I (parent 2) and U (parent 3).

Rule, in scope `all`, when the ref records hold `refs/stash` with commit W:

2. Reachability read, for k = 2 and k = 3: `onlyReachedArgs()` = `read("rev-list", "--ignore-missing", "--topo-order", "-n", "1", "--stdin")`. Stdin: `W^k` and LF, then `^W^1` and LF, then `^W^j` and LF for the other candidate j (3 for k = 2, 2 for k = 3), then `^s` and LF for every start s of the other refs and of HEAD, from the capture of the walk. Output `<oid>` and LF: no other start and no other parent of W reaches parent k, so it is hidden. Empty output: parent k shows, or W has no parent k. Reason: a hidden parent then has no child in the walk but W, so no shown row names it. For a stash from `git stash`, `^W^1` and `^W^j` change no result. `--ignore-missing` drops each `W^k` and `^W^j` that does not resolve (git-rev-list(1); `revision.c` `handle_revision_arg_1`). Git resolves `W^k` with the grafts and replace refs of the walk. The two reads run in parallel. The walk line of W gives its raw parents, so no parents read runs.
3. The first `loadHistory` or `searchHistory` of the view runs the reads in its own operation. A load with a stop row below the view bound starts them with the walk. The service holds the walk frames until both reads end, at most stop row + 2 complete lines. Then it stops only the walk process, as at a full stdout collector (001 contract §6 "Byte caps"). A run `cancel` would close the Job of the reads too. Reason: no line is parsed before the filter is known, and at most 2 lines are hidden. Every other load and each search run the reads before the Git start. After a cancel, the next load or search runs them again.
4. Topology filter in `line()` (`history-topology.ts:243-289`): a filter `{stash: W, hidden: oids}` that the service sets once, before the first line (step 3). A line whose row OID is hidden adds no row and does not count as streamed. The line of W drops the hidden OIDs from its parent fields before `same()` or insertion. So the held-row comparison of a re-stream step (`:112-117`, `:256-260`) stays deterministic.
5. A hidden OID that another row names is a contradiction (the graph changed between step 2 and the walk). The view fails with `HISTORY_CHANGED` reason `topology` (`errors.ts:63`). No guess.
6. Row parents and the 005 commit target of W keep the real parents: `history-view.ts:897` and `:1132` use the raw parents of the walk line of W (step 2). The layout (`:1014-1016`) and the search graph use the filtered parents.
7. Search (`history-search.ts:121`): skip a hidden OID of the `--grep` stream. Without this, the queue waits for a row that never comes, and the search breaks with `order` (`:143-144`).
8. A failed read ends the load or search as a failed walk step does. A cancel, a deadline, a Job close, and a refusal give the same results. A nonzero exit runs `checkFailedRead`. Other output gives `MALFORMED_GIT_OUTPUT`. Reason: the reads read only commits that the walk also reads.

- `checkFailedRead` (`history.ts:298`) adds the raw parents of read commits to an object check after a failed read. The hidden I and U join that check. They exist, so the check result does not change. WP4 adds one test.
- Scope `current`: no filter. If HEAD reaches W, another start reaches I and U, so they show (FR-026).
- Correctness: R8 (verified Windows and WSL) classified every fixture as step 2 predicts: branch at W, at I, at a child of I, HEAD detached at W, an annotated tag at I, and the replace ref.
- Cost: `openHistory` runs no stash process. The first load or search of a view with a stash runs two Git processes, one per candidate parent. A row load starts them with the walk and the replace read. T037 spawn timing (Git from Bun, shared clones, 1 + 10 runs): a `git version` spawn takes 30 ms median, and one `rev-list` read 36 ms. Two reach reads in parallel take 48 ms on M, 151 ms on H200K with a commit-graph, and 51 ms without one. The walk start and the replace read already form one parallel spawn stage. The added time to the first rows is the excess of the read stage over that stage. T077 measured it with the same method (time from the load request to the first rows): +16 ms on M and +26 ms on H200K with a commit-graph. Without a commit-graph it is near 0 (+10 ms on M, about 0 ms on H200K), because the walk first output then waits for the full walk. T066 measures B8 from the History open request to the first shown rows.
- Rejected for cost: the reads in `openHistory` before the walk (T037: +83 ms median on M). One read stage in `openHistory` without the parents read (+48 ms on M with two reads, about +36 ms with one).
- Rejected as not exact or too costly: a `%(parent)` field in the capture `for-each-ref`; `merge-base --is-ancestor` per start; `for-each-ref --contains` or live ref names (another ref snapshot than the walk); one read for both parents (it needs `^W^1` and an output bound); a read without `--topo-order` (its date-based stop, `revision.c` `still_interesting`, is not exact under clock skew).
- Rejected: a zero-process rule decided while streaming. A child of I with a timestamp at or below the time of W streams after W, so the parent edge of W is already served. Not exact.

### D10 Entry points and UI (FR-001 to FR-006, FR-034)

- Stashes group: new `StashesGroup.tsx` after `WorktreesGroup` in the sidebar `after` slot (`Workbench.tsx:2297-2306`), after the Submodules group in the constrained profile. Pattern: `WorktreesGroup.tsx:17-53` (heading button with count, one Tab stop, ArrowUp, ArrowDown, Home, End, Shift+F10 and ContextMenu, Delete). Selection follows focus and docks `StashDetails` (mockup 1a). Rows: selector, message, relative date. Tooltip and accessible name: full message, ID, absolute date (FR-002). Empty text and limit text: M9.
- Rows render through TanStack Virtual (`useVirtualizer`), as `ReferencesSidebar.tsx:228` does, with the same `VIRTUAL_MIN` rule (user decision 2026-12-10, task T108). Reason: R15 at 10,000 plain rows missed the B7 values (research.md R15). The active row stays mounted. The keys, roles, Tab stop, and focus do not change. T060 runs R15 and B7 again on the new app copy.
- Row menu: `ActionMenu` (`components/action-menu.tsx:53`) with the groups Apply, Pop, Create branch from stash…; Copy commit ID; Drop stash… (danger style, key text "Del") (FR-004). An item that cannot run stays focusable with its reason (FR-006, mockup boards 07 and 12). For a not-stash-like entry, Apply, Pop, Create branch from stash…, and Drop stash… state the reason (U-7 (a)).
- History (FR-005): the 010 row menu (`useCommitActions`, `CommitActions.tsx:70`) gains a stash group when the row OID equals the OID of the position-0 entry of the last `readStashes` list (`StashActions.tsx:313`). The menu does not read the label. Each review reads the list again (D6 step 1). The label chip gets no own focus stop. Mockup M3.
- History stash row, other features' groups: Note 2026-12-14: on a History stash row, the 016 "Compare" group does not show (016 spec Clarifications: chosen 2026-12-10, approved by the user 2026-12-11; `CommitActions.tsx` `compareGroup`). Note 2026-12-14: the 026 "Find in files…" group of the commit row menu shows on a stash row too; the file-row menu of a stash commit offers no "Find in files…" (026 spec Clarifications). User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…" (024 tasks.md T092).
- Toolbar: a Stash icon button between Refresh (`Workbench.tsx:2574`) and Commit (Stash at `:2576`), as in Git Extensions and mockup 3a (M2). It opens the panel.
- Stash panel: `DockedPanel` (`components/docked-panel.tsx:42`) in the dock below the history list (M4). A message field (plain textarea, no spell check) and three check boxes, all cleared on each open (FR-011). "Stash staged changes only" clears and disables the two others (FR-012). An open review on open and on each option change shows availability and the reason; its token stays unused. Stash (Ctrl+Enter) runs a new review. Stash runs at once only when the fresh review's plan shows the same facts as the shown plan: the `ignoredReplaced` count, the submodule note, and the in-the-way paths. When any of them differs, the panel shows the fresh plan and does not run. The user presses Stash again. The push can replace ignored files (O-16), so the panel confirms the shown scope. After a fresh plan that differs, or an option change during the final review, the status region shows text T-1 while Stash can run. The next Stash press or option change clears it. A new repository generation does not clear it. A review with in-the-way paths gives no token (`UNTRACKED_IN_WAY`), so the panel shows the paths and does not run (T088).
- Stash does not run when the user changed an option during the final review, also on an equal plan (`StashPanel.tsx:114-115`, `:143`). The panel keeps the current options, and their own review shows. The submodule note, the ignored-files note, and T-1 sit in one polite live region (`role="status"`, `StashPanel.tsx:214`). The region stays mounted and is `sr-only` while empty (T088).
- Apply and Pop: `ConfirmPopover` (`components/confirm-popover.tsx:37`) with "Restore staged changes" checked by default (FR-015), the refusal with its paths (mockup 5b), and Ctrl+Enter (M8). An FR-019 outcome offers "Apply again without the staged state", which reviews with `restoreIndex: false` (M10).
- Create branch: `ConfirmPopover` with a name field. Client-side 004 name rules first, then the review (FR-023, mockup 7).
- 0.1.8 flow (T110, T117, T118, user decisions 2026-12-11). It replaces the final review at the Stash press and the review at the Create branch confirm:
  - Stash press: one `runWorkbench` with the token of the shown review and `message` (null for a blank text). No review at the press.
  - Create branch: the popover sends one nameless review at open. Confirm stays unavailable until it returns, with the existing text `Arbareto reads the Git facts.` Confirm runs the client-side name rule, then one `runWorkbench` with `name`. A name edit changes local state only and sends no review. It clears only the name refusal, not the review refusal. The review refusals show at open, before a name is typed.
  - Pending run: the panel or popover stays mounted, and the three options and the name field are locked.
  - Close rule: the panel or popover closes at the first progress event with phase `stash-push` (Stash) or `branch` (Create branch), or at a terminal state other than `rejected`, `failed`, and `canceled`. No other phase closes it. The renderer never decides from a missing progress event. Amended (2026-12-22, T132): when the Stash panel closes, the view from which it was opened returns. It does not return when the user chose a view after the panel opened.
  - `rejected`, `failed`, or `canceled`: the input stays. A refusal shows through the existing mapping, and the status bar line gets the same text. Then the panel sends a new open review, except after an input refusal, which keeps its token.
  - Fallback (user decision 2026-12-11): on `APPROVAL_EXPIRED`, `UNKNOWN_TARGET`, or `STALE_REVIEW` with state `rejected` or `failed`, the panel sends one review without the input, then one run with the new token and the same input. Push only: the run starts only when the fresh plan equals the shown plan (`samePlan`); else the panel shows the fresh plan and T-1. One fallback per press. A second such code shows the existing stale or expired text, and the panel stays open. The three codes are contract values, and the fallback is the fixed two-step protocol of 0.1.7, so it is no heuristic. The status bar gets one operation per press.
  - D-2 (a): Close or Esc during a pending run closes the panel. The sent run goes on, the status bar shows its outcome, and no fallback starts. Rejected: Close sends `cancel`, because it can end `git stash push` in the middle.
  - D-1 (a): B3 of Create branch ends at the popover with the focused name field, as in 0.1.7 ("Budgets").
- Drop: `AlertConfirm` (`changes/RevertConfirm.tsx:63`) with Cancel as the first focus, the button "Drop stash", and a body with selector, message, ID, and the recovery limit (FR-021).
- Outcomes: `trackOperation` and `onOperation` (`CommitActions.tsx:104-122`), then `workbench.ended` (reconcile, refs, History refresh). Drop outcome text per mockup 6b (M6).
- Enter on a stash row: no action (M5); the menu holds the actions.
- Trust: `WORKBENCH_TRUST` (`trust/ask.ts:47`) maps the 5 actions to the new trust action `stash` (D13).
- Texts: one `stash/texts.ts`. It copies plan.md "Texts" word for word.
- Decided layout (2026-12-04): M2 to M10 as drawn on the mockup boards. M8 is the popover (option A).

### D11 Submodules (FR-037)

- Push: the panel note shows when the plan `submodules` is true, also on the `nothing-to-stash` refusal (O-20). The outcome note shows when `remaining.submodules` is above 0 (O-19). The ignored-file note ("Texts" item 19) shows when the plan `ignoredReplaced` is above 0 (O-16). The outcome selector comes from the next `readStashes` result (D4).
- Apply and Pop do not move a submodule checkout under default config (spec Research inputs). The composed checkout of Create branch passes `--no-recurse-submodules`.
- R4 (verified Windows and WSL): under `submodule.recurse=true`, `stash push --keep-index` moved the submodule checkout (S2 to S1). Its internal `checkout --no-overlay` has no `--no-recurse-submodules` (`builtin/stash.c:1781-1782`, source read). Plain push and apply did not move it, but that probe held no gitlink change between HEAD and the entry. R4c (verified Windows and WSL) adds that case: an apply of a W with another gitlink did not move the checkout, with or without the override, and did not put that gitlink in the index.
- Fix: the push step and the apply step pass the global option `-c submodule.recurse=false` (git(1) `-c`: a value for this command only). It changes no configuration file, so the user configuration stays unchanged. `git stash` has no `--no-recurse-submodules` option. Existing service builders already pass per-command `-c` values (`commands.ts:220`, `:314`, `:678`); the 004 and 012 builders pass `--no-recurse-submodules` to commands that take it (`workbench-commands.ts:284-311`, `:403`).
- R4c (verified Windows and WSL): with `-c submodule.recurse=false`, `stash push --keep-index` exits 0 and the checkout stays at S2. So the `-c` value reaches the internal checkout. The push fix is confirmed. Plain apply did not move the checkout with or without the override, so no probe shows an effect of the apply override. It stays for FR-037. T041 (Windows, Git 2.56.0.windows.2): `apply --index` of a W with the gitlink S2 staged in I puts S2 in the index. The checkout stays at S1, with and without the override. So no control mutation shows the apply override. WSL not run. Tasks T040 and T041 repeat the cases with `submodule.recurse=true` fixtures; the control mutation removes the override.

### D12 Cancel and interruption (FR-030, FR-031)

- `r.step` after Cancel starts no process (`workbench-review.ts:90`, `:341-342`). A Cancel between the Pop apply and the drop keeps the entry; the outcome reports the applied changes and the kept entry.
- A killed step can leave `index.lock`; `observe(q, killed(ends))` checks it (`workbench-review.ts:155`). Stash drop takes no `index.lock`.
- A killed drop step can leave `refs/stash.lock` and `packed-refs.lock` (Git 2.55 and 2.56 probes, hook phase `prepared`, 2026-12-06). `refs/stash.lock` blocks every stash write of Git. After a killed drop step, Drop, Pop, and Create branch check `refs/stash.lock`, `logs/refs/stash.lock`, and `packed-refs.lock` through `rev-parse --git-path`. A found lock makes the outcome failed-with-effects and the result names it (`locks`, data-model §8). The shared `observe` stays unchanged.
- Each stash review and run start refuses `LOCKED` when `refs/stash.lock` exists, with the path and the 001 lock remedy (data-model §7, the `revert.ts` `lockRefusal` form). The run start passes `LOCKED` through `staleOf` (`workbench-review.ts`), as `CONFLICTED`.
- Known limit: these rules hold for the files ref backend. Reftable is unverified; its lock files have other names.
- WSL: `r.reconcile` waits for the process-end fact (`workbench-review.ts:351-356`). SC-010: no distro process remains (WP8).
- A failed step shows its bounded output tail (`conclude`, `workbench-review.ts:159`).

### D13 Rust shell

- `ipc.rs:30-100` allow-list: add `readStashes`. Add its command beside `readRefs` (`ipc.rs:757`) and register it in `lib.rs`.
- Operation name (contract gap 1 of T023): `readStashes` lands in one change, task T078. The name has no visible text, so T078 does not wait for T006. Two tests tie the lists. `tests/contracts/bridge.test.ts:28-29` and `:203-205` compare the `build.rs` `COMMANDS` with `OPERATION_NAMES`; `:34-49` and `:216` need one `SAMPLE_CALLS` key and one `bridge.ts` method per operation. `ipc.rs:1546-1580` compares `OPERATION_NAMES` in order with the `ipc.rs` list, and checks the `lib.rs` handler, the `capabilities/main.json` grant, and `permissions/autogenerated/<command>.toml`. The request schema follows `envelope.ts:142` (`op("readStashes", snapshot, empty())`) in both envelope unions (`:519`, `:620`). The contract test tables in `tests/contracts/envelope.test.ts` gain the name too (pattern `readRefs` at `:39`, `:153`, `:185`). The service gets `readStashes: undefined` in the `session.ts` handler map. Such a request gets SERVICE_UNAVAILABLE (`session.ts:1083-1084`). Task T032 adds the handler.
- Close prompt (`close.rs`): WP1 added the 5 stash actions to `WORKBENCH_STARTED_ACTIONS`. `Mutation::of` (`close.rs:168-193`) ends with `_ => return None`, and `schema.rs:178` and `service.rs:1255` refuse such a `started` frame as invalid. So add 5 `Mutation` variants, their `of` and `kind` arms, their `name` texts (`close.rs:243-288`), and the test list (`close.rs:662-700`). The names show in the close prompt "{name} is running." They are texts that no board shows ("Texts").
- `schema.rs` `progress()`: add `stash-push`, `stash-apply`, and `stash-drop` to its no-counter arm (contract Δ2, task T078). Without them, the shell accepts a stash progress event with counters, such as the invalid vector `stash-progress-apply-counter.json`.
- `schema.rs` test lists: the phases (`schema.rs:2296-2320`) and the started workbench actions (`schema.rs:2357-2375`). Regenerate `src/contracts/schemas` with `bun run export:schemas`.
- Trust dialog: a new trust action `stash` in `TRUST_ACTIONS` (`channel.ts:1001`) and in `WORKBENCH_TRUST` (`trust/ask.ts:47`) for all 5 actions, and its sentence in `action_sentence` (`dialogs.rs:439-460`) with the test at `dialogs.rs:1702`. User decision D13 option A (2026-12-04): a new sentence for `stash`. It names all five actions, because the trust action covers them. The text is in "Texts" (trust dialog). Rejected: reuse `repository`. The 012 actions map to null (`trust/ask.ts:70-76`) because no 012 command runs a hook; the stash commands run hooks (R16).
- No new native gate. `readCommitChanges` keeps its payload. A grep of the literal `revert-commit` over `src-tauri/src` at b4a2aa2a finds only the two `schema.rs` test lists (`:2318`, `:2375`). That grep missed the `close.rs` enum (`A::RevertCommit`, `close.rs:191`), which lists the started workbench actions too (see above). 012 changed `process_requests.rs` and `file_replace.rs` for its own marker gate only.

### D14 Earlier spec lines and docs

Task T003 adds short "Changed by 015" notes at 001 FR-056 (`specs/001-desktop-qualification/spec.md:474`), 002 FR-047 (`specs/002-full-history/spec.md:221`), the 002 contract (`specs/002-full-history/contracts/operations.md:163`), 004 Scope Boundaries (`specs/004-workbench-ux/spec.md:374`), and 004 Changes to 001 FR-056 (`specs/004-workbench-ux/spec.md:402`). Tasks T070 and T071 change README "Features" and add one CHANGELOG section at release. Task T055 changes the `ReferencesSidebar.tsx:26` comment "the sidebar does not show the stash".

### D15 Tests and oracles

Git oracles (`tests/git/stash-*.test.ts`, on scratch copies, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`): compare HEAD, `ls-files -z --stage`, the SHA-256 of each working file, `ls-files -z --others --exclude-standard`, and `log -g -z --format=%H%x00%gd%x00%gs refs/stash`.

- Create: `git stash push` with each option set (US1.1 to US1.6); gitlink-only; a gitlink folder replaced by a file and a deleted gitlink folder, each alone and with one file change (R4e P2, P3); a submodule with a modified tracked file plus one file change (R4e QD); a staged gitlink plus an unstaged file change with Stash staged changes only (R4e P8); staged and unstaged change in one file (a failed `--staged` push with an entry); untracked folder in place of a tracked file (refusal); untracked nested repository in place of a tracked file, for each option with `-u` included (refusal, R4b); nested repository in an ignored folder (refusal); `submodule.recurse=true` with Keep staged changes (the submodule checkout stays, R4 and R4c); message with LF; message with a leading `-`.
- List: 0, 1, 200 entries; 10,001 entries (limit); a linked worktree shares the list; a non-stash-like entry; a duplicate entry (another entry, then `stash store` W; or two W records in the reflog file; `stash store` W while W is `stash@{0}` writes no record, data-model §2); invalid UTF-8 in `%gs` (in WSL through `stash store -m`; on Windows the argv turns byte FF into UTF-8, R6b, so the fixture writes the reflog record bytes); a branch and a tag named `stash`; a replace ref on W (the entry keeps its real parents).
- Apply and Pop: clean tree; conflict (entry kept); untracked in the way (refusal, nothing changed); `--index` failure (nothing changed, retry offer); local change on a touched file (Git refuses); local change on another file (applies); unmerged index (refusal); a missing untracked blob in a `blob:none` partial clone (refusal, nothing changed, R3); a replace ref on W (apply works); `submodule.recurse=true` with a gitlink change in the entry (the checkout stays); entry pushed or dropped after the review (US3.5, US3.6); a missing blob that H reaches and Git reads (refusal, R18 M1); the parent-3 cases after the tracked step (R18 M2: a file that the merge deletes passes; a modify/delete conflict, a local edit, a path that the branch tracks, and a path that W writes refuse; a folder that the merge empties refuses, known limit; a file with the assume-unchanged or the skip-worktree bit refuses with an edit (M2-i) and without one, known limit); the position-0 drop race of Pop (D8 step 4); an Apply conflict (failed-with-effects, `kept-conflicts`); a parent-3 name that the channel cannot carry (`path`; a `git mktree` tree).
- Drop: plain; pushed after the review; dropped after the review; race at the `before-drop` seam (another entry pushed, so the wrong position drops: exact report).
- Create branch: clean tree equals `git stash branch`; existing name; local changes; a commit by another writer on the new branch while the apply step waits makes the apply conflict, so the entry stays as `kept-conflicts` and no drop step starts (from a clean tree at H, Git's apply cannot conflict; research.md R18, probe 1); `submodule.recurse=true` with a gitlink at H that differs from HEAD (R4d); an unborn HEAD equals `git stash branch` (R18 G1); a replace ref on H (R18 G3); the parent-3 cases of R18 G4 and M2-i; a missing blob of H (R18 M1-e2); the position-0 drop race (D8 step 4).
- Mutation block (FR-028): a Drop run and an Apply run while a Pop waits at its apply step give `BUSY` and start no Git process.
- History: W row with its label, I and U hidden; a branch at W, at I, and at a child of I; HEAD detached at W; scope `current`; a search for "index on"; re-stream step equality.
- Every refusal fixture asserts an unchanged index digest, working bytes, and list (SC-004).
- Hooks: `reference-transaction`, `post-index-change`, and `post-checkout` hooks that write marker files: no marker before the approval, the R16 markers after it (SC-007). A drop that leaves entries writes no marker (R16).

Control mutations (each must turn its suite red; one per verification):

1. Drop at the reviewed position, not at the fresh `%gD` position (pushed-after-review fixture).
2. Remove the exactly-once check (duplicate fixture).
3. Let Pop drop after an apply with unmerged entries (conflict fixture).
4. Skip the parent-3 path check (untracked-in-the-way apply fixture).
5. Skip `inTheWayCheck` for push (untracked folder fixture).
6. Hide parent 2 without the reachability read (branch-at-I fixture).
7. Filter hidden OIDs in the topology but not in search (search fixture).
8. Decide "Nothing to stash" from exit 0 alone (fixtures: a gitlink change plus one tracked file change, and a failed `--staged` push). A gitlink-only tree refuses at the review (D4 step 4, O-20), so it never reaches the run.
9. Move the first focus of the Drop dialog to "Drop stash", so Enter right after open activates it (packaged K5 turns red at the first-focus check).
10. Use the record ordinal as the position (R2 fixture with a missing W object; R2 found that the two differ).
11. Remove `-c submodule.recurse=false` from the push step (`submodule.recurse=true` Keep staged changes fixture; R4c).
12. Skip the replay of the held walk frames (T077, reads held until the walk exits).
13. Parse the walk frames before the filter is known (T077, the same fixture).
14. Remove the hold bound of stop row + 2 lines (T077, a walk above that bound).
15. Remove `--ignore-missing` from the reach read (T077, a stash without `-u`).
16. Show I and U after a failed reach read (T077, an injected exit 128).
17. Remove `^W^1` from the reach reads (T077, a `refs/stash` whose parent 2 is an ancestor of parent 1).
18. Classify a submodule record by the `<sub>` letter `S` (T082, the R4b-alone case turns red).
19. In the 004 task T182 (the 004 shared gitlink rule, 2026-12-05), not in 015.
20. Drop the `<mW>` `160000` condition of a submodule record (T082, the gitlink-folder-replaced-by-file case turns red).
21. Leave out-of-scope records out of `staged` (T082, the R4e P8 case turns red).
22. Leave L1 out of the blob check (R18 M1-a fixture).
23. Leave L3 out of the blob check (R18 M1-d2 fixture, with "Restore staged changes").
24. Leave the L2 `D` sources out of the blob check (R18 M1-f fixture).
25. Count every L2 `D` source, with no folder condition (R18 M1-f2 fixture: a false refusal).
26. Leave the U blobs out of the blob check (R18 M1-g2 fixture).
27. Leave L4 out of the Create branch blob check (R18 M1-e2 fixture).
28. Count a `160000` side as a blob (R18 M1-h2 fixture).
29. Refuse every entry at a parent-3 candidate, with no R set (R18 M2-a fixture).
30. Drop the L2 condition of R (R18 M2-c2 fixture).
31. Drop the status condition of R (R18 M2-d2 fixture).
32. Drop the E set (R18 G4-d Apply fixture and G4-c Create branch fixture).
33. Drop the L4 term of R (R18 G4-a fixture).
34. Refuse an unborn HEAD again (R18 G1-a fixture).
35. Remove `--no-replace-objects` from the Create branch checkout (R18 G3 fixture).
36. Remove `--no-replace-objects` from the Create branch checkout listing (R18 G3b fixture).
37. Let a drop with exit 0 and an empty removal give differing effects (D8 step 4 fixtures, Pop and Create branch).
38. Remove "the drop exited 0" from `changed` (D8 step 4 Pop fixture with a no-change entry).
39. Remove `--no-show-stash` from `stashStatusArgs` (the `status.showStash=true` R4e QD push case turns red; review finding L1).
40. Leave the channel check out of the shared parent-3 path decode (the `git mktree` `path` fixture turns red).
41. Give Apply `kept-failed-apply` when unmerged entries exist (the Apply conflict case turns red).
42. Drop the bit term of R (R18 M2-i fixtures for Apply, Pop, and Create branch).
43. Read only the `h` tags for R (the R18 M2-i skip-worktree fixtures).
44. Give the blob-check bound `OUTPUT_LIMIT` again (the T044 blob-check bound case).
45. Put the record bound on the `ls-files -v` read (the T044 tag-read bound case).
46. Key `readCommitChanges` by the operation name alone (the T094 three-part case; the working and staged reads end `canceled`, as in packaged run K3).
47. Key `readCommitFile` by the operation name alone (the T094 three-part case; the file reads end `canceled`).
48. Compare the generation again for the stash actions in `staleOf` (the T095 US4.4, US3.5, and control B cases; the reply has no `result`, as in packaged run K5).
49. Remove the D6 step 8 check (the T096 `MM` and `M.` refusal cases and the fresh review of the T096 run-time case turn red). The run of that case stays `STALE_REVIEW`, because the step 7 digest also changes.
50. Render the confirm-popover Cancel as a plain button again, with no `Popover.Close` part (the T097 focus-trap case turns red).
51. Give `STALE_REVIEW` with no `result` again for a HEAD change of a stash action in `staleOf` (the T098 Drop and Apply cases turn red).
52. Make the focus target of the Stashes list editable (T062; packaged K8 turns red).
53. Remove the `isComposing` guard in `scopedAction` (T063-a, `shortcuts.ts`; packaged K9a turns red).
54. Remove `|| event.nativeEvent.isComposing` from `ctrlEnter` (T063-b, `StashActions.tsx`; packaged K9b turns red).
55. Stop the focused-window poll (T067; packaged K15 turns red).
56. Parse the log output when step 1 of D3 gives an absent `refs/stash` (T099; the show-ref exit 2 case turns red).
57. Drop the tuple compare `slot.tuple !== tuple` from `reuse` in `trust.ts` (T100; the configuration-edit case turns red).
58. Move the `reads` gate of `readStashes` after `stashList` (T100 review; the revoked-trust case turns red).
59. Check the D4 step 7 result before step 3 (T102; the `CONFLICTED` case turns red).
60. Check the D6 step 4 result before the step 3 object reads (T103; the `missing-object` case turns red).
61. Run the D6 listings with unmerged entries and parse L2 before step 4 (T103; the T041 unmerged case turns red with `MALFORMED_GIT_OUTPUT`).
62. Remove `observeBefore: false` from `stash-push` (T104; the push case turns red).
63. Check the reflog before "value equals P" in `stashOf` (T105; the no-ref case turns red).
64. Send the early `readStashes` while a workspace read is pending (T106; the pending case turns red). Retired in 0.1.8: the push result holds the selector, and the early read is removed.
65. Read the trust listing a second time in one stash observation (T107; the one-listing case turns red). It runs only when T107 changes code.
66. Drop the active index from the Stashes group `rangeExtractor` (T108; the End case turns red, because `aria-activedescendant` names no mounted option).

0.1.8 run input (T115 to T118, contract Δ3 "Run input"). Each control turns its named case red:

67. Drop the action check of the carried field in `run()` (T115; the switch case with a carried field turns red).
68. Give `observeAll` the reviewed payload in place of the run payload (T116; the `name-exists` case of a carried name turns red).
69. Store the run payload in the token payload (T115; the one-token case turns red: after a `LOCKED` run with a carried message, a run without a field stores the carried message).
70. Pass every `WORKBENCH_UNAVAILABLE` through in `staleOf` (T115 `nothing-to-stash` case and T116 tracked-edit case turn red).
71. Pass the input reasons through without a carried field (T116; the reviewed-name `name-exists` case turns red).
72. Skip the run precheck of a carried name (T116; the `@` case turns red).
73. Keep `name` in the Create branch bound (T116; the nameless review with a carried name turns red).
74. Accept a `stash-branch` run without a name (T116; the `INVALID_REQUEST` case turns red).
75. Renderer: close the panel at the press (T117; the refused-run case turns red).
76. Renderer: skip `samePlan` in the fallback (T117; the changed `ignoredReplaced` case turns red).
77. Renderer: send a review on a name edit (T118; the typing case turns red).
78. Renderer: start the fallback after Close (T117; the Close case turns red).
79. Consume the token after `handler.run` (T115). The case holds the push step and sends an F5 `readWorkspace` with `refresh: true` while it waits. A repeat run after the run end must get the repeat answer; under the mutation it gets `UNKNOWN_TARGET`. A second run at the held step alone stays green under the mutation, because `running` holds the token.
80. Drop the trust fingerprint compare from `staleOf` (T115; the trust row of the run fact case turns red).
81. Return null from `staleOf` for `OPERATION_IN_PROGRESS` (T115; the operation-state row turns red).
82. Drop `LOCKED` from the pass line of `staleOf` (T115; the `refs/stash.lock` row and the one-token case turn red).
83. Drop `CONFLICTED` from the pass line of `staleOf` (T115; the unmerged row turns red).
84. Leave `digest` out of the push bound (T115; the status-digest row turns red).
85. Leave `ignoredReplaced` out of the push bound (T115; the ignored-file row turns red).
86. Leave `stash` out of the push bound (T115; the `refs/stash` row turns red).
87. Leave `digest` out of the Create branch bound (T116). The `applyRun` digest check still gives `STALE_REVIEW` with the mutation, so the case also proves that the token stays unused: after the untracked file goes, the same token runs. Under the mutation, that run gets the repeat answer. The HEAD row reuses control 51.
88. Start the status read of Pop and Apply beside the index read (T122; the Pop and Apply rows of the staged-file case turn red).
89. Read the refs, HEAD, and index of all three actions beside the status read (T122; every row of the staged-file case turns red).
90. Give the result `{action}` for a stop of the status read before the first step (T122; the Cancel and deadline cases turn red).
91. Drop the rule for a push that stores nothing (T124; the clean, untracked, and gitlink rows of the linked-worktree case turn red).
92. Count each tracked record as a stored record (T124; the gitlink rows of the linked-worktree case turn red).
93. Skip the parent 1 check of `stashOf` (T124; the other-parent case turns red).
94. Take an empty `for-each-ref` output as no stash (T124; the broken-ref case turns red).
95. Read the value with `cat-file --batch-command` (T124; the exact-name cases turn red).
96. End `stashOf` at a failed `for-each-ref` read (T124; the missing-object case turns red).
97. End `stashOf` at the output limit of the `for-each-ref` read (T124; the large-commit case turns red).
98. Skip the two-parent check of Stash and switch and Discard (T124; the three-parent case turns red).

The service controls 67 to 74 and 79 to 87 run from one script in local scratch (`f6/controls.ts`): backup, one exact replacement, the named cases, restore, and a byte compare per control.

Frontend DOM tests (`tests/contracts/stash-*.test.tsx`): group keys and roving focus, menu reasons, panel check-box rules, the default check box of the popover, alert dialog focus. Packaged (`tests/windows/stash-packaged.test.ts`): the same through CDP and UIA on the app copy, plus a contrast theme, both densities, and 150% and 225% text (SC-008). The editable-target IME evidence (task T063) is the packaged CDP record plus one control mutation that turns it red. Each control runs on its own mutated app copy with its own SHA-256 (main-session decision 2026-12-08). Perf (`tests/windows/stash-perf.test.ts`): B1 to B8. WSL (`tests/wsl/stash-wsl.test.ts`): the Git oracles of US1 to US5 in `Ubuntu-26.04`, and Cancel leaves no process (SC-010). The T091 cases cancel the last-entry drop while a `reference-transaction` hook sleeps. In `preparing`, the item is `ref-kept`. In `prepared`, the result also names the ref locks, and the next Stash review refuses `LOCKED`. The T092 case uses a hook that rejects the last-entry drop in `prepared`. The item is `ref-kept` with no command.

### D16 Texts (FR-034)

- Every visible text comes from plan.md. The user approved the mockup texts on 2026-12-04 (local scratch `stash-mockup`). T006 records them in "Texts" below (group, rows, tooltips, menu items and reasons, panel, popovers, dialog, outcomes, remedies, notes). `stash/texts.ts` copies plan.md word for word. The trust dialog sentence of D13 is one of these texts. The user approved its wording, the two other gap texts, the texts for the states that no board shows, and the 5 close prompt names on 2026-12-05 ("Texts", last subsection).
- Refusal texts reuse the existing app texts where the reason is the same (`name-exists`, `invalid-name`, `reserved-name`, `unborn`, `message-size`, `CONFLICTED`, `OPERATION_IN_PROGRESS`). `UNTRACKED_IN_WAY` uses the new approved texts.

### Invariants

- Stash shape: parent 1 is HEAD; parent 2 is the index commit, whose only parent is parent 1; parent 3 is an optional root commit with the untracked files (git-stash(1) DISCUSSION; `builtin/stash.c:204-211`, `:216-222`, `:283`).
- The `%gD` numbering equals the numbering of `stash drop refs/stash@{n}`: both count every reflog record (`reflog_delete`, `builtin/stash.c:765`). R2 verified it on Windows and WSL.
- Push without a pathspec runs `reset --hard -q --no-recurse-submodules` (`builtin/stash.c:1748-1749`); `--staged` runs `apply -R` and `reset -q --refresh` (`:1797`, `:1811`); `-u` runs `clean --force --quiet -d :/` (`:1697`). R4b: `-u` deleted an untracked nested repository in place of a tracked file and stored none of it.
- Apply merges first and restores untracked files after, also after a conflict (`builtin/stash.c:679-696`).
- Git reads an all-digit argument as a position (`builtin/stash.c:236-237`). A full object ID is all digits with a chance of about 7e-9. Git then refuses and changes nothing, and the fresh reads report it.
- The workbench run re-observes all bound facts (`workbench-review.ts:368-380`).
- `readSubmoduleChange` with a commit source needs only the retained listing (`session.ts:1029`).
- Upstream `builtin/stash.c` line numbers come from a source read of tag v2.52.0. Nothing ran them. The probes of 2026-12-04 confirmed the effects on Git 2.56.0.windows.2 and 2.55.0 (R13); only the `error:` exit codes differ.

## Budgets

Fixed values. The user accepted the proposed table on 2026-12-04 ("do recommendations", U-6), before any measurement (constitution VII). 012 did the same before its first measurement (012 plan.md "Budgets", decision of 2026-11-26).

Packaged Windows build, warm, agreed hardware. The warm-up run counts for the every-run bound, not for the median. Each B also has one cold run after a new app start, with 2 times the warm budget. Each run also records input latency, UI stalls (renderer long tasks), CPU seconds, and process-tree private bytes (constitution VII); these have no budget. The WSL times of B3 and B4 are recorded with no budget: 1 warm-up and 3 runs each.

| ID | Measure | Fixture and samples | Budget |
|---|---|---|---|
| B1 | Input to busy state after a menu item, Del, or the Stash button | M, 10 + 1; the median of the 10 warm runs decides (012 rule) | within 100 ms (012 B1) |
| B2 | Input to menu paint on a stash row (right-click and Shift+F10) | 200 entries, 40 opens on distinct rows | p95 at most 100 ms, every open at most 500 ms (SC-009a) |
| B3 | Menu item or Stash button to panel, popover, or dialog with its review or refusal | M (5,000 commits, 10,000 files) + 100 changed files, 10 + 1 per action | median at most 300 ms, every run at most 500 ms (SC-009b) |
| B4 | Action button to outcome text: Stash, Apply, Pop, Drop, Create branch | M + 100 changed files, 10 + 1 per action | median at most 1.5 s, every run at most 3 s (SC-009c; Create branch added) |
| B5 | Row selection to the first change list; the first diff | entry with 1,000 changed files, 10 + 1 | list within 300 ms; first diff within 150 ms more (SC-009d) |
| B6 | Cancel during each action | M, 10 + 1 | "Checking the result…" within 1 s; outcome within 5 s (012 B6) |
| B7 | `readRefs` result to the updated Stashes group | 200 entries, 10 + 1 | median at most 150 ms, every run at most 300 ms; 10,000 entries recorded (R15) |
| B8 | Added History open time with a stash present (D9 reads) | M and H200K, 10 + 1, stash 1 day old | median at most +40 ms on M, every run at most +100 ms; H200K recorded |

B7 starts at the `readRefs` result before the send of the painted `readStashes`, from F5 or the focused-window poll.

B7 measurement rule (test design approved by the user on 2026-12-16): before each outside drop or store step, `stash-perf` waits until no focused-window poll chain is in flight (`pollQuiet`). `b7Start` counts only a `read_stashes` reply between the step mark (`since`) and the paint. B7 starts at the last `read_refs` reply before the send of that `read_stashes`. That `read_refs` can come from the poll chain and can be sent before the step mark (`tests/windows/stash-perf-start.ts`). The 0.1.8 release gate (freeze 6660f454, app copy 229d62ca) gave B7 median 141.3 ms and max 240.8 ms against 150 ms and 300 ms, and cold 153 ms against 300 ms. B7 passes.

B8 came from an estimate (two sequential Git spawns on Windows), not from a measurement. The user fixed it before T066 measures it on the packaged app. R8 timed Git from Git Bash only (research R8); those numbers did not set B8. A B8 miss goes to the user as a product trade-off. B8 measures each sample as a pair of runs (main-session decision 2026-12-08). Run A comes after an outside drop. Run B comes after an outside store. The added time is B minus A. The every-run bound applies to the largest pair. The cold run is one A session and one B session. The other values copy SC-009a to SC-009d, 012 B1, and 012 B6. B4 adds Create branch to SC-009c; the user accepted that too.

SC-009e stays as stated: typing in the history filter during each B4 run keeps the 001 SC-005 targets, with at least 20 inputs per run.

Release 0.1.6 (user decision of 2026-12-10): 0.1.6 ships with the four failing P4 cases of T066 on fixture M. They miss B3 for Stash, Apply, and Pop, and B4 for Stash and Create branch. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged. The misses stay failures, and T066 stays open. The fixes move to 0.1.7. README "Known issues" names the misses.

Release 0.1.7 (user decision of 2026-12-11): the B4 miss on packaged app copy c2 is waived for 0.1.7. B4 Stash median 2283 ms and B4 Create branch median 1944 ms miss the 1500 ms median. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and T066 stays open. Both speed-ups move to 0.1.8: F6 (drop the review at press and at confirm) and the selector source from the push result (`%gD`).

Release 0.1.7 (user decision of 2026-12-13): the B3 miss of P4 Apply and P4 Pop on packaged app copy c4 is waived for 0.1.7. The full file run gave Apply median 318.2 ms and Pop median 318.3 ms. Two reruns of these cases gave 320.4 ms and 318.8 ms, then 315.3 ms and 316.5 ms. The B3 median is 300 ms. 0.1.6 had the same miss under its waiver. The P7 M B8 miss of the same full run is also waived (user decision of 2026-12-13, about 12:20): max 183.5 ms against 100 ms, with median 19.4 ms; two reruns passed with max 69.3 ms and 79.5 ms. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and T066 stays open. The fix moves to 0.1.8.

Release 0.1.8, F6 (user decision D-1 (a) of 2026-12-11): B3 of Create branch still ends at the popover with the focused name field. The nameless open review that the popover sends at open is not part of B3. B4 Stash and B4 Create branch start at the press and the confirm, as before; each now holds one `runWorkbench` and no `reviewWorkbench` (T119). The budgets above stay unchanged. The B4 effect is a projection until T066 measures a new app copy (local scratch `v018-f6-plan.md` section 7).

Release 0.1.8 (user decision of 2026-12-15): the 0.1.7 B3 waiver of P4 Apply and P4 Pop is closed. The packaged trunk build gives B3 Apply medians 286.9 ms and 290.8 ms, and B3 Pop medians 284.9 ms to 289.5 ms (commit 2c19caa9). Two misses on app copy trunk 164e4629 are waived to 0.1.9. B4 Pop gives medians 1517.1 ms to 1572.2 ms in 7 runs against 1500 ms; the 0.1.7 c4 build gives 1593.4 ms and 1611.5 ms on the same day (T122). P7 M B8 gives max 169.5 ms to 195.6 ms against 100 ms, and one median of 50.7 ms against 40 ms (T123). The freeze #3 gate G1 (freeze 6660f454, app copy 229d62ca) gave B4 Pop median 1533.9 ms (max 1638.6 ms) and P7 M B8 max 130.6 ms (median 31.3 ms), and B3 Apply and Pop medians 289.1 ms and 285.9 ms. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and T066 stays open.

Release 0.1.8 (user decision of 2026-12-16): the B4 miss of Stash and Create branch is waived to 0.1.9 (T124). Only the median misses; every run stays below 3 s. The freeze #3 gate G1 (freeze 6660f454, app copy 229d62ca) gave Stash median 1853 ms (max 2063 ms) and Create branch median 1690 ms (max 1779 ms) against 1500 ms. An earlier run on the same day gave medians 1783 ms and 1728 ms. The 0.1.7 c4 build gave Stash 2608 ms and Create branch 2112 ms on the same day, so 0.1.8 is faster. Cause: each run starts 45 to 73 Git processes in the service. The fix cuts the process count; it is large and moves to 0.1.9. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and T066 stays open.

Release 0.1.8 (user decision of 2026-12-16, late): the SC-009e cold miss of Create branch is waived to 0.1.9 (T125). The gate gave cold p95 104 ms against 100 ms and max 168 ms against 500 ms; warm p95 was 16 ms to 24 ms. The 0.1.7 build on the same PC gave cold p95 40 ms and max 104 ms. The cause is not proven. Since 6660f454, the harness waits two animation frames after it focuses Confirm, because a GPU frame stall after the focus change delayed the Enter. A code review suspects that this wait hides about 80 ms of a real cold Confirm-focus stall that no budget measures. This is a waiver for the release, not a changed target (constitution VII). The budgets above stay unchanged, and T066 stays open.

Release package gate (freeze #4 31bb570b, app copy e9c7500d, G1 2026-12-18; research.md R21): the gate lines above that cite 6660f454 are the freeze #3 gate. On the release package, only waived measures miss: B4 Stash median 1822.7 ms, B4 Create branch median 1759.8 ms, B4 Pop median 1532.6 ms, P7 M B8 median 40.9 ms (max 65.8 ms passes), and SC-009e Create branch cold p95 104 ms. B3 Apply median 290.8 ms and B3 Pop median 290.5 ms pass. T066 stays open.

## User decisions (decided 2026-12-04)

The user reviewed the T004 mockup (local scratch `stash-mockup`, `review.html` version 3) and replied "do recommendations" on 2026-12-04. So each recommended answer below is the decision. spec.md Clarifications "Session 2026-12-04 (review)" records the same answers.

- U-1 FR-036. Decided: yes (option A). Apply and Pop run on a tree with local changes, and Git's overwrite check decides (D6 step 6). FR-036 stands.
- U-2 FR-009. Decided: yes. A selected stash entry shows in the History details dock (D5). FR-009 stands.
- U-3 Mockup M1. Decided: option A. Three stacked lists with one shared diff and the `CommitChanges` split of D5. No FR-009 or US2.3 amendment. Rejected: the "Show" radio group.
- U-4 Include untracked files with an untracked path in the way. Decided: option A, refuse with `UNTRACKED_IN_WAY` (D4 step 6). `inTheWayCheck` gets no new mode. R4b: the refusal of an untracked nested repository in place of a tracked file holds for every option.
- U-5 FR-025 reading. Decided: yes. Create branch from stash needs a tree without tracked changes (`local-changes`), plus the 004 in-the-way check (D7).
- U-6 Budgets B1 to B8. Decided: accept the table as proposed. "Budgets" holds the fixed values.
- U-7 Non-stash-like entries (fewer than 2 parents). Decided: option (a). There is no Drop for such an entry. The row shows. Apply, Pop, Create branch from stash…, and Drop stash… stay focusable and state the reason `not-stash-like` (FR-006). Copy commit ID works. R7 (verified Windows and WSL): Git refuses `stash drop refs/stash@{n}` for such an entry and changes nothing. Cost: the app cannot remove such an entry; the user runs `git reflog delete` outside the app. Rejected: option (b), `git reflog delete --updateref --rewrite refs/stash@{n}` (R7b).
- O-10 Missing object. Decided: option A. `UNKNOWN_TARGET` gains the reason `missing-object` with its own text (D1, D6 step 3). Task T022 adds it to the contract tests.
- D13 trust sentence. Decided: option A, a new trust action `stash` with its own sentence (Texts, trust dialog).
- Texts of T006. Decided on 2026-12-05: the user replied "stash texts OK". This approves every text in "Texts that no board shows", N10, N11, the gap texts, the 5 close prompt names, items 19 to 22, and the FR-040 list limit (`STASH_LISTING_BYTES`, 8 MiB).

Mockup questions, all decided on 2026-12-04 as drawn:

- M1 = U-3, option A.
- M2 The Stash button sits between Refresh and Commit.
- M3 The History stash actions are a group in the row menu. The label chip gets no own focus stop.
- M4 The stash panel takes the dock below the history list.
- M5 Enter on a stash row does nothing; the menu holds the actions.
- M6 Outcomes show in the status bar, with the drop remedy text.
- M7 The rows reuse the 005 relative date form word for word (`blame-time.ts`).
- M8 Apply and Pop open a popover (option A).
- M9 The empty and limit texts as drawn.
- M10 The FR-019 remedy "Apply again without the staged state" is a button in the outcome.

Text gaps. The main session decided them under the same reply (tasks.md T005 note). The user approved their wording on 2026-12-05 ("Texts", last subsection):

1. Board 13 had no outcome for a push that stored an entry, failed, and changed working files (D4 failed-with-effects, `workingUnchanged` false). "Texts" adds one.
2. The board 20 sentence named only stash and apply. The trust action `stash` covers all five actions (D10, D13), so the sentence names all five.
3. Board 11 had a separate text for "only untracked files changed". The contract has only `nothing-to-stash` for that case. That reason keeps one text that covers both cases. No contract change.

## Texts

Approved on 2026-12-04 (U-1 to U-7, M1 to M10, D13, O-10). The main session wrote the wording of the three text gaps; the user approved it on 2026-12-05 (last subsection). `stash/texts.ts` copies each text word for word. Braces stand for values: `{selector}` is the `%gd` text, `{short ID}` the 12-character commit ID, `{commit ID}` the full ID, `{n}` a count, `{paths}` the first 100 paths, one per line. "Existing" marks an app text that 015 reuses unchanged; the file is named.

Count rule (main-session decision, 2026-12-06): a text with only a plural count form takes the singular noun for a count of 1. Examples: "1 file changed", "1 conflicted file".

Not listed: window chrome (Cancel, Close, Fetch, and the group names of other features), the 005 details label ID, and the 010 History row items. They stay as they are.

### Stashes group (References sidebar)

| Place | Text | Source |
|---|---|---|
| Group heading, with the entry count | `Stashes` | spec FR-001 |
| Row | `{selector}`, `{message}`, and the relative date | spec FR-002 |
| Row relative date | the 005 relative date form, word for word | existing, `blame-time.ts` (M7) |
| Row tooltip, three lines | `{message}`, `{commit ID}`, and the absolute date in the 001 form | board 12 |
| Row accessible name | `{selector}, {message}, commit {commit ID}, {absolute date}` | boards 02, 12, 14 |
| Empty text | `No stash entries` | board 17 |
| Limit text, after the last row | `The stash list has more than 10,000 entries. Arbareto shows the newest 10,000.` | board 17 |

### Row menu (Stashes group and History `stash` row)

| Place | Text | Source |
|---|---|---|
| Menu accessible name; History group heading | `{selector}` | boards 09, 12 |
| Item | `Apply` | spec FR-004 |
| Item | `Pop` | spec FR-004 |
| Item | `Create branch from stash…` | spec FR-004 |
| Item | `Copy commit ID` | existing, `history/commit-texts.ts:18` |
| Item, danger group | `Drop stash…` | spec FR-004 |
| Key text of Drop stash… | `Del` | spec FR-004 |
| Reason `not-stash-like` (Apply, Pop, Create branch, Drop) | `This entry is not a stash commit. It has no index commit.` | board 07 |
| Reason `OPERATION_IN_PROGRESS` | `A Git operation is in progress. Finish it first.` | existing, `integrate/texts.ts:69` |

### Toolbar

| Place | Text | Source |
|---|---|---|
| Stash button tooltip and accessible name | `Stash changes` | board 08 |

### Stash panel

| Place | Text | Source |
|---|---|---|
| Panel heading and accessible name | `Stash changes` | board 10 |
| Close button accessible name | `Close stash panel` | board 10 |
| Close button tooltip | `Close stash panel (Esc)` | board 10 |
| Field label | `Message` | spec FR-011 |
| Field hint | `Optional. Git adds the branch name before the message.` | board 10 |
| Check box group accessible name | `Options` | board 10 |
| Check box | `Include untracked files` | spec FR-011 |
| Check box | `Keep staged changes` | spec FR-011 |
| Check box | `Stash staged changes only` | spec FR-011 |
| Note under a disabled check box | `Not available with "Stash staged changes only".` | board 10 |
| Note under "Stash staged changes only" when checked | `The unstaged changes stay in the working files.` | board 10 |
| Submodule note (FR-037) | `Submodule changes stay in place.` | board 10 |
| Button, with the key text `Ctrl+Enter` | `Stash` | spec US1; key text existing, `keyboard/shortcuts.ts:193` |
| Reason `nothing-to-stash` | `Nothing to stash. Untracked files go into a stash only with "Include untracked files".` | text gap 3 (replaces the two board 11 drafts); wording approved by the user (2026-12-05) |
| Reason `nothing-staged` | `No staged change to stash.` | board 11 |
| Reason `index-flag` (1 file; more files) | `The stash would not keep your changes in <path>, because Git marks this file assume-unchanged. Clear that mark first.`; `The stash would not keep your changes in <path> and <n> more files, because Git marks these files assume-unchanged. Clear that mark first.` | proposal for the user, 0.1.9 |
| Reason `unborn` | `The current branch has no commit yet. Git can stash only after the first commit.` | existing, `branches/texts.ts:72` |
| Reason `CONFLICTED` | `Resolve the {n} conflicted files first.` | existing, `integrate/texts.ts:68` |
| Reason `message-size` | `The message is too long. Use at most 8 KiB.` | existing, `history/commit-texts.ts:44` |
| `UNTRACKED_IN_WAY` summary | `Untracked files are in the way.` | board 04 |
| `UNTRACKED_IN_WAY` body, then `{paths}` | `These untracked files are in the place of tracked files:` | board 04 |
| `UNTRACKED_IN_WAY` remedy | `Move these files first.` | board 04 |

### Apply and Pop popover

| Place | Text | Source |
|---|---|---|
| Apply title | `Apply {selector}` | board 15 |
| Pop title | `Pop {selector}` | board 15 |
| Entry line | `Entry: {selector} · {short ID} · {message}` | board 15 |
| Check box, checked on each open | `Restore staged changes` | spec FR-015 |
| Check box hint | `Git also restores the staged state of the entry.` | board 15 |
| Pop note | `Pop drops the entry only after an apply without conflicts.` | board 15 |
| Information line when the tree has local changes (U-1) | `The working tree has local changes. Git stops and changes nothing when the entry touches a changed file.` | board 01 |
| Buttons, with the key text `Ctrl+Enter` | `Apply`, `Pop` | spec FR-004 |
| `UNTRACKED_IN_WAY` summary | `Untracked files are in the way.` | board 16 |
| `UNTRACKED_IN_WAY` body, then `{paths}` | `The entry writes files at or above these paths, and other files exist there:` | draft of 2026-12-22; board 16 had `The entry holds untracked files with these names, and these files exist:` |
| `UNTRACKED_IN_WAY` remedy | `Move or delete these files, then try again.` | board 16 |
| Information line when the plan has `ignoredReplaced`, also in the Create branch popover | `Git replaces 1 ignored file with the file of the entry.` or `Git replaces {n} ignored files with the files of the entry.` | draft of 2026-12-22 |
| Reason `CONFLICTED` | `Resolve the {n} conflicted files first.` | existing, `integrate/texts.ts:68` |
| `UNKNOWN_TARGET` `absent` | `This entry is no longer in the stash list. Nothing changed.` | board 16 |
| `UNKNOWN_TARGET` `missing-object` | `An object of this entry is missing. Arbareto downloads nothing. Nothing changed.` | board 16 (O-10 option A) |
| Reason `not-stash-like` | `This entry is not a stash commit. It has no index commit.` | board 07 |
| Reason `staged-changes` (D6 step 8), in the alert | `Git cannot restore the staged state of {selector} while other changes are staged. Nothing changed.` | user decision 2026-12-08 |
| Reason `dirty-tree` (D6 step 9), in the alert | `A folder has a new name, and you have staged changes. So Arbareto cannot check which files Git replaces. Commit or unstage your staged changes first. Nothing changed.` | waits for the approval of the user, 2026-12-22 |
| `staged-changes` remedy, after the alert | `Commit or unstage your staged changes first. Or clear "Restore staged changes".` | user decision 2026-12-08 |

### Create branch from stash popover

| Place | Text | Source |
|---|---|---|
| Title | `Create branch from {selector}` | board 05 |
| Entry line | `Entry: {selector} · {short ID} · {message}` | board 05 |
| Field label | `Branch name` | existing, `branches/texts.ts:47` |
| Information line (`{short ID}` of parent 1) | `The branch starts at {short ID}, the commit where the entry was made. Arbareto switches to it and applies the entry. The entry leaves the list after an apply without conflicts.` | board 05 |
| Button, with the key text `Ctrl+Enter` | `Create branch` | existing, `branches/BranchActions.tsx:95` |
| Reason `name-exists` | `The branch {name} exists. Use another name.` | existing, `branches/texts.ts:140` |
| Field remedy line for `name-exists` | `Use another name.` | board 05 |
| Reason `invalid-name` | `Git does not accept this branch name.` | existing, `branches/texts.ts:139` (D16 reuse; no board) |
| Reason `reserved-name` | `Git reads @ as HEAD. Use another branch name.` | existing, `branches/texts.ts:138` (D16 reuse; no board) |
| Reason `local-changes` (U-5) | `Create branch from stash needs a working tree without local changes. Commit or stash them first.` | board 05 |
| `local-changes` detail line | `The working tree has local changes.` | board 05 |
| Create branch button unavailable while the open review runs (0.1.8, T118) | `Arbareto reads the Git facts.` | existing, `integrate/texts.ts:17`; new place approved by the user 2026-12-11 |

### Details dock (selected entry)

| Place | Text | Source |
|---|---|---|
| Title | `{message}` | board 02 |
| Fact label, value `{selector}` | `Entry` | board 02 |
| Fact label, value `{name} <{email}>` | `Author` | user 2026-12-06; label as the 005 History details |
| Fact label, value the date value below | `Date` | user 2026-12-06 |
| Fact label, value parent 1 as a commit link, then the parent captions | `Parents` | user 2026-12-06; label as the 005 History details |
| Date value | `{absolute date} ({relative date})` | board 02 |
| Caption of parent 1 | `HEAD at stash time` | board 02 |
| Caption of parent 2 | `index commit` | board 02 |
| Caption of parent 3 | `untracked files` | board 02 |
| List heading, with its count | `Staged changes` | spec FR-009; count form of board 03 |
| List heading, with its count | `Working-file changes` | spec FR-009; count form of board 03 |
| List heading, with its count | `Untracked files` | spec FR-009; count form of board 03 |
| Empty text, no staged part | `This entry holds no staged changes.` | board 03 |
| Empty text, no parent 3 | `This entry holds no untracked files.` | board 03 |
| Diff header | `{path}` and `{list heading} · +{added} −{deleted}` | board 02. The second line is replaced by user decision (2026-12-06): match Git Extensions, no line counts. The shared `ChangesDiff` header shows `{path}` (`history/CommitChanges.tsx:955-958`). |

### Drop dialog

| Place | Text | Source |
|---|---|---|
| Title | `Drop {selector}?` | board 19 |
| Lead | `Arbareto drops this stash entry:` | board 19 |
| Fact labels | `Entry`, `Message`, `ID` | board 19 |
| Warning | `Arbareto cannot restore a dropped entry. Git can store it again by its commit ID, until Git removes unreachable objects.` | board 19 |
| Buttons; Cancel has the first focus | `Cancel`, `Drop stash` | spec FR-021 |
| Status bar notice from Del or the menu item until the review returns (B1, task T093) | `Arbareto reads the Git facts.` | existing, `integrate/texts.ts:17` |

### Outcomes (status bar)

| Outcome | Text | Source |
|---|---|---|
| Stash, intended | `Stashed as {selector} ({short ID}).` | board 13 |
| Stash, a submodule change remains (FR-037), appended | `Submodule changes stay in place.` | board 13 |
| Stash, no new entry | `Nothing to stash.` | board 13 |
| Stash, failed after it stored an entry, working files unchanged | `Git stopped after it stored {selector} ({short ID}). The working files did not change.` | board 13 |
| Stash, failed after it stored an entry, working files changed | `Git stopped after it stored {selector} ({short ID}). Some working files changed. The entry stays in the Stashes list. Check the changes in the Commit view.` | text gap 1; wording approved by the user (2026-12-05) |
| Apply, intended | `Applied {selector}: {n} files changed. The entry stays in the list.` | board 13 |
| Pop, intended | `Popped {selector}: {n} files changed. The entry left the list.` | board 13 |
| Apply or Pop with conflicts | `Applied {selector} with {n} conflicted files. The entry {short ID} stays in the list.` | board 13 |
| Button after a conflict outcome | `Show files` | board 13; approved, unused in this version (main-session decision U-8 option A, 2026-12-06): "Show details" opens the same list |
| Heading of the conflicted path list (first 100 paths) | `Conflicted files` | board 13 |
| Pop, the list changed before the drop | `Applied {selector}: {n} files changed. The stash list changed before the drop, so the entry {short ID} stays in the list.` | board 13 |
| Apply or Pop, Git refused, nothing changed | `Git stopped. Nothing changed. The entry stays in the list.` | board 13 |
| Apply or Pop, staged state not restored (FR-019) | `Git could not restore the staged state of {selector}. Nothing changed. The entry stays in the list.` | board 18 |
| FR-019 remedy button | `Apply again without the staged state` | board 18 |
| Create branch, intended | `Created {branch} at {short ID} and applied {selector}. The entry left the list.` | board 13 |
| Drop, intended | `Dropped {selector} ({short ID}).` | board 13 |
| Drop remedy lead, then the command | `To store it again, run` | board 13 |
| Drop remedy command | `git stash store {commit ID}` | spec FR-022 |
| Drop remedy limit | `This works only until Git removes unreachable objects.` | board 13 |
| Drop, Git removed another entry too, then the command | `Git removed another entry too: {short ID}. To store it again, run` | board 13 |
| Copy button of a remedy command, accessible name | `Copy command` | board 13 |
| Stale review (`STALE_REVIEW` `stash-changed`) | `The repository or the stash list changed after the review. Nothing changed.` | board 13 |
| Cancel, while the fresh reads run | `Checking the result…` | existing, `changes/revert-text.ts:26` |

### Trust dialog (native task dialog)

| Place | Text | Source |
|---|---|---|
| Instruction | `Do you trust this repository?` | existing, `dialogs.rs` `TRUST_INSTRUCTION` |
| Body, first sentence | `This repository has its own programs.` | existing, `dialogs.rs` `trust_confirmation` |
| Body, `stash` sentence | `Git runs them when you stash changes, apply, pop, or drop a stash, or create a branch from a stash.` | text gap 2 (D13 option A); wording approved by the user (2026-12-05) |
| Advice | `Trust it if you or your team set it up. Do not trust a folder from an unknown source, such as a downloaded archive.` | existing, `dialogs.rs` `TRUST_ADVICE` |

### Rejected board texts (not used)

- U-1 option B: `Apply needs a working tree without local changes. Commit or stash them first.`
- Board 11: `No change to stash. The working tree and the index are clean.` and `Only untracked files changed. Check "Include untracked files" to stash them.` Text gap 3 replaces both with one `nothing-to-stash` text.
- U-3 option B: the radio group label `Show`.
- O-10 option B: `This entry is no longer in the stash list, or an object of it is missing. Nothing changed.`
- D13 option B: `Git runs them for the actions that need them.`
- The board 20 option A draft `Git runs them when you stash changes or apply a stash.` Text gap 2 replaces it.

### Texts that no board shows (approved 2026-12-05)

The boards draw no text for these visible states. Each text below is "Approved by the user (2026-12-05)". T006 is done. Placeholders follow the legend of "Texts"; `{branch}` is the new branch name.

| State | Draft text | Reuse source | Status |
|---|---|---|---|
| N1. `stash-duplicate` (D6 step 1) | `The stash list holds this entry more than once. Arbareto cannot pick one. Nothing changed.` | "Nothing changed." as in the approved `absent` text | Approved by the user (2026-12-05) |
| N2. `limit` for an action (D6): the OID is absent from an incomplete list, or a parent-3 or object read is over its bound | `This entry is too large to check, or it is not among the newest 10,000 entries. Nothing changed.` | "10,000 entries" as in the approved limit text | Approved by the user (2026-12-05) |
| N3. `path`: a parent-3 path that the channel cannot carry (D6 step 5) | `This path name is not supported.` then `Nothing changed.` | existing, word for word, `resolve/texts.ts:47` and `history/CommitChanges.tsx:54` | Approved by the user (2026-12-05) |
| N4. More than 100 paths in an `UNTRACKED_IN_WAY` list or a result path list (FR-018), after the list | `1 more path does not show.` or `{n} more paths do not show.` | existing, word for word, first sentence of `inTheWayTail`, `history/commit-texts.ts:66`. Its second sentence "Move or delete them first." fits in-the-way lists only, so 015 leaves it out. | Approved by the user (2026-12-05) |
| N5. Create branch, `UNTRACKED_IN_WAY` of the checkout check (D7): summary, body then `{paths}`, remedy | `Untracked files are in the way.` / `These untracked paths are in the way of the switch to {short ID}:` / `Move or delete these files, then try again.` | summary and remedy approved (boards 04, 16); body after the 010 lead `inTheWayLead`, `history/commit-texts.ts:65` | Approved by the user (2026-12-05). The body line is unused in this version (main-session decision U-9 option A, 2026-12-06). |
| N6'. Stash, differing effects: another writer changed `refs/stash` (D4, data-model §9). Replaces N6. | `The stash list changed during the stash, so Arbareto cannot tell which entry Git stored, if any. Check the Stashes list.` | form of the 004 text `branches/texts.ts:181` ("The stash list changed during the switch, …") | Approved by the user (2026-12-06); source user 2026-12-06 |
| N7. Apply or Pop, failed with effects (`kept-failed-apply`, D6) | `Git stopped after it changed {n} files. The entry {short ID} stays in the list. Check the changes in the Commit view.` | "Git stopped after it …" and "Check the changes in the Commit view." as in the text gap 1 outcome | Approved by the user (2026-12-05) |
| N8a. Create branch, the switch failed (`kept-failed-checkout`, data-model §9) | `Git did not switch. The entry {short ID} stays in the list.` | first sentence word for word, 004 `branches/texts.ts:179` | Approved by the user (2026-12-05) |
| N8b'. Create branch, the apply failed after the switch (`kept-failed-apply`, data-model §9; needs the `head` proof). Replaces N8b. | `Created {branch} and switched to it. The apply did not complete. The entry {short ID} stays in the list. Check the changes in the Commit view.` | form of the approved Create branch outcome; last sentence as D7 | Approved by the user (2026-12-06); source user 2026-12-06 |
| N9. Pop or Create branch, Cancel between the apply and the drop (D12) | Pop: `Applied {selector}: {n} files changed. You cancelled before the drop, so the entry {short ID} stays in the list.` Create branch: `Created {branch} and applied {selector}. You cancelled before the drop, so the entry {short ID} stays in the list.` | form of the approved "Pop, the list changed before the drop" outcome | Approved by the user (2026-12-05). Unused in this version (main-session decision U-12 option A, 2026-12-06): the result carries no Cancel fact, so R-P or R-B shows. |
| N10. Stashes group, `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES` | `The stash list is larger than this version can show.` | form of `REF_LISTING_BYTES` (`refs/ReferencesSidebar.tsx:42`) and `WORKTREE_LISTING_BYTES` (`worktrees/texts.ts:25`) | Approved by the user (2026-12-05) |
| N11. Details dock of an entry with fewer than 2 parents, in place of the three lists | `This entry is not a stash commit. It has no index commit.` | the approved `not-stash-like` text, word for word (board 07) | Approved by the user (2026-12-05) |

Close prompt names (shell, `close.rs` `name`, D13). The prompt reads "{name} is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change." (existing; test at `close.rs:636`). Each name is "Approved by the user (2026-12-05)".

| Action | Draft name | Reuse source | Status |
|---|---|---|---|
| `stash-push` | `Stash changes` | approved toolbar text (board 08) | Approved by the user (2026-12-05) |
| `stash-apply` | `Apply stash` | none; form of the 010 name `Revert commit` (`close.rs:285`) | Approved by the user (2026-12-05) |
| `stash-pop` | `Pop stash` | none; same form | Approved by the user (2026-12-05) |
| `stash-drop` | `Drop stash` | approved Drop dialog button (spec FR-021) | Approved by the user (2026-12-05) |
| `stash-branch` | `Create branch from stash` | approved menu item without the ellipsis (spec FR-004) | Approved by the user (2026-12-05) |

Gap texts. The main session decided these three gaps; the user approved the wording on 2026-12-05. Each is "Approved by the user (2026-12-05)":

- Text gap 1, Stash failed after it stored an entry, working files changed: `Git stopped after it stored {selector} ({short ID}). Some working files changed. The entry stays in the Stashes list. Check the changes in the Commit view.`
- Text gap 2, trust dialog `stash` sentence: `Git runs them when you stash changes, apply, pop, or drop a stash, or create a branch from a stash.` The decision (a new `stash` sentence, D13 option A) and the wording are approved. T025 pins it in a `dialogs.rs` test, so a wording change reopens T025 and T026.
- Text gap 3, reason `nothing-to-stash`: `Nothing to stash. Untracked files go into a stash only with "Include untracked files".`

Texts 19 to 22 come from the main-session decisions O-16, O-17, and O-18. Each is "Approved by the user (2026-12-05)":

- Item 19, Stash panel note when the plan `ignoredReplaced` is above 0 (O-16): `Git replaces 1 ignored file with the file of the current commit.` or `Git replaces {n} ignored files with the files of the current commit.` Form of the 010 text `RESET.hardIgnored` (`history/commit-texts.ts:70`). The push plan holds no commit ID, so "the current commit" replaces `{short ID}`. Approved by the user (2026-12-05).
- Item 20, Pop or Create branch outcome when another entry left the list and the reviewed entry stays (state `kept-stash-changed`, `removed` not empty; O-18), then the command: `Git removed another entry: {short ID}. To store it again, run` One line per removed entry. Form of the approved Drop text "Git removed another entry too: {short ID}. To store it again, run" (Outcomes), without "too". Approved by the user (2026-12-05).
- Item 21, Create branch outcome, the list changed before the drop (`kept-stash-changed`): `Created {branch} and applied {selector}: {n} files changed. The stash list changed before the drop, so the entry {short ID} stays in the list.` Form of the approved Pop text "Pop, the list changed before the drop" (Outcomes), with the Create branch subject. Approved by the user (2026-12-05).
- Item 22, remedy line for a removed entry when `command` is null (a WSL Git, or the quoting refused a value; O-17): `To store it again, run git stash store {commit ID} in this repository.` It holds the approved text `git stash store {commit ID}` (Outcomes, "Drop remedy command") as plain text. It replaces the remedy lead and the command of the Drop outcome and of item 20. Only this null case shows the approved command text. A Windows Git shows the copyable 004 form of data-model §8, as `BranchActions.tsx:612-617` does. Approved by the user (2026-12-05).

### Texts approved 2026-12-06

The user approved these drafts word for word on 2026-12-06 (decisions gaps 1, 2, 5, 6; third review LOW-3). Each source is "user 2026-12-06". N6' and N8b' replace N6 and N8b in the table above. The count rule applies. A text that names `{branch}` needs the `head` proof of data-model §9; without it, the status bar keeps its coded line.

| ID | State | Text | Source |
|---|---|---|---|
| R-D | Drop, failed-with-effects, `removed` empty | `The entry {short ID} stays in the list. Check the Stashes list.` | user 2026-12-06 |
| D-1 | Drop, failed-with-effects, `reviewedRemoved` false, `removed` not empty; item 20 lines follow | `The stash list changed during the drop. The entry {short ID} stays in the list.` | user 2026-12-06 |
| R-P | Pop, failed-with-effects, `kept-stash-changed` or `kept-not-found` | `Applied {selector}: {n} files changed. The entry {short ID} stays in the list. Check the Stashes list.` | user 2026-12-06 |
| R-B | Create branch, same cells as R-P | `Created {branch} and applied {selector}: {n} files changed. The entry {short ID} stays in the list. Check the Stashes list.` | user 2026-12-06 |
| C-1 | Create branch, failed-with-effects, `kept-conflicts` | `Created {branch} and applied {selector} with {n} conflicted files. The entry {short ID} stays in the list.` | user 2026-12-06 |
| K-1 | Create branch, failed-with-effects, `kept-failed-checkout` | `The switch did not complete. The entry {short ID} stays in the list. Check the changes in the Commit view.` | user 2026-12-06 |
| G-1 | Stashes group, failed read, no list yet; `{code}` is the typed code, or the `OUTPUT_LIMIT` reason, never a state | `Arbareto cannot read the stash list: {code}.` | user 2026-12-06 |
| G-2 | Stashes group, `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT` | `A stash entry has more than 64 parents. Arbareto reads at most 64 parents of a commit.` | user 2026-12-06 |
| G-3 | Stashes group, succeeded read with an unknown form, or a response state without a code (contract §2 `code` is optional) | `The stash list did not load: the result has an unknown form.` | user 2026-12-06; form of `unknownReadText` (`app/RepositoryStates.tsx`) |
| T-1 | Stash panel status region: the final review found a changed plan or changed options, so Stash did not run. From 0.1.8 (T117): the fallback review found a changed plan, so the run did not start | `The check changed. Check the panel and press Stash again.` | user 2026-12-06; new condition approved by the user 2026-12-11 |

Running texts (status bar) and status area headings, in the order push, Apply, Pop, Drop, Create branch:

| Action | Running text | Heading | Source |
|---|---|---|---|
| `stash-push` | S-1 `Stashing changes` | H-1 `Stash changes details` | user 2026-12-06 |
| `stash-apply` | S-2 `Applying stash` | H-2 `Apply stash details` | user 2026-12-06 |
| `stash-pop` | S-3 `Popping stash` | H-3 `Pop stash details` | user 2026-12-06 |
| `stash-drop` | S-4 `Dropping stash` | H-4 `Drop stash details` | user 2026-12-06 |
| `stash-branch` | S-5 `Creating branch from stash` | H-5 `Create branch from stash details` | user 2026-12-06 |

### Texts approved 2026-12-06 (task T091)

A `ref-kept` item with a command shows the approved lead `To store it again, run`, the command, and the approved limit line. Its command is the data-model §8 two-step form. Each found lock shows its path line, then the 001 lock remedy (`LOCKED_REMEDY`). A `LOCKED` review shows the coded text, then the path and the remedy. A `LOCKED` run start keeps the coded line, and the status area shows the path and the remedy. These use no new text. The user approved D1 and D2 word for word on 2026-12-06. A `ref-kept` item with a null command shows D1 and the limit line. A `ref-kept-listed` item shows no line, because no command is safe; when that item is the reviewed entry, the status bar keeps its coded line. A result with `locks` shows D2 before the lock path lines. A `ref-kept` or `ref-kept-listed` item never shows the item 22 store text. Known limit: D1 names no `-m <subject>`, so the stored entry gets the default message of `git stash store`. Its subject then differs from the step-1 list. No data is lost.

| ID | State | Text | Source |
|---|---|---|---|
| D1 | Removed item `ref-kept` with a null command (a WSL Git, `invalidUtf8`, or a refused value) | `To store it again, run git update-ref -d refs/stash {commit ID} and then git stash store {commit ID} in this repository.` | user 2026-12-06 |
| D2 | Lead before the lock path list (`locks`, data-model §8) | `Git stopped and left a lock file:` | user 2026-12-06 |

## Open items and assumptions (unverified)

- O-1 Constitution: closed. b4a2aa2a holds constitution 4.1.0. The Constitution Check uses it. The VI rows split the non-editable focus and the editable targets. Resolved; no task needed.
- O-2 Closed (T034, code read): `readBlame` with a stash `changesId` needs only the retained listing (R14). The stash details keep Blame. Resolved by T034 (done 2026-12-05).
- O-3 Verified in part (R13, Windows and WSL): `stash apply --quiet <oid>` with success exits 0 with empty stdout and stderr. That `--quiet` changes nothing but the output is a source read (`builtin/stash.c:699`). Resolved: T020 ran the WSL output case (R13), and the upstream source read covers the rest. No task needed; the T041 oracle also passes `--quiet`, so it does not test this part.
- O-4 Code read: `refExists` runs `show-ref --exists` (`branch-ops.ts:40-41`), and the 004 switch already uses it in shipped builds. The spec admits Git 2.55 or later. R13 runs the absent and present cases on 2.55 and 2.56. R13 (verified Windows and WSL): exit 2 when absent and exit 0 when present. Resolved by T020 (research.md R13 and "Facts already recorded").
- O-5 Verified (T059, 2026-12-06): the History refresh after a workbench outcome (`state/workbench.ts:50`, dependency `refreshHistory`) reopens the view, so the "References changed" notice does not show after an in-app stash action. The O-5 case in `tests/contracts/stash-trigger.test.tsx` shows that History opens again with a changed `refsDigest` and no notice. Resolved by T059.
- O-6 Resolved (code read, 2026-12-11): `untrackedCheck` sends all parent-3 candidates through one `pathFacts` call (`stash.ts:493`, `switch-check.ts:35`). `requestFacts` splits them into chunks of `FILE_FACT_ENTRIES` (64) (`trust.ts:866`, `limits.ts:51`). No task needed.
- O-7 Reviewer default: a 012 History action with a stash `changesId` refuses with `UNKNOWN_TARGET` (D5). Task T030 tests it. Resolved by T030 (done 2026-12-05).
- O-8 Closed (decision 2026-12-05, review M1): the stash views, `readCommitFile`, and Blame of a stash listing read with `--no-replace-objects`. History listings keep replace refs. Task T029 tests it. Resolved by T029.
- O-9 Closed in part (code read, 2026-12-05): the steps add the global options `--no-replace-objects` and `-c submodule.recurse=false`. Service reads and steps already pass `-c` (`commands.ts:220`, `:314`, `:678`). `--no-replace-objects` is now in `stashListArgs` (`workbench-commands.ts:138`), `stashDropArgs` (`:324`), `stashApplyOidArgs` (`:353`), and `argsOf` (`commit-changes.ts:24`). The shell has no gate for it: no match in `src-tauri/src` (D13 "No new native gate"). The Windows suites of T028 and T033 run these argv green. Resolved for the steps by T068 and T069: the WSL cases assert the drop, apply, and checkout argv with `--no-replace-objects` (`tests/wsl/stash-wsl.test.ts` Apply, Pop, Drop, and Create branch cases), 9 pass (T068) and 11 pass in the T069 full run.
- O-10 Closed (user decision 2026-12-04, option A): `UNKNOWN_TARGET` has one reason today, `absent` (`errors.ts:215`). A missing object (FR-032, also a parent-3 blob, R3) gets the new reason `missing-object` with its own text. Task T022 tests it, and T023 adds it to `errors.ts`. Resolved by T022 and T023.
- O-11 Closed (2026-12-04): the push plan drops `changes`. No step or approved text reads it (data-model §6). Resolved by T075 and T076.
- O-12 Closed (2026-12-04): the push plan drops `untracked`. No step or approved text reads it. Resolved by T075 and T076.
- O-13 Closed (2026-12-04): the Apply, Pop, and Create branch plans drop `parts`. The details dock reads `StashEntry.parents`. Resolved by T075 and T076.
- O-14 Closed (2026-12-04): `localChanges` is a boolean over tracked records only: `parseWorktreeStatus(bytes).tracked > 0` on the D6 step 7 bytes (`workbench-parsers.ts:233`). The bound digest covers these bytes. Task T075 lists the vectors. Resolved by T075.
- O-15 Closed (2026-12-04): `StashPopRun` and `StashBranchRun` gain `removed` in the Drop item form. A refine sets `dropped` exactly when `removed` holds the reviewed OID (pattern `IgnoreSaveRun`, `envelope.ts:2276-2279`). Tasks T075 and T076. Resolved by T075 and T076.
- O-16 Closed (main-session decision, 2026-12-04): Push keeps `ignoredReplaced`. Git replaces ignored files in the way through `reset --hard` (`switch.ts:163`). The push bound holds the count, because the status digest does not cover ignored files. The panel shows the "Texts" item 19 note. A silent loss of ignored files is not acceptable. User decision (2026-12-06): the note with its count, shown before Stash, is the confirmation (constitution I). No separate labeled confirmation exists. Resolved by T046, T056, and T088.
- O-17 Closed (main-session decision, 2026-12-04): the `removed` remedy follows the 004 switch stash remedy (`switch.ts:386`, `workbench-review.ts:302-305`). A Windows Git gives the quoted PowerShell command. A WSL Git gives `command: null` (data-model §8). Resolved by T075 and T076.
- O-18 Closed (main-session decision, 2026-12-04): another entry left and the reviewed entry stays gives Pop and Create branch the state `kept-stash-changed` with `removed`. The outcome adds the "Texts" item 20 text. Resolved by T075 and T076.
- O-19 Closed (main-session decision, 2026-12-04): `StashPushRun.remaining` keeps only `submodules`, which the FR-037 outcome note reads. Tasks T075 and T076 drop `tracked` and `untracked` and update the vectors. Resolved by T075 and T076.
- O-20 Closed (main-session decision, 2026-12-04): the `nothing-to-stash` refusal carries the push plan, as the `worktree-remove` refusal carries its plan (`envelope.ts:1915-1916`). So the FR-037 panel note shows for a gitlink-only tree. Resolved by T040 and T046.
- O-21 Verified in part (T040, 2026-12-05): with Stash staged changes only, Git runs no `reset --hard` (D4 step 6, `builtin/stash.c:1793-1818`). On 2.56.0.windows.2, for an ignored file in the place of a tracked file, `apply -R` refuses to create that path. Git exits non-zero after it stores an entry and keeps the ignored file. R1 case (a) is the folder form of this case and is verified on Windows and WSL. So the push plan gives `ignoredReplaced` 0 for Stash staged changes only (T046). Unverified: the WSL Git for the ignored file. Open: T111.
- O-22 Verified in part (T077 probe, 2026-12-04): on 2.56.0.windows.2, `rev-list --ignore-missing` with stdin `W^3` of a stash without `-u` exits 0 with empty output. Without the option it exits 128. With a replace ref on W (replacement parent H only), both reads give exit 0 and empty output. Unverified: the WSL Git (source read only, `revision.c` `handle_revision_arg_1`). The T077 tests cover Windows. Open: T112.
- O-23 Closed (T113, 2026-12-22, code read): the native runner reuses no stdout frame buffer, so the D9 step 3 copy is not necessary. The copy stays, because T113 changes no code. Facts: research.md R27.
- O-24 Not planned: clock skew without a commit-graph. It is an existing exposure. No task: accepted limit.
- O-25 Closed (T077 review, 2026-12-04): a crafted W whose parent 2 is an ancestor of parent 1 gave a lasting `HISTORY_CHANGED`. The `^W^1` and `^W^j` lines of D9 step 2 now show that parent. A T077 test covers it. Resolved by T077.
- O-26 Recorded only: the History deadline remedy says that a commit-graph makes the read faster. For the reach read it is slower (T037 on H200K: 151 ms with one, 51 ms without one). No task: record only.
- O-27 Closed (main-session decision, 2026-12-05; T032 gaps): `STASH_LISTING_BYTES` bounds the list read and its result (D3). A non-stash-like entry has no part, and a `staged` OID under two parent-1 commits refuses (D5). Only a succeeded read replaces the served list (D5). Tasks T079, T080, T028, T029, and T032. Resolved by these tasks (all done).
- Known limit (2026-12-04): the position-0 race of D8. With the reviewed entry at position 0, a push inside the window loses the new entry, and `removed` stays empty. Spec FR-020 states the limit. Drop, Pop, and Create branch then give failed-with-effects with an empty `removed` (O-28; decision 2026-12-05). No task: accepted limit (spec FR-020).
- O-28 Closed (main-session decision, 2026-12-06; texts approved by the user 2026-12-06). Each D8 step 4 cell maps from the result fields only. The texts state only what the reads prove: the reviewed entry and every step-1 entry are still in the list. They do not state that Git removed an unread entry (spec "no heuristics"). Resolved by T057 (note of 2026-12-06).
- Push outcome selector (2026-12-04): no plan field holds it. The renderer takes `%gd` from the next `readStashes` result (D4, D11). Replaced in 0.1.8 (user decision 2026-12-11): the run result `selector` holds it (D4). Open: T120.

## Left out (smallest design)

Stash of paths, hunks, or ignored files; Clear all; rename; export and import (`git stash export`); older entries as History rows; "Don't ask again"; a recovery view; spell check in the stash message; a stash keyboard shortcut; a Stash item on the History "Working directory" row; 012 file actions on stash parts.

## Phases

### Work packages, in run order

| WP | Scope (files) | Depends on | Agent |
|---|---|---|---|
| WP0 | specs/015 plan.md, research.md, data-model.md, contracts/operations.md, quickstart.md, tasks.md; the D14 notes (T003); the mockup update (T004); the user review (T005); the approved texts and decisions in plan.md (T006) | none | implementer; mockup: frontend-implementer with the `arbareto-ux` skill, no code |
| WPR | R1 to R11, R13, R16, R17 probe scripts and records (local scratch); research.md facts | WP0 documents (not the review) | scout (Windows); scout (WSL, alone on the host) |
| WP1 | `envelope.ts`, `operations.ts`, `errors.ts`, `channel.ts`, schemas, `tests/contracts/stash-contract.test.ts` | T005, WPR | implementer |
| WP2 | `ipc.rs`, `lib.rs`, `schema.rs`, `dialogs.rs`, `close.rs` and their tests; for the `readStashes` name (D13): `build.rs`, `capabilities/main.json`, the permission file, `operations.ts`, `envelope.ts`, schemas, `bridge.ts`, `bridge.test.ts`, and the `session.ts` handler key | WP1; T078 (the `readStashes` name) needs only T024; T025 and T026 need T006 (done 2026-12-05: trust sentence wording, close prompt names) | implementer (local Rust) |
| WP3 | `workbench-commands.ts` (list, create, apply, only-reached, objects args), `workbench-parsers.ts` (`parseStashList`, `statusCounts`, `statusRecords`), `stash.ts` (readStashes, targets), `session.ts` (the `readStashes` handler), `tests/git/stash-list.test.ts`, parser unit tests | WP1, T078 (operation name) | implementer |
| WP4 | `history-view.ts`, `history-topology.ts`, `history-search.ts`, `tests/git/history-stash.test.ts`, topology unit test | WP3 | implementer-xhigh |
| WP5 | `stash.ts` handlers, exports in `switch.ts` and `commit-actions.ts`, `workbench-review.ts` (STALE_REASONS, `stashCheckpoint` seam), the seam wiring in `session.ts` and `tests/git/service-harness.ts`, `tests/git/stash-harness.ts`, `tests/git/stash-push`, `-apply`, `-drop`, `-branch`, `-races`, `-refusals`, `-hooks` tests | WP3 | implementer-xhigh |
| WP6 | `src/frontend/stash/*`, `Workbench.tsx`, `CommitChanges.tsx` (list and diff split, D5), `CommitActions.tsx`, `ReferencesSidebar.tsx` (comment), `trust/ask.ts`, `state/requests.ts`, `tests/contracts/stash-*.test.tsx` | WP5, T006 (done 2026-12-05) | frontend-implementer |
| WP7 | `tests/windows/stash-packaged.test.ts`, `tests/windows/stash-perf.test.ts`; R12 and R15 on the app copy | WP2, WP6 | implementer writes; scout runs |
| WP8 | `tests/wsl/stash-wsl.test.ts` | WP5 | implementer (WSL runs alone) |
| WP9 | README Features, CHANGELOG section, quickstart evidence, tick map; analyze and converge | WP7, WP8 | implementer |

File-disjoint notes: WP3 and WP5 share `stash.ts` and run in sequence. WP4 owns the `history-*` files. WP6 owns the frontend. One implementer runs at a time.

### Risks

- `stashDropArgs` changes to `refs/stash@{n}` and gains `--no-replace-objects` (D3, D8). The 004 switch drop shares it, so the 004 switch tests must stay green.
- 012 is merged. The `CommitChanges` split (D5) now touches the 012 row menus, `HistoryConfirm`, and the line actions. The 005 and 012 DOM and packaged tests must stay green. 013 and 014 also touch `Workbench.tsx` on their own branches; expect merge conflicts there.
- D9 changes the hot path of the History topology and its re-stream comparison. A wrong skip breaks every History load. Mitigation: implementer-xhigh, unit tests on `line()`, the contradiction refusal, mutations 6, 7, 12 to 14, and 17, and B8. T077 adds the frame hold of the first load.
- B8: with a commit-graph, the reach read explores down to the lowest generation of all starts (research.md R8). On H200K it takes 151 ms with a commit-graph and 51 ms without one (T037). The reads overlap the walk start (D9 step 3). T066 measures B8 from the History open request to the first shown rows. A miss is a product trade-off for the user, not a silent change.
- D8: the race window between the fresh read and `stash drop` cannot close (Git has no drop with an expected value). The design reports the exact result and the `stash store` remedy.
- The U-4 decision refuses a case that Git handles (Include untracked files with an untracked path in the way).
- The 004 switch drop used the record ordinal. R2 showed that the ordinal and `%gD` differ when `log -g` skips a record. It was a latent 004 defect; task T033 fixed it once in shared code (`switch.ts:363-364`).
- Upstream citations come from v2.52.0 source. The probes of 2026-12-04 confirmed the effects on 2.55.0 and 2.56.0.windows.2; the `error:` exit codes differ (128 and 1), so no rule depends on them.
- The user approved the mockup on 2026-12-04. U-3 option A keeps the `CommitChanges` split in the WP6 scope. "Texts" lists the visible states that still have no approved text.

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

No constitution violation needs a justification.
