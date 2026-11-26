# Research: File History and File Tree

**Feature**: `specs/014-file-history-tree` | **Date**: 2026-11-25

The facts below come from the plan design of 2026-11-25, the Git Extensions research, and the Arbareto facts report (local scratch). The Git probes were read-only runs on a development clone of this repository with 645 merges. This document did not run them again. Task T010 repeats the items that the plan relies on.

## R1 Versions

- Git for Windows 2.56.0.windows.2 on the reference PC. The Git floor stays 2.55.0. WSL tests use `Ubuntu-26.04` with Git 2.55.
- Git source anchors: `revision.c` at v2.52.0. The anchors for 2.55 and 2.56 are unverified (R5).
- Git Extensions: `gitextensions/gitextensions` at commit 063b76ce32344b15f38190bbefe0c0d5d26c6bee (GPL-3.0). Read for behavior only. No code is copied.

## R2 Git probe facts (2026-11-25, Git 2.56.0.windows.2)

### P1 `--follow`

- `git rev-list --follow -- <renamed file>` gave 0 rows. `git log --follow -- <same file>` gave 2 rows.
- `--follow` with 2 paths exits 128. git-log(1) states that `--follow` "works only for a single file".
- With `--follow`, Git does not prune, so it does no simplification and no parent rewrite (`revision.c` v2.52.0:3144-3145, :4288). `git log --follow --parents` printed a parent that the output did not hold.
- `git -c log.follow=true rev-list` ignores the setting.
- `--follow` needs porcelain `git log`. Its output then depends on user configuration; for example, `log.showSignature` runs gpg.
- Decision: no `--follow` (main-session decision 1). Renames continue through the explicit path union of "Add <old> to the filter".

### P2 Simplification modes

| Path | Default rows | `--full-history` rows | Merges in `--full-history` |
|---|---|---|---|
| `package.json` | 33 | 126 | 96 |
| `Workbench.tsx` | 151 | 370 | not recorded |

- `--full-history` gives 2 to 4 times the rows, mostly merges.
- `--simplify-merges` forces a limited walk (`revision.c` v2.52.0:2442-2447). Its sets equal the default sets, except `README.md` (45 against 44).
- Decision: Git's default mode only, with no toggle (main-session decision 2). The set equals `git log -- <path>`.

### P3 Order in default mode

- Default mode drops the parent edges of a TREESAME merge (`revision.c` v2.52.0:1061-1090).
- So the match stream is not guaranteed to be a subsequence of the full-history order. The 002 order rule (`history-search.ts`, the ordered merge) would then make the view stale.
- Status: inferred from the source, not observed. Task T010 builds the order-break fixture: a kept side ref merged with `-s ours`, a side tip dated at or after the merge, and a path commit between them.

### P4 Tree listing

- `ls-tree -z -l <tree>` prints `<mode> SP <type> SP <oid> SP <%7s size> TAB <name> NUL`. The size is `-` for a tree or a gitlink (005 contract Δ3 `readBlame` step 1, builtin/ls-tree.c:233).
- The record format was verified on the reference PC during the plan design.
- Blobless clone (2026-11-25, Git 2.56.0.windows.2, a local scratch clone with `remote.origin.partialclonefilter` `blob:none`): `git --no-lazy-fetch ls-tree -z -l <old commit>` printed the size `BAD` for the missing blob and exited 0.
- Same clone: `git --no-lazy-fetch cat-file --batch-check` printed `<oid> missing` for the missing blob and `<oid> blob 6` for a present blob, and exited 0. git-cat-file(1) "BATCH OUTPUT" documents the `<object> SP missing` line.
- Decision: the listing uses `ls-tree -z` without `-l`. The selected blob's size comes from `cat-file --batch-check`, and `missing` maps to `OBJECT_MISSING` (plan.md D5). Blame from the tree (`BlameTreeFile`) uses the same size step and runs no `ls-tree -l`. A `BAD` field has no documented meaning, so the no-heuristics rule forbids its parse.

## R3 Git Extensions behavior (source read, nothing run)

- "Filter file in grid" (F, `FilterFileInGrid`): enabled for one tracked item or a non-root folder. It sets the revision grid path filter to the quoted POSIX paths, joined by spaces.
- "File history" (H, `ShowHistory`): enabled as F. It opens the file history dialog at the selected revision, without blame.
- "Show in File tree" (T, `ShowFileTree`): Diff tab only, one tracked, not deleted item, or a folder. It switches to the File tree tab and selects the file at the current line.
- Single-letter keys act only while the file list has focus and no text box has focus.
- `ResetRevisionPathFilter` uses Ctrl+Shift+H (design A4). This fact comes from the plan design, not from the pinned-source report. It is unverified (R5).
- Git Extensions can show file history docked instead of as a dialog (`UseBrowseForFileHistory`, `GitUICommands.cs:1305-1323`). This fact comes from DeepWiki and is unverified (R5).
- Git Extensions follows renames in file history by default (design J1). This fact is not in the pinned-source report, so it is unverified (R5). Arbareto differs on purpose (main-session decision 1).

## R4 Decisions

### R4.1 Path filter on the 002 search, not a new view

002 spec.md:133 plans path filters "later on the same mechanism". A view with rewritten parents is rejected. It would feed wrong parents to the 005 diff base (005 contracts/operations.md `readCommitChanges`), to the commit details, and to the 012 parent (012 FR-004).

### R4.2 Unordered merge

Any search with paths uses a flag per topology ID. Rows and the count show only at the end. The cost is no early rows. The gain is a view that never goes stale because of Git's output order (P3).

### R4.3 Raw blob for the File tree

The content read is `cat-file blob <oid>` with no `--filters`. Smudge and process drivers are repository programs (005 FR-003). The History diff shows the same stored form. A smudge-filter fixture proves that no filter runs (T021).

### R4.4 File tree as a tab in the changed-files region

The commit details stay visible (main-session decision 3). The tab reuses the existing changed-files and diff sections, so no new F6 section is needed.

### R4.5 Paths as argv items

Global `--literal-pathspecs` disables the pathspec magic and the glob meaning. `--` ends the options, so a path that starts with `-` stays a path. The total bound of 16,384 bytes keeps the argv below the Windows command-line limit of 32,767 units.

### R4.6 Keys

H, F, and T are the Git Extensions keys. Feature 013 reserves them in the `commitFileList` scope. Ctrl+Shift+H is free in `shortcuts.ts` at commit 1d1090e9.

## R5 Unverified items and their checks

| Item | Check |
|---|---|
| The order break in default mode | T010 builds the fixture. T011 records the result. |
| `GIT_ICASE_PATHSPECS` and the other `GIT_*_PATHSPECS` values from the user's environment can make `--literal-pathspecs` reads exit 128 or change matches | T010 probes each variable. T012 removes them in the environment policy when the probe confirms an effect. |
| The `revision.c` anchors for 2.55 and 2.56 | T010 checks the behavior on the selected Git and in `Ubuntu-26.04`, not the line numbers. |
| The Git Extensions facts from DeepWiki, the Ctrl+Shift+H key, and the default rename following | Behavior reference only. The mockup review (T005) shows the user each difference. |
| WebView2 delivers Ctrl+Shift+H to the page | T049 probes the raw key delivery in WP0, on the 013 T066 pattern: an app-folder copy built from this branch and a CDP `keydown` listener. The result is known before T035. T037 checks the delivery of the real action after T036. |
| The T reveal spawn cost on Windows | T047 fixed B7 with the user on 2026-11-26, before T007. After the T038 gate, T037 measures depth 1, 8, and 64, cold and warm, and checks depth 8 against B7. |
| File tree content shows stored bytes, with no `autocrlf`, `ident`, or encoding conversion | T021 fixtures with each attribute. |
| The binary step (`diff --numstat` of two trees) reads attributes from the work tree, from the index, or from neither | T021 probes it with a `.gitattributes` that differs between the work tree, the index, and the commit. |
| A packaged harness can drive an IME composition | T039 drives it through CDP `Input.imeSetComposition` with the focus on the file list, as features 012 and 013 do. No silent skip: when the harness cannot drive it, T039 stops and asks the user for a waiver. T050 runs control mutation 8 (plan.md D8) on a packaged build; a green case under the mutation stops and asks the user for a waiver. Plan.md row VI passes only with the T039 CDP IME evidence and a red mutation 8. Without both, it reads "VI not met: packaged IME unverified", and plan.md Complexity Tracking records the violation. Row VI not met blocks the 014 merge. Only the T039 CDP evidence with a red mutation 8, or a constitution amendment that the user approves, unblocks it. A waiver alone records the gap. "; user waiver recorded" appears only after a waiver exists, with its date in research.md R7. 012 and 013 use the same rule. |
| 005 `readBlame` step 1 parses the `ls-tree -l` size, which can be `BAD` in a blobless clone (P4) | Open item for feature 005. 014 does not change 005. `BlameTreeFile` replaces step 1 with the `cat-file --batch-check` size step, so Blame from the File tree does not inherit the exposure. T021 asserts it in a blobless clone. T048 records the 005 follow-up. |
| A treeless partial clone fails the tree listing of an old commit | T021 and T041 assert `OBJECT_MISSING` by the `hasPromisor` rule (plan.md D5). |
| The Working directory and Index rows above a path-filtered list stay unchanged | T032 DOM test. |

## R6 Fixture gap

The 002 large fixtures change files only in their first commit (`tests/git/history-fixtures.ts:466`, `files` only for `k === 0`). A path filter on them gives one match, so they cannot measure B1 to B3. WP2 adds:
- H200KP: 200,000 commits. Each commit changes one file in a two-level tree. A "hot" file changes every 200th commit.
- H1MP: the same at 1,000,000 commits, built on demand.

## R7 Evidence log

Tasks T011, T021, T037, T039, T040, T043, T044, T049, and T050 add `OBSERVATION` lines with the date and the versions.

### 2026-11-26: budget approval (T047)

- DECISION T047: the user approved plan.md "Budgets" B1 to B10 as proposed ("Approve all as proposed"), B7 included, with no CPU bound. spec.md SC-007 uses these values. The T038 conditions on the budgets now hold.
