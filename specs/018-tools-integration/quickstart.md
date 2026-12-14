# Quickstart: Tools and Integration

Use a disposable repository in local scratch. Set `ARBARETO_PROFILE_ROOT` to a scratch folder before you start the app. Use the README "Development" commands to start it.

1. Git command log: open the repository, stage one file, and select View > Git command log. Check the `status`, `diff`, and `apply` rows, newest first. Select Copy all and paste into an editor. Select Clear. Close the app and check that the profile folder holds no log file.
2. Redaction: start Clone with the URL `https://u:secretpw@example.invalid/r.git` into a scratch folder. The clone fails. Its row shows `https://<redacted>@example.invalid/r.git`. Search the copied text for `secretpw`: no match.
3. Open terminal: select Repository > Open terminal with each Terminal setting. Each program opens in the top-level folder. Rename `git-bash.exe` in a scratch Git copy, select that Git, and check the `PROGRAM_MISSING` refusal.
4. Open in Explorer: select Repository > Open in Explorer. File Explorer shows the top-level folder.
5. Fonts: in Settings > Appearance, set Code font to `Consolas` and Code text size to 15 px. Check the diff, the commit message, and the history ID column. Type `Bad;Name` and check the refusal.
6. Proxy: in Git settings > Advanced, set `http.proxy` to `http://proxy.invalid:8080` in This repository and save. Check `.git/config`. Try `http://u:p@proxy.invalid:8080` and check the refusal.
7. Create pull request: add a remote `git@github.com:owner/repo.git` with a fetch refspec, create `refs/remotes/origin/main`, `refs/remotes/origin/feature/x`, and the symbolic `refs/remotes/origin/HEAD` by `git update-ref` and `git symbolic-ref` (no network), set `branch.feature/x.remote`, and select Create pull request. The test launcher records `https://github.com/owner/repo/compare/main...feature/x?quick_pull=1`.
8. Update check: in a release-channel build with the injected release source, turn on Check for updates at start, restart, and check the notice and About. Turn it off, restart, and check the zero request count.
