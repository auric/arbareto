# Data Model: Auto-fetch

## 1 Background fetch setting (shell settings file, FR-001 to FR-005)

| Field | Type | Default | Rule |
|---|---|---|---|
| `backgroundFetch` | boolean | `false` | Global. Never in Git configuration. |
| `backgroundFetchMinutes` | integer | `15` | 5 to 1,440. Another value is refused with `INVALID_REQUEST`. |
| `backgroundFetchRemotes` | `"default"` or `"all"` | `"default"` | |

A missing field reads as its default. An unknown value of a known field reads as the default and is written back only on the next user save.

Contract field names (2026-12-11): the three keys above are the names in the settings file. The `setBackgroundFetch` payload, the `readSyncSettings` field `backgroundFetch`, and the `backgroundSettings` signal use `enabled`, `minutes`, and `remotes` for them. The settings result adds `available`: true only when the shell build has a qualified network-cost fact (FR-023). The signal adds the 003 `sshClient` (contract gap G3).

## 2 Schedule entry (service memory, FR-004, FR-007)

One entry for the active repository of the application window: `repositoryId`, `due` (monotonic ms), `waitSlot` (boolean), `waitVisible` (boolean). The entry ends when the repository stops being active or the setting turns off.

| Event | Next attempt |
|---|---|
| Repository becomes active, or setting turns on | `due = now + interval` |
| Any fetch of the repository ends (user or background, any outcome) | `due = end + interval`; `waitSlot = false` |
| A 022 prune-check (`fetch --prune --dry-run`) ends | No change. A prune-check is no fetch end (plan.md D2, user decision 2026-12-14). |
| Skip, or pause `offline`, `cost-unknown`, `metered` | `due = now + interval` |
| Slot held in this instance (`silent`) | `waitSlot = true`; the attempt runs when the slot becomes free |
| Slot held by another instance (cross-instance `BUSY`) | `due = now + interval`, counted from the attempt end; no line (contract gap G1, user decision 2026-12-14) |
| Pause `hidden` | `waitVisible = true`; the attempt runs at the next `windowShown` signal (contracts/operations.md Δ3, orchestrator default 2026-12-14) |
| `windowShown` arrives while an attempt runs | The service remembers it. When that attempt ends with pause `hidden`, the schedule arms at once and `waitVisible` stays false (rule 2026-12-14, from the shell work) |

Order: a fetch end counts only when the fetch entered the exclusion. The fetch end is recorded before its slot frees. So a waiting attempt sees `waitSlot = false` and keeps `due = end + interval`. A run refused with `BUSY` before any process is no fetch end.

## 3 Gate result (service, FR-007 to FR-023)

`{ kind: "run", remotes: string[] }`, or `{ kind: "skip", reason, remote?, value? }`, or `{ kind: "pause", reason }`, or `{ kind: "silent" }` (slot held, FR-007).

| Reason | Kind | Source |
|---|---|---|
| `trust` | skip | review refused with `TRUST_REQUIRED` or `TRUST_CHANGED` (R2). A connection setting of the repository gives it too, for example a proxy, a remote group, or a URL with a network path (001 research R16, 2026-12-25) |
| `review` | skip | review refused with another code, or a gate read failed (R2). Also a remote group with the name of the remote, `remotes.<name>`, in any configuration file. Git then fetches from its members, and no option prevents that (builtin/fetch.c, probe 2026-12-25 with Git 2.56.0.windows.2) |
| `helper` | skip | helper outside the list (R3); `value` is the redacted helper |
| `remote-helper` | skip | `<transport>::` URL or `remote.<name>.vcs` (R4) |
| `scheme` | skip | other URL scheme (R4) |
| `ssh-program` | skip | user SSH program (R5) |
| `putty` | skip | SSH remote with PuTTY (plink) (R5) |
| `git-proxy` | skip | `git` URL with `GIT_PROXY_COMMAND`, `core.gitProxy`, or a WSL Git (FR-015) |
| `connection` | skip | The resolved URL names a network path for a Windows Git (001 research R16, 2026-12-25). An approval of the repository does not change that, because the trust question does not name each host, for example the host of an `insteadOf` entry of the user. Without an approval, a URL entry of the repository gives `trust` first. `ls-remote --get-url` prints the first URL of the remote, and `git fetch` uses only that one |
| `offline` | pause | no internet connection profile (R8) |
| `cost-unknown` | pause | cost type Unknown, or a failed cost call (R8) |
| `metered` | pause | any other cost fact than Unrestricted without flags (R8) |
| `hidden` | pause | window minimized or not visible (R8); no line |
| `unsupported` | pause | no qualified network-cost fact on the platform (FR-023) |

A `skip` with `remote` skips that remote only. Without `remote` it skips the repository. A line repeats at each attempt with the same text; it replaces the earlier line.

Orchestrator default 2026-12-14 (Q6 of 2026-12-14): the service does not reach the reason `unsupported` in a shipped build, so it needs no status text. The shell sends `enabled` as `enabled && NETWORK_FACTS`, so the service gets `enabled: false` on a build without network facts.

Known limits (2026-12-25):
- A remote group with the name of the remote gives the skip `review`. The text "Select Fetch to see the reason." is not exact there, because Fetch shows no reason. An own text comes after 0.1.9.
- For a Windows Git, a remote on a network path always gets the skip `connection`, also a remote on a NAS or on `\\wsl.localhost`. The user selects Fetch for such a remote.

## 4 Background result (service → renderer event, FR-024 to FR-026)

`{ repositoryId, at (wall-clock ISO time), outcome: "running" | "fetched" | "failed" | "stopped" | "skipped" | "paused", remote?, changed? (count), exitCode?, output? (003 FR-006 bounded), reason?, value? (the redacted helper of reason `helper`) }`. The renderer keeps the latest one. It is never written to disk. `running` goes out only when the run reaches the phase `preflight`, after it entered the exclusion.

Rules (2026-12-14):
- User decision 2026-12-14 (Q2 of 2026-12-14): the service sends one result event per attempt, at the attempt end. `changed` is the sum over all remotes of the attempt, counted over every porcelain line. A failed remote makes the outcome `failed`, and Details name each failed remote.
- Wire form (orchestrator decision on the user decision 2026-12-14, contract gap G7 closed): a `failed` event always carries `failures: [{ remote, exitCode?, output }]`. It holds 1 to `SYNC_REMOTES` entries, one per failed remote, in fetch order. The top-level `remote`, `exitCode`, and `output` equal `failures[0]`. The outputs of all entries together stay within the existing event output bound (`OutputTail`). An event with another outcome has no `failures`.
- `exitCode` of an entry comes from `FetchRemote.exitCode` of the 003 `sync` result: an integer, or null when no exit code exists. A null value gives an entry without `exitCode`.
  - Orchestrator default 2026-12-14: the output bound keeps the newest outputs whole. The service fills it from the last entry backwards, so an early entry can have an empty `output`. The top-level `output` equals that of the first entry, so it can be empty too.
  - Orchestrator default 2026-12-14: a remote whose fetch exited with 0 but whose result read failed has the `sync` state `unknown`. It counts as failed. Its entry carries the real exit code 0, and Details show it.
- User decision 2026-12-14: one failed remote shows the Failed line of plan.md "Texts"; 2 or more show "Background fetch of {n} remotes failed at {time}.". `{n}` is the length of `failures`. Text corrected 2026-12-14 (user decision 2026-12-14).
- Skipped remotes (user decision 2026-12-14, contract gap G8 closed): the end-of-attempt event carries `skipped: [{ remote, reason }]`, with 1 to `SYNC_REMOTES` entries, one per skipped remote, in fetch order. `reason` takes the §3 skip reason values. The field is left out when no remote was skipped (wire form: orchestrator default 2026-12-14). The end line adds "{k} remotes skipped.", or "1 remote skipped." for one (orchestrator default 2026-12-14). `{k}` is the length of `skipped`. Details list each entry with its skip line of plan.md "Texts".
- All remotes skipped (orchestrator default 2026-12-14): an "All remotes" attempt that skips every remote has no fetched or failed result. The end event then has outcome `skipped`, and its `remote` and `reason` equal `skipped[0]`. Its line is the skip line of that remote, plus "{k} remotes skipped." when k is 2 or more. Details are the same.
  - Orchestrator default 2026-12-14: a single skipped remote sends no end event. Its per-remote skip line stays the line. An end event with outcome `skipped` needs 2 or more `skipped` entries.
  - Orchestrator default 2026-12-14: a `skipped` entry carries `value` under the rule of the top-level `value`. It is the redacted helper of reason `helper`, never null, and absent when Git gives no value. An entry of another reason has no `value`. The top-level `value` of an all-skipped end event equals `skipped[0].value`.
  - Orchestrator default 2026-12-14: in Details, each `skipped` entry starts with the heading "Background fetch of {remote}", then its skip line. This holds for every skip reason, so two entries never look the same.
  - Orchestrator default 2026-12-14: open Details keep the event that they opened for until the user selects Hide details or presses Escape. A new event changes only the status line.
  - Orchestrator default 2026-12-14: each `failed` end event runs the reads of a user Fetch end (003 contract Δ8), as a `fetched` event with changed references does. A failed attempt can have updated the references of another remote.
- The per-remote skip lines still show while the attempt runs (FR-013 to FR-015).
- Orchestrator default 2026-12-14 (Q3 of 2026-12-14): a deadline or a cancel has no Git exit code. The event then has no `exitCode`.
- Orchestrator default 2026-12-14 (Q5 of 2026-12-14): a `helper` skip whose helper value Git does not give has no `value` field. The service never sends `value: null`. User decision 2026-12-14: its line is "Background fetch skipped: a credential.helper setting has no value."

## 5 Network facts (shell → service reply, FR-021, FR-022)

`{ profile: boolean, costType: "unrestricted" | "fixed" | "variable" | "unknown", roaming, overDataLimit, backgroundRestricted, visible, minimized }`, or `{ unsupported: true }`, or `{ failed: true }`. Values come from the Windows APIs of research R8 at the time of the request. No cache.

Rules (2026-12-11):
- Without an internet connection profile, the shell sends `profile: false`, `costType: "unknown"`, and `roaming`, `overDataLimit`, and `backgroundRestricted` as `false`. The service reads `profile` first.
- The shell sends facts only. The service decides the reason of §3.
- Finish plan design 2026-12-14: an unknown `NetworkCostType` value and every call error other than the null profile give `{ failed: true }`. No window handle reads as `visible: false`.
- The service bounds the call with `READ_DEADLINE_MS` of `src/contracts/limits.ts`. A call without a reply in that time reads as `{ failed: true }`.
