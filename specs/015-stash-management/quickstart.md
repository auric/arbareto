# Quickstart: Stash Management

This guide lists the checks that prove the feature end to end. The test files and the oracles come from plan.md D15. The contract comes from [contracts/operations.md](contracts/operations.md). The visible texts below follow plan.md "Texts" (user review of 2026-12-04, tasks.md T005).

## Prerequisites

- Windows 11 x64, Git for Windows 2.56.0.windows.2 or Git 2.55.0 or later, Bun 1.4.5.
- For WSL checks: `Ubuntu-26.04` with Git 2.55. WSL tests run alone on the host.
- For packaged checks: a built app folder copy, not the installed package. The installed package stays untouched.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Automated checks (README "Development" commands)

1. `bun run typecheck` and `bun run export:schemas --check`.
2. `bun run test:contracts`: the payloads, results, reasons, states, action lists, and the stash DOM tests.
3. `bun run test:git`: the Git oracles of `tests/git/stash-*.test.ts` and `tests/git/history-stash.test.ts`, and the 004 switch, 005, and 012 regression suites.
4. `cargo test --locked --manifest-path src-tauri/Cargo.toml`: the allow-list, the phase and started-action lists, and the trust sentence.
5. `bun run test:windows`: the packaged and perf tests on the app copy. Each prints `ORIGIN` with the SHA-256 of the app under test.
6. `bun run test:all` for `tests/wsl/stash-wsl.test.ts`, alone on the host.

## Manual walk-through (one fixture repository)

1. Make a repository with a commit C1 that adds `a.txt` and `b.txt`. Change `a.txt`, stage it, change `b.txt`, and add an untracked `c.txt`.
2. Press the toolbar Stash button. Expected: the docked stash panel with an empty message field and three cleared check boxes. Check "Stash staged changes only". Expected: the two other check boxes clear and become disabled.
3. Clear it again. Check "Include untracked files", type "wip", and press Ctrl+Enter. Expected: the Stashes group shows `stash@{0}` with "On main: wip". `git stash list` shows the same line. The working tree is clean.
4. Select the row. Expected: the details dock shows the entry facts and three lists: Staged changes (`a.txt`), Working-file changes (`a.txt`, `b.txt`), Untracked files (`c.txt`).
5. Create an untracked `c.txt` again. Open the row menu and choose Apply. Expected: the popover refuses with `c.txt` named, and nothing changes.
6. Delete `c.txt`. Choose Pop with "Restore staged changes" checked. Expected: `a.txt` is staged again, `b.txt` and `c.txt` come back, and the entry leaves the list.
7. Stash again. Run `git stash push -m outside` in a terminal. Focus the first entry ("wip", now `stash@{1}`) and press Del. Expected: the alert dialog with Cancel focused. Press Enter: nothing changes. Choose "Drop stash". Expected: only the "wip" entry leaves the list; "outside" stays.
8. In History, check that the `stash` label row shows and that no "index on" or "untracked files on" row shows.
9. On the remaining entry, choose "Create branch from stash…" with the name `rescue`. Expected: HEAD is `rescue` at C1, the changes are applied, and the entry leaves the list.

## Expected safety results

- Every refusal leaves the index digest, every working byte, and the stash list unchanged (SC-004).
- A drop after an outside push removes only the reviewed entry (SC-003).
- No hook marker exists before the trust approval (SC-007).
- No `index.lock` stays after any run, also after Cancel.
