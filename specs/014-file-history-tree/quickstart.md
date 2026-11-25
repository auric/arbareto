# Quickstart: File History and File Tree

This guide lists the checks that prove the feature end to end. The test files and the oracles come from plan.md D8. The contract comes from [contracts/operations.md](contracts/operations.md).

## Prerequisites

- Windows 11 x64, Git for Windows 2.56.0.windows.2 or Git 2.55.0 or later, Bun 1.4.4.
- For WSL checks: `Ubuntu-26.04` with Git 2.55. WSL tests run alone on the host.
- For packaged checks: a built app folder under `%LOCALAPPDATA%` through the 012 app-folder override (012 WP6). The installed 0.1.5 package stays untouched.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Automated checks (README "Development" commands)

1. `bun run typecheck` and `bun run export:schemas --check`.
2. `bun run test:contracts`: the payloads, the tree results, the reasons, the menus, the keys, the chip, and the File tree.
3. `bun run test:git`: `tests/git/history-path*.test.ts`, `tests/git/commit-tree.test.ts`, and the 002 and 005 regression suites.
4. `bun run build`, then `cargo check --locked --manifest-path src-tauri/Cargo.toml`: the two new command wrappers and the regenerated schema.
5. `bun run test:windows`: the packaged and perf tests through the app-folder override. Each prints `ORIGIN` with the SHA-256 of the app under test.
6. `bun run test:all` for `tests/wsl/history-path-wsl.test.ts` and `tests/wsl/file-tree-wsl.test.ts`, alone on the host.

## Manual walk-through (one fixture repository)

1. Make a repository with these commits and messages: C1 "Add auth" (adds `src/auth.ts` and `README.md`), C2 "Update auth and readme" (changes `src/auth.ts` and `README.md`), C3 "Rename auth to login" (`git mv src/auth.ts src/login.ts`), and C4 "Fix login" (changes `src/login.ts`).
2. In History, select C4. In its file list, focus `src/login.ts` and press F. Expected: the chip "File: src/login.ts ✕", and the list shows C3 and C4. C4 stays selected.
3. Select C3. Expected: the file list selects the renamed row. The region shows "Renamed from src/auth.ts" and "Add src/auth.ts to the filter".
4. Select "Add src/auth.ts to the filter". Expected: the chip "Files: 2 ✕", and the list shows C1 to C4.
5. Type "auth" in the message filter and press Enter. Expected: C1, C2, and C3. They change the paths, and their messages contain "auth".
6. Press Ctrl+Shift+H. Expected: the chip goes, and the message filter alone stays. The list shows C1, C2, and C3.
7. Clear the message filter and press Enter. Expected: the full history. Select C2, focus `README.md`, and press T. Expected: the "File tree" tab, `README.md` selected and focused, and its content at C2 on the right.
8. Expand `src`. Expected: `auth.ts` with its content at C2. Select "Blame". Expected: the 005 blame view of `src/auth.ts` at C2.

## Expected safety results

- No 014 operation changes the index, a working file, or a ref.
- No filter program runs for the File tree content (smudge-filter fixture).
- A path such as `a*b[1].txt` or `:(glob)x` matches only itself.
