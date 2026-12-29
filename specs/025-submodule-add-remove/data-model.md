# Data Model: Submodule Add, Sync, and Remove

All values come from Git reads or OS facts (research.md). Paths are worktree-relative byte strings with `/`. URLs leave the service only after `redactUrlUserInfo`.

## 1. SubmoduleRowFacts

| Field | Source |
|---|---|
| path | parent `ls-files -z --stage`, mode 160000 |
| name | `.gitmodules` `submodule.<name>.path` (`config --file .gitmodules -z --list`) |
| gitlink | the index commit of the path |
| active | Git `submodule.c` `is_submodule_active`: the explicit `submodule.<name>.active`, then the `submodule.active` pathspecs, then a `submodule.<name>.url` setting (spec FR-050, Default, awaiting the user; approved by the user 2026-12-11, late batch) |
| checkedOut | `<path>/.git` is a file and `rev-parse --absolute-git-dir` succeeds there |
| storedRepository | `rev-parse --path-format=absolute --git-path modules/<name>`; `null` when absent |
| urlModules / urlSettings | `.gitmodules` URL / `submodule.<name>.url` in the local settings |

## 2. AddInput and AddPlan (`submodule-add`)

- Input: `url` (1 to 2,048 bytes), `path`, `branch` (optional).
- Bound facts: `.gitmodules` porcelain v2 record (or none), the index records at or below the path (none), the folder state (`absent`; any entry refuses `folder-exists`), the stored repository state (`absent`), the trust digest.
- Plan: `relativeUrl` (boolean), `recordedAbsent`: always `folder` and `stored-repository`, because the review refuses when one of them exists. Amended (2026-12-22, T020).
- Result: `parts` found by the fresh read: `storedRepository`, `folder`, `modulesSection`, `indexEntry`, `settingsSection`; `exitCode`; `outputTail`.

## 3. RemovePlan (`submodule-remove`)

- Bound facts: SubmoduleRowFacts, the submodule HEAD, the status digest, the ignored-file list digest, the `.gitmodules` record, the parent record of the path.
- Plan: `ignored` (count and the first 20 paths in tree order), `storedRepository`, `programs` (001 FR-050 list), `steps` (1 to 3, step 1 only when `checkedOut`), `section` (boolean: the repository settings hold the section, so step 3 has work). Amended (2026-12-22, T050).
- Refusal reasons: `gitmodules-changed`, `staged`, `moved`, `local-changes`, `unpushed` (with `count`), `no-entry`, `nested`, `git-directory`, `gitdir-config`, `folder-not-empty`, `programs`, `path-link`, `active-value`, `limit` (a read above the 001 output bound).
- Result: per step `{ step, state: done | not-done | unknown, exitCode?, outputTail?, command? }`.

## 4. SyncPlan (`submodule-sync`)

- Scope: all, or one path.
- Rows: `{ path, urlModules, urlSettings, remote: { name, url } | null, state: change | same | inactive | relative }`. At most 1,024 rows; above it `limit`.
- Bound facts: the `.gitmodules` digest, the settings URL values, the remote URL values inside each checked-out row.
- Result: `changes: { path, where: settings | remote, remote?, old, new }[]`.

## 5. InitPlan (`submodule-init`)

- Bound facts: SubmoduleRowFacts with `active = false`, the `.gitmodules` URL and update mode.
- Plan: the values that Git writes (`active`, `url`, `update`).
- Result: the fresh values.

## 6. LeftoversPlan (`submodule-leftovers`)

- Bound to the Add review token and to the state that the service recorded at the end of the failed Add (plan.md D7). Bound facts: the full state. Any difference refuses `STALE_SELECTION`. Amended (2026-12-22, T020).
- Plan: `{ folders: { kind: folder | stored-repository, path, fileCount }[], wsl }`. The identities stay in the service. Amended (2026-12-22, T020).
- Result: `{ folders: { kind, path, removed }[], files: { outcome, count }[], parts: { modulesSection, indexEntry, settingsSection } }`. `outcome` has the values of 005 data-model §5. Amended (2026-12-22, T020).

## State transitions

- Add: absent → (run) → added (staged) | failed with parts → (leftovers, only in the recorded state) → folders removed, other parts named. Amended (2026-12-22, T020).
- Remove: committed and clean → step 1 → step 2 → step 3 → removed (staged). Each arrow can stop; the result shows the step states.
- Initialize: inactive → active (not checked out). Update then checks it out.
