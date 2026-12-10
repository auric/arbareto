# Operation Contract Deltas: File menu: tools and OS actions

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and to the deltas of features 004, 005, 008, and 012. "001 §n" names a section of the 001 contract. "dm §n" names a section of [data-model.md](../data-model.md). Every rule that no delta replaces stays in force.

## Δ1 Transport (001 §1)

- New public operations: `openDifftool`, `openFile`, and `saveFiles`. `saveFiles` joins `NATIVE_FIRST`: the shell shows the dialog before it forwards the request.
- `revealPath` takes a union payload (dm §1).
- `reviewWorkbench` and `runWorkbench` gain the actions `rename-file` and `stop-tracking`.
- New private requests: `shellOpen` and `fileMove` (Δ4).

## Δ2 Envelope (001 §2)

- `openDifftool`, `openFile`, and `saveFiles` are registered operations with Cancel. They are not mutations. `openDifftool` runs outside the read scheduler and outside the workbench lock.
- `rename-file` and `stop-tracking` are workbench mutations (`MutationKind` `workbench`, trust null). They hold new `started` marker actions `rename-file` and `stop-tracking` (`WORKBENCH_STARTED_ACTIONS`), and `fileMove` passes only under `rename-file`. The close prompt shows "Rename file" or "Stop tracking". T015 decision: no reuse of a 008 marker. 012 reused the 008 markers because its actions are reverts. A rename under `revert-files` would show "Revert files" at close and in recovery, and it would admit `fileMove` in every revert operation. The shell must also admit the index publication under both new markers (`publishing`, `process_requests.rs`) and map both actions in `close.rs`.
- The close prompt also lists an `openDifftool` operation with "<n> diff tools are open". When only diff tools are open, its buttons are "Close tools and exit" and "Stay open", and "Stay open" is the default. When a mutation also runs, the existing mutation prompt keeps its buttons "Interrupt and close" and "Stay open" and adds the line "<n> diff tools are open. Save your changes in them first."
- `EnvironmentPolicy` gains `difftool`.
- `openDifftool` progress: phase `difftool` with the one counter `open`, the number of running `git difftool` children. The status region reads it.
- `TrustAction` gains `difftool`, `revision`, and `open` (plan D4). A version item that needs both `revision` and `open` sends one `confirm` with action `open`. Its `details.filters` names the smudge and process filters of class `revision`. `open` depends on no configuration key. It follows the trust v2 state: a stored or a session approval passes; the states `untrusted` and `changed` ask; an input-limited listing refuses with the existing trust text. It covers the History `{changesId, fileId}` source and the Commit-view `{entryId}` source.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch --no-optional-locks --literal-pathspecs`. `<oid>` matches the object format. `<p>` is the literal path bytes.

### `openDifftool`

- Payload: dm §1. Result: dm §9.
- Tool resolution: dm §2. A refusal starts no diff tool process.
- Arguments per variant: plan D3 table. Working variants run `diff --quiet --no-ext-diff --no-textconv -M -l1000 <rev> -- <paths>` first: exit 0 = `no-difference`, exit 1 = launch, other = `GIT_FAILED`.
- Policy `difftool`. stdin is a closed pipe. `CeilingLimits`. One Job per operation.
- Trust class `difftool` when any key of Δ6 comes from the local or worktree scope.

### `openFile`

- Payload: dm §1. Result: dm §9.
- Every verb, version, and source first passes the trust action `open` (spec FR-059, Δ2).
- `revision`: the service writes the copy (dm §5) with `cat-file --filters --path=<p> <oid>` under policy `read` and trust class `revision`, then sends `shellOpen` with root = the revisions folder.
- `working`: the service sends `shellOpen` with root = the worktree.

### `saveFiles`

- Payload: dm §1. The shell adds `{target}` (one file) or `{folder}` (several files) from its dialog. Cancel answers `canceled` and forwards nothing.
- `defaultName` (main-session decision of 2026-11-29; the T003 boards do not draw it, so it stays a proposal): optional, 1 to 255 UTF-16 units. The shell uses it only as the default name of the Save dialog of one file and ignores it when it fails the component rule. The written name is the dialog result. The forwarded request never carries it.
- Bytes and trust class as `openFile` `revision`. Writes and checks: dm §6.
- The service sends the paths of the worktree root, the Git directory, and the common directory in the private `saveOpen.repository` frame (Δ4), not in the forwarded request. The shell opens the chosen folder and these three folders, following links and junctions, and reads each normalized final path (`GetFinalPathNameByHandleW`): `VOLUME_NAME_GUID` first, `VOLUME_NAME_DOS` when that read fails. For the three repository folders, it reads both forms where each read succeeds. It compares only the same form, GUID against GUID and DOS against DOS. It refuses `in-repository` when one of the three equals the chosen folder's final path or is a component prefix of it. It refuses `unreadable` when an open fails or no form of a final path can be read (plan D7). WSL repositories use the rule of plan D13: the DOS final path of the opened chosen-folder handle selects it, and a folder in the repository's distro resolves with `realpath -e` before the identity probe. That rule reads only the DOS form of each folder, and a failed read refuses `unreadable` (T087). The renderer sends none of these values.
- For several files, the shell also checks each existing folder that the no-reparse layout walk opens, with the same final-path rule, before any write (spec FR-032, plan D7). A match refuses `in-repository`. Only an absent folder ends the walk; any other failed open refuses `unreadable` (T089). The walk checks each layout folder path once per `saveOpen`. The write still checks each existing folder that it opens (T093).
- The shell writes the files relative to the folder handle that it checked and kept open. The service only streams the bytes (Δ4).

### `revealPath` (005)

- Payload union: dm §1. The `source` form resolves through the retained listing. On `absent`, the service retries once with the parent folder (plan D10).

### `reviewWorkbench` / `runWorkbench`

- `rename-file`: review dm §7; run `update-index -z --index-info` on the candidate, publication, `fileMove`, fresh read.
- `stop-tracking`: review dm §7; run `update-index -z --index-info` on the candidate, publication, fresh read.
- Both keep the 008 eligibility, including `index-change-hook`.
- An `update-index` exit other than 0 gives `GIT_FAILED` with `outputTail`. Nothing is published. The exit is never classified as a reason.
- 008 and 012 reviews (T097): for each `.D` snapshot entry without the flag, the native route reads the flag from the raw index bytes of the review. A WSL route runs one `ls-tree -z -l --full-tree <snapshot HEAD> -- <paths>` per path batch. An unborn HEAD flags each entry. A match refuses `index-flag`. A reached `MUTATION_RAW_INDEX_BYTES` bound refuses `OUTPUT_LIMIT`.

## Δ4 Private native requests (001 §6)

- `shellOpen {operationId, repositoryId?, path, verb: "open" | "openWith" | "edit"}`. Replies: `opened`, `canceled`, `absent`, `refused{reason: "link" | "folder" | "dangerous" | "no-edit-verb" | "path"}`, `failed{hresult}`. Checks: dm §4. Never `SEE_MASK_NOZONECHECKS`; `lpDirectory` NULL; default verb for `open`; `OAIF_EXEC` for `openWith`. A path outside the root, an `error` fact of the walk, and the walk deadline give the generic `refused` frame with `UNKNOWN_TARGET`, as `reveal` does. The walk deadline comes before the launch, so nothing opens. Without a registered launch, the shell gives the generic `refused` frame with `PROCESS_OWNERSHIP_FAILED` before the walk. A request without `repositoryId` while the shell holds no session mutex (dm §5) gives the generic `refused` frame with `UNKNOWN_TARGET` before the walk.
- `saveFiles` prepare: the shell opens the chosen folder, keeps the handle, and checks its final path against the repository final paths before any write: for the chosen folder the GUID form, or the DOS form when the GUID read fails; for the repository folders both forms where each read succeeds; compared form against form (plan D7, D13). A repository folder with no form in common with the chosen folder counts as no match. A WSL repository reads only the DOS form of each folder (plan D13, T087). Replies add `refused{reason: "in-repository" | "unreadable" | "name" | "exists" | "limit"}`. The shell gives `limit` when a byte frame goes above a bound of the write item below.
- `saveFiles` write: the shell writes each file relative to the kept folder handle with the relative `NtCreateFile` pattern (`file_facts.rs:788-811`). The service streams only the bytes. T015 fixes the three frames below. Each frame carries `operationId`. Each request gets at most one reply. A `saveOpen` that a `cancel` or a `closeJob` stops gets no reply (T093, accepted by the user 2026-12-01).
  - `saveOpen {operationId, repositoryId, repository: {worktreeRoot, gitDirectory, commonDirectory}, target}` for one file, or `{…, folder, items}` for several files. `items` holds 2 to `SAVE_FILES_PER_ACTION` component arrays below `folder`, in stream order. Replies: `ready`, `refused{reason: "in-repository" | "unreadable" | "name"}`, and `refused{reason: "exists"}` with the first `DELETE_CONFIRMATION_PATHS` targets and `more` (`reply::save_open`, `save_as::Refusal`). `limit` and `error{code}` are `saveWrite` replies only. A frame that fails the request checks gets the generic `refused` frame with its 001 code, as `shellOpen` does. The shell keeps the folder handle from `ready` until `saveClose`.
  - `saveWrite {operationId, item, data, end}`. `item` is the 0-based index into `items` (always 0 for one file). Items come in order. The first frame of an item creates its file (one file: the temp sibling). `end: true` closes the item; for one file, the shell then renames the temp file over the target. `data` holds 0 to `INLINE_PROCESS_INPUT_BYTES` (64 KiB) decoded bytes, the bound of the acknowledged `input` frame (001 §6). Only an `end` frame can be empty. Replies: `written`, `refused{reason: "limit"}`, `error{code}`, and `refused{reason: "in-repository" | "unreadable"}` when an existing folder that the write opens fails the `saveOpen` final-path check again (T089, accepted by the user 2026-12-01). The service sends the next frame only after `written`. It ends `limit` with `OUTPUT_LIMIT`, and the other two reasons with `WORKBENCH_UNAVAILABLE` `{reason}`.
  - Byte bounds, checked by the shell: a frame above 64 KiB, an item above `REVISION_FILE_BYTES`, or an action above `SAVE_TOTAL_BYTES` gives `refused{reason: "limit"}`. The schema puts no bound on `data` beyond the pipe frame, so the shell, not the decoder, gives `limit`. The service then ends the operation with `OUTPUT_LIMIT`.
  - `saveClose {operationId, end: "done" | "cancel"}`. Replies: `saved{count}` or `removed{count}`. The service ends the stream: on Cancel of the operation it sends `saveClose` with `cancel` instead of the next `saveWrite`. A `refused` or `error` reply, `cancel`, a `closeJob` of the operation, and a service exit all make the shell remove every file and empty folder that the action created, and close the folder handle. `removed` counts them. After a `refused` reply to `saveOpen`, or a `refused` or `error` reply to `saveWrite`, the service sends `saveClose` with `cancel` to get the count. Only the result `{error, removed}` carries the count. The refusal results keep their shapes. A Cancel while `saveOpen` waits sends `cancel` with the `callId` of `saveOpen`. That `cancel`, and a `closeJob` of the operation, stop the layout walk, and no `saveOpen` reply follows. Δ4 adds `saveOpen` to the 001 §6 `cancel` and `closeJob` lists. A stop ends the walk before its next folder. It does not end a running distro check. That check ends at its deadline or at the Job close of `closeJob`. The service then sends `saveClose` with `cancel` and ends `canceled` `{removed}` (T093, accepted by the user 2026-12-01).
- `fileMove {operationId, repositoryId, from, to, identity, size?}` under a `started` `rename-file` marker. Rename on the verified handle with `replace = false`. Replies: `moved`, `refused{reason: "target-exists" | "identity" | "case-only"}`, `failed{hresult}`, and for a WSL repository also `both-names` and `error{code}` (the WSL move script below). `hresult` is `HRESULT_FROM_WIN32` of the Win32 code that `RtlNtStatusToDosError` gives for the rename status. The shell walks to the target folder without a reparse point before the rename; a failed open on that walk (an absent folder, a junction) also gives `failed{hresult}`, of the open status. The walk deadline gives the generic `refused` frame with `UNKNOWN_TARGET`, as `reveal` does; it comes before the rename, so nothing moves.
- WSL move script (T072): a WSL repository sends the WSL `identity` of the review (`distroGuid`, `fileSystemId`, `inode`) and the bound `size`; a Windows repository sends the Windows identity and no `size`. Any other pairing, or a `distroGuid` of another distro, is `INVALID_REQUEST`. The shell runs the `wslFiles` Perl mode `move` with the three Linux roots. It walks to both parent folders without a link and outside the Git directory and the common directory. The source `lstat` must be a regular file with the bound inode and size on the device of the worktree root, else `identity`. Then `link(<old>, <new>)`: `EEXIST` gives `target-exists`, and nothing moves. A new name with another inode is removed again and gives `identity`. Then `unlink(<old>)`: a failure, or an old name that holds another file, replies `both-names`. Another failure before the link replies `error{code}` (`access-denied`, `io-error`, `other-error`), and nothing moves. A process end without a record gives the walk deadline frame, and a fresh read decides.
- `wslFiles` mode `tool {name}` (T072, plan D2 and D13): one Linux name, without `/` or NUL, and not `.` or `..`. The Perl text runs the approved Git with `--exec-path` and drops the trailing line ends, as `$(git --exec-path)` does. The result is `toolFile{regular}`, from Perl `-f "<exec-path>/mergetools/<name>"`, or `error` 0 `other-error` when Git does not print an absolute path.
- Policy frames accept `difftool` (Rust `policy_fits`).
- 001 §6 "Byte caps" for the `difftool` policy: the stdout and stderr of a `git difftool` child drain into the bounded tail collectors. They do not count toward the per-operation diagnostic budget, so the service never stops a diff tool for output volume, and a diff tool never gives `OUTPUT_LIMIT`. The `mergetool` policy keeps the 001 rule.
- Shell start: remove `<service cwd>/revisions/<sessionId>` for each `sessionId` whose named mutex (`Local\Arbareto-revisions-<sessionId>`, dm §5) the shell can take.

## Δ5 Finite bounds (001 §5)

| Constant | Value |
|---|---|
| `DIFFTOOL_FILES_PER_ACTION` | 10 |
| `REVISION_FILE_BYTES` | 512 MiB |
| `SAVE_FILES_PER_ACTION` | 1,000 |
| `SAVE_TOTAL_BYTES` | 2 GiB |
| `DIFFTOOL_TAIL_LINES`, `DIFFTOOL_TAIL_BYTES` (`outputTail`) | 20 lines, 4 KiB |
| `RENAME_PATH_BYTES` (`to` of `rename-file`) | 4,096 |

The `saveWrite` frame uses the existing `INLINE_PROCESS_INPUT_BYTES` (64 KiB) and adds no constant.

## Δ6 Trust and environment (001 §7)

- Repository-controlled resolution (001 :1097) gains these keys for class `difftool`: `diff.guitool`, `merge.guitool`, `diff.tool`, `merge.tool`, `difftool.<x>.cmd`, `difftool.<x>.path`, `mergetool.<x>.cmd`, `mergetool.<x>.path`, `filter.<x>.clean`, `filter.<x>.smudge`, `filter.<x>.process`, `core.fsmonitor`, and `diff.<x>.command`.
- Class `revision`: `filter.<x>.smudge` and `filter.<x>.process`.
- The value display allowlist (001 :1045) gains `diff.guitool`, `merge.guitool`, `difftool.<x>.cmd`, and `difftool.<x>.path`.
- Environment policy `difftool`: the `mergetool` policy plus `removePrefixes: ["GIT_DIFFTOOL_"]` and `remove: ["GIT_DIFF_TOOL", "GIT_MERGETOOL_GUI", "GIT_EXTERNAL_DIFF"]`.
- WSL: `Mode::Difftool` and `difftool) export GIT_EDITOR=: ;;` in `wsl-process.json`.
- WSL Save as check (plan D13): the `probe` script of `wsl-process.json` pins `realpath` as it pins `stat`: `found realpath "$(readlink -f -- /usr/bin/realpath)"`. `PROBED` holds `realpath`, but `realpath` is not a required program: when the pin is absent or not ELF, the probe still binds, no other WSL repository fact changes, and only Save as into a folder of the distro refuses `unreadable`. A new `canonical` script, used only by this check, takes the pinned `realpath` path and the Linux path as arguments and runs `<realpath> -e -- <path>` through the wrapper in `probe` mode. The script writes the `canon ` prefix before the `realpath` output. Its whole output must be exactly one line `canon <path>` with a NUL-free absolute path. Any other output, or an exit other than 0, refuses `unreadable`. The shared `identity` script stays unchanged. The shell runs it on the canonical path and on each of its parents. An identity reply of `mixed-location` or `no-fs-uuid` counts as no match for that path, and the check still compares its parents (001 operations.md:1663).

## Δ7 Errors (001 §9)

- No new error code. Git failures use `GIT_FAILED`. Size bounds use `OUTPUT_LIMIT`. The 001 states use `OPERATION_IN_PROGRESS`, `CONFLICTED`, and `LOCKED`.
- Workbench refusals extend `WORKBENCH_UNAVAILABLE_REASONS` (`src/contracts/errors.ts`). It already holds `unborn`, `limit`, `path`, `unreadable`, `conflicted`, and `submodule`, and the 004 precedents `no-merge-tool` and `merge-tool-name`. New names follow that form.
- The public operations `openDifftool`, `openFile`, and `saveFiles` carry a refusal as a typed result with a reason enum, as `RevealPathResult` does (`UNKNOWN_TARGET` with `UNKNOWN_TARGET_REASONS`). T015 fixes the carrier:
  - A refusal of dm §8 gives code `WORKBENCH_UNAVAILABLE` with `result: {reason}`. The 013 names are `FILE_TOOL_REASONS` (`errors.ts`), which `WORKBENCH_UNAVAILABLE_REASONS` includes. Each operation admits only its own subset: `OpenDifftoolResult`, `OpenFileResult`, and `SaveFilesResult` (`envelope.ts`, exported schemas). A refusal before any process or write is `rejected`; a shell reply refusal is `failed`.
  - `saveFiles` `exists` adds `paths` (the first `DELETE_CONFIRMATION_PATHS` relative targets, base64) and `more`.
  - A failed shell call gives code `WORKBENCH_UNAVAILABLE` with `result: {hresult}` (`openFile`) or `result: {error, removed}` (`saveFiles`, `REPLACE_ERRORS`).
  - A local write failure of the service (the revision copy, the Save as spool) gives code `WORKBENCH_UNAVAILABLE` with `result: {error}` (`openFile`) or `result: {error, removed}` (`saveFiles`). `error` comes from the errno table of research R8. It never gives `GIT_FAILED`. `saveFiles` ends it through `saveClose` with `cancel`.
  - `openDifftool` refuses `path` when a path of a retained row is no strict UTF-8. This check runs before any process, so the state is `rejected`. It refuses `limit` when an argument array goes above the 001 §6 command-line bound. This check runs after the trust listing, so the state is `failed`.
  - A refusal after the trust listing (`no-difftool`, `difftool-name`, `unknown-difftool`, `unreadable`, `no-difference`, `limit`, `TRUST_*`) is `failed`. The renderer keys on the code and the reason, never on the state.
  - Other codes: `UNSUPPORTED_REPOSITORY` when the `wslFiles` mode `tool` of a WSL repository gives no `toolFile` result (plan D13, T072), and in the `rename-file` review when a WSL source lies on another file system than the worktree root; `SERVICE_UNAVAILABLE` when the service has no revisions folder or no session ID (`openFile` `revision`, `saveFiles`); `PROCESS_OWNERSHIP_FAILED` when the `saveClose` reply does not match its `end` (`done` without `saved`, `cancel` without `removed`).
  - A byte bound gives `OUTPUT_LIMIT` with no value. Trust gives `TRUST_REQUIRED` or `TRUST_CHANGED` with no value.
  - `openDifftool` `GIT_FAILED` gives `result: {outputTail}`, at most `DIFFTOOL_TAIL_LINES` lines and `DIFFTOOL_TAIL_BYTES` bytes. Without `--trust-exit-code`, Git exits 0 when the tool fails (probe P10), so a child exit other than 0 is a Git failure. When any child exits other than 0, the result is `GIT_FAILED` with the `outputTail` of the first failing child in file order (plan D3). At the 4-hour ceiling it gives `failed` with `DEADLINE` and no value.
  - A canceled dialog gives `canceled` with `CANCELED` and no value (001 §3). Cancel during the `saveFiles` write gives `canceled` with `result: {removed}`. Cancel after `saveClose done` gives `canceled` with `{saved}`.
  - Success: `openDifftool` `{exits}` (the Git exit code per file, in request order) only when all children exit 0; `openFile` no value; `saveFiles` `{saved}`.
  - Windows path names (005 contract Δ3 "Windows path names"): on the native Windows route (a Windows host and no WSL route), a listing path for which `windowsPathspecRefusal` is true refuses before any Git process. This covers the `openDifftool` paths of History and Commit-view rows, old paths included (`WORKBENCH_UNAVAILABLE` `path`), the "Open this version" copy after its `name` check (`WORKBENCH_UNAVAILABLE` `path`), and each Save as item after the layout `name` check (`WORKBENCH_UNAVAILABLE` `path`; `SaveFilesResult` admits `path`). The state is `rejected`. `openFile` `working` and `revealPath` keep the stricter `Component` check above, which refuses every `:` and `\` (`UNKNOWN_TARGET` `path`).
  - `revealPath` keeps `RevealPathResult`. 013 adds `path` to `UNKNOWN_TARGET_REASONS`, so it was `["absent", "path"]`. Feature 015 contract Δ9 adds `missing-object`, so it is now `["absent", "path", "missing-object"]`.
  - Stash entry listings (spec FR-061, 015 plan.md D5 and O-7): `openFile`, `openDifftool`, `saveFiles`, and `revealPath` resolve a `changesId` of a stash entry listing as any retained listing, and read the stash entry blob. The `rename-file` and `stop-tracking` reviews refuse a stash entry listing with `UNKNOWN_TARGET` and no value. The index and the working files stay unchanged.
  - A path of a Git listing gets the check of its route, state `rejected`, before any `shellOpen`, `reveal`, or process (plan D5). Native Windows route: a component that fails the channel `Component` schema gives `UNKNOWN_TARGET` with `{reason: "path"}`. WSL route: a component that fails the channel `Component` schema (Windows reaches these files through UNC paths, so `aux` and a name that ends in a dot fail too), or a path without an exact UNC form, gives `WORKBENCH_UNAVAILABLE` with `{reason: "path"}` for `openFile`, and `UNKNOWN_TARGET` with `{reason: "path"}` for `revealPath` (main-session decision of 2026-11-30, T086; accepted by the user 2026-12-01). This covers `openFile` `working` (both sources) and `revealPath`.
- Dropped proposal: `difftool-limit`. The schema refuses more than `DIFFTOOL_FILES_PER_ACTION` IDs with `INVALID_REQUEST`, so the service never reaches that reason. `unknown-difftool`, `same-path`, and `target-tracked` stay (plan D2, D8). `open-failed` is not a reason; a failed shell call carries `hresult`.
- `rename-file` review plan: `{from, to}` path bytes. `stop-tracking` review plan: `{path}`. Run results: `rename-file` `{outcome: renamed | index-only | both-names | unchanged}`; `index-only` carries exactly one of `reason` (`target-exists`, `identity`, `case-only`), `hresult`, `error` (the POSIX code of a WSL `error` reply: `access-denied`, `io-error`, `other-error`), and `code` (the `REFUSED_CODES` value of a generic shell refusal of `fileMove`, such as the walk deadline, a WSL run without a record, or `INVALID_REQUEST`, when the fresh read shows the moved index and the file at the old path; main-session decision of 2026-11-30, T088; accepted by the user 2026-12-01). `stop-tracking` `{outcome: untracked | unchanged}`. An `update-index` failure gives `GIT_FAILED` with outcome `unchanged` and `outputTail`.

## Δ8 Required contract checks (001 §10)

Invalid vectors:
- `openDifftool` with 0 or 11 file IDs, duplicate IDs, a `variant` on a Commit-view source, or a missing `variant` on a History source.
- `openFile` with `edit` and `revision`, or `revision` with `{entryId}`.
- `saveFiles` with 0 or 1,001 file IDs, any path field, or any repository path or identity field from the renderer; a `defaultName` that is empty, longer than 255 UTF-16 units, or no string; a forwarded `saveFiles` with `defaultName`.
- `revealPath` with both `entryId` and `source`.
- `rename-file` with an empty `to`, a `to` above 4,096 bytes, or invalid UTF-8.
- A `rename-file` run result `index-only` with no carrier or with two of `reason`, `hresult`, `error`, and `code`.
- `shellOpen` with an unknown verb.
- A `difftool` environment that keeps `GIT_DIFFTOOL_EXTCMD`.
