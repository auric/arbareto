# Research: File History and File Tree

**Feature**: `specs/014-file-history-tree` | **Date**: 2026-11-25

The facts below come from the plan design of 2026-11-25, the Git Extensions research, and the Arbareto facts report (local scratch). The Git probes were read-only runs on a development clone of this repository with 645 merges. This document did not run them again. Task T010 repeats the items that the plan relies on.

## R1 Versions

- Git for Windows 2.56.0.windows.2 on the reference PC. The Git floor stays 2.55.0. WSL tests use `Ubuntu-26.04` with Git 2.55.
- Git source anchors: `revision.c` at v2.52.0. The anchors for 2.55 and 2.56 are unverified (R5).
- Git Extensions: `gitextensions/gitextensions` at commit 063b76ce32344b15f38190bbefe0c0d5d26c6bee (GPL-3.0). Read for behavior only. No code is copied.

## R2 Git probe facts (2026-11-25, Git 2.56.0.windows.2)

### P1 `--follow`

- `git rev-list --follow -- <renamed file>` gave 0 rows. With a revision, `rev-list --follow` exits 129 and prints its usage, on Git 2.56.0.windows.2 and on Git 2.55.0 (T011, R7). `git log --follow -- <same file>` gave 2 rows.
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
- Status 2026-11-26 (T011, R7): observed. On the order-break fixture, the default-mode stream is not a subsequence of the full order. This holds with and without a commit-graph, on Git 2.56.0.windows.2 and on Git 2.55.0 in `Ubuntu-26.04`.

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

H, F, and T are the Git Extensions keys. Feature 013 reserves them in the `commitFileList` scope. Ctrl+Shift+H is free in `shortcuts.ts` at commits 1d1090e9 and 2cb01a04.

## R5 Unverified items and their checks

| Item | Check |
|---|---|
| The order break in default mode | T010 builds the fixture. T011 records the result. Observed on 2026-11-26 (R7). |
| `GIT_ICASE_PATHSPECS` and the other `GIT_*_PATHSPECS` values from the user's environment can make `--literal-pathspecs` reads exit 128 or change matches | T010 probes each variable. T012 removes them in the environment policy when the probe confirms an effect. T011 on 2026-11-26: `GIT_ICASE_PATHSPECS=1` and `GIT_GLOB_PATHSPECS=1` make the read exit 128 (R7). T012 removes all four variables. |
| The `revision.c` anchors for 2.55 and 2.56 | T010 checks the behavior on the selected Git and in `Ubuntu-26.04`, not the line numbers. T011 on 2026-11-26: both versions give the same P1 to P3 results (R7). |
| The Git Extensions facts from DeepWiki, the Ctrl+Shift+H key, and the default rename following | Behavior reference only. The mockup review (T005) shows the user each difference. |
| WebView2 delivers Ctrl+Shift+H to the page | T049 probes the raw key delivery in WP0, on the 013 T066 pattern: an app-folder copy built from this branch and a CDP `keydown` listener. The result is known before T035. Done on 2026-12-03: the key arrives through CDP; real keyboard input stays unverified (R7 T049). T037 checks the delivery of the real action after T036. |
| The T reveal spawn cost on Windows | T047 fixed B7 with the user on 2026-11-26, before T007. After the T038 gate, T037 measures depth 1, 8, and 64, cold and warm, and checks depth 8 against B7. |
| File tree content shows stored bytes, with no `autocrlf`, `ident`, or encoding conversion | T021 fixtures with each attribute. |
| The binary step (`diff --numstat` of two trees) reads attributes from the work tree, from the index, or from neither | T021 probes it with a `.gitattributes` that differs between the work tree, the index, and the commit. Observed on 2026-11-28: only the work tree (R7). |
| The 005 blame accepts a link as Blame from the tree (spec FR-027 default) | T021 probes it and prints `OBSERVATION T021`. Observed on 2026-11-28: the 005 blame accepts a link (R7, spec.md FR-027). |
| A product source passes a `GIT_*_PATHSPECS` variable into the distro | The shell sets `WSLENV` empty (`src-tauri/src/wsl.rs:132-142`). T051 probes for another source. Without one, T051 records that in R7 and closes with no change. Closed 2026-12-11 by T051 (R7): no gap, no code change. |
| On the non-editable file list, an IME composition starts no composition, and H, F, and T arrive with `isComposing` false (constitution 4.1.0 VI) | T039 records it through CDP `Input.imeSetComposition` with the focus on a file row, on the 012 T045 pattern (012 research R7 "T045 IME record under constitution 4.1.0 VI"). The record cites the engine source that disables the IME for a non-editable focus. No IME guard and no control mutation apply (plan.md D8 item 8). No silent skip: when the harness cannot take the record, T039 stops and asks the user. Without the record, plan.md row VI reads "VI not met: packaged IME unverified", and plan.md Complexity Tracking records the violation. Row VI not met blocks the 014 merge. Take the record again when the WebView2 major version changes. Verified 2026-12-12 on app copy c4, WebView2 158 (R7 "2026-12-12: packaged records on app copy c4"); row VI passes. |
| Ctrl+Shift+H in the editable message filter field does nothing during an IME composition (constitution 4.1.0 VI, full rule for an editable target) | T035 adds a guard that ignores the key while `isComposing` is true, test-first in the T031 DOM test. T053 records a real composition in the field through CDP `Input.imeSetComposition` and runs control mutation 9 (plan.md D8), which drops the guard and must turn the packaged case red. No silent skip: when the harness cannot drive the composition, T053 stops and asks the user. The 002 Ctrl+Shift+B handler (`shortcuts.ts:120`) has the same gap; 014 does not change it. |
| 005 `readBlame` step 1 parses the `ls-tree -l` size, which can be `BAD` in a blobless clone (P4) | Open item for feature 005. 014 does not change 005. `BlameTreeFile` replaces step 1 with the `cat-file --batch-check` size step, so Blame from the File tree does not inherit the exposure. T021 asserts it in a blobless clone. T048 records the 005 follow-up. Closed 2026-12-10 by 005 T137: step 1 runs `ls-tree -z` without `-l`, and `cat-file --batch-check` gives the size. |
| A treeless partial clone fails the tree listing of an old commit | T021 and T041 assert `OBJECT_MISSING` by the `hasPromisor` rule (plan.md D5). |
| The Working directory and Index rows above a path-filtered list stay unchanged | T032 DOM test. |

## R6 Fixture gap

The 002 large fixtures change files only in their first commit (`tests/git/history-fixtures.ts:466`, `files` only for `k === 0`). A path filter on them gives one match, so they cannot measure B1 to B3. WP2 adds:
- H200KP: 200,000 commits. Each commit changes one file in a two-level tree. A "hot" file changes every 200th commit.
- H1MP: the same at 1,000,000 commits, built on demand.

## R7 Evidence log

Tasks T011, T021, T037, T039, T040, T043, T044, T049, T050, T051, and T053 add `OBSERVATION` lines with the date and the versions.

### 2026-12-21: Host Text size runs (T056)

- User-attended runs on the host. User decision 2026-12-21: "Run K12–K14 on your PC".
- Host: Windows 11 build 10.0.26300, WebView2 159.0.4402.72, 120 DPI. `devicePixelRatio` was 1.25, and the window inner size was 1280×800.
- Code: worktree l3 at 9f67fa66. `tests/windows` is unchanged since 19d84d53. The source `ORIGIN` lines name worktree l3.
- App copy: built from 19d84d53, `arbareto.exe` SHA-256 4d126ed10df1cf7f7b6295d6bbcb9c60e56df0bf11fd49d66580863f1a1477df. Every app `ORIGIN` line names this copy.
- The 001 T422 case printed `text-scale registry=150 css=1.5` and `registry=225 css=2.25`. So the app applies the Windows Text size on the host. This answers the first step of T056 for the host.
- `history-path-packaged.test.ts` "SC-008 at text size 150%" and "225%": 1 pass, 0 fail each. `RECORD T039 history path SC-008 150%: text-scale registry=150 css=1.5` and `RECORD T039 history path SC-008 225%: text-scale registry=225 css=2.25`.
- `file-tree-packaged.test.ts` "SC-008 at text size 150%" and "225%": 1 pass, 0 fail each. `RECORD T039 file tree SC-008 150%: text-scale registry=150 css=1.5` and `RECORD T039 file tree SC-008 225%: text-scale registry=225 css=2.25`.
- Not run: the real Windows contrast theme check. T056 stays open for it.
- Logs in local scratch `s150` and `s225`.

### 2026-12-20: post-release review (T042, T063)

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, read only, no runs. 014 commits read: 165dbe6d (lazy name decode, row keys on demand), 0b7778dd (union memory), 35879245 and 130da9db (path search step, filter layout on demand), 3e02352b and b2803c4a (reveal target), and c85293ec (focus on a too-large root).
- Not read: a1191027 (T062 exact folder byte count in `src/git-service/commit-tree.ts`, T072 decode loop) and 9528a3af (T067 widths). A path listing of the 014 files over v0.1.7..v0.1.8 shows both, and no report in local scratch `review-0118` names them. The WP7 and WP8 test files are outside the scope.
- Verdict: ship. Counts: 0 must-fix, 0 should-fix, 2 nits, 0 suspicions. 014 nit: `rowIndex` in `TreeBrowser.tsx` is a linear scan. Each render runs it three times over the whole row list, about 300,000 compares at 100,000 rows. No miss is measured. Task T077 holds it.
- Checked with no defect: `commit-tree.ts` resets `tPath` and `tabClosed` on `reset`, on a non-tree tab, and on a reveal limit. Lazy `nameOf` decodes only the shown rows and the selection. The early return in `step` is safe, because `childOf` is set only with a `pending` entry. The two-pass `union` result equals the old one. `lanes` grows only with the requested pages. The late-commit part read 165dbe6d and 0b7778dd with no finding.
- Verify-fixed: the report holds no early 2026-12-10 review item for 014.
- Earlier reviewer runs without a tracked record (local scratch `analyze-0118/reviews-found.md`, transcript only): the 2026-12-16 review of trunk 52c25570..1c128b06 gave no must-fix finding, one should-fix suspicion, and two nice-to-have items. Task T076 cites "a reviewer finding of 2026-12-16". No report file holds the scope or the unverified claims of these runs.
- Reports in local scratch `review-0118/013-015.md` and `review-0118/026-late.md`.

### 2026-12-20: follow-up review (T042, T063)

- Scope: `git show a1191027 -- src src-tauri` (`src/frontend/state/commit-tree.ts`, `src/frontend/state/history-view.ts`, `src/git-service/commit-tree.ts`) and `git show 9528a3af -- src src-tauri` (`HistoryFilter.tsx`, `HistoryList.tsx`, `file-tools-text.ts`, `SettingsView.tsx`). Neither commit changes src-tauri. Static review, no runs.
- Verdict: ship. 014 counts: must-fix 0, should-fix 0, nit 0, suspicions 0. The whole listed scope was read.
- Checked with no defect: the fixed 36 bytes of `folderBytes` match the record keys, and `tests/git/commit-tree-bytes.test.ts` compares the count with `encodedBytes`. The `bytesOf` loop gives the same bytes as before. `--text-scale` is defined and set. The filter parents get `min-w-0`, and the author column keeps `truncate`.
- Not checked: the rendered layout at 225% text (no app run). Still not read: the WP7 and WP8 test files (T042). T063 waits for the T069 and T070 heap cases and T059 to T061.
- Report in local scratch review-0118/followup-C.md.

### 2026-12-16 and 2026-12-17: 0.1.8 gates G1 (freeze #3 and freeze #4) (T039, T040, T065)

- Build: freeze #3 6660f454, app copy `arbareto.exe` SHA-256 229d62ca… The gate results give only this prefix and no WebView2 or Git version. G1 found no `ORIGIN` mismatch.
- T039 `tests/windows/history-path-packaged.test.ts`: 8 pass, 2 skip (text scale 150% and 225%), 1.1 min. `tests/windows/file-tree-packaged.test.ts`: 7 pass, 2 skip (text scale 150% and 225%), 0.9 min. `h200kp-build`: 1 pass.
- OBSERVATION T040 (`file-tree-perf.test.ts`, 1 pass, 1 fail): 1k root: B5 cold root 76.5 ms, folder 64.4 ms; warm medians 111.0 ms and 61.9 ms (budget 300 ms); peak memory +4.5 MiB (budget 64 MiB). 100k root, waived measures: B8 content cold 419.4 ms (budget 318.2 ms), warm median 381.4 ms (budget 312.1 ms); B8 peak memory 161.8 MiB to 228.5 MiB; B6 peak memory 339.1 MiB to 555.0 MiB (budget 64 MiB). 100k root, must be green: B6 time cold 591.6 ms, warm median 628.2 ms (budget 1000 ms); B10 held +29.4 MiB (budget 64 MiB).
- OBSERVATION T040 (`history-path-perf-paths`, 1 pass for B4 Cancel, 4 fail): H200KP without a commit-graph: waived B1 cold 2152 ms against 2097.2 ms; warm medians F 1849.6 ms, H 1882.2 ms (budget 2093.8 ms); view added F 72.1 MiB, H 114.0 MiB (budget 128 MiB). H200KP with a commit-graph: B1 cold 1317.2 ms (budget 1368.6 ms); warm medians F 1086.4 ms, H 1096.1 ms (budget 1378.3 ms); F memory 92.0 MiB; B1 H view added 131.5 MiB against 128 MiB (new red). H1MP without a commit-graph, waived B2: cold F 10840.3 ms against 9895.6 ms; warm F 10161.5 ms, H 10150.9 ms against 9926.2 ms; memory F 48.6 MiB, H 48.0 MiB, B3 61.9 MiB. H1MP with a commit-graph, waived B2: cold F 6855.1 ms against 5738.6 ms; warm F 6042.2 ms, H 6105.1 ms against 5804.1 ms; memory F 75.8 MiB, H 111.1 MiB, B3 70.6 MiB.
- The H200KP memory red: tasks.md T065 holds the cause and the fix (commit cbca410f, a base per target). On the gate app copy with that commit, the view added 23.2 MiB to 83.5 MiB for all 10 targets (budget 128 MiB).
- Gate status: freeze #3 (6660f454) gate found the H200KP B1 H memory red (fixed in cbca410f); freeze #4 (31bb570b) gate G1 (app copy e9c7500d…, 2026-12-18) found no new 014 red. `history-path-packaged.test.ts` 8 pass, 2 skip; `file-tree-packaged.test.ts` 7 pass, 2 skip; `h200kp-build` 1 pass. `file-tree-perf.test.ts` 0 pass, 2 fail, waived measures only (plan.md "Budgets"): 1k root B5 peak memory 72.4 MiB in run 9; 100k root B8 content cold 461.6 ms (budget 317.2 ms), warm median 372.5 ms (budget 309.8 ms), B8 and B6 peak memory. The must-be-green measures held: B5 times, B6 cold 592.9 ms and warm median 619.3 ms (budget 1000 ms), B10 held +31.0 MiB (budget 64 MiB). `history-path-perf-paths` 1 pass, 4 fail, waived measures only: H200KP B1 F cold 2128.1 ms against 2101.5 ms without a commit-graph and 1404.4 ms against 1381.1 ms with one; H1MP B2 time. The H200KP B1 memory passes: view added 73.8 MiB to 93.0 MiB (budget 128 MiB), so the cbca410f fix holds.

### 2026-12-12: packaged records on app copy c4 (T039, T040, T050)

- Build: app copy c4, `arbareto.exe` SHA-256 c35a6c7677c32bf7e75d20401a00c0333acdde574caf7308bdc021afe13a5e75, built from 14cd41d6. WebView2 `Edg/158.0.4370.61`, Bun 1.4.5. Windows 11 Pro 10.0.26300 x64, text scale 100%. Logs: the 0.1.7 gate G1 in local scratch.
- Every app `ORIGIN` line names app copy c4. Every source `ORIGIN` line names the l3 checkout at 14cd41d6. The four test files below are equal at 14cd41d6 and at the release merge 6ba59e39. `src`, `src-tauri`, `package.json`, and `bun.lock` are also equal.
- T039 `tests/windows/history-path-packaged.test.ts`: 8 pass, 2 skip, 0 fail. The skips are the 150% and 225% text-size cases (user waiver 2026-12-11).
- T039 `tests/windows/file-tree-packaged.test.ts`: 7 pass, 2 skip, 0 fail. The skips are the 150% and 225% text-size cases (same waiver).
- The passing cases cover H, F, and T by key and by the row menu (right click, Shift+F10, the Menu key), the chip and Ctrl+Shift+H, the sticky file, the rename notice, the File tree keys, the reveal, Blame, the polite live region of the Path missing notice, and 4.5:1 contrast in Dark, Light, and forced colors.
- OBSERVATION T039: F with `Input.imeSetComposition` on "a.txt, modified": composition events []; keydown key="f" keyCode=70 isComposing=false, target the row.
- OBSERVATION T039: H with `Input.imeSetComposition` on "a.txt, modified": composition events []; keydown key="h" keyCode=72 isComposing=false, target the row.
- OBSERVATION T039: T with `Input.imeSetComposition` on "a.txt, modified": composition events []; keydown key="t" keyCode=84 isComposing=false, target the row.
- OBSERVATION T039: Windows contrast theme: unverified. The forced-colors case is the CDP emulation.
- Engine source: 012 research.md R7 "T045 IME record under constitution 4.1.0 VI". Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`, and `input_method_win_base.cc` answers no `WM_IME_REQUEST` for it. That record used WebView2 158, the same major version.
- OBSERVATION T050: IME record meets VI 4.1.0. On the non-editable file row, no composition event occurs; H, F, and T arrive with `isComposing` false; the record names WebView2 `Edg/158.0.4370.61` and cites the engine source above. No control mutation runs (plan.md D8 item 8).
- T040 `tests/windows/file-tree-perf.test.ts`: 0 pass, 2 fail. T040 `tests/windows/history-path-perf.test.ts` with the H1MP and H200KP fixtures: B4 passed (Cancel to the canceled reply at most 79.5 ms, no Git process 5 s later); the B1 and B2 cases failed. Each run prints the CPU per process and the process-tree memory split by the 002 rule.
- OBSERVATION T040: B1 on H200KP: times pass (cold 2062.2 ms against 2125.3 ms without a commit-graph, 1263.7 ms against 1384 ms with one); memory 219.8 MiB to 264.3 MiB against 128 MiB.
- OBSERVATION T040: B2 on H1MP: F cold 12003 ms against 10156.1 ms without a commit-graph and 7787.6 ms against 5782.8 ms with one; memory 485.8 MiB to 530.6 MiB. B3: 373.4 MiB and 448.8 MiB. B9 passed in every H1MP case.
- B2 speed work 2026-12-15: The scratch bench has the H1MP shape: 1,000,000 rows, file d17/f31.txt with 977 matches and 474,309 reduced edges, folder d17 with 31,264 matches. On the file set, the filter lane layout takes about 1.1 s of the 1.3 s `SearchMerge.endStream`. `ReducedGraph.step` takes about 0.2 s, and the flag scan and edge links about 0.1 s. Fix 1 (commit 35879245): `step` reads the parent range in the topology CSR and skips rows with nothing pending. `endStream` goes from 1298-1391 ms to 1250-1325 ms on the file set, and from 301-332 ms to 248-264 ms on the folder set. Fix 2: `SearchMerge.cells` lays out only the requested settled matches. `endStream` then takes 145-190 ms on the file set and 78-106 ms on the folder set. The first `cells(0, 50)` takes 270-299 ms on the file set and 1 ms on the folder set. The last page after it takes 959-1024 ms and 146-185 ms. Default set by the main session 2026-12-15 under the user's on-demand layout decision, approved by the user 2026-12-16: in filter mode, `lanes` is the most lanes over the matches laid out so far. It never shrinks (FR-016), as in normal mode during a load. Example on the folder set: the first page gives 14 lanes, and the full layout gives 24. The graph column can widen while the user scrolls. Remaining B2 time miss waived to 0.1.9 (user decision 2026-12-15). The 0.1.9 options: the numeric-ID layout, the lane map for rows with more than 64 parents (a scratch trial cut the eager file-set `endStream` from about 1.3 s to about 0.7 s), and the renderer work.
- OBSERVATION T040: B5: root cold 69.7 ms, folder cold 57.8 ms (budget 300 ms); run 7 added 64.9 MiB (budget 64 MiB). B6: root of 100,000 entries cold 888.7 ms (budget 1 s); memory 238.1 MiB in the cold run and 499 MiB to 711 MiB in the gate summary. B8: content cold 677.1 ms against 321 ms (Git median 162.6 ms). B10: 490.5 MiB (budget 64 MiB).
- Every miss above has a user waiver for 0.1.7 (plan.md "Budgets", Release 0.1.7). Task T054 holds the fixes. T037 measures B7, so these runs do not.

### 2026-12-12 and 2026-12-13: Ctrl+Shift+H in the message filter field (T053)

- Part 1, guard: `src/frontend/keyboard/shortcuts.ts:91` returns no action while `isComposing` is true. It is the only `isComposing` guard on the Ctrl+Shift+H path. `tests/contracts/shortcuts-014.test.ts` covers it ("… while an IME composition runs in the filter field").
- Part 2, CDP record on app copy c4 (2026-12-12, G1, `history-path-packaged.test.ts` case "T053, FR-033, constitution VI"): pass.
- OBSERVATION T053: WebView2 `Edg/158.0.4370.61`, app SHA-256 c35a6c7677c32bf7e75d20401a00c0333acdde574caf7308bdc021afe13a5e75: during the composition: compositionstart, compositionupdate, keydown "Control", "Shift", and "h" each with isComposing=true, three keyup; chip "File: a.txt"; at the end: compositionupdate, compositionend; after: keydown "Control", "Shift", and "h" each with isComposing=false, three keyup.
- Part 3, control mutation 9 (2026-12-13), logs in local scratch `v017-m9`:
  - Source: `git archive 14cd41d6` into a scratch folder. `src`, `src-tauri`, `package.json`, and `bun.lock` equal the c4 source. The test file and `installed-app.ts` equal 6ba59e39.
  - Mutation: the guard `if (e.isComposing || e.getModifierState("AltGraph"))` became `if (e.getModifierState("AltGraph"))`.
  - Build: the c4 steps (Tauri CLI 2.13.0, Bun 1.4.5, `bun install --frozen-lockfile`, `bun run build:service`, the `package` cargo line). The archive has no `.git`, so a build-only stand-in answered the two `build.rs` Git calls with 14cd41d6 and a dirty mark. It answered no other call.
  - Mutated app, `arbareto.exe` SHA-256 3cfe5f903b879cf068bd258a4aec2b2cc369014085412da4bf1bd26dafe88ae2: red at `history-path-packaged.test.ts:501`. Expected `chipDuring` "File: a.txt", received null. The composition started, so the guard caused the red.
  - OBSERVATION T053 (mutated): during the composition, Control, Shift, and h arrive with isComposing=true; chip null.
  - Unmutated rebuild of the same scratch copy, `arbareto.exe` SHA-256 bf05f72b520d74fb9553ad1225ae071803191d4f2dbe7c465b6d9c0dc7894ff3: green, 1 pass, 0 fail. Its OBSERVATION T053 equals the c4 record, with chip "File: a.txt".
  - App c4 in the same session: green, 1 pass, 0 fail.
  - `git diff --exit-code -- src/frontend/keyboard/shortcuts.ts` exit 0 in the release worktree and in l3. The scratch copy is deleted. No `arbareto.exe` stayed after the runs.

### 2026-12-11: 0.1.8 plan decisions (T068)

- Source: the 0.1.8 speed and memory plan of 2026-12-11 (local scratch). It reads the code at 14cd41d6, the T040 logs, and read-only probes of 2026-12-11.
- F5: the code does not show the root cause of the History memory rise. The service keeps typed arrays (`history-topology.ts`, `history-search.ts`). The renderer keeps an 8 MiB page cache (`state/history-view.ts`). The T040 log has no split of the base. So T069 and T071 measure first.
- F6: the memory cases count their own instrument. `watchIpc` calls `Network.enable` with default buffers (`tests/windows/cdp.ts`), and CDP then keeps reply bodies in the renderer. The 014 cases get replies of 8 MiB and 5.6 MB. The share of this buffer in the T040 renderer numbers is unverified. T069 adds the instrument control.
- F7: each 64 KiB Git stdout chunk costs the service about four allocations of 64 to 87 KiB (`transport.ts`, `session.ts`, `native-runner.ts`). T061 targets this garbage. Its gain is an estimate, unverified before T063.
- User decision 2026-12-11: B10 counts the held memory after a forced garbage collection, not the peak. Each run records the peak apart.
- User decision 2026-12-11: the History memory of B1 to B3 is measured within the same session, before the first search.
  - User decision 2026-12-16: the B1 to B3 memory base is the complete History in the same session.
- Open: C6, the windowed folder (plan U4). The user decides after T065.
- DECISION (main session, 2026-12-11, delegated): the B10 held-after-GC rule applies to the renderer only. The service and the shell are counted by the existing 002 private-bytes peak and recorded apart. Neither can force a garbage collection in the packaged build: `src-tauri/src/env_sanitize.rs` removes `BUN_INSPECT` and `BUN_JSC_*` (plan.md "Budget rules").
- DECISION (main session, 2026-12-11, delegated): the sampler commit d0405b81 gets a review and merges before T069. Its CDP buffer bounds (32 MiB and 16 MiB, commit subject) are the instrument control. FACT: its 001 task line uses T426, and 001 tasks.md on this branch already has another T426, so the merge needs a new ID.
- DECISION (main session, 2026-12-11, delegated): the 001 contract §1 and §6 change for the binary `output` frame is 001 tasks.md T430. It is done before T061.

### 2026-12-11: WSL `GIT_*_PATHSPECS` probe (T051)

- Probe: local scratch `t051-probe.ts` started the real wrapper text from `src/contracts/wsl-process.json` as `wsl.rs` `environment` does (`WSL_UTF8=1`, empty `WSLENV`). The Windows parent set `GIT_ICASE_PATHSPECS=1` and `GIT_GLOB_PATHSPECS=1`.
- Host: Ubuntu 26.04.1 LTS, Git 2.55.0, kernel 6.18.58.1-microsoft-standard-WSL2.
- OBSERVATION T051: in the product launch, `search` mode, and `read` mode, the wrapper child sees `GIT_LITERAL_PATHSPECS`, `GIT_GLOB_PATHSPECS`, `GIT_NOGLOB_PATHSPECS`, and `GIT_ICASE_PATHSPECS` all unset.
- OBSERVATION T051 (positive control): with `WSLENV=GIT_ICASE_PATHSPECS:GIT_GLOB_PATHSPECS`, the same child sees both set to 1.
- OBSERVATION T051: no distro file sets any of the four variables. The probe read `/etc/environment`, `environment.d`, `profile`, `profile.d`, `bash.bashrc`, `~/.profile`, `~/.bashrc`, `~/.config/environment.d`, `/etc/wsl.conf`, and the systemd user manager.
- OBSERVATION T051: a value set in those sources does not reach Git. `/etc/environment` puts `/snap/bin` in `PATH`, but the child `PATH` does not hold it. User-manager variables do not reach the child. `wsl.exe --exec /bin/sh -c` starts dash as a non-login, non-interactive shell, which reads no profile.
- Result: step 2a. No product source passes a variable into the distro. No gap, no code change. T051 closes with no code.
- RESOLVED (for T041 and SC-009, user decision 2026-12-14): the WSL suite covers only the route-specific cases. Native T014 and T021 cover the route-independent cases: the 100,000-entry and byte limits, deadlines and Cancel, synthetic output streams, the non-UTF-8 name, the filter fixtures, and the attribute probes. SC-009 needs none of them in WSL.

### 2026-12-11: T042 review round

- Scope (review note): the 014 code commits 753b28b9, 99ada997, 13e1335f, 96ed6e6d, 6801ac5e, 947932aa, 4014915e, 18158359, and 167386ad, at a18e372f. Read only, no test runs. Skills: `ponytail-review` (no lean finding) and `web-design-guidelines`.
- FINDING 1 (must fix): T, F, and H broke on folder rows when the file list was grouped by extension or status (013 order). Cause: `folderBytes` read the path from `key.slice(2)`, but a grouped folder key is `g:<value>/d:<base64>`, so `atob` threw or gave wrong bytes. Fix: 2d1b3422 puts the path bytes on the folder row and makes a group row refuse; d0b1ed90 adds the text "This row is a group, not a path." Closed.
- FINDING 2 (should fix): a path filter over the byte bounds (contract Δ3: 4,096 bytes per path, 16,384 in total) showed the message-text length error. Cause: the renderer checked only the count of 32. Fix: 2d1b3422 checks the UTF-8 byte limits before the send; d0b1ed90 adds tests for the per-path limit and the rename notice limit. Closed.
- FINDING 3 (should fix): File tree notices were not in a live region, and the content view showed no text while it loaded (SC-008). Fix: 2d1b3422 puts the notices and the failure line in a `role="status"` region (`TreeBrowser.tsx`). Partly closed: `TreeFileView.tsx` still shows no loading text.
- FINDING 4 (nice to have): the "reload once" guard read the notice text kind, so a replaced notice allowed a second reload (FR-030). Fix: 2d1b3422 gives the reload its own flag. Closed.
- UNVERIFIED: `scheduleRead` for `readTree` and `readTreeFile` uses a fixed selection key; a supersede across repositories was not checked.
- UNVERIFIED: `TreeFileView` splits content on LF only; the last row of a file with a final LF was not checked against `countLines`.
- Checked with no finding: the argv (`--literal-pathspecs`, no `--follow`, no `--filters` in the content read), `GIT_*_PATHSPECS` removed from every policy (the WSL wrapper gap stays T051), path checks before any Git process, the unordered merge, the tree service bounds, the renderer recovery, and the keyboard model. Closed 2026-12-11 by T051 (R7).
- Later 014 fix, not reviewed: 4e8163be. The File tree takes the focus once per request. A pending tree read keeps the revealed path, so two fast commit steps still reveal it.
- History fixes on the same trunk, outside this review: bf8e0461 (a load that ends during a row read starts the next read), 9a2dc2a3 (a row read that ends with a time limit or a short result serves the requested window), and 671780bf (End selects the last commit during a row read; a failed `OUTPUT_LIMIT` shows the stale notice with Refresh). bf8e0461 names 015 T060 and T066; the other two name 015. No review round is recorded for them.
- Not covered: the WP7 and WP8 diff. T042 stays open.
- Part 2 (2026-12-13, local scratch `014-T042-part2.md`): it read `git diff a18e372f fa555840 -- src` (2d1b3422, d0b1ed90, 4e8163be, 68b80eaa, and the 015 History hunks) and the changed contract tests. Verdict: no must-fix finding; findings 1 to 4 are fixed, each with a test that fails without the fix. New: A (content pane live region and `aria-busy`, T057), D (no test for `reloaded` in the reveal-depth chain, T058), and nit B (focus rule for a too-large root on a commit step, a user question; user decision 2026-12-14, T073). The two part 1 suspicions stay unverified. The product code review passed; the WP7 and WP8 test-file review moves to 0.1.8, and T042 stays open.

### 2026-12-03: Ctrl+Shift+H delivery through CDP (T049)

- Build (gated, with the full-run lock): HEAD 575514b5. `bun install --frozen-lockfile`, `bun run build:service`, and `bun run package` exit 0. The build changed no tracked file. No installer ran.
- The app-folder copy under `%LOCALAPPDATA%` (`arbareto-014-p1`) holds `arbareto.exe` SHA-256 da9721ae3ee03fdf37960853baac8eb1044ef9bda37fc3991efa60f4aea5ed1e and `arbareto-git.exe` SHA-256 66ad4746fc66b29d638a2121e183620655e58239ebd057f7d28fbf1a756caf10. The `ORIGIN` line and the CIM `ExecutablePath` name the copy.
- Method: the 013 T066 pattern (013 research.md R8 "2026-11-30: probe P7"). The copy ran alone, with `ARBARETO_PROFILE_ROOT` in local scratch `t049` and no `ARBARETO_LIVE_INPUT`. A capture `keydown` listener on `window` recorded each event. CDP `Input.dispatchKeyEvent` sent `rawKeyDown` for Control and Shift, `rawKeyDown` and `keyUp` for H, then `keyUp` for Shift and Control. Each event set `windowsVirtualKeyCode` and `nativeVirtualKeyCode` (winuser.h). No OS input and no UIA call ran. The probe removed the listener and ended the app Job. No `arbareto.exe` or `arbareto-git.exe` stayed.
- OBSERVATION T049: Ctrl+Shift+H: keydown, `key` H, `code` KeyH, `ctrlKey` and `shiftKey`, no `altKey` or `metaKey`, `repeat` false, `isTrusted` true, `isComposing` false. App 0.1.5, WebView2 `Edg/158.0.4370.45`, Windows 10.0.26300, Bun 1.4.4.
- `key`, `code`, the modifier flags, and `repeat` repeat the CDP parameters. Only the arrival is an observation.
- Result: the CDP path is verified. Real keyboard input stays unverified, as in 013 T066. T037 checks the real action in the packaged build.
- The uninstall entry and the installed `arbareto.exe` SHA-256 (cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106) stayed unchanged.

### 2026-11-29: post-merge check of the 012 merge 46bd9e60

- Host: Windows 11 Pro 10.0.26300 with Git 2.56.0.windows.2 and Bun 1.4.4. HEAD 46bd9e60. Each test run started through the test gate. Logs in local scratch.
- `bun run typecheck`: no diagnostic. `bun run export:schemas --check`: "Schema files are current".
- Groups test (`bun test ./tests/contracts/groups.test.ts`): 1 pass, 0 fail.
- Targeted run, one `bun test` call with 22 files: 435 pass, 2 skip, 0 fail, 437 tests, 1,342 s. All 46 distinct ORIGIN lines point into the l3 worktree.
- The 22 files: `tests/contracts/pathspec-name.test.ts`, `inspection-blame.test.tsx`, `inspection-history.test.tsx`, `history-view.test.tsx`; `tests/git/blame.test.ts`, `commit-changes.test.ts`, `commit-tree.test.ts`, `history-path.test.ts`, `history-path-argv.test.ts`, `history-path-facts.test.ts`, `history-revert-facts.test.ts`, `history-revert-files.test.ts`, `history-revert-lines.test.ts`, `history-revert-races.test.ts`, `history-revert-refusal.test.ts`, `history-revert-reset.test.ts`, `comparison.test.ts`, `multi-stage.test.ts`, `resolve.test.ts`, `submodule-open.test.ts`, `git-runner.test.ts`, `revert-files.test.ts`.
- Control (005 T131): without the Windows path check in `readCommitFile`, `tests/git/commit-changes.test.ts` gave 18 pass, 1 fail. The failed case is "contract Windows path names": the refused names reached Git (4 reads, `MALFORMED_GIT_OUTPUT` and `GIT_FAILED`). The source file equals HEAD again.
- Rule owner: 005 Δ3 "Windows path names" (005 research.md R19) now owns the Windows path rule of `readCommitFile` and of the 005 `readBlame` sources. The merge removed the 014 copy of the check in `readCommitFile`. The 005 check stays, and it runs before the trust gate. 014 contract Δ3 cites the 005 rule.
- DECISION 2026-11-29 (main session): this targeted check stands for the merge 46bd9e60, as the 2026-11-28 step-0 decision did for 2cb01a04. T020 and T025 stay ticked. The next full `bun run test:git` runs at the WP6 verification.

### 2026-11-29: Windows path names in the renderer (U1)

- Fact: the renderer has no host-OS fact. `location.kind` is `native` or `wsl`, and the handshake gives `platformScope` and `osBuild`, but no host OS.
- DEFAULT 2026-11-29 (main session; accepted by the user 2026-12-01): H and F stay available for every row path that is valid UTF-8. On a Windows host without a WSL route, the service refusal is the answer: `searchHistory` gives `UNSUPPORTED_FILTER_TEXT` reason `path`, and `readTreeFile` and `BlameTreeFile` give reason `path`. The renderer shows that refusal. It never infers the host from `location.kind` or `osBuild` (spec FR-005, plan.md D2, data-model §1, T031).

### 2026-11-29: WP1 and WP4 verification records (T009, T027)

- Source: the WP1 logs in local scratch and the body of commit 753b28b9 (2026-11-26 10:36). Host: Windows 11 Pro with Git 2.56.0.windows.2 and Bun 1.4.4. All ORIGIN lines in the logs point into the l3 worktree.
- T009: `bun run test:contracts` 7286 pass, 37 skip, 0 fail, 7323 tests across 147 files (10:32). `bun run test:fast` 149 files: parallel step 7381 tests and serial step 109 tests, both exit 0, 0 fail (10:35). `bun run build` green (09:57). `cargo check` green (10:21).
- T009 control: the `paths` maximum 33 in `envelope.ts`. The three contract files gave 1243 pass, 2 fail: the 33-paths case of `history-path-contract.test.ts` and the vector `invalid/history-path-33.json`. Restored: 1245 pass, 0 fail.
- T009 gap: the WP1 logs hold no `bun run typecheck` and no `bun run export:schemas --check` run. Both ran on 2026-11-29 at HEAD 46bd9e60: typecheck exit 0, and "Schema files are current" with exit 0.
- T027: `cargo test` 693 pass, 0 fail, 16 ignored (10:21). `cargo check` and `bun run build` as T009.
- T027 control: without the `read_tree` grant in `capabilities/main.json`, `cargo test` gave 692 pass, 1 fail: `ipc::tests::each_contract_operation_has_its_handler_and_its_grant` ("grant of readTree").
- Order note: the build log (09:57) comes before the last Rust edit (the red Rust run at 09:56, the green one at 10:17). No log ties the build to the committed tree. No `src-tauri` file changed after 753b28b9.

### 2026-11-28: WP3 full verification (T020, T025)

- Host: Windows 11 Pro 10.0.26300 with Git 2.56.0.windows.2 and Bun 1.4.4. HEAD 8d1143a8. `ARBARETO_PERF_CACHE` named the house perf cache. Each run started through the test gate, with no other test run on the host.
- `bun run test:contracts`: 7381 pass, 37 skip, 0 fail, 7418 tests across 152 files, 745 s. All 170 distinct ORIGIN lines point into the l3 worktree.
- `bun run test:git`: 3224 pass, 14 skip, 0 fail, 3238 tests across 159 files, 13,782 s. All 111 distinct ORIGIN lines point into the l3 worktree.

### 2026-11-28: path names on Git for Windows (WP3 review)

- Host: Windows 11 Pro 10.0.26300 with Git 2.56.0.windows.2 and Bun 1.4.4. The probe built each tree with `git mktree` in local scratch and ran the 014 argv (`blameNumstatArgs`, 005 `blame`, `ls-tree -l`) with `--literal-pathspecs`.
- Finding: Git for Windows reads `\` in a pathspec as a directory separator, even with `--literal-pathspecs`. It resolves `..`, a drive-prefixed name, and an absolute name against the disk.
- Source (git-for-windows v2.56.0.windows.2, read in the 2026-11-28 security audit): `is_dir_sep` (git-compat-util.h:149) takes `/` and `\`. `win32_has_dos_drive_prefix` (compat/win32/path-utils.c:7) takes a nonzero ASCII byte and `:`, or one UTF-8 character of up to 3 bytes and `:`. An absolute name goes `prefix_path_gently` → `abspath_part_inside_repo` → `strbuf_realpath` → `CreateFileW` before Git refuses it, so a UNC name can make the PC contact a server. The audit proved the UNC part from the source only, with no network probe.
- Rule: contracts/operations.md Δ3 "Path names" and Δ9, in `src/contracts/pathspec-name.ts` (`windowsPathspecRefusal`). On a native Windows route, `readTreeFile`, every `readBlame` source, and 005 `readCommitFile` refuse such a path with reason `path` before any Git process that names it. The rule refuses only Git's own separator and drive-prefix forms, and empty, `.`, and `..` components, so a name such as `aux.c` still reads. The WSL route keeps the Linux rule (`repoPathRefusal`), because Linux Git takes `\` as a name byte.
- A binary blob named `x\..\other` beside a text file `other`: `diff --numstat` printed `1 0 other`, and `blame` printed `filename other`. Git read the text file, not the entry.
- A blob named `sub\b`, or `x\..\nothere`: `diff --numstat` printed nothing and exited 0, and `blame` exited 128 with "no such path". Before the fix, an empty numstat output meant text.
- A name `..`, or `x\..\..\y.exe`: `diff --numstat`, `blame`, and `ls-tree -l` exited 128 with "outside repository".
- Path search (the 2026-11-28 analyze, probe in local scratch): `rev-list --literal-pathspecs ... -- 'x\..\other'` returned the history of `other`. So `searchHistory` takes the same rule on a native Windows route (contract Δ3 `searchHistory`, T014).
- An absolute name that names the repository folder: `diff --numstat` printed `1 0 other`. An absolute name that names another local folder: exit 128. Git resolved both on disk.

### 2026-11-28: File tree fact gate (T021)

- Host: Windows 11 Pro 10.0.26300 with Git 2.56.0.windows.2 and Bun 1.4.4 (`tests/git/commit-tree.test.ts`, "fact gate").
- Finding (a): the binary step (`blameNumstatArgs`) reads the `binary` attribute only from the work-tree `.gitattributes`. An index-only or a commit-only `.gitattributes` leaves the file text. Plan.md D5 records the closed check.
- Finding (b): the existing 005 `readBlame` accepts a link at a commit and blames its target text. So `BlameTreeFile` keeps the 005 outcome for a link (spec FR-027). No main-session decision is needed.

```text
OBSERVATION T021: binary step attribute source=none binary=false git=git version 2.56.0.windows.2 os=win32
OBSERVATION T021: binary step attribute source=worktree binary=true git=git version 2.56.0.windows.2 os=win32
OBSERVATION T021: binary step attribute source=index binary=false git=git version 2.56.0.windows.2 os=win32
OBSERVATION T021: binary step attribute source=commit binary=false git=git version 2.56.0.windows.2 os=win32
OBSERVATION T021: 005 readBlame on a link state=succeeded code=none reason=none content="a.txt" git=git version 2.56.0.windows.2 os=win32
```

### 2026-11-28: WP0 closure and task order (T001, T002, T006, T048)

- T001: done at commit c80fcf8f. The analyze fixes of b44b2c95, 605784a4, and d56fa3eb revised the documents.
- T006: the analyze run at 2cb01a04 found the HIGH item H1 (the `reveal` input check) and MEDIUM and LOW items. The 2026-11-28 revisions fix them. That run came before the T002 notes. Analyze reads only the 014 documents, so the T002 notes do not change its result.
- T002: all 15 notes are in place: 8 in 002 `spec.md`, and 7 in 002 `contracts/operations.md` and `data-model.md`.
- DECISION 2026-11-28 (main session): the renderer sends `reveal` only when the shared contract check `repoPathRefusal` gives null. Otherwise the tree opens at the root with the "Path missing" text. An `INVALID_REQUEST` answer is a defect and shows the tree failure state with no retry (data-model §8).
- Order deviation: WP1 and WP2 (T007 to T020) ran before T002 and T006 closed. Neither task changes a contract or a code file.
- DEFERRAL T048: R5, contract "Contract gaps", and plan.md "Open items" hold the 005 follow-up note. The report to the user is still open. T048 blocks no task.
- DECISION 2026-11-28 (main session): no separate full run runs before T021. The WP2 full-run evidence (T020) stands for WP2. WP3 step 0 checks the 012 merge. The full `bun run test:git` runs once at the WP3 end (T025).

### 2026-11-26: budget approval (T047)

- DECISION T047: the user approved plan.md "Budgets" B1 to B10 as proposed ("Approve all as proposed"), B7 included, with no CPU bound. spec.md SC-007 uses these values. The T038 conditions on the budgets now hold.

### 2026-11-26: path filter facts (T010, T011)

- Hosts: Windows 11 Pro 10.0.26300 with Git 2.56.0.windows.2 and Bun 1.4.4 (`tests/git/history-path-facts.test.ts`, T010 lines). `Ubuntu-26.04` with Git 2.55.0 (`tests/wsl/history-path-facts.test.ts`, T011 lines). A `match=false` line is a finding.
- Finding (a): the order break is real on both hosts. T014 also keeps a synthetic reversed-order stream case, so control mutation 1 does not depend on one Git version.
- Finding (b): `GIT_ICASE_PATHSPECS=1` and `GIT_GLOB_PATHSPECS=1` make the `--literal-pathspecs` read exit 128 on both hosts. `GIT_NOGLOB_PATHSPECS=1` and `GIT_LITERAL_PATHSPECS=0` show no effect. T012 adds all four to the remove list of every policy.
- Finding (c): with a revision, `rev-list --follow` exits 129 on both hosts. R2 P1 records 0 rows for its form. The decision of P1 does not change. The other P1 to P3 facts hold.

```text
OBSERVATION T010: a_order-break_no-commit-graph_full_order expected=["S3","T","M","S2","S1","A","R"] observed=["S3","T","M","S2","S1","A","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: a_order-break_no-commit-graph_path_stream expected="record" observed=["S1","T","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: a_order-break_no-commit-graph_stream_is_a_subsequence_of_the_full_order expected=false observed=false match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: a_order-break_commit-graph_full_order expected=["S3","T","M","S2","S1","A","R"] observed=["S3","T","M","S2","S1","A","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: a_order-break_commit-graph_path_stream expected="record" observed=["S1","T","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: a_order-break_commit-graph_stream_is_a_subsequence_of_the_full_order expected=false observed=false match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_A.txt_without_a_variable expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_A.txt_with_GIT_ICASE_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":128,"set":null} match=false git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_A.txt_with_GIT_GLOB_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":128,"set":null} match=false git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_A.txt_with_GIT_NOGLOB_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_A.txt_with_GIT_LITERAL_PATHSPECS=0 expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_a*b[1].txt_without_a_variable expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_a*b[1].txt_with_GIT_ICASE_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":128,"set":null} match=false git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_a*b[1].txt_with_GIT_GLOB_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":128,"set":null} match=false git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_a*b[1].txt_with_GIT_NOGLOB_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: b_a*b[1].txt_with_GIT_LITERAL_PATHSPECS=0 expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_rev-list_--_g.txt expected={"exit":0,"rows":["edit-g","rename"]} observed={"exit":0,"rows":["edit-g","rename"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_rev-list_--follow_--_g.txt_gives_no_row expected={"exit":0,"rows":[]} observed={"exit":129,"rows":null} match=false git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_log_--follow_--_g.txt_crosses_the_rename expected={"exit":0,"rows":["edit-g","rename","edit-f","add-f"]} observed={"exit":0,"rows":["edit-g","rename","edit-f","add-f"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_log_--follow_with_2_paths expected={"exit":128,"rows":null} observed={"exit":128,"rows":null} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_-c_log.follow=true_rev-list_ignores_the_setting expected={"exit":0,"rows":["edit-g","rename"]} observed={"exit":0,"rows":["edit-g","rename"]} match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P1_log_--follow_--parents_names_a_parent_outside_the_output expected=true observed=true match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P2_default_mode expected=["S","B"] observed=["S","B"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P2_--full-history expected=["X","S","B"] observed=["X","S","B"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P2_--simplify-merges expected=["S","B"] observed=["S","B"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P3_default_mode_from_main_skips_the_side expected=["T","R"] observed=["T","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T010: c_P3_--full-history_from_main_reaches_the_side expected=["T","M","S1","R"] observed=["T","M","S1","R"] match=true git=2.56.0.windows.2 os=win32
OBSERVATION T011: a_order-break_no-commit-graph_full_order expected=["S3","T","M","S2","S1","A","R"] observed=["S3","T","M","S2","S1","A","R"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: a_order-break_no-commit-graph_path_stream expected="record" observed=["S1","T","R"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: a_order-break_no-commit-graph_stream_is_a_subsequence_of_the_full_order expected=false observed=false match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: a_order-break_commit-graph_full_order expected=["S3","T","M","S2","S1","A","R"] observed=["S3","T","M","S2","S1","A","R"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: a_order-break_commit-graph_path_stream expected="record" observed=["S1","T","R"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: a_order-break_commit-graph_stream_is_a_subsequence_of_the_full_order expected=false observed=false match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_A.txt_without_a_variable expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_A.txt_with_GIT_ICASE_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":128,"set":null} match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_A.txt_with_GIT_GLOB_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":128,"set":null} match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_A.txt_with_GIT_NOGLOB_PATHSPECS=1 expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_A.txt_with_GIT_LITERAL_PATHSPECS=0 expected={"exit":0,"set":["upper"]} observed={"exit":0,"set":["upper"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_a*b[1].txt_without_a_variable expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_a*b[1].txt_with_GIT_ICASE_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":128,"set":null} match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_a*b[1].txt_with_GIT_GLOB_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":128,"set":null} match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_a*b[1].txt_with_GIT_NOGLOB_PATHSPECS=1 expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: b_a*b[1].txt_with_GIT_LITERAL_PATHSPECS=0 expected={"exit":0,"set":["star"]} observed={"exit":0,"set":["star"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_rev-list_--_g.txt expected={"exit":0,"rows":["edit-g","rename"]} observed={"exit":0,"rows":["edit-g","rename"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_rev-list_--follow_--_g.txt_gives_no_row expected={"exit":0,"rows":[]} observed={"exit":129,"rows":null} match=false git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_log_--follow_--_g.txt_crosses_the_rename expected={"exit":0,"rows":["edit-g","rename","edit-f","add-f"]} observed={"exit":0,"rows":["edit-g","rename","edit-f","add-f"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_log_--follow_with_2_paths expected={"exit":128,"rows":null} observed={"exit":128,"rows":null} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_-c_log.follow=true_rev-list_ignores_the_setting expected={"exit":0,"rows":["edit-g","rename"]} observed={"exit":0,"rows":["edit-g","rename"]} match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P1_log_--follow_--parents_names_a_parent_outside_the_output expected=true observed=true match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P2_default_mode expected=["S","B"] observed=["S","B"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P2_--full-history expected=["X","S","B"] observed=["X","S","B"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P2_--simplify-merges expected=["S","B"] observed=["S","B"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P3_default_mode_from_main_skips_the_side expected=["T","R"] observed=["T","R"] match=true git=2.55.0@Ubuntu-26.04
OBSERVATION T011: c_P3_--full-history_from_main_reaches_the_side expected=["T","M","S1","R"] observed=["T","M","S1","R"] match=true git=2.55.0@Ubuntu-26.04
```
