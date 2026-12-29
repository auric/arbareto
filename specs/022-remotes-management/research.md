# Research: Remotes Management

**Feature**: `specs/022-remotes-management` | **Date**: 2026-12-10

Each entry gives the decision, the authoritative Git signal, and the rejected alternatives. Probes ran on Git 2.56.0.windows.2 in disposable repositories in local scratch. The WSL task (tasks.md T031) repeats them on Ubuntu-26.04 with Git 2.55.

## Gap check against specs 001 to 015

| Gap from the Git Extensions scan | Result | Evidence |
|---|---|---|
| Remotes add, rename, remove, URL, push URL | Real gap | 003 spec "Scope Boundaries" excludes remote management. No FR in 004, 010, 011, or 015 adds it. |
| Default push remote (`remote.pushDefault`) | Real gap | 004 FR-060 lists `push.default`, not `remote.pushDefault`. |
| Prune remote-tracking branches as an explicit action | Real gap | 003 FR-011 follows `fetch.prune` only. 004 FR-060 offers the `fetch.prune` key only. |
| Per-remote PuTTY key file | False gap, dropped | 003 FR-035 stores one key file for each repository and remote. `src/contracts/envelope.ts` holds `remoteKeyFiles` with `worktreeKey` and `remote`. `src/frontend/settings/SettingsDialog.tsx` `KeyFileSettings` shows it. Only the Rename and Remove follow-up is new (spec FR-024). |
| URL credential redaction | Exists, reused | `redactUrlUserInfo` in `src/contracts/submodules.ts`. 003 FR-006 and the clone path use it. |
| Remote helper classification | Exists, reused | `urlHelper` in `src/git-service/trust.ts` (003 plan D11). |

## R1. Read the remotes

- **Decision**: One `git config list --show-scope --show-origin -z` read (the existing `commands.ts` read). One `git remote` read for the remote names that Git knows, including legacy ones. One `git for-each-ref --format=%(refname)%00%(objectname)%00%(symref) refs/remotes/` read for counts and snapshot tokens.
- **Signal**: `-z` entries "scope NUL origin NUL key LF value NUL" (builtin/config.c, parser in `trust.ts`). The key splits at the first and last dot (git-config "Syntax"), so a remote name can hold dots. `git remote` prints one name per line. A valid remote name is a valid reference component (remote.c `valid_remote_name`), and `check_refname_format` refuses control characters, so a name holds no line feed.
- **Legacy remotes**: A name from `git remote` without any `remote.<name>.*` entry comes from `.git/remotes` or `.git/branches` (remote.c `read_remotes_file`, `read_branches_file`). It is read-only (`legacy-remote`).
- **Tracking references of a remote**: A reference belongs to a remote when it matches the destination side of one of its fetch refspecs (refspec.c `match_name_with_pattern`, one `*` per side). builtin/remote.c `rm` uses the same match and keeps a reference that another remote also tracks. Probe on Git 2.56: with remotes `a` and `a/b`, `git remote remove a` kept `refs/remotes/a/b/*`. So the count, the token, and the Remove confirmation use this match. A name prefix such as `refs/remotes/<name>/` is wrong when one remote name is `a` and another is `a/b`.
- **Rejected**: `git remote -v` and `git remote get-url --all`. Both print plain lines, and a configuration value can hold a line feed. `get-url` also applies `insteadOf`, which the page does not compute.

## R2. Change commands and exit codes

- 2026-12-25, T031, Git 2.55.0 (`Ubuntu-26.04`), `remotes-wsl.test.ts`: each R2 and R3 observation equals the result of Git 2.56.0.windows.2.

| Action | Command | Exit codes (Git documentation) |
|---|---|---|
| Add | `git remote add -- <name> <url>` | git-remote(1) "EXIT STATUS": 0 success, 2 no such remote, 3 remote exists, other non-zero any other error. Probe: duplicate name 3; invalid name 128. |
| Change URL | `git remote set-url -- <name> <url>` | Same. Probe: missing remote 2; several URLs 128 ("could not set"). So spec FR-010 maps 128 to `git-failed`, and the list refuses several URLs before the start (`multiple-values`). |
| Set push URL | `git remote set-url --push -- <name> <url>` | Same. Writes `remote.<name>.pushurl`. |
| Clear push URL | `git config unset --local --all -- remote.<name>.pushurl` | git-config(1) "EXIT STATUS": 5 when the key does not exist. Probe: 5. |
| Rename | `git remote rename -- <old> <new>` | git-remote(1): 2, 3. |
| Remove | `git remote remove -- <name>` | git-remote(1): 2. |
| Default push remote | `git config set --local -- remote.pushDefault <name>`, `git config unset --local -- remote.pushDefault` | git-config(1). Same form as `workbench-commands.ts` lines 474 and 478. |
| Name check | `git check-ref-format refs/remotes/<name>/test` | git-check-ref-format(1): non-zero when the name is not acceptable. remote.c `valid_remote_name` builds the same string. Probe: `bad..name` exit 1. |

- `--` before the name: Probe `git remote add -- -dash u` exit 0. A name can start with a dash.
- **Overlapping names**: Probe on Git 2.56: `git remote add a/b` with an existing `a` exits 128 with "remote name 'a/b' is a subset of existing remote 'a'". `git remote add x` with an existing `x/y` exits 128 ("superset"). `git remote rename x/y a/c` with an existing `a` exits 0. Exit 128 is not specific, so the service checks the name relation itself before Add and Rename (`remote-name-overlap`). T008 cites the Git source of the Add check, and T031 checks Git 2.55. An older Git or a manual edit can still leave overlapping remotes, so the tracking match of R1 stays.
- **Rename that stops halfway (probe 2026-12-22, Git 2.56.0.windows.2)**: `mv` in builtin/remote.c renames the configuration section first, then the references in one transaction. A conflict there exits 128. The references, the fetch refspec, and `branch.<name>.remote` then keep the old name.
  - `Fork` to `fork` with one reference, `core.ignoreCase` true: exit 128 with the `files` format, exit 0 with `reftable`. The pair U+00DC and U+00FC also exits 128. `Fork` to `tmp`, then `tmp` to `fork`, exits 0 twice, with loose and with packed references.
  - `origin` to `c` with a leftover `c/main`, or `origin` to `c/d` with a leftover `c`: exit 128. With only a leftover `c/other`: exit 0, and Git adopts it without a message.
  - `origin` to `fork` beside a remote `Fork` without references: exit 0. Both remotes then store their references in one directory. The same holds for Add: a `fork/main` update then overwrites `Fork/main`. Add and Rename refuse both cases with `remote-name-overlap` (spec FR-012).
  - `git remote add c` with a leftover `c/x`: exit 0, and the reference stays. Add has no refusal for it.
- **Contract gap**: Every other non-zero exit has only human text. Spec FR-010 gives `git-failed`, the bounded redacted output, and a re-read.
- **Rejected**: `git remote set-url --delete`. It takes a regular expression, and a URL is not a pattern.

## R3. Rename and Remove side effects

- **Refspec rule**: builtin/remote.c `mv` rewrites a `remote.<old>.fetch` value only when it holds `:refs/remotes/<old>/`. For any other value, Git prints "Not updating non-default fetch refspec" and exits 0. Probe confirmed both. Git gives no machine-readable signal for the skipped value, so spec FR-014 refuses before the start (`custom-fetch-refspec`). This is a contract gap.
- **Default push remote**: Probe: `git remote rename` changed `remote.pushDefault` in the repository configuration. `git remote remove` removed it there. A value in the global configuration stayed, and Git printed only a warning. So the review reads the scopes itself (spec FR-016).
- **Upstream settings**: Git rewrites `branch.<b>.remote` on Rename and removes `branch.<b>.remote` and `branch.<b>.merge` on Remove (git-remote(1) "rename", "remove"). The confirmation lists those branches from the configuration read.
- **References**: Rename moves `refs/remotes/<old>/*` and their reflogs. Remove deletes them and their reflogs. No object ID lease exists for these commands. So the snapshot token (spec FR-009) checks the state immediately before the start. A change between that check and Git's own lock stays possible. The application cannot serialize external Git processes (constitution III).

## R4. Prune preview and apply

- 2026-12-25, T031, Git 2.55.0 (`Ubuntu-26.04`): the pruned lines of `--dry-run --porcelain` are as expected. Finding: the dry run wrote the absent `refs/remotes/o2/HEAD`. git-config(1) gives `remote.<name>.followRemoteHEAD` the default `create`. So the check of Prune can add this one reference. No prune candidate changes. No probe on Git 2.56 checks this fact. Decision 2026-12-25 (coordinator): the check keeps the Git default, because each fetch does the same.

- **Decision**: Check with `git fetch --prune --no-prune-tags --dry-run --porcelain --no-recurse-submodules -- <name>`. Take each line with the flag `-` as "flag SP old-oid SP new-oid SP ref". Apply with `git update-ref --stdin -z`: for each candidate `option no-deref`, then `delete <ref> NUL <old-oid> NUL`.
- **Signal**: git-fetch(1) "OUTPUT": `--porcelain` prints one line per reference in a fixed form, and the flag `-` marks a pruned reference. Probe on Git 2.56: with `--dry-run`, the line `- <old> 0000… refs/remotes/o2/b2` printed, and no reference changed. git-update-ref(1): "If all <ref>s can be locked with matching <old-oid>s simultaneously, all modifications are performed. Otherwise, no modifications are performed." So a moved candidate deletes nothing.
- **Tags**: `--no-prune-tags` is the negation of the `--prune-tags` option (parse-options boolean). It overrides `fetch.pruneTags`.
- **Namespace guard**: A fetch refspec can write outside `refs/remotes/`, for example a mirror refspec `+refs/*:refs/*`. Its prune can delete local branches. gitglossary(7) defines `refs/remotes/` as the remote-tracking namespace. So any candidate outside it refuses the whole action (`prune-outside-remote-tracking`).
- **Rejected**: `git remote prune --dry-run`. It prints " * [would prune] o2/b2", translated human text. `git remote prune` without a preview deletes what it finds, so the confirmed list and the deleted set can differ. A plain `git fetch --prune` also updates other references, which the user did not confirm.
- **Hooks**: `update-ref` runs the `reference-transaction` hook. 003 FR-009 and the 004 trust rules already cover that hook.
- **Bound**: 5,000 candidates (plan.md D6). Above it, refuse with `prune-too-many` and offer `git remote prune <name>` as a copyable command. Note (2026-12-11): the approved command text is `git remote prune -- <remote>` (plan.md "Visible texts").

## R5. Credentials in URLs

- **Display**: `redactUrlUserInfo` replaces the whole user information of each `scheme://` authority with `<redacted>`. The scp-like form `user@host:path` has no password field, so it shows unchanged.
- **Input rule**: RFC 3986 section 3.2.1 defines the user information as the text before the last `@` of the authority, and a `:` in it separates a password. Spec FR-011 refuses such a URL. RFC 3986 section 3.2.1 also deprecates "user:password" in a URI.
- **Service boundary**: The renderer gets only redacted URLs and a `hasUserInfo` flag. The snapshot token replaces raw values in requests. Every recorded command line passes through the same redaction (001 FR-019, and the 018 command log when it lands).

## R6. Trust

- `git remote add`, `set-url`, `git config set`, and `git config unset` start no hook, no filter, and no transport (builtin/remote.c, builtin/config.c). So these changes need no trust prompt under 004 FR-069.
- `git remote rename` and `git remote remove` update references, so Git runs the `reference-transaction` hook (githooks(5)). A probe on Git 2.56.0.windows.2 confirmed it: the hook got `preparing`, `aborted`, `prepared`, `committed` for each command, and nothing for `remote add`, `remote set-url`, or `config set`. So Rename and Remove need the 004 `workbench` trust class. The service decides the class from the change kind. T012 checks this with a hook fixture.
- A URL that selects a remote helper becomes a repository program for later network actions (003 FR-009, `selectsHelper`). The approval holds no program digest (004 FR-071). So in a trusted repository a new helper URL runs at the next fetch without a prompt. The review names the program before the change, and the user typed the URL. This is a default for the user (plan.md D4), approved by the user 2026-12-11 (plan.md Q2).
- The Prune check is a fetch. It asks for trust under 004 FR-069 like 003 Fetch. The apply step runs the `reference-transaction` hook and follows the same rule.

## R7. PuTTY key file entries

- The 003 setting stores entries as `{ worktreeKey, remote, path }`. A remote is shared by all worktrees of a repository, but the key is per worktree. Rename moves, and Remove deletes, the entries of every worktree that `git worktree list --porcelain -z` lists for this repository, keyed by the same `worktreeKey` function that 003 uses (`registration.ts`, from the OS file identity of the worktree root). A listed worktree whose folder is missing has no identity, so its entries stay. Entries of unknown worktrees stay.
- Git Extensions also writes `remote.<name>.puttykeyfile`. `git remote rename` moves the whole section, so that value follows the remote. 003 O-8 treats it as a proposal only.

## R8. Contract gaps found in WP2 to WP4

- **update-ref failure cause**: git-update-ref(1) documents the all-or-nothing rule, but no exit code names the cause. After a nonzero exit, `prune-stale` comes from the re-read: a candidate whose value differs from its old object ID. Any other failure gives GIT_FAILED. Correction (2026-12-22): a failure in the commit phase can follow some deletions (refs/files-backend.c `files_transaction_finish`). The result is then `failed-with-effects` (spec FR-021).
- **Tracking count**: builtin/remote.c `rm` keeps a reference that another remote also fetches into. So the row count and the Remove review count only the references that no other remote's fetch refspec matches. With remotes `a` and `a/b`, `refs/remotes/a/b/y` counts for neither.
- **Repository file entries**: The `-z` listing gives no "included" flag. A second read, `config list --local --no-includes`, gives the origin of the repository configuration file itself (004 plan.md D11).
- **Legacy remotes**: Probe on Git 2.56.0.windows.2: `git remote` lists no `.git/remotes` or `.git/branches` remote. Git reads such a file only on a lookup by name, with a removal warning. So the list never holds a legacy remote, and `legacy-remote` stays only for a name without a configuration section. R1 "Legacy remotes" does not hold on this Git.

## R9. Post-release review 2026-12-20

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 022 commits (merge bbf06876 and the later fixes). Static review, no runs. Files read: `remotes.ts`, `remotes-prune.ts`, `workbench-review.ts`, `sync.ts`, `command-log.ts`, `session.ts`, `settings.rs`, `process_requests.rs`, `RemotesPage.tsx`, `trust/ask.ts`, `envelope.ts`, and the 022 contracts.
- Not in the report's file list (the report has no "not checked" list): `ReferencesSidebar.tsx`, `remote-texts.ts`, `state/workbench.ts`, `requests.ts`, `bridge.ts`, `Workbench.tsx`, `SettingsView.tsx`, `SettingsDialog.tsx`, `OperationStatus.tsx`, `sync-review.ts`, `worktrees.ts`, `git-runner.ts`, `native-runner.ts`, and the shell files `close.rs`, `ipc.rs`, `lib.rs`, `schema.rs`, and `service.rs`. So tasks.md T033 stays open.
- Verdict: ship (already shipped). 022 counts: must-fix 0, should-fix 0, nit 2, suspicions 3 (not verified). No heuristic found.
- Nit 2 (stale FR-024 sentences) is fixed in spec.md on 2026-12-20. Nit 3 (dead `legacy-remote` path) is tasks.md T044. The suspicions are T045 (partial `update-ref --stdin` result), T046 (Rename `a` to `a/b`), and T047 (stale key file entries).
- Verify-fixed, early review 2026-12-10 (14 items): must-fix 1 to 3 fixed, should-fix 4 to 10 fixed, nits 13 and 14 fixed. Nit 12 (dead legacy path) is not fixed (T044). Nit 11 (row tracking count) was not checked against the spec text.
- Report in local scratch review-0118/017-022.md.

## R10. Follow-up review 2026-12-20

- Scope: the 022 files that R9 did not list, by per-commit diff or `git diff v0.1.7 v0.1.8` per file: `ReferencesSidebar.tsx`, `remote-texts.ts`, `SettingsView.tsx`, and `SettingsDialog.tsx`; the 022 hunks of `Workbench.tsx`, `state/workbench.ts`, `requests.ts`, `GitSettingsPage.tsx`, and `bridge.ts`; and the 022 shell, contract, and runner files. Static review, no runs. The review found four 022 commits that the R9 commit list missed (d8fa0bdc, 1c2c1a83, 7b208a7d, 629dc842). R9 read their main files.
- Not read: the generated schema JSON files, and the d8fa0bdc hunks in `envelope.ts`, `errors.ts`, `limits.ts`, `operations.ts`, `sync-review.ts`, `OperationStatus.tsx`, and `trust/ask.ts`. So tasks.md T033 stays open.
- Verdict: ship (already shipped). 022 counts: must-fix 0, should-fix 0, nit 1, suspicions 0. No heuristic found.
- Nit 1 (a remote node announces as "folder") is tasks.md T048. Its new text needs a user approval.
- Checked with no defect: `trackingMapOf` gives a prefix only when it is exactly `refs/remotes/<name>/` with no overlap, so at most one node owns a ref. `KeyMoves.moved` refuses when the move log lost moves, and both callers keep the same lock order. The close prompt kinds match, and `listRemotes` is forwarded.
- 2026-12-25, formal review of the 022 code on 9019e8c3 (T033), the unread parts of R9 and R10 included. Verdict: pass, nothing blocks the release.
  - Fixed in ea32a0f6: a remote that was renamed while the push panel was open gave `INVALID_REQUEST`. It gives `remote-missing` now.
  - Open: Remove also deletes `branch.<name>.pushRemote`, and the confirmation does not say so (T034).
- Report in local scratch review-0118/followup-D.md.
