# Operation Contract Deltas: Stash Management

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`), the 004 deltas (`specs/004-workbench-ux/contracts/operations.md`), and the 005 deltas (`specs/005-inspection-file-actions/contracts/operations.md`). "001 §n", "004 Δn", and "005 Δn" name those sections. Every rule that no delta replaces stays in force. "dm §n" names a section of [data-model.md](../data-model.md). All names are drafts until WP1.

## Δ1 Transport (001 §1)

- New read operation `readStashes`. The Tauri shell allow-list (`src-tauri/src/ipc.rs`) gains it, with one command beside `readRefs` (plan D13). `OPERATION_NAMES`, `src-tauri/build.rs`, the allow-list, and the bridge keys gain it in one change (task T078), because `tests/contracts/bridge.test.ts` and `ipc.rs:1546` tie them.
- `reviewWorkbench` gains the actions `stash-push`, `stash-apply`, `stash-pop`, `stash-drop`, and `stash-branch`. `runWorkbench` runs them.
- `channel.ts` `WORKBENCH_ACTIONS` gains the 5 names. `WORKBENCH_STARTED_ACTIONS` gains the 5 names. The shell `close.rs` maps each started action to a close prompt name, else it refuses the `started` frame (plan D13).
- No new private native request.

## Δ2 Envelope (001 §2)

- `MUTATIONS` keeps `runWorkbench`. No new mutation operation.
- New phases `stash-push`, `stash-apply`, and `stash-drop`, without counters. Create branch uses the 004 phase `branch` for its switch step. Pop runs `stash-apply` then `stash-drop`.
- `readStashes` is a read. It is not a mutation and takes the `reads` trust gate.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch`. Reads add `--no-optional-locks` and `--literal-pathspecs`. `<oid>` matches the object format.

### `readStashes` (new)

- Request: the snapshot target of the workspace; empty payload.
- Steps: `show-ref --exists refs/stash` and `--no-replace-objects log -g -z --no-show-signature --format=%H%x00%gD%x00%gd%x00%gs%x00%ct%x00%P%x00%an%x00%ae -n 10001 refs/stash --` start together. Absent (exit 2): empty list, complete. The service discards only the exit code and the output of the log read. A Cancel, a deadline, a runner refusal, or the diagnostic bound of either read still ends the read. Present (exit 0): the log read gives the list.
- Result: dm §2. Errors: `MALFORMED_GIT_OUTPUT` (dm §1 validation), `GIT_FAILED` when the log read fails and `refs/stash` still exists, and `GIT_FAILED` for any other `show-ref` exit (plan D3). An entry with more than 64 parents gives `OUTPUT_LIMIT` reason `HISTORY_PARENTS_PER_COMMIT`, as the 002 history read does (dm §1, §2; known limit). A Git output or an encoded result above `STASH_LISTING_BYTES` gives `OUTPUT_LIMIT` reason `STASH_LISTING_BYTES` (dm §2; known limit). Diagnostic output above its bound gives reason `UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION`.
- A newer `readStashes` supersedes an older pending one (001 §5 "Pending reads").

### `readCommitChanges` and `readCommitFile` (005 Δ3)

- The `viewId` can name a stash view of the last `readStashes` result (dm §3). The payload does not change.
- A stash view with an OID that is not in the last served list, or a wrong part, gives `UNKNOWN_TARGET`. An entry with fewer than 2 parents has no part. A `staged` OID under two different parent-1 commits gives `UNKNOWN_TARGET` (dm §3).
- Only a succeeded `readStashes` replaces the last served list. A failed, limited, canceled, or deadline read keeps it (dm §4).
- `readSubmoduleChange` and blame work through the returned `changesId` (blame: R14).
- A pending read is replaced only by a newer read of the same view. The scheduler key of `readCommitChanges` and `readCommitFile` holds the `viewId`, so the three part reads of one entry run at once (task T094). 001 §5 "Pending reads" names no rule for these reads.

### `reviewWorkbench` (004 Δ3)

- Payloads: dm §5. Refusals: dm §7. Plans: dm §6 (field types; plan O-11 to O-14, O-16, and O-20 are closed). The `nothing-to-stash` refusal carries the push plan (O-20).
- Each action takes the `workbench` trust class. No stash action is allowed while an operation marker exists.
- `LOCKED` (task T091): each stash review refuses when `refs/stash.lock` exists. The result is `{path, remedy: {text}}`: the `rev-parse --path-format=absolute --git-path` path and the 001 lock remedy. A stale `refs/stash.lock` blocks every stash write of Git (probe 2026-12-06).
- 0.1.8 (T110, user decision 2026-12-11): a `stash-branch` review with `name` null checks no name. It gives the plan and a token. The Create branch popover sends it at open (plan D10).

### `runWorkbench` (004 Δ3)

Run input (0.1.8, T110, user decision 2026-12-11; option A for Stash, option B for Create branch):

1. Payload: `{workbenchToken, start: true}`, plus `message` for a `stash-push` token or `name` for a `stash-branch` token (dm §5 "Run input"). At most one of the two fields. Precedent: the 001 `commit` carries `message` beside its review token (001 operations.md:100).
2. Acceptance order. A consumed token, or a token in use, answers the repeat first (rule 4). An unknown token, an expired token, and a token of another repository keep their 004 answers (`UNKNOWN_TARGET`, `APPROVAL_EXPIRED`). Only then: a field for a token of another action gives `INVALID_REQUEST` (`rejected`). A `stash-branch` run with no reviewed name and no carried name gives the same. No operation starts, and the token stays unused.
3. The run payload is the reviewed payload with the carried field in place of the reviewed field. A present field always replaces the reviewed field: `message: null` means no message. The service never stores the carried field with the token.
4. A consumed token, or a token in use, answers the repeat by the token alone (004 Δ2). The carried field of the repeat is ignored.
5. Step 2 observes the run payload. With a carried field, the action precheck runs first, before any Git process. For Create branch that is the name rule of the review (`reserved-name`).
6. With a carried field, only these step 2 refusals pass through, in the review form, as `failed`: `message-size` (push); `reserved-name`, `invalid-name`, and `name-exists` with `ref` (branch). The result form is `WorkbenchInputRefused` (dm §7). No step starts. The token stays unused, so a corrected input can use it again within its 60 s.
7. Every other step 2 result keeps today's rule. `TRUST_REQUIRED`, `TRUST_CHANGED`, `CONFLICTED`, and `LOCKED` pass through. Every other refusal or difference gives `STALE_REVIEW` `stash-changed` (plan D2). Without a carried field, an input reason also gives `STALE_REVIEW`, as today.
8. Progress: an event with phase `stash-push` (Stash) or `branch` (Create branch) follows the consumption of the token. It is the first step phase of the action.
9. Every other workbench action: a carried field gives `INVALID_REQUEST` by rule 2. A run without a field takes the 004 path unchanged.

- Results: dm §8. Outcome classes: dm §9.
- Steps: plan D4 (push), D6 (apply, pop), D7 (create branch), D8 (removal). Git runs `-c submodule.recurse=false stash push`, `--no-replace-objects -c submodule.recurse=false stash apply`, `--no-replace-objects stash drop refs/stash@{n}`, and `checkout --no-recurse-submodules -b`. Arbareto never runs `stash pop` or `stash branch`. Apply and Pop also read `--no-replace-objects rev-list --objects --missing=print` before the step (FR-032, research R3).
- The 004 `stashDropArgs` changes to `refs/stash@{n}` with `--no-replace-objects`. The 004 switch drop uses the same builder (004 Δ3 change).
- The run start refuses `LOCKED` as the review does. `LOCKED` passes through the stale check, as `CONFLICTED` does.
- A stash run compares no repository generation. This changes 004 dm §2 ("always") for the 5 stash actions only. HEAD, the operation markers, the trust state, and the dm §6 bound still decide (plan D2, task T095).
- `locks` (task T091): after a killed drop step, the Drop, Pop, and Create branch results name each ref lock that exists (`refs/stash.lock`, `logs/refs/stash.lock`, `packed-refs.lock`), with the same `{path, remedy}` form (dm §8). A found lock gives failed-with-effects. The field is absent when no lock exists.
- A `removed` item can carry `state` `ref-kept` or `ref-kept-listed` (dm §8). Its `command` is the two-step remedy or null.

## Δ5 Finite bounds (001 §5)

- Stash list: at most 10,000 entries (`REFLOG_SCAN_ENTRIES`), with `complete: false` beyond it. The `log -g` output and the encoded result: at most `STASH_LISTING_BYTES` (8 MiB) each, else `OUTPUT_LIMIT` with no list.
- Stash message: at most 8 KiB (`MERGE_MESSAGE_BYTES`) and within `WINDOWS_COMMAND_LINE_UNITS` for the whole step.
- The plan D6 step 3 listings L1 to L4 (`diff-tree` and `diff-index` with `--raw -z`), the parent-3 `ls-tree` listing (L5), and the `rev-list --objects --missing=print` read: `STATUS_LISTING_BYTES` and `STATUS_LISTING_RECORDS`, else `WORKBENCH_UNAVAILABLE` `limit`. The record bound counts NUL-ended fields, and a `--raw` record has two. So a listing of 50,001 changed paths refuses with `limit` (review measurement 2026-12-05; 40,000 paths pass in 2.6 s).
- The blob-check `cat-file --batch-command -Z` answers: `STATUS_LISTING_BYTES`, else `limit`.
- The step 5 `ls-files -z -v` read of the index tags: `STATUS_LISTING_BYTES` only, else `limit`. It lists every index entry, as the 004 `inTheWayCheck` read of the same argv.
- The step 9 reads of a folder rename (`git merge-tree`, the `ls-tree` listing of W, and the `diff-tree` of HEAD against the merged tree): `STATUS_LISTING_BYTES`, and `STATUS_LISTING_RECORDS` for the two listings.
- Path lists in refusals and results: the first 100 paths (`IN_THE_WAY_PATHS`).

## Δ7 Startup, trust, and environment (001 §7)

- `TRUST_ACTIONS` gains `stash`. `WORKBENCH_TRUST` maps the 5 stash actions to it. The trust dialog states one sentence for it (plan "Texts", trust dialog).
- Hooks that can run: `reference-transaction`, `post-index-change`, and `post-checkout` (R16). They run only after approval. A drop that leaves entries runs no hook (R16).
- 001 §7 "Shared listing" extends its list of readers. Besides `readHistory`, `readRefs`, and the 004 Δ7 readers, `readStashes` may reuse the shared listing by the same rules. It takes the listing of a `readWorkspace` of the request generation, after the tuple recheck before and after. Otherwise it runs its own listing. The tuple recheck starts no Git process. The `reads` gate still decides before the first list process (Δ2).

## Δ8 Freshness, cancellation, and outcome (001 §8)

- Fresh reads decide each outcome. The exit code alone never decides.
- Cancel never reports rollback. A Cancel between the Pop apply and its drop keeps the entry.
- A Cancel in the run observation (004 Δ3 `runWorkbench` step 2) ends the run before any step, with no result (T044). A deadline or a failed read there gives the same form (code read). This is the current shared behavior of every workbench action (`sync.ts` `refuse`). A Cancel or a deadline of the reads right before the first step of Apply, Pop, and Create branch gives the same form (T122). A failed index read before the step of Apply and Pop also gives this form. A failed status read there keeps the result `{action}`. The `Response` schema holds `result` as optional (`envelope.ts`). A `STALE_REVIEW` refusal there carries `{action, reason}`. Contract gap: 001 §2 says that a response contains "a typed result", but names no result for these refusals. No 004 or 010 test asserts a stop at the run observation.
- A stash action whose HEAD or operation state changed after the review gives `STALE_REVIEW` with `{action, reason: "stash-changed"}`.
- The renderer starts `readStashes` on open, after a `readRefs` result that holds `refs/stash` or follows a non-empty list, and after each stash outcome. A WSL poll result starts no `readRefs`, so a WSL list updates at the next focus return or Refresh.

## Δ9 Error codes (001 §9)

- `WORKBENCH_UNAVAILABLE` reasons gain `nothing-to-stash`, `nothing-staged`, `not-stash-like`, `stash-duplicate`, `local-changes`, and `staged-changes`.
- `stash-push` reuses the reason `index-flag` with `files` and `more` (0.1.9, data-model).
- `staged-changes` refuses `stash-apply` and `stash-pop` with `restoreIndex` true when plan.md D6 step 8 holds (FR-015, user decision 2026-12-08). Git would reset the index and lose the staged state.
- `dirty-tree` (added 2026-12-22) refuses `stash-apply` and `stash-pop` with a staged change when one side renamed a folder and the other side added a file in it (plan.md D6 step 9, FR-038).
- `STALE_REVIEW` reasons gain `stash-changed`.
- `UNKNOWN_TARGET` reasons gain `missing-object` for a missing object of the entry (FR-032; O-10 option A, 2026-12-04). `absent` stays for an entry that left the list.
- `not-stash-like` also refuses `stash-drop` (U-7 option (a), 2026-12-04). Git refuses `stash drop` for such an entry (R7).
- The stash entry states gain `kept` (Apply).
- No new error code.

## Δ10 Required contract checks (001 §10)

- `tests/contracts/stash-contract.test.ts`: the 5 payloads (the staged refine, the message bound, the name), the `readStashes` result, the phases, the reasons, the states, and the action lists. 0.1.8 (T114): the run input fields, the nullable `stash-branch` name, and `WorkbenchInputRefused`.
- `bun run export:schemas --check` stays green after the schema regeneration.
- `cargo test`: the allow-list, the phase list, the started-action list, the close prompt names, and the trust sentence.

## Δ11 WSL repositories (001 §11)

- Every operation runs through the distro Git. The `r.remedy` command is null for WSL, as today.
- Cancel leaves no distro process (SC-010).

## Δ15 Changes to 004 deltas

- 004 Δ3 switch drop: the drop argument becomes `refs/stash@{n}`. R2 found that `log -g` can skip a record, so the 004 position also comes from `%gD`.

## Δ16 Changes to 005 deltas

- 005 Δ3 `readCommitChanges`: a second target resolver for stash views.

## Δ17 Changes to the 002 contract

- 002 contract (`specs/002-full-history/contracts/operations.md:163`): "The sidebar does not show it" no longer holds. The sidebar shows the Stashes group (task T003 adds the note).
- History scope `all` hides parents 2 and 3 of the newest stash commit unless another start or another parent of that commit reaches them (plan D9). A contradiction gives `HISTORY_CHANGED` reason `topology`. `openHistory` runs no stash read. The first `loadHistory` or `searchHistory` of the view runs the two reads (plan D9 steps 2 and 3). A failed read ends that load or search as a failed walk step does (plan D9 step 8).

## Contract gaps

- git-stash(1) documents no exit status. The same `error:` failures exit 128 on Git 2.56.0.windows.2 and 1 on Git 2.55.0 (research "Exit codes differ"). A non-zero exit means failure only. Fresh reads decide every outcome (spec Scope Boundaries).
- `stash drop` takes no expected value, so the race between the fresh read and the drop cannot close. With a complete after list, the result reports the exact removed set (plan D8). With an incomplete after list, the result names only the entries that the list proves gone, or the run ends as unknown with `OUTPUT_LIMIT` (plan D8 step 3).
- Known limit (2026-12-04): with the reviewed entry at position 0, a push inside the window makes `drop refs/stash@{0}` remove the new entry. No read sees that entry, so `removed` stays empty. The exact report holds only when the reviewed entry is at position 1 or later. Spec FR-020 states this limit. Pop and Create branch then give failed-with-effects with the state `kept-stash-changed` (data-model §9 removal case (d), plan D8 step 4, decision 2026-12-05).
