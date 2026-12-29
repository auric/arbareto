# Contract Deltas: Tools and Integration

These deltas extend 001 contracts/operations.md. Section numbers there stay valid. Every new code is a closed enum in `src/contracts/`.

## Δ1 Renderer operations (service)

| Operation | Request | Result |
|---|---|---|
| `readCommandLog` | `{ after: integer ≥ 0 }` | `{ records: CommandRecord[] (newest first), cut: boolean, firstSequence, lastSequence }` (data-model §1) |
| `clearCommandLog` | `{}` | `{ cleared: true }` |
| `openTerminal` | envelope `repositoryId` | `started`, or refusal `PROGRAM_MISSING { program, searched }`, `FOLDER_MISSING { path }`, `FOLDER_REFUSED { path, program }`, `START_FAILED { program, code }` |
| `openRepositoryFolder` | envelope `repositoryId` | `started`, or refusal `FOLDER_MISSING { path }`, `FOLDER_REFUSED { path }`, `START_FAILED { code }` |
| `reviewPullRequest` | envelope `repositoryId`, `{ branch: string }` | data-model §3, without the opened URL side effect |

`branch` is a local branch name that `git check-ref-format --branch` accepts. The service reads `refs/heads/<branch>` only. The service never answers `DETACHED`, because the request always names a branch. The Repository menu gives `DETACHED` from the HEAD state that it shows, and sends no request. The push destination, and so the answer for `matching` and for a remote-tracking reference that no fetch refspec maps, follows the Push panel.

Note 2026-12-11: the `readCommandLog` result has a bound of 8 MiB (8,388,608 bytes) of encoded JSON, `COMMAND_LOG_RESULT_BYTES` in `src/contracts/command-log.ts`. It is equal to `HISTORY_PAGE_BYTES`. It is not in `limits.ts`, because each `limits.ts` name is an OUTPUT_LIMIT reason.

Note 2026-12-24 (027 T062): the `readCommandLog` result gets the optional field `networkFacts: { startedAt, durationMs }`. It is the time of the last 027 `networkFacts` request, in milliseconds. It is absent before the first request and after `clearCommandLog`. It holds no network fact. The panel does not show it.

- The result holds the newest records above `after` that fit. The records stay newest first, without gaps.
- `cut: true`: at least one older record above `after` does not fit. `cut: false`: the result holds all records above `after`.
- A newest record above the bound gives `records: []` and `cut: true`.
- A cut result is no failure. The operation state stays `succeeded`.
- The service measures the fixed fields with `"cut":true`. `"cut":false` is 1 byte longer, so the uncut result must fit with `false`.
- The bound keeps a result of 1,000 records of 4,096 control characters (6 encoded bytes each) inside the 16 MiB pipe frame.

## Δ2 Service process requests (service → shell)

- `openTerminal { callId, folder, kind: "windows" | "wsl", distro?: string, linuxPath?: string }`. Reply: `{ result: "started" } | { result: "programMissing", program, searched } | { result: "folderMissing" } | { result: "folderRefused", program } | { result: "startFailed", program, code }`.
- `openFolder { callId, folder }`. Reply: `{ result: "started" } | { result: "folderMissing" } | { result: "folderRefused" } | { result: "startFailed", code }`.
- The shell reads the `terminal` setting itself. The request never names a program.
- The shell derives the Git root from the Git file that the user selected at registration. The request never gives it.
- `openTerminal` gives `folderRefused` when a program can read the WSL name or path as another command (research R2). `program` is `wt.exe` when another terminal can open the folder, and `wsl.exe` when no choice can.
- `openFolder` gives `folderRefused` when Explorer shows a system view for the folder, not its files (research R3).

## Δ3 Shell commands (renderer → shell)

| Command | Request | Result |
|---|---|---|
| `saveTextFile` | `{ text: string (≤ 8 MiB), suggestedName: "git-command-log.txt" }` | `saved { path }`, `canceled`, `failed { code }` |
| `openPullRequest` | `{ repositoryId, branch }` | `opened { url, remote, pushUrlCount }` or a data-model §3 refusal |
| `checkForUpdate` | `{}` | data-model §4 |
| `readUpdateStatus` | `{}` | data-model §4 |
| `readToolSettings` | `{}` | data-model §2 |
| `setTerminal` | `{ terminal }` | `{ ok: true }` or `INVALID_REQUEST`, `SETTINGS_NOT_SAVED` |
| `setFonts` | `{ uiSize, codeSize, codeFont }` | `{ ok: true }` or `FONT_NAME_CHARACTER { character }`, `FONT_NAME_LENGTH`, `FONT_NAME_SPACE`, `INVALID_REQUEST`, `SETTINGS_NOT_SAVED` (2026-12-22) |
| `setUpdateCheck` | `{ enabled: boolean }` | `{ ok: true }` or `UNAVAILABLE_LOCAL_BUILD`, `SETTINGS_NOT_SAVED` |
| `openReleaseLink` | adds target `tag` with `version` | 007 contract result |

Note 2026-12-11: `saveTextFile` gets its own shell request bound, `SAVE_TEXT_REQUEST_BYTES = 6 × 8 MiB + 2 MiB` (52,428,800 bytes). Done 2026-12-12 (commit fd5daf66): the shell checks a `saveTextFile` body against this bound before the parse. Every other request body keeps `PUBLIC_REQUEST_BYTES` (2 MiB).

- JSON escapes a control character as 6 bytes (`\u0001`). So 8 MiB of text can encode to 48 MiB. The 2 MiB part covers the envelope.
- The shell answers `saveTextFile` itself (`NATIVE_ANSWERS` in `ipc.rs`). It never forwards the request to the service, so the 16 MiB pipe frame bound does not apply.
- The renderer counts the exact UTF-8 bytes of the text before it sends. Above 8 MiB it sends nothing and shows the save-too-large text T1 (plan.md "Texts", approved 2026-12-12).

## Δ4 Service operation `checkUpdate` (shell → service)

Request `{ owner, repository, version, preview: boolean }`. `owner` and `repository` match `^[A-Za-z0-9_.-]{1,100}$`. `version` matches `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$` and has at most 32 characters (2026-12-22). Result: data-model §4 without `notChecked`, `checking`, and `skipped`.

Request: `GET https://api.github.com/repos/{owner}/{repository}/releases?per_page=100`, headers `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: Arbareto`. No other header that the service sets. Bun adds its transport headers (`Host`, `Connection`, `Accept-Encoding`). The 4 MiB bound counts decoded bytes. `redirect: "manual"`. Any 3xx gives `REDIRECT`. Any other non-200 status gives `HTTP_STATUS` with the number. Abort after 10 s gives `TIMEOUT`. Body above 4,194,304 bytes gives `TOO_LARGE`. A `Link` header with the relation `next` also gives `TOO_LARGE` when the page holds no newer version. Transport failure gives `NETWORK`. Amended (2026-12-22, T065): `per_page`, the bound, and the `Link` rule.

Note 2026-12-11: the service operation is `checkForUpdate` (the saveFiles pattern), not `checkUpdate`. The shell guard and the payload replacement keep the renderer from calling it without the guard.

## Δ5 Pull request URL

`https://github.com/{owner}/{repository}/compare/{base}...{branch}?quick_pull=1`

- `{owner}`, `{repository}`: the two path parts of the parsed URL, a trailing `.git` removed from the repository, each percent-encoded by RFC 3986 (unreserved characters stay). The path of an `https` or `ssh` URL is percent-decoded first. The scp form is not. A `%` in the authority of a URL with a scheme gives `UNKNOWN_URL_FORM` without a host. Git decodes the URLs of `connect.c`, such as `ssh://`, before it finds the host. Git splits an `https` URL before it decodes, so `https://alice%40corp.com:TOKEN@github.com/o/r` is valid. The service refuses it too, as the safe side. For a host other than `github.com`, a `%` in the host, an `@` or `%40` after the authority or after the scp colon, or a port that is not a number also gives `UNKNOWN_URL_FORM` without a host, because the host can be a user name. A control character in a push URL also gives `UNKNOWN_URL_FORM`.
- `{base}`: the branch on the remote that the fetch refspecs of the push remote map to the target of `refs/remotes/<remote>/HEAD`. The target must exist. `{branch}`: the push reference of FR-025 without `refs/heads/`. Each `/`-separated part is percent-encoded by RFC 3986, and `/` stays.
- The shell opens a URL only when it starts with `https://github.com/` and passes the character check of plan.md D6.

## Δ6 `http.proxy` in Git settings

Key on page Advanced, kind string. Read-only reason `credentials-in-value` and save refusal `WORKBENCH_UNAVAILABLE { reason: "credentials-in-value" }` when the value holds an `@`, `%40`, or `%2540` (amended 2026-12-22). Each of them counts as user information, also after a `/` and in a malformed URL. Git decodes `user:password%40host` and signs in with it. `%2540` directly after `[` and an IPv6 address starts the zone 40, so it does not count. The view redacts from the start of the authority up to the last of them. A value without a scheme and `://` starts with its authority (Git `Documentation/config/http.adoc`). The rule also refuses one valid form: a SOCKS socket path with an `@`. The save refusal comes before any Git process.

## Δ7 Earlier contract note

001 §7 gets a note: the command log of feature 018 is a separate in-memory store. It holds redacted arguments. The session log rule stays unchanged.

Note 2026-12-11: 001 §5 "Finite bounds" gets a note. The `readCommandLog` result bound is 8 MiB (Δ1). The `saveTextFile` request bound is 50 MiB (Δ3), for the shell only.
