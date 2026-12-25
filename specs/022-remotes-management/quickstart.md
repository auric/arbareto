# Quickstart: Remotes Management

Use a disposable repository in local scratch, never a real repository. Use the README "Development" commands to start the app, with `ARBARETO_PROFILE_ROOT` set to a scratch folder.

## Setup

1. Create a bare repository `up.git` with branches `main`, `b1`, `b2`.
2. Clone it to `wc`. Add `fork` with `https://user:secret@example.invalid/r.git`. Add `hg` with `hg::https://example.invalid/r`.
3. Set `remote.pushDefault=origin` in `wc`.

## Checks

1. Open `wc`. Open Settings, Remotes. Expect three editable rows, `<redacted>` in the `fork` URL, the helper text on `hg`, and "Default push remote" on `origin`. Open View, Git command log. Expect no `secret` in its entries.
2. Add `upstream` with the path of `up.git`. Expect a new row and no new `refs/remotes/upstream/*` (no fetch).
3. Add `bad..name`. Expect "Git does not accept this name for a remote.".
4. Change the URL of `fork` to `https://user:pw@example.invalid/x.git`. Expect the password refusal. Change it to `https://example.invalid/x.git`. Expect success.
5. Set a push URL on `origin`, then Clear push URL. Compare `.git/config` with Git's own commands on a copy.
6. Rename `origin` to `main-remote`. Expect `refs/remotes/main-remote/*`, renamed upstreams, and `remote.pushDefault=main-remote`.
7. Delete `b1` in `up.git`. Fetch `main-remote` once before. Approve the trust question: `hg` has a helper URL. Then select Prune… on `main-remote`. Expect a confirmation with `main-remote/b1`. Confirm. Expect the ref gone.
8. Repeat step 7, but move `refs/remotes/main-remote/b2` with `git update-ref` between the check and the confirmation, and delete `b2` upstream. Expect the stale text and no deleted reference.
9. Remove `fork`. Expect the confirmation with Cancel focused, then the row gone.
