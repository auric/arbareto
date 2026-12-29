# Research: Diff View Options and Comparisons

**Feature**: `specs/016-diff-options` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

All probes of R2 ran on 2026-12-10 with Git `2.56.0.windows.2` on the reference PC, in a disposable repository in local scratch, with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. They are design evidence, not tests. Tasks T006 to T008 repeat them as `OBSERVATION` lines on Git 2.55 (WSL floor) and Git 2.56.

## R1 Git Extensions reference (ideas only, GPL)

Source: DeepWiki on `gitextensions/gitextensions`, 2026-12-10. Items marked "unverified" come from summaries without the full source.

- The FileViewer whitespace modes are `None`, `Eol`, `Change`, and `AllSpace`. They pass `--ignore-space-at-eol`, `--ignore-space-change`, and `--ignore-all-space`.
- The context count defaults to 3 and passes as `--unified=<n>`. "Show entire file" passes `--unified=9000`. The step and the minimum are unverified.
- The word view passes `--word-diff=color` and parses colors. In that view, line patching is off (`SupportLinePatching` false).
- Line actions stay on under the ignore-whitespace modes (unverified: the menu visibility checks `SupportLinePatching` and the staged state only).
- Settings: `IgnoreWhitespaceKind`, `RememberIgnoreWhiteSpacePreference`, `ShowEntireFile`, `RememberShowEntireFilePreference`, `NumberOfContextLines`, `DiffDisplayAppearance`.
- The revision grid compares two selected revisions, a revision with the working directory, and a stored base commit with HEAD. `FormDiff` offers "Compare to merge base". The exact menu labels are unverified.

Decisions that differ from Git Extensions: line and hunk actions stop in every non-default view (R4); word diff uses porcelain output, not colors (R2 P2); "Show entire file" uses the 001 bound, not 9000 (R3); two commits are picked through a mark, not Ctrl+click (spec Clarifications).

## R2 Authoritative Git signals per operation

### Common argument rules

- Every diff read keeps the 001 patch options: `-p --no-textconv --no-ext-diff --no-relative --src-prefix=a/ --dst-prefix=b/ --ignore-submodules=dirty` (`src/git-service/commands.ts` `PATCH_OPTIONS`). The plumbing commands `diff-files`, `diff-index`, and `diff-tree` read only the basic diff configuration (001 research.md: `diff.context` and `diff.interHunkContext` do not change them).
- View arguments come after the patch options and before `--`:
  - Whitespace: none, `--ignore-space-at-eol`, `--ignore-space-change`, or `--ignore-all-space` (git-diff(1) diff-options).
  - Context: `--unified=<n>` and `--inter-hunk-context=0`. The second option keeps the documented default explicit.
  - Word diff: `--word-diff=porcelain` and `--word-diff-regex=[^[:space:]]+`.
- The untracked read keeps its `diff --no-index` form (`untrackedPatchArgs`). The same view arguments apply.
- The binary fact stays the numstat read without view arguments (001 T103, 005 FR-010).
- Exit codes: `diff-files`, `diff-index`, and `diff-tree` run without `--exit-code`. Exit 0 means a complete output. Any other exit is `GIT_FAILED` (001 rule). `diff --no-index` implies `--exit-code` (git-diff(1)): 0 means no difference, 1 means differences, other values are failures. The existing untracked read already handles this.

### P1 Whitespace-only change under a whitespace mode

- Fixture: line 1 `a b ` became `a  b`, a trailing space moved.
- `diff-files -p` and `--ignore-space-at-eol` print the file record and one hunk.
- `--ignore-space-change` and `--ignore-all-space` print nothing for the path. Exit 0.
- `diff-tree -p -w <c1> <c2> -- w.txt` prints nothing. Exit 0. `diff-tree --numstat -z -w` prints nothing either.
- A whitespace-only rename (`diff-tree -p -M -w`) printed the rename header with `similarity index 54%` and no hunk. A mode change with whitespace-only content printed the mode lines and no hunk. So a record can exist with zero hunks.
- Signal for spec FR-012: the numstat read without view arguments counts added or removed lines for the path, and the patch read with the view arguments (exit 0) holds no hunk for it: either no record or a record without a hunk. The state is "No changes remain when whitespace is ignored." A rename or mode record keeps its statement. The numstat read also gives the binary fact.
- `--ignore-space-at-eol` on `c1 → c2`: the context line printed the preimage bytes `a b` without the trailing space of the postimage (`od -c`). So a context line under a whitespace mode can differ from one side (R4).

### P2 Word diff porcelain

- git-diff(1) `--word-diff=porcelain`: "Use a special line-based format intended for script consumption. Added/removed/unchanged runs are printed in the usual unified diff format, starting with a `+`/`-`/` ` character at the beginning of the line and extending to the end of the line. Newlines in the input are represented by a tilde `~` on a line of its own."
- Observed on `diff-files`: the file header, the `@@` header, then runs such as ` one `, `-two`, `+TWO`, `  three`, `~`.
- A row ends at each `~` line. The fixture with `four five` / `removed line` changed to `four five six` / `added line` printed ` four five `, `-removed`, `+six`, `~`, `+added`, `  line`, `~`. The words of two input lines joined across the line end. So a row has no proven line number on either side. Decision: rows show no line numbers. Each hunk header shows its ranges (contract gap G2).
- `diff-tree -p --word-diff=porcelain` gives the same form. `-w` combines with it.

### P3 Context count

- `-U0` printed one hunk per change with zero context.
- `--unified=20000` on a 4-line file printed one hunk `@@ -1,4 +1,4 @@`.
- `git apply --cached --check` of the `-U0` patch exited 1. With `--unidiff-zero`, it exited 0 (R4).

### P4 Working tree compared with a commit

- Fixture: `w.txt` rewritten with the same bytes, so only its stat data changed.
- `diff-index -r -z --raw HEAD --` listed `w.txt` as `M` with the zero object ID on the working side. `diff-index -p` printed nothing. So the plumbing listing holds false rows.
- Porcelain `git diff --raw -z HEAD` dropped the row. But it rewrote `.git/index` although `--no-optional-locks` was set (SHA-1 of the index changed: `69b91b37` to `6ca521d4`). Porcelain also reads the UI keys. Rejected: a read must not write the index (spec FR-005).
- `-c diff.autoRefreshIndex=false` kept the false row and printed abbreviated object IDs.
- Superseded 2026-12-11: the earlier decision used a private index copy with `update-index -q --refresh` and `GIT_INDEX_FILE`. It is removed. The T008 observations of that form stay in R7 as history.
- Correction 2026-12-11: the private-index listing is not Git's own comparison. `update-index --refresh` keeps a file as modified when its size differs from the index entry, without a content check. Probe log 2026-12-11: `autocrlf=true`, a CRLF file rewritten with LF: the private listing holds `M w.txt`, and porcelain holds no record. The private refresh also runs the `post-index-change` hook and fails on unmerged entries.
- Decision (user, 2026-12-11, option C2): the three steps of contract Δ3. No private index, no `GIT_INDEX_FILE`, no index write.
- Rule source (Git v2.55.0 source): `diff-index --numstat -z` omits a modified text file where nothing changed (`diff.c:4255-4273`). For a binary file numstat prints `-` `-` without a content check (`diff.c:4213-4222`); `diff-index -p` compares the bytes and prints no section when they are equal (`diff.c:3988-3998`). Both equal the porcelain rule `diff_filespec_check_stat_unmatch` (`diff.c:7357-7394`): both sides exist, one ID is unknown, the modes are equal, and the content is equal.
- Rejected: `hash-object --stdin-paths` (finding F1). `hash-object` loads no index (`builtin/hash-object.c`). Git's own comparison converts the working file with the index loaded (`diff.c:4588`), and under an auto CRLF action Git does not convert CRLF to LF when the index blob holds CRLF (`convert.c:527-538`). Case A: a stat-only file with a CRLF blob stays listed. Case B: the commit holds LF, the index and the working file hold CRLF; the hash equals the left ID, so a real row is dropped. The C2 probes confirmed both cases (R7).
- Exit codes: each step follows the common rule. Trust: class `reads`, as the status read (`trust.ts`, 001 contract §7).

### P5 Word definition and repository content

- With `.git/info/attributes` `x.txt diff=chars` and `diff.chars.wordRegex .`, `diff-files --word-diff=porcelain` split the word `twX` into characters. So an attribute-selected driver reaches the plumbing read.
- `diff.wordRegex .` alone did not change the plumbing read (a UI key).
- An explicit `--word-diff-regex=[^[:space:]]+` overrode the driver value and gave the default output. git-diff(1): "By default, a word is a sequence of non-whitespace characters." Decision: always pass the explicit value (spec FR-015).

### P6 Two commits

- The listing reuses `commitChangesArgs(base, oid)`: `diff-tree -r -z --raw -M -l1000 <left> <right>`. The existing two-tree form takes any two commits.
- The file read reuses `commitPatchArgs` with the view arguments.
- Branch resolution: `for-each-ref --format=%(objectname)%00%(objecttype)%00%(refname) -- <full ref name>`. git-for-each-ref(1) matches a pattern "literally, in the latter case matching completely or from the beginning up to a slash", so the service keeps only the record whose `refname` equals the requested name. No record means `UNKNOWN_TARGET`. An object type other than `commit` means `UNKNOWN_TARGET`. Branch names cannot hold `*`, `?`, or `[` (git-check-ref-format(1)), so no glob meaning applies. Exit 0 means a complete listing.
- The HEAD commit comes from the 001 status snapshot (`# branch.oid`). `(initial)` means an unborn HEAD.

### P7 Range diff

- `git range-diff -h` lists `--creation-factor`, `--[no-]dual-color`, `--[no-]notes`, `--[no-]diff-merges`, `--[no-]max-memory`, `--[no-]remerge-diff`, `--[no-]left-only`, `--[no-]right-only`, and the diff output options. It offers no `-z`, no `--porcelain`, and no `--format`. Its pair lines are text for people. Decision: out of scope (contract gap G1).

### P8 Hunk actions on non-default patches

- `git apply --cached --check` of a patch from `diff-files -p --ignore-space-change` exited 1 ("patch does not apply"). The exit code is the fact; the message is not used.
- See R4 for the decision.

## R3 "Show entire file" from the 001 bound

- 001 FR-010 bounds a shown diff at 20,000 lines (`CANONICAL_DIFF_LINES`, `src/contracts/limits.ts`).
- With `--unified=20000`, a change at line k of a file of L lines shows lines `max(1, k − 20000)` to `min(L, k + 20000)`.
- For versions of at most 20,000 lines, that range is the whole file, and every change falls in one hunk.
- The 001 bound counts every printed line, file and hunk headers included (`diff-parser.ts`, contract §5). A file of 20,000 lines with one modified line prints more than 20,000 lines. So the result is the entire file only when the printed diff fits the bound. Otherwise the 001 limit text shows.
- For a version of more than 20,000 lines, one hunk holds at least 20,001 lines of that version, so the limit text always shows.
- So the value gives either the entire file or a stated limit, never a part shown as complete. It is not a guess. A context count above 20,000 adds nothing, so 20,000 is also the toolbar maximum.

## R4 Hunk and line actions need the default view

- The current actions apply the retained patch bytes of the comparison (`src/git-service/hunk-publish.ts` `admit`, `hunk-candidate.ts` `apply --cached` and `applyToContent`). They re-read no patch with fixed options.
- A whitespace-mode patch holds context lines of one side (P1) and fails `git apply` (P8).
- A `-U0` patch fails `git apply` without `--unidiff-zero` (P3).
- An entire-file patch is one hunk for all changes. "Stage hunk" then stages the whole file. That is close to the substitution that 001 FR-011 forbids.
- A word-diff patch is not a patch that `git apply` reads.
- No test proves the actions for other context counts. Decision: every hunk and line action needs the default view (spec FR-020, FR-021). The service refuses with `UNSUPPORTED_COMPARISON` reason `view-options` on a comparison that it read with a non-default view. Product question Q1 asks whether a later feature qualifies other context counts.

## R5 Where each read gate applies

| Read | Loads the index | Gate |
|---|---|---|
| Commit view diff (`diff-files`, `diff-index --cached`, `diff --no-index`) | yes | unchanged 001 gate |
| History diff, two-commit file read (`diff-tree`) | yes (005 research: `diff-tree` loads the index) | unchanged 005 gate |
| Two-commit listing (`diff-tree --raw`) | yes | 005 gate |
| Branch resolution (`for-each-ref`) | no | none |
| Working-tree listing and file read (`diff-index` on the repository index, C2 2026-12-11) | yes, and reads candidate files with the clean conversion | 001 gate (trust class `reads`); `CONFLICTED` refusal |

## R6 Contract gaps

- **G1 Range diff**: Git has no machine-readable range-diff output (P7). Arbareto offers no range diff. A later request needs an upstream format first.
- **G2 Word-diff line numbers**: porcelain word diff joins words across line ends (P2). No rule maps a row to one line number per side. Rows show no line numbers.
- **G3 `update-index --refresh` failure detail**: git-update-index(1) defines no exit code beyond success. Any non-zero exit is `GIT_FAILED`, with no further classification. Retired 2026-12-11: C2 runs no refresh.
- **G4 WSL private index**: the location of the private index copy for a WSL repository is not yet verified. Task T009 probes it before WP3. Retired 2026-12-11: C2 uses no private index. In WSL the same forms run in the distro through the wrapper `read` mode with `GIT_INDEX_FILE` unset.
- **G5 Read with a private index**: the channel sets `GIT_INDEX_FILE` only for a `mutation` policy run with a `transactionId` and an `indexFile` (`git-environment.json` `indexFileVariable`). A `read` policy run cannot name a private index, so the P4 working-tree comparison cannot run as planned. G5 blocks T022 and WP3. Options for the user:
  - A: run the private-index refresh and listing as a `mutation` policy run. No channel change. The read then waits for the repository write slot, and the refresh runs the `post-index-change` hook (P4).
  - B: add an index file to the `read` policy in `git-environment.json` and in the Rust shell channel. This changes the shell contract and needs shell work and packaged tests.
  - C: use no private index. Porcelain `git diff --raw -z -M -l1000 <commit>` gave the same four records as the private listing on a copy (T008 observation). git(1) `--no-optional-locks` stops its optional index write. No run yet checks the real index bytes for this form. It reads more user configuration than the plumbing forms, so each output option must be explicit.
  - Default, awaiting the user: none. The decision changes the read model, so the service builds no WP3 code until the user picks an option.
  - Closed 2026-12-11: the user chose option C2, a read-only listing on the repository index. It refines option C: plumbing `diff-index` replaces porcelain, with the content check of P4 (C2-diff).

## R7 Records

Tasks append `OBSERVATION` lines, user decisions, budget approvals, and review findings here, with dates.

- 2026-12-10, `/speckit-analyze` (T005, first run, inline in the dispatch that wrote the documents). Findings fixed in the documents:
  - CRITICAL (constitution VII): the budgets did not cover UI stalls. B6 now states the 001 SC-005 targets, B1 to B5 record CPU and process-tree memory, and B7 adds the Git Extensions ratio of 001 SC-015.
  - HIGH: spec FR-038 cited the 005 FR-009 shallow-parent text, which contract Δ3 excludes. FR-038 now gives the 005 FR-011 remedy for a missing side.
  - HIGH: data-model §3 reused the comparison `support` field for the block, which would hide the diff. The view is now a separate field.
  - HIGH (review before report): the "Show entire file" boundary counted file lines, not printed lines (R3 corrected); the private-index refresh runs a `post-index-change` hook and fails on unmerged entries (P4; spec FR-035 refusals added); a whitespace-only rename or mode change prints a record with no hunk (P1; FR-012 signal corrected); the 014 interplay was undecided (FR-036a added).
  - MEDIUM fixed: FR-006 log checks in T014 and T021; FR-031 placement before the destructive items; Refresh re-resolves branches (FR-033, T027).
  - Second pass: no CRITICAL or HIGH finding. Open MEDIUM: the B5 fixture name waits for T003; the user approved the budget values on 2026-12-11.
- 2026-12-10, T006 to T008, Git 2.56.0.windows.2 only, disposable repositories in local scratch, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`. The Git 2.55 (`Ubuntu-26.04`) part of T006 and T007 stayed open until the record of 2026-12-25.
  - OBSERVATION T006 P1: a whitespace-only modification prints 0 bytes, exit 0, under `--ignore-space-change` and `--ignore-all-space` for `diff-files`, `diff-index --cached`, `diff-tree`, and `diff --no-index` of two files. `--ignore-space-at-eol` and no mode print one hunk.
  - OBSERVATION T006 P1: a whitespace-only rename prints `similarity index 97%`, `rename from`, `rename to`, and no hunk. A whitespace-only mode change prints `old mode 100644`, `new mode 100755`, and no hunk. Exit 0 in both modes.
  - OBSERVATION T006 P1: the numstat read without view arguments prints `1 1 w.txt` for the whitespace-only file.
  - OBSERVATION T006 P1: `diff --no-index -- /dev/null <file>` under `--ignore-all-space` exits 1 with one hunk. `diff --no-index` of two whitespace-equal files exits 0 with no output.
  - OBSERVATION T006 P3: `--unified=0` prints 2 hunks for 2 changes in 40 lines. `--unified=20000` prints one hunk `@@ -1,40 +1,40 @@`.
  - OBSERVATION T006 P8: `git apply --cached --check` exits 1 for the `-U0` patch, 0 with `--unidiff-zero`, 1 for the `--ignore-space-change` patch, and 0 for the default patch.
  - OBSERVATION T006: `diff-files -p` and `diff-files -p --unified=3 --inter-hunk-context=0` print equal bytes (SHA-256).
  - OBSERVATION T007 P2: `diff-files --word-diff=porcelain --word-diff-regex=[^[:space:]]+` prints `@@ -1,3 +1,3 @@`, ` one `, `-two`, `+TWO`, `  three`, `~`, ` four five `, `-removed`, `+six`, `~`, `+added`, `  line`, `~`. First bytes after the `@@` line: ` `, `+`, `-`, `~` only.
  - OBSERVATION T007 P2: `diff-index --cached` and `diff-tree` print the same form (1 hunk, 3 `~` lines). `diff --no-index -- /dev/null` prints `@@ -0,0 +1 @@`, `+a b`, `~`, exit 1. `diff-tree` with `-w` and the word options prints 1 hunk.
  - OBSERVATION T007 P2 CRLF: `alpha beta` CR LF to `alpha BETA` CR LF prints ` alpha `, `-beta`, `+BETA`, ` ` CR, `~`, ` gamma` CR, `~`. The CR stays in the segment text.
  - OBSERVATION T007 P5: with the attribute `diff=chars` and `diff.chars.wordRegex .`, the read without `--word-diff-regex` prints ` tw`, `-X`, `+Y`. With the explicit regex it prints `-twX`, `+twY`, `  here`.
  - OBSERVATION T008 P4: the private copy refresh exits 0. `.git/index` SHA-256 is equal before and after. The private listing holds `D del.txt`, `A ita.txt` (intent-to-add, blob ID on the working side), `R100 old.txt new.txt`, and `M x.txt`. The real-index listing also holds the stat-only `M w.txt`. Porcelain `git diff --raw -z -M -l1000 <commit>` on a copy holds the same four records as the private listing, with abbreviated IDs.
  - OBSERVATION T008 P4: a registered `post-index-change` hook runs once on the private copy refresh.
  - OBSERVATION T008 P4: with unmerged entries, the refresh exits 1, and the private listing holds the conflicted path as `M` with the zero object ID.
  - OBSERVATION T008 P6: `refs/heads/x` and `refs/heads/x/y` cannot exist together (exit 128). With only `refs/heads/x/y`, `for-each-ref -- refs/heads/x` prints the `refs/heads/x/y` record. So the exact refname check is necessary. An annotated tag ref prints object type `tag`.
- 2026-12-10, T009 code read (the WSL probe stays open, so T009 and WP3 stay open):
  - Hunk staging keeps its private index in the Git directory, named with the `arbareto-candidate-` prefix (`hunk-candidate.ts` `ownedCandidate`). On WSL, the `candidate` walk of `wsl-files.ts` copies the index inside the distro, and the wrapper sets `GIT_INDEX_FILE` to `<directory>/.git/<index>` (`wsl-process.json`). So a WSL location exists in the code. No WSL run confirmed it for 016.
  - New gap G5: the channel sets `GIT_INDEX_FILE` only for the `mutation` environment policy with a `transactionId` and an `indexFile` (`git-environment.json` `indexFileVariable`, `git-runner.ts`). A `read` policy run cannot name a private index. The working-tree comparison needs either a `mutation` policy run for a read or a shell change (Rust, out of the service scope). This needs a design decision before T022.
- 2026-12-10, fix round 1 (static review, no gated run):
  - OBSERVATION word diff, Git 2.56.0.windows.2, local scratch: a last line without LF prints its row and then `~` LF, both as a changed line and as context, in `diff-files` and `diff-tree`. Git prints no `\ No newline` line in the porcelain form. `parseWordDiff` parses both outputs. Test T016 "a last line without LF" covers `diff-files`, `diff-index --cached`, and `diff-tree`.
  - The numstat "counts lines" rule now has one helper, `countsLines`. `parseNumstat` and `numstatRecords` both use it.
  - The `CommitFile` schema now needs `words` for a `words` view with a non-null `patch`.
- 2026-12-11, user decision (T003 part): the user approved budgets B1 to B7 of plan.md "Budgets" as stated. The user approved Q1 to Q5 and the other spec.md Clarifications defaults as stated. Q6 (gap G5) stays open; a probe is pending. The B5 fixture name is not fixed yet. The mockup review (T004) stays open.
- 2026-12-11, user decision (late batch): Q6 (gap G5) closed with option C2, the read-only listing on the repository index. Step 2 uses the C2-diff form (contract Δ3); it is a technical refinement that keeps the read-only choice and replaces `hash-object` (P4, finding F1). G3 and G4 are retired. B5 is ≤ 2.5 s for 2,000 stat-dirty files with the C2-diff method, re-measured on a quiet PC; clean repositories keep the existing B5 budget. The mockup boards M1 to M7 and their texts are approved (plan.md D9; T004 done).
- 2026-12-11, main-session decision (T003 rest): the clean B5 fixture is `PERF_L` (fixture "L": 50,000 files, 100,000 commits, 256 refs) of `tests/windows/perf-fixtures.ts`. T003 is complete.
- 2026-12-11, C2 probes (scout, local scratch), Git 2.56.0.windows.2 and Git 2.55.0 (`Ubuntu-26.04`), disposable repositories, removed after each run. Forms of contract Δ3; porcelain oracle on a `cp -a` copy. Equal results on both versions unless stated:
  - OBSERVATION C2 F1 case A (`autocrlf=true`, CRLF blob, stat-only): step 1 lists `M` with the zero ID; step 2 prints nothing; porcelain prints nothing. `hash-object` gives an ID that differs from the left ID, so it would keep the row.
  - OBSERVATION C2 F1 case B (commit LF, index and working file CRLF, stat-dirty): step 2 prints `2 2`; step 3 prints a section; porcelain lists the row. `hash-object` gives the left ID, so it would drop the row.
  - OBSERVATION C2 binary: stat-only gives `-` `-` in step 2 and no section in step 3 (dropped; porcelain empty). A same-size change gives `-` `-` and a `Binary files … differ` section (kept; porcelain lists it).
  - OBSERVATION C2 text: a stat-only file gives no step 2 record; a changed file gives its counts. Both together give only the changed file, as porcelain.
  - OBSERVATION C2 `core.bigFileThreshold`: a stat-only file above the threshold gives `-` `-` and no section (dropped; porcelain empty). A same-size change gives a section (kept). The CRLF cases A and B above the threshold give the porcelain result too. So big files give the porcelain result; the proposed gap G6 is refuted.
  - OBSERVATION C2 deleted between steps: a deleted text file gives `0 1` in step 2. A deleted empty file gives `0 0`. A deleted binary file gives `-` `-` in step 2 and a `deleted file mode` section in step 3. Every step exits 0. So the step 2 rule is "a record present means keep". A file reverted to the committed bytes between steps gives no record (dropped).
  - OBSERVATION C2 split index: `.git/index` SHA-256 and modification time are equal. Each read changes the modification time and the access time of `sharedindex.*`, but not its content (SHA-256 equal).
  - OBSERVATION C2 sparse index, plain index with a `post-index-change` hook: index SHA-256 and modification time equal; the hook marker stays empty; the sparse directory entry stays. Red control: `git status --porcelain` without `--no-optional-locks` rewrote the index and ran the hook.
  - OBSERVATION C2 `index.lock` held: the three steps exit 0, and the lock file stays.
  - OBSERVATION C2 symlinks: in the distro (real links), a stat-only link gives no step 2 record; a changed target gives `1 1` and a section. On Windows with `core.symlinks=false` (plain-file links) the result is the same. Windows real links did not run (no Developer Mode).
  - OBSERVATION C2 time, Windows, 2,000 stat-dirty files: step 1 351 to 361 ms, step 2 1,672 to 1,719 ms in 4 batches, total 2,024 to 2,078 ms; porcelain first run on a fresh copy 1,395 to 1,582 ms. Under other load (30 % CPU): total 2,301 to 5,947 ms. The index stays equal in each run.
  - Not probed: the built-in fsmonitor daemon with `diff-index`; a gitlink row with the zero working ID (T022 needs a rule for the 005 submodule fact `new`).
- 2026-12-11, C2 plan code read (T009 confirms it): the status read takes `trust.gate(…, "reads")` (`status.ts`). Class `reads` holds `filter.<driver>.clean`, `filter.<driver>.process`, and a command-valued `core.fsmonitor`. A boolean `core.fsmonitor` is no program (`trust.ts`). The hunk-staging reasons `executable-monitor` and `unqualified-monitor` guard index writes only (`eligibility.ts`).
- 2026-12-11, C2 probes part 2 (T008 rest, scout, local scratch), same Git versions and method:
  - OBSERVATION C2 FIFO (distro): step 1 lists the path with the zero ID. Steps 2 and 3 exit 128 for the whole batch. Porcelain lists the row with the zero ID.
  - OBSERVATION C2 unreadable file (`chmod 000` in the distro; a handle without sharing on Windows): steps 2 and 3 exit 128, also for a single path. Porcelain lists the row with the zero ID.
  - OBSERVATION C2 LF in a path (distro): steps 2 and 3 take the path as an argument. The step 3 header is C-quoted: `diff --git "a/c\nd.txt" "b/c\nd.txt"`.
  - OBSERVATION C2 unmerged path: step 1 lists `M` with the zero working ID. Git prints no `U` record. A modify/delete conflict whose working file equals the commit gives `M` with the zero ID in step 1, empty steps 2 and 3, and no porcelain row.
  - OBSERVATION C2 command `core.fsmonitor`: the hook runs once for each `diff-index` process (steps 1, 2, and 3). The index stays equal.
  - OBSERVATION C2 `core.fsmonitor=true` (Git for Windows 2.56): the steps start the fsmonitor daemon (`fsmonitor--daemon status` exits 1 before and 0 after). No step writes the index. `fsmonitor--daemon stop` exits 0.
  - OBSERVATION C2 gitlink: a new submodule commit checked out but not staged gives `:160000 160000 <commit> <zero> M` in step 1, `1 1` in step 2, and `Subproject commit` lines in step 3. A staged new commit gives the index ID in step 1. A staged new commit with the old commit checked out again gives `M` with the zero ID in step 1, empty steps 2 and 3, and a porcelain row. So a gitlink cannot be a step 2 candidate.
  - OBSERVATION C2 a dirty submodule only, and untracked files only: step 1 prints nothing.
- 2026-12-11, main-session decisions for T022:
  - 1. One file that Git cannot compare (a FIFO, an unreadable or a locked file) does not fail the listing. On a non-zero exit of step 2 or step 3, the read splits the path batch in halves and runs each half again, down to single paths. A single path that still exits non-zero stays listed without a check ("every unknown stays listed"). The read runs at most 2n - 1 steps for n paths. A step 1 failure stays `GIT_FAILED`. Deadline and Cancel stop the read as before. The rule uses exit codes only, so it also works on WSL.
  - 2. Unmerged entries: the `CONFLICTED` refusal from the status snapshot stays. Git lists an unmerged path as `M` with the zero ID, not as a `U` record (spec.md Clarifications and edge cases corrected). Corrected 2026-12-25: the listing can also hold `A` (T008 record below).
  - 3. `core.fsmonitor=true`: the read starts the fsmonitor daemon, as the status read does. The read does not refuse.
  - 4. LF in a path: the step 3 header is C-quoted, and the section name parse (`sectionNames`) unquotes it.
  - 5. Gitlink: a mode 160000 record is never a step 2 candidate. In the 005 submodule request, a zero working ID gives `new: "head"`, and another ID gives `new: <id>`.
- 2026-12-20, B1 to B7 not verified in 0.1.8: 016 shipped in 0.1.8 (merge 70ab2f0e), but `tests/windows/diff-options-perf.test.ts` does not exist. No B1 to B7 run and no waiver exist for 016. The 0.1.8 release record lists perf waivers only for 001, 008, 010, and 012 to 015. T032 has Target 0.1.9 (user decision 2026-12-20). The WSL check (T033, T036) is also not verified in 0.1.8. Update 2026-12-24: the perf file exists (262164e5). It has no run against an app.
- 2026-12-20, post-release review (orchestrator default 2026-12-20). Report in local scratch review-0118/016-019-020.md; the late commit e0bb7500 also in local scratch review-0118/026-late.md.
  - Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 016 files (merge 70ab2f0e, post-merge 5ec477c7, late gate fix e0bb7500). Static review, no runs.
  - Verdict: ship. Counts for 016: must-fix 0, should-fix 0, nit 0, suspicions 2 (T039 from review-0118/016-019-020.md, T040 from review-0118/026-late.md). The late commit e0bb7500 (toolbar in the diff header, first-diff worker wait) has no finding.
  - Verify-fixed, early review 2026-12-10: should-fix 1 (word diff, last line without LF) fixed; should-fix 2 (two numstat copies) fixed; nit 3 (`CommitFile` words refine) fixed; nits 4 to 6 are documents only and were not checked. Gap G5 no longer blocks: the working-tree compare ships on the repository index.
  - Not read: the test bodies, the regenerated JSON schemas, the `Workbench.tsx` wiring, `ComparisonPane.tsx` after line 120, `WordRows.tsx`, `comparison.ts`, `CommitDetails.tsx`, the 016 contract documents, and the src-tauri Rust bodies. T034 stays open (Target: 0.1.9).
- 2026-12-20, follow-up review (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-A.md.
  - Scope: the 016 parts that the first review did not read: `WordRows.tsx`, all of `ComparisonPane.tsx`, the `comparison.ts` diff and its v0.1.8 lines 480-640, the `CommitDetails.tsx` diff (it holds only a 024 change), and the 016 `Workbench.tsx` wiring. Static review, no runs.
  - Verdict: ship stays (already shipped); S1 is a 0.1.9 first item. Counts for 016: must-fix 0, should-fix 1 (S1, T041), nit 0, suspicions 0.
  - Checked with no defect: `view` is part of `RetainedComparison`, so a default-view comparison is never reused for a word view. `whitespaceOnly` uses the numstat `lines`. The word path reads only `hunks[].bytes`. `WordRows.tsx` marks use text and screen-reader words, not color alone. Swap shows only for two commits, and Close moves focus first.
  - Still not read: the test bodies, the regenerated JSON schemas, the 016 contract documents, and the src-tauri Rust bodies. T034 stays open (Target: 0.1.9).
- T009, code read 2026-12-24: the status read takes `trust.gate(…, "reads")` (`status.ts`). Class `reads` holds `filter.<driver>.clean`, `filter.<driver>.process`, and a command in `core.fsmonitor`. A boolean `core.fsmonitor` is no program (`trust.ts`).
- 2026-12-25, T006 and T007 on Git 2.55.0 (`Ubuntu-26.04`), the same probe script, disposable repositories, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`. No Git difference from 2.56.0.windows.2.
  - T006 P1 confirmed: 0 bytes for a whitespace-only modification in the four read forms; one hunk with no mode and with `--ignore-space-at-eol`; the rename header without a hunk; the numstat `1 1 w.txt`; and both `--no-index` results.
  - T006 P1 confirmed: a whitespace-only mode change prints `old mode 100644`, `new mode 100755`, an `index` line, and no hunk. The first run gave no header: `git add -A` read mode 100644 again from the Linux file. A run with `chmod +x` gave the header.
  - T006 P3 confirmed: 2 hunks for `--unified=0`, and one hunk `@@ -1,40 +1,40 @@` for `--unified=20000`.
  - T006 P8 confirmed: `git apply --cached --check` exits 1, 0 with `--unidiff-zero`, 1 for the `--ignore-space-change` patch, and 0 for the default patch.
  - T006 confirmed: the default view and `--unified=3 --inter-hunk-context=0` print equal bytes.
  - T007 P2 confirmed: the same word rows, first bytes, hunk counts, and `~` counts in the four read forms and with `-w`.
  - T007 P2 CRLF confirmed: the CR stays in the segment text.
  - T007 P5 confirmed: the attribute `wordRegex` applies without the explicit regex, and the explicit regex replaces it.
- 2026-12-25, T008, probes of unmerged entries and of the `core.fsmonitor` run count with the forms of contract Δ3, on Git 2.56.0.windows.2 and Git 2.55.0 (`Ubuntu-26.04`). Both versions give equal results.
  - OBSERVATION T008 unmerged, three stages (both sides changed): step 1 gives `M` with the zero working ID, step 2 gives `4 0`, and step 3 gives one section. No step prints an unmerged record.
  - OBSERVATION T008 unmerged, changed in `HEAD` and deleted on the other side: step 1 gives `M` with the zero ID. Steps 2 and 3 print nothing, and porcelain lists no row.
  - OBSERVATION T008 unmerged, deleted in `HEAD` and changed on the other side: step 1 gives `A` with mode 000000 and two zero IDs, step 2 gives `1 0`, and step 3 gives one section. So an unmerged path is not always `M`.
  - OBSERVATION T008 unmerged: every step exits 0, and the index SHA-256 stays equal.
  - OBSERVATION T008 `core.fsmonitor` command: the hook runs once for each `diff-index` process of steps 1, 2, and 3, also with 3 paths, and also when the index holds the fsmonitor extension. The hook gets version 2, and the index SHA-256 stays equal.
- 2026-12-25, formal review of the 016 code on 9019e8c3 (T034). It read the parts that the two reviews of 2026-12-20 did not. Verdict: pass, nothing blocks the release.
- 2026-12-25, T031, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251: 7 pass, 0 fail. The runs at 150% and 225% text gave 1 pass each.
  - Windows contrast theme: unverified. The forced-colors case is the CDP emulation.
- 2026-12-25, T036, WSL run of `tests/wsl` on c50c1e81, `Ubuntu-26.04`, Git 2.55.0: 44 files, 535 pass, 8 skip, 1 fail. `diff-options-wsl` (T033) gave 13 pass. The 005 file `inspection-wsl` gave 47 pass and 1 skip.
- 2026-12-25, T036, the fail: Q11 of `workbench-wsl-branches` held an old expectation. 9f2c8ee7 repairs it, and the file then gave 12 pass, 0 fail. `src` did not change between the two commits.
- 2026-12-25, T036, the 8 skips. `history-wsl`: no fixture of 200,000 commits, and no distro state for the empty `LOCPATH` case. `identity-order`: it needs two test distros. `inspection-wsl`: F15 long shadow paths, capability `windows-path-rules`. `registration`: 2 cases need a distro Git below 2.55. `revert-facts`: the distro has no ACL tools and no Git LFS.
- 2026-12-25, T036, the run was not alone on the host. Six DOM test files of other worktrees ran beside it between 18:10 and 18:30. No Sandbox run started during it.
- 2026-12-26, T032, quiet PC, app copy `381ff44a26b4…` of 7f713d73, medians of 10. B1 More context lines: cold 190.3 ms, warm 171.8 ms. B1 Ignore all whitespace: cold 197.1 ms, warm 176.2 ms. The budget is 150 ms, so B1 is missed.
- 2026-12-26, T032, same run. B3 Word diff: cold 772 ms, warm 743.4 ms against 300 ms, so B3 is missed. B2 is met: cold 245.6 ms, warm 212.5 ms. B4 is met: cold 204.7 ms, warm 201.5 ms.
- 2026-12-26, T032, same run. B5 is met: clean L cold 218 ms, warm 209.3 ms against 1,323.8 ms. Stat-dirty: cold 2,205.7 ms, warm 2,121.9 ms against 2,500 ms. B6 is met: the longest task took 92 ms. B7 did not run.
- 2026-12-26, T035, app copy `381ff44a26b4…` of 7f713d73, Windows Sandbox build 26100.10251. The Sandbox times do not count as budgets. The next records name each file.
- 2026-12-26, T035, 001 files. `app-start-packaged` 20 pass, `typed-text-packaged` 2 pass, `text-scale-packaged` 1 pass at 100%, 150%, and 225% text. No skip.
- 2026-12-26, T035, 004 `workbench-packaged`: 6 pass without live input, and 17 pass with live input. The only skip is N5, because the Sandbox has another shell user. N5 is green on the host (1 pass).
- 2026-12-26, T035, 004 `submodule-tree-packaged`, in parts. The fixtures, Q30, and both SC-018 cases: 4 pass, then the job reached its time limit. T164 (1) to (9): 7 pass. T164 (10) at 225% text: 1 pass. SC-019: 2 pass on the quiet PC.
- 2026-12-26, T035, 004 `submodule-update-packaged`. The case with 20 submodules is green (1 pass) after a test repair (03e65329). The test did not open References in a narrow window. The case with 100 submodules has no result: no run reached its end.
- 2026-12-26, T035, 005 `inspection-packaged`: 21 pass, 2 skip. Q11 needs the own shell user, and it is green on the host (1 pass). FR-028 needs a volume without a Recycle Bin.
- 2026-12-26, T035, 008 `revert-packaged`: 7 pass, 5 skip. The 150% and 225% cases are green in their own runs. Not run: the full volume, the read-only volume, and WSL.
- 2026-12-26, T035, 012 `history-revert-packaged`: 14 pass, 3 skip. The 150%, 225%, and contrast theme cases are green in their own runs.
- 2026-12-26, T035, T031 file: 7 pass, 0 fail, 2 skip. The 150% and 225% cases are green in their own runs. The T032 file ran on the quiet PC (records above).
- 2026-12-26, T035, T031 file, an earlier run gave 6 pass and 1 fail. The D4 case took no frame sample, so it had nothing to compare. The same case is green in the next Sandbox run and in two host runs. The cause of the empty sample is not known.
- 2026-12-26, Real Windows contrast theme, app copy `381ff44a26b4…`, Windows Sandbox: 9 pass, 2 skip, 0 fail. The access cases of 016, 017, 018, 020, and 026 measured 70 texts, each at least 4.5:1. A test copy replaced the emulated schemes with the real theme. The two skips are the text sizes of 017.
