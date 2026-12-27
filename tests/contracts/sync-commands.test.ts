// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import * as sync from "../../src/git-service/sync-commands";
import * as parsers from "../../src/git-service/sync-parsers";
import { parseRefListing } from "../../src/git-service/sync-review";
import { changes } from "../../src/git-service/sync";

printOrigin("../../src/git-service/sync-commands.ts", import.meta.dir);
printOrigin("../../src/git-service/sync-parsers.ts", import.meta.dir);
printOrigin("../../src/git-service/sync-review.ts", import.meta.dir);
printOrigin("../../src/git-service/sync.ts", import.meta.dir);

// Contract Δ3 and plan.md D3 to D7: the argv vectors of `sync-commands.ts` (T014).

const L = "--no-lazy-fetch";
const TODO = ["-c", "rebase.instructionFormat=", "-c", "i18n.logOutputEncoding=UTF-8"];
const R = [L, "--no-optional-locks"];
const HEAD = "1".repeat(40);
const T = "2".repeat(40);
const U = "3".repeat(64);

const READS: [string, string[], string[]][] = [
  [
    "readTracking for-each-ref",
    sync.trackingArgs(),
    [...R, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:track,nobracket)%00%(HEAD)", "refs/heads", "refs/remotes"],
  ],
  [
    "D4 review record",
    sync.pushRecordArgs("feature/x"),
    [
      ...R,
      "for-each-ref",
      "--format=%(refname)%00%(objectname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(push)%00%(push:remotename)%00%(push:remoteref)",
      "refs/heads/feature/x",
    ],
  ],
  ["remote", sync.remoteListArgs(), [...R, "remote"]],
  ["remote get-url --push --all", sync.pushUrlArgs("origin"), [...R, "remote", "get-url", "--push", "--all", "--", "origin"]],
  ["lease count", sync.leaseCountArgs(T, HEAD, "sha1"), [...R, "rev-list", "--count", T, `^${HEAD}`]],
  ["lease subjects", sync.leaseCommitsArgs(T, HEAD, "sha1"), [...R, "rev-list", "--max-count=100", T, `^${HEAD}`]],
  ["sync refs listing", sync.syncRefsArgs(), [...R, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)"]],
  ["ahead and behind count", sync.aheadBehindArgs("4".repeat(64), U, "sha256"), [...R, "rev-list", "--left-right", "--count", `${"4".repeat(64)}...${U}`, "--"]],
  ["skip REBASE_HEAD exists", sync.rebaseHeadExistsArgs(), [...R, "show-ref", "--exists", "REBASE_HEAD"]],
  ["skip REBASE_HEAD object ID", sync.rebaseHeadArgs(), [...R, "show-ref", "--verify", "REBASE_HEAD"]],
  ["skip CHERRY_PICK_HEAD exists", sync.rebaseHeadExistsArgs("CHERRY_PICK_HEAD"), [...R, "show-ref", "--exists", "CHERRY_PICK_HEAD"]],
  ["skip CHERRY_PICK_HEAD object ID", sync.rebaseHeadArgs("CHERRY_PICK_HEAD"), [...R, "show-ref", "--verify", "CHERRY_PICK_HEAD"]],
  ["stop AUTO_MERGE exists", sync.rebaseHeadExistsArgs("AUTO_MERGE"), [...R, "show-ref", "--exists", "AUTO_MERGE"]],
  ["stop tracked status", sync.stopStatusArgs(), [...R, "status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", "--no-show-stash", "--no-renames"]],
  ["stopped merge again", sync.stepAgainArgs(null, "MERGE_HEAD"), [...R, "merge-tree", "--write-tree", "-z", "--no-messages", "HEAD", "MERGE_HEAD"]],
  ["stopped cherry-pick again", sync.stepAgainArgs("CHERRY_PICK_HEAD^1", "CHERRY_PICK_HEAD"), [...R, "merge-tree", "--write-tree", "-z", "--no-messages", "--merge-base=CHERRY_PICK_HEAD^1", "HEAD", "CHERRY_PICK_HEAD"]],
  [
    "paths of a merge without its drivers",
    sync.stepAgainArgs(null, "refs/heads/topic", { drivers: ["a.b c", "Übung"], apart: "C:/repo/.git" }),
    [...R, "-C", "C:/repo/.git", "--git-dir=.", "-c", "attr.tree=HEAD", "-c", "merge.a.b c.driver=exit 1", "-c", "merge.Übung.driver=exit 1", "merge-tree", "--write-tree", "-z", "--no-messages", "HEAD", "refs/heads/topic"],
  ],
  ["the pick again with the names of a stash", sync.stepAgainArgs("a", "b", { ours: "c", noReplace: true }), [...R, "--no-replace-objects", "merge-tree", "--write-tree", "-z", "--no-messages", "--merge-base=a", "c", "b"]],
  ["attributes that HEAD does not hold", sync.attributesStatusArgs(), [...R, "status", "--porcelain=v2", "-z", "--untracked-files=normal", "--ignored", "--ignore-submodules=all", "--no-show-stash", "--no-renames", "--", ":(glob,icase)**/.gitattributes"]],
  ["paths of HEAD", sync.headPathsArgs(), [...R, "ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD"]],
  ["attributes files of the index", sync.attributeFilesArgs(), [...R, "ls-files", "-v", "-z", "--cached", "--modified", "--", ":(glob,icase)**/.gitattributes"]],
  ["programs of a merge", sync.mergeProgramsArgs(), [...R, "config", "get", "--all", "--show-names", "-z", "--regexp", "^(merge\\.(.*\\.driver|renormalize)|filter\\..*\\.(clean|smudge|process)|core\\.attributesfile|attr\\.tree)$"]],
  ["merge bases", sync.mergeBasesArgs("refs/heads/topic"), [...R, "merge-base", "--all", "HEAD", "refs/heads/topic"]],
  ["index changes against a tree", sync.indexChangesArgs("a".repeat(40), "sha1"), [...R, "diff-index", "--cached", "-z", "--name-only", "--no-renames", "--ignore-submodules=dirty", "a".repeat(40), "--"]],
  ["hand edits in unmerged files", sync.conflictEditsArgs(), [...R, "diff", "-z", "--name-only", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-relative", "--ignore-submodules=dirty", "AUTO_MERGE", "--"]],
  ["IDs and parents of the todo commits", sync.commitParentsArgs(), [...R, "rev-list", "--no-walk=unsorted", "--parents", "--stdin"]],
  ["options of a sequence", sync.stdinConfigArgs(), [...R, "config", "--file", "-", "--no-includes", "--null", "--list"]],
  ["changed working files", sync.worktreeChangesArgs(), [...R, "diff-files", "--name-only", "-z", "--no-relative"]],
  ["continue index listing", sync.indexStageArgs(), [...R, "-c", "core.fsmonitor=false", "ls-files", "--stage", "-z"]],
  ["Git-resolved path", sync.gitPathArgs("index.lock"), [...R, "rev-parse", "--path-format=absolute", "--git-path", "index.lock"]],
  ["merge message preview", sync.mergeMessageArgs(), [...R, "fmt-merge-msg"]],
];

const WRITES: [string, string[], string[]][] = [
  ["fetch", sync.fetchArgs("origin"), [L, "fetch", "--porcelain", "--progress", "--no-recurse-submodules", "--", "origin"]],
  [
    "push",
    sync.pushArgs("origin", "main", "refs/heads/main", null, "sha1"),
    [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", "origin", "refs/heads/main:refs/heads/main"],
  ],
  ["set upstream remote", sync.upstreamArgs("a/b", "up/stream", "refs/heads/other", false)[0]!, [L, "config", "--local", "--", "branch.a/b.remote", "up/stream"]],
  ["set upstream merge", sync.upstreamArgs("a/b", "up/stream", "refs/heads/other", false)[1]!, [L, "config", "--local", "--", "branch.a/b.merge", "refs/heads/other"]],
  ["set upstream rebase", sync.upstreamArgs("a/b", "up/stream", "refs/heads/other", true)[2]!, [L, "config", "--local", "--", "branch.a/b.rebase", "true"]],
  [
    "triangular push",
    sync.pushArgs("fork", "topic", "refs/heads/topic", null, "sha1"),
    [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", "fork", "refs/heads/topic:refs/heads/topic"],
  ],
  [
    "force push with lease",
    sync.pushArgs("origin", "main", "refs/heads/trunk", T, "sha1"),
    [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", `--force-with-lease=refs/heads/trunk:${T}`, "--", "origin", "refs/heads/main:refs/heads/trunk"],
  ],
  ["fast-forward", sync.fastForwardArgs("refs/remotes/origin/main"), [L, "merge", "--ff-only", "--no-autostash", "refs/remotes/origin/main"]],
  ["guarded fast-forward", sync.fastForwardArgs("refs/remotes/origin/main", true), [L, "merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", "refs/remotes/origin/main"]],
  ["guarded merge", sync.mergeArgs("refs/remotes/origin/main", null, null, true), [L, "merge", "--no-edit", "--no-autostash", "--no-overwrite-ignore", "refs/remotes/origin/main"]],
  ["merge --ff", sync.mergeArgs("refs/remotes/origin/main", "--ff", null), [L, "merge", "--no-edit", "--no-autostash", "--ff", "refs/remotes/origin/main"]],
  ["merge --no-ff", sync.mergeArgs("refs/remotes/origin/main", "--no-ff", null), [L, "merge", "--no-edit", "--no-autostash", "--no-ff", "refs/remotes/origin/main"]],
  ["merge without ff option", sync.mergeArgs("refs/remotes/origin/main", null, null), [L, "merge", "--no-edit", "--no-autostash", "refs/remotes/origin/main"]],
  [
    "merge with the message preview",
    sync.mergeArgs("refs/remotes/origin/main", "--no-ff", "Merge remote-tracking branch 'origin/main'\n"),
    [L, "merge", "--no-edit", "--no-autostash", "--no-ff", "--no-log", "-m", "Merge remote-tracking branch 'origin/main'\n", "refs/remotes/origin/main"],
  ],
  ["Mark resolved blob", sync.hashWriteArgs("dir/-a b.txt"), [L, "hash-object", "-w", "--", "dir/-a b.txt"]],
  ["rebase", sync.rebaseArgs("refs/remotes/origin/main", false), [L, ...TODO, "rebase", "--no-autostash", "--fork-point", "refs/remotes/origin/main"]],
  ["rebase --rebase-merges", sync.rebaseArgs("refs/remotes/origin/main", true), [L, ...TODO, "rebase", "--no-autostash", "--fork-point", "--rebase-merges", "refs/remotes/origin/main"]],
  ["abort a merge", sync.abortArgs("merging"), [L, "-c", "submodule.recurse=false", "merge", "--abort"]],
  ["abort a rebase", sync.abortArgs("rebasing"), [L, "rebase", "--abort"]],
  ["continue a merge", sync.continueArgs("merging"), [L, "commit", "--quiet"]],
  ["continue a rebase", sync.continueArgs("rebasing"), [L, "rebase", "--continue"]],
  ["paths that a reset to HEAD restores", sync.restoredPathsArgs(null, false, false, "sha1"), [...R, "diff-index", "--cached", "-R", "-z", "--raw", "--no-renames", "--diff-filter=A", "--ignore-submodules=dirty", "HEAD", "--"]],
  ["paths that a hard reset restores or gives another type", sync.restoredPathsArgs(null, true, true, "sha1"), [...R, "diff-index", "-R", "-z", "--raw", "--no-renames", "--diff-filter=AT", "--ignore-submodules=dirty", "HEAD", "--"]],
  ["hashes of working files", sync.fileHashesArgs(), [...R, "hash-object", "--stdin-paths"]],
  ["skip", sync.skipArgs("rebasing"), [L, "rebase", "--skip"]],
  ["quit a sequence", sync.quitArgs(false), [L, "cherry-pick", "--quit"]],
  ["quit a rebase", sync.quitArgs(true), [L, "rebase", "--quit"]],
  ["skip a cherry-pick sequence", sync.skipArgs("cherry-picking"), [L, "-c", "submodule.recurse=false", "cherry-pick", "--skip"]],
  ["clone", sync.cloneArgs("https://example.test/team/tool.git", "D:\\src\\tool"), [L, "clone", "--progress", "--no-recurse-submodules", "--", "https://example.test/team/tool.git", "D:\\src\\tool"]],
];

describe("sync argv vectors", () => {
  for (const [name, actual, expected] of [...READS, ...WRITES]) test(name, () => expect(actual).toEqual(expected));

  test("every array starts with --no-lazy-fetch", () => {
    for (const [, args] of [...READS, ...WRITES]) expect(args[0]).toBe(L);
  });

  test("every read array has --no-optional-locks before the command", () => {
    for (const [, args] of READS) expect(args.slice(0, 2)).toEqual(R);
  });

  test("no array carries a prune, tag, autostash, or plain force option", () => {
    const refused = /^(?:--prune.*|-p|--tags|-t|--no-tags|--autostash|--force|-f|\+.*)$/;
    for (const [, args] of [...READS, ...WRITES]) for (const item of args) expect(refused.test(item)).toBe(false);
  });

  // Contract Δ3 `reviewSync` and plan.md D4: the review contacts no remote.
  test("no review array contacts a remote", () => {
    const network = ["fetch", "push", "pull", "clone", "ls-remote", "--dry-run", "remote-https", "upload-pack", "receive-pack"];
    for (const [, args] of READS) for (const item of args) expect(network).not.toContain(item);
  });

  test("fetch, push, and clone carry --no-recurse-submodules", () => {
    for (const [name, args] of WRITES) if (/^(?:fetch|push|force|clone)/.test(name)) expect(args).toContain("--no-recurse-submodules");
  });
});

// transport.c `set_upstreams` and branch.c `install_branch_config`: remote, merge, then rebase only when `branch.autoSetupRebase` asks for it.
test("Set upstream writes two values, or three with rebase, in Git's order", () => {
  const keys = (rebase: boolean) => sync.upstreamArgs("main", "origin", "refs/heads/main", rebase).map((args) => args.at(-2));
  expect({ plain: keys(false), rebase: keys(true) }).toEqual({ plain: ["branch.main.remote", "branch.main.merge"], rebase: ["branch.main.remote", "branch.main.merge", "branch.main.rebase"] });
});

describe("names that start with '-' stay after --", () => {
  test("remote names", () => {
    expect(sync.fetchArgs("-x").slice(-2)).toEqual(["--", "-x"]);
    expect(sync.pushUrlArgs("--upload-pack=y").slice(-2)).toEqual(["--", "--upload-pack=y"]);
    expect(sync.pushArgs("-x", "main", "refs/heads/main", null, "sha1").slice(-3)).toEqual(["--", "-x", "refs/heads/main:refs/heads/main"]);
    expect(sync.upstreamArgs("main", "-x", "refs/heads/main", false)[0]!.slice(-3)).toEqual(["--", "branch.main.remote", "-x"]);
  });

  test("clone URL and destination", () => {
    expect(sync.cloneArgs("-u", "-d").slice(-3)).toEqual(["--", "-u", "-d"]);
  });
});

describe("refused inputs", () => {
  const throws = (f: () => unknown) => expect(f).toThrow(TypeError);

  test("an empty or NUL item", () => {
    throws(() => sync.fetchArgs(""));
    throws(() => sync.fetchArgs("a\0b"));
    throws(() => sync.pushUrlArgs(""));
    throws(() => sync.cloneArgs("", "D:\\x"));
    throws(() => sync.cloneArgs("u", ""));
    throws(() => sync.cloneArgs("u\0", "D:\\x"));
    throws(() => sync.gitPathArgs(""));
    throws(() => sync.hashWriteArgs("a\0b"));
    throws(() => sync.mergeArgs("refs/remotes/origin/main", null, ""));
  });

  test("a branch or ref that fails isRefName", () => {
    throws(() => sync.pushRecordArgs("bad..name"));
    throws(() => sync.pushRecordArgs("x*"));
    throws(() => sync.pushArgs("origin", "a b", "refs/heads/main", null, "sha1"));
    throws(() => sync.pushArgs("origin", "main", "main", null, "sha1"));
    throws(() => sync.upstreamArgs("bad..name", "origin", "refs/heads/main", false));
    throws(() => sync.upstreamArgs("main", "origin", "main", false));
    throws(() => sync.upstreamArgs("main", "", "refs/heads/main", false));
    throws(() => sync.fastForwardArgs("origin/main"));
    throws(() => sync.mergeArgs("refs/remotes/origin/main~1", "--ff", null));
    throws(() => sync.rebaseArgs("-x", false));
  });

  test("an object ID of another format", () => {
    throws(() => sync.leaseCountArgs(T, HEAD, "sha256"));
    throws(() => sync.leaseCommitsArgs("HEAD", HEAD, "sha1"));
    throws(() => sync.aheadBehindArgs(HEAD, U, "sha1"));
    throws(() => sync.pushArgs("origin", "main", "refs/heads/main", "x", "sha1"));
  });

  test("an unknown operation kind or ff option", () => {
    throws(() => sync.abortArgs("am" as "merging"));
    throws(() => sync.continueArgs("" as "merging"));
    throws(() => sync.mergeArgs("refs/remotes/origin/main", "--ff-only" as "--ff", null));
  });
});

// Feature 011 plan.md D5 and contract Δ3 (T006). Thunks keep a missing builder from breaking the other cases of this file.
describe("remote branch delete arrays (feature 011)", () => {
  const DST = "refs/heads/feature/x";
  const LOCAL = "5".repeat(40);
  const PUSH = [L, "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags"];
  const NOT_REMOTE = ["--branches", "--tags", "--exclude=origin/feature/x", "--remotes"];
  const reads: [string, () => string[], string[]][] = [
    ["default branch symref", () => sync.remoteHeadArgs("team/up"), [...R, "symbolic-ref", "-q", "refs/remotes/team/up/HEAD"]],
    // Research.md R2 P14: `--exclude` before `--remotes` takes the name without `refs/remotes/`.
    ["removed-commit count, remote branch only", () => sync.onlyTipsCountArgs([T], null, "origin/feature/x", "sha1"), [...R, "rev-list", "--count", T, "--not", ...NOT_REMOTE]],
    ["removed-commit count with the local branch", () => sync.onlyTipsCountArgs([T, LOCAL], "feature/x", "origin/feature/x", "sha1"), [...R, "rev-list", "--count", T, LOCAL, "--not", "--exclude=feature/x", ...NOT_REMOTE]],
    ["removed-commit list, remote branch only", () => sync.onlyTipsListArgs([T], null, "origin/feature/x", "sha1"), [...R, "rev-list", "--max-count=100", T, "--not", ...NOT_REMOTE]],
    ["removed-commit list with the local branch", () => sync.onlyTipsListArgs([T, LOCAL], "feature/x", "origin/feature/x", "sha1"), [...R, "rev-list", "--max-count=100", T, LOCAL, "--not", "--exclude=feature/x", ...NOT_REMOTE]],
    ["remote get-url --all", () => sync.fetchUrlArgs("origin"), [...R, "remote", "get-url", "--all", "--", "origin"]],
  ];
  const writes: [string, () => string[], string[]][] = [
    ["delete with the lease", () => sync.pushArgs("origin", null, DST, T, "sha1"), [...PUSH, `--force-with-lease=${DST}:${T}`, "--", "origin", `:${DST}`]],
    ["gone check", () => sync.lsRemoteArgs("origin", DST), [L, "ls-remote", "--exit-code", "--", "origin", DST]],
  ];
  for (const [name, build, expected] of [...reads, ...writes]) test(name, () => expect(build()).toEqual(expected));

  test("every array starts with --no-lazy-fetch, and every read has --no-optional-locks", () => {
    for (const [name, build] of [...reads, ...writes]) expect({ name, first: build()[0] }).toEqual({ name, first: L });
    for (const [name, build] of reads) expect({ name, head: build().slice(0, 2) }).toEqual({ name, head: R });
  });

  test("no review read contacts a remote", () => {
    const network = ["fetch", "push", "pull", "clone", "ls-remote", "--dry-run"];
    for (const [, build] of reads) for (const item of build()) expect(network).not.toContain(item);
  });

  // 003 plan.md D5: git-ls-remote(1) `--get-url` exits without a remote contact, so it is not in `reads` above.
  test("ls-remote --get-url of the push URL", () => {
    expect(sync.lsRemoteUrlArgs("file:///r.git")).toEqual([...R, "ls-remote", "--get-url", "--", "file:///r.git"]);
    expect(() => sync.lsRemoteUrlArgs("")).toThrow(TypeError);
  });

  // Research.md R2 P2 and P11: without the lease Git deletes a moved or an absent remote branch.
  test("a delete without a lease throws", () => {
    expect(() => sync.pushArgs("origin", null, DST, null, "sha1")).toThrow(TypeError);
  });

  test("refused inputs", () => {
    const throws = (f: () => unknown) => expect(f).toThrow(TypeError);
    throws(() => sync.pushArgs("origin", null, "feature", T, "sha1"));
    throws(() => sync.pushArgs("origin", null, DST, "x", "sha1"));
    throws(() => sync.remoteHeadArgs("a..b"));
    throws(() => sync.remoteHeadArgs(""));
    throws(() => sync.onlyTipsCountArgs([], null, "origin/x", "sha1"));
    throws(() => sync.onlyTipsCountArgs([T], "bad..name", "origin/x", "sha1"));
    throws(() => sync.onlyTipsListArgs([T], null, "origin/x*", "sha1"));
    throws(() => sync.onlyTipsListArgs([HEAD], null, "origin/x", "sha256"));
    throws(() => sync.fetchUrlArgs(""));
    throws(() => sync.lsRemoteArgs("origin", "feature"));
  });
});

// Contract Δ3 read 8: `show-ref --verify` prints one line: the object ID, a space, `REBASE_HEAD`, and LF.
describe("the REBASE_HEAD read of the skip review", () => {
  const parse = (text: string, format: "sha1" | "sha256" = "sha1") => parsers.parseRebaseHead(new TextEncoder().encode(text), format);
  const SHA1 = "a".repeat(40);
  const SHA256 = "b".repeat(64);

  test("one exact line gives the object ID", () => {
    expect(parse(`${SHA1} REBASE_HEAD\n`)).toBe(SHA1);
    expect(parse(`${SHA256} REBASE_HEAD\n`, "sha256")).toBe(SHA256);
  });

  test("any other output is malformed", () => {
    const malformed = [
      "",
      `${SHA1} REBASE_HEAD`,
      `${SHA1} REBASE_HEAD\r\n`,
      `${SHA1}  REBASE_HEAD\n`,
      `${SHA1}\tREBASE_HEAD\n`,
      `${SHA1} refs/REBASE_HEAD\n`,
      `${SHA1} rebase_head\n`,
      `${SHA1} REBASE_HEAD\n${SHA1} REBASE_HEAD\n`,
      `${SHA1.toUpperCase()} REBASE_HEAD\n`,
      `${SHA256} REBASE_HEAD\n`,
      `${"a".repeat(39)} REBASE_HEAD\n`,
      `REBASE_HEAD\n`,
      `\n${SHA1} REBASE_HEAD\n`,
    ];
    for (const text of malformed) expect(parse(text)).toBeNull();
    expect(parse(`${SHA1} REBASE_HEAD\n`, "sha256")).toBeNull();
  });
});

// T099: the sync refs listing `%(refname) NUL %(objectname) NUL %(symref) LF`, and the effect compare of a symbolic ref by its target.
describe("sync refs listing (T099)", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const listing = (text: string) => parseRefListing(Buffer.from(text, "latin1"), "sha1");

  test("exactly three fields per line", () => {
    expect(listing(`refs/heads/main\0${A}\0\nrefs/remotes/o/HEAD\0${A}\0refs/remotes/o/main\n`)).toEqual({
      oids: new Map([["refs/heads/main", A], ["refs/remotes/o/HEAD", A]]),
      targets: new Map([["refs/remotes/o/HEAD", "refs/remotes/o/main"]]),
    });
    expect(listing(`refs/heads/main\0${A}\n`)).toBeNull();
    expect(listing(`refs/heads/main\0${A}\0\0\n`)).toBeNull();
  });

  test("a symbolic ref changes only with its target, its creation, or its deletion", () => {
    const of = (text: string) => listing(text)!;
    const before = of(`refs/remotes/o/HEAD\0${A}\0refs/remotes/o/main\nrefs/remotes/o/main\0${A}\0\nrefs/remotes/o/topic\0${A}\0\n`);
    const moved = of(`refs/remotes/o/HEAD\0${B}\0refs/remotes/o/main\nrefs/remotes/o/main\0${B}\0\nrefs/remotes/o/topic\0${A}\0\n`);
    expect(changes(before, moved).map((c) => c.ref)).toEqual(["refs/remotes/o/main"]);
    const retargeted = of(`refs/remotes/o/HEAD\0${A}\0refs/remotes/o/topic\nrefs/remotes/o/main\0${A}\0\nrefs/remotes/o/topic\0${A}\0\n`);
    expect(changes(before, retargeted)).toEqual([{ ref: "refs/remotes/o/HEAD", oldObjectId: A, newObjectId: A }]);
    const gone = of(`refs/remotes/o/main\0${A}\0\nrefs/remotes/o/topic\0${A}\0\n`);
    expect(changes(gone, before).map((c) => c.ref)).toEqual(["refs/remotes/o/HEAD"]);
    expect(changes(before, gone).map((c) => c.ref)).toEqual(["refs/remotes/o/HEAD"]);
  });
});
