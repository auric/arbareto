# Quickstart: Search in Files

**Feature**: `specs/026-search-in-files` | **Date**: 2026-12-10

Use the README "Development" commands only. Start the app with `ARBARETO_PROFILE_ROOT` set to a scratch folder.

## Check a commit search

1. Open a disposable repository with a few commits.
2. Select a commit in History. Press Ctrl+Shift+F.
3. Type a word that the commit holds. Press Enter.
4. Compare the groups with `git grep -z -n --column -I -i -F -e <word> <commit-oid> --` in the same repository.
5. Select a match. Check that the File tree content shows the line. Press B. Check the blame line. Press Escape. Press D on a match in a changed file.

## Check a working-tree search

1. Edit a tracked file and add an untracked file and an ignored file with the same word.
2. Select the Working directory row. Press Ctrl+Shift+F. Search the word with and without "Include untracked files".
3. Compare with `git grep -z -n --column -I -i -F -e <word> [--untracked] --`.
4. Edit the file again on disk. Select the match. Check the "This line changed after the search. Search again." notice.

## Check the refusals and limits

1. In fixed mode, search `a\Eb`. Check the 002 FR-028 refusal and that no Git process starts.
2. Search a one-letter text in a large repository. Check "Search stopped at 10,000 matches.".
3. Start a long search and select Cancel. Check that no Git process remains.
