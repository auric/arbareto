# Quickstart: Diff View Options and Comparisons

## Prerequisites

- Windows 11 reference PC with Git for Windows 2.56.0.windows.2.
- `Ubuntu-26.04` with Git 2.55 for the WSL checks.
- Every test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Automated checks (README "Development" commands)

- `bun run typecheck`
- `bun run export:schemas --check`
- `bun run test:contracts`
- `bun run test:git` (diff-view, word-diff, view-block, compare-changes)
- `bun run test:windows` after `bun run build:service`, through the app-folder copy
- `bun run test:all` with `ARBARETO_WSL_DISTRO=Ubuntu-26.04` for the WSL group
- `cargo check --locked --manifest-path src-tauri/Cargo.toml` and `cargo test --locked --manifest-path src-tauri/Cargo.toml`

## Manual walk-through (one disposable fixture repository)

| Q | Steps | Expected |
|---|---|---|
| Q1 | Modify a file with re-indented lines and one real change. Pick each whitespace mode. | Each diff equals `git diff-files -p <option>`. "Ignore all whitespace" on a whitespace-only file shows "No changes remain when whitespace is ignored." |
| Q2 | In a whitespace mode, press S, U, and R; drag over line numbers. | The reason "Hunk and line actions need the default view." shows. The index digest and the working file stay unchanged. |
| Q3 | Select More context lines twice, then Show entire file on a 400-line file. | "5 context lines", then one hunk with all 400 lines. |
| Q4 | Turn on Word diff on a one-word change. | Removed and added words show inline with non-color marks. No line numbers. |
| Q5 | Mark commit A, then Compare with marked commit on B. | The list equals `git diff-tree -r --raw -M -l1000 A B`. Swap sides reverses it. |
| Q6 | Compare with current branch on another branch. | Left is the HEAD commit, right is the branch tip, with both IDs. |
| Q7 | Rewrite a tracked file with the same bytes, then Compare with working tree on HEAD~1. | The file is not listed unless it changed since HEAD~1. `.git/index` SHA-256 is unchanged. |

## Expected safety results

- No 016 read changes `.git/index`, a ref, a working file, or the configuration.
- No hunk or line action runs in a non-default view, through the UI or a direct service request.
