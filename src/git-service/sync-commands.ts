// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract Δ3 and plan.md D3 to D7: the argument arrays of fetch, push, pull, the conflict actions, and clone.

import { SYNC_LEASE_COMMITS } from "../contracts/limits";
import { isObjectId, isRefName, isTagRef, TODO_CONFIG, type ObjectFormat } from "./commands";

// Contract §7 "Missing objects": every app Git command starts with this option.
const L = "--no-lazy-fetch";
const read = (...args: string[]): string[] => [L, "--no-optional-locks", ...args];

// An argv item cannot hold NUL. A remote name comes from `git remote`, so membership is the caller's check.
function item(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) throw new TypeError("argument refused");
  return value;
}

function ref(name: string): string {
  if (!isRefName(name)) throw new TypeError("ref name refused");
  return name;
}

const branchRef = (branch: string): string => ref(`refs/heads/${branch}`);

function oid(value: string, objectFormat: ObjectFormat): string {
  if (!isObjectId(value, objectFormat)) throw new TypeError("object ID refused");
  return value;
}

// Feature 010 plan.md D6: Abort and Continue also end a single cherry-pick or revert.
export type IntegrationKind = "merging" | "rebasing" | "cherry-picking" | "reverting";
const KINDS = { merging: "merge", rebasing: "rebase", "cherry-picking": "cherry-pick", reverting: "revert" } as const;

function kind(value: IntegrationKind): (typeof KINDS)[IntegrationKind] {
  if (!Object.hasOwn(KINDS, value)) throw new TypeError("operation kind refused");
  return KINDS[value];
}

// Plan.md D8: one process for all branches.
export function trackingArgs(): string[] {
  return read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(HEAD)", "refs/heads", "refs/remotes");
}

// Plan.md D4: the pattern matches by prefix, so the caller keeps only the record of `refs/heads/<branch>`.
export function pushRecordArgs(branch: string): string[] {
  return read(
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(push)%00%(push:remotename)%00%(push:remoteref)",
    branchRef(branch),
  );
}

export function remoteListArgs(): string[] {
  return read("remote");
}

export function pushUrlArgs(remote: string): string[] {
  return read("remote", "get-url", "--push", "--all", "--", item(remote));
}

// Plan.md D5: the commits that a force push with lease removes from the remote branch.
export function leaseCountArgs(tracking: string, head: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--count", oid(tracking, objectFormat), `^${oid(head, objectFormat)}`);
}

export function leaseCommitsArgs(tracking: string, head: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", `--max-count=${SYNC_LEASE_COMMITS}`, oid(tracking, objectFormat), `^${oid(head, objectFormat)}`);
}

// Contract Δ3 `sync` protocol step 4: all refs, before and after the network step.
export function syncRefsArgs(): string[] {
  return read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)");
}

// git-rev-list(1) `--left-right --count`: "left TAB right", so the HEAD side is ahead.
export function aheadBehindArgs(head: string, upstream: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--left-right", "--count", `${oid(head, objectFormat)}...${oid(upstream, objectFormat)}`, "--");
}

// FR-011: no prune or tag option.
export function fetchArgs(remote: string): string[] {
  return [L, "fetch", "--porcelain", "--progress", "--no-recurse-submodules", "--", item(remote)];
}

// Feature 027 contract Δ5: the FR-006 argv of a background fetch.
export function backgroundFetchArgs(remote: string): string[] {
  return [L, "-c", "credential.interactive=never", "fetch", "--porcelain", "--progress", "--no-recurse-submodules", "--no-auto-maintenance", "--", item(remote)];
}

// Feature 027 research R4: git-ls-remote(1) `--get-url` applies `insteadOf` and contacts no remote.
export function remoteUrlArgs(remote: string): string[] {
  return read("ls-remote", "--get-url", "--", item(remote));
}

// Plan.md D4 and D5. `lease` is the expected OID of `dst`. Without a lease, the push never forces.
// Feature 011 plan.md D5: a null `branch` deletes `dst`. Without the lease Git deletes a moved or an absent branch (research.md R2 P2, P11).
export function pushArgs(remote: string, branch: string | null, dst: string, lease: string | null, objectFormat: ObjectFormat): string[] {
  if (branch === null && lease === null) throw new TypeError("delete without lease refused");
  const args = [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags"];
  if (lease !== null) args.push(`--force-with-lease=${ref(dst)}:${oid(lease, objectFormat)}`);
  return [...args, "--", item(remote), `${branch === null ? "" : branchRef(branch)}:${ref(dst)}`];
}

// Feature 017 research.md R3: one explicit refspec replaces `remote.<name>.push` and `push.default`, and `--no-follow-tags` overrides `push.followTags`.
// The source is the reviewed object ID, so a tag that moves before the push never sends its new value (T056).
// Git matches a push source against ref names before object IDs. No ref name holds `^` (git-check-ref-format(1)), and `^{object}` keeps a tag object (gitrevisions(7)).
export const tagRefspec = (tag: string, tagOid: string, objectFormat: ObjectFormat): string => `${oid(tagOid, objectFormat)}^{object}:${tag}`;

// No force option: Git refuses a remote tag that differs. A remote tag delete takes `pushArgs` with a null branch and the tag object ID as its lease.
export function tagPushArgs(remote: string, tag: string, tagOid: string, objectFormat: ObjectFormat): string[] {
  if (!isTagRef(tag)) throw new TypeError("ref name refused");
  return [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", item(remote), tagRefspec(tag, tagOid, objectFormat)];
}

// Feature 011 plan.md D4 read 6: the local symref of the remote default branch. No read contacts the remote.
export function remoteHeadArgs(remote: string): string[] {
  return read("symbolic-ref", "-q", ref(`refs/remotes/${item(remote)}/HEAD`));
}

// Feature 011 plan.md D4 read 10: the commits of `tips` that no other branch, tag, or remote-tracking ref holds.
// Research.md R2 P14: `--exclude` before `--remotes` takes the name without `refs/remotes/`. Ref names hold no glob character (git-check-ref-format(1)).
function onlyTips(count: string, tips: readonly string[], branch: string | null, trackingShort: string, objectFormat: ObjectFormat): string[] {
  if (tips.length === 0) throw new TypeError("tips refused");
  ref(`refs/remotes/${trackingShort}`);
  if (branch !== null) branchRef(branch);
  return read("rev-list", count, ...tips.map((tip) => oid(tip, objectFormat)), "--not", ...(branch === null ? [] : [`--exclude=${branch}`]), "--branches", "--tags", `--exclude=${trackingShort}`, "--remotes");
}

export const onlyTipsCountArgs = (tips: readonly string[], branch: string | null, trackingShort: string, objectFormat: ObjectFormat): string[] => onlyTips("--count", tips, branch, trackingShort, objectFormat);

export const onlyTipsListArgs = (tips: readonly string[], branch: string | null, trackingShort: string, objectFormat: ObjectFormat): string[] => onlyTips(`--max-count=${SYNC_LEASE_COMMITS}`, tips, branch, trackingShort, objectFormat);

// Feature 011 plan.md D4 read 9.
export function fetchUrlArgs(remote: string): string[] {
  return read("remote", "get-url", "--all", "--", item(remote));
}

// Feature 011 plan.md D8: the gone check of a stale lease. git-ls-remote(1) `--exit-code` exits 2 when no ref matches.
// Plan.md D5: `remote` is a remote name or the bound push URL.
export function lsRemoteArgs(remote: string, dst: string): string[] {
  return [L, "ls-remote", "--exit-code", "--", item(remote), ref(dst)];
}

// Plan.md D5: git-ls-remote(1) `--get-url` prints the URL after the `insteadOf` rules and does not contact the remote.
export function lsRemoteUrlArgs(url: string): string[] {
  return read("ls-remote", "--get-url", "--", item(url));
}

// Feature 011 plan.md D8: the removal of a stale tracking ref binds the reviewed object ID (git-update-ref(1) `-d`).
export function trackingDeleteArgs(trackingRef: string, expect: string, objectFormat: ObjectFormat): string[] {
  if (!ref(trackingRef).startsWith("refs/remotes/")) throw new TypeError("ref name refused");
  return [L, "update-ref", "--no-deref", "-d", trackingRef, oid(expect, objectFormat)];
}

// Contract Δ3 Set upstream: the values that transport.c `set_upstreams` writes for `push --set-upstream`, in the order of `install_branch_config`.
// `rebase` comes from `upstreamRebase`. `--local` writes the repository file, as `install_branch_config` does, whatever `GIT_CONFIG` names.
export function upstreamArgs(branch: string, remote: string, dst: string, rebase: boolean): string[][] {
  branchRef(branch);
  const writes = [
    [L, "config", "--local", "--", `branch.${branch}.remote`, item(remote)],
    [L, "config", "--local", "--", `branch.${branch}.merge`, ref(dst)],
  ];
  return rebase ? [...writes, [L, "config", "--local", "--", `branch.${branch}.rebase`, "true"]] : writes;
}

// git-merge(1) `--no-overwrite-ignore`: a fast-forward stops at an ignored file that it would replace. Git ignores the option in a real merge.
const keepIgnored = (guard: boolean) => (guard ? ["--no-overwrite-ignore"] : []);

export function fastForwardArgs(upstreamRef: string, guard = false): string[] {
  return [L, "merge", "--ff-only", "--no-autostash", ...keepIgnored(guard), ref(upstreamRef)];
}

// Plan.md D6: the `pull.ff` option that Git's pull passes, or none.
// O-3 and feature 004 plan.md D5: `--no-log -m` passes the `fmt-merge-msg` preview, because `merge.log` appends a shortlog to an explicit message. Null: Git's own default message.
export function mergeArgs(upstreamRef: string, ff: "--ff" | "--no-ff" | null, message: string | null, guard = false): string[] {
  if (ff !== null && ff !== "--ff" && ff !== "--no-ff") throw new TypeError("ff option refused");
  return [L, "merge", "--no-edit", "--no-autostash", ...keepIgnored(guard), ...(ff === null ? [] : [ff]), ...(message === null ? [] : ["--no-log", "-m", item(message)]), ref(upstreamRef)];
}

// Feature 004 plan.md D5: stdin holds the `merge_name` line of builtin/merge.c for the merged ref.
export function mergeMessageArgs(): string[] {
  return read("fmt-merge-msg");
}

// Contract Δ3 read 7. An index load can run a command-valued `core.fsmonitor`, and this read also runs without a trust gate. The listing does not depend on the monitor.
export function indexStageArgs(): string[] {
  return read("-c", "core.fsmonitor=false", "ls-files", "--stage", "-z");
}

// One Git-resolved path in the Git folder, such as `index.lock`.
export function gitPathArgs(name: string): string[] {
  return read("rev-parse", "--path-format=absolute", "--git-path", item(name));
}

// Contract Δ4 step 5: Git applies the attribute conversion of the path and writes the blob, as `git add` does.
export function hashWriteArgs(path: string): string[] {
  return [L, "hash-object", "-w", "--", item(path)];
}

export function rebaseArgs(upstreamRef: string, rebaseMerges: boolean): string[] {
  return [L, ...TODO_CONFIG, "rebase", "--no-autostash", "--fork-point", ...(rebaseMerges ? ["--rebase-merges"] : []), ref(upstreamRef)];
}

// `--abort` and `cherry-pick --skip` run `git reset --merge`, which obeys `submodule.recurse` and then resets edits inside a submodule (git-config(1)).
// The merge, the pick, and the revert did not move the submodule folder. A rebase resets without that command.
const withoutRecurse = (state: IntegrationKind): string[] => (state === "rebasing" ? [L] : [L, "-c", "submodule.recurse=false"]);

export function abortArgs(state: IntegrationKind): string[] {
  return [...withoutRecurse(state), kind(state), "--abort"];
}

// Git-rebase(1) `--quit`: "Abort the rebase operation but HEAD is not reset back to the original branch." It stores the autostash as a stash entry.
// Git-cherry-pick(1) `--quit`: "Can be used to clear the sequencer state after a failed cherry-pick or revert." So one command serves both of these kinds.
export function quitArgs(rebase: boolean): string[] {
  return [L, rebase ? "rebase" : "cherry-pick", "--quit"];
}

// Plan.md D7: a merge continues with `commit`, which takes `MERGE_MSG` under `GIT_EDITOR=:`.
// Feature 010 research.md R2 P1: with a stdin that is no terminal, a pick or a revert continues with the message that Git prepared.
export function continueArgs(state: IntegrationKind): string[] {
  const k = kind(state);
  return k === "merge" ? [L, "commit", "--quiet"] : [L, k, "--continue"];
}

// sequencer.c `run_git_commit` for a Reword: `git commit --amend` with the editor and the hooks.
export function rewordArgs(): string[] {
  return [L, "commit", "--quiet", "--amend", "--edit", "--allow-empty"];
}

// Contract Δ3 read 8: status 2 of `--exists` means no REBASE_HEAD (git-show-ref(1)).
// Feature 017 research.md D-4: a cherry-pick Skip reads CHERRY_PICK_HEAD the same way (gitrevisions(7)).
export type StopHead = "REBASE_HEAD" | "CHERRY_PICK_HEAD" | "REVERT_HEAD";
export function rebaseHeadExistsArgs(head: StopHead | "AUTO_MERGE" = "REBASE_HEAD"): string[] {
  return read("show-ref", "--exists", head);
}

export function rebaseHeadArgs(head: StopHead = "REBASE_HEAD"): string[] {
  return read("show-ref", "--verify", head);
}

export function skipArgs(state: "rebasing" | "cherry-picking"): string[] {
  return [...withoutRecurse(state), kind(state), "--skip"];
}

// Feature 017 research.md D-6: the paths whose working file differs from the index, unmerged paths too.
export function worktreeChangesArgs(): string[] {
  return read("diff-files", "--name-only", "-z", "--no-relative");
}

// Feature 017 contract Δ4: the tracked paths with staged or unstaged changes. A rename gives two paths.
export function stopStatusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", "--no-show-stash", "--no-renames");
}

// git-merge-tree(1): the merge of `theirs` into HEAD without the index and the files, with the merge base of a cherry-pick or a revert.
// It prints the tree and the stages of each conflicted path. It writes unreferenced objects, as the review of feature 012, and `git gc` removes them. A custom merge driver runs as in the real step, and the sync trust covers it.
// `drivers`: the names of the configured drivers, for a read that needs only the paths. Each driver gets a command that ends at once, and its file is then a conflict.
// `apart`: the Git directory, for the temporary files of the drivers (merge-ll.c `create_temp` writes them into the current folder). `--git-dir` keeps `safe.directory` and `safe.bareRepository` out, and the reads before this one obey them. Git reads no `.gitattributes` file there, so the tree of HEAD gives the attributes. git-config(1) `attr.tree`: GIT_ATTR_SOURCE stays stronger, as in the real step.
// The attributes stay: `diff` changes the similarity of a rename (diffcore-delta.c `hash_chars`).
export function stepAgainArgs(base: string | null, theirs: string, o: { ours?: string; noReplace?: boolean; drivers?: readonly string[]; apart?: string | null } = {}): string[] {
  const neutral = (o.drivers ?? []).flatMap((name) => ["-c", `merge.${name}.driver=exit 1`]);
  return read(...(o.noReplace ? ["--no-replace-objects"] : []), ...(o.apart ? ["-C", item(o.apart), "--git-dir=.", "-c", "attr.tree=HEAD"] : []), ...neutral, "merge-tree", "--write-tree", "-z", "--no-messages", ...(base === null ? [] : [`--merge-base=${item(base)}`]), item(o.ours ?? "HEAD"), item(theirs));
}

// The `.gitattributes` files that differ from the tree of HEAD. A record that ends with `/` is a folder without tracked files.
export function attributesStatusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--untracked-files=normal", "--ignored", "--ignore-submodules=all", "--no-show-stash", "--no-renames", "--", ":(glob,icase)**/.gitattributes");
}

// git-ls-files(1) `-t` and `-v`: the `.gitattributes` files of the index. A file with another content or no file on the disk has one more record. Git does not look at the disk for a skip-worktree file, and hides an edit of an assume-unchanged file.
export function attributeFilesArgs(): string[] {
  return read("ls-files", "-v", "-z", "--cached", "--modified", "--", ":(glob,icase)**/.gitattributes");
}

// git-config(1) `get --regexp`: the programs that a merge can run, and the sources of attributes. The section and the variable are in lower case. Exit 1: no such key.
export function mergeProgramsArgs(): string[] {
  return read("config", "get", "--all", "--show-names", "-z", "--regexp", "^(merge\\.(.*\\.driver|renormalize)|filter\\..*\\.(clean|smudge|process)|core\\.attributesfile|attr\\.tree)$");
}

// The merge bases that a merge without `--merge-base` takes.
export function mergeBasesArgs(theirs: string): string[] {
  return read("merge-base", "--all", "HEAD", item(theirs));
}

// The paths whose index entry differs from `tree`.
export function indexChangesArgs(tree: string, objectFormat: ObjectFormat): string[] {
  if (!isObjectId(tree, objectFormat)) throw new TypeError("object ID refused");
  return read("diff-index", "--cached", "-z", "--name-only", "--no-renames", "--ignore-submodules=dirty", tree, "--");
}

// The files that differ from the tree with the conflict markers. The plumbing form compares no bytes of an unmerged file, so this is `git diff`.
export function conflictEditsArgs(): string[] {
  return read("diff", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-relative", "--ignore-submodules=dirty", "AUTO_MERGE", "--");
}

// git-rev-list(1) `--stdin` and `--parents`: the full ID of each commit on stdin, then its parents.
export function commitParentsArgs(): string[] {
  return read("rev-list", "--no-walk=unsorted", "--parents", "--stdin");
}

// git-config(1) `--file -`: the file comes on stdin, so no path of the service reaches Git.
export function stdinConfigArgs(): string[] {
  return read("config", "--file", "-", "--no-includes", "--null", "--list");
}

// The paths that `target` holds and the index does not, so a reset to `target` writes a new file there. Null: HEAD.
// `hard`: also the paths that the working tree does not hold, because `reset --hard` writes them again (git-diff-index(1) without `--cached`). `types`: also the paths of another type.
export function restoredPathsArgs(target: string | null, hard: boolean, types: boolean, objectFormat: ObjectFormat): string[] {
  if (target !== null && !isObjectId(target, objectFormat)) throw new TypeError("object ID refused");
  return read("diff-index", ...(hard ? [] : ["--cached"]), "-R", "-z", "--raw", "--no-renames", `--diff-filter=${types ? "AT" : "A"}`, "--ignore-submodules=dirty", target ?? "HEAD", "--");
}

// The paths of HEAD. A reset gives the index these paths.
export function headPathsArgs(): string[] {
  return read("ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD");
}

// git-hash-object(1) `--stdin-paths`: one path in each line, and Git applies the conversion of the path. Without `-w`, Git writes nothing.
export function fileHashesArgs(): string[] {
  return read("hash-object", "--stdin-paths");
}

// Contract Δ6: the shell admits this fixed array with the bound destination as the last item.
export function cloneArgs(url: string, destination: string): string[] {
  return [L, "clone", "--progress", "--no-recurse-submodules", "--", item(url), item(destination)];
}
