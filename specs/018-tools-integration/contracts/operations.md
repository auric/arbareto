# Contract Deltas: Tools and Integration

These deltas extend 001 contracts/operations.md. Section numbers there stay valid. Every new code is a closed enum in `src/contracts/`.

## Δ1 Renderer operations (service)

| Operation | Request | Result |
|---|---|---|
| `readCommandLog` | `{ after: integer ≥ 0 }` | `{ records: CommandRecord[] (newest first), firstSequence, lastSequence }` (data-model §1) |
| `clearCommandLog` | `{}` | `{ cleared: true }` |
| `openTerminal` | envelope `repositoryId` | `started`, or refusal `PROGRAM_MISSING { program, searched }`, `FOLDER_MISSING { path }`, `START_FAILED { program, code }` |
| `openRepositoryFolder` | envelope `repositoryId` | `started`, or refusal `FOLDER_MISSING`, `START_FAILED` |
| `reviewPullRequest` | envelope `repositoryId`, `{ branch: string }` | data-model §3, without the opened URL side effect |

`branch` is a local branch name that `git check-ref-format --branch` accepts. The service reads `refs/heads/<branch>` only.

## Δ2 Service process requests (service → shell)

- `openTerminal { callId, folder, kind: "windows" | "wsl", gitRoot?: string, distro?: string, linuxPath?: string }`. Reply: `{ result: "started" } | { result: "programMissing", program, searched } | { result: "folderMissing" } | { result: "startFailed", program, code }`.
- `openFolder { callId, folder }`. Reply: `{ result: "started" } | { result: "folderMissing" } | { result: "startFailed", code }`.
- The shell reads the `terminal` setting itself. The request never names a program.

## Δ3 Shell commands (renderer → shell)

| Command | Request | Result |
|---|---|---|
| `saveTextFile` | `{ text: string (≤ 8 MiB), suggestedName: "git-command-log.txt" }` | `saved { path }`, `canceled`, `failed { code }` |
| `openPullRequest` | `{ repositoryId, branch }` | `opened { url, pushUrlCount }` or a data-model §3 refusal |
| `checkForUpdate` | `{}` | data-model §4 |
| `readUpdateStatus` | `{}` | data-model §4 |
| `readToolSettings` | `{}` | data-model §2 |
| `setTerminal` | `{ terminal }` | `{ ok: true }` or `INVALID_REQUEST` |
| `setFonts` | `{ uiSize, codeSize, codeFont }` | `{ ok: true }` or `FONT_NAME_CHARACTER { character }`, `FONT_NAME_LENGTH`, `FONT_NAME_SPACE`, `INVALID_REQUEST` |
| `setUpdateCheck` | `{ enabled: boolean }` | `{ ok: true }` or `UNAVAILABLE_LOCAL_BUILD` |
| `openReleaseLink` | adds target `tag` with `version` | 007 contract result |

## Δ4 Service operation `checkUpdate` (shell → service)

Request `{ owner, repository, version, preview: boolean }`. `owner` and `repository` match `^[A-Za-z0-9_.-]{1,100}$`. `version` matches `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`. Result: data-model §4 without `notChecked` and `skipped`.

Request: `GET https://api.github.com/repos/{owner}/{repository}/releases`, headers `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: Arbareto`. No other header that the service sets. Bun adds its transport headers (`Host`, `Connection`, `Accept-Encoding`). The 1 MiB bound counts decoded bytes. `redirect: "manual"`. Any 3xx gives `REDIRECT`. Any other non-200 status gives `HTTP_STATUS` with the number. Abort after 10 s gives `TIMEOUT`. Body above 1,048,576 bytes gives `TOO_LARGE`. Transport failure gives `NETWORK`.

Note 2026-12-11: the service operation is `checkForUpdate` (the saveFiles pattern), not `checkUpdate`. The shell guard and the payload replacement keep the renderer from calling it without the guard.

## Δ5 Pull request URL

`https://github.com/{owner}/{repository}/compare/{base}...{branch}?quick_pull=1`

- `{owner}`, `{repository}`: the two path parts of the parsed URL, a trailing `.git` removed from the repository, each percent-encoded by RFC 3986 (unreserved characters stay).
- `{base}`: the target of `refs/remotes/<remote>/HEAD` without `refs/remotes/<remote>/`. `{branch}`: `%(push:remoteref)` without `refs/heads/`. Each `/`-separated part is percent-encoded by RFC 3986, and `/` stays.
- The shell opens a URL only when it starts with `https://github.com/` and passes the character check of plan.md D6.

## Δ6 `http.proxy` in Git settings

Key on page Advanced, kind string. Read-only reason `credentials-in-value` and save refusal `WORKBENCH_UNAVAILABLE { reason: "credentials-in-value" }` when the 001 §7 "URL user information" parse finds an `@` in an authority. A value without `://` starts with its authority (Git `Documentation/config/http.adoc`). The save refusal comes before any Git process.

## Δ7 Earlier contract note

001 §7 gets a note: the command log of feature 018 is a separate in-memory store. It holds redacted arguments. The session log rule stays unchanged.
