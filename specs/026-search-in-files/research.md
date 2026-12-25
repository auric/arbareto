# Research: Search in Files

**Feature**: `specs/026-search-in-files` | **Date**: 2026-12-10 | **Plan**: [plan.md](plan.md)

## Sources and fact marks

The facts come from these sources:
- runs of Git 2.56.0.windows.2 on disposable repositories in local scratch, 2026-12-10;
- the Git documentation shipped with that Git (`git-grep.adoc`);
- the Git source at tag v2.56.0: `builtin/grep.c` and `grep.c`;
- 002 research R4 and 014 research.

Each fact has one mark, as in 002 research:
- **documented**: the Git documentation states it. Source code with a file and line counts here too, marked "documented (code)".
- **experiment**: a run on Git 2.56.0.windows.2 showed it. Git does not promise it. Tests guard it.
- **unverified**: no test has shown it yet. A task names the check.

The scratch scripts may be gone. Task T010 records the experiment facts again as tests.

## R1 Gap check

- **Decision**: The gap is real. No `git grep` operation and no Ctrl+Shift+F binding exist in `src` on branch `026-search-in-files` (base c669d6df). 013 FR-050 and 014 Scope Boundaries reserve the key and exclude the item. **experiment** (repository search)
- Git Extensions offers "Find in commit files using git-grep" with Ctrl+Shift+F in its file-list menu (013 research row "Find in commit files using git-grep"). The Git Extensions layout is a reference only; no code or text is copied.

## R2 Argument set and output parse

- **Decision**: Commit scope: `git --no-lazy-fetch --no-optional-locks --literal-pathspecs grep --no-color --no-recurse-submodules --no-textconv --full-name -I -n --column -z [-i] (-F | -P) -e <text> <commit-oid> --`. Working tree: the same without `<commit-oid>`, plus `--untracked` when the option is on. Environment `LC_ALL=C.UTF-8`, as 002 R4. The service runs Git at the work-tree root. This exact argv ran on Git 2.56.0.windows.2 for a commit with `-i -F`, for the working tree with `-F`, with `--untracked`, and with `-i -P`. Each run gave the `-z` records and exit 0. **experiment**
- **Rationale**:
  - `-z`: "Use \0 as the delimiter for pathnames in the output, and print them verbatim." (git-grep.adoc `-z`). **documented**
  - With `-z`, each separator after the name, the line number, and the column is NUL (`grep.c:894-905` `output_sep`). A record is `<name> NUL <line> NUL <column> NUL <line bytes> LF`. **documented (code)** and **experiment**
  - The line bytes never hold LF, because Git splits lines at LF. They can hold NUL: a file with NUL after a 9,000-byte prefix gave a record with NUL in the line, and a file with NUL after a 100-byte prefix was skipped as binary. The binary check is `buffer_is_binary` on the start of the buffer (`grep.c:2010-2018`). So the parse reads the name to the first NUL, then two decimal fields, then the line to LF. **documented (code)** and **experiment**
  - For a tree, the name is `<commit-oid>:<path>`. The service strips the exact prefix of the OID that it passed plus `:`. A path can hold `:` or LF, so no split on `:` applies. **experiment**
  - `--column`: "the 1-indexed byte-offset of the first match from the start of the matching line" (git-grep.adoc). Git gives no match length. So the view marks the line, not a span. **documented**
  - Without `-I`, a binary match prints the English line "Binary file <name> matches" (`grep.c:1707`), outside the `-z` record form. `-I` removes it. **documented (code)** and **experiment**
  - On Git 2.56.0.windows.2, `update-index --index-info` drops a name with `:` or LF and still exits 0. `mktree -z` keeps those names, and `git grep <commit>` prints them with exact bytes. Such names reach a Windows user only through commits made elsewhere. **experiment**
  - `color.grep=always` puts escape codes into piped output. `--no-color` removes them. **experiment**
  - `submodule.recurse=true` with `--untracked` makes Git exit 128. `--no-recurse-submodules` removes it. **experiment**
  - `grep.patternType=perl` with `-F` still matches literally: `-F -e 'a.'` found no match. Command-line flags override `grep.patternType`. **experiment**
  - `--no-textconv` is the default (git-grep.adoc). The flag guards against a later default change. **documented**
  - `-e` takes text that starts with `-` (git-grep.adoc `-e`). `-e '-x [a]'` matched the literal line. **documented** and **experiment**
  - A CRLF line keeps its CR in the output, for blobs and for working files. **experiment**
  - Git printed one file's records together, in path order, with `grep.threads=1` and `grep.threads=8` (200 files, same file list as the sorted list). **experiment** Git does not promise the order. The view keeps the order it receives and never sorts or merges records.
  - A tracked file deleted on disk gives no record and no stderr. **experiment** (`grep.c:1946-1957`: `ENOENT` is silent)
  - Global `--literal-pathspecs` changes nothing, because the search passes no pathspec. It stays for the `READ_OPTIONS` pattern of `commands.ts`. **documented**
  - The working-tree search without `--untracked` ran a `core.fsmonitor` canary twice. With `--untracked`, and for a commit, the canary did not run. A `filter.<x>.clean` and a `smudge` canary never ran. So the working-tree search needs the trust approval of the `reads` class (`src/git-service/trust.ts`: `core.fsmonitor` and `filter.<x>.clean` are `reads: true`). **experiment**
  - Whether `--untracked` can run `core.fsmonitor` on another Git build is **unverified**. The trust gate applies to both forms, so the result changes no rule.
- **Alternatives considered**:
  - Parse without `-z`. Paths with special characters are quoted by `core.quotePath`. Rejected.
  - `-o` for match spans. It drops the line text. Rejected; the line mark is enough.
  - `--heading` and `--break`. They add separator lines that need text rules. Rejected.

## R3 Matching rules and the probe

- **Decision**: Fixed mode uses `-F`. Regex mode uses `-P`. A grep probe runs once per Git installation per service session, in an empty bare repository, as the 002 matching probe does (002 contract Δ3). The probe imports one commit with a probe file and runs the FR-007 cases with `-F -i` and one case with `-P -i`.
- **Rationale**:
  - On a PCRE2 build, `-F` text that holds a regex special character wraps in `\Q…\E`, with or without `-i` (`grep.c:510-546` at v2.56.0: `is_fixed` false, then the wrap). A backslash is such a character. A backslash followed by `E` ends the quote. **documented (code)**
  - On Git 2.56.0.windows.2, `-F -e 'a\Eb'` did not match the line `beta a\Eb`, with and without `-i`. `-F -e 'a\E'` matched it as if the text were `a`. So the defect gives false matches as well as missed ones. The 002 FR-028 refusal applies to fixed mode. **experiment**
  - In regex mode, `\E` is Perl syntax that the user writes. `-P -e 'a\x5cEb'` matched the line. No refusal applies. **experiment**
  - `-F -i` folded `єїґі` against "ЄЇҐІ", `виправлення` against "Виправлення", and `STRAẞE` against "straße". `STRASSE` did not match. Same results under `LC_ALL=C` and `LC_ALL=C.UTF-8`. **experiment**
  - T014, 2026-12-24, `Ubuntu-26.04` with Git 2.55.0, `LC_ALL=C.UTF-8` (`tests/wsl/file-search-wsl.test.ts`): the `\E` defect and the three folding results are the same. `STRASSE` did not match. `-P` is available, with and without `-i`. A bad `-P` pattern gave exit 128. The grep probe passed both parts. **experiment**
  - The distro Git without a UTF-8 locale does not fold Cyrillic letters: `rev-list -i --author=євген` gave 0 commits, and 4 with `LC_ALL=C.UTF-8`. So a WSL search needs the wrapper mode `search`. **experiment**
  - Non-ASCII case folding needs a UTF-8 locale (`grep.c:325` `is_utf8_locale`). The search keeps `LC_ALL=C.UTF-8` for Git builds that have locale files, as 002 R4. **documented (code)**
  - `-E` is byte-oriented on this Git: `Випр.вл` and `вИпр.вл` with `-E` did not match "Виправлення", also with `-i`. `-P` and `-P -i` matched both. **experiment**
  - `git version --build-options` does not report PCRE2 (002 R4). No Git signal tells whether `-P` works. A Git without PCRE2 exits 128 with an English message. So the probe result is the only signal. This is a contract gap. **documented** (the gap)
  - An invalid `-P` expression exits 128 with an English message, for example "missing closing parenthesis". The view shows the message as plain text and never classifies it. **experiment**
  - Characters outside the probe cases stay unverified, as 002 FR-023 states. **unverified**
- **Alternatives considered**:
  - `-E`. Byte matching breaks `.` and classes on Cyrillic text. Rejected.
  - `-E` as a fallback when `-P` fails. Two flavors give two meanings for one text. Rejected (FR-008).
  - A text check in the renderer. It cannot reproduce Git's folding. Rejected.

## R4 Exit status and stderr

- **Decision**: Exit 0 with at least one record gives a result. Exit 1 with no record and empty stderr gives "No matches". Every other combination gives `GIT_FAILED`. Non-empty stderr with exit 0 marks the result as possibly incomplete (FR-016). A stopped or canceled search ignores the exit code.
- **Rationale for exit 1 with stderr**: `error()` writes to stderr and does not change `ret = !hit`. So exit 1 with stderr can hide an unread file. No Git signal separates the cases, so the service refuses. **documented (code)**
- **Rationale**:
  - `git-grep.adoc` has no EXIT STATUS section. It defines status only for `-q` ("exit with status 0 when there is a match and with non-zero status when there isn't") and for `--max-count 0`. **documented** (the gap)
  - `builtin/grep.c:1411` at v2.56.0 sets `ret = !hit`. Fatal errors use `die()`, which exits 128. **documented (code)** An unknown option exited 129. **experiment**
  - The project already rests exit codes on Git source where the documentation is silent (001 research, `git var` from `builtin/var.c`). The rule is recorded as a contract gap and a product question. The user approved the rule on 2026-12-11.
  - An unreadable blob gives `error("'%s': unable to read %s")` (`grep.c:1940`) and the search continues. A stat failure other than `ENOENT` gives `error_errno`, and `ENOENT` is silent (`grep.c:1954-1957`). Only stderr text shows these cases. So a non-empty stderr is the only sign, and the view shows it without classification. **documented (code)**
  - The blobless partial clone: a missing blob behaves as an unreadable blob, with `--no-lazy-fetch`. **unverified** (task T011)
  - Closed 2026-12-11 (task T011, queue run r1, Git 2.56.0.windows.2): the commit search over a missing blob exits 128 with 0 records and a non-empty stderr. It is a fatal end, not "stderr and continue". The R4 rule gives `GIT_FAILED`, and "Git output" shows the stderr text. Arbareto downloads nothing. The **unverified** mark above is superseded. **experiment**
- **Alternatives considered**: `-q` first, then a full run. It doubles the work and still has no error signal. Rejected.

## R5 Bounds and Cancel

- **Decision**: The service reads the stdout stream frame by frame, counts records, and ends Git with the process `cancel` at 10,000 records, at 64 MiB of output, or when the encoded result would pass 8 MiB. Kept line bytes are cut at 1,024. `-m` is not used.
- **Rationale**:
  - `--max-count` limits matches per file only (git-grep.adoc). It cannot bound the total. **documented**
  - The 001 process `cancel` closes the Job of the operation (002 R2). **documented**
  - Worst case kept without a result bound: 10,000 × (1,024 + path up to 4,096 + 16) bytes, about 49 MiB before the encoding. So the 8 MiB result bound of 005 (`COMMIT_CHANGES_RESULT_BYTES`) also applies. The result groups paths, so each path crosses once per file. **documented** (arithmetic)

## R6 Opening matches

- **Decision**: Commit matches open through the 014 reveal and content read, the 005 blame source at that commit, and the 005 changed-files list. Working-tree matches open through a new working-file read and the Commit view.
- **Rationale**:
  - A commit match line N is line N of the blob, because `git grep <tree>` reads the raw blob without filters (`--no-textconv`), as 014 FR-026 shows content. **documented** and **experiment** (CRLF kept)
  - A working-tree match line N is line N of the file on disk. Git reads the working file raw. No committed line maps to it when the file has edits or a filter. So Blame is unavailable (FR-023). **documented** (git-grep.adoc: "searching tracked files in the working tree")
  - The stale check compares the kept bytes of the line with the bytes of line N of the current file. This is an exact byte compare, not a guess. **documented** (contract)
  - The read bytes must equal the no-follow file facts in size and, up to 1 MiB, in SHA-256 digest. The later `lstat` and open do not prove "no link" in parent components. A changed parent between the facts and the read fails this compare. **source** (`history-revert.ts` uses the same compare)
- **Alternatives considered**:
  - Blame at HEAD with the working line number. Line numbers differ after an edit. Rejected.
  - A `git blame` of the working file (uncommitted lines as the zero OID). It extends 005 for one target. Left as a product question. The user approved "no working-tree Blame" on 2026-12-11.

## R7 Keys

- Ctrl+Shift+F is free in `src/frontend/keyboard/shortcuts.ts` (only Ctrl+F `focusFilter` and Ctrl+Shift+B use F and B there). **experiment** (repository search)
- WebView2 delivers Ctrl+Shift+F to the page. Task T035 recorded it through CDP on 2026-12-25.
- The key acts only on a non-editable focus. Constitution 4.1.0 VI sets its IME evidence: a CDP record (tasks T035, T037). The text field is editable, so Enter there keeps the full IME rule (task T036).
- 2026-12-25, T035, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251: Ctrl+Shift+F arrives from each D7a scope. B, D, F3, and Shift+F3 arrive in the results list. No composition starts, and `isComposing` and `repeat` are false.
  - Engine source: 012 research.md R7. Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`.
  - OBSERVATION T037: IME record meets VI

## R8 Contract gaps

- No Git signal reports PCRE2 (R3). The probe decides.
- Exit 1 for "no match" is defined in the Git source, not in the documentation (R4).
- Read problems during a search show only as stderr text (R4). The view shows the text and marks the result as possibly incomplete.
- Git does not promise the per-file output order (R2). The view keeps the received order.
- The file facts give no digest above 1 MiB. A working file from 1 MiB to 4 MiB gets the size check only (R6).
- Note (2026-12-20): the 018 command log keeps the search argv in memory, so the line below does not hold for it (R9, tasks.md T047).
- FR-028 check: the shell drains the service stderr and keeps no byte (`src-tauri/src/service.rs`). The service writes no log. Git stderr goes only to the result as `stderrText`, and Git can echo the search text there after a bad `-P` expression. **source**

## Approvals

- 2026-12-11: the user approved budgets B1 to B7 of plan.md "Budgets" as proposed (tasks.md T005).
- 2026-12-11: the user approved the R4 exit-status rule, the R3 regex flavor, and no working-tree Blame (R6) as stated.

## R9 Post-release review 2026-12-20

- Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`. Part 1: the 026 code. Part 2: each late app-code commit of 2026-12-16 to freeze #4 31bb570b (e8188d47, 0a1b9cfa, 0834f05e, b63a9ae5, 165dbe6d, 0b7778dd, e0bb7500). Static review, no runs. Skills: `ponytail-review`, `web-design-guidelines`. Explicit scrutiny of tasks.md T041: argv, parser, outcome table, trust gate, and no message-text decision.
- Not read: the regenerated schemas and the 001 session log path for `stderrText`. So tasks.md T041 stays open.
- Verdict: ship (already shipped). 026 counts: must-fix 0, should-fix 1, nit 0, suspicions 1 (not verified). No heuristic found.
- The should-fix is tasks.md T047: the 018 command log records the search text after `-e`, which breaks FR-028. The suspicion (`FileLines` without a role) is T048.
- Verify-fixed, early review 2026-12-10 (`026.md`): should-fix 1 (`readWorkingFile` compares the facts with the read bytes) is fixed. Nit 2 (`grepProbeArgs` slice) and nit 4 (allowlist and WSL refusal) are fixed. Nit 3 (fixed-mode `\E` with Match case) is resolved as a decision in FR-010. The early suspicion "stderrText in a diagnostic log" was not checked again for the 001 session log.
- Report in local scratch review-0118/026-late.md.

## R10 Follow-up review 2026-12-20

- Scope: one question of the follow-up review: can the search text or a Git error text reach the session log or a file? Static review, no runs.
- Answer: no app path other than the 018 command log (T047). The 001 session log (`src/git-service/log.ts`) accepts only allowlisted fields and writes no file. `stderrText` goes only into the reply to the renderer. The shell drains and drops the service stderr. The service writes no console output and no log file. Renderer storage holds no search text.
- So the R9 gap "the 001 session log path for `stderrText`" is closed. tasks.md T041 stays open for the regenerated schemas.
- Git tracing (user decision 2026-12-20): the `search` environment policy keeps the user's `GIT_TRACE` and trace2 settings. With `GIT_TRACE=<file>` or `trace2.eventTarget` set, Git writes the grep argv with the search text to that file. The user accepts this. Arbareto keeps the user's trace settings (spec.md FR-028 note). No task.
- T047 fix text (user decision 2026-12-20): the command log shows the search text as "(search text)". A search line reads `git grep … -e (search text)` (plan.md D7).
- T023 control runs (2026-12-22, on 43911f83, local scratch controls-results-2.md). Each control is red:
  - No `-I`, no `--no-color`, or no `--no-recurse-submodules`: `grep-args.test.ts`, "each scope and mode gives...".
  - Name split at `:`: `grep-parser.test.ts`, "paths with ':', LF, a leading '-'".
  - No `\E` refusal: `search-view.test.tsx`, "a backslash followed by E in fixed mode".
  - No trust gate: `grep-args.test.ts`, "untrusted core.fsmonitor".
  - No `changed` compare: `working-file.test.ts`, "same, changed, beyond, a shortened line".
- 026 counts: must-fix 0, should-fix 0, nit 0, suspicions 1 (Git tracing, accepted by the user).
- Report in local scratch review-0118/followup-D.md.
- 2026-12-25, formal review of the 026 code on 9019e8c3 (T041), the schemas included. Verdict: pass, nothing blocks the release. ad8b65a8 fixes four faults:
  - One crash of the regex probe claimed that Git cannot search with regular expressions.
  - A match did not show during a comparison.
  - A second click on the same match after D did nothing.
  - D went to the start of the hunk, not to the line.
- 2026-12-25, T043, WSL run on c50c1e81, `Ubuntu-26.04`, Git 2.55.0. `file-search-wsl` (T040) gave 5 pass. `history-wsl` (002) gave 7 pass and 2 skip. `inspection-wsl` (005) gave 47 pass and 1 skip. `history-path-wsl` gave 3 pass and `file-tree-wsl` gave 4 pass (014). The skips and the state of the host are in 016 research.md R7.
