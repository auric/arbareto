// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract Δ3 and plan.md D2 to D11: the argument arrays of the workbench reads and steps.

import { HISTORY_PARENTS_PER_COMMIT, MERGED_BATCH_ROWS, PICK_COMMITS, REFLOG_SCAN_ENTRIES, SYNC_LEASE_COMMITS } from "../contracts/limits";
import type { CommitOptions } from "../contracts/commit-options";
import { isObjectId, isOneLevelRefName, isRefName, isTagRef, optionArgs, TODO_CONFIG, type ObjectFormat } from "./commands";

// Contract §7 "Missing objects": every app Git command starts with this option.
const L = "--no-lazy-fetch";
// Plan.md D2: the global options of every read (001 `READ_OPTIONS`).
const read = (...args: string[]): string[] => [L, "--no-optional-locks", "--literal-pathspecs", ...args];
// FR-004: a pathspec of a step stays literal. Research.md R21 F1 ran the mergetool step with this option.
const literal = (...args: string[]): string[] => [L, "--literal-pathspecs", ...args];

// An argv item cannot hold NUL, and an empty path or key names nothing.
function item(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) throw new TypeError("argument refused");
  return value;
}

function text(value: string): string {
  if (typeof value !== "string" || value.includes("\0")) throw new TypeError("argument refused");
  return value;
}

function ref(name: string): string {
  if (!isRefName(name)) throw new TypeError("ref name refused");
  return name;
}

function under(prefix: "refs/heads/" | "refs/remotes/", name: string): string {
  if (!ref(name).startsWith(prefix)) throw new TypeError("ref name refused");
  return name;
}

const localOrRemote = (name: string): string => (ref(name).startsWith("refs/heads/") ? name : under("refs/remotes/", name));

const branchRef = (branch: string): string => ref(`refs/heads/${branch}`);

// Plan.md D4: a branch name that the rule passed. Git reads `@` as HEAD (research.md R21 F29).
function named(branch: string): string {
  branchRef(branch);
  if (branch === "@") throw new TypeError("branch name refused");
  return branch;
}

function oid(value: string, objectFormat: ObjectFormat): string {
  if (!isObjectId(value, objectFormat)) throw new TypeError("object ID refused");
  return value;
}

// `git checkout`, `git branch`, and `git worktree add -b` match a bare object ID against the ref names first. No ref name holds `^` (git-check-ref-format(1)).
const exactCommit = (value: string, objectFormat: ObjectFormat): string => `${oid(value, objectFormat)}^{commit}`;

// A full object ID or a full ref name. Neither is a revision expression.
const rev = (value: string, objectFormat: ObjectFormat): string => (isObjectId(value, objectFormat) ? value : ref(value));

function paths(list: readonly string[]): string[] {
  if (!Array.isArray(list) || list.length === 0) throw new TypeError("path list refused");
  return list.map(item);
}

export type ConfigWriteScope = "local" | "global";

function scope(value: ConfigWriteScope): string {
  if (value !== "local" && value !== "global") throw new TypeError("scope refused");
  return `--${value}`;
}

// ---- Reads ----

export function branchListArgs(): string[] {
  return read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream)%00%(HEAD)%00%(symref)%00%(objecttype)%00%(*objectname)%00%(*objecttype)", "refs/heads", "refs/remotes");
}

export function worktreeListArgs(): string[] {
  return read("worktree", "list", "--porcelain", "-z");
}

// Plan.md D3: tracked changes only, so untracked files cost no listing.
// The digest binds the bytes. `--no-show-stash` (git-status(1), gitcli(7)) removes the `# stash <n>` line of `status.showStash`.
export function trackedStatusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", "--no-show-stash");
}

// Feature 015 plan.md D4 step 2: the untracked files only with Include untracked files.
// `status.showStash` adds a `# stash <n>` header, which the push changes, so the read turns it off (gitcli(7) `--no-` form).
export function stashStatusArgs(untracked: boolean): string[] {
  return read("status", "--porcelain=v2", "-z", `--untracked-files=${untracked ? "normal" : "no"}`, "--ignore-submodules=dirty", "--no-show-stash");
}

// Plan.md D6: builtin/rebase.c calls `require_clean_work_tree` with `ignore_submodules` 1, so a submodule change does not stop a rebase.
export function rebaseStatusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=all");
}

// Contract Δ3 `worktree-remove`: the status of that worktree.
// The digest binds the bytes. `--no-show-stash` (git-status(1), gitcli(7)) removes the `# stash <n>` line of `status.showStash`.
export function worktreeStatusArgs(path: string): string[] {
  return read("-C", item(path), "status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=dirty", "--no-show-stash");
}

// Plan.md O-20: the 001 trust listing commands, run in another worktree with `-C`.
export function worktreeConfigListArgs(path: string): string[] {
  return read("-C", item(path), "config", "list", "--show-scope", "--show-origin", "-z");
}

export function worktreeHooksPathArgs(path: string): string[] {
  return read("-C", item(path), "rev-parse", "--git-path", "hooks");
}

// git-worktree(1) `remove`: the index entries of another worktree, for its gitlinks.
export function worktreeIndexArgs(path: string): string[] {
  return read("-C", item(path), "ls-files", "-z", "--stage");
}

// git-worktree(1) "REFS": the refs that each worktree holds on its own. The removal of a worktree deletes them.
export function ownRefsArgs(): string[] {
  return read("for-each-ref", "--format=%(objectname)", "refs/bisect/", "refs/rewritten/", "refs/worktree/");
}

// git-rev-parse(1) `--verify -q`: a missing name gives a silent nonzero exit. A stopped merge keeps its autostash there.
export function mergeAutostashArgs(): string[] {
  return read("rev-parse", "--verify", "-q", "MERGE_AUTOSTASH");
}

// git-rev-list(1): the commits of the object IDs on stdin that no shared ref and no fact of the opened worktree holds.
// `--single-worktree` keeps HEAD of each other worktree out of `--all`. The caller excludes the worktrees that stay with `^<oid>`.
// `--ignore-missing`: an object that Git already pruned cannot be lost.
export function onlyTheseCountArgs(): string[] {
  return read("rev-list", "--count", "--ignore-missing", "--single-worktree", "--stdin", "--not", "--all");
}

// git-rev-parse(1): the top level, the administration folder, and the common folder of another worktree, one line each. It loads no index.
export function worktreeLayoutArgs(path: string): string[] {
  return read("-C", item(path), "rev-parse", "--show-toplevel", "--absolute-git-dir", "--path-format=absolute", "--git-common-dir");
}

// Contract Δ3 `switch`: the records at and below a branch ref, with the type and the peeled object (git-for-each-ref(1) `*` fields).
export function refPeelArgs(name: string): string[] {
  return read("for-each-ref", "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)", localOrRemote(name));
}

// Plan.md D3: exit 0 without output means that no ref holds the commit.
export function containsArgs(commit: string, objectFormat: ObjectFormat): string[] {
  return read("for-each-ref", `--contains=${oid(commit, objectFormat)}`, "--count=1", "--format=%(refname)");
}

// `git bisect reset` deletes the refs below `refs/bisect/`, so they keep no commit.
export function containsOutsideBisectArgs(commit: string, objectFormat: ObjectFormat): string[] {
  return read("for-each-ref", `--contains=${oid(commit, objectFormat)}`, "--exclude=refs/bisect/", "--count=1", "--format=%(refname)");
}

export function stashValueArgs(): string[] {
  return read("rev-parse", "--verify", "-q", "refs/stash");
}

// Plan.md D3 stash protocol. `log.showSignature` would run the signing program (git-config(1)).
export function stashReflogArgs(): string[] {
  return read("log", "-g", "-z", "--no-show-signature", "--format=%H", "refs/stash", "--");
}

// Feature 015 plan.md D4 (0.1.8): the two newest `refs/stash` records of `stashOf`. Without `--date`, `%gD` has the index form (git-log(1) `-g`).
export function stashHeadsArgs(): string[] {
  return read("log", "-g", "-z", "--no-show-signature", "--format=%H%x00%gD%x00%gd", "-n", "2", "refs/stash", "--");
}

// Feature 015 plan.md D3 and the 004 switch drop step: research.md R8 shows that a replace ref on W changes `%P`.
export function stashListArgs(): string[] {
  return read("--no-replace-objects", "log", "-g", "-z", "--no-show-signature", "--format=%H%x00%gD%x00%gd%x00%gs%x00%ct%x00%P%x00%an%x00%ae", "-n", String(REFLOG_SCAN_ENTRIES + 1), "refs/stash", "--");
}

// Feature 015 plan.md D9 step 2: stdin holds `W^k`, then `^<start>` for each other start, one per line. A `W^k` that does not resolve gives no output.
export function onlyReachedArgs(): string[] {
  return read("rev-list", "--ignore-missing", "--topo-order", "-n", "1", "--stdin");
}

// Feature 004 research.md R4: `--ignore-submodules=dirty` sets `override_submodule_config` (diff.c), so `submodule.<name>.ignore = all` drops no gitlink record.
// Feature 015 research.md R18 G3 and M1: `noReplace` lists the trees that the stash steps read, which pass `--no-replace-objects`.
export function changedPathsArgs(head: string, target: string, objectFormat: ObjectFormat, noReplace = false): string[] {
  return read(...(noReplace ? ["--no-replace-objects"] : []), "diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", oid(head, objectFormat), oid(target, objectFormat));
}

// The caller splits long lists under the contract §6 command-line limit.
export function stagesArgs(list: readonly string[]): string[] {
  return read("ls-files", "-z", "--stage", "--", ...paths(list));
}

// gitglossary(7) pathspec: `icase` with `literal`, so `read` with its global literal option does not fit.
export function anyCaseArgs(list: readonly string[], ...options: string[]): string[] {
  return [L, "--no-optional-locks", "ls-files", "-z", ...options, "--", ...paths(list).map((path) => `:(icase,literal)${path}`)];
}

// Research.md R21 F1: Git exits 128 for this read with `--literal-pathspecs`. The paths go on stdin.
export function checkIgnoreArgs(): string[] {
  return [L, "--no-optional-locks", "check-ignore", "-z", "--stdin", "--no-index"];
}

// builtin/check-ref-format.c: with exactly `--branch <name>`, Git reads the name as is, never as an option. A `--` item gives usage exit 129.
export function branchNameCheckArgs(name: string): string[] {
  return read("check-ref-format", "--branch", item(name));
}

// Plan.md D4: ref names hold no glob character (git-check-ref-format(1)), so the `--exclude` pattern is literal.
export function unmergedCountArgs(tip: string, branch: string, objectFormat: ObjectFormat): string[] {
  branchRef(branch);
  return read("rev-list", "--count", oid(tip, objectFormat), "--not", `--exclude=${branch}`, "--branches", "--tags", "--remotes");
}

export function headReflogExistsArgs(): string[] {
  return read("reflog", "exists", "HEAD");
}

export function headReflogArgs(): string[] {
  return read("log", "-g", "-z", "--no-show-signature", "--format=%H", "-n", String(REFLOG_SCAN_ENTRIES), "HEAD", "--");
}

// A range needs a closing `--` in each command: without it, Git looks for a file with the name of the range, and on Windows a long root makes that path too long.
// git-rev-list(1) `--left-right --count`: "left TAB right", so the HEAD side is ahead.
export function mergeCountsArgs(source: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--left-right", "--count", `HEAD...${oid(source, objectFormat)}`, "--");
}

// git-diff-tree(1) `--stdin`: each line holds a commit, or a commit and the parent to compare with. The ID of the commit comes before its records, and a commit without a change gives nothing.
export function pickedPathsArgs(): string[] {
  return read("diff-tree", "--stdin", "--root", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty");
}

export function ancestorArgs(commit: string, of: string, objectFormat: ObjectFormat): string[] {
  return read("merge-base", "--is-ancestor", oid(commit, objectFormat), oid(of, objectFormat));
}

// git-merge-base(1) `--is-ancestor`: exit 0 true, exit 1 false.
export function headIsAncestorArgs(target: string, objectFormat: ObjectFormat): string[] {
  return read("merge-base", "--is-ancestor", "HEAD", rev(target, objectFormat));
}

export function mergeMessageArgs(): string[] {
  return read("fmt-merge-msg");
}

// Plan.md D5: the stdin line of `fmt-merge-msg`, as builtin/merge.c `merge_name` writes it for `git merge <short name>`.
export function mergeMessageInput(sourceRef: string, tip: string, objectFormat: ObjectFormat): string {
  const local = localOrRemote(sourceRef).startsWith("refs/heads/");
  const name = sourceRef.slice(local ? "refs/heads/".length : "refs/remotes/".length);
  return `${oid(tip, objectFormat)}\t\t${local ? "branch" : "remote-tracking branch"} '${name}' of .\n`;
}

// Plan.md D6: the walk of sequencer.c `sequencer_make_script`. `rebase.rebaseMerges` keeps the merge commits.
export function movedCountArgs(onto: string, rebaseMerges: boolean, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--count", "--right-only", "--cherry-pick", ...(rebaseMerges ? [] : ["--no-merges"]), `${oid(onto, objectFormat)}...HEAD`, "--");
}

export function rewrittenCountArgs(onto: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--count", `${oid(onto, objectFormat)}..HEAD`, "--");
}

export function heldCountArgs(onto: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--count", `${oid(onto, objectFormat)}..HEAD`, "--not", "--remotes", "--");
}

export function forceNoteCountArgs(onto: string, tracking: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--count", `${oid(onto, objectFormat)}..HEAD`, "--not", ref(tracking), "--");
}

// Plan.md D6: the commits that sequencer.c `sequencer_make_script` walks, with each mark and parent. `rebase.rebaseMerges` keeps the merge commits.
export function rebaseWalkArgs(onto: string, rebaseMerges: boolean, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--right-only", "--cherry-mark", ...(rebaseMerges ? [] : ["--no-merges"]), "--parents", `${oid(onto, objectFormat)}...HEAD`, "--");
}

// Plan.md D4: the entries of the local configuration file alone. git-config(1) `--no-includes` leaves out the files that it includes.
export function localConfigArgs(): string[] {
  return configFileArgs("local");
}

// Plan.md D11: the scope file alone, so the view can tell its entries from the entries of included files.
export function configFileArgs(target: ConfigWriteScope): string[] {
  return read("config", "list", scope(target), "--no-includes", "--show-scope", "--show-origin", "-z");
}

export function excludePathArgs(): string[] {
  return read("rev-parse", "--path-format=absolute", "--git-path", "info/exclude");
}

export function commitObjectArgs(head: string, objectFormat: ObjectFormat): string[] {
  return read("cat-file", "commit", oid(head, objectFormat));
}

export function upstreamOfArgs(headRef: string): string[] {
  return read("for-each-ref", "--format=%(upstream)", under("refs/heads/", headRef));
}

// ---- Feature 010 reads (contract Δ3) ----

// Plan.md D4 read 7 and research.md R2 P15: the listing also names a path that `git rm --cached` removed. `diff-tree HEAD <target>` misses it.
// Research.md R2 P17: without `--cached`, git-diff-index(1) compares the tree with the working files. `reset --hard` rewrites such a file also where the index equals the tree.
// Feature 004 plan.md D3: `stash push` rolls the working files back to HEAD (git-stash(1)), so the switch passes HEAD.
// Feature 004 research.md R4: `--ignore-submodules=dirty` keeps each gitlink record that a `submodule.<name>.ignore` value drops.
export function resetCandidatesArgs(target: string, objectFormat: ObjectFormat): string[] {
  return read("diff-index", "-R", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", oid(target, objectFormat), "--");
}

// Research.md R2 P19: `-v` gives a lowercase tag to an entry with the assume-unchanged bit (git-ls-files(1), git-update-index(1)).
// Each index entry with its tag of `ls-files -v`, its mode, and its path.
export function trackedArgs(): string[] {
  return read("ls-files", "-z", "-v", "--stage");
}

export function assumedArgs(): string[] {
  return read("ls-files", "-z", "-v");
}

// Plan.md D4 read 4: the commits that leave and that no other branch, tag, or remote-tracking ref holds. The `--exclude` pattern is literal, as in `unmergedCountArgs`.
export function reflogOnlyCountArgs(target: string, branch: string, objectFormat: ObjectFormat): string[] {
  branchRef(branch);
  return read("rev-list", "--count", "HEAD", "--not", oid(target, objectFormat), `--exclude=${branch}`, "--branches", "--tags", "--remotes");
}

// git-diff-index(1) `--quiet`: exit 0 when the index equals the tree, exit 1 when it differs.
export function indexMatchArgs(rev: string, objectFormat: ObjectFormat): string[] {
  return read("diff-index", "--cached", "--quiet", rev === "HEAD" ? rev : oid(rev, objectFormat), "--");
}

// git-check-ref-format(1): exit 0 when Git accepts the full tag ref.
export function tagNameCheckArgs(name: string): string[] {
  return read("check-ref-format", `refs/tags/${item(name)}`);
}

// git-merge-base(1) `--is-ancestor`: exit 0 when the commit is an ancestor of HEAD, exit 1 when it is not.
export function commitIsAncestorArgs(commit: string, objectFormat: ObjectFormat): string[] {
  return read("merge-base", "--is-ancestor", oid(commit, objectFormat), "HEAD");
}

// git-merge-base(1) `--independent`: the listed commits that no other listed commit reaches.
export function independentArgs(commits: readonly string[], objectFormat: ObjectFormat): string[] {
  if (commits.length < 2 || commits.length > PICK_COMMITS + 1) throw new TypeError("commits refused");
  return read("merge-base", "--independent", ...commits.map((c) => oid(c, objectFormat)));
}

// Plan.md D5 read 4: grafts, replace refs, and the shallow boundary apply, as in the sequencer.
export function parentsArgs(commit: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--parents", "-n", "1", oid(commit, objectFormat), "--");
}

// git-rev-list(1) `--topo-order`: no parent comes before one of its children. One line for each commit that the list reaches and HEAD does not.
export function pickGraphArgs(commits: readonly string[], objectFormat: ObjectFormat): string[] {
  if (commits.length < 1 || commits.length > PICK_COMMITS) throw new TypeError("commits refused");
  return read("rev-list", "--topo-order", "--parents", ...commits.map((c) => oid(c, objectFormat)), "--not", "HEAD", "--");
}

// `parentsArgs` of several commits: one line for each, in the order of the arguments (git-rev-list(1) `--no-walk=unsorted`).
export function severalParentsArgs(commits: readonly string[], objectFormat: ObjectFormat): string[] {
  if (commits.length < 1 || commits.length > PICK_COMMITS) throw new TypeError("commits refused");
  return read("rev-list", "--no-walk=unsorted", "--parents", ...commits.map((c) => oid(c, objectFormat)), "--");
}

// ---- Feature 017 reads (contract Δ1) ----

function tagRef(name: string): string {
  if (!isTagRef(name)) throw new TypeError("ref name refused");
  return name;
}

// Research.md R2: the commits that only `refs/tags/<name>` holds. `--exclude` before `--tags` takes the name without `refs/tags/`, and ref names hold no glob character.
function tagOnly(limit: string, commit: string, ref: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", limit, oid(commit, objectFormat), "--not", "--branches", `--exclude=${tagRef(ref).slice("refs/tags/".length)}`, "--tags", "--remotes");
}
export const tagOnlyCountArgs = (commit: string, ref: string, objectFormat: ObjectFormat): string[] => tagOnly("--count", commit, ref, objectFormat);
export const tagOnlyListArgs = (commit: string, ref: string, objectFormat: ObjectFormat): string[] => tagOnly(`--max-count=${SYNC_LEASE_COMMITS}`, commit, ref, objectFormat);

// ---- Steps ----

// git-checkout(1) `--no-overwrite-ignore`: Git refuses an ignored file in the way. It still deletes a submodule in the way.
const keepIgnored = (guard: boolean) => (guard ? ["--no-overwrite-ignore"] : []);

// Contract Δ3: this argv has no end-of-options marker, so a name that starts with `-` would be an option.
export function switchArgs(branch: string, guard = false): string[] {
  if (!isOneLevelRefName(branch)) throw new TypeError("branch name refused");
  return [L, "checkout", "--no-guess", "--no-recurse-submodules", ...keepIgnored(guard), named(branch), "--"];
}

export function trackArgs(name: string, remoteRef: string, guard = false): string[] {
  return [L, "checkout", "--no-guess", "--no-recurse-submodules", ...keepIgnored(guard), "-b", named(name), "--track=direct", under("refs/remotes/", remoteRef), "--"];
}

export function detachArgs(commit: string, objectFormat: ObjectFormat, guard = false): string[] {
  return [L, "checkout", "--no-recurse-submodules", ...keepIgnored(guard), "--detach", exactCommit(commit, objectFormat), "--"];
}

// `target` names the switch target for the stash message.
export function stashPushArgs(target: string): string[] {
  return [L, "stash", "push", "--quiet", "-m", `Arbareto: switch to ${item(target)}`];
}

// git-stash(1): `apply` takes a commit that looks like a stash, so the object ID binds the exact stash.
export function stashApplyArgs(stash: string, objectFormat: ObjectFormat): string[] {
  return [L, "stash", "apply", "--index", oid(stash, objectFormat)];
}

// Feature 015 plan.md D3: a branch or a tag named `stash` makes `stash@{n}` ambiguous, and Git then drops nothing (research.md R6).
// Research.md R8b: under a replace ref on W, `stash drop` exits 128.
export function stashDropArgs(position: number): string[] {
  if (!Number.isSafeInteger(position) || position < 0) throw new TypeError("stash position refused");
  return [L, "--no-replace-objects", "stash", "drop", "--quiet", `refs/stash@{${position}}`];
}

export interface StashCreateOptions {
  message: string | null;
  includeUntracked: boolean;
  keepIndex: boolean;
  staged: boolean;
}

// Feature 015 plan.md D4 and D11. Research.md R9: the message is one argv item, so a leading `-` stays message text. R17: no pathspec.
export function stashCreateArgs(options: StashCreateOptions): string[] {
  const { message, includeUntracked, keepIndex, staged } = options;
  return [
    L,
    "-c",
    "submodule.recurse=false",
    "stash",
    "push",
    "--quiet",
    ...(includeUntracked ? ["--include-untracked"] : []),
    keepIndex ? "--keep-index" : "--no-keep-index",
    ...(staged ? ["--staged"] : []),
    ...(message === null ? [] : [`--message=${text(message)}`]),
  ];
}

// Feature 015 plan.md D6 and D11. `--quiet` skips the `git status` child of `stash apply`.
export function stashApplyOidArgs(stash: string, objectFormat: ObjectFormat, index: boolean): string[] {
  return [L, "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", ...(index ? ["--index"] : []), oid(stash, objectFormat)];
}

// Feature 015 plan.md D6 step 3: stdin holds `info <oid>^{tree}` commands, or `info <oid>` commands for the blob check. git-cat-file(1) `-Z`: NUL frames input and output.
export function stashTreesArgs(): string[] {
  return read("--no-replace-objects", "cat-file", "--batch-command", "-Z");
}

// Feature 015 plan.md D6 step 3 and research.md R3: git-rev-list(1) `--missing=print` prints `?<oid>` for a missing object. `--no-object-names` leaves out the path texts.
export function stashObjectsArgs(parts: readonly string[], base: string, objectFormat: ObjectFormat): string[] {
  return read("--no-replace-objects", "rev-list", "--objects", "--no-object-names", "--missing=print", ...parts.map((part) => oid(part, objectFormat)), "--not", oid(base, objectFormat));
}

// Feature 015 plan.md D6 steps 3 and 5: the records of the untracked part U, with the object ID of each blob.
export function stashUntrackedArgs(untracked: string, objectFormat: ObjectFormat): string[] {
  return read("--no-replace-objects", "ls-tree", "-r", "-z", "--full-tree", oid(untracked, objectFormat));
}

// Feature 015 plan.md D6 step 3 listing L2: the index against the stash base H.
export function stashIndexArgs(base: string, objectFormat: ObjectFormat): string[] {
  return read("--no-replace-objects", "diff-index", "--cached", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", oid(base, objectFormat), "--");
}

// Feature 015 plan.md D6 step 3 listing L3: the first-parent diff of the index commit I, which is Git's `W^2^..W^2` patch (research.md R18 M1-d2).
export function stashIndexCommitArgs(index: string, objectFormat: ObjectFormat): string[] {
  return read("--no-replace-objects", "diff-tree", "--no-commit-id", "--diff-merges=first-parent", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", oid(index, objectFormat));
}

// Feature 015 plan.md D6 step 8: the index tree against the tree of I. git-diff-index(1) `--quiet` exits 1 when they differ.
// Git's write-tree skips intent-to-add entries, so `--ita-invisible-in-index` leaves them out. `none` keeps each gitlink difference.
export function stashIndexTreeArgs(index: string, objectFormat: ObjectFormat): string[] {
  return read("--no-replace-objects", "diff-index", "--cached", "--quiet", "--ita-invisible-in-index", "--ignore-submodules=none", oid(index, objectFormat), "--");
}

// Feature 015 plan.md D6 step 7: the status covers the untracked files that the apply restores.
// `status.showStash` adds a `# stash <n>` header, and a concurrent push changes it (plan.md D2), so the read turns it off (gitcli(7) `--no-` form).
export function stashApplyStatusArgs(): string[] {
  return read("status", "--porcelain=v2", "-z", "--no-show-stash", "--untracked-files=all", "--ignore-submodules=dirty");
}

// Feature 015 research.md R18 G3: `noReplace` checks out the tree that `stash apply --no-replace-objects` reads.
export function createSwitchArgs(name: string, start: string, objectFormat: ObjectFormat, noReplace = false, guard = false): string[] {
  return [L, ...(noReplace ? ["--no-replace-objects"] : []), "checkout", "--no-recurse-submodules", ...keepIgnored(guard), "-b", named(name), exactCommit(start, objectFormat), "--"];
}

export function createArgs(name: string, start: string, objectFormat: ObjectFormat): string[] {
  return [L, "branch", "--end-of-options", named(name), exactCommit(start, objectFormat)];
}

// Research.md R21 F29: `branch -m` reads the old name `@` as a branch name.
export function renameArgs(old: string, name: string): string[] {
  branchRef(old);
  return [L, "branch", "-m", "--end-of-options", old, named(name)];
}

// git-update-ref(1): Git refuses the delete when the ref no longer holds `tip`.
export function deleteRefArgs(branch: string, tip: string, objectFormat: ObjectFormat): string[] {
  return [L, "update-ref", "--no-deref", "-d", branchRef(branch), oid(tip, objectFormat)];
}

// Feature 017 research.md R4. `branch` reads `@` as the current branch, so `named` refuses it.
export function setUpstreamArgs(upstream: string, branch: string): string[] {
  if (!ref(upstream).startsWith("refs/remotes/")) throw new TypeError("ref name refused");
  return [L, "branch", `--set-upstream-to=${upstream}`, "--end-of-options", named(branch)];
}

export function unsetUpstreamArgs(branch: string): string[] {
  return [L, "branch", "--unset-upstream", "--end-of-options", named(branch)];
}

// Feature 017 research.md R5: the local branches that the target commit holds.
// The listing also holds the current branch and the target, so `--count` stops the read one record above the bound of the other rows.
export function mergedArgs(target: string, objectFormat: ObjectFormat): string[] {
  return read("for-each-ref", `--merged=${oid(target, objectFormat)}`, `--count=${MERGED_BATCH_ROWS + 3}`, "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:remotename)", "refs/heads/");
}

// Feature 017 research.md R2: Git refuses the delete when the tag no longer holds `tip`.
export function deleteTagArgs(name: string, tip: string, objectFormat: ObjectFormat): string[] {
  return [L, "update-ref", "--no-deref", "-d", tagRef(name), oid(tip, objectFormat)];
}

export function removeBranchSectionArgs(branch: string): string[] {
  branchRef(branch);
  return [L, "config", "--local", "--remove-section", `branch.${branch}`];
}

export type MergeChoice = { result: "merge"; noFastForward: boolean; noCommit: boolean; message: string } | { result: "squash" };

// Plan.md D5 and research.md R21 F12, F30: a merge commit always passes `--no-log -m`. Git ignores `-m` with `--squash`.
// `guard`: Git honors `--no-overwrite-ignore` only when the merge can fast-forward.
export function mergeArgs(sourceRef: string, choice: MergeChoice, guard = false): string[] {
  const end = [...keepIgnored(guard), "--end-of-options", localOrRemote(sourceRef)];
  if (choice?.result === "squash") return [L, "merge", "--no-autostash", "--no-edit", "--squash", ...end];
  if (choice?.result !== "merge") throw new TypeError("merge result refused");
  const flags = [...(choice.noFastForward ? ["--no-ff"] : []), ...(choice.noCommit ? ["--no-commit"] : [])];
  return [L, "merge", "--no-autostash", "--no-edit", ...flags, "--no-log", "-m", item(choice.message), ...end];
}

// Plan.md D6: the explicit forms, so Git does what the check boxes show (research.md R21 F15).
export function rebaseOntoArgs(ontoRef: string, autostash: boolean, autosquash: boolean): string[] {
  return [L, ...TODO_CONFIG, "rebase", autostash ? "--autostash" : "--no-autostash", autosquash ? "--autosquash" : "--no-autosquash", "--end-of-options", localOrRemote(ontoRef)];
}

export function chooseSideArgs(side: "ours" | "theirs", path: string): string[] {
  if (side !== "ours" && side !== "theirs") throw new TypeError("side refused");
  return literal("checkout", "--no-recurse-submodules", `--${side}`, "--", item(path));
}

// Plan.md D7: the global option reaches the mergetool script as `GIT_LITERAL_PATHSPECS` (git(1)).
export function mergetoolArgs(tool: string, path: string): string[] {
  return literal("mergetool", `--tool=${item(tool)}`, "--no-prompt", "--", item(path));
}

export function worktreeAddNewArgs(name: string, path: string, start: string, objectFormat: ObjectFormat): string[] {
  return [L, "worktree", "add", "-b", named(name), "--", item(path), exactCommit(start, objectFormat)];
}

// git-worktree(1) `--track`: the new branch gets the remote-tracking start as its upstream, as git-branch(1) `--track` sets it (research.md R13).
export function worktreeAddTrackArgs(name: string, path: string, remoteRef: string): string[] {
  return [L, "worktree", "add", "--track", "-b", named(name), "--", item(path), under("refs/remotes/", remoteRef)];
}

// Research.md R21 F17: `worktree add` checks out a branch only for its short name.
export function worktreeAddExistingArgs(path: string, branch: string): string[] {
  return [L, "worktree", "add", "--", item(path), named(branch)];
}

export function worktreeRemoveArgs(path: string, force: boolean): string[] {
  return [L, "worktree", "remove", ...(force ? ["--force"] : []), "--", item(path)];
}

export function worktreePruneArgs(): string[] {
  return [L, "worktree", "prune"];
}

// Research.md R21 F22: a value that starts with `-` stays a value after `--`.
export function configSetArgs(target: ConfigWriteScope, key: string, value: string): string[] {
  return [L, "config", "set", scope(target), "--", item(key), text(value)];
}

export function configUnsetArgs(target: ConfigWriteScope, key: string): string[] {
  return [L, "config", "unset", scope(target), "--", item(key)];
}

// Contract Δ3 `commit` with `amend`: the message comes on stdin. Feature 020 plan.md D2: the options follow, and amend takes no fixup target.
export function amendArgs(options: CommitOptions = {}): string[] {
  if (options.fixup !== undefined) throw new TypeError("amend takes no fixup target");
  return [L, "commit", "--quiet", "--amend", "--file=-", ...optionArgs(options)];
}

// ---- Feature 010 steps (contract Δ3 `runWorkbench`) ----

const RESET_MODES: readonly string[] = ["soft", "mixed", "hard"];

// Research.md R2 P3: `--` ends the revision, and no path follows. `--no-recurse-submodules` keeps `submodule.recurse` from a reset of submodule worktrees.
export function resetArgs(target: string, mode: "soft" | "mixed" | "hard", objectFormat: ObjectFormat): string[] {
  if (!RESET_MODES.includes(mode)) throw new TypeError("reset mode refused");
  return [L, "reset", "--quiet", "--no-recurse-submodules", `--${mode}`, oid(target, objectFormat), "--"];
}

// Plan.md D3 and research.md R2 P8: `-m` without `-a`, so `tag.forceSignAnnotated` applies. Without `-f`, Git refuses an existing name.
export function tagArgs(name: string, target: string, message: string | null, objectFormat: ObjectFormat): string[] {
  ref(`refs/tags/${name}`);
  return [L, "tag", ...(message === null ? [] : ["-m", item(message)]), "--end-of-options", name, oid(target, objectFormat)];
}

function mainlineOf(mainline: number | null): string[] {
  if (mainline === null) return [];
  if (!Number.isInteger(mainline) || mainline < 1 || mainline > HISTORY_PARENTS_PER_COMMIT) throw new TypeError("mainline refused");
  return ["-m", String(mainline)];
}

// Research.md R4: no `--` after the object IDs, because Git reads later items as paths.
// Feature 017 research.md R6: Git applies the commits in command-line order.
export function cherryPickArgs(commits: readonly string[], mainline: number | null, recordOrigin: boolean, objectFormat: ObjectFormat): string[] {
  if (commits.length === 0 || commits.length > PICK_COMMITS || (mainline !== null && commits.length !== 1)) throw new TypeError("commits refused");
  return [L, "cherry-pick", ...(recordOrigin ? ["-x"] : []), ...mainlineOf(mainline), ...commits.map((c) => oid(c, objectFormat))];
}

// Feature 017 research.md R6: the first-parent commits that a pick of several commits adds.
export function firstParentCountArgs(onto: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", "--first-parent", "--count", `${oid(onto, objectFormat)}..HEAD`, "--");
}

// git-revert(1): `--edit` is the default from a terminal, so `--no-edit` keeps Git's own message.
export function revertCommitArgs(commit: string, mainline: number | null, objectFormat: ObjectFormat): string[] {
  return [L, "revert", "--no-edit", ...mainlineOf(mainline), oid(commit, objectFormat)];
}

// ---- Feature 023 plan.md D2: the range reads. Each names the bound HEAD ID, never `HEAD`. ----

export function rangeCountArgs(base: string, head: string, objectFormat: ObjectFormat, merges: boolean): string[] {
  return read("rev-list", "--count", ...(merges ? ["--min-parents=2"] : []), `${oid(base, objectFormat)}..${oid(head, objectFormat)}`, "--");
}

// `%s` is Git's `format_subject`. With `-z`, NUL ends each field and each record. `%B` holds no NUL.
// Research.md R6: sequencer.c compares the titles of autosquash in UTF-8. Without `--encoding`, Git writes the text in `i18n.logOutputEncoding` or `i18n.commitEncoding`.
export function rangeLogArgs(base: string, head: string, objectFormat: ObjectFormat): string[] {
  return read("log", "-z", "--no-show-signature", "--reverse", "--topo-order", "--encoding=UTF-8", "--format=%H%x00%P%x00%an%x00%ae%x00%s%x00%B", `${oid(base, objectFormat)}..${oid(head, objectFormat)}`, "--");
}

// The range commits that no remote-tracking ref holds, one ID and LF each.
export function unpublishedArgs(base: string, head: string, objectFormat: ObjectFormat): string[] {
  return read("rev-list", `${oid(base, objectFormat)}..${oid(head, objectFormat)}`, "--not", "--remotes", "--");
}

// The label facts of sequencer.c `get_message`: the short ID, and the message, whose first line that is not blank is the subject.
export function pickLabelArgs(commit: string, objectFormat: ObjectFormat): string[] {
  return read("log", "-1", "--no-show-signature", "--no-color", "--encoding=UTF-8", "--format=%h%x00%B", oid(commit, objectFormat), "--");
}

export function commitEncodingArgs(): string[] {
  return read("config", "get", "i18n.commitEncoding");
}

// Research.md R6: the commits that Git's autosquash resolves for the `fixup!` names, and the objects at the names of a tree. Stdin holds one query and NUL per name.
export function autosquashNamesArgs(): string[] {
  return read("cat-file", "--batch-check", "-Z");
}

// git-merge-base(1) `--is-ancestor`: exit 0 when `base` is an ancestor of `head`, exit 1 when it is not.
export function rangeAncestorArgs(base: string, head: string, objectFormat: ObjectFormat): string[] {
  return read("merge-base", "--is-ancestor", oid(base, objectFormat), oid(head, objectFormat));
}
