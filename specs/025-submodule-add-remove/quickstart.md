# Quickstart: Submodule Add, Sync, and Remove

Validation guide. Use only the README "Development" commands. Tests use disposable repositories and a fixture global file with `protocol.file.allow=always` (`tests/git/fixtures.ts`). The product never sets it.

## Automated checks

1. `bun run export:schemas --check`, `bun run typecheck`.
2. `bun run test:contracts` and `bun test tests/git/submodule-manage*.test.ts`.
3. `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
4. Packaged: `bun test tests/windows/submodule-manage-packaged.test.ts` with `ARBARETO_APP_DIR` set to an app-folder copy and `ARBARETO_PROFILE_ROOT` set to a scratch folder.
5. WSL: `bun test tests/wsl/submodule-manage-wsl.test.ts` on Ubuntu-26.04.

## Manual walk (packaged build, sample repository)

1. Open a repository with a local bare repository beside it. Select Add submodule. Type the URL and `libs/core`. Expect the result "Added submodule libs/core. Commit the change to finish." and two staged rows in the Commit view.
2. Commit. Edit `.gitmodules` to a new URL and commit. Select Synchronize submodule URLs. Expect the row with both URLs, then "Git changed 2 URLs."
3. Create an untracked file in `libs/core`. Select Remove submodule. Expect the `local-changes` refusal line. Delete the file and retry. Expect the modal with Cancel focused and "The stored repository … stays."
4. Confirm. Expect "Removed submodule libs/core. Commit the change to finish." and the stored repository folder still present.
5. Set `submodule.<name>.active` to `false` on another row. Select Initialize. Expect the settings list, then "Initialized submodule …".
