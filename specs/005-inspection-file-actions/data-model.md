# Data Model: History Inspection and Commit View File Actions

Each section names its source. Field names are contract names. "001 data-model §n", "002 data-model §n", and "004 data-model §n" name the earlier models.

## 1. Commit changes (`readCommitChanges` result)

- `changesId`: a contract §2 identifier. The service keeps one listing per history view (plan D3).
- `viewId`, `oid`: the request values. `oid` is a row of the view.
- `parents`: the row parents in Git order, from the view topology. 0 to 64 OIDs (002 `HISTORY_PARENTS_PER_COMMIT`).
- `base`: `{kind: "parent", index, oid}`, `{kind: "empty-tree", oid}`, or `{kind: "shallow"}`.
- `files`: one entry per raw record, in Git's output order. Empty for `shallow`.
  - `fileId`: the 0-based record ordinal of this listing.
  - `status`: `added`, `deleted`, `modified`, `renamed`, or `type-changed` (raw A, D, M, R, T).
  - `score`: 0 to 100 for `renamed`, else absent.
  - `pathBytes`: the base64 path bytes. For `renamed`, the new path.
  - `oldPathBytes`: the base64 old path for `renamed`, else absent.
  - `kind`: `submodule` when either mode is 160000, `link` when either mode is 120000, else `file`.
- `completeness`: `complete`, or `limited` with `code` (`STATUS_LISTING_RECORDS`, `STATUS_LISTING_BYTES`, or `COMMIT_CHANGES_RESULT_BYTES`) and `shown`.
- Retained only in the service: the raw record bytes and offsets, the modes, and the object IDs of each entry.
- Validation: the raw grammar of plan D3 step 6. Status C, U, X, B, or another byte refuses the listing with `MALFORMED_GIT_OUTPUT`. Modes are six octal digits. OIDs match the object format. An added entry has the old mode 000000 and the zero OID; a deleted entry has the new mode 000000 and the zero OID.
- Lifetime: until the next `readCommitChanges` of the view, a view release, or a registration release. Then `UNKNOWN_TARGET`.

## 2. Commit file (`readCommitFile` result)

- `changesId`, `fileId`: the request values.
- `facts`: `{rename?: {oldPath, score}, mode?: {old, new}, submodule?: {old: oid | null, new: oid | null}, typeChange?: {old, new}}`. The kinds of `typeChange` are `file`, `link`, and `submodule`.
- `binary`: true when the numstat record holds `-` and `-` (git-diff(1) `--numstat`).
- `patch`: the base64 canonical patch, or null for a binary file, a submodule, a type change, and a pure rename or mode change without a hunk.
- `completeness`: `complete`, `limited` with `CANONICAL_DIFF_BYTES` or `CANONICAL_DIFF_LINES`, or `limited` with `OBJECT_MISSING` and the 001 remedy.
- Validation: `parsePatch` with the rename header rules, and `parseNumstat` with the old path for `renamed`.

## 3. Tree order key

- Source: plan D4. `src/contracts/tree-order.ts`.
- `components`: the path split at `/`, as bytes.
- `folded`: each component with the bytes 0x41 to 0x5A raised by 0x20.
- `folder`: true for a folder row, a submodule row (porcelain v2 `<sub>` starting with `S`, or a History entry of kind `submodule`), and a nested-repository row (an untracked record ending with `/`).
- Order: compare at the first differing component. A folder comes before a file. Then `folded` by unsigned bytes. Then raw bytes. A path that ends first, where the other path continues, is the file side.
- Built once per read for each row. Never from `localeCompare`, `Intl.Collator`, or `toLowerCase`.

## 4. Delete review (retained, one use)

- Source: plan D6, contract Δ3 `reviewWorkbench` `delete`.
- `workbenchToken`: a contract §2 identifier. Lifetime 60 s (`APPROVAL_LIFETIME_MS`).
- `mode`: `recycle` or `permanent`.
- `entries`: per path `{entryId, pathBytes, category, expected}`.
  - `expected`: the `fileFacts` fact at review. `file`: `size`, `lastWrite`, and `digest` (SHA-256) up to 1 MiB, or `bound`. `link`: `tag` and `target`.
- `folder`: the folder bytes of a folder Delete, or null.
- `folders`: the candidate folders of a folder Delete, deepest first (plan D6 step 4).
- `bound` (checked by `runWorkbench`): the snapshot ID, the repository generation, the operation markers, the conflicted count, and every `expected` fact.
- Plan fields (to the renderer): `mode`, `entryIds`, `files`, `tracked`, `folder`, `wsl`.
- Validation: 1 to 10,000 entries (`MULTI_FILE_ACTION_FILES`), all of the Changes list of that snapshot, categories `unstaged` or `untracked`. A folder Delete holds exactly the Changes entries below the folder. Refusals: contract Δ9.
- State transitions: `reviewed` → `checking` → `deleting` → `removing-folders` → `reconciling` → terminal. A stale check ends at `checking` with nothing deleted.

## 5. Delete result

- Per path: `outcome` one of `recycled`, `deleted`, `kept`, `changed`, `absent`, `not-regular`, `error`, `stopped`, with `code` for `error`, and `recycledPath` for `recycled` (the parsing name of `psiNewlyCreated`, Windows only).
- Per candidate folder: `removed`, `kept` (not empty), `absent`, `not-regular`, or `error` with `code`.
- The outcome table of plan D6 maps the shell reply and the fresh fact to the outcome.
- `state`: the 001 data-model §7 outcome: `succeeded`, `failed`, `failed-with-effects`, or `canceled`, by the plan D6 "Response state" order. A removed file wins over a Cancel.
- `recycledPath` never enters a log line. Tests use it to purge their own items.

## 6. Ignore file (`readIgnoreFile` result)

- Source: plan D8.
- `target`: `gitignore` or `exclude`.
- `file`: the path in Git's form: `<worktree root>/.gitignore`, or the `rev-parse --path-format=absolute --git-path info/exclude` result.
- `state`: `absent` or `file`.
- `text`: the decoded text, with each CRLF replaced by LF and without the BOM. Empty for `absent`.
- `lineEnding`: `lf`, `crlf`, `none` (no line break; Save uses LF), or `mixed` (LF lines and CRLF lines; Save needs the form in the request).
- `lineCounts`: `{lf, crlf}`, only for `mixed`. `lf` counts the LF without a CR before it, and `crlf` counts each CRLF. Both are at least 1. A last line without a line break counts in neither.
- `bom`: true when the bytes start with EF BB BF.
- `expected`: `absent`, or `{size, sha256}` of the bytes on disk.
- Validation: at most 1 MiB, strict UTF-8, no NUL, no CR that no LF follows (also as the last byte). Refusals: `ignore-link`, `ignore-folder`, `ignore-not-regular`, `ignore-size`, `ignore-not-utf8`, `ignore-nul`, `ignore-lone-cr`, `unreadable`, `path`.
- The text is untrusted. The renderer shows it as plain text only.

## 7. Ignore preview

- Source: plan D9.
- Request: `target`, `text` (base64 of the UTF-8 bytes of the editor text, LF form, at most 1 MiB decoded), `snapshotId` (the shown `readWorkspace` snapshot), and the optional `lineEnding` (`lf` or `crlf`, the selected form). The renderer sends it always when a form is selected (plan D8). The candidate takes `lineEnding` when present, else the file form, and LF for a `mixed` file. Git drops one CR before each LF, so the form changes no preview verdict (plan D9 "Trigger").
- Base (service memory only, one per workspace and target):
  - `snapshotId`, `target`, the S text bytes (the file on disk at base build).
  - `tracked`: the T paths with mode, stage, and the skip-worktree tag.
  - `untracked`: the U records, each `file`, `folder`, or `nested-repository` (an expansion that prints only `<d>/`).
  - `expansions`: per folder record, the cached expansion records.
  - `realIgnored` and `realTracked`: the RI and RT self-check listings (plan D9).
  - `sVerdicts`: per input, ignored or not under S, with the pattern source.
  - `selfCheck`: `passed`, or the failure reason.
- Result, one of:
  - `{preview: {newlyIgnored, noLongerIgnored, trackedMatched, notices}}`. Each group is `{count, paths}` with at most 1,000 base64 paths by `comparePaths`. `trackedMatched` is a count. `notices` holds at most 100 entries `{kind: "link" | "inside-ignored", pathBytes}` and a `more` count.
  - `{unavailable: {reason, bound?}}` with `reason` one of `paths`, `listing`, `name-case`, `shadow-copy`, `self-check`, `unreadable`, `deadline`.
- A failed Git step ends the response `failed` with its code. The renderer shows it as "Preview not available: Git failed with <code>.".
- Verdict rule: a `check-ignore -v -n` record whose pattern field is not empty and does not start with `!` is ignored.
- Lifetime of the base: until another `snapshotId` or target, a registration release, or a service exit.

## 8. Ignore save review (retained, one use)

- Source: plan D10.
- `workbenchToken`, lifetime 60 s.
- `target`, `file`, `expected` (the loaded state).
- Request `lineEnding`: optional, `lf` or `crlf`. A `mixed` file requires it, else `INVALID_REQUEST` after the size and digest check. Any other file may carry it. The renderer sends the selected form always when one is selected (plan D8). A form other than the file form is a conversion.
- `bytes`: the BOM when the file has one, then the text in the request form for all lines, or in the file's line-ending form without a request form.
- `after`: `{size, sha256}` of `bytes`.
- `bound`: `expected`, the repository generation, and the Arbareto mutation markers (001 FR-015). The Git operation state and the conflicted count are not bound, because Save runs during an unfinished operation and with conflicts (spec FR-046).
- Validation: the request text decodes from base64 to strict UTF-8 of at most 1 MiB. A CR byte gives `INVALID_REQUEST` (contract Δ3). A NUL passes the schema, and the review refuses it with `ignore-nul` (contract Δ3). `bytes` at most 1 MiB, else `ignore-size`.
- Result: `replaced`, or the 001 outcome with `STALE_REVIEW` `ignore-changed`, `stale`, `not-regular`, `stopped`, `interrupted`, or `error {code}`, cross-checked by the fresh target digest.

## 9. Submodule open and the parent chain

- Request: `repositoryId` (the parent), `path` (worktree-relative text, `/` separators).
- Checks: plan D11 steps 1 to 6.
- Result: the 001 `chooseRepository` registration result of the submodule.
- Parent chain (renderer, window session): a stack of at most 8 entries `{entryId, name, path}`. `entryId` is the recent entry that `listRecentRepositories` marked `current` before the open, or null. `name` is the last path component of `path`.
- Transitions: Open submodule pushes. Open parent repository pops on success and clears the stack on failure. Every other open clears the stack.

## 10. Blame request and result

- Source: plan D12.
- Request `source`: `{changesId, fileId}`, `{snapshotId, entryId}`, `{blameId, line}`, or `{blameId}`. `{blameId}` gives the commit and path of the retained result (its `commit` and `pathBytes`). Steps 1 to 6 run with the new options. `focusLine` is absent. An unknown ID gives `UNKNOWN_TARGET`. The generation is not checked, as for `{blameId, line}`. `options`: `ignoreWhitespace`, `detectMoves`, `detectCopies`, `ignoreList` (booleans). Superseded in part by 014 (2026-11-25): `source` also takes `{treeId, folderId, record}` (`BlameTreeFile`, 014 contract Δ3 `readBlame`).
- Result:
  - `blameId`: a contract §2 identifier. One retained result per workspace.
  - `commit`: the blamed commit OID. `pathBytes`: the blamed path.
  - `content`: the base64 file bytes, at most 4 MiB. `lines`: the line count N, at most 100,000.
  - `ignoreList`: `none`, `on`, or `off` (the toggle state of this run).
  - `groups`: in final line order, each `{commit, origStart, finalStart, count, ignored, unblamable}`. `commit` is an index into `commits`. `ignored` and `unblamable` are true only from the porcelain markers.
  - `commits`: one entry per distinct (oid, previous, filename) origin (blame.h `blame_origin`). An `oid` can repeat. Each `{oid, author, authorMail, authorTime, authorTz, summary, previous: {oid, pathBytes} | null, filenameBytes, shallow}`. Text fields are the raw bytes as base64, because `--encoding=none` gives Git's stored bytes. `authorMail` holds Git's bytes, with the angle brackets.
  - `focusLine`: for a `{blameId, line}` source, the data-model §11 mapped line, an integer from 1 to `lines`. Absent for the other sources, and absent when `lines` is 0.
- Validation: the groups cover 1 to N exactly once; `previous` OIDs match the object format; `authorTime` is an integer; `authorTz` matches `[+-][0-9]{4}`.
- Progress event `blame`: `{blamed, total}` in incremental mode, at most 4 per second; no counters in porcelain mode.

## 11. Blame before mapping

- Input: the retained result, a line L. The group g with `finalStart ≤ L < finalStart + count`. The commit X of g with `previous {P, Q}`.
- `o = origStart + (L - finalStart)`, the line in X's version of `filename`.
- Hunks of `diff -U0 <blob Q at P> <blob filename at X>`: `(a, b, c, d)` from `@@ -a[,b] +c[,d] @@`, with an omitted count of 1.
- Map: a hunk with d > 0 and c ≤ o < c + d gives a, or a + 1 when b = 0. Otherwise o + Σ(b − d) over the hunks that end before o. A hunk with d > 0 ends at c + d − 1. A hunk with d = 0 ends at c, because Git prints the new line before an empty range as c (xdiff `xdl_format_hunk_hdr`, F9). The result clamps to 1 and the line count of Q. A Q without lines gives no mapped line.
- Output: the new blame request `{source: {blameId, line: L}}` runs for `(P, Q)`, and its result carries the mapped line as `focusLine` (§10).
- No `previous`: reason `no-previous`.

## 12. Branch tracking facts

- `BranchEntry` (004 data-model §1) gains the required `upstreamPresent` (boolean or null): false when `upstream` is null; else false for the 003 track state `gone` of the paired tracking entry and true for another state; null without a paired entry (unknown, no mark).
- Gone: `upstream !== null && upstreamPresent === false`. The sidebar takes `gone` from the 003 track state of its tracking label.
- `RefEntry` (001 data-model §4) gains `nameBytes` (base64 raw name bytes) exactly when `invalidUtf8` is true. The References tree keys on these bytes (§3).
- Card facts (renderer, no new read): `name` (the full ref name without its namespace), `upstream` (short name or null), `gone`, `tracking` (the 003 `ahead` and `behind`, or null), `heldBy` (from the latest `readBranches`, or unknown when none is loaded). A remote row holds only `name`.

## 13. Shadow folder (shell)

- Source: plan D14, contract Δ6 `shadow`.
- `shadowId`: a contract §2 identifier, bound to one operation.
- Path: `<launch directory>/preview/<pid>-<creation time>-<16 hex>` on Windows, or `/tmp/arbareto-preview-<pid>-<creation time>-<16 hex>` in a WSL distro. `<pid>` and `<creation time>` name the shell process. The launch directory is the per-user app local data folder, or the launch folder below `ARBARETO_PROFILE_ROOT` (`service.rs:108-113`). It is never the install folder.
- Lifetime: until its operation ends, also after Cancel, `closeJob`, or a service exit. Leftovers whose owner process record does not exist go at the next create.
- Files: two shadow repositories, `s` (saved text) and `c` (candidate text). Each holds its `.git`, `.git/index`, `.git/exclude.index`, the ignore files, and the empty folders of the folder inputs. On Windows, the folder also holds the empty file `empty.gitconfig`, which `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` name (contract Δ6).

## 14. View state (renderer, not stored)

- History, per view: `changes` (§1), `parent` (index), `selectedFile` (`fileId`), `fileFilter`, `layout` (`tree` or `flat`), `blame` (§10 with the selected line and the source to return to), `tab` (`commit` or `changes` in the constrained profile).
- Commit view: the delete review (§4) while its confirmation shows; `ignoreEditor`: `{target, loaded (§6), text, selection, preview (§7) or null, previewState: "idle" | "updating" | "unavailable", stale: boolean}`.
- Window: the parent chain (§9).
- A new snapshot keeps the selected file when its path still exists, and drops it otherwise. The Commit view marks and their Shift anchor follow the 004 data-model §14 rule: they stay by list, category, and path bytes. A new snapshot rebuilds the ignore preview base at the next preview.

## 15. Submodule change (`readSubmoduleChange` result, 2026-10-31)

- Source: `{kind: "workspace", snapshotId, entryId}` for a Changes or Staged row, or `{kind: "commit", viewId, oid, parent, record}` for a History row. `record` is the index of the raw record in the retained §1 listing.
- `path`: literal path bytes and the display path. `kind`: `submodule` or `nested` (plan D19 "Kind").
- `old` and `new`: full object IDs or null. Null marks an added or a deleted gitlink.
- `state`:
  - `commits`: `added` and `removed` counts (exact, from `rev-list --left-right --count`), and `addedCommits` and `removedCommits`, each at most 50 `{oid, subject}` in Git's log order. `subject` is the lossless display text of the subject bytes (001 data-model "Display text").
  - `missing`: `which` is `old`, `new`, or `both`. No counts.
  - `not-initialized`: no counts and no IDs beyond `old` and `new`.
  - `not-located`: a moved gitlink (plan D20 rule 2) whose plan D11 check 3, 4, or 5 failed. No counts. Check 3 maps to `not-located` on purpose (orchestrator decision 2026-11-04). Then the status and the index of one snapshot disagree. Such a snapshot refuses the same way, and the next refresh reads again.
  - `single`: an added or a deleted gitlink. No counts.
- `limited`: true when the `log` output reached its bound. The counts stay exact.
- Refusal: `SUBMODULE_UNAVAILABLE` with `{reason: "path"}` replaces the result (contract Δ3).
- Lifetime: none retained. A new selection cancels the read.

## 16. Submodule work state (`readSubmoduleWork` result, 2026-10-31, pages T114)

- Binding: `snapshotId` of the `readWorkspace` result that it extends, and the `page` of the request. A result that ends after a newer snapshot arrived still shows its entries, as older entries. They stay until a page of a newer cycle replaces them, or until the end of that cycle drops them. This is a user decision of 2026-11-13 (plan D19 "Rows across snapshots").
- `entries`: at most 16 (`SUBMODULE_WORK_PAGE`), the positions of the page (contract Δ3 "Pages"). All pages of one snapshot hold at most 256 positions. First, one entry per gitlink of the index, in index order. Then one entry per unlisted moved gitlink. Each holds the literal path bytes, the display path, and one state:
  - `not-initialized`: plan D11 check 4 or 5 failed. No submodule process ran after it.
  - `not-located`: the same failure for a moved gitlink (plan D20 rule 2). An unlisted moved gitlink also gets this state. It has no stage-0 gitlink entry in the snapshot index (check 3). Check 3 maps to `not-located` on purpose (orchestrator decision 2026-11-04). Then the status and the index of one snapshot disagree. Such a snapshot refuses the same way, and the next refresh reads again.
  - `checked`: `modified` (a `1`, `2`, or `u` record in the submodule status) and `untracked` (a `?` record).
  - `unchecked`: `reason` is `programs`, or `failed` with the error code.
  - Amended (2026-12-22, 004 T188): a `checked` or `unchecked` entry of a moved gitlink also holds `relation` and `recorded`. `relation` is `ahead`, `not-ahead`, or `unknown` (contract Δ3 step 4). `recorded` is the index object ID that the answer is for. No other entry holds them.
- `limited`: the count of gitlinks and unlisted moved gitlinks that have no entry on any page. Each page of one snapshot gives the same value.
- `next`: the next page, an integer from 1 to 15, or null on the last page. The renderer follows only `next` and the page cycle rule (contract Δ3 "Page cycle"). It never infers a later page from the entry count.
- `extraRows`: the entries of this page with `checked`, `modified` or `untracked` true, and no record in the parent status. The renderer lists them in Changes (spec FR-075).
- Join (renderer): the pages of one cycle join in page order, not in arrival order. The joined `entries` and `extraRows` equal those of one read of all positions.
- Counts: the Changes count, the folder counts, and the History Working directory count add the `extraRows` of each page when the page arrives.

## 17. Gitlink stage binding (2026-11-03)

- Scope: a retained comparison or a multi-file item of a moved gitlink (plan D20 rule 2).
- `head`: the full object ID that `rev-parse --verify -q HEAD` printed inside the submodule. The `readComparison` result carries it as `gitlink: {oid}`.
- The binding of the 001 data-model §6 row "File approval" applies with `working: null`. `head` takes the place of the working-file values.
- At the comparison read, a failed step 1, 2, or 3 binds no `head`. The decision gives reason `submodule-not-located`. A path that is not valid UTF-8 gives reason `path`.
- Checkpoints: plan D20 rule 2 steps 1 to 4 run again. Another `head` or a failed step gives `STALE_SELECTION`.
- Lifetime: the lifetime of its comparison or of its multi-file request.
