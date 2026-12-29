# Tasks: Commit Options

**Input**: Design documents from `specs/020-commit-options/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/operations.md, quickstart.md

**Tests**: required. Each story writes its tests first and sees them fail before the implementation.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: The task touches different files from the other `[P]` tasks of its group and depends on no incomplete task of that group. A sub-heading starts a new group. "Depends on" names the exact order.
- **[Story]**: The user story of spec.md (US1 to US7).
- **Local tags**: `Local: Rust` needs the local Rust toolchain. `Local: Windows` needs the Windows reference host. `Local: package` needs a packaged build. `Local: WSL` needs `Ubuntu-26.04` with Git 2.55 and runs alone on the host. Cloud sessions do not run these tasks. A skip never counts as a pass.
- **Earlier specs**: T003 holds the only edits of `specs/003-remote-sync/`, `specs/004-workbench-ux/`, and `specs/010-commit-menu/`.
- **Portability**: Shared TypeScript code and the generic test harness hold no Win32 FFI. Windows-only behavior stays in `src-tauri/src/` and `tests/windows/`.

## Harness and tick rules

- The 001 "Test harness rules" stay in force: `printOrigin`, one control mutation per verification, Git through `tests/git/git-binary.ts`, capability skips, `tests/groups.json`, `OBSERVATION` lines, owned fixture roots, and the source headers.
- Every Git test uses an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. No test touches a real repository, the user's configuration, or a real distro user's files.
- Oracles: Git's own `commit --signoff`, `commit --author`, `commit --fixup`, `commit --squash`, and `rebase --autosquash` on a copy. Tests compare HEAD, `cat-file commit` bytes, `ls-files -z --stage`, and working bytes by SHA-256.
- A test that asserts a refusal asserts its code and reason, never a message text.
- Each verification runs one control mutation that turns its suite red. The task states which one.
- `tests/groups.json` is shared. Only the tasks that say so edit it, and they are never `[P]`.
- A probe task has no implementation. It prints `OBSERVATION <task ID>: <probe> <result>` with the Git version. A failed probe is a finding, not a red task.
- App runs set `ARBARETO_PROFILE_ROOT` to a scratch folder. Packaged runs use an app-folder copy, and the dry run `ORIGIN` must name that copy.
- A task is ticked only after a green run that verifies it, with `ORIGIN` lines in the checkout under test.

---

Moved to 0.1.9 (user decision 2026-12-15): T029, T030, T031.

- These tasks are User Story 4 (fixup and squash commits). They stay open. 0.1.8 does not ship US4.
- At HEAD 603c16b3, `readFixupTarget` has no renderer caller, and no caller passes the CommitTray `fixup` prop.
- Moved in part: T003 (the 010 note for the two History items), T016 (the `readFixupTarget` entries), T038 (the T031 test file), T039 (the T029 cases), T040 (the History items and the squash text). The other parts of these tasks stay in 0.1.8.
- Correction 2026-12-20: the `readFixupTarget` entries of T016 are built and shipped in 0.1.8 (commit 5bcc7ef1: `src-tauri/build.rs:94`, `src-tauri/src/lib.rs:193`, `src/frontend/bridge.ts:124`). 0.1.9 adds only the renderer caller (T031). The perf and WSL tasks T011, T039, and T041 did not run before the 0.1.8 release: Target: 0.1.9 (user decision 2026-12-20). T045 to T047 (post-release review, added 2026-12-20) and T048 to T050 (follow-up review, added 2026-12-20) are 0.1.9.

---

## Phase 1: Setup — documents, doc notes, mockup, user review

- [x] T001 Write `specs/020-commit-options/spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/operations.md`, `quickstart.md`, and `checklists/requirements.md`.
- [x] T002 Write `specs/020-commit-options/tasks.md` and run `/speckit-analyze` with `SPECIFY_FEATURE_DIRECTORY=specs/020-commit-options` and `SPECIFY_FEATURE_NO_PERSIST=1`. Fix every CRITICAL and HIGH finding. Depends on T001.
- [x] T003 Add the notes "Changed by 020 (date): …" at the end of each cited requirement, and change no test file: `specs/003-remote-sync/spec.md` FR-038 (FR-031), `specs/004-workbench-ux/spec.md` FR-098 and FR-099 (options apply to an amend; amend, fixup, and squash exclude each other), `specs/010-commit-menu/spec.md` scope (two History items, FR-013). Depends on T005.
  - Open (2026-12-11): the 003, 004, and 010 notes are not written. T005 comes first.
  - Unblocked (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). The notes are still not written.
  - Status 2026-12-20: 020 shipped in 0.1.8, and the 003 FR-038 and 004 FR-098, FR-099 notes are still not written. They go into specs outside 020, so the 2026-12-20 record batch did not write them. The 010 part is 0.1.9. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the notes are in 003 FR-038, 004 FR-098 and FR-099, and 010 FR-011.
- [x] T004 Build the mockup boards M1 to M6 of plan.md through the `arbareto-ux` skill, as a static HTML file in local scratch with sample data marked as sample. Use only plan.md texts. Depends on T001.
  - (closed) Open (2026-12-11): the mockup does not exist. The batch test queue checks no mockup.
  - Done (2026-12-11, late batch): the mockup exists in local scratch with boards M1 to M6, and the user approved it as recommended. The review added four new texts to plan.md Texts, each tagged "(approved 2026-12-11)". This note replaces the earlier "Open" note.
- [x] T005 Present the T004 mockup and plan.md "User decisions needed" (U-2 to U-8) to the user in the batched review. Record each answer in spec.md Clarifications (a new session) and in plan.md. Update the texts and FRs that an answer changes, then run `/speckit-analyze` again. **Gate: no UI implementation task (T031, T037) starts before T005.** Depends on T004.
  - (closed) Open (2026-12-11): needs the user review.
  - Decided (2026-12-11): the user approved U-2 to U-8 as stated. spec.md Clarifications session 2026-12-11 and plan.md record it. The T004 mockup review is still open.
  - Done (2026-12-11, late batch): the user approved the T004 mockup as recommended, with its texts and layout answers, and the FR-036 identity environment rule. spec.md session "User decision 2026-12-11 (late batch)", plan.md D5, D8, Texts, and research.md R11 record it. `/speckit-analyze` ran again after the records. The UI gate is open.

---

## Phase 2: Foundational — Git probes, contracts, argument builders

- [x] T010 Run every probe of research.md R2, R3, R5, R6, R8, R11, and R12, and the "Open probes", on the selected Git for Windows. Record which identity environment variables the 001 environment policy passes to Git (R11). Update research.md with the `OBSERVATION` results. Local: Windows. Depends on T001.
  - Open (2026-12-11): probe task. research.md holds T010 `OBSERVATION` records. The batch test queue runs no probe, so a review of these records closes the task.
  - Status 2026-12-20: nobody recorded that review before the 0.1.8 release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 accepts the records. The last probes of R2, R6, and R12 are in research.md (36963584).
- [x] T011 Run the T010 probes on Git 2.55 in `Ubuntu-26.04`. Update research.md. Local: WSL. Depends on T010.
  - Open (2026-12-11): needs a WSL run.
  - Status 2026-12-20: not run before the 0.1.8 release. Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/wsl/commit-options-facts.test.ts` holds the probes. Open: the WSL run and the records in research.md.
  - Status 2026-12-25: the probe ran on `Ubuntu-26.04` with Git 2.55.0 (code of 196615d6). Every observation matches. research.md "Observations" holds the record. This task waits only for T010.
  - Done 2026-12-25: T010 is done. The probes of R2, R6, and R12 give equal results on Git 2.55.0 (36963584).
- [x] T012 [P] Write failing contract tests in `tests/contracts/commit-options-schema.test.ts`: `validAuthor` accepts and refuses each form of research.md R3 (empty name, empty email, `<`, `>`, LF, CR, NUL, each crud byte at each edge, 1,025 bytes); `CommitOptions` refuses unknown keys; `reviewCommit` refuses `amend` with `options.fixup`; `commit` with `fixup.kind = "fixup"` refuses a non-empty message. Control mutation: drop the edge check from `validAuthor`. Depends on T001.
  - Done (2026-12-11, batch test queue): run r1 on the committed tree, 1,318 pass, 0 fail. `ORIGIN` lines name the checkout under test. Control c1 (drop the edge check from `validAuthor`) turned red.
- [x] T013 [P] Write failing contract tests in `tests/contracts/commit-args.test.ts` for `commitArgs(options)` (`commands.ts`) and `amendArgs(options)` (`workbench-commands.ts`): the exact arrays of plan.md D2 for each option set; a fixup has `--no-edit --fixup=<oid>` and no `--file=-`; a squash has `--squash=<oid>` before `--file=-`; no array for any option set holds `--no-verify` or `-n` (constitution I). Control mutation: append `--no-verify` for a squash. Depends on T001.
  - Done (2026-12-11, batch test queue): run r1, 1,318 pass, 0 fail. `ORIGIN` lines name the checkout under test. Control c2 (append `--no-verify` for a squash) turned red.
- [x] T014 Implement `src/contracts/commit-options.ts` (`validAuthor`, `CommitOptions`, `FixupTarget`) and the Δ2 to Δ8 schemas in `src/contracts/envelope.ts` and `src/contracts/operations.ts`. Add the limits (500 commits, 30 entries, 4 MiB, 1,024 bytes) to `src/contracts/limits.ts`. Regenerate `src/contracts/schemas/`. T012 turns green. Depends on T012.
  - Done (2026-12-11, batch test queue): the T012 tests pass in run r1 (1,318 pass, 0 fail). `ORIGIN` lines name the checkout under test. Control c1 turned red.
- [x] T015 Implement the D2 argument builders in `src/git-service/commands.ts` and `amendArgs` in `src/git-service/workbench-commands.ts`, plus `earlierMessagesArgs`, `commitTemplateArgs`, and `isAncestorArgs`. T013 turns green. Depends on T013, T014.
  - Done (2026-12-11, batch test queue): the T013 tests and the read-array test pass in run r1 (1,318 pass, 0 fail). `ORIGIN` lines name the checkout under test. Controls c2 and c10 (drop `--encoding=UTF-8` from the D4 check read) turned red.
- [x] T016 Add the four allow-list entries for `readCommitIdentity`, `readEarlierMessages`, `readCommitTemplate`, and `readFixupTarget` in `src-tauri/src/ipc.rs` with their shell tests. Add the four handler functions to `src-tauri/src/ipc.rs`. Add the four command names to `src-tauri/build.rs`. Register the four handlers in `src-tauri/src/lib.rs`. Add the four bridge methods to `src/frontend/bridge.ts` and their `SAMPLE_CALLS` entries to `tests/contracts/bridge.test.ts`. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml`. Local: Rust. Depends on T014.
  - Open (2026-12-11): needs the Rust shell. The commit has no `build.rs`, `ipc.rs`, or `lib.rs` change. `tests/contracts/bridge.test.ts` (not in the queue) cannot pass yet. It needs the `build.rs` names, the `src/frontend/bridge.ts` methods, and the `SAMPLE_CALLS` entries (`bridge.test.ts:225-236`).
  - Status 2026-12-20: the line above is stale. Commit 5bcc7ef1 built the four reads in `src-tauri/build.rs:94`, `src-tauri/src/lib.rs:193`, and `src/frontend/bridge.ts:124`, with the `bridge.test.ts` samples (T044). 0.1.8 ships them. Not ticked: no recorded `cargo test --locked` run names this task. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the Rust tests on 7e3fbc15 are green (916 pass, 0 fail). The contract run on the same tree is green too (10,914 pass, 0 fail) and holds `bridge.test.ts`.
  - Control 2026-12-24: a misspelled `readFixupTarget` in the allow-list of `ipc.rs` turned `the_allowlist_holds_the_commit_option_reads` red. No `read_fixup_target` in `build.rs` turned two cases of `bridge.test.ts` red (21 pass before). The green Rust run holds 71 tests (0 fail). Each file came back by SHA-256.
- [x] T017 [P] Write failing Git tests in `tests/git/commit-identity.test.ts` for `readCommitIdentity`: each key order case of research.md R11 (`author.*` over `user.*`, `committer.*` over `user.*`, last value wins, each missing key gives `IDENTITY_MISSING` with the key). Control mutation: read `user.email` before `author.email`. Depends on T014.
  - Done (2026-12-11, batch test queue): run r2, 41 pass, 1 skip (T032), 0 fail. `ORIGIN` lines name the checkout under test. Control c3 (read `user.email` before `author.email`) turned red.
- [x] T018 Implement `readCommitIdentity` in `src/git-service/commit-options.ts` on the 004 config list parse. T017 turns green. Depends on T017.
  - Done (2026-12-11, batch test queue): the T017 tests pass in run r2 (41 pass, 1 skip, 0 fail). `ORIGIN` lines name the checkout under test. Controls c3, c11, c12, c14, and c15 turned red.

**Checkpoint**: contracts, arguments, and identity are ready. Stories can start.

---

## Phase 3: User Story 1 — Earlier messages (P1)

- [x] T020 [P] [US1] Write failing Git tests in `tests/git/commit-earlier-messages.test.ts`: two authors; case-only email difference; duplicate texts; 31 own messages; 501 commits; a NUL message (built with `hash-object -w --literally`) shows the text that `git log` prints; a 64 KiB + 1 message and a message that does not convert to UTF-8 are counted in `excluded`; the 4 MiB bound with `partial`; unborn; missing identity; a broken field count gives `MALFORMED_GIT_OUTPUT`; Cancel ends the process. Oracle: an independent `git log` read and the FR-017 rules in the test. Control mutation: compare emails case-insensitively. Depends on T018.
  - Open (2026-12-11): no test covers the broken field count (`UNKNOWN_FORM`). The other cases pass in run r2, and control c4 turned red.
  - Doc fix (2026-12-11, applied to the task text 2026-12-20): read `MALFORMED_GIT_OUTPUT` for `UNKNOWN_FORM` in this task. contracts/operations.md Δ5 and research.md R5 name `MALFORMED_GIT_OUTPUT`. `src/contracts/errors.ts` has no `UNKNOWN_FORM` code.
  - Status 2026-12-20: the `MALFORMED_GIT_OUTPUT` case is still missing. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-25: the `MALFORMED_GIT_OUTPUT` case is in `tests/git/commit-earlier-messages.test.ts`. T021 records its green run (7e3fbc15).
- [x] T021 [US1] Implement `readEarlierMessages` (plan.md D6) in `src/git-service/commit-options.ts`. T020 turns green. Depends on T020.
  - Open (2026-12-11): T020 is open. The `MALFORMED_GIT_OUTPUT` case has no test.
  - Doc fix (2026-12-11, applied 2026-12-20): read `MALFORMED_GIT_OUTPUT` for `UNKNOWN_FORM` in this task (contracts/operations.md Δ5).
  - Done 2026-12-22: `tests/git/commit-earlier-messages.test.ts` is green on 7e3fbc15 (one run of three files, 33 pass, 0 fail, 0 skip). `ORIGIN` lines name the checkout under test. The file holds the `MALFORMED_GIT_OUTPUT` case. T020 is done, and its control c4 turned red.
- [x] T022 [P] [US1] Write failing renderer tests in `tests/contracts/commit-earlier-messages.test.tsx`: each picker state; the data-model §5 insert rule with the confirmation and Cancel focused; amend text replace; unavailable during a fixup; focus back to the editor; the row font class is `font-mono`; the 006 spell check marks a misspelled word in inserted text (FR-034). Control mutation: insert without the confirmation. Depends on T014, T005.
  - Open (2026-12-11): needs T005. The renderer test file does not exist.
  - Unblocked (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). The renderer test file does not exist yet.
  - Written (2026-12-11): the tests exist in `tests/contracts/commit-earlier-messages.test.tsx` with the shared double `tests/contracts/commit-options-fake.tsx`. They are not run. They stay red until T037.
  - Added (2026-12-11): two tests cover the layout answers of 2026-12-11. Replace in the replace confirmation has the `danger-button` class. The unavailable Earlier messages button has a tooltip with its name and the reason `T-earlier-fixup`. The T034 confirmation test checks the danger style too.
  - Status 2026-12-20: the "not run, red until T037" line is stale. T037 is built (ccce6030), and `bun run test:contracts` on 676ec1ae ran this file green (7,904 pass, 0 fail; T044). Not ticked: the named control (insert without the confirmation) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the named control (insert without the confirmation) turns "a box with other text asks first" red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 4: User Story 2 — Sign-off (P1)

- [x] T023 [P] [US2] Write failing Git tests in `tests/git/commit-signoff.test.ts`: the commit bytes equal Git's own `commit --signoff` on a copy; an existing identical last trailer gives one copy; amend with sign-off; the D4 reconcile check gives `SIGNOFF_MISSING` when a `commit-msg` hook (approved) removes the trailer. Control mutation: drop `--signoff` from the arguments. Depends on T015.
  - Done (2026-12-11, batch test queue): run r2, 41 pass, 1 skip (T032), 0 fail. `ORIGIN` lines name the checkout under test. Control c5 (drop `--signoff` from the arguments) turned red.
- [x] T024 [US2] Implement sign-off in `src/git-service/commit.ts` and `commit-review.ts` (option binding, D4 check). T023 turns green. Depends on T023.
  - Done (2026-12-11, batch test queue): the T023 tests pass in run r2 (41 pass, 1 skip, 0 fail). `ORIGIN` lines name the checkout under test. Control c5 turned red.
- [x] T025 [P] [US2] Write failing renderer tests in `tests/contracts/commit-signoff.test.tsx`: the trailer line from `readCommitIdentity`; `T-signoff-noident` when the committer email is missing; persistence in `arbareto.signoff.v1` per `worktreeKey`; malformed storage reads as empty; the list holds at most 1,000 entries. Control mutation: store the state window-wide. Depends on T014, T005.
  - Open (2026-12-11): needs T005. The renderer test file does not exist.
  - Unblocked (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). The renderer test file does not exist yet.
  - Written (2026-12-11): the tests exist in `tests/contracts/commit-signoff.test.tsx`. They also check `options.signoff` in the review and the commit, and the `T-changed-signoff` text (approved by the user 2026-12-11). They are not run. They stay red until T037.
  - Status 2026-12-20: the line above is stale. `bun run test:contracts` on 676ec1ae ran this file green (T044). Not ticked: the named control (store the state window-wide) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the named control (store the state window-wide) turns the worktree-key case red. A window-wide read of a correct store also turns it red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 5: User Story 3 — Author override (P2)

- [x] T026 [P] [US3] Write failing Git tests in `tests/git/commit-author.test.ts`: author bytes equal the value, committer unchanged; amend with and without an override (FR-012); a refused form starts no Git process; a request whose options differ from the review gives `STALE_REVIEW`; `AUTHOR_DIFFERS` when an approved hook amends the author and leaves one reflog record; two records give `unknown` (001 contract §8; amended 2026-12-22). Control mutation: pass the value without `<email>`. Depends on T015.
  - Open (2026-12-11): the `AUTHOR_DIFFERS` case uses a test seam (the check reads the parent commit), not an approved hook that amends the author. The other cases pass in run r2, and control c6 turned red.
  - Status 2026-12-20: US3 shipped in 0.1.8 with the test seam. The approved-hook case is still missing. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-25: New case: a commit author whose email alone differs gives `AUTHOR_DIFFERS`. Control: a compare of the name only turns it red.
- [x] T027 [US3] Implement the author option in `src/git-service/commit.ts` and `commit-review.ts`. T026 turns green. Depends on T026, T024.
  - Open (2026-12-11): T026 is open.
  - Status 2026-12-20: shipped in 0.1.8 (merge b422a725). Open: the T026 hook case. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done (2026-12-22): commit 6836eae6 added the approved-hook cases, and `tests/git/commit-author.test.ts` is green.
- [x] T028 [P] [US3] Write failing renderer tests in `tests/contracts/commit-author.test.tsx`: prefill from identity; each reason text of plan.md; Commit and Commit and push unavailable while invalid; reset after a started commit in each terminal state; kept after a refusal before the start (FR-002); the committer identity stays shown with an override (FR-011). Control mutation: keep the override after a commit. Depends on T014, T005.
  - Open (2026-12-11): needs T005. The renderer test file does not exist.
  - Unblocked (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). The renderer test file does not exist yet.
  - Written (2026-12-11): the tests exist in `tests/contracts/commit-author.test.tsx`. They also check `options.author` in the review and the commit, and the `T-changed-author` text (approved by the user 2026-12-11). plan.md has no committer text outside the sign-off line, so the FR-011 test reads the committer in that line. They are not run. They stay red until T037.
  - Status 2026-12-20: the line above is stale. `bun run test:contracts` on 676ec1ae ran this file green (T044). Not ticked: the named control (keep the override after a commit) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the named control (keep the override after a commit) turns the reset case red in all five terminal states. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 6: User Story 4 — Fixup and squash (P2)

- [x] T029 [P] [US4] Write failing Git tests in `tests/git/commit-fixup.test.ts`: fixup and squash commit bytes and tree equal Git's own on a copy, with and without sign-off and author; empty and non-empty squash text; a merge target and a root target; a non-contained target gives `FIXUP_NOT_CONTAINED` at the review; HEAD moved between review and run (test seam) gives `STALE_REVIEW` and zero new commits; Cancel during a fixup run (no standard input) ends the process tree and the 001 reconcile reports the actual result; unborn and operation in progress refuse; an empty Staged list refuses; then the 004 rebase with Autosquash equals Git's own `rebase --autosquash` on a copy. Control mutation: skip the run-time ancestor check. Depends on T015.
  - Open 2026-12-11: the 004 service rebase is never called. `tests/git/commit-fixup.test.ts:169` runs plain `git rebase --autosquash` on both repos, and :166-167 create only a fixup commit. The squash case (:48-59) has no sign-off and author variant.
  - Run 2026-12-11: r2 41 pass, 1 skip (T032), 0 fail. Control c7 (skip the run-time ancestor check) turned red.
- [x] T030 [US4] Implement `readFixupTarget` and the fixup and squash run in `src/git-service/commit-options.ts`, `commit.ts`, and `commit-review.ts` (no standard input for a fixup). T029 turns green. Depends on T029, T027.
  - Open 2026-12-11: its test task T029 is open. No test runs the 004 Autosquash rebase (`tests/git/commit-fixup.test.ts:169`), and the squash case (:48-59) has no sign-off and author variant.
  - Run 2026-12-11: r2 41 pass, 1 skip, 0 fail. Control c7 turned red.
  - Done (2026-12-22): `tests/git/commit-fixup.test.ts` runs the 004 Autosquash rebase for a fixup and a squash, and the squash case has the sign-off and author variant. The file is green.
- [x] T031 [US4] Write failing renderer tests, then implement the two History items in `src/frontend/history/CommitActions.tsx` and `commit-texts.ts`, the target chip, the fixup editor state, and the mode rules of data-model §1 and §2 in `src/frontend/commit/CommitTray.tsx` and `src/frontend/state/workbench.ts`. Tests in `tests/contracts/commit-fixup.test.tsx`: availability by `contained`; Amend clears the target and the reverse; the blank-message reason does not apply; focus moves per plan.md D8. Control mutation: leave the target after Amend is checked. Agent: `frontend-implementer`. Depends on T005, T030.
  - Open (2026-12-11): needs T005. No frontend work exists.
  - Update (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). Still blocked by T030.
  - Done (2026-12-22): `tests/contracts/commit-fixup.test.tsx` is green, and the named control turned red. data-model.md §1 and FR-013 hold the accepted deviations. Open: approval of the new texts, and a check in the packaged app.

---

## Phase 7: User Story 5 — Commit template (P2)

- [x] T032 [P] [US5] Write failing Git tests in `tests/git/commit-template.test.ts`: each scope (`local`, `worktree`, `global`, `system` through an owned file); relative path from the worktree top; `~` path; unset (exit 1); missing file; a folder; a named pipe where the platform has one; 64 KiB and 64 KiB + 1; invalid UTF-8; NUL; local and worktree scope without `load` give `repositoryScoped` and zero file opens (test seam counter), and `load: true` reads the file; an `include.path` origin. Control mutation: resolve a relative path against the process folder. Depends on T015.
  - Open (2026-12-11): the named-pipe case skipped in run r2 (missing capability `fifo`), and a skip never counts as a pass. The other cases pass, and controls c8 and c13 turned red.
  - Status 2026-12-20: US5 shipped in 0.1.8 with the named-pipe case skipped on Windows. Run it in WSL with T039. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: the named-pipe case passes on `Ubuntu-26.04` in `tests/wsl/commit-options-wsl.test.ts`. It gives `TEMPLATE_NOT_FILE` and does not block. That case proves the distro read. The pipe case of `tests/git/commit-template.test.ts` still skips on Windows, which has no `mkfifo`. The other cases of that file pass on Windows.
  - Update 2026-12-24 (security review): a relative value of the `global`, `system`, or `command` scope waits for Start from template (FR-028). The new Windows case uses a link to a file outside the repository. The WSL case has the same rows. A second row proves by access time that the shell reads no file after a configuration change.
  - Done 2026-12-25: New cases: a template file that grows above the bound before or after the read gives `TEMPLATE_TOO_LARGE`. Control: no size check after the read turns both red.
- [x] T033 [US5] Implement `readCommitTemplate` (plan.md D7) in `src/git-service/commit-options.ts` on the 005 bounded read and the WSL fact. T032 turns green. Depends on T032.
  - Open (2026-12-11): T032 is open.
  - Status 2026-12-20: shipped in 0.1.8 (merge b422a725). Open: the T032 named-pipe case. The post-release review suspicion T047 also touches this read. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: T032 and T047 are done. A WSL repository reads the template through the `wslFiles` mode `template` (contract Δ6).
- [x] T034 [P] [US5] Write failing renderer tests in `tests/contracts/commit-template.test.tsx`: auto-insert only under FR-025, at open and after a commit empties the box, never for a local or worktree template; Start from template with the confirmation; the note with path and scope; the unchanged-template reason (FR-027) and its return after an edit back; CRLF to LF; no auto-insert during a merge, a rebase, amend, fixup, or squash. Control mutation: auto-insert into a non-empty box. Depends on T014, T005.
  - Open (2026-12-11): needs T005. The renderer test file does not exist.
  - Unblocked (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). The renderer test file does not exist yet.
  - Written (2026-12-11): the tests exist in `tests/contracts/commit-template.test.tsx`. They are not run. They stay red until T037.
  - Status 2026-12-20: the line above is stale. `bun run test:contracts` on 676ec1ae ran this file green (T044). Not ticked: the named control (auto-insert into a non-empty box) has no record. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: the named control (auto-insert into a non-empty box) turns "a box that holds text when the read ends keeps its text" red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

---

## Phase 8: User Story 6 — Commit and push rules (P2)

- [x] T035 [P] [US6] Write failing Git tests in `tests/git/commit-push-options.test.ts` with a local bare remote: sign-off and author reach the pushed commit; amend of a pushed commit with `push: true` gives `AMEND_PUSH_REFUSED`, zero new commits, and zero push processes (process record); `rewritesUpstream: "unknown"` refuses the same way; amend of an unpushed commit with `push: true` commits and pushes. Control mutation: refuse only for `true`. Depends on T024.
  - Open (2026-12-11): no test checks that sign-off and author reach the pushed commit. The unpushed-amend case runs no push and checks only the sign-off. The refusal cases pass in run r2, and control c9 turned red.
  - Status 2026-12-20: US6 shipped in 0.1.8 without the two push cases. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status (2026-12-21): `tests/git/commit-push-options.test.ts` adds "sign-off and author reach the pushed commit" and extends "an amend of an unpushed commit with push commits and pushes, with the options bound". Both push through `reviewSync` and `sync` and read the bare remote with `--format`. The file runs 4 pass, 0 fail. The new cases pass on base 35a17322 too, because the service already holds the D3 refusal. Controls: refuse only for `true` turns "rewritesUpstream unknown refuses the same way" red (1 fail); refuse every amend push turns the unpushed case red (1 fail); no `--author=` argument turns the sign-off and author case red (1 fail). Each file came back by SHA-256. The fixture keeps the `origin/HEAD` symref since the 003 T099 fix. Before T099, a push of the branch that it names ended `completed-with-effects`, so the fixture deleted it.
  - Done 2026-12-22: `tests/git/commit-push-options.test.ts` is green on 7e3fbc15 (one run of three files, 33 pass, 0 fail, 0 skip). `ORIGIN` lines name the checkout under test. The controls are in the line above.
- [x] T036 [US6] Implement the D3 Commit and push refusal in `src/git-service/commit-review.ts` and the `push` flag in `CommitTray.tsx` `activate(true)`. T035 turns green. Depends on T035, T005.
  - Open (2026-12-11): the `push` flag in `CommitTray.tsx` is not built. Needs T005 and T035.
  - Update (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). Still blocked by T035.
  - Status 2026-12-20: the record batch checked the code. The D3 refusal exists in the service. `CommitTray.tsx:424` calls `reviewCommit` with the snapshot, `amend`, and `options` only, and no file under `src/frontend` sends `push: true`. So the "push flag is not built" line still holds. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-20 (follow-up): must-fix M1 of the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md) confirms this gap. Commit and push never sends `push: true`, so the FR-031 refusal never runs (`src/frontend/commit/CommitTray.tsx:424`, `:431`, `activate(push)`). Case: Amend last commit is checked, and HEAD is on the upstream. The user selects Commit and push. The review payload has no `push`, so `commit-review.ts:299` does not refuse. After the FR-100 rewrite dialog and Amend, `onPush` starts a plain push, and Git rejects it as non-fast-forward. The spec asks for no commit and the two-step text. The remote stays safe, because `useSync.ts` starts a force push only from its own confirmation. v0.1.7 had the same flow, so this is an unbuilt requirement, not a regression. Smallest fix: pass `...(push ? { push: true as const } : {})` in both `reviewCommit` payloads of `activate`, and map `AMEND_PUSH_REFUSED` to the approved M6 text. plan.md Constitution Check I now says "Not verified (v0.1.8)". Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): `CommitTray.tsx` `activate(true)` sends `push: true` in both `reviewCommit` payloads, and never in `commit`. `AMEND_PUSH_REFUSED` shows T-amend-push-held for `rewritesUpstream: true` and T-amend-push-unknown for `"unknown"`. `commit-review.ts` needs no change: the D3 refusal exists. New `tests/contracts/commit-amend-push.test.tsx`: "Commit and push sends push: true in the review only, then pushes", "Commit sends no push", two refusal cases (text, no commit, no push, Amend kept), and "the review after the amend trust approval also sends push". On the base `CommitTray.tsx` 4 fail, 1 pass; after the fix 5 pass. Controls: no `push` in the first payload gives 4 fail; no `push` in the trust re-review gives 1 fail; the held text for `"unknown"` gives 1 fail. Each file came back by SHA-256. `bun run test:contracts`: 9,600 pass, 41 skip, 1 todo, 0 fail.
  - Done 2026-12-22: the full contract run on 7e3fbc15 is green (10,914 pass, 0 fail). The run holds `commit-amend-push.test.tsx`. T035 is green. The controls are in the line above.

---

## Phase 9: UI integration (after the T005 gate)

- [x] T037 Implement `src/frontend/commit/CommitOptionsMenu.tsx`, `EarlierMessages.tsx`, `texts.ts`, and the option line of plan.md D8 in `CommitTray.tsx` with the approved texts. T022, T025, T028, and T034 turn green. Keep `font-mono` on the message editor. Agent: `frontend-implementer`. Depends on T005, T021, T024, T027, T033, T036.
  - Open (2026-12-11): needs T005.
  - Update (2026-12-11, late batch): T005 is done; the user approved the local scratch mockup and the U-items (spec.md Clarifications sessions 2026-12-11). Still blocked by T021, T027, T033, and T036.
  - Dependency note (2026-12-11, late batch, analyze): T037 also depends on T016. The renderer calls the four reads through the `src/frontend/bridge.ts` methods that T016 adds.
  - Status 2026-12-20: the "needs T005" and "still blocked" lines are stale. Commit ccce6030 built `CommitOptionsMenu.tsx`, `EarlierMessages.tsx`, `texts.ts`, and the option line, and 0.1.8 ships them (CHANGELOG.md 0.1.8). `bun run test:contracts` on 676ec1ae passed (T044). Not ticked: T021, T027, T033, and T036 are open. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-24: T016, T021, T024, T027, T033, and T036 are ticked. The controls of T022, T025, T028, and T034 are red (2026-12-22). `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24).
- [x] T038 Add the new test files to `tests/groups.json` and run `bun run test:contracts` and `bun run test:git`. Depends on T037, T031.
  - Open (2026-12-11): the new test files are not in `tests/groups.json`. The batch test queue ran single files, not `test:contracts` and `test:git`.
  - Update (2026-12-11): the four renderer test files of T022, T025, T028, and T034 are in `tests/groups.json` ("parallel"). The earlier 020 contract and Git test files are in it already. The `test:contracts` and `test:git` runs are still open.
  - Status 2026-12-20: `bun run test:contracts` passed on 676ec1ae (7,904 pass, 0 fail; T044). The 0.1.8 release gate G2 ran `test:all`. Open: the moved T031 test file. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `test:contracts` is green on 463e877d (11,202 pass, 0 fail, 2026-12-24). The parallel Git files are green on d8d823dd (3,763 pass, 0 fail). One full `bun run test:git` closes this task, because the serial files have no run.
  - Status 2026-12-24: the serial Git group is green on 1564ed8a (47 files, 867 pass, 0 fail, 22 skip). The parallel group is green on d8d823dd. One run of both groups on one commit is still missing.
  - Status 2026-12-25: `test:contracts` on 7c265d4d: 11,558 pass, 0 fail. Missing: the full `test:git`.
  - Status 2026-12-25: `test:contracts` is green on 0795ae82 (11,562 pass). The parallel Git group is green on c5b4483b (4,386 pass). The serial group gave 867 pass and 1 test fault on 389af54b, and the repaired file is green (18 pass). Open: one full `test:git` on one commit.
  - Status 2026-12-25: The full run was split (orchestrator decision 2026-12-25). Contracts ran on 0795ae82, the parallel Git group on c5b4483b, and the serial Git group on 389af54b. `background-fetch.ts`, `session.ts`, and `trust.ts` changed after c5b4483b. Open: the parallel Git group on the release code.
  - Done 2026-12-26: `test:contracts` is green on 0795ae82 (11,562 pass). the parallel Git group gave 4,388 pass, 0 fail, 8 skip on 9f2c8ee7 and again on 2f5b5842. The serial Git group is green on 389af54b, with the service code of 9f2c8ee7. So `test:git` is green on that code. The serial group on 2f5b5842 still runs, and this line does not count it. The other commands and the controls are recorded above.
- [x] T044 Update the earlier test files that 020 makes stale. `tests/contracts/commit-tray.test.tsx` and `workbench-amend.test.tsx` answer the tray reads of `readCommitIdentity`, `readCommitTemplate`, and `readEarlierMessages` outside `calls` (FR-025). `bridge.test.ts` samples the four new reads (contract Δ4 to Δ7). `commit-and-push.test.tsx` expects the two icon buttons before Commit (plan.md D8) and accepts the three tray reads. `workbench-commit.test.tsx` accepts the tray reads at open (FR-025). `service-boundary.test.ts` adds the contract Δ8 codes to the §9 list. It follows the code of T016 (5bcc7ef1) and T037 (ccce6030); both tasks stay open for their own records.
  - Done (2026-12-13): commits 5bcc7ef1 (`commit-tray.test.tsx`, `workbench-amend.test.tsx`, `bridge.test.ts`) and 676ec1ae (`commit-and-push.test.tsx`, `workbench-commit.test.tsx`, `service-boundary.test.ts`). `bun run test:contracts` passes on 676ec1ae (7,904 pass, 0 fail, 37 skip, local scratch). `ORIGIN` lines name the checkout under test.

---

## Phase 10: User Story 7 and platform evidence

- [x] T039 [US7] Write and run `tests/wsl/commit-options-wsl.test.ts`: the cases of T020, T023, T026, T029, T032, and T035 in an `Ubuntu-26.04` repository, with a Linux template path read through the distro. Control mutation: read the template through the Windows path. Local: WSL. Depends on T038, T011.
  - Open (2026-12-11): needs a WSL run.
  - Status 2026-12-20: `tests/wsl/commit-options-wsl.test.ts` does not exist. SC-008 is not verified in 0.1.8. Target: 0.1.9 (user decision 2026-12-20).
  - Status (2026-12-24): open. The file has 7 cases on `Ubuntu-26.04`, and all pass. Missing: the load of a template file with its refusals, a link, a `~` path, a relative path, and the named pipe of T032. The service has no read route for a file outside the registered roots (research.md, R7 on WSL). The route needs a new `wslFiles` mode in the shell.
  - Update (2026-12-24): the `wslFiles` mode `template` is the route (contract Δ6). A new case covers the template file. Its files are loaded, missing, a folder, 64 KiB, 64 KiB + 1, bad UTF-8, and NUL. Its paths are a link, `~/`, a relative path, a named pipe, and a changed path. It also covers `:(optional)`, a closed file, and the global scope. The file has 8 cases, and all pass. Four controls each turned the new case red: the named control, a refused link, no `chdir`, and no path compare. The files came back by SHA-256.
  - Open: T011 and T038 are open. Some cases of the Git tests have no WSL case. T020: the bounds and the unborn state. T023 and T026: the hook and amend cases. T029: the merge, root, moved HEAD, Cancel, and Autosquash cases. The `worktree` scope, the `system` scope, and the `include.path` origin of T032 have none either.
  - Status 2026-12-24: the file has 17 cases (bc1c46e8, merge 3b05e055), and all pass in `Ubuntu-26.04` with Git 2.55.0. New: amend, hooks, merge and root fixup, moved HEAD, Cancel, Autosquash, earlier messages, the `worktree` scope, and `include.path`. The `system` scope has no case, because the test runner sets `GIT_CONFIG_NOSYSTEM=1`. Open: T011, T038, and the controls of the new cases.
  - Status 2026-12-25: each control of the new cases is red in the distro. The first control of the Cancel case stayed green, because the test was weak. d4e96c72 makes the test prove the end of Git and its hook, and its control is now red. Open: T011 and T038.
  - Status 2026-12-25: T011 is done. This task waits only for T038.
  - Done 2026-12-26: T038 is done. The file gave 17 pass, 0 fail in the WSL run on c50c1e81.
- [x] T040 Write and run `tests/windows/commit-options-packaged.test.ts` on the packaged app copy: keyboard-only flows for the menu, picker, author field, History items, and confirmation; one Tab stop per list; focus returns (SC-009); announcements of each refusal; the full IME evidence for the author field and the squash text (editable targets); the 4.1.0 VI CDP record for menu and picker keys; the message editor font record stays Cascadia Mono. Control mutation: remove the focus return after the picker. Local: package. Depends on T038.
  - Open (2026-12-11): needs a packaged run.
  - Evidence 2026-12-15 (commit 7055450a, app copy built from 4220ea08): the smoke file `tests/windows/commit-options-packaged.test.ts` passes the main flow by keyboard. Its control build (Add Signed-off-by selects nothing) fails at its own step. The named control of this task (remove the focus return after the picker) did not run. Open: fixup and squash (moved to 0.1.9), the IME evidence, the VI CDP record, and the message editor font record.
  - Update 2026-12-16: the smoke file `tests/windows/commit-options-packaged.test.ts` passed on the trunk app 92ee1f40 on 2026-12-15. The IME evidence and the VI CDP record moved to 0.1.9 (user decision 2026-12-16). Release waiver for 0.1.8 of the constitution VI IME evidence (user decision 2026-12-16); the evidence is owed in 0.1.9. The named control and the message editor font record stay open.
  - Gate (2026-12-16/17): the smoke file passed on the 0.1.8 release gate G1 app copy 229d62ca (freeze 6660f454): 1 pass, 0 fail, 0 skip. The other open parts stay open.
  - Status 2026-12-20: the IME evidence and the CDP key record are 0.1.9 work (user decision 2026-12-16, commit 8a773c2d). The 0.1.8 remainder, the named control (remove the focus return after the picker) and the message editor font record, did not run before the release. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Status 2026-12-24: `tests/windows/commit-options-access-packaged.test.ts` has three new cases (527f46ee). They are green in the Windows Sandbox, app copy of 1d5cdbef, with test corrections that are not merged. An Enter or Escape in a composition leaves the author field unchanged (564a93ba). Open: the merge of these corrections, the named control, and the message editor font record.
  - Status 2026-12-25: the commit options, access (3 pass), and font cases are green in the Windows Sandbox, app copy of 1d5cdbef. Later commits changed the app code. Open: the rerun on the final copy, and the named control.
  - Status 2026-12-25: the options (1 pass), access (3 pass), and font (1 pass) cases are green on app copy `ca00c2d8…` (0795ae82, Windows Sandbox build 26100.10251). The font is Cascadia Mono. The named control turned the access case red. This task waits only for T038.
  - Status 2026-12-26: T038 is done. `src/frontend` changed after the packaged runs, also in the focus return of the menu bar. Open: the rerun of the packaged files on the new app copy.
  - Done 2026-12-26: app copy `381ff44a26b4…` (7f713d73, Windows Sandbox build 26100.10251). The options (1 pass), access (3 pass), and font (1 pass) cases are green. The font is Cascadia Mono. The access cases are also green in the real Windows contrast theme. The named control was red before (record of 2026-12-25).
- [x] T041 Write and run `tests/windows/commit-options-perf.test.ts` for B1 to B3 on the moderate fixture, packaged, p95 over 20 runs, with CPU seconds and private bytes. A missed budget stays a failure unless the user approves a trade-off. Local: package. Depends on T040.
  - Open (2026-12-11): needs a packaged run.
  - Status 2026-12-20: the file does not exist. B1 to B3 and SC-002 are not verified in 0.1.8 (research.md "Post-release records"). Target: 0.1.9 (user decision 2026-12-20).
  - Status 2026-12-24: `tests/windows/commit-options-perf.test.ts` exists (14a730c3). No case ran against an app yet. Open: the run on a quiet PC.
  - Status 2026-12-26: quiet PC, app copy `ca00c2d8…`: B1 and B3 are met. B2 is missed: p95 421.5 ms against 150 ms. The user accepted this miss on 2026-12-26. This task also waits for T040.
  - Status 2026-12-26: accepted by the user on 2026-12-26: B2 has a p95 of 421.5 ms (150 ms), app copy `ca00c2d8…`. Repair planned after 0.1.9. This task waits only for T040.
  - Done 2026-12-26: T040 is done. B1 and B3 are met, and the user accepted the miss of B2 on 2026-12-26.

---

## Phase 11: Polish

- [x] T042 Run quickstart.md by hand on the packaged app copy and record the result in plan.md. Local: package. Depends on T041.
  - Open (2026-12-11): needs a packaged run.
  - Done 2026-12-26: every step of quickstart.md gives the expected result on app copy `381ff44a26b4…`. The record and its limits are in plan.md "Quickstart run".
- [x] T043 Run `/speckit-converge` and `bun run test:all` once on the branch head. Depends on T039, T042.
  - Open (2026-12-11): needs the converge run and a `test:all` run.
  - Status 2026-12-24: `/speckit-converge` and one `bun run test:all` on the branch head close this task, after T039 and T042.
  - Status 2026-12-25: the converge ran on the code of 27632ea7, and its document findings are corrected. Open: T039, T042, and `test:all`.
  - Status 2026-12-25: The diff of `src` from 27632ea7 to 0795ae82 was read. It changes shared dialog and dock layout, and the trust and background fetch code. It adds no work for this feature. Open: T039, T042, and the parallel Git group on the release code.
  - Done 2026-12-26: T039 and T042 are done, and the split full run is recorded in T038. The converge of 27632ea7 holds for the release code.
- [x] T045 Independent review of the 020 batch (added 2026-12-20 under orchestrator default 2026-12-20; constitution Delivery Gates). A post-release review of v0.1.7..v0.1.8 ran (research.md "Post-release records"; report in local scratch review-0118/016-019-020.md). It did not read these 020 parts: `commit-review.ts` and `reconcile.ts` beyond the `optionCheck` call, `CommitTray.tsx` render part after line 560, `contracts/operations.md` beyond the cited grep lines (item (d) of the early should-fix 3), the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. Dispatch `reviewer` for these parts with `ponytail-review`, a manual correctness, security, and heuristics review, and `web-design-guidelines`. Record the findings in research.md. Target: 0.1.9.
  - Status 2026-12-20 (follow-up): the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md) read the `commit-review.ts` and `reconcile.ts` diffs and the whole `CommitTray.tsx` diff (research.md "Post-release records"). Still not read for a tick: `contracts/operations.md` (item (d) of the early should-fix 3), the test bodies, the regenerated JSON schemas, and the src-tauri Rust bodies. T045 stays open. Target: 0.1.9.
  - Done 2026-12-25: the formal review 2026-12-25 on 9019e8c3 passes (research.md "Post-release records"). Its template and draft faults are fixed in ea32a0f6 and c4db4593. 05da502b adds the missing tests (T026, T032).
- [x] T046 Nit from the post-release review (local scratch review-0118/016-019-020.md, N1; early review nit 8, still open): `IDENTITY_MISSING` in `src/contracts/errors.ts:56` has no service path that emits it. Smallest fix: delete it and regenerate the schemas, or record it as a renderer text key. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: no file under `src` holds `IDENTITY_MISSING`, and `bun run export:schemas --check` is green.
  - Check 2026-12-24: the task deletes an unused code, so a control does not fit. `git grep IDENTITY_MISSING` finds nothing under `src`, `src-tauri`, and `tests`. `bun run export:schemas --check` is green.
- [x] T047 [US5] Suspicion from the post-release review (local scratch review-0118/016-019-020.md), not verified: the template device check in `src/git-service/commit-options.ts:197` and `src/contracts/native-path.ts:20` is a path-syntax test; `fstat().isFile()` after the open is the authoritative check. A path whose last part is a plain device name, such as `COM1` in a folder, passes the syntax test, and the open of a serial device can block before `fstat` runs (O_NONBLOCK has no effect on Windows). Prove or refute it with a template path that names a device. Smallest fix if it holds: check the file type before the open with a type read that does not open the device. Target: 0.1.9 (orchestrator default 2026-12-20).
  - Done 2026-12-22: refuted for `NUL`, `COM1`, and `CON` in a folder: the read opens the folder entry and gives `TEMPLATE_MISSING`. Control 1: an open of the `NUL` device turns the T047 case of `commit-template.test.ts` red. Control 2: no `isDevice` check turns the `\\.\` device path case red. The T047 case stays green under control 2, because such a path is no device path. The unchanged Git files are green on c653c7b0 (six files, 105 pass, 0 fail, 1 skip of T032). Each file came back by SHA-256.
- [x] T048 [US3] Should-fix S2 from the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md): Commit ignores a valid author value that the user typed but did not apply. Case: in Commit options, type a valid author (a name and an e-mail address) in the author field, and click Commit without Enter. `authorReason` is null, so Commit is available. But `optionsOf` reads only `author.applied` (`src/frontend/commit/CommitTray.tsx:292`, `:301-302`). So the commit uses the configured identity, with no notice. An invalid value blocks Commit, but a valid one is dropped. Smallest fix: while `author.field !== null`, block Commit with a reason, or use `authorParsed` when it is an object (one line in `optionsOf` or `optionReason`). Write the failing DOM test first, with a control. Agent: frontend-implementer. Target: 0.1.9, first items (user decision 2026-12-20).
  - User decision 2026-12-21: Commit uses the typed valid author; no new text.
  - Status (2026-12-21): code done, not ticked. `optionsOf` sends the `parseAuthor` result of the open field when the user edited the field and the result is an object, else `author.applied`. An untouched prefill is not typed, so it does not count; Amend with an untouched field keeps the HEAD author. An invalid value still blocks Commit. Tests in `commit-author.test.tsx`: "T048: Commit without Enter uses a valid value that the field holds" and "T048: Amend with an untouched prefilled author field sends no author" were red before their fixes and are green after them. "T048: Escape on a typed value keeps the earlier applied author" was green before and after. Controls: `optionsOf` back to `author.applied` turns the first test red; removal of the `edited` check turns the Amend test red. Each restore matched by SHA-256, and the tests are green again.
  - Done 2026-12-22: the full contract run on 7e3fbc15 is green (10,914 pass, 0 fail). The run holds the T048 cases. The controls are in the line above.
- [x] T049 [US3] [US5] Should-fix S3 from the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md): the author override and the template guard are lost when the Commit view closes. `authors` and `loaded` live in `useState` of `src/frontend/commit/CommitTray.tsx:232-242`, and the tray mounts only while `inCommitView` (`src/frontend/app/Workbench.tsx:3367-3372`). Rule: data-model §1 keeps `author` for the window session until a started commit (FR-002). Data-model §4 blocks Commit while the loaded template text is unchanged (`TEMPLATE_UNCHANGED`). Case A: apply a valid author, open History, return to Commit, and commit. The commit carries the configured author. Case B: the template is inserted at open. Switch to History and back. The draft keeps the template text, `loaded` is empty, and Commit commits the untouched template. Smallest fix: keep `authors` and `loaded` per worktree in the workbench store, next to `amend` and `fixup`, or lift the two maps into Workbench. Write the failing DOM tests first, with a control. Agent: frontend-implementer. Target: 0.1.9, first items (user decision 2026-12-20).
  - Status (2026-12-21): code done, not ticked. `CommitViewState` in `src/frontend/state/workbench.ts` now holds `author` and `loaded` per worktree key, next to `amend`. The tray reads them through the required `session` prop and writes them with the worktree key of the change. A started commit still clears both, and the next insert replaces `loaded`. A restored open author field takes no focus; only Set author… focuses it. Tests `commit-options-session.test.tsx` "A: an applied author stays after History and back", "B: a template inserted at open still blocks Commit after History and back", and "an open author field keeps its text after History and back, and the switch moves the focus as without the field" run in the real Workbench. All three were red before their fixes and are green after them. `commit-options-fake.tsx` backs `session` with a real workbench store. Controls: removal of the `session` prop in `Workbench.tsx` turns A and B red; focus on each field mount turns the focus test red. Each restore matched by SHA-256, and the tests are green again. `fixup` is not in the workbench store; only `amend` is.
  - Status (2026-12-21): `commit-options-session.test.tsx` adds three cases for entry through `openCommitView` with a restored author field. Case names: "T049 top-bar Commit icon", "T049 Enter on the Working directory row", and "T049 double-click on the Working directory row". Each case keeps the typed field text and puts the focus on the Changes tree row. Control: removal of the `focusRequest` guard in `CommitTray.tsx` turns all three red. The restore matched by SHA-256, and the cases are green again.
  - Done 2026-12-22: the full contract run on 7e3fbc15 is green (10,914 pass, 0 fail). The run holds `commit-options-session.test.tsx`. The controls are in the lines above.
  - Update 2026-12-25 (final review): three template faults are fixed (FR-025, FR-026, FR-027). An untouched template does not come back as a stored draft. Amend hides the template note. A template no longer replaces a stored draft that Arbareto did not read. Cases: `tests/contracts/commit-template.test.tsx` and `tests/contracts/commit-options-session.test.tsx`.
- [x] T050 Nit from the follow-up review 2026-12-20 (local scratch review-0118/followup-A.md), N1: the author field error `<p>` at `src/frontend/commit/CommitTray.tsx:792` has no live region. Only `aria-describedby` links it, and a screen reader does not announce a changed description of a focused input. FR-035 asks to announce every refusal. Smallest fix: `role="alert"` on the error `<p>`. Target: 0.1.9.
  - Done 2026-12-22: the error `<p>` has `role="alert"`. Control: no `role="alert"` turns the four refused-value cases of `commit-author.test.tsx` red. The unchanged DOM files are green on c653c7b0 (19 files, 522 pass, 0 fail). Each file came back by SHA-256.

## Dependencies and order

- Phase 1 → Phase 2 → Phases 3 to 8 (stories can run in parallel by service file order: T024 before T027 before T030 (T030 is 0.1.9), as they edit `commit.ts`) → Phase 9 (after T005) → Phase 10 → Phase 11.
- Destructive-operation safeguards: the replace confirmation with Cancel focused (T022, T034); stale-selection refusal for options and fixup targets (T026, T029); re-read after an interrupted commit stays the 001 reconcile (T029 uses the seam); no force push from Commit and push (T035).
- Note 2026-12-20: T045 to T047 (post-release review, 0.1.9) and T048 to T050 (follow-up review, 0.1.9) need no other open task. T036, T048, and T049 are 0.1.9 first items (user decision 2026-12-20).

## Phase 12: 0.1.9 UX changes (user decision 2026-12-22)

**Source**: the UX audit of 2026-12-22 (local scratch ux-audit). The user approved the list UX1 to UX20i on 2026-12-22. A text marked "Draft" is not approved.

- [x] T051 [US2] UX17: when a commit fails while `user.name` or `user.email` is absent, say what is missing. Offer a button to the "User" page of Settings. After the failure, call `readCommitIdentity` (contract Δ4) and use its `Missing` value. Never read the Git message. A complete identity keeps the failure text of today, and Git's output stays visible in each case. Files: `src/frontend/commit/CommitTray.tsx`, `src/frontend/status/OperationStatus.tsx`, and `src/frontend/app/Workbench.tsx`. Drafts: "Git settings have no user email. Set it in Git settings." and the button "Open Git settings". Red test first in `tests/contracts/workbench-commit.test.tsx`: name, email, and both missing; a complete identity; a failed identity read. Spec: FR-036. Plan: D5. Agent: frontend-implementer. Target: 0.1.9. Status (2026-12-22): done. The cases are in `tests/contracts/commit-and-push.test.tsx`. A value that exists and that Git cannot use keeps the present text.
- [x] T052 Ask the user to approve the texts of plan.md "Texts" that wait. Record the answer and the date in each row. The user answered on 2026-12-26. Target: 0.1.9.
  - Also decided by the user on 2026-12-26: FR-002 against the code. The spec resets the author override after each commit that Git started. The code keeps it after `failed` (plan.md, author reset decision). The user selected the spec change.
  - Done 2026-12-26: the user approved the waiting texts of plan.md "Texts". The user also selected the spec change for FR-002: the author override stays after `failed`.
