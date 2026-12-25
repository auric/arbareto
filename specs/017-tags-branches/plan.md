# Implementation Plan: Tags and Branch Commands

**Branch**: `017-tags-branches` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/017-tags-branches/spec.md`, and the Git Extensions gap scan of 2026-12-10 (local scratch).

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Code base**: `014-file-history-tree` `c669d6df` (main v0.1.6 with 013, 014 in progress, and 015). Line references cite `c669d6df`. Note 2026-12-20: these line references are historical; tasks.md names the shipped files.

**Mockup**: boards B1 to B4 (D13) are approved (2026-12-11, late batch).

## Summary

The feature adds a tag menu with Delete tag, Push tag, Delete tag on remote, and Copy tag name. It adds "Set upstream…" and "Delete branches merged into <branch>…" to the branch menus. It adds multi-select to the History list, a cherry-pick of several commits, the `-x` option, and Skip, Abort, and Continue for a cherry-pick sequence. Merge options, annotated tags, and configuration-driven signing are already shipped (research R1).

Four facts drive the design:
- A tag has no remote-tracking ref. So the remote tag delete leases on the local tag object ID, and the review stays offline (research R3).
- `--no-follow-tags` and an explicit refspec make a push send exactly one ref (research R3).
- `builtin/revert.c` keeps the command-line order of several commits. One `-m` applies to all of them, so the feature refuses merge commits in a multi-commit pick (research R6).
- Git documents that `cherry-pick --abort` returns to the pre-sequence state. So the sequence Abort can state its effect (research R7).

## Technical Context

**Language/Version**: TypeScript `7.0.2`, Bun `1.4.5` (exact), Rust/Cargo `1.99.0`, as on `c669d6df`.

**Primary Dependencies**: No new package and no new crate. Icons come from the installed hugeicons set.

**Storage**: None. Repository data changes only through Git commands.

**Testing**: Bun tests in real disposable repositories with a local bare remote and Git oracles on a copy (`tests/git`). Contract tests and golden vectors (`tests/contracts`, `tests/vectors`). Packaged tests through UI Automation and CDP (`tests/windows`). WSL tests on `Ubuntu-26.04` with Git 2.55 (`tests/wsl`).

**Target Platform**: Windows 11 x64 with WebView2 and Git for Windows 2.55 or later. WSL2 repositories run the distro's Git 2.55 or later.

**Project Type**: Local-first desktop application: Tauri 2 shell, compiled Bun Git service, React renderer.

**Performance Goals**: Spec SC-008a to SC-008f (D10). They are proposals until the user approves them (PQ-5). The user approved them as stated on 2026-12-11.

**Constraints**: Every argument array starts with `--no-lazy-fetch` (001 contract §7). Network steps run under policy `remote` with `PROCESS_LIMITS.network`, `GIT_TERMINAL_PROMPT=0`, and the 15 s stall notice (011). Every outcome comes from a porcelain flag, a documented exit code, or a fresh read (spec FR-070).

**Scale/Scope**: Four workbench actions (`delete-tag`, `delete-merged-branches`, `set-upstream`, `unset-upstream`), two sync actions (`push-tag`, `delete-remote-tag`), one widened action (`cherry-pick`), one widened conflict action (Skip). Two new limits: `MERGED_BATCH_ROWS` 1,000 and `PICK_COMMITS` 100.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md` version 4.1.0, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28". Version 4.2.1 is in force since 2026-12-14. Repeated 2026-12-25: 4.2.0 adds one bullet to principle V, and 4.2.1 changes only its wording. The bullet keeps the hooks of a local push target outside the trust gate. FR-015 meets it. The check finds no violation. The open "Not verified" rows stay.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Tag delete and batch delete bind each object ID (D2, D5). The remote tag delete leases on the shown object ID (D4). Both delete confirmations are modal alerts with Cancel first. The upstream panel names the configuration keys before the write (D6). The sequence Abort states the HEAD move (D8). | Pass |
| II. TypeScript/Bun | Reviews, runs, and outcome rules are TypeScript. Rust gains only close names and started actions (D9). | Pass |
| III. Validated boundaries | Typed payloads with zod schemas and the ref-name rules before any Git process. Lists have bounds: `MERGED_BATCH_ROWS`, `PICK_COMMITS`, `SYNC_LEASE_COMMITS`. | Pass |
| IV. Real Git verification | Every story test compares refs, remote refs, and configuration bytes with Git's own command on a copy (D11). | Pass |
| V. Untrusted repositories | Hooks run only after approval of the `workbench` or `sync` class (D9). Remote reason text shows as plain text and never decides. | Pass |
| VI. Platform evidence | Packaged tests for menus, dialogs, focus, multi-select keys, forced colors, text scale, and budgets. The multi-select keys act on a non-editable focus, so the IME record of VI applies (D11). WSL tests on `Ubuntu-26.04`. | Not verified (v0.1.8): T045 open parts. T043 is done (amended 2026-12-24) |
| VII. Accessible and measured | Danger style for delete items. Budgets set before measurement (D10). Mockups first (D13). | Not verified (v0.1.8): T046 (budgets not measured), T045 (contrast, text sizes) |
| VIII. Locked dependencies | No new package and no new crate. | Pass |
| IX. One planning process | All artifacts stay in `specs/017-tags-branches`. Earlier specs change only through dated notes in WP9 (D14). | Pass |

No violation, so Complexity Tracking stays empty.

## Project Structure

### Documentation (this feature)

```text
specs/017-tags-branches/
├── spec.md
├── plan.md                 # This file
├── research.md             # Phase 0
├── data-model.md           # Phase 1
├── quickstart.md           # Phase 1
├── contracts/
│   └── operations.md       # Phase 1: deltas to the 001 to 015 contracts
├── checklists/
│   └── requirements.md
└── tasks.md                # Phase 2
```

### Source Code (repository root)

```text
src/
├── contracts/              # channel.ts (actions), envelope.ts (payloads, plans), errors.ts (reasons), limits.ts, schemas/
├── git-service/            # workbench-commands.ts, sync-commands.ts, sync-parsers.ts, sync-review.ts, sync-integrate.ts,
│                           # commit-actions.ts, branch-ops.ts, remote-delete.ts, ref-facts.ts
│                           # new: tag-ops.ts (delete-tag), tag-sync.ts (push-tag, delete-remote-tag),
│                           #      merged-branches.ts, upstream.ts
└── frontend/               # refs/ReferencesSidebar.tsx, history/{HistoryList.tsx,CommitActions.tsx,commit-texts.ts},
                            # branches/{BranchActions.tsx,texts.ts}, sync/, app/Workbench.tsx, keyboard/shortcuts.ts
                            # new: tags/{TagMenu.tsx,TagDeleteConfirm.tsx,TagPushPopover.tsx,RemoteTagDeleteConfirm.tsx,texts.ts},
                            #      branches/{MergedBranchesPanel.tsx,UpstreamPanel.tsx}
src-tauri/src/              # close.rs (Mutation names), schema.rs (started actions, progress phases)
tests/
├── contracts/              # new: tags-contract.test.ts, merged-batch-contract.test.ts, upstream-contract.test.ts, pick-several-contract.test.ts
├── git/                    # new: tag-delete.test.ts, tag-push.test.ts, remote-tag-delete.test.ts, merged-batch.test.ts,
│                           #      upstream.test.ts, pick-several.test.ts, pick-sequence.test.ts
├── vectors/                # new: valid/ and invalid/ payload vectors per action
├── wsl/                    # new: tags-branches-wsl.test.ts
└── windows/                # new: tags-branches-packaged.test.ts, tags-branches-perf.test.ts; changed: perf-fixtures.ts (fixture M-T)
```

**Structure Decision**: The three-part layout stays. Shared code holds no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Design

### Steps (riskiest proof first)

1. Probes P1 to P6 of research as failing Git tests (WP1).
2. Contracts, limits, reasons, vectors (WP2).
3. Service: tag delete, tag push, remote tag delete (WP3). Batch delete and upstream (WP4). Several-commit pick and sequence (WP5).
4. Mockup approval (WP0, gate). Then frontend (WP6).
5. WSL (WP7), packaged and budgets (WP8), earlier-spec notes and docs (WP9).

### D1 Entry points

- Tag menu (spec FR-001): `ReferencesSidebar.tsx` tag rows and History tag labels. Right-click, Shift+F10, Menu key. Del on a focused tag row opens the delete confirmation. Items: G1, G2, G3, G4.
- Local branch menu (004 FR-014): add G30 "Set upstream…" after "Rename…". Add G20 "Delete branches merged into <branch>…" after "Delete…".
- Remote-tracking branch menu: add G20 after "Delete remote branch…".
- Commit menu (010 FR-011): with two or more selected rows, show G40 and G41 only as available. Every other item shows the reason G42.
- Stash rows: "Create tag here…" stays in the commit menu of a History stash row. User decision 2026-12-14: on a History stash row, the 024 Bisect group is hidden, as 016 hides Compare. The 017 "Create tag here…" stays, like "Create branch here…" (015 FR-005, 024 tasks.md T092).

### D2 Delete tag (`workbench` action `delete-tag`)

- Payload `{ action: "delete-tag", ref: "refs/tags/<name>" }`. Precheck: `isRefName` and the `refs/tags/` prefix.
- Reads (research R2): object ID, object type, peeled commit, only-here count (bounded by `SYNC_LEASE_COMMITS` for the subject list).
- Step: `[L, "update-ref", "--no-deref", "-d", ref, oid]`.
- Outcome: exit 0 and a fresh read without the ref gives confirmed, text G9. A non-zero exit with the ref unchanged gives `no-effects` with G10. Another fact set gives `failed-with-effects`.

### D3 Push tag (`sync` action `push-tag`)

- Payload `{ action: "push-tag", ref, remote }`. The renderer sends the user's remote choice. Preselection follows research R8.
- Review: tag object ID and peeled commit (R2), the 011 remote facts (one push URL, not mirror, no helper). No network.
- Step: research R3 push form. Policy `remote`.
- Outcome by the porcelain flag of `refs/tags/<name>`: `*` gives G14. `=` gives G15. `!` gives G16 with the output tail. No line with exit not 0 gives `GIT_FAILED`. Cancel gives G17.

### D4 Delete tag on remote (`sync` action `delete-remote-tag`)

- Payload `{ action: "delete-remote-tag", ref, remote }`.
- Review: as D3. The lease value is the local tag object ID.
- Step: research R3 delete form.
- Outcome: `-` gives G24. `!` runs the 011 FR-012 check (research R3): exit 2 gives G25. Another value gives G26. A check that cannot run gives G27. Cancel gives G17.
- Layout (approved 2026-12-11): the remote choice is a radio group inside the dialog. The title is G21 with the chosen remote, or G21a with no choice. The FR-013 refusals use G13b to G13d.

### D5 Delete merged branches (`workbench` action `delete-merged-branches`)

- Open payload `{ action: "delete-merged-branches", target }`. Run payload adds `branches: string[]` (the checked rows, at most `MERGED_BATCH_ROWS`).
- Reads (research R5): target object ID, merged listing, worktrees, remote default refs.
- Rows: `{ ref, oid, available, reason, worktree, checked, defaultOf }` (data-model §3). Default checked per spec FR-032.
- Run: target check, then per branch the ancestry check and `deleteSteps`. Stop at the first non-zero exit or failed check.
- Outcome: `{ deleted[], failed: { ref, reason } | null, untouched[] }`. Texts G34 to G36.
- Cancel (spec FR-039): the run checks the cancel signal between branch steps. A fresh `for-each-ref refs/heads/` read builds the lists.
- Layout (approved 2026-12-11): the panel has the buttons G31a. The confirmation is G33 with G33e and the danger button G33d. Progress is G34a. The outcome uses the headings G34b. The Cancel result is G35a.
- Technical default 2026-12-11 (main session, T029): phase `delete-merged-branches` carries `branchIndex` and `branchCount`. The run sends one event after every step of a branch exits 0. A failed or canceled branch sends no event. Each step still sends a `branch` event without counters, so the renderer keeps the last counted event for G34a.

### D6 Set and remove upstream (`workbench` actions `set-upstream`, `unset-upstream`)

- Payloads `{ action: "set-upstream", branch, upstream }` and `{ action: "unset-upstream", branch }`.
- Reads (research R4): `%(upstream)`, raw `branch.<name>.remote` and `branch.<name>.merge`, the remote-tracking list, and the 011 refspec mapping for the chosen ref.
- Steps: research R4. No trust class (probe P2). If P2 fails, the class becomes `workbench`, and the plan changes before code.
- Refusal (research P7): a `branch.<name>.remote` or `branch.<name>.merge` key outside the local file refuses both actions and the open review with `config-in-include`. Default, awaiting the user. Note 2026-12-11: the user approved this default (spec.md Session 2026-12-11). The refusal text is G54a (approved 2026-12-11).
- Outcome: fresh `%(upstream)` read (research R4). Texts G52 to G54.
- Panel: docked, as the 004 merge panel. Filter field first focus. List of remote-tracking branches with the current upstream marked. Buttons Set upstream and Remove upstream. A line names the keys (G51).
- Layout (approved 2026-12-11): the panel shows G50a with the badge G50b for a missing upstream, the filter G50c, G50d without an upstream, and G50e while it reads.

### D7 Cherry-pick of several commits (widened `cherry-pick`)

- Payload `{ action: "cherry-pick", commits: ObjectId[] (1..PICK_COMMITS), mainline: 1..64 | null, recordOrigin: boolean }`. The renderer sends commits oldest first. `mainline` is allowed only with one commit.
- Review: 010 plan D5 reads for each commit, plus `merge-in-selection` (research R6). The bound plan holds the old HEAD.
- Step: `[L, "cherry-pick", ...(recordOrigin ? ["-x"] : []), ...mainlineOf(mainline), ...commits]`.
- Outcome: research R6. Texts G44 to G46.
- Delegated technical defaults of 2026-12-11 (research.md "US6 decisions" D-1 to D-5): the schema bound is `PICK_COMMITS` + 1, and the review gives `limit` above `PICK_COMMITS`. The plan is `{ commits, parents, mainline, branch }`. `already-on-branch` names the commit in `commit`.

### D8 Sequence finish

- `observeConflictAction` (`sync-review.ts`): with `cherry-picking` and the sequencer marker, accept Abort, Continue, and the new Skip. `reverting` with the marker keeps `sequence`.
- `ConflictActions.tsx`: show Skip for a cherry-pick sequence. The Abort confirmation body uses G48.
- Steps: `[L, "cherry-pick", "--skip"]`, `--abort`, `--continue`.
- Delegated technical default of 2026-12-11 (research.md D-4): Skip binds `skippedCommit` from `CHERRY_PICK_HEAD`. `sequencer-active` keeps `no-operation` (open question Q-US6-1).
- User decision 2026-12-11 (late batch): Q-US6-1 is closed. `sequencer-active` without `CHERRY_PICK_HEAD` keeps `no-operation` and offers no Continue. Amended (2026-12-22): it offers an end of the operation, `abort` with `quit: true` (spec FR-062).
- Layout (approved 2026-12-11): the band keeps the current order, Resolve conflicts or Continue, Abort, Skip, as for a rebase. Skip commit (G47) runs at once only when the review finds no loss and no unchecked file (spec FR-061, amended 2026-12-22). Its tooltip is G47a.
- Technical default 2026-12-11 (main session, T041): `sequence: true` marks `cherry-picking` with the `sequencer` marker. The `readWorkspace` snapshot carries it, so the band shows Skip before a review. The Abort, Continue, and Skip plans carry it, so the Abort body uses G48. Both read the 001 `sequencer` marker fact. A single cherry-pick has no such field.

### D9 Trust, shell, and network

- Classes: `delete-tag` and `delete-merged-branches` use `workbench`. `push-tag` and `delete-remote-tag` use `sync`. Set and remove upstream ask for no trust (research R4, probe P2).
- ~~`TRUST_ACTIONS` gains `tag-delete`, `tag-push`, and `branch-delete-merged`. The Rust `action_sentence` gains the matching sentences of D12.~~ Struck 2026-12-12 (user decision): `TRUST_ACTIONS` gains no name. See the note below.
- `close.rs` `Mutation` gains the six new action names. `schema.rs` gains the started actions and progress phases.
- Technical default 2026-12-11 (main session, T009): D12 has no mutation names. The close prompt uses the approved D12 texts: "Delete tag" (G8a), "Push tag" (G1), "Delete tag on remote" (G3), "Delete branches" (G33d), "Set upstream" and "Remove upstream" (G51a). G1 and G3 lose the ellipsis, as 011 X1 did for "Delete remote branch".
- Contract gap 2026-12-11 (T009): D12 has no trust sentence for `tag-delete`, `tag-push`, or `branch-delete-merged`. `TRUST_ACTIONS` does not hold these names. `action_sentence` gains no text until the user approves the sentences.
- Closed 2026-12-12 (user decision, text pack 3 item 2.7): the actions reuse the existing trust actions. `push-tag` and `delete-remote-tag` ask with `push`: "Git runs them when you push." `delete-merged-branches` asks with `branch`: "Git runs them when you create, rename, or delete a branch." `delete-tag` asks with `tag`. The `tag` sentence becomes "Git runs them when you create or delete a tag." (approved 2026-12-12). The 010 Create tag prompt shows the same sentence.
- Network use: only the push step of D3 and D4 and the follow-up check of D4 (003 FR-041).

### D10 Budgets (constitution VII)

Proposed on 2026-12-10, before any measured run. User decision 2026-12-11: approved as stated: PQ-5 (SC-008a to SC-008f). Packaged build, warm, agreed hardware. The warm-up run counts for the every-run bound, never for the median.

| ID | Measure | Fixture | Samples | Budget |
|---|---|---|---|---|
| SC-008a | Input to menu paint, tag and branch menus | M-T | 40 opens per run | p95 ≤ 100 ms, each ≤ 500 ms |
| SC-008b | Item to confirmation with review | M-T | 10 warm + 1 warm-up per action | median ≤ 500 ms, each ≤ 1 s |
| SC-008c | Local tag delete, confirm to outcome | M-T | 10 + 1 | median ≤ 500 ms |
| SC-008d | Batch panel open, 1,000 branches; delete 100 branches | M-T | 10 + 1 | median ≤ 1 s; median ≤ 5 s |
| SC-008e | Multi-select key to paint | 001 large fixture | 40 keys | p95 ≤ 100 ms |
| SC-008f | Tag push and remote delete, local bare remote | M-T | 10 + 1 | median ≤ 1.5 s |

Fixture M-T: 1,000 local branches (600 merged into `main`), 200 tags (100 annotated), and a local bare remote over a file path. Amended 2026-12-24: the fixture is in `tests/windows/tags-fixture.ts` (T044).

### D11 Tests

- Git tests compare with Git's own commands on a copy: refs, remote refs, configuration bytes, index, and working-file bytes.
- Control mutations: each WP3 to WP5 test file gets one control mutation that turns it red (drop the lease, drop `--no-follow-tags`, drop the target check, swap the pick order, drop the stale read).
- IME: Ctrl+click, Shift+click, and Shift+arrow act on the non-editable History list. The packaged test takes the CDP record of constitution VI.

### D12 Texts

All texts follow ASD-STE100. `<x>` is a value.

Note 2026-12-11 (user decision, late batch): the user approved the mockup boards B1 to B4 with every proposed text. Rows tagged "(approved 2026-12-11)" come from that review. A text with a count of 1 uses the singular form, for example "1 branch stays." (approved 2026-12-11).

Note 2026-12-12 (user decision): the user approved text pack 3 section 2 as drafted. Rows tagged "(approved 2026-12-12)" come from that review. A status bar run uses the house triple: name, "-ing" running text, and "<name> details".

| ID | Text |
|---|---|
| G1 | Push tag… |
| G2 | Delete tag… |
| G3 | Delete tag on remote… |
| G4 | Copy tag name |
| G4a | Actions for tag <name> (tag menu accessible name) (approved 2026-12-11) |
| G4b | The tag name is not valid UTF-8, so Arbareto cannot use it. (reason of every tag menu item and of Del for such a tag; the menu opens) (approved 2026-12-12) Note 2026-12-12: G4 is also unavailable for such a tag, because the name has no exact UTF-8 text to copy. |
| G5 | Delete tag <name>? |
| G6 | The tag points to <oid>, commit <short> "<subject>". |
| G6a | The tag points to <oid>, a tree. It points to no commit. (approved 2026-12-11) |
| G6b | The tag points to <oid>, a blob. It points to no commit. (approved 2026-12-12) |
| G6c | The tag points to <oid>, a tag object. It points to no commit. (annotated tag with no commit) (approved 2026-12-12) |
| G6d | The tag points to <oid>, commit <short>. (commit without a subject) (approved 2026-12-12) |
| G7 | <n> commits are only in this tag. Git cannot find them after the delete. / No commit is lost. Count of 1: "1 commit is only in this tag. Git cannot find it after the delete." (approved 2026-12-12) |
| G8 | The tag message is lost. The remote keeps its copy of the tag. / The remote keeps its copy of the tag. |
| G8a | Delete tag (danger button) |
| G8b | Delete tag / Deleting tag / Delete tag details (status bar name, running text, and details heading) (approved 2026-12-12) |
| G8c | Deleting tag <name>… (running line) (approved 2026-12-12) |
| G9 | Deleted tag <name>. |
| G10 | The tag changed after the review. Git deleted nothing. |
| G11 | Push tag <name> to |
| G12 | Git pushes only this tag. Branches and other tags stay. |
| G13 | Select a remote. |
| G13a | Push (button) |
| G13b | <remote> is a mirror remote. Arbareto does not push one tag to it. (approved 2026-12-11) |
| G13c | <remote> does not have exactly one push URL. Arbareto does not push one tag to it. (approved 2026-12-12) Note 2026-12-12 (user decision): this text replaces "<remote> has several push URLs. …" (approved 2026-12-11). The 011 reason `push-urls` covers zero and several push URLs. |
| G13d | <remote> uses a remote helper. Arbareto does not push one tag to it. (approved 2026-12-11) Note 2026-12-11 (user decision): the user approved these exact words under the "same form" approval. |
| G13e | This repository has no remotes. Add a remote first. (`SYNC_UNAVAILABLE` `no-remotes`) (approved 2026-12-12) |
| G13f | This remote no longer exists. Select a remote. (`SYNC_UNAVAILABLE` `no-remote-choice`) (approved 2026-12-12) |
| G14 | Pushed tag <name> to <remote>. |
| G14a | Pushing tag <name> to <remote>… (running line) (approved 2026-12-12) |
| G15 | <remote> already has this tag. |
| G16 | <remote> refused the tag. Git output: |
| G17 | Stopped. The remote can hold the change. Fetch to check. |
| G21 | Delete tag <name> on <remote>? |
| G21a | Delete tag <name> on a remote? (title with no chosen remote) (approved 2026-12-11) |
| G21b | Delete on remote is not available. The fetch settings of <remote> map this tag to a local ref. Use a terminal. (`SYNC_UNAVAILABLE` `tag-fetch-refspec`) (approved 2026-12-12) |
| G22 | Git deletes the remote tag only when it points to <oid>. The local tag stays. |
| G23 | Delete on remote (danger button) |
| G24 | Deleted tag <name> on <remote>. |
| G24a | Deleting tag <name> on <remote>… (running line) (approved 2026-12-12) |
| G25 | <remote> has no tag <name>. |
| G26 | The remote tag points to another object. Git deleted nothing. |
| G27 | <remote> refused the delete. Git output: |
| G20 | Delete branches merged into <branch>… |
| G31 | Branches merged into <branch> |
| G31a | Delete… (panel button) / Close (panel button) (approved 2026-12-11) |
| G31c | Close merged branches panel (panel head close button) (approved 2026-12-12) |
| G31b | Reading merged branches… (approved 2026-12-11) |
| G32 | Default branch of <remote>. Not checked. |
| G33 | Delete <n> branches? |
| G33d | Delete branches (danger button) (approved 2026-12-11) |
| G33e | The remote branches stay. (approved 2026-12-11) |
| G33a | Check at least one branch. |
| G33b | No branch is merged into <branch>. |
| G33c | More than 1,000 branches are merged. Delete some in Git first. |
| G34 | Deleted <n> branches. |
| G34a | Deleting branches: <i> of <n> (approved 2026-12-11) |
| G34c | Delete branches / Deleting branches / Delete branches details (status bar name, running text, and details heading; G34a replaces the running text when counters exist) (approved 2026-12-12) |
| G34b | Deleted / Failed / Untouched (outcome headings) (approved 2026-12-11) |
| G35 | Stopped at <branch>: <reason>. <m> branches stay. `<reason>` for `moved`: "it moved after the review"; for `step-failed`: "Git could not delete it" (approved 2026-12-12) |
| G36 | <branch> moved after the review. Git deleted nothing. |
| G35a | Stopped. Git deleted <n> branches. <m> branches stay. (Cancel result, spec FR-039) (approved 2026-12-11) |
| G30 | Set upstream… |
| G50 | Upstream of <branch> |
| G50a | Current upstream (approved 2026-12-11) |
| G50b | missing (badge of the current upstream) (approved 2026-12-11) |
| G50c | Filter remote-tracking branches (filter placeholder and name) (approved 2026-12-11) |
| G50d | <branch> has no upstream. (approved 2026-12-11) |
| G50e | Reading the upstream of <branch>… (approved 2026-12-11) |
| G50f | Close upstream panel (panel head close button) (approved 2026-12-12) |
| G51 | Git writes branch.<branch>.remote and branch.<branch>.merge. |
| G51a | Set upstream (button) / Remove upstream (button) |
| G51b | Set upstream / Setting upstream / Set upstream details; Remove upstream / Removing upstream / Remove upstream details (status bar triples) (approved 2026-12-12) |
| G52 | <branch> now tracks <upstream>. |
| G53 | <branch> has no upstream now. |
| G54 | The upstream changed after the review. Nothing changed. |
| G55 | No remote-tracking branch. Fetch first. |
| G55a | Select a remote-tracking branch. (Set upstream reason: the list has rows and no row is selected) (approved 2026-12-12) Note 2026-12-12 (T009 follow-up): the panel always selects a row when the list has rows, so no state shows G55a. The code does not use it. |
| G54a | A Git config file outside this repository sets the upstream of <branch>. Arbareto changes only the repository config file. Change the upstream in that file. (`config-in-include`) (approved 2026-12-11) |
| G40 | Cherry-pick <n> commits… |
| G41 | Copy commit IDs |
| G41a | Actions for <n> commits (multi-commit menu accessible name) (approved 2026-12-11) |
| G40b | Cherry-pick <n> commits to <branch>? (pick popover title) (approved 2026-12-11) |
| G40c | <n> commits selected. (live announcement) (approved 2026-12-11) |
| G42 | Select one commit. |
| G43 | Add a "cherry picked from" line |
| G43a | Git applies the commits oldest first: <list>. |
| G44 | Cherry-picked <n> commits. |
| G45 | A merge commit cannot be in a selection of several commits. Cherry-pick it alone. |
| G46 | <short> is already on this branch. |
| G47 | Skip commit |
| G47a | Skip leaves the current commit out. Git goes on with the next commit. (Skip tooltip) (approved 2026-12-11) |
| G48 | Git returns the branch to its commit before the cherry-pick started. All commits since the start leave the branch. (Proposal for 0.1.9, not yet approved: Abort also removes commits that the user made since the start.) |
| G60 | Arbareto could not check all files. Git can delete files that it does not track. This includes nested repositories and submodules. (warning in the Skip, Abort, Continue, and Cherry-pick confirmations, contract Δ4 `laterUnchecked`; below the count of ignored files when there is one) (waits for the approval of the user, 2026-12-22) |
| G49 | More than 100 commits are selected. Amended (2026-12-22): the code shows "A selection holds at most 100 commits. The selection did not change." (waits for the approval of the user, 2026-12-22) |
| G57 | The review expired. Arbareto changed nothing. Select <action> again. (`UNKNOWN_TARGET` of a run: the service does not hold the review token; `<action>` is Delete tag, Push tag, or Delete tag on remote) (approved 2026-12-12) Note 2026-12-12: an open review can also give `UNKNOWN_TARGET` for other causes, so a review refusal keeps the coded form. |
| G58 | This action runs programs of this repository. Trust the repository first with the trust chip in the status bar. (declined trust ask of a tag action; reused from `integrate/texts.ts`) (approved 2026-12-12). Update 2026-12-25: the shared text is now "This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar." (waits for the approval of the user, 2026-12-25) |
| G59 | Git printed more remote settings than Arbareto reads. Use Git in a terminal. (`OUTPUT_LIMIT`) (approved 2026-12-12) Contract gap 2026-12-12: the trust listing and `git remote` also give `OUTPUT_LIMIT` with no reason. The code cannot tell the remote-settings reads from them, so it keeps the coded form. |
| G56 | A Git operation is running. Its progress and Cancel are in the status bar. (reason while another Git action runs) (approved 2026-12-11) Note 2026-12-11 (user decision): G56 is the existing app text `RUNNING_REASON` in src/frontend/components/running-tooltip.tsx. The review quoted "Another Git action runs. Wait until it ends.", a text the app does not have. The 2026-12-11 open choice is closed. |
| G61 | End cherry-pick or revert / Ending cherry-pick or revert / End cherry-pick or revert details (button and status bar name, running text, and details heading) (waits for the approval of the user, 2026-12-22) |
| G62 | Commits already made stay. Git does not apply the remaining commits. (tooltip of G61) (waits for the approval of the user, 2026-12-22) |
| G63 | The operation ended. Commits already made stay. (waits for the approval of the user, 2026-12-22) |
| G64 | Git discards your changes in these files: (then the list, and "and <n> more") (waits for the approval of the user, 2026-12-22) |
| G65 | Git replaces <n> ignored files with tracked files. Count of 1: "Git replaces 1 ignored file with a tracked file." (waits for the approval of the user, 2026-12-22) |
| G66 | <title without its question mark> and discard your changes? (title of the Skip and Abort confirmations when the review lists files) (waits for the approval of the user, 2026-12-22) |
| G67 | Continue the cherry-pick? / Continue the rebase? / Continue the merge? / Continue the revert? (title of the Continue confirmation) (waits for the approval of the user, 2026-12-22) |
| G68 | Skip is unavailable: Git names no commit at this stop. (waits for the approval of the user, 2026-12-22) |
| G69 | The commit was skipped. Git stopped again at the next commit. (waits for the approval of the user, 2026-12-22) |
| G70 | Git did not go on. It stopped at the same commit. (waits for the approval of the user, 2026-12-22) |
| G71 | Git reported an error. Check the history. (waits for the approval of the user, 2026-12-22) |
| G72 | Git did not return the branch to its old commit. Check the history. (waits for the approval of the user, 2026-12-22) |
| G73 | HEAD moved outside Arbareto, so Git did not return the branch to its old commit. Check the history. (`abortEnd` `head-moved`) (waits for the approval of the user, 2026-12-22) |
| G74 | Git reported an error, but no operation is in progress. Check the history. (`abortEnd` `no-operation-left`) (waits for the approval of the user, 2026-12-22) |
| G75 | Git did not abort. / Git did not abort. Git's message: (without and with an output tail) (waits for the approval of the user, 2026-12-22) |
| G76 | <action> is unavailable: Git lists more than Arbareto reads for its check. Finish the operation in a terminal. (`OUTPUT_LIMIT`) (waits for the approval of the user, 2026-12-22) |
| G77 | <action> is unavailable: Arbareto cannot check the files of this repository. Finish the operation in a terminal. (`UNSUPPORTED_REPOSITORY`) (waits for the approval of the user, 2026-12-22) |
| G78 | <action> is unavailable: there is no change to commit. (`nothing-to-commit`) (waits for the approval of the user, 2026-12-22) |
| G79 | This commit makes no change. Select Skip commit to go on. (waits for the approval of the user, 2026-12-22) |
| G80 | The cherry-pick stopped. Read the Git output, then select an action in the Notices band. If the commit makes no change, select Skip commit. (waits for the approval of the user, 2026-12-22) |
| G81 | A selected commit comes after its descendant. Select the commits again. (waits for the approval of the user, 2026-12-22) |
| G82 | These commits are too large for the check of the review. Select fewer commits. (waits for the approval of the user, 2026-12-22) |
| G83 | Git replaces <n> ignored files with files of the picked commits. One commit: "of the picked commit". Revert: "of the reverted commit". Count of 1: "1 ignored file with a file". (waits for the approval of the user, 2026-12-22) |
| G84 | Git would overwrite these untracked files: <paths>. Move or delete them first. (waits for the approval of the user, 2026-12-22) |
| G85 | Select several commits, for Cherry-pick / Keep only the focused commit selected (rows of the keyboard shortcut list) (waits for the approval of the user, 2026-12-22) |
| G86 | Another {branch or tag} has the name {name} in other letter case. Both share one file, so Git would remove both. Run git pack-refs --all in a terminal, then try again. (`letter-case`; also 004 and 011) (added 2026-12-25 from the code; waits for the approval of the user, 2026-12-25) |

### D13 Mockup boards (arbareto-ux skill §4, "mockup needed")

Static HTML, marked sample data only. One batched user review. Each board shows the dark and light theme, compact density, and one forced-colors frame.

Approved 2026-12-11 (user decision, late batch): the user approved boards B1 to B4 of the local scratch mockup as recommended, with every proposed text (D12) and every recommended answer (D4, D5, D8, D12). research.md "Mockup review (T002)" holds the record.

- Note 2026-12-12 (user decision, text pack 3 item 2.8.7): tag action outcomes stay in the status bar with their details and output, as for every other run. The code does not follow the Notices band of board B1.
- **B1 Tag menu and tag dialogs**: tag menu on a sidebar row and on a History label; Delete tag dialog for an annotated tag with lost commits, a lightweight tag, and a tag of a tree; Push tag popover with a preselected remote, with no preselection, refused, and already present; Delete tag on remote dialog and its three outcomes.
- **B2 Upstream panel**: no upstream, an upstream set, a missing remote, the stale state, and an empty remote-tracking list.
- **B3 Merged branches panel**: checked rows, a default-branch row unchecked with its note, a worktree row unavailable, no merged branch, the limit, the confirmation, and a partial outcome.
- **B4 History multi-select and pick**: three selected rows with the focus row, the commit menu with G42 reasons, the pick popover with G43 and G43a, the merge refusal, and the sequence band with Skip and the Abort confirmation.

### D14 Earlier spec lines (WP9)

Dated notes "Note (2026-12-10, user decision)" or "(orchestrator default)" go into: 010 FR-034, FR-051, FR-052, FR-060 to FR-062, the 010 Scope Boundaries line, and 010 plan D5 and D6; 004 FR-014; 001 FR-057; 002 History list selection. README "Features" gains the user-visible items.

## Complexity Tracking

None.
