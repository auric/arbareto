# Contract: Release Workflow, Release Files, and Application Changes

## 1. Workflow (`.github/workflows/release.yml`)

| Rule | Check |
| --- | --- |
| Workflow-level `permissions: {}`. | Workflow test. |
| Triggers: `push` tags `v*`, `push` branch `release-dry-run`, `workflow_dispatch`. No other trigger. | Workflow test. |
| `build`: `runs-on: windows-2025`, `permissions` exactly `contents: read` and `actions: read`, no `environment`. | Workflow test. |
| `publish`: `needs: build`, `environment: release`, `if` limited to tag pushes `refs/tags/v`, `permissions` exactly `contents: write`, `id-token: write`, `attestations: write`. | Workflow test. |
| Every `uses:` value is `<owner>/<repo>[/path]@<40 hex>`. | Workflow test. |
| No `actions/cache` and no `continue-on-error: true`. | Workflow test. |
| "Install Bun" and "Install the Tauri CLI" compare the downloaded zip SHA-256 with `BUN_ZIP_SHA256` and `TAURI_CLI_ZIP_SHA256`. A different hash exits 1 with `RELEASE_CHECK pin <zip name> <hash>`. No step runs `cargo install tauri-cli`. "Install the Tauri CLI" comes before "Install Rust and check the tools". | Workflow test, pins test. |
| No `env` map at workflow, job, or step level has a `RUSTFLAGS` or `CARGO_ENCODED_RUSTFLAGS` key. Either key replaces the `/Brepro` flag of `.cargo/config.toml` (plan.md D1). | Workflow test. |
| Sign steps carry `if: vars.ARBARETO_SIGNING == 'signpath'`. | Workflow test. |
| No step writes below the checkout. Every output path starts with `${{ runner.temp }}` or `$env:RUNNER_TEMP`, except the Tauri target folder and the Git-ignored externalBin source folder `src-tauri/binaries/`. The NSIS bundler reads the sidecar from its externalBin source path (tauri-bundler 2.11.0 `nsis/mod.rs:970-972`), so the signed sidecar replaces the file there. | Workflow test, dry-run `git status` check. |
| A `build` step after "Install Bun" calls a package script only as a whole `bun run <script>` line. No other line holds `bun run` or `bunx`. After leading `NAME=value` words, each part of a script between ` && ` starts with `bun`, or with `cargo` or `rustc` after "Install Rust and check the tools", or with `"$LOCALAPPDATA/tauri/NSIS-3.13/makensis.exe"` after a bundler call. A `bun run` part names an existing script, and the check follows it, at most 8 levels deep. `cargo tauri build` follows `beforeBuildCommand`. `cargo tauri bundle`, or `cargo tauri build` without `--no-bundle`, follows `beforeBundleCommand` and is the bundler call. `beforeBundleCommand` is `bun src/frontend/build/nsis-guard.ts`. For a Windows target, it exits 1 when `NSIS_PATH` is set or `makensis.exe` is on PATH. A part with `'`, `` ` ``, `\|`, or `;`, or with `"` outside a `"…"` string, fails. `tauri.preview.conf.json` and `tauri.windows.conf.json` have no `build` key. The check reaches `build:frontend` and `package:preview:bundle`. | Workflow test, pins test. |

## 2. Script exit codes and output lines

| Script | Success | Failures (exit 1, one line on stderr) |
| --- | --- | --- |
| Workflow tool install | exit 0 | `RELEASE_CHECK pin <zip name> <hash>` (the Bun or Tauri CLI zip SHA-256 differs from its pin), `RELEASE_CHECK pin <rustc or cargo tauri version line>` (the `rustc --version` or `cargo tauri --version` line differs from its pin), `RELEASE_CHECK pin bun <version>` (the Bun version differs from its pin) |
| `check.ts` | exit 0 | `RELEASE_CHECK tag-version <tag> <version>`, `RELEASE_CHECK version-mismatch <cargo> <package.json>`, `RELEASE_CHECK config-version <file>` (`src-tauri/tauri.conf.json`, or `tauri.windows.conf.json` or `tauri.preview.conf.json` when present), `RELEASE_CHECK not-on-main`, `RELEASE_CHECK not-tag-commit` (`--mode release`: `HEAD^{commit}` is not `refs/tags/<tag>^{commit}`, spec FR-014), `RELEASE_CHECK git-failed <code>` (`git merge-base`, `git rev-parse`, or `git status`), `RELEASE_CHECK dirty`, `RELEASE_CHECK signing-value <value>`, `RELEASE_CHECK signing-missing <name>` (`SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_POLICY_SLUG`, `SIGNPATH_ARTIFACT_CONFIG_EXECUTABLES`, or `SIGNPATH_ARTIFACT_CONFIG_INSTALLER` absent or empty; `SIGNPATH_API_TOKEN` when `SIGNPATH_TOKEN_SET` is not `true`), `RELEASE_CHECK cargo-failed <code>`, `RELEASE_CHECK input <file>` (`package.json` or a Tauri file absent, not JSON, or not the expected shape; `cargo-metadata` without exactly one `arbareto` package with a string `version`) |
| `sums.ts write` | exit 0, prints the sums file path | `RELEASE_SUMS name <JSON name>` (a non-file entry, or a name outside `[A-Za-z0-9._-]+`) |
| `sums.ts verify` | exit 0 | `RELEASE_SUMS mismatch <name>`, `RELEASE_SUMS missing <name>` (also `SHA256SUMS.txt` itself), `RELEASE_SUMS extra <name>`, `RELEASE_SUMS format SHA256SUMS.txt` (a line outside the §3 form, an unsorted or repeated name, or no final LF) |
| `hunspell-source.ts` | exit 0, prints the archive path | `RELEASE_SOURCE fetch <repo> <code>` (also a failed `git init` or `git rev-parse --git-path`), `RELEASE_SOURCE commit <repo> <expected> <actual>` (`<actual>` is `none` when `rev-parse` fails), `RELEASE_SOURCE archive <repo> <code>`, `RELEASE_SOURCE tar <code>`; `<code>` is the exit code, or the signal name when the process has no exit code |
| `notes.ts` | exit 0, prints the notes path | `RELEASE_NOTES missing <version>`, `RELEASE_NOTES block <file>` (a block file of `.github/release-notes/` is absent) |
| `notices-text.ts` | exit 0, prints the file path | `RELEASE_NOTICES input <path>` (absent, not JSON, or not the notices.json shape) |
| publish tag check, after the asset upload and before `gh release edit --draft=false` | exit 0 | `RELEASE_CHECK not-tag-commit <tag> <commit>` (`gh api repos/<repo>/commits/refs/tags/<tag> --jq .sha` is not `GITHUB_SHA`, spec FR-014, FR-028); a failed `gh api` exits 1 without a line |
| publish release lookup | exit 0 | `RELEASE_CHECK exists <tag>` (a published release with the tag, more than one draft, or a draft asset name outside the release files of the run), `RELEASE_CHECK private` |
| any script, wrong arguments | — | `RELEASE_CHECK usage` (not a `--signing` value, which gives `signing-value`), `RELEASE_SUMS usage`, `RELEASE_SOURCE usage`, `RELEASE_NOTES usage` (also a `--signing` value other than `off` or `signpath`), `RELEASE_NOTICES usage`, each followed by the usage text |

Tests assert the exit code and the first token pair, never free text.

## 3. Release files

See data-model.md §4. `SHA256SUMS.txt` lines: `^[0-9a-f]{64}  [A-Za-z0-9._-]+$`, sorted by name, LF line ends, one final LF.

## 4. Handshake change

- `buildIdentity`: `{ version: VersionText, commit: <unchanged regex>, channel: "local" | "preview" }`, strict object.
- `signing` is removed. Every reader changes in the same task: `src/contracts/channel.ts`, `src/contracts/envelope.ts`, `src-tauri/src/service.rs`, `src/frontend/about/AboutDialog.tsx`, `src/frontend/boot/BootView.tsx`, and their tests.
- `bun run export:schemas` regenerates the schema files. `bun run export:schemas --check` passes.

## 5. `open_release_link`

- Request: `{ "target": "hunspell-source" | "tag-source" }`. Any other value or key is a validation error.
- `preview` channel URLs, with `R` = `CARGO_PKG_REPOSITORY`, `V` = `CARGO_PKG_VERSION`, `C` = `ARBARETO_BUILD_IDENTITY`:
  - `hunspell-source`: `R/releases/download/vV/arbareto-V-hunspell-source.tar.gz`
  - `tag-source`: `R/tree/C`
- `local` channel: error `RELEASE_LINK_UNAVAILABLE`, no process start.
- Open failure (`ShellExecuteW` result 32 or less): error `RELEASE_LINK_OPEN_FAILED` with the result value.

## 6. About

- `preview`: the line `Preview`; button `Hunspell source` (opens `hunspell-source`); button `Source at this commit` (opens `tag-source`). Both buttons take focus with Tab and act on Enter and Space.
- `local`: the line `Unsigned local test package`; no release buttons.
- Boot view: the same marker rule.
