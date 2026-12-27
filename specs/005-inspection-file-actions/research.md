# Research: History Inspection and Commit View File Actions

## R1 Sources and fact marks

- Git documentation: git-diff-tree(1), diff-format(5), git-diff(1) `--numstat`, git-ls-files(1) `--directory`, git-ls-tree(1), git-cat-file(1), git-check-ignore(1), gitignore(5), git-blame(1) "THE PORCELAIN FORMAT" and "INCREMENTAL OUTPUT", config/blame.adoc, git-config(1), git-rev-parse(1), git-for-each-ref(1).
- Git source: the Git 2.56 tree at `scratchpad\gitrepo` (commit a018953), read on 2026-10-21. The Git 2.55 sources and docs at `scratchpad\f005-plan\git255`. Line numbers below are Git 2.56 unless marked.
- The ignore preview report of 2026-10-21 (`scratchpad\ignore-preview\report.md`), with its fixture scripts in `scratchpad\ignore-preview\fx\`. It ran on Git 2.56 Windows and Git 2.55 WSL.
- The feature design of 2026-10-21 (`scratchpad\f005\design.md`), with probes on Git 2.56.0.windows.2 fixtures under `scratchpad\f005-plan\fx1`.
- The plan review probe of 2026-10-21 on Git 2.56.0.windows.2: a hand-made repository without commits under `scratchpad\f005-review\fx1`, read with `ls-files` only (R8, F10, F19).
- The fact probes of 2026-10-21 (`scratchpad\f005\facts.md`, scripts and outputs in `scratchpad\f005-facts\`) on Git 2.56.0.windows.2 and WSL Git 2.55.0: F7, F10, F13, F19, and the `.gitignore` name case (R8, R11, R16, R17).
- Microsoft Learn: `IFileOperation`, `IFileOperation::SetOperationFlags`, `IFileOperationProgressSink::PreDeleteItem` and `PostDeleteItem`, `FILE_DISPOSITION_INFO_EX`, `FILE_RENAME_INFO` (`FileRenameInfoEx`), `NtCreateFile`, `SHOpenFolderAndSelectItems`.
- Repository code at main a42f4a4, read through CodeGraph and by line: `src/git-service/{comparison,commands,diff-parser,history-view,history-topology,history-layout,ignore,session,registration,refs-parser,submodule-review}.ts`, `src/contracts/{limits,channel,envelope,ignore-line,submodules}.ts`, `src/frontend/{changes/file-tree.ts,changes/ChangesPane.tsx,changes/PatchView.tsx,refs/ReferencesSidebar.tsx,branches/BranchButton.tsx,history/CommitDetails.tsx}`, `src-tauri/src/{service,settings,process_requests,file_append,wsl}.rs`, `src/contracts/wsl-process.json`.
- Git Extensions source (GPL-3.0, ideas only), read on 2026-10-21 (spec "Research inputs").
- Marks: "doc" is a documentation statement. "source" is a Git source statement. "code" is this repository. "report" is the ignore preview report. "probed" is a design probe of 2026-10-21. "experiment" needs a P0 test, listed in R16. "unverified" has no source and no test yet.

## R2 History diff

- Decision: `diff-tree -r -z --raw -M -l1000 <base> <commit>` with the 001 read options for the list, and `diff-tree` with the 001 `PATCH_OPTIONS` or `NUMSTAT_OPTIONS`, `-M -l1000`, and the path pair for one file (plan D3).
- Rationale: `diff-tree <merge>` alone prints nothing, and the two-tree form works for any parent (probed). A root commit compares with the empty tree of `emptyTreeArgs()`, which covers SHA-1 and SHA-256 (code, `commands.ts:296`; probed). The raw `-z` record grammar is fixed (doc, diff-format(5)). `-l1000` fixes the rename limit, so `diff.renameLimit` cannot change the list (doc, diff-options `-l<num>`). diff-tree prints full object IDs, because it sets `abbrev = 0` (source, builtin/diff-tree.c:134).
- Parents come from the history view topology (`history-topology.ts:143` `parents`, `:190` `rowOf`), not from the renderer (code). A row without parents is `shallow` when the shallow set holds it, else `root` (code, `history-layout.ts:83`).
- The path-pair patch pairs a rename inside its pathspec (probed). `parsePatch` accepts no rename header today (code, `diff-parser.ts:129-157`). It gains `similarity index`, `rename from`, and `rename to` from diff.c `fill_metainfo` (source).
- A type change prints two patch sections (experiment F3). The diff then shows the fact line only.
- Missing objects take the 001 §7 path (code, `comparison.ts:474-483`).
- Bounds: the status listing bounds (100,000 records, 32 MiB), because the raw record has the same form; the 8 MiB encoded page of `readHistoryRows`; the 001 canonical diff bounds (code, `limits.ts:21-24`, `:36`).
- Alternatives considered: `git log -p` or `git show` (porcelain, they read diff UI configuration and print commit headers); `diff-tree <commit>` (prints nothing for a merge, design R1); a combined diff of a merge (spec excludes it).

## R3 Tree order

- Decision: folders first; then names by bytes after the ASCII fold of A to Z; then raw bytes (plan D4). One module `src/contracts/tree-order.ts` serves the renderer and the service.
- Rationale: Git Extensions sorts folders first with `StringComparer.InvariantCulture` (Git Extensions source, `PathFirstComparer`). A culture collator and `toLowerCase` depend on the WebView2 ICU data and fail on bytes that are not valid UTF-8. An ASCII fold on bytes gives the same order on every build. It differs from Git Extensions only for non-ASCII letter case pairs.
- Today `file-tree.ts:33` keeps the status read order, and `ReferencesSidebar.tsx:104` keeps the first-entry order (code). No test asserts an order.
- Packed refs or reftable hold `feature/b` and `Feature/a` apart. Loose refs on a case-insensitive volume share one folder (clarify F6), so the US3 fixture uses packed refs.
- Alternatives considered: Explorer `StrCmpLogicalW` (natural number order, locale-dependent, Windows only); Git's own tree order (byte order with folders as `name/`, which mixes folders and files).

## R4 Show a folder in Explorer

- Decision: `revealPath` gains `folder`. The shell walk stays (plan D5).
- Rationale: the walk already accepts a `Directory` fact (code, `process_requests.rs:1263-1272`). `SHOpenFolderAndSelectItems` on a folder item opens the parent with the folder selected (doc; experiment N8). The folder check reuses the `reviewIgnore` prefix rule (code, `ignore.ts:129-133`).
- The walk reply gains `absent`, so the service can state "does not exist" from a fact. Today every walk refusal gives `UNKNOWN_TARGET` (004 contract Δ3).
- Alternatives considered: `explorer.exe /select,` (Git Extensions; a command line with a path, no fact result).

## R5 Delete on Windows

- Decision: a new shell request `fileDelete`. A no-follow relative walk holds each folder handle without `FILE_SHARE_DELETE`. Delete permanently uses `FileDispositionInfoEx` with POSIX semantics on the checked handle. The Recycle Bin uses `IFileOperation` with a progress sink (plan D7).
- Rationale:
  - `NtCreateFile` with `OBJ_DONT_REPARSE` relative to the parent handle keeps the walk below the root by identity (code, `file_append.rs:5`, `:139`). `CreateFileW` follows a reparse point on the way (004 D14).
  - A folder handle open without `FILE_SHARE_DELETE` blocks another `DELETE` open, so no process can rename that folder during the request (doc, `NtCreateFile` share access; experiment N6).
  - A link to a folder is a directory reparse point, so the target open must not pass `FILE_NON_DIRECTORY_FILE` (clarify contradiction 7).
  - `FILE_DISPOSITION_FLAG_POSIX_SEMANTICS` removes the name at once. Without `FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE`, a read-only file is not deleted (doc, `FILE_DISPOSITION_INFO_EX`; experiment N5).
  - `IFileOperationProgressSink::PostDeleteItem` gives `hrDelete` and `psiNewlyCreated` per item. "If the item was fully deleted, this value is NULL" (doc). `PreDeleteItem` can return a failure that cancels this and all later items (doc).
  - `PreDeleteItem` gets `psiItem`, "the item to be deleted" (doc). So the check reads its `SIGDN_FILESYSPATH` path, opens it as a Win32 path without following a link, and compares `FILE_ID_INFORMATION` with the checked handle. `SIGDN_FILESYSPATH` fails for an item without a file system path (doc, `SIGDN`). A failure cancels too.
  - The Shell does not support names that end in a space or a period (doc, "Naming Files, Paths, and Namespaces"). Win32 normalization removes such an end, and only `\\?\` skips it (doc, ".NET file path formats"). So the parse of an untracked `a.` can name a tracked `a`, and the compare cancels it (N9). The same compare catches a `.{CLSID}` folder name that moves the parse into a namespace folder.
  - A folder that the walk holds without `FILE_SHARE_DELETE` blocks a second `DELETE` open of it. So the folder step deletes each candidate through its own held handle, deepest first. A POSIX disposition removes the name when that handle closes (doc, `FILE_DISPOSITION_INFORMATION_EX`).
  - Another program that holds a file without delete sharing makes the target open fail with `STATUS_SHARING_VIOLATION`. The code name is `sharing-violation` (code, `file_facts.rs:581`).
  - `FOF_WANTNUKEWARNING` "sends a warning if a file is being destroyed during a delete operation rather than recycled", and it "partially overrides `FOF_NOCONFIRMATION`" (doc). The exact dialog and the `hrDelete` value after No are unverified (N2).
  - `FOFX_EARLYFAILURE` cancels the rest after one failure (doc). The plan leaves it out (plan O-7).
- The Recycle Bin call takes a path (`SHCreateItemFromParsingName`), so a swap of the last component after `PreDeleteItem` reaches the swapped item. Another program can also empty a held folder on the path and make it a junction. `FSCTL_SET_REPARSE_POINT` needs only `FILE_WRITE_DATA` or `FILE_WRITE_ATTRIBUTES` and an empty folder (doc, MS-FSA 2.1.5.10.37), and share modes do not control attribute access. The spec states both limits (FR-031).
- Long paths: the review refuses plain Delete for a path of 260 or more UTF-16 units (`MAX_PATH`) with `long-path`. Delete permanently uses the relative NT walk, which has no such limit. The Shell result for such a path is unverified (N10).
- Alternatives considered: `SHFileOperationW` (no per-item result; design R4); `DeleteFileW` (follows nothing at the last component, but opens by path again after the check); moving files into an own trash folder (no Windows Recycle Bin, so "just like in Windows" fails).

## R6 Delete in WSL

- Decision: a new `wslFiles` mode `delete` with `lstat`, the bound compare, `unlink`, and `rmdir` (plan D7).
- Rationale: the WSL route already runs every file write inside the distro through `wslFiles` (code, `wsl.rs:1549-1587` mode `append`). The name `remove` is taken: it removes an owned lock or candidate in the Git directory (code, `wsl-process.json` `remove`). A WSL distro has no Recycle Bin, so plain Delete opens the permanent confirmation (spec Clarifications).
- Walk: per folder, `lstat`, `chdir`, and `stat(".")` with the `lstat` device and inode. The working folder is then that folder, so a link swapped into the path later cannot move it. `unlink`, `rmdir`, and `rename` name the last component only. Perl core has these calls (`perlfunc`; `Fcntl` `O_NOFOLLOW`).
- Limit: POSIX has no unlink by identity, so a swap of the last name between its check and the act stays open (spec FR-031).
- Alternatives considered: `rm` through `wsl.exe --exec` (follows no link with `-r`, but gives no per-entry fact); `\\wsl.localhost` deletes (user rule against UNC file work).

## R7 Ignore read and text codec

- Decision: `readIgnoreFile` reuses `targetOf` and `factOf` (code, `ignore.ts:93-120`). WSL reads the one file through `fileFacts` `content` (recommendation Q1). The codec keeps the BOM and round-trips LF and CRLF. A file with LF and CRLF lines opens as `mixed`, and the user selects the Save form. A CR that no LF follows refuses (plan D8).
- Rationale:
  - Git skips a UTF-8 BOM in an ignore file (source, dir.c:1242 `skip_utf8_bom`). So the BOM stays as the file has it.
  - A `textarea` value normalizes CR and CRLF to LF (doc, HTML "textarea" API value). So the editor text holds one form only, and Save writes one form for all lines.
  - User request of 2026-10-25: "Edit info/exclude" refused a file with LF and CRLF lines, and the user wants to edit such a file. The user chose the design: every editor has a "Line endings" control with "LF" and "CRLF". A mixed file opens editable with no preselection and its counts, and Save waits for a choice. A file of one form can convert on purpose.
  - Git v2.56.0 (source, dir.c `add_patterns_from_buffer`, :1250-1251) splits the buffer at each LF and drops one CR before each LF. So an LF line and a CRLF line give the same pattern, and both Save forms keep every pattern. For the same reason, the preview of a mixed file before a choice uses LF and shows what either form gives. Git appends an LF to the buffer of a file on disk (:1198) and to an index blob without a last LF (:354-357). So a CR as the last byte is dropped too. The codec still refuses it, because no Save form writes that byte again. Any other CR without an LF stays in its pattern, such as the first CR of `a\r\r\n`.
  - Git drops a CR before an LF in a pattern line (code, `ignore.ts:84`). A file without a line ending saves with LF, as the 004 append wrote LF (code, `ignore.ts:162`; clarify F5).
  - The WSL `fileFacts` digest probe already sends the bytes to the shell, which hashes and drops them (code, `wsl.rs:1094` `fact`; recommendation Q1). Forwarding at most 1 MiB to the service needs no UNC read.
- Alternatives considered: a code editor component (a new dependency and its own normalization rules); a UNC read of the file (user rule).

## R8 Ignore preview method

- Decision: a shadow repository that holds only the ignore files, with `check-ignore --no-index -z --stdin -v -n` on the real path lists, plus a folder collapse by Git's excluded-folder rule and a self-check against the real repository (plan D9).
- Rationale (report, all 11 cases "shadow==truth" on Windows and WSL):
  - The ranking of pattern groups is `EXC_CMDL`, `EXC_DIRS`, `EXC_FILE`, the last list first, the last pattern first (source, dir.c `last_matching_pattern_from_lists`). `--exclude-from` lands in `EXC_FILE`, so it is wrong for a `.gitignore` edit (report S1, S2, S2b, S3).
  - `check-ignore` calls the same `last_matching_pattern` that the directory walk uses (source, check-ignore.c:112; dir.c `is_excluded`). Its `prep_exclude` reads `<dir>/.gitignore` and checks each parent as a folder, so the shadow needs only the ignore files.
  - An excluded parent folder ends the walk, and every path below takes that folder pattern (source, dir.c:1731-1745). So a folder that both texts ignore counts as one path, and no path below it needs a check (spec FR-039; experiment F12).
  - In-tree `.gitignore` files open with `PATTERN_NOFOLLOW` (source, dir.c:1779). `info/exclude` and `core.excludesFile` follow a link (report Q1).
  - `check-ignore --no-index` loads no index (source, check-ignore.c:187), so the shadow checks read no shadow index entry as "seen".
  - `git init --template=` creates no `info/exclude` (report, verified). `checkout-index` needs `core.autocrlf=false` and `core.eol=lf` on Windows (report step 4).
  - Gitlinks, nested repositories, and folder inputs need an empty folder in the shadow (report E1). A skip-worktree `.gitignore` needs its index blob (report E5; dir.c `read_skip_worktree_file_from_index`).
  - A stdin path that starts with `:` is read as pathspec magic, and `--literal-pathspecs` exits 128. A `./` prefix reads it literally (report, verified on WSL; unverified on Windows, where NTFS cannot hold `:`).
  - The shadow gets the real `core.ignorecase` and `core.excludesFile` with `-c`, because `git init` writes its own `core.ignorecase` (report).
- Universe: `ls-files -o -z --directory --no-empty-directory` prints a folder without tracked entries as one record (doc, git-ls-files(1) `--directory`; experiment F10). An expansion `ls-files -o -z -- <d>/` lists every untracked file below it. For a nested repository the expansion prints the one record `<d>/` (source, dir.c:2045; probed 2026-10-21), not zero records.
- Self-check: the S shadow and Git's index-aware listings must give equal verdicts on every input before any preview shows (spec FR-039). This guards against config keys that the report did not test. The listings are `ls-files -o -i --exclude-standard --directory -z` (RI) and `ls-files -c -i --exclude-standard -z` (RT). They load the index, so they wait behind the read gate that the preview passes anyway.
  - Why not the real `check-ignore --no-index`: with `--no-index`, Git skips the index fallback for a skip-worktree `.gitignore` that is absent on disk (source, check-ignore.c:187, dir.c:1174-1178). The S shadow holds that blob, so every path below that file differed, and the preview always showed `self-check` (plan review finding 5).
  - Why not `check-ignore` with the index: each stdin path runs `check_ignore` once (source, check-ignore.c:146), and each run walks the whole index for "seen" (:105, pathspec.c:50-56), so 100,000 paths times 100,000 entries is too slow.
  - Why not RI without `--directory`: Git then recurses into every untracked folder (source, dir.c:2074) and lists each file below an ignored folder, such as `node_modules`. That exceeds the listing bound and gives no verdict for a collapsed folder input.
  - Record forms of RI (source and probe of 2026-10-21; F19): an excluded folder gives one record `<d>/` without recursion (dir.c:2094-2096). A folder that is not excluded but holds only ignored paths gives `<d>/` beside its records (dir.c:2163-2188, :2661-2663). An empty excluded folder gives `<d>/`. An ignored nested repository gives `<x>/` only when the repository itself is excluded and its parent is not (dir.c:2041-2046). Inside an excluded folder, the folder record covers the repository (dir.c:2088-2096; probed, F10). RI takes no pathspec, because a pathspec below an excluded folder can exit 128 (builtin/ls-files.c:154-155; probed, F10). `-i` uses no untracked cache (dir.c:3011-3014). So a folder input is ignored when RI holds `<d>/` and no record below it (plan D9).
  - Cost: two listings of about one `ls-files -o -z` each (0.68 to 0.73 s at 100,000 files on Windows, report) in place of one more `check-ignore` run (4.1 to 5.0 s).
- Name case: Git opens `<folder>/.gitignore` by that exact name (source, dir.c `prep_exclude`, wrapper.c:828 `open_nofollow`). On a case-insensitive folder the open can find another listed name, such as `.GITIGNORE`. On Windows NTFS, Git reads `.GITIGNORE` and reports its rules as `.gitignore`. In WSL ext4 the open does not find it (probed). A name compare cannot know the case rule of each volume. So one `fileFacts` entry per folder opens the exact name with the case rule of the volume (code, `file_facts.rs:502` `OBJ_CASE_INSENSITIVE`), and a found file gives `name-case` (plan D9).
- Cost (report): `check-ignore` 4.1 to 5.0 s for 100,000 paths on Windows (3.9 to 4.7 s without `-v`), 0.52 to 0.68 s for 10,000; 0.28 to 0.34 s in WSL. `ls-files -o -z` at 100,000 files 0.68 to 0.73 s on Windows and 0.08 s in WSL. A full shadow of empty files costs 58 s to create and 37 s to delete at 100,000 on Windows, so it is out. The WSL pipe carries about 2.5 to 2.8 MB at 100,000 paths.
- Alternatives considered: `--exclude-from` substitution (wrong, report Q1); a full shadow of every path (58 s); `GIT_WORK_TREE` alone (does not cover `info/exclude`, report); a temporary index with `ls-files -c -i` (faster, about 1.5 s plus 0.5 s at 100,000, but it does not name the pattern, and the notices need the source field); Git Extensions `ls-files -o -m -c -i -x <pattern>` (ignores the existing sources and their precedence, spec Research inputs).

## R9 Ignore save

- Decision: `fileReplace` writes a temporary file in the same folder and renames it over the target in one step (plan D10).
- Rationale: `FileRenameInfoEx` with `FILE_RENAME_FLAG_REPLACE_IF_EXISTS|FILE_RENAME_FLAG_POSIX_SEMANTICS` replaces the target name in one call, also while a reader holds it with `FILE_SHARE_DELETE` (doc; experiment N7). Without `FILE_RENAME_FLAG_REPLACE_IF_EXISTS`, the rename fails when the name exists, so an absent target stays absent until Save. POSIX `rename(2)` is atomic on one file system (doc, POSIX.1-2024). `link(2)` fails with `EEXIST` on an existing name (doc).
- The stale check compares size and SHA-256 with the loaded state. Git Extensions overwrites a changed file (spec Research inputs); this check fixes that.
- Alternatives considered: the 004 `fileAppend` (appends one line only); an in-place rewrite (a crash leaves a cut file); `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING` (takes paths, so the walk identity is lost).
- T128 decision (user, 2026-11-24): the rename takes the 001 contract §6 fallback rule (plan D10 "Fallback"). This reverses plan O-4 for the rename only. Source: 001 research.md R3 "T424 record". Its loopback SMB probe gave Win32 87 for the POSIX rename. It gave 5 for a classic replace over a held target.
- T128 SMB probe (2026-11-24, local scratch, loopback admin share). It ran the Rust `check` and `write` of the ignore target. Without the fallback: an absent and an existing target both gave `error` `other-error` after one rename. With the fallback: an absent target gave `replaced` after two renames, with the new bytes. An existing target gave two renames, then `access-denied`, and kept its bytes. The probe printed no POSIX status; 001 R3 measured 87. Each failed replace left one `.arbareto-<hex>.tmp` beside the target, without and with the fallback. The handle that the check holds on the target fails the classic replace (MS-FSCC 2.4.42). Limit: an existing ignore target over SMB still fails. A release of the held handle could let another writer change the target. User decision 2026-11-24 ("do your recommendations"): keep the handle.
- T128 SMB probe, 008 `working` replace (same date and share): an absent target gave `error` `other-error` with no rename. The clear of the delete disposition (`FileDispositionInfoEx`) gave Win32 87 before the rename. So the fallback does not reach Discard over SMB. The test process then stopped with `STATUS_ACCESS_VIOLATION` in the facts read of the test helper (`bound`) on the UNC path. 008 T090 holds the cause and the fix of that fault (008 research.md R15 "SMB descriptor read"). 008 T091 holds the Discard design without `FileDispositionInfoEx` (a later version).
- T128 disposition results over SMB: each failed replace leaves its `.arbareto-<hex>.tmp` (T129). `Request::write` ignores the error of `set_disposition`.

| Disposition call on the SMB share | Result |
|---|---|
| `FileDispositionInfoEx` with POSIX semantics | Win32 87 |
| `FileDispositionInfoEx` with `DO_NOT_DELETE \| ON_CLOSE` | Win32 87 |
| Plain `FileDispositionInfo` | the file is deleted |

- Probe evidence: code `c95b4d85`, Windows 10.0.26300, x64 build target, loopback admin share `\\localhost\C$` only.
- SMB path verified only for the loopback admin share on this host. ReFS and FAT stay unverified.

## R10 Open submodule

- Decision: a native-first `openSubmodule` that reuses the `openWorktree` shell step and the 001 discovery and registration (plan D11).
- Rationale:
  - `ls-files -z --stage -- <path>` gives the gitlink record of the parent index (doc). It loads the parent index, so it waits behind the parent read gate (source, builtin/ls-files.c:681).
  - The discovery profiles load no index (code, `commands.ts:33-46`). An uninitialized folder resolves to the parent toplevel, so the identity compare refuses it (experiment F16).
  - Registration releases the parent, because the common identity differs, and an unfinished mutation of the parent gives `BUSY` (code, `registration.ts:179-180`).
  - Each `openWorktree` success stores a recent entry: `registered_root` matches `openWorktree` (code, `service.rs:760-768`), and `remember` stores the entry (code, `service.rs:1050-1068`). The design marked this unverified; the code settles it. `openSubmodule` joins the same list.
  - The recent list result names no `worktreeKey`, only `current` (code, `envelope.ts:576-591`). So the renderer takes the parent entry as the `current` entry before the open. The list holds at most 20 entries (code, `settings.rs:272`), so a chain of 8 fits, and other opens can still push the parent out.
- Alternatives considered: `rev-parse --show-superproject-working-tree` for the back link (it runs `ls-files` in the parent, which can run the parent `core.fsmonitor` before trust, design R6); a new window per submodule (user decision: same window).

## R11 Blame

- Decision: `blame --incremental --no-textconv --encoding=none` without an ignore list, and `-c blame.markIgnoredLines=true -c blame.markUnblamableLines=true blame --porcelain --no-textconv --encoding=none` with one (plan D12).
- Rationale:
  - Blame sets `allow_textconv = 1` (source, builtin/blame.c:1026), so `--no-textconv` is needed.
  - Incremental output prints the group and commit headers as Git finds them, so it gives progress counts. It prints no ignore markers (probed). Porcelain prints `unblamable` and `ignored` per line only with the mark keys (source, builtin/blame.c `emit_porcelain_per_line_details`), and only after the whole blame ends.
  - `blame.ignoreRevsFile` repeats in every configuration scope, and blame uses every non-empty value (source, builtin/blame.c:764-772, :941-947; probed, F7). An empty configuration value resets nothing. The doc says it does (config/blame.adoc:24-28), but the source and F7 decide. Git reads every listed file in `build_ignorelist` before an empty command-line value clears the list, so a missing file exits 128 in both toggle states (probed; source).
  - The value passes through `git_config_pathname`, which expands `~/` and `%(prefix)/` and drops a missing `:(optional)` value (source, config.c:1320-1336). `config get --all --type=path -z` calls the same function (source, builtin/config.c:350, :527-533). So the service reads the values through it and classifies no prefix (plan review finding 12).
  - The blame handler stores the values with `string_list_insert` (source, builtin/blame.c:771), which keeps them sorted and without duplicates. An empty value then sorts first and clears nothing in `build_ignorelist` (source, :941-947). The doc says an empty value resets the list (config/blame.adoc:24-28). Git's own test covers only the empty command-line value (t/t8013-blame-ignore-revs.sh:119-128). F7 decided it on 2026-10-21 on both Gits: `-c a`, `-c ""`, `-c b` uses a and b, and a local a stays after `-c ""`. `--ignore-revs-file` is a string list option (:997) that appends after the configuration values, so there an empty value clears the list. A missing file exits 128 in every case (oidset.c:81-83). `config get --all --type=path -z` prints an empty value as an empty record, so the parser accepts empty records. The user decided on 2026-10-21 that blame follows Git exactly (plan O-9, spec FR-059).
  - `blame.showRoot` changes the `boundary` header (source, builtin/blame.c:742). So the shallow state comes from the shallow file, not from `boundary`.
  - A last line without LF counts as a line (source, blame.c `find_line_starts`).
  - `ls-tree -l` gives the mode, the type, and the size in one record without the index (doc, git-ls-tree(1) `--long`). A gitlink has type `commit`. T137 (2026-12-10) drops `-l`: with `--no-lazy-fetch`, Git prints the size `BAD` for a missing blob and exits 0 (014 research.md R2 P4). `cat-file --batch-check` gives the size.
  - The binary fact comes from `git diff --numstat` of the empty tree and the commit for that path (spec FR-061). `git diff` of two trees loads no index (R13). `diff-tree` would load it.
- Alternatives considered: `--line-porcelain` (repeats all headers per line, larger output); two runs, incremental then porcelain (twice the time, clarify Q3); dropping the marks (loses FR-059); `-c blame.ignoreRevsFile=` (does not prevent the exit 128, design).

## R12 Blame before this commit

- Decision: `diff -U0 --inter-hunk-context=0 --no-textconv --no-ext-diff --no-color <old blob> <new blob>` and the hunk-header map of spec FR-056 (plan D12). `--inter-hunk-context` defaults to `diff.interHunkContext` (doc, diff-options), and a user value merges hunks and moves the mapped line.
- Rationale: with two blob arguments, `git diff` runs `builtin_diff_blobs` (source, builtin/diff.c:628), which reads no index (builtin/diff.c:115). `refresh_index_quietly` runs only when `skip_stat_unmatch` exceeds 1 (builtin/diff.c:650), and a pair of valid object IDs never raises it (source, diff.c:7366). So the read waits behind no gate. The design marked this unverified; the source settles it, and F4 checks it with a canary.
- The original line number comes from the blame group header (doc, git-blame(1) porcelain `<orig line>`). The previous commit and path come from the `previous` header (doc).
- The diff options follow the user's own diff configuration, such as `diff.algorithm`. The map uses Git's own zero-context diff, as the spec states.
- Alternatives considered: a second blame of the previous version without a map (the focus would start at line 1); an own diff algorithm (not Git's fact).

## R13 Index loads of the reads

| Command | Loads the index | Source |
|---|---|---|
| `diff-tree` | Yes | builtin/diff-tree.c:132 |
| `ls-files` | Yes | builtin/ls-files.c:681 |
| `update-index`, `checkout-index` (shadow only) | Yes, the shadow index | builtin/update-index.c:1110, builtin/checkout-index.c:262 |
| `check-ignore --no-index` | No | builtin/check-ignore.c:187 |
| `git diff` of two trees or two blobs | No | builtin/diff.c dispatches to `builtin_diff_tree` (:642) or `builtin_diff_blobs` (:628); only :163-167, :246, :285 read the index |
| `blame <commit> -- <path>` | No | blame.c:205, :290 read it only in `fake_working_tree_commit` |
| `ls-tree`, `cat-file`, `hash-object` | No | no `repo_read_index` call in builtin/ls-tree.c, builtin/cat-file.c, builtin/hash-object.c |
| `rev-parse --git-path` | No | builtin/rev-parse.c:1092 reads it only for `--shared-index-path` |

- An index load runs `tweak_fsmonitor`, which can start a command-valued `core.fsmonitor` (source, read-cache.c; clarify F1). The 001 contract blocks such reads until trust approval (001 `contracts/operations.md:1034`).

## R14 Branch gone mark and card

- Decision: `upstreamPresent` from the 003 track state of the paired tracking entry of the same read, and the gone rule `upstream !== null && upstreamPresent === false` (plan D13). Without a paired entry, `upstreamPresent` is null and no mark shows (WP2 review, 2026-10-22).
- Rationale: `%(upstream)` prints the mapped ref also when that ref is missing (design R9). The branch listing holds only `refs/heads` and `refs/remotes`, so a listing compare marks `branch.b.merge=refs/tags/v1` with remote `.` as gone, although Git resolves it (probed, Git 2.56.0, WP2 review). A missing remote gives no fetch refspec, so `branch_get_upstream` returns NULL and `%(upstream)` is empty (source, remote.c:1796-1801, :1908; clarify F2). The 003 `%(upstream:track,nobracket)` `gone` agrees, and `for-each-ref` prints it untranslated (source, ref-filter.c:50, design R9).
- "Cut" is the layout fact `scrollWidth > clientWidth` of the name element (doc, CSSOM View). It needs no text measure.
- The card uses Base UI PreviewCard, which `@base-ui/react` already ships (code, `package.json`). The shadcn `hover-card` wrapper of the `base-mira` registry is unverified until WP2 runs the generator.
- Alternatives considered: a `title` attribute (no keyboard access, no structure); a second `for-each-ref` read (spec FR-066 forbids a new read).

## R15 Dates and age shades

- Decision: rank-based shades over the distinct author times of the file, and a relative date text with fixed thresholds (plan D12).
- Rationale: the spec defines the rank rule (FR-055). A rank needs no current time, so a stored screenshot keeps its shades. The relative text uses the current time, because it is text, not shade. The thresholds match the board samples ("8 days ago", "2 weeks ago").
- Alternatives considered: equal time buckets between the oldest and the newest commit (one old commit compresses every other commit into one step); `Intl.RelativeTimeFormat` (its text depends on the WebView2 locale data, and plan.md owns every visible text).

## R16 Open facts (P0 list)

Each Git fact runs on Windows Git 2.56 and WSL Ubuntu-26.04 Git 2.55, compared with Git's own command on a copy. Each records the observed version.

- F1: the raw `-z` grammar of `diff-tree -r -z --raw -M -l1000` for A, D, M, R, T, a gitlink, and a link; the root form against the empty tree for SHA-1 and SHA-256; `diff-tree <merge>` alone prints nothing.
- F2: above `-l1000`, Git prints a D and an A record, and `diff.renameLimit` has no effect.
- F3: the path-pair patch of a rename parses with the extended header rules; the patch form of a type change.
- F4: canaries. `diff-tree` and `ls-files` run a command-valued `core.fsmonitor`. `git diff` of two trees and two blobs, `ls-tree`, `cat-file`, `blame <commit>`, and `check-ignore --no-index` do not.
- F5: the `ls-tree -z --full-tree <oid> -- <path>` record for a blob, a link, and a gitlink, and the `cat-file --batch-check` size of a blob (T137); a missing tree in a partial clone exits non-zero with `--no-lazy-fetch`.
- F6: both blame grammars, with `previous`, `filename`, `boundary`, the porcelain marks under the `-c` keys, no marks in incremental output, and the line count with a last line without LF.
- F7: a missing relative `blame.ignoreRevsFile` exits 128 with and without `--ignore-revs-file=`; an empty configuration value after a non-empty value resets nothing (O-9, probed 2026-10-21); `--ignore-revs-file=` clears; a `~/` value and a missing `:(optional)` value through `config get --all --type=path -z`.
- F8: the attribution equals `git blame --porcelain` with `-w`, `-M`, and `-C` on every fixture line.
- F9: the `diff -U0 --inter-hunk-context=0` hunk headers of two blobs and the FR-056 map on the fixtures, also with `diff.interHunkContext=3` in the configuration.
- F10: `ls-files -o -z --directory --no-empty-directory` prints each folder without tracked entries as one record, and a nested repository as `x/`; the expansion lists every untracked file below the folder; a nested repository expands to the one record `x/` (probed 2026-10-21 on Git 2.56.0.windows.2). RI gives `<x>/` only for an excluded repository whose parent is not excluded, and RI with a pathspec below an excluded folder exits 128 (probed 2026-10-21 on both Gits).
- F11: the S shadow equals the verdicts from the self-check listings RI and RT for the report cases C0 to C8 and W1, with folder inputs, gitlinks, and a skip-worktree `.gitignore` absent on disk; the C shadow preview equals the change of `ls-files -o -i --exclude-standard -z` and `ls-files -c -i --exclude-standard -z` after a real save on a copy.
- F12: the folder collapse equals the per-file check for every fixture.
- F13: the `./` stdin prefix for a path that starts with `:`, and the form of the echoed pathname field. Settled on 2026-10-21: a `./` path is literal on Windows and in WSL, and Git echoes the input unchanged. On Windows `\` is also a separator (compat/win32/path-utils.h:9), so the service sends only `/`. The test repeats it on both Gits.
- F14: `hash-object --stdin-paths` with C-quoted lines in the shadow context; the `checkout-index` byte check; the `info/exclude` placement through the second index.
- F15: on Windows, with `core.longpaths` false in the user configuration, `-c core.longpaths=true` lets the shadow `hash-object --stdin-paths`, `checkout-index`, and `check-ignore` handle a shadow path of 260 or more UTF-16 units. Result (R17): false for a global or system value; the shadow therefore reads neither file.
- F16: open submodule facts: the `ls-files --stage` gitlink record; the discovery of an uninitialized folder resolves to the parent; a `.git` file with a missing Git directory fails the discovery.
- F17: `%(upstream)` for a pruned upstream (name present, ref missing) and for a removed remote (empty).
- F18: `rev-parse --path-format=absolute --git-path info/exclude` in a linked worktree (004 F23 again).
- F19: the RI record forms of `ls-files -o -i --exclude-standard --directory -z`: an excluded folder as one record, a folder of only ignored paths as `<d>/` beside its records, an empty excluded folder, an ignored nested repository as `<x>/`, a folder that a nested `.gitignore` excludes. The probe of 2026-10-21 on Git 2.56.0.windows.2 showed each form; the test repeats it with tracked and skip-worktree entries on both Gits. Also the `name-case` open of `.gitignore` in a folder that holds only `.GITIGNORE` (`name-case` on Windows, no rules in WSL) or only `.gıtignore` (no rules on both routes). Settled on 2026-10-21: RI and RT read a skip-worktree `.gitignore` that is absent on disk from its index blob, and the shadow verdicts equal them (dir.c:1000-1015, :1174-1178). D9 needs no change.
- N1: `IFileOperation` recycle of a file gives S_OK with a non-null `psiNewlyCreated`, and the item is in the Recycle Bin. The test purges it.
- N2: on a volume without a Recycle Bin, `FOF_WANTNUKEWARNING` with `FOF_NOCONFIRMATION` shows the Windows warning; No keeps the file and gives the recorded `hrDelete`; Yes deletes it with a null `psiNewlyCreated`.
- N3: a symbolic link to a folder and a junction go to the Recycle Bin as links, and the targets stay.
- N3b: on a volume without a Recycle Bin, plain Delete of a junction and of a folder symbolic link, answered with Yes in the Windows warning: each link goes, and each target folder and its files stay.
- N4: a `PreDeleteItem` failure cancels the later items, and they reply `stopped`.
- N5: `FileDispositionInfoEx` with POSIX semantics on a file, a file link, a folder link, and a junction; a read-only file gives `STATUS_CANNOT_DELETE`; the result on a volume without POSIX delete.
- N6: a held folder handle without `FILE_SHARE_DELETE` blocks a rename of that folder by another process.
- N7: `FileRenameInfoEx` replace while another reader holds the target; the no-replace form on an existing name.
- N8: `SHOpenFolderAndSelectItems` on a folder selects it in its parent.
- N9: an untracked `a.` and an untracked `a ` (made through `\\?\`) beside a clean tracked `a`. Plain Delete of each: `PreDeleteItem` finds another file ID and cancels, the item replies `stopped`, and `a` stays. The test records the `SIGDN_FILESYSPATH` value of each item.
- N10: plain Delete of a file whose full path holds 260 or more UTF-16 units, through `SHCreateItemFromParsingName` and `DeleteItem` in a test harness. The test records the HRESULTs. The review rule `long-path` stays until this fact shows a recycle with the right `PostDeleteItem` result.
- N11: the Shell move of a file while the shell holds the checked target handle (share READ|WRITE|DELETE). The move succeeds, or the test records the sharing conflict and the `hrDelete`.

Unverified points (they stay unverified until their test runs):
- The `FOF_WANTNUKEWARNING` dialog together with `FOF_NOCONFIRMATION`, and the `hrDelete` value after No (N2).
- `SHCreateItemFromParsingName` and `DeleteItem` on a junction recycle the link, not the target (N3). The Shell permanent delete of a link after the warning keeps the target (N3b).
- The Shell parse of names that end in a dot or a space (N9), of long paths (N10), and the Shell move beside the held target handle (N11).
- `FileDispositionInfoEx` on a volume without POSIX delete support (N5, plan O-4). Over SMB it gave Win32 87 (R9, 2026-11-24). ReFS and FAT stay unverified.
- The `ls-files --directory` collapse rule of F10. The report used `--directory` only for display. The probe of 2026-10-21 covered only a repository without tracked entries.
- `-c core.longpaths=true` for long shadow paths (F15, report "Not verified").
- `core.ignorecase` and `core.excludesFile` as the only matching keys. The self-check guards it (report).
- A global `core.attributesFile` that changes the `checkout-index` bytes. The OID check catches it (report).
- `hash-object` on a linked `info/exclude` follows the link (report).
- The submodule recent entry: the code stores it for `openWorktree` (R10). `openSubmodule` needs the same `registered_root` change, and P0 checks it in the package.
- The shadcn `hover-card` item in the `base-mira` registry of `shadcn@4.21.0` (R14).
- The `diff -U0` index load: settled by source (R12). F4 confirms it with a canary.

## R17 Results

The results of F1 to F19, N1 to N11, and N3b go here when WP3, WP4, and WP5 run them.

The fact probes of 2026-10-21 ran before the tests, on Git 2.56.0.windows.2 and WSL Git 2.55.0:
- F7: blame uses every non-empty `blame.ignoreRevsFile` value from every scope. An empty configuration value resets nothing. `--ignore-revs-file=` clears the list. A missing file exits 128. O-9 is decided: blame follows Git (user, 2026-10-21).
- F10: an ignored nested repository gives an RI record `<x>/` only when x is excluded and its parent is not. Inside an excluded folder, only the folder record shows. RI with a pathspec below an excluded folder exits 128.
- F13: a `./` stdin path is literal on both routes. On Windows `.\sub\x` also matches `sub/x`.
- F19: RI and RT read a skip-worktree `.gitignore` from its index blob, and the S shadow verdicts equal them. Windows NTFS opens `.GITIGNORE` for `.gitignore`, and Git reports the rules as `.gitignore`. NTFS does not open `.gıtignore` for `.gitignore`. WSL ext4 opens neither.
- Not checked: the Git 2.55 blame source. Only the experiment covers Git 2.55.

**Batch 0 verification (T005), 2026-10-22.** Run in `C:\Projects\arbareto-l2` on f005-impl at 59feb9f, with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`.
- `bun install --frozen-lockfile`, `bun run build`, `cargo check --locked`, `bun run build:service`, `bun run typecheck`, and `bun run export:schemas --check`: exit 0.
- `bun run test:contracts`: exit 0, 5,048 pass, 33 skip, 0 fail, 5,081 tests in 103 files.
- `ARBARETO_TEST_WORKERS=6 bun run test:all`: exit 0, 126 min. Parallel group: 6,862 pass, 40 skip, 0 fail, 6,902 tests in 196 files. Serial group: 602 pass, 10 skip, 0 fail, 612 tests in 31 files.
- `cargo test --locked` in `src-tauri`: exit 0, 555 passed, 0 failed, 4 ignored.
- Every `ORIGIN` line is under `C:\Projects\arbareto-l2`: 300 in the contract run, 1,904 in the full run. All 87 `GIT_CORE` lines name one Git.
- Skips: no new skip against run 7. The 14 H200K skips of run 7 are gone, because those cases ran.
- Facts: batch 0 has no fact test, so no 005 test printed an `OBSERVATION` line.
- Control mutation: without the raw-byte compare in `compareNames`, `tests/contracts/tree-order.test.ts` failed (9 pass, 5 fail), with the totality case. After the undo, the file had its original SHA-256, and 14 of 14 passed.

**Batch 0 review, 2026-10-22.** Independent batch 0 review, reviewer agent, on 26f8de4. Skills: `ponytail-review`, and a manual correctness, security, heuristics, constitution, and contract review. Verdict: no crash, no security hole, and no heuristic. Resolution: 59feb9f fixes all items.
- Medium: the five new `bridge.ts` target methods had no `Exact` guard. The fix adds the guard and five `@ts-expect-error` cases.
- Medium: the schema export dropped `const`, so `Shadow.op` is now `z.enum(["create"])`. `DeleteExpected.kind` stays a serde tag, and the new vector `process-file-delete-link-as-file.json` checks it.
- Medium: `comparePaths` split both paths for each compare (1,845 ms for 100,000 paths). `treeKey` and `compareKeys` build each key once (241 to 273 ms).
- Low: T013 now names the Windows `fileFacts` `content` refusal. The 001 contract §5 has an amendment line for the 2 MiB bound. Plan D3 names `COMMIT_CHANGES_RESULT_BYTES`, and data-model §8 follows the Δ3 NUL rule.
- Gap: the `ignorePreview` run context had no fields. It now has `contextKind`, `gitInstallationId`, `shadowId`, `shadowRepository`, and `shadowIndex`, with one valid and two invalid vectors. The service and the shell refuse it until T041 and T015.

WP2 (2026-10-22):
- R16 open point closed: the `base-mira` registry of `shadcn@4.21.0` has `hover-card`. `bunx --bun shadcn@4.21.0 add hover-card` created `src/frontend/components/ui/hover-card.tsx` on `@base-ui/react` PreviewCard (Base UI 1.8.0). It added no dependency.

WP3 shell facts of 2026-10-22 (cargo tests in `file_delete.rs` and `file_replace.rs`, Windows 11 build 26300):
- N6: a held folder handle blocks a rename only with `FILE_LIST_DIRECTORY` in its access. NT records the share mode only for an open with read, write, or delete access (`IoSetShareAccess`).
- N7: the Win32 `SetFileInformationByHandle(FileRenameInfoEx)` refuses a relative name with a `RootDirectory` (`0x80070057`). `NtSetInformationFile(FileRenameInformationEx)` resolves the name below the parent handle. A collision gives `STATUS_OBJECT_NAME_COLLISION`.
- D10: the reparse tag query needs `FILE_READ_ATTRIBUTES` on the target handle.
- N1 and N11: the Shell moves each checked file to the Recycle Bin while the checked handle stays open. `recycledPath` is a file system path below `<drive>\$Recycle.Bin\<SID>\`, and the `$I` item lies beside the `$R` item.
- N3: a junction goes to the Recycle Bin as a link, and its target stays.
- N4: a `PreDeleteItem` cancel makes `PerformOperations` fail. The cancelled item still gets `PostDeleteItem` with `0x800704C7` (`ERROR_CANCELLED`), so it replies `kept`. Each later item gets no call and replies `stopped`. An item that moved before the cancel keeps its `recycled` result.
- N9: an untracked `x.` or `x ` beside a tracked `x` replies `kept` with `0x800704C7`. Both files stay. The request path rule refuses such a name, so only the cargo test reaches this step.
- Shadow `GIT_DIR` (Git 2.56.0.windows.2 source, `builtin/init-db.c` `guess_repository_type`): with `GIT_DIR` set, `git init` makes a bare repository unless `GIT_DIR` is exactly `.git` or ends in `/.git`. A `<cwd>\.git` value gave `core.bare=true`, and `checkout-index` failed. `GIT_DIR=.git` gives `core.bare=false` and no `core.worktree` (cargo test, and the real-WSL test on Ubuntu-26.04).
- F15 (Git 2.56.0.windows.2 source and probe): `are_long_paths_enabled` (`compat/mingw.c:285`) caches the first `core.longpaths` value that it finds. `repo_read_config` (`config.c:2313`) marks the config set ready, then reads system, global, the repository file, and the command line in that order. A long-path check while it reads sees only the system and global values. So a global `core.longpaths=false` wins over `-c core.longpaths=true` and over `GIT_CONFIG_COUNT`, although `git config` reports `true`. A system-scope value acts the same way. Closed: on Windows the shadow sets `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` to one empty file in the shadow folder (contract Δ6). The cargo fact tests with an owned global and an owned system `core.longpaths=false` check out a path of 260 or more UTF-16 units (exit 128 before, 0 after).
- Dependency: `windows-core` `0.62.2` is a direct dependency, because the `#[implement]` macro of the `IFileOperationProgressSink` sink names that crate. It is the version that `windows` `0.62.2` already uses.
- Crate features: WP3 added no `windows` crate feature. The installed list already holds `Win32_UI_Shell`, `Win32_System_Com`, and `Wdk_Storage_FileSystem`.

**Batch 1 verification (T027) part A, 2026-10-22.** Run 2 in `C:\Projects\arbareto-l2` on f005-impl at ccc56c2, with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`.
- `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, `cargo check --locked`, and `bun run build:service`: exit 0.
- `cargo test --locked`: exit 0, 591 passed, 0 failed, 9 ignored.
- `ARBARETO_TEST_WORKERS=6 bun run test:all`: exit 0, 124 min. Parallel group: 6,997 pass, 40 skip, 0 fail, 7,037 tests in 201 files. Serial group: 660 pass, 10 skip, 0 fail, 670 tests in 34 files.
- Every `ORIGIN` line is under `C:\Projects\arbareto-l2`: 1,921 in the full run. All 88 `GIT_CORE` lines name one Git.
- Skips: 40 and 10, the same counts as batch 0.
- Kernel pool from 12:11 to 14:17: paged 2,819 to 4,650 MiB, nonpaged 1,402 to 1,856 MiB. During `test:all`, the lowest free memory was 15,791 MB, and the Bun processes of the run peaked at 4,197 MB private.
- Control mutations, each red, then undone with the original SHA-256 and green: (1) status `C` accepted in `commit-changes.ts`: `tests/contracts/diff-parser.test.ts` failed. (2) `--no-textconv` dropped in `blame.ts`: the textconv canary case of `tests/git/blame.test.ts` failed. (3) `FILE_NON_DIRECTORY_FILE` on the target open in `file_delete.rs`: `a_folder_link_deletes_the_link_and_keeps_the_target` failed.
- Run 1 at fef5c75 stopped at `cargo test` on one real-WSL test, `the_real_destination_mode_reads_the_entry_then_one_child`. An investigator proved the code path unchanged since batch 0, and the test passed 5 of 5 times alone. Commit ccc56c2 makes two real-WSL asserts print the deadline flag, the exit code, and stdout, so a next failure shows its cause.
- Still open: `bun run test:windows` (with T012) and the board comparison. Both wait for the user's open 001 T149 step, because `test:windows` tests the installed package and the board comparison starts the app.
- T014 waits for the Recycle Bin cases (the ignored cargo tests and T012) in the T027 part B run.

T018 facts, on Git 2.56.0.windows.2. T012 printed no line yet (it is a `tests/windows` file):
- `OBSERVATION T018: Git version git version 2.56.0.windows.2 equals git version 2.56.0.windows.2: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F1 raw grammar A D M R092 T, gitlink and link records, empty-tree roots in SHA-1 and SHA-256, and an empty diff-tree <merge>: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F2 -l1000 gives 1,001 D and 1,001 A records, diff.renameLimit=5000 changes nothing, and -l2000 pairs all 1,001: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F3 the rename patch header order of diff.c fill_metainfo, its parse, and a type change as two sections with one numstat record: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F4 canary runs {"diff-tree":true,"ls-files":true} and stays absent {"diff trees":false,"diff blobs":false,"ls-tree":false,"cat-file":false,"blame":false,"check-ignore":false,"config":false}: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F5 ls-tree blob, link, and gitlink records [["100644","blob","fbbee861521bd5355538b096fa3998541cd33909","     ","11","a.txt"],["120000","blob","8d14cbf983b3fad683171c9418998d9f68340823","      ","5","lnk"],["160000","commit","1111111111111111111111111111111111111111","      ","-","lib"]] with a %7s size field, and a missing tree exit 128: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F6 incremental and porcelain headers, marks only in porcelain with the -c keys, and a last line without LF counted: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F7 missing file exits 128/128/128, an empty value keeps 1 of 1 marks, --ignore-revs-file= leaves 0, config get lists ".revs\u0000\u0000<fixture>/home/home.revs\u0000.revs\u0000": holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F8 incremental equals porcelain tale.txt:true other.txt:true nolf.txt:true story.txt:true tale.txt-w:true other.txt-w:true nolf.txt-w:true story.txt-w:true tale.txt-M:true other.txt-M:true nolf.txt-M:true story.txt-M:true tale.txt-C:true other.txt-C:true nolf.txt-C:true story.txt-C:true tale.txt-w-M-C:true other.txt-w-M-C:true nolf.txt-w-M-C:true story.txt-w-M-C:true: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F9 3 hunks same=true mapped=true; 1 hunks same=true mapped=true; 2 hunks same=true mapped=true; 1 hunks same=true mapped=true; diff.interHunkContext=3 merges hunks without the option: true: holds (git version 2.56.0.windows.2)`
- `OBSERVATION T018: F17 pruned upstream "refs/remotes/origin/gone" missing, removed remote "": holds (git version 2.56.0.windows.2)`
- Every fact holds, so contracts/operations.md and plan.md need no change.

**Batch 1 reviews, 2026-10-22.** Three independent reviewer agents, one per work package. Skills: `ponytail-review` and a manual correctness, security, heuristics, constitution, and contract review; `web-design-guidelines` and `arbareto-ux` for WP2. Control mutations of the fixes turned their cases red: one in WP2, four in WP3, and two in WP4.

WP2 (T006 to T011), review of acda0e9, fixes in a26a57f. No heuristic. Tree order, key cost, and the card accessibility were correct.
- High: the gone mark came from the `readBranches` listing, so the upstream `refs/tags/v1` with remote `.` showed "gone". Fix: `upstreamPresent` from the 003 track state `gone` of the paired tracking entry, null without a pair, with a new T006 case.
- Medium: the branch list hid the 003 note "Upstream gone" (contract Δ14). Fix: the note stays beside the mark.
- Medium: `Workbench.tsx` did not pass `branches` to the sidebar, so "Checked out in" never showed (FR-066). Fix: the prop and a Workbench test.
- Medium: ref names that are not valid UTF-8 sorted by lossy text. Fix: `RefEntry.nameBytes` and the raw byte sort.
- Low: Escape in the branch list also closed the list. Fix: `onEscape` on `SwitcherList`.
- Low: a native `title` repeated the card. Fix: the title is gone.

WP3 (T012 to T015), review of 709d32c, fixes in 820ea90. No path deletes outside the root, follows a link, or removes an unlisted file.
- High: a cancelled Recycle Bin batch dropped the sink results, so recycled items replied `kept`. Fix: the shell always takes the outcomes after `Unadvise`, and a panic gives `error other-error`.
- High: a WSL delete or replace that stopped after some unlinks replied that nothing changed. Fix: the reply `interrupted`.
- High: a digest request with a huge size could abort the shell. Fix: `digest` above 1 MiB refuses.
- High: the shadow allowlist admitted `checkout-index` without `core.autocrlf=false`, `core.eol=lf`, and on Windows `core.longpaths`. Fix: only the exact Δ6 arrays pass.
- Medium: the leftover sweep removed a live owner's folder when `OpenProcess` failed for another reason. Fix: only `ERROR_INVALID_PARAMETER` means that the owner is gone.
- Medium: shadow Git could use a `.git` above the shadow folder. Fix: `GIT_DIR=<cwd>/.git`.
- Medium: the WSL scratch sweep and remove did not filter by owner and followed links. Fix: the uid filter and the `walk_parent` no-follow walk.
- Medium: no test covered the Recycle Bin mode. Fix: ignored cargo tests for N1, N3, N4, N9, and N11, run on demand, that purge only their own items.
- Medium: the `stopped` reply was ambiguous. Fix: `stopped` for a whole Windows request without a change, `interrupted` for a WSL outcome that is not known.
- Low: unrelated folder trees refuse; the lock stays held during the shadow removal; a name lookup failure gives `error`; a replace that never started gives `stopped`.
- Text: contract Δ10 and plan D14 "Commands" state that the service builds the arrays (001 §6).
- Follow-ups: a broken WSL `replace` output gives `interrupted`; the shadow-create sweep removes leftovers outside the state lock.

WP4 (T016 to T026), review of ce6dfa0, fixes in 3d6c5e3. No heuristic, and no read runs a repository program in an untrusted repository.
- The "Blame before this commit" line never reached the renderer. Fix: `focusLine` in the result.
- The focus clamp gave 1 for an empty previous version. Fix: no `focusLine`.
- A binary or oversize previous version gave `MALFORMED_GIT_OUTPUT` or `OUTPUT_LIMIT`. Fix: the blame checks of (P, Q) run before the blob diff.
- A submodule row of `readCommitFile` skipped the read gate. Fix: the gate runs first.
- A sibling Git step could outlive its read. Fix: a `Promise.allSettled` helper.
- The diff driver canaries did not cover the diff of "Blame before this commit". Fix: `diff.<driver>.command` and `diff.external` canaries.
- A `readCommitChanges` that `BUSY` refused dropped the older listing. Fix: the drop happens only when the read runs.
- The patch bound counts dropped sections. Contract Δ3 records it as a known limit.
- Text: the data-model §11 zero-count hunk rule (xdiff `xdl_format_hunk_hdr`, F9), the plan D12 `ls-tree -l` size `%7s`, the reason `path` for paths that are not valid UTF-8, one `commits` entry per (oid, previous, filename) origin, and the Δ2 generation rule.

**Batch 2 and 3 verification (T047 and T058) part A, 2026-10-24.** Run 2 in `C:\Projects\arbareto-l2` on f005-impl at 66c19f3, with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`. One run covers the commands of T047 and T058.
- `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, and `bun run export:schemas --check`: exit 0.
- `cargo test --locked`: exit 0, 588 passed, 0 failed, 9 ignored.
- `bun run test:contracts`: exit 0, 5,409 pass, 33 skip, 0 fail, 5,442 tests in 114 files.
- `ARBARETO_TEST_WORKERS=6 bun run test:all`: exit 0, 136 min. Parallel group: 7,249 pass, 41 skip, 0 fail, 7,290 tests in 210 files. Serial group: 710 pass, 10 skip, 0 fail, 720 tests in 36 files.
- Every `ORIGIN` line is under `C:\Projects\arbareto-l2`: 335 in the contract run, 1,958 in the full run (229 on stdout, 1,729 on stderr). All 90 `GIT_CORE` lines of the full run name one Git.
- Skips: one new skip against batch 1, "T033 a FIFO .gitignore refuses with ignore-not-regular" (missing capability `fifo`).
- Kernel pool from 08:27 to 12:42: paged 2,802 to 4,977 MiB, nonpaged 1,438 to 1,991 MiB. During `test:all`, the lowest free memory was 12,827 MB, and the Bun processes of the run peaked at 4,883 MB private.
- Control mutations, each red, then undone with the original SHA-256 and a clean `git diff`, then green:
  - T047 (1): in `file-delete.ts`, `observe` memoizes `observeDelete` per request, so the check phase reuses the review facts. The US2-5 case of `tests/git/delete.test.ts` failed. Deviation: the task says "skip the check phase"; the mutation removes only its fresh fact read.
  - T047 (2): in `ignore-preview.ts`, `base.selfCheck = null`. The case "a changed RI or RT record gives self-check" of `tests/git/ignore-preview.test.ts` failed.
  - T047 (3): in `CommitChanges.tsx`, the `compareKeys` sort is gone, so the service order stays. Two cases of `tests/contracts/inspection-history.test.tsx` failed: the first file in tree order after a row selection, and "the rows follow comparePaths order". Deviation: the task names one case.
  - T058 (1): in `shortcuts.ts`, `deleteFiles` also gets the scope `fileList`. The case "Delete and Shift+Delete act only in the Changes list (FR-023)" of `tests/contracts/shortcuts-005.test.ts` failed (16 pass, 1 fail).
  - T058 (2): in `DeleteConfirm.tsx`, the first focus moves to the danger button. The case "Cancel with the first focus" of `tests/contracts/inspection-delete.test.tsx` failed.
  - T058 (3): in `IgnoreEditor.tsx`, Close discards the text first, so the discard modal does not open. The US5-7 case of `tests/contracts/inspection-ignore.test.tsx` failed. Deviation: the mutation discards the text in place of a skip of the modal call.
- Still open: the board comparisons of T047 and T058. They and the batch 2 and batch 3 review records complete T047 and T058. Both tasks stay unticked until then.

T030 facts, on Git 2.56.0.windows.2, from the full run above:
- `OBSERVATION T030: F10 ls-files -o --directory --no-empty-directory gives one record per folder without tracked entries, nested/ for a repository, and no emptyign/: ["Upper.LOG","build/out.o","deep/","ign/","keep.log","local","nested/","node_modules/","secret.txt","sub/deeper/","sub/local","sub/secret.txt","sub/y.log","swt/a.swt","swt/b.txt","untr/","x.log"] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 the expansion of untr/ lists every untracked file below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 the expansion of deep/ lists every untracked file below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 the expansion of ign/ lists every untracked file below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 the expansion of node_modules/ lists every untracked file below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 the expansion of sub/deeper/ lists every untracked file below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 a nested repository expands to the one record nested/: ["nested/"] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 RI gives nested/ for an excluded repository whose parent is not excluded, and ign/ alone covers ign/inner-repo: ["Upper.LOG","build/out.o","deep/","deep/tmp/","deep/tmp/sub/","deep/tmp/z","ign/","nested/","node_modules/","secret.txt","sub/local","sub/secret.txt","swt/a.swt","untr/a.bak","x.log"] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F10 RI with the pathspec ign/inner-repo/ below the excluded ign/ exits 128 holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 the S shadow equals Git's ignored and tracked-matched listings: {"ignored":["Upper.LOG","build/out.o","deep/tmp/sub/w","deep/tmp/z","ign/inner.txt","ign/other.txt","node_modules/pkg/.gitignore","node_modules/pkg/index.js","secret.txt","sub/local","sub/secret.txt","swt/a.swt","untr/a.bak","x.log"],"trackedMatched":["build/keep.txt"]} holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C0 unchanged root: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C1 root: drop folders, add *.txt and !a.txt: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C2 sub: anchored and negation: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C3 info/exclude: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C4 case: *.LOG, DEEP/, nested/: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C5 ignored folder with a negation inside, ** forms: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C6 sub: folder-only and leading **: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C7 empty root: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 C8 CRLF, BOM, and trailing spaces: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 E1 gitlink against mod/: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F11 W1: the C shadow equals the real save holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F12 every file below the ignored folder ign/ is ignored holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F12 every file below the ignored folder node_modules/ is ignored holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F13 ./:x.log matches the pattern :x.log and Git echoes ./:x.log; the bare :x.log gives pattern "" holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F13 on Windows sub\y.log gives the verdict of sub/y.log: [{"source":"sub/.gitignore","pattern":"!*.log","path":"sub\\y.log"},{"source":"sub/.gitignore","pattern":"!*.log","path":"sub/y.log"}] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 init with GIT_DIR <dir>/.git gives core.bare false holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 on Windows init with a GIT_DIR that ends in a backslash and .git gives core.bare true, so checkout-index finds no work tree holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 init --template= creates no info/exclude holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 a C-quoted --stdin-paths line gives the OID of the bytes holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 checkout-index writes equal bytes (true) and an empty folder for a gitlink (true) holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F14 checkout-index --prefix=.git/info/ of the entry exclude writes .git/info/exclude with equal bytes holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F15 at 357 units without a global core.longpaths: {"units":357,"info":0,"without":128,"checkout":0,"stderr":"","same":true,"matched":true} holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F15 at 363 units with a global core.longpaths=false: the global value wins over -c core.longpaths=true; the checkout exits 128 ("fatal: cannot create directory at 'nnnnn"), and git config names true holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F16 ls-files -z --stage -- solo gives one stage-0 gitlink record: ["160000 0159e6a3b1218140f459361bb9f9f37689703ba9 0\tsolo"] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F16 the uninitialized folder bare resolves to the superproject top level holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F16 rev-parse in broken, whose .git file names a missing folder, exits 128 holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F18 the linked worktree gives "<fixture>/t030-f18/repo/.git/info/exclude\n" holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 RI records ["Upper.LOG","build/out.o","deep/","deep/tmp/","deep/tmp/sub/","deep/tmp/z","emptyign/","ign/","node_modules/","secret.txt","sub/deeper/","sub/local","sub/secret.txt","swt/a.swt","untr/a.bak","x.log"]; RT records ["build/keep.txt"] holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 an excluded folder is one record without records below it holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 a folder of only ignored paths gives deep/ beside deep/tmp/z holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 RI reads the skip-worktree swt/.gitignore from its index blob holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 RT holds build/keep.txt below the excluded /build/: true holds (git version 2.56.0.windows.2)`
- `OBSERVATION T030: F19 name case: up/a.txt source "up/.gitignore", dot/a.txt pattern "", ignored ["up/a.txt"] holds (git version 2.56.0.windows.2)`
- F15 global case: the global `core.longpaths=false` wins over `-c core.longpaths=true`. The checkout exits 128, and `git config` names `true`. This is the expected result. The shadow reads no global or system file, so the cargo F15 tests exit 0. Source: Git for Windows `compat/mingw.c` `are_long_paths_enabled()` caches the first system or global value.
- The full run printed the F15 global line with an old label and "DOES NOT HOLD" for the same values. The test pins this negative fact on purpose. The line above comes from the corrected label, in a run of `tests/git/file-actions-facts.test.ts` alone on 2026-10-24 (24 pass, 0 fail, both `ORIGIN` lines under `C:\Projects\arbareto-l2`).
- Every other fact holds, so contracts/operations.md and plan.md need no change.

**Batch 2 reviews, 2026-10-22.** Two independent reviewer agents, one per work package. Skills: `ponytail-review` and a manual correctness, security, and heuristics review; `web-design-guidelines` and `arbareto-ux` for WP6. Neither review ran the tests.

WP5 (T028 to T042), review of d4ca6a9 (diff fef5c75..d4ca6a9), fixes in b3887a0, with the shell fix d52ac3c and the test double fix 427c3fe. No path deletes an unreviewed file, a file in a submodule or a nested repository, a junction target, or a file outside the worktree.
- High: a Cancel after the shell removed files replied `canceled` without effects (001 data-model §7). Fix: the removed counts come before the cancel check, plan D6 follows, and a test cancels during the delete phase.
- High: a file that went absent during a request without a reply counted as no effect. Fix: a null, `stopped`, or `interrupted` reply with an absent fresh fact counts as an effect, so the state is `failed-with-effects` (plan D6 table).
- High (shell, outside WP5): every Windows shadow `checkout-index` exited 128, so each preview gave `shadow-copy`. The test double used `/` separators and hid the defect. Fix: d52ac3c sets `GIT_DIR=.git` (see "Shadow `GIT_DIR`" above). The review proposed `GIT_WORK_TREE=<cwd>`. 427c3fe makes the double copy the shell form exactly.
- Medium, heuristic: `DEADLINE` came from "not aborted". Fix: the code comes from the timeout signal or the walk stop; another end gives `GIT_FAILED`.
- Medium: `PREVIEW_PATHS` was checked per `check-ignore` call. Fix: one check per preview, on the inputs without the folder probes, before the first check.
- Medium: save refused a CR, but the preview accepted it. Fix: a CR gives `INVALID_REQUEST` for `previewIgnore` and `ignore-save`.
- Medium: Delete and Save had no `core.fsmonitor` canary in an untrusted repository. Fix: one canary test per action.
- Low: the submodule check compared lossy UTF-8 text. Fix: a byte compare.
- Low: every run-time refusal became `STALE_REVIEW` `files-changed`, also `OPERATION_IN_PROGRESS` and `UNKNOWN_TARGET`. Fix: only the fact refusal of the action gives it. Other refusals pass through.
- F15 answer: a global `core.longpaths=false` wins over `-c`, `GIT_CONFIG_COUNT`, and a local value. Fix: d52ac3c gives the Windows shadow an empty global and system configuration (contract Δ6).
- Lean: the two binary-search prefix helpers of `ignore-preview.ts` can be one function.

WP6 (T043 to T046), review of 205a70b (diff fef5c75..205a70b), fixes in f72b3b7, with the T065 source in fe3eaf0 (service) and d3945ba (renderer). No heuristic, injection, or data-loss issue.
- High: an option toggle after "Blame before this commit" gave `UNKNOWN_TARGET`, because the service keeps one blame result per workspace. Fix: the new source `{blameId}` (T065). A renderer-only replay is not exact, because `-w`, `-M`, and `-C` can change the owner commit of a line.
- High: Enter or a click on a blame line did nothing when History had not loaded that commit (FR-056). Fix: the store loads the commit by its ID, then selects it.
- Medium: the History diff ended the shared Pierre worker pool at each blame open and dock change. Fix: one `PatchPool` for the session in `Workbench.tsx`.
- Medium: no test covered the `REPOSITORY_CHANGED` retry, `inspection.reset()`, or a toggle after "Blame before this commit". Fix: one case each.
- Medium: visible texts without a plan line: "1 hunk", the two splitter names, the 240 to 400 px bounds, "Diff of the selected file", and the `path` and `DISPLAY_MAPPING_FAILED` diff texts. Fix: plan D3 lines.
- Low: Back reset the Changed files width and layout. Fix: the widths stay in Workbench state.
- Low: History shortcuts acted on the hidden History list while blame was open. Low, lean: one hunk count, and the formatter. The fix commit does not name these items.
- Suspicions, not verified: a stale first blame source after a History Refresh (the `{blameId}` source covers it); no Trust… action for a file read that needs trust; F6 stops in a hidden tab panel.

**Batch 3 review.** Independent review of WP7 and T057, reviewer agent, on 6e131f7 (diff 794efca..6e131f7). Fixes in a6411bd. Skills: `ponytail-review`, `web-design-guidelines`, `arbareto-ux`, and a manual correctness, security, and heuristics review. Verdict: nothing deletes or writes a file that the Delete confirmation did not show. No heuristic: `deleteReason` and `blameReason` use exact porcelain v2 fields.
- Medium: F6 skipped the ignore editor, because the remembered element sat in a hidden wrapper. Fix: F6 reaches the ignore editor and then the preview (D15 "F6 order").
- Medium: a recent entry, a worktree open, or a clone start dropped unsaved ignore text without the modal. Fix (U1): every open of another repository guards the text (FR-044, D8).
- Low-medium: the Delete items did not show the `path` reason for a name such as `a.`. Fix: `deleteReason` checks each component with the contract Windows name rule.
- Low: the preview notices dropped the count. Fix (U2): "and <n> more" after the notices.
- Low: refusals without a plan text showed raw codes. Fix (U2): plan texts for `unreadable`, `no-recycle-bin`, and `STALE_SELECTION`, and the ignore open text `unreadable` without a code.
- Low: Enter or a double-click on an unavailable submodule row gave no feedback. Fix: the reason shows in the status line.
- Low: some ignore editor outcomes had no live region. Fix: one persistent status element above the preview state.
- Low: the Delete dialog announced only its title. Fix: the notices block is the dialog description (`aria-describedby`).
- Low: the duplicate-line check did not follow Git's trailing-space rule (gitignore(5), dir.c `trim_trailing_spaces`). Fix (U4): the compare trims the existing line, and D8 follows.
- Low, lean: T057 leftovers. Fix: the phase `ignore`, the WSL `append` mode with its test block, the plan walk line, and the duplicate `IGNORE_FILE` and `IgnoreTarget` are gone.
- Low: the delete review state lives in `ChangesPane`, not in `state/workbench.ts`. Fix (U6): D15 "State" names `ChangesPane`.
- Low: the preview was not its own F6 stop. Fix: D15 "F6 order" names the preview stop.
- User decisions of 2026-10-24: U3 shows a `long-path` refusal in place of the confirmation. U5 lets Del with an unmarked focused row act on that row only (plan D15).
- Suspicions, not verified: Escape on a focused Back in the blame view may close the tooltip first; a cancel before the first preview progress event has no `operationId`; `reviewDelete` relies on the shell envelope check for `result.plan`.

**Wrong ticks of T013 and T015, found 2026-10-24.** T013 and T015 were ticked, but the shell `openSubmodule` native step and its cargo tests did not exist. `prepare` in `src-tauri/src/service.rs` had no `openSubmodule` case, so every Open submodule ended with `SERVICE_UNAVAILABLE` in the shell. `registered_root` and the last-repository `finish` case did not name `openSubmodule` either. The ticks were wrong. T066 adds the step and its tests and closes the gap.

**Board comparisons of T027, T047, and T058, 2026-10-24.** Run on f005-impl at 1da5b639 with `bun run dev`, `ARBARETO_PROFILE_ROOT` in a scratch folder, an owned Git configuration, and the CDP port 9333. The run sent no OS input. Each capture is 1600×1000 at scale 1. Light and Dark come from View ▸ Theme. Forced colors is the CDP `Emulation.setEmulatedMedia` emulation, not a Windows contrast theme. Classes: (a) app defect, (b) board out of date with the plan, (c) acceptable. The repository keeps no evidence images in `specs/`, so the screenshots stay local in the orchestrator scratchpad: `f005-boards/shots/` before the fixes and `f005-fix-shots/` after T066 to T077. They are not repository files.
- T027, boards Main, BranchCard, Light, and ForcedColors. Shots: `t027-main-dark.png`, `t027-sidebar-gone-card-dark.png`, `t027-sidebar-track-card-dark.png`, `t027-sidebar-remote-card-dark.png`, `t027-branchlist-gone-card-dark.png`, `t027-sidebar-gone-card-light.png`, `t027-sidebar-gone-card-forced.png`.
  - (c) The card texts, icons, and widths match plan D13 and FR-066. The row name gains ", upstream gone" once, and Escape closes the card while the list stays open. Remote branches nest by folder, with folders first. The card and the mark follow the Light tokens. Forced colors give the card a 1 px CanvasText edge, the gone mark keeps currentColor, and the focus outline is Highlight. A long sidebar row has no room for "→ <upstream>", as on the board, and the card gives the full text.
  - (a) In the branch list, the note "Upstream gone" shrank to 0 px for a long name. T069 fixes it: the note and the mark do not shrink. The "Open <worktree>" note keeps the 004 T116 rule. After: `after-t069-branchlist-gone-card-dark.png`.
  - (a) The branch list card anchored to the name span and covered the gone mark. T069 fixes it: the card anchors to the option row. After: `after-t069-branchlist-gone-card-dark.png`.
  - (a, before 005) The heading showed "References" without the count, and the filter had no placeholder (004 plan.md:528). T075 fixes both. After: `after-main-dark.png` shows "References 10" and "Filter references".
  - Open: the board sidebar rows show branch and folder icons and a worktree mark, and the app shows none. The plan is silent. No task of T066 to T077 covers it. T080 builds it from the Main and BranchCard boards.
  - Not reached: the branch-button card, because the name `main` is not cut.
- T047, boards Main, HistoryStates, Blame, Light, and ForcedColors. Shots: `t047-merge-dark.png`, `t047-submodule-entry-dark.png`, `t047-root-commit-dark.png`, `t047-constrained-changes-tab-900x700-dark.png`, `t047-blame-dark.png`, `t047-blame-before-dark.png`, `t047-blame-submodule-refusal-dark.png`, `t047-merge-light.png`, `t047-blame-light.png`, `t047-blame-forced.png`.
  - (c) The region widths 268 and 288 px, the splitter names, "Changed files (n)", "Compare with" with "Parent 1 <id>", folders first, the status letter colors, the file row names, and the hunk button tooltips match the plan. The root-commit note and the constrained tabs "Commit" and "Changes" match. The blame heading, "Back (Esc)", the three toggles with `aria-pressed`, "40 lines", the 20 px rows, the gutter columns, the refusal texts, the Tab order, and the arrow keys match. The age-bar colors equal the Light tokens. Forced colors give Canvas age bars and a Highlight selected line. The Blame button has no icon. The reason of the unavailable "Blame before this commit" makes the heading two rows tall.
  - (a) In the 268 px Commit details region, full IDs and emails did not wrap, and the region scrolled sideways. T070 fixes it. After: `after-t068-refresh-dark.png` shows the short parent and child IDs and the wrapped ID and email.
  - (a) After Refresh (F5) with a selected commit, the dock showed "Arbareto cannot read the changed files: UNKNOWN_TARGET." T068 fixes it, and T077 fixes the same race for a Refresh during a search. After: `after-t068-refresh-dark.png` shows "Changed files (1)" after F5.
  - (a) The file and submodule rows had no file or cube icon. T073 fixes it. After: `after-t068-refresh-dark.png` and `after-t073-menu-untracked-dark.png`.
  - (a) The blame author was cut, and the gutter tooltip held only the date and the path. T071 fixes it: the tooltip starts with the author, and plan D15 follows. After: `after-t071-blame-dark.png`.
  - (a) After Escape, the focus went to the History filter button. T071 fixes it: the focus goes to the History list. After: `after-t071-back-focus-dark.png`.
  - (a) In forced colors, the number of the selected line stayed Text on Highlight, and a Canvas age bar stayed on it. T072 fixes it. After: `after-t072-blame-forced.png`.
  - (a, before 005) The diff stayed dark in Light. T396 on main fixes it (2439ac41, merged into f005-impl by 7dcbbcf0), not a task of T066 to T077.
  - (b) The board draws two line-number columns and `@@` headers, but plan D3 names the 001 PatchView. The board shows a cube icon on the submodule fact row, but the plan names the info icon. The board keeps "[text TBD]" for the legend, progress, stopped, and limit texts, which the plan holds.
  - Not reached: the shallow, limit, rename, mode, and binary cells of HistoryStates, because the sample has none.
- T058, boards CommitActions, DeleteConfirm, IgnoreEditor, SubmoduleOpen, BranchCard, Light, and ForcedColors. Shots: `t058-menu-untracked-folder-dark.png`, `t058-menu-tracked-file-dark.png`, `t058-menu-submodule-row-dark.png`, `t058-commit-view-dark.png`, `t058-delete-folder-recycle-dark.png`, `t058-delete-tracked-recycle-dark.png`, `t058-delete-permanent-dark.png`, `t058-ignore-editor-dark.png`, `t058-ignore-discard-dark.png`, `t058-submodule-unavailable-menu-dark.png`, `t058-menu-tracked-file-light.png`, `t058-menu-untracked-folder-forced.png`, `t058-menu-tracked-file-forced.png`, `t058-delete-permanent-forced.png`, and the T027 shots for BranchCard.
  - (c) The item order, the "Delete from disk" label, "Add to .gitignore…" only on Untracked rows, "Blame" on tracked rows, the submodule Delete reasons, the 28 px rows, the keyboard open, and Escape back to the row match. The Delete titles, buttons, folder line, tracked line, and "You cannot undo this." match FR-026 to FR-028. The notices are the `aria-describedby` text, Cancel has the first focus, and Tab stays in the dialog. The editor heading, the path tooltip, the 342 px preview, the splitter, the textarea, the two groups, the button order, and the discard texts match. "Open submodule" comes first, and Enter on an uninitialized row puts its reason in the status line. The menu follows the Light tokens. Forced colors give the menu and the dialog a 1 px CanvasText edge, and the Delete items stay CanvasText. The branch card results equal T027.
  - (a) The row menu was 235 or 466 px wide, and only Delete had an icon. T073 fixes it: 300 px with the reason on a second line, and the board icons. After: `after-t073-menu-untracked-dark.png` and `after-t073-menu-submodule-dark.png`.
  - (a) With unsaved text, a real Escape in the editor field did nothing. Cause: the Base UI dismiss listener on `document` closed the discard modal in the same keydown. T067 fixes it with `stopPropagation`. After: `after-t067-escape-discard-dark.png`.
  - (a) The two preview groups split the height. T074 fixes it. After: `after-t074-preview-dark.png`.
  - (a) Open submodule always failed with `SERVICE_UNAVAILABLE`, because `prepare` had no `openSubmodule` case. T066 fixes it. After: `after-t066-submodule-open-parent-dark.png` shows the open submodule with the parent button.
  - (a) In forced colors, every menu item drew a 2 px CanvasText box from the `outline-hidden` class. T072 fixes it. After: `after-t072-menu-submodule-forced.png`.
  - (b, decided) The recycle title used the trash icon, but plan D15 names the alert icon. Decision: both titles use the alert icon. T076 fixes it. After: `after-t076-delete-recycle-dark.png`.
  - (a, before 005) The diff stayed dark in Light, as in T047. T396 fixes it.
  - (b) The board keeps "[text TBD]" for the group label, the reason, the stale save, and the refusals. Its submodule menu has no "Show in Explorer", which the plan lists.
  - Not reached: the WSL variant of the Delete confirmation.
- Run notes: the driver mode `seq` keeps one CDP session, because each new session reset the 1600×1000 override. A script-sent Ctrl+S saved `/notes/` into the sample repository only. The texts were compared by reading the rendered board PNGs.

**Review of the board comparison fixes, 2026-10-24.** Independent reviewer agent on cdbf9b66 (T066 to T076). Verdict: fix needed. The fixes are in 9f15a492 (T077), merged by 39a89600.
- Medium: a Refresh during an active search left the Changed files pane on "Arbareto reads the changed files." without end. T077 fixes it.
- Low: two copies of the selected-in-view check. T077 fixes it with the store function `readView`.
- Low: duplicated menu markup in `action-menu.tsx`. T077 fixes it with one label and reason span set.
- Low: a redundant `forced-color-adjust` line. Not changed: the `.age-bar` rule sets `auto`, so the selected-row rule needs `none`, and `tests/contracts/inspection-blame.test.tsx:252` asserts the rule body.
- Verified: the `submodule_path` traversal rules (`is_component`, 001 §6), the WSL UNC branch, the parity with `openWorktree`, that `stopPropagation` takes no other Escape, and that the tests were red before the fixes.
- Suspicions, not verified: a junction at a gitlink path, the WSL path length cap, and no `prepare` test with a WSL root.

**T398 follow-up on main, 2026-10-24.** The frontend network scan of `tests/contracts/boot-view.test.tsx` matched the `fetch` local and the "cargo fetch" message text that T398 (c7e2f68e) added to `src/frontend/build/notices.ts`. 23bbcd48 names the cargo command once in `fetchCommand` and calls the result `cargoFetch`, so the scan finds no network API.

**Batch 4 tests T059 to T061, written 2026-10-24.** In `C:\Projects\arbareto-l6` on 005-batch4 at 39a89600. No task is ticked: the T063 run decides.
- T059 `tests/wsl/inspection-wsl.test.ts`, alone on Ubuntu-26.04 with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 34 pass, 6 skip, 0 fail, 40 tests, 307 s. All 21 `ORIGIN` lines are under the worktree. The distro Git is 2.55.0.
- F1 to F14 and F16 to F19 hold on Git 2.55.0. F15 is a Windows fact, so it skips with `windows-path-rules`. F13: `OBSERVATION T059: F13 ./:x.log matches the pattern :x.log and Git echoes ./:x.log; the bare :x.log gives pattern "" holds (git version 2.55.0)`. So a stdin path that starts with `:` is literal in the `./` form in WSL too, and the contract needs no change.
- The `wslFiles` cases run the Perl text through the wrapper with the operation IDs `0f0f0f0f-0000-4000-8009-*`. `delete`: listed files, a link as a link, and folders deepest first go; a stale entry with and without a digest and an absent entry stay. A folder swapped for a link before the walk gives `not-regular`. A swap during the walk, held by a test seam in place of `sha256sum`, deletes only the reviewed file in the held folder, the next entry gives `not-regular`, and the link target stays. Cancel during the walk ends the scope and every process within 1 s, and the reply is `interrupted`. `replace`: a present and an absent target, `stale`, and `refused` for a link at the target and for a folder link before the walk; during the walk, the held folder gets the bytes. `scratch`: `create` at mode 0700, `sweep`, `remove` without following a link, and refusals for other names.
- Control mutation: without the size check of `delete_one` in `src/contracts/wsl-process.json`, the delete case failed (`stale` became `deleted`). After the undo, the file had its original SHA-256, and the case passed.
- Unverified rows: the service run of a WSL Delete, Cancel during it, the WSL preview, the WSL shadow removal after Cancel and after a killed run, and the WSL Save. `tests/git/bun-runner.ts` refuses a WSL `fileDelete`, `fileReplace`, `shadow`, and `ignorePreview` run, so these rows skip with `shell-double-wsl-file-actions`.
- Fact: Windows `tar.exe` (bsdtar 3.8.9) ends with an access violation on the file name `.gıtignore` (U+0131), so the F19 case-name fixture sends that one file as bytes.
- Fact: the WSL `ignore-save` review makes the seven operation-marker `stat` calls through `\\wsl.localhost`. 001 contract §11 "Paths and file access" keeps them. No call reads the ignore file through UNC (FR-043).
- T060 `tests/windows/inspection-packaged.test.ts` and T061 `tests/windows/inspection-perf.test.ts` need the installed package. Without it, all 13 cases skip and name the reason. T061 measures page timing through CDP and the Event Timing API. The 001 capture check stays a recorded skip until 001 T165, T240, T242, and T244 close.

**T062 review of the requirement-to-test map (quickstart.md Q34), 2026-10-24.** Scope: the "Coverage" rows FR-001 to FR-068 and SC-001 to SC-011 of tasks.md, the 005 service modules (`commit-changes.ts`, `blame.ts`, `blame-parser.ts`, `line-map.ts`, `file-delete.ts`, `ignore.ts`, `ignore-text.ts`, `ignore-preview.ts`, `submodule-open.ts`), the 005 renderer parts, the shell delete, replace, and shadow code, and the Perl modes. Method: a read of the decision points, and a scan for Git message text, clocks, timers, letter-case folds, and name matches. Result: no outcome depends on Git message text, timing, or a name pattern.
- Git output: each outcome comes from an exit code, a raw `-z` record, a porcelain v2 field, the `ls-tree` record form, or the `check-ignore -z -v -n` record. Git stderr goes only into `outputTail` for display.
- Names: the rules that name a form are contract or OS rules. Porcelain v2 `<sub>` `S` marks a submodule. An untracked record that ends with `/` is a nested repository (git-status(1)). The Windows component rule follows the Microsoft naming rules (001 §6). `:(optional)`, `~/`, and `%(prefix)/` are git-config(1) path forms. A shadow leftover goes by its data-model §13 name and the OS process record of its owner. Tree order compares bytes (`compareNames`).
- Time: the process deadlines, also the 30 s deadline of each preview process, and the 60 s review token are contract bounds with typed codes (`DEADLINE`, `APPROVAL_EXPIRED`). The 400 ms preview pause sets only the send time (contract Δ3 `previewIgnore`). The blame progress rate limit sets only the event count.
- Tests: refusal tests assert the code and the reason. The T060 checks assert app texts of plan D15, not Git text. The T061 timings measure the SC budgets and decide no product outcome.
- Open coverage, not a heuristic: the T059 rows that skip with `shell-double-wsl-file-actions`, the T060 and T061 rows until T063 runs the package, N2 and the FR-028 warning (`volume-without-recycle-bin`), and the 001 capture check of T061.
- Plan question: SC-007 names "a normal open" without a definition. T060 takes Repository ▸ Open folder… with the folder picker, driven by UI Automation without human time, as the normal open. Superseded on 2026-10-27: see "Budget decisions of 2026-10-27".

**Batch 4 follow-ups T078 to T080, 2026-10-24.** In `C:\Projects\arbareto-l6` on 005-batch4 after 3642738c. No task is ticked: the T063 run decides.
- T078: `tests/git/bun-runner.ts` now serves a WSL `fileDelete`, `fileReplace`, `shadow`, and `ignorePreview` run by the shell route, with a `file:line` reference to `src-tauri/src` at each rule. The five T059 rows that skipped with `shell-double-wsl-file-actions` now run. `tests/wsl/inspection-wsl.test.ts` alone on Ubuntu-26.04: 39 pass, 1 skip (F15), 0 fail, 40 tests, 438 s. All 21 `ORIGIN` lines are under the worktree. All 50 `OBSERVATION` lines hold on Git 2.55.0.
- T078 no regression: `tests/git/delete.test.ts` and `tests/git/ignore-editor.test.ts` gave 40 pass, 1 skip (`fifo`), 0 fail. `tests/git/ignore-preview.test.ts` gave 21 pass, 0 fail.
- T078 control mutation: the leftover rule of `shadow.rs:138` without the gone-owner branch made the Q22 row fail ("the leftover shadow folder: not within 60000 ms"). After the undo, the file had its original SHA-256.
- Fact: a folder whose only other file is ignored stays after a WSL Delete with its reviewed files, as `kept`. In the swap case, the walk deletes the first file in the held folder, and the fresh read finds both paths through the link. So the service reports `changed` and `not-regular`, with `STALE_REVIEW`, and nothing outside the reviewed paths changes.
- Fact: the WSL Save run reads the raw index once through UNC (an `open` of `.git\index`), because the status read after the save has no retained digest. 001 contract §11 "Paths and file access" and "Change polling" keep this read. No call reads the ignore file through UNC.
- Double limit: `processCreationTime` gives null for any failed process open, so the double counts such a shadow owner as gone. The shell counts only `ERROR_INVALID_PARAMETER` as gone (`shadow.rs:89`).
- T079: `tests/windows/cdp.ts` holds one key table and `keyEvents`, with F5 (116), F10 (121), and Shift (16, modifier bit 8). `tests/windows/inspection-packaged.test.ts` uses it. The new `tests/windows/cdp.test.ts` checks the events without a package. Control mutation: F10 with the virtual key of F5 made the Shift+F10 case fail.
- T080: the sidebar folder rows show the Muted folder icon, the branch and remote-tracking rows the branch icon, and the tag rows the tag icon of the History list. A local branch that another worktree holds shows the Muted worktree icon of the card, with the tooltip and the row name "Checked out in <path>". The boards show no tag row. The first folder under Remotes keeps the folder icon: a remote name can hold `/`, so the reference name does not give it. Control mutation: without the mark, the worktree case failed.

**Open finding Q32 of the T063 rerun, 2026-10-25.** No code change. The cause is not proven.
- In the full T061 run, the SC-009 p95 was 136 ms over 12 samples. With 12 samples, the nearest-rank p95 is the maximum. The maximum is the Enter that starts the Delete.
- In isolation, two probe runs gave a p95 of 40 ms and 32 ms, with a maximum of 64 ms.
- The CPU profile shows re-renders of the whole Workbench after the delete.
- Next step: run Q32 alone and in the full T061 file, with a Long Animation Frame observer.

**T099 method change for Q11 and Q29, 2026-10-26.** The test method changes. The fixtures and the budgets stay.
- Q11: WebView2 also pauses the CORS preflight (method `OPTIONS`) of a held `read_workspace` call. The preflight has its own `networkId`, and the POST starts only after the preflight continues. The investigator log showed `Fetch.requestPaused` with `method` `OPTIONS` for each failed hold. `holdIpc` now continues each paused `OPTIONS` request at once and counts only the other paused requests as held.
- Q29: a cold `powershellJson` CIM probe takes 0.7 s to 1.4 s. The blame Git process of the spec fixture runs about 1.4 s (`GetProcessTimes`), so the cold probe can miss it. The fixture stays as the spec sets it.
- Q29 method: one PowerShell poller (`tests/windows/process-poller.ts`) starts before each blame. It runs `Get-CimInstance Win32_Process -Filter "Name='git.exe'"` in a loop with a 50 ms pause and prints one JSON line per sample: the system time after the query, and the PID, parent PID, creation time, and command line of each record.
- A blame process is a `git.exe` record with ` blame ` in its command line, below the app in the process tree, and created after the blame start. A PID and its creation time name one process.
- After Cancel, a sample after the Cancel time must hold none of the blame processes. The `GetProcessTimes` exit time of each held process still gives the SC-006 Cancel time, because a sample bounds the exit only to the poll interval.
- The case stops the poller in a `finally` through its Bun process handle. The poller loop also ends by itself after 5 minutes.

**T102 lazy Changes tree, 2026-10-26.** Cause and measurements of the Q32 open of 100,000 untracked rows.
- Cause: the open of the Untracked section is one ArrowRight. `changesRows` called `treeRows`, which decoded each of the 100,000 paths again with `atob` and built the full folder tree. The folders start collapsed, so the open shows only one folder row. The CPU profile of the open gave `atob` 82 ms, `treeRows` 73 ms, and garbage collection 81 ms.
- Fix: the cached sort of each read keeps the decoded path of each entry and one root folder per list. A folder builds its children on first use. The walk builds only the shown levels. The rows stay equal to the rows of the eager tree.
- Bun model of the fixture (100,000 entries in `u/<100 folders>/`, warm): the open took 5 ms to 9 ms after the change and 57 ms to 90 ms before it. The sort of a new read stayed at 80 ms to 105 ms.
- Packaged, before the change (`main` e227becc): the full Q32 case reached the open in 1 of 3 runs. The open showed its rows 152.5 ms after the key, with an Event Timing duration of 160 ms.
- Packaged, after the change: the full Q32 case failed in 9 of 9 runs before the open, at the Delete Enter, with 104 ms to 128 ms. The base package failed there in 2 of 3 runs, with 120 ms and 128 ms, and passed with 96 ms. This failure is not T102. T091 holds the Delete render cost.
- Packaged, after the change, the open step alone (a copy of the Q32 case without the Delete part, 3 runs): rows after 45.9 ms, 43.6 ms, and 43.8 ms; Event Timing durations 64 ms, 56 ms, and 64 ms. The bound is 100 ms.
- Not measured: the long tasks of the open. The Event Timing duration includes the render and the paint.

**Budget decisions of 2026-10-27.** The user set four budgets from the recorded packaged runs. T103 encodes them. The logs are in local scratch.

*SC-002 memory budget for v0.1.0.*
- Recorded Q6 peak growth of the process-tree private bytes, in the packaged runs after T090 (c38e0c34): 412.7, 479.6, 527.0, 420.8, 551.2, 559.8, 348.8, 487.4, and 478.6 MiB (2026-10-25 to 2026-10-27).
- The last two runs used the installed 006 build (app SHA-256 prefix 4a94f1dc). Its app code equals main except the tests.
- The runs before T090 gave 512.8 to 805.3 MiB. T090 changed the measured renderer code, so they do not count.
- No recorded run holds a settled value. T103 adds the settled sample after the limit text and logs it beside the peak.
- Rule: the highest recorded peak growth, 559.8 MiB, plus a 64 MiB margin (the original budget), rounded up to whole MiB. Bound: 624 MiB.
- The user range "+413 to 527 MiB" did not hold the 551.2 and 559.8 MiB runs of 2026-10-26. The bound uses all runs after T090.
- Follow-up after the release: T104 pages the changed-files list as the History list pages, and restores 64 MiB.

*SC-005 directory-only patterns.*
- The 005 performance report of 2026-10-25 measured one standalone `check-ignore` of 100,000 paths: 0.45 to 0.58 s without `big/`, 3.8 to 4.0 s with it, and 7.05 s with two such patterns.
- Cause: for a pattern with PATTERN_FLAG_MUSTBEDIR, Git resolves the type of each input path (dir.c `last_matching_pattern_from_list`), and `check-ignore` passes `DT_UNKNOWN`.
- Rule: the largest measured increase per pattern, 4.0 s - 0.45 s = 3.55 s. The two-pattern run gives (7.05 s - 0.45 s) / 2 = 3.30 s, which is less.
- The T087 single-process run of 4,051 ms has no paired run without the pattern, so it does not enter the rule.
- Bound: 5 s plus 3.55 s for each directory-only pattern of the ignore files. The test counts the patterns with the dir.c parse rules.
- Packaged Q21 with one pattern gave first previews of 6,787 to 7,790 ms and later previews of 2,232 to 3,447 ms (2026-10-27). The bound is 8,550 ms.
- A second Q21 case replaces `big/` with `/big`, which ignores the same folder without the flag. It must meet 5 s.

*SC-007 normal open.* This record replaces the T062 plan question choice of 2026-10-24 (Open folder… with the folder picker).
- A normal open is Recent repositories (Ctrl+R), then Enter on the entry of the repository. Its time runs from the Enter keydown, the same start as Open submodule.
- The time ends when the repository switcher shows the repository.
- Open submodule and Open parent repository may take 150 ms more. The parent safety checks of FR-049 run before the registration, and they stay there.
- Each Open submodule adds a recent entry (FR-051, `service.rs` `registered_root`), so the Recent repositories list holds both repositories.
- The earlier T060 runs measured the normal open from the `choose_repository` reply: medians of 218 to 384 ms against 445 to 566 ms for the key opens.
- Samples (user decision 2026-11-11): 7 opens of each kind instead of 3. The 150 ms allowance does not change.

*SC-009 Delete probes.*
- The Q32 Delete case sends at least 20 probe inputs during the Delete, so one slow frame does not decide the p95. The Enter that starts the Delete counts in the p95 and in the 500 ms maximum.
- The shortest recorded `run_workbench` call of the Delete took 1,260 ms (report of 2026-10-25). 20 probes then need at most 63 ms each, so the case sends one each 50 ms.
- With 21 inputs, the nearest-rank p95 is the 20th input in order, so one slow Enter alone does not decide it.

*T103 packaged runs, 2026-10-27.* Installed 006 build (app SHA-256 prefix 4a94f1dc), tests from this checkout, two runs per case.
- SC-002: pass, pass. Peak growth 377.3 and 514.5 MiB; settled growth 225.5 and 293.5 MiB; bound 624 MiB.
- SC-005 with `big/` (bound 8,550 ms): fail, pass. Run 1 had one first preview of 11,376 ms; the other first previews took 6,727 to 7,832 ms. Run 2 took 6,755 to 7,600 ms. Later previews took 2,219 to 2,590 ms.
- SC-005 with `/big` (bound 5,000 ms): fail, fail. First previews: medians 5,294 and 4,957 ms, maxima 9,836 and 5,486 ms. Later previews: 1,245 to 2,220 ms. The first preview without a directory-only pattern does not meet 5 s.
- SC-007: pass, pass. Medians in ms: Open submodule 788 and 431 against the normal open 790 and 369; parent button 861 and 484 against 948 and 382.
- SC-009 Delete: pass, pass. 25 and 32 probes; p95 40 and 64 ms; max 56 and 88 ms (the Enter).
- Controls, one run each: SC-002 bound 1 MiB, SC-005 per-pattern cost 0 ms, and SC-009 probe minimum 1,000 failed. SC-007 allowance 0 ms passed, because Open submodule was faster than the normal open in that run. SC-007 allowance -1,000 ms failed. Each file was restored with the same SHA-256.

**Read and preview speed of 2026-10-27 (T112).** The first SC-005 preview missed 5 s with `/big`. A CPU profile and the Git call timeline of the 100,000-entry fixture gave three causes. The logs are in local scratch.
- `fingerprintOf` gave the hasher 4 updates and 3 allocations for each field, 7 fields per index entry. A full read spent about 0.84 s there.
- The status parser `latin1` built its string one char per byte. A full read spent about 0.5 s there.
- The first preview ran `ls-files -z --stage -v` (6.4 MB) again. The status read had kept the same listing in the snapshot `indexEntries`. With a full read 380 ms before the preview, that listing waited about 2.2 s.
- Fix 1: the digest collects the same bytes in one 64 KiB buffer and gives the hasher few large updates. A test compares the digest with the old form on 6 entry sets, also above the buffer size.
- Fix 2: `latin1` uses `Buffer.toString("latin1")`. A test parses each of the 256 byte values in X.
- Fix 3: the base takes the snapshot `indexEntries` only when the raw index and shared index SHA-256 equal the snapshot `indexFingerprint` (001 contract §11 "Change polling"). Else, and for a WSL workspace, the listing runs. Control: with the listing always on, the no-listing test failed.
- Bun shell double, 4 rounds each, `main` e0d5799c against T112. Full read: 3,013 to 3,834 ms before, 1,561 to 1,730 ms after.
- First preview with a full read 380 ms before: 4,209 to 4,492 ms before, 2,631 to 2,850 ms after. Alone: 2,641 to 2,811 ms before, 1,630 to 1,966 ms after.
- Later previews did not change: 821 to 1,061 ms before, 853 to 1,111 ms after.
- Packaged, T112 build installed (service SHA-256 prefix ed70d55a), two runs, both cases passed in both runs.
- SC-005 with `big/` (bound 8,550 ms): first previews, medians 5,225 and 5,606 ms, maxima 5,614 and 6,065 ms. Later previews: medians 2,326 and 2,485 ms.
- SC-005 with `/big` (bound 5,000 ms): first previews, medians 2,941 and 3,288 ms, maxima 3,072 and 3,482 ms. Later previews: medians 1,266 and 1,418 ms.
- The T103 runs before T112 gave first-preview medians of 5,294 and 4,957 ms with `/big`.

*T108 packaged run, 2026-10-31.* Build of 3a7b5395 installed, tests from this checkout (local scratch `pkg-preview-1031b`). Warm, median of 10.
- Windows: 100 clean submodules 3,439.5 ms (bound 5,500 ms), 256 clean submodules 8,815.2 ms (bound 14,080 ms). Both pass.
- Control: with a bound of 1 ms per submodule, both cases failed.
- WSL Ubuntu-26.04, current route: 20 submodules 3,431 ms, 100 submodules 14,649 ms. `DEADLINE` states: 0 in 10 runs at each size.
- R18 "Cost" records the same times.

*T108 and T111 full run f013, run 2026-11-13/14.* Full run f013 ran on b4a70d35. The logs are in local scratch. The ORIGIN lines name the run checkout at b4a70d35.
- `bun run test:all` exited 0: 10,288 pass, 56 skip, 0 fail, 10,344 tests in 306 files. Each of the 33 `tests/windows` files ran as its own `bun test ./tests/windows/<file>` step.
- Installer SHA-256: 92c79f7a45a9970f5f6423efbf2586e39cd3a3915a95b853307c474c00d6946d. Installed app SHA-256: 5383f1f7577fa6181a22c1fc151a69ace61f5e13eba64cdd12512d2b88b9d5a9. The packaged ORIGIN lines name this app SHA-256.
- Step `s5-inspection-packaged` (`inspection-packaged.test.ts`) passed 11/0. Step `s5-inspection-perf` (`inspection-perf.test.ts`) passed 9/0.
- T108: 256 clean submodules, the Changes list to the last mark, median 8,586.4 ms (bound 14,080 ms).
- Three other steps failed: `s5-commit-menu-perf`, `s5-remote-delete-packaged`, and `s5-revert-perf`, one case each. These steps run other files and are not related to T108 and T111.

*T104 P0 and stage 1, 2026-11-16.* The logs are in local scratch.
- P0 packaged split of Q6, from the T104 P0 record of each process. The service grew 309.2 MiB at the peak. At the limit-text sample, it was 274.4 MiB. The renderer grew 75.5 MiB and the GPU process 13.3 MiB. `git.exe` used 35.8 MiB for a short time. The tree grew 379.9 MiB at the peak and 358.7 MiB at the limit-text sample. The bound is 624 MiB.
- In-process facts on the v0.1.2 code, 100,001-file commit: after the read, the service keeps about 11 MiB. That is `Listing.raw` (the raw `-z` bytes) and `Listing.offsets`. A later read parses its one record again.
- The peak is transient. `parseRawListing` built 100,001 entry objects: 47.0 MiB live, 493 bytes and 12 objects per entry. The reply `files` objects took 8.4 MiB. The frame encoding copied the 7.9 MB reply about three times. The collector chunks (11.2 MB) stayed alive until the read ended.
- Peak heapCapacity was 145 to 275 MiB. The mimalloc peak commit grew 190 to 290 MiB. This agrees with the packaged service peak of 309.2 MiB.
- Defect 1: a cut listing kept a subarray of the `take()` buffer. So the retained listing kept the whole buffer, up to STATUS_LISTING_BYTES (32 MiB).
- Defect 2: `entryOf` gave `path` and `oldPath` as subarrays of `Listing.raw`, and blame keeps the path in its target. So a blame kept the whole listing buffer after a new listing replaced it. arrayBuffers stayed at 10.7 MiB, against 0.1 MiB without the blame.
- Stage 1 (user decision 2026-11-16) changes only the service. `rawListingOffsets` checks the grammar in one pass and writes only the record offsets. `readCommitChanges` builds the reply entries one at a time and stops at the result bound.
- Stage 1 also fixes both defects. A cut listing keeps a copy of its kept bytes, and `entryOf` copies the record. The read drops its collector after `take()`. The contract does not change.
- Stage 1 equality: `tests/git/commit-changes-listing.test.ts` compares the reply, the entries, and the retained listing with the v0.1.2 parse and reply. The inputs are the fixture commits, seeded listings, damaged listings, the three cuts, and each prefix length.
- Stage 1 in-process record: `tests/git/commit-changes-memory.test.ts`, two runs on each code, the v0.1.2 code first. The live parse fell from 47.1 MiB to 0.4 MiB (0.8 MiB with extra memory). The 47.1 MiB is the control run with the v0.1.2 parse.
- heapCapacity right after the read fell from 234.2 to 234.7 MiB to 168.1 to 169.0 MiB. heapSize right after the read fell from 101.6 MiB to 56.7 MiB. The objects fell from 1.62 million to 0.45 million.
- After a forced collection, heapSize is 31.1 MiB in both, against 19.1 MiB before the read. The mimalloc peak commit grew 273.3 to 275.3 MiB with the v0.1.2 code. With stage 1, it grew 179.4 to 185.1 MiB.
- These in-process values include two costs of the test service: the schema parse of the result and the frame check. Both codes have the same costs.
- Packaged Q6 record of stage 1, 2026-11-17 (local scratch `v013-session/logs/S2.log`). Build: code `9fef4a7c`, installed exe SHA-256 prefix `ca72da37`, service prefix `9b7ea1db`.
- `inspection-perf.test.ts -t "Q6 SC-002"` gave 2 pass, 0 fail. The list showed 100,000 files and the limit text.
- Tree: before 810,053,632 bytes, peak growth 363.2 MiB, growth 277.9 MiB at the limit-text sample. The P0 record on v0.1.2 had 379.9 MiB at the peak.
- Service: peak growth 295.1 MiB, against 309.2 MiB in P0. Renderer: peak growth 86.4 MiB. GPU process: peak growth 5.1 MiB.
- `git.exe` showed in 1 of 5 samples, with 21.9 MiB.
- Samples after the limit text, growth in MiB (tree, service, renderer): 754 ms: 277.9, 187.1, 86.3. 15,000 ms: 264.2, 183.1, 75.9.
- 30,001 ms: 194.9, 184.7, 3.5. 60,000 ms: 142.0, 142.6, -4.2.
- The renderer growth fell to 3.5 MiB at 30 s. The service growth stayed near 185 MiB up to 30 s and fell to 142.6 MiB at 60 s.
- The `git diff-tree` of the 100,001-file commit had a peak commit of 38.3 MiB (40,198,144 bytes) in its own Job. The Job peak was 41,705,472 bytes, with 2 processes and exit 0.
- Decision of 2026-11-17 (user, constitution VII): v0.1.3 ships with stage 1 only. Stage 2 moves to v0.1.4 (tasks.md T125).
- In the same decision, the user chose the SC-002 bound of 427 MiB. That is the 363.2 MiB peak growth plus 64 MiB, rounded down to whole MiB. It replaces 624 MiB.
- SC-002 calibration, 2026-11-18. The user rule of 2026-11-17: run Q6 five times on this build after f015.
- The new bound is the highest peak growth of all runs on this code plus 64 MiB, rounded up.
- Build: v0.1.3, installed exe SHA-256 prefix `9ed79992`, product code of `e2fa367a`.
- Logs: local scratch v013-rerun/calib/run<n>.log and local scratch f015-full/logs/s5-inspection-perf.log.

| Run | Tree peak growth (MiB) | Service peak growth (MiB) | Renderer peak growth (MiB) |
|---|---|---|---|
| S2 session, 2026-11-17 | 363.2 | 295.1 | 86.4 |
| f015 full run | 475.7 | 378.9 | 86.4 |
| Calibration run 1 | 435.7 | 378.3 | 95.8 |
| Calibration run 2 | 511.7 | 293.1 | 235.8 |
| Calibration run 3 | 463.7 | 298.6 | 238.1 |
| Calibration run 4 | 506.9 | 323.9 | 233.2 |
| Calibration run 5 | 285.7 | 226.7 | 94.5 |

- Run 5 started with the renderer at 311 MB, against about 162 MB in the other runs. So run 5 is not like-for-like, but it counts as a run.
- The `git diff-tree` peak was 38.2 to 38.3 MiB in each run.
- The highest tree peak growth is 511.7 MiB. 511.7 + 64 = 575.7 MiB, rounded up to 576 MiB.
- The bound of 576 MiB replaces the bound of 427 MiB of 2026-11-17. That bound came from one run and did not include the known variance.
- The packaged service peak of v0.1.3 is not measurably lower than the 309.2 MiB of v0.1.2 (P0).
- Stage 1 cut the in-process parse work. But the packaged service peak varies from 226.7 to 378.9 MiB across these runs.
- Rerun R2, 2026-11-18 (local scratch `v013-rerun/R/R2.log`): `inspection-perf.test.ts` at 9a88708d, with the 576 MiB bound.
- R2 used the f015 build: installed exe `9ed79992…`, product code of `e2fa367a`. Every `ORIGIN` line names the checkout under test.
- R2 result: 10 pass, 1 skip, 0 fail. The skip is the T061 capture case, capability `live-input`.
- R2 Q6: tree peak growth 232.7 MiB, bound 576 MiB, 100,000 files shown. The settled growth was 146.3 MiB.
- Each recorded Q6 growth on this code is below 576 MiB. Only R2 asserts that bound.
- f015 green counts of the stage 1 files (pass, skip, fail): `tests/git/commit-changes-listing.test.ts` 9, 0, 0. `tests/git/commit-changes-memory.test.ts` 2, 0, 0.
- T104 (f015 record alone, 2026-11-18): the f015 record is on `e2fa367a`, so the older-build rule (tasks.md:43) applies.
- `git diff --quiet e2fa367a <tick commit> -- src src-tauri tests scripts package.json bun.lock` exits 1. Three test files changed.
- The files are `tests/git/fixture-root.ts`, `tests/windows/commit-menu-perf.test.ts`, and `tests/windows/inspection-perf.test.ts`.
- R2 meets the rule, but no `bun run test:all` and no full `tests/windows` set ran on the tick build.
- Same-tree record, 2026-11-18 (local scratch `v013-sametree`). Code `9a88708d` in the l7 worktree. Every `ORIGIN` line names that worktree.
- `git diff --quiet 9a88708d 36b3bec0 -- src src-tauri tests scripts package.json bun.lock` exits 0.
- `36b3bec0` is the head of branch `v0.1.3` before the tick commit. The tick commit changes only `specs/`.
- `git diff --quiet e2fa367a 9a88708d -- src src-tauri package.json bun.lock` exits 0. So the f015 installer holds the product code of the tick tree.
- `bun run typecheck` exited 0.
- `t104.log`: `bun test` of 7 files gave 160 pass, 0 fail.
- The files are `tests/git/commit-changes.test.ts`, `commit-changes-listing.test.ts`, `commit-changes-memory.test.ts`, `history-diff-facts.test.ts`, `history-diff-cache.test.ts`, and `blame.test.ts`. The seventh is `tests/contracts/diff-parser.test.ts`.
- `bun run test:fast` exited 1. Parallel group: 7,143 pass, 38 skip, 2 fail. Serial group: 109 pass, 0 fail.
- The 2 fails are Bun timeouts at 5,000 ms in `tests/contracts/hunk-controls.test.tsx` and `tests/contracts/network-sites.test.ts`.
- Alone, the two files gave 26 pass and 0 fail. 004 research.md R34 "Same-tree record" names the cases. 001 T421 holds the fix.
- Packaged Q6: R2 above ran at `9a88708d` on the f015 installer, with tree peak growth 232.7 MiB against 576 MiB.
- Q6 ran seven times on the f015 package: the f015 step, five calibration runs, and R2. Each growth is below 576 MiB.
- Only R2 asserts the 576 MiB bound. So one run, not two, asserts the bound that the task row names.
- T104 (ticked, 2026-11-18): stage 1 holds on the tick tree. User decision 2026-11-18: the f015 test:all and this same-tree record count for this tick. The user waives the exact-tree test:all clause for T104 only.
- Gap: no `bun run test:all` and no full `tests/windows` set ran on the tick tree.
- T125 holds stage 2: the renderer paging and the 64 MiB restore. Both stay unverified.

*T104 stage 2 design (T125), 2026-11-16.* The Plan agent wrote this design on 2026-11-16. The full record is in local scratch.
- Design A follows the feature 002 History window model. The service keeps the listing and a compact row model.
- The row model holds the tree order in a `Uint32Array`, a byte-range comparator, and the folder table.
- It also holds the rows for each layout, set of collapsed folders, and filter.
- The renderer keeps a page cache. The file tree reads `rowCount` and the row at an index.
- `fileId` stays the ordinal of the Git record.
- Design B lowers the list bound, for example to 10,000 files. It changes FR-012 and needs a user decision.
- Design C pages only the transfer. The plan rejects it.
- Contract outline: the `readCommitChanges` payload adds `layout` and `filter`, with `filter` up to FILTER_TEXT_BYTES.
- Its result drops `files`. It adds `count`, `first`, `rowCount`, and `rows`, with at most 128 rows in the first window.
- A new read `readCommitRows` takes `changesId`, `layout`, `filter`, `collapsed`, `at`, and `count`. `collapsed` holds folder IDs.
- `at` is `{row}` or `{fileId}`. `count` is 1 to 512.
- The result holds `changesId`, `rowCount`, `target` (`found` or `none`), `start`, and `rows`.
- `readCommitRows` takes no slot and starts no Git process. It refuses with `UNKNOWN_TARGET` or `INVALID_REQUEST`.
- One reply holds at most 512 rows and at most 8 MiB.
- The contract change touches Δ1, Δ2, Δ5, Δ8, and Δ10, data-model §1 and §14, and a new data-model §18.
- Model: feature 002 `readHistoryRows` takes `at` and `count` 1 to 512. Its renderer keeps an LRU cache of 128-row pages.
- That renderer keeps one read in flight and shows "Loading…" for a row without data.
- Step P1 updates the documents.
- Step P2 builds the shared order in `src/contracts/tree-order.ts` and the row model in a new `src/git-service/commit-rows.ts`.
- Step P3 changes the service, the contract, the session, and the shell. Step P4 changes the renderer.
- Step P5 removes `files` and adds a packaged keyboard case and the controls.
- Step P5 also sets the SC-002 bound that the user chooses after the Q6 measurement.
- Agents: implementer-xhigh for P2 and P3, frontend-implementer for P4, implementer and then scout for P5.
- Size: about 2,000 lines and about 15 test files.
- Main risk: the memory of `git.exe` can make a 64 MiB bound unreachable.
- Open decisions: U3 (the reuse of "Loading…"), U4 (the filter in JSC), and the renderer cache size.

**Recycle Bin evidence status, 2026-12-20.** The Recycle Bin cases are unverified on every release, v0.1.0 to v0.1.8. They are the ignored cargo tests of `src-tauri/src/file_delete.rs` and the T012 cases of `tests/windows/delete-facts.test.ts`. The T027 part B run that holds them has no record. Part A ran on 2026-10-22. The Commit view Delete (Recycle Bin and permanent delete) ships since v0.1.0 without this evidence.

- The 0.1.8 gate G3 (freeze #4 31bb570b, 2026-12-18) gave `delete-facts.test.ts` 3 pass, 0 fail, 0 skip. Its case "N1 to N11 and N3b" only prints `unverified` lines (`delete-facts.test.ts:173-185`). So this run is no Recycle Bin evidence.
- T027 part B, T012 to T015, T047, T058, T063, and T064: Target 0.1.9 (user decision 2026-12-20). plan.md Constitution Check VI states the Recycle Bin result as not verified.

**0.1.8 release gate (T105, SC-009), 2026-12-17 to 2026-12-19.** Source: local scratch `v018-gate`, folders `g3-6660f454` (freeze #3), `g3`, and `g4` (freeze #4).

- Freeze #3 6660f454, G3 2026-12-17: `inspection-packaged.test.ts` gave 11 pass, 1 fail, 1 skip. The red case was the 012 T088 case: "page exception: SyntaxError: Unexpected token '??'" from `Runtime.evaluate` (`tests/windows/cdp.ts:319`).
- In the 0.1.8 gate runs, the first diff of the packaged T105 case opened scrolled to the end once in 4 runs (tasks.md T105 note of 2026-12-18). Commit e0bb7500 makes `PatchView` wait for the Pierre worker pool (`PoolReady`). The cause is not proven.
- Freeze #4 31bb570b, app copy `arbareto.exe` SHA-256 e9c7500d…, G3 2026-12-18: `inspection-packaged.test.ts` gave 12 pass, 0 fail, 1 skip. The skip is FR-028 N2 (no volume without a Recycle Bin). The T088, T090, T093, and T105 cases passed. One green run does not prove the T105 cause.
- G4 (2026-12-18 and 2026-12-19): `inspection-perf.test.ts` gave 9 pass, 1 fail, 1 skip, as at the 0.1.7 gate. Q32 failed only at "SC-009 the permanent Delete of 1,000 files": p95 272 ms against 100 ms, max 312 ms against 500 ms. 001 T425 (WebView2 158) waives this miss.
- The Q32 case threw at that window. So the 100,000-row sort step after it did not run. That step is the Untracked-section open, one input of 004 SC-007. SC-009 for the sort step is unverified on 0.1.8. The waiver covers the Delete window only.

- Rule 6 (orchestrator default 2026-12-20): a post-release review reads the v0.1.7..v0.1.8 diff of the feature's files in `src` and `src-tauri`. The review task is ticked only when the reviewers read the whole shipped scope of the feature. Otherwise the task names the unread parts and stays open with Target 0.1.9.

**Post-release review, 2026-12-20.** orchestrator default 2026-12-20, rule 6. Scope: v0.1.7..v0.1.8, `src` and `src-tauri`. The 005 part is the late commit e0bb7500: `PatchView.tsx` `PoolReady` (T105) and `CommitChanges.tsx`. Verdict: SHIP. Counts of the whole report: must-fix 0, should-fix 1, nit 0, suspicions 2.

- One suspicion is in a 005 path: `PoolReady` can call `pool.initialize()` while the Pierre provider starts its own initialize. T139 holds it.
- Verify-fixed of the early 2026-12-10 review: none for 005. The early review 026.md covers feature 026 only. Report in local scratch review-0118/026-late.md.
- T140 stays open. The reviewer did not read the whole 005 scope of v0.1.7..v0.1.8.
- 2026-12-27, Recycle Bin and permanent delete, T027 part B, Windows Sandbox. The five Recycle Bin tests of `file_delete.rs` gave 5 pass, 0 fail (run 20261227-034434). They print `OBSERVATION T012: N1 recycledPath is a file system path in $Recycle.Bin: true`. For N9, the names `x.` and `x ` each stay (`Kept`). They cover N1, N3 with a junction, N4, N9, and N11.
- 2026-12-27, Packaged permanent delete, app copy `930f68e9c7a9…` of d6f5d709, tests of 5c9ec27d: 1 pass (run 20261227-032740). A folder with a nested repository is refused. Cancel changes nothing. Only the selected file goes, and a file that changed after the review stays. The Q12 case shows the Recycle Bin result in the package.
- 2026-12-27, N5 and N7 have cases in `delete-facts.test.ts`. N6 and N10 have cargo tests. Not verified: a volume without a Recycle Bin (N2 and N3b), and the folder reveal (N8). The guest has no such volume, and its shell runs as another user. N3 with a folder symbolic link has no Recycle Bin record.
- 2026-12-27, Review of the 0.1.8 code (T140). Read as code at b8182a0e on 2026-12-27, together with the parts that the earlier reviews left open. No finding is new in 0.1.9. Older findings for the next version: a slow open drops the text of the ignore editor. Edit .gitignore opens behind a panel. A save of the ignore editor marks old text as saved.

## Plan review 2026-10-21

The independent plan review of 2026-10-21 found no Critical issue and three High issues in the Delete design. First, the `PreDeleteItem` check compares the held handle with itself and must compare the identity of `psiItem` instead. Second, the WSL `delete` and `replace` modes act by full path and must hold each folder through `chdir` with a device and inode check. Third, the held folder handles block the deepest-first folder removal. The review also found that a folder on the path can become a junction after it is emptied, so the FR-031 limit must name that case too. In the ignore preview, the `--no-index` self-check cannot agree with the shadow for a skip-worktree `.gitignore`. The fix is a typed limit or a self-check against the index-aware listings. The 2 MiB request bound needs base64 text, and the single-file patch read must keep only sections whose paths match exactly. The rest of the method is exact for the report cases, and it runs no repository program before trust approval. The blame and History diff commands are correct apart from two small fixes: `--inter-hunk-context=0` for the line map, and `config --type=path` for the ignore list.

This pass changed: the `PreDeleteItem` compare of `psiItem` (D7, N9); the WSL folder walk with `chdir` and `stat(".")` (D7, D10, Δ11); the folder removal through the held `DELETE` handles with the `a/b/c` cargo test (D7); the junction case in FR-031 and in the contract gaps; the self-check against the index-aware listings RI and RT, which keeps the skip-worktree blob step (D9, F11, F19); the base64 editor text and the 2 MiB bound (D1, O-6, Δ5); the exact section filter of `readCommitFile` (D3, Q4); the `long-path` refusal of plain Delete (D6, N10); N3b and N11; `-c core.longpaths=true` for the shadow, without the `long-path` preview limit (D9, F15); `config get --all --type=path` and `--inter-hunk-context=0` (D12); the exact shadow folder; the R path order; `sharing-violation`; the `name-case` open by the volume case rule (D9); the `fileReplace` rename window in the contract gaps; Save during an unfinished operation and with conflicts (spec FR-046, D10, Δ3); the decided open items O-1 to O-8. It added O-9 for the `blame.ignoreRevsFile` reset rule and corrected F10: a nested repository expands to the one record `x/`. The 004 contract already holds `ignore-not-regular` and `ignore-size` (004 contracts/operations.md:271), so Δ9 keeps them and drops only `not-regular`.

## R18 Submodule change preview and local-edit marks (user decisions of 2026-10-30 and 2026-10-31)

**Sources**: the approved mockup boards "Commit view: submodule selected" and "History: submodule change" (local scratch, sample data, approved 2026-10-31); the investigator report of 2026-10-30 (local scratch); the Git documentation; repository code at main f3ebb833, read through CodeGraph.

**User decisions**

- 2026-10-30: a selected submodule row shows what the change holds, not the limitation text. This applies in the Commit view and in History (spec FR-069 to FR-074).
- 2026-10-31: a submodule with local edits and an unchanged commit also shows in Changes, with the mark "modified content" (spec FR-075). This changes 001 FR-007.
- 2026-10-31: both designs ship in v0.1.0. The mockup texts are approved, also the ones that the boards marked as proposed.

**Code today (main f3ebb833)**

- The diff area shows `LIMITATION_TEXT.submodule` "This entry is a submodule or a nested repository." (`src/frontend/changes/limitation-text.ts:17`).
- History shows "Submodule commit <old> → <new>." for a gitlink row (`src/frontend/history/CommitChanges.tsx`, investigator report).
- `statusArgs` passes `--ignore-submodules=dirty` (`src/git-service/commands.ts:75-78`). The parser accepts `<sub>` as `N...` or `S[C.][M.][U.]` (`src/git-service/status-parser.ts:161`). With `dirty`, `<m>` and `<u>` are always `.`.

**Git facts (doc)**

- git-status(1) "Changed Tracked Entries": `<sub>` is `S<c><m><u>` for a submodule. `<c>` is `C` when the commit changed, `<m>` is `M` when it has tracked changes, and `<u>` is `U` when it has untracked changes.
- git-status(1) `--ignore-submodules=<when>`: `none` reports a submodule as modified for untracked content, modified content, or a moved HEAD. `dirty` ignores all changes to the work tree of submodules and reports only commit changes.
- git-cat-file(1) `-e`: exit zero when the object exists and is valid. Otherwise the exit is non-zero. `<oid>^{commit}` (gitrevisions(7)) also requires a commit.
- git-rev-list(1) `--count` with `--left-right`: Git prints the left and the right count, separated by a tab. For `<old>...<new>`, left counts the commits only in `<old>` (removed) and right the commits only in `<new>` (new).
- git-log(1) `-z`: NUL separates the commits. `--format=%H%x00%s` gives the full ID, NUL, and the subject. `--max-count=50` bounds the list. `--no-show-signature` overrides `log.showSignature`, so no signature program runs.

**Safety facts (001 research R5, probe of 2026-09-29)**

- Without `--ignore-submodules=dirty`, `status --porcelain=v2` started `git status --porcelain=2` inside each submodule. That child ran the submodule's own `core.fsmonitor` and clean filter. The parent trust listing cannot see submodule configuration (001 `contracts/operations.md` §7, "Status and diff reads pass `--ignore-submodules=dirty`").
- So the parent status keeps `--ignore-submodules=dirty`. The local-edit marks come from a separate read per submodule, behind a check of that submodule's own configuration (contract `readSubmoduleWork`). This is the "documented equivalent" of `none`: the same `<m>` and `<u>` meaning, from the submodule's own status, with a gate the parent cannot give.
- `rev-parse --verify -q HEAD`, `cat-file -e`, `rev-list --count`, and `log` without a pathspec load no index and run no filter (source reasoning, R13 pattern). T106 verifies each with a `core.fsmonitor` and a clean filter canary in the submodule.

**Rejected**

- Parse `diff --submodule=log` output. Its lines are English text ("Submodule <path> <a>..<b>:", "(new commits)"), not a machine format.
- Pass `--ignore-submodules=none` to the parent status. Git then runs submodule programs that no gate covers (above).
- Pass `-c core.fsmonitor=false` to the parent status. Command-scope entries reach the submodule children, but a clean filter driver name comes from submodule attributes. No fixed `-c` list covers every driver.

**Cost**

- The marks cost one `config list` and one `status` per initialized submodule and refresh. The 001 T192 record gives a `config list` median wall of 48 ms to 62 ms on Windows. The status of a clean submodule depends on its size. The read runs after `readWorkspace` and does not delay the list (plan D19).
- Bound: at most 256 submodules per read (`SUBMODULE_WORK_TARGETS`) and 8 at the same time (orchestrator decision 2026-10-31, below). The 256 was equal to the 001 §5 submodule review bound. Since feature 004 (2026-11-04), it is an own value, and the review bound is 1,024. Each status ends once it shows one tracked record and one untracked record. T108 measures the cost on fixtures with 100 and 256 initialized submodules. SC-012 holds the budget of 55 ms per submodule on Windows ("Packaged cost" below).
- T108 record of 2026-10-31, in-process service with the shell test double, warm, median of 10 (`tests/git/submodule-change.test.ts`, `tests/wsl/inspection-wsl.test.ts`). Evidence runs: set `ARBARETO_EVIDENCE_RUNS=1`. Each target runs three Git processes: `rev-parse --show-toplevel`, `config list`, and `status`.
  - Windows, Git 2.56.0.windows.2: 100 clean submodules 4,540 ms (min 4,388, max 4,570). 256 clean submodules 11,317 ms (min 11,192, max 11,588). Each process takes 60 ms to 63 ms on average.
  - Windows after the review fixes of 2026-10-31 (the location check and `config list` run side by side, and only the status program keys go to the trust check): 100 clean submodules 3,905 ms (min 3,683, max 4,032), 256 clean submodules 9,651 ms (min 9,605, max 11,542). An earlier run of the same code gave 3,575 ms and 9,702 ms. Each process takes 65 ms to 73 ms on average.
  - WSL Ubuntu-26.04, Git 2.55: 100 clean submodules reach the 30 s read deadline (median 30,174 ms). 84 to 88 of 102 targets give a state, and the rest give `failed` with DEADLINE.
  - A budget of 2 s for 100 submodules does not hold on either route.
  - T108 packaged record of 2026-10-31 on 3a7b5395 (local scratch `pkg-preview-1031b`), warm, median of 10. Windows: 100 clean submodules 3,439.5 ms (bound 5,500), 256 clean submodules 8,815.2 ms (bound 14,080). The control with a bound of 1 ms per submodule failed both cases. WSL Ubuntu-26.04, current route: 20 submodules 3,431 ms (min 3,305, max 3,642), 100 submodules 14,649 ms (min 14,350, max 14,917). No run gave a `DEADLINE` state (0 in 10 runs at each size).
- Speed study of 2026-10-31 (investigator, local scratch `sc012-speed`). Harness without the service and IPC, Windows, warm, median, 3 Git processes per target:

  | Submodules | 1 at a time | 4 at a time | 8 at a time | 16 at a time |
  | --- | --- | --- | --- | --- |
  | 100 | 11,631 ms (measured) | 4,509 ms (measured) | 3,962 ms (measured) | 4,007 ms (measured) |
  | 256 | not run | 12,057 ms (measured) | 8,836 to 10,552 ms (a test run started during it) | 7,543 to 10,624 ms (a test run started during it) |

  - The cost is Git process starts, not Git work. The three processes are `rev-parse --show-toplevel`, `config list --show-scope --show-origin -z`, and `status --porcelain=v2 -z --untracked-files=normal --ignore-submodules=dirty`.
  - Windows has a floor of about 13 ms per process from 8 at a time (measured). So 2 s for 100 submodules (300 processes) cannot hold. 8 at a time is 12% faster than 4 at 100 submodules. 16 adds nothing.
  - WSL Ubuntu-26.04, 2 submodules (indicative): 168 ms per Git process through the wrapper, mostly the `wsl.exe` start. A fixed two-phase loop script takes 321 ms against 1,009 ms for the current route.
  - Status does not stop early: Git collects the whole status before it prints the first record (Git builtin/commit.c:1655 collect, :1663 print). The stop after one tracked and one untracked record saves only output, not Git work.
  - No cheap authoritative "changed?" signal exists for a submodule. A stat or mtime check would be a heuristic, so the read runs the full status for each target.
  - Git Extensions (GPL-3.0, ideas only, commit d77a4f07): the parent status runs without `--ignore-submodules`, so submodule fsmonitor and filter programs run. Then one `git diff` runs per changed submodule, one at a time, in the background, at most every 15 s. It parses the English "-dirty" text. Arbareto takes none of these steps.
- Orchestrator decisions of 2026-10-31, from this study: 8 at the same time (`SUBMODULE_WORK_PARALLEL`). SC-012 on Windows: at most 45 ms per clean submodule (39.6 ms measured at 8 at a time, plus a margin), so 4.5 s for 100 and 11.5 s for 256. The "Packaged cost" decision below replaces this value. WSL keeps the current route in v0.1.0 with no budget, and a target past the 30 s deadline gives `failed` with `DEADLINE`. After the release, T114 gives pages of 16 (the 16 targets of page 0 cost about 0.78 s, estimated as 16 × 48.9 ms from "Packaged cost" below, as plan.md D19 "First mark" states), and T115 adds the WSL script `submoduleWork`.

**Packaged cost (investigator reports of 2026-10-31, local scratch `inv-perf-1031` and `inv-pkg-1031`)**

- Marks, Windows, per clean submodule at 8 at the same time: a raw spawn harness of the three Git processes takes 31 ms to 33 ms (measured). The in-process service adds at most 2 ms (measured). The packaged build takes about 48 ms, and its worst median was 48.9 ms (measured).
- So about 15 ms per submodule comes from outside the service: the shell process path or the frame channel. That is about 5 ms per Git process. The cause is not split yet. T116 splits it.
- Preview before the speed fix: 7 serial steps. These are the read gate, the file facts, `kindOf`, check 5 `--show-toplevel`, the two `cat-file -e`, `rev-list`, and the two `log`. The in-process service took a median of 291.5 ms for 20 runs (measured).
- Some runs stall in one process for about 120 ms (measured: 413.8 ms and 420.2 ms against a median of 291.5 ms). The cause is unknown. T116 splits it.
- Speed fix of 2026-10-31 (plan.md D19 "Order"): 4 serial steps. `kindOf` runs beside check 5. `rev-list` and the two `log` run together. The two `cat-file -e` run only after a failed `rev-list`, so `missing` still comes only from their exit code. Each check and its order stay.
- Orchestrator decisions of 2026-10-31, from these measurements: the marks budget is 55 ms per clean submodule on Windows (5.5 s for 100, 14.08 s for 256). The user approved this budget on 2026-11-13. The first preview budget was 350 ms. The rerun below replaces it.
- Packaged rerun on 3a7b5395, 2026-10-31 (local scratch `pkg-preview-1031b`), warm, median of 10. History preview 345.4 ms, Changes preview 376.1 ms. The runs fall into two groups: about 215 ms to 250 ms and about 330 ms to 384 ms, with one first run of 669 ms. The gap matches the stall of about 120 ms in one Git process (above). Orchestrator decision 2026-10-31: the preview budget is 400 ms, the worst packaged median of 376.1 ms plus a margin. It replaces 350 ms. The user approved these budgets on 2026-11-13. T116 splits the stall after the v0.1.0 release.
- T111 packaged rerun on 35a130d1 against the package of 3a7b5395, 2026-10-31 (local scratch `pkg-preview-1031c`), warm, median of 10. Changes preview 287.3 ms, History preview 214.6 ms, budget 400 ms. Both cases pass. The control with a budget of 1 ms failed both cases on the time bound.
- T124 packaged controls, 2026-11-16 (local scratch `v012-controls-f014`). Base: code `2d109fff` of full run f014 (the v0.1.2 full run, 2026-11-15 to 2026-11-16), installer SHA-256 `065fedd6bf2b76387adfd0e2db0ed81c4c1f8572c5e6cc78d1457e616d09981f`, installed exe SHA-256 `478ac4cc1fedacdebe82be4fcdbfba03be719b1fcd0e36b0b17b59bd88ac225e`. Each control ran `inspection-perf.test.ts -t "with 100 initialized clean submodules"` from a clean `2d109fff` checkout.
  - Control 1 (`t124-1`): `FIRST_MARK_MS = 1`, a test-only change, on the installed f014 exe. Result: 0 pass, 1 fail, at the `toEqual` of `inspection-perf.test.ts:909` with `"first": false`. First-mark median 520.8 ms (bound 1 ms). Last-mark median 3,298.3 ms (bound 5,500 ms).
  - Control 2 (`t124-2`): the T123 mutation "show the marks only at the end of the cycle". It needs a rebuilt package. Installed exe SHA-256 `d6633f1406f4971a451eef44f9ee52d32b9694cd68d446aedc79e063961f2243`. Result: 0 pass, 1 fail, at the same `toEqual` with `"first": false`. First-mark median 3,306.3 ms (bound 1,000 ms). Last-mark median 3,306.3 ms (bound 5,500 ms). The run then installed the f014 package again, and its exe hash matched.
  - Control `T124_WAIT_POLL` (`t124-wait-poll`, 2026-11-16, local scratch `v012-dom-controls`): `T124_WAIT_POLL=1` plus a test patch that drops the second exception (`inspection-perf.test.ts:840`). It ran from a clean `2d109fff` checkout on the installed f014 exe. The exe hash was `478ac4cc…` before and after the run. Result: 0 pass, 1 fail on the first run. Red line: `error: a read still runs or the marks cycle did not end after 60000 ms at idle (inspection-perf.test.ts:845:47)`. No green run with `T124_WAIT_POLL=1` and without the patch is recorded.
- T124 f014 record (installed exe `478ac4cc…`, local scratch `f014-full`): `tests/windows/inspection-perf.test.ts` gave 9 pass, 1 skip, 0 fail. The skip is the T061 capture case, class `live-input`. Medians of 10 runs:
  - 100 submodules: first mark 521.7 ms (bound `FIRST_MARK_MS` 1,000 ms), last mark 3,346.0 ms (bound 5,500 ms).
  - 256 submodules: first mark 533.4 ms (recorded only), last mark 8,488.1 ms (bound 14,080 ms).
- T124 (ticked): the green record and the three controls ran on code `2d109fff`. The tick commit changes only `specs/`. So `git diff --quiet 2d109fff <tick commit> -- src src-tauri tests scripts package.json bun.lock` exits 0 (tasks.md:43). Control 1 and `T124_WAIT_POLL` ran on the f014 installer. The f014 `tests/windows` steps cover every file of `tests/windows`, and each step exited 0.
- T115 WSL record, 2026-11-17 (local scratch `v013-session/logs/S4a.log`). Code `9fef4a7c` with the T115 script route, `Ubuntu-26.04`, Git 2.55.0.
  - `tests/wsl/inspection-wsl.test.ts -t "T115|T108 SC-012|T111"` ran alone: 5 pass, 42 filtered out, 0 fail. Evidence runs: set `ARBARETO_EVIDENCE_RUNS=1`.
  - T108 SC-012, 20 submodules: median 2,825 ms (min 2,776 ms, max 2,893 ms). 100 submodules: median 11,261 ms (min 11,174 ms, max 11,349 ms).
  - `DEADLINE` states: 0 in 10 runs at each size.
  - The case runs the service in process with the shell test double, not the package.
  - The f014 run on `2d109fff` used the route before T115. f014 ran these cases inside `bun run test:all`, not alone.
  - f014, 20 submodules: median 3,904 ms (min 3,810 ms, max 4,076 ms).
  - f014, 100 submodules: median 17,080 ms (min 16,778 ms, max 17,359 ms).
  - The script route took 28% less time at 20 submodules and 34% less at 100.
  - The S4a log prints no case names. The JUnit report of the next full run gives the per-case proof of the T115 (A) and (B) cases.
- T115 JUnit record, full run f015 on code `e2fa367a` (007 research.md R7 "v0.1.3 records"). Source: `serial.xml` of the f015 `test:all` run, in the temp folder `arbareto-test-run-d1944422-fde6-4168-bd6d-e739d6193e03`.
  - `tests/wsl/inspection-wsl.test.ts` in `Ubuntu-26.04`: 46 pass, 1 skip, 0 fail. The skip is F15, class `windows-path-rules`.
  - Case (A) passed in 13.0 s. Its name starts "T115 (A) FR-076: the submoduleWork script route gives the states …".
  - Case (B) passed in 11.8 s. Its name starts "T115 (B) FR-076: 33 gitlinks give 3 pages …".
  - Every `ORIGIN` line of f015 named the checkout under test.
  - T115 (f015 record alone, 2026-11-18): the JUnit proof of (A) and (B) holds. The older-build rule (tasks.md:43) blocked the tick.
  - `git diff --quiet e2fa367a <tick commit> -- src src-tauri tests scripts package.json bun.lock` exits 1. See the T104 record above.
- T115 same-tree record, 2026-11-18 (local scratch `v013-sametree`). Code `9a88708d` in the l7 worktree.
  - The diff check, the type check, and `test:fast` are in R17 "T104 P0 and stage 1", same-tree record.
  - `t115-unit.log`: `tests/git/submodule-change.test.ts` and `tests/contracts/native-runner.test.ts` gave 123 pass, 0 fail.
  - `t115-wsl.log`: `tests/wsl/inspection-wsl.test.ts` in `Ubuntu-26.04` gave 4 pass, 43 filtered out, 0 fail.
  - The dispatch names the filtered cases: T115 (A), T115 (B), T111, and FR-071/074/076. The log prints no case names.
  - Every `ORIGIN` line names the l7 worktree.
  - T115 (ticked, 2026-11-18): the 4 filtered cases passed on the tick tree. The f015 JUnit record is the per-case proof of (A) and (B).
  - User decision 2026-11-18: the f015 test:all and this same-tree record count for this tick. The user waives the exact-tree test:all clause for T115 only. Gap: no `bun run test:all` ran on the tick tree.
- Reviewer finding MEDIUM 1 of the v0.1.3 review: `scriptWork` rethrows a non-`Stop` error without an abort.
  - The other trust workers then keep running. User decision of 2026-11-18: v0.1.3 ships as tested. T127 holds the fix, target v0.1.4.
- T127 record, v0.1.4 full run f016 on code `26c75a01`, 2026-11-22 (007 research.md R7 "v0.1.4 records").
  - Installer SHA-256 `7d788ec1…`, installed exe `0c201258…`. The logs are in local scratch `f016-full`.
  - Commit ee53b6cc holds the fix in `src/git-service/submodule-change.ts` and the case in `tests/git/submodule-change.test.ts`.
  - `s4-test-all` was green: 1,050 pass, 0 fail by the driver count. This record holds no per-file counts.
  - Every `ORIGIN` line of f016 named the checkout under test.
  - T127 (ticked, 2026-11-22): the green `s4-test-all` step of f016 holds the T127 case.
  - The tick commit changes only `specs/` and `CHANGELOG.md`. So the older-build rule (tasks.md:43) holds with `26c75a01`.
  - Two `tests/windows` steps of f016 were red. The user decisions of 2026-11-22 accept f016 (007 R7).
- T126 record, 2026-11-23 (local scratch `t126`). Base `ffa548dd` with the uncommitted T126 change in the l9 worktree.
  - Cause: `locatedFact` gave `false` for a capped check 5 output, because `lineOf` gives a null line. So `readSubmoduleChange` gave `not-initialized` or `not-located`, and `submoduleHead` gave `submodule-not-located`.
  - Fix: `locatedFact` gives `OUTPUT_LIMIT` for a capped check 5 output. `readSubmoduleWork` (Windows route) now uses the same function. So all three reads share one rule.
  - Basis: contract Δ3 "WSL route" (check 5 above 64 KiB gives `OUTPUT_LIMIT`), 001 contract §5 "Diagnostic bytes retained", and the constitution "no heuristics".
  - Tests: two stub-runner cases in `tests/git/submodule-change.test.ts`, one for `readSubmoduleChange` (moved and not moved) and one for `submoduleHead`. Each case runs the Windows and the WSL workspace route. A check 5 output of 64 KiB + 2 bytes forces the cap.
  - Red on the base code: 0 pass, 2 fail. `readSubmoduleChange` gave `succeeded` with `not-initialized`. `submoduleHead` gave `{refused: "submodule-not-located"}`.
  - Control (fix removed, tests kept): 17 pass, 3 fail in the filtered T115 and T126 stub cases. The fails are both T126 cases and the T115 Windows-route case, which now uses the same function.
  - Green, Windows route: `tests/git/submodule-change.test.ts` 54 pass, 0 fail.
  - Green, `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: the same file gave 54 pass, 0 fail. The file reads no WSL distro. Its WSL route is the stub WSL workspace, so this run equals the Windows run.
  - Other `tests/git/submodule*` files on the Windows route: lifecycle 13 pass, 3 skip (T224, capability `ssh-server`); notice 7; open 6; outcome 36; plan 4; reconcile 18; remote 24; review 128; scope 24; update 97. No file failed.
  - `bun run typecheck` and `bun run export:schemas --check` exited 0. `tests/contracts/groups.test.ts` gave 1 pass, 0 fail.
  - Every `ORIGIN` line named the l9 worktree, for example `ORIGIN <l9>\src\git-service\submodule-change.ts`.
  - Contract: `operations.md` `readSubmoduleChange` "Location" and "Errors", the moved-gitlink "Facts", and plan.md D20 rule 2 now state that a check 5 output above 64 KiB gives `OUTPUT_LIMIT`.
  - Capped `rev-parse --verify -q HEAD` output: no change. Contract `readSubmoduleChange` and plan.md D20 rule 2 step 5 map every other result to `GIT_FAILED`. The code gives `GIT_FAILED`. An `OUTPUT_LIMIT` there needs a contract change first.
  - Real distro: `tests/wsl/inspection-wsl.test.ts` on `Ubuntu-26.04` ran alone: 46 pass, 1 skip, 0 fail. The skip is F15, class `windows-path-rules`. Every `ORIGIN` line named the l9 worktree.
  - Limit: the T126 proof uses a stub runner only. A real `--show-toplevel` output above 64 KiB cannot be made. So the capped case is unverified on real Git. The real-distro `inspection-wsl` regression run was green.
  - Rerun after the contract edits: `tests/git/submodule-change.test.ts` gave 54 pass, 0 fail on both routes. `tests/contracts/groups.test.ts` gave 1 pass. `bun run typecheck` and `bun run export:schemas --check` exited 0.
- T108 and T124 in f017, the v0.1.5 full run, 2026-11-25 (007 research.md R7 "v0.1.5 records"). Installed exe `cb12f5bb…`.
  - `s5-inspection-perf`: 8 pass, 1 skip, 2 fail. The 100-submodule SC-012 case passed.
  - The 256-submodule case failed in run 0: `a mark showed before the Changes list: {"list":22327.299999952316,"firstMark":21993,"lastMark":29943}`.
  - The values are page-clock stamps. The first mark came 334.3 ms before the list.
  - The fail occurred once. Two later 256-submodule runs passed, one per runtime arm (local scratch `f017-ab`).
  - First-mark medians: 528.9 ms on the 157 copy and 549.7 ms on 158. Last-mark medians: 8682.7 ms and 8628.2 ms, budget 14080 ms.
  - Suspected cause: a new marks cycle on the same snapshot. Unproven: the f017 logs hold no IPC timeline. T130 holds the follow-up.
  - Q32 (SC-009) in the same step: the name-case preview gave 19 inputs, p95 160 ms, max 160 ms.
  - 001 research.md R10 "WebView2 158 input delay" holds the A/B runs of Q32.

**v0.1.2 records (T114, T123), 2026-11-16**

Build: full run f014 on code `2d109fff`, as above. Every step exited 0. Every `ORIGIN` line named the checkout under test. The controls ran one at a time on 2026-11-16 in a clean `2d109fff` checkout (local scratch `v012-dom-controls`). The run script restored the files after each control. Each control log shows `ORIGIN` lines in that checkout. The tick commit changes only `specs/`. So `git diff --quiet 2d109fff <tick commit> -- src src-tauri tests scripts package.json bun.lock` exits 0 (tasks.md:43).

- f014 green counts (pass, skip, fail): `tests/git/submodule-change.test.ts` 34, 0, 0. `tests/git/submodule-review.test.ts` 128, 0, 0. `tests/contracts/envelope.test.ts` 914, 0, 0. `tests/contracts/bridge.test.ts` 17, 0, 0. `tests/contracts/vectors.test.ts` 1,109, 37, 0 (platform class). `tests/wsl/inspection-wsl.test.ts` 44, 1, 0 on `Ubuntu-26.04`; the skip is "F15: long shadow paths need Windows", class `windows-path-rules`. `tests/contracts/submodule-preview.test.tsx` 55, 0, 0. `cargo test --locked` 668 passed, 0 failed, 16 ignored. `bun run typecheck` and `bun run export:schemas --check` exited 0.
- T114 control 1 (`t114-c1`), "serve the positions of page 0 for every page": case (1) failed at `submodule-change.test.ts:734`. Page 2 had 16 entries, 1 expected.
- T114 control 2 (`t114-c2`), "remove the session page check": case (3) failed at `:785`. State `succeeded`, `rejected` `INVALID_REQUEST` expected.
- T114 control 3 (`t114-c3`), "look up the current snapshot instead of `payload.snapshotId`": case (4) failed at `:804`. State `succeeded`, `UNKNOWN_TARGET` expected. The edit is in `selection` in `src/git-service/status.ts`, the lookup that the handler calls. `session.ts` cannot reach the current snapshot.
- T114 control 4 (`t114-c4`), "`"readSubmoduleWork"` as the `selection` argument of the `readWorkspace` `scheduleRead` call": case (7) failed at `:848` with code `CANCELED`.
- T123 control 1 (`t123-c1`), "show the marks only at the end of the cycle": case 1 failed at `submodule-preview.test.tsx:715`. `marks("dep0")` was null, "modified content" expected.
- T123 control 2 (`t123-c2`), "always start a new cycle at page 0": case 3 failed at `:770`. It got `S2:0, S3:0`, `S2:1, S3:2` expected.
- T123 control 3 (`t123-c3`), "treat `INVALID_REQUEST` of a start page as a failed page": case 4 failed at `:796`. The `S2:0` call was missing.
- T123 case (7) exists: "case 7: a new cycle of the same snapshotId keeps the Working tree text of the selected row on a later page" (`submodule-preview.test.tsx:879`).

**Git Extensions (GPL-3.0, ideas only; investigator report of 2026-10-30)**

- Git Extensions shows a selected submodule in the commit dialog and in the revision diff as a summary: the commit range, the commit counts, the commit subjects, and a dirty state of the submodule work tree.
- Its file list marks a submodule with local edits, also when the commit is unchanged.
- Arbareto takes the summary and the mark. It reads the facts from machine-readable output only.

## R19 Windows path names (security audit of 2026-11-28)

- Source: git-for-windows v2.56.0.windows.2. `is_xplatform_dir_sep` (git-compat-util.h:149) takes `/` and `\` as separators. compat/win32/path-utils.h:9 makes it `is_dir_sep`.
- `win32_has_dos_drive_prefix` (compat/win32/path-utils.c:7) takes a drive prefix: one character and `:`.
- `prefix_path_gently` (setup.c:117) calls `abspath_part_inside_repo` (setup.c:48) for an absolute pathspec item. That function resolves the name with `strbuf_realpath` before Git refuses it as "outside repository".
- `--literal-pathspecs` does not stop this. Git reads `\`, a drive prefix, `\\.\`, `\\?\`, and per the source a UNC name as path syntax.
- Repository content picks these names: a tree entry from `git mktree` or a crafted index entry.
- The audit found `CreateFileW` and `lstat` calls on such names before the refusal. Its probes used only local names. A network contact for a UNC name is not proven.
- Decision: on a Windows host without a WSL route, `windowsPathspecRefusal` (`src/contracts/pathspec-name.ts`) refuses such a name before any Git process or file call. It refuses `\`, a drive prefix, and an empty, `.`, or `..` component.
- Scope in this feature: `openSubmodule`, History diff (`readCommitFile`) and blame (every target, the previous path, and `filename`). Scope in 004: `readComparison`, `choose-side` or `mergetool`, and `applyFiles`. Contract Δ3 and 004 contract Δ4 hold the rule lines. `readSubmoduleChange` is covered by the 001 §6 component rule.
- Known limit, unverified: Git blame itself follows a rename from such a name in history. An absolute name then makes Git fail, after Git resolved the name. Arbareto cannot stop that step.
- Known limit (review of 2026-11-28): `git status` itself resolves a crafted index name. A probe gave `1 A.` for an index entry that names the absolute path of an existing file. Arbareto runs status on every open and refresh, so the index-side checks are defense in depth. Any Git client shares this limit. Checkout refuses such a tree name, so a clone cannot put it into the index. A workspace refusal waits for a user decision (tasks.md T132).

## R20 v0.1.5-rc2 gate records (T126, T131, T133, T134), 2026-12-02

- Source: the gate logs in local scratch `v015-rc2/gate`. 007 research.md R7 "v0.1.5-rc2 gate records" holds the full record.
- Code `9470c575` on branch `v0.1.5-rc2`. The candidate copy holds the raw release exe `543087fa…`. No step ran the installer.
- `test:all`: parallel 9,437 pass, 45 skip, 0 fail; serial 1,060 pass, 11 skip, 0 fail; 10,553 tests in 309 files. Every `ORIGIN` line named the checkout under test.
- T131: the JUnit reports give pass for the path-name cases: 3 in `blame`, 1 in `commit-changes`, and 1 in `submodule-open`. 004 T181 holds the other 4 cases.
- T133: the parallel JUnit report gives pass for "the diff scroller has strict containment". `test:contracts` alone gave 7,111 pass, 37 skip, 0 fail.
- T134: the `workbench-mount` case "T088, T089, T090: in the constrained profile, …" passed in `test:all`.
- T134: `inspection-packaged` on the candidate copy gave 12 pass, 1 skip, 0 fail. The skip is T060 FR-028 N2 (`volume-without-recycle-bin`).
  - At 900x760, the History list had 252 px with M-R, with the 2,000-line commit, and with a 200-line message. With the Changes tab open, the diff scroller had `contain: strict`.
  - The 200-line message scrolled in the Dock, and its last line was in reach.
  - At 720x480, the list had 58 px (one row). The diff had 3.7 lines on M-R.
  - `cb3950e5` (012 T090) gives this 720x480 layout. T134 names only the ports `9c616921` and `2ae7eb0a`. No 005 task names `cb3950e5`.
- T131 and T133 (ticked, 2026-12-02). The tick commit changes only `specs/`.
- T134 stays open. The tick rule (tasks.md:41, :43) needs a green `test:windows` that covers every file.
- T134, later on 2026-12-02: the other 21 `tests/windows` files ran on the same rc2 copy, from docs head `b4662169` (local scratch `v015-rc2/winrest`). `git diff 9470c575 b4662169` changes only `specs/`.
  - All 34 files ran: 13 in the gate and 21 later. 32 files exited 0 with 0 fail. `history-git-memory` (0 pass, 2 skip) and the gate file `no-network` (0 pass, 1 skip) ran no case.
  - 2 files were red: `inspection-perf` gave 9 pass, 1 skip, 1 fail (Q32 SC-009 name-case preview). `spelling-perf` gave 87 pass, 1 skip, 2 fail (T042 Q27 FR-028, 64 KiB round and Ukrainian load). The same cases were red in f017.
  - The T134 packaged case is in `inspection-packaged`, and it passed in the gate. No red case names T134.
  - A T134 tick needs a user waiver for the two red files. 007 research.md R7 "Other tests/windows files on rc2 (2026-12-02)" holds the full record.
- T126: the serial JUnit report gives pass for both T126 cases of `submodule-change`. They are "readSubmoduleChange gives OUTPUT_LIMIT, …" and "submoduleHead gives OUTPUT_LIMIT, …". The file gave 54 pass, 0 fail.
- T126: the limit of R18 "T126 record" stays. The proof uses a stub runner only.
- The rc2 gate is the evidence. The f017 run on `2157e842` does not count, because the code changed after that run.
- T126 (ticked, 2026-12-02). The tick commit changes only `specs/`.
- User decisions of 2026-12-02 ("approve all as recommended" on the rc2 release questions):
  - T134: the two red `tests/windows` files on rc2 are waived for the `test:windows` tick rule (tasks.md:41, :43). They are `inspection-perf` (Q32 name-case preview) and `spelling-perf` (Q27 64 KiB round and Ukrainian load). The cause stays open in 001 T425. T134 is ticked with this waiver. This replaces "T134 stays open" above.
  - T128: the tick reading is "`cargo test` plus `test:all` on the same build", as for 008 T092.
  - T135: the port of 012 T090 (`cb3950e5`) stays in v0.1.5. T135 now names `cb3950e5`. This replaces "No 005 task names `cb3950e5`" above.
  - The 5-line rule (plan.md "Layout", 012 T090): v0.1.5 accepts a one-row list with 3.7 diff lines on M-R at 720x480.
- T128 (ticked, 2026-12-02). Gate step `cargo test --locked` on `9470c575`: 693 passed, 0 failed, 16 ignored. The T128 cases of `src-tauri/src/file_replace.rs` passed:
  - `file_replace::tests::an_smb_posix_status_gives_one_classic_replace ... ok` (ignore file).
  - `file_replace::tests::another_posix_status_gives_no_classic_replace ... ok`.
  - `file_replace::tests::index_publish::an_smb_posix_status_gives_one_classic_replace_of_the_index ... ok`.
  - `file_replace::tests::working::an_smb_posix_status_gives_one_classic_working_replace ... ok`.
  - The shared code rule: `file_replace::tests::index_publish::only_the_not_supported_codes_give_the_classic_replace ... ok`.
  - The 16 ignored cases hold no T128 case. The `file_replace` ones are 008 T003 probes.
  - `test:all` on the same code exited 0 with 0 fail. Its JUnit reports `parallel.xml` and `serial.xml` hold 0 `<failure>` elements. They hold no 005 T128 case. The only case name with `T128` is a 004 T128 worktree case.
  - Unverified: SMB itself, the existing ignore target over SMB (`access-denied`), and the leftover temporary file (T129).
- T135 (ticked, 2026-12-02). `inspection-packaged` asserts at `NATIVE_MINIMUM` (720x480) `oneRow: Math.abs(g.hist.height - oneRow) <= 1` and `threeLines: lines >= 3`. At the two larger sizes, it asserts `fiveLines: lines >= 5`. One `expect(checks)` holds all checks.
  - Gate log at 720x480: `floor=252 oneRow=58 want=58 lines=3.69` (M-R) and `floor=252 oneRow=58 want=58 lines=3.84` (2,000 lines). At 720x630: `lines=5.00`. At 960x799: `lines=6.82`.
  - The file gave 12 pass, 1 skip (T060 N2), 0 fail. The log has no per-case pass line, so the pass follows from 0 fail.
  - `git diff --quiet 9470c575 706ffa09 -- src src-tauri tests scripts package.json bun.lock` exits 0, so the test source read at `706ffa09` is the gate code.
- T134 and T135 (ticked, 2026-12-02). The tick commit changes only `specs/`.

## Records pass (2026-12-04)

- Source: local scratch `records-pass` (results, evidence, and one red and one green log per row).
- Code: branch `v0.1.5-main` at `4442ace0`. `git diff --quiet 9470c575 4442ace0 -- src src-tauri tests scripts package.json bun.lock` exits 0, so the code equals the v0.1.5-rc2 gate code.
- Method: one control mutation per row, a red run, a file restore checked by SHA-256, and a green run. Each `bun test <file>` ran from the checkout root. After each restore, `git status --porcelain` was empty.
- Every `ORIGIN` line of every run named the checkout under test. No line named another location.
- rc2 evidence: G6 `test:all` exit 0, 0 fail (007 research.md:1715-1718). G1 `cargo test --locked` gave 693 passed, 0 failed, 16 ignored (007 research.md:1705).
- T066 (ticked): Control: `src-tauri/src/service.rs:782` without the `| "openSubmodule"` line of `registered_root`. Command: `cargo test --locked open_submodule_binds_a_discovery_context_for_the_joined_path_and_forwards_the_ids_and_path` in `src-tauri`. Red: 0 passed, 1 failed, exit 101; panic at `src\service.rs:2738` `assertion failed: registered_root("openSubmodule", ...)`. Green: 1 passed, 0 failed. Cargo prints no `ORIGIN` lines. The working directory was `src-tauri` of the checkout under test, and the panic path names its `service.rs`. rc2 G1 `cargo test --locked` gave 693 passed, 0 failed, 16 ignored (007 research.md:1705).
- T122 (ticked): Control: `tests/git/history-diff-fixtures.ts:277` `cached()` without `&& statusDigest(git, root, repo) === manifest.status`. Red: `tests/git/history-diff-cache.test.ts` gave 0 pass, 1 fail, at :36 (`existsSync(marker)` expected false). The test uses its own fixture root, not the perf cache. Green: 1 pass, 0 fail. `ORIGIN`: 2 lines per run, all in the checkout under test.
- Not run: T047 and T058. The T027 chain blocks them (T027 needs T012 and T014). They stay open.
- Not run: T113. Its control needs a private copy of the perf fixture cache without refs. No test seam takes another root for `commit-changes.test.ts`. The control needs new test code or a change to the perf cache. T113 stays open.
- T013 and T015 stay open. They wait for the T027 chain (local scratch audit `stale-ticks.md`).
- The tick commit changes only `specs/`.
