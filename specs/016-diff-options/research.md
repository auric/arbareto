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
- Decision: copy the index to a private file. Run `update-index -q --refresh` with `GIT_INDEX_FILE` set to the copy. Then run `diff-index -r -z --raw -M -l1000 --ignore-submodules=dirty <commit> --` on the copy. Observed against `HEAD`, with `w.txt` stat-only and `x.txt` really modified: the private listing held only `x.txt`; the real index listing held `w.txt` (false row) and `x.txt`. `.git/index` kept its SHA-1 (`661374ce` in the first run).
- The refresh of the private copy ran a `post-index-change` hook (the hook wrote its log line). `-c core.hooksPath=/dev/null` stopped it, but that bypasses a hook, which constitution I forbids. Decision: refuse the comparison in each case where hunk staging refuses its index write (`hunk-publish.ts` lines 52 to 61: split index, sparse index, `index-change-hook`, `executable-monitor`, `unqualified-monitor`), before any Git process.
- With unmerged entries (a conflicted merge), `update-index -q --refresh` exited 1 and the private listing still showed the conflicted path as `M` with the zero object ID. Decision: refuse with `CONFLICTED` while the status snapshot holds unmerged entries, as `revert.ts` does. Any non-zero refresh exit is then `GIT_FAILED`.
- The file read uses the same private index: `diff-index` with the patch options, the view arguments, `-M -l1000`, `<commit> -- <paths>`.
- Exit codes: `update-index -q --refresh` exit 0 means the refresh ran (git-update-index(1): `-q` continues when entries need an update). Any other exit is `GIT_FAILED`. The listing follows the common rule.
- The refresh hashes stat-dirty files, so a clean filter can run. The read follows the trust rule of the 001 status read and waits behind the 001 read gate (spec FR-003). Task T009 confirms the trust check and the WSL location of the private index (contract gap G4).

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
| Working-tree listing and file read (private index, `update-index --refresh`, `diff-index`) | yes, hashes files, and writes the private index | 001 gate, the status-read trust rule, and the hunk-staging index-write refusals |

## R6 Contract gaps

- **G1 Range diff**: Git has no machine-readable range-diff output (P7). Arbareto offers no range diff. A later request needs an upstream format first.
- **G2 Word-diff line numbers**: porcelain word diff joins words across line ends (P2). No rule maps a row to one line number per side. Rows show no line numbers.
- **G3 `update-index --refresh` failure detail**: git-update-index(1) defines no exit code beyond success. Any non-zero exit is `GIT_FAILED`, with no further classification.
- **G4 WSL private index**: the location of the private index copy for a WSL repository is not yet verified. Task T009 probes it before WP3.
- **G5 Read with a private index**: the channel sets `GIT_INDEX_FILE` only for a `mutation` policy run with a `transactionId` and an `indexFile` (`git-environment.json` `indexFileVariable`). A `read` policy run cannot name a private index, so the P4 working-tree comparison cannot run as planned. G5 blocks T022 and WP3. Options for the user:
  - A: run the private-index refresh and listing as a `mutation` policy run. No channel change. The read then waits for the repository write slot, and the refresh runs the `post-index-change` hook (P4).
  - B: add an index file to the `read` policy in `git-environment.json` and in the Rust shell channel. This changes the shell contract and needs shell work and packaged tests.
  - C: use no private index. Porcelain `git diff --raw -z -M -l1000 <commit>` gave the same four records as the private listing on a copy (T008 observation). git(1) `--no-optional-locks` stops its optional index write. No run yet checks the real index bytes for this form. It reads more user configuration than the plumbing forms, so each output option must be explicit.
  - Default, awaiting the user: none. The decision changes the read model, so the service builds no WP3 code until the user picks an option.

## R7 Records

Tasks append `OBSERVATION` lines, user decisions, budget approvals, and review findings here, with dates.

- 2026-12-10, `/speckit-analyze` (T005, first run, inline in the dispatch that wrote the documents). Findings fixed in the documents:
  - CRITICAL (constitution VII): the budgets did not cover UI stalls. B6 now states the 001 SC-005 targets, B1 to B5 record CPU and process-tree memory, and B7 adds the Git Extensions ratio of 001 SC-015.
  - HIGH: spec FR-038 cited the 005 FR-009 shallow-parent text, which contract Δ3 excludes. FR-038 now gives the 005 FR-011 remedy for a missing side.
  - HIGH: data-model §3 reused the comparison `support` field for the block, which would hide the diff. The view is now a separate field.
  - HIGH (review before report): the "Show entire file" boundary counted file lines, not printed lines (R3 corrected); the private-index refresh runs a `post-index-change` hook and fails on unmerged entries (P4; spec FR-035 refusals added); a whitespace-only rename or mode change prints a record with no hunk (P1; FR-012 signal corrected); the 014 interplay was undecided (FR-036a added).
  - MEDIUM fixed: FR-006 log checks in T014 and T021; FR-031 placement before the destructive items; Refresh re-resolves branches (FR-033, T027).
  - Second pass: no CRITICAL or HIGH finding. Open MEDIUM: the B5 fixture name waits for T003; the budget values wait for the user.
- 2026-12-10, T006 to T008, Git 2.56.0.windows.2 only, disposable repositories in local scratch, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`. The Git 2.55 (`Ubuntu-26.04`) part of T006 and T007 stays open.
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
