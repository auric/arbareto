# Research: Commit Options

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md) | **Date**: 2026-12-10

Each section gives the authoritative Git signal for one operation: the exact arguments, the machine-readable output form, and the exit codes that the Git documentation defines. "Probe" marks a fact that a local Git for Windows 2.56.0 run confirmed on 2026-12-10 in a disposable repository (local scratch). Task T010 repeats every probe on the selected Git for Windows and on Git 2.55 in `Ubuntu-26.04`, and records the results here.

## R0 Gap check against features 001 to 015

| Scan row | Finding | Decision |
|---|---|---|
| Commit & push | Shipped. 003 FR-038 and `src/frontend/commit/CommitTray.tsx` (`onPush`, `pushReason`, the second button with its own reason line). | False gap. Not rebuilt. FR-030 and FR-031 add only the option and amend rules. |
| "Commit & push" button state | Shipped in part. The button is unavailable with the Commit reason or the 003 FR-017 push reason. No rule covers an amend that rewrites the upstream: today the commit runs and the push is then rejected (003 FR-023). | Kept as FR-031. |
| commit.template | Partial. 004 FR-060 edits the key. The editor never reads the file. | Kept (User Story 5). |
| Sign-off | Missing. `commitArgs()` is `--no-lazy-fetch commit --quiet --file=-` (`src/git-service/commands.ts`). | Kept. |
| Author override | Missing. | Kept. |
| No-verify | Missing, and forbidden by constitution 4.1.0 principle I ("Operations MUST NOT bypass Git hooks"). | Rejected option (scope correction 2026-12-10). No amendment. |
| Fixup / squash commit | Missing as a commit action. The autosquash rebase ships (004 FR-025, `IntegratePanel.tsx` Autosquash option). | Added (scope correction 2026-12-10). |
| Previous message history | Missing. | Kept. |
| GPG sign toggle, auto-wrap | Missing. Not in the 020 scope of the brief. | Out of scope (spec Scope Boundaries). |
| Message editor font | The 2026-11-07 decision holds: the textarea uses `font-mono` (code font stack, `src/frontend/index.css`). | No change. |

## R1 Commit arguments

- Base: `git --no-lazy-fetch commit --quiet --file=-` with the message on standard input, and `--amend` for 004 FR-099. The new flags go after `--file=-` in this fixed order: `--signoff`, `--author=<value>`. A fixup replaces `--file=-` with `--no-edit --fixup=<oid>`. A squash adds `--squash=<oid>` before `--file=-` (R12). Each is one array element. No shell runs.
- Exit codes: git-commit(1) documents none beyond success. The 001 pipeline stays the authority: exit 0 plus the reconcile read decides success. Every other exit is a failed commit with the output tail (001 FR-019). This feature adds no new classification of Git text.

## R2 Sign-off

- git-commit(1) `--signoff`: "Add a `Signed-off-by` trailer by the committer at the end of the commit log message."
- The trailer uses the committer identity. The shown line is `Signed-off-by: <name> <<email>>` with the committer name and email of R11. The 001 `git var GIT_COMMITTER_IDENT` check (`identityRefusal`, `src/git-service/commit.ts`) still runs before the commit.
- Probe: a message whose last trailer is the same sign-off gets no second copy (count 1).
- Verification signal: `git log -1 --format=%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00) <new-oid>`. Probe: the trailer part is the value bytes and one LF. Arbareto splits at NUL, removes the final LF, and compares each value with `%cn <%ce>` of the same commit, byte for byte (FR-006). The compare uses the committer that Git wrote, not the configured one, because Git can strip edge bytes or take the environment. git-log(1) "PRETTY FORMATS" documents `%(trailers)` with `key=`, `valueonly`, and `separator=`.

## R3 Author override

- git-commit(1) `--author`: "Specify an explicit author using the standard `A U Thor <author@example.com>` format. Otherwise `<author>` is assumed to be a pattern and is used to search for an existing commit by that author."
- Probe: `--author=Me` matched an existing author and committed silently with that identity, exit 0. `--author=Nobody` gave exit 128. So a value without `>` can never reach Git (FR-009).
- Git `ident.c` `crud()` removes bytes from the edges of a name and an email. Probe (each byte at both edges of the name and the email): space, tab, `,`, `:`, `;`, `"`, `\`, and `'` were removed. `.`, `-`, `_`, `(`, `)`, `!`, `?`, `*`, `@`, `#`, `~`, `[`, and `]` were kept. `<` and `>` are refused by the grammar below. T010 adds the other control bytes below 0x20. Arbareto refuses a name or an email that starts or ends with a crud byte (FR-008). This makes Git store exactly the typed bytes.
- Probe: `Ada <>` committed with an empty email. Arbareto refuses an empty email as its own product rule (Clarifications).
- Grammar that Arbareto parses: `name SP "<" email ">"`, with no `<`, `>`, LF, CR, or NUL in the name or the email. This is the form that `split_ident_line` reads back, so the round trip is exact.
- Verification signal: `git log -1 --format=%an%x00%ae <new-oid>`, byte compare (FR-010). `%an` and `%ae` ignore the mailmap; `%aN` and `%aE` are not used.

## R4 Skip commit hooks (rejected)

- git-commit(1) (Git for Windows 2.56.0 HTML) `-n`, `--no-verify`: "Bypass the pre-commit and commit-msg hooks." Probe: a failing pre-commit hook and the commit-msg hook did not run; `prepare-commit-msg` and `post-commit` ran.
- Constitution 4.1.0 principle I: "Operations MUST NOT bypass Git hooks." So the option is rejected, with no amendment (scope correction 2026-12-10). No code path passes `--no-verify` or `-n`. Task T013 adds a contract test that fails when any commit argument array holds either flag.

## R5 Earlier messages

- Identity: the author email of R11. A missing email gives `noIdentity` with the key to set. No `git var` runs for the picker, because Git reports a missing identity only as message text.
- Unborn branch: the workspace head state `unborn` from the status read. The picker runs no log then.
- Read: `git --no-lazy-fetch log --no-show-signature --no-color --encoding=UTF-8 -z --max-count=500 --format=%H%x00%ae%x00%B HEAD --`.
  - `--no-show-signature` stops `log.showSignature` from starting a signing program. `--no-lazy-fetch` stops a partial-clone download (001 rule).
  - Probe: each commit gives exactly three NUL-terminated fields: the object ID, the raw author email, and the raw message. Any other field count refuses the whole read with `MALFORMED_GIT_OUTPUT`.
  - `--encoding=UTF-8` asks Git to convert each message. A message that still fails strict UTF-8 decoding or exceeds 64 KiB (`COMMIT_MESSAGE_BYTES`) is counted and left out (FR-021).
- Probe: for a commit object whose message holds NUL (`ab`, NUL, `cd`), `%B` printed only `ab`, and the record still had exactly three fields. So the field count cannot detect a NUL. Git's log output is the authority for the picker: the picker shows the text that Git prints. Contract gap: `git log` has no machine-readable mark for a cut message. The full message stays readable through 002 History.
- Selection: keep a record when its email bytes equal the identity email bytes. Keep the first record of each exact message text. Stop at 30 texts.
- Output bound: 4 MiB of standard output. At the bound, Arbareto keeps only complete records (three NULs each) and marks the list partial. This is an exact count, not an estimate.
- No reflog: reflog subjects such as `commit (amend):` are message texts, not a contract (project rule "No heuristics"). Feature 021 owns the reflog.
- Trust: the read runs no repository program, so it uses the 001 `reads` gate, as `readCommitChanges` does (`src/git-service/commit-changes.ts`).

## R6 Commit template value

- `git --no-lazy-fetch config get --show-scope --show-origin --type=path -z commit.template`. Git 2.46 added `config get`; the code base already uses `config list` (`configListArgs`, `src/git-service/commands.ts`).
- Probe: the output is `scope NUL origin NUL value NUL`, for example `local`, `file:.git/config`, `sub/rel.txt`. Any other form refuses with `MALFORMED_GIT_OUTPUT`.
- git-config(1) lists "The section or key is invalid (ret=1)" among its exit codes. Probe: an unset key gives exit 1 with no output. Arbareto maps exit 1 to "no template". Every other nonzero exit is a read failure with its code.
- `--type=path` expands a leading `~` (probe: `~/t.txt` gave the home folder path). It leaves a relative path relative (probe: `sub/rel.txt` from a subfolder).
- Base of a relative path: `git commit` runs with `RUN_SETUP`, so its working folder is the top of the worktree. Probe: an editor commit from a subfolder found `sub/rel.txt` and aborted only because the text was unchanged. Arbareto joins a relative value to the worktree root (FR-023).
- Scopes `local` and `worktree` are repository-controlled. The 001 trust fingerprint covers only program keys (`valueShown`, `src/git-service/trust.ts`), so trust does not cover `commit.template`. A repository-scoped template therefore loads only on the explicit Start from template action, after the note shows its path and scope (FR-028). `global`, `system`, and `command` are the user's own, so they load automatically.
- Amended 2026-12-24 (security review): a relative value of these scopes does not load automatically. The repository can ship the file as a link to a private file. The read then put the private text into an empty message box.
- The rule is the absolute-path rule of the Git that printed the value. `isFixedPathname` (`src/git-service/sync-parsers.ts`) takes a raw configuration value, so it does not fit the printed value. Probe 2026-12-24, Git 2.55.0 in `Ubuntu-26.04`: `:(optional):(optional)~/x` printed `:(optional)~/x`, a relative path. `isFixedPathname` accepts that text. `~/x` and `%(prefix)/x` printed absolute paths.

## R7 Commit template file read

- Windows: the 005 bounded read (`readBounded`, `src/git-service/read-steps.ts`, and the no-follow file fact as `src/git-service/ignore.ts` uses them, contract Δ6). The file fact must say "regular file". The size must be at most 64 KiB before and after the read.
- WSL: the `wslFiles` mode `template` in the distro (amended 2026-12-24, contract Δ6). The same type and size rules apply.
- Typed reasons: `TEMPLATE_MISSING` (OS "not found"), `TEMPLATE_NOT_FILE` (file type other than regular), `TEMPLATE_TOO_LARGE`, `TEMPLATE_NOT_TEXT` (strict UTF-8 decode failure or NUL), `TEMPLATE_READ_FAILED` (every other OS error, with its error number).
- Line ends: the text goes into a textarea, which keeps LF. CRLF becomes LF, as for typed text. The unchanged-template check (FR-027) compares the editor text with the text after that same conversion.

## R8 Unchanged template and cleanup

- Probe: `git commit --file=-` with the unchanged template text committed it, exit 0, and kept the `# comment line`. Git's own abort "you did not edit the message" (exit 1) happens only in the editor flow (`builtin/commit.c` `template_untouched`). So FR-027 is Arbareto's own guard. It mirrors Git's editor rule with an exact text compare.
- git-commit(1) `--cleanup`: the default is `strip` when the message is edited and `whitespace` otherwise. `commit.cleanup` changes the default. With `--file=-`, the 001 commit keeps `whitespace` or the configured mode. This feature changes neither (FR-029). Contract gap: Git has no machine-readable "this text is still the template" signal for `--file`; Arbareto compares texts itself and states that the compare is exact.

## R9 Commit and push with amend

- The amend review already gives `rewritesUpstream` from `git merge-base --is-ancestor HEAD <upstream>`: exit 0 is `true`, exit 1 is `false`, every other exit is `unknown` (004 FR-100). FR-031 refuses Commit and push for `true` and `unknown`. No new Git call.

## R10 Persisted sign-off

- The renderer preference storage (`PreferenceStorage`, `src/frontend/state/preferences.ts`, key `arbareto.preferences.v1`) holds only window-wide values today. The 003 per-repository PuTTY key setting lives in the shell (`src-tauri/src/putty.rs`, `SyncPathTarget` with `worktreeKey`).
- Decision: a second renderer key `arbareto.signoff.v1` holds the list of `worktreeKey` values (`Fingerprint`, `src/contracts/operations.ts`) with sign-off on. The renderer holds no other stable identity, and the 003 PuTTY key setting uses the same key. So the choice is per worktree. The list holds at most 1,000 entries; the oldest entry goes first. An entry that fails the fingerprint schema is dropped at read. No shell change. No Git configuration changes.

## R11 Configured identity

- Contract rule (orchestrator, 2026-12-10): Git's identity refusal ("Author identity unknown", "empty ident name") is message text only. git-var(1) documents no exit status for a missing identity. So the new reads take the identity from configuration and refuse with a typed reason that names the key.
- Read: the existing `git config list --show-scope --show-origin -z` (`configListArgs`, `src/git-service/commands.ts`) with the 004 parse. The last value of a key wins, as for `git config get`.
- Order, from git-config(1) `author.name`, `author.email`, `committer.name`, `committer.email`, `user.name`, `user.email`: the author name is `author.name`, else `user.name`; the author email is `author.email`, else `user.email`. The committer uses `committer.*`, else `user.*`.
- Git also reads `GIT_AUTHOR_*`, `GIT_COMMITTER_*`, and `EMAIL` from the environment, and can build an email from the host name when `user.useConfigOnly` is false. Task T010 records which of these variables the 001 environment policy passes to Git. If one passes, the design reads it too, in Git's order. If the configuration has no email, Arbareto refuses with `IDENTITY_MISSING` even when Git could build one from the host name. This is stricter than Git and never a guess.
- The commit itself keeps the 001 `git var` check and Git's own identity rules. FR-006 and FR-010 verify the result.

## R12 Fixup and squash commits

- git-commit(1) `--fixup=[(amend|reword):]<commit>`: plain `--fixup=<commit>` creates a commit whose subject is "fixup! " and the subject of `<commit>`, for `git rebase --autosquash`. `--squash=<commit>`: the subject is "squash! " and the subject of `<commit>`, and "can be used with additional commit message options (`-m`/`-c`/`-C`/`-F`)".
- Probe: `--fixup` with `--file=-` exits 128 ("options '-F' and '--fixup' cannot be used together"). So a fixup takes no message input. Probe: `git commit --quiet --no-edit --fixup=<oid> --signoff --author=...` exits 0, with `GIT_EDITOR=false`, so no editor runs. The message is "fixup! <subject>", a blank line, and the sign-off.
- Probe: `git commit --quiet --squash=<oid> --file=-` with empty input exits 0 with the message "squash! <subject>". With input "extra", the message is "squash! <subject>", a blank line, "extra", and the trailers.
- Probe: an unknown object ID exits 128. The review checks the target first, so this path is a failed commit with its tail.
- Target check: `git merge-base --is-ancestor <oid> HEAD`. git-merge-base(1): "exit with status 0 if true, or with status 1 if not. Errors are signaled by a non-zero status that is not 1." Probe: 0 for an ancestor, 128 for a blob ID. The History menu runs it for the selected row; the review runs it again (FR-016).
- Autosquash already ships: 004 FR-025 and `src/frontend/integrate/IntegratePanel.tsx` (`autosquash` option). This feature adds no rebase code.

## Open probes (task T010)

- Every probe above on the selected Git for Windows and on Git 2.55 in `Ubuntu-26.04`.
- `config get -z` with `--show-scope --show-origin` for a value from an `include.path` file: the origin names the included file. Arbareto shows the origin as text only.
- `%(trailers)` with a sign-off in a message whose last paragraph is not a trailer block: Git starts a new trailer block. FR-006 only checks presence.

## T010 observations (native part)

Git for Windows 2.56.0.windows.2 (`C:\Program Files\Git\cmd\git.exe`, built from cc4dbf752a05efdc0e04e71fd3e8110d11bdd35c), 2026-12-10, disposable repositories in local scratch with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. The WSL part is task T011.

- OBSERVATION T010: R11 environment policy. Every policy of `src/contracts/git-environment.json` passes `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_AUTHOR_DATE`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`, `GIT_COMMITTER_DATE`, and `EMAIL` unchanged. The shell test `configuration_and_identity_variables_reach_every_child_unchanged` (`src-tauri/src/git_env.rs`) asserts it. A WSL Git gets none of them, because the shell sends an empty `WSLENV`.
- OBSERVATION T010: R11 order (`git var GIT_AUTHOR_IDENT`). A set `GIT_AUTHOR_NAME` or `GIT_AUTHOR_EMAIL` wins over `author.*`. An empty `author.name` or `author.email` falls back to `user.*`. An empty `user.email` gives an empty email, exit 0. An empty `GIT_AUTHOR_NAME` exits 128. `EMAIL` applies only without `user.email`. Without `user.email` and with an empty `EMAIL`, `user.useConfigOnly=true` exits 128.
- OBSERVATION T010 fix round, 2026-12-11: without `user.email`, `user.useConfigOnly=true` refuses even with `EMAIL` set. A present `author.email` or `committer.email`, also an empty one, gives the other role an empty email, and `EMAIL` is not read. Only then does a nonempty `EMAIL` apply. This equals `ident.c` `ident_default_email` and the `IDENT_MAIL_GIVEN` check. The service reads `user.useConfigOnly` with the Git boolean rules, and a value that is no boolean refuses.
- OBSERVATION T010 fix round: `git commit` rewrites message bytes that are no UTF-8 as UTF-8 when the commit encoding is UTF-8 (`commit.c` `verify_utf8`; `0xFF` became `C3 BF`). A test fixture for a message that is no UTF-8 therefore writes the commit object directly.
- Decision from these facts: `readCommitIdentity` reads the environment variables of the service environment for a Windows repository, in Git's order, and none for a WSL repository. Default, awaiting the user. User decision 2026-12-11 (late batch): approved as stated (spec.md FR-036). An empty name gives `missing`, and an empty email is used, as in Git. A key without `=` or value bytes that are no valid UTF-8 give `missing`. `keys` names the variable or key that blocks Git. Arbareto never builds an identity from the system.
- OBSERVATION T010: R3 crud. Each byte 0x01 to 0x20 (LF and CR excluded) at both edges of the name and the email was removed. 0x7F was kept. This equals `ident.c` `crud()`: `c <= 32`, and `,` `:` `;` `<` `>` `"` `\` `'`.
- OBSERVATION T010: R3. `--author=Ada` matched an existing author, exit 0. `--author=Nobody` exited 128. `--author=Ada <>` committed an empty email, exit 0.
- OBSERVATION T010: R2 and D4. `log -1 --no-show-signature --format=%an%x00%ae%x00%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00)` prints the four fields with NUL, then the trailer values joined by NUL, then one LF. Without a trailer, the LF follows the fourth NUL. Two trailers gave `A <a@x>`, NUL, `U <u@x>`.
- OBSERVATION T010: R5. `log -z --format=%H%x00%ae%x00%B` ends each commit with NUL, so each commit gives exactly three NUL-terminated fields. For a message with NUL (`ab`, NUL, `cd`), `%B` printed `ab`.
- OBSERVATION T010: R6. `config get --show-scope --show-origin --type=path -z commit.template` exited 1 with no output for an unset key. A local value gave `local`, `file:.git/config`, `sub/rel.txt`. A value from an `include.path` file gave scope `local` and the origin `file:` with the absolute path of the included file. `~/t.txt` expanded to the home folder.
- OBSERVATION T010: R8. `commit --file=t.txt` with the unchanged template text exited 0 and kept the `# c` line.
- OBSERVATION T010: R12. `--fixup` with `-F -` exited 128. `--no-edit --fixup=<oid> --signoff --author=…` exited 0 with `GIT_EDITOR=false`; the message was `fixup! <subject>`, a blank line, and the sign-off. `--squash=<oid> --file=-` with empty input exited 0 with `squash! <subject>`. An unknown object ID exited 128. `merge-base --is-ancestor` gave 0 for an ancestor and 128 for a blob ID.
- OBSERVATION T010: R4. A commit with `--no-verify` exited 0; no product argument array holds it (T013).
- 2026-12-25, T011: the probes ran on Git 2.55.0 in `Ubuntu-26.04` (`commit-options-facts.test.ts`). They cover R2, R3, R5, R6, R8, R11, and R12. Every observation equals the expected value.
- 2026-12-25, T010 and T011, the probes of R2, R6, and R12 that had no observation, on Git 2.56.0.windows.2 and Git 2.55.0 (`Ubuntu-26.04`). Both versions give equal results.
  - OBSERVATION R2: `--signoff` on a message whose last trailer is the same sign-off exits 0 and keeps one copy.
  - OBSERVATION R2 (open probe 3): when the last paragraph is no trailer block, `--signoff` adds a new block at the end, also when an earlier paragraph holds the same sign-off. `%(trailers)` prints only the new one.
  - OBSERVATION R6: with `commit.template` = `tpl/rel.txt`, an editor commit from a subfolder loads the file at the top of the worktree. The unchanged text gives exit 1, and HEAD stays. A missing template gives exit 128.
  - OBSERVATION R12: `--squash=<oid> --file=- --signoff --author=…` with input `extra` gives `squash! <subject>`, a blank line, `extra`, a blank line, and the sign-off.

### Contract gaps found during implementation

- R7 on WSL: the shell serves `fileFacts` only below the registered roots, and a template path can lie anywhere in the distro. `readCommitTemplate` returns `unset` and `repositoryScoped` for a WSL repository, and refuses a load with `WORKBENCH_UNAVAILABLE`. T039 needs a distro read route for one file with its bytes.
  - Closed 2026-12-24: the `wslFiles` mode `template` reads the file in the distro (contract Δ6). The shell only compares the path of the request, so the service cannot read another file.
  - The mode has its own Perl text. The `wslFiles` text with `perlHead` holds 29,379 of the 32,767 command-line units. More text there would leave less room for the three root paths of each mode.
  - Probe 2026-12-24, Git 2.55.0 in `Ubuntu-26.04` and Git for Windows 2.56.0: `:(optional)t.txt` gives exit 1 without output when the file is absent, and `t.txt` when it exists. The result is the same with and without `--show-scope --show-origin`. So an absent optional template is `unset` on both platforms.
  - A template below `/mnt` can be read. It is one bounded read of a file that Git itself opens.
- R7 on Windows: a template outside the registered roots has no no-follow shell fact either. The service opens the file once and takes the type and size from that handle (`fstat`), as Git follows a link too. A `\\.\` device path, or a `\\?\` path other than `\\?\<drive>:\` and `\\?\UNC\`, refuses with `TEMPLATE_NOT_FILE` before any open. Microsoft Learn "File path formats on Windows systems": those two `\\?\` forms name ordinary files.
- Δ5 and Δ6 name `UNKNOWN_FORM`. No such code exists in `src/contracts/errors.ts`, so the reads use the existing `MALFORMED_GIT_OUTPUT`.
- Δ5: a blank own message (only space, tab, CR, or LF) fails `CommitMessage`, so the picker leaves it out without a count. FR-021 counts only large and non-UTF-8 messages.

## Post-release records (2026-12-20)

- 2026-12-20, SC-002 and SC-008 not verified in 0.1.8: User Stories 1, 2, 3, 5, and 6 shipped in 0.1.8 (merge b422a725), but `tests/windows/commit-options-perf.test.ts` and `tests/wsl/commit-options-wsl.test.ts` do not exist. B1 to B3 were never measured, and the T011 WSL probes did not run. No waiver exists for 020; the 0.1.8 release record lists perf waivers only for 001, 008, 010, and 012 to 015. T011, T039, and T041 have Target 0.1.9 (user decision 2026-12-20). Update 2026-12-24: both files exist. The WSL file is green (T039), and the perf file has no run against an app (T041).
- 2026-12-20, `readFixupTarget` in 0.1.8: commit 5bcc7ef1 registered `readFixupTarget` in the shell and the bridge, and 0.1.8 ships it with no renderer caller. The tasks.md header had moved it to 0.1.9; the correction note records this.
- 2026-12-20, post-release review (orchestrator default 2026-12-20). Report in local scratch review-0118/016-019-020.md.
  - Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 020 files (merge b422a725; ccce6030, 5bcc7ef1, 44dd4b97). Static review, no runs.
  - Verdict: ship. Counts for 020: must-fix 0, should-fix 0, nit 1 (N1, T046), suspicions 2. The template device-name suspicion is T047. The `identityRefusal` suspicion (`src/git-service/commit.ts:197-198` checks `git var GIT_AUTHOR_IDENT` also when Set author is on) is by design: spec.md line 206 keeps the 001 `git var` check by decision. It gets no task.
  - Verify-fixed, early review 2026-12-10 (020): should-fix 1 (`commitIdentArgs` without `--encoding=UTF-8`) fixed; should-fix 2 (missing identity names the wrong key) fixed; should-fix 3 (contract text) fixed in part: (a), (b), (c), and (e) fixed, (d) not checked; nit 4 (`--is-ancestor` exit 1 only) kept as decided; nit 5 (`binding.push` unused) fixed; nit 6 (`\\?\` long path refused) fixed; nit 7 (empty `user.email`) now follows Git; nit 8 (`IDENTITY_MISSING` unused) not fixed (T046); nit 9 (surrogate split) fixed.
  - Not read: `commit-review.ts` and `reconcile.ts` beyond the `optionCheck` call, `CommitTray.tsx` after line 560, `contracts/operations.md` beyond the cited grep lines, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. 020 had no review task; T045 is added and stays open (Target: 0.1.9).
- 2026-12-20, follow-up review (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-A.md.
  - Scope: the whole `CommitTray.tsx` diff, the `commit-review.ts` and `reconcile.ts` diffs, and `optionCheck`. Static review, no runs.
  - Verdict: fix M1 first in 0.1.9 (already shipped). Counts for 020: must-fix 1 (M1, T036), should-fix 2 (S2, T048; S3, T049), nit 1 (N1, T050), suspicions 0.
  - M1: Commit and push never sends `push: true`, so the FR-031 refusal never runs. This is the open T036 gap, not a regression. plan.md Constitution Check I now says "Not verified (v0.1.8)".
  - Checked with no defect: the fixup check uses the `--is-ancestor` exit status. `optionCheck` runs only with sign-off or author, and a failed read gives unknown. The `STARTED_STATES` comment names a contract gap and a recorded choice.
  - Still not read: `contracts/operations.md`, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. T045 stays open (Target: 0.1.9).
- 2026-12-25, formal review of the 020 code on 9019e8c3 (T045), the test bodies and the T010 records included. Verdict: pass, nothing blocks the release.
  - Fixed in ea32a0f6: an untouched template could be committed after a restart. A template could replace a stored draft. The template note showed during Amend.
  - Fixed in c4db4593: the Replace question and the Earlier messages list stayed open after a worktree switch.
- 2026-12-26, T038, the parallel Git group on 2f5b5842: 241 files, 4,388 pass, 0 fail, 8 skip. The same group gave the same counts on 9f2c8ee7.
- 2026-12-26, T038, contracts on 2f5b5842: 11,569 pass, 1 fail. The fail was the check of the exported schema files. c8536d95 exports them again. That check has no new run yet.
- 2026-12-26, T041, quiet PC, app copy `ca00c2d8…` of 0795ae82. B1 is met: p95 202.8 ms against 300 ms. B3 is met: p95 37.8 ms against 100 ms. B2 is missed: p95 421.5 ms against 150 ms, median 319.1 ms. No run on a later copy exists.
