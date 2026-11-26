# Operation Contract Deltas: File menu: tools and OS actions

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and to the deltas of features 004, 005, 008, and 012. "001 §n" names a section of the 001 contract. "dm §n" names a section of [data-model.md](../data-model.md). Every rule that no delta replaces stays in force.

## Δ1 Transport (001 §1)

- New public operations: `openDifftool`, `openFile`, and `saveFiles`. `saveFiles` joins `NATIVE_FIRST`: the shell shows the dialog before it forwards the request.
- `revealPath` takes a union payload (dm §1).
- `reviewWorkbench` and `runWorkbench` gain the actions `rename-file` and `stop-tracking`.
- New private requests: `shellOpen` and `fileMove` (Δ4).

## Δ2 Envelope (001 §2)

- `openDifftool`, `openFile`, and `saveFiles` are registered operations with Cancel. They are not mutations. `openDifftool` runs outside the read scheduler and outside the workbench lock.
- `rename-file` and `stop-tracking` are workbench mutations (`MutationKind` `workbench`, trust null). Proposal beyond the design: they hold new `started` marker actions `rename-file` and `stop-tracking`, and `fileMove` passes only under `rename-file`. The close prompt shows "Rename file" or "Stop tracking". The alternative is a reuse of a 008 marker, as 012 did. Task T015 decides (plan.md "Open items").
- The close prompt also lists an `openDifftool` operation with "<n> diff tools are open". When only diff tools are open, its buttons are "Close tools and exit" and "Stay open", and "Stay open" is the default. When a mutation also runs, the existing mutation prompt keeps its buttons "Interrupt and close" and "Stay open" and adds the line "<n> diff tools are open. Save your changes in them first."
- `EnvironmentPolicy` gains `difftool`.
- `TrustAction` gains `difftool`, `revision`, and `open` (plan D4). `open` depends on no configuration key. It follows the trust v2 state: a stored or a session approval passes; the states `untrusted` and `changed` ask; an input-limited listing refuses with the existing trust text. It covers the History `{changesId, fileId}` source and the Commit-view `{entryId}` source.

## Δ3 Public operations (001 §3)

Every argument array starts with `--no-lazy-fetch --no-optional-locks --literal-pathspecs`. `<oid>` matches the object format. `<p>` is the literal path bytes.

### `openDifftool`

- Payload: dm §1. Result: dm §9.
- Tool resolution: dm §2. A refusal starts no process.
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
- Bytes and trust class as `openFile` `revision`. Writes and checks: dm §6.
- The service adds the paths of the worktree root, the Git directory, and the common directory. The shell opens the chosen folder and these three folders, following links and junctions, and reads each normalized final path (`GetFinalPathNameByHandleW`, `VOLUME_NAME_GUID`). It refuses `in-repository` when one of the three equals the chosen folder's final path or is a component prefix of it, and `unreadable` when an open or the final-path read fails (plan D7). WSL repositories use the rule of plan D13: the final path of the opened chosen-folder handle selects it, and a folder in the repository's distro resolves with `realpath -e` before the identity probe. The renderer sends none of these values.
- The shell writes the files relative to the folder handle that it checked and kept open. The service only streams the bytes (Δ4).

### `revealPath` (005)

- Payload union: dm §1. The `source` form resolves through the retained listing. On `absent`, the service retries once with `folder: true`.

### `reviewWorkbench` / `runWorkbench`

- `rename-file`: review dm §7; run `update-index -z --index-info` on the candidate, publication, `fileMove`, fresh read.
- `stop-tracking`: review dm §7; run `update-index -z --index-info` on the candidate, publication, fresh read.
- Both keep the 008 eligibility, including `index-change-hook`.
- An `update-index` exit other than 0 gives `GIT_FAILED` with the stderr tail. Nothing is published. The exit is never classified as a reason.

## Δ4 Private native requests (001 §6)

- `shellOpen {operationId, repositoryId?, path, verb: "open" | "openWith" | "edit"}`. Replies: `opened`, `canceled`, `absent`, `refused{reason: "link" | "folder" | "dangerous" | "no-edit-verb" | "path"}`, `failed{win32}`. Checks: dm §4. Never `SEE_MASK_NOZONECHECKS`; `lpDirectory` NULL; default verb for `open`; `OAIF_EXEC` for `openWith`.
- `saveFiles` prepare: the shell opens the chosen folder, keeps the handle, and checks its final path against the repository final paths (plan D7) before any write. Replies add `refused{reason: "in-repository" | "unreadable" | "name" | "exists" | "limit"}`. The shell gives `limit` when a byte frame goes above a bound of the write item below.
- `saveFiles` write: the shell writes each file relative to the kept folder handle with the relative `NtCreateFile` pattern (`file_facts.rs:788-811`). The service streams only the bytes. Open item for T015: the frame that carries the bytes from the service to the shell. T015 records here its bounds (bytes per frame, at most `REVISION_FILE_BYTES` per file, at most `SAVE_TOTAL_BYTES` per action) and its Cancel behavior (the stream ends, and the shell removes every file and empty folder that the action created). The shell ends the action with the existing reason `limit` (`OUTPUT_LIMIT`, dm §8) when a frame, a file, or an action goes above its byte bound.
- `fileMove {operationId, repositoryId, from, to, identity}` under a `started` `rename-file` marker. Rename on the verified handle with `replace = false`. Replies: `moved`, `refused{reason: "target-exists" | "identity" | "case-only"}`, `failed{win32}`.
- WSL move script: `stat -c '%d %i %s' -- <old>` must equal the bound device, inode, and size, else `identity`. Then `ln -- <old> <new>`, then `rm -- <old>`. `ln` exit other than 0 refuses with nothing moved. `rm` exit other than 0 after a good `ln` replies `both-names`.
- Policy frames accept `difftool` (Rust `policy_fits`).
- Shell start: remove `<service cwd>/revisions/<sessionId>` for each `sessionId` whose named mutex the shell can take.

## Δ5 Finite bounds (001 §5)

| Constant | Value (proposal) |
|---|---|
| `DIFFTOOL_FILES_PER_ACTION` | 10 |
| `REVISION_FILE_BYTES` | 512 MiB |
| `SAVE_FILES_PER_ACTION` | 1,000 |
| `SAVE_TOTAL_BYTES` | 2 GiB |
| Difftool stderr tail | 20 lines, 4 KiB |

## Δ6 Trust and environment (001 §7)

- Repository-controlled resolution (001 :1097) gains these keys for class `difftool`: `diff.guitool`, `merge.guitool`, `diff.tool`, `merge.tool`, `difftool.<x>.cmd`, `difftool.<x>.path`, `mergetool.<x>.cmd`, `mergetool.<x>.path`, `filter.<x>.clean`, `filter.<x>.smudge`, `filter.<x>.process`, `core.fsmonitor`, and `diff.<x>.command`.
- Class `revision`: `filter.<x>.smudge` and `filter.<x>.process`.
- The value display allowlist (001 :1045) gains `diff.guitool`, `merge.guitool`, `difftool.<x>.cmd`, and `difftool.<x>.path`.
- Environment policy `difftool`: the `mergetool` policy plus `removePrefixes: ["GIT_DIFFTOOL_"]` and `remove: ["GIT_DIFF_TOOL", "GIT_MERGETOOL_GUI", "GIT_EXTERNAL_DIFF"]`.
- WSL: `Mode::Difftool` and `difftool) export GIT_EDITOR=: ;;` in `wsl-process.json`.
- WSL Save as check (plan D13): the `probe` script of `wsl-process.json` pins `realpath` as it pins `stat`: `found realpath "$(readlink -f -- /usr/bin/realpath)"`. `PROBED` holds `realpath`, but `realpath` is not a required program: when the pin is absent or not ELF, the probe still binds, no other WSL repository fact changes, and only Save as into a folder of the distro refuses `unreadable`. A new `canonical` script, used only by this check, takes the pinned `realpath` path and the Linux path as arguments and runs `<realpath> -e -- <path>` through the wrapper in `probe` mode. Its whole output must be exactly one line `canon <path>` with a NUL-free absolute path. Any other output, or an exit other than 0, refuses `unreadable`. The shared `identity` script stays unchanged. The shell runs it on the canonical path and on each of its parents. An identity reply of `mixed-location` or `no-fs-uuid` counts as no match for that path, and the check still compares its parents (001 operations.md:1663).

## Δ7 Errors (001 §9)

- No new error code. Git failures use `GIT_FAILED`. Size bounds use `OUTPUT_LIMIT`. The 001 states use `OPERATION_IN_PROGRESS`, `CONFLICTED`, and `LOCKED`.
- Workbench refusals extend `WORKBENCH_UNAVAILABLE_REASONS` (`src/contracts/errors.ts`). It already holds `unborn`, `limit`, `path`, `unreadable`, `conflicted`, and `submodule`, and the 004 precedents `no-merge-tool` and `merge-tool-name`. New names follow that form.
- The public operations `openDifftool`, `openFile`, and `saveFiles` carry a refusal as a typed result with a reason enum, as `RevealPathResult` does today (`UNKNOWN_TARGET` with `UNKNOWN_TARGET_REASONS`). Task T015 fixes the exact carrier and lists it here.

## Δ8 Required contract checks (001 §10)

Invalid vectors:
- `openDifftool` with 0 or 11 file IDs, duplicate IDs, a `variant` on a Commit-view source, or a missing `variant` on a History source.
- `openFile` with `edit` and `revision`, or `revision` with `{entryId}`.
- `saveFiles` with 0 or 1,001 file IDs, any path field, or any repository path or identity field from the renderer.
- `revealPath` with both `entryId` and `source`.
- `rename-file` with an empty `to`, a `to` above 4,096 bytes, or invalid UTF-8.
- `shellOpen` with an unknown verb.
- A `difftool` environment that keeps `GIT_DIFFTOOL_EXTCMD`.
