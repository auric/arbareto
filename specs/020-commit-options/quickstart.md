# Quickstart: Commit Options

**Feature**: [spec.md](spec.md) | **Plan**: [plan.md](plan.md)

Use only the commands in README.md "Development". Run every check in a disposable repository with an owned `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM=1`. Set `ARBARETO_PROFILE_ROOT` to a scratch folder before the app starts.

## Manual check

1. Create a disposable repository with three commits by you and two by another author.
2. Open it in Arbareto and trust it. Stage one change.
3. Select Earlier messages. Expect your three messages, newest first.
4. Select one. Expect the text in the editor in the code font, with spell check marks.
5. Open Commit options. Select Add Signed-off-by. Expect the trailer line below the editor.
6. Select Set author and type `Ada Lovelace <ada@example.org>`. Press Enter. Expect the author chip.
7. Commit. Run `git log -1 --format=%an%n%ae%n%B`. Expect Ada's name and email and your Signed-off-by trailer. Expect no author chip after the commit.
8. Set `commit.template` in the global settings to the absolute path of a small text file. Clear the message box and reopen the repository. Expect the template text and the template note. Expect Commit unavailable until you edit the text.
9. Clear the message box. Set `commit.template` in the repository settings to another text file, and reopen the repository. Expect the template note with the path and an empty message box. Open Commit options and select Start from template. Expect the text of the second file (FR-028).
10. Stage a change. In History, open the menu of your second commit and select Create fixup commit. Commit. Expect the subject "fixup! " and that commit's subject. Run the 004 rebase with Autosquash and compare with `git rebase --autosquash` on a copy.
11. Check Amend last commit on a pushed commit. Select Commit and push. Expect the refusal text and no new commit.

## Automated checks

- `bun run test:contracts`
- `bun run test:git`
- `bun run test:windows` (packaged app copy)
- `bun run test:all` for `tests/wsl` on `Ubuntu-26.04`
