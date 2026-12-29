# Research: First Release (Preview v0.1.0)

Research date: 2026-10-24. Each fact cites a source URL or a repository file. A line that starts with "Guess:" is not verified. "Unverified" marks a fact that needs a check during the plan or the implementation.

## R1. SignPath Foundation

### Eligibility (source: https://signpath.org/terms)

- No malware and no potentially unwanted programs.
- An OSI-approved licence for all components, without commercial dual-licensing. Arbareto uses `AGPL-3.0-or-later` (`LICENSE`, `package.json`).
- No proprietary component. System Libraries in the GPL-3.0 section 1 sense may be in signed packages. The WebView2 Runtime is not in the installer (`webviewInstallMode` `skip` in `src-tauri/tauri.conf.json`).
- The project is actively maintained.
- "Released: The project must already be released in the form that should be signed." So a first, unsigned release must exist before the application.
- "Documented: The project's functionality must be described on its download page."
- Signing certificates from SignPath Foundation add these conditions:
  - Every team member uses multi-factor authentication for SignPath and for GitHub.
  - The project names Authors, Reviewers, and Approvers. For a single-maintainer project, the user holds all three roles.
  - The project home page and the download or release pages carry a section or link named "Code signing policy". It contains the text "Free code signing provided by SignPath.io, certificate by SignPath Foundation", the team roles and members, and a privacy statement. The proposed statement is the SignPath default: "This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it". Arbareto sends data only on user actions: fetch, pull, push, clone, and the 006 dictionary download.
  - All signed binaries must have product name and product version metadata, enforced by SignPath file metadata restrictions. Upstream OSS project binaries must not be signed with the project subscription, but they may be inside signed installers.
  - "Binary artifacts must be built from source code in a verifiable way." "Every release needs manual approval for signing."
  - Software must not change system configuration without warnings, and it must provide an uninstaller. The NSIS installer has one.
- A code of conduct for the project is not a SignPath condition. The "Code of conduct" heading on the terms page is the SignPath Foundation code of conduct for projects (draft). One applicant added a `CODE_OF_CONDUCT.md` to improve its chances (https://zenn.dev/shm_7ec/articles/signpath-oss-code-signing?locale=en). Guess: it helps the review, but nothing requires it.

### Application process

- Form: https://signpath.org/apply (also https://signpath.org/apply.html). The page renders the form with scripts, so the field list was not read directly.
- A 2026 applicant report lists the fields: project and repository URL, licence, download or release URL, project description, and a contact e-mail. It recommends a root `LICENSE`, a README that states what the product is and where to download it, build instructions, and a code signing policy page (https://zenn.dev/shm_7ec/articles/signpath-oss-code-signing?locale=en).
- After the application, SignPath reviews it, may ask questions by e-mail, and then sends setup guidance: SignPath project creation, GitHub integration, and signing policy design (same source).
- Time to approval: SignPath publishes no figure. One project guide says "Usually takes 1-2 business days" (https://prism-studio.readthedocs.io/en/v1.12.0/GITHUB_SIGNING.html). Tabularis, a desktop database client, reports acceptance and "over the next few weeks" of pipeline integration (https://tabularis.dev/blog/signpath-code-signing). Guess: plan for 1 to 3 weeks from application to the first signed release.

### Signing with GitHub Actions (source: https://docs.signpath.io/trusted-build-systems/github)

- Prerequisites: the predefined Trusted Build System "GitHub.com" is added to the SignPath organization and linked to the SignPath project. The SignPath GitHub App is installed for audit log evaluation.
- SignPath checks that a GitHub workflow made the build, that GitHub (not the build script) supplied the origin metadata, that the artifact is stored as a GitHub workflow artifact before the request, and, for OSS projects, that every job up to the request ran on GitHub-hosted runners.
- Artifact flow: `actions/upload-artifact` (v4 or later) uploads the unsigned files, and its `artifact-id` output goes to `signpath/github-action-submit-signing-request` as `github-artifact-id`. With `wait-for-completion: true` and `output-artifact-directory`, the action downloads the signed files. The default wait is 600 seconds (`wait-for-completion-timeout-in-seconds`). The action needs `api-token`, `organization-id`, `project-slug`, and `signing-policy-slug`. Its `github-token` needs `actions: read` and `contents: read`.
- `upload-artifact` makes a ZIP by default. Then the SignPath artifact configuration root must be `<zip-file>`. `archive: false` uploads one file as itself.
- Pipeline policies can require GitHub-hosted runners and ruleset constraints on the source branch, for example `non_fast_forward` and pull request reviews (`github-scm-policies`).
- Supported formats (https://docs.signpath.io/artifact-configuration/reference): `<pe-file>` (EXE, DLL), `<msi-file>`, `<cab-file>`, `<msix-file>`, `<zip-file>` with nested files, and others. No NSIS format is listed. So SignPath can sign the NSIS installer as one PE file, but it cannot open it and sign the files inside.

### Consequence for the build design

- tauri-bundler 2.10.4 signs, when signing is configured: the main binary (`src/bundle.rs:168-169`), each external binary such as the service sidecar (`src/bundle.rs:347-379`), the NSIS plugin DLLs (`src/bundle/windows/nsis/mod.rs:688-695`), the uninstaller through `!uninstfinalize` (`installer.nsi:102`), and the installer (`mod.rs:733-734`). Source: crate `tauri-bundler` 2.10.4 from https://static.crates.io/crates/tauri-bundler/tauri-bundler-2.10.4.crate.
- A Tauri `signCommand` runs once per file during the bundle step. With SignPath, each call would be a separate signing request with its own manual approval, and each file must first be a GitHub workflow artifact. Guess: a `signCommand` cannot satisfy the SignPath GitHub connector, because it cannot run `actions/upload-artifact` from inside the bundler.
- Proposed design (unverified, for the plan): split the build into two stages.
  - Stage 1: `cargo tauri build --no-bundle` (tauri-cli 2.12.4 `src/build.rs:49,132`) builds `arbareto.exe`. `bun run build:service` builds the sidecar. Upload both in one ZIP. One SignPath request signs both nested PE files.
  - Stage 2: `cargo tauri bundle --bundles nsis` (tauri-cli 2.12.4 `src/lib.rs:149,278`) packs the signed files. Upload the installer with `archive: false`. A second SignPath request signs it.
  - With signing off, both requests are skipped, and the same stages run. This meets FR-040.
  - Open limits: the uninstaller that `!uninstfinalize` makes and the Tauri NSIS plugin `nsis_tauri_utils.dll` stay unsigned in this design. Signing the plugin DLL may break the SignPath rule against signing upstream binaries. Ask SignPath during onboarding.
  - Two manual approvals per release. Guess: one approval is possible if SignPath accepts a ZIP that holds the stage 2 input. Ask SignPath.
- Metadata restriction: the service sidecar today carries Bun's own file properties. Bun 1.4.4 `bun build --compile` accepts Windows `title`, `publisher`, `version`, `description`, and `copyright` options (https://raw.githubusercontent.com/oven-sh/bun/bun-v1.4.4/docs/bundler/executables.mdx, "Windows-specific flags"). The documentation shows them in the `Bun.build` API. The CLI form was not checked. These options set product name and version, as SignPath requires (FR-034). Unverified: whether SignPath treats the Bun-compiled sidecar as an "upstream OSS binary". It is Arbareto's own build output that embeds the Bun runtime.

### What the repository must have before the application

| Item | State on main 53f9a123 | Source |
| --- | --- | --- |
| OSI licence file at the root | Present: `LICENSE` (AGPL-3.0) and `NOTICE.md` | repository |
| Public repository | Missing: `auric/arbareto` is private | user decision 2026-10-24 |
| A release in the form to sign | Missing: no release and no tag | SignPath terms "Released" |
| README with function and download location | Partly: function yes; it says "No installer release exists yet" | `README.md` Status |
| Build instructions | Present: README "Build from source" and "Development" | `README.md` |
| CI build on GitHub-hosted runners | Missing: `.github/` holds only `ISSUE_TEMPLATE/` | repository |
| Code signing policy section | Missing | SignPath terms |
| Privacy statement | Missing | SignPath terms |
| MFA on GitHub | Unverified: the user's account setting | SignPath terms |
| Code of conduct | Missing, not required | R1 above |
| `SECURITY.md`, `CONTRIBUTING.md` | Present | repository |

## R2. Tauri 2 Windows build in GitHub Actions

### tauri-apps/tauri-action against the own script

- `tauri-apps/tauri-action` builds the app and can create or update a GitHub release and upload assets (https://raw.githubusercontent.com/tauri-apps/tauri-action/dev/README.md). By default it runs the project's CLI through `npm|pnpm|yarn|bun tauri`, or it installs a global `@tauri-apps/cli` when it finds none. `tauriScript` can point at a `tauri-cli` binary path without spaces.
- Arbareto runs the native CLI `cargo tauri` (`cargo-tauri.exe` from the pinned prebuilt release zip in CI, T040), and `build:notices` refuses any CLI output other than `tauri-cli 2.12.0` for a Windows Tauri build (001 tasks.md T375; `src/frontend/build/notices.ts`). The npm `@tauri-apps/cli` package runs on Node. Constitution II requires a Node development tool to be disclosed in the plan.
- The action creates the release in the same job as the build. That job then needs `contents: write`, which conflicts with FR-019. The action also has no SignPath stage between the executable build and the bundle step.
- Recommendation: do not use `tauri-action`. Use the repository's own commands (`bun run build`, `cargo tauri build`/`bundle`, and the `package` version prints), and create the release with the preinstalled `gh` CLI in a separate publish job. This keeps one build path for local and CI packages.

### Tool pins

| Tool | Pin | Fact | Source |
| --- | --- | --- | --- |
| Bun | `1.4.4`, `bun-windows-x64.zip` SHA-256 `cd2c0fccc78f3ede1f50ca827a15f063eda13d4d150a3d0674f4f6e323d864a5` | `.claude/cloud-setup.sh` pins the Linux zip `bf8ccbfb…fccb395c`; that value equals the `bun-linux-x64.zip` line of the same file. The baseline Windows zip is `0f20ce66…c78d99`. | https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/SHASUMS256.txt |
| Rust | Proposed `1.99.0` | The reference host runs `rustc 1.99.0 (b940084d7 2026-09-28)`. 001 plan.md states `1.98.0` as the minimum. `.claude/cloud-setup.sh` installs `1.98.0`. The runner image has `1.99.0` today but updates weekly. The repository has no `rust-toolchain.toml`. | local `rustc --version`; 001 plan.md:23; runner readme below |
| Tauri CLI | `2.12.0` today, or `2.12.4` after the pending update; `cargo-tauri-x86_64-pc-windows-msvc.zip` SHA-256 `78785c9b574bbe4bbfe6cc3008422df068a0f661931a9fa9d13d08407604b6a9` (GitHub asset digest, T040) | crates.io: `2.12.4` (2026-10-21) is the latest stable. tauri-cli 2.12.0 pins `tauri-bundler =2.10.0`, and 2.12.4 pins `=2.10.4`. Before T040: `cargo install tauri-cli --version 2.12.x --locked` builds it from source. | https://crates.io/api/v1/crates/tauri-cli and `/2.12.4/dependencies` |
| NSIS | `3.11` with tauri-cli 2.12.0, `3.13` with tauri-cli 2.12.4 | tauri-bundler 2.10.0 downloads `nsis-3.11.zip` (SHA-1 `EF7FF767…00BB10D`). tauri-bundler 2.10.4 downloads `nsis-3.13.zip` (SHA-1 `DB14F8AF2EA346B786C6AE19343F61AAF5E09B8E`). Both use `nsis_tauri_utils` v0.5.3. The bundler checks the hash. | `src/bundle/windows/nsis/mod.rs:38-44` of both crates |
| Runner | `windows-2025` | `windows-latest`, `windows-2025`, and `windows-2025-vs2026` select the same image: Windows Server 2025 with Visual Studio 2026. Image `20261007.264.1`, OS `10.0.26100`, Rust 1.99.0, Git `2.56.0.windows.2`, PowerShell 7.6.6, Windows SDK `10.1.26100.8249`. `-latest` moves to a new OS after an announcement. | https://raw.githubusercontent.com/actions/runner-images/main/README.md; https://raw.githubusercontent.com/actions/runner-images/main/images/windows/Windows2025-VS2026-Readme.md |

- Pending task: the overnight dependency update of 2026-10-23 left "Tauri CLI 2.12.4 + NSIS 3.13" as its own task: a new `TAURI_CLI_VERSION` pin and the NSIS 3.13 licence text in `third-party-licenses/tools/`, as in T375. No task ID exists yet in 001 tasks.md. Guess: decide it before the first release, so that the release does not ship an NSIS version that the next local build replaces.
- The runner image has Visual Studio 2026 build tools. The reference host uses MSVC toolset `14.44.35207` and Windows SDK `10.0.19041.0` (001 plan.md:23). These are minimum versions, so a newer toolset is allowed. The run record must show the toolset and SDK that ran (FR-016). Unverified: the MSVC toolset version on the image.
- Preview pin: use `windows-2025`, not `windows-latest`, so an OS move needs an explicit change.

### Caching

- GitHub warns that privileged workflows share the cache of the default branch with other privileged triggers (https://docs.github.com/en/actions/reference/security/secure-use, "Mitigating the risks of untrusted code checkout").
- Recommendation (2026-10-24, replaced by the T040 decision below): no cache restore in the release workflow. The first runs built tauri-cli from source on each release.
- Baseline for T040 (old `cargo install` step): `"Install Rust and the Tauri CLI" took 377 s, 532 s, and 605 s.` Source: release workflow runs 43065949221, 42771011191, and 43073623966 (`gh run view --json jobs`). The `cargo install tauri-cli` source build takes most of this time.
- Decision (T040): the workflow stays cache-free. It downloads the prebuilt `cargo-tauri-x86_64-pc-windows-msvc.zip` of release tag `tauri-cli-v2.12.0` and compares its SHA-256 with a pin, as for Bun. tauri-apps publishes no checksum file. The pin is the GitHub asset digest `78785c9b574bbe4bbfe6cc3008422df068a0f661931a9fa9d13d08407604b6a9` (`gh api repos/tauri-apps/tauri/releases/tags/tauri-cli-v2.12.0`). A local download of 7,769,561 bytes gave the same SHA-256. The zip holds `cargo-tauri.exe` at its root.

### Action pinning

- GitHub docs: pin actions to a full-length commit SHA. A new "workflow dependency lockfile" feature supersedes SHA pinning, but it is in public preview and subject to change (https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles).
- Recommendation: pin by full commit SHA now, with the version tag in a comment. Keep the action set small: `actions/checkout`, `actions/upload-artifact`, `actions/download-artifact`, `actions/attest`, and, later, `signpath/github-action-submit-signing-request`. The GitHub-provided JavaScript actions run on the runner's Node. This is a CI-only Node use (constitution II disclosure).

### Cost

- Standard GitHub-hosted runners are free for public repositories (https://docs.github.com/en/billing/concepts/product-billing/github-actions).

## R3. Supply chain

- Attestations: `actions/attest-build-provenance` v4 is a wrapper on `actions/attest` (https://raw.githubusercontent.com/actions/attest-build-provenance/main/README.md). The how-to uses `actions/attest@v4` with `subject-path`, and the job needs `id-token: write`, `contents: read`, and `attestations: write` (https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). Users verify with `gh attestation verify <file> -R auric/arbareto` (same page).
- Attestations are available for public repositories on all current plans. On Free, Pro, or Team plans, private repositories cannot use them (https://raw.githubusercontent.com/actions/attest-build-provenance/main/README.md, note). So the workflow cannot attest before the public switch (FR-004).
- Immutable releases lock the tag and the assets after publication, and they create a release attestation. GitHub recommends: create a draft, attach all assets, then publish (https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases). A deleted immutable release blocks reuse of its tag name. This setting meets FR-028. It is a repository setting. The orchestrator switches it on at the public switch (spec FR-028).
- Environments: required reviewers can approve jobs that reference the environment (up to six). On GitHub Free, required reviewers and environment secrets are available only for public repositories. Environment secrets reach a job only after the approval. "Prevent self-reviews" exists, but a single maintainer cannot use it. Deployment branch and tag rules restrict which `GITHUB_REF` values can deploy (https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
- Proposed job split (for the plan):
  - `build` job: `permissions: contents: read, actions: read`. With signing off, no step reads a secret value. The job env `SIGNPATH_TOKEN_SET` holds only the result of `secrets.SIGNPATH_API_TOKEN != ''`. With signing on, only the steps "Sign the executables" and "Sign the installer" read `SIGNPATH_API_TOKEN`, through their `api-token` input. The job uploads the release files as the workflow artifact `release-files`. With signing on, these files hold the signed installer.
  - Signing: the workflow has no `sign` job. plan.md D11 puts both SignPath stages into the `build` job, behind `if: vars.ARBARETO_SIGNING == 'signpath'`. The SignPath token is a repository secret, so `build` uses no environment. Only `publish` uses the environment `release`.
  - `publish` job: environment `release` with the user as required reviewer and the tag rule `v*`. `contents: write`, `id-token: write`, `attestations: write`. The `build` step "Make the release files" writes `SHA256SUMS.txt` with `sums.ts write`. The `publish` step "Verify the release files" checks it with `sums.ts verify`. Then `publish` attests every file and creates the draft with `gh release create --draft --prerelease`, uploads, and publishes.
  - Workflow-level `permissions: {}` so each job states its own.
- Tag protection: rulesets can target tags with `fnmatch` patterns (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets). The user decided on 2026-10-24 "No tag ruleset" for the public switch. Immutable releases plus the environment tag rule cover the published tags. A tag ruleset would also stop someone with write access from creating `v*` tags. There is only one maintainer, so this adds little (open question Q4).
- Checksums: one `SHA256SUMS.txt` file in `sha256sum` format (`<hex>  <name>`). PowerShell users compare with `(Get-FileHash <file> -Algorithm SHA256).Hash`. The checksum file itself is covered by the release attestation of an immutable release.

## R4. What the repository has today (main 53f9a123)

| Item | State | Source |
| --- | --- | --- |
| `bun run package` | `cargo tauri build --target x86_64-pc-windows-msvc --bundles nsis -- --locked`, then prints `rustc`, `cargo`, `cargo tauri`, `bun`, and `makensis -VERSION`. Output: `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. | `package.json` scripts |
| Frontend and service build | `beforeBuildCommand` is `bun run build`: `build:notices`, `build:frontend`, `build:service`. `build:service` refuses a Bun other than `1.4.4` and compiles `arbareto-git-x86_64-pc-windows-msvc.exe` with all autoload options off. | `src-tauri/tauri.conf.json`, `package.json` |
| Build identity | `build.rs` sets `ARBARETO_BUILD_IDENTITY` to `git rev-parse HEAD`, plus `-dirty` when `git --no-optional-locks status --porcelain --untracked-files=all` prints a line. A failed Git call fails the build. | `src-tauri/build.rs:80,125-153` |
| Notices | `build:notices` writes `src/frontend/generated/notices.json` (ignored by Git). It pins `tauri-cli 2.12.0` and NSIS `v3.11` for Windows Tauri builds. Licence texts that packages lack are in `third-party-licenses/` (agent-skills, cargo, npm, runtime `bun@1.4.4`, tools `nsis@3.11`). | `src/frontend/build/notices.ts:322`; `third-party-licenses/` |
| Version source | `src-tauri/Cargo.toml` `version = "0.1.0"`. `tauri.conf.json` has no `version`, so Tauri uses the `Cargo.toml` version. `package.json` also says `0.1.0`. | tauri-utils 2.10.2 `src/config.rs:4106-4108` ("If removed the version number from `Cargo.toml` is used") |
| Installer mode | NSIS, `installMode` `currentUser`, WebView2 install `skip`. | `src-tauri/tauri.conf.json` |
| Installer hook | Sets the uninstall `DisplayName` to "Arbareto (Unsigned local test package)". | `src-tauri/installer-hooks.nsh` |
| Hunspell note | 006 D18 note names rotemdan/hunspell-wasm `8f755ef` (`lib/hunspell/`, `Makefile`) and hunspell/hunspell `edb6191`. F16: the 30 files of `lib/hunspell/` equal `src/hunspell/` at `edb6191`. The Emscripten version is not recorded, so a byte-equal rebuild stays unverified. | 006 branch `specs/006-wsl-parity-spellcheck/plan.md:418`, `research.md:229` |
| CI | None. `.github/` holds only `ISSUE_TEMPLATE/`. | repository |
| Release gate in 001 | B-RELEASE: "Public release blocked" until licences/notices, package signing, update authenticity, and tampered-update rejection have passing evidence. The repository "stays private until version 1". | 001 plan.md:1410, research.md:1429 |

### Gaps

1. No release workflow and no CI at all.
2. No Windows Bun pin: `.claude/cloud-setup.sh` pins only the Linux zip.
3. No Rust toolchain file. The runner Rust moves weekly.
4. The tauri-cli 2.12.4 and NSIS 3.13 update has no task. The notices check pins 2.12.0 and 3.11.
5. The build identity fails as `-dirty` if a CI step writes an untracked file in the checkout (for example a downloaded Bun zip). The workflow must keep downloads outside the checkout.
6. No tag-to-version check exists.
7. No standalone third-party notices file: the inventory exists only as `src/frontend/generated/notices.json`, embedded in the app.
8. No Hunspell source archive step, and About links the upstream repository, not the release asset (FR-031).
9. About has no preview marker and no link to the source of the tag (FR-002, FR-032). Unverified: what About shows today for the source link; 001 plan.md:613 names `package.json` `repository.url`.
10. The installer `DisplayName` says "Unsigned local test package" for every build (FR-033).
11. The service sidecar carries Bun file properties, not Arbareto's (FR-034, SignPath metadata rule).
12. No release notes source and no changelog file.
13. README says "No installer release exists yet" and has no download, verification, or code signing policy section.
14. 001 B-RELEASE and research R7 ("private until version 1") conflict with the 2026-10-24 decisions. Resolved: T027 amends them (Q2).
15. Constitution delivery gate: "Production release MUST remain blocked until update authenticity and tampered-update rejection have verified evidence." Resolved: constitution 4.0.1 defines a production release, and a GitHub pre-release that users download by hand is not one (Q2).
16. No `CODE_OF_CONDUCT.md` (optional).

## R5. Windows SmartScreen and Smart App Control

- SmartScreen checks publisher reputation and file hash reputation. An unsigned file starts at zero reputation for each new version. Reputation transfers between versions only when both are signed with the same publisher identity (https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
- Unsigned or self-signed: "Windows protected your PC". The user must select "Run anyway". Enterprise policy can block the bypass (same page, certificate table).
- A newly signed file (OV or EV): still flagged as unrecognized until reputation accumulates, but the verified publisher name shows. "EV certificates no longer bypass SmartScreen." Reputation builds from download volume, with no exact threshold; "it can take several weeks and hundreds of clean installs". No submission mechanism exists for consumer endpoints (same page).
- Microsoft advice: sign every release, keep one signing identity, do not modify signed files, and tell early users about the prompt (same page, "Minimizing SmartScreen warnings in practice").
- Smart App Control (Windows 11, enforcement mode) blocks unsigned files unless they have a positive reputation. Its checks apply to all executable files, not only downloads (same page, tip). Code signed by a CA in the Microsoft Trusted Root Program can run when the intelligence service has no prediction (https://learn.microsoft.com/windows/apps/develop/smart-app-control/overview). Microsoft asks developers to sign all binaries, including installers, temporary installer files, and uninstallers (https://learn.microsoft.com/windows/security/book/application-security-application-and-driver-control).
- Consequence: on a Windows 11 PC with Smart App Control on, the unsigned preview does not run, and the user cannot override it per file. The release notes must say so (FR-026). The R1 design leaves the uninstaller and the NSIS plugin DLL unsigned. Guess: Smart App Control may then still block the uninstaller of a signed release.
- Tauri docs repeat that EV no longer gives instant reputation since 2024, and that signing every release with the same certificate carries reputation forward (https://v2.tauri.app/distribute/sign/windows/).

## R6. Open product questions

Each question is a real user choice. Each has a recommended default.

Answered on 2026-10-24 (spec Clarifications): Q2: first option (a); then, after the analyze finding C1, option (b): a PATCH amendment to constitution 4.0.1 adds the definition at the delivery gate, and T027 also amends the three 001 spec.md lines. Immutable releases: yes, switched on by the orchestrator at the public switch. Q1, Q3, Q5, Q6, Q7, Q8, and Q9 take the recommended defaults. Q4 keeps the "no tag ruleset" decision.

- **Q1. Version and tag form.** Options: `v0.1.0` with the GitHub pre-release flag, or `v0.1.0-preview.1`. Recommendation: `v0.1.0` with the pre-release flag and "Preview" in the title. The user named "v0.1.0", 0.x already marks pre-1.0, and a SemVer suffix complicates the Windows file version (four numbers) and a later updater order.
- **Q2. Gate reading for the preview.** The constitution blocks a "production release" until update authenticity has evidence, and 001 B-RELEASE says "Public release blocked". Options: (a) record in this feature that a pre-release without an updater is not a production release, and amend 001 plan.md B-RELEASE and research.md R7 to name v1.0; (b) a PATCH amendment of the constitution that defines "production release". Recommendation: (a) now, and (b) only if a later review finds the reading unclear.
- **Q3. Sign the uninstaller and the NSIS plugin DLL.** With SignPath, the R1 two-stage design leaves both unsigned. Options: accept that and record it, or ask SignPath for a flow that signs them (more approvals per release). Recommendation: ask SignPath at onboarding; until then, accept and record the limit.
- **Q4. Tag protection.** The user decided "No tag ruleset" on 2026-10-24. Options: keep that and rely on immutable releases and the environment tag rule, or add a `v*` tag ruleset (block deletion and update). Recommendation: keep the decision; switch on immutable releases.
- **Q5. Tauri CLI for the first release.** Options: ship with tauri-cli 2.12.0 and NSIS 3.11 (current pins, the version that all 001 evidence used), or do the 2.12.4 and NSIS 3.13 update first. Recommendation: 2.12.0 for v0.1.0, because the qualification evidence exists for it; do the update after the preview.
- **Q6. Installed apps name.** Options: "Arbareto" for release builds, or "Arbareto Preview". Recommendation: "Arbareto", with the version `0.1.0`; the local `bun run package` build keeps "(Unsigned local test package)".
- **Q7. Code of conduct.** Not required by SignPath. Recommendation: skip it for v0.1.0; add the Contributor Covenant only if the user wants it.
- **Q8. Release notes source.** Options: a file per version in the repository (for example `docs/releases/v0.1.0.md`), or a `CHANGELOG.md` with one section per version. Recommendation: `CHANGELOG.md`, one section per release, user-visible changes only (global changelog rule).
- **Q9. Order of steps.** SignPath approves only released projects. Recommendation: public switch → v0.1.0 unsigned → SignPath application with the release URL → signing switch on for v0.1.1 or v0.2.0.

## Sources

- SignPath Foundation home: https://signpath.org/
- SignPath Foundation conditions: https://signpath.org/terms
- SignPath application form: https://signpath.org/apply
- SignPath GitHub trusted build system: https://docs.signpath.io/trusted-build-systems/github
- SignPath artifact configuration reference: https://docs.signpath.io/artifact-configuration/reference
- SignPath action: https://github.com/SignPath/github-action-submit-signing-request
- Applicant report (Zenn, 2026): https://zenn.dev/shm_7ec/articles/signpath-oss-code-signing?locale=en
- PRISM signing guide: https://prism-studio.readthedocs.io/en/v1.12.0/GITHUB_SIGNING.html
- Tabularis SignPath announcement: https://tabularis.dev/blog/signpath-code-signing
- tauri-action README: https://raw.githubusercontent.com/tauri-apps/tauri-action/dev/README.md
- Tauri Windows code signing: https://v2.tauri.app/distribute/sign/windows/
- Tauri config reference: https://v2.tauri.app/reference/config/
- tauri-cli versions: https://crates.io/api/v1/crates/tauri-cli
- tauri-bundler 2.10.0 and 2.10.4 crates: https://static.crates.io/crates/tauri-bundler/tauri-bundler-2.10.0.crate, https://static.crates.io/crates/tauri-bundler/tauri-bundler-2.10.4.crate
- tauri-cli 2.12.4 crate: https://static.crates.io/crates/tauri-cli/tauri-cli-2.12.4.crate
- tauri-utils 2.10.2 crate: https://static.crates.io/crates/tauri-utils/tauri-utils-2.10.2.crate
- Bun 1.4.4 checksums: https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/SHASUMS256.txt
- Bun executables docs at 1.4.4: https://raw.githubusercontent.com/oven-sh/bun/bun-v1.4.4/docs/bundler/executables.mdx
- Runner images: https://raw.githubusercontent.com/actions/runner-images/main/README.md
- Windows Server 2025 VS2026 image: https://raw.githubusercontent.com/actions/runner-images/main/images/windows/Windows2025-VS2026-Readme.md
- Attest build provenance: https://raw.githubusercontent.com/actions/attest-build-provenance/main/README.md
- Artifact attestations concept: https://docs.github.com/en/actions/concepts/security/artifact-attestations
- Artifact attestations how-to: https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations
- Secure use reference: https://docs.github.com/en/actions/reference/security/secure-use
- Workflow dependency lockfiles: https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles
- Deployments and environments: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
- Immutable releases: https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/immutable-releases
- About rulesets: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets
- GitHub Actions billing: https://docs.github.com/en/billing/concepts/product-billing/github-actions
- SmartScreen reputation: https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation
- SmartScreen overview: https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/
- Smart App Control overview: https://learn.microsoft.com/windows/apps/develop/smart-app-control/overview
- Application and driver control: https://learn.microsoft.com/windows/security/book/application-security-application-and-driver-control

## R7. Results

Fact results F1 to F6 (plan.md "Facts to verify"), the action commit IDs (plan.md D2), the dry-run record, the Sandbox install, and the release checks go here. Each entry names the date, the build commit, the runner image or the host, the tool versions that ran, and the result.

### T001 Fact F1, two clone paths (2026-10-26, reference host, build commit 80292e5a)

- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `tauri-cli 2.12.0`, makensis `v3.11`.
- Clone c1 ran `bun run build`, `cargo tauri build --target x86_64-pc-windows-msvc --no-bundle -- --locked`, and `cargo tauri bundle --target x86_64-pc-windows-msvc --bundles nsis`. All exited 0.
- Clone c2 ran `bun run package`. It exited 0.
- `arbareto-git.exe` is the same in both clones: SHA-256 `7e613c557eb7c33d17bbc289d8e2dd3e7c0c4f8b5e0862e2e6a9466378c794ab`.
- `dist/` is the same in both clones: hash of the sorted per-file SHA-256 list `f10e8a68b361a661ad8043bca70b81974dc06bd96d8fe83b0c37312a7bcc66c1`.
- `arbareto.exe` differs: c1 `4dc565f5cb26a82a67b801ed4e74724ae59ce35046ea448e6975ad74f68d1963`, c2 `d44f26c66dd06247462b30559f42c07a5ac18bf801a64efe24a2f068aa99a657`. Each file holds its own clone path 10 times and the other clone's path 0 times. The two clone paths have different names, so this run cannot tell a build-stage difference from the path difference. The same-path run below separates them.
- Installer: c1 `5cde8d4a582dca7202fb9288a1c66632b9c72e00fcdb7c8e1f37a894cff3356d` (45922006 bytes), c2 `7e0557207e86a9133587cd9001cc544bfb93557baf7de25f7aa23920134190bd` (45914249 bytes).
- No Sandbox install ran for this pair.
- `OBSERVATION T001: differs arbareto.exe (embedded clone path c1 against c2), Arbareto_0.1.0_x64-setup.exe; same arbareto-git.exe, dist/ (tauri-cli 2.12.0); Sandbox step not run`

### T001 Fact F1, one clone path (2026-10-26, reference host, build commit 80292e5a)

- Tools: `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `tauri-cli 2.12.0`, Bun 1.4.4, makensis `v3.11`.
- One clone path in local scratch. Run A: fresh clone, then the three-step build. Run B: delete the clone, fresh clone at the same path, then `bun run package`. Both exited 0.
- Built `arbareto.exe`: A `af10412adc0d209cf81753a18ec09a229dd104406e942bd98ea9b93fcf0b50e7`, B `a3df03cd45afffc6f0134a677509355d13dc79e6e18431aec7e8054aa942c9ea`. Both 16219648 bytes.
- The two files differ in 24 bytes in 5 ranges: offset 0xf0 (COFF `TimeDateStamp`), 0xc6b244, 0xc6b260, 0xc6b27c (debug directory `TimeDateStamp` values), and 16 bytes at 0xc6b87c (CodeView RSDS PDB GUID). The cause is the link time and PDB GUID of each link, not the build stage.
- Installer: A `9af79113e479cb258cfc2b28b5afd41a3df9022bd026a04f887e23020e62e071`, B `dd762c6cbb1e843ca5b607672877ba35b75f7a17145cb6c44cb0707c9c94f8ee`. The installers hold the differing `arbareto.exe`. Other installer differences are not checked.
- Windows Sandbox install, `/S`, exit 0 for each. Installed folder `%LOCALAPPDATA%\Arbareto`, three files each:
  - `arbareto-git.exe` same: `7e613c557eb7c33d17bbc289d8e2dd3e7c0c4f8b5e0862e2e6a9466378c794ab`.
  - `uninstall.exe` same: `ac10d423d81e938547a63d2cd1a71e0a5886f31933ef8b6d245968416ea94fbb`.
  - `arbareto.exe` differs: A `1d4fcac3f9aa25227909be3419a49354c3fc596e0aa651b5750c4a283f761c51`, B `b943b4cbd0aac3237c9a273e5ec36465ed1b5a847be080525209a39f7d081c2e`.
- `OBSERVATION T001: differs arbareto.exe (link TimeDateStamp and PDB GUID only, same clone path), Arbareto_0.1.0_x64-setup.exe; same arbareto-git.exe, uninstall.exe, dist/ (tauri-cli 2.12.0)`

### T001 Bundler patch of the main executable (2026-10-26, reference host)

- tauri-bundler 2.10.0 `src/bundle.rs:40-98` (`patch_binary`) replaces the 27-byte marker `__TAURI_BUNDLE_TYPE_VAR_UNK` with `__TAURI_BUNDLE_TYPE_VAR_NSS` in the target `arbareto.exe` before NSIS packs it. `src/bundle.rs:141-145` keeps an unpatched copy, and `src/bundle.rs:213-218` writes it back after each bundle type. So the target file after the bundle step is the unpatched file.
- Check: the built run A and run B files with only that marker replaced give SHA-256 `1d4fcac3...1c51` and `b943b4cb...1c2e`. These are the installed hashes above. The marker is at offset 0xc0d5a2 once in each file. So the installed `arbareto.exe` differs from the built file only in the 3 marker bytes.
- `cargo tauri bundle --help` (tauri-cli 2.12.0) lists `--no-binary-patching`. The help says that the patch rewrites the binary in place and invalidates an existing code signature. The skip costs only per-bundle-type updater support.

### T005 /Brepro experiment (2026-10-26, reference host, build commit 80292e5a)

- Same tools as the one-clone-path run. One clone path in local scratch. Each fresh clone got an untracked `.cargo/config.toml` with `[target.x86_64-pc-windows-msvc] rustflags = ["-C", "link-arg=/Brepro"]`. Run A: the three-step build. Run B: fresh clone, then `bun run package`. Both exited 0.
- Built `arbareto.exe`: A and B both `e02955e4ea560c60bb9884775e927b67c48ff6c5c09b2029417edef35c0085e5`, 16219648 bytes. `cmp` reports 0 differing bytes.
- The COFF `TimeDateStamp` is `0xbc3455e6` (a hash value, not the link time). Without the flag it was `0x6adf1ba0`, the link time.
- With the NSIS marker replaced, both give `ff6e538d2c215095394191bd63611171bcc487211042646b077fcbf6322e14f2`.
- Installers still differ: A `d60d33b70e05c7701b8fb268686428ef9ac768a965fcc5fcbfe9a6f97f983926`, B `c1526ababab0eb8b381a4d3f960419391888af5c97cf34c2cdf965b0a8e692e9`. The cause is not checked. No Sandbox install ran for this pair.
- In the repository, `.cargo/config.toml` sets the flag. A `cargo build --locked --manifest-path src-tauri/Cargo.toml` from the repository root exited 0 without linker warnings, and its debug `arbareto.exe` has the hash `TimeDateStamp` `0xf8fd5fb1`.
- `OBSERVATION T005: same arbareto.exe with /Brepro (e02955e4ea560c60bb9884775e927b67c48ff6c5c09b2029417edef35c0085e5), three-step build against bun run package (tauri-cli 2.12.0); installers differ, cause not checked`

### T002 Fact F2, Bun file-property flags (2026-10-26, reference host, Bun 1.4.4)

- Each flag compiled a one-line stub with `bun build stub.ts --compile --target=bun-windows-x64 <flag>`. Each compile exited 0. A compile with all five flags together also exited 0 and set all fields.
- `OBSERVATION T002: --windows-title -> ProductName`
- `OBSERVATION T002: --windows-publisher -> CompanyName`
- `OBSERVATION T002: --windows-version=0.1.0 -> FileVersion and ProductVersion 0.1.0.0`
- `OBSERVATION T002: --windows-description -> FileDescription`
- `OBSERVATION T002: --windows-copyright -> LegalCopyright`
- Without a flag, the defaults are ProductName `Bun`, CompanyName `Oven`, version `1.4.4`, FileDescription `Bun`, and LegalCopyright `https://bun.com/docs/project/licensing`.

### T003 Fact F3, installer hooks overlay (2026-10-26, reference host, build commit 80292e5a)

- The overlay sets only `bundle.windows.nsis.installerHooks` to the absolute path of a hook file. The hook file defines only an empty `NSIS_HOOK_PREINSTALL`. Both files are in local scratch, outside the repository.
- Build in the run B clone: `cargo tauri build --target x86_64-pc-windows-msvc --bundles nsis --config <overlay> -- --locked`. Exit 0. Installer `9ec4067206cfb95533b3d091292c4a57be4ddf811273741f5284f2c0bcf4e2c1`.
- Windows Sandbox install, `/S`, exit 0. Key `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Arbareto`.
- Without the overlay (runs A and B), the same key holds `DisplayName=Arbareto (Unsigned local test package)`.
- `OBSERVATION T003: DisplayName=Arbareto DisplayVersion=0.1.0`

### T004 Facts F4 and F5, Hunspell fetch and tar (2026-10-26, reference host, git 2.56.0.windows.2)

- `OBSERVATION T004: https://github.com/hunspell/hunspell fetch 0 edb619100791110d3e34f09ec35392ad327c1135`
- `OBSERVATION T004: https://github.com/rotemdan/hunspell-wasm fetch 0 8f755ef64e8b047b77b676f9698b3dfa5cb1887d`
- `OBSERVATION T004: tar bsdtar 3.8.9 - libarchive 3.8.9 zlib/1.2.13.1-motley liblzma/5.8.3 bz2lib/1.0.8 libzstd/1.5.7 cng/2.0 libb2/bundled`

### T005 Fact gate (2026-10-26)

- F1 differs without `/Brepro` and is the same with it. plan.md D1 and D11 change: `.cargo/config.toml` sets `/Brepro`, the two build paths must give the same `arbareto.exe` bytes, and `package:preview:bundle` passes `--no-binary-patching` (plan.md D8).
- F2, F3, F4, and F5 hold as expected. D6 and D8 keep their flag names and sources.

### T008 Rust toolchain (2026-10-26, reference host, base commit 48e9e87c)

- `rustc --version` in the repository root: `rustc 1.99.0 (b940084d7 2026-09-28)`.
- `cargo --version`: `cargo 1.99.0 (5f94df478 2026-08-27)`.
- `rust-toolchain.toml` pins `channel = "1.99.0"`. The local toolchain equals the pin.

### T025 Action commit IDs (2026-10-26)

Each commit ID comes from the release tag of the action repository: `git ls-remote https://github.com/<repo> refs/tags/<tag>` and `gh api repos/<repo>/git/ref/tags/<tag>` (object type `commit`, a lightweight tag). The date is the commit date from `gh api repos/<repo>/commits/<tag>`. Each version was at least two weeks old on 2026-10-26.

| Action | Tag | Commit ID | Commit date |
| --- | --- | --- | --- |
| `actions/checkout` | `v7.0.1` | `3d3c42e5aac5ba805825da76410c181273ba90b1` | 2026-07-17 |
| `actions/upload-artifact` | `v7.0.2` | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` | 2026-10-07 |
| `actions/download-artifact` | `v8.0.2` | `9000827ccba6bdab643e8b6fd33ac0654aef8333` | 2026-10-07 |
| `actions/attest` | `v4.2.2` | `1e69f48acb82d1966a394da916b4c1698aa569d6` | 2026-08-04 |
| `signpath/github-action-submit-signing-request` | `v3.2` | `a2c5b60d9c75f073142b653c354b632eedce097b` | 2026-11-20 |

- `signpath/github-action-submit-signing-request` has GitHub releases only for `v1` and `v2`. The tags `v3.0` and `v3.2` have no release entry. The `v3.0` `action.yml` has the same inputs as `v2.3` and a new default `connector-url`.
- 2026-12-10: the pin moved from `v3.0` (`f6d04783`, 2026-09-10) to `v3.2`. `v3.2` was 20 days old then. Its `action.yml` inputs are the same as in `v3.0`, including `skip-decompress`, and the output `signpath-api-url` is removed. In `index.js`, the longest delay between two status checks drops from 1,200 s to 60 s.
- `v3.2` timeouts (`index.js` at the pin) do not share one budget. Each service call gets its own `service-unavailable-timeout-in-seconds` (600 s) for all its retries. The wait loop compares `wait-for-completion-timeout-in-seconds` only after a status check. One more delay (60 s) and one more status call (600 s) can then follow. The download gives 300 s to the response and 300 s again to the body. The worst case for one step is 600 + 3,600 + 60 + 600 + 600 = 5,460 s (91 minutes). Each SignPath step gets 95 minutes. The 4 extra minutes cover the action start and the stage 1 unzip, which have no bound.

### T010 and T017 verification run (2026-10-27, reference host, build commit f87219d1)

- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `tauri-cli 2.12.0`, makensis `v3.11`. The tree was clean before and after the run.
- Exit 0: `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
- `bun run test:contracts`: exit 0, 5,989 pass, 37 skip, 0 fail, 127 files.
- `bun run test:all`: exit 0, 267 of 267 files reported. Parallel step 7,927 pass, 45 skip, 0 fail (227 files). Serial step 791 pass, 10 skip, 0 fail (40 files).
- `cargo check --locked --manifest-path src-tauri/Cargo.toml --target x86_64-unknown-linux-gnu` on Windows: exit 101. The `libdbus-sys` 0.2.7 build script panics because `pkg-config` finds no `dbus-1` for the Linux target. The user moved the Linux check to WSL (2026-10-27).
- Control mutations, each undone byte for byte and rerun green:
  - `check.ts`: `merge-base` exit 1 passes. `tests/git/release-check.test.ts` exit 1.
  - `pins.ts`: one digit of the Bun hash changed. `tests/contracts/release-pins.test.ts` exit 1.
  - `build_channel.rs`: a dirty `preview` identity passes. `cargo test ... build_channel` exit 101.
  - `AboutDialog.tsx`: the release buttons show for `local`. `tests/contracts/about-dialog.test.tsx` exit 1.
  - One untracked file, then `bun run package:preview:exes`: exit 1, `a preview build needs a clean tree: f87219d1c71d34670d847a462d89851df2566b36-dirty`.
- On the clean tree, `bun run package:preview:exes` and `bun run package:preview:bundle` exit 0. Installer `Arbareto_0.1.0_x64-setup.exe`, 46493635 bytes, SHA-256 `31ae0b9b2989646a8c4727f458bedf7fc08c2811f7abc4d32bf6753542b32811`. Built `arbareto.exe` `9c7c2d3578e094d49cf7bef65493deaa80f3dbfa3593b59040a1b2849085363e`, `arbareto-git.exe` `5438d50d61474ea6db702b1a5b77655502ae189f01c705d85138d9ee83a4bf95`.
- Windows Sandbox install, `/S`, exit 0. Key `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Arbareto`: `DisplayName=Arbareto`, `DisplayVersion=0.1.0`, `Publisher=github`. No HKLM entry. Installed folder `%LOCALAPPDATA%\Arbareto`:
  - `arbareto.exe` `9c7c2d35…5363e` (equals the built file, `--no-binary-patching`), ProductName `Arbareto`, CompanyName `github`, version `0.1.0`.
  - `arbareto-git.exe` `5438d50d…83a4bf95` (equals the built file), ProductName `Arbareto`, CompanyName `Ihor Lifanov`, version `0.1.0.0`, FileDescription `Arbareto Git service`.
  - `uninstall.exe` `ac10d423d81e938547a63d2cd1a71e0a5886f31933ef8b6d245968416ea94fbb`.
- Uninstall exit 0. After it, the key, `arbareto.exe`, and the folder are absent.
- In this run the window opened, but the Help menu was not found. So About was not read.
- `OBSERVATION T017: DisplayName=Arbareto DisplayVersion=0.1.0 Publisher=github; installed arbareto.exe and arbareto-git.exe equal the built files; uninstall removes the app`

### T017 About in Windows Sandbox (2026-10-27, reference host, installer 31ae0b9b…42b32811)

- The Sandbox WebView2 runtime is registered (`pv=155.0.4283.45`), but its runtime folder is absent. So the app cannot show its page there.
- The Sandbox script maps the host WebView2 runtime folder read-only (`155.0.4283.62`) and uses it. A registry value `AdditionalBrowserArguments` under HKLM sets `--remote-debugging-port` for `arbareto.exe`, and the script reads the page through that port.
- The boot view read `Preview` and `Build 0.1.0 f87219d1c71d34670d847a462d89851df2566b36`, without `-dirty`.
- After Select Git, About read `Build: 0.1.0 f87219d1c71d34670d847a462d89851df2566b36` and `Preview`, and no `Unsigned local test package` line.
- The start page still read the local line "This test build covers …". Review finding 8 below changes it.
- The uninstall key and `arbareto.exe` named the publisher `github`, and `arbareto.exe` had an empty LegalCopyright. Tauri takes the publisher from the second segment of the bundle identifier when `bundle.publisher` is absent. Fix eb4215bf sets `bundle.publisher` to `Ihor Lifanov` and `bundle.copyright` to `Copyright (c) 2026 Ihor Lifanov`, with a pins test. The Sandbox install of the fixed build is not run yet.
- `OBSERVATION T017: About Build: 0.1.0 f87219d1c71d34670d847a462d89851df2566b36, Preview; Publisher=github before eb4215bf`

### T010 Linux check in WSL (2026-10-27, reference host, WSL Ubuntu-26.04 26.04.1 LTS, build commit f87219d1)

- Steps of README "Development", "Linux check (WSL)": the apt packages, rustup with `--default-toolchain none`, a clone of `007-first-release` in `~` inside the distro, then `cargo check --locked --manifest-path src-tauri/Cargo.toml`. The first `cargo` call installed 1.99.0 from `rust-toolchain.toml`.
- Exit 0, about 1.5 minutes.
- `OBSERVATION T010: WSL Ubuntu-26.04 cargo check --locked exit 0`

### Review of batches 0 and 1 (2026-10-27, independent reviewer, commit f87219d1)

Findings and fixes on branch `f007-review-fixes`. T010 and T017 need a rerun on the fixed commit.

1. Required: `check.ts --mode release` did not compare `HEAD` with the tag commit (spec FR-014). Fix: `git rev-parse --verify` of `HEAD^{commit}` and `refs/tags/<tag>^{commit}`; a difference gives `RELEASE_CHECK not-tag-commit` (contracts §2). Real-Git case: tag on `main`, `HEAD` one commit ahead.
2. The workflow test did not check the `RUSTFLAGS` rule of contracts §1. Fix: a test reads the `env` maps at workflow, job, and step level and refuses `RUSTFLAGS` and `CARGO_ENCODED_RUSTFLAGS`.
3. About sent a second request while one ran. Fix: one busy state; both release buttons are disabled while a request runs.
4. The About test pressed Space with a click after keydown. Fix: the test clicks after keyup when neither key event is cancelled.
5. Missing cases: a `version` key in `tauri.preview.conf.json` (`config-version`) and `--mode release` without `--tag` (`usage`). Fix: both cases.
6. `hunspell-source.ts` printed `null` for a process with no exit code, and `notes.ts` read a block file without a check. Fix: the code is the exit code or the signal name; an absent block gives `RELEASE_NOTES block <file>` (contracts §2).
7. With `ARBARETO_SIGNING=signpath`, an absent `SIGNPATH_API_TOKEN` was not refused before the build. Fix: the build job env sets `SIGNPATH_TOKEN_SET: ${{ secrets.SIGNPATH_API_TOKEN != '' }}`; `check.ts --signing signpath` refuses with `signing-missing SIGNPATH_API_TOKEN` when it is not `true` (plan.md D11).
8. The preview start page showed the local scope line. Plan D7 had no preview text. Fix: plan.md D7 adds "This preview is not a qualified release. The qualification of Windows 11 x64 continues." for About, the Help menu, and the start page.

### T010 and T017 verification rerun (2026-10-27, reference host, build commit 8185cef5)

- The build commit holds the review fixes (93e6e894, merged in f6123fb0) and the publisher fix eb4215bf. Run data is in local scratch.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `tauri-cli 2.12.0`, makensis `v3.11`. `git status --porcelain` printed nothing before and after the run.
- The first driver attempt stopped on a regex error in the driver script before any test step. The second attempt ran all steps.
- Exit 0: `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun run export:schemas --check`, `cargo check --locked --manifest-path src-tauri/Cargo.toml`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml` (617 pass, 0 fail, 9 ignored).
- `bun run test:contracts`: exit 0, 6,006 pass, 37 skip, 0 fail, 128 files.
- `bun run test:all`: exit 0, 268 of 268 files reported, 8,796 tests. Parallel step 7,950 pass, 45 skip, 0 fail (228 files). Serial step 791 pass, 10 skip, 0 fail (40 files). All 2,487 `ORIGIN` lines of `test:contracts` and `test:all` name the checkout under test.
- Free memory before `test:all` 11.26 GB, paged pool 6465 MB, nonpaged pool 1810 MB. After it: 9.37 GB, 8274 MB, 2237 MB.
- Linux check in WSL `Ubuntu-26.04`: the clone inside the distro fetched the branch from a Git bundle and checked out 8185cef5 detached. `git rev-parse HEAD` printed 8185cef5, and `git status --porcelain` printed nothing. `cargo check --locked --manifest-path src-tauri/Cargo.toml` exit 0.
- Control mutations, each undone byte for byte and rerun green:
  - `check.ts`: `merge-base` exit 1 passes. `tests/git/release-check.test.ts` exit 1, 1 of 20 fail. Rerun: 20 of 20 pass.
  - `pins.ts`: one digit of the Bun hash changed. `tests/contracts/release-pins.test.ts` exit 1, 2 of 13 fail. Rerun: 13 of 13 pass.
  - `build_channel.rs`: a dirty `preview` identity passes. `cargo test ... build_channel` exit 101, 1 of 4 fail. Rerun: 4 of 4 pass.
  - `AboutDialog.tsx`: the release buttons show for `local`. `tests/contracts/about-dialog.test.tsx` exit 1, 1 of 8 fail. Rerun: 8 of 8 pass.
  - One untracked file, then `bun run package:preview:exes`: exit 1, `a preview build needs a clean tree: 8185cef5920334836f8cad77a6d649f0ce7cf1c6-dirty`.
- On the clean tree, `bun run package:preview:exes` and `bun run package:preview:bundle` exit 0. Installer `Arbareto_0.1.0_x64-setup.exe`, 46483719 bytes, SHA-256 `7bfd68a99fd82c88b09020dfe7ae627b93416a82dcad65feeef46773d5045749`. Built `arbareto.exe` `e14d09a716876b589acbbe540ba0b3fcd147b5d7937482dcee7ad1e853f8d807`, `arbareto-git.exe` `5438d50d61474ea6db702b1a5b77655502ae189f01c705d85138d9ee83a4bf95`.
- Windows Sandbox install (quickstart.md Q4), `/S`, exit 0. Key `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Arbareto`: `DisplayName=Arbareto`, `DisplayVersion=0.1.0`, `Publisher=Ihor Lifanov`.
  - `arbareto.exe`: CompanyName `Ihor Lifanov`, LegalCopyright `Copyright (c) 2026 Ihor Lifanov`, ProductVersion `0.1.0`.
  - `arbareto-git.exe`: CompanyName `Ihor Lifanov`, LegalCopyright `Copyright (c) 2026 Ihor Lifanov`, ProductVersion `0.1.0.0`.
- The app used the mapped host WebView2 runtime, as in the f87219d1 About run. The boot view read `Preview` and `Build 0.1.0 8185cef5920334836f8cad77a6d649f0ce7cf1c6`, without `-dirty`.
- After Select Git, the start page read "This preview is not a qualified release. The qualification of Windows 11 x64 continues." About read `Build: 0.1.0 8185cef5920334836f8cad77a6d649f0ce7cf1c6` and `Preview`, and no `Unsigned local test package` line.
- Uninstall exit 0. This run did not check the key or the installed folder after the uninstall, and it did not read the installed `uninstall.exe` hash. The f87219d1 run showed the removal, but its installer came before eb4215bf. No fact shows that the two uninstallers are equal. So the T017 condition "uninstall removes the app" has no evidence at 8185cef5, and T017 stays open for this one item.
- Reviews: "Review of batches 0 and 1" above is the one independent review of batch 0 (T010) and of batch 1 (T017). Its eight fixes are in 93e6e894. This rerun verifies them.
- `OBSERVATION T010: 8185cef5 every step exit 0; test:all 268 of 268 files, 8796 tests, 0 fail; WSL Ubuntu-26.04 cargo check --locked exit 0`
- `OBSERVATION T017: DisplayName=Arbareto DisplayVersion=0.1.0 Publisher=Ihor Lifanov; CompanyName=Ihor Lifanov in both executables; About Build: 0.1.0 8185cef5920334836f8cad77a6d649f0ce7cf1c6, Preview; uninstall exit 0, removal not checked`

### T017 Uninstall in Windows Sandbox (2026-10-28, reference host, installer 7bfd68a9…d5045749, build commit 8185cef5)

- The installer is the file of the 8185cef5 rerun. Its SHA-256 on the host and in the Sandbox is `7bfd68a99fd82c88b09020dfe7ae627b93416a82dcad65feeef46773d5045749`. The commits after 8185cef5 change only `specs/`.
- Install `/S`, exit 0. Key `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Arbareto`: `DisplayName=Arbareto`, `DisplayVersion=0.1.0`, `Publisher=Ihor Lifanov`. No HKLM entry.
- Installed folder `%LOCALAPPDATA%\Arbareto`, three files:
  - `arbareto.exe` 17217024 bytes, `e14d09a716876b589acbbe540ba0b3fcd147b5d7937482dcee7ad1e853f8d807` (equals the built file).
  - `arbareto-git.exe` 116802048 bytes, `5438d50d61474ea6db702b1a5b77655502ae189f01c705d85138d9ee83a4bf95` (equals the built file).
  - `uninstall.exe` 79264 bytes, `5b03c9ae81700718248168ff47415188f787a08d2c5cd3c5781750678061a24e`. This differs from the f87219d1 uninstaller `ac10d423…6ea94fbb`.
- The Start menu shortcut `Arbareto.lnk` exists after the install.
- `uninstall.exe /S`, exit 0. No temporary NSIS uninstaller process (`Un_*`, `Au_*`) was left.
- After the uninstall: the HKCU key is absent, the installed folder is absent, and the Start menu shortcut is absent.
- With this record, every T017 pass condition has evidence at 8185cef5.
- `OBSERVATION T017: 8185cef5 uninstall.exe 5b03c9ae81700718248168ff47415188f787a08d2c5cd3c5781750678061a24e; uninstall exit 0; HKCU key, install folder, and Start menu shortcut absent after the uninstall`

### T021 Hunspell source archive with the default upstream (2026-10-28, reference host, branch commit d55d42aa)

- Tools: Bun 1.4.4, `git version 2.56.0.windows.2`, `C:\Windows\System32\tar.exe` (bsdtar 3.8.9, T004).
- `bun scripts/release/hunspell-source.ts --out <scratch>` with the default upstream `https://github.com`. Exit 0.
- Archive `arbareto-0.1.0-hunspell-source.tar.gz`, 2224921 bytes, SHA-256 `c990870ad75c1bf30b684ea0f2d541f49f62352674d83d5fdac67cfbdb311d9a`.
- `tar.exe -tzf` lists 792 entries: 733 below `hunspell/`, 58 below `hunspell-wasm/`, and `SOURCE.txt`.
- `SOURCE.txt` names commit `edb619100791110d3e34f09ec35392ad327c1135` for `hunspell/` and `8f755ef64e8b047b77b676f9698b3dfa5cb1887d` for `hunspell-wasm/`. These equal `pins.ts`.
- `OBSERVATION T021: default upstream exit 0; arbareto-0.1.0-hunspell-source.tar.gz 2224921 bytes c990870ad75c1bf30b684ea0f2d541f49f62352674d83d5fdac67cfbdb311d9a`

### T026 Local rehearsal of the build job, first run (2026-10-28, reference host, clone of `f007-b2` at d55d42aa)

- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `tauri-cli 2.12.0`, makensis `v3.11`, `git version 2.56.0.windows.2`, bsdtar 3.8.9.
- A fresh `git clone --no-local` in local scratch. `git status --porcelain --untracked-files=all` printed nothing before the run, after the run, and after the control mutations.
- Exit 0: `check.ts --mode dry-run --signing off` before and after the build, `bun install --frozen-lockfile`, `bun run build`, `bun run package:preview:exes`, `bun run package:preview:bundle`, `hunspell-source.ts`, `sums.ts write`, `sums.ts verify`, and `notes.ts --version 0.1.0 --signing off`.
- Exit 1: `notices-text.ts --out <scratch>` printed `RELEASE_NOTICES input <clone>\src\frontend\generated\notices.json`. The file exists. Its schema in `notices-text.ts` is strict and has no `note` key, but the Hunspell package entry of `notices.json` has a `note`. So the run made three release files, not four.
- Files: `Arbareto_0.1.0_x64-setup.exe` 46488481 bytes `f194bec81c626d71ccd4419aaaf31a257e461797e65dd9817f0448fcc76e2e40`; `arbareto-0.1.0-hunspell-source.tar.gz` 2224912 bytes `8be9447567df47c01acc948a938a7b9a9f7aba9f01d0544de6202754b04148b2`; `SHA256SUMS.txt`.
- The source archive differs from the T021 archive (2224921 bytes, `c990870a…b311d9a`). The pins are the same. `git archive`, `tar.exe -xf`, and `tar.exe -czf` run again, so the archive bytes are not reproducible. No rule asks for reproducible archive bytes.
- Fix: the schema accepts an optional `note`, and the text prints it as `  Note: <text>` below the package. A new case runs the CLI with a fixture that has a note. Control mutation: without `note` in the schema, that case fails (1 of 14). Undone and rerun green.
- The fixed script with `--input` set to the clone's `notices.json`: exit 0, `arbareto-0.1.0-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`, one `Note:` line.
- Quickstart Q3 control mutations, each undone: `package.json` version `0.1.1` gives `RELEASE_CHECK version-mismatch 0.1.0 0.1.1`, exit 1; one untracked file gives `RELEASE_CHECK dirty`, exit 1, and `package:preview:exes` exits 1 with the `build.rs` panic `a preview build needs a clean tree: d55d42aa…-dirty`; one changed installer byte gives `sums.ts verify` exit 1 with `RELEASE_SUMS mismatch`, and the restored byte gives exit 0; `actions/checkout@v4` in `release.yml` fails `tests/contracts/release-workflow.test.ts` (1 of 12), and the restored file passes.
- T026 is not met. It needs a rerun on a clean clone of the commit that holds the fix.
- `OBSERVATION T026: d55d42aa notices-text.ts exit 1 (strict schema without note); other steps exit 0; three files; sums verify exit 0; porcelain empty; Q3 mutations fail as stated`

### T026 Local rehearsal of the build job, second run (2026-10-31, reference host, clone of `007-first-release` at a58a7da0)

- Tools: Bun 1.4.4, `rustc 1.99.0`, `cargo 1.99.0`, `tauri-cli 2.12.0`, makensis `v3.11`.
- A fresh `git clone --no-local` in local scratch. `git rev-parse HEAD` in the clone printed a58a7da0b57e5c354cb0bb1b59e3c40b9f94252c.
- Exit 0, in order: `bun install --frozen-lockfile`, `check.ts` before the build, `bun run build`, `bun run package:preview:exes`, `bun run package:preview:bundle`, `notices-text.ts`, `hunspell-source.ts`, `sums.ts write`, `sums.ts verify`, and `notes.ts`.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.0_x64-setup.exe` 46493363 bytes `a45032c89c0d44bb6ddd9c59c06966038901728b4099b7ea627029d68829aeb6`.
  - `arbareto-0.1.0-hunspell-source.tar.gz` 2224921 bytes `d836bf3dbb2f12fc676ad124a87ba3224415aeb091bc66a0f7d1e4e3e8c21f0b`. The archive bytes are not reproducible (see the first run).
  - `arbareto-0.1.0-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `d9fe756b667573ae8098125a9900e247fd323893c0305ba3d5e5375ce14eb051`.
- `notes.ts` wrote `arbareto-0.1.0-release-notes.md` (3578 bytes) to a separate `notes` folder. This differs from the literal Q2 text.
- `git status --porcelain --untracked-files=all` in the clone printed nothing after the install, after the rehearsal, after the Q3 controls, and at the end.
- Quickstart Q3 control mutations, each undone and rerun green: `package.json` version `0.1.1` gives `RELEASE_CHECK version-mismatch 0.1.0 0.1.1`, exit 1; one untracked file gives `RELEASE_CHECK dirty`, exit 1, and `package:preview:exes` exits 1; one changed installer byte gives `sums.ts verify` exit 1 with `RELEASE_SUMS mismatch`, and the original file gives exit 0.
- Commit 195b03df changed the release scripts and the workflow after this run. So T026 runs once more on the final branch head before the `v0.1.0` tag, together with the T028 full run. T026 stays open.
- `OBSERVATION T026: a58a7da0 every Q2 step exit 0; four files; sums verify exit 0; porcelain empty; Q3 mutations fail as stated; rerun needed after 195b03df`

### T028 run at a58a7da0 (build commit a58a7da0)

- `bun run test:all` had one failure: the SC-002 case of `tests/git/commit-changes.test.ts`, with `rejected` and `UNKNOWN_TARGET`.
- Cause: a Windows temp clean-up deleted the refs of the cached test repository. The cache reused the damaged entry. 007 code did not cause the failure.
- 005 T113 (848764d0, merged in 99bace2f) rebuilds a cached test repository when its refs changed. Main 99bace2f is merged into this branch at 61892fbc.

### Review of batch 2 (independent reviewer, fix commit 195b03df, 2026-10-31)

The review ran as an independent reviewer pass on batch 2. Its fixes are in 195b03df:

1. A reused draft release with an asset that this run does not build refuses with `RELEASE_CHECK exists`.
2. The notices generator, About, and the notices text use one schema in `src/contracts/notices.ts`.
3. The Hunspell source archive writes `info/attributes`, so `export-ignore` and `export-subst` in the tree have no effect.
4. The README states the 0.1.0 download in the future tense. T032 changes it after the publish.
5. New tests: workflow expressions, token scope, publish order, the sums format, and the stale-asset refusal.

Security scrutiny of the workflow permissions and the SignPath token, from `tests/contracts/release-workflow.test.ts` and `release.yml`:

- Permissions: the workflow sets `permissions: {}`. The test "workflow permissions are empty" checks it.
- `build` has exactly `contents: read` and `actions: read` and no environment. The test "build runs on windows-2025 with exactly contents: read and actions: read, and no environment" checks it.
- `publish` needs `build`, uses the environment `release`, runs only for `v*` tag pushes, and has exactly `contents: write`, `id-token: write`, and `attestations: write`. A test checks each of these. Its checkout sets `persist-credentials: false`.
- Every `uses:` names a full 40-hex commit ID. A test checks it.
- No `run` block holds an expression. The test "no run block holds an expression" checks it.
- The secret `SIGNPATH_API_TOKEN` appears only in the two SignPath `api-token` inputs and in `SIGNPATH_TOKEN_SET`. A test checks it. `SIGNPATH_TOKEN_SET` holds only the boolean `secrets.SIGNPATH_API_TOKEN != ''`, not the token.
- Each SignPath step runs only when `ARBARETO_SIGNING` is `signpath`. A test checks it.
- In `publish`, `sums.ts verify` runs before `actions/attest`, and `actions/attest` runs before the publish step. A test checks the order.

### T028 partial verification (2026-10-31, reference host, build commit 61892fbc)

- Scope: the steps that need no full run. The full `bun run test:all` run is still open. The orchestrator runs it once before the `v0.1.0` tag.
- `tests/git/commit-changes.test.ts` alone: exit 0, 16 pass, 0 fail. All `ORIGIN` lines name the checkout under test.
- Control mutations, each undone byte for byte (`git diff --exit-code` exit 0) and rerun green:
  - `release.yml`: the `publish` checkout uses `actions/checkout@v4`. `tests/contracts/release-workflow.test.ts` exit 1, 1 of 17 fail ("every uses: names a full 40-hex commit ID"). Rerun: 17 of 17 pass.
  - `release.yml`: `build` gets `contents: write`. The workflow test exit 1, 1 of 17 fail ("build runs on windows-2025 with exactly contents: read and actions: read, and no environment"). Rerun: 17 of 17 pass.
  - `sums.ts`: the extra-file check is removed. `tests/contracts/release-files.test.ts` exit 1, 1 of 20 fail ("an extra file gives RELEASE_SUMS extra"). Rerun in the run below: pass.
- `tests/contracts/release-files.test.ts`, `release-workflow.test.ts`, `release-pins.test.ts`, and `tests/git/release-check.test.ts` together: exit 0, 70 pass, 0 fail, 4 files. All `ORIGIN` lines name the checkout under test.
- `bun run typecheck` exit 0. `bun run export:schemas --check` exit 0.
- `git status --porcelain --untracked-files=all` printed nothing after the restores.
- Not run here: `bun install --frozen-lockfile`, `bun run build`, `cargo test`, and `bun run test:all`.
- `OBSERVATION T028: 61892fbc commit-changes 16 pass 0 fail; three control mutations fail as stated and pass after the restore; four release test files 70 pass 0 fail; typecheck and schema check exit 0; test:all open`

### T027 `/speckit-analyze` for 001 (2026-11-06, branch `007-reconcile`)

- Run: `check-prerequisites.ps1 -Json -RequireSpec -RequireTasks -IncludeTasks` with `SPECIFY_FEATURE_DIRECTORY=specs/001-desktop-qualification` and `SPECIFY_FEATURE_NO_PERSIST=1`. Exit 0.
- Scope: 76 requirements (FR and SC), 409 tasks (353 done, 56 open). 60 of 76 requirements have an explicit ID in 001 tasks.md.
- Counts: 0 CRITICAL, 1 HIGH, 3 MEDIUM, 1 LOW.
- HIGH, fixed: 001 research.md R7 "Corresponding Source location" kept the rule "private until version 1" next to the 2026-10-24 paragraph, and spec.md line 37 states that the repository is public since 2026-10-25. The 2026-10-24 paragraph now states that it replaces that rule.
- MEDIUM, fixed (two findings): 001 plan.md B-RELEASE row and line 613 said that the repository "becomes public" before the preview. spec.md line 37 says that it is public since 2026-10-25. Both lines now state that fact.
- MEDIUM, open: 16 requirements have no explicit ID in 001 tasks.md: FR-001, FR-006, FR-009, FR-010, FR-011, FR-014, FR-016, FR-018, FR-029, FR-031, FR-032, FR-038, FR-049, FR-050, FR-051, FR-054. The 007 amendments do not touch them.
- LOW, no change: 001 plan.md "Constitution Check" cites constitution 3.0.0. The 4.0.1 sync report keeps these rows correct.
- No CRITICAL or HIGH finding on the 007 amendments stays open.
- `OBSERVATION T027: 001 analyze 0 CRITICAL, 1 HIGH fixed, 2 MEDIUM fixed, 1 MEDIUM open, 1 LOW`

### T031 Release settings, partial (2026-11-09, GitHub API, `auric/arbareto`)

- The orchestrator set the values through the GitHub API at the user's request. A GET read back each value.
- History: the first `PUT environments/release` and `POST environments/release/deployment-branch-policies` returned HTTP 200, with `can_admins_bypass` `true` (the GitHub default).
- A second `PUT environments/release` with the full body returned HTTP 200. It sets `can_admins_bypass` to `false` to meet spec FR-018.
- Environment `release`, final read-back:
  - Required reviewer: `auric` (type `User`).
  - `prevent_self_review`: `false`. A single maintainer cannot use self-review prevention (research R3).
  - `can_admins_bypass`: `false`. An admin cannot skip the required approval.
  - Wait timer: none.
  - `deployment_branch_policy`: `{"protected_branches": false, "custom_branch_policies": true}`.
  - Deployment policy: one policy, `{"name": "v*", "type": "tag"}`.
- Immutable releases: already on before this step (`{"enabled": true, "enforced_by_owner": false}`). No change.
- Repository: `"private": false`. Only the signed-in account read this value.
- Anonymous public check (2026-11-09T10:42:51Z): an unauthenticated `GET https://api.github.com/repos/auric/arbareto` returned HTTP 200.
  - The request sent no token and did not use `gh`. `gh api` sends the stored token of a signed-in account, so this call is the anonymous form of the T031 check.
  - Response: `"full_name": "auric/arbareto"`, `"private": false`, `"visibility": "public"`, `"default_branch": "main"`, `"archived": false`.
  - The response body and the request time are in local scratch. The HTTP status comes from the orchestrator record.
- Open: the check that `main` holds features 005, 006, 008, 010, and 011 and the 004 Submodules tree (004 User Story 12).
- T031 stays open until this check passes.
- `OBSERVATION T031: environment release set (reviewer auric, admin bypass off, tag policy v*); immutable releases on; anonymous check private false; main content check open`

### T024 Bun pin case (2026-11-09, reference host, the tree that fcdcf041 commits)

- `bun test ./tests/contracts/release-workflow.test.ts`: exit 0, 18 pass, 0 fail. The `ORIGIN` line names the checkout under test.
- Control mutation, undone byte for byte: in the `build` "Install Bun" step only, `RELEASE_CHECK pin` becomes `RELEASE_CHECK pinX`. The workflow test exit 1, 1 of 18 fail ("each Install Bun step compares the zip hash with BUN_ZIP_SHA256 and exits 1 with RELEASE_CHECK pin bun-windows-x64.zip").
- `release.yml` SHA-256 before the mutation and after the restore: `0266D50EE523BA7D79DA0CC33B96C8A17BDE9B3164E0A16DDB7A070837ED8AE4`.

### 6bb2235d review cases (2026-11-09, reference host, the tree that 6bb2235d commits)

- `bun test ./tests/contracts/release-files.test.ts`: exit 0, 21 pass, 0 fail. The `ORIGIN` lines name the checkout under test.
- `bun test ./tests/contracts/release-workflow.test.ts`: exit 0, 19 pass, 0 fail. The `ORIGIN` line names the `release.yml` of the checkout under test.
- Control 1, undone byte for byte: the `info/attributes` line in `hunspell-source.ts` goes back to `* -export-ignore -export-subst`. The release-files test exit 1, 1 of 21 fail ("core.autocrlf=true in the Git config leaves the archive files equal to the pinned blobs").
- `hunspell-source.ts` SHA-256 before the mutation and after the restore: `4601BF2D2E683D190DB4D7469FDDD0563436056E72B9C079B816EE4BB49C7EBC`.
- Control 2, undone byte for byte: in `release.yml`, `RELEASE_CHECK not-tag-commit` becomes `RELEASE_CHECK xnot-tag-commit`. The workflow test exit 1, 1 of 19 fail ("a tag on another commit than GITHUB_SHA gives RELEASE_CHECK not-tag-commit and no release change").
- `release.yml` SHA-256 before the mutation and after the restore: `54B0CE4B2B7E0AC2492C57E3DF9AECD611077B95FF0DC5B085E340FA7AB987D5`.
- Fact (2026-11-09, read-only `gh api` check): `repos/git/git/commits/refs/tags/v2.45.0` returns `786a3e4b8d754d2b14b1208b98eeb0a554ef19a8`. This is the commit of the annotated tag, equal to the `refs/tags/v2.45.0^{}` line of `git ls-remote`. `repos/git/git/commits/tags/v2.45.0` returns HTTP 422. So the publish step uses the `refs/tags/<tag>` form.
- Fact (2026-11-09, GitHub docs "Events that trigger workflows", `push` table): `GITHUB_SHA` is the "Tip commit pushed to the ref." actions/checkout `src/ref-helper.ts` `testRef` compares `github.context.sha` with `rev-parse <ref>^{commit}`.
- T032 gives the live check of the publish tag check.

### T029 dry run 1 (2026-11-09, GitHub, build commit 9a8707ce)

- Run: https://github.com/auric/arbareto/actions/runs/42683284963. Job `build` failed at "Build the executables". Steps 1 to 6 passed.
- Cause: `build:frontend` ran `bunx --bun vite build`, and the step printed `bun: command not found: bunx`. "Install Bun" puts the folder of `bun-windows-x64.zip` on `PATH`. The zip holds only `bun.exe`.
- Fix: `build:frontend` runs `bun x --bun vite build`. `bun x` is a `bun` subcommand, so it needs no second file. `bun x --bun vite --version` on the reference host prints `vite/8.3.5`.
- Second defect, found in the same check: `package:preview:exes` ended with `"$LOCALAPPDATA/tauri/NSIS/makensis.exe" -VERSION`. tauri-cli 2.12.0 `build.rs:132` skips the bundler for `--no-bundle`. Only the bundler gets the NSIS toolset (tauri-bundler 2.10.0 `nsis/mod.rs:80-96`). A new runner has no `makensis.exe` at this step. Fix: `package:preview:exes` skips the NSIS print. `package:preview:bundle` and "Record the build tools" still print the NSIS version.
- New case in `tests/contracts/release-workflow.test.ts`: every package script that a build step runs, through `bun run`, nested scripts, and the Tauri `beforeBuildCommand`, starts only `bun`, `cargo` or `rustc` after their install step, or `makensis.exe` after the bundler ran.
- Reference host, the fixed tree: `bun run typecheck` exit 0. `bun test ./tests/contracts/release-workflow.test.ts ./tests/contracts/release-pins.test.ts` exit 0, 33 pass, 0 fail. `bun test ./tests/contracts` exit 0, 6868 pass, 37 skip, 0 fail. The `ORIGIN` lines name the checkout under test.
- Control 1, undone byte for byte: `build:frontend` goes back to `bunx --bun vite build`. The workflow test exit 1, 1 of 20 fail, with `build:frontend: bunx --bun vite build`.
- Control 2, undone byte for byte: `package:preview:exes` gets the NSIS print back. The workflow test exit 1, 1 of 20 fail, with the `makensis.exe` part of `package:preview:exes`.
- `package.json` SHA-256 before each mutation and after each restore: `A63E412C3391E0A238931107428BF95F56AB4239AFFAA7FC5B00CF32588FAB5B`.
- Rerun: dry run 2.

### T029 dry run 2 (2026-11-10, GitHub, build commit 5f31d07a)

- Run: https://github.com/auric/arbareto/actions/runs/42771011191. The push fast-forwarded `release-dry-run` from 9a8707ce. Result: success.
- Job `build` succeeded. Steps: checkout, "Install Bun", "Install Rust and the Tauri CLI", "Install packages", "Check the tag, version, and tree before the build", "Build the executables", "Build the installer", "Record the build tools", "Make the release files", "Check the tag, version, and tree after the build", upload-artifact. The five signing steps were skipped (signing off). Job `publish` was skipped.
- Times (`gh run view --json jobs`, second resolution): job `build` 16 min 50 s. "Install Rust and the Tauri CLI" 8 min 52 s, with the `cargo install tauri-cli` build. "Install packages" 1 min 4 s. "Build the executables" 5 min 21 s. "Build the installer" 1 min 7 s. "Make the release files" 3 s.
- `check.ts --mode dry-run --signing off` after the build: success. The `release-files` artifact passes `bun scripts/release/sums.ts verify`, exit 0.
- Image `windows-2025-vs2026` 20261103.298.1, Windows Server 2025 Datacenter 10.0.26100, runner 2.338.2.
- Tools: rustc 1.99.0 (b940084d7 2026-09-28), cargo 1.99.0 (5f94df478 2026-08-27), tauri-cli 2.12.0, bun 1.4.4, NSIS v3.11. MSVC toolset 14.51.36231 (Visual Studio 18 Enterprise). Windows SDK 10.0.26100.0.
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.0_x64-setup.exe`: 46,600,550, `5c2ece4748edb0f37e98fa5c2bb6526ba41dbf88dec3b19fa6f0560e7196dfe6`.
  - `arbareto-0.1.0-hunspell-source.tar.gz`: 2,211,093, `36f0e8eef304e99b837f95354b376cda5f1edbff29e398b2aa6f6ffcbf328dd9`.
  - `arbareto-0.1.0-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `6acec9ff7c94756d36b63808a1c6a4053c8f0f9084062e0afecaa79e9347242e`.
- Archive against the pins: unpacked with System32 `tar.exe -xzf`, compared with upstream bare clones in local scratch.
  - hunspell `edb61910…`: 721 files in both, the same list. 720 files have equal SHA-256. `README` is a symlink (mode 120000) in Git and in the archive. Its target text `README.md` equals the Git blob.
  - hunspell-wasm `8f755ef6…`: 51 files in both, the same list, all equal.
  - The archive root also holds `SOURCE.txt`.
- The artifact holds no release notes file, as designed. Only the `publish` job makes it (`release.yml:206-208` tag condition, `:258` notes.ts to `RUNNER_TEMP`, `:268` and `:275` gh release).
- Against the local rehearsal of 9a8707ce (2026-11-09, reference host, driver log in local scratch): the third-party notices are identical. The tool versions are the same: rustc 1.99.0, cargo 1.99.0, tauri-cli 2.12.0, bun 1.4.4, NSIS v3.11. The installer differs (local 46,599,710 bytes, `eded3c5f…`). The build commits differ, so this comparison does not show the cause. The local run left out `hunspell-source.ts`, because it reads github.com. So its `SHA256SUMS.txt` (200 bytes) lists two names. The CI file (304 bytes) lists three names: the installer, the archive, and the notices.
- Next: the orchestrator deletes the `release-dry-run` branch. T029 stays open until T028 passes.

### T028 pre-tag verification (2026-11-10 at b9fbda78, 2026-11-11 at e89a5faa)

- Source: the driver logs in local scratch.
- Run 1 at b9fbda78 (2026-11-10, Bun 1.4.4) on Windows 11 x64: `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
- Run 1: `cargo test --locked --manifest-path src-tauri/Cargo.toml` exit 0, 666 passed, 0 failed, 16 ignored. `bun run package` exit 0. The SHA-256 of the installed exe equals the build.
- Run 1: `bun run test:all` exit 1. Parallel part: 9089 pass, 45 skip, 51 fail. Serial part: 976 pass, 25 skip, 0 fail.
- All 51 fails are in `tests/contracts/workbench-worktrees.test.tsx`. The case "more than 200 worktrees" took 5019.80 ms, over the 5 s Bun default. Then the 50 later cases of that file failed.
- Run 1: `bun run test:windows` stopped at its 400 min limit. Two cases failed:
  - 010 T018 SC-010d and SC-011 in `commit-menu-perf.test.ts`: Hard median 4097 ms, budget 4000 ms.
  - 005 T060 SC-007 in `inspection-packaged.test.ts`, with 3 opens per kind.
- Run 1: three `test:windows` files did not start: `submodule-update-packaged`, `uia`, and `workbench-packaged`.
- Run 1: `bun test ./tests/gate` 175 pass, 0 fail.
- User decision 2026-11-10: a targeted rerun replaces a second full `test:all`.
- User decision 2026-11-11: fix the tests, then do one targeted run on the final head. The run includes the five Windows files and the T026 rehearsal.
- Test-only fixes:
  - dcde6cc1: 30 s per-case limits in 8 heavy DOM and fixture test files.
  - 78a5cee3: SC-007 compares the medians of 7 opens per kind. The 150 ms allowance does not change.
  - 823c0d1f: CHANGELOG text.
- `git diff b9fbda78 e89a5faa -- src src-tauri package.json bun.lock scripts` is empty. So the product code is the same at both commits, and the packaged steps ran the installed b9fbda78 build.
- Run 2 at e89a5faa (2026-11-11) on Windows 11 x64: install, typecheck, schema check, and `tests/groups` exit 0.
- Run 2: the 8 changed test files give 291 pass, 0 fail. The "more than 200 worktrees" case passes. Control: the 30 s limit of the "more than 200 worktrees" case became 1 s. That case and 50 later cases failed, and 22 passed. The restore left the tree clean.
- Run 2: `bun test --parallel=8 --isolate ./tests/contracts` gives 6869 pass, 37 skip, 0 fail, 143 files.
- Windows files at e89a5faa:
  - `submodule-update-packaged`: 5 pass, 0 skip, 0 fail.
  - `uia`: 11 pass, 0 skip, 0 fail.
  - `workbench-packaged`: 8 pass, 6 skip. The T082 live-input cases need `ARBARETO_LIVE_INPUT=1`.
  - `commit-menu-perf`: 8 pass, 0 skip, 0 fail.
  - `inspection-packaged`: 11 pass, 1 skip. The skip is FR-028 N2: no volume without a Recycle Bin.
- 005 T060 SC-007, 7 opens per kind: submodule open median 428 ms, normal parent 365 ms, parent button 349 ms, normal submodule 347 ms. The allowance is 150 ms. The gap is 63 ms.
- SC-007 control: with the allowance set to -1000, the case fails. The hash after the restore is equal.
- 010 T018 SC-010d medians, budget in brackets: Hard 3460.6 ms (4000), Detached checkout 2139.8 (4000), Continue 810.9 (2000), Cherry-pick 748.8 (2000), Revert 693.7 (2000), Mixed 626.4 (2000), Create tag 632.2 (1000), Soft 549.8 (1000), Abort 461.1 (2000).
- SC-011: every Windows series has at least 20 inputs, p95 at most 64 ms, and max at most 88 ms.
- 010 T018 control: the probe interval becomes 25 ms instead of 10 ms. The case fails: Abort got 12 inputs, minimum 20. The hash after the restore is equal.
- The 2026-11-10 Hard miss (4097 ms): an A/B run on 2026-11-11 gave 3258 ms and 3196.9 ms with the old probe, and 3147.1 ms with the release probe. The A/B rules out the probe. The cause stays unknown. The miss stays an open, unexplained miss. The v0.1.1 runs measure the Hard series again (user decision 2026-11-11). The v0.1.1 full run on 2026-11-13 gave a Hard median of 3,287.3 ms (budget 4,000 ms).
- Platform split:
  - Run 1 used OS build 26300 before KB5132061. KB5132061 was installed on 2026-11-11 at 01:41, during `test:windows`.
  - Run 1 used WebView2 157.0.4341.42. This value is probable and comes from the update log.
  - The A/B run and run 2 used OS 26300.9974 and WebView2 157.0.4341.46. WebView2 was updated on 2026-11-11 at 08:32.
- Run 2 tools: Bun 1.4.4, cargo and rustc 1.99.0, Git 2.56.0.windows.2, makensis 3.11.
- ORIGIN: every test step of run 2 printed `ORIGIN` lines in the checkout under test. No line names another origin.
- T028 control mutations at e89a5faa in the T026 clone, each undone, the clone clean after each:
  - m4: `@v4` in the workflow. The workflow test fails.
  - m5: `build` gets `contents: write`. The workflow test fails.
  - m6: `sums.ts` without the extra-file check. The `extra` case fails.
- `OBSERVATION T028: b9fbda78 test:all 51 fail in one file by the 5 s timeout, test:windows 2 fail and 3 files not started; e89a5faa after test-only fixes: tests/contracts 0 fail, five Windows files 0 fail, three control mutations fail as stated`
- T028 rests on the two user decisions above, not on one green `test:all` run.

### Review of 6bb2235d and 5f31d07a (independent reviewer, 2026-11-11)

No finding blocks T028. The workflow permissions, the `release` environment gate, the commit-ID pins, and the SignPath token use did not change since 195b03df. The publish tag check compares the tag commit with `GITHUB_SHA` exactly and refuses on a `gh` failure. The `info/attributes` line turns off every working-tree conversion in `git archive` and changes no user config.

- Low: the tag check runs before the asset upload, so a tag move during the upload is not detected. Move the check before `--draft=false`. Deferred to v0.1.1.
- Low: no test covers a tree `text eol=crlf`, `ident`, or `filter` attribute. Deferred to v0.1.1.
- Suspicion: `--upstream` accepts an option-like value. Add `--end-of-options` before the fetch URL. Deferred to v0.1.1.

### T026 Local rehearsal of the build job, third run (2026-11-11, clean clone at e89a5faa)

- Exit 0 in the targeted run: c0 to c6 and c8 to c11. These are the install, `check.ts --mode dry-run --signing off`, the build, `package:preview:exes`, `package:preview:bundle`, `notices-text.ts`, `sums.ts write` and `verify`, `notes.ts`, and `cargo tauri --version` (tauri-cli 2.12.0).
- The driver left out c7 (`hunspell-source.ts`), because it reads the network. On the same day, c7 ran in the same clean clone: exit 0, 9 s. Then `sums.ts write` and `verify` ran again on the four files: exit 0.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.0_x64-setup.exe` 46601572 bytes `b83a762792cde895086e60e69de1c7b36397ee79a9c9ce7ad83ddca37896cb65`.
  - `arbareto-0.1.0-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `arbareto-0.1.0-hunspell-source.tar.gz` 2211093 bytes `6dc4bdde6c15ab6909d7d1a6a5ebe98b2f13e718e509a95f18613e2ddb2eee90`.
  - `SHA256SUMS.txt` 304 bytes `25e5d4a062e86151cd26d17fd1dbc7437767adaa24f31d902e8a19d372c95dc5`.
- The release notes file has 5443 bytes, `06e7bd112e194519a7c9a1d4767d683fb32e45831a3b2500dd1c56ea2dd987be`.
- Archive content check by the T029 method:
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files.
  - The file lists equal `git ls-tree`. 0 SHA-256 mismatches. The one symlink is a symlink, and its target is the blob text.
- The archive hash differs from dry run 2. The size is the same, 2211093 bytes. The gzip header MTIME is the build time, and the tar entries carry the commit time. So the archive bytes are not reproducible, but the content is.
- `git status --porcelain --untracked-files=all` in the clone printed nothing after the install, after Q2, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1 as stated. m7 gives 74 pass. m8 and m9 exit 0.
- Tools: Bun 1.4.4 (`bun install v1.4.4 (38afee6c8)`), `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`, `tauri-cli 2.12.0`.
- `OBSERVATION T026: e89a5faa every Q2 step exit 0 (c7 in a second step); four files; sums verify exit 0; archive content equals both pins; porcelain empty; Q3 mutations fail as stated`

### T031 release settings read-back (2026-11-11, GitHub API, `auric/arbareto`)

- 2026-11-11T16:35:17Z: an unauthenticated `GET https://api.github.com/repos/auric/arbareto` sent no token. Response: `"full_name": "auric/arbareto"`, `"private": false`, `"visibility": "public"`.
- `environments/release` (16:35:18Z): required reviewer `auric`. `deployment_branch_policy` is `{"custom_branch_policies":true,"protected_branches":false}`. Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
- `immutable-releases` (16:35:19Z): `{"enabled":true,"enforced_by_owner":false}`.
- FR-006: `origin/main` at a7ba0473 holds 005 (63c11bf0, 11d447aa), 006 (0d2cfbe1), 008 (6ee8f7fd), 010 (5ac06581), 011 (49577237), and the 004 Submodules tree (6b405b35, 5fb6d74f, 95ce6cc1).
- e89a5faa contains all of `origin/main`.
- `OBSERVATION T031: public, environment release with reviewer auric and tag policy v*, immutable releases on; main at a7ba0473 holds 005, 006, 008, 010, 011, and the 004 Submodules tree`

### T030 Sandbox install of the dry-run installer (2026-11-11, reference host, dry run 2 build commit 5f31d07a)

- Source: artifact `release-files` of run https://github.com/auric/arbareto/actions/runs/42771011191.
- Files, bytes, SHA-256:
  - `Arbareto_0.1.0_x64-setup.exe` 46600550 bytes `5c2ece4748edb0f37e98fa5c2bb6526ba41dbf88dec3b19fa6f0560e7196dfe6`.
  - `arbareto-0.1.0-hunspell-source.tar.gz` 2211093 bytes `36f0e8eef304e99b837f95354b376cda5f1edbff29e398b2aa6f6ffcbf328dd9`.
  - `arbareto-0.1.0-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `6acec9ff7c94756d36b63808a1c6a4053c8f0f9084062e0afecaa79e9347242e`.
- `sums.ts verify` exit 0. All four files equal the "T029 dry run 2" record.
- Host: Windows 11 Pro x64, build 26300.9974.
- The Sandbox WebView2 is registered (`pv=156.0.4314.50`), but its runtime folder is absent. The script maps the host runtime 157.0.4341.46 read-only, as in the T017 record.
- The script maps host Git 2.56.0.windows.2 read-only. Networking is off.
- Install `/S` as the Sandbox user `WDAGUtilityAccount`: exit 0, no `consent.exe` process.
- The Sandbox user is an administrator. So this run proves only a silent per-user install.
- The app starts. About shows `Build: 0.1.0 5f31d07adb69459d1bf78b7e038b86f7992bd807` and `Preview`, without `-dirty`.
- The start page shows "This preview is not a qualified release. The qualification of Windows 11 x64 continues."
- HKCU `Software\Microsoft\Windows\CurrentVersion\Uninstall\Arbareto`: `DisplayName=Arbareto`, `DisplayVersion=0.1.0`, `Publisher=Ihor Lifanov`. No HKLM entry. The Settings page was not opened.
- `arbareto.exe` 17552384 bytes `a2a2afb8b838a67160127dc44d2a880e95da5f3a79373fdaa469d57ed7cf530c`. CompanyName `Ihor Lifanov`, LegalCopyright `Copyright (c) 2026 Ihor Lifanov`.
- `arbareto-git.exe` 116966912 bytes `b1ef33ea57a95da48ab74738483b723147a984f5212bd008fc267bb8fed16715`. CompanyName `Ihor Lifanov`, LegalCopyright `Copyright (c) 2026 Ihor Lifanov`.
- `uninstall.exe` 79264 bytes `5b03c9ae81700718248168ff47415188f787a08d2c5cd3c5781750678061a24e`. This equals the 8185cef5 uninstaller record.
- `uninstall.exe /S` exit 0. After it, the HKCU key, the install folder, and the Start menu shortcut are absent.
- Outside `specs/` and `tests/`, 5f31d07a..e89a5faa changes only `CHANGELOG.md` and `README.md`. So this installer holds the release code.
- The installer manifest (read with the Windows SDK `mt.exe`, NSIS 3.11 build) has `requestedExecutionLevel level="asInvoker" uiAccess="false"`. So Windows asks for no elevation.
- A second Sandbox run on 2026-11-11 created the standard user `arbstd`: member of `Users` only, no Administrators SID in `whoami /groups`, Medium integrity level.
- As `arbstd`, `setup.exe /S` exit 0 (not 740). The user's `%LOCALAPPDATA%\Arbareto` holds `arbareto.exe` (17552384 bytes), `arbareto-git.exe` (116966912), and `uninstall.exe` (79264). The HKCU uninstall key holds `DisplayName=Arbareto`, `DisplayVersion=0.1.0`, `Publisher=Ihor Lifanov`. No HKLM uninstall entry exists.
- As `arbstd`, `uninstall.exe /S` exit 0. Then the HKCU key and the folder are absent.
- This proves SC-001 "no administrator rights" for the silent `/S` install on a fresh Windows 11 x64. It does not cover the interactive installer pages or domain policies.
- `OBSERVATION T030: dry run 2 installer 5c2ece47…7196dfe6, sums verify exit 0; silent install exit 0 as an administrator Sandbox user; About Build: 0.1.0 5f31d07adb69459d1bf78b7e038b86f7992bd807, Preview; HKCU entry only; uninstall exit 0, key, folder, and shortcut absent; standard user install and uninstall exit 0`

### T032 Release v0.1.0 (2026-11-11, GitHub, tag commit 7545e5b8)

- Merge 7545e5b8 went to `main`. It joins origin/main a7ba0473 and `007-first-release` 6a1f307e with `--no-ff`.
- The merge tree equals the checked 007 head, except one research.md record.
- The post-merge check passed: install, typecheck, schema check, and `tests/contracts/groups.test.ts`.
- Before the tag, the CHANGELOG 0.1.0 heading got the date 2026-11-11.
- `notes.ts` read the dated heading: 36 of 36 bullets, exit 0.
- `check.ts --mode dry-run --signing off` exit 0. The release tests gave 54 pass, 0 fail.
- Each CHANGELOG 0.1.0 line matched a feature on `main`. This includes the 1,024 bounds (`SUBMODULE_TREE_FOLDERS`, `SUBMODULE_REVIEW_SUBMODULES`).
- It also includes the 256 bound in index order (`SUBMODULE_WORK_TARGETS`, stage-0 gitlinks of the index list).
- The annotated tag `v0.1.0` (tag object 1b50ddee) points to 7545e5b857258863257cb1bd7bc280a827711481.
- Run https://github.com/auric/arbareto/actions/runs/43065949221: `build` success in about 12 min (17:12:58Z to 17:25:13Z).
- Build tools: image `win25-vs2026` 20261103.298.1, rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, MSVC toolset 14.51.36231.
- The "Record the build tools" step prints Windows SDK 10.0.26100.0 (link probe) and NSIS v3.11.
- `check.ts` before and after the build exited 0. Signing was off.
- The user approved `publish` in the `release` environment. `publish` success, 17:48:56Z to 17:49:38Z.
- Release "Arbareto Preview v0.1.0": prerelease, immutable, not a draft, published 2026-11-11T17:49:34Z.
- `releases/latest` gives HTTP 404. So the release is not latest.
- Four files, downloaded without sign-in. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.0_x64-setup.exe` 46596079 bytes `82a8901efebe547025fd21ab5a72e3f0114df1ecca02ab8a24c8f5e060894b17`.
  - `arbareto-0.1.0-hunspell-source.tar.gz` 2211104 bytes `cc827b77ca8fa6e21fcff6aa922546cc2ecd3c382c2da2661009eebcb8c699ad`.
  - `arbareto-0.1.0-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `1a37590964e42d75b580bb8034dcc2a1f028b8af23852f4e24b49bf45995ffcd`.
- `sums.ts verify` exit 0. `sha256sum --ignore-missing --check SHA256SUMS.txt` exit 0, three OK lines.
- `gh attestation verify <file> -R auric/arbareto` exit 0 for each file.
- The signer is `.github/workflows/release.yml@refs/tags/v0.1.0`. The source digest is 7545e5b8.
- A copy of the installer with one changed byte gives exit 1 (HTTP 404, no attestation for that digest).
- `gh release upload v0.1.0 <file>` exit 1: "HTTP 422: Cannot upload assets to an immutable release." The asset list stayed at four files.
- Sandbox install of the downloaded installer, networking off, as the administrator Sandbox user: exit 0.
- About shows `Build: 0.1.0 7545e5b857258863257cb1bd7bc280a827711481` and `Preview`, without `-dirty`. The start page shows the preview sentence.
- HKCU `Publisher=Ihor Lifanov`, `DisplayVersion=0.1.0`. No HKLM entry.
- Both exes have CompanyName `Ihor Lifanov` and LegalCopyright `Copyright (c) 2026 Ihor Lifanov`.
- Uninstall exit 0. Then the key, the folder, and the shortcut are absent.
- As the standard user `arbstd` (`Users` only): install exit 0, HKCU entry only, uninstall exit 0.
- The app start and About as a standard user are unverified. Only install and uninstall ran as `arbstd`.
- So T030 holds for the release installer.
- About links without sign-in (`src-tauri/src/release_link.rs`):
  - `https://github.com/auric/arbareto/tree/7545e5b857258863257cb1bd7bc280a827711481` HTTP 200.
  - `https://github.com/auric/arbareto/releases/download/v0.1.0/arbareto-0.1.0-hunspell-source.tar.gz` HTTP 200.
- The About buttons did not open a browser, because the Sandbox had no network. So the button targets were not read from the page. The button open path is unverified; the URLs come from `src-tauri/src/release_link.rs`.
- The release body (line 66) and README.md on `main` hold "Unsigned builds do not run when Smart App Control is on."
- The README Status line and the Download section now use the present tense (this commit).
- `OBSERVATION T032: v0.1.0 at 7545e5b8, prerelease, immutable, not latest, four files; sums verify exit 0; attestation exit 0 for each file, exit 1 for a changed byte; upload refused with HTTP 422; Sandbox install as T030; both About links HTTP 200 signed out`

### T033 Batch 3 verification (2026-11-11)

- research.md R7 holds the records of T029 (dry run 2), T030, T031, and T032.
- The release body (line 66) and README.md hold "Unsigned builds do not run when Smart App Control is on."
- Control: the annotated tag `v0.1.99` pointed to the scratch commit 07be9777, outside `main`.
- The scratch commit set the version 0.1.99 in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock`. So the tag-version check passed, and `not-on-main` was the first refusal.
- The user approved this control in the public repository.
- Run https://github.com/auric/arbareto/actions/runs/43073623966: the step "Check the tag, version, and tree before the build" printed `RELEASE_CHECK not-on-main` and exited 1.
- `build` failed, and `publish` was skipped. No `v0.1.99` release appeared (`gh release view v0.1.99`: release not found).
- The tag `v0.1.99` was deleted from GitHub and locally. `git ls-remote` lists only `refs/tags/v0.1.0`.
- The scratch commit 07be9777 is on no branch, but GitHub still serves it by its SHA.
- SC-005: on GitHub, only the "outside `main`" case ran. The other cases are local or static (tasks.md Coverage, SC-005 row).
- FR-017 rerun: unverified. No publish step failed, so no rerun ran.

#### Review of batch 3 (independent reviewer, 2026-11-11)

No finding blocks v0.1.0. The release is a prerelease, immutable, and not latest, with four files. Each file digest has a provenance attestation and a release attestation. The `release` environment needs the approval of `auric`, and admins cannot bypass it. The build token had only read access. The publish token had contents and attestations write. The logs show no secret. Signed-out downloads and both About URLs give HTTP 200.

- Medium: 90d11428 ticked nine 001 tasks with the 007 exception. Fixed: the nine tasks are open again.
- Medium: the T032 record said that the log does not print the Windows SDK. Fixed.
- Low: no run starts the app as a standard user. Recorded as unverified; planned in T039.
- Low: the About buttons did not open a browser. Recorded as unverified; planned in T039.
- Low: SC-002 counts four files, but `SHA256SUMS.txt` lists three. Planned in T039.
- Low: the publish job gives `GH_TOKEN` to every step. Planned in T038.
- Low: README Download did not link the Releases page. Fixed.
- Suspicion: the README attestation command does not pin the signer workflow. Planned in T038.
- Suspicion: the SC-010d miss of 2026-11-10 passed only on later runs, and its cause is unknown. Recorded as an open miss in the T028 record.
- `OBSERVATION T033: v0.1.99 outside main refused with RELEASE_CHECK not-on-main, exit 1, publish skipped, no release; tag deleted; FR-017 rerun unverified; one independent review recorded, no blocking finding`

### v0.1.1 full run (2026-11-13)

- Source: the driver logs in local scratch. The driver ran from 2026-11-12 19:42 to 2026-11-13 10:14 (UTC+2), alone, under the test gate and the full-run lock.
- Code: `de82eccd` (de82eccdb06cc667a3db2f17060d28863d1baaa2) on branch `v0.1.1-rc2`. The preflight found an empty `git status --porcelain`.
- Platform, read at the start and at the end with the same values: Windows NT 10.0.26300.0, UBR 9974, x64. WebView2 157.0.4341.46. Bun 1.4.4. Git 2.56.0.windows.2. `rustc 1.99.0 (b940084d7 2026-09-28)`. `cargo 1.99.0 (5f94df478 2026-08-27)`.
- WSL: `Ubuntu-26.04`, Git 2.55.0 in the distro (the WSL probe line of `test:all`).
- Environment of the driver: `ARBARETO_WSL_DISTRO=Ubuntu-26.04`, `ARBARETO_PROFILE_ROOT`, `ARBARETO_PERF_SAMPLES_DIR`, `ARBARETO_PERF_CACHE`, and `ARBARETO_DICTIONARY_CACHE` (scratch folders). `ARBARETO_HISTORY_FIXTURES=H200K` for the `test:all` step only. The driver removed `ARBARETO_LIVE_INPUT` and `ARBARETO_WSL_ORDER_DISTROS`.
- Built installer `Arbareto_0.1.1_x64-setup.exe` SHA-256 `c1ba28d0b2cf62f161197f7ab3c6edf80e6eccedc207495d9f9fce453e5ad8b9`.
- Built `arbareto.exe` SHA-256: raw `30267102edadbb361026bf9966c1fdd942eeee5788d075890b28851af34689c6`, after the NSIS marker patch (1 marker) `80a95ab5017d1120e8529eef505d50f6f2255e9a1d81f61628efef38645849c5`.
- The installed `arbareto.exe` SHA-256 equals the patched build (`80a95ab5…`). Every packaged step printed this hash on its `INSTALLED-APP` line.
- `tests/windows` ran as 33 steps, one `bun test ./tests/windows/<file>` each. `package.json` `test:windows` is `bun test tests/windows`. The `tests/windows` folder has no subfolder and exactly 33 files that match the Bun default test name patterns. These are the 33 step files. The `test:windows` script itself did not run.

| Step | Command | Exit | Pass | Fail | Skip | Minutes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| s0a | `bun install --frozen-lockfile` | 0 | - | - | - | 0.1 |
| s0b | `bun run build` | 0 | - | - | - | 0.2 |
| s0c | `bun run typecheck` | 0 | - | - | - | 0.1 |
| s0d | `bun run export:schemas --check` | 0 | - | - | - | 0 |
| s0e | `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 0 | 667 | 0 | 16 ignored | 2 |
| s4 | `bun run test:all` (parallel 9,206 pass, 45 skip; serial 1,006 pass, 11 skip; 306 files) | 0 | 10,212 | 0 | 56 | 304.1 |
| s1 | `bun run package` | 0 | - | - | - | 2.8 |
| s2 | installer `/S` | 0 | - | - | - | 0.1 |
| s5 | `capture.test.ts` | 0 | 17 | 0 | 2 | 0 |
| s5 | `cdp.test.ts` | 0 | 9 | 0 | 0 | 0 |
| s5 | `commit-menu-packaged.test.ts` | 0 | 5 | 0 | 2 | 0.8 |
| s5 | `commit-menu-perf.test.ts` | 0 | 8 | 0 | 0 | 50.2 |
| s5 | `contrast.test.ts` | 0 | 16 | 0 | 0 | 0 |
| s5 | `delete-facts.test.ts` | 0 | 3 | 0 | 0 | 0 |
| s5 | `external-change.test.ts` | 0 | 10 | 0 | 0 | 0.5 |
| s5 | `history-git-memory.test.ts` | 0 | 0 | 0 | 2 | 0 |
| s5 | `inject.test.ts` | 0 | 8 | 0 | 1 | 0 |
| s5 | `inspection-packaged.test.ts` | 0 | 11 | 0 | 1 | 2.8 |
| s5 | `inspection-perf.test.ts` | 0 | 9 | 0 | 1 | 11.7 |
| s5 | `installed-app.test.ts` | 0 | 14 | 0 | 0 | 0.2 |
| s5 | `keys-cdp.test.ts` | 0 | 6 | 0 | 0 | 0.1 |
| s5 | `native-facts.test.ts` | 0 | 4 | 0 | 0 | 0.3 |
| s5 | `no-network.test.ts` | 0 | 0 | 0 | 1 | 0 |
| s5 | `perf-fixtures.test.ts` | 0 | 10 | 0 | 0 | 4.2 |
| s5 | `process-poller.test.ts` | 0 | 4 | 0 | 0 | 0 |
| s5 | `ratio.test.ts` | 0 | 29 | 0 | 0 | 0 |
| s5 | `remote-delete-packaged.test.ts` | 0 | 7 | 0 | 2 | 1.1 |
| s5 | `remote-delete-perf.test.ts` | 0 | 7 | 0 | 0 | 13.4 |
| s5 | `revert-facts.test.ts` | 0 | 12 | 0 | 0 | 0.2 |
| s5 | `revert-packaged.test.ts` | 0 | 7 | 0 | 4 | 1.4 |
| s5 | `revert-perf.test.ts` | 0 | 6 | 0 | 0 | 148 |
| s5 | `service-hardening.test.ts` | 0 | 2 | 0 | 0 | 0 |
| s5 | `spelling-packaged.test.ts` | 0 | 6 | 0 | 4 | 0.8 |
| s5 | `spelling-perf.test.ts` | 0 | 89 | 0 | 1 | 114.7 |
| s5 | `submodule-perf-fixture.test.ts` | 0 | 1 | 0 | 0 | 0.1 |
| s5 | `submodule-tree-packaged.test.ts` | 0 | 15 | 0 | 1 | 64.6 |
| s5 | `submodule-update-packaged.test.ts` | 0 | 5 | 0 | 0 | 105.6 |
| s5 | `sync-packaged.test.ts` | 0 | 1 | 0 | 4 | 0 |
| s5 | `sync-perf.test.ts` | 0 | 5 | 0 | 10 | 0 |
| s5 | `uia.test.ts` | 0 | 12 | 0 | 0 | 0.4 |
| s5 | `workbench-packaged.test.ts` | 0 | 8 | 0 | 6 | 1.3 |
| s6 | `bun test ./tests/gate` | 0 | 175 | 0 | 0 | 3.3 |

- The driver `STEP` line of s4 gives `pass=1006`, the serial part only. The s4 values above come from both Bun summaries.
- `ORIGIN`: every test step printed `ORIGIN` lines, and 0 lines named a path outside the checkout under test (s4: 2,603 lines).
- `H200K-MISSING count=0`: no `missing capability history-fixture-h200k` line.
- The v0.1.0 full run at b9fbda78 skipped the 14 H200K cases: the cache did not hold the H200K fixture, and that run did not set `ARBARETO_HISTORY_FIXTURES`. This run set `ARBARETO_HISTORY_FIXTURES=H200K`, reused both cached H200K variants, and ran the 14 cases. All 14 passed.
- At the end, `git status --porcelain` equalled the start (empty). The run left 0 fixture folders.
- Skips: 98 unique skipped cases (s4 56, s5 42). By class: platform 45, machine 13, user input 25, fixable by the run setup 9, unknown 6. The unknown class holds 3 hard-coded harness capabilities (`restart-keeps-lingering`, `other-account-owner`, `disposable-volume`) and 3 unconditional skips (sync-packaged SC-008 clone, spelling-packaged Q26 US2 keyboard run, spelling-perf Q27 during a download).
- 97 of the 98 skipped case names also skipped in the previous full run (code efc0b771, 2026-11-11, 97 skips). The new one is "T164 (10) at 225%" of `submodule-tree-packaged.test.ts`. In the previous run, the driver stopped that file at its 60-minute step limit, so the run gave no result for this case. A skip never counts as a pass.
- 008 T048 revert (`revert-perf.test.ts`, the 1 MiB and 8 MiB binary case): pass. Binary median: confirmation 280.0 ms, refreshed diff 979.5 ms (budget 1,500 ms). In the previous full run, this case failed: "the restored binary file did not happen within 60000 ms". The cause of that fail is not confirmed.
- The 010 values of this run are in 010 research.md "v0.1.1 full run (2026-11-13)".
- Later merge cbdf7012 (on top of de82eccd) changed only the release workflow, CHANGELOG.md, `scripts/release/pins.ts`, the 007 docs, and two contract tests (`release-pins.test.ts`, `release-workflow.test.ts`). The post-merge check at cbdf7012 passed: typecheck and the schema check exit 0; `tests/contracts/groups.test.ts` 1 pass; `tests/contracts` 6,945 pass, 37 skip, 0 fail in 144 files; `hunspell-source.ts` build exit 0. Control: a mutation run of the release pins and workflow tests failed one release pins case (36 pass, 1 fail). The restore gave 37 pass, with `ORIGIN` at `scripts/release/pins.ts` of the checkout.
- `OBSERVATION v0.1.1 full run: de82eccd, every step exit 0, test:all 10,212 pass 0 fail 56 skip, 33 tests/windows files 0 fail, gate 175 pass, installed exe equals the patched build, H200K cases ran, 98 skips classified, porcelain unchanged`

### v0.1.1 pre-tag verification (2026-11-13, merge d1793e1a)

- Source: the check logs in local scratch and read-only Git commands in the release checkout.
- Merge d1793e1a (d1793e1a6b1eb4b7a61212fc6774b089fc8bbadc) joins origin/main a4446a73 and branch `v0.1.1-rc2` (d3cf6c65) in one merge commit.
- The merge tree (1aa8db2b) equals the tree of `v0.1.1-rc2`. `v0.1.1-rc2` contains cbdf7012. `git diff cbdf7012 d1793e1a` changes only files below `specs/`.
- de82eccd is the code of the green full run. Outside `specs/`, `git diff de82eccd a90e7ef9` changes 5 files:
  - `.github/workflows/release.yml` and `scripts/release/pins.ts` (T040).
  - `CHANGELOG.md`.
  - `tests/contracts/release-pins.test.ts` and `tests/contracts/release-workflow.test.ts`.
- The post-merge check at cbdf7012 is in "v0.1.1 full run (2026-11-13)".
- Post-merge check at d1793e1a, porcelain empty at the start:
  - `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
  - `tests/contracts/groups.test.ts`: 1 pass, 0 fail.
  - `bun scripts/release/check.ts --mode dry-run --signing off` exit 0.
  - The release tests (`release-pins`, `release-workflow`, `release-files`, and `tests/git/release-check`): 79 pass, 0 fail, exit 0.
  - The `ORIGIN` lines name the checkout under test. Porcelain printed 0 lines at the end.
- The release-date commit a90e7ef9 on top of d1793e1a changes only two files:
  - `CHANGELOG.md`: the heading becomes `## [0.1.1] - 2026-11-13`.
  - `specs/007-first-release/spec.md`: the SC-002 wording of T039.
- So the tag builds the code of d1793e1a. Only the CHANGELOG date line differs.
- Pre-tag check at a90e7ef9: the four release test files give 79 pass, 0 fail. The `ORIGIN` lines name the checkout under test.
- Pre-tag check at a90e7ef9: the log of the step before the release tests is empty. That step has no record, so it is unverified.
- GitHub settings read-back, 2026-11-13 09:02:15Z to 09:02:20Z, each command exit 0:
  - An unauthenticated `GET https://api.github.com/repos/auric/arbareto` gives `"private": false`.
  - `environments/release`: required reviewer `auric`, `can_admins_bypass` false. `deployment_branch_policy` is `{"protected_branches":false,"custom_branch_policies":true}`.
  - Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
  - `immutable-releases`: `{"enabled":true,"enforced_by_owner":false}`.
  - `actions/variables`: none. So `ARBARETO_SIGNING` is absent, and signing stays off.
  - The release list holds only `v0.1.0`. `git ls-remote` lists `main` at a4446a73 and the tag `v0.1.0`, and no `v0.1.1`.
- `OBSERVATION v0.1.1 pre-tag: d1793e1a tree equals v0.1.1-rc2; outside specs/, de82eccd..a90e7ef9 changes release.yml, CHANGELOG.md, pins.ts, and two contract tests; post-merge check exit 0, release tests 79 pass 0 fail at d1793e1a and a90e7ef9; settings as T031; no v0.1.1 release or tag before the tag push`

### T026 Local rehearsal of the build job, fourth run (2026-11-13, clean clone at d1793e1a)

- Source: the driver summary in local scratch. The clone HEAD is d1793e1a6b1eb4b7a61212fc6774b089fc8bbadc, and `package.json` holds version 0.1.1.
- Exit 0: c0 to c11. c7 (`hunspell-source.ts`) ran in the driver this time: exit 0, 0.3 min.
- c7 fetched the pins from github.com with the T038 `--end-of-options` code.
- Step times: install 1.3 min, `package:preview:exes` 3.5 min, `package:preview:bundle` 1.3 min.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.1_x64-setup.exe` 46607789 bytes `20e51371c944df633731a92b34cbfad5209ece06ce5dcf2f41a67133d9b149fb`.
  - `arbareto-0.1.1-hunspell-source.tar.gz` 2211100 bytes `0f474e49226af543c2e3c7388935e1c54b4f13ee59fd5be5d90e6292b8f4700b`.
  - `arbareto-0.1.1-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `5cd5f3a73c635fa4d1159fcba00ba5a7f14a9e4818561bfb69cf2cc82d7add5a`.
- c9 `sums.ts verify` exit 0. The release notes file has 3570 bytes, `0bcc562cbbdcf7374a019eaaddef3397c3d7d2321265eb87632d49885d236158`.
- Archive content check by the T029 method:
  - Top entries `hunspell`, `hunspell-wasm`, and `SOURCE.txt`. `SOURCE.txt` is equal.
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files in the tree and on disk, 1 symlink, 0 missing, 0 extra, 0 different.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files, 0 symlinks, 0 missing, 0 extra, 0 different.
  - NTFS cannot show the executable mode, so the 11 executable entries of `hunspell` were not checked for mode.
- `git status --porcelain --untracked-files=all` printed nothing after the install, after Q2, after the m1 restore, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1.
  - m4 fails "every uses: names a full 40-hex commit ID".
  - m5 fails "build runs on windows-2025 with exactly contents: read and actions: read, and no environment".
  - m6 fails "an extra file gives RELEASE_SUMS extra".
  - m7 gives 79 pass, 0 fail. m8 and m9 exit 0. The `ORIGIN` lines of m4 to m7 name the clone.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`, `tauri-cli 2.12.0`.
- `OBSERVATION T026: d1793e1a every Q2 step exit 0, c7 in the driver; four files; sums verify exit 0; archive content equals both pins; porcelain empty; Q3 mutations fail as stated`

### v0.1.1 release dry run (2026-11-13, GitHub, build commit d1793e1a)

- Run: https://github.com/auric/arbareto/actions/runs/43412691765 on branch `release-dry-run`. The checkout fetched d1793e1a6b1eb4b7a61212fc6774b089fc8bbadc.
- Source: the job log and the `release-files` artifact in local scratch. The job log names the run ID in its artifact URL.
- Job `build` succeeded. The job log runs from 10:54:10Z to 11:03:33Z, 9 min 23 s. Dry run 2 of v0.1.0 took 16 min 50 s.
- Steps: checkout, "Install Bun", "Install the Tauri CLI", "Install Rust and check the tools", "Install packages", the check before the build, "Build the executables", "Build the installer", "Record the build tools", "Make the release files", the check after the build, and upload-artifact.
- The log holds no `cargo install` line. No step printed a `RELEASE_CHECK` line.
- "Install the Tauri CLI" downloads `cargo-tauri-x86_64-pc-windows-msvc.zip` of tag `tauri-cli-v2.12.0`. It compares the zip SHA-256 with `TAURI_CLI_ZIP_SHA256` `78785c9b574bbe4bbfe6cc3008422df068a0f661931a9fa9d13d08407604b6a9`.
- "Install Rust and check the tools" compares `cargo tauri --version` with `tauri-cli 2.12.0`. The build steps print `tauri-cli 2.12.0`.
- Step times at second resolution: "Install the Tauri CLI" 2 s, "Install Rust and check the tools" 16 s. The log time stamps agree: 1.3 s and 16.4 s.
- Dry run 2 of v0.1.0 needed 8 min 52 s for "Install Rust and the Tauri CLI", with the `cargo install tauri-cli` build.
- Image `windows-2025-vs2026` 20261103.298.1 (`ImageOS win25-vs2026`), runner 2.338.2.
- Tools: `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11, MSVC toolset 14.51.36231 (Visual Studio 18 Enterprise), Windows SDK 10.0.26100.0 (link probe).
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.1_x64-setup.exe`: 46,604,685, `1bc3571652e809c6ea863efbeea75e02749b1b2726dc83210d5108566dcfbe7c`.
  - `arbareto-0.1.1-hunspell-source.tar.gz`: 2,211,102, `e79485371c4724c7d67d9c96642bc38e307e3faadde1ae03d41b7a6eedec5d91`.
  - `arbareto-0.1.1-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `a56d4970222f2e19996597cbb881a84f17dca7ebe9a4d808c3f4f8e50cdf60b5`.
- The three lines that "Make the release files" printed equal the artifact hashes.
- From the orchestrator's run summary: `publish` was skipped, `sums.ts verify` on the artifact exit 0, and the archive content equals both pins.
- `OBSERVATION T040: run 43412691765 at d1793e1a; "Install the Tauri CLI" pass, 2 s; "Install Rust and check the tools" pass, 16 s; cargo tauri --version prints tauri-cli 2.12.0; no cargo install; build job 9 min 23 s by the log, against 16 min 50 s in v0.1.0 dry run 2`

### v0.1.1 Sandbox runs (2026-11-13, reference host)

- Source: `drive.log` and `out\log.txt` of each run folder in local scratch.
- Host for all runs: Windows 11 x64 build 26300.9974, WebView2 157.0.4341.46, Git 2.56.0.windows.2. The OS build inside the Sandbox is 26100.9974.
- The Sandbox WebView2 is registered (`pv=156.0.4314.50`), but its runtime folder is absent. The scripts map the host runtime read-only, as in the T030 record.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- T030 on the dry-run installer (`1bc35716…6dcfbe7c`), networking off: 14 of 14 checks pass, driver exit 0.
  - Install `/S` as the administrator Sandbox user: exit 0, no `consent.exe` process.
  - About: `Build: 0.1.1 d1793e1a6b1eb4b7a61212fc6774b089fc8bbadc` and `Preview`, without `-dirty`. The start page shows the preview sentence.
  - HKCU: `DisplayName=Arbareto`, `DisplayVersion=0.1.1`, `Publisher=Ihor Lifanov`. No HKLM entry.
  - Both exes: CompanyName `Ihor Lifanov`, LegalCopyright `Copyright (c) 2026 Ihor Lifanov`.
  - Uninstall exit 0. Then the key, the folder, and the shortcut are absent.
- T030 on the release installer (`7e780229…8def631c`), networking off: 14 of 14 checks pass, driver exit 0. The checks are the same.
  - About: `Build: 0.1.1 a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f` and `Preview`, without `-dirty`.
  - Installed files: `arbareto.exe` 17577984 bytes `f34c684a9b494157339cac2d801b838c7622c38b208f0daf44ebb225f3cfde42`.
  - `arbareto-git.exe` 116971008 bytes `49cf909f71aa0029d0983d6d508cea8fc1868c15fcb45d02c8b06a78acd7da25`.
  - `uninstall.exe` 79264 bytes `81f76be1f2a507a6ba3a9209482eb886d8870d35c0d6686a0a53193e428e0987`.
  - `arbareto-git.exe` and `uninstall.exe` are equal in both installers. `arbareto.exe` of the dry run differs (`15b28bbe…d4492549`).
- T039 run 1 on the dry-run installer: exit 1. It reported 54 checks, and the failed list held CIM property names.
  - Cause: a script defect, not an app fault. PowerShell variable names ignore case.
  - So the process loop variable `$c` replaced the check table `$C`. Every check up to `edge-command-form` passed before that loop.
  - Fix: the script names the table `$Checks` and the loop variables `$proc`, `$wantKey`, and `$tgKey`.
- T039 run 2 on the dry-run installer, networking on: 34 of 34 checks pass, driver exit 0.
  - The app runs as `arbstd`. About shows `Build: 0.1.1 d1793e1a6b1eb4b7a61212fc6774b089fc8bbadc`.
  - Both button URLs are equal. The tag source gives HTTP 200.
  - The Hunspell URL gives HTTP 404, because no v0.1.1 release existed yet. This is the red control of the HTTP check.
- Run 2 had a weak About check. Windows PowerShell 5.1 `ConvertFrom-Json` emits a JSON array as one object.
  - So the script held all About paragraphs as one array element. One `ABOUT-P` line held all paragraphs.
  - The `-dirty` check then tested array membership, not a substring.
  - Fix for the release run: `ForEach-Object` unrolls the array into one string per paragraph. The script logs the paragraph count.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, driver exit 0.
  - `arbstd`: no Administrators SID in `whoami /groups`. The label is `Medium Mandatory Level` (S-1-16-8192). `IsInRole(Administrators)` is false.
  - As `arbstd`: install exit 0. The HKCU key holds `DisplayVersion=0.1.1` and `Publisher=Ihor Lifanov`. 0 HKLM uninstall entries.
  - `GetOwner` of the app process gives `arbstd`. The `https` UserChoice ProgId is absent.
  - About shows 11 paragraphs, each on its own `ABOUT-P` line. Each expected paragraph occurs exactly once.
  - The expected paragraphs: `Build: 0.1.1 a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f`, `Preview`, `Copyright (c) 2026 Ihor Lifanov`, and `Arbareto by Ihor Lifanov`.
  - Also `Corresponding Source: https://github.com/auric/arbareto at commit a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f` and `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.1)`.
  - No paragraph holds `-dirty`. "Unqualified platform" does not show.
  - The `HKCR\MSEdgeHTM` open command has the form `--single-argument %1`.
  - "Source at this commit": a new Edge process starts. Its parent is the app, and its owner is `arbstd`.
  - Its URL equals `https://github.com/auric/arbareto/tree/a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f`. No alert shows. HTTP 200 without credentials.
  - "Hunspell source": a new Edge process starts, owner `arbstd`, parent the app.
  - Its URL equals `https://github.com/auric/arbareto/releases/download/v0.1.1/arbareto-0.1.1-hunspell-source.tar.gz`. No alert shows. HTTP 200 without credentials.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0. Then the key, the folder, and the shortcut are absent.
- This run closes two T033 Low findings: the app start as a standard user, and the About button open path.
- `OBSERVATION T030 v0.1.1: dry-run installer 1bc35716…6dcfbe7c and release installer 7e780229…8def631c, 14 of 14 checks each; About Build: 0.1.1 with d1793e1a and a90e7ef9, Preview; HKCU entry only; uninstall exit 0, key, folder, and shortcut absent`
- `OBSERVATION T039: 7e78022920eb9d2b734bf4bcb8643a161c6d1760b931cf6c3fd9b6b28def631c; arbstd Users only, Medium; app owner arbstd; About Build: 0.1.1 a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f, Preview; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; no alert; uninstall exit 0`
- The SC-002 rewording of T039 is in commit a90e7ef9. The release record below measures both SC-002 sentences.

### v0.1.1 release (2026-11-13, GitHub, tag commit a90e7ef9)

- Source: the release facts and logs in local scratch.
- The annotated tag `v0.1.1` (tag object 5749a197df80431b0632fed4755bcfc380bb52fa) points to a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f. a90e7ef9 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/43417400302, attempt 1, created 11:28:56Z, conclusion success.
- `build`: 11:29:00Z to 11:38:18Z, success, 9 min 18 s.
- Build tools: image `win25-vs2026` 20261103.298.1, rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11, MSVC toolset 14.51.36231, Windows SDK 10.0.26100.0 (link probe). The log holds no `cargo install` line.
- Approval: the approvals API gives `approved`, user `auric`, environment `release`. The API holds no approval time.
- Deployment 7764250913 statuses: waiting 11:38:20Z, queued 11:39:00Z, in_progress 11:39:03Z, success 11:39:28Z. The record takes the queued time as the approval time.
- `publish`: 11:39:02Z to 11:39:27Z, success.
- SC-006: approval to publish takes 24 s (11:39:00Z to 11:39:24Z, budget 15 min). The build takes 9 min 18 s (budget 90 min).
- Release "Arbareto Preview v0.1.1": prerelease, immutable, not a draft, published 2026-11-13T11:39:24Z, four files.
- `releases/latest` gives HTTP 404. So the release is not latest.
- The release body holds the `--signer-workflow` command (line 63) and "Unsigned builds do not run when Smart App Control is on." (line 46).
- Four files, downloaded without a token. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.1_x64-setup.exe` 46604110 bytes `7e78022920eb9d2b734bf4bcb8643a161c6d1760b931cf6c3fd9b6b28def631c`.
  - `arbareto-0.1.1-hunspell-source.tar.gz` 2211093 bytes `676735572f661f255abcd6c2b6d9a4dd936314698d1b607a86b941e54de3551e`.
  - `arbareto-0.1.1-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `44db2235a892c8191a603057a6a2bf1c7cefd41d2882fe520ca7cb5165e2b5d6`.
- `sums.ts verify` on the downloads exit 0.
- SC-002, first sentence: `sha256sum --ignore-missing --check SHA256SUMS.txt` exit 0, with 3 OK lines.
- `gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0 for each of the four files.
- The JSON output names the signer `release.yml@refs/tags/v0.1.1` and the source digest a90e7ef9 for each file.
- SC-002, second sentence: the `SHA256SUMS.txt` attestation check exit 0.
- The notices file is byte-equal to the v0.1.0 notices file (`00971cc0…`). So its attestation JSON holds two attestations.
- The second attestation has the signer `release.yml@refs/tags/v0.1.0` and the source digest 7545e5b8.
- Controls, each exit 1:
  - An installer copy with byte 1001 changed: HTTP 404, no attestation for that digest.
  - The real installer with `--signer-workflow auric/arbareto/.github/workflows/other.yml`: verification fails.
- Upload refusal: not run for v0.1.1. The v0.1.0 record holds the HTTP 422 refusal.
- T038 runtime facts from the `publish` job log (373 lines):
  - Six `RELEASE_CHECK` hits occur, all in the echoed script source. No step emitted a `RELEASE_CHECK` line.
  - The log prints the env of each step. `GH_TOKEN: ***` occurs once, in the step "Publish the release".
- SC-007, without sign-in: `https://github.com/auric/arbareto/tree/a90e7ef9f7ac16bfd9d79d91c9cbe0e0fbc2f30f` HTTP 200.
- SC-007: `https://github.com/auric/arbareto/releases/download/v0.1.1/arbareto-0.1.1-hunspell-source.tar.gz` HTTP 200.
- The About buttons open these URLs. See "v0.1.1 Sandbox runs (2026-11-13, reference host)".
- The Sandbox install of the downloaded installer passes as T030. See the same section.
- The user approved the README update on 2026-11-13. README.md Status and Download now name v0.1.1.
- `OBSERVATION v0.1.1 release: v0.1.1 at a90e7ef9 (tag object 5749a197), prerelease, immutable, not latest, four files; build 9 min 18 s, approval to publish 24 s; downloads equal API digests; sums verify exit 0, 3 OK lines; attestation exit 0 for each file with the release.yml signer, exit 1 for a changed byte and for other.yml; notices file carries two attestations; GH_TOKEN only in "Publish the release"; both About URLs HTTP 200 signed out; upload refusal not run`

### v0.1.2 full run f014 (2026-11-15 to 2026-11-16)

- Source: the driver logs in local scratch `f014-full`. The full values are in 001 research.md "v0.1.2 full run f014, 2026-11-15 to 2026-11-16".
- Code: `2d109fff` on branch `v0.1.2-rc`. Installer SHA-256 `065fedd6…`. The installed `arbareto.exe` equals the patched build (`478ac4cc…`).
- Every step exit 0. Each of the 40 steps with an `ORIGIN` count printed `bad=0`.
- `bun run test:all`: 10,384 pass, 0 fail, 56 skip.
- s6 `bun test ./tests/gate`: 175 pass, 0 fail.
- The case "T164 (10) at 225%" of `submodule-tree-packaged.test.ts` skipped: `missing capability text-scale-225`. A skip never counts as a pass.
- On 2026-11-16, the user accepted f014 as the v0.1.2 release evidence. The user also accepted the T164 225% skip for v0.1.2. T164 targets v0.1.3.
- `OBSERVATION v0.1.2 full run: 2d109fff, every step exit 0, ORIGIN bad 0, test:all 10,384 pass 0 fail 56 skip, gate 175 pass, installed exe equals the patched build, T164 225% skip accepted for v0.1.2 (target v0.1.3)`

### v0.1.2 pre-tag verification (2026-11-16, merge 08a096e8)

- Source: the check logs in local scratch (`v012-r3r4`, `v012-r5`, `analyze-03db3015`) and read-only Git commands.
- Commits 67b520df and 4d3b066c tick 19 tasks in 001, 002, 003, 004, 005, 008, and 011. They cite f014 and its controls.
- Commit 014d2b1b fixes the analyze findings. Merge c83d5f67 is the candidate head of `v0.1.2-rc`.
- The analyze recheck of `03db3015..c83d5f67` (`recheck-c83d5f67.md`) found 5 new LOW findings. It found no new CRITICAL, HIGH, or MEDIUM finding.
- The commit of these records fixes the 5 LOW findings in the specs.
- Still open: the 28-word D19 lead sentence of 005 plan.md and the copied 52-word tick rule.
- Also open: the 005 tasks.md T124 wording and the "(provisional)" comment in `tests/windows/inspection-perf.test.ts`.
- Merge 08a096e8 (08a096e8c78ee288a7445e9d72640734f0a68544) joins origin/main daafd403 and c83d5f67 in one merge commit.
- The merge tree (2163092b) equals the tree of c83d5f67.
- `git diff --quiet 2d109fff 08a096e8 -- . ':!specs'` exit 0. So the merge holds the f014 code.
- Post-merge check at 08a096e8, porcelain empty at the start:
  - `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
  - `tests/contracts/groups.test.ts`: 1 pass, 0 fail.
  - `bun scripts/release/check.ts --mode dry-run --signing off` exit 0.
  - The release tests (`release-pins`, `release-workflow`, `release-files`, and `tests/git/release-check`): 79 pass, 0 fail, exit 0.
  - The `ORIGIN` lines name the checkout under test. Porcelain printed 0 lines at the end.
- The release-date commit deb54088 on top of 08a096e8 changes only `CHANGELOG.md`. The heading becomes `## [0.1.2] - 2026-11-16`.
- So the tag builds the code of 08a096e8. Only the CHANGELOG date line differs.
- The user approved the 10 CHANGELOG bullets as written and the release date.
- From the orchestrator's run summary: main moved from daafd403 to deb54088. `check.ts --mode release` at the tag exit 0.
- GitHub settings read-back, 2026-11-16 10:37:02Z to 10:37:14Z, each command exit 0:
  - An unauthenticated `GET https://api.github.com/repos/auric/arbareto` gives `"private": false`.
  - `environments/release`: required reviewer `auric`, `can_admins_bypass` false, custom branch policies. The JSON is byte-equal to the v0.1.1 read-back.
  - Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
  - `immutable-releases`: `enabled` true.
  - `actions/variables`: none. So `ARBARETO_SIGNING` is absent, and signing stays off.
  - The release list holds only `v0.1.1` and `v0.1.0`. The remote has no tag `v0.1.2` and no branch `v0.1.2`, `v0.1.2-rc`, or `release-dry-run`.
  - `main` on the remote is daafd403.
- `OBSERVATION v0.1.2 pre-tag: 19 ticks; analyze 0 CRITICAL 0 HIGH; 08a096e8 tree equals c83d5f67; no change outside specs/ from 2d109fff; post-merge check exit 0, release tests 79 pass 0 fail; deb54088 changes only the CHANGELOG date line; settings read-back as v0.1.1; no v0.1.2 release or tag before the tag push`

### T026 Local rehearsal of the build job, fifth run (2026-11-16, clean clone at 08a096e8)

- Source: the driver summary in local scratch `v012-t026`. The clone HEAD is 08a096e8c78ee288a7445e9d72640734f0a68544, and `package.json` holds version 0.1.2.
- Exit 0: c0 to c11. Step times: install 1.5 min, `package:preview:exes` 3.5 min, `package:preview:bundle` 1.3 min.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.2_x64-setup.exe` 46606794 bytes `d843eabd1e50f8b32b3a13fd527f882a421bd6f4dc52be68796908db6a0e10ee`.
  - `arbareto-0.1.2-hunspell-source.tar.gz` 2211102 bytes `bdb1f39d8ee0c787cdc571d0b9d31a576f8a608c12c3c40dbb5645e5b7416b9a`.
  - `arbareto-0.1.2-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `82b9d87f223407c2db61b810d7d53b30025f21a47cc929b63e2a5141a86f8325`.
- c9 `sums.ts verify` exit 0. The release notes file has 3815 bytes, `d35aa94ee951c6950e0526bb16be96ba04d6a752a3e1c0ae1dda2a38716a0893`.
- Archive content check by the T029 method:
  - Top entries `hunspell`, `hunspell-wasm`, and `SOURCE.txt`. `SOURCE.txt` is equal.
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files in the tree and on disk, 1 symlink, 0 missing, 0 extra, 0 different.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files, 0 symlinks, 0 missing, 0 extra, 0 different.
  - NTFS cannot show the executable mode, so the 11 executable entries of `hunspell` were not checked for mode.
- `git status --porcelain` printed nothing after the install, after Q2, after the m1 restore, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1.
  - m4 fails "every uses: names a full 40-hex commit ID".
  - m5 fails "build runs on windows-2025 with exactly contents: read and actions: read, and no environment".
  - m6 fails "an extra file gives RELEASE_SUMS extra".
  - m7 gives 79 pass, 0 fail. m8 and m9 exit 0. The `ORIGIN` lines of m4 to m7 name the clone.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`, `tauri-cli 2.12.0`.
- `OBSERVATION T026: 08a096e8 every Q2 step exit 0; four files; sums verify exit 0; archive content equals both pins; porcelain empty; m1 to m6 exit 1, m7 to m9 green`

### v0.1.2 release dry run (2026-11-16, GitHub, build commit 08a096e8)

- Run: https://github.com/auric/arbareto/actions/runs/43853561064. The run head is 08a096e8c78ee288a7445e9d72640734f0a68544.
- Source: the run summary, the job log, and the `release-files` artifact in local scratch `v012-dryrun`.
- Job `build` succeeded, 10:58:27Z to 11:05:47Z, 7 min 20 s. The v0.1.1 dry run took 9 min 23 s. `publish` was skipped.
- Image `windows-2025-vs2026` 20261103.298.1 (`ImageOS win25-vs2026`).
- Tools: rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11. MSVC toolset 14.51.36231 (Visual Studio 18 Enterprise), Windows SDK 10.0.26100.0. They equal the v0.1.1 tools.
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.2_x64-setup.exe`: 46,601,663, `ce3814d3b1db708f3a362e5fb5a0c03ef7eb8a5c471c8eaa10607c201e1a92f5`.
  - `arbareto-0.1.2-hunspell-source.tar.gz`: 2,211,099, `811ca3c793539a1e4332bd1b78bf91381c405ea620630a14a4e14250ca47757b`.
  - `arbareto-0.1.2-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `5fb33f6b4a76fa5bc85ed3423f9e9fc285528d12bc5dffe9a7c1c097a52629d1`.
- `sums.ts verify` on the artifact exit 0. The archive content equals both pins.
- The installer and the archive bytes differ from the T026 rehearsal. The archive content is equal by the tree compare.
- `OBSERVATION v0.1.2 dry run: run 43853561064 at 08a096e8; build 7 min 20 s; publish skipped; four files; sums verify exit 0; archive content equals both pins; tools equal v0.1.1`

### v0.1.2 Sandbox runs (2026-11-16, reference host)

- Source: `drive.log` of the run folders `v012-t030-dry` and `v012-t039-dry`, and `t030-run.log` and `t039-run.log` of `v012-release`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- T030 on the dry-run installer (`ce3814d3…`): 14 of 14 checks pass, driver exit 0.
  - HKCU: `DisplayName=Arbareto`, `DisplayVersion=0.1.2`, `Publisher=Ihor Lifanov`.
  - About: `Build: 0.1.2 08a096e8c78ee288a7445e9d72640734f0a68544` and `Preview`, 11 paragraphs.
- T039 on the dry-run installer, networking on: 34 of 34 checks pass on the first run, driver exit 0.
  - The About build line and the `(release 0.1.2)` Hunspell line are equal. The tag source gives HTTP 200.
  - The Hunspell URL gives HTTP 404, because no v0.1.2 release existed yet. This is the red control of the HTTP check.
- T030 on the release installer (`4e484691…`): 14 of 14 checks pass, driver exit 0.
  - Install exit 0. About: `Build: 0.1.2 deb540883378f1cfb82f45d9873a308713c625c6` and `Preview`. Uninstall exit 0.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, driver exit 0.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit deb540883378f1cfb82f45d9873a308713c625c6`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.2)`.
  - "Source at this commit": a new Edge process starts, owner `arbstd`, parent the app.
  - Its URL equals `https://github.com/auric/arbareto/tree/deb540883378f1cfb82f45d9873a308713c625c6`. HTTP 200.
  - "Hunspell source": a new Edge process starts, owner `arbstd`, parent the app.
  - Its URL equals `https://github.com/auric/arbareto/releases/download/v0.1.2/arbareto-0.1.2-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0.
- `OBSERVATION T030 v0.1.2: dry-run installer ce3814d3… and release installer 4e484691…, 14 of 14 checks each; About Build: 0.1.2 with 08a096e8 and deb54088, Preview; DisplayVersion 0.1.2; uninstall exit 0`
- `OBSERVATION T039 v0.1.2: 4e4846914bcc47aa153acd02099144adf7e268f64517b6896cb7fd6fde1df1a5; 34 of 34; app and Edge owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### v0.1.2 release (2026-11-16, GitHub, tag commit deb54088)

- Source: the release facts and logs in local scratch `v012-release`.
- The annotated tag `v0.1.2` (tag object afed9a8fccfd4fc1d9007b08c5e55728dba28d4f, message "Arbareto Preview v0.1.2") points to deb540883378f1cfb82f45d9873a308713c625c6.
- deb54088 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/43855930867, attempt 1, created 11:14:05Z, conclusion success.
- `build`: 11:14:08Z to 11:22:39Z, success, 8 min 31 s (budget 90 min).
- Approval: the approvals API gives `approved`, user `auric`, environment `release`. The API holds no approval time.
- Deployment 7822575160 (`dep.txt`) statuses: waiting 11:22:41Z, queued 11:23:23Z. The record takes the queued time as the approval time.
- No file in local scratch holds the two status times. They come from the orchestrator's read of the deployment statuses.
- `publish`: 11:23:24Z to 11:23:59Z, success (`run.json`).
- SC-006: approval to publish takes 32 s (11:23:23Z to 11:23:55Z, budget 15 min). The build takes 8 min 31 s (budget 90 min).
- Release "Arbareto Preview v0.1.2": prerelease, immutable, not a draft, published 2026-11-16T11:23:55Z, four files.
- `releases/latest` gives HTTP 404. So the release is not latest.
- The release body holds the `--signer-workflow` command (line 60). It also holds "Unsigned builds do not run when Smart App Control is on." (line 43).
- Four files, downloaded. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.2_x64-setup.exe` 46601235 bytes `4e4846914bcc47aa153acd02099144adf7e268f64517b6896cb7fd6fde1df1a5`.
  - `arbareto-0.1.2-hunspell-source.tar.gz` 2211100 bytes `96b555f6654003978b2fb708dff2adbe70520d350009857c499cc1e7c030860e`.
  - `arbareto-0.1.2-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `2a04726b5ca3755381b9ceabafccb5fdf78e69894c0e48410d13bbbc3ed18588`.
- `sums.ts verify` on the downloads exit 0, run from the checkout at deb54088.
- SC-002, first sentence: `sha256sum --ignore-missing --check SHA256SUMS.txt` in `dl` exit 0, with 3 OK lines.
- The 3 OK lines name the installer, the Hunspell archive, and the notices file.
- `gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0 for each of the four files.
- Its JSON output is in `attj-*.json`. The `att-*.log` files are empty.
- The JSON output names the signer `release.yml@refs/tags/v0.1.2` and the source digest deb54088 for each file.
- SC-002, second sentence: the `SHA256SUMS.txt` attestation check exit 0.
- The notices file is byte-equal to the v0.1.1 and v0.1.0 notices files (`00971cc0…`). So its attestation JSON holds three attestations.
- The other two attestations have the signers `release.yml@refs/tags/v0.1.1` (source digest a90e7ef9) and `release.yml@refs/tags/v0.1.0` (source digest 7545e5b8).
- Attestation controls (`ctl1.log`, `ctl2.log`), each exit 1:
  - An installer copy with byte 1001 changed (XOR 0xFF): HTTP 404, no attestation for that digest.
  - The real installer with `--signer-workflow auric/arbareto/.github/workflows/other.yml`: verification fails.
- Upload refusal: not run for v0.1.2 (user decision). The v0.1.0 record holds the HTTP 422 refusal.
- The `publish` job log has 373 lines. Its six `RELEASE_CHECK` hits are all in the echoed script source. `GH_TOKEN: ***` occurs once, in the step "Publish the release".
- SC-007: the T039 release run gives HTTP 200 for `https://github.com/auric/arbareto/tree/deb540883378f1cfb82f45d9873a308713c625c6`.
- SC-007: the same run gives HTTP 200 for `https://github.com/auric/arbareto/releases/download/v0.1.2/arbareto-0.1.2-hunspell-source.tar.gz`.
- The About buttons open these URLs. See "v0.1.2 Sandbox runs (2026-11-16, reference host)".
- The Sandbox install of the downloaded installer passes as T030. See the same section.
- The user approved the README update on 2026-11-16. README.md Status and Download now name v0.1.2.
- `OBSERVATION v0.1.2 release: v0.1.2 at deb54088 (tag object afed9a8f), prerelease, immutable, not latest, four files; build 8 min 31 s, approval to publish 32 s; downloads equal API digests; sums verify exit 0, 3 OK lines; attestation exit 0 for each file with the release.yml signer, exit 1 for a changed byte and for other.yml; notices file carries three attestations; GH_TOKEN only in "Publish the release"; both About URLs HTTP 200; upload refusal not run`

### v0.1.3 records (2026-11-17 to 2026-11-18)

- Source: the driver logs in local scratch `f015-full`, the rerun logs in `v013-rerun`, and the control log in `v013-final`.
- User decision of 2026-11-17: the v0.1.3 release evidence is the full run f015 plus targeted reruns on its build.

#### Build identity

- Code: `e2fa367a` (e2fa367ae0e1085e5e1d100470892da7fef6102b) on branch `v0.1.3`, version 0.1.3. Porcelain was empty at the start.
- f015 built `Arbareto_0.1.3_x64-setup.exe` with SHA-256 `08706d55736f3beae6c2a600f32ca61ef34fce7756b521e8c879d17bb4069180`.
- The exe after the NSIS marker patch has SHA-256 `9ed79992f96240b6e6dd5b530e251017b5661090fdab7168eafebdbd12ec5d49`. The raw exe has `5683e0fe…`.
- The installed `arbareto.exe` equals the patched build, before and after the f015 install.
- The installed `arbareto-git.exe` has SHA-256 `737c6c18882ab362a7dc08a8444d962c144250260b041aaae8fa03d055ccfaf9`. It equals the service binary of the checkout.
- An earlier package in local scratch `v013-final` has the installer SHA-256 `9e09eeb136bc3f875ce7bdb09ac907d75127f9badf3bc5a354d3bedd982319e9`.
- The exe installed before f015 already had SHA-256 `9ed79992…`. The f015 driver names it the e2fa367a candidate.
- The two installer files differ in their bytes. f015 installed its own installer `08706d55…`.
- OS: Windows NT 10.0.26300.0, UBR 9974, x64. Git 2.56.0.windows.2, WebView2 157.0.4341.46, Bun 1.4.4, rustc and cargo 1.99.0.
- WSL: `Ubuntu-26.04` with Git 2.55.0.
- The calibration hash log reads both installed hashes during run 1 and after run 5. They were equal.
- Each rerun log prints the installed exe `9ed79992…`.

#### f015 steps

- Time: 2026-11-17 12:49 to 2026-11-18 04:01, local time. 42 steps exit 0, and 4 steps exit 1.
- Each of the 40 steps with an `ORIGIN` count printed `bad=0`.
- `bun run test:all`: 10,501 tests, 10,445 pass, 56 skip, 0 fail. The counts come from the JUnit reports `parallel.xml` and `serial.xml`.
- The driver count 1,049 of `s4-test-all` covers only the serial part.
- `cargo test --locked`: 672 passed, 0 failed, 16 ignored. s6 `bun test ./tests/gate`: 175 pass, 0 fail.
- `s5-history-git-memory` ran 0 tests: 2 skip, capability `history-fixture-h1m`. `s5-no-network` ran 0 tests: 1 skip, capability `live-input`. These steps prove nothing.
- The 33 `s5` steps cover every file of `tests/windows`.
- The f015 driver adds `ARBARETO_TREE_SHOTS_DIR` for the submodule tree step to the f014 driver (`driver.diff`).

  | # | Step | Exit | Pass | Fail | Minutes |
  | --- | --- | --- | --- | --- | --- |
  | 1 | `s0a-install` | 0 | - | - | 0.0 |
  | 2 | `s0b-build` | 0 | - | - | 0.1 |
  | 3 | `s0c-typecheck` | 0 | - | - | 0.1 |
  | 4 | `s0d-schemas` | 0 | - | - | 0.0 |
  | 5 | `s0e-cargo-test` | 0 | 672 | 0 | 2.5 |
  | 6 | `s4-test-all` | 0 | 10,445 | 0 | 308.3 |
  | 7 | `s4w-workbench-wsl-facts` | 0 | 27 | 0 | 5.2 |
  | 8 | `s4w-workbench-wsl-branches` | 0 | 12 | 0 | 11.8 |
  | 9 | `s4w-workbench-wsl-staging` | 0 | 12 | 0 | 9.2 |
  | 10 | `s4w-workbench-wsl-settings` | 0 | 14 | 0 | 12.3 |
  | 11 | `s1-package` | 0 | - | - | 3.3 |
  | 12 | `s2-install` | 0 | - | - | 0.1 |
  | 13 | `s5-capture` | 0 | 17 | 0 | 0.0 |
  | 14 | `s5-cdp` | 0 | 14 | 0 | 0.1 |
  | 15 | `s5-commit-menu-packaged` | 0 | 5 | 0 | 0.8 |
  | 16 | `s5-commit-menu-perf` | 1 | 7 | 1 | 49.7 |
  | 17 | `s5-contrast` | 0 | 16 | 0 | 0.0 |
  | 18 | `s5-delete-facts` | 0 | 3 | 0 | 0.0 |
  | 19 | `s5-external-change` | 0 | 10 | 0 | 0.4 |
  | 20 | `s5-history-git-memory` | 0 | 0 | 0 | 0.0 |
  | 21 | `s5-inject` | 0 | 8 | 0 | 0.0 |
  | 22 | `s5-inspection-packaged` | 0 | 11 | 0 | 2.8 |
  | 23 | `s5-inspection-perf` | 1 | 9 | 1 | 14.5 |
  | 24 | `s5-installed-app` | 0 | 14 | 0 | 0.2 |
  | 25 | `s5-keys-cdp` | 0 | 7 | 0 | 0.1 |
  | 26 | `s5-native-facts` | 0 | 4 | 0 | 0.3 |
  | 27 | `s5-no-network` | 0 | 0 | 0 | 0.0 |
  | 28 | `s5-perf-fixtures` | 0 | 10 | 0 | 5.6 |
  | 29 | `s5-process-poller` | 0 | 4 | 0 | 0.0 |
  | 30 | `s5-ratio` | 0 | 29 | 0 | 0.0 |
  | 31 | `s5-remote-delete-packaged` | 0 | 7 | 0 | 1.2 |
  | 32 | `s5-remote-delete-perf` | 0 | 7 | 0 | 13.5 |
  | 33 | `s5-revert-facts` | 0 | 12 | 0 | 0.2 |
  | 34 | `s5-revert-packaged` | 0 | 7 | 0 | 1.3 |
  | 35 | `s5-revert-perf` | 1 | 5 | 1 | 135.1 |
  | 36 | `s5-service-hardening` | 0 | 2 | 0 | 0.0 |
  | 37 | `s5-spelling-packaged` | 0 | 6 | 0 | 0.7 |
  | 38 | `s5-spelling-perf` | 0 | 89 | 0 | 115.8 |
  | 39 | `s5-submodule-perf-fixture` | 0 | 1 | 0 | 0.1 |
  | 40 | `s5-submodule-tree-packaged` | 1 | 15 | 1 | 62.9 |
  | 41 | `s5-submodule-update-packaged` | 0 | 5 | 0 | 105.3 |
  | 42 | `s5-sync-packaged` | 0 | 1 | 0 | 0.0 |
  | 43 | `s5-sync-perf` | 0 | 5 | 0 | 0.0 |
  | 44 | `s5-uia` | 0 | 12 | 0 | 0.3 |
  | 45 | `s5-workbench-packaged` | 0 | 8 | 0 | 1.4 |
  | 46 | `s6-gate` | 0 | 175 | 0 | 3.3 |

- Rows 5 and 6 give the cargo and JUnit counts. The driver printed `-` and 1,049 there.

#### f015 red steps

- `s5-commit-menu-perf`: the SC-010d case on M failed in the test restore, not at a budget.
  - `copyfile` of the saved index over `.git/index` gave `EUNKNOWN` (errno -4094) at `commit-menu-perf.test.ts:879`.
  - Commit 21ce63e7 names the cause. The app's 1 s poll can start `git status`, which maps `.git/index`.
  - The fix is test-only: 21ce63e7 and 9a88708d. Rerun R1 passed (010 research.md R7 "v0.1.3 test fixes").
  - User decision of 2026-11-17: a targeted rerun on the f015 build counts for this step.
- `s5-inspection-perf`: Q6 SC-002 grew 475.7 MiB, above the bound of 427 MiB. The other 9 cases passed.
  - The user rule of 2026-11-17 sets the bound by calibration. The 2026-11-18 data gave 576 MiB.
  - Record: 005 research.md "SC-002 calibration". Rerun R2 passed at 576 MiB.
- `s5-revert-perf`: the 10,000-file case failed only on `first`. The other 5 cases passed.
  - Run 0 kept 98.2 MiB 30 s after its end. The budget is 80 MiB. Its peak was 297.0 MiB (budget 400 MiB).
  - Later runs: peak max 186.8 MiB (budget 320 MiB), retained max 19.6 MiB (budget 32 MiB).
  - Cancel to the outcome: median 2,875.6 ms, max 2,908.8 ms. The budget is 5,000 ms for each run.
  - User decision of 2026-11-17: rerun the case. The first-run baseline window gets its fix in v0.1.4 (008 T089).
- `s5-submodule-tree-packaged`: 15 pass, 1 skip, 1 fail. The fail is the fixture cleanup hook, not a case.
  - The hook timed out after 121.1 s. Its limit was 120 s.
  - The skip is "T164 (10) at 225%", capability `text-scale-225`.
  - Commit 704581b2 sets the cleanup limit to 600 s and logs the removal time.
  - User decision of 2026-11-18: the step counts with its 15 passing tests. The coming 225% session proves the cleanup fix.

#### Targeted reruns (2026-11-18)

- Source: local scratch `v013-rerun/R`. The checkout head was 9a88708d (9a88708d879ec9758be79e885e876d5675c85900).
- `git diff e2fa367a 9a88708d -- src src-tauri scripts package.json bun.lock` is empty. So the product code equals f015.
- The tests differ in three files: `tests/git/fixture-root.ts`, `tests/windows/commit-menu-perf.test.ts`, and `tests/windows/inspection-perf.test.ts`.
- Every `ORIGIN` line names the checkout under test or the installed exe.
- R1-attempt1, `commit-menu-perf.test.ts` with the `git reset` restore of 21ce63e7: 4 pass, 1 fail, exit 1, 13.3 min.
  - The new precondition at `commit-menu-perf.test.ts:870` caught 11 staged paths in the M start index.
  - A reset to the tip loses these paths. So 9a88708d restores the start index through `write-tree` and `read-tree`.
- R1, `commit-menu-perf.test.ts`: 8 pass, 0 fail, exit 0, 50.3 min.
- R2, `inspection-perf.test.ts`: 10 pass, 1 skip, 0 fail, exit 0, 13.7 min.
  - SC-002: growth 232.7 MiB, bound 576 MiB, 100,000 files shown.
  - The skip is the T061 capture case, capability `live-input`.
- R3, `revert-perf.test.ts`, only the 10,000-file limit case: 1 pass, 0 fail, exit 0, 60.4 min.
  - Run 0: peak growth 254.5 MiB (budget 400 MiB), retained 30.3 MiB (budget 80 MiB).
  - Later runs: peak max 167.8 MiB (budget 320 MiB), retained max 26.7 MiB (budget 32 MiB).
  - Cancel to the outcome: median 2,820.9 ms, min 2,792.5 ms, max 2,858.8 ms. The budget is 5,000 ms.
  - Cancel to "Checking the result…": median 161.9 ms (budget 1,000 ms).
  - Revert all unstaged changes of 10,000 files: median 212,513.4 ms (budget 330,000 ms).

#### SC-002 calibration

- The full record is 005 research.md "SC-002 calibration". Five Q6 runs on the f015 build gave these peak growths in MiB.
- Runs 1 to 5: 435.7, 511.7, 463.7, 506.9, and 285.7. Runs 1 to 4 failed the old 427 MiB bound.
- The bound is 511.7 + 64 MiB, rounded up: 576 MiB (commit 569ed80f).
- Only R2 asserts the 576 MiB bound.

#### Control of the 5 s Cancel budget

- Source: local scratch `v013-final/control.log`, 2026-11-17, installed exe `9ed79992…`.
- The control ran the 10,000-file case of `revert-perf.test.ts` from another local worktree. That test file kept the 1,000 ms outcome budget.
- Its `ORIGIN` lines name that worktree, not the f015 checkout.
- Cancel to the outcome: 10 runs, median 2,959.1 ms, min 2,931.4 ms, max 2,981.4 ms.
- The assert gave `outcome: false`, and every other field was true. Result: 0 pass, 1 fail.
- So the outcome check turns red at 1 s. At 5 s, f015 and R3 pass on the same build.

#### CHANGELOG correction

- Commit 4fa74ed5 (2026-11-18) corrects the 0.1.3 CHANGELOG. It states only measured gains.
- It removes the bullet on less Git service memory for a commit with many files. The packaged runs show no measured drop.
- The progress bullet now names the lower memory peak of the window. It no longer names less CPU.

#### Ticks and reviewer findings

- Ticked: 001 T419, 008 T083 to T085, and 011 T026. Each feature research.md holds the record.
- Ticked on 2026-11-18 by a user decision: 004 T175 and T176, and 005 T104 and T115.
- The older-build rule of 004 and 005 blocked the f015 record alone. A same-tree record on `9a88708d` completes it.
- The records are in 004 research.md R34 and 005 research.md R17 (T104) and R18 (T115).
- `git diff --quiet e2fa367a <tick commit> -- src src-tauri tests scripts package.json bun.lock` exits 1. The three test files above differ.
- 004 T145 and T164, and 006 T041 and T060, wait for the 225% session.
- User decision of 2026-11-18: the reviewer findings ship as tested. Their fixes target v0.1.4.
- New v0.1.4 rows: 001 T420, 004 T177, 005 T127, and 008 T086 to T089.
- `OBSERVATION v0.1.3 full run f015: e2fa367a, installer 08706d55…, exe 9ed79992…; 42 of 46 steps exit 0; ORIGIN bad 0; test:all 10,445 pass 0 fail 56 skip; gate 175 pass; reruns R1 8/0, R2 10/0/1 (SC-002 232.7 of 576 MiB), R3 1/0 (Cancel outcome median 2,820.9 ms of 5 s)`

### v0.1.3 pre-tag verification (2026-11-21, merge 87e4ea16)

- Source: the check logs in local scratch (`v013-r3r4`, `v013-r5`), read-only Git commands, and the orchestrator's run summary.
- The ticks and the analyze fixes are in "v0.1.3 records" and commits 36b3bec0, 0177bcbd, 1c1d01a2, and 10a7cf5b.
- No scratch record holds a final analyze after 10a7cf5b. That analyze is not verified.
- Merge 87e4ea16 (87e4ea1665d1ca6280c033490ac3dbbca25fff35) joins origin/main a7405f8b and 10a7cf5b in one merge commit.
- The merge tree (72564ee5) equals the tree of 10a7cf5b.
- `git diff --quiet e2fa367a 87e4ea16 -- src src-tauri scripts package.json bun.lock` exit 0. So the merge holds the f015 product code.
- Outside `specs/`, the merge differs from e2fa367a only in `CHANGELOG.md` and three test files.
- The three test files are `tests/git/fixture-root.ts`, `commit-menu-perf.test.ts`, and `inspection-perf.test.ts`. The targeted reruns cover them.
- Post-merge check at 87e4ea16, porcelain empty at the start:
  - `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
  - `tests/contracts/groups.test.ts`: 1 pass, 0 fail.
  - `bun scripts/release/check.ts --mode dry-run --signing off` exit 0.
  - The release tests (`release-pins`, `release-workflow`, `release-files`, and `tests/git/release-check`): 79 pass, 0 fail, exit 0.
  - The `ORIGIN` lines name the checkout under test. Porcelain printed 0 lines at the end.
- The release-date commit ee676db5 on top of 87e4ea16 changes only `CHANGELOG.md`. The heading becomes `## [0.1.3] - 2026-11-21`.
- So the tag builds the code of 87e4ea16. Only the CHANGELOG date line differs.
- `notes.ts --version 0.1.3` exit 0. The release notes hold the 7 CHANGELOG bullets.
- From the orchestrator's run summary: main moved from a7405f8b to ee676db5. `check.ts --mode release` at the tag exit 0.
- GitHub settings read-back, 2026-11-21 00:28:23Z to 00:28:29Z, each command exit 0:
  - An unauthenticated `GET https://api.github.com/repos/auric/arbareto` gives `"private": false`.
  - `environments/release`: required reviewer `auric`, `can_admins_bypass` false. The JSON is byte-equal to the v0.1.2 read-back.
  - Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
  - `immutable-releases`: `enabled` true.
  - `actions/variables`: none. So `ARBARETO_SIGNING` is absent, and signing stays off.
  - The release list holds only `v0.1.2`, `v0.1.1`, and `v0.1.0`. The remote has no tag `v0.1.3`.
  - The remote has no branch `v0.1.3`, `v0.1.3-main`, or `release-dry-run`.
  - `main` on the remote is a7405f8b. The rulesets list holds one ruleset, `main`.
- `OBSERVATION v0.1.3 pre-tag: 87e4ea16 tree equals 10a7cf5b; product code equals e2fa367a; post-merge check exit 0, release tests 79 pass 0 fail; ee676db5 changes only the CHANGELOG date line; settings read-back as v0.1.2; no v0.1.3 release or tag before the tag push; final analyze after 10a7cf5b not verified`

### T026 Local rehearsal of the build job, sixth run (2026-11-21, clean clone at 87e4ea16)

- Source: the driver summary in local scratch `v013-t026`. The clone HEAD is 87e4ea1665d1ca6280c033490ac3dbbca25fff35, and `package.json` holds version 0.1.3.
- Exit 0: c0 to c11. Step times: install 1.3 min, `package:preview:exes` 3.5 min, `package:preview:bundle` 1.0 min.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.3_x64-setup.exe` 46607714 bytes `02e86294046864cae97ba4600d3bc9d0aab117bc55fdcdb359190f57c3aee273`.
  - `arbareto-0.1.3-hunspell-source.tar.gz` 2211105 bytes `7888d91c305f7410c87f4402c6847f0db464de962a99e28172f6d26350f49bc5`.
  - `arbareto-0.1.3-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `82944076a6648275b179b3da3585c7f8d1545f3ce1fe76554c4357c76af4ed0f`.
- c9 `sums.ts verify` exit 0. The release notes file has 2569 bytes, `5edff8888371636eddcb92823095e5a0dd29541af4b70b0b5ade73db077de6a1`.
- Archive content check by the T029 method:
  - Top entries `hunspell`, `hunspell-wasm`, and `SOURCE.txt`. `SOURCE.txt` is equal.
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files in the tree and on disk, 1 symlink, 0 missing, 0 extra, 0 different.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files, 0 symlinks, 0 missing, 0 extra, 0 different.
  - NTFS cannot show the executable mode, so the 11 executable entries of `hunspell` were not checked for mode.
- `git status --porcelain` printed nothing after the install, after Q2, after the m1 restore, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1.
  - m4 fails "every uses: names a full 40-hex commit ID".
  - m5 fails "build runs on windows-2025 with exactly contents: read and actions: read, and no environment".
  - m6 fails "an extra file gives RELEASE_SUMS extra".
  - m7 gives 79 pass, 0 fail. m8 and m9 exit 0. The `ORIGIN` lines of m4 to m7 name the clone.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`.
- `OBSERVATION T026: 87e4ea16 every Q2 step exit 0; four files; sums verify exit 0; archive content equals both pins; porcelain empty; m1 to m6 exit 1, m7 to m9 green`

### v0.1.3 release dry run (2026-11-21, GitHub, build commit 87e4ea16)

- Run: https://github.com/auric/arbareto/actions/runs/44845422832. The run head is 87e4ea1665d1ca6280c033490ac3dbbca25fff35.
- Source: the job log and the `release-files` artifact in local scratch `v013-dryrun`, and the orchestrator's run summary.
- Job `build` succeeded. The run took 9 min 21 s. The v0.1.2 dry run took 7 min 20 s. `publish` was skipped.
- Image `windows-2025-vs2026` 20261116.315.1 (`ImageOS win25-vs2026`). v0.1.2 used 20261103.298.1.
- Tools: rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11, Windows SDK 10.0.26100.0.
- MSVC toolset 14.52.37025 (Visual Studio 18 Enterprise). v0.1.2 used 14.51.36231. The other tools equal v0.1.2.
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.3_x64-setup.exe`: 46,619,746, `88a6844a2c5c125801cc14f5a5a40a21128b53530799fb73dd83f5e9a9a9a765`.
  - `arbareto-0.1.3-hunspell-source.tar.gz`: 2,211,110, `7cdb9f017da03661c91a563dd0a9c9bc76851a8fa0c0cc4b7ebe8e125fcf1335`.
  - `arbareto-0.1.3-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `55c4b8a3505a24575d306e51ca292561e317a7b808e4d3dee2dd890482a1b482`.
- `sums.ts verify` on the artifact exit 0. The archive content equals both pins.
- The installer and the archive bytes differ from the T026 rehearsal. The archive content is equal by the tree compare.
- After the T039 dry run, the branch `release-dry-run` was deleted. Its branch API read-back gives HTTP 404.
- `OBSERVATION v0.1.3 dry run: run 44845422832 at 87e4ea16; 9 min 21 s; publish skipped; four files; sums verify exit 0; archive content equals both pins; image 20261116.315.1, MSVC 14.52.37025`

### v0.1.3 Sandbox runs (2026-11-21, reference host)

- Source: `drive.log` of the run folders `v013-t030-dry`, `v013-t039-dry`, `v013-t030-rel`, and `v013-t039-rel`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- T030 on the dry-run installer (`88a6844a…`): 14 of 14 checks pass, driver exit 0.
  - HKCU: `DisplayName=Arbareto`, `DisplayVersion=0.1.3`, `Publisher=Ihor Lifanov`.
  - About: `Build: 0.1.3 87e4ea1665d1ca6280c033490ac3dbbca25fff35` and `Preview`.
- T039 on the dry-run installer, networking on: 34 of 34 checks pass, driver exit 0.
  - The About build line and the `(release 0.1.3)` Hunspell line are equal. The tag source gives HTTP 200.
  - The Hunspell URL gives HTTP 404, because no v0.1.3 release existed yet. This is the red control of the HTTP check.
- T030 on the release installer (`5448f6da…`): 14 of 14 checks pass, driver exit 0.
  - Install exit 0. `DisplayVersion=0.1.3`. About: `Build: 0.1.3 ee676db587375ae2a7a79ccbbf2e8ad87326cdf4` and `Preview`. Uninstall exit 0.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, driver exit 0.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit ee676db587375ae2a7a79ccbbf2e8ad87326cdf4`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.3)`.
  - "Source at this commit": a new Edge process starts, owner `arbstd`, parent the app.
  - Its URL equals `https://github.com/auric/arbareto/tree/ee676db587375ae2a7a79ccbbf2e8ad87326cdf4`. HTTP 200.
  - "Hunspell source": a new Edge process starts, owner `arbstd`, parent the app.
  - Its URL equals `https://github.com/auric/arbareto/releases/download/v0.1.3/arbareto-0.1.3-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0.
- `OBSERVATION T030 v0.1.3: dry-run installer 88a6844a… and release installer 5448f6da…, 14 of 14 checks each; About Build: 0.1.3 with 87e4ea16 and ee676db5, Preview; DisplayVersion 0.1.3; uninstall exit 0`
- `OBSERVATION T039 v0.1.3: 5448f6dab5fa52b183c38ef44f5e6805cbd1b02b891606cdfdb4be01234d17d0; 34 of 34; app and Edge owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### v0.1.3 release (2026-11-21, GitHub, tag commit ee676db5)

- Source: the release facts and logs in local scratch `v013-release`, and the orchestrator's run summary.
- The annotated tag `v0.1.3` (tag object 0e9c04f891661b5de24493c3bd089cd38ae8d811, message "Arbareto Preview v0.1.3") points to ee676db587375ae2a7a79ccbbf2e8ad87326cdf4.
- ee676db5 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/44847266396, attempt 1, created 00:58:16Z, conclusion success.
- `build`: 00:58:19Z to 01:07:54Z, success, 9 min 35 s (budget 90 min). The artifact `release-files` has 48038916 bytes.
- Image `windows-2025-vs2026` 20261116.315.1. The tools equal the dry run.
- Approval: the approvals API gives `approved`, user `auric`, environment `release`. The API holds no approval time.
- Deployment 7956294674 was created at 01:07:54Z. This fact comes from the orchestrator's run summary.
- `publish`: 01:08:44Z to 01:09:15Z, success (`run.json`).
- SC-006: publish start to published takes 27 s (01:08:44Z to 01:09:11Z). The budget is 15 min.
- The approval falls between 01:07:54Z and 01:08:44Z. So approval to published takes at most 1 min 17 s.
- Release "Arbareto Preview v0.1.3": prerelease, immutable, not a draft, published 2026-11-21T01:09:11Z, four files.
- `releases/latest` gives HTTP 404. So the release is not latest.
- The release body holds the `--signer-workflow` command (line 54). It also holds "Unsigned builds do not run when Smart App Control is on." (line 37).
- Four files, downloaded. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.3_x64-setup.exe` 46608946 bytes `5448f6dab5fa52b183c38ef44f5e6805cbd1b02b891606cdfdb4be01234d17d0`.
  - `arbareto-0.1.3-hunspell-source.tar.gz` 2211096 bytes `72591f6a1942032e354b496398471247e898e878843ece1be9836abebbc3e7f5`.
  - `arbareto-0.1.3-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `6bca4d59711f1ebb07d4fe0b216dfbe5210cc430b1c145fc34eba038afb33a83`.
- `sums.ts verify` on the downloads exit 0.
- SC-002, first sentence: `sha256sum --ignore-missing --check SHA256SUMS.txt` in `dl` exit 0, with 3 OK lines.
- `gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0 for each of the four files.
- Its JSON output is in `attj-*.json`. The `att/*.log` files are empty.
- The JSON output names the signer `release.yml@refs/tags/v0.1.3` and the source digest ee676db5 for each file.
- SC-002, second sentence: the `SHA256SUMS.txt` attestation check exit 0.
- The notices file is byte-equal to the v0.1.2, v0.1.1, and v0.1.0 notices files (`00971cc0…`). So its attestation JSON holds four attestations.
- The other three attestations name the tags v0.1.2 (deb54088), v0.1.1 (a90e7ef9), and v0.1.0 (7545e5b8).
- Attestation controls (`ctl1.log`, `ctl2.log`), each exit 1:
  - An installer copy with byte 1001 changed: HTTP 404, no attestation for that digest.
  - The real installer with `--signer-workflow auric/arbareto/.github/workflows/other.yml`: verification fails.
- Upload refusal: not run for v0.1.3 (no user decision D8). The v0.1.0 record holds the HTTP 422 refusal.
- The `publish` job log has 373 lines. Its six `RELEASE_CHECK` hits are all in the echoed script source.
- `GH_TOKEN: ***` occurs once, in the step "Publish the release".
- SC-007: the T039 release run gives HTTP 200 for `https://github.com/auric/arbareto/tree/ee676db587375ae2a7a79ccbbf2e8ad87326cdf4`.
- SC-007: the same run gives HTTP 200 for `https://github.com/auric/arbareto/releases/download/v0.1.3/arbareto-0.1.3-hunspell-source.tar.gz`.
- The About buttons open these URLs. See "v0.1.3 Sandbox runs (2026-11-21, reference host)".
- Known defect, shipped by user decision of 2026-11-20: above 100% text size, the app scales the text two times.
- The fix targets v0.1.4 (001 T422). README.md "Known issues" names the defect.
- The user approved the README update on 2026-11-20 and 2026-11-21. README.md Status and Download now name v0.1.3.
- `OBSERVATION v0.1.3 release: v0.1.3 at ee676db5 (tag object 0e9c04f8), prerelease, immutable, not latest, four files; build 9 min 35 s, approval to published at most 1 min 17 s; downloads equal API digests; sums verify exit 0, 3 OK lines; attestation exit 0 for each file with the release.yml signer, exit 1 for a changed byte and for other.yml; notices file carries four attestations; GH_TOKEN only in "Publish the release"; both About URLs HTTP 200; upload refusal not run; double text scaling above 100% shipped as a known issue`

### v0.1.4 records (2026-11-22)

- Source: the driver logs in local scratch `f016-full`, the rerun logs in local scratch, and the orchestrator's run summary.
- User decisions of 2026-11-22: "Accept record + rerun" for `s5-spelling-perf`, and "Waive, fix in v0.1.5" for T135 ("f016 red steps").

#### Build identity

- Code: `26c75a01` (26c75a0101acdcd5f596dd65c2ad7faed28b228d) on branch `v0.1.4-rc`, version 0.1.4. Porcelain was empty at the start and at the end.
- f016 built `Arbareto_0.1.4_x64-setup.exe` with SHA-256 `7d788ec1b1c3b1a9064182e5d4372ff921491efc3b129212ae0c220d4aab9e7e`.
- The exe after the NSIS marker patch has SHA-256 `0c2012585736c985fb1899bb872cb6ae878671a5f0b56300157a2d44efefa16b`, with 1 marker. The raw exe has `e99d8681…`.
- The installed `arbareto.exe` equals the patched build. The exe installed before f016 had `16b34481…`, the T089 calibration build.
- OS: Windows NT 10.0.26300.0, UBR 9974. Git 2.56.0.windows.2, WebView2 157.0.4341.60, Bun 1.4.4, rustc and cargo 1.99.0, tauri-cli 2.12.0.
- f015 had WebView2 157.0.4341.46.
- WSL: `Ubuntu-26.04` with Git 2.55.0.

#### f016 steps

- Time: 2026-11-22 03:50 to 18:55, local time. 47 steps: 45 green, 2 red, 0 invalid.
- Each step printed an `ORIGIN` bad count of 0.
- `s0e-cargo-test`: 673 passed, 0 failed, 16 ignored.
- The step includes `wsl::tests::the_real_stop_of_a_file_facts_walk_ends_its_perl_reader` and `process_requests::tests::a_canceled_walk_ends_without_a_reply`. Both passed.
- `s4-test-all`: 1,050 pass, 0 fail. In f015, the driver count of this step covered only the serial part. This record holds no JUnit total.
- `s4w-workbench-wsl-facts` 27 pass, 0 fail. `s4w-workbench-wsl-branches` 12, 0. `s4w-workbench-wsl-staging` 12, 0. `s4w-workbench-wsl-settings` 14, 0.
- `s6-gate`: 175 pass, 0 fail.
- `s5-revert-perf`: 6 pass, 0 fail. 008 research.md R15 "v0.1.4 records" holds its OBSERVATION lines.
- `s5-text-scale-packaged`: 1 pass, 0 fail. 001 research.md R7 "Windows text size" holds its RECORD line.
- This record holds no per-step table.

#### f016 red steps

- `s5-spelling-perf`: 88 pass, 1 fail, 1 skip.
  - The Q25 gate case of tk failed in run 3: `the tk run 3 sample gap is 1704 ms, above the 1500 ms bound`.
  - The fail comes from the gap validity check (`tests/windows/spelling-perf.test.ts:539`). tk runs 1 and 2 gave gaps of 296 ms and 303 ms.
  - Across f011 to f016, 1,529 gate records have a largest gap of 380 ms. The failed tk run 3 wrote no record.
  - Rerun of 2026-11-22, only the tk gate (`-t "packaged gate tk:"`): 1 pass, 89 filtered out.
  - No cause is on record. 006 research.md "Batch 3 review fixes" holds the rerun values.
  - User decision of 2026-11-22: "Accept record + rerun".
- `s5-workbench-packaged`: 7 pass, 6 skip, 1 fail.
  - The fail is T135, SC-017: `Mark resolved of b.txt did not happen within 30000 ms` (`tests/windows/workbench-packaged.test.ts:743`).
  - T135 passed in f011 to f015, in 16.2 to 18.1 s.
  - The 6 skips need live input (`ARBARETO_LIVE_INPUT` unset), as in f015.
  - Ten diagnostic reruns without the foreground gave 0 T135 fails in 10. In f016, the app had the foreground. So the reruns do not match f016.
  - A scratch DOM test shows a lost Space on the next Conflicted row. It is not proven to be the f016 cause.
  - 004 research.md R30 holds the T135 record and the mechanism.
  - User decision of 2026-11-22: "Waive, fix in v0.1.5". 004 T179 holds the fix. 004 T180 holds the cause search for a menu fail of the SC-014 Delete case in a diagnostic rerun.

#### Ticks

- Ticked on 2026-11-22: 001 T422, 004 T177, 005 T127, and 008 T086 to T089. Each feature research.md holds the record.
- The green clause holds only through the two user decisions of 2026-11-22.
- The tick commit changes only `specs/` and `CHANGELOG.md`. So the tick tree equals `26c75a01` in `src src-tauri tests scripts package.json bun.lock`.
- CHANGELOG.md has the section `[0.1.4]` without a date. For 0.1.3, commit ee676db5 added the date at the release.
- `OBSERVATION v0.1.4 full run f016: 26c75a01, installer 7d788ec1…, exe 0c201258…; 45 of 47 steps green, 0 invalid; ORIGIN bad 0; cargo 673/0/16; s4-test-all 1,050/0; gate 175/0; red s5-spelling-perf (tk run 3 gap 1704 ms, accepted with rerun 1/0) and s5-workbench-packaged (T135, waived to v0.1.5)`

### v0.1.4 pre-tag verification (2026-11-22 to 2026-11-23, merge c8777756)

- Source: the check logs in local scratch (`v014-r3r4`, `v014-r5`), read-only Git commands, and the orchestrator's run summary.
- Merge c8777756 (c87777566425a884a81bb595365e5aedc61634ec) joins origin/main 800682e6 and `v0.1.4-rc` bbba56cf in one merge commit.
- The merge tree (e0c634c7) equals the tree of bbba56cf.
- `git diff --quiet 26c75a01 c8777756 -- src src-tauri scripts package.json bun.lock` exit 0. So the merge holds the f016 product code.
- Outside `specs/`, the merge differs from 26c75a01 only in `CHANGELOG.md`.
- Post-merge check at c8777756, porcelain empty at the start:
  - `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
  - `tests/contracts/groups.test.ts`: 1 pass, 0 fail.
  - `bun scripts/release/check.ts --mode dry-run --signing off` exit 0.
  - The release tests (`release-pins`, `release-workflow`, `release-files`, and `tests/git/release-check`): 79 pass, 0 fail, exit 0.
  - The `ORIGIN` lines name the checkout under test.
  - The end porcelain step wrote no log file. So the end porcelain state has no record.
- The release-date commit 77f7b3d8 on top of c8777756 changes only `CHANGELOG.md`. The heading becomes `## [0.1.4] - 2026-11-23`.
- So the tag builds the code of c8777756. Only the CHANGELOG date line differs.
- `notes.ts --version 0.1.4 --signing off` exit 0. The release notes hold the 2 CHANGELOG bullets.
- From the orchestrator's run summary: `check.ts --mode release` exit 0 before the tag push.
- GitHub settings read-back, 2026-11-22 22:59:43Z to 22:59:48Z, each command exit 0:
  - An unauthenticated `GET https://api.github.com/repos/auric/arbareto` gives `"private": false`.
  - `environments/release`: required reviewer `auric`, `can_admins_bypass` false. The JSON is byte-equal to the v0.1.3 read-back.
  - Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
  - `immutable-releases`: `enabled` true.
  - `actions/variables`: none. So `ARBARETO_SIGNING` is absent, and signing stays off.
  - The release list holds only `v0.1.3`, `v0.1.2`, `v0.1.1`, and `v0.1.0`. The remote has no tag `v0.1.4`.
  - The remote has no branch `v0.1.4-rc`, `v0.1.4-main`, or `release-dry-run`.
  - `main` on the remote is 800682e6. The rulesets list holds one ruleset, `main`.
- `OBSERVATION v0.1.4 pre-tag: c8777756 tree equals bbba56cf; product code equals 26c75a01; post-merge check exit 0, release tests 79 pass 0 fail; end porcelain not logged; 77f7b3d8 changes only the CHANGELOG date line; settings read-back as v0.1.3; no v0.1.4 release or tag before the tag push`

### T026 Local rehearsal of the build job, seventh run (2026-11-23, clean clone at c8777756)

- Source: the driver summary in local scratch `v014-t026`. The clone HEAD is c87777566425a884a81bb595365e5aedc61634ec, and `package.json` holds version 0.1.4.
- Driver time: 01:01:09 to 01:12:22 local time, about 11.2 min. `VERDICT GREEN`.
- Exit 0: c0 to c11. Step times: install 1.3 min, `package:preview:exes` 3.5 min, `package:preview:bundle` 1.0 min.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.4_x64-setup.exe` 46606674 bytes `e59486b3a260932e0371a0dbc497a78618a14c2673c81337ec0cc06c906b0c7b`.
  - `arbareto-0.1.4-hunspell-source.tar.gz` 2211102 bytes `5efc723eaaa94b9a1fad792154cfb93ff41858054e53d8d44e197396f47cc0c6`.
  - `arbareto-0.1.4-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `fd7f80c441ebbc10f96f9ba9690a62c88eb1959fcb6da3095d99c570236f0489`.
- c9 `sums.ts verify` exit 0. The release notes file has 2132 bytes, `e61d0d02061212abff5c196d1bf7d8186761975ea91b4c24bb1edda8fd234af7`.
- Archive content check by the T029 method (`ARCHIVE RESULT EQUAL`):
  - Top entries `hunspell`, `hunspell-wasm`, and `SOURCE.txt`. `SOURCE.txt` is equal.
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files in the tree and on disk, 1 symlink, 0 missing, 0 extra, 0 different.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files, 0 symlinks, 0 missing, 0 extra, 0 different.
  - NTFS cannot show the executable mode, so the 11 executable entries of `hunspell` were not checked for mode.
- `git status --porcelain` of the clone printed nothing after the install, after Q2, after the m1 restore, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1.
  - m4 fails "every uses: names a full 40-hex commit ID".
  - m5 fails "build runs on windows-2025 with exactly contents: read and actions: read, and no environment".
  - m6 fails "an extra file gives RELEASE_SUMS extra".
  - m7 gives 79 pass, 0 fail. m8 and m9 exit 0. The `ORIGIN` lines of m4 to m7 name the clone.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`.
- `OBSERVATION T026: c8777756 every Q2 step exit 0; four files; sums verify exit 0; archive content equals both pins; porcelain empty; m1 to m6 exit 1, m7 to m9 green`

### v0.1.4 release dry run (2026-11-22 UTC, GitHub, build commit c8777756)

- Run: https://github.com/auric/arbareto/actions/runs/45082055543. The run head is c87777566425a884a81bb595365e5aedc61634ec.
- Source: the job log and the `release-files` artifact in local scratch `v014-dryrun`, and the orchestrator's run summary.
- Job `build` succeeded. The run took 6 min 23 s. The v0.1.3 dry run took 9 min 21 s. `publish` was skipped.
- The run ID, the run head, the run time, and the skipped `publish` come from the orchestrator's run summary. The job log spans 23:13:21Z to 23:19:41Z.
- Image `windows-2025-vs2026` 20261116.315.1 (`ImageOS win25-vs2026`). The image equals v0.1.3.
- Tools: rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11, Windows SDK 10.0.26100.0.
- MSVC toolset 14.52.37025 (Visual Studio 18 Enterprise). The tools equal v0.1.3.
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.4_x64-setup.exe`: 46,604,976, `2a3b1300967340bf09daa778a094ae0320f489d4321bc24dfe067f5af84bf696`.
  - `arbareto-0.1.4-hunspell-source.tar.gz`: 2,211,103, `a84423b316c40bf2ad40654f695d5b6ae24884ecff7d3de9c89276c1abdc667f`.
  - `arbareto-0.1.4-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `ed03f8d7447cc66c16647a98903ba0a28124ab86818d8fd76e1f98cdd6e24dd0`.
- `sums.ts verify` on the artifact exit 0. The archive content equals both pins (`ARCHIVE RESULT EQUAL`, check run 2026-11-23).
- The installer and the archive bytes differ from the T026 rehearsal. The archive content is equal by the tree compare.
- From the orchestrator's run summary: after the T039 dry run, the branch `release-dry-run` was deleted. Its branch API read-back gives HTTP 404.
- `OBSERVATION v0.1.4 dry run: run 45082055543 at c8777756; 6 min 23 s; publish skipped; four files; sums verify exit 0; archive content equals both pins; image 20261116.315.1, MSVC 14.52.37025`

### v0.1.4 Sandbox runs (2026-11-23, reference host)

- Source: `run.out` of `v014-t030-dry` and `v014-t039-dry`, and `t030-drive.log` and `t039-drive.log` of `v014-release`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- T030 on the dry-run installer (`2a3b1300…`): 14 of 14 checks pass, driver exit 0.
  - HKCU: `DisplayName=Arbareto`, `DisplayVersion=0.1.4`, `Publisher=Ihor Lifanov`.
  - About: `Build: 0.1.4 c87777566425a884a81bb595365e5aedc61634ec` and `Preview`.
- T039 on the dry-run installer, networking on: 34 of 34 checks pass, driver exit 0.
  - The About build line and the `(release 0.1.4)` Hunspell line are equal. The tag source gives HTTP 200.
  - The Hunspell URL gives HTTP 404, because no v0.1.4 release existed yet. This is the red control of the HTTP check.
- T030 on the release installer (`e8897f39…`): 14 of 14 checks pass, driver exit 0.
  - `DisplayVersion=0.1.4`. About: `Build: 0.1.4 77f7b3d8d5ffac5104233422a42cd7e71aa015f7` and `Preview`. Uninstall exit 0.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, driver exit 0.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit 77f7b3d8d5ffac5104233422a42cd7e71aa015f7`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.4)`.
  - "Source at this commit": the URL equals `https://github.com/auric/arbareto/tree/77f7b3d8d5ffac5104233422a42cd7e71aa015f7`. HTTP 200.
  - "Hunspell source": the URL equals `https://github.com/auric/arbareto/releases/download/v0.1.4/arbareto-0.1.4-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0.
- `OBSERVATION T030 v0.1.4: dry-run installer 2a3b1300… and release installer e8897f39…, 14 of 14 checks each; About Build: 0.1.4 with c8777756 and 77f7b3d8, Preview; DisplayVersion 0.1.4; uninstall exit 0`
- `OBSERVATION T039 v0.1.4: e8897f394747cad86318489f0f782a4a4e76f8f9d02e65c8f3c11c86cb3a7aed; 34 of 34; app and Edge owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### v0.1.4 release (2026-11-22 UTC, GitHub, tag commit 77f7b3d8)

- Source: the release facts and logs in local scratch `v014-release`, and the orchestrator's run summary.
- The annotated tag `v0.1.4` (tag object 7b057e8f744920da0360b58626c37fc4a2fc70bb, message "Arbareto Preview v0.1.4") points to 77f7b3d8d5ffac5104233422a42cd7e71aa015f7.
- 77f7b3d8 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/45083201865, attempt 1, created 23:25:44Z, conclusion success. The run head is 77f7b3d8.
- `build`: 23:25:46Z to 23:33:32Z, success, 7 min 46 s (budget 90 min).
- Approval: the approvals record gives `approved`, user `auric`, environment `release`. It holds no approval time.
- `publish`: created 23:33:32Z, started 23:34:09Z, completed 23:34:43Z, success.
- SC-006: publish start to published takes 30 s (23:34:09Z to 23:34:39Z). The budget is 15 min.
- The approval falls between 23:33:32Z and 23:34:09Z. So approval to published takes at most 1 min 7 s.
- Release "Arbareto Preview v0.1.4": prerelease, immutable, not a draft, published 2026-11-22T23:34:39Z, four files.
- From the orchestrator's run summary: `releases/latest` gives HTTP 404. So the release is not latest.
- The release body holds the `--signer-workflow` command (line 52). It also holds "Unsigned builds do not run when Smart App Control is on." (line 35).
- Four files, downloaded. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.4_x64-setup.exe` 46610163 bytes `e8897f394747cad86318489f0f782a4a4e76f8f9d02e65c8f3c11c86cb3a7aed`.
  - `arbareto-0.1.4-hunspell-source.tar.gz` 2211104 bytes `992cd7f0dc53f7414f1c678ae80a4670b144e628aa876ad0cab34948562e03b9`.
  - `arbareto-0.1.4-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `81e515f2d189765c5fc8fec3500938711b4695295db55950ea204ae233184474`.
- `sums.ts verify` on the downloads exit 0.
- SC-002, first sentence: `sha256sum --ignore-missing --check SHA256SUMS.txt` in `dl` exit 0, with 3 OK lines.
- `gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0 for each of the four files.
- Its JSON output is in `attj-*.json`. It names the signer `release.yml@refs/tags/v0.1.4` and the source digest 77f7b3d8 for each file.
- SC-002, second sentence: the `SHA256SUMS.txt` attestation check exit 0.
- The notices file is byte-equal to the earlier notices files (`00971cc0…`). So its attestation JSON holds five attestations.
- The other four attestations name the tags v0.1.3 (ee676db5), v0.1.2 (deb54088), v0.1.1 (a90e7ef9), and v0.1.0 (7545e5b8).
- Attestation controls (`neg-tampered.log`, `neg-signer.log`), each exit 1:
  - An installer copy with one changed byte: HTTP 404, no attestation for that digest.
  - The real installer with another signer workflow: verification fails.
- Upload refusal: not run for v0.1.4. The v0.1.0 record holds the HTTP 422 refusal.
- The `publish` job log has 373 lines. It holds 6 `RELEASE_CHECK` hits.
- `GH_TOKEN: ***` occurs once, in the step "Publish the release".
- SC-007: the T039 release run gives HTTP 200 for `https://github.com/auric/arbareto/tree/77f7b3d8d5ffac5104233422a42cd7e71aa015f7`.
- SC-007: the same run gives HTTP 200 for `https://github.com/auric/arbareto/releases/download/v0.1.4/arbareto-0.1.4-hunspell-source.tar.gz`.
- The About buttons open these URLs. See "v0.1.4 Sandbox runs (2026-11-23, reference host)".
- The double text scaling above 100% is fixed in v0.1.4 (001 T422).
- The user approved the README update on 2026-11-23. README.md Status and Download now name v0.1.4. The "Known issues" section is removed.
- `OBSERVATION v0.1.4 release: v0.1.4 at 77f7b3d8 (tag object 7b057e8f), prerelease, immutable, not latest, four files; build 7 min 46 s, approval to published at most 1 min 7 s; downloads equal API digests; sums verify exit 0, 3 OK lines; attestation exit 0 for each file with the release.yml signer, exit 1 for a changed byte and for another signer; notices file carries five attestations; GH_TOKEN only in "Publish the release"; both About URLs HTTP 200; upload refusal not run; README Known issues removed`

### v0.1.5 records (2026-11-24 to 2026-11-25)

- Source: the driver logs in local scratch `f017-full`. The diagnostic runs are in local scratch: `f017-diag`, `f017-ab`, `f017-v014`, `f017-noax`, and `f017-t072`.
- No user decision on the two red steps is on record yet. No row is ticked from this record.

#### Build identity

- Code: `2157e842` (2157e8422d352696628af50672310f2a3d8dc23f) on branch `v0.1.5`, version 0.1.5. Porcelain was empty at the start, and the end state equalled the start.
- f017 built `Arbareto_0.1.5_x64-setup.exe` with SHA-256 `53d32f1b50b8419399e9976d27f95a95c00bd544425682e530d951b48e387b93`.
- This installer differs from the candidate installer `ed5de9b0…` that the driver expected. The driver logged `installer-match=False`.
- The exe after the NSIS marker patch has SHA-256 `cb12f5bb0aa2b1a30002994acf98a50ac2c8b529079da0c223aaabe56fcb2106`, with 1 marker. The raw exe has `b6d18b46…`.
- The patched exe equals the candidate exe (`exe-match=True`). The installed `arbareto.exe` equals it. The exe installed before f017 had the same SHA-256.
- OS: Windows NT 10.0.26300.0, UBR 9974. Git 2.56.0.windows.2, Bun 1.4.4, rustc and cargo 1.99.0.
- WebView2: the start `PLATFORM` line names 157.0.4341.60. The end `PLATFORM` line names 158.0.4370.33. See "WebView2 update during f017".
- WSL: the `s4w` logs name `Ubuntu-26.04` and Git 2.55.0.

#### f017 steps

- Time: 2026-11-24 13:47:53 to 2026-11-25 05:12:51, local time.
- 47 steps after the preflight: 45 green, 2 red, 0 invalid. The driver writes 48 `STEP` lines, and one of them is the preflight. f016 counted its 47 steps the same way.
- Each step printed an `ORIGIN` bad count of 0.
- `s0e-cargo-test`: 692 passed, 0 failed, 16 ignored.
- `s4-test-all`: the driver count of 1,055 pass, 0 fail covers only the serial part.
  - Parallel part: 9,429 pass, 45 skip, 0 fail, in 9,474 tests across 258 files.
  - Serial part: 1,055 pass, 11 skip, 0 fail, in 1,066 tests across 50 files.
- `s4w-workbench-wsl-facts` 27 pass, 0 fail. `s4w-workbench-wsl-branches` 12, 0. `s4w-workbench-wsl-staging` 12, 0. `s4w-workbench-wsl-settings` 14, 0.
- `s6-gate`: 175 pass, 0 fail.
- `s5-uia`: 14 pass, 0 fail. `s5-revert-packaged`: 8 pass, 0 fail. 001 research.md R3 "T424 record" holds the T424 cases.
- `s5-revert-perf`: 6 pass, 0 fail. 008 research.md R15 "v0.1.5 records" holds its OBSERVATION lines.
- `s5-workbench-packaged`: 8 pass, 6 skip, 0 fail. 004 research.md R30 holds the T135 and T180 notes.
- This record holds no per-step table.

#### f017 red steps

- `s5-inspection-perf`: 8 pass, 1 skip, 2 fail.
  - Q32 (SC-009): `the name-case preview: 19 inputs, p95 160 ms, max 160 ms`. With 19 inputs, p95 equals the max.
  - The target is p95 within 100 ms and each input within 500 ms (`INPUT_P95_MS`, `INPUT_MAX_MS`).
  - T108 and T124 (SC-012), 256 submodules: `run 0: a mark showed before the Changes list: {"list":22327.299999952316,"firstMark":21993,"lastMark":29943}`.
  - 005 research.md R18 holds the T108 and T124 record. 005 T130 holds the follow-up.
- `s5-spelling-perf`: 87 pass, 1 skip, 2 fail.
  - T042 Q27 (FR-028): `a 64 KiB round: 2 inputs, p95 224 ms, max 224 ms`.
  - T042 Q27 (FR-028): `a Ukrainian load: 8 inputs, p95 280 ms, max 280 ms`.
  - 006 research.md "v0.1.5 full run f017" holds the record.
- 001 research.md R10 "WebView2 158 input delay" holds the A/B runs. 001 T425 holds the follow-up.

#### WebView2 update during f017

- The WebView2 Runtime folder `158.0.4370.33` has the last-write time 2026-11-24 16:07:07. Its uninstall key has the install date 20261124.
- The folder `157.0.4341.60` was still present at the time of the query. The update source is not on record.
- `s4-test-all` ran from 13:51 to 19:05. The first packaged step, `s5-capture`, started at 19:53.
- Four packaged step logs hold the app-reported `Edg/158.0.4370.33`: `s5-spelling-packaged`, `s5-spelling-perf`, `s5-submodule-tree-packaged`, and `s5-text-scale-packaged`.
- f016 logged `Edg/157.0.4341.60` in its step logs.
- The `s5-inspection-perf` log has no runtime line. That step ran after 16:07, and the end `PLATFORM` line names 158.
- So the start `PLATFORM` line does not name the runtime of the packaged steps.

#### Ticks

- None. The open v0.1.5 rows stay open.
- `OBSERVATION v0.1.5 full run f017: 2157e842, installer 53d32f1b… (candidate ed5de9b0…, no match), exe cb12f5bb… (match); 45 of 47 steps green, 0 invalid; ORIGIN bad 0; cargo 692/0/16; s4-test-all serial 1,055/0; gate 175/0; red s5-inspection-perf (Q32 name-case p95 160 ms; T108/T124 256 run 0 mark before list) and s5-spelling-perf (Q27 64 KiB p95 224 ms, Ukrainian p95 280 ms); WebView2 157 at start, 158 at end`

### v0.1.5-rc2 gate records (2026-12-01 to 2026-12-02)

- Source: the gate logs in local scratch `v015-rc2/gate` (`runs.txt`, `skips-g4.txt`, `skips-g6.txt`) and the plan in local scratch `v015-rc2/gate-plan.md`.
- This is a minimum gate, not a full run. It ran the plan steps G1 to G8. It ran no installer and no optional step.

#### Build identity

- Code: `9470c575` (9470c575227872f5ad4bf892896a04a0b421034f) on branch `v0.1.5-rc2`, version 0.1.5. The tree was clean after each step group.
- G2 built `Arbareto_0.1.5_x64-setup.exe` with SHA-256 `3945066de8e47deb7dc4a18eadd54f16c419d6a7caf3347810abe91d315d1b25`. No step ran it.
- The candidate copy holds the raw release exes. `arbareto.exe` has SHA-256 `543087fa09e313f88bef48a987aa82a33a61d0ad344688c818d1126064ef68c9`. `arbareto-git.exe` has `f0d049ce3285d39c8b37d82577386c5490ee7c5b16b0d196dd6f9477c0314743`.
- The RC control copy holds the raw `2157e842` exe `b6d18b46…`.
- The installed `arbareto.exe` stayed `cb12f5bb…` from the start to the end. No step started it.
- Packaged steps start the copy through `ARBARETO_APP_DIR` (commit `9470c575`, the port of 012 T086).
- WebView2 158.0.4370.45 at the start and the end of each step. Text size 100%. WSL: `Ubuntu-26.04`.

#### Gate steps

- Time: 2026-12-01 20:28 to 2026-12-02 04:06, local time. Every counted step exited 0 with 0 fail.
- G1: `bun install --frozen-lockfile`, `typecheck`, `export:schemas --check`, and the groups test exited 0.
- G1: `test:contracts` gave 7,111 pass, 37 skip, 0 fail. `cargo test --locked` gave 693 passed, 0 failed, 16 ignored.
- G3: one dry run per packaged file, with a filter that matches no case. Each app `ORIGIN` line named the copy under test. The dry runs prove only the start path.
- G4: 13 packaged files on the candidate copy gave 98 pass, 24 skip, 0 fail. Each guard was valid. Each app `ORIGIN` line named the candidate copy. `installed-app` starts only fixture apps, and `revert-facts` starts no app.
- G4: the first `commit-menu-packaged` run stopped at a guard kill. The process watch saw an `arbareto.exe` with an empty path. The only app `ORIGIN` line named the candidate copy.
  - The guard rule then changed. The watch reads a process with an empty path again by PID and creation time.
  - The rerun gave 5 pass, 2 skip, 0 fail. Three later empty-path events ended as `ENDED-IGNORED`.
- G4 skips equal the f017 skips, with one change. Two contrast cases of `workbench-packaged` now skip with `missing capability display-off`. In f017, they skipped because the app window did not cover the button.
- G5: `commit-menu-perf` with `-t "SC-010d, SC-011 on M-R"`, one run per copy. The candidate and the RC control each gave 2 pass, 0 fail.
  - SC-010d Windows Hard median: candidate 3,671.1 ms, RC control 3,406.3 ms, budget 4,000 ms. Every-run max: 4,052.6 ms and 3,761.9 ms, budget 8,000 ms.
  - One run per arm. The candidate ran first, so an order effect is not excluded. This record draws no conclusion from the difference.
- G6: `test:all` with H200K, 22:06:10 to 03:23:46, exit 0. The run reported 309 of 309 files and 10,553 tests.
  - Parallel part: 9,437 pass, 45 skip, 0 fail, in 9,482 tests across 259 files.
  - Serial part: 1,060 pass, 11 skip, 0 fail, in 1,071 tests across 50 files.
  - The 20 distinct skip lines equal those of f017 `s4-test-all`. Every `ORIGIN` line named the checkout under test.
- G8: `workbench-wsl-facts` 27 pass, 0 fail. `workbench-wsl-branches` 12, 0. `workbench-wsl-staging` 12, 0. `workbench-wsl-settings` 14, 0.
- G7: `tests/gate` gave 175 pass, 0 fail.
- Two `(fail)` lines in the gate log come from child fixtures: `early-hook-fixture.ts` of `installed-app`, and the child test of `tests/contracts/dom-inspect.test.ts`. Both parent files passed.

#### Gaps

- No step ran the installer. So the gate does not qualify the exe after the NSIS marker patch.
- The G0 control mutation of the port did not run, because it edits a tracked file.
- The gate did not run the other 21 `tests/windows` files. They ran later on the same copy. See "Other tests/windows files on rc2 (2026-12-02)" below.
- The run-order checks of the M-R Hard difference are in "Hard re-checks after the rc2 gate (2026-12-02)" below.

#### Ticks

- Ticked on 2026-12-02: 004 T181, 005 T131, 005 T133, and 008 T092. Each feature research.md holds the record.
- Ticked later on 2026-12-02, after a tick-rule review: 001 T421, T423, and T424; 005 T126; 008 T090. The rc2 gate is the evidence, not f017. Each feature research.md holds the record.
- Not ticked: 005 T134. Its packaged case passed. All 34 files ran later, but 2 files were red. A tick needs a user waiver.
- Ticked after the run of the other 21 files: 001 T420. See "Other tests/windows files on rc2 (2026-12-02)".
- The tick commit changes only `specs/`.
- `OBSERVATION v0.1.5-rc2 minimum gate: 9470c575, raw exe 543087fa… on a copy, installer 3945066d… not run; G1-G8 green; contracts 7,111/37/0; cargo 693/0/16; packaged 13 files 98/24/0; M-R Hard median 3,671.1 ms (RC 3,406.3 ms, budget 4,000); test:all 10,497/56/0 in 309 files; WSL workbench 65/0; gate 175/0; not run: installer, G0 control, inspection-perf, spelling-perf, other tests/windows files`

#### Other tests/windows files on rc2 (2026-12-02)

- Source: the run logs in local scratch `v015-rc2/winrest` (`runs.txt` and one log per file).
- Scope: the 21 `tests/windows` files that the gate did not run. With the 13 gate files, they equal `git ls-files "tests/windows/*.test.ts"` at `b4662169`: 34 files, none twice.
- Build identity: tests from docs head `b4662169` on branch `v0.1.5-rc2`. `git diff 9470c575 b4662169` changes only `specs/`, so the code is the gate code `9470c575`. Version 0.1.5.
- The packaged steps started the same candidate copy through `ARBARETO_APP_DIR`: `arbareto.exe` `543087fa…`, `arbareto-git.exe` `f0d049ce…`. The installed `arbareto.exe` stayed `cb12f5bb…`. All three hashes were the same at the start and after each of the 21 file steps.
- A dry run of `commit-menu-perf` with a filter that matches no case printed the copy as its first app `ORIGIN` line. Each app `ORIGIN` line named the candidate copy. Files that start no app print only `ORIGIN` lines of the checkout under test.
- WebView2 158.0.4370.45 at the start and the end of each step. Text size 100%. Time: 2026-12-02 08:08 to 16:40, local time. No step was void.
- The result of each file is its exit code and the pass, skip, and fail counts of its own `RUN END` line. The run script also prints a verdict, which is RED for each file that starts no app. This record does not use that verdict.

| File | Minutes | Exit | Pass/skip/fail |
|---|---|---|---|
| `external-change` | 0.4 | 0 | 12/0/0 |
| `capture` | 0.0 | 0 | 17/2/0 |
| `cdp` | 0.1 | 0 | 14/0/0 |
| `commit-menu-perf` | 53.2 | 0 | 8/0/0 |
| `contrast` | 0.0 | 0 | 16/0/0 |
| `delete-facts` | 0.0 | 0 | 3/0/0 |
| `history-git-memory` | 0.0 | 0 | 0/2/0 |
| `inject` | 0.0 | 0 | 8/1/0 |
| `inspection-perf` | 13.7 | 1 | 9/1/1 |
| `native-facts` | 0.4 | 0 | 4/0/0 |
| `perf-fixtures` | 4.1 | 0 | 10/0/0 |
| `process-poller` | 0.0 | 0 | 4/0/0 |
| `ratio` | 0.0 | 0 | 29/0/0 |
| `remote-delete-perf` | 13.9 | 0 | 7/0/0 |
| `revert-perf` | 133.5 | 0 | 6/0/0 |
| `service-hardening` | 0.0 | 0 | 2/0/0 |
| `spelling-perf` | 116.3 | 1 | 87/1/2 |
| `submodule-perf-fixture` | 0.1 | 0 | 1/0/0 |
| `submodule-tree-packaged` | 65.5 | 0 | 15/1/0 |
| `submodule-update-packaged` | 110.0 | 0 | 5/0/0 |
| `sync-perf` | 0.0 | 0 | 5/10/0 |

- 19 of 21 files exited 0 with 0 fail. With the 13 gate files, 32 of 34 files are green. `history-git-memory` (0/2/0) and the gate file `no-network` (0/1/0) ran no case.
- Red cases. The budget is p95 within 100 ms and each input within 500 ms (`INPUT_P95_MS`, `INPUT_MAX_MS`). With fewer than 20 inputs, p95 equals the max.
  - `inspection-perf`, T061 Q32 (SC-009), the name-case preview: 19 inputs, p95 104 ms, max 104 ms. f017: 19 inputs, p95 160 ms, max 160 ms.
  - The case stopped at that probe. So its permanent Delete of 1,000 files and its 100,000-row sort did not run on rc2.
  - `spelling-perf`, T042 Q27 (FR-028), a 64 KiB round: 1 input, p95 128 ms, max 128 ms. f017: 2 inputs, p95 224 ms, max 224 ms. The suggestion list part of that case did not run.
  - `spelling-perf`, T042 Q27 (FR-028), a Ukrainian load: 8 inputs, p95 304 ms, max 304 ms. f017: 8 inputs, p95 280 ms, max 280 ms.
- `inspection-perf` T108 and T124 (SC-012), 256 submodules: red in f017 (a mark showed before the Changes list), green on rc2. First mark median 529.0 ms. Last mark median 8,501.9 ms, budget 14,080 ms.
- Skips: each file has the same skip count and the same `SKIP` reason lines as its f017 `s5-*` step.
  - `submodule-tree-packaged` also prints `SKIP T144 screenshots: ARBARETO_TREE_SHOTS_DIR is not set`. This is a note line, not a test skip: the counts are 15/1/0 in both runs. The run script clears that variable, and the f017 driver did not.
- The process watch logged 9 `arbareto.exe` processes with an empty path: 8 in `spelling-perf` and 1 in `submodule-tree-packaged`. Each one ended as `ENDED-IGNORED`. The guard was valid in each step.
- The cause of the red cases was not checked on rc2. No control build ran in this session. 001 T425 is open.
- No red case names or verifies a task that is ticked on rc2.
- `OBSERVATION v0.1.5-rc2 other tests/windows files: b4662169 (code 9470c575), copy 543087fa…; 21 files, 19 green, 2 red; all 34 files ran, 32 green; red inspection-perf Q32 name-case p95 104 ms (f017 160) and spelling-perf Q27 64 KiB p95 128 ms (f017 224), Ukrainian p95 304 ms (f017 280); 256-submodule T108/T124 green (red in f017); skips equal f017; WebView2 158.0.4370.45; cause not checked, no control build`

#### User decisions of 2026-12-02

- Source: the user answer "approve all as recommended" to the 10 rc2 release questions (local scratch `v015-rc2/decisions-2026-12-02.md`). Push and tag need their own yes.
- Ship v0.1.5 from rc2. The installer gap is accepted. rc2 ran the raw exe `543087fa…` from a copy. No step ran the packaged suite on an installed build. The release steps run only the Sandbox checks T030 and T039 on the installers.
- Waiver: the two red `tests/windows` files on rc2 are waived for the 005 `test:windows` tick rule (005 tasks.md:41, :43). They are `inspection-perf` (Q32 name-case preview) and `spelling-perf` (Q27 64 KiB round and Ukrainian load). The cause stays open in 001 T425.
- Full-run policy while WebView2 158 is installed: these two files keep their failing cases. Each release waives the two files while 001 T425 is open. No budget changes, and no retry is added.
- 005 T128: the tick reading is "`cargo test` plus `test:all` on the same build", as for 008 T092.
- 005 T135 names the port of 012 T090 (`cb3950e5`). It stays in v0.1.5. At 720x480, the History list has one row (58 px), and the diff shows 3.7 lines on M-R. The user accepts 3.7 lines for v0.1.5.
- 004 T179 stays open and moves to v0.1.6. The keyboard-focus checks were skipped (no foreground), and the contrast of the reason line was not measured. The fix ships in v0.1.5.
- 008 T072: v0.1.6 uses the 32/16 MiB buffers and keeps the 164 and 400 MiB budgets. 5 first-run samples confirm them then.
- Moved to v0.1.6 at the v0.1.5 release, 2026-12-02: 004 T178, 004 T179, 006 T068, and 008 T072. The 225% runs happen after the release.
- Ticked on 2026-12-02 after these decisions: 005 T128, T134, and T135. Each record is in 005 research.md R20. The tick commit changes only `specs/`. This replaces "Not ticked: 005 T134" above.

### Hard re-checks after the rc2 gate (2026-12-02)

- Source: local scratch `hard-order/result.md` and `hard-rc2/result.md`, with their `driver.log` files.
- Values: the SC-010d Windows Hard medians of `commit-menu-perf` with `-t "SC-010d, SC-011 on M-R"`, runs 1 to 10. Run 0 is the warm-up.
- The run request declared both reading rules before the runs. The scratch result files do not hold the rules.

#### Check 1: run order

- Copies: the 012 fix5 copy (`f4643d24…`) and the RC copy (`b6d18b46…`). The tests ran from the 012 worktree at `91f5336b`.
- Round 1: the packaged suites `history-revert-packaged` and `revert-packaged`, then R, then F.
- Round 2: about 10 min idle, then F, then R. Round 3: the two suites, then F, then R.
- Each perf run also ran the WSL steps, about 29 to 30 min per run. Windows Hard ran first in each run. So each second arm followed about 20 min of WSL work by the first arm.
- Hard medians: round 1 R 3,430.6 ms, F 3,409.9 ms. Round 2 F 3,421.6 ms, R 3,371.4 ms. Round 3 F 3,381.9 ms, R 3,464.9 ms.
- F − R per round: −20.7 ms, +50.2 ms, and −83.0 ms.
- Result by the declared rule: inconclusive. No arm that ran first after the suites was slow.
- The earlier fix5 run (local scratch `f012-t090/phaseB`) ran F first, then R. It gave 3,672.9 ms against 3,406.4 ms.
- Round 3 repeats that order and gave 3,381.9 ms. The earlier run had no WSL steps, so round 3 repeats the order, not the conditions.

#### Check 2: rc2 copy against the RC copy

- Copies: the rc2 copy (`543087fa…`) and the RC copy (`b6d18b46…`). The tests ran from this branch at `5414dd5f`.
- One pair after about 10 min idle: rc2 first, then RC. No WSL step ran, unlike Check 1.
- Hard medians: rc2 3,452.4 ms, RC 3,420.0 ms. D = rc2 − RC = +32.4 ms from the parsed medians. The OBSERVATION medians give +32.5 ms.
- Declared reading: |D| ≤ 100 ms means no rc2 difference. By that reading, the gate difference (3,671.1 ms against 3,406.3 ms) was transient.
- The cause of the gate difference is not found.
- Limit: one pair, and rc2 ran first.
- The hashes of both copies and of the installed exe `cb12f5bb…` were the same at the start and the end.
- `OBSERVATION v0.1.5 M-R Hard re-checks: check 1 fix5 f4643d24… against RC b6d18b46…, 3 rounds with WSL steps, F − R −20.7/+50.2/−83.0 ms, inconclusive; check 2 rc2 543087fa… 3,452.4 ms against RC 3,420.0 ms after 10 min idle, no WSL steps, D +32.4 ms (|D| ≤ 100 ms), gate difference 3,671.1/3,406.3 ms transient, cause not found`

#### Check 3: rc2 copy, whole file

- Source: `commit-menu-perf.log` in local scratch `v015-rc2/winrest`, parsed with local scratch `hard-delta/parse.py`.
- Copy: the rc2 copy (`543087fa…`). The tests ran from this branch at `b4662169`, whose code equals `9470c575`.
- The conditions differ from Checks 1 and 2. The step ran the whole `commit-menu-perf` file, without `-t`. Hard run 1 started about 9.5 min after the file start. In the gate run with `-t`, it started about 1 min after the start.
- No RC control ran in this session.
- Hard median 3,476.9 ms from the OBSERVATION line, 3,476.8 ms parsed. Range of the 10 counted runs: 3,316.8 to 3,729.2 ms. Budgets: median 4,000 ms, every run 8,000 ms.
- `run_workbench` median 3,424.3 ms. Tail median 44.2 ms. CPU median 9.95 s.
- The rule was declared after the run ended and before the parse. A median of 3,520 ms or less keeps the reading "transient, cause not found". A median of 3,620 ms or more replaces it with "not resolved". Between these values, the result is inconclusive.
- Result: 3,476.9 ms is at or below 3,520 ms. The reading of Check 2 stays: the gate difference was transient, and its cause is not found.
- The three rc2 samples: gate 3,671.1 ms (RC control 3,406.3 ms), Check 2 3,452.4 ms (RC control 3,420.0 ms), Check 3 3,476.9 ms (no control).
- Limit: one run, no control, and a whole-file run.

### v0.1.5 rc2 gate (2026-12-02)

- Source: "v0.1.5-rc2 gate records (2026-12-01 to 2026-12-02)", "Other tests/windows files on rc2 (2026-12-02)", and "User decisions of 2026-12-02" above. This section adds no new run.
- The minimum gate G1 to G8 ran green on code `9470c575` with the raw exe `543087fa…` from a copy.
- All 34 `tests/windows` files ran on that copy: 32 green, 2 red. The user waived the 2 red timing files on 2026-12-02. 001 T425 holds the cause.
- The gate never ran the installer. The user accepted this installer gap on 2026-12-02. The Sandbox runs T030 and T039 below are the only installer evidence of v0.1.5.
- `OBSERVATION v0.1.5 rc2 gate: G1-G8 green on 9470c575, raw exe 543087fa… on a copy; 34 tests/windows files, 32 green, 2 red (inspection-perf, spelling-perf) waived 2026-12-02; installer gap accepted 2026-12-02`

### v0.1.5 pre-tag verification (2026-12-02, merge 807813e4)

- Source: the check logs in local scratch (`v015-preflight`, `v015-r3r4`, `v015-r5`, `v015-notes`) and read-only Git commands.
- Merge 807813e4 (807813e4909a1fe84b5321b0efc9fb837013ce96) joins origin/main a2bc2d69 and `v0.1.5-rc2` e586a046 in one merge commit.
- The merge tree (0687a3ae) equals the tree of e586a046.
- `git diff --quiet 9470c575 807813e4 -- src src-tauri scripts package.json bun.lock tests` exit 0. So the merge holds the rc2 gate code.
- Outside `specs/`, the merge differs from 9470c575 only in `CHANGELOG.md`.
- From a2bc2d69 to 807813e4: 54 commits, 106 files, +3995 −307.
- Release-path check against a2bc2d69: only `package.json` (4 lines), `src-tauri/Cargo.toml` (2 lines), and `src-tauri/Cargo.lock` (2 lines) changed.
- Private-path check before the dry-run push:
  - The tree scan of the runbook regex gives 222 hits at 807813e4 and 222 at a2bc2d69. Without line numbers, the two hit lists are equal. So the merge adds no hit.
  - The commit message scan printed no line. The `pre-push.ts` scan printed no line. Its exit code has no record.
  - From the orchestrator's check report: the pushes W1 (`release-dry-run`), W3 (`main`), and W4 (tag `v0.1.5`) ran the pre-push hook (`core.hooksPath=.githooks`). Each push exited 0, so the hook passed each time.
- Post-merge check at 807813e4, porcelain empty at the start:
  - `bun install --frozen-lockfile`, `bun run typecheck`, and `bun run export:schemas --check` exit 0.
  - `tests/contracts/groups.test.ts`: 1 pass, 0 fail.
  - `bun scripts/release/check.ts --mode dry-run --signing off` exit 0.
  - The release tests (`release-pins`, `release-workflow`, `release-files`, and `tests/git/release-check`): 79 pass, 0 fail, exit 0.
  - The `ORIGIN` line names the checkout under test.
  - The end porcelain step wrote no log file. So the end porcelain state has no record.
- The release-date commit 0b323c97 on top of 807813e4 changes only `CHANGELOG.md`. The heading becomes `## [0.1.5] - 2026-12-02`.
- So the tag builds the code of 807813e4. Only the CHANGELOG date line differs.
- `notes.ts --version 0.1.5` wrote the release notes: 3114 bytes, `0a84213106acc80b5f0919b4a269bb86ff2c782ddf616ab63cc5cc691a1ac464`. The notes hold the 9 CHANGELOG bullets. From the orchestrator's check report: `notes.ts` exit 0.
- From the orchestrator's check report: `check.ts --mode release --tag v0.1.5 --signing off` exit 0 before the tag push.
- GitHub settings read-back before the tag push, each JSON parsed:
  - An unauthenticated `GET https://api.github.com/repos/auric/arbareto` gives `"private": false`.
  - `environments/release`: required reviewer `auric`, `can_admins_bypass` false. Without the time fields, the JSON equals the v0.1.4 read-back.
  - Deployment branch policies: one, `{"name":"v*","type":"tag"}`.
  - `immutable-releases`: `enabled` true.
  - `actions/variables`: none. So `ARBARETO_SIGNING` is absent, and signing stays off.
  - The release list holds only `v0.1.4`, `v0.1.3`, `v0.1.2`, `v0.1.1`, and `v0.1.0`, each not a draft, prerelease, and immutable. The remote has no tag `v0.1.5`.
  - The remote has no branch `v0.1.5`, `v0.1.5-rc2`, `v0.1.5-main`, or `release-dry-run`.
  - `main` on the remote is a2bc2d69. The rulesets list holds one ruleset, `main`.
- `OBSERVATION v0.1.5 pre-tag: 807813e4 tree equals e586a046; product code equals 9470c575; release paths change only the version lines; no new private-path hit, pre-push hook passed on W1, W3, W4; post-merge check exit 0, release tests 79 pass 0 fail; end porcelain not logged; 0b323c97 changes only the CHANGELOG date line; notes.ts and check.ts --mode release exit 0; settings read-back as v0.1.4; no v0.1.5 release or tag before the tag push`

### T026 Local rehearsal of the build job, eighth run (2026-12-02, clean clone at 807813e4)

- Source: the driver summary in local scratch `v015-t026`. The clone HEAD is 807813e4909a1fe84b5321b0efc9fb837013ce96, and `package.json` holds version 0.1.5.
- Driver time: 17:21:52 to 17:34:11 local time, about 12.3 min. `VERDICT GREEN`.
- Exit 0: c0 to c11. Step times: install 1.5 min, `package:preview:exes` 3.6 min, `package:preview:bundle` 1.3 min.
- The verified folder holds exactly four files:
  - `Arbareto_0.1.5_x64-setup.exe` 46625707 bytes `0633fc047354430236e65e42368598cdc0b181b8b215f274517625be28d90d4d`.
  - `arbareto-0.1.5-hunspell-source.tar.gz` 2211097 bytes `5fac17bfd905014963e3c8caed61247ce65b6ae21a9d0ab4687b17f78b1f518f`.
  - `arbareto-0.1.5-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `1d5cefd1f58fd52eefa372d58a8adbb134b897aab2cbf95610e8b06b3649bd61`.
- c9 `sums.ts verify` exit 0. The release notes file has 3101 bytes, `01e7a2de2e3b6657a5c19cb549fe42ed81fe9dd1605a904775c149e54c20d4f9`.
- Archive content check by the T029 method (`ARCHIVE RESULT EQUAL`):
  - Top entries `hunspell`, `hunspell-wasm`, and `SOURCE.txt`. `SOURCE.txt` is equal.
  - `hunspell` pin edb619100791110d3e34f09ec35392ad327c1135: 721 files in the tree and on disk, 1 symlink, 0 missing, 0 extra, 0 different.
  - `hunspell-wasm` pin 8f755ef64e8b047b77b676f9698b3dfa5cb1887d: 51 files, 0 symlinks, 0 missing, 0 extra, 0 different.
  - NTFS cannot show the executable mode, so the 11 executable entries of `hunspell` were not checked for mode.
- `git status --porcelain` of the clone printed nothing after the install, after Q2, after the m1 restore, and at the end.
- Q3: m1, m2a, m2b, m3, m4, m5, and m6 exit 1.
  - m4 fails "every uses: names a full 40-hex commit ID".
  - m5 fails "build runs on windows-2025 with exactly contents: read and actions: read, and no environment".
  - m6 fails "an extra file gives RELEASE_SUMS extra".
  - m7 gives 79 pass, 0 fail. m8 and m9 exit 0. The `ORIGIN` lines of m4 to m7 name the clone, with 0 bad lines.
- Tools: Bun 1.4.4, `rustc 1.99.0 (b940084d7 2026-09-28)`, `cargo 1.99.0 (5f94df478 2026-08-27)`, `git version 2.56.0.windows.2`, makensis `v3.11`.
- `OBSERVATION T026: 807813e4 every Q2 step exit 0; four files; sums verify exit 0; archive content equals both pins; porcelain empty; m1 to m6 exit 1, m7 to m9 green`

### v0.1.5 release dry run (2026-12-02 UTC, GitHub, build commit 807813e4)

- Run: https://github.com/auric/arbareto/actions/runs/46916350160. The checkout step of the job log names 807813e4909a1fe84b5321b0efc9fb837013ce96.
- Source: the `build` job log, the run JSON, and the `release-files` artifact in local scratch `v015-dryrun`, and the orchestrator's check report.
- Run conclusion success. Job `build` succeeded, 15:35:02Z to 15:45:28Z, about 10 min 26 s. `publish` was skipped.
- The job log spans 15:35:03Z to 15:45:27Z. It ends with the artifact upload and "Complete job".
- Image `windows-2025-vs2026` 20261129.326.1 (`ImageOS win25-vs2026`). v0.1.4 used 20261116.315.1.
- Tools: rustc and cargo 1.99.0, tauri-cli 2.12.0, Bun 1.4.4, NSIS v3.11, Windows SDK 10.0.26100.0.
- MSVC toolset 14.52.37025 (Visual Studio 18 Enterprise). The tools equal v0.1.4.
- Artifact files, size in bytes and SHA-256:
  - `Arbareto_0.1.5_x64-setup.exe`: 46,625,774, `85179e42a5524fdd9de0284e901a1593ec631c5a657cb451616ecae40556b199`.
  - `arbareto-0.1.5-hunspell-source.tar.gz`: 2,211,105, `011402a53cd79fa22194236388ca3420c1f3f4236fad87fc6aaa6f365b750bf6`.
  - `arbareto-0.1.5-third-party-notices.txt`: 650,568, `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt`: 304, `97c4a27d7f9224a27ac6a2ab64dd7d8216ff34b2486abdd5d47ce54edf773ceb`.
- The three lines of `SHA256SUMS.txt` equal the SHA-256 of the three files.
- From the orchestrator's check report: `sums.ts verify` on the artifact exit 0. The archive content equals both pins (`ARCHIVE RESULT EQUAL`).
- The installer and the archive bytes differ from the T026 rehearsal. The archive content is equal by the tree compare.
- From the orchestrator's check report: after the T039 dry run, the branch `release-dry-run` was deleted (W2). `ls-remote` then lists no such branch, and its branch URL gives HTTP 404.
- `OBSERVATION v0.1.5 dry run: run 46916350160 at 807813e4, conclusion success; build 10 min 26 s; publish skipped; four files; sums verify exit 0; archive content equals both pins; image 20261129.326.1, MSVC 14.52.37025; release-dry-run deleted`

### v0.1.5 Sandbox runs (2026-12-02, reference host)

- Source: `drive.log` and `out` of `v015-t030-dry`, `v015-t039-dry`, `v015-t030-rel`, and `v015-t039-rel`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- The host ran WebView2 158.0.4370.45. Each Sandbox run used the mapped runtime 158.0.4370.45.
- T030 on the dry-run installer (`85179e42…`): 14 of 14 checks pass, driver exit 0.
  - Install `/S` exit 0, no `consent.exe`, no HKLM entry.
  - HKCU: `DisplayName=Arbareto`, `DisplayVersion=0.1.5`, `Publisher=Ihor Lifanov`.
  - Both exes: `CompanyName=Ihor Lifanov`. The installed `arbareto-git.exe` has SHA-256 `f0d049ce…`, equal to the rc2 gate copy.
  - About: `Build: 0.1.5 807813e4909a1fe84b5321b0efc9fb837013ce96` and `Preview`, no `-dirty`. Uninstall exit 0, and the key, the folder, and the shortcut are absent.
  - This is the first installer run of the 0.1.5 code.
- T039 on the dry-run installer, networking on: 34 of 34 checks pass, driver exit 0.
  - App and Edge owner `arbstd`. The About build line and the `(release 0.1.5)` Hunspell line are equal. The tag source gives HTTP 200.
  - The Hunspell URL gives HTTP 404, because no v0.1.5 release existed yet. This is the red control of the HTTP check.
- T030 on the release installer (`36d2abe6…`): 14 of 14 checks pass, driver exit 0.
  - `DisplayVersion=0.1.5`. About: `Build: 0.1.5 0b323c97d93194b80fa695de4f8a8082d66d47e3` and `Preview`. Uninstall exit 0.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, no failed check, driver exit 0.
  - App and Edge owner `arbstd`. The HKCU version check passes.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit 0b323c97d93194b80fa695de4f8a8082d66d47e3`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.5)`.
  - "Source at this commit": the URL equals `https://github.com/auric/arbareto/tree/0b323c97d93194b80fa695de4f8a8082d66d47e3`. HTTP 200.
  - "Hunspell source": the URL equals `https://github.com/auric/arbareto/releases/download/v0.1.5/arbareto-0.1.5-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0. The key, the folder, and the shortcut are absent.
- From the orchestrator's check report: the hash of the installed host app did not change.
- `OBSERVATION T030 v0.1.5: dry-run installer 85179e42… and release installer 36d2abe6…, 14 of 14 checks each; About Build: 0.1.5 with 807813e4 and 0b323c97, Preview; DisplayVersion 0.1.5; uninstall exit 0`
- `OBSERVATION T039 v0.1.5: 36d2abe6570288f0b8e23001351ceedebf1db893229bba832f8ed4709645144f; 34 of 34; app and Edge owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### v0.1.5 release (2026-12-02 UTC, GitHub, tag commit 0b323c97)

- Source: the release facts and logs in local scratch `v015-release`, read-only Git commands, and the orchestrator's check report.
- The annotated tag `v0.1.5` (tag object 8322f7eed8d815485881f87ad95a698516d37c66, message "Arbareto Preview v0.1.5") points to 0b323c97d93194b80fa695de4f8a8082d66d47e3.
- 0b323c97 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/46920254415, attempt 1, created 15:54:10Z, conclusion success. The run head is 0b323c97.
- `build`: 15:54:14Z to 16:02:00Z, success, 7 min 46 s (budget 90 min).
- Image `windows-2025-vs2026` 20261123.321.1. The dry run used 20261129.326.1. MSVC toolset 14.52.37025.
- `publish` waited for the approval from 16:02:00Z.
- Approval: the approvals record gives `approved`, user `auric`, environment `release`. It holds no approval time.
- Deployment 8231462454 (environment `release`, ref `v0.1.5`, sha 0b323c97) has these statuses: `waiting` at 16:02:02Z and 16:02:03Z, `queued` at 18:06:33Z and 18:06:34Z, `in_progress` at 18:06:36Z, `success` at 18:07:15Z.
- The change from `waiting` to `queued` at 18:06:33Z is the approval time.
- `publish`: started 18:06:35Z, completed 18:07:13Z, success.
- SC-006: approval to published takes 36 s (18:06:33Z to 18:07:09Z). The budget is 15 min. Publish start to published takes 34 s.
- Release "Arbareto Preview v0.1.5": prerelease, immutable, not a draft, published 2026-12-02T18:07:09Z, four files.
- From the orchestrator's check report: `releases/latest` gives HTTP 404. So the release is not latest.
- The release body holds the "Unsigned builds do not run when Smart App Control is on." sentence (line 42). It also holds the `--signer-workflow` command (line 59).
- Four files, downloaded. Each SHA-256 equals the API digest:
  - `Arbareto_0.1.5_x64-setup.exe` 46634301 bytes `36d2abe6570288f0b8e23001351ceedebf1db893229bba832f8ed4709645144f`.
  - `arbareto-0.1.5-hunspell-source.tar.gz` 2211098 bytes `cc81400c76eb882ecb1d461acb17f860f09752ca2516cd82c685cc2f377b2068`.
  - `arbareto-0.1.5-third-party-notices.txt` 650568 bytes `00971cc0a0227009c3134f93603a2542f4101b15cfcc798624412ff035d115ac`.
  - `SHA256SUMS.txt` 304 bytes `a8387719d4545befa3c9c4e8e736253cd032e30a0bcc941d993e8da7ec253ef3`.
- From the orchestrator's check report: `sums.ts verify` on the downloads exit 0.
- SC-002, first sentence: `sha256sum --ignore-missing --check SHA256SUMS.txt` in `dl` exit 0, with 3 OK lines. A second run for this record gave the same result.
- From the orchestrator's check report: `gh attestation verify <file> -R auric/arbareto --signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0 for each of the four files.
- Its JSON output is in `att-*.json`. It names the signer `release.yml@refs/tags/v0.1.5` and the source digest 0b323c97 for each file.
- SC-002, second sentence: the `SHA256SUMS.txt` attestation check is part of that result.
- The notices file is byte-equal to the earlier notices files (`00971cc0…`). So its attestation JSON holds six attestations.
- The other five attestations name the tags v0.1.4 (77f7b3d8), v0.1.3 (ee676db5), v0.1.2 (deb54088), v0.1.1 (a90e7ef9), and v0.1.0 (7545e5b8).
- Attestation controls, each exit 1 from the orchestrator's check report:
  - An installer copy with one changed byte. The copy in `neg` differs from the download in exactly 1 byte.
  - The real installer with the signer workflow `auric/arbareto/.github/workflows/other.yml`.
- Upload refusal: not run for v0.1.5. The user did not approve it. The v0.1.0 record holds the HTTP 422 refusal.
- The `publish` job log has 373 lines. It holds 6 `RELEASE_CHECK` hits, each in the script text of a step. No step printed a `RELEASE_CHECK` refusal.
- `GH_TOKEN: ***` occurs once, in the step "Publish the release".
- SC-007: the T039 release run gives HTTP 200 for `https://github.com/auric/arbareto/tree/0b323c97d93194b80fa695de4f8a8082d66d47e3`.
- SC-007: the same run gives HTTP 200 for `https://github.com/auric/arbareto/releases/download/v0.1.5/arbareto-0.1.5-hunspell-source.tar.gz`.
- The About buttons open these URLs. See "v0.1.5 Sandbox runs (2026-12-02, reference host)".
- The user approved the README "Known issues" text on 2026-12-02. README.md Status and Download now name v0.1.5. The "Known issues" section names the WebView2 158 input delay.
- `OBSERVATION v0.1.5 release: v0.1.5 at 0b323c97 (tag object 8322f7ee), prerelease, immutable, not latest, four files; build 7 min 46 s, approval to published 36 s (deployment status queued 18:06:33Z); downloads equal API digests; sums verify exit 0, 3 OK lines; attestation exit 0 for each file with the release.yml signer, exit 1 for a changed byte and for another signer; notices file carries six attestations; GH_TOKEN only in "Publish the release"; both About URLs HTTP 200; upload refusal not run; README names v0.1.5 and the WebView2 158 known issue`

### v0.1.6 release dry run (2026-12-10, GitHub, build commit 1380d747)

- Logs in local scratch.
- Run: https://github.com/auric/arbareto/actions/runs/48526219931. The run passed.
- Job `build`: 10:33:27Z to 10:42:27Z, 9 min 0 s. `publish` was skipped.
- Artifact files, SHA-256:
  - `Arbareto_0.1.6_x64-setup.exe`: 44.2 MiB, `f090c02b975a84acc32ffefb5f64adf5e15c2722f411ef140a283958c156e7ae`.
  - `arbareto-0.1.6-hunspell-source.tar.gz`: `0dfd6e682f3cbab87794404ac92d85a871bc50dfbe8b5625089d8041c7f69003`.
  - `arbareto-0.1.6-third-party-notices.txt`: `6ece8f90da1f79c2e7db418645988bdcf164f2445cd6c8e672198aa1399563eb`.
  - `SHA256SUMS.txt`: `765215fd938089c61a52c66f6e930ddb032ca77844777951bd30d4ab075a50d6`.
- `sums.ts verify` passed.
- The Hunspell source archive content equals its pinned commits.
- Windows Sandbox clean install of the dry-run installer: 14 of 14 checks pass. About shows `0.1.6` and `1380d747`.
- The installer hash in the Sandbox equals the host hash. The host ran WebView2 158.0.4370.61.
- T039 (networked Sandbox, separate account) did not run.
- T039 ran on the release installer instead; see "v0.1.6 Sandbox runs".
- After the dry run, the branch `release-dry-run` was deleted.
- The full `test:all` run on the release tree was green. 015 T101 holds the record.
- `OBSERVATION v0.1.6 dry run: run 48526219931 at 1380d747, success; build 9 min 0 s; publish skipped; four files; sums verify passed; archive content equals its pinned commits; Sandbox clean install 14 of 14, About 0.1.6 1380d747; T039 not run; release-dry-run deleted`

### v0.1.6 release (2026-12-10, GitHub, tag commit 1380d747)

- Logs in local scratch.
- Before the tag push, `check.ts --mode release --tag v0.1.6 --signing off` exit 0 on 1380d747 with the local annotated tag.
- The annotated tag `v0.1.6` (tag object 07cb6635) points to 1380d747153904a2bff7f4ded4e5d2fb937ed2d6. 1380d747 is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/48528864230.
- `build`: 10:48:38Z to 10:56:11Z, 7 min 33 s.
- The user approved the `publish` job. `publish`: 10:56:50Z to 10:57:36Z.
- Release "Arbareto Preview v0.1.6": published 2026-12-10T10:57:32Z, `isDraft` false, `isPrerelease` true.
- `releases/latest` gives HTTP 404. So no release is latest.
- The release body starts with the CHANGELOG `[0.1.6]` section.
- Release files, size in bytes, and the installer SHA-256:
  - `Arbareto_0.1.6_x64-setup.exe`: 46,337,110, `0c7aa648dd7e40d37f28c239db94275312d71b1e6c9c1e1ebab1cb19326371cd`.
  - `arbareto-0.1.6-hunspell-source.tar.gz`: 2,211,107.
  - `arbareto-0.1.6-third-party-notices.txt`: 650,677.
  - `SHA256SUMS.txt`: 304.
- `sha256sum -c SHA256SUMS.txt` gives OK for the three listed files. `sums.ts verify` exit 0.
- `gh attestation verify` on the installer with `--signer-workflow auric/arbareto/.github/workflows/release.yml` exit 0. The signer is `release.yml@refs/tags/v0.1.6`.
- The attestation subject lists all four files. Each SHA-256 equals the download.
- The release installer hash differs from the dry-run hash. The two are separate builds.
- README.md Status and Download now name v0.1.6.
- `OBSERVATION v0.1.6 release: v0.1.6 at 1380d747 (tag object 07cb6635), prerelease, not latest, four files; build 7 min 33 s; publish approved by the user; sha256sum and sums verify OK; attestation exit 0 with the release.yml signer; README names v0.1.6`

### v0.1.6 Sandbox runs (2026-12-10, reference host)

- Source: `drive.log` and `out` of `v016-sb2\t030` and `v016-sb2\t039`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- The host ran WebView2 158.0.4370.61. Each Sandbox run used the mapped runtime 158.0.4370.61.
- T030 on the release installer (`0c7aa648…`): 14 of 14 checks pass, driver exit 0.
  - Install `/S` exit 0, no `consent.exe`, no HKLM entry. HKCU: `DisplayVersion=0.1.6`, `Publisher=Ihor Lifanov`.
  - About: `Build: 0.1.6 1380d747153904a2bff7f4ded4e5d2fb937ed2d6` and `Preview`. Uninstall exit 0, and the key, the folder, and the shortcut are absent.
- T039 on the release installer (binding run), networking on: 34 of 34 checks pass, no failed check, driver exit 0.
  - App and Edge owner `arbstd`. The HKCU version check passes.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit 1380d747153904a2bff7f4ded4e5d2fb937ed2d6`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.6)`.
  - "Source at this commit": the URL equals `https://github.com/auric/arbareto/tree/1380d747153904a2bff7f4ded4e5d2fb937ed2d6`. HTTP 200.
  - "Hunspell source": the URL equals `https://github.com/auric/arbareto/releases/download/v0.1.6/arbareto-0.1.6-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0. The key, the folder, and the shortcut are absent.
- T039 on the dry-run installer did not run. The release run is the binding run.
- `OBSERVATION T030 v0.1.6: release installer 0c7aa648…, 14 of 14 checks; About Build: 0.1.6 1380d747, Preview; DisplayVersion 0.1.6; uninstall exit 0`
- `OBSERVATION T039 v0.1.6: 0c7aa648dd7e40d37f28c239db94275312d71b1e6c9c1e1ebab1cb19326371cd; 34 of 34; app and Edge owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### Tauri 2.13 dependency review (2026-12-10, branch tauri-2.13)

- Constitution VIII record. The branch starts after 00b8379f. Commits: 119fbd31 (crates and `@tauri-apps/api`), fd54546b (CLI, NSIS, licence), dfad15f5 (NSIS source guard).
- Crates, from `src-tauri/Cargo.lock`: tauri 2.12.5 to 2.13.0, tauri-build 2.7.4 to 2.8.0, tauri-runtime 2.12.2 to 2.13.0, tauri-runtime-wry 2.12.3 to 2.13.0, tauri-utils 2.10.2 to 2.11.0, wry 0.57.1 to 0.58.2, tao 0.37.2 to 0.38.0. webview2-com stays 0.39.1.
- npm: `@tauri-apps/api` 2.12.4 to 2.13.0.
- Build tools: tauri-cli 2.12.0 to 2.13.0. It pins tauri-bundler `=2.11.0` (was 2.10.0). The bundler downloads NSIS 3.13 (was 3.11) into `%LOCALAPPDATA%\tauri\NSIS-3.13` (tauri-bundler 2.11.0 `nsis/mod.rs:144-149`).
- Upstream changes reviewed, wry: the focus on window move and resize, and the drop targets released on `WM_DESTROY`.
- Upstream changes reviewed, tao: the event loop changes, the IME changes, and the monitor choice for a logical window position.
- Upstream changes reviewed, tauri: the asset MIME type comes from the file extension.
- Upstream changes reviewed, bundler 2.11.0: the NSIS template is split into `installer.nsi` and `includes/` with `includes/pages/`. The uninstaller accepts `/DELETEAPPDATA` (`installer.nsi:543`). NSIS is 3.13.
- tauri-cli 2.13.0 `bundle.rs:199-203`: `cargo tauri bundle` runs only `beforeBundleCommand`, not `beforeBuildCommand`. So `beforeBundleCommand` runs `src/frontend/build/nsis-guard.ts`. It refuses `NSIS_PATH` and a `makensis.exe` on PATH for a Windows target (tauri-bundler 2.11.0 `nsis/mod.rs:49-57`, `168-170`).
- Verdict: the update needs only these source changes. They are the pins, the NSIS folder name, the NSIS licence, one IPC comment citation, and the NSIS guard. The contract tests, the typecheck, and `cargo test` cover the source tree. The changes above touch the window, input, drop, asset, and installer paths. So no release uses this update before T041 passes.
- Packaged reruns that T041 requires, on an installed copy of this build: `stash-packaged`, `submodule-tree-packaged`, `submodule-update-packaged`, `native-facts`, every `*-perf` file, `revert-packaged`, `service-hardening`, `text-scale-packaged`, `inspection-packaged`, `history-revert-packaged`, `spelling-packaged`, `installed-app`, `keys-cdp`, and `cdp`.
- Installer reruns that T041 requires: Sandbox T030 and T039 with the new installer: a clean install, an upgrade over the v0.1.6 release installer, and an uninstall.
- Linux rerun that T041 requires, because wry 0.58 and tao 0.38 change Linux code: run README "Linux check (WSL)" in Ubuntu-26.04 and record the result.
- Linux check, 2026-12-10: README "Linux check (WSL)" `cargo check --locked` in Ubuntu-26.04 exit 0, in 2 min 10 s. Source: a clone in the distro at dfad15f5 with the `beforeBundleCommand` key added to `tauri.conf.json`. Tools: rustc 1.99.0, cargo 1.99.0. The check built tao 0.38.0 and webkit2gtk 3.1.0.

### v0.1.7 user decisions (2026-12-11)

- Waiver: the user renewed the 001 T425 waiver for v0.1.7. It covers `s5-inspection-perf` and `s5-spelling-perf`, red since WebView2 158, as for v0.1.5 (User decisions of 2026-12-02). The cause stays open in 001 T425. No budget changes, and no retry is added.
- Waiver: the user waived the 015 B4 miss on packaged app copy c2 for v0.1.7: Stash median 2283 ms and Create branch median 1944 ms against the 1500 ms median. The speed-ups are 0.1.8 work. Record: 015 plan.md "Budgets" Release 0.1.7 and 015 tasks.md T066.
- Waiver (recorded on 2026-12-13): on 2026-12-11 the user moved the 013 T069 and 014 T040 budget misses to 0.1.8. They are the 013 B1, B6, and B8 misses and the 014 B1 memory, File tree B6, B8, and B10 memory, and B8 content time misses. Record: 013 plan.md and 014 plan.md "Budgets" Release 0.1.7, with the c4 values.

### v0.1.7 user decisions (2026-12-13)

- Source: the 0.1.7 gate logs on app copy c4, in local scratch.
- Decision A, waiver: the G1 budget misses below move to 0.1.8. The budgets stay unchanged.
  - 015 P4 Apply and P4 Pop B3: medians 318.2 ms and 318.3 ms in the full run, then 320.4 ms and 318.8 ms, then 315.3 ms and 316.5 ms in two reruns, against 300 ms. 0.1.6 shipped with the same miss. Record: 015 plan.md "Budgets" and 015 tasks.md T066.
  - 014 File tree B5 on the root of 1,000 entries: run 7 added 64.9 MiB against 64 MiB. The times pass. Record: 014 plan.md "Budgets".
  - 014 B2 on H1MP: time and memory, with and without a commit-graph. Record: 014 plan.md "Budgets".
- Decision B, waiver: 0.1.7 ships with the 012 T088 case not green on c4. It failed in both full-file runs and passed in 3 of 5 targeted runs. The case checks the active History row after the list shrinks in a constrained window. From the orchestrator's report, the bug exists since v0.1.6. The fix 15fcefe4 goes to 0.1.8. Record: 012 research.md R7 "0.1.7 gate records and user decisions (2026-12-13)".
- Decision D: the B6 harness fix e6affbd7 of `tests/windows/history-revert-perf.test.ts` is merged. The full file on c4 gave 12 pass, 0 fail. The product fix goes to 0.1.8: `latestRead` cancels reads that were not accepted. Record: 012 research.md R7, same section.
- Decision (user, 2026-12-13, about 12:20), waiver: the 015 P7 M B8 miss of the full stash-perf run moves to 0.1.8. The run gave max 183.5 ms against 100 ms, with median 19.4 ms. Two reruns passed with max 69.3 ms and 79.5 ms. The budget stays unchanged. Record: 015 plan.md "Budgets" and 015 tasks.md T066.
- Decision (user, 2026-12-13, about 12:20), waiver: the 014 B3 memory miss in the same H1MP cases moves to 0.1.8. The folder filter on d17 added 373.4 MiB without and 448.8 MiB with a commit-graph, against 128 MiB. The budget stays unchanged. Record: 014 plan.md "Budgets".
- Decision (user, 2026-12-13, about 13:30): 014 T036, T037, T041, T043, T044, T045, and T046 move to 0.1.8. No 0.1.7 release gate depends on them. 014 plan.md row VI passes (T039, T050, and T053 records). In 014, the T042 product code review passed. The user decision names seven tasks. The T042 test-file review moves to 0.1.8 by the same rule (release lead call, 2026-12-13). Record: 014 tasks.md.

### v0.1.7 pre-tag verification (2026-12-13, l3 fa555840)

- Source: the gate logs in local scratch (`v017-gate`) and read-only Git commands. The v0.1.6 records hold no pre-tag section, so this record follows the v0.1.5 record.
- Package: app copy c4, `arbareto.exe` SHA-256 c35a6c7677c32bf7e75d20401a00c0333acdde574caf7308bdc021afe13a5e75. From the orchestrator's report: c4 was built from 14cd41d6. Every app `ORIGIN` line of the gate runs names app copy c4.
- Tag-tree delta: fa555840 differs from 14cd41d6 only in four test files, +29 −19. `git diff --quiet 14cd41d6 fa555840 -- src src-tauri scripts package.json bun.lock` exit 0.
  - `tests/windows/history-revert-packaged.test.ts` and `tests/windows/inspection-packaged.test.ts` (2de1df73): rerun on c4 at 2de1df73. The test blobs equal the blobs at fa555840. History revert: 13 pass, 3 skip, 0 fail. Inspection: 11 pass, 1 skip, 1 fail; the fail is the T088 case (decision B).
  - `tests/windows/inspection-perf.test.ts` (2de1df73): run in G4 at 346a1f96. The blob equals the blob at fa555840. 9 pass, 1 skip, 1 fail; the fail is the waived Q32 Delete case (001 T425).
  - `tests/windows/history-revert-perf.test.ts` (2de1df73, e6affbd7): rerun on c4 at e6affbd7. The blob equals the blob at fa555840. 12 pass, 0 fail (decision D).
- Post-merge check at fa555840: `bun run typecheck` exit 0, `bun run export:schemas --check` exit 0, `tests/contracts/groups.test.ts` 1 pass, 0 fail. The `ORIGIN` line names l3.
- G1, new 0.1.7 packaged and perf files (2026-12-12, l3 14cd41d6):
  - Green: `stash-packaged` 14 pass, 3 skip; `file-tools-packaged` 11 pass, 5 skip; `file-tools-facts` 8 pass, 1 skip; `file-tree-packaged` 7 pass, 2 skip; `history-path-packaged` 8 pass, 2 skip; `stash-perf-start` 13 pass.
  - `stash-perf`: 13 pass, 5 fail. B4 Stash and Create branch: waived 2026-12-11. B3 Apply and Pop: decision A. P7 M B8: waived 2026-12-13; the reruns passed.
  - `file-tools-perf`: 3 pass, 5 fail, 2 skip. The fails are the waived 013 misses.
  - `file-tree-perf`: 2 fail. The 100,000-entry case is waived (2026-12-11). The B5 case: decision A.
  - `history-path-perf`: the H200KP cases fail on B1 memory only (waived 2026-12-11). The two H1MP cases fail on B2 (decision A) and B3 (waived 2026-12-13). B9 passed.
  - Skips: the 150% and 225% text-size and contrast-theme cases (waiver 2026-12-11), the OS-input cases (agents never send OS input), and the Sandbox-only T067 cases.
- G2: `bun run test:all` started 2026-12-11 17:35Z in l3, after merge 14cd41d6 at 16:34Z. The log names no commit. 381 of 381 files, 12161 tests. Parallel group: 319 files, 10943 tests, exit 0. Serial group: 62 files, 1218 tests (1190 pass, 28 skip, 0 fail), exit 0. All 3260 `ORIGIN` lines name l3. `test:all` runs no `tests/windows` file, so the tag-tree delta does not change it.
- G3, old functional packaged files (2026-12-12, l3 14cd41d6): 29 files. Green except five cases of the two files that 2de1df73 changed. The rerun at 2de1df73 above replaces them: four cases pass there, and the T088 case stays red (decision B). SC-018 passed at 20, 256, and 1024 rows.
- G4, old perf files (2026-12-12, l3 346a1f96): `sync-perf`, `remote-delete-perf`, `commit-menu-perf`, and `revert-perf` green. `inspection-perf` and `spelling-perf` red only in the 001 T425 cases (waiver 2026-12-11). `history-revert-perf` red in B6; the rerun at e6affbd7 replaces it. `history-git-memory` skipped in G4; a separate run at 346a1f96 gave 2 pass (records only, no budget).
- 007 T041 Linux check: README "Linux check (WSL)" `cargo check --locked` in Ubuntu-26.04 on 2026-12-12. Source: a clone of a bundle of 14cd41d6. The check finished in 1 min 05 s. A second call finished in 0.90 s with exit 0. The first call has no exit code line. Tools: rustc 1.99.0, cargo 1.99.0. Since 14cd41d6, `src-tauri` is unchanged.
- 007 T041 packaged reruns: every file of the "Tauri 2.13 dependency review" list ran on c4. Every file is green or red only in waived cases (see "v0.1.7 user decisions (2026-12-13)").
- Release dry run (2026-12-13): run 49095244823 built M 6ba59e39 and passed. Sandbox runs of the dry-run installer, logs in local scratch (`v017-dryrun`, `v017-t030-dry`, `v017-t039-dry`, `v017-upgrade-dry`): T030 passed 14 of 14 checks; T039 passed 34 of 34; the upgrade from the v0.1.6 release installer with the uninstall passed 32 of 32. About showed `Build: 0.1.7 6ba59e3910abe4b35c8a9aece7840954f48de8e9`.
- Sandbox T030 and T039 on the release installer: passed on 2026-12-13, see "v0.1.7 Sandbox runs".
- T026 did not run for 0.1.7, as for 0.1.6. The Actions dry-run build of M from a clean checkout is the build evidence. The last T026 record is the eighth run at 807813e4 (v0.1.5).
- `OBSERVATION v0.1.7 pre-tag: fa555840 differs from 14cd41d6 in four tests/windows files only, each rerun on c4 with an equal blob; post-merge check exit 0; G1 to G4 green or red only in waived cases; G2 381 of 381 files, exit 0; Linux check exit 0; dry run 49095244823 at 6ba59e39 passed, dry-run installer T030 14 of 14, T039 34 of 34, upgrade and uninstall 32 of 32; T026 not run, the dry-run build is the build evidence; 014 row VI passes, the T042 product code review passed; the T042 test-file part moves to 0.1.8, the other open 014 tasks moved to 0.1.8 by user decision; Sandbox T030 and T039 on the release installer passed (v0.1.7 Sandbox runs)`

### v0.1.7 release (2026-12-13, GitHub, tag commit 74aecb8b)

- Logs in local scratch (`v017-release`).
- The annotated tag `v0.1.7` (tag object 4d922385) points to 74aecb8bc50a7b84c6d343c7e82b106d2e1a6039. 74aecb8b is the head of `origin/main`.
- Run https://github.com/auric/arbareto/actions/runs/49110828561, attempt 1, head 74aecb8b.
- `build`: 12:41:39Z to 12:50:31Z, 8 min 52 s. The SC-006 limit is 90 min.
- The user `auric` approved the `publish` job. `publish`: 12:51:20Z to 12:51:59Z.
- Release "Arbareto Preview v0.1.7": published 2026-12-13T12:51:55Z, `isDraft` false, `isPrerelease` true, `isImmutable` true. The release was published 35 s after the publish job start. The approval came after the build end and before the publish start, so approval to published took at most 84 s (12:50:31Z to 12:51:55Z). The SC-006 limit is 15 min.
- `releases/latest` gives HTTP 404. So no release is latest.
- The release body starts with the CHANGELOG `[0.1.7]` section. It holds `--signer-workflow` and the Smart App Control sentence.
- Release files, size in bytes, and SHA-256 (API digest):
  - `Arbareto_0.1.7_x64-setup.exe`: 46,532,343, `a4706a646567623a62b3e220af2c6be4acf1314aa23e5a9119b8fea66e4cf736`.
  - `arbareto-0.1.7-hunspell-source.tar.gz`: 2,211,102, `15b95dfbdc57e954923d76c7c4366c4773bbcef4209a6c74e675af853f60cacc`.
  - `arbareto-0.1.7-third-party-notices.txt`: 650,553, `fb44124538c2b08f4791b92e362ce14a028180a0f1d799172adcac4469e41eeb`.
  - `SHA256SUMS.txt`: 304, `2d1d97873e88ba3094d5a68e6b2b4202a24ea33d2921d3cda9b89d4184b9910f`.
- The four downloads without a token have the SHA-256 of the API digests.
- From the orchestrator's report: `sha256sum --check SHA256SUMS.txt` exit 0 with OK for the three listed files, and `sums.ts verify` exit 0.
- `gh attestation verify` on each of the four files exit 0 (orchestrator's report). Each attestation record names the signer `release.yml@refs/tags/v0.1.7` and the source digest 74aecb8bc50a7b84c6d343c7e82b106d2e1a6039.
- The release installer hash differs from the dry-run hash. The two are separate builds.
- T026 did not run for 0.1.7, as for 0.1.6. The dry-run Actions build is the build evidence (pre-tag record).
- `OBSERVATION v0.1.7 release: v0.1.7 at 74aecb8b (tag object 4d922385), prerelease, immutable, not latest, four files; build 8 min 52 s; publish approved by the user, published 35 s after the publish start, at most 84 s after the approval; downloads equal the API digests; sha256sum and sums verify OK; attestation exit 0 on four files with the release.yml signer`

### v0.1.7 Sandbox runs (2026-12-13, reference host)

- Source: `drive.log` and `out` of `v017-t030-rel` and `v017-t039-rel`, in local scratch.
- Each run compares the installer SHA-256 on the host with its source file. Each comparison is equal.
- The host ran WebView2 158.0.4370.61. Each Sandbox run used the mapped runtime 158.0.4370.61.
- T030 on the release installer (`a4706a64…`): 14 of 14 checks pass, driver exit 0.
  - HKCU: `DisplayVersion=0.1.7`, `Publisher=Ihor Lifanov`. No HKLM entry and no `consent.exe`.
  - About: `Build: 0.1.7 74aecb8bc50a7b84c6d343c7e82b106d2e1a6039` and `Preview`. Uninstall exit 0, and the key, the folder, and the shortcut are absent.
- T039 on the release installer, networking on: 34 of 34 checks pass, no failed check, driver exit 0.
  - App owner `arbstd`. The HKCU version check passes.
  - About holds `Corresponding Source: https://github.com/auric/arbareto at commit 74aecb8bc50a7b84c6d343c7e82b106d2e1a6039`.
  - About holds `Hunspell source (LGPL-2.1): https://github.com/auric/arbareto/releases (release 0.1.7)`.
  - "Source at this commit": the URL equals `https://github.com/auric/arbareto/tree/74aecb8bc50a7b84c6d343c7e82b106d2e1a6039`. HTTP 200.
  - "Hunspell source": the URL equals `https://github.com/auric/arbareto/releases/download/v0.1.7/arbareto-0.1.7-hunspell-source.tar.gz`. HTTP 200.
  - Control for each URL: a copy with a changed last character gives `mismatch`.
  - Uninstall as `arbstd`: exit 0. The key, the folder, and the shortcut are absent.
- Kit gap (from the orchestrator's report): after each run, Windows started a new idle `WindowsSandboxServer` within 2 s, and `wsb list` was empty. The driver refuses to start while any `WindowsSandbox*` process runs (exit 10). The orchestrator stopped each server before the next run. Task T042 holds the fix.
- `OBSERVATION T030 v0.1.7: release installer a4706a64…, 14 of 14 checks; About Build: 0.1.7 74aecb8b, Preview; DisplayVersion 0.1.7; uninstall exit 0`
- `OBSERVATION T039 v0.1.7: a4706a646567623a62b3e220af2c6be4acf1314aa23e5a9119b8fea66e4cf736; 34 of 34; app owner arbstd; About source and Hunspell lines equal; tag-source URL equal, HTTP 200; hunspell-source URL equal, HTTP 200; uninstall exit 0`

### v0.1.8 pre-tag verification (2026-12-20, merge b5146c47)

- Source: the gate logs in local scratch (`v018-gate`) and read-only Git commands. This record follows the v0.1.7 record.
- Package: freeze #4 31bb570b. Release package app copy, `arbareto.exe` SHA-256 e9c7500d25a20662ad5840ad18e683b4a09f402862969fcbedbdd4595e29abca. The `ORIGIN` dry run names this copy.
- Test-only fixes after the freeze: 2c5d2eae (T017, `tests/windows/commit-menu-packaged.test.ts`) and ffc78390 (027 T047, `tests/wsl/autofetch.test.ts` and `tests/git/autofetch-gate.test.ts`). Records commit: 9b407a95.
- M = b5146c47, the merge of `origin/main` 1252f684 and 9b407a95. The tree of M equals the tree of 9b407a95.
- Tag-tree delta: `git diff --name-only 31bb570b b5146c47 -- src src-tauri scripts package.json bun.lock .github` lists nothing. `-- tests` lists only the three files of the two test-only fixes.
- Gate: every functional test is green on the release package. G3 had one red (010 T017, a UIA read race in the test); the test-only fix 2c5d2eae passed 10 of 10 loop runs. G2 `test:all` at 2c5d2eae had two reds, both in `tests/wsl/autofetch.test.ts` and both test faults; the test-only fix ffc78390 passed the rerun of the changed files (WSL 4 of 4, gate file 30 of 30, each with a red control). The user chose this rerun of the changed files instead of a full G2 rerun (2026-12-19).
- The perf misses that the user waived to 0.1.9 are in the feature records of 001 (T425, WebView2 158), 008, 010, 012, 013, 014, and 015.
- WSL final at ffc78390 (2026-12-20): `tests/wsl/autofetch.test.ts` on Ubuntu-26.04 4 pass, 0 fail; its control mutation gave 1 fail. `tests/git/autofetch-gate.test.ts` 30 pass, 0 fail. `tests/wsl/registration.test.ts` on Ubuntu-24.04 46 pass, 5 skip, 0 fail; both F24 cases pass. Linux check `cargo check --locked` in Ubuntu-26.04 `EXIT=0`.
- T3 on M: the P2 private-path scan has 0 new hits. `scripts/pre-push.ts` exit 0. The tree grep has 0 new hits against 1252f684. The message grep on 1252f684..M has 0 hits.
- T3 R3: all steps exit 0. Groups 1 pass, 0 fail. Release tests 86 pass, 0 fail.
- T3 R5 read-back: releases v0.1.7 to v0.1.0 each `false true true`. `main` is 1252f684. No v0.1.8 ref exists.
- Release dry run (2026-12-20): run 50616480352 on M. `build` success, `publish` skipped. Only `release.yml` runs on that branch. `sums.ts verify` exit 0. `sha256sum --check` exit 0. Archive check `ARCHIVE RESULT EQUAL`: hunspell 721 of 721, hunspell-wasm 51 of 51. Dry-run installer SHA-256 292ef0fb….
- Sandbox runs of the dry-run installer, logs in local scratch (`v018-t030-dry`, `v018-t039-dry`, `v018-upgrade-dry`): T030 passed 14 of 14 checks; T039 passed 34 of 34; the upgrade from the v0.1.7 release installer (`a4706a64…`) passed 32 of 32.
- The branch `release-dry-run` was deleted after T5.
- T026 did not run for 0.1.8, as for 0.1.6 and 0.1.7. The Actions dry-run build of M is the build evidence.
- Sandbox T030 and T039 on the release installer: passed on 2026-12-20, see "v0.1.8 Sandbox runs".
- `OBSERVATION v0.1.8 pre-tag: M b5146c47 has the tree of records 9b407a95; since freeze #4 31bb570b only the test-only fixes 2c5d2eae and ffc78390 changed files outside specs; every functional test green after the test-only fixes, perf misses waived to 0.1.9 in the feature records; WSL final and Linux check exit 0; P2 0 new hits; R3 exit 0; R5 as expected; dry run 50616480352 on M build success, publish skipped, ARCHIVE RESULT EQUAL; dry-run installer 292ef0fb… T030 14 of 14, T039 34 of 34, upgrade from 0.1.7 32 of 32; T026 not run; Sandbox T030 and T039 on the release installer passed (v0.1.8 Sandbox runs)`

### v0.1.8 release (2026-12-20, GitHub, tag commit f5b0aec5)

- Logs in local scratch (`v018-gate`, steps T7 and T8).
- The annotated tag `v0.1.8` (tag object 1c00c4e8) points to f5b0aec5db0e5fc4562c84f8687a877cc3875f9e. f5b0aec5 is the head of `origin/main`. No `release-dry-run` branch exists.
- Run https://github.com/auric/arbareto/actions/runs/50619225709, head f5b0aec5. It is the only run for f5b0aec5.
- `build`: 11:28:40Z to 11:37:51Z, 9 min 11 s. The SC-006 limit is 90 min.
- The user `auric` approved the `publish` job. The record does not give the approval time. `publish` waited for the approval from 11:37:51Z and ran from 15:17:55Z to 15:18:26Z.
- Release "Arbareto Preview v0.1.8": published 2026-12-20T15:18:22Z, `isDraft` false, `isPrerelease` true, `isImmutable` true. The release was published 27 s after the publish job start. The approval time is not recorded, so the record gives no approval-to-published bound for SC-006.
- Approval time (read 2026-12-20, read-only `gh api`, the source of the v0.1.4 to v0.1.7 records): deployment 8703823523 (environment `release`, ref `v0.1.8`, sha f5b0aec5) has these statuses: `waiting` at 11:37:53Z (two), `queued` at 15:17:52Z, `in_progress` at 15:17:55Z, `success` at 15:18:27Z. The change from `waiting` to `queued` at 15:17:52Z is the approval time. SC-006: approval to published is 30 s (limit 15 min). This supersedes the line above.
- `releases/latest` gives HTTP 404. So no release is latest.
- The publish log has no `RELEASE_CHECK` refusal. `GH_TOKEN` occurs only in the step "Publish the release".
- The release body holds the SmartScreen note (body line 79) and the attestation command with `--signer-workflow` (body line 97).
- Against v0.1.7, the release differs only in version strings, dates, sizes, and digests. The notices file has the same SHA-256 as in v0.1.7.
- Release files, size in bytes, and SHA-256 (API digest):
  - `Arbareto_0.1.8_x64-setup.exe`: 46,729,764, `75ed1bd4904529000e47b6e09a2a69f43b8ad6d265424626b3685748f8daa9e5`.
  - `arbareto-0.1.8-hunspell-source.tar.gz`: 2,211,104, `e2937c23bd4bac3da88399ffba2c8d7a7a1871d88849e7249122ef73c445159e`.
  - `arbareto-0.1.8-third-party-notices.txt`: 650,553, `fb44124538c2b08f4791b92e362ce14a028180a0f1d799172adcac4469e41eeb`.
  - `SHA256SUMS.txt`: 304, `905168802ae7064e423fd62730f60cd9ce1858f437960fe26c08bfce99fd2586`.
- The four downloads without a token have the SHA-256 of the API digests.
- `sha256sum --ignore-missing --check SHA256SUMS.txt` exit 0 with OK for the three listed files. `sums.ts verify` exit 0.
- `gh attestation verify --signer-workflow auric/arbareto/.github/workflows/release.yml` on each of the four files exit 0. Each attestation record names the signer `release.yml@refs/tags/v0.1.8` and the source digest f5b0aec5db0e5fc4562c84f8687a877cc3875f9e.
- Controls: a copy of the installer with one changed byte gives exit 1. The real installer with the signer workflow `other.yml` gives exit 1.
- The About URLs give HTTP 200: `tree/f5b0aec5…` and `releases/download/v0.1.8/arbareto-0.1.8-hunspell-source.tar.gz`.
- The release installer hash differs from the dry-run hash (292ef0fb…). The two are separate builds.
- T026 did not run for 0.1.8, as for 0.1.6 and 0.1.7. The dry-run Actions build is the build evidence (pre-tag record).
- `OBSERVATION v0.1.8 release: v0.1.8 at f5b0aec5 (tag object 1c00c4e8), prerelease, immutable, not latest, four files; build 9 min 11 s; publish approved by the user, published 27 s after the publish start, approval time not recorded (added 2026-12-20: approval 15:17:52Z from the deployment statuses, 30 s to published); downloads equal the API digests; sha256sum and sums verify OK; attestation exit 0 on four files with the release.yml signer, tamper and wrong-signer controls exit 1`

### v0.1.8 Sandbox runs (2026-12-20, reference host)

- Source: `v018-t030-rel` and `v018-t039-rel`, and the T8 record of `v018-gate`, in local scratch.
- Installer: the downloaded release installer, SHA-256 75ed1bd4904529000e47b6e09a2a69f43b8ad6d265424626b3685748f8daa9e5, commit f5b0aec5.
- Before each run, `wsb list` was empty and no Sandbox process ran.
- T030 on the release installer (`75ed1bd4…`): 14 of 14 checks pass, 0 fail, 0 skip, driver exit 0.
  - `DisplayVersion=0.1.8`. About: `Build: 0.1.8 f5b0aec5db0e5fc4562c84f8687a877cc3875f9e`.
- T039 on the release installer: 34 of 34 checks pass, 0 fail, 0 skip, driver exit 0.
- The upgrade and uninstall kit ran only on the dry-run installer (32 of 32, pre-tag record), as in v0.1.7.
- Kit gap of T042: before each run, the runner stopped the `WindowsSandboxServer` that appeared after its own `wsb list` call, and recorded its PID. The runner does not stop a server after the run. Runner file: local scratch `run-kit.ps1`, SHA-256 32cfc083b55088c346373d8f27a46f5039d5bf13930aa36737ae83b6c0333512.
- `OBSERVATION T030 v0.1.8: release installer 75ed1bd4…, 14 of 14 checks; About Build: 0.1.8 f5b0aec5; DisplayVersion 0.1.8; driver exit 0`
- `OBSERVATION T039 v0.1.8: 75ed1bd4904529000e47b6e09a2a69f43b8ad6d265424626b3685748f8daa9e5; 34 of 34; driver exit 0`

### v0.1.9 pre-tag verification (2026-12-29, dry-run merge 49ad0269)

- Source: the gate logs in local scratch (`v019-gate`) and read-only Git commands. This record follows the v0.1.8 record.
- User decisions: on 2026-12-27, the user allowed the push of the code to the temporary public branch `release-dry-run`. On 2026-12-29, the user started the trial. Neither decision covers a push to `main`, the tag, or the release.
- Package: app copy of 902692b8, `arbareto.exe` SHA-256 163b9e82…, `arbareto-git.exe` SHA-256 3a2a46bf…. The `arbareto-git.exe` of the dry-run installer has the same SHA-256.
- Dry-run merge: 49ad0269, the merge of `origin/main` 7b2b7f9c and 945782b9. Its tree equals the tree of 945782b9.
- Delta since the package: `git diff --name-only 902692b8 49ad0269 -- src src-tauri package.json bun.lock .github` lists nothing. `-- scripts` lists only `scripts/private-paths.ts`. `-- tests` lists test files only.
- Gate: every functional test is green. Git tests in parallel 4,423 pass. Serial tests 876 pass, 22 skip. Every packaged file is green in the Windows Sandbox at 100 % text size. The 44 WSL files are green on Ubuntu-26.04.
- `tests/wsl/registration.test.ts` on Ubuntu-24.04 at 49ad0269: 46 pass, 6 skip, 0 fail. `cargo check --locked` in Ubuntu-26.04 at 49ad0269: `EXIT=0`.
- The user accepted the missed speed and memory budgets on 2026-12-26 and 2026-12-29. The values are in the feature records, among them 013 T102 and 014 T054. 004 T195 ships as an open case (user decision 2026-12-27).
- Pre-upload checks on 49ad0269: install, typecheck, schemas, groups, and the release check exit 0. Release tests 86 pass, 0 fail. The pre-push scan passed at the push.
- Read-back 2026-12-29: `main` is 7b2b7f9c. No v0.1.9 ref exists. Immutable releases are on. The environment `release` has a reviewer.
- Release dry run (2026-12-29): run 52522973390 on 49ad0269. `build` success in 9 min 29 s, `publish` skipped. Runner image `windows-2025-vs2026` 20261213.340.1, as for v0.1.8. `sums.ts verify` exit 0. Archive check `ARCHIVE RESULT EQUAL`: hunspell 721 of 721, hunspell-wasm 51 of 51. The notices file names Bun 1.5.0.
- Dry-run installer: SHA-256 8d28c5f9…, 67,386,631 bytes. The v0.1.8 dry-run installer had 46,730,777 bytes. `arbareto-git.exe` grew from 117,579,264 to 164,936,704 bytes. The growth came with the first local build on Bun 1.5.0 (T435). No budget sets a limit for these values.
- Sandbox runs of the dry-run installer, logs in local scratch (`v019-t030-dry`, `v019-t039-dry`, `v019-upgrade-dry`): T030 passed 14 of 14 checks; T039 passed 34 of 34; the upgrade from the v0.1.8 release installer (75ed1bd4…) passed 32 of 32.
- Update check on the installed programs of the dry-run installer (018 T051, Windows Sandbox): 1 pass, 0 fail. The first start skipped the case, because it used the wrong Sandbox account.
- The branch `release-dry-run` was deleted after these runs.
- T026 did not run for 0.1.9, as for the releases since 0.1.6. The Actions dry-run build is the build evidence.
- The user then approved the push to `main`, the tag, and the release. The release record follows.

### v0.1.9 release (2026-12-29, GitHub, tag commit c4a54166)

- Logs in local scratch (`v019-gate`).
- User decision: on 2026-12-29, the user approved the push to `main`, the tag, the release, and one more CHANGELOG line about the installer size.
- The annotated tag `v0.1.9` (tag object 09d3adb4) points to c4a54166bfd1874ca858085788ca3be47c9c9c02, the merge of 7b2b7f9c and 711cbd6a. c4a54166 was the head of `origin/main` at the tag push. No `release-dry-run` branch exists.
- Delta to the dry-run merge 49ad0269: `CHANGELOG.md`, `README.md`, and records in `specs` only.
- Checks on c4a54166 before the push: install, typecheck, schemas, groups, and the release check exit 0. Release tests 86 pass, 0 fail. The pre-push scan passed.
- Run https://github.com/auric/arbareto/actions/runs/52542864616, head c4a54166. It is the only run for c4a54166.
- `build`: 14:36:08Z to 14:42:52Z, 6 min 44 s. The SC-006 limit is 90 min. Runner image `windows-2025-vs2026` 20261213.340.1.
- The user `auric` approved the `publish` job. Deployment 8933529185 changed from `waiting` to `queued` at 14:58:56Z. `publish` ran from 14:58:58Z to 14:59:43Z.
- Release "Arbareto Preview v0.1.9": published 14:59:40Z, `isDraft` false, `isPrerelease` true, `isImmutable` true. SC-006: approval to published is 44 s (limit 15 min).
- `releases/latest` gives HTTP 404. So no release is latest.
- The publish log has no `RELEASE_CHECK` refusal. `GH_TOKEN` occurs only in the step "Publish the release".
- The release body holds the SmartScreen note (body line 129) and the attestation command with `--signer-workflow` (body line 147).
- Release files, size in bytes, and SHA-256 (API digest):
  - `Arbareto_0.1.9_x64-setup.exe`: 67,389,766, `c64fae4fb104092546d64edf5ecd4f0b82e23a7b8bcb55ac63ab49b40353496c`.
  - `arbareto-0.1.9-hunspell-source.tar.gz`: 2,211,104, `a1c8511bc7e08f7bbcd3560c5946b186fadf95e382c24a25b6923aa83594d131`.
  - `arbareto-0.1.9-third-party-notices.txt`: 650,542, `765fb55890b7b76b8d8e21fa0322d84c46f9de0ea3af96d1bdca643101bb9ef2`.
  - `SHA256SUMS.txt`: 304, `1029386a93bce977f40c5c6d76629fc9f71a7399abdd6ad4feedf55d82e8d18c`.
- The release files equal the build artifact files byte for byte. `sha256sum` and `sums.ts verify` exit 0.
- Archive check of the source archive: `ARCHIVE RESULT EQUAL`.
- `gh attestation verify` with the signer `release.yml`, the tag ref, and the source digest c4a54166: exit 0 on each of the four files. Controls: a changed `SHA256SUMS.txt` gives exit 1. The signer workflow `other.yml` gives exit 1.
- The About URLs give HTTP 200: `tree/c4a54166…` and `releases/download/v0.1.9/arbareto-0.1.9-hunspell-source.tar.gz`.
- T026 did not run for 0.1.9 (pre-tag record).

### v0.1.9 Sandbox runs (2026-12-29, reference host)

- Source: `v019-t030-rel`, `v019-t039-rel`, and `v019-upgrade-rel` in local scratch. Each kit ran once on the downloaded release installer `c64fae4f…`.
- `OBSERVATION T030 v0.1.9: release installer c64fae4f…, 14 of 14 checks; About Build: 0.1.9 c4a54166; DisplayVersion 0.1.9`
- `OBSERVATION T039 v0.1.9: c64fae4f…, 34 of 34 checks`
- `OBSERVATION upgrade v0.1.8 to v0.1.9: c64fae4f…, 32 of 32 checks`
- The installer writes exactly three files. `arbareto-git.exe` (`3a2a46bf…`) and `uninstall.exe` equal the dry-run files. `arbareto.exe` (`cf463dad…`) has the same size as the dry-run file and differs in 113 bytes.
- The update check (018 T051) ran on the dry-run programs only.
