<p align="center"><img src="docs/assets/app-icon.png" alt="Arbareto app icon" width="128"></p>

# Arbareto

Fast, free and open-source Git GUI client.

Arbareto is a desktop Git client inspired by Git Extensions. It covers the full commit graph, hunk and line staging, branches, merge, rebase, worktrees, submodules, and WSL repositories. It runs on Tauri 2 and Rust, not Electron, and needs no account or cloud service.

## Screenshots

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/history-dark.png">
  <img src="docs/assets/screenshots/history-light.png" alt="Arbareto Git GUI history view: the commit graph with branch lanes, branch and tag labels, the references sidebar with branches, remotes, tags, worktrees, and submodules in a folder tree, and the selected commit with its details, changed files, and diff">
</picture>

<img src="docs/assets/screenshots/changes-light.png" alt="Arbareto Git client commit view: changed files in a folder tree, a diff with Stage hunk buttons, the staged files, and the commit message box with a 72-column guide, Amend last commit, and Commit and push">

## Status

- Arbareto is pre-release software. Expect missing features and changes.
- Arbareto is cross-platform by design. The frontend, the Git service, and the operation contracts are shared code. A thin Tauri shell layer holds the platform parts.
- Windows 11 x64 is the first platform that the project qualifies.
- Linux comes next. macOS comes later, because no Mac test hardware is available yet.
- WSL repositories work from the Windows app.
- The current installer release is [Arbareto Preview v0.1.9](https://github.com/auric/arbareto/releases/tag/v0.1.9). A preview is not a qualified release. See [Download](#download).

## Features

These features work on the `main` branch today.

- Git GUI history of the whole repository, with a commit graph in branch lanes and the details of the selected commit.
- Changed files of a commit in the history view, with their diffs. Blame of a file.
- In the Commit view: delete files and folders, show a folder in Explorer, and edit an ignore file with a live preview.
- Commit message search, with steps through the matches in the full graph.
- Working changes and a diff view. Stage and unstage files, folders, hunks, or selected lines.
- Revert selected lines, hunks, files, or all unstaged changes, after a confirmation.
- Spell check of the commit message, with downloadable dictionary languages.
- Commit, amend the last commit, and commit and push in one step.
- Fetch, pull, and push with the upstream branch. You choose the default pull mode. Ahead and behind counts show on each branch.
- Recovery from a rejected push, with force push with lease after a confirmation.
- Clone a repository.
- Branches: switch, create, rename, delete, merge, and rebase. A merge or a rebase with conflicts lists the conflicted files first and offers Resolve conflicts. Resolve a conflicted file, or open it in your merge tool.
- Interactive rebase: the commit menu in History opens an editor for the commits after the selected commit. Reword, edit, squash, fix up, drop, or reorder the commits. "Autosquash" and "Rebase merges" are available.
- Delete a remote branch from its menu, after a confirmation. The local branch Delete dialog can also delete its remote branch. Git refuses the delete when the remote branch changed since the last fetch.
- A commit menu in History: check out a commit, create a branch or a tag, and copy the commit ID. Reset the current branch to a commit: Soft, Mixed, or Hard. Hard asks for a confirmation first. "Undo last commit…" returns the changes of the last commit to the staged changes. Cherry-pick one commit or up to 100 selected commits, or revert a commit. Abort or continue a stopped cherry-pick or revert. "Skip commit" leaves one commit out of a cherry-pick of several commits.
- File actions in History: "Revert this commit's change…" and "Cherry-pick this commit's change…" act on the selected files, a hunk, or selected lines. "Reset file to the version before this commit…" and "Reset file to the version in this commit…" set the selected files to that version. The confirmation names each file whose local edits get lost.
- File tools in History: the file list of a commit opens a change in your diff tool, compares a version with your working file, and opens or saves the version of the commit. It also edits or opens the working file, renames or moves a file, stops tracking a file, opens the blame, copies paths, and shows the file in Explorer. "Find file…" finds a file in the list. "Sort and group by" sorts the list by path, extension, or status, as a tree or flat.
- In the Commit view, the change lists open a change in your diff tool and open the file. The files of a stash entry open in your diff tool, open, save, and show in Explorer.
- "File history" (H) shows only the commits that change one file. "Filter file in grid" (F) shows only the commits that change the selected files. "Show all files" (Ctrl+Shift+H) removes the filter.
- The files of a commit have a "File tree" tab. It shows all files of the commit as a tree and the content of the selected file. "Show in File tree" (T) opens the selected file there.
- File history, the file filter, "Filter options", "Find in files…", and the File tree also work in WSL repositories.
- "Diff view options" ignore whitespace changes or show all whitespace. They show more or fewer context lines, the entire file, or a word diff. With these options, the hunk and line actions are not available. "Default view" sets the default view again.
- Compare two commits: "Mark for comparison" on one commit, then "Compare with marked commit" on a second commit. "Compare with working tree" compares a commit with the files on disk. The branch menu has "Compare with current branch".
- Tags: delete a local tag, push one tag to a remote, and delete a remote tag. Arbareto deletes a remote tag only when it points to the same object as the local tag. The tag menu is in the sidebar and on the tag labels in History.
- The branch menu deletes the local branches that are merged into a branch, in one step. "Set upstream…" sets or removes the upstream of a branch.
- View ▸ "Git command log" shows the Git commands that Arbareto ran, with their exit codes and durations. You can save the log to a file.
- "Go to commit" (Ctrl+Shift+G) selects a commit by its ID or by a reference. Back (Alt+Left) and Forward (Alt+Right) go through the commits that you looked at. Type text in the History list to select the next row whose subject starts with that text.
- "Filter options" filters History by author, committer, and commit date. View ▸ "First parent only" shows only the first-parent history. The branch and tag menus show only the history of one branch. They also add a branch to the shown history or remove it.
- In the Commit view, "Earlier messages" lists your recent commit messages. "Commit options" has "Add Signed-off-by", "Set author…", and "Start from template". In History, the commit menu has "Create fixup commit" and "Create squash commit".
- Settings ▸ Remotes lists each remote with its fetch and push URLs. Add, rename, or remove a remote, change its URL, set a push URL, and set the default push remote. Credentials in a URL do not show. "Prune…" deletes the remote-tracking branches whose remote branches no longer exist, after a confirmation.
- Bisect: start it from the commit menu, then mark commits as Good, Bad, or Skip. History shows the bisect marks. At the end, Arbareto shows the first bad commit. "Stop bisect…" returns to the start or stays at the current commit.
- Submodules: add a submodule, remove it, synchronize the submodule URLs, and initialize a submodule that is not active. Before Arbareto removes a submodule, it makes sure that the submodule has no local changes and no unpushed commits. After a failed add, "Remove leftovers…" removes the folders that it left.
- "Find in files…" (Ctrl+Shift+F) finds text in the files of a commit or in the working tree. It has "Match case", "Regular expression", and "Include untracked files". Select a match to see the file at that line.
- Background fetch fetches the remotes every 5 to 1,440 minutes. It is off by default. It shows no prompt and no window. It pauses on a metered connection and while the window is hidden or minimized. It skips a remote on a network path, for example `\\server\share`.
- Stash: stash the current changes, with or without untracked files, or only the staged changes. The Stashes group lists the entries and shows the changes of each entry. Apply, pop, or drop an entry, or create a branch from it. Drop asks for a confirmation first.
- A sidebar with branches, remote-tracking branches, tags, worktrees, and submodules. Add and remove worktrees. Update submodules.
- Submodules show as a folder tree. Each checked-out submodule shows its branch, or "no branch" for a detached HEAD. A branch with an upstream shows its ahead and behind counts. Update submodules works with up to 1,024 submodules. Open a submodule as a repository, and go back to its parent. A changed submodule shows its new and removed commits in the preview, and its local edits in the Commit view.
- Git settings by scope: system, global, and local, also the HTTP proxy.
- App settings: the text sizes, the code font, the terminal, and an update check at start. The update check is off by default, and it installs nothing.
- The Repository menu has "Open terminal", "Open in Explorer", and "Create pull request". "Create pull request" opens the page on github.com in your browser.
- Repositories inside WSL 2 distros, through the Git of the distro.
- A repository trust prompt before Arbareto runs programs or uses connection settings that the repository configures.
- Keyboard shortcuts and keyboard focus for the main actions.
- Select static text and copy it with Ctrl+C.
- System, light, and dark themes, with three dark palettes. The interface supports Windows contrast themes.
- About shows the version, the preview marker, the build commit, and the third-party notices. In a preview build, "Source at this commit" opens the source of the build commit, and "Hunspell source" opens the Hunspell source archive of the release.

### Planned

- Linux build and qualification, then macOS.

## Download

The installer is on the [Arbareto Preview v0.1.9](https://github.com/auric/arbareto/releases/tag/v0.1.9) release page. All releases are on the [Releases](https://github.com/auric/arbareto/releases) page. The installer installs Arbareto for the current user and needs no administrator rights. Prerequisites (details in [Requirements](#requirements)):

- Windows 11 x64. Windows 10 x64 runs, but Arbareto shows it as an unqualified platform.
- Git for Windows `2.55.0.windows.3` or later.
- The Microsoft Edge WebView2 Runtime.
- For WSL repositories: WSL 2 and Git `2.55.0` or later in the distro.

The preview builds have no code signature:

- Windows SmartScreen can show "Windows protected your PC". To continue, select "More info", then "Run anyway".
- Unsigned builds do not run when Smart App Control is on.

Check each download before you install it. In PowerShell, compare the value with the line for the file in `SHA256SUMS.txt`:

```powershell
(Get-FileHash .\<file> -Algorithm SHA256).Hash.ToLower()
```

With `sha256sum`, in the folder of the downloads:

```sh
sha256sum --ignore-missing --check SHA256SUMS.txt
```

To check that the release workflow of this repository built the file, use the GitHub CLI:

```sh
gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml
```

## Code signing policy

Arbareto has applied for free code signing by [SignPath Foundation](https://signpath.org). Releases are unsigned until SignPath Foundation approves the project. Until then, [Download](#download) describes the Windows SmartScreen warning for an unsigned installer. Check each download with `SHA256SUMS.txt` and the GitHub build attestation, as [Download](#download) describes.

## Known issues

- With WebView2 Runtime version 158, the first inputs after some large actions can respond late. The packaged tests saw 104 to 304 ms on version 158, against 24 to 80 ms on version 157.0.4341.60. The target is 100 ms. Arbareto 0.1.4 shows the same delay. A start without test automation is not measured.
- "Save as…" of 1,000 files (100 MiB) takes about 57 s. The target is 20 s. "Open this version" (Ctrl+F3) of a 512 MiB file adds a median of 91 MiB of memory. The target is 64 MiB. A later release addresses this.
- The File tree of a root folder with 100,000 entries shows a file in up to 511 ms. The target is 341 ms. Its peak memory rises by up to 425 MiB. The target is 64 MiB. A later release addresses this.
- In a history of 200,000 commits, the first "Filter file in grid" takes about 2.34 s. The target is 2.10 s. In a history of 1,000,000 commits, "File history" and "Filter file in grid" take up to 12.3 s. The target is 9.9 s. A later release addresses this.
- In a history of 1,000,000 commits with a commit-graph file, "Filter file in grid" can add up to 213 MiB of memory. The target is 128 MiB. In the packaged tests, 6 of 8 sessions were above the target. After 100 searches and 60 s without work, the Git service used no more memory than before the searches. The window can keep a part of the added memory for longer. A later release addresses this.
- In a history of 200,000 commits, a search by typing in the History list can add up to 231 MiB of memory. The target is 16 MiB. In a history of 1,000,000 commits, "First parent only" can add up to 222 MiB. The target is 128 MiB. A later release addresses this.
- In a very large repository, Stash, Create branch from a stash, and Pop are slower than their target. The packaged tests used a repository with 10,000 files and 100 changed files. Stash took 1.66 s, Create branch took 1.72 s, and Pop took 1.56 s. The target is 1.5 s. A later release addresses this.
- In a repository with a stash, a History open in the packaged tests took a median of 41 ms longer than without the stash. The target is 40 ms. The slowest open took 66 ms longer, inside its target of 100 ms.
- While some long actions run, keys typed into the History filter can respond late. In the packaged tests, 95% of the keys responded within 104 to 120 ms. The target is 100 ms. The cases are the first Soft reset, Create branch from a stash, and a revert in a 1 MiB file. The check before "Revert all unstaged changes…" is also a case.
- In History, a revert of two selected lines shows its confirmation after about 0.59 s. The target is 0.5 s. 30 s after a revert of 10,000 files, 35.2 MiB of memory stays in use. The target is 32 MiB.
- In a repository with 1,000 local branches and 200 tags, some confirmations open late. "Push tag…" takes about 2.1 s. "Delete tag…" and "Delete tag on remote…" take about 1.1 s. The target is 0.5 s. "Delete branches merged into main…" opens after about 1.8 s. The target is 1 s. The delete of 100 branches then takes about 6.2 s. The target is 5 s. A later release addresses this.
- In a repository with 20 remotes and 10,000 remote-tracking branches, a change in Settings ▸ Remotes takes about 1.3 s. The target is 0.3 s. Arbareto then uses 594 MiB of memory without work. The target is 500 MiB. A later release addresses this.
- In an interactive rebase of 200 commits, the editor opens after up to 0.61 s. The target is 0.4 s for the first open and 0.25 s for later ones. In a rebase of 20 commits, a stop shows up to 1.4 s after Git stops. The target is 0.3 s. A later release addresses this.
- In a repository with 10,000 files, a bisect mark updates the bisect bar after about 2.1 s. The target is 1 s. The first mark takes about 5.8 s. The target is 2 s. A later release addresses this.
- Some views open later than their target. "Word diff" of a changed file with 5,000 lines takes up to 0.77 s, and the target is 0.3 s. A match in "Find in files…" shows its file after up to 0.72 s, and the target is 0.32 s. "Remove submodule…" for 10,000 files opens after up to 1.24 s, and the target is 0.5 s. The Git command log with 1,000 records opens after up to 0.37 s, and the target is 0.1 s. The commit template shows after up to 0.42 s, and the target is 0.15 s. A later release addresses this.
- When you start a Git action during a background fetch, Arbareto stops the fetch. Git can then leave a lock file in `.git/refs/remotes`. Fetch and Pull then fail until you delete that file. The failure details name the file. Close other Git programs before you delete it.
- Rebase, Pull with rebase, and Bisect can replace ignored files without a question. This is the default behavior of Git. Copy the ignored files that you need before you start one of these actions.

## Requirements

- Windows 11 x64. Windows 10 x64 also runs, with the label "Unqualified platform".
- Git for Windows 2.55.0.windows.3 or later.
- For WSL repositories: WSL 2 and Git 2.55.0 or later inside the distro. Arbareto refuses WSL 1 distros.
- The Microsoft Edge WebView2 Runtime. The installer does not install it.
- These requirements are for Windows. The Linux and macOS requirements come with their builds.

## Build from source

Install Bun 1.5.0, the Rust toolchain with the MSVC build tools, and the Tauri CLI (`cargo tauri`). Then use the commands in [Development](#development).

## Architecture

- A thin Tauri 2 shell in Rust. It owns the window, the native dialogs, and the process limits.
- A Git service in TypeScript, compiled with Bun into one executable. It runs the installed Git with argument arrays and bounded output.
- A React renderer. It has no shell access and sends only typed operations.
- Shared operation contracts with zod schemas. No Electron.

## Development

Run these commands from the repository root. Run `bun run build` before `cargo check`, because the Tauri build needs the frontend and the service binary.

- `bun install --frozen-lockfile`
- `bun run build`
- `bun run typecheck`
- `bun run export:schemas` writes the JSON Schema files in `src/contracts/schemas/` after a zod schema change. `bun run export:schemas --check` fails on a stale file.
- `bun run test:contracts`
- `bun run test:git`
- `bun run test:windows` (needs `bun run build:service` first; skips without the service binary). The spelling cases need `ARBARETO_DICTIONARY_CACHE` (see the catalog script below). Without it, they skip. The packaged cases need `ARBARETO_APP_DIR`, a copied app folder below `%LOCALAPPDATA%`. Without it, they skip. Since 2026-12-24, `ARBARETO_INSTALLED_APP=1` is the only way to run them on the installed app. Set it only in Windows Sandbox. A named app that is absent fails the run.
- `bun run test:helpers` runs the test files of `tests/windows` and `tests/gate` that need no packaged app: the test helpers, the Windows facts, and the compiled service. It opens no window and does not start Arbareto. Without the service binary, the service cases skip. `bun run test:all` does not run these files. Add each new test file of this kind to the script in `package.json`.
- `bun run test:all` runs `tests/contracts`, `tests/git`, and `tests/wsl` in two steps: the parallel group, then the serial group of `tests/groups.json`. It fails when a test file is in no group or has no report. Set `ARBARETO_WSL_DISTRO` for the WSL tests. `ARBARETO_TEST_WORKERS` sets the worker count of the parallel step (default 8).
- `ARBARETO_HISTORY_FIXTURES` is a comma list of the large history fixtures that a run may build: `H200K`, `H1M`, `H200KP`, and `H1MP`, such as `H200K,H1M`. A named fixture builds when the cache does not hold it, and its cases run. When the variable does not name H200K, the H200K cases run only when the cache holds both H200K variants. When the variable does not name H1M, the H1M cases skip with the capability `history-fixture-h1m`. The path fixtures H200KP and H1MP follow the same rules, with the capabilities `history-fixture-h200kp` and `history-fixture-h1mp`. A skip never counts as a pass.
- `ARBARETO_PERF_CACHE` sets the folder of the persistent fixture cache. Give an absolute folder outside the temporary folder. Windows clean-up (Storage Sense) deletes files in the temporary folder and damages the cached repositories. A value that is not absolute stops the run. Without the variable, the cache is `arbareto-perf-fixtures` in the temporary folder.
- `bun run test:fast` runs `tests/contracts` and the parser tests the same way, for edit loops.
- `bun scripts/dictionary-catalog.ts [--offline]` writes `src/contracts/dictionaries.json` from the pinned wooorm/dictionaries commit. Set `ARBARETO_DICTIONARY_CACHE` to a folder outside the repository. The script reads `api.github.com` and `raw.githubusercontent.com` into that cache. `--offline` reads only the cache.
- `bun test tests/gate` runs the early dictionary gate report and the `hunspell.wasm` build fact. Set `ARBARETO_DICTIONARY_CACHE` to the cache of the catalog script. Without it, the gate report skips. `bun run test:all` does not run these files.
- `cargo check --locked --manifest-path src-tauri/Cargo.toml`
- `cargo check --locked --manifest-path src-tauri/Cargo.toml --target x86_64-unknown-linux-gnu` (Linux portability check on a Linux host; on Windows, use "Linux check (WSL)")
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`
- Run the app for development: `bun run dev`
- `bun run package` builds an unsigned current-user NSIS installer in `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. It does not install it. Then it prints the `rustc`, `cargo`, `cargo tauri`, `bun`, and NSIS versions for the build record.
- `bun run package:preview:exes`, then `bun run package:preview:bundle`, build the preview installer in the same folder. The first step needs a clean tree and refuses a `-dirty` build. Both steps print the `rustc`, `cargo`, `cargo tauri`, and `bun` versions. The second step also prints the NSIS version.
- `pwsh -File scripts/windows/measure-ram.ps1 [-RootPid <pid>]` prints the private working set, private bytes, and working set of each process in the running app's tree, with totals per group (Tauri, Bun, WebView2); the main number is the private working set (Task Manager "Memory").

Cloud sessions: paste [.claude/cloud-setup.sh](.claude/cloud-setup.sh) into the cloud environment's setup script field. The cloud runs Bun and TypeScript work and the Linux portability check.

### Linux check (WSL)

Run these commands on Windows. They check the shell for Linux in WSL `Ubuntu-26.04`. The first `cargo` call installs the toolchain of `rust-toolchain.toml`. Keep the clone inside the distro. Do not build from `/mnt`.

```sh
wsl -d Ubuntu-26.04 -u root -- sh -c "apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev pkg-config"
wsl -d Ubuntu-26.04 -- sh -c "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none --profile minimal"
wsl -d Ubuntu-26.04 -- bash -c 'cd ~ && git clone https://github.com/auric/arbareto.git arbareto-linux-check'
wsl -d Ubuntu-26.04 -- bash -c '. ~/.cargo/env && cd ~/arbareto-linux-check && cargo check --locked --manifest-path src-tauri/Cargo.toml'
```

To check a branch, add `--branch <name>` to `git clone`.

## Acknowledgements

The layout takes ideas from [Git Extensions](https://github.com/gitextensions/gitextensions) (GPL-3.0). Arbareto copies no code and no assets from Git Extensions.

## License

Arbareto is free software under the GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`). See [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) states the copyright and the section 7 additional terms. These terms require attribution and marked, renamed modified versions. They grant no trademark rights to the name "Arbareto". Third-party material keeps its own license. [third-party-licenses/](third-party-licenses/) holds the license texts that the shipped packages do not carry.

## Contributing and security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before you open a pull request.
- Report a vulnerability as [SECURITY.md](SECURITY.md) tells you. Do not open a public issue for it.
