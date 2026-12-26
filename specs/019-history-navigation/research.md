# Research: History Navigation

**Feature**: `specs/019-history-navigation` | **Date**: 2026-12-10

Each section names the authoritative Git signal of one operation, with the exact flags and the exit codes that the Git documentation defines. Sources: the Git 2.56.0.windows.2 HTML documentation that Git for Windows installs (`git-rev-parse`, `git-rev-list`, `git-commit` "DATE FORMATS"), the Arbareto source at commit c669d6df, and probes on 2026-12-10 in a disposable repository (local scratch) with `GIT_CONFIG_GLOBAL` empty and `GIT_CONFIG_NOSYSTEM=1`. The WSL probes are open (tasks T010, T011).

## R1 Go to commit

- Command: step 1 `--no-lazy-fetch --no-optional-locks rev-parse --verify -q --end-of-options <text>`, step 2 the same with `<oid>^{commit}` on the exact step 1 ID (plan.md D2).
- `gitrevisions(7)`: `:/<text>` names a commit whose message matches the rest of the text. So a `^{commit}` suffix on `:/<text>` becomes part of the pattern. Probe 2026-12-10: one step `:/side subject^{commit}` exits non-zero; the two steps resolve it, peel an annotated tag, and refuse `HEAD:<file>` in step 2.
- `git-rev-parse(1)`: `--verify` requires exactly one parameter that names an object. `^{commit}` peels a tag to its commit and fails for a tree or a blob. `-q`: "Do not output an error message if the first argument is not a valid object name; instead exit with non-zero status silently. SHA-1s for valid object names are printed to stdout on success." `--end-of-options` marks the end of the options, so a text that starts with "-" is a revision.
- Signal: exit 0 plus one line that holds one full object ID of the repository object format. The documentation defines no other exit code. Any non-zero exit gives `REVISION_NOT_RESOLVED`. The application does not tell "unknown", "ambiguous", and "not a commit" apart, because Git gives no documented signal for them.
- Probe 2026-12-10: `nosuch^{commit}` exit 128 without `-q` and exit 1 with `-q`. `-x^{commit}` after `--end-of-options` exit 1, read as a revision. `main~1^{commit}` printed one full ID. The values 1 and 128 are not documented, so no rule uses them.
- Git resolves reflog forms (`HEAD@{1}`, `main@{yesterday}`) and `:/<text>` by its own rules. The approximate date of a reflog form is Git's rule on the user's own text. The application only reports the result.
- The command runs no repository program: `rev-parse` runs no hook and no filter.

## R2 First-parent view

- `git-rev-list(1)` `--first-parent`: "When finding commits to include, follow only the first parent commit upon seeing a merge commit."
- Probe 2026-12-10: `rev-list --parents --date-order --first-parent HEAD` printed the merge with both parents. So `--parents` does not cut the parent list in this mode. The service keeps the full parent list for the details and the merge mark. The layout and the reduced graph use only the first listed parent. Git lists the parents in commit header order, and the first `parent` line is the first parent.
- Topology (`src/git-service/history-topology.ts`): an ID exists for each parent that is not a row yet, and `end()` gives `MALFORMED_GIT_OUTPUT` when a pending parent remains at Git exit 0. In a first-parent walk, a second parent becomes a row only when another start point reaches it through first parents. Else it stays pending. Probe 2026-12-10 (T002): with the starts `main` and `feat`, the merge of `feat` printed its second parent, and that commit came as a later row. So the topology of a first-parent view marks only the first parent as pending and as a graph parent. It keeps the other parents of the row in a side list, as it keeps the stash parents for `rawParents` (015 plan.md D9). The end check then stays exact. A side parent takes no pending mark and no "already a row" check, so it may be a row before, after, or never.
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
- Order: header filters do not change the walk. So header matches keep the full-history order, and the 002 ordered merge applies. A break still makes the view stale (002 contract Δ8). Task T010 checks that the match stream is a subsequence of the full order.
- Order with dates: probe 2026-12-10, Git 2.56.0.windows.2. On the T016 clock skew fixture, `rev-list --date-order --since-as-filter=@1700000300 +0000` printed "d-a" before "ss". The full order prints "ss" before "d-a", because "d-a" follows its older child "d-skew". So `--since-as-filter` removes commits before the date-order sort, and the match stream is not a subsequence of the full order. A search with `since` or `until` uses the 014 unordered merge (014 data-model §2).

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

- No Git command beyond the 002 row text reads (`cat-file --batch-command -Z`, 002 `history.ts`), with `--buffer` and `flush` for a find (contract Δ5). The service reads the subjects of the loaded rows in growing pages (contract Δ5) and compares them. The renderer gets only the found row.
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
- 2026-12-25, T011, Git 2.55.0 (`Ubuntu-26.04`), `history-nav-facts.test.ts` without a UTF-8 locale: 57 observations, 40 match, 17 do not.
  - The go-to, first-parent, mailmap, and date observations all match.
  - The 17 differences are in the groups c, e, f, and i. These groups search for non-ASCII names. Git without a UTF-8 locale does not fold them.
  - One name was checked with both locales: `--author=євген` gives 0 commits by default, and 4 with `LC_ALL=C.UTF-8`. The service runs each WSL search with that locale. The other differences have no such check.
- 2026-12-25, T011, second run, Git 2.55.0 (`Ubuntu-26.04`), with `LC_ALL=C.UTF-8` as the service sets it for each WSL search: all 57 observations match. The 17 differences of the first run come only from the locale. The test now fails on a difference. Without the locale, the same 17 observations differ and the test is red. The observations, where the expected value equals the observed value:
  - (a) `full ID = {"exit":0,"out":"M8","oneLine":true}`; `7-digit short ID = {"exit":0,"out":"M8","oneLine":true}`; `branch = {"exit":0,"out":"s1","oneLine":true}`; `remote-tracking branch = {"exit":0,"out":"c4","oneLine":true}`; `annotated tag = {"exit":0,"out":"c3","oneLine":true}`; `nested tag = {"exit":0,"out":"c3","oneLine":true}`; `tag of a tree = {"exit":"non-zero","out":""}`; `tree ID = {"exit":"non-zero","out":""}`; `HEAD~2 = {"exit":0,"out":"c8","oneLine":true}`; `M8^2 = {"exit":0,"out":"s1","oneLine":true}`; `stash@{0} = {"exit":0,"out":"stash","oneLine":true}`; `HEAD@{1} = {"exit":0,"out":"M8","oneLine":true}`; `HEAD:<file> = {"exit":"non-zero","out":""}`; `:/<subject> = {"exit":0,"out":"s1","oneLine":true}`; `-x = {"exit":"non-zero","out":""}`; `nosuch = {"exit":"non-zero","out":""}`; `non-ASCII branch = {"exit":0,"out":"uk","oneLine":true}`; `one step :/<subject>^{commit} fails = "non-zero"`; `ambiguous short ID = {"exit":"non-zero","out":""}`
  - (b) `first-parent --parents prints both merge parents = ["M B F1","B A","A"]`; `side parent of a merge is a later row of another start = ["F2 F1","M B F1","F1 A","B A","A"]`
  - (c) `author with grep is AND = ["lower"]`; `two author items are OR = ["legacy","lower","side","ss","upper"]`; `author with committer is AND = ["upper"]`; `pattern characters match literally = ["pattern"]`
  - (d) `author timestamp text matches nothing = []`
  - (e) `author upper text folds = ["legacy","lower","side","upper"]`; `author pair є = ["legacy","lower","pairs","side","upper"]`; `committer pair є = ["pairs"]`; `author pair і = ["pairs"]`; `committer pair і = ["pairs"]`; `author pair ї = ["pairs"]`; `committer pair ї = ["pairs"]`; `author pair ґ = ["pairs"]`; `committer pair ґ = ["pairs","upper"]`; `author ẞ matches ß = ["pairs"]`; `author ß does not match SS = ["pairs"]`; `author email text = ["upper"]`; `author name and email span = ["lower","side"]`
  - (f) `legacy author matches its UTF-8 text = ["legacy","lower","side","upper"]`
  - (i) `--author=євген stream is a subsequence of the full order = true`; `--committer=ґанна stream is a subsequence of the full order = true`; `--since-as-filter=@1700000300 +0000 stream is a subsequence of the full order = true`; `--until=@1700000500 +0000 stream is a subsequence of the full order = true`
  - (g) `rev-list --use-mailmap exits non-zero = true`; `rev-list --no-use-mailmap exits non-zero = true`; `mailmap name does not match = []`; `raw name matches = ["old"]`
  - (h) `since-as-filter @T gives T and T+1 = ["t","t+1"]`; `until @T gives T-1, T, and older = ["t","t-1","t5"]`; `both bounds at T give T = ["t"]`; `until @5 parses as seconds = ["t5"]`; `since-as-filter tests the committer date, not the author date = []`; `plain since hides a commit behind the skew = ["c"]`; `since-as-filter shows it = ["a","c"]`; `full date order = ["c","m","skew","a","base"]`; `since-as-filter breaks the full order = ["c","a","m","base"]`
- 2026-12-25, T045: `history-nav-wsl.test.ts` ran alone in `Ubuntu-26.04` with Git 2.55.0: 8 pass, 0 fail.
- 2026-12-25, T039, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251: `history-nav-packaged.test.ts` gave 6 pass, 1 fail. The fail was a test fault of the branch menu step. Its repeat is green (1 pass).
- 2026-12-25, T041, the same app copy, WebView2 159.0.4402.72: `Input.imeSetComposition` in the History list starts no composition. The keys f, i, and x arrive with `isComposing` false.
  - Engine source: 012 research.md R7. Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`.
- 2026-12-25, T040, the same app copy, with CDP input. The five keys and mouse buttons 3 and 4 reach the page. The keys are Alt+Left, Alt+Right, Alt+Up, Alt+Down, and Ctrl+Shift+G. No page navigation starts. CDP input enters after the WebView2 host, so real OS input stays unverified.

- T010 Windows lines (Git 2.56.0.windows.2, win32), copied from the 2026-12-10 run:
  - `OBSERVATION T010: a_full_ID expected={"exit":0,"out":"M8","oneLine":true} observed={"exit":0,"out":"M8","oneLine":true} match=true`
  - `OBSERVATION T010: a_7-digit_short_ID expected={"exit":0,"out":"M8","oneLine":true} observed={"exit":0,"out":"M8","oneLine":true} match=true`
  - `OBSERVATION T010: a_branch expected={"exit":0,"out":"s1","oneLine":true} observed={"exit":0,"out":"s1","oneLine":true} match=true`
  - `OBSERVATION T010: a_remote-tracking_branch expected={"exit":0,"out":"c4","oneLine":true} observed={"exit":0,"out":"c4","oneLine":true} match=true`
  - `OBSERVATION T010: a_annotated_tag expected={"exit":0,"out":"c3","oneLine":true} observed={"exit":0,"out":"c3","oneLine":true} match=true`
  - `OBSERVATION T010: a_nested_tag expected={"exit":0,"out":"c3","oneLine":true} observed={"exit":0,"out":"c3","oneLine":true} match=true`
  - `OBSERVATION T010: a_tag_of_a_tree expected={"exit":"non-zero","out":""} observed={"exit":"non-zero","out":""} match=true`
  - `OBSERVATION T010: a_tree_ID expected={"exit":"non-zero","out":""} observed={"exit":"non-zero","out":""} match=true`
  - `OBSERVATION T010: a_HEAD~2 expected={"exit":0,"out":"c6","oneLine":true} observed={"exit":0,"out":"c7","oneLine":true} match=false`
  - `OBSERVATION T010: a_M8^2 expected={"exit":0,"out":"s1","oneLine":true} observed={"exit":0,"out":"s1","oneLine":true} match=true`
  - `OBSERVATION T010: a_stash@{0} expected={"exit":0,"out":"stash","oneLine":true} observed={"exit":0,"out":"stash","oneLine":true} match=true`
  - `OBSERVATION T010: a_HEAD@{1} expected={"exit":0,"out":"c8","oneLine":true} observed={"exit":0,"out":"M8","oneLine":true} match=false`
  - `OBSERVATION T010: a_:/<subject> expected={"exit":0,"out":"s1","oneLine":true} observed={"exit":"non-zero","out":""} match=false`
  - `OBSERVATION T010: a_-x expected={"exit":"non-zero","out":""} observed={"exit":"non-zero","out":""} match=true`
  - `OBSERVATION T010: a_nosuch expected={"exit":"non-zero","out":""} observed={"exit":"non-zero","out":""} match=true`
  - `OBSERVATION T010: a_non-ASCII_branch expected={"exit":0,"out":"uk","oneLine":true} observed={"exit":0,"out":"uk","oneLine":true} match=true`
  - `OBSERVATION T010: a_ambiguous_short_ID expected={"exit":"non-zero","out":""} observed={"exit":"non-zero","out":""} match=true`
  - `OBSERVATION T010: b_first-parent_--parents_prints_both_merge_parents expected=["M\u0020B\u0020F1","B\u0020A","A"] observed=["M\u0020B\u0020F1","B\u0020A","A"] match=true`
  - `OBSERVATION T010: b_side_parent_of_a_merge_is_a_later_row_of_another_start expected=["F2\u0020F1","M\u0020B\u0020F1","F1\u0020A","B\u0020A","A"] observed=["F2\u0020F1","M\u0020B\u0020F1","F1\u0020A","B\u0020A","A"] match=true`
  - `OBSERVATION T010: c_author_with_grep_is_AND expected=["lower"] observed=["lower"] match=true`
  - `OBSERVATION T010: c_two_author_items_are_OR expected=["legacy","lower","side","ss","upper"] observed=["legacy","lower","side","ss","upper"] match=true`
  - `OBSERVATION T010: c_author_with_committer_is_AND expected=["upper"] observed=["upper"] match=true`
  - `OBSERVATION T010: d_author_timestamp_text_matches_nothing expected=[] observed=[] match=true`
  - `OBSERVATION T010: e_author_upper_text_folds expected=["legacy","lower","side","upper"] observed=["legacy","lower","side","upper"] match=true`
  - `OBSERVATION T010: e_author_pair_є expected=["legacy","lower","pairs","side","upper"] observed=["legacy","lower","pairs","side","upper"] match=true`
  - `OBSERVATION T010: e_committer_pair_є expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_author_pair_і expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_committer_pair_і expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_author_pair_ї expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_committer_pair_ї expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_author_pair_ґ expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_committer_pair_ґ expected=["pairs","upper"] observed=["pairs","upper"] match=true`
  - `OBSERVATION T010: e_author_ẞ_matches_ß expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_author_ß_does_not_match_SS expected=["pairs"] observed=["pairs"] match=true`
  - `OBSERVATION T010: e_author_email_text expected=["upper"] observed=["upper"] match=true`
  - `OBSERVATION T010: e_author_name_and_email_span expected=["lower","side"] observed=["lower","side"] match=true`
  - `OBSERVATION T010: f_legacy_author_matches_its_UTF-8_text expected=["legacy","lower","side","upper"] observed=["legacy","lower","side","upper"] match=true`
  - `OBSERVATION T010: c_pattern_characters_match_literally expected=["pattern"] observed=["pattern"] match=true`
  - `OBSERVATION T010: i_--author=євген_stream_is_a_subsequence_of_the_full_order expected=true observed=true match=true`
  - `OBSERVATION T010: i_--committer=ґанна_stream_is_a_subsequence_of_the_full_order expected=true observed=true match=true`
  - `OBSERVATION T010: i_--since-as-filter=@1700000300_+0000_stream_is_a_subsequence_of_the_full_order expected=true observed=true match=true`
  - `OBSERVATION T010: i_--until=@1700000500_+0000_stream_is_a_subsequence_of_the_full_order expected=true observed=true match=true`
  - `OBSERVATION T010: g_rev-list_--use-mailmap_exits_non-zero expected=true observed=true match=true`
  - `OBSERVATION T010: g_rev-list_--no-use-mailmap_exits_non-zero expected=true observed=true match=true`
  - `OBSERVATION T010: g_mailmap_name_does_not_match expected=[] observed=[] match=true`
  - `OBSERVATION T010: g_raw_name_matches expected=["old"] observed=["old"] match=true`
  - `OBSERVATION T010: h_since-as-filter_@T_gives_T_and_T+1 expected=["t","t+1"] observed=["t","t+1"] match=true`
  - `OBSERVATION T010: h_until_@T_gives_T-1,_T,_and_older expected=["t","t-1","t5"] observed=["t","t-1","t5"] match=true`
  - `OBSERVATION T010: h_both_bounds_at_T_give_T expected=["t"] observed=["t"] match=true`
  - `OBSERVATION T010: h_until_@5_parses_as_seconds expected=["t5"] observed=["t5"] match=true`
  - `OBSERVATION T010: h_since-as-filter_tests_the_committer_date,_not_the_author_date expected=[] observed=[] match=true`
  - `OBSERVATION T010: h_plain_since_hides_a_commit_behind_the_skew expected=["c"] observed=["c"] match=true`
  - `OBSERVATION T010: h_since-as-filter_shows_it expected=["a","c"] observed=["a","c"] match=true`
- Findings from these lines:
  - `a_HEAD~2` and `a_HEAD@{1}`: the fixture expectations were wrong. `HEAD~2` of M8 is c7 along first parents. The stash push wrote a HEAD reflog entry. The fixture now expects c7 and runs the stash push first.
  - `a_:/<subject>`: `rev-parse --verify -q --end-of-options ":/side subject^{commit}"` exits non-zero. Git reads the whole rest of the text after `:/` as the pattern, so the `^{commit}` suffix becomes part of the pattern. The plan.md D2 argv cannot resolve a `:/` text, and spec.md edge case `:/fix` fails. Closed: plan.md D2 now uses two steps.
- 2026-12-20, SC-008, SC-010, and SC-011 not verified in 0.1.8: 019 shipped in 0.1.8 (merge 40b949f8), but no 019 perf file and no 019 WSL file exist. B1 to B5 and the SC-010 targets were never measured, and the T011 WSL fact gate did not run. No waiver exists for 019; the 0.1.8 release record lists perf waivers only for 001, 008, 010, and 012 to 015. T011, T042, T043, T044, and T045 have Target 0.1.9 (user decision 2026-12-20). Update 2026-12-25: the WSL files exist and ran (T011, T044).
- 2026-12-20, post-release review (orchestrator default 2026-12-20). Report in local scratch review-0118/016-019-020.md; the late WSL commits also in local scratch review-0118/026-late.md.
  - Scope: `git diff v0.1.7 v0.1.8 -- src src-tauri`, the 019 files (merge 40b949f8; WSL texts 0834f05e, b63a9ae5, merge 1c128b06). Static review, no runs.
  - Verdict: ship. Counts for 019: must-fix 0, should-fix 1 (S1, T053), nit 1 (N2, T054), suspicions 1 (`^HEAD`, T055). The late commits 0834f05e and b63a9ae5 (`WSL_UNSUPPORTED` for Filter options) have no finding.
  - Verify-fixed, early review 2026-12-10 (019): must-fix 1 (`:/<text>` never resolves) fixed; should-fix 2 (O(refs x items)) fixed; nit 3 (string branch in `open`) fixed; nit 4 (contract drift) is documents only and was not checked; nit 5 (shell allow-list) fixed; nit 6 (WSL refusal) kept as the typed `WSL_UNSUPPORTED`, accepted. The suspicion "every non-zero exit gives REVISION_NOT_RESOLVED" is closed as a decision (spec.md line 214).
  - Not read: `HistoryView.tsx`, the 019 notice and chip UI, the Back and Forward key handlers, `history-topology.ts`, `history-reduced.ts`, `history-search.ts` (first-parent diffs), the 019 contract documents, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. 019 had no review task; T052 is added and stays open (Target: 0.1.9).
- 2026-12-20, follow-up review (orchestrator default 2026-12-20). Report in local scratch review-0118/followup-A.md.
  - Scope: the 019 parts that the first review did not read: the `HistoryView.tsx` diff, the whole `HistoryList.tsx` diff, `navigation.ts`, `nav-texts.ts`, the `history-topology.ts`, `history-reduced.ts`, and `history-search.ts` diffs, and the store `select`, `revealOid`, `goToOid`, `move`, `applyNotice`, and `find`. Static review, no runs.
  - Verdict: ship (already shipped). Counts for 019: must-fix 0, should-fix 0, nit 1 (N2, T056), suspicions 3. T057 holds the two fast Back presses. T058 holds the Back button focus loss.
  - Third suspicion, no task: `src/frontend/views/HistoryView.tsx:52-57` handles mouse back and forward on `mousedown` with `preventDefault`, but Chromium navigates on `mouseup`. It does no harm while the view has no history entries. React portal events from menus also reach this handler. Not checked. The record batch of 2026-12-20 gave it no task. Task T059 (0.1.9, orchestrator default 2026-12-20) now holds it.
  - Checked with no defect: first-parent marks only the first parent pending, and row `parents` keep all parents. The two-pass `union` is correct. `navigation.ts` matches data-model §3. Back and Forward selections add no entry.
  - Still not read: the 019 contract documents, the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. T052 stays open (Target: 0.1.9).
- 2026-12-25, formal review of the 019 code on 9019e8c3 (T052). It read the parts that the two reviews of 2026-12-20 did not. Verdict: pass, nothing blocks the release.
- 2026-12-26, T042, B1 on the old code, quiet PC, app copy `ca00c2d8…` of 0795ae82. The median of 10 warm runs is 11,965 ms against 3,000 ms. B1 is missed. Cancel took at most 7.6 ms.
- 2026-12-26, T042, Find in History after 4ff1b033 (contract Δ5): pages of 1,024 up to 16,384 rows, and `cat-file --buffer`. Service only, 200,000 rows, no match, 5 warm runs. Two old runs gave medians of 13,473 and 13,916 ms. Large pages with `--buffer` gave 3,058 and 2,920 ms. The renderer and IPC time is not in these numbers.
- 2026-12-26, T042, memory of the same service runs: the peak RSS of the service process rose by 111 to 265 MiB. The B5 bound for a find is 16 MiB. After 5 seconds, most of it was free again. The old code already gave 69 to 149 MiB for the process tree in the first three packaged finds.
- 2026-12-26, T042, 200,000 commits, quiet PC, app copy `381ff44a26b4…` of 7f713d73. B1 is met: median 2,962.8 ms against 3,000 ms, cold 2,996 ms. B2 is met: 160.7 ms against 581 ms. B4 has no target: 325.9 ms, and Git alone takes 573.3 ms.
- 2026-12-26, T042, same app copy. B3 is met warm: 1,805.6 ms against 2,632.3 ms. B3 is missed cold: 2,607.8 ms against 2,569.6 ms.
- 2026-12-26, T042, B5, same app copy. A find adds 139.8 to 230.9 MiB against 16 MiB, so B5 is missed. The service process rises from 226.8 MiB to a peak of 356.6 to 465.0 MiB.
- 2026-12-26, T042, B5 on 1,000,000 commits, same app copy. First-parent view, first step: 21.8 MiB against 16 MiB. After End: 221.8 MiB, and at the top 209.8 MiB, against 128 MiB. Selected scope: -8.7, 185.9, and 189.0 MiB. B5 is missed.
- 2026-12-26, T043, SC-010, same app copy. The input p95 is at most 16 ms in a find and 24 ms in an author search. With a slow `rev-parse`, it is at most 72 ms (max 176 ms). Cancel takes at most 7.7 ms in a find and 81 ms in a resolve. No Git process was alive 5 s later.
- 2026-12-26, T042, test fault: the first B4 run did not wait for the focus return of the View menu. 80ac7709 repairs the test, and B4 then gave 1 pass.
- 2026-12-26, WSL run of the four History files on 27cbd5f4 in `Ubuntu-26.04`: 28 pass, 0 fail, 2 skip.
- 2026-12-26, T040 and T059 with OS input, app copy `381ff44a26b4…` of 7f713d73, Windows Sandbox build 26100.10251: 1 pass, 0 fail. The case is in local scratch, not in the repository.
- 2026-12-26, Same case, first run: red after the key and button observations. Test fault: the control click fell on a pixel outside the app window. The case refused to send the input.
