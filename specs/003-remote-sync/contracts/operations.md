# Operation Contract Deltas: Remote Sync

This file lists only the changes to the feature 001 contract (`specs/001-desktop-qualification/contracts/operations.md`) and the feature 002 deltas (`specs/002-full-history/contracts/operations.md`). "001 §n" and "002 Δn" name those sections. Every rule that no delta replaces stays in force.

## Δ1 Transport (001 §1)

- New renderer operations: `readTracking`, `reviewSync`, `sync`, `clone`, `connectInTerminal`. Each has one Tauri command and one zod schema.
- New shell-only operations: `readSyncSettings`, `setSshClient`, `setDefaultPullAction`, `chooseSyncPath`, `clearSyncPath`, `launchPuttygen`, `chooseCloneParent` (T102, 2026-12-22). The shell answers natively and never forwards them.
- `clone` is native-first, as `chooseRepository` is (001 §3).
- Keep explicit range checks in Rust (001 §1).

## Δ2 Envelope (001 §2)

- `readTracking`, `reviewSync`, and `sync` carry `repositoryId`. `readTracking` and `reviewSync` carry `repositoryGeneration`.
- `connectInTerminal` carries `repositoryId` for the target of a failed `sync`, and no `repositoryId` for the target of a failed `clone` (data-model §11).
- The repeat key of `sync` is its `syncReviewToken`, by the 001 §2 repeat rule. `MUTATIONS` gains `sync`.
- `sync` and `clone` events carry `stalled`. Their phases: `sync-fetch`, `sync-merge`, `sync-rebase`, `sync-push`, `sync-continue`, `clone`, `pageant`. Counters: `percent`, `remoteIndex`, `remoteCount`. They carry no remote name, URL, path, or Git text.

## Δ3 Public operations (001 §3)

### `readTracking`

- Payload: `{}`. One read slot. Held step and read gate, as `readRefs` (001 §7 "Held history steps").
- Command: `--no-lazy-fetch --no-optional-locks for-each-ref --format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(HEAD) refs/heads refs/remotes`.
- Record checks. One failed check gives `failed` with `MALFORMED_GIT_OUTPUT`:
  - five fields with four NUL bytes, ending with LF;
  - the refname starts with `refs/heads/` or `refs/remotes/`;
  - the OID matches the object format;
  - `upstream` is empty or starts with `refs/`;
  - the track matches `^(?:|gone|ahead [1-9][0-9]*|behind [1-9][0-9]*|ahead [1-9][0-9]*, behind [1-9][0-9]*)$`;
  - the track is not empty only for a `refs/heads/` record with an upstream;
  - `HEAD` is `*` or a space, and at most one `*`, only under `refs/heads/`.
- Bounds: `REF_LISTING_RECORDS` and 4 MiB (001 §5). The 30 s read deadline.
- Result: data-model §1.

### `reviewSync`

- Payload, one of:
  - `{action: "fetch", remote?}`, where `remote` must be in `git remote`;
  - `{action: "fetch-all"}`;
  - `{action: "pull", mode?: "rebase" | "merge"}`;
  - `{action: "integrate", mode?: "rebase" | "merge"}`. Amended (2026-12-22): without `mode`, the configuration decides, as for `pull`. The plan can hold `ignoredReplaced` (a count above 0) and `laterUnchecked: true`;
  - `{action: "push", destination?: {remote, branch, setUpstream}}`, where `branch` gives `refs/heads/<branch>` that passes `isRefName`;
  - `{action: "force-push"}`, `{action: "abort"}`, `{action: "continue"}`, `{action: "skip"}`.
- `expectBranch?` (added 2026-12-24) of `pull`, `integrate`, `push`, and `force-push`: the full ref of the HEAD that the renderer shows, under `refs/`. In state `normal`, a HEAD that names another ref or is detached gives `STALE_REVIEW`. This check comes before `unborn` and `detached`. Another state keeps its own refusal. An absent field checks nothing.
- Options of `branch.<branch>.mergeOptions` (2026-12-23). git-merge(1) of Git 2.55 documents these exact options, and they change no strategy and no path: `--ff`, `--no-ff`, `--ff-only`, `--commit`, `--no-commit`, `--edit`, `-e`, `--no-edit`, `--cleanup=strip`, `--cleanup=whitespace`, `--cleanup=verbatim`, `--cleanup=scissors`, `--cleanup=default`, `--log`, `--no-log`, `--signoff`, `--no-signoff`, `--stat`, `-n`, `--no-stat`, `--compact-summary`, `--summary`, `--no-summary`, `--verify`, `--no-verify`, `--verify-signatures`, `--no-verify-signatures`, `--gpg-sign`, `-S`, `--no-gpg-sign`, `--quiet`, `-q`, `--verbose`, `-v`, `--progress`, `--no-progress`, `--rerere-autoupdate`, `--no-rerere-autoupdate`. White space splits the value, as in Git. Each other word gives `laterUnchecked: true` in a pull, also a quoted option and an option with an argument that this list does not hold.
- One read slot. Reads, each with `--no-lazy-fetch`, the read ones also with `--no-optional-locks`, and the 30 s deadline:
  1. the trust listing, shared or own (001 §7);
  2. the 001 HEAD capture and operation state;
  3. `remote`;
  4. for branch actions, the plan.md D4 `for-each-ref` record of `refs/heads/<branch>`;
  5. for push, `remote get-url --push --all -- <remote>`;
  6. for force-push, `rev-list --count <T> ^<HEAD>`, `rev-list --max-count=100 <T> ^<HEAD>`, and `cat-file --batch-command` subjects. A commit object above `HISTORY_COMMIT_OBJECT_BYTES` gives `subject` null. Then `remote get-url --all -- <remote>` for `sameUrl`, and with `sameUrl` false, `ls-remote --get-url -- <push URL>` for `urlReread` ("Lease re-read" below);
  7. for continue, `-c core.fsmonitor=false ls-files --stage -z` with the 001 status listing bounds. The index fingerprint of the binding is the SHA-256 of that listing, and the unmerged count is the number of paths with a stage above 0. The review has no snapshot, so it cannot take the 001 raw index fingerprint. The listing is Git's logical index, the same in Windows and WSL, so no index byte crosses the WSL boundary (§11). A stat-only refresh of the index changes no listing byte;
  8. for skip, `show-ref --exists REBASE_HEAD`, then `show-ref --verify REBASE_HEAD`, then the subject of that commit with the read 6 `cat-file --batch-command -Z` reader. Status 2 of the first read gives reason `no-skip-commit`. The second read must print one line: an object ID of the object format, a space, `REBASE_HEAD`, and LF. Other output gives `MALFORMED_GIT_OUTPUT`. A commit object above `HISTORY_COMMIT_OBJECT_BYTES` gives `subject` null.
  9. for continue and skip while rebasing, `rev-parse --path-format=absolute --git-path rebase-merge/git-rebase-todo`, then the file bytes within `SYNC_REBASE_TODO_BYTES` (Δ5), through the §11 UNC form for WSL. A line whose first word, after its leading spaces and tabs, is `exec` or `x` before a space, a tab, CR, or the end gives reason `rebase-exec` (plan.md D7, sequencer.c `parse_insn_line`, `is_command`, `todo_command_info`). LF ends a line, and a final CR goes. An unreadable file, a file that is no regular file, and a file above the bound also give `rebase-exec`, with their own remedy text (plan.md D7). A missing file holds no line. The refusal result holds `remedy` with the text and the command `& '<git>' --no-lazy-fetch -C '<worktree>' rebase --continue` or `--skip`, or text only for a WSL Git (001 §4 quoting). The binding holds the SHA-256 of the file, or null for a missing file;
- Configuration values come from the trust listing entries by Git's last-value rule. `parseMaybeBool` (`trust.ts:65`) reads booleans.
- Every action refuses with `SYNC_UNAVAILABLE` reason `invalid-config` when any `remote.<name>.mirror`, `remote.<name>.skipFetchAll`, `remote.<name>.skipDefaultUpdate`, `remote.<name>.prune`, or `remote.<name>.pruneTags` entry holds a value that `parseMaybeBool` rejects. It also refuses when the listing gives no value for an entry of these keys: `branch.<name>.remote`, `branch.<name>.pushRemote`, `branch.<name>.merge`, `url.<base>.insteadOf`, `url.<base>.pushInsteadOf`, `remote.pushDefault`, and `remote.<name>.url`, `pushurl`, `push`, `fetch`, `receivepack`, `uploadpack`, `tagOpt`, `proxy`, `proxyAuthMethod`, `vcs`, `serverOption`, `negotiationRestrict`, `negotiationInclude`, or `followRemoteHEAD`. A remote name that starts with `/` is skipped, as Git skips it. The check uses read 1 and runs before read 3. Git reads these keys in remote.c `handle_config` for every entry, so `git remote`, `fetch`, `push`, and every `%(upstream)` or `%(push)` read stop on such a value (research R16 m).
- For push, more than one `branch.<branch>.merge` entry gives reason `several-merge-refs` under `simple` or unset when the push remote equals the fetch remote, and under `upstream` or `tracking` (plan.md D4 step 4). Git's push stops there with exit 128.
- Fetch without a payload remote, the empty `%(push:remotename)` of push, and the fetch remote F of plan.md D4 use one default: `branch.<branch>.remote`, else the only remote of read 3 when exactly one exists, else `origin` (remote.c `remotes_remote_for_branch`, Git 2.56.0 lines 673 to 687). A default that read 3 does not list gives `remote-missing` for fetch and the panel for push.
- For push, the push remote `.` gives reason `local-push-remote`, before the `remote-missing` check (plan.md D4 step 2).
- For push and force-push, an invalid `push.autoSetupRemote` entry gives reason `invalid-config`, also for a panel choice. `git push` reads every entry with `git_config_bool` and exits 128 (builtin/push.c `git_push_config`). With a true entry and no upstream, the plan.md D4 auto upstream pre-fills the panel, and `needsDestination.setUpstream` is true (research R16 d).
- Pull and integrate check the operation state before the HEAD form. A merge or a rebase in progress gives `OPERATION_IN_PROGRESS`, also with the detached HEAD of a rebase. State `unknown` gives `unknown-operation`. Then `unborn` and `detached` follow (plan.md D6).
- Force-push refuses with reason `remote-helper` after read 5 and before the lease reads of read 6 (plan.md D5 "Helper refusal", spec FR-025, T096). It refuses when `urlHelper` names a helper for the push URL, when the URL starts with `ftp://` or `ftps://`, or when the listing holds `remote.<R>.vcs`. It uses the 011 FR-017 rule. Push does not refuse with it. The reason carries no `remote`. 011 T027 adds the reason to `SYNC_UNAVAILABLE_REASONS` with the 011 contract Δ10 vectors; the shape is the same, so force-push adds no vector.
- Push and force-push check `unborn` and `detached` first. Then state `unknown` gives `unknown-operation`, and every other state except `normal` gives `OPERATION_IN_PROGRESS`.
- Pull and integrate bind `modeConfig`: the last values of `pull.ff`, `pull.rebase`, `branch.<branch>.rebase`, and `merge.ff` (data-model §2). `sync` step 2 compares them, so a changed value gives `STALE_REVIEW`.
- Abort, continue, and skip (plan.md D7): state `unknown` gives `unknown-operation`, `normal` and `conflicted` give `no-operation`, and skip during a merge gives `not-rebasing`. Every rebase stop allows all three actions. builtin/rebase.c `init_basic_state` writes `rebase-merge/interactive` for every merge-backend rebase, so the review reads no such file. Continue and Skip of a rebase take read 9 first: a todo `exec` line, an unreadable todo, or a todo above the bound gives `rebase-exec` with the terminal remedy. Abort takes no read 9.
- Refusals, before any token: `SYNC_UNAVAILABLE` with a Δ9 reason, `OPERATION_IN_PROGRESS` (never for `fetch` and `fetch-all`, which stay allowed during a merge or a rebase in progress; `pull`, `integrate`, `push`, and `force-push` refuse with it), `CONFLICTED` with the count, `TRUST_REQUIRED`, `TRUST_CHANGED`, or `INVALID_REQUEST` for a renderer name that fails its check. Amended 2026-12-25 (final review): a payload remote of `fetch` or `push` that `git remote` does not list gives `SYNC_UNAVAILABLE` with reason `remote-missing`. The remote can be renamed while the push panel is open.
- Result: `{action, plan, syncReviewToken}`. `plan` holds the data-model §2 fields for display: `remotes`, `upstream`, `destination` with the redacted URL and `upstreamRebase`, `lease` with its `commits`, the payload `mode`, `operationState` (`merging` or `rebasing`), `skippedCommit`, `ignoredReplaced`, and `laterUnchecked`.
- For `push` without a destination, `plan.needsDestination` lists the remotes, and no token goes out. Its `upstreamRebase` is true when Set upstream also writes `branch.<branch>.rebase`, so the panel names that key (FR-016).

### `sync`

- Payload: `{syncReviewToken, start: true}`. Any other `start` value gives `INVALID_REQUEST`.
- Protocol:
  1. Enter the mutation exclusion and wait for the recovery marker ID, kind `sync` (001 §6).
  2. Re-read every bound value (data-model §2). A difference gives `STALE_REVIEW`, and no process starts. A changed trust fingerprint gives `TRUST_CHANGED` only when `approvalRequired.sync` is true in the review or in the re-read, as for 001 reads. Otherwise the other bound values decide. Consume the token only after validation.
  3. On a Windows Git, send `pageant` (Δ6) before the first `remote` run of each remote, and wait for its reply. Phase `pageant`. Fetch-all sends it before each remote. `failed` ends the action with `PUTTY_UNAVAILABLE`, and no later Git process starts. A WSL Git sends no `pageant`.
  4. For fetch, pull, and fetch-all, list all refs: `for-each-ref --format=%(refname)%00%(objectname)%00%(symref)`. Bound: 100,000 records and 32 MiB. Above the bound, the effect state is unknown. A symbolic ref changed only when its `%(symref)` target changed, or when it was created or deleted (git-for-each-ref(1) `symref`, T099). Another ref changed when its object ID changed. Effect values stay the resolved object IDs.
  5. Run the steps of the action (below).
  6. Honor Cancel at any time. Cancel closes the Job. No later step starts.
  7. Reconcile: the refs listing again, HEAD, the index, markers, the unmerged count, and for push the upstream values. WSL waits for the 001 §12 process-end fact first.
- Steps. Every argument array starts with `--no-lazy-fetch`. Network limits from 001 §12. Policy in brackets.
  - fetch: `fetch --porcelain --progress --no-recurse-submodules -- <remote>` [`remote`].
  - fetch-all: the same, once per remote, in `git remote` order, without the skipped remotes (O-4). A remote is skipped when the last value of `remote.<name>.skipFetchAll` and `remote.<name>.skipDefaultUpdate`, taken over both names, is true. A failed remote does not stop the next.
  - push and force-push: `push --porcelain --progress --no-recurse-submodules --no-follow-tags [--force-with-lease=<dst>:<expect>] -- <remote> refs/heads/<branch>:<dst>` [`remote`]. `<remote>` and `<dst>` come from the plan.md D4 rule or the panel. A triangular destination is `refs/heads/<branch>` on the push remote, as Git's own push selects it. `matching` always needs the panel. A mirror remote and a remote with several push URLs are refused on purpose, although Git pushes to them (research R16 d).
  - Lease re-read (T092): after a `[rejected]` status of a force-push, run `ls-remote --exit-code -- <remote> <dst>` [`remote`] once, as the 011 gone check does. With `sameUrl` true (`remote get-url --all` equals `remote get-url --push --all` byte for byte), it names `<remote>`, because `ls-remote <remote>` reads the fetch URL. With `sameUrl` false, it names the bound push URL instead: `ls-remote --exit-code -- <push URL> <dst>` (T093, plan.md D5, decision of the main session). It then runs only when the review bound `urlReread` true: the push URL holds no user information (an scp form `user@host:path` is a named exception, Contract gaps), no configuration key starts with `remote.<push URL>.`, and the review read `ls-remote --get-url -- <push URL>` [`read`] prints the push URL byte for byte. A `remote.<name>.vcs` entry never gets here: the force-push review refuses it earlier with `SYNC_UNAVAILABLE` `remote-helper` (T096). `remote.<name>.*` settings do not apply to that read. The 011 gone check of a delete keeps the `sameUrl` gate. Exit 2, or exit 0 without an exact `<dst>` line, or an exact line with another object ID than `<expect>` gives `stale-lease`. Any other result gives `rejected` (Δ9).
  - Set upstream: the push argv never has `--set-upstream`. Git then prints a localized line between the status lines and `Done` (branch.c `install_branch_config_multiple_remotes`).
    - After a push with a success status, a selected Set upstream runs `config --local -- branch.<branch>.remote <remote>`, then `config --local -- branch.<branch>.merge <dst>` [`remote`]. These are the values that transport.c `set_upstreams` writes for `push --set-upstream`.
    - A third write, `config --local -- branch.<branch>.rebase true`, follows when `branch.autoSetupRebase` is `remote` or `always` (branch.c `should_setup_rebase` for a remote upstream). `never`, `local`, and unset add none. The trust listing entries give the value by the last-entry rule.
    - Git checks every `branch.autoSetupRebase` entry with `strcmp`. Another value, or a key without a value, makes each Git read exit 128, so the trust listing fails first. If the listing still holds such an entry, the push review refuses with `SYNC_UNAVAILABLE` reason `invalid-config`.
    - The review binds the third write in `destination.upstreamRebase`, true only with `setUpstream`. A change before `sync` gives `STALE_REVIEW`.
    - `branch --set-upstream-to` is not used. It needs the remote-tracking ref, and a push updates that ref only when a fetch refspec maps `<dst>`.
    - Only exit 0 of each write means set (git-config(1)). Another exit, a runner refusal, or a Cancel before a write gives `upstreamNotSet` true and starts no later write.
    - `upstreamNotSet` does not change the push outcome. A succeeded push stays `succeeded`, and the result holds the Set upstream remedy.
  - pull: the fetch step, then a `for-each-ref --format=%(refname)%00%(objectname)%00%(symref)` listing after the fetch process ends; U is the upstream OID from that listing. HEAD is read again: a HEAD that differs from the bound HEAD gives `STALE_REVIEW`, and no integrate step starts. Then `--no-optional-locks rev-list --left-right --count <HEAD>...<U> --` with the 30 s deadline, the data-model §6 decision, then integrate.
  - integrate: the count and the decision without a fetch.
    - fast-forward: `merge --ff-only --no-autostash <upstream ref>` [`integrate`]. Amended (2026-12-22): this step and the merge step pass `--no-overwrite-ignore` when the plan holds neither `ignoredReplaced` nor `laterUnchecked`;
    - merge: `merge --no-edit --no-autostash [--ff | --no-ff] [--no-log -m <message>] <upstream ref>` [`integrate`]. For a `refs/remotes/` upstream, a read first runs `--no-optional-locks fmt-merge-msg` with stdin `<U>\t\tremote-tracking branch '<short name>' of .` and LF (feature 004 plan.md D5, 004 research F12). `<short name>` is the upstream without `refs/remotes/`. Its exact UTF-8 output is `<message>`. Another upstream form gets no `-m`;
    - rebase: `rebase --no-autostash --fork-point [--rebase-merges] <upstream ref>` [`integrate`].
  - abort: `-c submodule.recurse=false merge --abort`, or `rebase --abort` [`integrate`].
  - continue: `commit --quiet` (merging) or `rebase --continue` (rebasing) [`integrate`]. The `integrate` policy sets `GIT_EDITOR=:` (Δ7), which git-var(1) prefers over `core.editor`, and editor.c `launch_specified_editor` starts no program for `:`. So Continue opens no editor and keeps the message that Git prepared (plan.md D7).
  - skip: `rebase --skip` [`integrate`].
  - Reconciliation after a killed integrate process also reads `rev-parse --path-format=absolute --git-path index.lock` and the OS fact of that path. A lock that the killed Git left means a partial working-file write, so the outcome has effects.
- Fetch line grammar: `^([ +\-t*!=]) ([0-9a-f]+) ([0-9a-f]+) (\S+)$`, with OIDs of the object format. A line that breaks it makes the fetch list `MALFORMED_GIT_OUTPUT`. The observed listing still decides the effects.
- Push lines: `To <text>`, `<flag>\t<from>:<to>\t<summary>[ (<reason>)]`, and `Done`. `from` and `to` are full ref names. Git prints `Done` also after a rejected push, so `Done` decides nothing (research R16 b).
  - Exactly one status line must have `from:to` equal to the refspec. Its flag and summary give data-model §5 `status`. `[rejected]`, `[remote rejected]`, and `[remote failure]` are the only `!` summaries that decide.
  - Another or a missing line, with a non-zero exit, gives status `none`.
- Results and states: data-model §4 to §8. `PUSH_REJECTED` reasons: `rejected`, `stale-lease` (a lease was sent, and the lease re-read shows another remote value, Δ9), `remote-rejected`, `remote-failure`. The `sync` result holds the reason in `reason`. A fetch-all `PUTTY_UNAVAILABLE` after a fetched remote holds `reason`, `program`, and `path` next to `fetch`. A `pull` or `integrate` result that reached a decision holds `modeSource` (data-model §6).
- A `pull` or `integrate` refusal after the fetch or the count holds `reason`: `ff-only`, `interactive-rebase` (`pull.rebase` or `branch.<name>.rebase` names `interactive`), or `upstream-gone`. The outcome is `failed` with `SYNC_UNAVAILABLE`, or `failed-with-effects` when the fetch changed a ref. These three reasons go only with these two actions.
- Abort, continue, and skip results hold `integration` when data-model §7 has a value for the observed state, and no remedy. The stall notice keeps the step command.
- Remedies (001 §4 quoting):
  - fetch: `& '<git>' --no-lazy-fetch -C '<worktree>' fetch -- '<remote>'`;
  - push: `& '<git>' --no-lazy-fetch -C '<worktree>' push -- '<remote>' 'refs/heads/<branch>:<dst>'`, with `--force-with-lease='<dst>:<expect>'` for force-push.
  - Set upstream: `& '<git>' --no-lazy-fetch -C '<worktree>' config --local -- 'branch.<branch>.remote' '<remote>'; & '<git>' --no-lazy-fetch -C '<worktree>' config --local -- 'branch.<branch>.merge' '<dst>'`, with `; & '<git>' --no-lazy-fetch -C '<worktree>' config --local -- 'branch.<branch>.rebase' 'true'` when the third write applies. Text: "The push succeeded, but Arbareto could not set the upstream. This command sets it."
  - pull: the fetch remedy for the fetch step, and the integrate argv for the integrate step.
  - Text: "This command runs the step in a terminal, where Git and SSH can ask for input. Then use the action again."
- An expired `syncReviewToken` gives `APPROVAL_EXPIRED` (001).
- A failed `sync` keeps a connect target only when its `pageant` reply was not `git` (data-model §11). The `sync` result then holds `connectTarget: true`. Without a kept target, the result has no `connectTarget`.

### `applyFile` (001 §3, §4)

- `direction` adds `resolve`. Only a `readComparison` decision `resolve` accepts it. Δ4 has the steps.

### `clone`

- Renderer payload: `{url, destination, keyFile: "none" | "picked"}`. `url`: 1 to 4,096 UTF-8 bytes, no control character. `destination`: a `ChannelPath`.
- Native step:
  - The shell checks the path text by the 001 Windows rules or the §11 WSL route.
  - With `keyFile: "picked"`, the shell shows the `.ppk` picker. A canceled picker ends `canceled`.
  - The shell binds one `clone` context and one `repositoryDiscovery` context for the path (Δ6).
  - The shell forwards `{url, bootstrapId, cloneId}`. The service payload holds no path, as for `chooseRepository` (001 §3).
- Service:
  1. `wslDistros {bootstrapId}` (001 §6). The reply `path` is the destination. A WSL path then takes the §11 distro start and the Git-per-distro approval, as `chooseRepository` does. The Git argument is the reply path, or for a WSL path its §11 Linux path.
  2. `destinationFacts {cloneId}` (Δ6). `not-empty`, `file`, or `other` gives `DESTINATION_NOT_EMPTY` with the reply path, and no Git process starts.
     - An `error` reply gives `REPOSITORY_UNAVAILABLE` with the reply path and a text that names the error code, as the 001 §12 folder read does. No Git process starts.
  3. `pageant {cloneId}` on a Windows Git (Δ6).
  4. `--no-lazy-fetch clone --progress --no-recurse-submodules -- <url> <Git argument>` [`remote`], network limits, phase `clone`.
  5. Exit 0: the 001 `chooseRepository` registration flow with the same `bootstrapId`, from `wslDistros` on. The top level must equal the destination. The result is the `chooseRepository` result.
     - The identity request of the registration also names the destination, for a WSL path in its 001 §11 identity form. A top level with another identity gives `REPOSITORY_UNAVAILABLE`, and nothing registers.
     - A refused registration after exit 0 gives its own code with the step 6 result, not the `chooseRepository` refusal result (FR-051).
  6. Otherwise: `destinationFacts` again. The result holds `{exists, empty}`, the redacted `outputTail`, and the remedy `& '<git>' clone -- '<url>' '<destination>'`, or text only when the URL holds user information or the Git is a WSL Git.
     - A second reply `error`, or a failed request, gives the code of the step without `{exists, empty}`.
     - A WSL clone process without an exit status gives the code only, because no process-end fact exists without a registered workspace (plan.md "Open items").
     - A kept connect target (data-model §11) adds `connectTarget: true` to the result. Without `{exists, empty}`, the result is `{connectTarget: true}`. A refusal before step 4 keeps no target and has no `connectTarget`.
- Shell finish: store the recent entry and `lastCloneParent`.

### `connectInTerminal`

- Payload: `{operationId}` of a failed `sync` or `clone` with a retained connect target, which its result names with `connectTarget: true`. A `sync` target needs the `repositoryId` of its workspace. A `clone` target needs no `repositoryId`. Any other combination gives `UNKNOWN_TARGET`.
- Before `terminal`, the service checks `approvalRequired.sync` and the trust fingerprint. A difference gives `TRUST_REQUIRED` or `TRUST_CHANGED`, and no console starts. A clone target has no repository and needs no trust check.
- The service sends `terminal` (Δ6). Result: `succeeded` when the console starts. A `failed` reply gives `failed` with `PUTTY_UNAVAILABLE` and the program and the path.
- The trust check reads a fresh trust listing, so a trust refusal ends `failed`. A `refused` reply ends `failed` with its own code.

### Shell-only settings operations

- `readSyncSettings {}`: data-model §10 with `programs`. The result holds no repository value. `readTrust` shows a repository `remote.<name>.puttykeyfile` value, and the settings show it only as a proposal (Δ7). The app uses no key file before the user saves it (O-8).
- `setSshClient {kind: "git" | "plink"}`.
- `setDefaultPullAction {action: "pull" | "pull-merge" | "pull-rebase" | "fetch" | "fetch-all"}`: stores data-model §10 `defaultPullAction` in the shell settings. It writes no Git configuration (FR-056).
- `chooseSyncPath {target: "plink" | "remoteKey" | "cloneFolder", worktreeKey?, remote?}`: native picker. For `plink`, the shell reads the Pageant file version. Below 0.75, it gives `PUTTY_UNAVAILABLE` reason `version`.
- `clearSyncPath {target, worktreeKey?, remote?}`.
- `launchPuttygen {}`: starts `puttygen.exe` from the plink folder outside every Job. Missing gives `PUTTY_UNAVAILABLE`.
- `chooseCloneParent {}` (T102, 2026-12-22): native folder picker for the parent folder of a clone. It accepts a Windows or a WSL folder. The result is `{path}`, a channel path. Cancel gives `canceled`. A path outside the channel rule gives `INVALID_REQUEST`. A picker failure gives `PICKER_FAILED`. It stores nothing.

## Δ4 File staging (001 §4)

- New table row: `resolve` accepts a Conflicted entry by data-model §9. The app writes one stage-0 entry from the working file with the `git add` mode, and stages 1 to 3 of the path leave.
- New refusal reason `missing`: a conflicted path without a working file.
- Acceptance: the bound `operationState` must equal the observed one. The 001 `CONFLICTED` and `OPERATION_IN_PROGRESS` acceptance refusals do not apply to `resolve`.
- Binding: the 001 whole-file size and SHA-256 and, outside WSL, the comparison working version: existence, type, mode, size, and raw digest. FR-053 "identity" means these values. The 001 working version holds no file ID. A replacement with identical bytes and mode stages the same blob as `git add`, so it is accepted. A WSL read folds no working version, so there the whole-file digest decides.
- WSL checkpoints: an index digest equal to the bound digest takes the stage fact of the bound index, which holds stages above 0 for `resolve` (`wslIndexOf`). Only a changed digest reads the index bytes (§11). A stash-apply conflict has such stages and no merge marker.
- Hunk staging and Stage file keep the 001 refusals while a merge or a rebase is in progress (001 FR-016 delta).
- Step 5:
  - `--no-lazy-fetch hash-object -w -- <path>` on the working file. Git applies the conversion of the path attributes. A `filter` path is refused before this step, so no filter driver runs.
  - `--no-lazy-fetch update-index -z --index-info` on the candidate, with `<mW> SP <oid> TAB <path>` and NUL. `mW` is the bound working mode of the status `u` record. The stage-0 entry replaces stages 1 to 3 of the path.
  - `update-index --add` is not used for `resolve`. On Windows with `core.symlinks=false` and `core.filemode=false`, it writes `100644` where `git add` keeps `120000` or `100755` (research R16 i).
- Step 6: the path has exactly one stage-0 entry with mode `mW` and no stage 1 to 3. The blob proof runs. Every other entry keeps its values, also other unmerged stages. P0.2 (i2) verifies the equality with `git add`.
- Step 7: the index fingerprint, the stage set of the path, and the working digest must equal the binding. Otherwise `STALE_SELECTION`.
- No step reads conflict markers or any file text for a decision.

## Δ5 Finite bounds (001 §5)

| Limit | Value |
|---|---|
| Listed fetch updates (`SYNC_FETCH_LISTED_REFS`) | 1,000 per remote. Counts by flag cover all lines. |
| Remotes (`SYNC_REMOTES`) | 256 lines of `git remote`. Above gives `OUTPUT_LIMIT` reason `SYNC_REMOTES`. |
| Push URLs per remote | 1 (O-11). |
| Lease subjects (`SYNC_LEASE_COMMITS`) | 100. The count is exact. |
| Count display (`TRACKING_COUNT_DISPLAY`) | 10,000. Above shows "10000+". |
| Sync refs listing | 100,000 records and 32 MiB. |
| Rebase todo of a Continue or Skip review (`SYNC_REBASE_TODO_BYTES`) | 4 MiB. Above gives `SYNC_UNAVAILABLE` reason `rebase-exec`. |
| Sync and clone process limits | 001 §12: inactivity 300 s, ceiling 4 h, stall 15 s. |
| Review reads, count, refs listings | 30 s. |
| Pageant readiness | 30 s. |
| Clone URL | 4,096 UTF-8 bytes. |
| Key file entries | 256 in shell settings. |
| Diagnostic output | 4 MiB per process, as 001 §12. |
| Output tail | 16 KiB and 100 lines, as 001 §9, with the §12 CR rule. |
| Sync review token lifetime | 60 s (001 approval lifetime). |

## Δ6 Private native process requests (001 §6)

- Policies `remote` and `integrate` take `NetworkLimits` (inactivity and ceiling). The `run_limits` rule extends from `network` to these two. The `registeredOperation` policy fit adds them.
- The shell records the `started` kind of each operation. A `remote` or `integrate` run needs an operation that started as kind `sync`. Any other operation gives `INVALID_REQUEST`.
- `remote` runs on Windows contexts get `GIT_SSH_COMMAND` and `GIT_SSH_VARIANT=plink` from the shell settings when `sshClient` is `plink`. The command is the plink path in POSIX single quotes, U+0027 written as `'\''`, then ` -batch`. No other policy and no WSL run gets them.
- New context `clone`: cwd is the application-owned launch folder, or `/` in WSL. The argument array must be the fixed clone array. Its last item must equal the bound destination in Git's form: the checked Windows path, or the §11 Linux path of a WSL path.
- The clone operation owns its `clone` and `repositoryDiscovery` contexts from its first request. An owned context of a clone stays valid until the operation ends. The 001 context lifetime of 60 s applies only before the first request.
- The `repositoryDiscovery` context of a clone binds the destination identity only after the clone process exits with status 0. Before that, a `wslProbe` of that context binds no identity, and an `identity` request or a discovery `run` gives `UNKNOWN_TARGET`. The destination can be absent at the native step. At clone step 1, the service skips the §11 context path check only when the probe prints `selstat absent` for the destination. Any other value takes the full check, and a value other than `ok` gives `UNSUPPORTED_REPOSITORY`.
- New request `destinationFacts {cloneId}`. It carries no path. The shell reads the bound destination: OS facts on Windows, and the `wslFiles` script mode `destination` with the §11 Linux path in WSL. No `wslFiles` frame of the service takes mode `destination`. Reply: `absent`, `empty`, `not-empty`, `file`, `other`, or `error {code}`. A link or a junction gives `other`.
- New request `pageant {repositoryId, remote}` or `{cloneId}`, for a Windows Git only. A WSL target gives `refused` with `INVALID_REQUEST`. Reply: `git` (`sshClient` is `git`), `none` (`plink` and no key file), `ready`, or `failed {reason, program, path}`. Under `plink`, a missing `plink.exe` gives `failed {reason: "missing", program: "plink", path}`. Before the start, the shell reads the key file. A key path that is not a drive-letter path on a local drive, or that is not a regular file, and a read failure give `failed {reason: "key-unreadable", program: "pageant", path: <key>}`. A key file on a network drive is refused, because its open can block. The file must have the PPK outer layer that PuTTY 0.85 sshpubk.c `ppk_load_s` reads (doc/pubkeyfmt.but): at most `MAX_KEY_FILE_SIZE` bytes, line 1 `PuTTY-User-Key-File-<1, 2, or 3>: <algorithm>`, line 2 `Encryption: none` or `Encryption: aes256-cbc`, line 3 `Comment: <text>`, line 4 `Public-Lines: <n>`, then n base64 lines, each line ended by CR or LF. Another file gives `failed {reason: "key-format", program: "pageant", path: <key>}`. The shell starts `pageant.exe <key>` for `none` and `pageant.exe --encrypted <key>` for `aes256-cbc`, outside every Job.
  - Then the shell asks the agent for its identity list (`SSH2_AGENTC_REQUEST_IDENTITIES`) on the Pageant named pipe of PuTTY 0.85 windows/utils/agent_named_pipe_name.c. It accepts only a pipe that the user of the shell owns (named-pipe-client.c `connect_to_named_pipe`). It polls until 30 s.
  - Reply `ready` only when the list holds the `Public-Lines` blob of the key. A non-zero or unreadable exit status gives `failed {reason: "exit", program, path}`. Exit status 0 and then a list without the blob gives `failed {reason: "key-not-loaded", program: "pageant", path: <key>}`. Each other state at 30 s gives `failed {reason: "not-ready"}`. This covers a Pageant that shows its key error box: the box stops the pipe service of a new agent (windows/pageant.c adds command-line keys before its main loop).
  - The list holds an encrypted key before its first use (pageant.c `EXT_ADD_PPK` reads only the public part). A wrong passphrase therefore shows only at first use, in the Pageant window, and the later `plink -batch` run reports it.
  - A process that the shell started keeps running after a refusal. It can hold a Pageant error box.
- New request `terminal {gitInstallationId, repositoryId?, target}`. `repositoryId` is present for a `sync` target and absent for a `clone` target. The shell takes the Git path from `gitInstallationId` and the worktree root from `repositoryId`, from its own registrations. The service sends no path. An unregistered pair or a WSL Git gives `refused` with `UNKNOWN_TARGET`. `target` is the remote name, the push URL, or the clone URL (plan.md D9).
  - The shell starts Windows PowerShell 5.1 from the system folder with `CREATE_NEW_CONSOLE`, `-NoProfile -NoExit`, and a constant script.
  - Values pass in `ARBARETO_GIT`, `ARBARETO_DIR`, and `ARBARETO_TARGET`, plus `GIT_SSH_COMMAND='<plink>'` without `-batch` and `GIT_SSH_VARIANT=plink`. Without `repositoryId`, `ARBARETO_DIR` is empty.
  - Script: `if ($env:ARBARETO_DIR) { & $env:ARBARETO_GIT --no-lazy-fetch -C $env:ARBARETO_DIR ls-remote --heads -- $env:ARBARETO_TARGET } else { & $env:ARBARETO_GIT --no-lazy-fetch ls-remote --heads -- $env:ARBARETO_TARGET }`.
- Marker kinds add `sync` (`settings.rs:759`). The close prompt covers running `sync` and `clone` (`close.rs`).
- The `started` frame of kind `sync` carries `action`, one of the nine `reviewSync` actions. No other kind carries `action`. Direction `resolve` goes only with kind `applyFile`.

## Δ7 Startup, trust, and environment (001 §7)

- New policy `remote`: the `network` remove list and prefixes, `set {GIT_TERMINAL_PROMPT: "0"}`, no index variable, the same preserve list. `GIT_PROTOCOL_FROM_USER` stays as the service environment holds it.
- New policy `integrate`: the same, with `set {GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: ":"}`.
- 001 §6 "Process fields" (L581) and §12 "Environment and console" (L1880) get one exception: the shell adds the PuTTY pair to `remote` runs under `plink` (Δ6).
- Mutation trust adds `approvalRequired.sync` (plan.md D11). The `readTrust` result carries `approvalRequired.sync` next to `reads` and `commit`. `sync` refuses with `TRUST_REQUIRED` or `TRUST_CHANGED` before any process. The class also counts a repository-controlled `merge.<driver>.driver`, because a pull merge runs it, and `core.alternateRefsCommand`, because a fetch runs it with the shell when the repository has an alternate (fetch-pack.c `for_each_alternate_ref`). It also counts a remote helper, the program `git remote-<name>` that the configuration selects (`trust.ts` `selectsHelper`):
  - a repository-controlled `remote.<name>.vcs` value;
  - a `remote.<name>.url` or `pushurl` value of the form `<name>::<address>`, or of the form `<scheme>://` with a scheme that Git does not transport itself (`urlHelper`);
  - every repository-controlled `url.<base>.insteadOf` or `pushInsteadOf` entry, with any base and any value, also an empty one. remote.c rewrites remote URLs with these entries. The service does not copy that rewrite, so it cannot rule a helper out. The display shows the key only;
  - transport.c `transport_get` (Git 2.56) decides in this order: a `<name>::` prefix, `rsync:`, a local bundle file, then `!is_url(url)` or the prefixes `file://`, `git://`, `ssh://`, `git+ssh://`, and `ssh+git://` for Git's own transport, and else `git remote-<scheme>` (`external_specification_len`);
  - the schemes `http`, `https`, `ftp`, and `ftps` run Git's own curl helper (Makefile `REMOTE_CURL_NAMES`), so they do not count. A local path, an scp form `host:path`, and the ssh forms do not count.
  - an `ext::` URL counts too, but stays blocked: git-config(1) gives `ext` the default policy `never` unless `protocol.ext.allow` or `protocol.allow` changes it.
- The class also counts each program of 001 research R16 with the class `sync`, and each connection key of R16 (2026-12-25). Such a key starts no program, but a stored password can then reach another server.
- The value display allowlist adds `core.sshCommand`, `core.gitProxy`, `core.askPass`, `credential.helper`, `credential.<url>.helper`, `remote.<name>.uploadpack`, `remote.<name>.receivepack`, `remote.<name>.puttykeyfile`, and `remote.<name>.vcs`, redacted. A remote URL that selects a helper shows only the helper name. Every other URL stays hidden.
- Transport value redaction. Arguments and snippets can hold a secret, so `readTrust` shows only the program. The trust decision does not change.
  - `core.sshCommand`, `credential.helper`, `credential.<url>.helper`, `remote.<name>.uploadpack`, and `remote.<name>.receivepack` show the first shell word after quote removal (`shellProgram`, `trust.ts`). Git runs these values with the shell.
  - A `credential` value that starts with `!` shows `<shell command>`. A value whose first word the service cannot name also shows `<shell command>`. An empty value shows empty.
  - `core.gitProxy` shows the command before ` for ` (connect.c `git_proxy_command_options`). Git runs that command without the shell and without configured arguments.
  - `core.askPass` and `remote.<name>.puttykeyfile` show the whole value. Git runs `core.askPass` without the shell (prompt.c `do_askpass`).
  - Then the 001 §7 URL user information rule applies to the shown text.
- Logs: no URL, remote name, ref name, or output tail. Only kinds, IDs, codes, reasons, and counts.

## Δ8 Freshness, cancellation, and outcome (001 §8)

- `sync` outcomes follow data-model §8. Cancel is never rollback. A canceled push says: "The remote can hold this push. Fetch to see the remote state."
- After each `sync` outcome, the renderer runs `readWorkspace`, `readRefs`, and `readTracking`. After a fetch outcome, it refreshes the 002 view with `{oid}` and shows no refs-changed notice (FR-013).
- A `sync` outcome that moved a gitlink shows the 001 submodule notice through `readWorkspace`.
- Recovery after a crash re-reads HEAD, the index, and the markers. The outcome stays unknown, with no attribution.

## Δ9 Error codes (001 §9)

| Code | Reasons | Meaning |
|---|---|---|
| `SYNC_UNAVAILABLE` | `detached`, `unborn`, `no-upstream`, `remote-missing`, `no-remotes`, `local-upstream`, `local-push-remote`, `several-merge-refs`, `push-urls`, `mirror`, `push-remote-differs`, `invalid-config`, `no-lease`, `remote-helper`, `ff-only`, `interactive-rebase`, `upstream-gone`, `no-operation`, `unknown-operation`, `not-rebasing`, `no-skip-commit`, `rebase-exec` | The action cannot run. No process starts, or none after the fetch. `local-push-remote`: the push remote is `.`, the repository itself. Git would push into the same repository, so Push refuses on purpose. `interactive-rebase`: a pull whose configuration names an interactive rebase. `unknown-operation`: the 001 state `unknown`, so no file fact establishes the operation in progress. `remote-helper`: a force push whose push URL or `vcs` entry selects a transport that can drop the lease (011 FR-017). `rebase-exec`: the rebase todo holds an `exec` line or cannot be read within its bound, so Continue and Skip refuse and offer the terminal command (Δ3 read 9). |
| `PUSH_REJECTED` | `rejected`, `stale-lease`, `remote-rejected`, `remote-failure` | The porcelain status of the pushed ref. `stale-lease`: a `[rejected]` status, a lease, and a Δ3 lease re-read that shows a remote value other than `<expect>` or no remote ref. The porcelain line gives no typed cause, so only the re-read decides (T092). A re-read that equals `<expect>`, fails, or does not run (`sameUrl` and `urlReread` false) gives `rejected`, and the status bar shows `reasonText`. |
| `PUTTY_UNAVAILABLE` | `missing`, `unreadable`, `version`, `exit`, `not-ready`, `key-unreadable`, `key-format`, `key-not-loaded` | With `program` and `path`. `key-unreadable`, `key-format`, and `key-not-loaded` name program `pageant` and the key file path (Δ6 `pageant`). |
| `DESTINATION_NOT_EMPTY` | `not-empty`, `file`, `other` | With the destination path. No Git process starts. |

Reused: `REPOSITORY_UNAVAILABLE` (`clone` steps 2 and 5), `OPERATION_IN_PROGRESS`, `CONFLICTED`, `APPROVAL_EXPIRED`, `STALE_REVIEW`, `STALE_SELECTION`, `TRUST_REQUIRED`, `TRUST_CHANGED`, `MALFORMED_GIT_OUTPUT`, `OUTPUT_LIMIT`, `GIT_FAILED`, `DEADLINE`, `CANCELED`, `COMPLETED_WITH_EFFECTS`, `FAILED_WITH_EFFECTS`, `STATE_UNKNOWN`, `UNKNOWN_TARGET`, `BUSY`. File action reason adds `missing`.

## Δ10 Required contract checks (001 §10)

- Schema tests and golden vectors for every new operation, code, phase, policy, wrapper mode, and private request, in Bun and Rust.
- The shell allowlist holds the new commands.
- Vector tests for each argv builder of `sync-commands.ts`.
- The Rust check of `src-tauri/src/schema.rs` reads each new vector of `native-first-envelope`, `mutation-request`, `progress`, `handshake`, and `process-request`.

## Δ11 WSL repositories (001 §11)

- New wrapper modes in `wsl-process.json`: `remote` (no export) and `integrate` (`export GIT_EDITOR=:`).
- New `wslFiles` mode `destination`: `lstat`, then one `readdir` entry check.
- PuTTY never applies. The settings say that the distro's SSH setup applies.
- Note (2026-12-14, feature 027 contract Δ6): the new wrapper mode `background` exports `GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never SSH_ASKPASS_REQUIRE=never`. Only the background fetch of feature 027 uses it. The other modes keep their exports.
- Clone into a WSL path uses the §11 route, distro start, and Git-per-distro approval first.

## Δ12 Submodules (001 §12)

- No `sync` or `clone` step starts Git inside a submodule. Fetch and push pass `--no-recurse-submodules`. Clone passes `--no-recurse-submodules`. `merge` and `rebase` do not honor `submodule.recurse` (P0.2 h). `merge --abort` does, so it runs with `-c submodule.recurse=false` (017 contract).
- Update submodules stays the only submodule network action.

## Contract gaps

- Git gives no machine-readable reason for an SSH failure, a credential failure, or a host-key failure. The outcome says the cause is unknown and shows the tail.
- Git gives no machine-readable "mode required" for pull. The app decides from the counts and the configuration itself.
- Git gives no signal that a process used SSH. So Connect in a terminal shows for every operation under `plink` whose network step failed and whose result carries `connectTarget` (O-10).
- Under `simple`, `%(push)` is empty for a triangular workflow, while Git's own push selects `refs/heads/<branch>` on the push remote. The app follows Git's push, so that destination has no tracking ref and no lease.
- Under `matching`, Git selects the branch from the refs that the remote advertises at push time. The review contacts no remote, so the FR-016 panel shows.
- A push URL from `remote get-url --push` already has `pushInsteadOf` applied. `ls-remote` in the terminal applies `insteadOf` to it again.
- A remote result after a canceled push is not observable without a fetch.
- A local-path remote runs the remote repository's own receive hooks on this machine, as Git does by hand.
- 001 `network` runs need only a `started` reply. The shell does not check that the operation started as kind `updateSubmodules`.
- A Cancel during the `pageant` wait has no effect until the shell replies, at most 30 s. No frame stops that wait.
- Git checks every `push.default` entry, not only the last one (config.c `git_default_push_config`). An invalid entry makes each Git read exit 128, also the trust listing. So a review ends with the code of that failed read, not `invalid-config`.
- A remote helper, also Git's own curl helper, reports a `[rejected]` ref without a typed cause. The helper can ignore the lease: transport-helper.c ignores an unsupported `cas` option, and dumb HTTP push drops it. The Δ3 lease re-read resolves these cases (T092). A force push with lease has the same gap as the 011 delete (011 research R8, user decision 2026-11-13). A helper that ignores the lease, or a dumb HTTP server, can overwrite a moved remote branch with no `[rejected]` line.
- The remote can change again after the lease re-read. So `stale-lease` is true at the time of the read only.
- With `sameUrl` false, the lease re-read reads the push URL without the `remote.<name>.*` settings (T093). With `urlReread` also false (a `://` push URL with user information, a configured remote named as the push URL, or an `insteadOf` rule that rewrites the push URL again), no re-read runs, so a lease failure gives `rejected` with `reasonText`. A `remote.<name>.vcs` entry gives no push: the force-push review refuses it with `SYNC_UNAVAILABLE` `remote-helper` (T096).
- A configured remote whose name equals the push URL gives `ls-remote <url>` its `remote.<url>.*` settings (remote.c `remotes_remote_get_1`). So any configuration key that starts with `remote.<push URL>.` sets `urlReread` false.
- A push URL with only a user name, such as `https://org@dev.azure.com/...`, counts as user information. It gets no `--get-url` read and no re-read, so a lease failure gives `rejected`.
- Named exception (user decision 2026-11-11): an scp form `user@host:path`, such as `git@github.com:org/repo.git`, holds no user information in this sense. A URL without `://` is an scp form when Git url.c `url_is_local_not_ssh` returns false. Then a `:` comes before the first `/`. On Windows, a drive prefix such as `C:` makes a local path. The scp form has no password field. So its user name goes into the process arguments, and the review read and the lease re-read run for it. A `://` URL with user information still gets no `--get-url` read and no re-read.
- Between the `sync` re-read and Git's own read, another process can change a bound value. Git then acts on the new value, and the reconciliation reads report the effects.