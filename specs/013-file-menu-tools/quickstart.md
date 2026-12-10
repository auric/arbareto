# Quickstart: File menu: tools and OS actions

This guide lists the checks that prove the feature end to end. The test files and the oracles come from plan.md D14. The contract comes from [contracts/operations.md](contracts/operations.md).

## Prerequisites

- Windows 11 x64, Git for Windows 2.56.0.windows.2 or Git 2.55.0 or later, Bun 1.4.4.
- For WSL checks: `Ubuntu-26.04` with Git 2.55. WSL tests run alone on the host.
- For packaged checks: a built app folder under `%LOCALAPPDATA%`, through the 012 app-folder override (`ARBARETO_APP_DIR`). The installed 0.1.5 package stays untouched.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder.
- Every Git test uses `GIT_CONFIG_NOSYSTEM=1` and an empty owned `GIT_CONFIG_GLOBAL`.

## Automated checks (README "Development" commands)

1. `bun run typecheck` and `bun run export:schemas --check`.
2. `bun run test:contracts`: the payloads, the vectors, the keys, the menus, the rename dialog, and the copy-path texts.
3. `bun run test:git`: `tests/git/file-tools-*.test.ts` and `tests/git/file-move.test.ts`.
4. `cargo test --locked --manifest-path src-tauri/Cargo.toml`: the open guards, the save dialog fake, `fileMove`, the revisions cleanup, and the `difftool` environment.
5. `bun run test:windows`: the packaged and perf tests, through the app-folder override. Each prints `ORIGIN` with the SHA-256 of the app under test.
6. `bun run test:all` for `tests/wsl/file-tools-wsl.test.ts`, alone on the host.

## Manual walk-through (one fixture repository)

1. Make a repository with commits C1 (adds `notes.txt` and `run.bat`) and C2 (changes `notes.txt`, renames `old.txt` to `new.txt`). Set a repository-local diff tool: `difftool.stub.cmd` and `diff.tool=stub`.
2. In History, select C2. Focus `notes.txt` and press F3. Expected: the trust prompt names the diff tool keys. Approve. The tool opens with C1 on the left and C2 on the right. The status region shows "1 diff tool open" (proposed singular text, plan.md D12; T003 review).
3. Press Alt+F3. Expected: C1 on the left, the working file on the right. Make the working file equal to C2 and press Shift+Alt+F3. Expected: no tool; "The versions are equal. Git opens no diff tool."
4. Remove `diff.tool` and press F3. Expected: no diff tool process; "Set a diff tool in Settings."
5. Focus `run.bat` in the C1 list and press Shift+F4. Expected: nothing starts; "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer." Press Ctrl+F3. Expected: nothing starts; "Windows marks this file type as unsafe to open. Use Save as… to get a copy." Press F4. Expected: the Windows edit program opens `run.bat`. In a second, untrusted fixture repository, the first open item shows the trust prompt; after the approval, the next one acts without it.
6. Focus `notes.txt` in C1 and press Ctrl+F3. Expected: the C1 version opens from a private copy named `notes.txt`.
7. Mark both C2 files and press Ctrl+S. Pick an empty folder outside the repository. Expected: both files exist below it in their folder layout. Repeat. Expected: `exists` lists both targets, and nothing changes. Repeat with a folder inside the working tree. Expected: "Save as does not write into this repository. Use Reset file to the version in this commit.", and nothing changes.
8. Focus `new.txt` and press F2. Enter `docs/new.txt` with no `docs` folder. Expected: `target-folder`. Create `docs`, repeat. Expected: the file and its index entry move; the SHA-256 stays.
9. Select Stop tracking on `notes.txt` after a `git add` of an edit. Expected: "Unstage the file first." Unstage and repeat. Expected: "Git no longer tracks notes.txt. The file stays on disk. Commit to remove it from the repository."
10. Close Arbareto while a diff tool runs. Expected: the close prompt names the diff tool, with the buttons "Close tools and exit" and "Stay open", and "Stay open" is the default. After "Close tools and exit", the tool process ends within 5 s.

## Expected safety results

- No tool, an invalid name, or an unknown tool starts no diff tool process (SC-002).
- Every refusal of Rename and Stop tracking keeps the index digest and every working byte unchanged (SC-008).
- No Save as replaces a target before a complete write, no Save as writes inside the repository, and no partial copy stays after a limit (SC-006, SC-007).
- No `index.lock`, no `.arbareto-save` file, and no revision folder of an ended session stays after the next start.
