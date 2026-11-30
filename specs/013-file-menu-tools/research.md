# Research: File menu: tools and OS actions

**Feature**: `specs/013-file-menu-tools` | **Date**: 2026-11-25 | **Plan**: [plan.md](plan.md)

Inputs: the Windows API facts and the `git difftool` probes of 2026-11-25, the Git Extensions source research of 2026-11-25, the Arbareto file-menu facts of 2026-11-25 (012 branch, read only), and the Plan agent design with the main-session decisions of 2026-11-25. All four stay in local scratch. This file keeps the facts that the plan uses.

## R1 Versions

- Windows: `git version 2.56.0.windows.2` (Git for Windows, ucrt64 build, reference PC). Every probe of R3 ran on this version only.
- WSL: `Ubuntu-26.04` with `git version 2.55.0`. T013 ran the Git probes P1 to P4 and P8 to P10 in `Ubuntu-26.04` on 2026-11-27, with the Windows results (R8).
- The Git floor stays 2.55.0.
- Microsoft Learn pages: read on 2026-11-25. R2 gives each URL.
- Git Extensions: source `master` at `063b76ce32344b15f38190bbefe0c0d5d26c6bee`, read only. Git Extensions is GPL-3.0. Arbareto copies no code. R4 describes behavior only.
- Git's `git-mergetool--lib` and `git-difftool--helper` line references come from Git 2.56.0.windows.2.

## R2 Windows API facts (Microsoft Learn)

### A1 `AssocIsDangerous`

- URL: https://learn.microsoft.com/en-us/windows/win32/api/shlwapi/nf-shlwapi-associsdangerous
- "Determines whether a file type is considered a potential security risk." The input is "either an extension such as ".exe" or a progid such as "exefile"."
- Return: "Returns TRUE if the file type is considered dangerous; otherwise, FALSE." It is a BOOL with no error code.
- Sources: "checking its type against several sources, including a list of known dangerous types and the presence of the FTA_AlwaysUnsafe flag in the registry." On Windows XP SP1 or later, "it also uses the SaferiIsExecutableFileType function".
- Use: "ShellExecuteEx uses AssocIsDangerous to trigger zone checking using the methods of the IInternetSecurityManager interface in conjunction with the URLACTION_SHELL_SHELLEXECUTE flag."
- The page names no Group Policy list and no completeness claim. Conclusion: a documented risk signal, not a guarantee that a type cannot run code.

### A2 `ShellExecuteExW`, verbs, `AssocQueryStringW`

- `AssocQueryStringW`: https://learn.microsoft.com/windows/win32/api/shlwapi/nf-shlwapi-assocquerystringw. Return values: "S_OK Success.", "E_POINTER The pszOut buffer is too small", "S_FALSE pszOut is NULL". Other failures are "a standard COM error value". The page names no code for a missing verb. So the plan treats every HRESULT other than S_OK as "no edit verb" (an exact rule on the documented success value, not a guess about failure codes).
- Default verb: https://learn.microsoft.com/windows/win32/shell/launch : "you can simply set the lpVerb parameter to NULL, which invokes the default command for the file type. This procedure is usually equivalent to setting lpVerb to "open", but some file types may have a different default command."
- Zone check: https://learn.microsoft.com/windows/win32/api/shellapi/ns-shellapi-shellexecuteinfoa#members : "SEE_MASK_NOZONECHECKS (0x00800000) Do not perform a zone check. This flag allows ShellExecuteEx to bypass zone checking put into place by IAttachmentExecute." So ShellExecuteEx checks zones by default.
- Learn has no per-type table of verbs. Local registry facts on the reference PC (HKCR, read only, 2026-11-25). These are machine facts, not a contract:

| Extension | ProgID | Verbs under `shell` | Note |
|---|---|---|---|
| `.lnk` | `lnkfile` | none | IsShortcut; "open" resolves the target; no "edit" |
| `.url` | `InternetShortcut` | Open, print, printto | IsShortcut; no "edit" |
| `.bat` | `batfile` | edit, open, print, runas, runasuser | "open" runs it |
| `.cmd` | `cmdfile` | edit, open, print, runas, runasuser | "open" runs it |
| `.ps1` | not resolved | — | default value empty; ProgID through OpenWithProgids or UserChoice |
| `.exe` | `exefile` | open, runas, runasuser | no "edit"; "open" runs it |
| `.js` | `JSFile` | Edit, Open, Open2, Print | "open" runs it through WSH |
| `.hta` | `htafile` | Open | no "edit"; "open" runs mshta |
| `.txt` | `txtfilelegacy` | printto | — |

### A3 `SHOpenWithDialog` and `OPENASINFO`

- URLs: https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shopenwithdialog and https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/ns-shlobj_core-openasinfo
- Flags: `OAIF_ALLOW_REGISTRATION` 0x1, `OAIF_REGISTER_EXT` 0x2, `OAIF_EXEC` 0x4 ("Execute file after registering."), `OAIF_FORCE_REGISTRATION` 0x8, `OAIF_HIDE_REGISTRATION` 0x20, `OAIF_URL_PROTOCOL` 0x40, `OAIF_FILE_IS_URI` 0x80.
- "Starting in Windows 10, the OAIF_ALLOW_REGISTRATION, OAIF_FORCE_REGISTRATION, and OAIF_HIDE_REGISTRATION flags will be ignored ... You can only use SHOpenWithDialog to open a single file."
- "If SHOpenWithDialog is called without passing OAIF_EXEC, the user will receive a dialog that informs them that they can change the default programs ... in their Settings." So the file runs only with `OAIF_EXEC`. The function returns an HRESULT. The Cancel code is not documented (probe P6).

### A4 `IFileSaveDialog` and `FILEOPENDIALOGOPTIONS`

- URLs: https://learn.microsoft.com/windows/win32/api/shobjidl_core/ne-shobjidl_core-_fileopendialogoptions and https://learn.microsoft.com/windows/win32/shell/common-file-dialog
- "FOS_OVERWRITEPROMPT Value: 0x2 When saving a file, prompt before overwriting an existing file of the same name. This is a default value for the Save dialog."
- "FOS_PICKFOLDERS 0x20 Present an Open dialog that offers a choice of folders rather than files." This needs `IFileOpenDialog`, not the save dialog.
- Defaults: "for the Save dialog this is (FOS_OVERWRITEPROMPT | FOS_NOREADONLYRETURN | ..." The tail of the sentence was cut in the fetched text (unverified).
- Flow: `CoCreateInstance(CLSID_FileSaveDialog)`, `GetOptions`/`SetOptions`, `SetFileName`, `SetFileTypes`, `Show(hwnd)`, `GetResult`, `IShellItem::GetDisplayName(SIGDN_FILESYSPATH)`. `Show` returns `HRESULT_FROM_WIN32(ERROR_CANCELLED)` on Cancel (standard; the quote is unverified).

### A5 Mark of the Web and `IAttachmentExecute`

- Stream name: https://learn.microsoft.com/openspecs/windows_protocols/ms-fscc (5.6.1): "uses the stream name Zone.Identifier for storage of URL security zones."
- Format: https://learn.microsoft.com/microsoft-365-apps/security/internet-macros-blocked#additional-information-about-mark-of-the-web : ZoneId "under the [ZoneTransfer] section", with "3 = Internet".
- `IAttachmentExecute`: https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nn-shobjidl_core-iattachmentexecute "provides safe download and exchange of files through email and messaging attachments." `Execute` (https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-iattachmentexecute-execute) "may run virus scanners or other trust services ... these services can delete or alter the file". It needs a message pump for the asynchronous form. The page does not name SmartScreen.
- Decision input: working files carry no Mark of the Web. A version copy is the same data from the local object store. So the plan adds no mark and does not use `IAttachmentExecute` (R6).

### A6 `SHOpenFolderAndSelectItems`

- URL: https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shopenfolderandselectitems
- It takes item ID lists, not paths. "CoInitialize or CoInitializeEx must be called before using SHOpenFolderAndSelectItems." The page says nothing about a missing path. Arbareto's reveal already uses it (005).

## R3 `git difftool` probe facts (2026-11-25)

Setup: `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` = an empty scratch file, repository-local configuration only, a timeout of at most 20 s per probe. The stub tool is a shell script that logs its arguments, the size, the SHA-256, and the first bytes of each side. Repository `r`: commit A to B with a modified `a.txt`, a 100% rename `old.txt` to `new.txt`, an added `added.txt`, a deleted `del.txt`, a binary `bin.dat`, a gitlink `sub`, and a symbolic link `link`. The logs stay in local scratch.

### B1 Commit to commit

- Configuration: `diff.guitool=stub`, `difftool.stub.cmd='sh stub.sh "$LOCAL" "$REMOTE" "$MERGED"'`.
- The tool gets `<LOCAL> <REMOTE> <MERGED>`. LOCAL and REMOTE are `%TEMP%/git-blob-XXXXXX/<basename>`. MERGED is the repository-relative path. It resolves from the repository root to the real working file when that file exists.
- LOCAL, REMOTE, and MERGED are not in the tool's environment. Git expands them only in the command string.
- `TMPDIR` moves the temp files.
- Git removes the temp files after the tool returns.
- Git exits 0 even when the tool exits 3. With `--trust-exit-code`, Git exits 128.
- Rename: `-M HEAD~1 HEAD -- old.txt new.txt` gives one call with LOCAL = `old.txt` blob, REMOTE = `new.txt` blob, MERGED = `old.txt`. The old path alone shows a delete. The new path alone shows an add. So the pathspec must name both paths.

### B2 No tool set

- With no `diff.tool` and no `diff.guitool`, `git difftool --gui --no-prompt` printed "This message is displayed because 'diff.tool' is not configured." and then guessed from "kompare emerge vimdiff nvimdiff". It started `vimdiff`. Vim quit on the closed stdin after about 3 s. Git exited 0.
- Without `--no-prompt`, Git asked "Launch 'vimdiff' [Y/n]?". A closed stdin gave exit 0.
- Conclusion: Git guesses a tool when none is set. Arbareto must refuse before Git runs (FR-006).

### B3 Missing tool name

- `diff.guitool=nosuch` without `difftool.nosuch.cmd`: Git printed "set to unknown tool: nosuch / Resetting to default..." and fell back to `vimdiff`. Exit 0.
- `difftool.nosuch.path` alone does not define a tool. The same fallback happened.
- `diff.guitool=vimdiff` with `difftool.vimdiff.cmd=stub`: the command wins over the built-in tool.
- `--tool=<unknown>`: probe P2 (R8) showed exit 128 and no launch. Not probed: a user tool whose command names a missing program.

### B4 Filters

- Repository `f`: `*.flt filter=probe`, `*.tc diff=probe`, `*.crlf text`.
- The smudge filter ran for both temp files. The temp files hold the working form.
- The textconv driver did not run. The temp files hold the raw blob.
- With `core.autocrlf=true` or `core.eol=crlf`, the temp files hold CRLF while the blob holds LF.

### B5 Special sides

- Added file: LOCAL is the literal string `/dev/null`.
- Deleted file: REMOTE is the literal `/dev/null`. MERGED does not exist.
- Binary file: both sides are written raw.
- Gitlink: both sides are 59-byte text files "Subproject commit <40 hex>\n".
- Symbolic link: both sides are regular files that hold the link target text.

### B6 Working-tree side

- `difftool HEAD -- a.txt`: LOCAL = temp HEAD blob, REMOTE = MERGED = the real working file. The stub's write landed in the working file.
- `difftool -- a.txt` (index to working tree): LOCAL = temp index blob, REMOTE = MERGED = the real working file.
- `difftool --cached -- a.txt`: LOCAL = temp HEAD blob, REMOTE = temp index blob, MERGED = the real working file. A write to REMOTE did not change the index.
- Review probe (2026-11-28, Git 2.56.0.windows.2): for a staged row whose index equals the working file, `difftool --cached` gives the real working file as REMOTE, so a save in the tool changes the working file, not the index. For a staged row whose working file differs from the index, REMOTE is a temporary file. An unstaged row always gives the working file as REMOTE. `difftool <base> <oid>` (History "Parent → this commit") gave temporary files for LOCAL and REMOTE, also when a blob equaled the working file.
- Commit to commit: MERGED is still the real working-file path. A tool that writes MERGED changes the working tree.

### B7 `--dir-diff`

- Git builds `left` and `right` folders under `%TEMP%/git-difftool.XXXXXX/`. On this Git for Windows, the working side is a copy, not a link.
- Git copies the tool's edits of the working side back to the real files after the tool exits.
- Only changed files appear. The smudge filter ran.

### B8 `--tool-help`

- The output is human text with tabs, not machine-readable.
- The command did not exit within 20 s, although the output was complete (cause unverified).
- Conclusion: Arbareto does not parse `--tool-help`. The usable-tool check reads the configuration and the installed `mergetools` files (R6).

## R4 Git Extensions behavior (source read, nothing run)

| Item | Git Extensions | 013 |
|---|---|---|
| Open with difftool | Submenu "First -> Second" (F3), "First -> Working directory" (Alt+F3), "Second -> Working directory" (Shift+Alt+F3). A click on the parent runs "First -> Second". | Same keys and semantics (M1). Labels "Parent → this commit", "Parent → working file", "This commit → working file". |
| Tool choice | Passes `--gui`; Git picks `diff.guitool`, then `diff.tool`. No check when no tool is set. | Arbareto resolves the name and passes `--tool=<name>`. No tool refuses (R3 B2). |
| Command | `git difftool --gui --find-renames --find-copies --no-prompt <rev opts> -- <path> <old path>` | `--tool`, `-M -l1000`, no copy detection (005 listing rule). |
| Processes | One detached process per file. Exit codes and stderr ignored. | One process per file in one Job, cap 10, status "<n> diff tools open", `outputTail` shown. |
| Commit dialog F3 | Unstaged: index to working tree. Staged: HEAD to index. | Same. |
| Open working directory file | Shift+F4. Shell open; on failure, the "Open with" dialog. | Shift+F4. Default verb; unsafe types refuse; no fallback. |
| Open working directory file with… | Ctrl+Shift+F4 through `rundll32 shell32.dll,OpenAs_RunDLL`. | Ctrl+Shift+F4 through the Windows Open-with API. |
| Open this revision (temp file) | Ctrl+F3. Writes `%TEMP%\<name>`; never removed; a later file of the same name overwrites it. | Ctrl+F3. Private folder per session; removed at the next start after the session ended. |
| Open this revision with… | Ctrl+Shift+F3. | Same key. |
| Edit working directory file | F4. Internal editor. | F4. Windows "edit" verb (user decision). |
| Open in Visual Studio | Ctrl+Shift+S. | Skipped (user decision). |
| Save selected as… | Ctrl+S. One file: save dialog. Several: folder dialog, layout below the longest common path, no overwrite check ("TODO"). | Ctrl+S. One file: overwrite prompt. Several: `exists` refuses before any write. |
| Rename / move | F2. `git mv`. Acts on the working tree. | F2. Index publish and a non-replacing file move. `git mv` rejected (R6). |
| Copy path(s) | Five forms; CRLF; Ctrl+C on full native. | Three forms; LF. |
| Show in folder | `explorer.exe /select`; parent folder when the file is absent. | Existing reveal with a parent-folder retry. |
| Show in File tree (T), Filter file in grid (F), File history (H) | Present. | Feature 014. |
| Blame (B) | Toggles blame. | Existing 005 blame view. |
| Find file… | Search window over the list. No key. | Focuses Filter files (Ctrl+F). |
| Find in commit files using git-grep | Ctrl+Shift+F. | Later feature. |
| Stop tracking this file | `git rm --cached`. No confirmation. | Index publish; needs index = HEAD; no confirmation. |
| Run script | User scripts. | Skipped. |
| Sort and group by | Path, extension, status; tree or flat; global setting. | Same orders; saved like the layout. |

## R5 Arbareto facts (012 branch, read only)

- Only Copy path (one path), Show in Explorer (Commit view only, needs a status entry), and Blame exist. 005 spec.md:338 excludes most of the menu.
- `git mergetool` runs as a workbench action under the `mergetool` environment policy, with `--tool=<name>` and closed stdin (004 FR-097). The merge tool trust class covers `merge.tool`, `mergetool.<x>.cmd`, and `mergetool.<x>.path`. `difftool.<x>.*` has no class.
- The shell opens URLs with `ShellExecuteW` "open" on a new COM thread. No code opens a file, shows an Open-with dialog, or shows a save dialog. The shell has folder and file pickers only.
- `cat-file --filters` exists only as a blob proof. No operation writes a whole revision blob to disk.
- Keys: F3 and Shift+F3 are global (002 match). F2 is in `localBranchRow` only. Ctrl+S is in `settingsView` and `ignoreEditor` only. F4, Shift+F4, Ctrl+F3, and Ctrl+Shift+F3 are free.

## R6 Decisions

### R6.1 Name the tool to Git

- Decision: resolve the tool name in Arbareto and always pass `--tool=<name>` with `--no-prompt`.
- Reason: R3 B2 and B3 show that Git guesses and starts a console tool when no tool or an unknown tool is set. With `GIT_DIFF_TOOL` set by `--tool`, the helper skips the guess and exits before a launch when the tool setup fails (helper:69-76, :88). Probe P2 checks the exit.
- Rejected: `--gui` (Git Extensions). It leaves the choice to Git.

### R6.2 Usable-tool check from Git's own rules

- Decision: a name is usable when `difftool.<name>.cmd` is not empty, or when `<exec-path>/mergetools/<name>` or `<exec-path>/mergetools/<name without its last digit>` is a regular file. This mirrors `setup_tool` (git-mergetool--lib:245-257) and `get_merge_tool_cmd` (:283-292).
- Rejected: parsing `--tool-help` (R3 B8: human text, and the command did not exit).

### R6.3 One process per file, no folder diff

- Decision: one `git difftool` per file in one Job. Cap 10 per action (proposal).
- Rejected: `--dir-diff`. Git copies tool edits back to the working tree after the tool exits (R3 B7). This is a second write path that Arbareto cannot check.

### R6.4 Equality check before a working variant

- Decision: `git diff --quiet` first. Exit 0 refuses `no-difference`. Exit 1 starts the tool. Other exits give `GIT_FAILED`. The `git-diff(1)` documentation defines these exits for `--quiet`/`--exit-code`.
- Reason: Git starts no tool for equal sides and gives no machine-readable signal for it.

### R6.5 Windows open guard

- Decision: `AssocIsDangerous` on the extension refuses Open and Open with… before any launch. Edit uses `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")`; only `S_OK` launches.
- Reason: A1 says `ShellExecuteEx` itself uses this function to trigger zone checks. It is the one documented, consistent signal.
- Rejected: `IAttachmentExecute` and a Mark of the Web on version copies. Working files carry no mark. The interface needs a message pump and can alter the file (A5).
- Rejected: an automatic fallback from Edit to Open. Open would run an unsafe type through its default verb.

### R6.6 Rename through the index publication

- Decision: the 008/012 index candidate gets two `update-index --index-info` lines, then the shell moves the file with a non-replacing rename on the verified handle.
- Rejected: `git mv`. Its refusals exist only as message text, and the mingw rename replaces an existing target.

### R6.7 Stop tracking through the index publication

- Decision: remove the entry through the candidate index. Refuse unless the entry equals HEAD.
- Rejected: `git rm --cached`. It accepts a staged entry and loses the staged content.

### R6.8 Revision copies

- Decision: stream `cat-file --filters --path=<path> <blob>` into a file opened for exclusive create, in `<service cwd>/revisions/<sessionId>/<uuid>/<name>`. Remove folders of ended sessions at start, through a named mutex per session.
- Reason: Git Extensions writes into the shared temp folder and never removes the file (R4).

### R6.9 Known limits

- Save as (main-session decision of 2026-11-27, plan D7): the `in-repository` check does not detect a loopback alias of a local repository, such as a `\\localhost\C$\…` path. The alias has only a UNC DOS form, and the local repository folders have a drive DOS form, so no form matches. The user picks that path on purpose in the dialog. The rule guards against an accidental overwrite.

## R7 Unverified items and their probes

| ID | Item | Task | Status (2026-11-27) |
|---|---|---|---|
| P1 | A `diff.<x>.command` from attributes overrides the helper. The design includes the key in the `difftool` trust class anyway. | T004, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. |
| P2 | `--tool=nosuch` and `--tool=tortoisemerge` start nothing; record the exit code. | T005, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. Evidence: exit 128, an empty stub log, and Windows Job `TotalProcesses` 16 (`nosuch`) and 19 (`tortoisemerge`), below the 38 of the stub control. No Job in the distro. Unverified: "no process other than Git and its helper starts", because the Job gives counts, not image names. |
| P3 | `diff --quiet` exits with a clean filter in the working variant. | T006, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. |
| P4 | "Parent → working file" on a rename pairs the old and the new path. | T007, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. |
| P5 | `AssocIsDangerous` and the edit verb for `.bat .cmd .exe .lnk .url .js .ps1 .hta .txt .docm`. Whether the edit verb of an unsafe type opens an editor. | T008 | Tracked test green (R8, 2026-11-27): all 12 types match the scratch run; every edit verb of an unsafe type names an editor. |
| P6 | The Cancel HRESULT of `SHOpenWithDialog` and of a zone prompt. | T009 (Open with only) | Unverified (2026-11-27). The Open with case did not run: `SHOpenWithDialog` with `OAIF_EXEC` opens the file for any choice but Cancel, and a handler can start outside a Job, so no case can exclude an open (R8). Zone prompt: unverified and not probed, because `ShellExecuteExW` opens the file when no prompt shows. The shell handles both through fakes (T037, T040). T037 maps `HRESULT_FROM_WIN32(ERROR_CANCELLED)` (`0x800704C7`) to `canceled` and every other failure HRESULT to `failed{hresult}`. `IModalWindow::Show` documents `0x800704C7` for Cancel; `SHOpenWithDialog` does not, so this mapping stays unverified for it. |
| P7 | WebView2 key delivery of F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, the F4 family, Ctrl+S, F2, and B. | T066 (WP0, an app-folder copy built from this branch, before T050) | Open. |
| P8 | An inherited `GIT_DIFFTOOL_EXTCMD` hijacks the helper. | T010, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. |
| P9 | A type-changed row gives 1 or 2 helper calls. | T011, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. One call. |
| P10 | The `git difftool` exit when the helper exits 1. | T012, case of T013 | Tracked test green on Windows and in Ubuntu-26.04 (R8, 2026-11-27); same result on both hosts. Exit 0 without `--trust-exit-code`. |
| U1 | The WSL distro diff tool opens a window through WSLg or interop. | T071 | Partly recorded without a window (R8, 2026-11-29, WP7): the diff tool child gets `DISPLAY=:0`, `WAYLAND_DISPLAY=wayland-0`, `XDG_RUNTIME_DIR`, `WSL_INTEROP`, and `PULSE_SERVER`; the WSLg X11 and Wayland sockets exist; interop is enabled; no GUI diff tool is installed in `Ubuntu-26.04`. A tool program that cannot start gives `GIT_FAILED` with "external diff died". Open: whether a window appears. That needs a GUI tool in the distro and a visible window, which is a user decision. |
| U2 | A test-only HKCU file association works without a restart. | T067 | Open. |
| U3 | The missing-verb HRESULT of `AssocQueryStringW` (not documented). The plan needs only `S_OK`. | T008 | `0x80070483` on the reference PC (R8). A machine fact, not a contract. |
| P11 | `GetFinalPathNameByHandleW(FILE_NAME_NORMALIZED \| VOLUME_NAME_GUID)` on a handle opened with `FILE_FLAG_BACKUP_SEMANTICS` (reparse points followed) for a junction, a symbolic-link folder, a mounted-volume folder, a loopback SMB share (`\\localhost\<drive>$`), and a OneDrive folder if one exists. Record the returned path or the error for each. WSL cases: a distro directory symlink with a relative target and one with an absolute target, opened through the WSL share, and a Windows directory symlink to the share root of the distro. Record whether Windows follows a distro symlink over the WSL share (unverified), and the name form that `VOLUME_NAME_GUID` and `VOLUME_NAME_DOS` return for a handle on the share. `shellOpen` OneDrive-folder case: record whether a OneDrive placeholder folder stops the reveal walk that `shellOpen` reuses (plan D5); if it does, the user decides (plan "Open items"). T079 prints the placeholder mode of the test process (`RtlQueryProcessPlaceholderCompatibilityMode`) next to the reparse tag. The mode in `arbareto.exe` can differ from the mode in the test process, and the mode controls whether a placeholder shows its reparse point. So the packaged run (T075) checks the real walk result for OneDrive again, with the OneDrive case of T068; that case skips with a reason when no OneDrive folder exists, and a skip never counts as a pass. Save as (plan D7) and the WSL rule selection (plan D13) depend on it. | T079 (WP0, before WP4a; the WSL cases are `Local: WSL`) | Tracked test green (R8, 2026-11-27); T079 done (commit d8d291f7). Junction and symbolic-link folder: the target final path. Mounted-volume folder: none on this host. Loopback SMB share (`\\localhost\<drive>$`) and WSL share: `VOLUME_NAME_GUID` fails with Win32 error 3; `VOLUME_NAME_DOS` gives the UNC form. A share on a remote server is unverified. Windows does not follow a distro directory symlink over the WSL share (open error 3, relative and absolute). A Windows symlink to the distro share root gives the share root. OneDrive: placeholder mode 1 in the test process and no cloud tag on a top-level folder, so unverified here; T075 checks it packaged. Mounted-volume folder and OneDrive placeholder stay unverified. The main session changed plan D7 and D13 to these facts on 2026-11-27 (R8 decision). |
| IME | Every plan D11 key acts only on a non-editable focus: the History file list (`commitFileList`: F3, Alt+F3, Shift+Alt+F3, Ctrl+F3, Ctrl+Shift+F3, F4, Shift+F4, Ctrl+Shift+F4, Ctrl+S, F2, B), the History diff body and the comparison body (`diff`: F3), the Commit-view changes list (`changesList`) and the staged list (`stagedList`: F3, F4, Shift+F4, Ctrl+Shift+F4). CDP `Input.imeSetComposition` on the app-folder copy runs on each of these focus kinds (spec FR-052, constitution 4.1.0 VI). For each focus, the record has its own line that `Input.imeSetComposition` starts no composition. For each key on each focus where its handler acts, the record has its own line that the key arrives with `isComposing` false. The record cites the engine source. No IME guard and no control mutation apply (plan.md N-5). | T068 | Open. Row VI of plan.md stays open until T068 takes the record. If the harness cannot take it, T068 stops and asks the user. Take the record again when the WebView2 major version changes. |
| U4 | The `windows` crate features for `IFileSaveDialog`, `SHOpenWithDialog`, `AssocIsDangerous`, and `AssocQueryStringW`, and whether the lock file changes. | T036 | Done (R8, 2026-11-29, WP4a). No new feature, and `Cargo.lock` is unchanged. The features that `src-tauri/Cargo.toml` already lists cover every call. |

## R8 Evidence log

Tasks append `OBSERVATION` lines here with the date and the versions.

### 2026-11-25: scratch runs of probes P1 to P5 and P8 to P10 on Windows (T004 to T008, T010 to T012)

Setup: `git version 2.56.0.windows.2` on the Windows 11 reference PC. OS build and architecture, read from the host registry on 2026-11-25 after the run: Windows 11 26H2, build 26300.9974, AMD64. T013 records the Job process records for P2 and the OS build and architecture of each run. `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` = an empty scratch file, repository-local configuration only, stub tools only, a timeout of 20 s per command. The scripts ran in local scratch and added no tracked file. The full log stays in local scratch. No probe ran in WSL.

- OBSERVATION T004: P1 With `a.txt diff=x` and `diff.x.command` set, `git difftool --tool=stub --no-prompt` ran `diff.x.command` with the 7 `GIT_EXTERNAL_DIFF` arguments. The stub did not run. Exit 0. Without the attribute, the stub ran. Plain `git diff` also ran the `diff.x.command` program.
- OBSERVATION T005: P2 `--tool=nosuch`: nothing launched; exit 128; stderr "error: difftool.nosuch.cmd not set for tool 'nosuch'" and "fatal: external diff died, stopping at a.txt".
- OBSERVATION T005: P2 `--tool=tortoisemerge` (not installed): nothing launched; exit 128; stderr "error: 'tortoisemerge' can only be used to resolve merges" and "fatal: external diff died, stopping at a.txt". Git refuses this tool as a diff tool before any install check.
- OBSERVATION T006: P3 `git diff --quiet --no-ext-diff --no-textconv -M -l1000 HEAD -- a.txt` runs the clean filter once per run. A working file "HELLO" that the filter cleans to the HEAD blob "hello": exit 0. A working file "HELLO2": exit 1. A clean unchanged file: exit 0.
- OBSERVATION T007: P4 `difftool -M -l1000 <parent> -- new.txt big.txt` after a rename of `big.txt` to `new.txt`: one stub call; LOCAL = a temp blob of `big.txt` (parent), REMOTE = `new.txt` (working file), MERGED = `big.txt`. Rename pairing kept.
- OBSERVATION T007: P4 with only `-- new.txt`: one call; LOCAL = `/dev/null`, REMOTE = `new.txt`. Git shows an add and detects no rename.
- OBSERVATION T008: P5 `AssocIsDangerous` and `AssocQueryStringW(ASSOCSTR_COMMAND, ext, "edit")` on the reference PC:

| Extension | `AssocIsDangerous` | Edit HRESULT | Edit command |
|---|---|---|---|
| `.bat` | 1 | `0x00000000` | Notepad |
| `.cmd` | 1 | `0x00000000` | Notepad |
| `.exe` | 1 | `0x80070483` | none |
| `.lnk` | 1 | `0x80070483` | none |
| `.url` | 1 | `0x80070483` | none |
| `.js` | 1 | `0x00000000` | Notepad |
| `.ps1` | 1 | `0x00000000` | PowerShell ISE |
| `.hta` | 1 | `0x80070483` | none |
| `.txt` | 0 | `0x00000000` | Notepad |
| `.docm` | 0 | `0x80070483` | none |
| `.vbs` | 1 | `0x00000000` | Notepad |
| `.msi` | 1 | `0x80070483` | none |

- Conclusion T008: every unsafe type with an edit verb opens an editor (Notepad or PowerShell ISE). Spec FR-025 and plan.md note N-2 stay: Edit is allowed for unsafe types. U3: a missing edit verb gives `0x80070483` here. The plan still needs only `S_OK`. `.docm` is not marked unsafe, so `AssocIsDangerous` is a risk signal, not a complete list (spec Assumptions). These are machine facts, not a Windows contract.
- OBSERVATION T010: P8 With `GIT_DIFFTOOL_EXTCMD` set, Git ran the `EXTCMD` program with 2 arguments (LOCAL, REMOTE). The stub did not run. Exit 0. The helper environment also held `BASE`.
- OBSERVATION T011: P9 A file changed to a symbolic link (`100644` to `120000`, name-status `T`): one stub call. Argument 1 = the old blob (9 bytes), argument 2 = a temp file with the link target text (7 bytes), argument 3 = the path. Git does not split it into a delete and an add (no `-B`).
- OBSERVATION T012: P10 A stub that exits 1, without `--trust-exit-code`: `git difftool` exit 0, no stderr. With `--trust-exit-code`: exit 128, stderr "fatal: external diff died, stopping at a.txt".
- OBSERVATION env: the helper sees `GIT_DIFFTOOL_NO_PROMPT`, `GIT_DIFFTOOL_TRUST_EXIT_CODE`, `GIT_DIFF_PATH_COUNTER`, `GIT_DIFF_PATH_TOTAL`, `GIT_DIFF_TOOL`, `GIT_DIR`, `GIT_EXTERNAL_DIFF`, `GIT_PAGER`, `GIT_PREFIX`, `GIT_WORK_TREE`, `GIT_EXEC_PATH`, and `GIT_EDITOR`. LOCAL, REMOTE, and MERGED are not exported; the sides come from the positional arguments (as R3 B1).
- Note: the first P9 run was not valid, because `ln -s` made a plain file. The valid run used `update-index` with mode `120000`.

Consequences for the plan:
- P1: `diff.<x>.command` stays in the trust class `difftool` (plan D4, spec FR-016).
- P2: `--tool` stops the guess. `tortoisemerge` passes the exec-path check but fails in Git; Arbareto shows Git's error as text (plan D2).
- P3: the clean filter runs in the equality check, so it needs trust (plan D3, D4).
- P4: "Parent → working file" pairs a rename when both paths are in the pathspec (plan D3).
- P8: the `difftool` environment policy must strip `GIT_DIFFTOOL_EXTCMD` (plan D4).
- P9: type-changed rows refuse in every variant (plan D3).
- P10: a tool exit is not a Git failure (plan D3).

### 2026-11-26: budget approval (T065)

- DECISION T065: the user approved plan.md "Budgets" B1 to B8 as proposed ("Approve all as proposed"). spec.md SC-010 uses these values.

### 2026-11-27: tracked probe runs T013, T008, T009, and T079 (Windows and Ubuntu-26.04)

Setup: Windows 11 build 26300.9974, AMD64, `git version 2.56.0.windows.2`, Bun 1.4.4. Distro `Ubuntu-26.04`, kernel 6.18.58.1-microsoft-standard-WSL2, x86_64, `git version 2.55.0`. Every Git process ran with `GIT_CONFIG_NOSYSTEM=1`, an empty owned `GIT_CONFIG_GLOBAL`, and the repository-local stub only. Every Git call had a timeout of 20 s. No case started a real tool, opened a file, or called ShellExecute. The lines print no local path: a final path is relative to a token whose own final path the case read the same way. Branch `013-file-menu-tools` at a8612475 plus the uncommitted probe files.

Runs and ORIGIN (paths relative to the l2 checkout):
- `bun test tests/git/file-tools-facts.test.ts` on Windows: ORIGIN `tests/git/file-tools-facts.ts`; 9 pass, 0 fail.
- `bun test tests/wsl/file-tools-facts.test.ts` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: ORIGIN `tests/git/file-tools-facts.ts` and `tests/wsl/file-tools-facts.test.ts`; 7 pass, 0 fail; the owned distro folder was removed (`exists=false`).
- `bun test tests/windows/file-tools-facts.test.ts` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: ORIGIN `tests/windows/file-tools-facts.test.ts`; 8 pass, 1 skip (T009), 0 fail.
- Control mutation: a scratch copy without `--trust-exit-code` in P10 printed ORIGIN of the copy and `P10.tool-exit-1 ... match=false` (trusted exit 0). A probe mismatch is a finding, so the test stays green by design.

Windows Git (T013, cases T004 to T007 and T010 to T012):

- `OBSERVATION T013: version expected="2.56.0.windows.2" observed="2.56.0.windows.2" match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T004: P1.without-attribute expected={"exit":0,"calls":["stub"]} observed={"exit":0,"calls":["stub"]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T004: P1.with-attribute expected={"exit":0,"calls":[{"tool":"other","argc":7}]} observed={"exit":0,"calls":[{"tool":"other","argc":7}]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T005: P2.nosuch expected={"exit":128,"stdout":0,"launched":[]} observed={"exit":128,"stdout":0,"launched":[]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T005: P2.tortoisemerge expected={"exit":128,"stdout":0,"launched":[]} observed={"exit":128,"stdout":0,"launched":[]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T005: P2.stub-control expected={"exit":0,"launched":["stub"]} observed={"exit":0,"launched":["stub"]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T006: P3.unchanged expected={"exit":0} observed={"exit":0} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T006: P3.equal-after-clean expected={"exit":0,"cleanRan":true} observed={"exit":0,"cleanRan":true} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T006: P3.different-after-clean expected={"exit":1,"cleanRan":true} observed={"exit":1,"cleanRan":true} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T007: P4.both-paths expected={"exit":0,"calls":[[{"name":"temp","sha256":"02d36ee22aefffbb3eac4f90f703dd0be636851031144132b43af85384a2afcd"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"big.txt","sha256":"absent"}]]} observed={"exit":0,"calls":[[{"name":"temp","sha256":"02d36ee22aefffbb3eac4f90f703dd0be636851031144132b43af85384a2afcd"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"big.txt","sha256":"absent"}]]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T007: P4.new-path-only expected={"exit":0,"calls":[[{"name":"/dev/null","sha256":"null"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"}]]} observed={"exit":0,"calls":[[{"name":"/dev/null","sha256":"null"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"}]]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T010: P8.extcmd expected={"exit":0,"calls":[{"tool":"other","args":[{"name":"temp","sha256":"5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"},{"name":"a.txt","sha256":"37079e81fb393509781ab94c6432782d80c827ddd9760c1a620f7f38de389f32"}]}]} observed={"exit":0,"calls":[{"tool":"other","args":[{"name":"temp","sha256":"5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"},{"name":"a.txt","sha256":"37079e81fb393509781ab94c6432782d80c827ddd9760c1a620f7f38de389f32"}]}]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T011: P9.name-status expected="T\u0000t.txt\u0000" observed="T\u0000t.txt\u0000" match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T011: P9.calls expected={"exit":0,"calls":[[{"name":"temp","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"},{"name":"temp","sha256":"8eab3a98ab87af62ca75f9a0643994d341d8e57f2365f878e59e26861144e139"},{"name":"t.txt","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"}]]} observed={"exit":0,"calls":[[{"name":"temp","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"},{"name":"temp","sha256":"8eab3a98ab87af62ca75f9a0643994d341d8e57f2365f878e59e26861144e139"},{"name":"t.txt","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"}]]} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T012: P10.tool-exit-1 expected={"plain":{"exit":0,"calls":1},"trusted":{"exit":128,"calls":1}} observed={"plain":{"exit":0,"calls":1},"trusted":{"exit":128,"calls":1}} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`
- `OBSERVATION T005: P2.job-processes expected="record" observed={"nosuch":{"exit":128,"processes":16,"launched":[]},"tortoisemerge":{"exit":128,"processes":19,"launched":[]},"stub":{"exit":0,"processes":38,"launched":["stub"]}} match=true git=2.56.0.windows.2 os=win32-10.0.26300-x64`

Ubuntu-26.04 Git (T013):

- `OBSERVATION T004: P1.without-attribute expected={"exit":0,"calls":["stub"]} observed={"exit":0,"calls":["stub"]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T004: P1.with-attribute expected={"exit":0,"calls":[{"tool":"other","argc":7}]} observed={"exit":0,"calls":[{"tool":"other","argc":7}]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T005: P2.nosuch expected={"exit":128,"stdout":0,"launched":[]} observed={"exit":128,"stdout":0,"launched":[]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T005: P2.tortoisemerge expected={"exit":128,"stdout":0,"launched":[]} observed={"exit":128,"stdout":0,"launched":[]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T005: P2.stub-control expected={"exit":0,"launched":["stub"]} observed={"exit":0,"launched":["stub"]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T006: P3.unchanged expected={"exit":0} observed={"exit":0} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T006: P3.equal-after-clean expected={"exit":0,"cleanRan":true} observed={"exit":0,"cleanRan":true} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T006: P3.different-after-clean expected={"exit":1,"cleanRan":true} observed={"exit":1,"cleanRan":true} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T007: P4.both-paths expected={"exit":0,"calls":[[{"name":"temp","sha256":"02d36ee22aefffbb3eac4f90f703dd0be636851031144132b43af85384a2afcd"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"big.txt","sha256":"absent"}]]} observed={"exit":0,"calls":[[{"name":"temp","sha256":"02d36ee22aefffbb3eac4f90f703dd0be636851031144132b43af85384a2afcd"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"big.txt","sha256":"absent"}]]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T007: P4.new-path-only expected={"exit":0,"calls":[[{"name":"/dev/null","sha256":"null"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"}]]} observed={"exit":0,"calls":[[{"name":"/dev/null","sha256":"null"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"},{"name":"new.txt","sha256":"b2256651b903199b5be8424fef5e1f643a606a4108926748bdb4b434e5686b64"}]]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T010: P8.extcmd expected={"exit":0,"calls":[{"tool":"other","args":[{"name":"temp","sha256":"5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"},{"name":"a.txt","sha256":"37079e81fb393509781ab94c6432782d80c827ddd9760c1a620f7f38de389f32"}]}]} observed={"exit":0,"calls":[{"tool":"other","args":[{"name":"temp","sha256":"5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03"},{"name":"a.txt","sha256":"37079e81fb393509781ab94c6432782d80c827ddd9760c1a620f7f38de389f32"}]}]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T011: P9.name-status expected="T\u0000t.txt\u0000" observed="T\u0000t.txt\u0000" match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T011: P9.calls expected={"exit":0,"calls":[[{"name":"temp","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"},{"name":"temp","sha256":"8eab3a98ab87af62ca75f9a0643994d341d8e57f2365f878e59e26861144e139"},{"name":"t.txt","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"}]]} observed={"exit":0,"calls":[[{"name":"temp","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"},{"name":"temp","sha256":"8eab3a98ab87af62ca75f9a0643994d341d8e57f2365f878e59e26861144e139"},{"name":"t.txt","sha256":"7d9e5aff7e4c0c8f4235c8eaac5671746c84b45e1ca44d0d379ed2007718f8a9"}]]} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`
- `OBSERVATION T012: P10.tool-exit-1 expected={"plain":{"exit":0,"calls":1},"trusted":{"exit":128,"calls":1}} observed={"plain":{"exit":0,"calls":1},"trusted":{"exit":128,"calls":1}} match=true git=2.55.0@Ubuntu-26.04 os=6.18.58.1-microsoft-standard-WSL2-x86_64`

Windows API (T008, T009, T079). `DETAIL T008` lines (not copied) hold the full edit command strings; the lines here keep only the program file name of `CommandLineToArgvW` argument 0:

- `OBSERVATION T009: P6 unverified reason=open-not-excluded: SHOpenWithDialog(OAIF_EXEC) opens the file for any choice but Cancel, and a handler can start outside the Job. The case did not run.`
- `OBSERVATION T008: P5..bat expected={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} observed={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..cmd expected={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} observed={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..exe expected={"dangerous":1,"editHr":"0x80070483","program":null} observed={"dangerous":1,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..lnk expected={"dangerous":1,"editHr":"0x80070483","program":null} observed={"dangerous":1,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..url expected={"dangerous":1,"editHr":"0x80070483","program":null} observed={"dangerous":1,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..js expected={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} observed={"dangerous":1,"editHr":"0x00000000","program":"NOTEPAD.EXE"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..ps1 expected={"dangerous":1,"editHr":"0x00000000","program":"powershell_ise.exe"} observed={"dangerous":1,"editHr":"0x00000000","program":"powershell_ise.exe"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..hta expected={"dangerous":1,"editHr":"0x80070483","program":null} observed={"dangerous":1,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..txt expected={"dangerous":0,"editHr":"0x00000000","program":"NOTEPAD.EXE"} observed={"dangerous":0,"editHr":"0x00000000","program":"NOTEPAD.EXE"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..docm expected={"dangerous":0,"editHr":"0x80070483","program":null} observed={"dangerous":0,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..vbs expected={"dangerous":1,"editHr":"0x00000000","program":"Notepad.exe"} observed={"dangerous":1,"editHr":"0x00000000","program":"Notepad.exe"} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T008: P5..msi expected={"dangerous":1,"editHr":"0x80070483","program":null} observed={"dangerous":1,"editHr":"0x80070483","program":null} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.junction-mklink-exit expected=0 observed=0 match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.junction-guid expected="<root>\\target" observed="<root>\\target" match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.junction-removed expected=false observed=false match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.symlink-folder-guid expected="<root>\\target" observed="<root>\\target" match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.symlink-removed expected=false observed=false match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.mounted-volume-folder expected="the\u0020volume\u0020GUID\u0020path" observed="unverified-none" match=false os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.smb-guid expected="record" observed="error-final-3" match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.smb-dos expected="<root-unc>\\target" observed="<root-unc>\\target" match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.onedrive-root-guid expected="<onedrive>" observed="<onedrive>" match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.onedrive-root-tag expected="record" observed={"attributes":"0x00000031","tag":"0x00000000","directory":true,"cloud":false,"mode":1} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.onedrive-subfolders expected="record" observed={"folders":12,"cloudTagged":0,"mode":1} match=true os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.onedrive-placeholder expected="a\u0020placeholder\u0020subfolder" observed="unverified-none\u0020mode=1" match=false os=windows-10.0.26300.9974-AMD64`
- `OBSERVATION T079: P11.wsl-folder-dos expected="<wsl-folder>" observed="<wsl-folder>" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-folder-dos-form expected="unc" observed="unc" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-target-guid expected="record" observed="error-final-3" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-rel-guid expected="record" observed="error-open-3" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-rel-dos expected="<wsl-folder>\\p11\\target" observed="error-open-3" match=false os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-abs-guid expected="record" observed="error-open-3" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-abs-dos expected="<wsl-folder>\\p11\\target" observed="error-open-3" match=false os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-root-dos expected="<wsl-root>" observed="<wsl-root>" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-root-symlink-guid expected="record" observed="error-final-3" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-root-symlink-dos expected="<wsl-root>" observed="<wsl-root>" match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`
- `OBSERVATION T079: P11.wsl-root-symlink-removed expected=false observed=false match=true os=windows-10.0.26300.9974-AMD64 distro=Ubuntu-26.04`

Results:
- T013: every Git probe gives the same result on Windows 2.56.0.windows.2 and on Ubuntu-26.04 2.55.0, and matches the scratch run of 2026-11-25. P2 starts no tool in WSL. Plan D2 to D5 stay unchanged.
- P2 Job records (Windows): `TotalProcesses` 16 for `nosuch`, 19 for `tortoisemerge`, and 38 for the stub control; the stub log stays empty for both refusals. The Job gives counts, not image names, so "no process other than Git and its helper starts" stays unverified. The distro has no Job, so the WSL run has the empty stub log only.
- T008: all 12 types match the scratch table. FR-025 and note N-2 stay.
- T009: P6 stays unverified. `SHOpenWithDialog` with `OAIF_EXEC` opens the file for any choice but Cancel, and a handler can start outside a Job, so no case can exclude an open. The zone-prompt code stays unverified too (R7).
- T079: a junction and a symbolic-link folder give the target final path. No mounted-volume folder exists on this host. On a loopback SMB share (`\\localhost\<drive>$`) and on the WSL share, `VOLUME_NAME_GUID` fails with Win32 error 3, and `VOLUME_NAME_DOS` gives the UNC form. Windows does not follow a distro directory symlink over the WSL share: the open fails with Win32 error 3 for a relative and an absolute target. A Windows directory symlink to the distro share root gives the share root in the DOS form. The test process has placeholder mode 1 (`PHCM_DISGUISE_PLACEHOLDER`), and no top-level OneDrive folder shows a cloud reparse tag, so the OneDrive placeholder case is unverified here. No case ran on a share of a remote server, so that case stays unverified.
- T079 conflicts with plan D7 and D13 (stopped, not changed): D7 reads `VOLUME_NAME_GUID`, which fails for every loopback SMB share folder and every WSL-share folder, so Save as there would always refuse `unreadable`, and D13 cannot select the WSL rule from that read. D13 and T070 assume that a distro symlink in the chosen path resolves in the distro; Windows does not open such a path at all. The main session decides the change.

### 2026-11-27: P11 decisions (T079)

- DECISION T079: plan D7 reads each final path (the chosen folder, the worktree root, the Git directory, the common directory) with `VOLUME_NAME_GUID`, and with `VOLUME_NAME_DOS` when that read fails. The repository folders get both forms where each read succeeds. The check compares only the same form. A repository final path that equals the chosen folder's final path, or is a component prefix of it, refuses `in-repository`. No readable form for a folder refuses `unreadable`. Spec FR-032, data-model §6, and contract Δ3 and Δ4 follow.
- DECISION T079: a loopback alias of a local repository, such as a `\\localhost\C$\…` path, is not detected. The user picks that path on purpose in the dialog. The rule guards against an accidental overwrite (R6.9, spec Assumptions).
- DECISION T079: plan D13 selects the WSL rule when the DOS final path of the chosen folder is on the WSL share of the repository's distro. A path through a distro symlink fails at the shell open and refuses `unreadable`; nothing is written. The `canonical` step still resolves the folder inside the distro before the identity probe. A Windows symlink to the share root follows the share rule. T070 follows.
- DECISION T079: T079 is done (commit d8d291f7, the P11 lines above). The mounted-volume folder (none on this host) and the OneDrive placeholder (T068 in T075) stay unverified.
- DECISION T009: T009 stays open, and P6 stays unverified. `SHOpenWithDialog` with `OAIF_EXEC` opens the file for any choice but Cancel, so no safe probe exists. The shell handles the HRESULTs through fakes (T037, T040).

### 2026-11-27: decisions after the P11 docs pass

- DECISION T037 (main session, 2026-11-27): `HRESULT_FROM_WIN32(ERROR_CANCELLED)` (`0x800704C7`) maps to `canceled`. `IModalWindow::Show` documents this value for Cancel; `SHOpenWithDialog` does not, so it stays unverified for that call (P6). Every other failure HRESULT maps to `failed{hresult}`. T037 tests both mappings through the fake.
- DECISION (main session, 2026-11-27): Save as refuses `unreadable` when it cannot open a repository folder or read any final-path form of it. A repository folder with no form in common with the chosen folder counts as no match (plan D7).
- DECISION (main session, 2026-11-27): the B8 service memory cap bounds every run. The maximum over all runs counts, as in the 008 memory budgets (plan "Budgets").
- CONTROL T049 (planned): mutation 4b drops `Difftool` from the `Kind::Registered` arm in `policy_fits`, or drops the `GIT_DIFFTOOL_` prefix from the `difftool` policy. T044 or T045 must turn red. T049 appends the result here.

### 2026-11-28: WP2 verification (T029)

Setup: Windows 11 build 26300.9974, AMD64, `git version 2.56.0.windows.2`, Bun 1.4.4. Branch `013-file-menu-tools` at a7e96f6d plus the uncommitted WP2 files. Every service ran with `GIT_CONFIG_NOSYSTEM=1`, an empty owned `GIT_CONFIG_GLOBAL`, and the repository-local stub tools only. No case started a real diff tool or opened a file. Each control ran in place on the l2 checkout and was restored from a scratch backup with an equal SHA-256.

- CONTROL T029 mutation 1: drop `--tool=<name>` from `difftoolArgs` (`src/git-service/commands.ts`). The T018 case "Parent → this commit: each row gets its sides" turned red (0 pass, 1 fail; the argument arrays lacked `--tool=stub`). ORIGIN `src/git-service/file-tools.ts` in the l2 checkout. The fixture sets `diff.tool=stub`, so Git ran the stub, not a guessed tool.
- CONTROL T029 mutation 7: drop the size bound of the revision copy (`writeVersion` in `src/git-service/file-tools.ts`). The T021 case "a blob above REVISION_FILE_BYTES (test override)" turned red (0 pass, 1 fail; the result was `succeeded` instead of `failed` with `OUTPUT_LIMIT`). ORIGIN `src/git-service/file-tools.ts` in the l2 checkout.
- OBSERVATION T018: `merged.parent-commit name=old.txt sha256=absent`, `merged.parent-working name=old.txt sha256=absent`, and `merged.staged name=n.txt sha256=absent`: for a renamed row, Git passes MERGED as the old path, which is absent in the working tree. This also holds for the staged Commit-view row, which no probe covered before (plan D3).
- OBSERVATION T018: with `--cached`, Git passed the working file `m.txt` as REMOTE in place of a temp copy, because the index blob and the working file were equal (diff.c `reuse_worktree_file`). The bytes equal the index blob. A tool that writes REMOTE of a staged row can therefore write the working file. Arbareto does not refuse the row (plan D3 keeps Git's difftool behavior).
- OBSERVATION T019: `mergetools/bc` is a regular file in the exec path of the test Git, so `bc3` resolves through `bc` (resolver only; no tool started).
- RUN T029: before the implementation, the six new suites and `tests/contracts/wsl-route.test.ts` failed on an export of a7e96f6d (0 pass, 7 fail: `file-tools.ts` and `linuxPathOf` absent). `bun run test:contracts`: 7382 pass, 37 skip, 0 fail, 150 files. `bun run test:git`: 3199 pass, 26 skip, 1 fail, 162 files, 13,415 s; every ORIGIN line names the l2 checkout; no skip belongs to T018 to T023.
- FINDING T029: the one red case is `tests/git/portable-imports.test.ts` "shared source outside the platform files holds no native path rule". Its scan bans the token `win32` in shared source. The WP1 contract fields `win32` in `src/contracts/channel.ts` (2) and `src/contracts/envelope.ts` (4) hit it. An export of a7e96f6d fails the same case with the same hits, so the failure comes from WP1 (T016). In the full run, the scan also listed `src/git-service/file-tools.ts: win32 x3`; WP2 then mapped the `shellOpen` reply without naming that field, so the file no longer holds the token. The test rule or the field name needs a decision.
- DECISION T029 (main session, 2026-11-28): the field is `hresult`, the name that 005 `DeleteEntryKept` already uses for an OS error number. `shellOpen`, `openFile`, `fileMove`, and the `rename-file` result use it. `fileMove` sends `HRESULT_FROM_WIN32` of the `RtlNtStatusToDosError` code, an exact mapping. The `portable-imports` rule stays unchanged.
- RUN T029 after the full run: the edits after it (the `shellOpen` reply mapping in `src/git-service/file-tools.ts`, an unstaged type-change case, the `outputTail` bound cases, a `shellOpen` reply case, and comment wording) reran gated: the six file-tools suites, `portable-imports`, `wsl-route`, and `groups`: 93 pass, 1 fail (the finding above); then `tests/git/file-tools-revision.test.ts` with the new reply case: 4 pass, 0 fail. ORIGIN lines name the l2 checkout.
- DECISION WP2 fix round (main session, 2026-11-28): the errno table of the service's local writes (`writeError`, `src/git-service/file-tools.ts`). EACCES and EPERM give `access-denied`. EBUSY gives `sharing-violation`. EIO gives `io-error`. ENOSPC gives `disk-full`. EROFS gives `read-only-volume`. Every other errno, and a missing errno, gives `other-error`. Source: libuv `uv_translate_sys_error` (`src/win/error.c`) maps `ERROR_ACCESS_DENIED` to `UV_EPERM`, `ERROR_SHARING_VIOLATION` to `UV_EBUSY`, `ERROR_DISK_FULL` to `UV_ENOSPC`, and `ERROR_WRITE_PROTECT` to `UV_EROFS`. The Rust `status_code` maps the same NTSTATUS facts.
- KNOWN GAP WP2 fix round: the WSL Perl `code` of `perlHead` (`src/contracts/wsl-process.json`) maps only EACCES and EIO. It stays unchanged, because Save as and the revision copy write only to the local revisions folder.
- DECISION WP2 fix round: a diff tool child does not count toward the per-operation diagnostic budget (contract Δ4 "Byte caps"). A tool that wrote more stderr than the budget was stopped, and the user lost unsaved edits. The 004 `mergetool` policy keeps the 001 rule; this is a known item.
- FINDING WP2 fix round, T022: `saveFiles` takes only rows of a retained History listing. The listing runs `diff-tree -r -z --raw` without `-t` (`commitChangesArgs`, `src/git-service/commands.ts`), and `RawEntry.kind` is `file`, `link`, or `submodule`. No folder row reaches the service, so `folder` left `SAVE_REFUSALS`. Spec FR-034 keeps folder rows as a view state.
- RUN WP2 fix round (2026-11-28), red before the service edits: `file-tools-revision` (crafted `a\..\..\y.exe` entry: `openFile` working and `revealPath` did not refuse; ENOTDIR revisions folder: not `{error}`), `file-tools-difftool` (stderr above the budget: `OUTPUT_LIMIT`; a throwing child: the sibling tool was ended before it logged; command-line bound: `OUTPUT_LIMIT`; non-UTF-8 path: `UNSUPPORTED_COMPARISON`), `file-tools-save` (no `saveClose cancel` after a `saveOpen` refusal; Cancel at the end gave no value; ENOTDIR gave no `{error, removed}`; no `writeError`), and the contract cases. ORIGIN lines name the l2 checkout.
- RUN WP2 fix round, green: the six file-tools suites, `portable-imports`, `wsl-route`, `file-tools-contract`, and `groups`: 146 pass, 0 fail after the `saveOpen` refusal case counted only `saveWrite` frames. `bun run test:contracts`: 7390 pass, 37 skip, 0 fail, 150 files. `tests/wsl/trust.test.ts` on Ubuntu-26.04: 9 pass, 0 fail. `cargo check --locked`: green. ORIGIN lines name the l2 checkout.
- CONTROL WP2 fix round, mutation 7 on the new `writeVersion`: drop the `size > max` check; the T021 bound case turned red (0 pass, 1 fail).
- CONTROL WP2 fix round, mutation 1: drop `--tool=<name>` from `difftoolArgs`; the T018 case "Parent → this commit: each row gets its sides" turned red (0 pass, 1 fail; five expected argument arrays lacked `--tool=stub`). Adjacent suites (`reveal-path`, `bun-runner`, `git-runner`, `commit-preflight`, `branch-ops`): 147 pass, 1 skip, 0 fail.
- OBSERVATION WP2 fix round: the T018 case "Parent → this commit: each row gets its sides" failed once before any service edit. The stub log held interleaved records of two parallel children. The next runs passed.
- FIX WP2 analyze round (F1): each stub call writes its block into its own file `<log>.<start ns>.<pid>` (`tests/git/file-tools-harness.ts`). `stubCalls` reads the files in name order, and `stubCount` counts them. Parallel children can no longer mix their records.
- RUN WP2 analyze round (2026-11-28): the route test of `listingParts` failed on the c27c51bc service files (0 pass of the case). Green after the change: `file-tools-difftool` three times (16 pass, 0 fail each), and the paths, revision, save, resolve, trust, facts, `portable-imports`, `wsl-route`, `file-tools-contract`, `groups`, and `reveal-path` suites (141 pass, 0 fail). ORIGIN lines name the l2 checkout.
- CONTROL WP2 analyze round (G1): with `discard` removing nothing, the injected-fault cases of T021 and T022 turned red (0 pass, 2 fail).
- RUN T029 final (HEAD 0cb019f7, 2026-11-28, gated): `bun run test:contracts`: 7390 pass, 37 skip, 0 fail, 150 files, 748 s; all 461 ORIGIN lines name the l2 checkout. `bun run test:git`: 3215 pass, 26 skip, 0 fail, 162 files, 13,208 s; every code ORIGIN line names the l2 checkout (8 more lines are `GLOBAL_ORIGIN` lines of the fixture home `.gitconfig`). Control mutations 1 and 7 turned red on this round's code (see above). T029 is done.
- FINDING T081 (2026-11-28, after the 012 merge 2bdf28a6): 005 research R19 shows that Git for Windows reads `\` as a separator and resolves a drive-prefixed or rooted pathspec item on disk, also with `--literal-pathspecs`. In 013, four places passed a listing path to Git without that check on the native Windows route: the `openDifftool` paths of History rows and of Commit-view rows (`git difftool ... -- <path> [<old>]`, and `diff --quiet` for the working variants), the `cat-file --filters --path=<p>` of "Open this version" when the last name is valid (such as `C:/x`), and the `cat-file --path=<p>` of each Save as item. `openFile` `working` and `revealPath` were already covered by the native `Component` check of `listingParts`, which is stricter. T081 adds `windowsPathspecRefusal` to the four places.
- RUN T081 (gated, 2026-11-28): red on the 2bdf28a6 `file-tools.ts`: the name `C:\nonexist_zz9\x` gave `GIT_FAILED` with "fatal: Invalid path 'C:/nonexist_zz9'" from two Git processes that took the name, and Save as of it succeeded (0 pass, 1 fail). Green: the new case, the `file-tools-*` suites, `portable-imports`, and `file-tools-contract`: 118 pass, 0 fail. `bun run test:contracts`: 7397 pass, 37 skip, 0 fail, 151 files. The groups test passes. Every ORIGIN line names the l2 checkout. Owed: typecheck and a full `test:git` after the 012 merge 2bdf28a6, at T035.

### 2026-11-29: T081 analyze fixes

- DECISION (main session, 2026-11-29): WP1 and WP2 went ahead while the WP0 tasks T002, T003, T009, T066, and T080 stayed open. T014 also stayed open; the main session ticks it after the review of this fix round. Each open task blocks only this: T002 blocks T080 and T014. T003 (mockup) blocks WP5a (T050 to T052 and the WP5a header) and WP5b. T009 blocks nothing; it left the T014 dependencies, and T079 ran under the T009 decision of 2026-11-27. T066 (probe P7) blocks T050 and so WP5a. T080 blocks T060 and so WP5b. tasks.md "Dependencies and parallel work" states the same.
- DECISION H2 (main session, 2026-11-29): Save as checks `name` first, as FR-028 and "Open this version" do. Then `pathspecRefused` checks every item (`saveFiles`, `src/git-service/file-tools.ts`). A one-file target has no component check, so `path` stays its only refusal for a Windows path name. A shared folder above the layout, such as `C:` for `C:/x` and `C:/z`, also reaches `path`. FR-033 and data-model §6 stay unchanged.
- DECISION M2 (main session, 2026-11-29): plan.md D12 gains the `path` texts of the diff tool and Save as: "This path name is not supported." Both are proposed and wait for the user review in T003.
- FIX C1: the T081 Commit-view case writes the index with `writeIndex` (004 T181). It covers a staged row and an unstaged row per name, and a staged rename from `sub\b`. The case asserts the rename source and that no Git process or stub tool takes a name. Commit-view rows are no longer untested.
- FIX L3: the History rows of the T081 case are `M`, so "Parent → this commit", "Parent → working file", and "This commit → working file" each reach the path check. The rename row runs the two variants that pass its old path.
- RUN T081 fix round (gated, 2026-11-29, HEAD adb14781 plus the uncommitted fix): `bun run typecheck` exit 0. `bun run export:schemas --check` exit 0. The six `file-tools-*` suites, `portable-imports`, and `file-tools-contract`: 110 pass, 0 fail. Every ORIGIN line names the l2 checkout.
- CONTROL T081 C1: without the Commit-view `pathspecRefused` check, the Commit-view case turned red (3 pass, 1 fail): the staged row `C:\nonexist_zz9\x` gave `GIT_FAILED` with "fatal: Invalid path 'C:/nonexist_zz9'", and one Git process took the name. The History case stayed green. Restored; the SHA-256 is equal.
- CONTROL T081 H2: on the adb14781 `file-tools.ts`, which checks `path` first in Save as, the History case turned red (3 pass, 1 fail): Save as of `ok.txt` and `sub\b` gave `path`, not `name`. Restored; the SHA-256 is equal.
- RUN T017 rerun (gated, 2026-11-29, same tree): `bun run typecheck` exit 0; `bun run export:schemas --check` exit 0; `bun run test:contracts`: 7397 pass, 37 skip, 0 fail, 151 files; `bun run test:fast`: 7564 pass, 37 skip, 0 fail, 153 files reported (parallel 7455 pass, serial 109 pass). All 463 ORIGIN lines of `test:contracts` and all 482 of `test:fast` name the l2 checkout.
- CONTROL T017: without the `GIT_DIFFTOOL_` prefix in the `difftool` policy (`src/contracts/git-environment.json`), `bun run test:contracts` turned red (7396 pass, 37 skip, 1 fail): "contract Δ6 environment policy difftool > difftool is the mergetool policy plus the GIT_DIFFTOOL_ prefix and three removed variables". Restored; the SHA-256 is equal. T015 to T017 keep their ticks.

### 2026-11-29: WP3 (T030 to T035)

- PROBE WP3 `update-index` (2026-11-29, `git version 2.56.0.windows.2`, a scratch repository): `update-index -z --index-info` with the lines `0 <zero-oid> TAB a.txt` and `100644 <oid> TAB .git/x` exits 0 and prints "Ignoring path .git/x". Git applies the remove line and skips the add line. The same holds for `sub/git~1`, `.GIT/x`, `x/.git`, `CON.txt`, and `a\b`. So plan.md D8 step 2, spec FR-038, and M7 cannot rest on an exit code for these targets. The 008 candidate entry compare (`changedSet`, `src/git-service/file-publish.ts`) refuses such a candidate: `GIT_FAILED` with the cause `verification`, without `outputTail`, and nothing is published.
- FINDING WP3: T030 asks for `outputTail` for a `.git/x` and a `sub/git~1` target. `prepareFiles` (`src/git-service/multi-publish.ts`) attaches the tail only to an `update-index` exit other than 0, so these two cases give no tail. An injected `update-index` exit 128 keeps the tail case.
- DECISION F1 (main session, 2026-11-29), proposed, awaiting the user: Arbareto never reads "Ignoring path", and `multi-publish.ts` stays unchanged. For these targets, the result is `GIT_FAILED` with the cause `verification` and no `outputTail`, and nothing is published. The T030 case asserts the safety facts in place of the tail. Spec M7, FR-038, Edge Cases, and Assumptions, plan.md D8 step 2 and the test list, and T030 carry the same proposal mark.
- PROBE WP3 intent-to-add (same Git): `git rm --cached x.txt` and `git add -N x.txt` for a path that HEAD holds give the porcelain v2 record `1 DA N... 100644 000000 100644 <oid> <zero-oid> x.txt`, and `ls-files -v` prints the tag `H`. For a path that HEAD lacks, the record is `.A` with `mH` and `mI` `000000`. `status.ts` `intentToAdd` reads only the `.A` form. `src/git-service/file-move.ts` reads the flag from the index bytes on the native route and from the snapshot on a WSL route.
- FINDING F3 (from the code): on a WSL route, `canonicalIndex` gives no index bytes (`raw: {link}`), so `frameOf` keeps the snapshot flag, which is false for a `DA` entry. `observeStop` then refuses the entry with `staged`, because the record has X = `D` and `xy[0] !== "."`. So a WSL `stop-tracking` refuses a `DA` entry, with the wrong reason (`staged`, not `index-flag`). A WSL `rename-file` refuses `UNSUPPORTED_REPOSITORY` before this read. T072 records this as a precondition. T082 (LOW) owns the `status.ts` rule. The T031 case shows the native facts: the native route refuses `index-flag`, and the snapshot holds the `DA` record with X = `D` and no intent-to-add flag.
- OPEN T003 (case-variant parent, no code change): a rename to `SUB/x.txt`, where the folder on disk is `sub`, passes the review, because the target is absent and its parent opens as a folder. The index then names `SUB/x.txt`, and the file lands in `sub`, so the index name and the disk name differ in letter case. The T003 mockup review decides whether the dialog or the service must refuse it.
- FINDING WP3: the payload schema (`RenameTarget`, `src/contracts/envelope.ts`) refuses a `to` that is not strict UTF-8 with `INVALID_REQUEST` (contract Δ8). Data-model §8 and plan.md D8 name `path` for it, which the service never reaches. The T030 case asserts `INVALID_REQUEST`.
- RUN T030 and T031 red (gated, 2026-11-29, before `src/git-service/file-move.ts` existed, first version of the test file): `bun test tests/git/file-move.test.ts`: 1 pass, 18 fail, 1 file. 16 reviews gave `SERVICE_UNAVAILABLE`, because no handler served the two actions. The ORIGIN case failed on the absent `src/git-service/file-move.ts`. The one pass is the contract Δ8 schema case, which WP1 code decides. Every ORIGIN line names the l2 checkout.
- BLOCKED WP3 (2026-11-29): the gate wait for the green run ran from 04:52 to 07:52 and reached its 180-minute limit. Packaged runs of another agent held the gate the whole time: `bun test tests/windows/history-revert-perf.test.ts` with the 1,000-file and 10,000-file cases, one after the other, beside `arbareto.exe` of an app-folder copy. A check at 07:57 found the gate still busy. The runs below took place after the gate became free at 08:33.
- RUN T030 to T034 first green attempt (gated, 2026-11-29, HEAD 6ec2b661 plus the WP3 files): `bun test tests/git/file-move.test.ts`: 16 pass, 3 fail, 79 s. Two expected values were wrong in the test, not in the code: the tail keeps the line feed of Git's last line, and the LOCKED path did not end in a backslash and `index.lock`. The test now asserts `fatal: injected update-index failure` with its line feed, and `path` by `index\.lock$` as the 008 tests do.
- RUN T030 to T034 green (gated, 2026-11-29, final test file with the F1 safety assertions and the `DA` cases): `bun test tests/git/file-move.test.ts`: 19 pass, 0 fail, 0 skip, 1 file, 86 s. All 11 ORIGIN lines name the l2 checkout, among them `src/git-service/file-move.ts` and `src/git-service/session.ts`. Result shape for the `.git/x` and `sub/git~1` targets: state `failed`, code `GIT_FAILED`, result `{action: "rename-file", outcome: "unchanged"}`, one `update-index` call, no `published` reply in `indexPublishes`, no `fileMove` frame, and the source index entry, the raw index digest, and every working SHA-256 unchanged.
- RUN WP3 shared code, 008 and 012 suites (gated, 2026-11-29): `bun test` with `tests/git/revert-bytes`, `revert-facts`, `revert-files`, `revert-frame`, `revert-lines`, `revert-races`, `revert-refusal`, `revert-staged`, `revert-unstaged`, `revert-write-kinds`, `history-revert-facts`, `history-revert-files`, `history-revert-lines`, `history-revert-races`, `history-revert-refusal`, `history-revert-reset`, `history-pick-files`, `history-pick-lines`, `history-pick-refusal`, and `history-reset-commit` (`.test.ts` each): 364 pass, 0 fail, 0 skip, 20 files, 1,195 s. All 21 ORIGIN lines name the l2 checkout.
- RUN WP3 runner and shell double (gated, 2026-11-29): `bun test` with `tests/git/bun-runner`, `index-lock`, `portable-imports`, `workbench-busy`, `workbench-facts`, and the seven `file-tools-*` suites: 206 pass, 1 skip, 0 fail, 12 files, 313 s. The skip is the existing WSL-only case "T019 the WSL detail mode". All 32 ORIGIN lines name the l2 checkout.
- CONTROL WP3 mutation 5 (2026-11-29): without the line `if (records.some((e) => e.xy?.[0] !== ".")) return unavailable("staged");` in `observeStop`, `bun test tests/git/file-move.test.ts` turned red: 18 pass, 1 fail, 70 s. The case "staged, untracked, submodule, index-flag, and unborn refuse" got a token in place of `staged`. `file-move.ts` has no committed version, so a scratch backup restored it: the SHA-256 before the mutation and after the restore is `849601c9117b6d1eafc2afe462160b5b95ae95d8375d26252c8f2f8d391b0c95`. The green run above ran on the restored file.
- RUN WP3 `bun run typecheck` (2026-11-29, final tree): exit 0.
- RUN WP3 `bun run test:contracts` (gated, 2026-11-29, final tree): 7397 pass, 37 skip, 0 fail, 151 files, 726 s. The groups test passes with `tests/git/file-move.test.ts` in `parallel`. All 463 ORIGIN lines name the l2 checkout.
- STATUS WP3 (2026-11-29): T030 to T034 are done by the runs above. T035 stays open until the full `test:git` runs.
- OWED T081 (2026-11-29): `bun run typecheck` after the 012 merge 2bdf28a6 is exit 0 on the WP3 tree. The full `test:git` after that merge stays owed. The main session schedules it with T035. Done: see "2026-11-29: T035 full test:git after the 012 merge (e0e72428)".

### 2026-11-29: T035 full test:git after the 012 merge (e0e72428)

- RUN after-merge checks (gated, 2026-11-29, HEAD e0e72428, clean tree): `bun run typecheck` exit 0, 5 s. `bun run export:schemas --check` exit 0 ("Schema files are current"). `bun test tests/contracts/groups.test.ts`: 1 pass, 0 fail.
- RUN T035 full `bun run test:git` (gated, same tree, with the full-run lock): 3271 pass, 26 skip, 0 fail, 163 files, 13,532 s. All 1002 ORIGIN lines name the l2 checkout. Eight more lines are `GLOBAL_ORIGIN` lines of the fixture home `.gitconfig`. Every 008 and 012 suite is in this run.
- STATUS T035 (2026-11-29): done by this run and by "CONTROL WP3 mutation 5" in the WP3 entry. The full `test:git` that T081 owed is this run.

### 2026-11-29: WP4b (T044 to T049)

Setup: Windows 11 build 26300.9974, AMD64, `git version 2.56.0.windows.2`, Rust `stable-x86_64-pc-windows-msvc` (rustfmt 1.10.0, 2026-09-28). Tree: HEAD 9ca04537 plus the uncommitted WP4b files. Every run used the default target folder `src-tauri/target` of the l2 checkout. Each cargo command started only on an exact 0 of the test gate.

- BLOCKED WP4b (2026-11-29): the gate wait for the first cargo command ran from 10:10 to 16:10. Packaged perf runs of another agent held the gate (`tests/windows/history-revert-perf.test.ts`, then `tests/windows/revert-perf.test.ts`, beside `arbareto.exe` of an app-folder copy and a live full-run lock).
- RUN T044 to T047 red (gated, 16:10): a scratch patch stubbed the new entry points (no `shellOpen` and `fileMove` dispatch, `publishing` without the new markers, `check_move` and `MoveChecked::rename` give `Failed(0)`, `set_session` and `remove_ended_revisions` do nothing). `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- file_move shell_open revisions_cleanup difftool index_publish_under_each index_publish_refuses_another_marker`: 4 pass, 12 fail, 75 s. The 12 failures are the new cases, each on a stub value. The 4 passes are cases of landed code (`policy_fits` `difftool`, the `difftool` limits, the `difftool` environment, the index publication refusal list). ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. A scratch backup restored both files; the SHA-256 of all five files is equal.
- FINDING T049 (first green attempt, 16:12, 706 pass, 1 fail): `rename_as` (`src-tauri/src/file_replace.rs`) passed the length `offset_of(FileName) + name bytes`. For a 1-unit name, that is 22 bytes, below the 24 bytes of `FILE_RENAME_INFORMATION`. `NtSetInformationFile` refused the rename with the Win32 code 24 (`ERROR_BAD_LENGTH`) after `RtlNtStatusToDosError`; the reply was `failed{hresult: 0x80070018}`. The status itself was not printed. The TypeScript twin adds 2 bytes for a terminating null, so it never hits this. The defect also affects the 008 `fileReplace` `working` rename, which shares `rename_as`, for a working file with a 1-unit name. The ignore targets and `index` never have a 1-unit name. FIX: the passed length is at least the size of the structure. The move case now also moves a file to the 1-unit name `y`.
- RUN T044 to T049 green (gated, 16:15): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 707 pass, 0 fail, 16 ignored, 101 s. ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning.
- RUN T044 capabilities (gated, 16:18): `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- file_move shell_open revisions_cleanup --nocapture`: 11 pass, 0 fail, and no `SKIP` line. So the junction cases and the private reparse-tag cases ran.
- CONTROL T049 mutation 4 (16:17): `replace = true` in `fileMove` (`MoveChecked::rename` passes `ReplaceIfExists` 1). `cargo test ... --lib -- file_move`: 6 pass, 2 fail, 15 s. Red: `a_move_without_replace_refuses_an_existing_target_and_keeps_both_files` (T046) and `a_file_move_under_rename_file_moves_the_checked_file_without_replace` (T044) got `moved` in place of `target-exists`. Restored from a scratch backup; the SHA-256 is equal.
- CONTROL T049 mutation 4b (16:17): drop `Difftool` from the `Kind::Registered` arm of `policy_fits`. `cargo test ... --lib -- difftool`: 2 pass, 1 fail, 30 s. Red: `the_difftool_policy_fits_a_registered_run_and_no_bootstrap_run` (T044) got no exit, because the shell refused the run. Restored from a scratch backup; the SHA-256 is equal.
- CONTROL T049 mutation 4b, second form (16:23), for T045: drop `GIT_DIFFTOOL_` from the `removePrefixes` of the `difftool` policy (`src/contracts/git-environment.json`). `cargo test ... --lib -- difftool`: 2 pass, 1 fail, 21 s. Red: `difftool_is_the_mergetool_environment_without_the_diff_tool_variables` (T045): "GIT_DIFFTOOL_EXTCMD reaches the child". Restored from a scratch backup; the SHA-256 is equal.
- RUN T044 to T049 final tree (gated, 16:23, after comment edits only): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 707 pass, 0 fail, 16 ignored, 99 s, ORIGIN `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning.
- FINDING WP4b: WP4a (T036 to T043) has not landed; `src-tauri/src/open_file.rs` exists in no branch. `shellOpen` therefore ends its walk in an injectable launch (`ShellLaunch`, `set_shell_launch`), as reveal does with `RevealShow`. Without a registered launch, `shellOpen` refuses `PROCESS_OWNERSHIP_FAILED` before the walk and opens nothing. T040 must register the `open_file.rs` launch.
- FINDING WP4b: no task held the session mutex that data-model §5 needs. Without the hold, a second shell start removes the revision copies of a running shell. WP4b adds `set_session` (a holder thread takes `Local\Arbareto-revisions-<sessionId>` and keeps it until the next service exit) and `remove_ended_revisions` (the shell-start cleanup). Neither is called yet: `service.rs` `open_session` must call `set_session` with the handshake session ID, and the shell start must call `remove_ended_revisions` before the first handshake. Both call sites are outside the WP4b files, so T048 stays open.
- FINDING WP4b: contract Δ4 gives `shellOpen` and `fileMove` no deadline reply. At the walk deadline, the shell sends `refused` `UNKNOWN_TARGET`, as reveal does. The deadline comes before the launch or the rename, so nothing opens and nothing moves.
- FINDING WP4b: contract Δ4 names only the rename status for `failed{hresult}`. A failed open of a target folder in the no-reparse walk (an absent folder, a junction) also replies `failed{hresult}`, with `HRESULT_FROM_WIN32` of the `RtlNtStatusToDosError` code of the open status. The service then reports `index-only{hresult}`.
- DIFFERENCE T048 from the TypeScript twin (`tests/git/win32.ts` `moveFile`), from the twin code, not run: the shell walks both paths from the worktree root without a reparse point. The twin opens them by full path, so it follows a reparse point in a folder component. In the shell, a junction in the source folders gives `identity`, and a junction in the target folders gives `failed`; the twin code would rename through such a junction. In the shell, an absent target folder gives `0x80070002` (measured: the open of the missing name). The twin gets the code of its full-path rename, which was not measured. The twin follows a final reparse point for the `case-only` check, and the shell opens the reparse point itself. Both rename once with `FileRenameInformation` and no replace. The twin's `.git` name rule is kept; the shell adds an identity guard against the Git directory and the common directory on both paths.
- GAP WP4b: for `shellOpen`, an `error` fact of the walk and a path outside the root give the generic `refused` `UNKNOWN_TARGET`, as reveal does. Contract Δ4 lists no such reply. No test reaches the `error` fact arm.
- GAP WP4b: the WSL route of `shellOpen` shares `walk_entry` with reveal. Only the reveal WSL test covers that walk; no `shellOpen` WSL test exists.
- GAP WP4b: until `service.rs` calls `set_session`, `shellOpen` without `repositoryId` refuses `UNKNOWN_TARGET`, so every "Open this version" refuses.
- CHANGE WP4b: `reveal` now walks through the shared `walk_entry`, with no change of its replies. The reveal tests stay green.
- STATUS WP4b (2026-11-29): T044 to T047 are done by the runs above. T048 and T049 stay open until the main session places the `set_session` and cleanup calls and WP4a registers the launch.

### 2026-11-29: WP4b completion (T048, T049, T083)

Tree: HEAD 8f513e71 plus the uncommitted edits below. Same host, Git, and toolchain as the first WP4b round. Each command started only on an exact 0 of the test gate.

- DECISION (main session, 2026-11-29): the WP4b scope widens to `src-tauri/src/service.rs` and `src-tauri/src/lib.rs` for two calls. Call 1: `Service::open_session` calls `ProcessRequests::set_session` with the handshake session ID before `ipc.set_session`. Call 2: the shell start calls `remove_ended_revisions` before the first handshake. `lib.rs` needs no change.
- DEVIATION WP4b (implementer, open for the main session): `Service::start` runs call 2 on a new thread right after `ProcessRequests::new`, not inline. Reason: a removal of large revision copies would sit on the cold-start path; this cost is not measured. A new thread also owns no session mutex. The thread can still run after the first handshake. This stays safe: a session folder exists only after the service writes a copy for an `openFile` or `saveFiles` request. The renderer reaches the service only after `ipc.set_session` (without a session ID, `Ipc` fails each request with `SERVICE_UNAVAILABLE`, `ipc.rs`), and `ipc.set_session` runs after `set_session` took the mutex. When that take fails, `shellOpen` has no revisions root, so a removed copy is never opened. The alternative is one inline line, `requests.remove_ended_revisions();`, at the same place.
- GAP T048: no cargo test reaches the two call lines. `Service::start` needs a Tauri `AppHandle`, and `open_session` needs a running service process; the `service.rs` test `Shell` builds only `ProcessRequests`. The behavior of both calls has its own test: `the_revisions_cleanup_removes_a_folder_whose_mutex_it_can_take_and_keeps_a_held_one` (a held session stays; an ended and an abandoned session go; the held session goes after the hold ends).
- RUN T083 control, first form (gated, 16:41): drop the length floor of `rename_as`. `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- file_move`: 6 pass, 3 fail, 22 s. Red: `a_rename_to_a_one_unit_name_passes_through_both_classes` (status `0xC0000004`, `STATUS_INFO_LENGTH_MISMATCH`, now printed, for the classic class only; see the rerun below), and the two move cases with `Failed(0x80070018)`. Restored from a scratch backup; the SHA-256 of all six Rust files is equal.
- RUN T048, T049, T083 green (gated, 16:42): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 708 pass, 0 fail, 16 ignored, 102 s, no warning. ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning; the `dead_code` expectations of `set_session` and `remove_ended_revisions` are gone, because both have callers now.
- RUN (gated, 16:50): `bun run typecheck` (`tsc --noEmit`): exit 0.
- FIX T083 test: the first form asserted inside its loop, so under the control it stopped at the classic class. Each class now renames its own file, and the test asserts both statuses after the loop.
- CONTROL T083 rerun (gated, 16:55): drop the length floor. `cargo test ... --lib -- file_move`: 6 pass, 3 fail, 19 s. The test printed `["a.txt to x: 0xc0000004", "b.txt to y: 0xc0000004"]`: both `FileRenameInformation` (`fileMove`) and `FileRenameInformationEx` with `FILE_RENAME_POSIX_SEMANTICS` (the 008 `working` rename) fail with `STATUS_INFO_LENGTH_MISMATCH` without the floor. Restored from a scratch backup; the SHA-256 of all six Rust files is equal.
- RUN final tree (gated, 16:55 to 16:57): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 708 pass, 0 fail, 16 ignored, 97 s, no warning, ORIGIN `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning. `bun run export:schemas --check`: exit 0, "Schema files are current" (only the contract document changed, no schema).
- STATUS WP4b (2026-11-29, completion): T048, T049, and T083 are done by the runs above and the controls of the first round (4, 4b in both forms). The first-round STATUS line above is superseded: calls 1 and 2 are in. WP4a T040 still registers the launch. `set_shell_launch` keeps its `dead_code` expectation until T040 registers the Windows launch; until then `shellOpen` refuses `PROCESS_OWNERSHIP_FAILED` and opens nothing.

### 2026-11-29: WP4a (T036 to T043)

Setup: Windows 11 build 26300.9974, AMD64, Rust `stable-x86_64-pc-windows-msvc` (rustfmt 1.10.0). Tree: HEAD 1e802836 plus the uncommitted WP4a files. Every run used the default target folder `src-tauri/target` of the l2 checkout. Each cargo command started only on an exact 0 of the test gate. The gate also counted every other `cargo.exe` and `rustc.exe`, and a `wsl.exe` for `Ubuntu-26.04`, because a WSL run of feature 012 held the host.

- RUN T036 (U4): the `windows` 0.62.2 source gates `AssocIsDangerous`, `AssocQueryStringW`, `PathFindExtensionW`, `SHOpenWithDialog`, `IFileSaveDialog`, and `FileSaveDialog` on `Win32_UI_Shell` only. `ShellExecuteExW` and `SHELLEXECUTEINFOW` also need `Win32_System_Registry`. `IFileDialog::SetFileTypes` needs `Win32_UI_Shell_Common`. `GetFinalPathNameByHandleW` needs `Win32_Storage_FileSystem`. `src-tauri/Cargo.toml` lists all four. No feature was added, and `Cargo.lock` is unchanged. The final `cargo check` below compiled every one of these calls.
- RUN T037 to T039 red (17:26): a scratch patch stubbed the new code (the launch gives `opened`, the close prompt ignores the diff tools, no tool count, `check` passes everything, `write` writes nothing, `saveOpen` gives `unreadable`, the `saveFiles` prepare refuses, no trust lines, no Save dialog options). `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- open_file:: save_as:: diff_tool save_files_forwards save_dialog the_trust_dialog_names_each_action a_save_ close_job_and_a_service_exit a_refusal_or_a_limit open_file_launch difftool_run_counts`: 6 pass, 32 fail, 32 s. The passes were the landed `git_env` difftool test and 5 new tests of code that the patch kept. A second patch (17:32) stubbed that code too (the `name` check, `exists`, the GUID-first read, the failed COM initialize, `tool_exited`): the 5 tests failed (0 pass, 5 fail, 20 s). ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. After each red run, a scratch backup restored the files; the SHA-256 of all eight Rust files is equal.
- DEVIATION (test order): the first green run of the new tests (17:25, 38 pass) came before the red runs. The red runs used stub patches, as in WP4b.
- RUN Save as cleanup (17:33 to 17:38): 20 runs of `cargo test ... --lib -- save_as:: a_refusal_or_a_limit close_job_and_a_service_exit a_save_writes a_save_frame_outside`: 19 pass, 0 fail in each run, 281 s in total.
- RUN capabilities (17:39): `cargo test ... --lib -- save_as:: shell_open open_file_launch --nocapture --test-threads=1`: 18 pass, 0 fail, and no `SKIP` line. So the junction cases ran.
- CONTROL T043 mutation 2 (17:38): drop the `AssocIsDangerous` check in `open_file.rs`. `cargo test ... --lib -- open_file:: open_file_launch`: 4 pass, 5 fail, 15 s. Red: `a_dangerous_type_makes_no_shell_execute_and_no_open_with_call` and `the_open_file_launch_refuses_a_dangerous_type_below_both_roots` (a launch for a dangerous type), and three tests whose step lists hold the check. Restored from a scratch backup; the SHA-256 is equal.
- CONTROL T043 mutation 3 (17:38): add `SEE_MASK_NOZONECHECKS` to the `ShellExecuteExW` mask. Same command: 7 pass, 2 fail, 15 s. Red: `open_uses_the_default_verb_with_zone_checks_on_and_no_working_folder` and `edit_launches_the_edit_verb_and_never_asks_assoc_is_dangerous`. Restored from a scratch backup; the SHA-256 is equal.
- FIX T041 (17:47): typify passed a `saveOpen` with an empty item, one with 1,001 items, and an empty `saveWrite` without `end`. The empty item panicked the action worker in `exists`, so the call got no reply. Red: `cargo test ... --lib -- a_save_frame_outside`: 0 pass, 1 fail, 28 s; the worker panicked, and the test waited 10 s for the reply. `save_open` and `save_write` now refuse the three cases with `INVALID_REQUEST` before the worker starts.
- CHANGE T041: the `saveFiles` prepare forwards only `repositoryId`, `changesId`, `fileIds`, and its own `target` or `folder`.
- RUN final tree (17:48 to 17:50, after the fix): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 744 pass, 0 fail, 16 ignored, 106 s, no warning. ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning.
- DECISION T037 applied: only `0x800704C7` gives `canceled`, and every other failure HRESULT gives `failed{hresult}`. T009 stays open, and P6 stays unverified for `SHOpenWithDialog`.
- FINDING T041: the `saveFiles` payload holds IDs only (contract Δ3), so the shell has no name to preset in the Save dialog (plan D7). `Native::pick_save_file` takes a name, and the `saveFiles` prepare passes an empty one, so the dialog presets none. A preset needs a contract change. The main session decides.
- PROPOSAL T041: the folder dialog of several files has the title "Choose the folder for the saved files". No document names a title. The T003 text review decides.
- FINDING T042: no document names the source of the diff tool count. The shell counts its own `run` processes with the `difftool` policy, from the start to the exit of each process (`Running::tool_started` and `tool_exited`, `close.rs`). A service exit clears the count.
- FINDING T042: spec FR-019 gives only the plural line. With one tool, the prompt reads "1 diff tools are open. Save your changes in them first." A singular form needs a spec decision (T003).
- DEVIATION T038, T041 (files): the Save as logic is in the new `src-tauri/src/save_as.rs`. The frame entry, one worker thread per action, and the `closeJob` hook are in `process_requests.rs`. The reply encoders are in `schema.rs`. `file_replace.rs` makes `posix_rename`, `status_code`, and `win32_reply_code` crate-visible. The tests are in `save_as.rs`, `process_requests.rs`, `service.rs`, and `dialogs.rs`, not only in `dialogs.rs`. Plan.md "Source Code" lists none of these files for WP4a.
- DEVIATION T041 and T072: the kept chosen-folder handle lives in the `save_as::Save` value of the action worker (`process_requests.rs` `save_worker`), not in `service.rs`. The T072 WSL rule starts there.
- CHECK T041: the `saveOpen` repository paths must equal the registered paths, else `INVALID_REQUEST`. Code read: `commit` in `src/git-service/registration.ts` sends `worktreeRoot`, `gitDirectory`, and `commonDirectory` of one `repository` object in `register` and spreads the same object into the `Workspace` that `saveFiles` sends. The shell reads both through `native_path`.
- CHANGE T041: the cleanup marks each created file and folder with the POSIX delete first, and with the classic delete-on-close mark when the POSIX delete fails. Each handle closes right after its mark, newest first.
- GAP T041: `saveOpen` never replies `error{code}` or `refused{limit}`. A failed open refuses `unreadable` (plan D7). The item count bound gives `INVALID_REQUEST` (FIX above).
- GAP (security, several files): plan D7 checks only the chosen folder. The layout names come from repository paths. When the leading names lead from the chosen folder into the worktree or into a Git directory with another name (a separate Git directory or a common directory, for example `proj.git/hooks/pre-commit`), the no-reparse walk opens the existing folders and creates new files there. Create-new and `exists` stop an overwrite, not a new file such as a hook. The `Component` rule refuses no Git directory name. Spec FR-032 says "a target inside". A fix: run the D7 check on each existing folder that the layout walk opens, before any write. The main session decides.
- GAP T041: the temporary name `.<name>.<uuid>.arbareto-save` adds 52 units. A one-file target name above 203 units fails the create and replies `error`.
- GAP T041 (WSL): until T072, a WSL repository gets only the D7 compare, DOS form against DOS form on the WSL share.
- GAP T037: the `link` refusal of T037 has its test only in the WP4b walk test (`a_shell_open_walks_as_reveal_does_and_launches_only_a_file`).
- GAP T040: no cargo test reaches the registration in `lib.rs` and `Service::bind_shell_launch`, as for the WP4b T048 call sites. The packaged T068 covers it.
- NOTE WP4a: `cargo clippy` and the Linux `cargo check` did not run. README "Development" names no clippy command, and the WSL host was reserved. The new modules are Windows-only in `lib.rs`.
- STATUS WP4a (2026-11-29): T036 to T043 are done by the runs above. T009 stays open. The last WP4b STATUS line is superseded: T040 registers the Windows launch, and the `dead_code` expectations of `Launched` and `set_shell_launch` are gone.

### 2026-11-29: WP4a follow-up (main-session decisions after 7fffc1af)

Same host and toolchain as WP4a. Tree: HEAD 7fffc1af plus the uncommitted edits below. Each cargo and bun command started only on an exact 0 of the test gate.

- DECISION (main session, 2026-11-29), FR-032 for several files: before any write, the shell runs the D7 final-path check on each existing folder that the no-reparse layout walk opens (`check_walk`, `src-tauri/src/save_as.rs`). A match with the worktree root, the Git directory, or the common directory, or a folder below one of them, refuses the whole action with the existing reason `in-repository`. A folder without a readable form refuses `unreadable`. The compare uses the final paths of the opened handles, not the names. Plan D7, data-model §6, and contract Δ3 follow.
- DECISION (main session, 2026-11-29, for the user's T003 review): the `saveFiles` payload gains the optional `defaultName` (1 to 255 UTF-16 units in the zod schema). The shell uses it only as the default name of the Save dialog of one file. It ignores a name that fails `file_facts::is_component`, and the dialog then presets nothing. The written name is always the dialog result, and every D7 check applies. The forwarded request never carries it. The renderer side is T063 (WP5b). Plan D7, data-model §1, and contract Δ3 follow.
- DECISION (main session, 2026-11-29): the close prompt count is the number of the shell's own `git difftool` child processes, from the process start to its exit (OS process facts). Plan D3 records it.
- PROPOSAL (main session, 2026-11-29, T003 review): plan D12 gains the singular close prompt line "1 diff tool is open. Save your changes in it first." and the Save as folder dialog title "Choose the folder for the saved files". The shell keeps the plural spec FR-019 line until the review.
- FIX (analyze MEDIUM): T038, T041, T072, plan D13, and plan.md "Source Code" name the files as landed: `save_as.rs` (new), `process_requests.rs`, `schema.rs`, and `file_replace.rs`. The kept chosen-folder handle lives in `save_as::Save`, which the action worker in `process_requests.rs` holds.
- RUN FR-032 red (17:56, gated): the new test `a_layout_into_the_common_directory_or_the_worktree_refuses_in_repository_and_creates_nothing` (fixture: the chosen folder holds a bare repository `proj.git` and its worktree `wt`; layouts `proj.git/hooks/pre-commit`, `wt/src/a.txt`, and `wt/new/a.txt`) ran before `check_walk` existed. `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- a_layout_into_the_common_directory`: 0 pass, 1 fail, 20 s; `Save::open` gave `ready` for the `proj.git/hooks/pre-commit` layout. ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout.
- RUN schemas (18:16, gated): `bun run export:schemas` wrote the `defaultName` field into `native-first-envelope.schema.json` and `renderer-envelope.schema.json`, and changed no other schema file.
- RUN follow-up tree (18:41 to 18:44, gated): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 746 pass, 0 fail, 16 ignored, 133 s, no warning, ORIGIN `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. The FR-032 test and `save_files_presets_a_valid_default_name_and_ignores_an_invalid_one` pass. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning.
- CONTROL FR-032 (18:43): skip the per-folder check (`check_walk` in `Save::open`). `cargo test ... --lib -- a_layout_into_the_common_directory`: 0 pass, 1 fail, 19 s. Restored from a scratch backup; the SHA-256 is equal.
- RUN TypeScript (18:44 to 18:56, gated): `bun run typecheck`: exit 0. `bun run export:schemas --check`: exit 0, "Schema files are current". `bun run test:contracts`: 7398 pass, 37 skip, 0 fail, 151 files, 733 s; all 463 ORIGIN lines name the l2 checkout. The new case "saveFiles: an optional defaultName of 1 to 255 UTF-16 units, which the forwarded request never carries" is among the passes.
- NOTE: the `defaultName` tests had no red run. They were written with the schema change.
- STATUS (2026-11-29): T084 is done by the runs above. The WP4a GAP (security, several files) and FINDING T041 (name preset) above are closed by these decisions. The renderer `defaultName` stays open in T063.

### 2026-11-29: WP7 (T070 to T073)

Setup: Windows 11 build 26300.9974, AMD64, Bun 1.4.4, Rust 1.99.0 (`rust-toolchain.toml`), `Ubuntu-26.04` with `git version 2.55.0`. Tree: HEAD 08d67fe0 plus the uncommitted WP7 files. Every cargo and bun command started only on an exact 0 of the test gate, with no other `cargo.exe`, `rustc.exe`, or WSL run on the host. WSL runs and the WSL cargo tests set `ARBARETO_WSL_DISTRO=Ubuntu-26.04`.

- DECISION T072 (implementer, for the main session): the WSL move is a `wslFiles` Perl mode `move`, not the `stat`, `ln`, and `rm` commands of contract Δ4. GNU `ln -- old new` follows a link in a parent folder, and it links into `new` when `new` is an existing folder, with exit 0. The mode reuses `walk_parent` and the Git-folder guard of the 008 `replace` mode, compares the `lstat` inode and size and the device of the worktree root, then runs `link` and `unlink`. Plan D8 and D13, data-model §7, and contract Δ4 follow.
- DECISION T072: the review binds no device number (`%d`). It binds the WSL identity (file-system ID and inode) of the identity probe, and it refuses `UNSUPPORTED_REPOSITORY` when the source lies on another file system than the worktree root. The `fileMove` frame carries the WSL identity and the bound `size` for a WSL repository.
- DECISION T072: a WSL move failure before the link replies `error{code}` (`access-denied`, `io-error`, `other-error`). The `rename-file` result `index-only` now carries exactly one of `reason`, `hresult`, and `error` (contract Δ7, data-model §9, `RunWorkbenchResult`).
- DECISION T072 (exec path, plan D2 and D13): the new `wslFiles` mode `tool` runs the approved Git with `--exec-path` and tests `<exec-path>/mergetools/<name>` with Perl `-f`, as `git-mergetool--lib` runs `test -f "$(git --exec-path)/mergetools/<name>"`. A failed `--exec-path` gives `UNSUPPORTED_REPOSITORY`.
- DECISION T072 (T082 gap, WSL route): `frameOf` (`src/git-service/file-move.ts`) takes the intent-to-add flag from the porcelain v2 record: `mI` `000000` while `ls-files` lists the path at stage 0. Source, Git v2.55.0: `wt_status_collect_changes_index` and `wt_status_collect_changes_worktree` (wt-status.c) set `ita_invisible_in_index`; `do_oneway_diff` (diff-lib.c) drops an intent-to-add index entry, so the index side is absent (`D` with `mI` 000000, or no index record); `run_diff_files` (diff-lib.c) gives an intent-to-add entry with its working file an add with a null index side, and `wt_status_collect_changed_cb` sets no `mode_index` for an add. Every other stage-0 entry gives its index mode in `mI`. The native route keeps the index bytes. An intent-to-add entry without its working file gets the delete arm of `run_diff_files`, which sets its index mode, so on WSL it still refuses `staged` for `stop-tracking` and `absent` for `rename-file`. T082 still owns the `status.ts` snapshot flag.
- FINDING T072 (WP3 code): `runMove` gave `index-only{target-exists}` only when the new path was absent in the fresh read. A real `target-exists` reply means that another program put a file there, so the outcome was `unknown`. `runMove` now takes the old path alone for that reply. This also applies to the native route.
- FINDING (doc premises): plan D13 names `ProcessRequests::wsl_identity`; it replies to a frame, so the check calls `wsl::identities` through the new `wsl::save_check`. `GetFinalPathNameByHandleW` gives a share path as `\\?\UNC\<server>\…`, which `wsl::linux_path` does not take, so the shell strips that prefix first. A share path of the distro without an exact Linux path refuses `unreadable`. A WSL repository opens no repository folder on the Windows side.
- FINDING (test placement): the shell Save as check is Rust code, and `tests/wsl` drives the service on the `tests/git/bun-runner.ts` double, whose `saveOpen` replies `ready`. So the D13 Save as cases of T070 are the cargo test `wsl::tests::the_real_save_as_check_selects_the_distro_rule_and_refuses_the_repository_folders` on the real share and distro, and the reply forms are `wsl::tests` cases on a fake host. The `shellOpen` WSL gap (analyze M3) is `process_requests::tests::a_wsl_shell_open_walks_through_the_distro_and_launches_only_a_file`.
- OBSERVATION T072: in `Ubuntu-26.04`, `stat`, `env`, `sha256sum`, and `realpath` resolve to the uutils coreutils in `/usr/lib/cargo/bin/coreutils/` (probe of the cargo reference test). The `realpath` pin binds there.
- RUN T070 red (gated, 2026-11-29 22:50 and 22:53, the new test files on the 08d67fe0 code): `bun test tests/contracts/file-tools-contract.test.ts`: 34 pass, 3 fail; the 3 new contract cases fail. `bun test tests/wsl/file-tools-wsl.test.ts` (second attempt, after two harness fixes in the test: the envelope of `openFile` and `openDifftool` names no `repositoryId`, and the rename cases use the P listing): 2 pass, 6 fail, 112 s. Red: the three rename cases (`UNSUPPORTED_REPOSITORY` in the review), the intent-to-add case (`staged` in place of `index-flag`), and the exec-path case (`UNSUPPORTED_REPOSITORY` in place of `unknown-difftool`). The bytes case failed on a test error (the oracle text has CRLF); the fixed case passes on that code too. The path-form case and the U1 probe passed. Every ORIGIN line names the l2 checkout.
- RUN T070 red, Rust (gated, 22:58): a scratch stub of `canonical`, `save_check`, `move_reply`, the `realpath` pin, and the WSL branch of `file_move`. `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- canonical_takes the_save_check the_probe_pins_an_elf the_move_command_sends a_wsl_file_move a_wsl_shell_open the_real_save_as_check --nocapture --test-threads=1` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 1 pass, 6 fail, 29 s. The pass is `a_wsl_shell_open_walks_through_the_distro_and_launches_only_a_file`, which covers landed walk code (analyze M3). The scratch backup restored `wsl.rs` and `process_requests.rs`; the SHA-256 of both is equal. ORIGIN: `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout.
- RUN T072 schemas (gated): `bun run export:schemas` changed `process-reply.schema.json`, `process-request.schema.json`, and `run-workbench-result.schema.json`. `bun run export:schemas --check`: exit 0, "Schema files are current". `bun run typecheck`: exit 0.
- RUN T073 cargo (gated, 22:59 to 23:02, `ARBARETO_WSL_DISTRO=Ubuntu-26.04`): `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 753 pass, 0 fail, 16 ignored, 131 s, no warning. ORIGIN `src-tauri/target/debug/deps/arbareto_lib-919ee5f19cf545d8.exe` of the l2 checkout. The seven new tests with `--nocapture`: 7 pass and no `SKIP` line, so the Windows symbolic link and the tmpfs mount (as the distro root) ran. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning.
- OBSERVATION T070 (the real D13 check, chosen folder → result): worktree root, a folder below it, the Git directory, the common directory, and `refs` below it → `in-repository`; the main worktree of the same common directory and a sibling folder → pass; a distro symlink with a relative and with an absolute target → `unreadable`; a Windows temp folder → pass; no `realpath` pin → `unreadable` for a distro folder and pass for a Windows folder; a Windows directory symlink to the share root, then the worktree root → `in-repository`; a tmpfs mount below the worktree root → `in-repository` through its parent.
- RUN T073 WSL (gated, 2026-11-29 23:47, alone on the host): `bun test tests/wsl/file-tools-wsl.test.ts` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 8 pass, 0 fail, 0 skip, 195 s. All 37 ORIGIN lines name the l2 checkout, among them `src/git-service/file-move.ts`, `src/git-service/file-tools.ts`, `src/contracts/wsl-process.json`, and `tests/git/bun-runner.ts`.
- CONTROL T073 (23:51): `rename($name, $new)` in place of `link($name, $new)` in `move_one` (`src/contracts/wsl-process.json`). `bun test tests/wsl/file-tools-wsl.test.ts -t "changed inode"`: 0 pass, 1 fail, 51 s. The target case gave `succeeded` `renamed`: the rename replaced the file that the seam put at the new path. Restored from a scratch backup; the SHA-256 before and after is `63b24af67ce1ce2d009f07bb24efc26344ee6f40900726140fc34bcf59599ff4`.
- RUN T073 regression (gated, 23:52 to 00:09): `bun test` with `tests/git/file-move`, the seven `file-tools-*` suites, `bun-runner`, `portable-imports`, and `tests/contracts/groups` (`.test.ts` each): 152 pass, 1 skip, 0 fail, 11 files, 214 s; the skip is the existing WSL-only case "T019 the WSL detail mode". `bun run test:contracts`: 7401 pass, 37 skip, 0 fail, 151 files, 731 s. All ORIGIN lines (34 and 463) name the l2 checkout.
- OBSERVATION T071 (U1 without a window, Git 2.55.0, Windows build 26300, x64, `Ubuntu-26.04`): the diff tool child of the wrapper in `difftool` mode gets `DISPLAY=:0`, `WAYLAND_DISPLAY=wayland-0`, `XDG_RUNTIME_DIR=/run/user/1000`, `WSL_INTEROP`, and `PULSE_SERVER=unix:/mnt/wslg/PulseServer`. The sockets `/mnt/wslg/.X11-unix/X0`, `/tmp/.X11-unix/X0`, `/mnt/wslg/runtime-dir/wayland-0`, and `/run/user/1000/wayland-0` exist. `binfmt_misc` `WSLInterop` is enabled. No GUI diff tool is installed (`meld`, `kdiff3`, `kompare`, `tkdiff`, `xxdiff`, `diffuse`, `gvim`, `nvim-qt`). A `difftool.<x>.cmd` program that does not exist gives `GIT_FAILED` with the tail "git-difftool--helper: 1: eval: <path>: not found" and "fatal: external diff died, stopping at m.txt".
- OPEN T071: whether a distro GUI tool opens a window stays unverified. A real answer needs a GUI tool in the distro (an install) and a visible window on the desktop. The task limits forbid both without the user. T071 stays open.
- GAP T070: the staged Commit-view row of `openDifftool` and a WSL path with an empty, `.`, or `..` component have no case in the WSL file. Git lists no such path, and `tests/git/file-tools-paths.test.ts` tests `listingParts` for it.
- CHANGE T072 (after a self-review): on a WSL route, a target that the identity probe gives the source identity refuses `target-exists`, not `case-only`. On Linux, the same inode under another name is also a hard link, so only the existing target is a fact. The Windows rule stays.
- TEST T072: `process_requests::tests::a_wsl_save_into_a_windows_folder_is_ready_without_a_distro_process` reaches the `Git::Wsl` arm of `save_open` and the distro rule of `save_worker`: a Windows target of a WSL repository gives `ready` with no distro process. The real D13 test now also asserts that the `rel` and `abs` cases start no `canonical` and no identity script.
- CONTROL T072 (2026-11-30 00:16): `save_worker` forced to the D7 path (`None`). `cargo test ... --lib -- a_wsl_save_into_a_windows_folder`: 0 pass, 1 fail, 26 s; the reply was `refused` `unreadable`, because the D7 path opens the repository folders over the share. Restored from a scratch backup; the SHA-256 before and after is `84cbeeea2db5b9a5d5465c0bf9a5ff93b68fe541d10ec075b8d27e439b34d51a`.
- RUN T073 final tree (gated, 2026-11-30 00:16 to 00:24, after `cargo fmt`, which changed only the WP7 hunks): `cargo test --locked --manifest-path src-tauri/Cargo.toml` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 754 pass, 0 fail, 16 ignored, 103 s, no warning; the eight WP7 Rust tests with `--nocapture`: 8 pass, no `SKIP` line, the same D13 results as above. `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: exit 0. `cargo check --locked --manifest-path src-tauri/Cargo.toml`: exit 0, no warning. `bun run typecheck`: exit 0. `bun test tests/git/file-move.test.ts`: 19 pass, 0 fail, 80 s. `bun test tests/wsl/file-tools-wsl.test.ts`: 8 pass, 0 fail, 194 s. Every ORIGIN line names the l2 checkout.
- NOTE T073: the WSL cargo tests now mount a tmpfs as the distro root, write an owned folder below the distro `$HOME`, and create a Windows directory symlink in the temp folder; each is removed at the end. Without `ARBARETO_WSL_DISTRO`, they run in the default distro.
- STATUS (2026-11-29): T070, T072, and T073 are done by the runs above. T071 stays open (OPEN T071).

### 2026-11-30: post-merge checks and every `tests/wsl` file on 887df099 (Ubuntu-26.04)

- RUN (before the T085 to T095 changes): `bun run typecheck`, `bun run export:schemas --check`, and the groups test are green. The `tests/wsl` files give 471 pass, 0 fail, and 8 skip, and each file exits 0. The serial group gives 276 pass, 0 fail, and 5 skip. Each skip names its missing condition. Each ORIGIN line names the l2 worktree. `tests/wsl/submodules.test.ts` takes 6643 s, half of the run. No earlier time per file exists for a compare.

### 2026-11-30: fixes of the early T074 review of 616ef501 (T085 to T095)

- SOURCE (Git v2.55.0, files of the tag `v2.55.0` on GitHub, read directly; no DeepWiki answer is used): `builtin/diff-files.c` and `wt-status.c` `wt_status_collect_changes_worktree` (:639) and `wt_status_collect_changes_index` (:666) set `ita_invisible_in_index`. `run_diff_files` (diff-lib.c :109) gives an add (`+`) only for an intent-to-add entry with a working file (:263-268), and a removal (`-`) with `ce_mode` for an entry without one. `wt_status_collect_changed_cb` (wt-status.c :460) keeps `mode_index` 0 for an add, and its rename arm sets `mode_index` to the source mode. `cmd_status` (builtin/commit.c :1537, :1646-1652): `--find-renames` wins over `--no-renames`. `verify_dotfile` (read-cache.c :944) refuses `.git` in any letter case at each component.
- PROBE (Git 2.56.0.windows.2, local scratch repository, the T085 case): `status --porcelain=v2 -z --find-renames` gives `2 DR … 100644 100644 100644 … R100 b` with source `a`. `--no-renames`, and also `--find-renames -- b`, give `1 DA … 100644 000000 100644`. Both flags together give `2 DR`. `diff-files -z --raw --no-renames -- b` gives `:000000 100644 … A`. An intent-to-add entry without its working file and without the path in HEAD gives `1 .D … 100644 100644 000000` with the empty-blob ID in `hH` and `hI` (T095).
- DECISION T085: a shared predicate for both routes is not possible. The native index bytes also flag the `.D` case above, and status cannot. The `status.ts` predicate needs `.A` with `mH` `000000`, so it misses `DA`; it stays unchanged (T082). The WSL route keeps the `mI` `000000` rule on the fresh `--no-renames` read.
- VERDICT 8a (not a defect): `gate` (`trust.ts`) returns null for a class only when the class is not required, or when the state is `approved` and the listing is not input-limited. `approvalRequired.open` is always true, and `approveTrust` records one approval for the repository. So a pass of `open` implies a pass of `revision`, and a refusal of `open` has the same code that `revision` gives. One prompt covers both; the dialog lists the smudge programs (`listing.programs`). The prompt text stays with the renderer (T063).
- VERDICT 8b (a defect, GAP T041): the temporary name `.<name>.<uuid>.arbareto-save` adds 52 units. T092 makes it `.<uuid>.arbareto-save`.
- GAP M3: a real-distro `shellOpen` cargo test does not fit. `ProcessRequests` gets a WSL installation only through the scripted bind chain of the fake host (`wsl_harness`, `bound_wsl`, `wsl_repository`). No harness binds a real distro. The `aux` refusal happens in `file_facts::below`, before any distro process, so the fake-host test `a_wsl_shell_open_walks_through_the_distro_and_launches_only_a_file` reaches the same code.
- RED (the new tests on the 887df099 sources): contracts (`file-tools-contract`, `git-commands`, `vectors`): 1396 pass, 5 fail, 37 skip, 10 s; the 5 fails are the new cases. Git (`file-move`, `file-tools-paths`, `file-tools-save`): 34 pass, 3 fail, 107 s. The T088 case gave `unknown` with `STATE_UNKNOWN`, `listingParts` gave parts for WSL `aux`, and the `saveWrite` reply `in-repository` gave `OUTPUT_LIMIT`. WSL on `Ubuntu-26.04` (`-t "T085|path forms"`): 1 pass, 2 fail, 57 s. T085 gave `staged`, and `aux` gave `succeeded`. Rust with the old behavior and the new tests (`save_as::tests`): 15 pass, 5 fail, 71 s.
- RUN (green, 2026-11-30 04:06 to 04:20): `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`: exit 0 after `cargo fmt`, which changed only the new hunks. `cargo test --locked --manifest-path src-tauri/Cargo.toml` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 758 pass, 0 fail, 16 ignored, 117 s, no warning. Without the variable: 758 pass, 0 fail, 16 ignored, 103 s; the default distro is `Ubuntu-26.04`. `-- wsl::tests::the_real --nocapture --test-threads=1` with the variable: 15 pass, 58 s, no `SKIP` line; the D13 results stay, and the new rows give `other layout absent None` and `wt layout .git Some(InRepository)`. Without the variable: 15 pass, 52 s, one `SKIP named-test-distro`, and no Save as row runs.
- RUN (green): `bun run typecheck`: exit 0. `bun run export:schemas` changed only `process-reply.schema.json` and `run-workbench-result.schema.json`; `--check` then says current. `bun test` of `file-tools-contract`, `git-commands`, `vectors`, and `groups`: 1402 pass, 0 fail, 37 skip, 3 s. `bun test` of `file-move`, `file-tools-paths`, and `file-tools-save`: 37 pass, 0 fail, 111 s. `bun test ./tests/wsl/file-tools-wsl.test.ts` on `Ubuntu-26.04`: 9 pass, 0 fail, 211 s. Each ORIGIN line names the l2 worktree.
- CONTROL T085: the snapshot read in place of `intentToAddOf`. The WSL T085 case: 0 pass, 1 fail (`staged`), 17 s. Restored from a scratch backup; SHA-256 `2cb103dffb50ec4e75b6b0d2dcc6e9313bef106a9a999e19faf9250d4caf1534` before and after.
- CONTROL T087: GUID-first reads under `Rule::Wsl`. The T087 test: 0 pass, 1 fail, 17 s. Restored from a scratch backup; SHA-256 `ec9ed4b453d96829c8194b14ee4917d82dc53dd6ecdde330598c02df6f613897` before and after. `save_as::tests` again: 20 pass, 0 fail. A second control, `None => Ok(())` in the `Rule::Wsl` check arm, turned the same test red at "a GUID form alone" (17 s); restored with the same SHA-256.
- TEST T089 (frame level): `process_requests::tests::a_layout_folder_in_the_worktree_at_write_time_refuses_the_write_and_removes_the_created_files` reaches the `Refused` arm of `save_worker` and the `reply::save_write` mapping: the reply is `refused` `in-repository`, and `saveClose cancel` gives `removed` 1. Windows refuses to rename a folder that holds a created file (Win32 error 5), so the chosen folder moves before the first write. CONTROL T089: the write-time check skipped. The frame test and `save_as::tests::a_layout_folder_that_moved_into_the_repository_after_the_check_refuses_the_write` turn red (`written`, `Ok(())`), 21 s; restored with the same SHA-256. Untested: the write-time check under `Rule::Wsl`.
- RUN (green): `bun run test:contracts`: 7406 pass, 37 skip, 0 fail, 151 files, 752 s. All 463 ORIGIN lines name the l2 worktree.
- RUN (green, after the T089 frame test, 04:39 to 04:41): `cargo fmt … -- --check`: exit 0. `cargo test --locked --manifest-path src-tauri/Cargo.toml` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04`: 759 pass, 0 fail, 16 ignored, 103 s. `bun test tests/git/reveal-path.test.ts tests/git/file-tools-revision.test.ts`: 15 pass, 0 fail, 19 s, because `listingParts` also feeds `revealTarget`. No test reads the 013 spec files. No fixture folder, distro folder, mount, or link of the stopped first cargo run stays.
- STATUS (2026-11-30): T085 to T092 are done by the runs above. T093, T094, and T095 stay open (LOW). The `saveWrite` reasons `in-repository` and `unreadable` and the D12 text of the `index-only` `code` wait for the main session and the T003 review.
