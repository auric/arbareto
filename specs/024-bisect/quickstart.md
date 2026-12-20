# Quickstart: Bisect

**Feature**: `specs/024-bisect` | **Date**: 2026-12-10

Use only the README "Development" commands. Use a disposable repository, never a real one.

## Manual check (development build)

1. Make a repository with 16 commits on one branch. Commit 9 adds a line `BUG` to `app.txt`.
2. Open it in Arbareto. In History, open the commit menu on commit 16 and select "Start bisect: mark as bad…". Select Start bisect.
3. Open the commit menu on commit 1 and select "Mark as good". Git checks out a commit in the middle.
4. In the bisect bar, select Bad when `app.txt` has `BUG`, else Good. Repeat.
5. The bar shows "First bad commit:" with commit 9. Select commit selects its row.
6. Select "Stop bisect…", keep "Return to the start", and select Stop bisect. HEAD is the branch again. No bisect label stays.

## Oracle on a copy

```text
git bisect start <commit 16> <commit 1>
git bisect good|bad        (same marks)
git for-each-ref refs/bisect/
git rev-parse HEAD
```

The refs, HEAD, and the result equal the app run (spec SC-001).

## Tests

- `tests/git/bisect-*.test.ts`, `tests/windows/bisect-packaged.test.ts`, `tests/wsl/bisect-wsl.test.ts`, through the group commands of the README.
