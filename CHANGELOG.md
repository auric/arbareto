# Changelog

Each section lists the changes that a user of Arbareto sees in that release.

## [0.1.9] - 2026-12-29

A preview release for Windows 11 x64.

### Added

- Interactive rebase. In History, the commit menu has "Rebase current branch (<branch>) interactively onto here…". An editor lists the commits of the current branch after that commit.
- For each commit, select Pick, Reword, Edit, Squash, Fixup, "Fixup, use message", or Drop. Drag a commit, or press Alt+Up or Alt+Down, to change the order.
- Type the new commit messages in the editor before you start. "Autosquash" moves fixup and squash commits after their targets. "Rebase merges" keeps the merge commits.
- When some commits are already on a remote-tracking branch, select "Rewrite published commits" before you start.
- At an Edit stop, stage your changes in the Commit view, then select Continue. Git adds the staged changes to the stopped commit.
- Interactive rebase also works in WSL repositories.
- "Find in files…" and the author, committer, and date filters of History now also work in WSL repositories.
- In History, select up to 100 commits with Ctrl+click, Shift+click, Shift+Up, or Shift+Down. The commit menu then has "Cherry-pick N commits…" and "Copy commit IDs".
- When a cherry-pick of several commits stops, "Skip commit" leaves out the current commit. Abort removes all commits since the start.
- The cherry-pick confirmation has the option "Add a "cherry picked from" line".
- "End cherry-pick or revert" ends a sequence that stopped between two commits. The commits that Git already made stay.
- The commit menu has "Create fixup commit" and "Create squash commit". Arbareto opens the Commit view with that commit as the target.
- "Undo last commit…" in the commit menu opens the reset confirmation with Soft selected. The changes of that commit stay staged.
- "Push options" beside Push has "Force push with lease…". When Arbareto cannot check the lease, it refuses and gives the reason.
- "Create pull request" opens the page for a new pull request in your browser. It works only for github.com. The item is in the Repository menu and in the menu of each local branch.
- The Repository menu has "Open terminal" and "Open in Explorer". A WSL repository opens the shell of its distro.
- Settings ▸ Tools sets the terminal: Windows Terminal, PowerShell 7, Windows PowerShell, or Git Bash.
- Settings ▸ Appearance sets "Interface text size", "Code text size", and "Code font", with a preview.
- Settings ▸ Updates has "Check for updates at start". It is off by default. Arbareto shows a new version with a link to its release page, and it installs nothing.
- Help ▸ "Keyboard shortcuts" lists the keys for each part of the window.
- Ctrl+Shift+Enter in the commit message field runs Commit and push.
- Clone has "Browse…" to select the parent folder.
- After a failed "Add submodule…", "Remove leftovers…" removes the folders that the failed add left. On Windows, they go to the Recycle Bin. It refuses when they changed.
- Settings ▸ Advanced has "HTTP proxy (http.proxy)", the proxy that Git uses.
- A WSL repository now loads its commit template.
- In History, a tag label has the tag menu: push the tag, delete it, or delete the remote tag. Del deletes the tag of the selected label.

### Changed

- Arbareto now asks for trust when a repository has its own connection settings, for example a proxy. Fetch, Pull, and Push use them only after your approval. Background fetch waits for it too. Background fetch no longer contacts a remote on a network path, for example `\\server\share`. Select Fetch for such a remote.
- Arbareto now asks for trust when repository settings load other settings files, when your settings load a file from a repository, or when a setting puts the hooks folder inside the repository.
- History shows a new commit from Arbareto without Refresh. The open file, the focus, and the scroll position stay.
- In the Commit view, S and U also stage and unstage the current hunk. You do not have to select lines first.
- Blame opens at the line that you selected or that is in view.
- When you change "Diff view options", the selected hunk stays in view.
- Commit details show the full message directly under the title. The committer shows only when it differs from the author.
- Each commit link goes to its commit, also when History did not load that commit yet.
- The File tree shows the commit ID of a submodule.
- Fetch, Pull, Push, Merge, and Commit results say what happened and what to do next. A failed Fetch, Pull, or Push opens the Git output.
- The notice about a rejected push goes away when the problem is solved.
- The submodule notice no longer counts a submodule that is ahead of its recorded commit.
- The first screen says when your Git is too old, and which version Arbareto needs.
- Clone tells you why it cannot use a URL or a folder.
- Settings ▸ Remotes tells you before it saves a URL that needs a Git helper program. Rename and Remove also tell you when another Git configuration level still names the remote as the default push remote.
- Stage and Unstage are much faster for many files. Cancel also works during the file checks.
- After Refresh (F5), the lists of remotes and submodules no longer delay the other data that you wait for.
- The installer is larger (67 MB, before 47 MB), because it contains a newer Bun version.

### Fixed

- In 0.1.8, Arbareto kept text that you typed in some fields on this PC. These were the Clone URL, the remote URL in Settings ▸ Remotes, and the History filter. A password in a URL was kept with it. Now Arbareto does not keep this text, and it removes the old text at its first start. If you typed a password or a token in a URL, change that password or token.
- In 0.1.8, an open submodule or nested repository could lose its Git folder, for example after `git submodule deinit`. Its window then worked on the repository around it. A commit, a new branch, or a Hard reset went there. Now Arbareto refuses. A Git hook in a submodule can fail now when it runs Git in another folder of the surrounding repository.
- In 0.1.8, several actions replaced ignored files without a question, and the old content was lost. Arbareto now tells you first and asks. This applies to Switch, Create branch, Merge, Squash, Pull, Cherry-pick, Revert, Continue, Skip, Abort, Apply, Pop, and "Create branch from stash…". Rebase, Pull with rebase, and Bisect do not ask yet. Git can still replace ignored files there.
- In 0.1.8, Cancel, Escape, or a change of the form during a check did not always stop the action. Switch with "Discard changes" could then delete your uncommitted work. Now the action does not run. A merge tool also no longer starts for a file that you left.
- In 0.1.8, "Choose ours" and "Choose theirs" could name one file and replace another. This occurred when you selected another file during the check. Now Arbareto replaces only the file that the question names.
- In 0.1.8, Skip and Abort could discard your changes without naming the files. Now the confirmation lists the files that lose changes. Arbareto also asks when it cannot check all files.
- In 0.1.8, "Remove worktree…" could lose commits that were on no branch, and it said that they stay. Now the question names how many commits only that worktree holds, and you must confirm. "Also delete the branch" deletes only the branch that the question names.
- In 0.1.8, Stash and "Stash and reapply" could lose edits in files that Git marks assume-unchanged. Now they refuse and name the file. A Hard reset and "Discard changes" now count these edits in the question.
- In 0.1.8, Delete could remove a branch that a rebase or a bisect used. Now Delete, Rename, Switch, and "Add worktree…" refuse a branch that a rebase or a bisect in another worktree uses. The message names that worktree.
- In 0.1.8, Delete, Rename, and "Delete branches merged into main…" could remove or rename the current branch. This occurred after a switch in a terminal with other letter case, for example `git checkout MAIN` for the branch `main`. One Delete could also remove two branches or tags that differ only in letter case, for example `topic` and `Topic`. Now Arbareto keeps them, and it tells you what to do.
- When you cancel a rebase with Autostash before it starts, "Abort rebase" now puts your changes into the stash list. In 0.1.8, Arbareto did not say where your changes were.
- Bisect now asks before it leaves a commit that is on no branch. In 0.1.8, it left your commit without a question.
- In 0.1.8, Push, Pull, Merge, and Rebase could act on another branch than the shown one. This occurred when another program switched the branch. Now they run only on the branch that Arbareto shows. The push panel closes after a branch switch.
- In 0.1.8, "Stash and reapply" in a branch switch could use a stash entry that another program just made. Now it uses only its own entry.
- In 0.1.8, a branch or a tag could have a commit ID as its name. An action could then use the wrong commit. This applied to "Check out this commit (detached HEAD)…", Create branch, "Add worktree…", and "Push tag…". Now Arbareto always uses the commit or the tag that you selected.
- In 0.1.8, some repository settings and hooks could start a program without the trust question, for example in a rebase. Other settings could send your sign-in data to another server. Now Arbareto asks first, or it does not use the setting.
- In 0.1.8, a commit template with a relative path could put text of a private file into the message box. Now it loads only when you select "Start from template".
- In 0.1.8, the output of Git could show the user name and password of a proxy. A URL with an encoded "@" could also show them. Now Arbareto hides them.
- "Prune…", Rename, and Remove in Settings ▸ Remotes now open the trust question when they need it. In 0.1.8, they only refused.
- The Git command log now hides the text of a Find in files search and the History filter values.
- "Remove submodule…" now keeps repository settings that the confirmation did not name.
- "Commit and push" with "Amend last commit" now checks the upstream first. When the upstream already has the commit, Arbareto changes nothing and tells you what to do.
- Commit now uses the author that you typed in "Set author…", also without Enter. The author stays when you change the view.
- Fetch, Pull, and Push of the default branch no longer end as "completed with effects" when everything succeeded.
- In a rebase stop, Continue stays visible when files have unstaged changes. It tells you to stage or revert them first.
- A question or a result of an action no longer shows in another repository or worktree that you opened meanwhile. In 0.1.8, a text from "Earlier messages" or a confirmed Replace question could change the commit message there.
- When you switched to another repository during a Refresh, a late answer could remove the notice about an interrupted action there. The notice now stays.
- After you cancel a branch or worktree action, the next one now runs. In 0.1.8, it could do nothing.
- Fetch, Pull, Push, and submodule updates no longer reach their limit for no activity because the PC was asleep.
- The bisect bar marks a commit only when it is still the current commit.
- The bisect labels in History now show the marks that you set in a terminal, without Refresh.
- Rename of a remote now refuses a name that would stop Git halfway. "Prune…" shows how many branches Git deleted, also after a failure.
- "Open in merge tool", "Choose ours", and "Choose theirs" now work at once after you approve the trust question.
- A double click on Stage or Unstage no longer acts on the next file too.
- When you stage or resolve a file and then go to the commit message or to another file at once, the focus stays there. Before, the next Space could act on a different file.
- "Next hunk" and "Previous hunk" now scroll to each hunk, also in long diffs. In History and in a comparison of commits, they now also work in the word diff.
- "Show diff" (D) in "Find in files…" now goes to the line of the match, not to the start of the block. The diff of another file no longer jumps. Back from Blame also keeps your selected file.
- In 0.1.8, a match in the selected commit did not show while a comparison was open, for example "Compare with working tree". Now the comparison closes and the match shows.
- In 0.1.8, a commit template could replace your saved draft of the commit message. After a restart, you could also commit an unchanged template. Now the draft stays, and Commit stays unavailable until you change the template text. The template note no longer shows during "Amend last commit".
- In 0.1.8, Merge, Rebase, and Pull could fail in a check when the folder path was very long. Now this check works. A rebase can still fail there when the Git setting `core.longpaths` is off.
- Escape and Enter of an input method, for example for Japanese, no longer close or submit a form.
- Escape now closes a panel also when the focus is on a button that is not available.
- In small windows and with large text, the Commit view keeps its file lists and the message field in view.
- With large text or many files, a confirmation could be higher than the window. Its buttons were not visible. Now they stay in view.
- When a search or Refresh changes the History list, a click or a key no longer selects the wrong commit.
- In the History list, the search for typed text is now much faster in large repositories.
- When History refreshes, the files that you marked in a commit stay marked. In 0.1.8, only the last selected file stayed selected. Then Revert, Cherry-pick, and Reset could act on fewer files than you marked, or on other files.
- In a long branch list, the keyboard focus no longer gets lost when you open a folder.
- After Escape closes a menu, F10 opens the menu bar again.
- Git settings keep your typed text and the focus during a save. Arbareto tells you when it cannot save a setting.

## [0.1.8] - 2026-12-20

A preview release for Windows 11 x64.

### Added

- The diff toolbar has "Diff view options". The Whitespace menu has "Ignore whitespace changes", "Ignore all whitespace", "Ignore whitespace at line end", and "Show all whitespace".
- "More context lines" and "Fewer context lines" change the number of lines around each change. "Show entire file" shows the full file with the changes marked.
- "Word diff" shows the changed words in each line.
- With other view options, the hunk and line actions are not available. "Default view" sets the default view again.
- In History, the commit menu has "Mark for comparison". On a second commit, "Compare with marked commit" shows the changed files and the diff between the two commits.
- "Compare with working tree" shows how the files on disk differ from a commit. The branch menu has "Compare with current branch".
- The tag menu has "Delete tag…". Git deletes the local tag, and the remote keeps its copy.
- "Push tag…" pushes only the selected tag to a remote. "Delete tag on remote…" deletes the remote tag only when it points to the same object as the local tag.
- The branch menu has "Delete branches merged into <branch>…". A panel lists the merged local branches. Check the branches, then delete them in one step.
- "Set upstream…" opens a panel with the remote-tracking branches. Select one, then select Set upstream. Remove upstream removes the upstream.
- View ▸ "Git command log" shows the Git commands that Arbareto ran, with their exit codes and durations. You can save the log to a file.
- "Go to commit" (Ctrl+Shift+G) selects a commit by its ID or by a reference.
- Back (Alt+Left) and Forward (Alt+Right) go through the commits that you looked at.
- "Filter options" filters History by author, committer, and commit date.
- View ▸ "First parent only" shows only the first-parent history.
- The branch and tag menus have "Show only this branch's history", "Add to shown history", and "Remove from shown history".
- In the History list, type text to select the next loaded row whose subject starts with that text. Alt+Down and Alt+Up go to the next and the previous match.
- In the Commit view, "Earlier messages" lists your recent commit messages. Select one to put it into the message box.
- "Commit options" has "Add Signed-off-by", "Set author…", and "Start from template".
- Settings ▸ Remotes lists each remote with its fetch URLs, its push URLs, and the default push remote. Credentials in a URL do not show.
- On the Remotes page, you can add a remote, rename it, remove it, change its URL, and set a push URL. "Use as default push remote" sets the default push remote.
- "Prune…" on a remote lists the remote-tracking branches whose remote branches no longer exist. After your confirmation, Git deletes them.
- The References sidebar has a menu for each remote with "Manage remotes…", "Rename…", "Remove…", and "Prune…".
- Bisect finds the commit that caused a bug. In History, the commit menu has "Start bisect: mark as bad…" and "Start bisect: mark as good…".
- The bisect bar has Good, Bad, and Skip. History shows the bisect marks. At the end, Arbareto shows the first bad commit.
- "Stop bisect…" ends the bisect. You can return to the start or stay at the current commit.
- The Repository menu has "Add submodule…". Type the URL, the path, and an optional branch. Arbareto stages the new submodule. Commit the change to finish.
- "Remove submodule…" removes a submodule. First, Arbareto makes sure that the submodule has no local changes and no unpushed commits.
- "Synchronize submodule URLs…" writes the URLs of .gitmodules into the repository settings. "Initialize…" activates a submodule that is not active.
- "Find in files…" (Ctrl+Shift+F) finds text in the files of a commit or in the working tree. The commit menu and the file menu have this item.
- The search has "Match case", "Regular expression", and "Include untracked files". Select a match to see the file at that line. B opens Blame at the line, and D opens the diff.
- For a WSL repository, "Filter options" (author, committer, date) and "Find in files…" are not available yet. Arbareto shows the reason.
- Background fetch fetches the remotes on a schedule. It is off by default. Turn it on in Settings ▸ Background fetch.
- Set the interval from 5 to 1,440 minutes, and fetch all remotes or only the default remote.
- Background fetch shows no prompt and no window. It stops when you start another Git action.
- Background fetch pauses on a metered connection and while the window is hidden or minimized. The status line shows the result of the last fetch.

### Changed

- "Save N files…" shows its progress in the status bar, with Cancel. Other Git actions wait until the save ends.
- When you step through commits with the arrow keys, the focus stays in History. Only T moves the focus into the File tree.
- After a commit that does not have the chosen file, the File tree shows that file again at the next commit that has it.
- The File tree opens very large folders faster and uses less memory.

### Fixed

- The History list now keeps the selected row in view when the list height changes.
- The Settings page list, the History filter, and the author column now follow the Windows text size.
- Submodule reviews now ignore include.path settings in .gitmodules, as Git does. Before, a review could show a URL that Git does not use.
- A row menu that you open with the keyboard now shows at once.

## [0.1.7] - 2026-12-13

A preview release for Windows 11 x64.

### Added

- In History, the file list of a commit has new file tools. "Open with difftool" (F3) opens the change in your diff tool. "Parent → working file" (Alt+F3) and "This commit → working file" (Shift+Alt+F3) compare a version with your working file.
- "Open this version" (Ctrl+F3) and "Open this version with…" (Ctrl+Shift+F3) open the file as it is in the commit.
- "Edit working file" (F4), "Open working file" (Shift+F4), and "Open working file with…" (Ctrl+Shift+F4) open your working copy of the file.
- "Save as…" (Ctrl+S) saves the version of the commit to a file. With more files selected, the item is "Save N files…".
- "Rename / move…" (F2) renames or moves a file. "Stop tracking" removes a file from Git and keeps the working file.
- "Blame" (B) opens the blame of the file. "Copy path(s)" has "Copy relative path(s)", "Copy full path(s)", and, in WSL repositories, "Copy WSL path(s)". "Show in Explorer" opens the folder of the file.
- "Find file…" (Ctrl+F) finds a file in the list. "Sort and group by" sorts the list as "Path, tree", "Path, flat", "Extension, tree", "Extension, flat", "Status, tree", or "Status, flat".
- In the Commit view, the change lists have "Open with difftool" (F3), "Edit file" (F4), "Open file" (Shift+F4), and "Open file with…" (Ctrl+Shift+F4).
- The files of a stash entry have "Open with difftool", the open items, "Save as…", and "Show in Explorer". "Rename / move…" and "Stop tracking" are not available there.
- "Filter file in grid" (F) shows only the commits that change the selected files. A chip names the files. "Show all files" (Ctrl+Shift+H) removes the filter.
- "File history" (H) shows only the commits that change one file. When you step through these commits, the file list keeps the same file selected.
- The files of a commit have a "File tree" tab. It shows all files of the commit as a tree. Select a file to see its content.
- "Show in File tree" (T) opens the selected file in the "File tree" tab.
- The View menu has "Show all files" (Ctrl+Shift+H).
- File history, the file filter, and the File tree also work in WSL repositories.

### Fixed

- When a stash read in a branch switch reaches its time limit, Arbareto now reports the time limit. Before, it reported a Git failure.
- With Pageant, Arbareto now continues only when Pageant holds the key. Else it tells you that the key is not loaded.
- Blame in a partial clone without file contents now tells you to download the missing objects. Before, it failed with no remedy.
- History rows no longer stay at "Loading…" when the commit list finishes loading during a row read.
- History End selects the last commit while rows load.

## [0.1.6] - 2026-12-10

A preview release for Windows 11 x64.

### Added

- Stash your changes. The toolbar Stash button opens the Stash panel. Type an optional message, then select Stash. The options are "Include untracked files", "Keep staged changes", and "Stash staged changes only".
- The References sidebar has a Stashes group. It lists the stash entries, newest first. The list updates after each stash change, also when another program makes the change.
- A selected stash entry shows its Author, Date, and Parents, and three change lists: staged changes, working-file changes, and untracked files. Select a file to see its diff.
- The menu of a stash entry has Apply, Pop, "Create branch from stash…", and Drop. Apply and Pop can also restore the staged changes. Drop asks for a confirmation first, and Del opens the same confirmation.
- If another program removes a stash entry after the review, the action on that entry refuses and changes nothing.
- When a Pop or a Create branch removes an entry but does not end as intended, or a Cancel stops a Drop, the outcome shows a command that stores the entry again.
- Stash actions also work in WSL repositories.
- In History, the file list of a commit has new actions. "Revert this commit's change…" (R) removes the change of the commit from the selected files. "Cherry-pick this commit's change…" (S) adds the change of the commit to the selected files.
- "Reset file to the version before this commit…" (Shift+R) and "Reset file to the version in this commit…" (Shift+S) set the selected files to that version. The confirmation names each file whose local edits get lost.
- In the History diff, R and S act in the same way on a selected hunk or on selected lines.
- These History actions write the result to the index and to the working files. They also work in WSL repositories.

### Changed

- History no longer shows the index commit and the untracked-files commit of the newest stash entry as rows. The stash commit still shows, with its `stash` label.

### Fixed

- In History, a Refresh keeps a row that you select with the keyboard during the reload. Before, the Refresh selected the earlier commit again.
- F5 in History during a running change check no longer shows "cannot open the history: REPOSITORY_CHANGED".
- In a confirmation popover, such as Tag, Reset, Pick, or a branch switch, Tab keeps the focus inside the popover.
- A branch switch with Stash or Discard, and Hard reset, no longer refuse a submodule folder at a path where the target commit records that submodule.
- With `status.showStash` set, or when another program changes the stash list, a branch switch, Hard reset, and Remove worktree no longer refuse with a false "changed after the review".

## [0.1.5] - 2026-12-02

A preview release for Windows 11 x64.

### Fixed

- In a merge or rebase with conflicts, a Space right after Mark resolved now acts on the next conflicted file. Before, Arbareto sometimes ignored that Space.
- Staging, unstaging, Mark resolved, and discarding changes no longer fail when another program reads the Git index at the same time.
- Discard in a repository on an SMB network share no longer closes Arbareto. It now stops with an error before it changes the file.
- In a repository on an SMB network share, Arbareto can now save a new ignore file. Saving over an existing ignore file there still fails.
- A revert or a Discard of a file with a one-character name, such as `a`, now works. Before, it failed.
- In History, typing in the filter box stays fast when a large diff is open. Before, each key got slower as the diff grew.
- In a window narrower than 960 px, the History list stays in the window. Before, the open Changes tab or a long commit message in the Commit tab pushed the list out, and the lower diff rows were out of reach.
- On Windows, Arbareto refuses a file name from the repository that Windows reads as a path, such as a name with `\` or a drive prefix. History, Blame, and conflict actions show "This path name is not supported." Before, Git could resolve such a name as a path on this computer.

### Changed

- When the submodule location output is too long, Arbareto now refuses the read with an output-limit error. Before, it showed the submodule as not initialized or not located.

## [0.1.4] - 2026-11-23

A preview release for Windows 11 x64.

### Fixed

- At a Windows Text size above 100%, text no longer shows too large. The window shows the full layout again. Before, Arbareto applied the Text size twice.

### Changed

- Before the branch list loads, a branch key or a right-click on a branch shows only "The branches are still loading." Arbareto loads the branches again only after a failed read. That input then shows "Arbareto cannot read the branches: <code>." On the current branch, a right-click still opens "Show only this branch's history".

## [0.1.3] - 2026-11-21

A preview release for Windows 11 x64.

### Changed

- Cancel of a large revert now ends faster. At 10,000 files, the result shows in about 2.8 s instead of about 8 s.
- A revert of many files sends its progress at most 4 times per second. This lowers the memory peak of the window.
- The result of a large revert is much smaller. The status bar still names the first 20 files that did not revert.
- In WSL repositories, the submodule marks of the Commit view load faster. Arbareto now starts one WSL call per step, not one per Git command. In our tests, the marks of 100 submodules loaded in about 11 s instead of about 17 s.
- A Cancel press while Arbareto shows "Checking the result…" now shows "Cancel requested".
- A click on selected text in Blame keeps the selection, the scroll position and the focus on the selected line.
- Before the branch list loads, a branch key or a right-click on a branch shows "The branches are still loading." Arbareto then loads the branches again.

## [0.1.2] - 2026-11-16

A preview release for Windows 11 x64.

### Added

- You can select static text and copy it with Ctrl+C. This includes the submodule preview in the Commit view and in History, the code text of Blame lines, the notices, the status texts of an operation, and the path heading of a comparison.

### Changed

- When Git rejects a remote branch delete for a stale lease, the message now starts with "Git deleted nothing: <reason>." The reason is the text of Git.
- When Git gives no reason text, the message shows only "Git deleted nothing."
- Arbareto does not delete a remote branch through a remote helper. This includes a `<transport>::` URL, a `remote.<name>.vcs` entry, `ftp://` and `ftps://` URLs, and an unknown or uppercase scheme. The message is "The remote of <tracking> pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not delete this branch."
- Arbareto does not force push with lease through a remote helper. The status bar shows "This branch pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not force push this branch."
- For an `http://` or `https://` push URL, the confirmations of a remote branch delete and of a force push add "Over a dumb HTTP server, Git cannot check this."
- A `GIT_SMART_HTTP` value in your environment no longer reaches Git. An HTTP push thus keeps the lease check.
- The History message filter shows its key in a tooltip: "Filter commit messages (Ctrl+F)".
- In a repository with many submodules, the Commit view shows the local-edit marks of the first submodules sooner. Arbareto reads the submodules in groups of 16 and shows the marks of each group when it arrives. The marks of a submodule no longer wait for all other submodules.
- A Cancel right after the start of an operation now always counts. The status bar shows "Cancel requested" at once. Before, Arbareto could lose a Cancel that came before the first progress report, and the operation ran to the end. This occurred in all versions since 0.1.0. It affects Revert, Stage, Commit, fetch, pull, push, and the other operations in the status bar. In History, the Cancel and Escape of a message search now count in the same way.

## [0.1.1] - 2026-11-13

A preview release for Windows 11 x64.

### Changed

- A rejected force push with lease or a rejected remote branch delete shows the reason text of Git: "PUSH_REJECTED rejected: <reason>".
- Arbareto reports a stale lease only when a new read of the remote branch shows that it changed.
- For a force push, this read uses the push URL when it differs from the fetch URL. This includes the form `user@host:path`.
- In WSL, Arbareto runs the git command of a distro only when it is an ELF program file. A script or an unreadable file gets a message with the fix.
- In WSL, you can clone into a folder that does not exist yet.
- In a filtered History, a row that needs more than 24 graph lanes draws no lines. It now names its matching ancestors.
- The README and the release notes give the attestation command with `--signer-workflow`. The command then accepts only files from the Arbareto release workflow.
- When Git stalls during a clone, the Clone dialog shows "Git may be waiting for input." and the stall notice. The notice offers Cancel and "Copy command".
- A revert shows "Checking the result…" while Arbareto reads the status again.
- While the status read after an operation runs, the status no longer shows "State unknown". The actions stay blocked until the read ends.
- After Refresh or a restart of the Git service, the footer no longer stays at "State unknown" or "Refreshing". The actions become available again.
- In the worktree, branch, and commit menus, the reason "The status read after the last operation is still running." shows only in the tooltip.
- Screen readers get distinct names for the two Occitan licence texts: "Licence text of Occitan, 1 of 2" and "Licence text of Occitan, 2 of 2".
- Keyboard focus stays in place when the window switches to the narrow layout.
- Arbareto hides a password with "?" or "#" in a URL, as Git does.
- Arbareto accepts Git for Windows by the x64 header of its program file, not by the text of `git version --build-options`.

## [0.1.0] - 2026-11-11

The first preview release for Windows 11 x64.

### Added

- History of the whole repository, with a commit graph in branch lanes and the details of the selected commit.
- The changed files of a commit in the history view, with their diffs.
- Blame of a file.
- Commit message search, with steps through the matches in the full graph.
- Working changes and a diff view. Stage and unstage files, folders, hunks, or selected lines.
- Revert selected lines, hunks, files, or all unstaged changes, after a confirmation.
- Delete files and folders from the Commit view.
- Folders come first in every file tree. Show a folder in Explorer.
- Edit an ignore file with a live preview.
- Open a submodule as a repository, and go back to its parent.
- A changed submodule shows its new and removed commits in the preview, and its local edits in the Commit view.
- The full branch name and its tracking state. Branches that lost their upstream are marked.
- Spell check of the commit message. A marked word offers suggestions, Ignore, and Add to dictionary. English works offline.
- More spell check languages: download a dictionary or import its files, and select up to 3 languages. Settings lists the personal word list.
- Commit, amend the last commit, and commit and push in one step.
- Fetch, pull, and push with the upstream branch. You choose the default pull mode. Ahead and behind counts show on each branch.
- Recovery from a rejected push, with force push with lease after a confirmation.
- Clone a repository.
- Branches: switch, create, rename, delete, merge, and rebase. Resolve a conflicted file, or open it in your merge tool.
- Delete a remote branch from its menu, after a confirmation. The local branch Delete dialog can also delete its remote branch. Git refuses the delete when the remote branch changed since the last fetch.
- A merge or a rebase with conflicts lists the conflicted files first and offers Resolve conflicts.
- A commit menu in History: check out a commit, create a branch or a tag, and copy the commit ID.
- Reset the current branch to a commit: Soft, Mixed, or Hard. Hard asks for a confirmation first.
- Cherry-pick a commit or revert it. Abort or continue a stopped cherry-pick or revert.
- A sidebar with branches, remote-tracking branches, tags, worktrees, and submodules. Add and remove worktrees. Update submodules.
- The Submodules group shows a folder tree. Each folder shows the count of all submodules below it, nested ones included. Above 1,024 folders, the group shows the submodule rows without folder rows, and one line states this.
- Each checked-out submodule shows its branch, or "no branch" for a detached HEAD. A branch with an upstream shows its ahead and behind counts. A gone upstream is marked.
- The Submodules group and Update submodules work with up to 1,024 submodules, nested ones included. The Commit view checks local edits in the first 256 submodules of the open repository, in Git index order. Only these submodules can show the "modified content" or "untracked content" mark.
- The fold-out panel "Keys in the tree" below the Submodules group lists the tree keys and the submodule menu items. It starts open. Arbareto keeps its open or closed state after a restart.
- Git settings by scope: system, global, and local.
- Repositories inside WSL 2 distros, through the Git of the distro. Global Git settings of the distro can be saved.
- A repository trust prompt before Arbareto runs programs that the repository configures.
- Keyboard shortcuts and keyboard focus for the main actions.
- System, light, and dark themes, with three dark palettes. The interface supports Windows contrast themes.
- About shows the version, the preview marker, the build commit, and the third-party notices.
- In a preview build, About has two buttons. "Source at this commit" opens the source of the build commit. "Hunspell source" opens the Hunspell source archive of the release.
