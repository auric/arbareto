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
  - Working tree: copy `index` to a private file; `GIT_INDEX_FILE=<copy> update-index -q --refresh`; `GIT_INDEX_FILE=<copy> diff-index -r -z --raw -M -l1000 --ignore-submodules=dirty <left> --`.
- Exit codes: 0 means complete output. Any other exit is `GIT_FAILED`. Missing objects follow 005 FR-011. A shallow parent is not a case here: both sides are named commits; a missing commit gives the 005 FR-011 remedy.
- Gate: the 001 read gate for the listing reads (research.md R5). The working-tree refresh also takes the 001 status-read trust decision.
- Cancel: as `readCommitChanges`. The private copy is removed on cancel, failure, and listing release.

## Δ4 Working-tree file read

- `readCommitFile` with a working-tree `changesId`: `GIT_INDEX_FILE=<copy> diff-index` with the 001 patch options, `diffViewArgs(view)`, `-M -l1000 <left> -- <paths>`. The numstat form: `diff-index --numstat -z` with the same copy, `<left> -- <paths>`.

## Δ5 Refusals and reasons

- `UNSUPPORTED_COMPARISON` gains reason `view-options` (spec FR-021). `applyHunk`, the 008 revert of hunks and lines, and the 012 revert and cherry-pick of hunks and lines return it for a comparison read with a non-default view. No approval is accepted. No Git process starts.
- For the working-tree side, `readCompareChanges` returns the existing index-write refusals of `hunk-publish.ts` (split index, `sparse-index`, `index-change-hook`, `executable-monitor`, `unqualified-monitor`) before the copy, and `CONFLICTED` while the status snapshot holds unmerged entries. It never passes a hook override.
- `INVALID_REQUEST` for `head` on the right, `working-tree` on the left, or a malformed ref.

## Δ6 Rust shell

- `src-tauri/src/ipc.rs`: one command wrapper `read_compare_changes` on the `readCommitChanges` pattern. The schema comes from `bun run export:schemas`.

## Δ7 Vectors

- Valid: each `DiffView` value at its bounds; `readComparison` and `readCommitFile` with and without `view`; `readCompareChanges` with each side pair.
- Invalid: `context` −1 and 20,001; an unknown whitespace value; an unknown field; `head` on the right; `working-tree` on the left; `ref` `refs/tags/v1`; `ref` with `..`.

## Contract gaps

- G1 to G4 of research.md R6. G4 (WSL private index location) blocks WP3 until T009 closes it.
- G5 (research.md R7, T009 code read): the channel sets `GIT_INDEX_FILE` only for a `mutation` policy run. A read cannot name the private index. G5 blocks T022 until a design decision.
