# Operation Contract Deltas: Diff View Options and Comparisons

**Feature**: `specs/016-diff-options` | **Base contracts**: `specs/001-desktop-qualification/contracts/operations.md`, `specs/005-inspection-file-actions/contracts/operations.md`

This file lists only the changes. Every rule of the base contracts stays unless a delta names it.

## Δ1 `DiffView` schema

```ts
DiffView = z.strictObject({
  whitespace: z.enum(["all", "eol", "change", "ignore-all"]),
  context: z.int().min(0).max(CANONICAL_DIFF_LINES),
  words: z.boolean(),
})
```

- `limits.ts`: `DIFF_CONTEXT_DEFAULT = 3`, `DIFF_CONTEXT_MAX = CANONICAL_DIFF_LINES`.
- `commands.ts`: `WORD_DIFF_REGEX = "[^[:space:]]+"` (research.md P5).

## Δ2 Existing reads gain `view`

- `readComparison` payload: `{ ...current, view: DiffView.optional() }`.
- `readCommitFile` payload: `{ ...changesFile, view: DiffView.optional() }`. It also accepts a `changesId` of a comparison listing (Δ3).
- Each result gains the optional `view`: the applied view. An absent `view` means the default view (data-model §1).
- The content form uses two optional result fields. `words: WordHunk[]` holds the word rows. `whitespaceOnly: true` marks the whitespace-only state. A result with neither field has the `lines` form.
- The schema keeps the forms exclusive. `words` needs `view.words`. `whitespaceOnly` needs a whitespace mode other than `all`, no `words`, and no hunk (`readComparison`) or a null `patch` (`readCommitFile`).
- A `words` view with a hunk (`readComparison`) or a non-null `patch` (`readCommitFile`) needs `words`. The `words` form sends its porcelain word-diff section as `patch`.
- Git forms (research.md R2): the existing patch form, then `diffViewArgs(view)`, then `--` and the paths. The numstat form stays without view arguments.

## Δ3 New read `readCompareChanges`

- Payload: `{ ...snapshot, viewId: Identifier, left: Side, right: Side }`. `Side` is data-model §5. `head` is valid only as `left`. `working-tree` is valid only as `right`. `ref` must start with `refs/heads/` or `refs/remotes/` and pass `check-ref-format` rules in the service (`branch-name.ts`).
- Result: `{ changesId, left: {oid, subject}, right: {oid, subject} | {workingTree: true}, state: "listed" | "same-commit", entries, completeness }`. `entries` and `completeness` follow the 005 `readCommitChanges` result.
- Git forms:
  - Branch: `for-each-ref --format=%(objectname)%00%(objecttype)%00%(refname) -- <ref>`. Keep the record whose refname equals `<ref>`. None, or a type other than `commit`: `UNKNOWN_TARGET`.
  - Subject: the 005 history read form for one commit.
  - Two commits: `diff-tree -r -z --raw -M -l1000 <left> <right>` (`commitChangesArgs`).
  - Working tree (user decision 2026-12-11, option C2, read-only listing on the repository index; research.md R7):
    - Step 1: `diff-index -r -z --raw -M -l1000 --ignore-submodules=dirty <left> --` on the repository index, as a `read` policy run. No run sets `GIT_INDEX_FILE`. The parse accepts the zero ID on the working side of each record.
    - Step 2: a candidate has status `M`, equal modes, a mode of `100644`, `100755`, or `120000`, and the zero ID on the working side. Run `diff-index --numstat -z --no-textconv --no-ext-diff --no-relative --ignore-submodules=dirty <left> -- <candidate paths>`, in batches under the §6 command-line bound. No record for a candidate: drop it. A `-` `-` record: step 3. Any other record: keep it. A record present means keep, also `0` `0`: a candidate deleted after step 1 prints `0` `0` when the file was empty (research.md R7, C2 probes).
    - Step 3: `diff-index` with the 001 patch options, `<left> -- <paths>`. No section for a path: drop it. A section: keep it. A binary candidate deleted after step 1 prints `-` `-` in step 2 and a `deleted file mode` section in step 3, so it stays. Every step exits 0 in that case.
    - Every other record stays as Git lists it. A candidate whose path cannot be an argument stays too.
    - Main-session decisions 2026-12-11 (research.md R7):
      - A non-zero exit of step 2 or step 3 splits the path batch in halves, and each half runs again, down to single paths. A single path that still exits non-zero stays listed without a check. The read runs at most 2n - 1 steps for n paths. A step 1 failure stays `GIT_FAILED`. The rule uses exit codes only.
      - With `core.fsmonitor=true`, the steps start the fsmonitor daemon, as the status read does. The read does not refuse.
      - A path with LF gets a C-quoted step 3 header. The section name parse unquotes it.
      - A mode 160000 record is never a candidate. In the 005 submodule request, a zero working ID gives `new: "head"`, and another ID gives `new: <id>`.
    - Technical refinement 2026-12-11: steps 2 and 3 ("C2-diff") replace `hash-object --stdin-paths`. `hash-object` loads no index, so under `core.autocrlf` with CRLF blobs its ID differs from Git's own comparison (research.md R7, finding F1). The refinement keeps the user's read-only choice.
- Exit codes: 0 means complete output. Any other exit is `GIT_FAILED`. Missing objects follow 005 FR-011. A shallow parent is not a case here: both sides are named commits; a missing commit gives the 005 FR-011 remedy.
- `UNKNOWN_TARGET` value (added 2026-12-12): `{ side: "left" | "right", cause }`. `side` names the first side that fails, in the order left, right. Each cause comes from one service check, never from Git text:
  - `branch-missing`: the Branch form gives no record whose refname equals `<ref>`.
  - `not-commit`: that record has a type other than `commit`.
  - `commit-missing`: the Subject read answers `missing` for the commit of that side, outside a promisor repository. When both sides name one commit, `side` is `left`.
  - `unborn-head`: `head` on the left, and the status snapshot holds an unborn HEAD. This reply is now `failed`, not `rejected`, so it can carry the value. No Git process starts.
- Gate: the 001 read gate (trust class `reads`) before the first Git process of the read. It covers `filter.<driver>.clean`, `filter.<driver>.process`, and a command-valued `core.fsmonitor`, as for `status` and `diff-files` (001 contract §7).
- Cancel: as `readCommitChanges`. Cancel ends the running step, and no later step starts. A cut step 2 or step 3 output is `OUTPUT_LIMIT`; the read drops no row from a cut output.

## Δ4 Working-tree file read

- `readCommitFile` with a working-tree `changesId`: patch `diff-index` with the 001 patch options, `diffViewArgs(view)`, `-M -l1000 <left> -- <paths>`. Numstat: `diff-index` with the 001 numstat options, `-M -l1000 <left> -- <paths>`. Both run on the repository index as `read` policy runs, in parallel, as `readCommitFile` does today.
- Git compares the content with the index loaded. A stat-only file prints no patch section and no numstat record.
- A listed entry can change after the listing. Output that breaks the grammar is `MALFORMED_GIT_OUTPUT`. Well-formed output whose records do not match the retained entry (no numstat record, no section, or another form) is `REPOSITORY_CHANGED`.
- The read never uses a working-side ID as an object. Missing left objects keep the 005 FR-011 remedy.

## Δ5 Refusals and reasons

- `UNSUPPORTED_COMPARISON` gains reason `view-options` (spec FR-021). `applyHunk`, the 008 revert of hunks and lines, and the 012 revert and cherry-pick of hunks and lines return it for a comparison read with a non-default view. No approval is accepted. No Git process starts.
- For the working-tree side, `readCompareChanges` returns `CONFLICTED` with the unmerged count while the status snapshot holds unmerged entries, before any Git process. It returns no index-mode reason, because the read writes no index (user decision 2026-12-11, option C2; mockup answer 1). It never passes a hook override.
- `INVALID_REQUEST` for `head` on the right, `working-tree` on the left, or a malformed ref.

## Δ6 Rust shell

- `src-tauri/src/ipc.rs`: one command wrapper `read_compare_changes` on the `readCommitChanges` pattern. The schema comes from `bun run export:schemas`.

## Δ7 Vectors

- Valid: each `DiffView` value at its bounds; `readComparison` and `readCommitFile` with and without `view`; `readCompareChanges` with each side pair.
- Failure (added 2026-12-11): `readCompareChanges` `CONFLICTED` with the unmerged count.
- Failure (added 2026-12-12): `readCompareChanges` `UNKNOWN_TARGET` with each cause. Invalid: an unknown side, an unknown cause, and a value without `cause`.
- Invalid: `context` −1 and 20,001; an unknown whitespace value; an unknown field; `head` on the right; `working-tree` on the left; `ref` `refs/tags/v1`; `ref` with `..`.

## Contract gaps

- G1 and G2 of research.md R6. G3 and G4 are retired 2026-12-11: no refresh and no private index exist. G5 is closed: user decision 2026-12-11, option C2 (research.md R7).
