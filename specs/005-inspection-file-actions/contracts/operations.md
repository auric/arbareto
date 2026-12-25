# Operation Contract Deltas: History Inspection and Commit View File Actions

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and to the 002, 003, and 004 deltas (`specs/00n-*/contracts/operations.md`). "001 §n", "002 Δn", "003 Δn", and "004 Δn" name those sections. Every rule that no delta replaces stays in force.

## Δ1 Transport (001 §1)

- New renderer operations: `readCommitChanges`, `readCommitFile`, `readBlame`, `readIgnoreFile`, `previewIgnore`, `openSubmodule`. Each has one Tauri command and one zod schema.
- `openSubmodule` is native-first, as `openWorktree` (004 Δ1).
- `reviewWorkbench` gains the actions `delete` and `ignore-save`. The 004 action `ignore` goes.
- `revealPath` gains `folder`. `readBranches` entries gain `upstreamPresent`. `readRefs` entries gain `nameBytes` for a name that is not valid UTF-8.
- New private requests: `fileDelete`, `fileReplace`, and `shadow`. `fileAppend` goes.
- Keep explicit range checks in Rust (001 §1).

## Δ2 Envelope (001 §2)

- `readCommitChanges`, `readCommitFile`, `readBlame`, `readIgnoreFile`, and `previewIgnore` carry `repositoryId` and `repositoryGeneration`. `openSubmodule` carries `repositoryId` of the parent.
- Generation rule: `readCommitChanges` gives `REPOSITORY_CHANGED` at acceptance when `repositoryGeneration` is not the workspace generation, as `openHistory` does. `readCommitFile` and `readBlame` with `{changesId, fileId}`, `{blameId, line}`, or `{blameId}` do not check it, because their retained listing or result names commit IDs, and these survive a generation change as 001 History pages do. `readBlame` with `{snapshotId, entryId}` checks it through the snapshot (001 §9).
- `MUTATIONS` keeps `runWorkbench`. No new mutation operation.
- Phases: `blame` (counters `blamed` and `total`, or none), `delete-files` (counters `fileIndex` and `fileCount`), `ignore-save`, `preview`. Events carry no path, ref name, or Git text. The 004 phase `ignore` goes with the `ignore` action, because no operation sends it.
- Marker actions of kind `workbench` add `delete-files`, `ignore-save-gitignore`, and `ignore-save-exclude`. The actions `ignore-gitignore` and `ignore-exclude` go.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch`. Reads add `--no-optional-locks` and `--literal-pathspecs`, except `check-ignore` (004 plan D3) and the shadow arrays (Δ6). `<oid>` matches the object format. `<path>` is the literal path bytes. Policies are the 001 `read` policy unless stated.

- Windows path names (2026-11-28, research.md R19): this rule applies on a Windows host without a WSL route. A path refuses when it holds `\`, starts with a drive prefix, or has an empty, `.`, or `..` component (`windowsPathspecRefusal`). `readCommitFile` checks the path and the old path and gives `UNSUPPORTED_COMPARISON` reason `path`. `readBlame` checks each target path without the last `/` of a folder record. For `{blameId, line}`, it also checks the previous path and `filename`. A refusal gives `BLAME_UNAVAILABLE` reason `path`. `openSubmodule` checks `path` by the 001 §6 component rule and this rule and gives `SUBMODULE_UNAVAILABLE` reason `path`. `readSubmoduleChange` is covered by the 001 §6 component rule (`readSubmoduleChange` "Path"). Each refusal comes before any Git process that takes the path. The WSL route keeps its rules.

### `readCommitChanges`

- Payload: `{viewId, oid, parent}`. `parent` is an integer from 0 to 63. One read slot.
- Target: the 002 view of `viewId` (`history-view.ts:282`) and its row of `oid` (`history-topology.ts:190`). Another view, a released view, or no row gives `UNKNOWN_TARGET`. A `parent` at or above the row parent count gives `INVALID_REQUEST`, except for a row without parents, where only 0 passes.
- Base: the parent at index `parent` in Git order. A row without parents gives the base `shallow` when the view shallow set holds it, and the empty tree of `hash-object -t tree --stdin` otherwise.
- Read gate: 001 §7 `reads`, before the first Git process, because `diff-tree` loads the index.
- Command: `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff-tree -r -z --raw -M -l1000 <base> <oid>`. The base `shallow` runs no command.
- Parse (diff-format(5) raw with `-z`): `:` six octal digits SP six octal digits SP OID SP OID SP status, then NUL, the path, NUL, and for R a second path and NUL. Accepted status: `A`, `D`, `M`, `T` (no score), `R` with exactly three score digits from 000 to 100. Any other status or form gives `MALFORMED_GIT_OUTPUT` for the whole listing.
- Bounds: 100,000 records (`STATUS_LISTING_RECORDS`) and 32 MiB (`STATUS_LISTING_BYTES`) of output, then 8 MiB of encoded result (`COMMIT_CHANGES_RESULT_BYTES`, equal to `HISTORY_PAGE_BYTES`). Reason: the listing has the status record form, and the result has the history page frame budget. The result keeps whole records in Git order and is `limited` with the reached bound and `shown`.
- Deadline: `READ_DEADLINE_MS` (30 s). Cancel ends the Job.
- Errors: a non-zero exit takes the 001 §7 `hasPromisor` path: `OBJECT_MISSING` with the 001 remedy in a promisor repository, else `GIT_FAILED`. `TRUST_REQUIRED`, `TRUST_CHANGED` from the gate.
- Result: data-model §1. A new call replaces the retained listing of the view.

### `readCommitFile`

- Payload: `{changesId, fileId}`. One read slot.
- Target: the retained listing of `changesId`, else `UNKNOWN_TARGET`. `fileId` outside the listing gives `INVALID_REQUEST`.
- Read gate: as `readCommitChanges`.
- Kind `submodule`: no command. The facts come from the listing.
- Commands, with `<paths>` the path, or for R the new path and the old path:
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff-tree -p --no-textconv --no-ext-diff --no-relative --src-prefix=a/ --dst-prefix=b/ --ignore-submodules=dirty -M -l1000 <base> <oid> -- <paths>`.
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff-tree --numstat -z --no-textconv --no-ext-diff --no-relative --ignore-submodules=dirty -M -l1000 <base> <oid> -- <paths>`.
- Parse: `parsePatch` (001 §4) with the added header lines `similarity index <n>%`, `rename from <path>`, and `rename to <path>`, in the diff.c `fill_metainfo` order. A pure rename has no hunk. `parseNumstat` with the old path for R. `-` and `-` give `binary: true`. A type change gives its fact and no patch.
- Section filter (plan D3): a pathspec also matches the paths below `<path>/`. The service drops each patch and numstat section whose paths lie below `<path>/` or `<old path>/`. The kept sections must equal the listing entry: its status and its paths, and two sections of one path for a type change. A section with another path, a missing section, or an extra section gives `MALFORMED_GIT_OUTPUT`.
- Bounds: `CANONICAL_DIFF_BYTES` (4 MiB) and `CANONICAL_DIFF_LINES` (20,000) per patch, with the 001 limited result. Reason: the 001 canonical diff bounds of every shown diff. Known limit: the byte bound counts the whole `diff-tree -p` output, also the sections below `<path>/` that the filter drops.
- Deadline 30 s. Errors as `readCommitChanges`. A path that is not valid UTF-8 gives `UNSUPPORTED_COMPARISON` with the 001 reason `path`, because no argv item can carry it. A Windows path name (Δ3 head, "Windows path names") gives the same refusal.
- Result: data-model §2. Superseded in part by 012 (2026-11-25): the result gains `patchId`, and the service retains the returned patch section (012 contract Δ3).

### `readBlame`

- Payload: `{source, options}`. `source` is `{changesId, fileId}`, `{snapshotId, entryId}`, `{blameId, line}`, or `{blameId}`. `options` is `{ignoreWhitespace, detectMoves, detectCopies, ignoreList}`, all booleans. One read slot. Superseded in part by 014 (2026-11-25): `source` also takes `{treeId, folderId, record}` (`BlameTreeFile`, 014 contract Δ3 `readBlame`).
- Target: `{changesId, fileId}` gives the commit and path of plan D12 (status D: the chosen parent and the old path). `{snapshotId, entryId}` gives the snapshot HEAD and the entry path. An unborn HEAD gives `BLAME_UNAVAILABLE` `no-history`. `{blameId, line}` gives the `previous` commit and path of the line's group, and `no-previous` without one. `{blameId}` gives the commit and path of the retained result (data-model §10 `commit`, `pathBytes`). Steps 1 to 6 run with the new options. `focusLine` is absent. The generation is not checked, as for `{blameId, line}`. An unknown ID gives `UNKNOWN_TARGET`.
- No read gate: no command loads the index (plan D2).
- Commands, in this order:
  1. `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-tree -z --full-tree <oid> -- <path>`. Exactly one record `<mode> SP <type> SP <oid> TAB <path> NUL` with the exact path. Type `commit` gives `submodule`. No record gives `no-history`. For a blob, `--no-lazy-fetch --no-optional-locks cat-file --batch-check` with `<blob oid> LF` on stdin gives the size (014 contract Δ3 `BlameTreeFile`). A `missing` line takes the `hasPromisor` path. A size above `BLAME_FILE_BYTES` gives `size`. No `-l`: with `--no-lazy-fetch`, Git prints the size `BAD` for a missing blob and exits 0 (014 research.md R2 P4).
  2. `--no-lazy-fetch --no-optional-locks --literal-pathspecs diff --numstat -z --no-textconv --no-ext-diff --no-relative --no-renames <empty tree> <oid> -- <path>`. `-` and `-` give `binary`.
  3. `--no-lazy-fetch --no-optional-locks cat-file blob <blob oid>`. More than `BLAME_FILE_LINES` lines gives `lines`.
  4. `--no-lazy-fetch --no-optional-locks config get --all --type=path -z blame.ignoreRevsFile`, cwd the worktree root. Exit 1 gives an empty list (git-config(1) `get`). Any other non-zero exit gives `GIT_FAILED`. An empty value gives an empty `-z` record. The effective list is every non-empty value from every scope, as in Git, and an empty value resets nothing (plan D12 step 4, O-9). Then the file check of plan D12 step 4. A missing file gives `ignore-revs-file-missing` with `path`.
  5. Without an effective list or with `ignoreList: false`: `--no-lazy-fetch --no-optional-locks --literal-pathspecs blame --incremental --no-textconv --encoding=none [-w] [-M] [-C] [--ignore-revs-file=] <oid> -- <path>`. `--ignore-revs-file=` comes only with an effective list and `ignoreList: false`. It clears every list for this one blame.
  6. With an effective list and `ignoreList: true`: `--no-lazy-fetch --no-optional-locks --literal-pathspecs -c blame.markIgnoredLines=true -c blame.markUnblamableLines=true blame --porcelain --no-textconv --encoding=none [-w] [-M] [-C] <oid> -- <path>`.
- For `{blameId, line}`: steps 1 to 6 for (P, Q) first, so a binary or oversize previous version gives its `BLAME_UNAVAILABLE` reason. Then `ls-tree` of the previous path at the previous commit and of `filename` at the line's commit, then `--no-lazy-fetch --no-optional-locks diff -U0 --inter-hunk-context=0 --no-textconv --no-ext-diff --no-color <old blob> <new blob>`. The hunk headers give the mapped line `focusLine` (data-model §10 and §11). Without `--exit-code`, `git diff` exits 0 with and without a difference (git-diff(1) `--exit-code`), so any other exit gives `GIT_FAILED`.
- Parse: data-model §10 and plan D12 "Parse". An unknown header line, a group outside 1 to N, or a gap gives `MALFORMED_GIT_OUTPUT`.
- Bounds: file 4 MiB (`BLAME_FILE_BYTES`, the canonical diff byte bound, so one file never exceeds what a diff shows), 100,000 lines (`BLAME_FILE_LINES`, the line bound of the virtual list budget), Git output 32 MiB (`BLAME_OUTPUT_BYTES`, the status listing byte bound), encoded result 12 MiB (`BLAME_RESULT_BYTES`, so the result fits the 16 MiB pipe frame with its JSON framing), progress 4 events per second (`BLAME_PROGRESS_EVENTS_PER_SECOND`, as the history progress). Above a bound: `OUTPUT_LIMIT`.
- Deadline: `HISTORY_PROCESS_DEADLINE_MS` (120 s) for the blame step, 30 s for the others. Cancel ends the Job (001 FR-045).
- Errors: `BLAME_UNAVAILABLE` with its reason, and reason `path` for a path that is not valid UTF-8 or a Windows path name (Δ3 head, "Windows path names"); `GIT_FAILED` with the output tail (an exit 128 of a non-relative ignore file); `OBJECT_MISSING` by the `hasPromisor` path; `OUTPUT_LIMIT`; `DEADLINE`; `CANCELED`.
- Result: data-model §10. One retained result per workspace.

### `readIgnoreFile`

- Payload: `{target}`, `gitignore` or `exclude`. One read slot.
- Commands: for `exclude`, `--no-lazy-fetch --no-optional-locks --literal-pathspecs rev-parse --path-format=absolute --git-path info/exclude` (004 Δ3). Then `fileFacts` with `digest: true` for the target (001 §6). Windows reads the bytes and compares size and SHA-256 with the fact (`ignore.ts:152-155`). WSL sends `fileFacts` with `content: true` (Δ6).
- No read gate: no command loads the index.
- Errors: `WORKBENCH_UNAVAILABLE` with `ignore-link`, `ignore-folder`, `ignore-not-regular`, `ignore-size`, `ignore-not-utf8`, `ignore-nul`, `ignore-lone-cr` (a CR that no LF follows, also as the last byte), `unreadable`, or `path`. `REPOSITORY_CHANGED` when the bytes differ from the fact.
- Result: data-model §6. A file with LF lines and CRLF lines gives `lineEnding: "mixed"` and `lineCounts: {lf, crlf}`, both at least 1. Every other result has no `lineCounts`.

### `previewIgnore`

- Payload: `{target, text, snapshotId, lineEnding?}`. `lineEnding` is `lf` or `crlf`, the selected form of plan D8. The renderer sends it always when a form is selected, also a preselected form. The candidate bytes take it for all lines. Without it, a file of one form keeps its form, and a `mixed` file takes LF. Git drops one CR before each LF (dir.c v2.56.0), so both forms give the same preview. `text` is the base64 of the UTF-8 bytes of the editor text. The decoded bytes are at most 1 MiB, strict UTF-8, and hold no NUL, else `INVALID_REQUEST`. A CR byte in `text` gives `INVALID_REQUEST` for `previewIgnore` and `ignore-save`, because the editor text holds LF line ends only (plan D8). The renderer checks `isWellFormed()` before it encodes, because `TextEncoder` replaces a lone surrogate (plan D9). One read slot. The renderer sends it 400 ms after the last edit and cancels the running one (001 §5 "Pending reads").
- Read gate: 001 §7 `reads`, because `ls-files` loads the index.
- Repository commands:
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -z --stage -v`.
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -o -z --directory --no-empty-directory`.
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -o -z -- <folder>/ …` in batches that fit the 001 §6 command line. The one record `<folder>/` marks a nested repository (plan D9).
  - `--no-lazy-fetch --no-optional-locks cat-file --batch` with the OIDs of skip-worktree `.gitignore` entries that are absent on disk.
  - The self-check listings, which read the index: `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -o -i --exclude-standard --directory -z` (RI) and `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -c -i --exclude-standard -z` (RT). RI takes no pathspec, because a pathspec below an excluded folder can exit 128 (plan D9). The repository uses its own configuration here. Plan D9 "Self-check" defines the verdict of each input.
  - `fileFacts` (`digest: false`) for every `.gitignore` path of the listings, and for `<folder>/.gitignore` of each folder of an input path that lists no exact `.gitignore` (plan D9 `name-case`).
- Shadow commands: Δ6 `shadow`.
- Parse: `ls-files -z --stage -v` gives `<tag> SP <mode> SP <oid> SP <stage> TAB <path> NUL` (git-ls-files(1) `--stage`, `-v`). `ls-files -o -z`, `ls-files -o -i -z`, and `ls-files -c -i -z` give `<path> NUL`, and a folder record ends with `/`. `check-ignore -z -v -n` gives `<source> NUL <line> NUL <pattern> NUL <path> NUL`, one record per input in input order (git-check-ignore(1) OUTPUT). A record count other than the input count gives `MALFORMED_GIT_OUTPUT`.
- Bounds: 100,000 inputs per preview (`PREVIEW_PATHS`, the SC-005 size, about 5 s on Windows; plan D9 `paths` names what counts); 100,000 records and 32 MiB per listing (the status listing bounds); 10,000 ignore files (`PREVIEW_IGNORE_FILES`) of at most 1 MiB each; 1,000 paths per result group (`PREVIEW_GROUP_PATHS`, spec FR-038); 100 notices plus a count. Above a bound: the result `unavailable` with its reason (data-model §7), never a partial preview.
- Deadline: 30 s per process. The whole preview has no other deadline. Cancel ends every Job and the shadow context.
- Errors: `TRUST_REQUIRED`, `TRUST_CHANGED`; `GIT_FAILED`, `OUTPUT_LIMIT`, `DEADLINE`, `CANCELED` of a step. The result `unavailable` is a `succeeded` response.
- Result: data-model §7.

### `openSubmodule`

- Renderer payload: `{repositoryId, path}`. `path` is worktree-relative text with `/` separators. Each component follows the 001 §6 channel component rule. An empty component, `.`, or `..` gives `INVALID_REQUEST` in the shell.
- Native step: the shell joins `path` to the worktree root of `repositoryId` (the §11 UNC form for WSL) and binds a `repositoryDiscovery` context. It forwards `{repositoryId, bootstrapId, path}`. An unregistered `repositoryId` gives `UNKNOWN_TARGET` before any context.
- Service steps: plan D11 steps 1 to 6.
  - `--no-lazy-fetch --no-optional-locks --literal-pathspecs ls-files -z --stage -- <path>` in the parent, behind the parent read gate. Exactly one record with stage 0, mode 160000, and the exact path.
  - `fileFacts` (`digest: false`) of `<path>` and `<path>/.git`.
  - The 001 discovery profiles with the `bootstrapId`, then the 001 registration flow.
- Errors: `BUSY` (a parent mutation runs); `TRUST_REQUIRED`, `TRUST_CHANGED` (the parent gate); `SUBMODULE_UNAVAILABLE` with `not-submodule`, `submodule-not-initialized`, or `path`; the 001 registration codes.
- Result: the 001 `chooseRepository` result. The shell stores the recent entry of the submodule (Δ6).

### `readSubmoduleChange` (2026-10-31)

- Payload: `{source}`. `source` is `{kind: "workspace", snapshotId, entryId}` or `{kind: "commit", viewId, oid, parent, record}` (data-model §15). One read slot. A new request for the same window cancels the running one.
- Target: a workspace source needs a current snapshot and an entry with a gitlink mode (160000) in `mH`, `mI`, or `mW`. A commit source needs the retained listing of that view, `oid`, and `parent` (Δ3 `readCommitChanges`) and a record with mode 160000 on either side. Otherwise `UNKNOWN_TARGET` or `INVALID_REQUEST`.
- Read gate: the parent 001 §7 `reads` gate, before the first Git process.
- IDs (plan D19): unstaged `hI` and the submodule HEAD; staged `hH` and `hI`; commit the two raw record IDs. An all-zero ID gives null.
- Location: plan D11 checks 3 to 5 at the record path. A failed check 4 or 5 gives the state `not-initialized`. A failed check 3 for a commit source also gives `not-initialized`. A workspace source of a moved gitlink (plan D20 rule 2) is different. There, a failed check 3, 4, or 5 gives `not-located`. Check 3 maps to `not-located` on purpose (orchestrator decision 2026-11-04). Then the status and the index of one snapshot disagree. Such a snapshot refuses the same way, and the next refresh reads again. In all cases, a check 5 output above 64 KiB gives `OUTPUT_LIMIT`.
- Kind: the first `.gitmodules` source of 001 §12 "Review reads", with `--null --list`. No `submodule.<name>.path` equal to the path gives `nested`.
- Commands inside the submodule, each as `--no-lazy-fetch --no-optional-locks -C <worktree> --git-dir=.git <args>`:
  - `rev-parse --verify -q HEAD` (unstaged only). Exit 0 with one object ID gives `new`. Another result gives `GIT_FAILED`.
  - Order (2026-10-31 speed fix): check 5 `rev-parse --show-toplevel` ends before any other command inside the submodule starts. The parent `Kind` reads run beside check 5.
  - `rev-list --left-right --count <old>...<new> --`. Output: two decimal counts, a tab, a LF. Another form gives `MALFORMED_GIT_OUTPUT`.
  - `log -z --no-show-signature --no-color --encoding=UTF-8 --format=%H%x00%s --max-count=50 <new> ^<old>` for added commits, and `<old> ^<new>` for removed commits. Both start beside `rev-list`. The read checks them only after `rev-list` exits 0. Records: object ID, NUL, subject bytes, NUL. A record count above the count or above 50 gives `MALFORMED_GIT_OUTPUT`. A side with a count of 0 must print nothing.
  - `cat-file -e <old>^{commit}` and `cat-file -e <new>^{commit}`, only after a non-zero `rev-list` exit. Exit 0 means present. A non-zero exit gives the state `missing` (git-cat-file(1) `-e`). Two exits of 0 give `GIT_FAILED`.
- Programs: none of these commands loads an index or runs a filter, a hook, a textconv driver, or a signature program (research.md R18). So the read needs no submodule program check. T106 proves it with canaries.
- Bounds: 50 commits per side (`SUBMODULE_CHANGE_COMMITS`), 256 KiB of `log` output per side (`SUBMODULE_CHANGE_OUTPUT_BYTES`), `READ_DEADLINE_MS`. The output bound gives `limited: true` with the whole records before it.
- Index cut (2026-10-31 review): a workspace source whose snapshot index listing reached a §5 status bound gives `OUTPUT_LIMIT` before any Git process. That snapshot names no index entry.
- Path (2026-10-31 review): a state other than `single` needs the path as an argv item and as `fileFacts` components. A path that is not valid UTF-8 or breaks the 001 §6 component rule gives `SUBMODULE_UNAVAILABLE` reason `path`, as `openSubmodule` does. A `single` change needs no path item.
- Errors: `TRUST_REQUIRED`, `TRUST_CHANGED` (parent gate); `UNKNOWN_TARGET`; `INVALID_REQUEST`; `OUTPUT_LIMIT` (index cut, or a check 5 output above 64 KiB); `SUBMODULE_UNAVAILABLE` (`path`); `MALFORMED_GIT_OUTPUT`; `GIT_FAILED`; `DEADLINE`; `CANCELED`. A missing object is a result state, not an error. No command fetches.
- Result: data-model §15.

### `readSubmoduleWork` (2026-10-31, pages T114)

- Payload: `{snapshotId, page}`. `page` is an integer from 0 to 15. The renderer sends the pages of one cycle ("Page cycle") after each complete `readWorkspace` result, in History and in the Commit view. Each page takes one read slot. A new request for the same repository cancels the running one. The renderer sends no later page of an older snapshot (plan D19 "Cancel").
- Pages (T114, decided 2026-11-13): the positions are the targets in index order, then the unlisted moved gitlinks of step 1. Page k holds the positions 16k to 16k + 15 (`SUBMODULE_WORK_PAGE`). The page count is the position count divided by 16, rounded up, and at least 1. A snapshot with a cut index listing has one page. A `page` at or above the page count gives `INVALID_REQUEST` at acceptance, and no Git process starts. The pages of one snapshot, joined in page order, give the entries of one read of all positions.
- Page cycle (renderer, T114, decided 2026-11-13): one cycle reads each page of one snapshot once. The first cycle of a repository starts at page 0. A cycle that a newer snapshot replaces stops after its running page. The next cycle runs on the newer snapshot and starts at the page that was due next: the `next` of the last succeeded page of the stopped cycle, or page 0 after a `next` of null. Without a succeeded page, it starts at the start page of the stopped cycle. A cycle that ended starts the next cycle at page 0. A failed page with a code other than `UNKNOWN_TARGET` or `REPOSITORY_CHANGED` ends the cycle, also when a newer snapshot arrived during that page (plan D19 "Page failures"). The cycle of the newer snapshot then starts at page 0. The `INVALID_REQUEST` restart below is the only exception. After a result with `next` null, the cycle continues at page 0. The cycle ends when the next page would be its start page again. So snapshots that change faster than one cycle cannot starve the later pages. A start page above 0 that gives `INVALID_REQUEST` is past the page count of the newer snapshot. The renderer then starts that cycle again at page 0, once (reviewer default). This `INVALID_REQUEST` on a resumed start page above 0 is the documented trigger of that restart. No other code triggers it. A `retained` `readWorkspace` reply of the shown snapshot with an unchanged `recoveryState` starts no cycle: the renderer keeps the state object (`src/frontend/state/requests.ts` `onWorkspace`). Amended (2026-12-22, 004 T188): an equal full read (001 contract §8) that ends during a cycle of the same snapshot queues one more cycle. The running cycle first reads its later pages. A submodule can change without a new `snapshotId`.
- Read gate: the parent 001 §7 `reads` gate, before the first Git process of each page. Each page reads the file facts of its own targets only.
- Targets: the gitlinks (mode 160000, stage 0) of `ls-files -z --stage` of that snapshot, in index order, at most 256 (`SUBMODULE_WORK_TARGETS`). The result field `limited` counts the later gitlinks in index order. The read gives them no entry. A snapshot whose index listing reached a §5 status bound gives `OUTPUT_LIMIT`, because it names no gitlink. At most 8 targets run at the same time (`SUBMODULE_WORK_PARALLEL`, orchestrator decision 2026-10-31 from the research.md R18 "Cost" measurement).
- Per target, inside the submodule, in the form of `readSubmoduleChange`:
  1. Plan D11 checks 4 and 5. A failure gives the state `not-initialized`, and no later step runs. For a moved gitlink of the snapshot (plan D20 rule 2), the state is `not-located`. So each of the first 256 gitlinks has one entry. Only a gitlink or a moved gitlink past the bound has none. A moved gitlink without a stage-0 gitlink entry fails check 3. Its `not-located` entry comes after the targets. When no entry is free, `limited` counts it. Check 3 maps to `not-located` on purpose (orchestrator decision 2026-11-04). Then the status and the index of one snapshot disagree. Such a snapshot refuses the same way, and the next refresh reads again.
  2. `config list --show-scope --show-origin -z`. The 001 §7 resolution rule applies, and every local and worktree entry counts as repository-controlled (001 §12 "Submodule programs"). A repository-controlled command-valued `core.fsmonitor`, `filter.<driver>.clean`, or `filter.<driver>.process` gives `unchecked` reason `programs`, and no status runs.
  3. `status --porcelain=v2 -z --untracked-files=normal --ignore-submodules=dirty`. The 001 status parser reads the records. A `1`, `2`, or `u` record sets `modified`. A `?` record sets `untracked`. The service ends the process when both are set. A non-zero exit gives `unchecked` reason `failed` with `GIT_FAILED`. Amended (2026-12-22, 004 T188): the command is `status --porcelain=v2 -z --branch --no-ahead-behind --untracked-files=normal --ignore-submodules=dirty`. The header `branch.oid` gives the submodule HEAD. `--no-ahead-behind` prevents the walk to the upstream branch.
  4. Amended (2026-12-22, 004 T188): only a moved gitlink runs this step, after step 3 and only when check 5 passed. First `rev-parse --is-shallow-repository` runs, then `--no-replace-objects merge-base --is-ancestor <recorded> <HEAD>`. `<recorded>` is the index object ID of the snapshot. `<HEAD>` is the object ID from step 3. When step 2 gives `programs`, `<HEAD>` is the text `HEAD`. Exit 0 gives `relation` `ahead`. Exit 1 gives `not-ahead`, but only when the first command printed `false`. Each other result gives `unknown`, also when step 3 gave no HEAD. The entry holds `relation` and `recorded`. Step 4 loads no index, runs no program, and never fails the target.
- Amended (2026-12-22, 004 T188): the service keeps each `ahead` and `not-ahead` in memory by the pair of `<recorded>` and `<HEAD>` object IDs. It keeps at most 256 pairs per repository (`SUBMODULE_WORK_TARGETS`), drops the oldest first, and drops all at the release of the repository. A new pair costs two processes, and a kept pair costs none. The service keeps no `unknown` and no answer for the text `HEAD`. Limit: an old `info/grafts` file can change the answer, because `--no-replace-objects` does not turn it off.
- Programs: step 3 loads the submodule index. Protected programs from system, global, and command scope can run, as in the parent read (001 §7). No repository-controlled program of the submodule runs, because step 2 refuses it.
- Bounds: the 001 §5 status record and byte bounds per target, `READ_DEADLINE_MS` for each page (decided 2026-11-13). So one cycle can take up to the page count × 30 s, at most 16 × 30 s = 480 s. A deadline ends every running target of the page. The targets of the page without a result give `unchecked` reason `failed` with `DEADLINE`.
- A path that is no valid UTF-8 or breaks the 001 §6 component rule gives `unchecked` reason `failed` with `SUBMODULE_UNAVAILABLE`. A read deadline during the parent gate or the file facts gives every target of the page `failed` with `DEADLINE`.
- WSL route (T115): each page runs the fixed script `submoduleWork` (Δ6, Δ11) in two phases, on the targets of that page only. The checks and the states stay those of steps 1 to 3. Amended (2026-12-22, 004 T188): step 4 runs outside the script, after phase b, as one `wsl.exe` start per command.
  - Phase a: one run for the targets that pass check 4. Per target, it runs check 5 (`rev-parse --show-toplevel`), then step 2 (`config list`). Then the service runs the step 2 trust check per target.
  - Phase b: one run for the targets that pass check 5 and step 2. Per target, it runs step 3 (`status`). A page without such a target runs no phase b.
  - Arguments: `[dir, phase, bound, ...targets]`. `dir` is `/tmp/arbareto-probe-<uuid>`, with a lowercase uuid from the service. `phase` is `a` or `b`. `targets` are 1 to 16 (`SUBMODULE_WORK_PAGE`) absolute distro paths `<worktree root>/<path>`.
  - `bound` is the byte bound of one command output: `TRUST_INPUT_BYTES` in phase a, `STATUS_LISTING_BYTES` in phase b. The shell admits a decimal number from 1 to `STATUS_LISTING_BYTES` without a leading zero.
  - Commands: the arrays of `submoduleToplevelArgs`, `submoduleConfigListArgs`, and `submoduleStatusArgs` with the target as the worktree: `--no-lazy-fetch --no-optional-locks -C <target> --git-dir=.git <args>`.
  - Output: one frame per command, in argument order. Phase a gives two frames per target (check 5, then step 2). Phase b gives one frame per target. `<i>` is the zero-based target index in the run arguments.
  - Frame: `<i> <exit> <n>\n` and then the `n` output bytes, with `<exit>` the Git exit code. An output above `bound` gives `<i> limit <bound>\n` and then the first `bound` bytes of the output (orchestrator decision E4, 2026-11-16).
  - The service reads the check 5 frame with the 64 KiB bound of the Windows route (`DIAGNOSTIC_RETAINED_BYTES_PER_STREAM`). A longer check 5 output or a step 2 `limit` frame gives `failed` with `OUTPUT_LIMIT`. The Windows route also gives `failed` with `OUTPUT_LIMIT` for a check 5 output above 64 KiB. So the states of both routes stay equal.
  - A step 3 `limit` frame keeps the early stop of step 3. When its bytes set both `modified` and `untracked`, the state is `checked`. Otherwise it is `failed` with `OUTPUT_LIMIT`.
  - Command lines (orchestrator decision E3, 2026-11-16): a phase whose targets do not fit `WINDOWS_COMMAND_LINE_UNITS` splits into more runs. Each run takes the next targets in page order that fit. The units are those of the `wsl.exe` command line that the shell builds, with the script text. A target that does not fit a run alone gives `failed` with `INVALID_REQUEST`, as the Windows route does.
  - Failures: a script exit other than 0 gives each target of the run without all its frames `failed` with `GIT_FAILED`. Output in another form gives each such target `MALFORMED_GIT_OUTPUT`. A run that reaches the 001 §5 stderr bound gives each such target `OUTPUT_LIMIT`, as the Windows `step` does. The stderr rule applies before the other two rules.
  - A refused run gives each target of the run `failed` with the refusal code. The code is `INVALID_REQUEST`, `UNKNOWN_TARGET`, or `PROCESS_OWNERSHIP_FAILED`. A WSL run reads no Git identity, so `GIT_CHANGED` cannot occur.
  - Deadline: a target with its frames complete keeps its state. Each other target of the page gives `failed` with `DEADLINE`. A process deadline of a script run also ends the page. Each open target of the page then gives `failed` with `DEADLINE`. On the Windows route, a process deadline fails only its own target with `DEADLINE`.
  - Cleanup: the script makes `dir` with `umask 077` and `mkdir` without `-p`, so an existing folder fails. An `EXIT` trap set after `mkdir` removes the folder. A cancel or a deadline leaves the folder (contract gaps).
- Errors of a page: `TRUST_REQUIRED`, `TRUST_CHANGED` (parent gate); `UNKNOWN_TARGET` (an old snapshot, `src/git-service/snapshot.ts` `lookup`); `REPOSITORY_CHANGED` (a new repository generation, the same `lookup` through `reader.selection` in `src/git-service/status.ts`); `INVALID_REQUEST` (a page at or above the page count); `OUTPUT_LIMIT` (index cut); `CANCELED`. No new error code.
- Result: data-model §16, one page.

### `reviewWorkbench` (004 Δ3)

- New payload forms:
  - `{action: "delete", snapshotId, entryIds, folder?, mode: "recycle" | "permanent"}`. `entryIds` holds 1 to 10,000 unique IDs. `folder` holds the base64 folder bytes of a folder row.
  - `{action: "ignore-save", target, text, expected, lineEnding?}`. `text` as `previewIgnore` (base64 UTF-8 bytes). A CR byte in `text` gives `INVALID_REQUEST` before any Git process. `expected` is `"absent"` or `{size, sha256}`. `lineEnding` is `lf` or `crlf`. The renderer sends the selected form always when one is selected (plan D8).
- The form `{action: "ignore", …}` goes.
- Common refusals (004 Δ3) now apply to `delete` too: `OPERATION_IN_PROGRESS`, `unknown-operation`, and `CONFLICTED` with the count, because Delete counts as a mutation for 001 FR-015 and FR-016 (spec FR-033).
- `ignore-save` keeps the 004 exception of the action `ignore`: `OPERATION_IN_PROGRESS`, `unknown-operation`, and `CONFLICTED` do not refuse it, because Save changes no Git state (spec FR-046). A running mutation gives `BUSY` (001 FR-015). The stale check stays.
- `delete` reads: the snapshot entries (no Git process), then `fileFacts` with `digest: true`, 64 entries per frame. Refusals before a token: `WORKBENCH_UNAVAILABLE` with `conflicted`, `submodule`, `nested-repository`, `limit`, `no-recycle-bin`, `long-path` (mode `recycle` and a full Windows path of 260 or more UTF-16 units, plan D6), `nothing-to-delete`, `path` (a name that `isComponent` refuses, such as a name that ends in a period or a space, plan D7 N9), or `unreadable`; `STALE_SELECTION` for a folder set that differs from the snapshot or a fact of kind `directory` or `other`; `INVALID_REQUEST` for a `staged` entry or an entry of another snapshot.
- `delete` plan: data-model §4 plan fields. No trust class: before the reconcile read, the run starts only the common reads `config`, `rev-parse`, and `symbolic-ref` of the stale check. None of them loads the index or runs a repository program.
- `ignore-save` reads: `rev-parse --git-path info/exclude` for `exclude`, then `fileFacts` with `digest: true`, and the bytes as `readIgnoreFile`. A state other than `expected` gives `STALE_REVIEW` with reason `ignore-changed`. Then the line-ending check of the current bytes: a `mixed` file without `lineEnding` gives `INVALID_REQUEST`. The new bytes take `lineEnding` for all lines when present, and the file form otherwise. Refusals: the `readIgnoreFile` reasons, plus `ignore-size` for new bytes above 1 MiB and `ignore-nul` for a NUL in the text.
- `ignore-save` plan: `{target, file, size, sha256}` of the new bytes. No trust class.

### `runWorkbench` (004 Δ3)

- `delete`: the marker of action `delete-files`; the check phase (`fileFacts` again, any difference gives `STALE_REVIEW` `files-changed` and no request); then `fileDelete` requests of at most 64 entries, in tree order; then, for a folder Delete, one `fileDelete` with the candidate folders; then fresh `fileFacts` (`digest: false`) of every path and folder, and `readWorkspace`. The phase `delete-files` counts the replied entries.
  - A folder Delete with more than 64 candidates sends one `fileDelete` per candidate subtree of at most 64 folders. A larger subtree first sends its child subtrees, then its top folder alone. A folder goes after every folder below it.
  - Response state: every file `recycled` or `deleted` gives `succeeded`, also after Cancel, because the delete phase does not stop. A removed file, or a file that is absent after a request without an entry reply, with `stopped`, or with `interrupted`, gives `failed-with-effects`, also after Cancel. Otherwise Cancel gives `canceled`. Otherwise no file was removed, and the response is `failed` with the code of the first file in tree order: `changed` gives `STALE_REVIEW` with reason `files-changed`; `stopped` after the service deadline of its request gives `DEADLINE`; a refused request gives its code; anything else gives `GIT_FAILED`. Each file keeps its own outcome. A shell reply `absent` or `stale` is never an effect of the request.
- `ignore-save`: the marker of action `ignore-save-gitignore` or `ignore-save-exclude`; one `fileReplace`; then a fresh `fileFacts` digest of the target and `readWorkspace`. A `stopped` or `interrupted` reply with the expected state gives `canceled` after Cancel, and otherwise `failed` with `GIT_FAILED`, because the reply names no cause.
- Outcome: plan D6 table and D10. The response states follow 001 data-model §7.
- Deadline per `fileDelete`: `GIT_PROCESS_DEADLINE_MS` plus `MULTI_FILE_STEP_MS_PER_FILE` for each entry, at most `REGISTERED_DEADLINE_CAP_MS`. `fileReplace`: the 001 walk deadline.

### `revealPath` (004 Δ3)

- Payload: `{repositoryId, entryId, folder?}`. `folder` is the base64 bytes of a proper prefix of the entry path that a `/` follows. Another value gives `INVALID_REQUEST`.
- The service joins the folder bytes in place of the entry path. The `reveal` reply `absent` gives `UNKNOWN_TARGET` with reason `absent`.

### `readBranches` (004 Δ3)

- Each entry gains the required field `upstreamPresent` (boolean or null). It is false when `upstream` is null. Otherwise it comes from the 003 tracking entry that pairs with the entry in the same read: false for the track state `gone`, and true for another state. Without a paired tracking entry it is null, an unknown state, and no mark shows. No new command.
- Rationale: the branch listing holds only `refs/heads` and `refs/remotes`, but an upstream can be another ref, such as `refs/tags/v1` with remote `.`. `%(upstream:track,nobracket)` prints `gone` exactly when the upstream does not resolve (ref-filter.c).

### `readRefs` (001 §3)

- Each `RefEntry` whose name is not valid UTF-8 gains `nameBytes`: the raw name bytes in base64. A valid UTF-8 name has no `nameBytes`. The References tree sorts on these bytes (plan D4).

## Δ4 File staging (001 §4)

- Delete and Save never touch the index.
- Moved gitlink (2026-11-03, spec FR-077 to FR-081, plan D20). The 001 reason `submodule` no longer covers an Unstaged `1` record with `C` as the second `<sub>` character and `mI` and `mW` `160000`. `stage` accepts it.
  - Candidate change: the index entry gets mode `160000` and the submodule HEAD commit at stage 0, as `git add -- <path>` does. Step 5 is `update-index -z --index-info` with `160000 SP <head> TAB <path> NUL`. No `hash-object` runs.
  - Facts: plan D20 rule 2 steps 1 to 5 inside the submodule, in the 001 §12 "Review reads" form. In the facts read before review, a D11 check 5 (rule 2 step 3) output above 64 KiB gives `OUTPUT_LIMIT`. Steps 3 and 7 run them again. There, another HEAD commit or any failed step gives `STALE_SELECTION`, a capped check 5 output included.
  - Step 6: exactly one stage-0 entry at the path with mode `160000`, the bound commit, and clean flags. No parent object check and no blob proof run for a `160000` line.
  - `readComparison` adds `gitlink: {oid}` to a succeeded or limited result of such an entry.
- `unstage` accepts a Staged `1` record with `mI` `160000` and `X` `M` or `A`. The `--index-info` line restores `mH` and `hH`, or mode 0 removes an added gitlink.
- New reason `submodule-not-located`: plan D20 rule 2 step 1, 2, or 3 failed for a moved gitlink. It gets no remedy.
- A moved gitlink path that is not valid UTF-8 gives reason `path`. It gets no remedy.
- New reason `submodule-unborn`: the HEAD of the submodule names a branch without a commit. It gets no remedy.
- `submodule` still covers a conflicted gitlink, a `2` record with a gitlink, a deleted gitlink, a type change with a gitlink, a staged gitlink deletion, and an untracked nested repository. It gets no remedy.
- `applyFiles` (004 Δ3): a stage set runs the `--add --remove --stdin` step for its regular paths and one `--index-info` step for its gitlinks on the same candidate index. One refused entry still refuses the whole set. The renderer leaves the plan D19 rows with only local edits out of the set.

## Δ5 Finite bounds (001 §5)

| Limit | Value |
|---|---|
| Public request (`PUBLIC_REQUEST_BYTES`) | 2 MiB (2,097,152 bytes), up from 1 MiB. The editor text crosses as base64, so a 1 MiB text takes 1,398,104 bytes with no JSON escape, and 699,048 bytes stay for the other fields (plan O-6). `PUBLIC_FRAME_BODY_BYTES` follows. |
| Commit changes listing | 100,000 records and 32 MiB (`STATUS_LISTING_RECORDS`, `STATUS_LISTING_BYTES`) |
| Commit changes result (`COMMIT_CHANGES_RESULT_BYTES`) | 8 MiB (`HISTORY_PAGE_BYTES`) |
| Parent index | 0 to 63 (`HISTORY_PARENTS_PER_COMMIT` − 1) |
| Retained commit listings | 1 per view. Superseded in part by 014 (2026-11-25): each view also retains one tree of up to 100,000 records (`FILE_TREE_RETAINED_RECORDS`, 014 contract Δ5). |
| Commit file patch | 4 MiB and 20,000 lines (`CANONICAL_DIFF_BYTES`, `CANONICAL_DIFF_LINES`) |
| Blame file (`BLAME_FILE_BYTES`, `BLAME_FILE_LINES`) | 4 MiB and 100,000 lines |
| Blame Git output (`BLAME_OUTPUT_BYTES`) | 32 MiB |
| Blame result (`BLAME_RESULT_BYTES`) | 12 MiB |
| Blame progress (`BLAME_PROGRESS_EVENTS_PER_SECOND`) | 4 events per second |
| Blame process deadline | 120 s (`HISTORY_PROCESS_DEADLINE_MS`) |
| Retained blame results | 1 per workspace |
| Delete entries | 10,000 (`MULTI_FILE_ACTION_FILES`) |
| `fileDelete` entries and folders per request | 64 each (`FILE_FACT_ENTRIES`) |
| Delete digest | files up to 1 MiB (the 001 §6 `fileFacts` digest bound); above it, size and `lastWrite` only |
| Delete confirmation paths | 20, plus a count |
| Ignore file, editor text, saved bytes | 1 MiB (`IGNORE_TARGET_BYTES`) |
| Preview inputs per preview (`PREVIEW_PATHS`) | 100,000 |
| Preview listings | 100,000 records and 32 MiB each |
| Preview ignore files (`PREVIEW_IGNORE_FILES`) | 10,000, each at most 1 MiB |
| Preview group paths (`PREVIEW_GROUP_PATHS`) | 1,000, plus the count |
| Preview notices | 100, plus a count |
| Preview pause (renderer) | 400 ms after the last edit |
| Shadow folders | 1 per preview operation |
| Submodule chain | 8 levels (`SUBMODULE_REVIEW_NESTING_LEVELS`) |
| Submodule change commits (`SUBMODULE_CHANGE_COMMITS`) | 50 per side |
| Submodule change `log` output (`SUBMODULE_CHANGE_OUTPUT_BYTES`) | 256 KiB per side |
| Submodule work targets (`SUBMODULE_WORK_TARGETS`) | 256 per read, the 001 §5 submodule review bound. Amended by feature 004 (2026-11-04): 256 per read as its own value. The 001 §5 submodule review bound is 1,024 (004 contract Δ12 "Submodule bound"). Since T114, the bound covers all pages of one snapshot. |
| Submodule work parallel runs (`SUBMODULE_WORK_PARALLEL`) | 8 |
| Submodule work page (`SUBMODULE_WORK_PAGE`) | 16 positions per `readSubmoduleWork` request, so at most 16 pages per snapshot (T114) |
| Workbench review token lifetime | 60 s (004) |

## Δ6 Private native process requests (001 §6)

- New request `fileDelete {repositoryId, mode: "recycle" | "permanent", entries, folders}`.
  - `entries`: 0 to 64 of `{path, expected}`. `path` is an absolute path below the worktree root by `file_facts::below`. `expected` is the review fact: `{kind: "file", size, lastWrite, digest?}` or `{kind: "link", tag, target}`. A `digest` needs a `size` of at most 1 MiB (Δ5).
  - `folders`: 0 to 64 absolute folder paths below the worktree root, deepest first. Each folder is the shallowest folder of the request or lies below it. One of `entries` and `folders` is not empty. A folder Delete with more candidates sends them in subtrees (Δ3 `runWorkbench`).
  - Rules: the operation holds a `started` marker of kind `workbench` with action `delete-files`. Another operation gets `INVALID_REQUEST`. `recycle` in a WSL workspace gets `INVALID_REQUEST`. A `recycle` entry whose path holds 260 or more UTF-16 units gets `INVALID_REQUEST`, because the review refuses it first (Δ3). Superseded in part by 012 (2026-11-25): `permanent` also accepts the `revert-files` marker of a 012 run (012 contract Δ6).
  - Windows: plan D7. `PreDeleteItem` compares the `FILE_ID_INFORMATION` of the `SIGDN_FILESYSPATH` path of `psiItem`, opened as a Win32 path without following a link, with the checked handle. A failure or another ID cancels this and every later item. The folder step deletes each candidate through its held walk handle with `DELETE`, deepest first. WSL: `wslFiles` mode `delete` (Δ11).
  - Reply: per entry `recycled {recycledPath}`, `deleted`, `kept {hresult}`, `stale`, `absent`, `not-regular`, `error {code}` (such as `access-denied` or `sharing-violation`), or `stopped` (the Recycle Bin operation ended before the item); per folder `removed`, `kept`, `absent`, `not-regular`, or `error {code}`. Exactly one reply per request, also after `cancel`, `closeJob`, or a service exit.
  - A Windows stop or deadline before the delete phase replies `{type: "fileDelete", result: "stopped"}`: nothing changed. A WSL stop, deadline, or broken `delete` output replies `{type: "fileDelete", result: "interrupted"}`: the outcome is unknown, and the service runs the fresh read and `readWorkspace`.
- New request `fileReplace {repositoryId, target: "gitignore" | "exclude", path, expected, bytes}`.
  - `path` rules: the 004 `fileAppend` path rules (`<worktree root>/.gitignore`, or `info/exclude` inside the common directory by identity).
  - `expected`: `absent` or `{size, sha256}`, with `size` at most 1 MiB. `bytes`: 0 to 1 MiB.
  - Rules: the operation holds a `started` marker of kind `workbench` with action `ignore-save-gitignore` or `ignore-save-exclude` that matches `target`.
  - Windows: plan D10. WSL: `wslFiles` mode `replace` (Δ11).
  - Reply: `replaced`, `stale`, `stopped` (a Windows stop or deadline before the write), `interrupted` (a WSL stop, deadline, or broken `replace` output), `refused {reason: "not-regular"}`, or `error {code}`.
- New request `shadow {operationId, repositoryId, op: "create"}`.
  - The shell creates the shadow folder (data-model §13) below `<launch directory>/preview`, the per-user app local data folder of `service.rs:108-113`, and binds the context `ignorePreview` to the operation. The folder holds the shadow repositories `s` and `c`. Reply `{shadowId}` or `error {code}`.
  - At each create, the shell removes leftover shadow folders whose owner PID and creation time match no live process record, and own folders that no live context holds. The removal runs after the reply, outside the state lock. Only `ERROR_INVALID_PARAMETER` from `OpenProcess` means that no process has the PID. Another failure keeps the folder.
  - The shell removes the folder when the operation ends, after Cancel, `closeJob`, or a service exit.
  - Accepted arrays in an `ignorePreview` context, cwd `<shadow>/s` or `<shadow>/c`: `--no-lazy-fetch init -q --template=`; `--no-lazy-fetch hash-object -w --no-filters --stdin-paths`; `--no-lazy-fetch hash-object -w --no-filters --stdin`; `--no-lazy-fetch hash-object --no-filters --stdin-paths`; `--no-lazy-fetch update-index -z --index-info`; `--no-lazy-fetch -c core.autocrlf=false -c core.eol=lf checkout-index -a -f`, also with `--prefix=.git/info/`; `--no-lazy-fetch -c core.ignorecase=<true|false> [-c core.excludesFile=<path>] check-ignore --no-index -z --stdin -v -n`. On Windows, the `hash-object --stdin-paths`, `checkout-index`, and `check-ignore` arrays carry `-c core.longpaths=true` right after `--no-lazy-fetch`. The request names the repository (`s` or `c`) and the index: `index` or `exclude` sets `GIT_INDEX_FILE` to `<cwd>/.git/index` or `<cwd>/.git/exclude.index`. The shell sets `GIT_DIR` to `.git`, which names `<cwd>/.git`; a WSL run takes `--git-dir=.git` after `-C <cwd>`. So Git never finds a repository above the shadow folder, and `git init` makes a repository with a work tree: with `GIT_DIR` set, `git init` guesses a bare repository unless `GIT_DIR` is `.git` or ends in `/.git` (Git `builtin/init-db.c` `guess_repository_type`). For the `ignorePreview` context on Windows the shell sets `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` to an empty file in the shadow folder; the service passes every setting the preview needs as `-c` items. Any other array, cwd, or index gives `INVALID_REQUEST`.
  - `run` fields of the context (001 §6 "Channel frames"): `contextKind: "ignorePreview"`, `gitInstallationId` (the Git of the repository, as every non-bootstrap context names it), `shadowId` (the `shadow` reply), `shadowRepository` (`s` or `c`, the cwd), and `shadowIndex` (`index` or `exclude`). The `run` field `indexFile` stays absent, because `shadowIndex` names the index. A `shadowId` that no live context of the operation holds gives `UNKNOWN_TARGET` (001 §6 `refused` codes: an unbound ID).
  - Policy: the 001 `read` policy with the shadow cwd. The shell never runs a repository context command in an `ignorePreview` context.
- The 002 Δ6 `run` field `script` adds the value `submoduleWork` (T115, Δ3 `readSubmoduleWork` "WSL route"). The shell runs it through the wrapper in mode `read`, with `/bin/sh`, the script text, and the approved Git path.
  - Policy per script: `matchingProbe` takes only `search`, and `submoduleWork` takes only `read`.
  - The shell refuses each `submoduleWork` run below with `INVALID_REQUEST` and starts nothing. It refuses another policy, a transaction or an index file, and a Windows Git.
  - It also refuses a folder other than `/tmp/arbareto-probe-<uuid>` and a phase other than `a` or `b`. It refuses a bound that is not a decimal number from 1 to `STATUS_LISTING_BYTES` without a leading zero.
  - It also refuses: no target, more than 16 targets (`SUBMODULE_WORK_PAGE`), and a target that does not start with `/`.
  - Otherwise a `submoduleWork` run follows every `run` rule: Job, deadline, cancel, output bounds, and the `exit` reply.
- `reveal` reply adds `absent` for a walk that finds no entry. The service maps it to `UNKNOWN_TARGET` with reason `absent`.
- `fileFacts` gains `content: boolean`, WSL only, with `digest: true`, exactly one entry, and no `index`. The `file` fact then adds `bytes` (base64) for a file up to 1 MiB. A Windows request with `content` gives `INVALID_REQUEST`. Changed 2026-12-24 (026 T022): the optional field `large: true` raises the byte bound to 4 MiB. It needs `content`. Its names follow the POSIX component rule of 001 §6 (026 T040).
- `openSubmodule` native step: as `openWorktree` (004 Δ6), with the joined path. `registered_root` (`service.rs:760-768`) adds `openSubmodule`, so a `succeeded` result stores a recent entry, and the settings keep it as the last repository (`service.rs:1007`).
- The request `fileAppend` goes (004 Δ6).
- Close prompt names: "Delete files", "Save .gitignore", "Save info/exclude". "Add to .gitignore" and "Add to info/exclude" go.

## Δ7 Startup, trust, and environment (001 §7)

- Read gate per read: plan D2 table. `readCommitChanges`, `readCommitFile`, `previewIgnore`, and the `openSubmodule` parent read wait behind the 001 `reads` gate. `readBlame`, `readIgnoreFile`, `revealPath`, and the `delete` and `ignore-save` reviews need no gate.
- Trust classes: `delete` and `ignore-save` use no class, because they run no repository program. Their reconcile `readWorkspace` keeps the 001 gate.
- The submodule of `openSubmodule` gets its own trust state through the 004 D12 flow. No approval comes from the parent.
- `-c` items: `blame.markIgnoredLines`, `blame.markUnblamableLines` (`readBlame`), and `core.autocrlf`, `core.eol`, `core.ignorecase`, `core.excludesFile`, and on Windows `core.longpaths` (shadow context only). Each applies to one process. No configuration file changes.
- Logs: kinds, IDs, codes, reasons, and counts only. No path, editor text, blame line, or `recycledPath`.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- After a `delete` or `ignore-save` outcome, the renderer runs `readWorkspace`. A Delete with tracked files also refreshes the History Working directory row.
- Cancel is never rollback. A canceled Delete states each file outcome from the fresh read. A canceled Save states the fresh target state.
- A History view refresh drops the retained listing and the selected file when the commit row leaves the view. Superseded in part by 012 (2026-11-25): the listing also retains the shown patch of each read file, and the drop removes it (012 contract Δ8).

## Δ9 Error codes (001 §9)

| Code | Reasons | Meaning |
|---|---|---|
| `BLAME_UNAVAILABLE` | `no-history`, `binary`, `submodule`, `size`, `lines`, `ignore-revs-file-missing`, `no-previous`, `path` | Blame cannot run for this file. No blame process starts. |
| `UNSUPPORTED_COMPARISON` (001) | `readCommitFile` uses the 001 reason `path` | The path is not valid UTF-8, so no argv item can carry it. Or the path is a Windows path name (Δ3 head, "Windows path names"). |
| `UNSUPPORTED_COMPARISON` (001) | adds `submodule-unborn` (2026-11-03, Δ4) | The submodule HEAD names a branch without a commit, so Stage file has no commit to record. |
| `UNSUPPORTED_COMPARISON` (001) | adds `submodule-not-located` (2026-11-04, Δ4) | Arbareto cannot find the Git repository of a moved submodule at its path. So Stage file has no commit to record. |
| `SUBMODULE_UNAVAILABLE` | `not-submodule`, `submodule-not-initialized`, `path` | The open cannot start. The parent stays open. `readSubmoduleChange` uses only `path`: the preview cannot pass the path to Git. |
| `WORKBENCH_UNAVAILABLE` (004) | adds `conflicted`, `submodule`, `nested-repository`, `no-recycle-bin`, `long-path`, `nothing-to-delete`, `ignore-link`, `ignore-folder`, `ignore-not-utf8`, `ignore-nul`, `ignore-lone-cr`; keeps the 004 reasons `ignore-not-regular`, `ignore-size`, `limit`, `path`, and `unreadable`; removes `ignore-exists`, `ignore-not-text` | The action cannot run. No file changes. |
| `STALE_REVIEW` (001) | adds `files-changed`, `ignore-changed` | A bound fact changed after the review. Nothing changes. |
| Submodule work reasons (`readSubmoduleWork` entries) | `programs`, `failed` | Arbareto did not check this submodule for local edits. Not an error code. |
| `UNKNOWN_TARGET` (001) | adds `absent` | The reveal target does not exist on disk. |

- `ignore-revs-file-missing` carries `path`, the value as configured.
- `not-regular` is a per-file outcome of `fileDelete` and `fileReplace` (Δ6), not a `WORKBENCH_UNAVAILABLE` reason.
- `path` of `BLAME_UNAVAILABLE` is the 001 reason of a path that is not valid UTF-8 or a Windows path name (Δ3 head). It carries no `path` field.
- Reused: `BUSY`, `CONFLICTED`, `OPERATION_IN_PROGRESS`, `APPROVAL_EXPIRED`, `STALE_SELECTION`, `TRUST_REQUIRED`, `TRUST_CHANGED`, `MALFORMED_GIT_OUTPUT`, `OUTPUT_LIMIT`, `OBJECT_MISSING`, `GIT_FAILED`, `DEADLINE`, `CANCELED`, `FAILED_WITH_EFFECTS`, `REPOSITORY_CHANGED`, `INVALID_REQUEST`.

## Δ10 Required contract checks (001 §10)

- Schema tests and golden vectors for every new operation, code, reason, phase, private request, and context, in Bun and Rust.
- Vector tests for the raw record parser, both blame grammars, the line map, the ignore codec, and `tree-order.ts`.
- The service builds the new command arrays (001 §6). The shell keeps no per-command list for registered runs. A Rust test admits the new registered arrays. The `ignorePreview` context admits only the Δ6 shadow arrays.
- The Rust check of `src-tauri/src/schema.rs` reads each new vector of `native-first-envelope`, `mutation-request`, `progress`, and `process-request`.
- T115: schema tests and golden vectors for the `script` value `submoduleWork`. Rust and Bun tests for each Δ6 `submoduleWork` refusal. A text test proves that the script runs the arrays of `submoduleToplevelArgs`, `submoduleConfigListArgs`, and `submoduleStatusArgs`.

## Δ11 WSL repositories (001 §11)

- §11 "No working-file content crosses" changes for the ignore editor (spec FR-043). These crossings are allowed:
  - Out of the distro: the bytes of one ignore file, at most 1 MiB, through `fileFacts` `content`.
  - Into the distro: the editor text on the stdin of `hash-object --stdin` (preview) and in the `wslFiles` `replace` input (save); the preview path lists on the stdin of `check-ignore`.
- New `wslFiles` mode `delete`: per entry, `chdir` to the worktree root, then for each folder on the way `lstat` (a directory, no link), `chdir` into it, and `stat(".")` with the device and inode of that `lstat`. Another result gives `stale`. At the target, `lstat` of the last name with the bound type, then the size, `st_mtime` in the `lastWrite` form, and the SHA-256 of a bound file through an `O_RDONLY|O_NOFOLLOW` open whose `fstat` device and inode equal the `lstat`. Then `unlink` of the last name in the working folder. Per folder: the same walk to its parent, then `rmdir` of the last name; `ENOTEMPTY` or `EEXIST` gives `kept`. A stop, a deadline, an output that ends early, or an exit status other than 0 gives the request reply `interrupted` (Δ6). Amended (2026-12-22, 025 T011): after the entry count, stdin holds the depth and the inode of the tree folder, or `0` and `-` (025 contract Δ6). In the walk, another inode at that depth gives `stale` for an entry and `kept` for a folder.
- New `wslFiles` mode `replace`: plan D10 WSL steps, with the walk of mode `delete` to the parent folder. Each later step names the last name only. A link on the way or at the target, or `st_nlink` other than 1, gives `refused not-regular`.
- New `wslFiles` mode `scratch`: `create` makes the shadow folder and its `s` and `c` folders with `mkdir` mode 0700 under `/tmp` with the data-model §13 name. `remove` deletes one shadow folder depth-first, only below a name that starts with `arbareto-preview-`, and never through a link: it opens `/tmp` and each folder with `O_RDONLY|O_DIRECTORY|O_NOFOLLOW`, enters it with `chdir`, compares the `stat(".")` device and inode with the `lstat` of the name, and then uses only relative names with `lstat`, `unlink`, and `rmdir`. `sweep` lists the `arbareto-preview-*` entries whose `lstat` owner is the distro user (`$<`) for the leftover rule.
- The shadow Git commands run inside the distro through the wrapper in mode `read`: `git --no-lazy-fetch -C /tmp/<shadow>/<s|c> --git-dir=.git <array without --no-lazy-fetch>`, with `GIT_INDEX_FILE` `<cwd>/.git/index` or `<cwd>/.git/exclude.index`. The arrays are the Δ6 arrays without `-c core.longpaths=true`. The run takes the WSL Git of the shadow's distro; another Git gives `INVALID_REQUEST`.
- `revealPath` with `folder` takes the UNC form of the folder.
- New fixed script `submoduleWork` in `src/contracts/wsl-process.json` (T115). Only the `run` field `script` starts it (Δ6). It runs the Δ3 `readSubmoduleWork` "WSL route" phases in one `wsl.exe` run per phase. Each Git command passes `--no-lazy-fetch` first. Each output goes through `head -c <bound + 1>` into a file in `dir`, so the script holds at most `bound + 1` bytes per command.

## Δ12 Submodules (001 §12)

- The Submodules group row menu adds "Open submodule". Enter and a double-click open the row.
- A row with action `clone` or `reuse` has no `.git` entry (001 §12 "Actions"), so Open submodule is unavailable for it in the renderer. The service checks of `openSubmodule` decide every other case.
- `readSubmoduleChange` and `readSubmoduleWork` run fixed commands inside a submodule, as `reviewSubmodules` does. This amends the 001 §7 sentence "Superproject reads never start Git inside a submodule.". The parent status keeps `--ignore-submodules=dirty`.
- Stage file of a moved gitlink runs the plan D20 reads inside the submodule (Δ4). This amends the §12 sentence "Hunk and file staging refuse submodules with reason `submodule`.".
- Every other §12 rule stays.

## Δ13 Changes to 002 deltas

- 002 spec Scope Boundaries: historical diffs and blame are in feature 005. The Files tab and branch filtering stay out.
- 002 Δ3 views: `readCommitChanges` and `readBlame` take the view topology and shallow set. A view release drops their retained results.
- The 001 commit details line "Changed files are not shown in this version." goes.
- 002 Δ6 `run` field `script` (T115): only the `registeredOperation` context takes it. The old text is "Its only value is `matchingProbe`". The new text is "Its values are `matchingProbe` and `submoduleWork`".
- 002 Δ6 refusals (T115): "a policy other than `search`" applies to `matchingProbe` only. A `submoduleWork` run takes only `read` and has its own refusals (Δ6).
- 002 Δ11 "New fixed script `matchingProbe`" (T115): `src/contracts/wsl-process.json` also holds the fixed script `submoduleWork` (Δ11).

## Δ14 Changes to 003 deltas

- 003 FR-020 sidebar state: the gone state shows as the icon mark of plan D13 with its tooltip, not as the visible text ", not present". The text "Upstream gone" stays in the branch list and the card.

## Δ15 Changes to 004 deltas

- 004 Δ3 `reviewWorkbench` `ignore`, its plan, and its run steps go. `ignore-save` replaces them.
- 004 Δ6 `fileAppend` goes. `fileReplace` replaces it.
- 004 Δ9 reasons `ignore-exists` and `ignore-not-text` go.
- 004 Δ3 `revealPath`: the folder form and the `absent` reason above.
- 004 contract gap "A WSL `ignore` review refuses with `WORKBENCH_UNAVAILABLE` reason `unreadable`" closes (Δ11).
- 004 contract gap "`fileAppend` for `absent` creates the file and then writes" closes, because `fileReplace` renames a complete temporary file.

## Contract gaps

- Windows path names, known limit (research.md R19, review of 2026-11-28): `git status` itself resolves a crafted index name. A review probe gave `1 A.` for an index entry that names the absolute path of an existing file. Arbareto runs status on every open and refresh, so its index-side checks are defense in depth. Any Git client shares this limit. A tree name cannot carry such a name into the index, because checkout refuses it. A workspace refusal waits for a user decision (tasks.md T132).
- Windows path names, Known limit, unverified (research.md R19): Git blame itself follows a rename from such a name in history. For an absolute name, Git resolves that name before it fails. Arbareto cannot stop that step.
- Windows path names, unverified (research.md R19): a network contact for a UNC name is not proven. The audit probes used only local names.
- The Recycle Bin call takes a path (`SHCreateItemFromParsingName`), and the Shell resolves it again for the move. Between `PreDeleteItem` and the move, two changes reach another item (spec FR-031). First, a swap of the last path component. Second, another program empties a folder on the path and makes it a junction. The held folder handle does not block that, because `FSCTL_SET_REPARSE_POINT` needs only `FILE_WRITE_DATA` or `FILE_WRITE_ATTRIBUTES` and an empty folder (MS-FSA 2.1.5.10.37), and share modes do not control attribute access. The `PreDeleteItem` identity compare catches both changes when they happen before it.
- The WSL `delete` and `replace` modes hold each folder on the path as the working folder after a device and inode check, and act on the last name only. A swap of the last name between its check and the act reaches the swapped item.
- The `fileReplace` target handle shares `DELETE`, so the rename can replace the target. Another program can rename a file over the target name between the stale check and the rename. Save then replaces that file, and the fresh digest names the outcome.
- `name-case` needs one `fileFacts` entry per folder of an input path without an exact `.gitignore`. In WSL, each frame of 64 entries is one `wsl.exe` run, so the base build of a repository with many folders can take long. P9 measures it.
- Files above 1 MiB bind only size and `lastWrite`. An edit that keeps both goes unnoticed (spec FR-030).
- A Windows warning dialog of `FOF_WANTNUKEWARNING` waits for the user. It can hold the `fileDelete` reply past its deadline, because `PerformOperations` returns only after the dialog.
- A crash between the temporary-file create and the rename of `fileReplace` leaves `.arbareto-<hex>.tmp` next to the target. The next status read shows it as an untracked file.
- The ignore preview is exact for one snapshot. An external change during a preview can make that preview differ from the next state. The next snapshot builds a new base.
- `hash-object --stdin-paths` in the shadow reads each real `.gitignore` by path after its `fileFacts` check. A swap to a link in that window gives the shadow other bytes. The self-check catches it only for S inputs.
- A preview folder below an expanded folder counts by its files, unless the base already holds it as a folder input. So "Preview not available: paths" can show earlier than the exact collapse would allow.
- The renderer finds the parent recent entry by `current: true`. A recent entry that other opens push out of the 20 entries gives "Open the parent repository with Open repository.".
- The `diff -U0` options of "Blame before this commit" follow the user's diff configuration, such as `diff.algorithm`. The mapped line is the line of Git's own zero-context diff under that configuration. `--inter-hunk-context=0` keeps `diff.interHunkContext` out.
- `blame.ignoreRevsFile` values that the shell `below` rule refuses, such as a value outside the worktree or with a `..` component, pass to Git unchecked. A missing file there gives `GIT_FAILED` with the output tail. `config --type=path` removes the prefix rules but not this gap, because `fileFacts` checks only paths below the worktree root.
- Stage file of a moved gitlink reads the submodule HEAD again at step 7. A commit inside the submodule between that read and the publication goes unseen. The index then records the commit of the step 7 read, and the next status shows the submodule as moved again.
- `readSubmoduleWork` checks the submodule settings in step 2 and runs status in step 3. A settings change between the two steps is not seen. The next snapshot checks again.
- A cancel or a deadline of a WSL `submoduleWork` run ends its scope with SIGKILL. The `EXIT` trap then does not run. The `/tmp/arbareto-probe-<uuid>` folder then stays, as for the 002 matching probe. Nothing removes it. It holds the bounded output of the last commands: config listings or status records of the submodules. Mode 0700 keeps it private to the distro user.
- A submodule with a repository-controlled status program gets no local-edit check. No approval path exists for it in the parent window. Open submodule gives it its own trust (spec FR-050). A later feature can reuse that approval.
- `FileDispositionInfoEx` and `FileRenameInfoEx` need a file system with POSIX delete and rename support. Another file system gives `error`, and the file stays (plan O-4).
- Exception (T128, user decision 2026-11-24): a `fileReplace` POSIX rename can give Win32 87, 50, or 1. Then one classic replace runs on the same handle (plan D10 "Fallback", 001 contract §6 "Index publication"). The reply maps the status of the classic replace as for the POSIX rename. A name collision gives `stale`. Another failure gives `error` with its code. The target stays. An existing target over SMB gives `error` with `access-denied`, because the check holds the target handle (research.md R9).
