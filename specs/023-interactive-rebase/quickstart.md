# Quickstart: Interactive Rebase

Validation guide for a developer. Use the commands of README "Development" only. Run tests against disposable repositories; never against a real one.

## Automated checks

1. `bun run typecheck`
2. `bun run export:schemas --check`
3. `bun run test:contracts` (schemas, reasons, the `editor.sh` contract cases)
4. `bun run test:git` (oracle fixtures of plan.md D15, autosquash oracle, stop table, Continue and Skip, Edit-stop staging)
5. `cargo test --locked --manifest-path src-tauri/Cargo.toml` (policy `rebase`, plan path rule, wrapper mode, `wslFiles` modes)
6. `bun run build:service`, then `bun run test:windows` (packaged editor keys, drag, band, IME records, budgets)
7. `bun run test:all` for `tests/wsl` on `Ubuntu-26.04`, alone on the host

## Manual walk-through (packaged build, scratch profile)

Set `ARBARETO_PROFILE_ROOT` to a scratch folder before you start the app.

1. Make a disposable repository with 6 commits A to F on `main` and a `fixup! C` commit G.
2. Open it. In History, right-click A. Select "Rebase current branch (main) interactively onto here…".
3. Check: B to G show, oldest first. With `rebase.autoSquash=true`, G stands after C with Fixup.
4. Press Alt+Down on B, D on E, R on F. Type a new message for F.
5. Check the summary line. Select Start rebase.
6. Check with `git log --format=%H%x00%s%x00%P` that the result equals the oracle of the same todo.
7. Repeat with E on D. At the stop, change a file, stage it, and select Continue. Check that D holds the change and its old message.
8. Repeat with a conflict. Check the 004 conflict row and the step text. Select Abort. Check that `main` returns to F's old ID.

## Evidence

Record the build, the OS version, the Git version, and each result in research.md (constitution VI).
