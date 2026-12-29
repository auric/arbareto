# Research: Interactive Rebase

**Feature**: `specs/023-interactive-rebase` | **Date**: 2026-12-10 | **Plan**: [plan.md](plan.md)

## R0 Sources and fact marks

- Git source and documentation at tag `v2.56.0` (`git ls-remote` of github.com/git/git, 2026-12-10). Files: `sequencer.c`, `sequencer.h`, `rebase-interactive.c`, `builtin/rebase.c`, `builtin/commit.c`, `editor.c`, `run-command.c`, `wt-status.c`, `compat/mingw.c`, `contrib/completion/git-prompt.sh`, `Documentation/git-rebase.adoc`, `git-var.adoc`, `git-status.adoc`, `git-merge-base.adoc`, `revisions.adoc`, `config/rebase.adoc`, `config/sequencer.adoc`. A local scratch copy holds them. Line numbers below are for `v2.56.0`.
- Reference host: Git for Windows 2.56.0.windows.2. WSL: `Ubuntu-26.04` with Git 2.55 (the Git floor, `MINIMUM_GIT_VERSION`).
- Marks: **documented** (Git manual page), **stable** (source fact that Git's own `wt-status.c` or the shipped `git-prompt.sh` also reads, so a change breaks Git's own output), **internal** (source fact with no second reader), **probe** (the P-number in R15 must confirm it before code depends on it), **verified (Pn)** (probe Pn confirmed it, R15 "Probe results").
- Specs: 003 plan D7 and research R4, R18; 004 plan D6 and FR-024 to FR-028; 010 FR-010 to FR-015; 012.

## R1 Rebase state facts: what the app reads

Every row is a fact for the merge backend, which `--interactive` always uses. The path of each file comes from `rev-parse --path-format=absolute --git-path <name>`, never from a `.git` directory guess (constitution III).

| Fact | Content | Mark | Writer and readers | Use in 023 |
|---|---|---|---|---|
| `rebase-merge/` exists | directory | stable | `builtin/rebase.c` `init_basic_state` (:271); `wt-status.c` `wt_status_check_rebase` (:1847); `git-prompt.sh` (:511) | 001 marker, state `rebasing` (existing) |
| `rebase-merge/head-name` | `refs/heads/<name>` or `detached HEAD`, then LF | stable | `sequencer.c` `write_basic_state` (:3379); `wt-status.c` (:1870); `git-prompt.sh` (:512) | program check (D6), band text |
| `rebase-merge/onto` | full object ID, LF | stable | `write_basic_state`; `wt-status.c` (:1871) | program check (D6) |
| `rebase-merge/orig-head` | full object ID, LF | stable | `write_basic_state`; `wt-status.c` `split_commit_in_progress` (:1355) | program check (D6) |
| `rebase-merge/interactive` | empty | stable | `init_basic_state`, for every merge-backend rebase (003 R18) | none: it decides nothing |
| `rebase-merge/git-rebase-todo` | remaining todo lines | stable | `sequencer.c` `save_todo` (:3692); `wt-status.c` `show_rebase_information` (:1532) | 003 exec check and digest (existing); the file that the sequence editor gets |
| `rebase-merge/git-rebase-todo.backup` | Git's generated todo, full IDs | internal | `rebase-interactive.c` `edit_todo_list` (:106) writes it before the sequence editor starts | Rebase merges mode only (D6) |
| `rebase-merge/done` | processed lines; the last line is the current command | stable | `save_todo` appends before each command runs (comment at `sequencer.c:93`); `wt-status.c` (:1542) | message mode key (D6), Edit stop (D8) |
| `rebase-merge/msgnum`, `rebase-merge/end` | decimal step and total | stable | `sequencer.c` (:5151, :3063); `git-prompt.sh` (:513-514) | "Step n of m" |
| `rebase-merge/amend` | object ID of HEAD that waits for an amend | stable (`wt-status.c:1354` reads it) | `intend_to_amend` from `error_with_patch` (:3857) | Edit stop (D8) |
| `REBASE_HEAD` | ref to the stopped commit | documented (gitrevisions(7): "the commit at which the operation is currently stopped, either because of conflicts or an `edit` command") | `make_patch` (:3796) via `write_rebase_head` (:1713) | stopped commit in the band; 003 Skip (existing) |
| porcelain v2 `# branch.oid`, `# branch.head` | HEAD ID, `(detached)` during a rebase | documented (git-status(1)) | `git status --porcelain=v2` | HEAD (existing 001 read) |
| porcelain v2 `u` records | unmerged entries | documented | same | Conflict stop (D8) |
| porcelain v2 `1`/`2` records, column Y | unstaged change of a tracked path | documented | same, with `--untracked-files=no --ignore-submodules=all` | Continue pre-check (D9) |
| `rebase-merge/arbareto-plan` | the plan ID, LF | contract (app-defined) | the rebase editor program (D6); Git removes it with the directory (R12) | own-rebase marker (D5) |

Not used, so their format is no dependency: `stopped-sha`, `message`, `message-squash`, `message-fixup`, `current-fixups`, `author-script`, `patch`, `rewritten-list`, `rewritten-pending`, `update-refs`, `dropped`, `squash-onto`, `autostash`, and the option files.

Every file read is bounded (`REBASE_STATE_FILE_BYTES`, plan.md "Budgets"). A missing, oversized, or unparsable file gives no fact. The rule then refuses or omits the text that needs it. It never guesses.

## R2 The editor protocol

- git-var(1) (**documented**): "`GIT_SEQUENCE_EDITOR`: Text editor used to edit the 'todo' file while running `git rebase -i`. Like `GIT_EDITOR`, the value is meant to be interpreted by the shell when it is used. The order of preference is `$GIT_SEQUENCE_EDITOR`, then `sequence.editor` configuration value, and then the value of `git var GIT_EDITOR`." `GIT_EDITOR` comes before `core.editor`, `VISUAL`, and `EDITOR`. So the two environment values replace the user's editors without a configuration change.
- `editor.c` `git_sequence_editor` (:48) and `git_editor` (:27) implement that order. `launch_specified_editor` (:60) starts nothing for the value `:`. Otherwise it appends the real path of the file as the last argument (`strbuf_realpath`), sets `use_shell`, and waits. A non-zero exit gives "there was a problem with the editor" and an error return. **internal**
- `run-command.c` `prepare_shell_cmd` (:288): a value with a shell character runs as `sh -c '<value> "$@"' '<value>' <path>`. **internal**. On Windows, `compat/mingw.c` (:1933) finds `sh` as Git for Windows does for hooks.
- Decision: the program is shell-owned. The Tauri shell writes `editor.sh` from its embedded contract text before each run (plan.md D13). Both values are constant texts of the `rebase` environment policy: `sh "$ARBARETO_REBASE_PLAN/editor.sh" todo` and `sh "$ARBARETO_REBASE_PLAN/editor.sh" message`. Only `ARBARETO_REBASE_PLAN` changes per run, and the shell validates it (plan.md D13). No text from the user, the repository, or the configuration enters the value (spec FR-031).
- Alternatives rejected: the Tauri executable in a helper mode (WSL Git cannot run it without WSL interop and a path translation); the compiled Bun service in a helper mode (Git starts the editor in the repository, and constitution V forbids a service launch there); `GIT_EDITOR=:` for reword (Git then keeps the old message).

## R3 A failed sequence editor changes nothing

- `rebase-interactive.c` `edit_todo_list` (:106) returns -2 when `launch_sequence_editor` fails. **internal**
- `sequencer.c` `complete_action` (:6689): for -2 it runs `apply_autostash` and `sequencer_remove_state` and returns -1. `checkout_onto` runs only after a successful edit. So HEAD, the branch, the index, and the working files stay unchanged, and the `rebase-merge` directory goes. **internal**, **verified (P2)**
- The pre-rebase hook ran before. That is Git's own order for every rebase (`builtin/rebase.c` `cmd_rebase`).
- Decision: the program exits non-zero on every mismatch (D6). The service learns the reason from the program's `result` file and confirms "no change" with fresh reads of HEAD, the branch ref, and the markers.
- Rejected: `rebase.missingCommitsCheck=error`. Its failure returns -4, and `complete_action` then runs `checkout_onto` and leaves a rebase in progress at the base (`complete_action`, -4 branch).

## R4 Todo grammar and Git's own rewrite of the todo

- Commands (`sequencer.c` `todo_command_info`, :1822): `pick` `p`, `revert`, `edit` `e`, `reword` `r`, `fixup` `f`, `squash` `s`, `exec` `x`, `break` `b`, `label` `l`, `reset` `t`, `merge` `m`, `update-ref` `u`, `noop`, `drop` `d`. `fixup` takes `-C` or `-c`. git-rebase(1) documents the same list. **documented**
- `todo_list_parse_insn_buffer` (:2913) ends a line at LF and drops a final CR. A Squash or a Fixup before the first command that is not `noop`, `drop`, or a comment is an error: "cannot 'squash' without a previous commit" (`fixup_okay`, `is_noop` at :1859). That error makes `edit_todo_list` return -4 (R3). So the editor refuses it before Start (spec FR-015). **internal**, **verified (P4)**
- `complete_action` writes the edited todo back with `todo_list_write_to_file(..., flags & ~TODO_LIST_SHORTEN_IDS)` (`todo_list_to_strbuf`, :6442). Each line gets the command name, then ` -C` or ` -c` for a flagged fixup, the full object ID, and the rest of the line. P5 showed that `done` keeps the full command words also with `rebase.abbreviateCommands` true. Git writes one-letter commands only into its generated todo and `git-rebase-todo.backup`. So `done` lines of an app rebase have the form `<command> [-C ]<full ID>`. The program and plan.md D8 also accept the one-letter forms, as Git's parser does. **internal**, **verified (P5)**
- A todo line needs no subject. The app writes `<command> <full ID>` lines without a subject. **verified (P4)**

## R5 The commit list equals Git's walk

- `builtin/rebase.c` `get_revision_ranges` (:244) gives `<base>...<orig-head>`. `sequencer_make_script` (:6287) walks it with `right_only`, `cherry_mark`, `reverse`, `topo_order`, and `max_parents = 1` without `--rebase-merges`. It skips a PATCHSAME commit that is not empty. `keep_empty` is on (`builtin/rebase.c` :143), so a commit that starts empty stays as `pick <id> # <subject> # empty`. **internal**
- The base is an ancestor of HEAD (`merge-base --is-ancestor`, R10). So the left side of `<base>...<orig-head>` is empty, and no commit is PATCHSAME. The commit set is `<base>..HEAD`.
- Without merges in the range, that set is a chain, so its order is unique. The app reads it with `rev-list --reverse --topo-order <base>..<head>` and refuses a range with merges unless Rebase merges is selected (`rev-list --count --min-parents=2 <base>..<head>`).
- The program checks `head-name`, `onto`, and `orig-head` (R1) against the bound values before it writes. Equal values give Git the same walk as the bound list. A concurrent HEAD change after the run's re-check therefore fails the editor (R3) and drops no commit. **verified (P6)** (race seam).
- Rebase merges mode does not rebuild Git's labels. The program keeps Git's own lines from `git-rebase-todo.backup` and changes only the command word of a `pick` line whose full ID has an entry in the plan. The number of changed lines must equal the number of entries, or the program fails (D6). **verified (P7)**

## R6 Autosquash order

- git-rebase(1) `--autosquash` (**documented**): a title that starts with `squash! `, `fixup! `, or `amend! ` names a target "if it matches the title or the hash of that commit", else a commit whose title starts with the rest. The actions become `squash`, `fixup`, or `fixup -C`, right after the target. "Setting configuration variable `rebase.autoSquash` to true enables auto-squashing by default for interactive rebase."
- Exact rule: `sequencer.c` `todo_list_rearrange_squash` (:6825). The port keeps every step:
  - The title is the first paragraph of the message with line breaks joined by one space (`format_subject(&buf, subject, " ")`).
  - Repeated prefixes are skipped (`skip_fixupish` loop, with white space).
  - Match order: an exact earlier title (hash map of the titles of earlier rows that matched no target, first row wins); else, when the rest has no space, the commit that Git resolves for that name (`lookup_commit_reference_by_name`) if it is an earlier row; else the first earlier row whose title starts with the rest. Git records each row after its own match (`sequencer.c` :6937), so a name never matches the row itself or a later row (P8).
  - `fixup!` gives Fixup, `amend!` gives "Fixup, use message", anything else gives Squash.
  - Several fixups of one target keep their order after it (`next` and `tail` arrays).
- Name resolution uses Git: one `cat-file --batch-check -Z` read for all candidate names without a space. Stdin holds `<rest>^{commit}` and NUL per name, so the raw title bytes reach Git without argv. A rest that starts with `:/` goes without the peel suffix: in P8, `rev-parse ':/^A^{commit}'` exits 1, while `rev-parse ':/^A'` and Git's autosquash resolve the name. A `:/` name resolves only to a commit (gitrevisions(7)). git-cat-file(1) "BATCH OUTPUT" defines the records: `<oid> commit <size>`, `<object> missing`, and `<object> ambiguous`. The last two mean "no commit". A probe in local scratch: a title `fixup! @{u}` without an upstream makes `cat-file` exit 128, and Git's own `rebase -i --autosquash` exits 128 with the same `fatal:` line. So a non-zero exit gives `autosquashOrder: null` (data-model §2), and the run still works, because D7 passes `--no-autosquash`.
- Titles are bytes: `strhash` and `starts_with` compare bytes, so the port compares the `%s` bytes (one byte per UTF-16 unit), not decoded text. The oracle holds two cases with invalid UTF-8 titles. `todo_list_rearrange_squash` first converts each message with `repo_logmsg_reencode(..., "UTF-8")`, for each encoding setting (Git 2.56.0 `sequencer.c` :6868-6872). `log --encoding=UTF-8` uses the same function with the same target for `%s` and `%B` (`pretty.c` :1732, `repo_format_commit_message`). So the bytes are equal. When a conversion fails, both keep the raw bytes (`pretty.c` :771-774), and `invalidUtf8` then marks a text that is not UTF-8. Without `--encoding`, Git converts each record to `i18n.logOutputEncoding`, else to `i18n.commitEncoding`, but only when each character exists there. So a title and its `fixup!` could differ. **verified (T066 oracle, 2026-12-26)**
- Oracle: Git's own `git rebase -i --autosquash <base>` with a test sequence editor that copies the todo and exits 1. R3 shows that this exit changes nothing. **verified (P8)**
- The message that an `amend!` row gives follows R7.

## R7 Group messages and message cleanup

- `update_squash_messages` (:2069) and `append_squash_message` (:2011) build the group message. The rule, for the text without comment lines: **internal**, **verified (P11)**
  - Start with the head message (HEAD at the first fold).
  - A Fixup adds nothing. Git adds its message as comment lines only.
  - A Squash adds one blank line and its message.
  - A "Fixup, use message" (`fixup -C`) before the first Squash of the group replaces all text before it (`update_squash_message_for_fixup`, :1953). After a Squash it adds like a Squash ("fixup -C after squash behaves like squash", :2037; `seen_squash`, :1925).
  - An added message that starts with `amend!` loses its subject paragraph. An added message that starts with `squash!` or `fixup!` loses its subject paragraph when the row is a Squash or a Squash came before it (:2023-2026, `commit_subject_length`).
  - The subject paragraph ends at the first line of only space, TAB, CR, or LF (commit.c `commit_subject_length`, pretty.c `is_blank_line` with Git's `isspace`). A probe in local scratch: `amend! A`, a line of two spaces, and `body` give `body` in Git's editor file. **verified (probe)**
- Editor call: at the final fold (`is_final_fixup`, :4697, skips Drop lines), Git opens the editor only when no `message-fixup` file exists, that is, when the group holds a Squash (`do_pick_commit`, :2436-2450). Then `git commit -e` runs with `-F` of the combined file. Without a Squash, Git commits the `message-fixup` text verbatim: the head message, or the last `fixup -C` message with the R7 subject rule. No editor runs.
- `git commit -e` cleans the edited message with the `commit.cleanup` mode, `strip` by default, so comment lines go.
- Reword: `do_pick_commit` amends the picked commit with `run_git_commit(NULL, ..., EDIT_MSG | VERIFY_MSG | AMEND_MSG | ALLOW_EMPTY)` (:2561). That runs `git commit --amend -e` with hooks. The child inherits the environment, so `GIT_EDITOR` reaches it. **internal**, **verified (P5)** Git labels the commit with `i18n.commitEncoding` and does not convert the text of the editor. So a prepared UTF-8 message needs UTF-8 as the setting (T067). **verified (probe, Git 2.56.0)** A Pick stays Git's own step. Git keeps the UTF-8 bytes under the new label when the encoding lacks a character. Without the setting, a Pick that makes a new commit turns invalid bytes into UTF-8 (`commit.c` `ensure_utf8`). **verified (T067)**
- The editor prefill is a start text, not a decision. The app writes the text that the user accepted as the message file. Git's cleanup still runs, as with the user's own editor. The editor states this (plan.md "Texts").
- A group head with Reword inside a group that has a Squash: Git opens the editor twice, first at the reword, then at the group end. The plan holds a message only for the group end. The first call keeps the message, and the group message replaces the result.
- Known limit of T067 (review 2026-12-26, proved with Git alone): `includeIf "onbranch:<name>"` can set `i18n.commitEncoding` to UTF-8 for the branch only. The rebase detaches HEAD, so Git then uses the other value and gives the UTF-8 message a wrong label. The review does not see this case.
- 2026-12-27, Known limit (T067), proved in the packaged app and with Git alone. With another `i18n.commitEncoding`, a reorder gives the new commits that encoding label. No message byte changes, so Git can show a UTF-8 message wrongly. `git rebase -i` gives the same commits.

## R8 Edit stop and Continue

- `pick_one_commit` (:5041): an `edit` line that picks cleanly calls `error_with_patch(..., 0, to_amend=1)`. That writes `stopped-sha`, `REBASE_HEAD`, `patch`, and `amend`, and the command exits 0. So exit 0 does not mean "finished". **internal**, **verified (P9)**
- A reword whose commit fails after a fast-forward also writes `amend` (`pick_one_commit`, "If we are rewording and have either fast-forwarded already"). So `amend` alone is no Edit fact. The last `done` command must also be `edit`.
- `commit_staged_changes` (:5381): Continue first fails on an unstaged change (`has_unstaged_changes(r, 1)`, submodules ignored). With staged changes and HEAD equal to `amend`, it amends HEAD with `-F rebase-merge/message` and the editor. The message program keeps that message, because the last `done` command is `edit`. **internal**, **verified (P9)**
- So at an Edit stop the user stages changes, and Continue amends them. Staging must be allowed there (spec FR-043). Commit and Amend stay unavailable: a new commit at the stop is a split, which is out of scope.

## R9 Stop kinds and contract gaps

The fact table of plan.md D8 decides the kind. Gaps where Git gives the fact only in message text:

- **G1 Reason of a Stopped stop.** Examples: an untracked file in the way, a commit that became empty (`--empty=stop`), a commit hook or signing failure, a failed message editor. Git prints English text and keeps no state file that names the reason. Decision: the typed stop kind `stopped` (data-model §7), the bounded output tail of the app's step as plain text, and the 003 actions. No label comes from the text.
- **G2 Why `git rebase -i` ended before it started.** Examples: the pre-rebase hook refused, the tree became dirty after the review. No state remains. Decision: the program `result` file proves a stale review (`STALE_REVIEW` `range-changed`). Otherwise the typed outcome `not-started` (data-model §8) with the output tail. Fresh reads give the branch tip.
- **G3 Resolved conflict versus other stop.** After Mark resolved, no unmerged entry remains. No state file separates "conflict resolved" from G1. Decision: both show as Stopped with Continue as the main action. The kind label does not claim "resolved".
- **G4 Exit status.** git-rebase(1) documents no exit status for `rebase`, `--continue`, `--skip`, or `--abort` (only "exit code 1" for a failed `--exec` command). An Edit stop exits 0 (R8). Decision: no outcome reads the exit code. Fresh reads decide (as 004 D6 and 003 D7 do).
- **G5 Exec failure.** Out of scope. The app writes no `exec` line. A rebase with `exec` lines keeps the 003 refusal.
- **G6 State file drift.** The stable and internal rows of R1 have no format promise. Tests pin them on Git 2.55 (WSL) and 2.56 (Windows). A content outside the form gives no fact, and the rule refuses (R1).

## R10 Exit codes that decide

- `merge-base --is-ancestor <a> <b>`: exit 0 if ancestor, 1 if not, other values are errors (git-merge-base(1)). **documented**
- `rev-parse --verify --quiet`: exit non-zero without output for an invalid name (git-rev-parse(1)). **documented**
- `show-ref --exists REBASE_HEAD`: exit 2 for a missing ref (git-show-ref(1)). **documented**, used by 003.
- `rebase` and its actions: no documented status (G4).

## R11 The shell that runs the program

- Windows: Git for Windows runs the value with its own `sh` (R2). Hooks use the same `sh`, so the app adds no new requirement. The program uses only POSIX `sh` built-in commands (`read`, `printf`, `case`, `[`, redirections, `set`, `exit`), so it needs no coreutils. **verified (P3)**
- WSL: the distro's Git runs it with `/bin/sh` (dash on Ubuntu). The same text runs there. **verified (P3)**
- Line endings: the plan files use LF. `read -r` with `IFS=` keeps backslashes, leading and trailing white space, and a final CR. The editor refuses a message with a NUL character, because a shell variable cannot hold it (data-model §2). **verified (P3)**
- The plan path reaches the program through the environment, inside double quotes, so a space or a quote in the path needs no escaping. Windows gives the path with forward slashes. **verified (P3)**

## R12 Lifetime of the marker

- `sequencer.c` `sequencer_remove_state` (:430) removes the whole state directory with `remove_dir_recursively` (:454). In `builtin/rebase.c`, `finish_rebase` (:558) does the same at the end and at `--abort` (`ACTION_ABORT`, :1399, calls `finish_rebase`), and `--quit` (`ACTION_QUIT`, :1426) calls `sequencer_remove_state` or `remove_dir_recursively`. **internal**
- So a file that the program puts into `rebase-merge/` exists exactly as long as that rebase. A new rebase gets a new directory without it. Git reads no unknown file there. **verified (P10)**
- Rejected identities: equal `orig-head` and `onto` (a new rebase from the same base looks the same); the directory file ID (inode numbers repeat on ext4).

## R13 Options against configuration

- The argv passes `-c rebase.instructionFormat= -c i18n.logOutputEncoding=UTF-8` (amended 2026-12-25) and the explicit forms: `--no-autosquash` (the app writes the order itself), `--no-update-refs` (Clarification 2), `--rebase-merges` or `--no-rebase-merges` (git-rebase(1): "`--no-rebase-merges` can be used to countermand both the `rebase.rebaseMerges` config option and a previous `--rebase-merges`"), `--no-autostash`, and `--empty=stop` (the documented value that `-i` implies). **documented**
- `rebase.missingCommitsCheck` has no effect, because every row has a line. A repository value of `rebase.instructionFormat` can add an `exec` line that Git runs. So the argv overrides it (spec FR-030, 001 research R16; amended 2026-12-25). `rebase.abbreviateCommands` also changes the command words in `git-rebase-todo.backup` and `done`, so the program and plan.md D8 accept both forms (R4). `core.commentChar` changes only comment lines. `commit.cleanup`, `commit.gpgSign`, and hooks apply as in Git's own rebase.
- The editor reads `rebase.autoSquash` (last value, `config --get --type=bool`) only for its first order (spec FR-018). An invalid value refuses the editor with `invalid-config`, as 004 D6 does for its keys.

## R14 Git Extensions comparison (ideas only)

- Git Extensions starts `git rebase -i` with its own program as the sequence editor and shows Git's todo text in an editor window. The user edits text. Arbareto instead writes a todo that the user built in a structured list, so no free text reaches Git. Git Extensions code, texts, and assets are not used (GPL).

## R15 Probes to run before code (task T002)

Each probe runs in a disposable repository with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`, on Windows 2.56.0.windows.2 and WSL `Ubuntu-26.04` Git 2.55. Each records the Git version and the exact result.

- **P1** `--empty=stop`, `--no-update-refs`, `--no-rebase-merges`, and `--no-autostash` parse on both versions.
- **P2** A sequence editor that exits 3 leaves HEAD, the branch, the index, the working files, and the reflog of the branch unchanged, and removes `rebase-merge`.
- **P3** The program text runs under Git for Windows `sh` and dash. A plan path with a space, a quote, and non-ASCII characters works. A message with CR, backslashes, leading spaces, and no final LF arrives byte-equal before cleanup.
- **P4** Lines without subjects parse. A first Squash after only Drop lines gives -4 (rebase left in progress at the base), so the editor rule is needed.
- **P5** `done` lines have the R4 form. The reword and the group-end editor calls see the last `done` command and ID of R7.
- **P6** A HEAD change between the run's re-check and Git's start (test seam) makes the program fail, and nothing changes.
- **P7** Rebase merges: the backup holds full IDs. Command word changes of a reword and a drop give the same result as Git's own edit of the same lines.
- **P8** Autosquash oracle: the port equals Git's order and actions in at least 12 cases (title, prefix, hash, ref name, `:/` name, repeated `fixup! fixup!`, `amend!`, `squash!`, a missing target, two fixups of one target, a fixup of a fixup, a multi-line title).
- **P9** Edit stop: exit 0, `amend` present, last `done` command `edit`. Continue with a staged change amends and keeps the message. Continue with an unstaged change fails and changes nothing.
- **P10** The marker survives `--continue` and `--skip` and goes with `--abort`, `--quit`, and the end.
- **P11** Group message oracle: for at least 8 groups (Squash only, Fixup then Squash, `fixup -C` before and after a Squash, `amend!`, `squash!`, and `fixup!` messages, a Drop inside the group), the R7 rule equals Git's editor file after `git stripspace --strip-comments`.

### Probe results (T001, T002)

Run 2026-12-10 in local scratch folders. Windows: Git for Windows 2.56.0.windows.2, its `sh` (bash 5.3 in POSIX mode). WSL: `Ubuntu-26.04`, Git 2.55.0, `/bin/sh` is dash. The probe scripts use a POSIX `sh` text and the draft program of D6. Both versions gave the same result for every probe.

- **P1 verified.** The D7 argv with `--no-lazy-fetch` and `--rebase-merges` or `--no-rebase-merges` exits 0 with an unchanged todo. Controls: `--empty=bogus` exits 128, an unknown option exits 129.
- **P2 verified.** A sequence editor that exits 3 makes `rebase` exit 1. HEAD, every ref, the index, the working files, and the branch and HEAD reflogs stay byte-equal. `rebase-merge` is gone. Control: an editor that changes the first `pick` to `drop` and exits 0 changes HEAD.
- **P3 verified.** The program runs under both shells. It also runs when Git starts from Bun with a Windows PATH that holds only `Git\cmd`. A plan path with a space, a single quote, and non-ASCII characters works. A Windows path cannot hold a double quote. A message with CR, backslashes, leading spaces, a tab, and no final LF arrives byte-equal under `commit.cleanup=verbatim`.
- **P4 verified.** Lines without subjects parse. Drop then Squash, and Drop then Fixup, fail with "cannot 'squash' without a previous commit". The rebase stays in progress with HEAD detached at the base, and the branch does not move. A Drop inside a Fixup run gives one commit with all folded changes.
- **P5 verified, R4 refuted in part.** The reword call sees `reword <ID>` as the last `done` line, and the group-end call sees `fixup -C <ID>`. Every `done` line has the form `<command> [-C ]<full ID>`. With `rebase.abbreviateCommands=true`, Git writes one-letter commands only into its generated todo and into `git-rebase-todo.backup`. `done` keeps the full command words, also for a one-letter line that a foreign editor wrote. The program keeps the one-letter forms, because Git's parser accepts them. The Rebase merges mode needs them (`p` in the backup).
- **P6 verified.** A branch move before Git starts gives `result` = `stale`, `rebase` exit 1, and no change. Extra fact: a branch move after Git writes `orig-head` passes the program check. Git then refuses with "Your index contains uncommitted changes" and keeps `rebase-merge` with the marker, HEAD detached at the base, and no `done` line. D8 gives `stopped` (own).
- **P7 verified.** The backup holds full IDs (`pick <ID> # <subject>`, `merge -C <ID> <label>`). The program edit of a Reword and a Drop gives the same commit IDs as Git's own edit of the same lines. A `commands` file without its `pick` line gives `result` = `mismatch`, exit 4, and no change.
- **P8 verified for Git's order, R6 refuted in part.** Git's `--autosquash` todo equals the R6 rules in 19 cases: title, prefix, `:/` name, repeated `fixup! fixup!`, `amend!`, `squash!`, a missing target, two fixups of one target, a multi-line title, an exact title before an earlier prefix match, a prefix that matches a fixup-ish title, `fixup!` without a space, `squash! fixup!`, a self-named title, a hash, a tag name, a fixup of a fixup by hash, and two `:/` names that resolve to the row itself. Finding 1: `rev-parse --verify --quiet ':/^A^{commit}'` exits 1, while `rev-parse --verify --quiet ':/^A'` exits 0 and Git's autosquash resolves the name. Finding 2: a name matches only an earlier row, because Git records each row after its own match (`sequencer.c` :6937). R6 holds the corrected rules.
- **P9 verified.** An Edit stop exits 0. `amend` equals HEAD, the last `done` command is `edit`, and `REBASE_HEAD` is the stopped commit. Continue with an unstaged change exits 1 and changes nothing, also not `done`. Continue with a staged change amends the commit and keeps its message.
- **P10 verified.** The marker survives `--continue` and `--skip`. It goes with `--abort`, `--quit`, and the end. A later foreign rebase has no marker.
- **P11 verified.** The R7 rule equals Git's editor file after `git stripspace --strip-comments` for 11 groups with a Squash: Squash only; Fixup then Squash; `fixup -C` before and after a Squash; `amend!` as `fixup -C` before a Squash; `squash!` and `fixup!` messages as Squash; `fixup!` as `fixup -C` after a Squash; `squash!` as `fixup -C` before a Squash; a Drop inside the group; a Reword head (two editor calls). For 4 groups without a Squash, no editor runs and the commit message equals the R7 text.
- **D8 stop kinds verified.** The D8 table gives the expected kind for 14 stop fixtures on both versions: conflicts at a pick, a reword, a group-end squash, a mid-group squash, and an edit line (`conflict`); an Edit stop (`edit`); an empty commit, a failing `commit-msg` hook at a fast-forward reword (`amend` present, last command `reword`), the same hook at another reword, an untracked file in the way, a resolved conflict, a resolved conflict at an edit line, and a failing message editor (`stopped`). After Continue of a resolved conflict at an edit line, Git does not stop for the edit. Continue after a conflict at a reword delivers the prepared message.
- **Start refusal.** A tracked change makes Git refuse before the sequence editor ("You have unstaged changes"). No `result` exists, so D8 gives `not-started`. The D2 clean read refuses this case at the review.
- **Range read finding (T015).** `log --format=%B` prints a message only up to its first NUL byte, and `%s` does the same. So the `rangeLogArgs` read cannot see a NUL. The range read does not yet set `messageCut` for a NUL (data-model §2). A raw `cat-file` read of each message closes this. Until then, the prefill of such a commit lacks the bytes after the NUL.
- **Fix round probes (review 023).** Git 2.56 on Windows. (1) A `fixup! @{u}` title without an upstream makes `rebase -i --autosquash` and `cat-file --batch-check -Z` exit 128 (R6). (2) A line of only white space ends the `amend!` subject (R7). (3) A Reword message of only comment lines: Git's default `commit.cleanup=strip` empties it, the commit fails, and `rebase` exits 1. `rebase-merge` stays with `amend`, and the last `done` line is the `reword`. So D8 gives `stopped`, kind `stopped`, and no data is lost. The review does not refuse such a message, because the comment character comes from `core.commentChar` and `core.commentString`, and spec edge case "comment character" already states Git's cleanup. Default, awaiting the user.
- **O-1 not run.** `wsl --shutdown` stops a VM that other sessions share, so the probe of 2026-12-10 did not run it. The next line has the result of 2026-12-28.
- **O-1 verified (2026-12-28).** `Ubuntu-26.04`. The probe wrote a plan folder below its own state folder, on the same file system as the default state folder. The user ran `wsl --terminate Ubuntu-26.04` and then `wsl --shutdown`. After each, the plan folder was still there, with the same mode (700), owner, file hash, and file system. The boot ID was the same after the terminate, and new after the shutdown. The script gave PASS twice.
- 2026-12-26, T050 walk-through, 2026-12-25, app copy `ca00c2d8…` of 0795ae82, Windows Sandbox build 26100.10251, Git 2.56.0.windows.2. Tests drove the steps with CDP input: 12 pass, 0 fail.
- 2026-12-26, T050, steps 1 to 6: the menu item opens the editor, and the keys change the list. The rebase gives the expected log and tree in Git. A fixup commit goes to its target with the Autosquash switch, not with `rebase.autoSquash=true`.
- 2026-12-26, T050, step 7: the Edit stop shows the step, and Continue amends the stopped commit. Step 8: the Conflict stop shows the conflict row, and Abort returns `main` to its old commit.
- 2026-12-27, FR-044, Skip, app copy `ab4676cef3d8…` of 1afac335, tests of 09aeeaa3, Windows Sandbox. Skip at a Conflict stop asks with Cancel focused. It leaves the stopped commit out and applies the rest. The packaged file gave 10 pass, 0 fail.
- 2026-12-27, Full verification of source 1afac335. Contracts: 11,576 pass, 45 skip, 0 fail. Parallel Git group: 241 files, 4,398 pass, 8 skip, 0 fail. Serial Git group: 47 files, 876 pass, 22 skip, 0 fail.
- 2026-12-27, WSL on 1afac335, `Ubuntu-26.04`, 0 fail: interactive rebase 18 pass, sync 29 pass, commit options 17 pass.
- 2026-12-27, Other files on app copy `ab4676cef3d8…`, Windows Sandbox, 0 fail. Commit options: 7 pass. Commit menu: 16 pass, 2 skip. App start: 20 pass. Update of 20 submodules: 1 pass. After 1afac335, d6f5d709 changes `ChangesPane.tsx`. This record does not cover that change.

## R16 Gap scan check (Git Extensions parity note of 2026-12-10)

- "Interactive rebase UI (todo editor)": a real gap. 004 FR-025 shows Interactive as unavailable ("Not in this version"). No other spec adds it.
- "Autosquash, non-interactive": a false gap. 004 FR-025 already offers Autosquash in the Rebase panel (plan D6). Dropped.
- "Create fixup!/squash! commit": not in 023. It belongs to feature 020 (commit options).
- "Continue/skip/abort": shipped by 003. 023 extends it only for its own rebases.
- "Rebase onto (`--onto` range)": a real gap outside 023 scope (Scope Boundaries). No in-flight feature names it. Reported to the orchestrator.

## Post-release review (2026-12-20)

- Rule 6 (orchestrator default 2026-12-20): a post-release review reads the v0.1.7..v0.1.8 diff of the feature's files in `src` and `src-tauri`. The review task is ticked only when the reviewers read the whole shipped scope of the feature. Otherwise the task names the unread parts and stays open with Target 0.1.9.
- Scope: the 0.1.8-shipped 023 commits 06f91ca7 (interactive-rebase service, contracts, autosquash, FR-044 Continue pre-check), 73592107 (T028, T059, part of T027), and 7acd9d01 (T057, shell), in `src` and `src-tauri`, in the v0.1.8 state. Static review, no runs. The import-cycle fix 93379ec9 was read by follow-up review C.
- Verdict: fix 1 first. Counts: must-fix 1 (T061), should-fix 1 (T062), nit 2 (T063), suspicions 0. Ordinary staging outside a rebase behaves as in v0.1.7.
- Reachable in 0.1.8: the FR-044 Continue pre-check for every rebase, also pull --rebase and terminal rebases (T061). `editStop` has no own-rebase check, so the D10 service exception is live for an Edit stop of a terminal `rebase -i`; only the renderer blocks staging. The native runner refuses the `rebase` policy, so no shipped path starts `git rebase -i` with a plan. `readRebaseRange` has no UI caller.
- No-heuristics check: the stop kind reads Git internal state files (plan D8, R8, R9), a recorded contract gap. The autosquash port follows `todo_list_rearrange_squash`. No message text is parsed.
- Verify-fixed of the early 2026-12-10 review: follow-up review F gives no result. The early review read the uncommitted tree only: contracts, `rebase-todo.ts`, `rebase-editor.json`, `autosquash.ts`, and `readRebaseRange` (local scratch analyze-0118b/023-interactive-rebase.md, H1).
- Not read: `src/contracts/rebase-editor.json` after line 75, the 06f91ca7 contracts diff as a diff, the generated schemas against `envelope.ts`, and several 06f91ca7 diffs read as +/- lines only (tasks.md T060). T060 stays open, Target 0.1.9.
- Report in local scratch review-0118/followup-F.md.
- 2026-12-25, formal review on 9019e8c3 (T053, T060), the unread parts of T060 included. Verdict: pass, nothing blocks the release.
  - Finding 1: `rev-list A..B` without `--` fails when the repository root has 177 characters or more.
  - Finding 2: plan.md does not hold the text "Resize message pane".
  - Both fixes are merged (0357a6de, merge 59863f0b).
