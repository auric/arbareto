# Contract Deltas: Auto-fetch

Deltas to the 001 and 003 contracts. Each new operation, event, field, and policy gets schema tests and golden vectors in Bun and Rust (001 §10).

## Δ1 Renderer operations (service)

- `setBackgroundTarget { repositoryId | null }`: names the active repository of the window. `null` ends the schedule entry. A `repositoryId` that is not registered gives `UNKNOWN_TARGET`.
- Event `backgroundFetch`: the data-model §4 result. Sent for every outcome except `silent` and the pause reason `hidden`.
- Frames (2026-12-11): `setBackgroundTarget` is a forwarded public operation with the ID in the payload. The event is the public frame `{ "kind": "public", "event": { "type": "backgroundFetch", … } }` of schema file `event.schema.json`. The shell checks it and emits the window event `background-fetch`.
- Result event (user decision 2026-12-14, Q2 of 2026-12-14): one result event per attempt, at the attempt end. `changed` is the sum over all remotes. A failed remote makes the outcome `failed`, and Details name each failed remote. Without a Git exit code (deadline, cancel), the event has no `exitCode` (orchestrator default 2026-12-14, Q3 of 2026-12-14). The event never carries `value: null` (orchestrator default 2026-12-14, Q5 of 2026-12-14).
- Failures (user decision 2026-12-14, wire form by the orchestrator, G7 closed): a `failed` event always carries `failures: [{ remote, exitCode?, output }]`, with 1 to `SYNC_REMOTES` entries in fetch order. The top-level `remote`, `exitCode`, and `output` equal `failures[0]`. The outputs of all entries together stay within the existing event output bound (`OutputTail`). Another outcome carries no `failures`. Golden vectors: one failed remote, two failed remotes, and an entry without `exitCode`.
- Skipped (user decision 2026-12-14, G8 closed; wire form orchestrator default 2026-12-14): the end-of-attempt event carries `skipped: [{ remote, reason, value? }]`, with 1 to `SYNC_REMOTES` entries in fetch order. `reason` takes the skip reason values of `BACKGROUND_SKIP_REASONS`. The field is left out when no remote was skipped. A per-remote skip event that goes out while the attempt runs carries no `skipped`. When every remote is skipped, the end event has outcome `skipped`, and its `remote`, `reason`, and `value` equal `skipped[0]`. Orchestrator default 2026-12-14: an entry `value` follows the top-level rule (the redacted helper, never null, absent without a value), and only reason `helper` allows it. Golden vectors: a fetched event with one skipped remote, a failed event with two skipped remotes, an all-skipped end event, a fetched event with a `helper` entry that carries `value`, and a refused `skipped` with no entry.

## Δ2 Shell commands (renderer → shell)

- `setBackgroundFetch { enabled, minutes, remotes }`: stores data-model §1. Out-of-range `minutes` gives `INVALID_REQUEST`. The shell forwards the stored values to the service.
- Result (2026-12-11): the `readSyncSettings` result. Its field `backgroundFetch` holds `enabled`, `minutes`, `remotes`, and `available` (FR-023).
- Forward (2026-12-11): the shell sends the signal `backgroundSettings { enabled, minutes, remotes, sshClient }` after each handshake, and after each native answer that changes one of these four values.
- Signal value (orchestrator default 2026-12-14, Q6 of 2026-12-14): the signal sends `enabled` as `enabled && NETWORK_FACTS`.

## Δ3 Private process requests

- Service → shell `networkFacts {}` → data-model §5. The request carries only `callId`. The reply group has `NetworkFactsResult`, `NetworkFactsUnsupported`, and `NetworkFactsFailed`. The service bounds the call with `READ_DEADLINE_MS`. Since 2026-12-24 (T062), the service keeps the start and the duration of the last request in the 018 `readCommandLog` result (018 contract Δ1).
- Shell → service `windowShown {}`: the window became visible and not minimized. The service runs a waiting entry (data-model §2).
- Sender (orchestrator default 2026-12-14): the shell sends `windowShown` only when the operating system window state changes from not shown to shown. It reads the start state when the window handle binds (tasks.md T055).
- Signal frame (2026-12-11): the shell sends `windowShown`, `yield`, and `backgroundSettings` as `{ "kind": "signal", "signal": { "type": … } }` of schema file `signal.schema.json`. The frame has no `callId` and gets no reply. The service never sends a `signal` frame. A signal outside the schema gives `INVALID_REQUEST` and changes no state.

## Δ4 Background run and mutation exclusion (001 §6, 003 Δ3)

- One run per selected remote: `reviewSync { action: "fetch", remote }`, then `sync { syncReviewToken, start: true }` with the service-internal background flag. The renderer envelope has no `background` field, so only the service starts a background run. Each run has its own exclusion, its own recovery marker of kind `sync`, and the mutation name `BackgroundFetch` ("Background fetch"). The 003 `sync` protocol applies, except: no step 3 `pageant`, the policy `background`, the argv of Δ5, and no stall notice.
- `src-tauri/src/close.rs` `Mutation::BackgroundFetch` does not join the close confirmation list. A close cancels it.
- Yield event, order on the holder side: create the named event `Local\Arbareto.FetchYield.<suffix>` (suffix of the 001 mutex name), then take the mutex, then run. At the end: release the mutex, then close the event. When the mutex is not free, close the event and end with `silent`.
- A user `started` frame that finds the mutex held: the shell opens the event. When it opens, the shell sets it and waits on the mutex for at most `BACKGROUND_YIELD_MS`. When it does not open, the shell replies `busy` as before. A timeout replies `busy` with reason `yield`.
- The holder shell waits on its own event. A set event sends `yield` to the service, which cancels the run through the 001 cancel path.
- Wire form (2026-12-11): the `yield` signal carries the `operationId` of the holder. The `started` reply `busy` takes an optional `reason: "yield"`.
- In the same service, a user mutation that finds the slot held by a background run causes the same cancel without the event.
- Gap (2026-12-13): the `busy` reason `yield` proves only that the asking shell set the event and waited `BACKGROUND_YIELD_MS`. It does not prove that a background fetch held the mutex. A background take creates the event before it takes the mutex. When that take gets `busy`, the event stays open until the take closes it.
- Set retry (2026-12-13, main session): a user take whose event set fails tries the take once more. The holder releases the mutex before it closes the event, so the mutex can be free. When the second take also fails, the shell replies `busy` without a reason.
- Event create (2026-12-13, main session): an event create that reports `ERROR_ALREADY_EXISTS` gives `busy` without a reason. Any other create error gives `failure` `other`.
- Full wait set (2026-12-13, main session): one shell wait covers at most `MAXIMUM_WAIT_OBJECTS` handles. When the set is full, a background take and a user take both get `busy` without a reason. Neither take creates or sets an event, and neither writes a marker.
- Yield order (2026-12-13, main session): the `yield` signal can arrive after other frames. The service ignores a `yield` for an operation that has ended. The `yield` signal can also arrive before the `started` reply. The slot that `enter` reserved before `started` takes it. The 001 cancel row for a mutation in `accepted` applies.

## Δ5 Environment policy and argv (001 §7, 003 Δ7)

- New policy `background`: the 003 `remote` policy plus `set { GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" }`. It is the only policy that sets an authentication variable. The Rust test `no_policy_sets_or_removes_authentication_variables` excludes `background`, and a new test asserts its exact set.
- argv: `[--no-lazy-fetch, -c, credential.interactive=never, fetch, --porcelain, --progress, --no-recurse-submodules, --no-auto-maintenance, --, <remote>]`. Vector test next to `sync-commands.ts`.

## Δ6 WSL (001 §11, 003 Δ11)

- New wrapper mode `background`: `export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never SSH_ASKPASS_REQUIRE=never`. This amends the 003 Δ11 note "no export beyond `GIT_TERMINAL_PROMPT=0`" for this mode only.

## Δ7 Limits (001 §5)

- `BACKGROUND_YIELD_MS` = 5,000.
- `BACKGROUND_MINUTES_MIN` = 5, `BACKGROUND_MINUTES_MAX` = 1,440, `BACKGROUND_MINUTES_DEFAULT` = 15.
- All four values sit in `src/contracts/limits.ts`, so the limit name enum of the result schemas lists them.

## Δ8 Error codes

- No new code. Skip and pause reasons are data-model §3 values, not error codes. The yield timeout gives the existing `BUSY` with the new reason `yield`.

## Contract gaps

- No documented non-interactive switch for credential helpers outside the research R3 list, for user SSH programs, for remote helpers, for `core.gitProxy`, or for Pageant. Each is a skip.
- With Git's default `ssh`, an `ssh_config` `ProxyCommand`, a security-key touch, or an agent confirmation can still wait or open a window outside Git's control. No switch exists without a change of the user's SSH settings (research R5). Product question P8.
- Repository programs that the trust approval covers (for example `core.fsmonitor` or a hook) can open a window. No switch exists (research R2).
- No documented signal for the occlusion of a window. Occlusion does not pause.

Found during the service implementation (2026-12-10). Each gap stays open until a task defines the frame or the fact.

- G1 (closed 2026-12-11 by the `signal` frame of Δ3; the service side lands with T019, T029, and T031) Shell to service: the service receives only replies to its own calls (`native-runner.ts` `receive`). No frame carries the Δ2 setting forward, Δ3 `windowShown`, or the Δ4 `yield` signal. The service takes them through `createSession` option `background` and the returned `background` handle. The Rust tasks T018 and T032 must name the frames. No frame tells this service that another instance freed its slot, so a cross-instance `BUSY` ends the attempt and the next interval counts (FR-007).
- G2 (closed 2026-12-11 by the `event` frame and `setBackgroundTarget` of Δ1) Service to renderer: the service envelope has no event frame for Δ1 `backgroundFetch`, and the renderer envelope has no `setBackgroundTarget`. Both wait for the frontend tasks and the Rust schema check (T011).
- G3 SSH client: the service does not know the 003 `sshClient` value. The `pageant` request starts Pageant, so the gate cannot ask it (FR-011). Closed 2026-12-11: the Δ2 forward carries `sshClient`. A WSL Git reads `GIT_SSH` and `GIT_SSH_COMMAND` in the distro, so the service has no fact. The gate skips each SSH remote of a WSL repository with reason `ssh-program`. For the same reason, it skips each `git` URL of a WSL repository with reason `git-proxy`, because the distro can hold `GIT_PROXY_COMMAND`.
- G4 Exit code: the 003 `sync` fetch result has no Git exit code per remote. The data-model §4 `exitCode` and the Details heading need a new result field.
  - Closed 2026-12-14 by the plan: `FetchRemote` of the 003 `sync` result gets `exitCode`, an integer from the Git process exit, or null when no exit code exists (deadline, cancel). A null value gives a `failures` entry without `exitCode` (Δ1, tasks.md T057).
- G5 SSH programs outside Git (research R5): an `ssh_config` `ProxyCommand`, a security-key touch, or an agent confirmation can wait or open a window. SC-002 leaves these cases out (plan.md P8).
- G6 Yield of other user actions: Stop trusting, `openSubmodule`, and a registration that releases the workspace make a background fetch yield, as a user mutation does (spec Q3). The wait is the same `BACKGROUND_YIELD_MS`. A timeout gives these actions the plain `BUSY` of their own contracts, without reason `yield`.
- G7 (closed 2026-12-14 by the user decision 2026-12-14 and the `failures` field of Δ1) Result of several remotes: the `ServiceEvent` has one `remote`, one `exitCode`, and one `output`. User decision 2026-12-14 (Q2 of 2026-12-14) asks Details to name each failed remote, so the event needs a wire form for several failed remotes. No approved text exists for a failure line of several remotes, for a Details heading without an exit code (Q3 of 2026-12-14), or for a `helper` line without a value (Q5 of 2026-12-14). The user decision 2026-12-14 gives the texts in plan.md "Texts". The per-remote skip question moves to G8.
- G8 (closed 2026-12-14 by the user decision 2026-12-14 and the `skipped` field of Δ1) Per-remote skip line: data-model §3 gives a `skip` with `remote` its own line. It is open whether that line shows next to the one result event of the attempt, or which line wins.
