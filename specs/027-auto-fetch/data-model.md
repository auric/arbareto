# Data Model: Auto-fetch

## 1 Background fetch setting (shell settings file, FR-001 to FR-005)

| Field | Type | Default | Rule |
|---|---|---|---|
| `backgroundFetch` | boolean | `false` | Global. Never in Git configuration. |
| `backgroundFetchMinutes` | integer | `15` | 5 to 1,440. Another value is refused with `INVALID_REQUEST`. |
| `backgroundFetchRemotes` | `"default"` or `"all"` | `"default"` | |

A missing field reads as its default. An unknown value of a known field reads as the default and is written back only on the next user save.

## 2 Schedule entry (service memory, FR-004, FR-007)

One entry for the active repository of the application window: `repositoryId`, `due` (monotonic ms), `waitSlot` (boolean), `waitVisible` (boolean). The entry ends when the repository stops being active or the setting turns off.

| Event | Next attempt |
|---|---|
| Repository becomes active, or setting turns on | `due = now + interval` |
| Any fetch of the repository ends (user or background, any outcome) | `due = end + interval`; `waitSlot = false` |
| Skip, or pause `offline`, `cost-unknown`, `metered` | `due = now + interval` |
| Slot held in this instance (`silent`) | `waitSlot = true`; the attempt runs when the slot becomes free |
| Slot held by another instance (cross-instance `BUSY`) | `due = now + interval`; no line (contract gap G1) |
| Pause `hidden` | `waitVisible = true`; the attempt runs when the window is visible and not minimized |

Order: a fetch end counts only when the fetch entered the exclusion. The fetch end is recorded before its slot frees. So a waiting attempt sees `waitSlot = false` and keeps `due = end + interval`. A run refused with `BUSY` before any process is no fetch end.

## 3 Gate result (service, FR-007 to FR-023)

`{ kind: "run", remotes: string[] }`, or `{ kind: "skip", reason, remote?, value? }`, or `{ kind: "pause", reason }`, or `{ kind: "silent" }` (slot held, FR-007).

| Reason | Kind | Source |
|---|---|---|
| `trust` | skip | review refused with `TRUST_REQUIRED` or `TRUST_CHANGED` (R2) |
| `review` | skip | review refused with another code, or a gate read failed (R2) |
| `helper` | skip | helper outside the list (R3); `value` is the redacted helper |
| `remote-helper` | skip | `<transport>::` URL or `remote.<name>.vcs` (R4) |
| `scheme` | skip | other URL scheme (R4) |
| `ssh-program` | skip | user SSH program (R5) |
| `putty` | skip | SSH remote with PuTTY (plink) (R5) |
| `git-proxy` | skip | `git` URL with `GIT_PROXY_COMMAND`, `core.gitProxy`, or a WSL Git (FR-015) |
| `offline` | pause | no internet connection profile (R8) |
| `cost-unknown` | pause | cost type Unknown, or a failed cost call (R8) |
| `metered` | pause | any other cost fact than Unrestricted without flags (R8) |
| `hidden` | pause | window minimized or not visible (R8); no line |
| `unsupported` | pause | no qualified network-cost fact on the platform (FR-023) |

A `skip` with `remote` skips that remote only. Without `remote` it skips the repository. A line repeats at each attempt with the same text; it replaces the earlier line.

## 4 Background result (service → renderer event, FR-024 to FR-026)

`{ repositoryId, at (wall-clock ISO time), outcome: "running" | "fetched" | "failed" | "stopped" | "skipped" | "paused", remote?, changed? (count), exitCode?, output? (003 FR-006 bounded), reason? }`. The renderer keeps the latest one. It is never written to disk. `running` goes out only when the run reaches the phase `preflight`, after it entered the exclusion.

## 5 Network facts (shell → service reply, FR-021, FR-022)

`{ profile: boolean, costType: "unrestricted" | "fixed" | "variable" | "unknown", roaming, overDataLimit, backgroundRestricted, visible, minimized }`, or `{ unsupported: true }`, or `{ failed: true }`. Values come from the Windows APIs of research R8 at the time of the request. No cache.
