# Contract Deltas: Submodule Add, Sync, and Remove

Base: feature 004 contract Δ3 (`reviewWorkbench`, `runWorkbench`) and 015 contract Δ1. Field shapes: data-model.md.

## Δ1. Action names

`WORKBENCH_ACTIONS` and `WORKBENCH_STARTED_ACTIONS` gain `submodule-add`, `submodule-sync`, `submodule-init`, `submodule-remove`, and `submodule-leftovers`. A `started` frame of kind `workbench` carries the action. The close prompt names it (001 FR-024).

## Δ2. `reviewWorkbench` payloads

| Action | Payload |
|---|---|
| submodule-add | `{ url, path, branch: string \| null }` |
| submodule-sync | `{ path: string \| null }` (`null` = all) |
| submodule-init | `{ path }` |
| submodule-remove | `{ path }` |
| submodule-leftovers | `{ addReviewToken }` |

The service validates each string (spec FR-011 to FR-013) before any Git process. Invalid input refuses `UNSUPPORTED_SUBMODULE` with an input reason (`url-control`, `url-option`, `url-password`, `url-user-info`, `path`, `path-name`, `branch`).

## Δ3. Review results

- A plan (data-model.md §2 to §6) and a review token, or a refusal `{ refused: "UNSUPPORTED_SUBMODULE", reason }` with a reason from data-model.md. The token binds the bound facts. Its lifetime is the 004 approval lifetime.
- Trust: each action can return the 001 trust refusal for the programs of the repository itself (spec FR-007, FR-016). Remove and sync also return the program list of the submodules for the 001 FR-050 confirmation. Init returns no program list: `submodule init` writes only the repository settings and starts no submodule program (research.md R6).

## Δ4. `runWorkbench`

- Carries the review token and `{ start: true }`. When the plan lists programs, the run follows the 001 FR-050 run confirmation through the 004 FR-080 native dialog, as Update submodules does.
- Before each Git step, the service checks the bound facts again. A change refuses `STALE_SELECTION` and starts no step. A Cancel ends `canceled`. A failed read or a refused confirmation request keeps its own code.
- Progress: phase `update` for `submodule-add` with the 003 percent rule; phase `integrate` with `{ step, stepCount }` for `submodule-remove`, `submodule-sync`, and `submodule-init`.
- The stall notice of the `submodule-add` step has a text and no command, because the step arguments hold the URL.

## Δ5. Run results

- `submodule-add`: `{ added: boolean, parts, exitCode?, outputTail? }`.
- `submodule-remove`: `{ steps: StepResult[] }`.
- `submodule-sync`: `{ changes }`.
- `submodule-init`: `{ values }`.
- `submodule-leftovers`: the 005 `fileDelete` report.
- Every result comes from fresh reads after the run (spec FR-004, FR-006). Cancel and time limits give the same shape with the observed state.

## Δ6. Shell `fileDelete` tree mode

The 005 op deletes reviewed status entries only. 025 needs a whole-tree delete of a folder that the service named: the working folder below the worktree, or the stored repository below the repository Git folder, with the file identity from the review. The existing modes stay unchanged.

- The tree mode is the 005 `fileDelete` request with one new field: `root: "worktree" | "gitDirectory"`. `worktree` is the 005 default. `gitDirectory` moves the `file_facts::below` rule to the Git folder of the workspace (`rev-parse --absolute-git-dir`).
- `entries` and `folders` keep the 005 rules: each file has its expected facts, and folders go deepest first in requests of at most 64.
- The shell accepts the tree mode only under a `started` marker of kind `workbench` with action `submodule-leftovers`. `root: "gitDirectory"` under another marker gets `INVALID_REQUEST`.
- Windows uses `recycle`. WSL uses `permanent` (005 FR-029). The reply is the 005 reply.

## Refusal reasons (new)

`gitmodules-changed`, `tracked`, `inside-submodule`, `ignored`, `folder-not-empty`, `kept-git-folder`, `name-taken`, `staged`, `moved`, `local-changes`, `unpushed`, `no-entry`, `nested`, `git-directory`. Reused: `gitdir-config`, `update-mode`, `limit`, `inactive`.

Added at implementation (research.md R9): `active` (Initialize of an active row), `programs` (Remove of a submodule with a status program), `folder-exists` (Add: any entry at the path; `folder-not-empty` stays for Remove), `active-value` (a `submodule.<name>.active` value that is no boolean), `remote-config` (Sync: a submodule `branch.<name>.remote` setting that makes Git die), and the input reasons `url-control`, `url-option`, `url-password`, `url-user-info`, `path`, `path-name`, `path-link`, `branch`. Each refusal uses code `UNSUPPORTED_SUBMODULE`.
