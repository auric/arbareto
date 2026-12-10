# Research: History Navigation

**Feature**: `specs/019-history-navigation` | **Date**: 2026-12-10

Each section names the authoritative Git signal of one operation, with the exact flags and the exit codes that the Git documentation defines. Sources: the Git 2.56.0.windows.2 HTML documentation that Git for Windows installs (`git-rev-parse`, `git-rev-list`, `git-commit` "DATE FORMATS"), the Arbareto source at commit c669d6df, and probes on 2026-12-10 in a disposable repository (local scratch) with `GIT_CONFIG_GLOBAL` empty and `GIT_CONFIG_NOSYSTEM=1`. The WSL probes are open (tasks T010, T011).

## R1 Go to commit

- Command: `--no-lazy-fetch --no-optional-locks rev-parse --verify -q --end-of-options <text>^{commit}`.
- `git-rev-parse(1)`: `--verify` requires exactly one parameter that names an object. `^{commit}` peels a tag to its commit and fails for a tree or a blob. `-q`: "Do not output an error message if the first argument is not a valid object name; instead exit with non-zero status silently. SHA-1s for valid object names are printed to stdout on success." `--end-of-options` marks the end of the options, so a text that starts with "-" is a revision.
- Signal: exit 0 plus one line that holds one full object ID of the repository object format. The documentation defines no other exit code. Any non-zero exit gives `REVISION_NOT_RESOLVED`. The application does not tell "unknown", "ambiguous", and "not a commit" apart, because Git gives no documented signal for them.
- Probe 2026-12-10: `nosuch^{commit}` exit 128 without `-q` and exit 1 with `-q`. `-x^{commit}` after `--end-of-options` exit 1, read as a revision. `main~1^{commit}` printed one full ID. The values 1 and 128 are not documented, so no rule uses them.
- Git resolves reflog forms (`HEAD@{1}`, `main@{yesterday}`) and `:/<text>` by its own rules. The approximate date of a reflog form is Git's rule on the user's own text. The application only reports the result.
- The command runs no repository program: `rev-parse` runs no hook and no filter.

## R2 First-parent view

- `git-rev-list(1)` `--first-parent`: "When finding commits to include, follow only the first parent commit upon seeing a merge commit."
- Probe 2026-12-10: `rev-list --parents --date-order --first-parent HEAD` printed the merge with both parents. So `--parents` does not cut the parent list in this mode. The service keeps the full parent list for the details and the merge mark. The layout and the reduced graph use only the first listed parent. Git lists the parents in commit header order, and the first `parent` line is the first parent.
- Topology (`src/git-service/history-topology.ts`): an ID exists for each parent that is not a row yet, and `end()` gives `MALFORMED_GIT_OUTPUT` when a pending parent remains at Git exit 0. In a first-parent walk, a second parent can never become a row. So the topology of a first-parent view marks only the first parent as pending and as a graph parent. It keeps the other parents of the row in a side list, as it keeps the stash parents for `rawParents` (015 plan.md D9). The end check then stays exact.
- The 002 re-read compare stays exact: each step gives the same full parent list.
- The search command of a first-parent view carries `--first-parent`, so the matches are a subset of the view rows.
- Feature 015 FR-026 hides the index and untracked commits of a stash entry. They are second and third parents of the stash commit, so a first-parent walk does not reach them through the stash ref.

## R3 Author and committer filters

- `git-rev-list(1)`: "`--author=<pattern>`, `--committer=<pattern>`: Limit the commits output to ones with author/committer header lines that match the specified pattern (regular expression). With more than one `--author=<pattern>`, commits whose author matches any of the given patterns are chosen." `--fixed-strings` makes the limiting patterns literal. `--regexp-ignore-case` ignores letter case for the limiting patterns. The 002 search already uses both flags.
- Probes 2026-12-10 on Git 2.56.0.windows.2:
  - `--author=євген --grep=fix` gave the commit that matches both: the header pattern and the message pattern combine with AND.
  - `--author=X --committer=Y` gave only commits that match both.
  - Two `--author` items gave the union, as documented.
  - `--author=1700000500` (the author timestamp) matched nothing: the match covers the name and the email address, not the timestamp.
  - `--author=ЄВГЕН` matched "Євген" with `--fixed-strings --regexp-ignore-case`.
  - `--author="b <B@X"` and `--author="b@x>"` matched: the text covers "Name <email>".
- Contract gaps: the documentation does not state the AND rule between header patterns and `--grep`, the timestamp rule, or the case folding of header lines. The 002 matching probe (002 research.md R4) gets header cases for each of them (plan.md D6). A failed case gives the 002 refusal `SEARCH_UNSUPPORTED`, with no fallback.
- Mailmap: `rev-list --use-mailmap` and `--no-use-mailmap` printed the usage text and failed. `rev-list` ignored a `.mailmap` file in the work tree. The 002 rows read the raw header through `cat-file`. So the filter and the rows use the same raw identity. `git log` applies the mailmap by default, so the application does not use `git log` for this search.
- Encoding: the 002 search sets `i18n.logOutputEncoding=UTF-8`, and Git re-encodes the whole commit buffer before it matches. A probe case with a legacy-encoded author confirms that headers are re-encoded too (task T010).
- Order: header and date filters do not change the walk. So the matches keep the full-history order, and the 002 ordered merge applies. A break still makes the view stale (002 contract Δ8). Task T010 checks that the match stream is a subsequence of the full order.

## R4 Date range

- `git-rev-list(1)`: "`--since-as-filter=<date>`: Show all commits more recent than `<date>`. This visits all commits in the range, rather than stopping at the first commit which is older than `<date>`." "`--until=<date>`, `--before=<date>`: Show commits older than `<date>`." Plain `--since` stops the walk at the first older commit, so clock skew can hide commits. The service never uses plain `--since`.
- `git-commit(1)` "DATE FORMATS" defines "Git internal format: `<unix-timestamp> <time-zone-offset>`" and states "It is safer to prepend the `<unix-timestamp>` with @ (e.g., `@1234567890 +0000`)". The section names the `GIT_AUTHOR_DATE` and `GIT_COMMITTER_DATE` variables only.
- Contract gap: the documentation defines no date format for `--since-as-filter` and `--until`, and no exit code for a bad date. Probe 2026-12-10: `--since-as-filter=garbage` exited 0 with a result. So Git never refuses a date text, and the application must never pass user text.
- Probes 2026-12-10, form `@<seconds> +0000`:
  - A commit with committer time T matched `--since-as-filter=@T +0000` and `--until=@T +0000`: both ends are inclusive to the second.
  - T+1 excluded it from `--since-as-filter`. T-1 excluded it from `--until`.
  - A commit with author time inside the range and committer time outside it did not match: the options test the committer date.
  - `@5 +0000` parsed as a timestamp. Without "@", a value below 100,000,000 is not read as seconds, so the "@" prefix is required.
- Date probe (plan.md D7): before the first date search of a view, the service builds, in its own probe folder, probe commits with committer times T-1, T, and T+1 and author times outside the range. `--since-as-filter=@T +0000` must give exactly T and T+1. `--until=@T +0000` must give exactly T-1 and T. Any other result gives `DATE_FILTER_UNSUPPORTED`.
- Local days: the renderer computes the bounds with the ECMAScript `Date` constructor in local time. ECMA-262 "LocalTime" uses the host time zone, an OS fact. For a local time that a daylight-saving change skips, ECMA-262 defines the result (the time after the gap). The bounds are integers in seconds. Git stores no commit time below 0 (`timestamp_t` is unsigned), so a negative start bound becomes 0 with the same match set.

## R5 Selected branches

- No new Git command. The service runs the 002 `openHistory` capture (`for-each-ref` with the exact 001 format) and keeps the records whose full ref name equals a selected name. The start points are their `commitId` values, on stdin, as 002 contract Δ3 states.
- A selected name without an equal record is missing. Exact string equality decides; no pattern applies.

## R6 Find by typing

- No Git command beyond the 002 row text reads (`cat-file --batch-command -Z`, 002 `history.ts`). The service reads the subjects of the loaded rows in pages and compares them. The renderer gets only the found row.
- The compare uses ECMAScript `String.prototype.toLowerCase` (ECMA-262, Unicode Default Case Conversion) on both texts. Bun and WebView2 implement the same rule. "ẞ" lower-cases to "ß", and "SS" lower-cases to "ss", so "ß" does not match "SS", as in 002 FR-023.
- The subject text is the decoded row text of 002, with the same replacement characters for invalid bytes.
- IME: the History list is not editable. Constitution VI: WebView2 starts no composition on a non-editable focus. Task T041 takes the CDP record.

## R7 Keys and pointer buttons

- Ctrl+Shift+G, Alt+Right, Alt+Up, and Alt+Down have no handler in History (`src/frontend/keyboard/shortcuts.ts`, `HistoryList.tsx`). Alt+Up and Alt+Down act in the `diff` scope only.
- Alt+Left: WebView2 maps it to page back navigation. 005 plan.md D15 prevents that in the Blame list. 019 prevents it in the History regions of FR-023.
- UI Events: `MouseEvent.button` 3 is the back button and 4 is the forward button. WebView2 can navigate on these buttons. Task T040 probes the delivery and the default action in the packaged app.

## R8 Gap check against earlier features

- "All branches or current branch only": shipped, 002 FR-049. Not a 019 gap.
- "Message filter": shipped, 002 FR-019 to FR-042. Not a 019 gap.
- "Go to parent or child commit": shipped as links, 005 commit details. Not a 019 gap. Keys for them stay out of scope.
- "Branch filter (selected branches)": no earlier spec covers it. 019 FR-050 to FR-054.
- 004 has no branch scope rule beyond the 002 menu item.
- 014 adds the path filter. 019 extends its chip row and its search.

## Contract gaps

- G1: no documented exit code distinguishes the `rev-parse --verify -q` failure causes. One refusal covers them.
- G2: no documented date format and no refusal for `--since-as-filter` and `--until`. The date probe closes it for each Git installation.
- G3: no documented AND rule between header patterns and `--grep`, and no documented timestamp exclusion. The matching probe closes it.
- G4: no documented case folding rule for header lines. The matching probe closes it, as 002 does for messages.

## Observations

- 2026-12-10, Git 2.56.0.windows.2, Windows 11 Pro 10.0.26300: the probes of R1 to R4 (local scratch). The WSL observations come from T011.
