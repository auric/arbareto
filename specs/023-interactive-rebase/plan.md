# Implementation Plan: Interactive Rebase

**Branch**: `023-interactive-rebase` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/023-interactive-rebase/spec.md` (Clarifications 2026-12-10)

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: approved by the user 2026-12-11, as recommended (local scratch mockup, boards M1 to M7; task T004). The approval covers 15 new texts ("Texts") and 7 answers (D8, D12, "Texts"). No artifact link is recorded (task T005). An earlier artifact has the title "Arbareto Git Extensions parity mockup (016 to 027)" (2026-12-10).

**Base**: HEAD c669d6df (014 with 013 and 015, main v0.1.6). Every file:line citation in this plan is for c669d6df.

**Scope note 2026-12-15 (user decision)**: the whole feature moves to 0.1.9. 0.1.8 does not ship interactive rebase. Note (2026-12-20): the 0.1.8 tree holds T001, T028, T057, and T059. The 0.1.8 service allows staging at an Edit stop (T028), and the 0.1.8 renderer blocks it (spec.md scope note). Also in the 0.1.8 tree: 06f91ca7 (contracts, the run-plan service, `readRebaseRange`, the autosquash port) and the T027 part of 73592107 (`rebase-state.ts`, the `sync-review.ts` D9 plan-marker read). Users cannot start the run-plan service in 0.1.8. One 06f91ca7 part is reachable: the FR-044 Continue pre-check runs for every rebase (follow-up review F 2026-12-20, must-fix T061). Amended (2026-12-24): the trunk holds the editor, the shell parts, the FR-003 reason, and the WSL route. The Rebase panel shows the FR-003 reason. T043 and T044 are still open. Update 2026-12-25: both are done.

## Summary

Add the History commit menu item "Rebase current branch (<branch>) interactively onto here…". It opens a todo editor that lists the later commits of the branch. The user sets Pick, Reword, Edit, Squash, Fixup, "Fixup, use message", or Drop, moves rows by keyboard or drag, and writes reword and group messages. Start is a 004 workbench action (`reviewWorkbench` then `runWorkbench`). The run starts `git rebase --interactive` with explicit options. `GIT_SEQUENCE_EDITOR` and `GIT_EDITOR` name one shell-owned POSIX `sh` program, the rebase editor. The Tauri shell writes it from its embedded contract text. It checks Git's rebase state against the bound facts, marks the rebase as Arbareto's own, and writes the prepared todo. Later it writes each prepared message when Git reaches its line. Stops use the 003 band with a stop kind from Git state files only. Continue and Skip of an own rebase pass the plan again. Every outcome comes from fresh reads.

## Technical Context

**Language/Version**: TypeScript on Bun (service, renderer, tests). POSIX `sh` for the rebase editor program, as a contract text. Rust only for the `rebase` environment policy, the WSL wrapper mode, two `wslFiles` modes, and the plan path check (D13).

**Primary Dependencies**: existing only. zod contracts (`src/contracts/envelope.ts`), React with the Base UI and shadcn components already in the repo, TanStack Virtual for the list. Drag uses pointer events, no new library. No new dependency.

**Storage**: the plan store, an app-private folder `rebase-plans` under the service launch directory (`src-tauri/src/profile.rs:15`), and for WSL a folder in the distro (D5). Editor state lives in the renderer.

**Testing**: `bun run test:contracts`, `bun run test:git` (real temporary repositories, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`), `bun run test:windows` (packaged app copy, CDP and UIA, `ARBARETO_PROFILE_ROOT` in scratch), `bun run test:all` for `tests/wsl` on `Ubuntu-26.04` (Git 2.55), `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

**Target Platform**: Windows 11 packaged build first. WSL repositories through the 006 route.

**Project Type**: desktop app (Tauri 2 shell, compiled Bun Git service, React renderer).

**Performance Goals**: B1 to B4 ("Budgets"). The user approved them on 2026-12-11, before any measurement (constitution VII).

**Constraints**: no heuristics; argument arrays; bounded output and files; Cancel; re-read after an interrupted step; selected Git only; no configuration write; no `-c` override except the two of FR-030; no hook bypass; no user or repository text in an editor value.

**Scale/Scope**: range bound 1,000 commits; 1 new read; 1 new workbench action; changes to the 003 Continue and Skip reviews, the 001 status read, and the staging refusal; 1 editor panel and band texts.

No item is NEEDS CLARIFICATION. The open Git facts are probes P1 to P11 (research.md R15). The user approved the defaults of the Clarifications on 2026-12-11.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28", before research and again after Phase 1. Version 4.2.1 is in force since 2026-12-14. Repeated 2026-12-25: 4.2.0 adds one bullet to principle V, and 4.2.1 changes only its wording. The bullet keeps the hooks of a local push target outside the trust gate. This feature has no push. The check finds no violation. The open "Not verified" rows stay.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | The editor states the full effect before Start (FR-022): rewritten, dropped, folded, reworded, and edit-stop counts, the published count, and the branches that keep old commits. Start is the history-rewrite confirmation, as 004 FR-026. Published commits need the extra check box (FR-020). A dirty tree refuses, so no autostash runs (FR-023). The program writes nothing on a stale state, and Git then changes nothing (research R3, D6). Abort keeps the 003 confirmation. Cancel never reports rollback; fresh reads report the state (FR-037, FR-046). The result states that the reflog keeps the old commits. No configuration write, no `-c` except the two of FR-030, no hook bypass. | Pass |
| II. TypeScript/Bun | All decisions live in the service and the renderer. The program is a contract text of POSIX `sh` built-ins that Git's own `sh` runs, so no new native binary exists. Rust gains one environment policy, one wrapper mode, two `wslFiles` modes, and a path check (D13). | Pass |
| III. Validated boundaries | One new read and one new workbench action with zod schemas. The renderer sends commit IDs, actions, messages, booleans, and the range digest. The service validates the rows against a fresh range read. Paths come from `rev-parse --path-format=absolute --git-path`. The editor values are constants; only the plan path varies, and the shell checks it. Every read and every plan file is bounded. | Pass |
| IV. Real Git verification | Oracle tests compare each result with Git's own `git rebase -i` and a test editor (D15). Assertions read refs, commit objects, `ls-files -z --stage`, working-file SHA-256, and the rebase state files. Race fixtures use a seam between the run re-check and Git's start. | Pass |
| V. Untrusted repositories | The start takes the `workbench` trust class; Continue, Skip, and Abort keep `sync`. Hooks run only after approval. Git state files are compared byte for byte and never run. Commit text shows as plain text. The plan store lies outside the repository. | Pass |
| VI. Platform evidence: non-editable focus | Up, Down, Home, End, Alt+Up, Alt+Down, P, R, E, S, F, C, D, Enter, Ctrl+Enter, and Shift+F10 on the editor list act on a non-editable focus. The packaged IME evidence is the CDP record of constitution VI (task T046). | Pass, evidence in WP9 |
| VI. Platform evidence: editable targets | The reword and group message fields are editable. They keep the full packaged IME evidence (task T047). WSL tests on `Ubuntu-26.04` cover the stories (WP8). | Pass, evidence in WP9 |
| VII. Accessible and measured | One Tab stop with roving focus for the list. Each action shows as text and icon. Moves and action changes are announced. Drag has a keyboard twin (Alt+Up, Alt+Down). The user approved B1 to B4 on 2026-12-11. B1 has cold and warm values; B2 and B3 are input latencies; each budget run records UI stalls, CPU, and process-tree memory. | Pass (measurement open, T049) |
| VIII. Locked dependencies | No dependency change. | Pass |
| IX. One planning process | All artifacts stay in `specs/023-interactive-rebase`. The D14 notes in earlier specs are one task (T051). | Pass |

Post-design re-check (after Phase 1): data-model.md and contracts/operations.md add no native binary and no dependency. The `rebase` policy, the wrapper mode, and the `wslFiles` modes are in D13. All rows stay as above.

## Project Structure

### Documentation (this feature)

```text
specs/023-interactive-rebase/
├── spec.md
├── plan.md              # this file
├── research.md          # R0 sources, R1 state facts, R2 to R14 Git facts, R15 probes, R16 gap check
├── data-model.md
├── quickstart.md
├── contracts/
│   └── operations.md    # deltas to the 001, 003, 004, and 006 contracts
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (repository root)

Existing layout; new files are marked +.

```text
src/contracts/      envelope.ts, channel.ts (WORKBENCH_ACTIONS, started actions), errors.ts (reasons), operations.ts (phase),
                    limits.ts (D1 bounds), git-environment.json (policy rebase), wsl-process.json (wrapper mode),
                    + rebase-editor.json (the program text), + rebase-todo.ts (the D3 editor model, shared by renderer and service),
                    export-schemas.ts (regenerated src/contracts/schemas)
src/git-service/    + interactive-rebase.ts (readRebaseRange, the action, plan store, outcome)
                    + autosquash.ts (port of todo_list_rearrange_squash)
                    + rebase-state.ts (stop facts of D8, marker read)
                    sync-review.ts (Continue and Skip of D9), status.ts (rebase facts in readWorkspace),
                    file-publish.ts, hunk-publish.ts (Edit-stop exception of D10), session.ts (handlers), git-runner.ts (wslFiles modes)
src/frontend/       + rebase/RebaseEditor.tsx, rebase/TodoList.tsx, rebase/texts.ts
                    history/CommitActions.tsx, history/commit-texts.ts (menu item), integrate/texts.ts (FR-003 reason),
                    sync/ConflictActions.tsx (band stop texts), commit/CommitTray.tsx (Edit-stop reasons), bridge.ts, trust/ask.ts
src-tauri/src/      git_env.rs (policy rebase, plan variable), env_sanitize.rs, wsl.rs (wrapper argument, wslFiles modes),
                    ipc.rs, lib.rs, schema.rs (test lists), dialogs.rs (trust sentence)
tests/              contracts/rebase-*.test.ts(x), git/interactive-rebase-*.test.ts, git/autosquash-oracle.test.ts, + git/rebase-oracle.ts,
                    windows/interactive-rebase-packaged.test.ts, windows/interactive-rebase-perf.test.ts,
                    wsl/interactive-rebase-wsl.test.ts
```

**Structure Decision**: keep the 004 workbench frame. Put the range read, the action, and the plan store in one new module `interactive-rebase.ts`, as `commit-actions.ts` does for 010. Keep the autosquash port and the stop facts in their own small modules, because 003 Continue and the status read also use the stop facts. Put the editor rules in `src/contracts/rebase-todo.ts`, because the renderer and the review must apply the same rules.

## Design

### D1 Contracts

- New read `readRebaseRange` {base: ObjectId}. Result: {head: {branch, oid}, base, commits: RangeCommit[], merges, published: {count, ids}, forceNote: {tracking} or null, otherBranches: string[], clean, autoSquash: {value, scope, file} or null, autosquashOrder: {oid, action}[] or null, digest}. A null `autosquashOrder` means that Git stops on a `fixup!` name, as its own `--autosquash` does (research R6). The editor then offers no Autosquash order and shows the "Texts" sentence for it (approved 2026-12-11). RangeCommit: {oid, parents, title, author, message, messageCut, invalidUtf8, encodingUnsupported?}. The digest is the SHA-256 of the canonical JSON of every field except `clean`, `autosquashOrder`, and the `encodingUnsupported` mark of the setting (corrected 2026-12-27). So a tree that becomes dirty gives `dirty-tree`, not `range-changed`. Refusals: `WORKBENCH_UNAVAILABLE` reasons `detached`, `unborn`, `at-head`, `not-ancestor`, `range-limit`, `invalid-config`, `unknown-operation`, and `OPERATION_IN_PROGRESS` (data-model §6).
- `reviewWorkbench` gains the action `interactive-rebase` {base, digest, rows: {oid, action}[], messages: {oid, text}[], rebaseMerges, confirmPublished}. `action` is one of `pick`, `reword`, `edit`, `squash`, `fixup`, `fixup-c`, `drop`. `text` is a `CommitMessage` (`COMMIT_MESSAGE_BYTES`, `limits.ts:18`) without NUL.
- `WORKBENCH_ACTIONS` (`channel.ts:979`) and `WORKBENCH_STARTED_ACTIONS` gain `interactive-rebase`. The phase `interactive-rebase` has no counter.
- `reviewSync` and `sync` keep `continue`, `skip`, and `abort`. New `SYNC_UNAVAILABLE` reasons: `rebase-plan-missing`, `unstaged-changes`.
- `readWorkspace` gains `rebase` (only while the state is `rebasing`): {kind: `conflict` or `edit` or `stopped`, stopped: {oid, title} or null, step: {n, m} or null, own: boolean, planPresent: boolean, kept?: boolean, branch?: a full `refs/heads/` name, autostash?: a commit ID (0.1.9), messagesMaybeMissing?: commit IDs}. `branch` comes from `head-name`. It is absent for a detached start and for a name that is not valid.
- Run results: {outcome: `done`, oldTip, newTip}, {outcome: `unchanged`, tip}, {outcome: `stopped`, rebase, tail}, {outcome: `not-started`, tail}, or `STALE_REVIEW` reason `range-changed` (D8). `done`, `unchanged`, and the `rebase` object can hold `messagesMaybeMissing` (data-model.md §7 and §8, added 2026-12-22).
- New bounds in `limits.ts`: `INTERACTIVE_REBASE_COMMITS` = 1,000; `REBASE_RANGE_BYTES` = 4 MiB (the encoded range result); `REBASE_STATE_LINE_BYTES` = 1 KiB (`head-name`, `onto`, `orig-head`, `amend`, `msgnum`, `end`, marker); `done` and the backup use `SYNC_REBASE_TODO_BYTES` (`limits.ts:146`); `REBASE_PLAN_BYTES` = 8 MiB (all plan files).

### D2 Range read (FR-002, FR-010, FR-018 to FR-021, FR-023)

Order and process count, all under the `reads` gate with `--no-lazy-fetch --no-optional-locks`:

1. Operation state and HEAD from the 001 status read. A state other than `normal` refuses. Detached or unborn refuses. The base equal to HEAD refuses `at-head`.
2. `merge-base --is-ancestor <base> HEAD`: exit 0 continues, exit 1 refuses `not-ancestor`, other exits give `GIT_FAILED` (research R10).
3. `rev-list --count <base>..<head>` above `INTERACTIVE_REBASE_COMMITS` refuses `range-limit`. `rev-list --count --min-parents=2 <base>..<head>` gives `merges`.
4. Commit list: `log -z --reverse --topo-order --encoding=UTF-8 --format=%H%x00%P%x00%an%x00%ae%x00%s%x00%B <base>..<head>` with the 002 parser rules for invalid UTF-8. `invalidUtf8` comes from the full raw bytes. A leading BOM stays. `%B` ends at a NUL byte, so a message with a NUL is short (shortcut, data-model §2). The title follows Git's `format_subject` (first paragraph, line breaks joined by a space). A message above `COMMIT_MESSAGE_BYTES` sets `messageCut`; Reword and group messages are then unavailable for that row (data-model §6). `encodingUnsupported` has the same effect. It marks a message that is not UTF-8, and each commit while the trust listing gives another `i18n.commitEncoding` (`utf8Commits`). No Git process reads that fact (amended 2026-12-26). An encoded result above `REBASE_RANGE_BYTES` refuses `range-limit`.
5. Published set: `rev-list <base>..<head> --not --remotes` gives the unpublished IDs; the published IDs are the rest. Force note: the 004 D6 rule with the 003 push destination tracking ref.
6. Other branches: the `refs/heads` records of the step 1 ref listing (bounded by `SYNC_REFS_RECORDS`). A branch other than the current one whose object is a range commit is listed.
7. Clean: `status --porcelain=v2 -z --untracked-files=no --ignore-submodules=all`, as 004 D6. Any `1`, `2`, or `u` record makes `clean` false.
8. `rebase.autoSquash`: the last value in the trust listing (`--show-scope --show-origin`), with Git's boolean rule (`merge-rebase.ts` `lastBool`). An invalid value refuses `invalid-config`.
9. Autosquash order: D3. One `cat-file --batch-check -Z` read resolves the names (research R6).

### D3 Editor model and rules (FR-011 to FR-019)

- The renderer holds rows and messages (data-model §1). The pure model `src/contracts/rebase-todo.ts` holds the rules below. The renderer and the service review both use it.
- Groups: a row with Pick, Reword, or Edit and the directly following Squash, Fixup, and "Fixup, use message" rows. Drop rows inside a run of fixups end no group, because Git skips them (`is_noop`, research R4). The group end is its last folded row.
- First-row rule: the first row that is not Drop must not fold (research R4, P4).
- Messages: a Reword row outside a squash group needs a message keyed by its ID. A group with a Squash needs a group message keyed by the group end ID. No other message is sent. A message needs a character other than white space.
- Prefill: Reword starts with the full message. A group message starts with the research R7 combined message. The oracle compares it with the file that Git's own editor gets for the same group, after `git stripspace --strip-comments` (D15). The prefill is a start text only.
- Group without Squash: the text names the last "Fixup, use message" row of the group, else the head row (research R7).
- Autosquash: `autosquash.ts` ports `todo_list_rearrange_squash` (research R6). The service runs it in the range read, because the "commit name" match needs Git's name resolution (research R6, P8). The renderer gets the order and the actions. The switch toggles between this order and the commit order.
- Rebase merges: rows keep the range order. Merge rows are fixed Pick. Other rows take Pick, Reword, Edit, or Drop. Autosquash is off.
- Nothing to change: every row Pick in the commit order (or, with Rebase merges, every row Pick).

### D4 Review and run frame (FR-024, FR-030, FR-061)

- `registerWorkbenchAction("interactive-rebase", …)` (`workbench-review.ts:119`), as `commit-actions.ts` does. Class `workbench`. The state must be `normal` (`workbench-review.ts:293-294`).
- Observe: run D2 again and compare its digest with the payload digest. A difference gives `STALE_REVIEW` reason `range-changed`. Then validate the rows: the row IDs are exactly the range IDs, each once; the D3 rules; with Rebase merges, the range order and fixed merge rows; `confirmPublished` true when `published.count` > 0; `clean` true; not "nothing to change". A rule failure gives `WORKBENCH_UNAVAILABLE` with the data-model §6 reason. `COMMIT_ENCODING_UNSUPPORTED` is a response code without a reason. The digest does not cover the setting mark. So a changed setting gives this code at the review and at the run, and it stops no plan without a message (amended 2026-12-26).
- Bound: {head, branch, base, digest, rows, messages, rebaseMerges}. The run observes again and compares (`workbench-review.ts:314-318`). `STALE_REASONS` (`workbench-review.ts:154`) maps `interactive-rebase` to `range-changed`. The token lasts `APPROVAL_LIFETIME_MS` (`limits.ts:68`). The editor sends the review and, on success, the run at once: Start is the confirmation (FR-022).
- Run steps: (1) write the plan (D5); (2) run Git (D7) with the `rebase` policy; (3) conclude with fresh reads (D8). A test seam sits between the run's observe and step 2 (D15, P6).

### D5 Plan store and the own-rebase marker (FR-036, FR-044, FR-045)

- A plan is a folder named by a new UUID (the plan ID) under `rebase-plans/` of the service launch directory. For WSL, the folder lies in the distro under `${XDG_STATE_HOME:-$HOME/.local/state}/arbareto/rebase-plans/` and the `wslFiles` mode `rebasePlan` writes it (D11). The folder has mode 0700 in WSL. On Windows it inherits the per-user ACL of the launch directory.
- Files (data-model §4): `editor.sh` (the shell writes it from its embedded copy of `src/contracts/rebase-editor.json`, D13), `id`, `expect` (three lines: `refs/heads/<branch>`, the base ID, the HEAD ID), `rebase-dir` (the absolute `rebase-merge` path from `rev-parse --path-format=absolute --git-path rebase-merge`), `todo` (linear mode) or `commands/<id>` files (Rebase merges mode), and `messages/<id>` files. The program writes `result`.
- The service keeps `meta.json` in the Windows store for every plan: the plan ID, the worktree Git directory, the branch, the base, the old tip, the rows, the WSL distro name when it applies, the service process ID, and the creation time. It writes this file first.
- Marker: the program writes the plan ID into `rebase-merge/arbareto-plan` before it writes the todo. Git removes it with the directory at the end, at Abort, and at Quit (research R12). So "own rebase" is exact: the marker exists and names a plan.
- Removal: after a fresh read shows no `rebase-merge` for the worktree of a plan, and no mutation of that repository runs (001 busy rule), the service removes the plan. At start, the service also removes a plan when its worktree Git directory exists and holds no marker with its ID. A plan stays when its service process lives. It also stays when `meta.json` or the Git directory is missing or unreadable, for example on an absent drive. So no limit bounds the plans of deleted repositories. Each plan holds at most `REBASE_PLAN_BYTES`.
- A missing plan for an existing marker refuses Continue and Skip (`rebase-plan-missing`). The app never falls back to `GIT_EDITOR=:` for its own rebase.

### D6 The rebase editor program (FR-031 to FR-034)

- Text: `src/contracts/rebase-editor.json` (an array of lines, as `wsl-process.json`). Only POSIX `sh` built-ins (research R11). No `eval`, no command substitution of file content, `set -f` before word splits.
- Invocation: `sh "$ARBARETO_REBASE_PLAN/editor.sh" <mode> <file>`; Git appends `<file>` (research R2).
- Mode `todo`:
  1. Read `rebase-dir`, `id`, and `expect` from the plan. Read the first line of `head-name`, `onto`, and `orig-head` from the rebase directory. Any read failure: write `result` = `unreadable`, exit 5.
  2. A difference from `expect`: write `result` = `stale`, exit 3.
  3. Rebase merges mode: read `git-rebase-todo.backup` line by line. A line whose first word is `pick` or `p` and whose second word is a full hexadecimal ID with a `commands/<id>` file becomes `<command> <id>`. Every other line stays byte-equal. The number of changed lines must equal the number of `commands` files, else `result` = `mismatch`, exit 4. Linear mode: the source is the plan `todo`.
  4. Write the marker, then write the todo to `<file>`, then `result` = `written`, exit 0. A write failure: `result` = `unwritten`, exit 6.
- Mode `message`:
  1. Read `rebase-dir` and `id`. A marker that is missing or holds another ID: exit 0 without a change (not this plan's rebase).
  2. Read the last line of `done`. Take its first word and the next word, or the word after `-C` or `-c`. Git's parser accepts the one-letter commands (research R4), so `r`, `s`, and `f` count as `reword`, `squash`, and `fixup`. Another command, or a missing `messages/<id>` file: exit 0 without a change. This keeps Git's prepared message, as `GIT_EDITOR=:` does.
  3. Else write `messages/<id>` to `<file>` and exit 0. A write failure exits 6, and Git then stops (kind Stopped).
- Any non-zero exit in `todo` mode makes Git remove its state without a change (research R3).
- The service reads `result` after the run step (bounded 1 KiB).

### D7 Argv (FR-030)

- `git --no-lazy-fetch -c rebase.instructionFormat= -c i18n.logOutputEncoding=UTF-8 -C <root> rebase --interactive --no-autosquash --no-update-refs (--rebase-merges | --no-rebase-merges) --no-autostash --empty=stop --end-of-options <base ID>` (research R13).
- Policy `rebase` (D13). Cancel kills the process tree (001). The output tail of both streams is kept with the 001 diagnostic bound (`DIAGNOSTIC_RETAINED_BYTES_PER_STREAM`, `limits.ts:55`) as plain text.

### D8 Outcome and stop facts (FR-037, FR-040 to FR-047)

Conclude reads, in order: the 001 markers and status (state, HEAD, unmerged), the branch ref value (`for-each-ref` of `refs/heads/<branch>`), the program `result` (Start only), and the stop facts while rebasing. The first row that matches decides.

Start (after Git exits or after Cancel):

| Facts | Outcome |
|---|---|
| `rebase-merge` exists | `stopped` with the stop facts; `own` comes from the marker |
| `result` = `stale` | `STALE_REVIEW` `range-changed`. Git changed nothing (research R3). Another process moved the branch when the ref differs from the bound HEAD |
| `result` exists, but the service cannot read it | `unknown`; the plan stays |
| `result` other than `written`, or no `result` | `not-started` with the output tail (gap G2) |
| `result` = `written`, branch ref ≠ bound HEAD | `done` {oldTip: bound HEAD, newTip: ref value} |
| `result` = `written`, branch ref = bound HEAD | `unchanged` {tip} |

Operation events: `done` and `unchanged` give intended effects. `stopped` gives failed with effects, also at an Edit stop. `not-started` and `range-changed` give no effects. Default, awaiting the user.

Continue and Skip of an own rebase (old tip from the plan `meta.json`):

| Facts | Outcome |
|---|---|
| `rebase-merge` exists | `stopped` with the stop facts |
| branch ref ≠ plan old tip | `done` {oldTip: plan old tip, newTip: ref value} |
| branch ref = plan old tip | `unchanged` {tip} |

Continue and Skip of a foreign rebase: the 003 D7 conclude, with the 017 contract Δ4 fields. Abort of every rebase: the same, with the plan ID of an own rebase (D9). (Amended 2026-12-22.)

Stop kind (`rebase-state.ts`, also used by `readWorkspace` and 003 Continue):

| Facts | Kind |
|---|---|
| at least one `u` record | `conflict` |
| no `u` record, `rebase-merge/amend` exists, last command of `done` is `edit` or `e` | `edit` |
| every other state while rebasing | `stopped` (gap G1, G3) |

- Stopped commit: `show-ref --exists REBASE_HEAD` exit 0, then the 003 `rebaseHead` read (`sync-review.ts:353`) for ID and title. Exit 2 gives none.
- `kept`: present only when the last command of `done` is `edit` or `e` and `rebase-merge/amend` exists, also with `u` records. True when the bytes of `amend` equal the detached `HEAD` file. `git rebase --skip` resets to HEAD, so the commit then stays. False after a changed HEAD, for example a split by `git reset HEAD^`, and for an unreadable file. Skip then states that it can leave the commit out.
- No separate reword stop exists (approved 2026-12-11). A hook failure at a Reword step gives `stopped`.
- Step: `msgnum` and `end` each hold decimal digits then LF, with `n` ≤ `m`. Otherwise no step.
- The last `done` command uses the research R4 grammar: leading spaces and tabs dropped, a final CR dropped, first word up to a space, tab, or end.
- No rule reads the exit code of `rebase` (gap G4).

### D9 Continue, Skip, and Abort (FR-044, FR-045, FR-048)

`observeConflictAction` (`sync-review.ts:382`) changes for `rebasing` only:

- Marker read (D5). Own and plan present: bind the plan ID; the run uses the `rebase` policy with that plan. Abort binds it too, so the plan goes when the rebase ends. Own and plan missing: Continue and Skip refuse `rebase-plan-missing`. Not own: unchanged (`integrate` policy, `GIT_EDITOR=:`). "Plan present" also needs `meta.json` to name the worktree Git directory.
- Continue pre-check for every rebase: a `1` or `2` record with a worktree column other than `.` in `status --porcelain=v2 -z --untracked-files=no --ignore-submodules=all` refuses `unstaged-changes`. This is Git's own `has_unstaged_changes(r, 1)` rule (research R8).
- Encoding check of an own rebase (added 2026-12-26): when the trust listing gives another `i18n.commitEncoding`, Continue and Skip refuse `COMMIT_ENCODING_UNSUPPORTED` while a message waits. A message waits when it has no line in `delivered`, and its row is in the todo or is the row of the last `done` line. The last row counts for Skip too: after a Skip of the last Squash row, Git opens the editor of the group (`sequencer.c` `commit_staged_changes`, `final_fixup`). `sync` checks again.
- The exec rule, the todo digest, and the Abort confirmation stay (003 D7). The Skip confirmation follows the `kept` fact and the stop kind (data-model.md §7, amended 2026-12-22).
- Typed message after a failed amend: a Reword first makes its commit, then amends it with the hooks. When the amend fails, for example by `pre-commit`, Git's own `--continue` keeps the old message. Right after the run that reached the stop, the last `done` line is a Reword, `stopped-sha` holds its ID, and MERGE_MSG is absent. Then the service writes the HEAD ID and the ID of that row to the plan file `reword`. While HEAD and the stopped row are the same, Continue first runs `commit --amend --edit --allow-empty` under the `rebase` policy, so the program delivers the message. A staged fix goes into the same commit. When HEAD does not move, no `rebase --continue` runs, and the result is `stopped` with the output tail.
- Proof of delivery: the program adds a row to `offered` when it writes the message of that row. For WSL, that file lies in the distro and stays between runs. The service counts its lines before each run and reads only the later lines. After each run, the service moves the rows to `delivered`, except the row of the last `done` line while the rebase stops. Git stops at a failed commit, so a run that went past a row made its commit. The amend above is proof for its row when HEAD moved. Each other message is in `messagesMaybeMissing` (data-model §7 and §8), for example after a Cancel during `pre-commit`, or after a commit of the user at the stop. The service does not amend there, because HEAD can be the previous commit. A Skip at a Reword without a commit drops the row, so its message is not missing. The plan file `uncommitted` proves this: MERGE_MSG existed at the stop, HEAD was not the row, and HEAD did not move since. An old MERGE_MSG can stay through a fast-forward, and then HEAD is the row. A Skip after a failed amend keeps the row in the field.
- After each action, D8 decides the result.

### D10 Edit-stop staging (FR-043)

- The staging refusals of `file-publish.ts`, `hunk-publish.ts`, and `multi-publish.ts` allow the state `rebasing` when the D8 kind is `edit`. The kind is part of the staging bound, so a change of kind gives a stale result.
- `commit.ts:137` keeps `OPERATION_IN_PROGRESS`. The Commit view shows the FR-043 reason on Commit and Amend last commit.
- Discard (008) and the History file actions (012) stay refused during every rebase.

### D11 WSL (FR-050)

- The plan lives in the distro. `wslFiles` mode `rebasePlan` creates the folder, writes `editor.sh` from the shell's embedded copy of the contract text, and writes the other files from one request. It refuses a request file named `editor.sh`. Mode `rebasePlanRemove` removes the folder. Both refuse a path outside the plan root and a link in the path.
- The wrapper (`wsl-process.json`) gains the mode `rebase` and the argument `plan`. It exports `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, and `ARBARETO_REBASE_PLAN` with the D13 constant values.
- The distro's `/bin/sh` runs the program (research R11). The `rebase-merge` path is the Linux path that the distro's Git prints.
- The Windows store keeps a record of a WSL plan: `meta.json`, one empty file per message, the notes of the service (`offered`, `delivered`, `reword`, `uncommitted`), and `wsl-folder`. It holds no message text and no program. The shell accepts a plan ID only when `meta.json` names the repository of the run.
- Mode `rebasePlan` reads the owner and the mode of `arbareto`, `rebase-plans`, and the new folder. Another owner gives `error`. A write bit for others on a parent, or a bit for others on the new folder, gives `error`. The mode then writes no file. An example is a state folder on a file system without Linux modes.
- The service writes no file in the distro through a UNC path (001 §11). It reads only `id`, `result`, and `offered` there.
- A removal goes to the distro first. The Windows record goes only after `removed` or `absent`, and only when the recorded folder holds no `id`. So a distro that stopped, or a changed `XDG_STATE_HOME`, keeps a known plan.
- After a stopped plan write, the removal waits for the process-end fact (001 §12). Without the fact, the record stays.
- `XDG_STATE_HOME` can change during a stop. Then the wrapper finds no plan, and Continue and Skip end with `PROCESS_OWNERSHIP_FAILED`. Abort sends no plan (FR-044).
- The service start skips each WSL plan, because a read of its worktree starts the distro. A Start in a WSL worktree removes the ended plans of that worktree first.
- The state file reads of D8 use the 003 path route (`gitPathOf`, `sync-review.ts:278`).

### D12 UI

- Commit menu: the FR-001 item in group 3 after Reset (`CommitActions.tsx`, `commit-texts.ts`). Availability: 010 FR-012 rules, detached, unborn, at HEAD.
- Editor: a docked panel in the History view, as the 004 Merge and Rebase panels. It sits in the History dock, with the list and the message pane side by side (approved 2026-12-11, board M2). At 225%, rows take two lines, and the message pane moves under the list. Parts, top to bottom: title; options row (Autosquash switch, Rebase merges check box when `merges` > 0); the list (virtual rows: drag handle, action menu button with label and icon, short ID, title, author); the message pane for the focused row or group; the facts area (merges note, published note with check box and force note, other branches note, validation reasons); the summary line; the footer (Reset list, Close, "Start rebase (Ctrl+Enter)"). The summary line hides only while every row is Pick and the rows are in Git's base order (FR-022). An autosquash order at opening shows it. Reset list is off while the list equals its opening state, which includes the autosquash changes (FR-017). Amended (2026-12-25): the scrolling part of the editor keeps four rows of height. In a lower Dock, the Dock scrolls. The footer stays at the bottom edge and does not cover the focused row. The validation reasons keep 240 px of width, or the buttons go to the next line.
- States: loading; refusal (reason, no list, Close); ready; edited; invalid (Start unavailable with reasons, marked rows); stale (banner with Reload); running (inputs off, status bar phase "Rebasing…" with Cancel); result (status bar outcome, the panel closes).
- Keys (FR-012): Up, Down, Home, End; Alt+Up, Alt+Down; P, R, E, S, F, C, D; Enter into the message field; Ctrl+Enter starts the rebase when Start is available; Escape from a field back to its row, then Close; Shift+F10 or the Menu key opens the action menu of the row.
- Drag: pointer down on the handle, a drop line between rows, Escape cancels the drag. Each drop announces the new position.
- Band: the 003 row gets the stop kind texts and the step text ("Texts"). Conflict keeps the 004 row, and the step text follows its existing sentence.
- Commit view at an Edit stop: staging controls on, Commit and Amend last commit off with the FR-043 reason (FR-105 rule: tooltip and accessible description, no visible line).

### D13 Rust shell

- `git-environment.json` gains the policy `rebase`: the `integrate` remove list plus `GIT_SEQUENCE_EDITOR`; set `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=sh "$ARBARETO_REBASE_PLAN/editor.sh" message`, `GIT_SEQUENCE_EDITOR=sh "$ARBARETO_REBASE_PLAN/editor.sh" todo`; `planVariable: "ARBARETO_REBASE_PLAN"`.
- The program is shell-owned. A Git run request with policy `rebase` carries a `planId` (a UUID), as a mutation carries `transactionId` (`process_requests.rs:2958`). The shell derives the folder `<launch>/rebase-plans/<planId>`. It refuses the run when the folder is missing, is a link, or has a link in its path. It writes `editor.sh` from its embedded copy of `src/contracts/rebase-editor.json` (`include_str!`, as `git_env.rs:24` embeds the policies) and replaces any file of that name. Then it sets `ARBARETO_REBASE_PLAN` to the folder, with forward slashes (research R11). The service writes the other plan files and never `editor.sh`.
- `git_env.rs` reads `planVariable` as it reads `indexFileVariable` (`git_env.rs:51`). A `planId` with another policy, or policy `rebase` without a `planId`, gives `INVALID_REQUEST`.
- Policy fit (`process_requests.rs:2980`): `rebase` serves only the started kind `workbench` with action `interactive-rebase` and the started kind `sync`.
- Every other policy removes `ARBARETO_REBASE_PLAN` (`env_sanitize.rs`).
- `wsl.rs`: the wrapper argument `plan` (validated as an absolute Linux path under the distro plan root with a UUID name) and the two `wslFiles` modes.
- `ipc.rs`, `lib.rs`: the `readRebaseRange` allow-list entry and command. `schema.rs` test lists. `dialogs.rs`: the trust sentence for `interactive-rebase` names the hooks pre-rebase, post-checkout, pre-commit, prepare-commit-msg, commit-msg, post-commit, post-rewrite, reference-transaction, and post-index-change.
- Apply backend (`builtin/am.c`): it runs applypatch-msg, pre-applypatch, and post-applypatch, which no trust class lists. Continue and Skip need the approval of these hooks when `rebase-apply` exists. A pull or an integration without the mode `merge` needs it when `rebase.backend` is `apply`. The 004 Rebase refuses that backend. `git am` in progress gives the state `unknown`, which offers no action.

### D14 Earlier spec lines and docs

One task (T051) amends the spec "Changes to earlier requirements" lines in 001/003, 003 FR-043 and plan D7, 004 FR-025, and 010 FR-011, with a dated note each. README "Features" gains one line (T052).

### D15 Tests and oracles

- Oracle helper `tests/git/rebase-oracle.ts`: on a copy of the fixture, run Git's own `git rebase -i` with a test sequence editor that copies a given todo, and a test `GIT_EDITOR` that writes a given message for a given `done` ID. Compare commit objects (tree, parents, author, message), refs, `ls-files -z --stage`, working-file SHA-256, and the state files.
- Fixture classes: linear reorder, drop, all drop, squash, fixup, `fixup -C`, reword, group with reword head, edit stop, conflict at pick, reword, and squash, empty commit, commit hooks (fixture hooks that log), signing off, Rebase merges with reword and drop, published 0, some, all, other branches, dirty tree, stale before review, stale at the seam (P6), Cancel in each phase, app restart during a stop (plan reuse), plan missing, foreign rebase, foreign rebase with `exec`.
- Control mutations (each turns its tests red): remove the `expect` check in the program; swap the title and prefix match order in the autosquash port; drop the `amend` condition of the Edit kind; remove the unstaged pre-check; let `message` mode write without the marker check; let the review accept a missing row.
- German locale run of the stop fixtures (`LANGUAGE=de`, `LC_ALL=de_DE.UTF-8` where installed) for SC-004.

### Invariants

- No editor value holds text from the user, the repository, or the configuration.
- The app writes no `exec`, `break`, `label`, `reset`, `merge`, or `update-ref` line.
- Every row of the range has exactly one todo line.
- No outcome reads a `rebase` exit code or Git message text.
- An own rebase never runs Continue or Skip without its plan.

## Budgets

Approved by the user 2026-12-11 (constitution VII). Reference PC, packaged build, Defender on, the 004 fixture rules.

- **B1** Editor open: menu activation to the painted list for a 200-commit range: 400 ms p95 cold, 250 ms p95 warm.
- **B2** Alt+Down on a 200-row list: key to painted move, 50 ms p95.
- **B3** Drag: pointer move to the painted drop line, 33 ms p95.
- **B4** Stop display: Git process exit to the painted band row, 300 ms p95.
- Each budget run also records UI stalls (main-thread tasks above 50 ms), CPU, and complete process-tree memory (constitution VII).
- Limits: `INTERACTIVE_REBASE_COMMITS` 1,000; `REBASE_RANGE_BYTES` 4 MiB; `REBASE_PLAN_BYTES` 8 MiB; `REBASE_STATE_LINE_BYTES` 1 KiB.
- 2026-12-26, T049, quiet PC, app copy `381ff44a26b4…` of 7f713d73. B1 is missed: p95 609.4 ms cold against 400 ms, and 543.2 ms warm against 250 ms. B4 is missed: p95 1,444.6 ms against 300 ms.
- 2026-12-26, T049, same run. B2 is met: p95 10.5 ms against 50 ms. B3 is met: p95 16 ms against 33 ms. The control app `2f7a4c94ae42…` waits 500 ms more in the editor open. Its B1 is 1,070 ms cold and 1,043.7 ms warm.

## Texts

ASD-STE100. `<short>` is the 002 short ID. Counts use the singular form for 1. The user approved the mockup texts on 2026-12-11. A text marked as a draft is not approved.

### Commit menu and panel entry

- Item: "Rebase current branch (<branch>) interactively onto here…"
- Item with a detached HEAD: "Rebase current branch interactively onto here…"
- Unavailable at HEAD: "No commits come after this commit."
- Detached and unborn: the 010 texts.
- 004 Rebase panel Interactive reason (FR-003): "Use Rebase current branch interactively onto here in the History commit menu."

### Editor

- Title: "Interactive rebase of <branch> onto <short> <title>"
- Accessible names: list "Commits to rebase"; Close button "Close interactive rebase panel"; row action button "Action of <short>: <action>"; drag handle "Move <short>".
- Loading: "Loading the commits…"
- Refusals: "This commit is not on the current branch." / "The range is too large for the editor. Arbareto edits at most 1,000 commits and 4 MiB of commit data." (reason `range-limit`, both bounds) / the `invalid-config` text of "Added texts" / another Git operation runs: "A Git operation is in progress. Finish it first."
- Actions and descriptions: Pick "Use the commit." / Reword "Use the commit. Change its message." / Edit "Use the commit. Stop after it so that you can change it." / Squash "Fold the commit into the commit above. Combine the messages." / Fixup "Fold the commit into the commit above. Keep the message of the commit above." / "Fixup, use message" "Fold the commit into the commit above. Use the message of this commit." / Drop "Remove the commit from the branch."
- Key hint: "Alt+Up and Alt+Down move a commit. P, R, E, S, F, C, and D set the action." With Rebase merges: "P, R, E, and D set the action."
- Message labels: "Message of <short>" / "Message of the combined commit"
- Message note: "Git removes comment lines from the message, as in its own editor."
- Group without Squash: "Git uses the message of <short> <title>."
- Message pane on a Pick or Edit row: "Set Reword or Squash to change a message."
- Splitter between the list and the message pane, accessible name: "Resize message pane" (recorded 2026-12-25; the code had this text without a record)
- Message cut: "Arbareto cannot edit this message. It is above 64 KiB or holds a NUL character. Reword is not available, and no group with a Squash can hold this commit."
- Autosquash: label "Autosquash"; description "Move fixup!, squash!, and amend! commits after their targets."; source "From rebase.autoSquash in <scope> (<file>)." or "rebase.autoSquash is not set, so Autosquash starts off." With Rebase merges: "Autosquash is off with Rebase merges." Without an Autosquash order (D1): "Git cannot sort these commits with autosquash, so Autosquash is not available."
- Merges: "The range holds <n> merge commits. Select Rebase merges to keep them." / for 1: "The range holds 1 merge commit. Select Rebase merges to keep it." / Rebase merges label "Rebase merges", description "Keep the merge commits. Only Pick, Reword, Edit, and Drop are available. Commits do not move." / fixed merge row: "Merge commit. Its action stays Pick."
- Published: "<n> of these commits are on a remote-tracking branch." / for 1: "1 of these commits is on a remote-tracking branch." / check box "Rewrite published commits" / the 004 force note.
- Other branches: "These branches point at commits of this range. They keep the old commits: <names>."
- Summary: "The rebase rewrites <n> commits of <branch>. It drops <d>, folds <f>, rewords <r>, and stops <e> times to edit. The reflog keeps the old commits."
- Reasons for Start: "Nothing to change." / "Commit or stash your changes first." / "A squash or a fixup needs an earlier commit. Change the action of <short>." / "The message of <short> is empty." / "Select Rewrite published commits first." / "Select Rebase merges first."
- Buttons: "Start rebase (Ctrl+Enter)", "Reset list", "Close", "Reload".
- Discard confirmation, for Reset list, Close, Reload, and the Autosquash switch on an edited list: title "Discard your changes to the list?"; body for Reset list and Close "The list returns to the commits and actions that Git gave when the editor opened."; body for the Autosquash switch and Reload "Git builds the list again. Your changes are lost." (approved 2026-12-26); buttons "Discard" and "Cancel" (Cancel focused).
- Stale: "The branch changed after you opened the editor. The rebase did not start. Reload the list."
- Live region: "Moved <short> to position <i> of <n>." / "<short>: <action>."

### Band and Commit view

- Phase: "Rebasing…", as the status bar shows today.
- Edit: "Stopped to edit <short> <title>. Step <n> of <m>."
- Stopped with a commit: "Git stopped the rebase at <short> <title>. Step <n> of <m>. Git gives the reason only in its output."
- Stopped without a commit: "Git stopped the rebase. Step <n> of <m>. Git gives the reason only in its output."
- Conflict: the step text follows the existing sentence, for example "A rebase is in progress, with 2 conflicted files. Step 4 of 9."
- Without step facts, the step sentence goes.
- Label of the output tail, here and in "Results": "Git output"
- Commit and Amend at an Edit stop: "Continue the rebase to amend the stopped commit with the staged changes."
- Continue reasons: "Stage or revert the changes first." / "Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal."

### Results

- Done: "Rebased <branch>. It moved from <old short> to <new short>. The reflog keeps the old commits."
- Not started: "Git stopped before the rebase started. The branch did not move." and the output tail.
- Stop before the start with a stored autostash (0.1.9, approved 2026-12-26): the row adds "Abort rebase puts your changes into the stash list." Its only button is "Abort rebase". The outcome is "Git stopped before the rebase started. The branch did not move. Your changes are in the stash list."
- Unchanged: "The rebase ended. <branch> still points at <short>."
- Stale: the editor stale text.
- Stopped: the band text.

### Added texts

Added 2026-12-22. The user approved the texts below on 2026-12-26.

- Message that may be missing (FR-049), in the band and in "Results": "The new message of <short> may be missing." / "The new messages of <n> commits may be missing: <list>." The list holds at most three commits, then "and <n> more". In "Results", "Check the history." follows.
- Message pane, after a change of the group: "The commits of this message changed. Arbareto made the message again."
- Message pane with Rebase merges: "Set Reword to change a message."
- Reason for Start, request above 2 MiB: "Arbareto sends at most 2 MiB to start a rebase. Shorten a message, or use fewer Reword and Squash actions."
- Refusal `invalid-config`: "rebase.autoSquash holds an invalid value. Correct the setting first." The refusal carries no scope and no file, so the text of "Editor" cannot show.
- Refusal `rows-mismatch`: "The list does not match the commits of the range. The rebase did not start. Close the editor and open it again."
- Refusal `message-keys`: "The messages do not match the actions. The rebase did not start. Close the editor and open it again."
- Skip when the commit stays: tooltip "Skip keeps the current commit and discards the later changes of this step."; title "Skip this step?"; body "Commit <short> stays in the rebased branch."; button "Skip step".
- Skip when the commit can go: tooltip "Skip can leave the current commit out of the rebased branch."; title "Skip this step?"; body "Skip can leave commit <short> out of the rebased branch."; button "Skip step".
- Keyboard shortcut list: heading "Rebase: commit list"; rows "Move the commit up" and "Move the commit down".

Added 2026-12-26 (T067). These texts join two approved Commit view sentences. The user approved them on 2026-12-27.

- A message that Arbareto cannot write in exact UTF-8, in the message pane, on the row, and as a reason for Start: "Arbareto supports only commit messages in UTF-8."
- A refused review or run: "Rebase did not start. Arbareto supports only commit messages in UTF-8."
- A refused Continue or Skip, in the status bar: "Continue did not start. Arbareto supports only commit messages in UTF-8." / "Skip did not start. Arbareto supports only commit messages in UTF-8."

## Mockup boards (approved 2026-12-11)

Each board shows populated, empty, loading, error, and focus states where they apply, in compact and comfortable density.

- **M1** Commit menu with the new item, available and unavailable.
- **M2** Editor, ready: list with every action, focus ring, a squash group with its message, a Reword message, the drag drop line, the summary.
- **M3** Editor facts: merges refusal, Rebase merges mode, published note with check box and force note, other branches note, invalid rows with reasons, "Nothing to change.", dirty tree.
- **M4** Editor loading, refusal, stale banner, running.
- **M5** Band: Edit stop, Stopped stop with output tail, Conflict with step text, Continue unavailable (unstaged), plan missing.
- **M6** Commit view at an Edit stop.
- **M7** Results in the status bar.

## Open items and assumptions (unverified)

- Probes P1 to P11 ran on Git 2.56 and 2.55 (research R15 "Probe results"). P5 and P8 corrected R4 and R6. O-1 is verified (2026-12-28).
- The five Clarifications and budgets B1 to B4 are defaults chosen by the orchestrator. The user approved them on 2026-12-11. The budget measurement is open (T049).
- O-1: The plan store survives a WSL `wsl --shutdown`, because it lies in the user's state folder, not in `/tmp`. Verified on `Ubuntu-26.04` on 2026-12-28 (research R15, T002).
- O-2: Git for Windows MinGit is not a supported Git selection in this plan. The program needs only `sh` built-ins, so it is expected to work there too. Unverified.

## Left out (smallest design)

- No in-app edit of the remaining todo during a stop. No `fixup -c`. No root commit. No other branch moves. No split at an edit stop. No interactive rebase from the 004 panel.

## Phases

### Work packages, in run order

- **WP0** Probes: T001 to T003.
- **WP1** Mockup gate: T004, T005.
- **WP2** Contracts, editor model, program: T006 to T011.
- **WP3** Rust shell: T012, T013.
- **WP4** Service for US1 and US2 (range read, plan store, run, outcome, messages): T014 to T018, T021, T022.
- **WP5** Stops, Continue and Skip, Edit-stop staging: T025 to T028.
- **WP6** Autosquash, published commits, merges: T031, T032, T035, T036, T039, T040.
- **WP7** Frontend: T019, T020, T023, T024, T029, T030, T033, T034, T037, T038, T041, T042.
- **WP8** WSL: T043, T044.
- **WP9** Packaged qualification, IME, budgets: T045 to T050.
- **WP10** Docs and earlier specs: T051, T052.
- **WP11** Review and converge: T053 to T055.
- **WP12** Shell wiring (tasks.md Phase 14, 2026-12-11): T056 to T059.

### Risks

- Git can change the internal files of research R1 (gap G6). The tests pin them on 2.55 and 2.56. A new Git version must rerun T001 and T002.
- The program runs under two shells (MSYS `sh`, dash). P3 and the WSL tests cover both.

## Agent context

No agent context file changes. `CLAUDE.md` stays unchanged.

## Complexity Tracking

No constitution violation needs a justification.
