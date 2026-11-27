# Quickstart: Revert from History

This guide lists the checks that prove the feature end to end. The test files and the oracles come from plan.md D13. The contract comes from [contracts/operations.md](contracts/operations.md).

## Prerequisites

- Windows 11 x64, Git for Windows 2.56.0.windows.2 or Git 2.55.0 or later, Bun 1.4.4.
- For WSL checks: `Ubuntu-26.04` with Git 2.55. WSL tests run alone on the host.
- For packaged checks: a built app folder under `%LOCALAPPDATA%` (tasks.md T041 and T044). The installed 0.1.5 package stays untouched.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Automated checks (README "Development" commands)

1. `bun run typecheck` and `bun run export:schemas --check`.
2. `bun run test:contracts`: the payloads, plans, results, reasons, keys, menus, and modals.
3. `bun run test:git`: the Git oracles of `tests/git/history-revert-*.test.ts`, `tests/git/history-pick-*.test.ts`, and `tests/git/history-reset-commit.test.ts`, and the 008 regression suites.
4. `cargo test --locked --manifest-path src-tauri/Cargo.toml`: the `fileDelete` marker gate.
5. `bun run test:windows`: the packaged and perf tests, through the app-folder override. Each prints `ORIGIN` with the SHA-256 of the app under test.
6. `bun run test:all` for `tests/wsl/history-revert-wsl.test.ts`, alone on the host.

## Manual walk-through (one fixture repository)

1. Make a repository with commits C1 (adds `login.ts` with 20 lines), C2 (changes line 5 and line 15), and C3 (changes line 40).
2. In History, select C2. In its file list, focus `login.ts` and press R. Expected: the modal "Revert the change of <C2> in login.ts?" with Cancel focused. Press Enter: nothing changes.
3. Press R again and select "Revert change". Expected: line 5 and line 15 get their C1 text in the index and the working file. The C3 change stays. The status bar states "Arbareto reverted the change of <C2> in login.ts."
4. Undo by hand with `git checkout HEAD -- login.ts`. In the History diff, select the first hunk and press R. Expected: only line 5 reverts.
5. Edit line 15 in the working file. Press R on the second hunk. Expected: no modal; the reason states that `login.ts` has later changes or local edits at or next to this change.
6. Focus `login.ts` in the file list and press Shift+R. Expected: the reset modal names `login.ts` in both lists. "Reset file" gives the C1 version in the index and on disk.
7. Create a branch `side` from C1 with commit C5, which changes line 10 of `login.ts`. Switch back. In History, select C5, focus `login.ts`, and press S. Expected: the modal "Cherry-pick the change of <C5> to login.ts?" with Cancel focused. "Cherry-pick change" applies line 10 in the index and the working file. The other lines stay.
8. Press S on `login.ts` again. Expected: no modal; the reason states that `login.ts` already holds this change.
9. Edit line 1 of `login.ts`. In the C5 file list, press Shift+S on `login.ts`. Expected: the modal "Reset login.ts to the version in <C5>?" names `login.ts` in the local list. C5 is not in the history of the current branch, so the modal states "This commit is not in the history of the current branch." (spec FR-004). "Reset file" gives the C5 version in the index and on disk.

## Expected safety results

- Every refusal leaves the index digest and every working byte unchanged (SC-006).
- A change between the review and the run gives `STALE_REVIEW` `revert-changed`, and nothing changes (SC-007). A "Compare with" change gives `UNKNOWN_TARGET`, because the History refresh drops the reviewed listing.
- No `.orig` file, no conflict marker, and no `index.lock` stay after any run.
