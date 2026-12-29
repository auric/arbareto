# Feature Specification: Submodule Add, Sync, and Remove

**Feature Branch**: `025-submodule-add-remove`

**Feature Directory**: `specs/025-submodule-add-remove`

**Created**: 2026-12-10

**Status**: Shipped in 0.1.8. Remove leftovers is in 0.1.9 (status updated 2026-12-24)

**Input**: User request (2026-10-11): "submodule management (add, sync, update, remove)". Feature 001 shipped Update (001 US7, 004 US8). User decision (2026-12-10): implement all missing Git Extensions features. This feature adds the other three actions and an Initialize action for an inactive submodule. Git Extensions is a reference for ideas only.

## Clarifications

### Session 2026-12-10

The orchestrator answered each question with a researched default. Each answer is approved by the user 2026-12-11.

- Q: Does the application offer Deinitialize as a separate action, without removal? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Remove runs `git submodule deinit` as one of its steps. A separate Deinitialize does not keep its effect: when `submodule.active` is not set, Update submodules runs `git submodule update --init`, and Git initializes the submodule again (probe of 2026-12-10, research.md R7).
- Q: Can Remove act when the submodule HEAD has commits that no remote-tracking reference holds? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Remove refuses with the count of those commits (FR-024). The user pushes the commits first.
- Q: Does Remove also delete the stored repository of the submodule (the Git folder `modules/<name>`)? → Scope decision by the coordinator, 2026-12-10, approved by the user 2026-12-11 (recommended: no): No. The stored repository stays. The confirmation states this (FR-021). The user can delete the folder in Explorer or a terminal. Without it, branches, stashes, and reflogs of the submodule stay recoverable.
- Q: Can Remove undo an Add that is not committed yet? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Git `rm` exits 1 for a submodule whose index entry differs from HEAD (probe of 2026-12-10). Remove refuses with `staged` and a remedy (FR-025). A later feature can add "Undo add".
- Q: Can Remove act on a submodule that has its own submodules? → Default chosen by the orchestrator, 2026-12-10, approved by the user 2026-12-11: No. Remove refuses with `nested` (FR-025). The checks of FR-023 and FR-024 read one level only. A nested submodule can hold local changes that those checks do not see.
- User decision 2026-12-11: approved as stated: C1 (no separate Deinitialize), C2 (refuse with the count of unpushed commits), C3 (keep `modules/<name>`), C4 (refuse `staged`), C5 (refuse `nested`). The mockup review of T003 stays open. Closed 2026-12-11 (late batch): see "Session 2026-12-11 (late batch)".

### Session 2026-12-11 (late batch)

User decision 2026-12-11 (late batch): the user approved the T002 mockup boards M1 to M7 as recommended, with every proposed text and every recommended answer. The user also approved the four leftover defaults below.

- Q: Do the boards M1 to M7 and their proposed texts hold? → Yes. plan.md "Texts" holds each new text, tagged "(approved 2026-12-11)".
- Q: Does Initialize show the 001 FR-050 program dialog? → No. `submodule init` runs only the parent `core.fsmonitor`, which FR-007 covers (research.md R6). FR-051 and plan.md D8 changed.
- Q: Where do refusal lines show? → Under their rows. The accessible name of the line holds the path.
- Q: Does a step with the state "Unknown" get a copyable command? → Yes. Each command is safe to run again (FR-033).
- Q: Where does "The stored repository <folder> stays." show in the Remove confirmation? → Above the change list, so it shows at 225% text without scrolling (FR-021).
- Q: Which names does the close prompt use? → "Add submodule", "Synchronize submodule URLs", "Initialize submodule", "Remove submodule", and "Remove leftovers". The shell holds "Synchronize" and "Initialize" now (tasks.md T048).
- Q: Does Remove refuse `programs` when the submodule settings name a program that a read can start (FR-025)? → Yes, with a remedy for the Git LFS case (research.md R9 item 6). The board text ends with "Use Git in a terminal.". Note 2026-12-11: the approved text adds "Git LFS settings also count." after it (plan.md "Texts" `programs`).
- Q: Does the Sync review refuse `remote-config` when a `branch.<name>.remote` setting makes Git die (FR-042)? → Yes (research.md R5).
- Q: Does Arbareto use Git's own `is_submodule_active` rule, and refuse `active-value` for a value that is no boolean (FR-050)? → Yes (research.md R6).
- Q: Does Add refuse an existing entry at the path, an empty folder included (FR-014)? → Yes, with `folder-exists`. Git 2.56 exits 128 there (research.md R9 item 4).
- Q: Does the `programs` refusal name the Git LFS case (FR-025)? → Yes. User decision 2026-12-11: the text ends with "Git LFS settings also count." (plan.md "Texts" `programs`).
- Q: Which trust sentence covers the submodule programs of the five actions (FR-007, FR-016)? → User decision 2026-12-11: "Git runs them when you add, update, synchronize, initialize, or remove submodules." It replaces the 001 and 004 sentence of the trust action `submodules` (plan.md "Texts" `trustSubmodules`, tasks.md T047).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add a submodule (Priority: P1)

A user wants to add a library repository as a submodule. The user opens Add submodule, types the URL and the path, and optionally a branch. Arbareto checks the inputs, clones the repository into the path, and stages the new submodule and the `.gitmodules` change. The user then commits.

**Why this priority**: Without Add, the user must leave Arbareto to start a submodule. Git Extensions offers Add.

**Independent Test**: In a disposable repository, add a submodule from a local bare repository. Check the index entry (mode 160000 and the commit), the staged `.gitmodules` bytes, the repository settings entry, and the checked-out files.

**Acceptance Scenarios**:

1. **Given** a clean repository, **When** the user adds `libs/core` from a reachable URL, **Then** the index holds a gitlink for `libs/core`, `.gitmodules` holds its section and is staged, and the result says "Added submodule libs/core. Commit the change to finish."
2. **Given** a path that Git tracks already, **When** the user types it, **Then** Add stays unavailable with "Git tracks files at this path." and no Git process starts. Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git.
3. **Given** `.gitmodules` has an unstaged change, **When** the user selects Add, **Then** Add refuses with "Stage or revert the change to .gitmodules first." and nothing changes.
4. **Given** the clone runs, **When** the user selects Cancel, **Then** Git stops, Arbareto reads the state again, and the result names each part that exists, such as the stored repository. Arbareto claims no rollback.
5. **Given** a URL with a password, **When** the user types it, **Then** Add stays unavailable with "Remove the password from the URL. Git writes the URL into .gitmodules."

---

### User Story 2 - Remove a submodule safely (Priority: P1)

A user wants to remove a submodule that the project does not use now. The user selects Remove submodule on its row. Arbareto checks that the submodule has no local changes and no unpushed commits. A confirmation names each part that the removal deletes or changes. Arbareto then deinitializes the submodule and removes it from the index and from `.gitmodules`. The stored repository of the submodule stays.

**Why this priority**: Remove has several Git steps and can lose work. A safe Remove is the main safety value of this feature.

**Independent Test**: In a disposable repository with a committed, clean submodule, run Remove. Check the index, `.gitmodules`, the repository settings, the working folder, and the stored repository after the run.

**Acceptance Scenarios**:

1. **Given** a clean submodule with no unpushed commits, **When** the user confirms Remove, **Then** the index shows the gitlink as deleted, `.gitmodules` has no section for it and is staged, the folder is gone, the settings section is gone, and the stored repository stays byte for byte.
2. **Given** the submodule has an untracked file, **When** the user opens Remove, **Then** Remove refuses with "The submodule has local changes. Commit, stash, or delete them first." and no confirmation opens.
3. **Given** the submodule HEAD has 2 commits that no remote-tracking reference holds, **When** the user opens Remove, **Then** Remove refuses with "The submodule has 2 commits that are not on a remote. Push them first."
4. **Given** the submodule HEAD differs from the commit that the parent index records, **When** the user opens Remove, **Then** Remove refuses with "The submodule is at another commit than the parent records. Stage or update it first."
5. **Given** the submodule folder holds 3 ignored files, **When** the confirmation opens, **Then** it states "Remove also deletes 3 ignored files in the submodule folder." with the first paths.
6. **Given** the confirmation is open, **When** the user presses Enter, **Then** Cancel acts, because Cancel has the first focus.
7. **Given** Remove stops after the deinit step, **When** Arbareto reads the state again, **Then** the result names the steps that finished and the steps that did not, and offers copyable commands for the rest. Note 2026-12-11 (late batch): a step with the state "Unknown" also gets its command (FR-033).

---

### User Story 3 - Synchronize submodule URLs (Priority: P2)

A project moved a submodule repository and changed its URL in `.gitmodules`. The user selects Synchronize submodule URLs. A confirmation lists each URL that Git can change. Arbareto runs Git's own sync and reports the URLs that Git wrote.

**Why this priority**: Without sync, fetches and updates still use the old URL. The action is rare, so it lives in menus.

**Independent Test**: Change a URL in `.gitmodules` of a disposable repository, run the sync, and read `submodule.<name>.url` in the repository settings and the remote URL inside the submodule.

**Acceptance Scenarios**:

1. **Given** `.gitmodules` names a new URL for `libs/core`, **When** the user confirms Synchronize, **Then** the repository settings and the submodule remote hold the new URL, and the result lists the old and the new URL without credentials.
2. **Given** a submodule that is not active, **When** the confirmation opens, **Then** that row shows "Git skips this submodule because it is not active."
3. **Given** a row menu, **When** the user selects Synchronize URL, **Then** only that submodule and its nested submodules change.

---

### User Story 4 - Initialize an inactive submodule (Priority: P3)

A repository marks a submodule as not active, for example after a deinit or through `submodule.active`. Update submodules skips that row, and the row Update refuses it (004 FR-081). The user selects Initialize on the row. Arbareto registers and activates the submodule. The user then selects Update.

**Why this priority**: Today the user must copy a command for this case. The case is rare.

**Independent Test**: Set `submodule.<name>.active` to `false` in a disposable repository, run Initialize, and read the settings.

**Acceptance Scenarios**:

1. **Given** an inactive row, **When** the user confirms Initialize, **Then** `submodule.<name>.active` is `true` and `submodule.<name>.url` holds the URL, and the row offers Update.
2. **Given** an active row, **When** the user opens its menu, **Then** Initialize does not show.
3. **Given** a row with `submodule.<name>.active` = `false` and no `submodule.active` setting, **When** the user confirms Initialize, **Then** `submodule.<name>.active` is `true` (FR-050).

---

### User Story 5 - Manage submodules in a WSL repository (Priority: P2)

A user works in a repository inside a WSL distro. Add, Synchronize, Initialize, and Remove run through the distro's Git, with the distro's network, credentials, and file system.

**Why this priority**: Feature 001 qualifies WSL repositories. Each new mutation needs the same support.

**Independent Test**: Run each action in a WSL repository on Ubuntu-26.04 and check the same Git facts as on Windows.

**Acceptance Scenarios**:

1. **Given** a WSL repository, **When** the user removes a clean submodule, **Then** the distro's Git runs each step, and the same Git facts as on Windows hold.
2. **Given** a failed Add in a WSL repository, **When** the user confirms Remove leftovers, **Then** the confirmation states "Files in a WSL distro have no Recycle Bin." and the folders are deleted inside the distro.

---

### Edge Cases

- Another tool changes `.gitmodules`, the index, or the submodule between the confirmation and a step. The step refuses with `STALE_SELECTION`. The steps before it stay done, and the result names them (FR-033).
- A stored repository for the name exists already, for example from an earlier Remove. Add refuses with `kept-git-folder` and names that folder (FR-014). Git can reuse it only with a force option, which Arbareto never passes.
- The submodule working folder holds its Git folder as a `.git` directory. Git deinit moves it (absorbgitdirs). Remove refuses with `git-directory` (FR-025).
- The submodule is not checked out. Remove skips deinit and the checks inside the submodule, and runs the other steps (FR-030). Its stored repository, if any, stays.
- Add fails after Git created the working folder or the stored repository. The result names them. "Remove leftovers" deletes only the folders that the Add pre-check recorded as absent, and only in the exact state that the failed Add left (FR-019). Amended (2026-12-22, T017).
- The repository has an unfinished merge, rebase, or other operation, or an index lock. Every action of this feature refuses, as 001 FR-016 requires.
- The relative URL `../lib.git` depends on the remote of the current branch. Arbareto shows the URL as typed and states that Git resolves it (FR-011).
- The path holds a folder, empty or not, or a file. Add refuses with `folder-exists` before the confirmation. Git refuses an existing folder that holds no repository, so Add never starts the clone there.
- A sync of a submodule that is not checked out changes only the repository settings. Git changes no remote inside it.

## Requirements *(mandatory)*

### Scope Boundaries

- In scope: Add with Remove leftovers, Synchronize (all and one row), Initialize (inactive rows), and Remove (deinit, `git rm`, settings section).
- Out of scope: a separate Deinitialize, deletion of the stored repository (Clarifications), `git submodule update --remote`, `set-url`, `set-branch`, `absorbgitdirs`, `foreach`, a recursive add, add with `--depth`, `--reference`, or a custom `--name`, any force option, and "Undo add". Commit stays a separate user step.
- Update submodules (001 FR-047 to FR-054, 004 FR-076 to FR-082 and FR-107 to FR-116) stays unchanged, except for the notes of "Changes to earlier requirements".

### Dependencies

- 001: mutation rules FR-015, FR-016, FR-023, FR-024; output rules FR-019; trust FR-025; submodule program confirmation FR-050; transport policy FR-051; WSL rules FR-040, FR-045, FR-046.
- 003: remote operation rules FR-002 to FR-006, FR-008, and FR-010 for Add.
- 004: Submodules group tree (US12, FR-107 to FR-116), the list review and its token (FR-112), the row menu (FR-081).
- 005: submodule preview (FR-069 to FR-075), Stage of a moved submodule (FR-077 to FR-082), Delete to the Recycle Bin (FR-024, FR-028, FR-029).

### Changes to earlier requirements

- 001 FR-051: "It is the only operation of this slice that uses the network." Add submodule (025 FR-015) also uses the network, under the same transport policy.
- 003 FR-041: the list of network operations gains "feature 025 Add submodule".
- 005 FR-021: the text for a submodule row becomes "Arbareto does not delete a submodule here. Use Remove submodule in the Submodules group."
- 005 FR-048 and FR-073: for a row that Git reads as not active, the text becomes "This submodule is not active. Select Initialize, then Update." Other uninitialized rows keep "Initialize this submodule first. Select Update submodules."
- 004 FR-081: the row menu gains Initialize, Synchronize URL, and Remove submodule (FR-002).

### Functional Requirements

#### Entry points

- **FR-001**: The Submodules group header MUST show an icon button "Add submodule" next to Update submodules. The repository menu MUST offer "Add submodule…" and "Synchronize submodule URLs…". Both items MUST show their reason when they are unavailable.
- **FR-002**: A submodule row menu MUST offer "Synchronize URL…", "Initialize…" only for an inactive row, and, in a separate labelled danger group at the end, "Remove submodule…". Each item MUST show its reason when it is unavailable. Note 2026-12-11 (late batch): the danger group label is "Remove from the repository" (plan.md "Texts").
- **FR-003**: Each action MUST count as a mutation for 001 FR-015, FR-016, FR-023, and FR-024. While one runs, another mutation of the same repository MUST refuse as busy. Reads MUST stay available.
- **FR-004**: Every outcome MUST come from a Git exit code that the Git documentation defines, from Git's machine-readable output, from a fresh read of repository state, or from an OS fact. git-submodule(1) defines no exit-code table, so a fresh read MUST decide the outcome of each `git submodule` step: the `.gitmodules` entries, the index gitlink (mode 160000), the `submodule.<name>` settings, the porcelain v2 status, and the folder facts. The application MUST NOT classify a result by Git's message text. A non-zero exit MUST show the exit code and the bounded output tail under 001 FR-019. When no authoritative signal exists for a fact, the action MUST refuse with a typed error.
- **FR-005**: Before each action starts Git, the service MUST check again every fact that the confirmation or the panel showed. A changed fact MUST refuse with `STALE_SELECTION` and start no Git process. Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git.
- **FR-006**: After success, failure, cancellation, or a time limit, the application MUST re-read the submodule list, the index, `.gitmodules`, and the repository settings. The Submodules group, the Commit view, and the notice band MUST show the new state. The result MUST NOT claim rollback.
- **FR-007**: Remove, Synchronize, and Initialize MUST follow 001 FR-025 for the programs of the repository itself that their Git steps can run. `git rm` stages `.gitmodules`, so a clean filter of `.gitmodules` counts. Missing trust MUST start no Git process. Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git.

#### Add

- **FR-010**: Add MUST open a docked, non-modal panel "Add submodule" with the fields URL, Path, and Branch (optional), and the buttons Add and Cancel. Add MUST stay unavailable, with the first reason, until each field passes its checks. Note 2026-12-11 (late batch): the panel close button has the accessible name "Close the Add submodule panel".
- **FR-011**: The URL MUST be 1 to 2,048 bytes of strict UTF-8 without control characters. It MUST NOT start with `-`. A URL with a scheme and user information MUST refuse when the user information holds a `:`. An `http` or `https` URL MUST refuse when it holds any user information. A URL that starts with `./` or `../` MUST show "Git resolves this URL from the remote of the current branch."
- **FR-012**: The path MUST be relative to the worktree root, with `/` between its parts. It MUST NOT be empty, start or end with `/`, or hold an empty part, `.`, `..`, or a part that equals `.git` after ASCII case folding. In a Windows repository, each part MUST be a valid Windows file name, as 013 FR-028 checks for `name`. A part on disk that is a symbolic link or a junction MUST refuse with `path-link`.
- **FR-013**: The branch, when given, MUST pass `git check-ref-format --branch` with exit 0. It MUST NOT start with `-`.
- **FR-014**: Add MUST refuse, before Git starts, with a typed reason and a text from plan.md, in these cases: `.gitmodules` has an unstaged change or a conflict (`gitmodules-changed`); the index holds an entry at the path or below it (`tracked`); the path lies inside another submodule (`inside-submodule`); Git ignores the path (`ignored`); an entry exists at the path, an empty folder included (`folder-exists`); the stored repository folder that Git names for that name exists (`kept-git-folder`); `.gitmodules` has a section with that name already (`name-taken`); the repository settings set a custom location for submodule Git folders (`gitdir-config`, as 001 FR-049). User decision 2026-12-11 (late batch): `folder-exists` refuses any entry at the path, an empty folder included. Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git.
- **FR-015**: Add MUST run Git's own `submodule add` with the URL, the path, and the branch as literal values after `--`. It MUST follow 003 FR-002 to FR-006, FR-008, and FR-010 and 001 FR-051. It MUST NOT enable a transport, pass a `-c` override such as `protocol.file.allow`, or pass a force option. The step text MUST be "Adding submodule <path>…" with Cancel.
- **FR-016**: The repository-controlled programs that Add can run in the repository, such as a clean filter of `.gitmodules` or a command-valued `core.fsmonitor`, MUST follow 001 FR-025. Missing trust MUST start no Git process. FR-007 applies the same rule to the other actions. Clarified 2026-12-24 (orchestrator decision): "no Git process" means "no Git step changes something". The refusal check itself reads with Git.
- **FR-017**: Add MUST NOT commit and MUST NOT initialize nested submodules of the new submodule. When the new submodule has nested submodules, the 001 FR-053 notice MUST show. Amended (2026-12-22): this notice counts the uninitialized nested submodules of the added submodule until the application restarts or the repository switches. After a discard, the count stays until the next Refresh or Update. The workspace read does not see nested submodules (001 FR-053 as amended).
- **FR-018**: After success, the result MUST state "Added submodule <path>. Commit the change to finish." After a failure or a cancel, the result MUST name each of these parts that a fresh read finds: the stored repository, the working folder, the `.gitmodules` section, the index entry, and the settings section. It MUST NOT delete or repair them without FR-019.
- **FR-019**: After a failed or cancelled Add, the result MUST offer "Remove leftovers…" only when the working folder or the stored repository exists, and the Add pre-check recorded that path as absent. At the end of the failed Add, the service MUST record the exact state. The record holds the identity of each folder, and each entry with its kind, size, and write time. It also holds the digest of each file, or the identity and the change time of a file above the digest limit. It also holds the index entry, the `.gitmodules` facts, and the settings section. When the state exceeds the limits or cannot be read in full, the service MUST make no record and no offer. The same applies when the working folder holds a name, other than the `.git` file, that is not in the commit that the Add checks out. An ignored file or an empty folder counts too. Without an offer, the result MUST tell the user to save own files and to delete each folder. The review and the run MUST read the state again. Any difference, also one more or one less entry, MUST refuse with `STALE_SELECTION` and delete nothing. The action MUST open its own modal confirmation with Cancel as the first focus. The confirmation MUST list each folder and its file count. The action MUST delete only those folders. Directly before each delete, it MUST check the folder identity again. On Windows, the folders MUST go to the Recycle Bin under 005 FR-024 and FR-028. When Windows deletes files permanently, the result MUST say so. In a WSL repository, the delete MUST run inside the distro, and the confirmation MUST state "Files in a WSL distro have no Recycle Bin." A leftover index entry, `.gitmodules` section, or settings section MUST stay, with its name in the result. After a partial delete, the result MUST name each file outcome and each folder that stays, and the offer ends. Amended (2026-12-22, T017, T020): only the exact state that the failed Add left qualifies. 0.1.8 did not ship this action.

#### Remove

- **FR-020**: Remove submodule MUST open a modal confirmation "Remove submodule <path>?" with Cancel as the first focus. The confirm button MUST read "Remove submodule".
- **FR-021**: The confirmation MUST list each change: "Delete the folder <path>.", "Remove the submodule from the index and from .gitmodules. Git stages both changes.", and "Remove the submodule settings from the repository settings." when the repository settings hold the section. It MUST state "The stored repository <folder> stays. Arbareto does not delete it." when Git names a stored repository for the submodule. Note 2026-12-11 (late batch): that sentence shows above the change list.
- **FR-022**: Git `rm` and `submodule deinit` delete the ignored files of the submodule folder (git-rm(1) "SUBMODULES"). When the folder holds ignored files, the confirmation MUST state "Remove also deletes <n> ignored files in the submodule folder." with the first 20 paths in tree order and "and <m> more files." for the rest. The status read and the ignored-file read MUST stay within the 001 contract §5 bound "Status or index listing" (32 MiB and 100,000 records). Above a bound, Remove MUST refuse with `limit`.
- **FR-023**: Remove MUST refuse with `local-changes` when the submodule's own porcelain v2 status, with untracked files and nested submodules included, has a record for a modified tracked file or an untracked file. Remove MUST also refuse with `local-changes` when a submodule index entry has the assume-unchanged or the skip-worktree bit, because the status does not check such a file.
- **FR-024**: Remove MUST refuse with `unpushed` when the submodule HEAD has commits that no remote-tracking reference of the submodule holds. The text MUST give the count.
- **FR-025**: Remove MUST refuse, before the confirmation opens, in these cases: `.gitmodules` has an unstaged change or a conflict (`gitmodules-changed`); the gitlink index entry differs from HEAD (`staged`); the submodule HEAD differs from the index gitlink (`moved`); `.gitmodules` does not name the path (`no-entry`); the submodule index holds a gitlink (`nested`); the submodule folder holds a `.git` directory (`git-directory`); the repository settings set a custom location for submodule Git folders (`gitdir-config`); a submodule that is not checked out has an entry in its folder (`folder-not-empty`). Remove also refuses `programs` when the submodule settings name a program that a read inside the submodule can start (`core.fsmonitor`, a clean or process filter), because the checks would start it before the FR-026 confirmation (research.md R9 item 6). User decision 2026-12-11 (late batch): approved, with a remedy for the Git LFS case. The approved board text ends with "Use Git in a terminal." (plan.md "Texts" `programs`). That remedy covers Git LFS (research.md R9 item 6). The text also has the approved sentence "Git LFS settings also count." Amended 2026-12-25: Remove also refuses when the `.git` entry of the submodule is a link or a special entry (`path-link`). It also refuses when the setting `submodule.<name>.active` is no boolean (`active-value`).
- **FR-026**: When submodule settings or hooks name programs that the deinit step can run, Remove MUST ask for the 001 FR-050 run confirmation after the user confirms the modal. It MUST use the native dialog of 004 FR-080, with Cancel as the default button. A declined confirmation MUST start nothing.
- **FR-027**: The request MUST carry the facts that the confirmation showed: the path, the name, the gitlink commit, the submodule HEAD, the status digest, and the ignored-file list digest. The service MUST check them again before each step (FR-005).

#### Remove steps

- **FR-030**: Remove MUST run these steps alone and in this order. Step 1 runs `git submodule deinit` for the path, only when the submodule is checked out. Step 2 runs `git rm` for the path. Step 3 removes the `submodule.<name>` section from the repository settings, only when a fresh read still shows it. No step deletes the stored repository.
- **FR-031**: A step MUST NOT pass a force option. A non-zero exit MUST stop the run before the next step.
- **FR-032**: The step texts MUST be "Removing submodule <path>: step <i> of <n>…". Cancel MUST stay available during a Git step. A Cancel MUST stop the run before the next step.
- **FR-033**: After the run, the result MUST list each step as done, not done, or unknown, from a fresh read. After an incomplete run, the result MUST give a copyable command for each step that is not done. The result after success MUST state "Removed submodule <path>. Commit the change to finish." Note 2026-12-11 (late batch): a step with the state "Unknown" also gets its command. Each command is safe to run again.

#### Synchronize

- **FR-040**: Synchronize submodule URLs MUST open a confirmation that lists each submodule that Git's recursive sync reaches. Each row MUST show the path, the URL in `.gitmodules`, the URL in the repository settings, and, for a checked-out submodule, the URL of its remote that Git changes, without credentials. A row MUST say "No change." only when all shown URLs are equal. A row whose `.gitmodules` URL starts with `./` or `../` MUST say "Git resolves this URL from the remote of the current branch." and MUST NOT say "No change.". An inactive row MUST say "Git skips this submodule because it is not active."
- **FR-041**: The confirmation MUST state "Git writes these URLs into the repository settings and into the remote of each checked-out submodule." The confirm button MUST read "Synchronize".
- **FR-042**: The run MUST use Git's own `submodule sync --recursive`, for all submodules or for one path. It MUST NOT use the network. When the `branch.<name>.remote` settings of a checked-out submodule make Git die, the review refuses with `remote-config` and names the path (research.md R5). User decision 2026-12-11 (late batch): approved.
- **FR-043**: After the run, the result MUST list each row whose URL changed, with the old and the new URL from a fresh read, without credentials. Programs that sync can run MUST follow 001 FR-050.
- **FR-044**: The 004 FR-079 host line MUST compare with the URL that the repository settings hold after the sync.

#### Initialize

- **FR-050**: Initialize MUST be available only for a row that Git reads as not active. The service uses Git's own rule (`submodule.c` `is_submodule_active`): the explicit `submodule.<name>.active` value first, then the `submodule.active` pathspecs, then a `submodule.<name>.url` setting. A value that is no boolean refuses with `active-value`. User decision 2026-12-11 (late batch): approved. It MUST open a confirmation that names the values that Git writes: `submodule.<name>.active` = `true`, the URL, and the update mode when `.gitmodules` sets one.
- **FR-051**: Initialize MUST run Git's own `submodule init` for the path only. It MUST NOT clone or check out. It MUST refuse an update mode that 001 FR-049 refuses. Programs that `submodule init` can start MUST follow 001 FR-050 and FR-007. User decision 2026-12-11 (late batch): Initialize shows no 001 FR-050 program dialog. `submodule init` starts only the parent `core.fsmonitor`, and FR-007 covers it (research.md R6).
- **FR-052**: After success, the result MUST state "Initialized submodule <path>. Select Update to check it out." The row MUST then offer Update.

#### WSL, limits, and accessibility

- **FR-060**: In a WSL repository, each action MUST run through the distro's Git under 001 FR-040, FR-045, and FR-046 and 003 FR-010. The path check of FR-012 MUST use the POSIX name rule there. On a Windows host, the Windows name rules also apply to a WSL path, so a path such as `lib/a:b` refuses with `path`. Amended (2026-12-22, T050).
- **FR-061**: The confirmations of Synchronize MUST show at most the 1,024 rows of the 004 FR-115 bound. Above it, Synchronize submodule URLs MUST refuse with `limit`.
- **FR-062**: The panel and each confirmation MUST be fully usable with the keyboard, with visible focus, accessible names, and WCAG AA contrast, in light, dark, and forced colors. Destructive buttons MUST use the danger style and stay apart from routine actions.
- **FR-063**: Every visible text MUST come from plan.md.

### Key Entities

- **Submodule row**: path, name, gitlink commit, active state, checked-out state, stored repository folder, URL in `.gitmodules`, URL in the repository settings.
- **Add request**: URL, path, branch, and the facts of the pre-checks.
- **Remove plan**: the row facts, the status digest, the ignored-file list, the unpushed count, and the programs.
- **Step result**: step name, state (done, not done, unknown), Git exit code, output tail.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In real disposable repositories, each action leaves exactly the index entries, `.gitmodules` bytes, settings values, and folders that the acceptance scenarios name. Each refusal changes no byte.
- **SC-002**: Every refusal reason of FR-014, FR-023, FR-024, and FR-025 has a test that turns red under a control mutation.
- **SC-003**: Remove never deletes a file of a submodule that has local changes or unpushed commits, in all tests, including a change made between the confirmation and each step. Amended (2026-12-22): when the confirmation named the settings section, Remove deletes the section as it is at step 3. A section that the confirmation did not name refuses with `STALE_SELECTION`, and Remove does not delete it.
- **SC-004**: On the packaged build, the Remove confirmation opens within 500 ms for a submodule with 10,000 files, on the agreed hardware.
- **SC-005**: On the packaged build, the Add panel and each confirmation take keyboard input within 100 ms after they open.
- **SC-006**: Each action passes the same Git fact checks in a WSL repository on Ubuntu-26.04.

## Assumptions

- The Path field has no value derived from the URL. The user types it. A derived value would need Git's internal name rule.
- The Branch field writes `submodule.<name>.branch` to `.gitmodules`. Arbareto does not use it, because Update does not follow remote branches (001 FR-047).
- "Unpushed" means not reachable from any remote-tracking reference in the submodule. A stale remote-tracking reference can hide a commit that the remote lost. The refusal text states the local fact only.
- Remove keeps the stored repository. Its branches, stashes, and reflogs stay. A later Add with the same name refuses with `kept-git-folder` until the user deletes that folder.
