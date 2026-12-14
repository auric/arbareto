# Quickstart: History Navigation

Use only the README "Development" commands. Set `ARBARETO_PROFILE_ROOT` to a scratch folder before you start the app. Use a disposable repository, never a real one.

## Build a sample repository

1. Create a disposable repository with `main` (C1 to C9), `feature/login` from C4 (L1 to L3), a `--no-ff` merge M8 into `main`, and tag `v1.0` on C5.
2. Make C2 and C6 with author "Олена Коваль <olena@example.org>".
3. Make C3 with `GIT_COMMITTER_DATE` set to a known local day.

## Check each story

1. Go to commit: press Ctrl+Shift+G in History. Enter `v1.0`. C5 is selected. Enter `nosuch`. The popover states the refusal.
2. Back and Forward: select C9, follow the parent link, go to `v1.0`. Press Alt+Left twice, then Alt+Right.
3. Filters: open Filter options. Enter Author "олена" and a date range. Compare the matches with `git rev-list --fixed-strings --regexp-ignore-case --author=олена --since-as-filter="@<s> +0000" --until="@<u> +0000" --all`.
4. First parent: check View ▸ First parent only with "Current branch only". Compare with `git rev-list --first-parent --date-order HEAD`.
5. Selected branches: in the sidebar, select Show only this branch's history on `feature/login`, then Add to shown history on `main`.
6. Find by typing: focus the History list and type the first letters of a subject. Press Alt+Down.
7. WSL: repeat steps 1 to 6 in a repository inside `Ubuntu-26.04`.

## Expected

- Each result equals the Git command of the step.
- The repository files stay byte-identical (`git status --porcelain=v2 -z` and ref listings before and after).
