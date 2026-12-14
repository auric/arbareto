# Quickstart: Tags and Branch Commands

**Feature**: `specs/017-tags-branches` | **Date**: 2026-12-10

Use only the commands of README "Development". Use disposable repositories in local scratch with a local bare remote over a file path. Never use a real remote.

## Prerequisites

- Git for Windows 2.55 or later. For WSL checks, `Ubuntu-26.04` with Git 2.55.
- A build of this branch. For packaged checks, set `ARBARETO_PROFILE_ROOT` to a scratch folder.

## Scenarios

1. Tag delete: create an annotated tag on a commit that no branch holds. Delete it from the tag menu. Expect the G7 count, then the ref gone, and configuration bytes unchanged.
2. Tag push: set `push.followTags=true`. Push one tag. Expect only that ref on the bare remote. Push again. Expect G15.
3. Remote tag delete: move the remote tag in another clone. Delete from the tag menu. Expect G26 and the remote tag unchanged.
4. Merged batch: open "Delete branches merged into main…". Expect merged branches checked, the default-branch row unchecked, and a worktree row unavailable. Delete. Expect each selected ref gone and the others byte-identical.
5. Upstream: set `origin/feature` on `feature`. Expect ahead and behind counts. Remove it. Expect `branch.feature.pushRemote` unchanged.
6. Several commits: select three History rows with Ctrl+click. Pick with "-x". Expect three new commits oldest first, each with the "cherry picked from" line.
7. Sequence: pick three commits where the second conflicts. Expect Skip in the band. Abort. Expect HEAD at its old value.

## Test runs

- Git tests: `tests/git/tag-*.test.ts`, `merged-batch.test.ts`, `upstream.test.ts`, `pick-*.test.ts`.
- WSL: `tests/wsl/tags-branches-wsl.test.ts`, alone.
- Packaged: `tests/windows/tags-branches-packaged.test.ts` and `tags-branches-perf.test.ts`, alone.
