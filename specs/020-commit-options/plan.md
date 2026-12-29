# Implementation Plan: Commit Options

**Branch**: `020-commit-options` | **Date**: 2026-12-10 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/020-commit-options/spec.md` (Clarifications 2026-12-10, defaults chosen by the orchestrator, open for the user; scope correction 2026-12-10). Update 2026-12-11: the user approved the defaults, the mockup, and the identity environment rule (spec.md Clarifications sessions 2026-12-11).

**Related**: [research.md](research.md) | [data-model.md](data-model.md) | [contracts/operations.md](contracts/operations.md) | [quickstart.md](quickstart.md)

**Mockup**: needed. Boards M1 to M6 ("Mockup boards") go to one batched user review with the other Git Extensions parity features. Task T005 gates all UI work. Approved 2026-12-11 (late batch): the user approved the local scratch mockup, boards M1 to M6, as recommended. T005 is done.

**Base**: HEAD c669d6df (main v0.1.6 + 013 + 014 in progress + 015). File citations are for this commit.

## Summary

Add a Commit options menu button and an Earlier messages button to the commit workspace (`CommitTray.tsx`), and Create fixup commit and Create squash commit to the History commit menu (`CommitActions.tsx`). The options are Add Signed-off-by, Set author, and Start from template. Each option maps to Git arguments of the existing 001 commit (`--signoff`, `--author=`, `--fixup=`, `--squash=`), so the commit pipeline, the review, trust, and the reconcile read stay. Four small reads feed the UI: `readCommitIdentity` (config list), `readEarlierMessages` (one bounded `git log`), `readCommitTemplate` (one `git config get` and the 005 bounded file read), and `readFixupTarget` (`merge-base --is-ancestor`). Commit and push gains one refusal for an amend that rewrites the upstream. Commit and push itself exists (003 FR-038), so it is not rebuilt. Skip commit hooks is rejected by constitution principle I.

## Technical Context

**Language/Version**: TypeScript on Bun (service, renderer, tests). Rust only for four shell allow-list entries.

**Primary Dependencies**: existing only. zod contracts, React with Base UI and shadcn 4.21.0 components already in the repo (Menu, AlertDialog, Input, Tooltip). No new dependency.

**Storage**: renderer key `arbareto.signoff.v1` (research.md R10). No other storage.

**Testing**: `bun run test:contracts` (schemas and renderer DOM tests), `bun run test:git` (real temporary repositories, owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`), `bun run test:windows` (packaged app copy, CDP and UIA, `ARBARETO_PROFILE_ROOT` in scratch), `tests/wsl` through `bun run test:all` on `Ubuntu-26.04` (Git 2.55), `cargo test --locked --manifest-path src-tauri/Cargo.toml`.

**Target Platform**: Windows 11 packaged build first. WSL repositories through the 006 route.

**Project Type**: desktop app (Tauri 2 shell, compiled Bun Git service, React renderer).

**Performance Goals**: B1 Earlier messages list visible within 300 ms after the press, p95, moderate fixture, packaged. B2 template text in the editor within 150 ms after the commit workspace shows, p95. B3 History menu with the fixup items within the 010 menu budget. All are defaults, approved by the user 2026-12-11 (U-6).

**Constraints**: no heuristics; argument arrays; bounded output; Cancel; re-read after an interrupted step; no Git config writes; no hook bypass.

**Scale/Scope**: 500 commits scanned, 30 entries, 4 MiB log output, 64 KiB template, 1,024-byte author value; 4 new reads; 3 options and 2 History items; 1 refusal for Commit and push.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Checked against principles I to IX of `.specify/memory/constitution.md`, footer "**Version**: 4.1.0 | **Ratified**: 2026-09-28 | **Last Amended**: 2026-11-28". Version 4.2.1 is in force since 2026-12-14. Repeated 2026-12-25: 4.2.0 adds one bullet to principle V, and 4.2.1 changes only its wording. The bullet keeps the hooks of a local push target outside the trust gate. The duties for the open repository do not change. The check finds no violation. The open "Not verified" rows stay.

| Principle | How the design meets it | Status |
|---|---|---|
| I. Preserve user data | Picker and template never replace a non-empty draft or amend text without a confirmation with Cancel focused (data-model §5). No Git config write. Fixup and squash add a commit and rewrite nothing. Commit and push never pushes a rewritten amend (FR-031). "Operations MUST NOT bypass Git hooks": no argument array holds `--no-verify` or `-n`, and a contract test proves it (T013). | Pass on the trunk for 0.1.9 (amended 2026-12-24): Commit and push sends `push: true` (T036). In 0.1.8 the FR-031 refusal never ran. |
| II. TypeScript/Bun | All logic in the service and the renderer. Rust gains four allow-list entries. | Pass |
| III. Validated boundaries | `CommitOptions` and `validAuthor` are shared zod schemas. The service validates again. Every read is bounded. The review binds the options and the fixup target; the run checks the target again. | Pass |
| IV. Real Git verification | Every story test compares with Git's own `commit --signoff`, `--author`, `--fixup`, `--squash`, and `rebase --autosquash` on a copy, in a disposable repository. | Pass |
| V. Untrusted repositories | The template file named by local or worktree config is read only on the explicit Start from template action, because the trust fingerprint does not cover the key (FR-028); its path and scope show first, and its bytes are capped. Log runs with `--no-show-signature` and `--no-lazy-fetch`. Text shows as plain text. Commits keep the 001 trust class. | Pass |
| VI. Platform evidence | The author field and the squash message are editable targets: they keep the full packaged IME evidence (T040). Menu and picker keys act on non-editable focus with the 4.1.0 VI CDP record (T040). | Not verified (v0.1.8): T040 open parts, T011, T039. Update 2026-12-25: T011 is done. |
| VII. Accessible and measured | One Tab stop per list, menu keyboard, announced refusals. B1 to B3 measured in T041. | Not verified (v0.1.8): T041 (B1 to B3 not measured); U-6 approved by the user 2026-12-11 |
| VIII. Locked dependencies | No dependency change. | Pass |
| IX. One planning process | All artifacts in `specs/020-commit-options`. The notes in earlier specs are one task (T003). | Pass |

Post-design re-check: data-model.md and contracts/operations.md add no process and no dependency. The rows stay as above.

## Project Structure

### Documentation (this feature)

```text
specs/020-commit-options/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/operations.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/contracts/envelope.ts, operations.ts, limits.ts
src/contracts/commit-options.ts     # new: validAuthor, CommitOptions
src/git-service/commands.ts         # commitArgs takes options; earlierMessagesArgs, commitTemplateArgs, isAncestorArgs
src/git-service/workbench-commands.ts # amendArgs takes options
src/git-service/commit.ts           # options in the run, fixup no-stdin path, reconcile checks
src/git-service/commit-review.ts    # options, push, and fixup target in the review; AMEND_PUSH_REFUSED, FIXUP_NOT_CONTAINED
src/git-service/commit-options.ts   # new: readCommitIdentity, readEarlierMessages, readCommitTemplate, readFixupTarget
src/frontend/commit/CommitTray.tsx  # option buttons, option line, insert rule, mode rules
src/frontend/commit/CommitOptionsMenu.tsx, EarlierMessages.tsx (new)
src/frontend/commit/texts.ts        # new texts module for the D8 texts
src/frontend/history/CommitActions.tsx, commit-texts.ts  # two menu items
src/frontend/state/workbench.ts     # fixup target and author per worktree
src/frontend/bridge.ts              # four bridge methods
src-tauri/build.rs                  # four command names
src-tauri/src/ipc.rs                # four allow-list entries and four handler functions
src-tauri/src/lib.rs                # four handler registrations
tests/contracts/commit-options*.test.ts(x)
tests/git/commit-options*.test.ts
tests/windows/commit-options-packaged.test.ts, commit-options-perf.test.ts
tests/wsl/commit-options-wsl.test.ts
```

**Structure Decision**: existing layout. One new service module, one new contracts module, and two new renderer components. No new layer.

## Design

### D1 Contracts

contracts/operations.md Δ1 to Δ8. `validAuthor` lives in `src/contracts/commit-options.ts` so renderer and service share it.

Author reset decision (main session, 2026-12-11; FR-002): the commit response has no field that tells "Git started" from a refusal before the start. So "Git started" is not a contract signal. The renderer reads the terminal state only. These states reset the author override: `succeeded`, `canceled`, `completed-with-effects`, `failed-with-effects`, and `unknown`. The states `rejected` and `failed` keep it. Known limits against the FR-002 text: a Cancel before Git starts ends `canceled` and resets the override. A started commit that ends `failed` keeps it.

### D2 Commit arguments (FR-005, FR-009, FR-014)

`commitArgs(options)` and `amendArgs(options)` build, in fixed order: base, then `--signoff`, then `--author=<name> <<email>>`. A fixup uses `--no-edit --fixup=<oid>` in place of `--file=-` and sends no standard input. A squash adds `--squash=<oid>` before `--file=-`. The function asserts `validAuthor` and the object ID form again and throws a `TypeError` on failure, as `resetArgs` does for its mode. No branch can emit `--no-verify` or `-n` (T013).

### D3 Review binding, Commit and push refusal, fixup target (FR-016, FR-031, FR-032)

`reviewCommit` takes `options` and `push`. The token binds `options`. Only the review reads `push`. For `amend && push`, the review computes `rewritesUpstream` as today and refuses with `AMEND_PUSH_REFUSED` for `true` and `"unknown"`. For `options.fixup`, the review runs `merge-base --is-ancestor <oid> HEAD` and refuses exit 1 with `FIXUP_NOT_CONTAINED`. `commit` compares the request options with the bound options field by field and runs the ancestor check again before Git starts.

### D4 Reconcile checks (FR-006, FR-010)

After exit 0 and the 001 reconcile read, one read `git log -1 --format=%an%x00%ae%x00%cn%x00%ce%x00%(trailers:key=Signed-off-by,valueonly,separator=%x00) <new-oid>` gives both facts (research.md R2, R3). The sign-off check compares each trailer value with `%cn <%ce>` of the same commit. A mismatch sets a changed-result reason. No retry, no rewrite.

### D5 Identity read (FR-036)

research.md R11. `readCommitIdentity` reuses the 004 config list read and parse, and applies Git's documented key order. User decision 2026-12-11 (late batch): for a Windows repository it also reads `GIT_AUTHOR_*`, `GIT_COMMITTER_*`, and `EMAIL` from the service environment, in Git's order. A WSL repository reads none. The renderer calls it at workspace open and after a settings save. It feeds the sign-off line, the author prefill, and the picker. User decision 2026-12-22: the renderer also calls it after a failed commit (T051).

### D6 Earlier messages read (FR-017 to FR-021)

research.md R5. Order: head state from the workspace snapshot (unborn: stop), the author email from D5 (missing: `noIdentity`), the log read with a 4 MiB stdout collector. The parser walks NUL-terminated triples. A trailing incomplete triple at the bound sets `partial`. Cancel ends the process tree as other reads do.

### D7 Template read (FR-022 to FR-029)

research.md R6, R7. `git config get --show-scope --show-origin --type=path -z commit.template`. Exit 1: `unset`. Scope `local` or `worktree` without `load`: `repositoryScoped`, and the file is not opened. Amended 2026-12-24: a relative value of any scope gives the same result (FR-028). Else resolve a relative value against the worktree root, take the 005 file fact (Windows) or the WSL fact with bytes, and apply type, size, UTF-8, and NUL checks. The renderer converts CRLF to LF, stores `loadedText`, and applies the data-model §5 insert rule.

### D8 Layout

Commit workspace, next to Amend last commit, left to right: the Amend check box, the Earlier messages icon button (history icon), the Commit options icon button (sliders icon). Both buttons have a tooltip and an accessible name. Below the message editor, above the button row, an option line shows the active notes in this order: fixup or squash target chip with Remove, template note, sign-off trailer line, author chip with Remove. Each note is one line and wraps; nothing truncates. The message editor keeps `font-mono` (2026-11-07). The picker rows use `font-mono` for the summary line, because it is message text.

Layout answers, user decision 2026-12-11 (late batch, mockup review):

- The option line sits directly below the message editor, in the left column.
- Replace in the replace confirmation uses the danger style, because it discards typed text.
- The Commit options button has no "options active" mark. The option line already shows the active options.
- An unavailable Earlier messages button shows a tooltip with its name and the reason.
- While the author value is invalid, the Commit reason is the same text as the field error (`T-author-form`, `T-author-empty`, `T-author-edge`, or `T-author-long`).

History commit menu (010): Create fixup commit and Create squash commit go in the group with Cherry-pick and Revert. While `readFixupTarget` runs, both items show as unavailable with the loading reason.

Focus: the menus and the picker return focus to the message editor after a selection or Escape. A History item moves focus to the message editor (squash) or to Commit (fixup). The author field opens inline in the option line; Enter applies, Escape restores the earlier value and returns focus to the Commit options button. Commit also uses a valid value that the user typed without Enter (T048, user decision 2026-12-21).

### D9 Sign-off persistence (FR-003)

research.md R10. Keyed by `worktreeKey`. Read at workspace open. Written on each toggle. Malformed storage reads as empty.

## UI states

| Surface | States |
|---|---|
| Earlier messages button | enabled; unavailable with reason (no workspace, loading snapshot, trust missing for reads, fixup active) |
| Picker | loading; list; partial list with note; empty (no own message); unborn; no identity with the key; failed with code |
| Commit options menu | items with check marks; Start from template unavailable with reason (unset, refused, fixup active) |
| Option line | empty; target chip; template note; sign-off line; author chip; author field with error |
| Message editor | normal; amend; fixup (unavailable with reason); squash (optional text) |
| Commit / Commit and push | existing reasons, plus: invalid author; unchanged template; for Commit and push the amend refusal after review; fixup or squash target not contained |
| History fixup items | loading; available; unavailable with reason (not contained, operation in progress) |
| Replace confirmation | open with Cancel focused |

## Texts

All texts are ASD-STE100. `{x}` is a value.

User decision 2026-12-11 (late batch): the user approved the local scratch mockup, boards M1 to M6, with the texts the boards show. The boards show every row below except `T-changed-signoff` and `T-changed-author`. Rows tagged "(approved 2026-12-11)" are the new texts of that review. The tag is not part of the text. User decision 2026-12-11: the user approved `T-changed-signoff` and `T-changed-author` as written. The tag "(approved by the user 2026-12-11)" is not part of the text. `T-earlier-loading` and `T-fixup-loading` reuse the existing "Loading…" (`REVIEW_PENDING`, `src/frontend/history/commit-texts.ts`); `T-fixup-loading` shows on both History items during the FR-015 check. `T-template-fixup` reuses `T-earlier-fixup` as the Start from template reason during a fixup.

| ID | Text |
|---|---|
| T-earlier-button | Earlier messages |
| T-earlier-heading | Your recent messages |
| T-earlier-empty | No message of yours is in the last 500 commits. |
| T-earlier-unborn | The branch has no commits yet. |
| T-earlier-noident | Git settings have no {key}. Set it in Git settings. |
| T-earlier-partial | Arbareto read only part of the last 500 commits. |
| T-earlier-excluded | {n} messages are not shown. They are too large or are not UTF-8 text. |
| T-earlier-failed | Arbareto cannot read earlier messages: {code}. |
| T-earlier-fixup | A fixup commit uses no message. |
| T-earlier-loading | Loading… (approved 2026-12-11) |
| T-options-button | Commit options |
| T-signoff-item | Add Signed-off-by |
| T-signoff-line | Commit adds "Signed-off-by: {name} <{email}>". |
| T-signoff-noident | Sign-off needs {key} in Git settings. |
| T-author-item | Set author… |
| T-author-label | Author for this commit |
| T-author-placeholder | Name <email> |
| T-author-form | Type the author as Name <email>. |
| T-author-empty | The name and the email cannot be empty. |
| T-author-edge | The name and the email cannot start or end with a space or one of these characters: , : ; < > " \ '. Git removes them. |
| T-author-long | The author is longer than 1,024 bytes. |
| T-author-chip | Author: {name} <{email}> |
| T-author-remove | Remove author |
| T-fixup-item | Create fixup commit |
| T-squash-item | Create squash commit |
| T-fixup-chip | Fixup for {shortId} {subject} |
| T-squash-chip | Squash into {shortId} {subject} |
| T-fixup-remove | Remove fixup target |
| T-squash-remove | Remove squash target (approved 2026-12-11) |
| T-fixup-loading | Loading… (approved 2026-12-11) |
| T-fixup-editor | A fixup commit takes its message from commit {shortId}. |
| T-squash-hint | Optional. Git adds this text after "squash! {subject}". |
| T-fixup-notcontained | The current branch does not contain this commit. |
| T-fixup-unborn | The branch has no commits yet. |
| T-fixup-busy | Finish or abort the merge or rebase first. |
| T-fixup-stale | The current branch no longer contains commit {shortId}. Arbareto created no commit. |
| T-template-item | Start from template |
| T-template-note | The message starts from the template {path} ({scope} settings). |
| T-template-unset | No commit template is set. |
| T-template-fixup | A fixup commit uses no message. (approved 2026-12-11) |
| T-template-repo | This repository sets the template {path} ({scope} settings). Select Start from template to load it. |
| T-template-relative | The template {path} depends on this repository ({scope} settings). Select Start from template to load it. (new 2026-12-24, approved by the user on 2026-12-26) |
| T-template-missing | Arbareto cannot load the template {path}. The file does not exist. |
| T-template-notfile | Arbareto cannot load the template {path}. It is not a file. |
| T-template-large | Arbareto cannot load the template {path}. It is larger than 64 KiB. |
| T-template-nottext | Arbareto cannot load the template {path}. It is not UTF-8 text. |
| T-template-failed | Arbareto cannot load the template {path}: {errno}. |
| T-template-unchanged | The message is still the template. Edit it first. |
| T-replace-title | Replace the message? |
| T-replace-body | The message box holds other text. The selected message replaces it. |
| T-replace-confirm | Replace |
| T-amend-push-held | Commit and push cannot push an amend of a pushed commit. Select Commit, then use Force push with lease. |
| T-amend-push-unknown | Arbareto cannot check whether the upstream has this commit. Select Commit, then push. |
| T-changed-signoff | The new commit has no Signed-off-by trailer for {name} <{email}>. The result differs from the request. (approved by the user 2026-12-11) |
| T-changed-author | The new commit has the author {actual}, not {expected}. The result differs from the request. (approved by the user 2026-12-11) |
| T-fixup-amend | The commit message for Amend last commit has your changes. Commit it or clear Amend last commit first. (approved 2026-12-26) |
| T-fixup-failed | Arbareto cannot check whether the current branch contains this commit. Open the menu again. (approved 2026-12-26) |
| T-fixup-moved | The current branch changed, so Arbareto removed the {fixup or squash} target. (approved 2026-12-26) |
| T-fixup-ended | Arbareto removed the {fixup or squash} target, because the commit can exist. Check History before you commit again. (approved 2026-12-26) |
| T-amend-confirm | Amend last commit needs your confirmation. Select Commit again. (approved 2026-12-26) |
| T-refused | {action} did not start. {reason} (refused review or `rejected` commit; the reasons are the next rows) (approved 2026-12-26) |
| T-refused-busy | Git is busy or too slow. Try again. (`BUSY`, `DEADLINE`) (approved 2026-12-26) |
| T-refused-operation | Finish or abort the current operation first. (`OPERATION_IN_PROGRESS`) (approved 2026-12-26) |
| T-refused-trust | Review trust first. (`TRUST_REQUIRED`, `TRUST_CHANGED`) (approved 2026-12-26) |
| T-refused-git | Check Git in Settings. (`GIT_UNAVAILABLE`, `GIT_UNSUPPORTED`) (approved 2026-12-26) |
| T-refused-repository | Arbareto cannot read the repository. (`REPOSITORY_UNAVAILABLE`; since 2026-12-25 also in the repository error view, below the code) (approved 2026-12-26) |
| T-refused-limit | The staged list is too large. (`OUTPUT_LIMIT`) (approved 2026-12-26) |
| T-refused-failed | Git could not check the commit. (`GIT_FAILED`, `MALFORMED_GIT_OUTPUT`, `PROCESS_OWNERSHIP_FAILED`) (approved 2026-12-26) |
| T-refused-encoding | Arbareto supports only commit messages in UTF-8. (`COMMIT_ENCODING_UNSUPPORTED`) (approved 2026-12-26) |

## Quickstart run

T042, quickstart.md on the packaged app copy.
- 2026-12-26, T042, app copy `381ff44a26b4…` of 7f713d73, Windows Sandbox build 26100.10251, Git 2.56.0.windows.2. A test drove each step with CDP input, not a person.
- 2026-12-26, Steps 1 to 8 and 11: 3 pass. Step 9: 1 pass (the template case of `commit-options-packaged.test.ts`). Step 10: 1 pass (the fixup case of `commit-menu-packaged.test.ts`). The case file of steps 1 to 8 and 11 is in local scratch.
- 2026-12-26, Limit of step 10: the case compares the result with the expected commits and trees. It does not run `git rebase --autosquash` on a copy.
- 2026-12-26, Limit of step 4: the packaged run did not check the spell check marks. The FR-034 case of `commit-earlier-messages.test.tsx` checks them. The font case of T040 checks the code font.
- 2026-12-26, Two earlier runs of steps 1 to 7 were red. The test opened the options before the focus came back from the picker. The corrected test waits for that focus.

## Mockup boards (batched user review)

- M1 Commit workspace with the two new icon buttons, no option active.
- M2 Earlier messages picker: list, partial note, empty, no identity, failed.
- M3 Commit options menu with check marks, and the inline author field with an error.
- M4 Option line with fixup chip, template note, sign-off line, and author chip; the editor in fixup mode.
- M5 History commit menu with the two items, available and unavailable; the replace confirmation.
- M6 Commit and push refusal for an amend of a pushed commit.

## User decisions needed (batched)

- U-2 Picker source and bounds: own messages by exact email, HEAD only, 500 scanned, 30 shown.
- U-3 Sign-off persisted per worktree (default) or per session.
- U-4 Template comment lines committed as typed (default) or removed by `--cleanup=strip` when the message came from the template.
- U-5 Commit and push with a rewriting amend: refuse (default) or offer Force push with lease after the commit.
- U-6 Budgets B1 300 ms, B2 150 ms, B3 the 010 menu budget.
- U-7 Empty author email refused (default) although Git accepts it.
- U-8 Fixup forms: plain fixup and squash only (default), or also `fixup=amend:` and `fixup=reword:`.

U-1 (Skip commit hooks) is closed: rejected by constitution principle I (scope correction 2026-12-10).

- User decision 2026-12-11: approved as stated: U-2, U-3, U-4, U-5, U-7, U-8 (the defaults above).
- User decision 2026-12-11: approved as stated: U-6 (budgets B1 300 ms, B2 150 ms, B3 the 010 menu budget).
- The mockup boards M1 to M6 (T004) are still open for the user review.
- User decision 2026-12-11 (late batch): the user approved the local scratch mockup, boards M1 to M6, as recommended, with its texts and answers (D8, Texts). The user also approved the identity environment rule (D5, spec.md FR-036). No U-item is open.
