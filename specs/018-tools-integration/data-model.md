# Data Model: Tools and Integration

## 1 Command record (service memory, FR-001 to FR-008)

| Field | Type | Rule |
|---|---|---|
| `sequence` | integer | Starts at 1 per service session. Grows by 1 per record. Clear keeps the counter. |
| `startedAt` | integer | Milliseconds since the Unix epoch, from the service clock at `begin`. |
| `repository` | string or null | The worktree path that the user opened (registration display path). Null: the call names no registered repository. |
| `wslDistro` | string or null | The distro of a WSL repository. |
| `script` | `matchingProbe`, `submoduleWork`, or null | Set for a fixed WSL script call. |
| `arguments` | string[] | Redacted, then cut to 1,024 characters each, at most 4,096 characters in total. Search text and repository proxy values are hidden first (FR-003, 2026-12-25). |
| `hiddenArguments` | integer | The count of arguments after the total cut. |
| `hiddenCharacters` | integer[] | Per kept argument, the count of cut characters (0 when not cut). |
| `policy` | environment policy name | From `GitCall.environmentPolicy`. |
| `end` | `exited`, `canceled`, `deadline`, `stopped`, `jobClosed`, `notStarted`, `unknown`, or `running` | `running` until the exit reply. `notStarted`: the service refused the call before it reached the shell. `unknown`: any other refusal of the call. |
| `exitCode` | integer or null | Null for `notStarted`, `unknown`, `running`, and a process without an exit code. |
| `durationMs` | integer or null | Null while `running`. |

Ring: 1,000 records. A new record above 1,000 drops the lowest sequence.

Read bound (note 2026-12-11): a `readCommandLog` result holds the newest records that fit in 8 MiB of encoded JSON, and `cut: true` when older records do not fit (contract Δ1).

## 2 Settings (shell settings file)

| Entry | Type | Default |
|---|---|---|
| `terminal` | `windowsTerminal`, `pwsh`, `windowsPowerShell`, `gitBash` | `windowsTerminal` |
| `fonts.uiSize` | null or integer 10..20 | null (density default) |
| `fonts.codeSize` | null or integer 10..20 | null (density default) |
| `fonts.codeFont` | null or string (FR-018 rules) | null (default list) |
| `updateCheck` | boolean | false |

A missing or invalid entry reads as its default (settings.rs rule, line 43).

## 3 Pull request target (service result, FR-025 to FR-028)

`{ url, remote, pushUrlCount }` or a refusal `{ code, remote?, host?, ref? }` with `code` in `NO_PUSH_TARGET`, `NOT_PUSHED`, `NOT_A_BRANCH`, `NO_REMOTE_HEAD`, `SAME_BRANCH`, `UNKNOWN_HOST`, `UNKNOWN_URL_FORM`. `DETACHED` comes from the Repository menu, not from the service (contract Δ1).

## 4 Update check result (shell memory, one per application start)

`notChecked`, `skipped { reason: off | local }`, `upToDate`, `available { version }`, or `failed { code, status? }` with `code` in `NETWORK`, `TIMEOUT`, `REDIRECT`, `HTTP_STATUS`, `TOO_LARGE`, `BAD_RESPONSE`.

Open note 2026-12-11: a check can end without a service result. Examples are a failed forward, a service exit, and a canceled or unknown answer. About then shows `notChecked` for the rest of the start. This section has no value for that case. This is a contract gap. It needs a decision before T049.

User decision 2026-12-11: a check that ends without a service result is `failed { code: "NO_RESULT" }`. About shows "Check failed (NO_RESULT)", never `notChecked`. This closes the open note.

Note 2026-12-22: `checking` is one more value. The shell keeps it from the forward to the service until the check ends. A `version` has at most 32 characters.

## 5 Release list entry (parsed, FR-033)

From each array element: `tag_name` string, `draft` boolean, `prerelease` boolean. Other fields are ignored. An element without these three typed fields is ignored. A response that is not a JSON array gives `BAD_RESPONSE`.
