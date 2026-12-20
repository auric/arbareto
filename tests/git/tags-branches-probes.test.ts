// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T003: probes P1 to P6 of research.md. Each probe runs Git alone in a disposable repository with a local bare remote.
// The probes test Git facts that the service depends on. They share no code with `src/git-service/`.

import { expect } from "bun:test";
import { useFixtureRoot } from "./fixture-root";
import { gitOut, gitRun, revParse, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, TIMEOUT_MS } from "./sync-harness";

useFixtureRoot();

const TASK = "T003";
const NONE = [] as const;

// githooks(5) v2.55.0: every hook name.
const HOOKS = [
  "applypatch-msg",
  "pre-applypatch",
  "post-applypatch",
  "pre-commit",
  "pre-merge-commit",
  "prepare-commit-msg",
  "commit-msg",
  "post-commit",
  "pre-rebase",
  "post-checkout",
  "post-merge",
  "pre-push",
  "pre-receive",
  "update",
  "proc-receive",
  "post-receive",
  "post-update",
  "reference-transaction",
  "push-to-checkout",
  "pre-auto-gc",
  "post-rewrite",
  "sendemail-validate",
  "fsmonitor-watchman",
  "p4-changelist",
  "p4-prepare-changelist",
  "p4-post-changelist",
  "p4-pre-submit",
  "post-index-change",
];

interface Repo {
  h: GitHost;
  repo: string;
  origin: string;
}

// A clone of a bare `origin.git` with `main` at three commits: A, B, C.
function build(name: string): Repo {
  const h = hostFor(name);
  const origin = `${h.root}/origin.git`;
  const repo = `${h.root}/repo`;
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", "--", origin]);
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]]) gitRun(h, repo, ["config", key, value!]);
  for (const c of ["A", "B", "C"]) gitRun(h, repo, ["commit", "-q", "--allow-empty", "-m", c]);
  gitRun(h, repo, ["remote", "add", "origin", origin]);
  gitRun(h, repo, ["push", "-q", "--set-upstream", "origin", "main"]);
  return { h, repo, origin };
}

const tags = (r: Repo, dir: string) => gitOut(r.h, dir, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/tags/"]);
const statusLines = (stdout: string) => stdout.split("\n").filter((l) => l.includes("\t"));

caseTest(TASK, "P1: a stale-lease tag delete prints the source field (delete):refs/tags/<name> with flag !, for a moved and for an absent remote tag", NONE, () => {
  const r = build("t003-p1");
  gitRun(r.h, r.repo, ["tag", "-a", "-m", "one", "v1", "HEAD~1"]);
  gitRun(r.h, r.repo, ["tag", "v2", "HEAD"]);
  gitRun(r.h, r.repo, ["push", "-q", "origin", "refs/tags/v1:refs/tags/v1", "refs/tags/v2:refs/tags/v2"]);
  gitRun(r.h, r.repo, ["tag", "-f", "-a", "-m", "moved", "v1", "HEAD"]);
  gitRun(r.h, r.repo, ["push", "-q", "origin", ":refs/tags/v2"]);
  for (const name of ["v1", "v2"]) {
    const ref = `refs/tags/${name}`;
    const out = gitRun(r.h, r.repo, ["push", "--porcelain", "--no-follow-tags", `--force-with-lease=${ref}:${revParse(r.h, r.repo, ref)}`, "--", "origin", `:${ref}`], { allowExit: [1] });
    expect({ name, lines: statusLines(out.stdout.toString("utf8")).map((l) => l.split("\t").slice(0, 2)) }).toEqual({ name, lines: [["!", `(delete):${ref}`]] });
  }
}, TIMEOUT_MS);

caseTest(TASK, "P2: no hook runs for branch --set-upstream-to and --unset-upstream", NONE, () => {
  const r = build("t003-p2");
  const hooks = `${r.h.root}/hooks`;
  const marker = `${r.h.root}/hook-marker`;
  // `branch <name>` runs `reference-transaction`, so the branch exists before the hooks.
  gitRun(r.h, r.repo, ["branch", "-q", "feature", "HEAD~1"]);
  for (const hook of HOOKS) r.h.write(`${hooks}/${hook}`, `#!/bin/sh\necho ${hook} >> '${marker}'\nexit 0\n`);
  gitRun(r.h, r.repo, ["config", "core.hooksPath", hooks]);
  gitRun(r.h, r.repo, ["branch", "--set-upstream-to=refs/remotes/origin/main", "--end-of-options", "feature"]);
  gitRun(r.h, r.repo, ["branch", "--unset-upstream", "--end-of-options", "feature"]);
  // The control: Git runs a hook of this folder for another command.
  expect(r.h.read(marker)).toBeNull();
  gitRun(r.h, r.repo, ["commit", "-q", "--allow-empty", "-m", "D"]);
  expect(r.h.read(marker)!.toString("utf8")).toContain("pre-commit");
}, TIMEOUT_MS);

caseTest(TASK, "P3: --unset-upstream removes branch.<name>.remote and branch.<name>.merge alone and keeps pushRemote and rebase byte-identical", NONE, () => {
  const r = build("t003-p3");
  gitRun(r.h, r.repo, ["branch", "-q", "feature", "HEAD~1"]);
  gitRun(r.h, r.repo, ["branch", "--set-upstream-to=refs/remotes/origin/main", "--end-of-options", "feature"]);
  gitRun(r.h, r.repo, ["config", "branch.feature.pushRemote", "origin"]);
  gitRun(r.h, r.repo, ["config", "branch.feature.rebase", "true"]);
  const path = `${r.repo}/.git/config`;
  const before = r.h.read(path)!.toString("utf8");
  gitRun(r.h, r.repo, ["branch", "--unset-upstream", "--end-of-options", "feature"]);
  const after = r.h.read(path)!.toString("utf8");
  const section = '[branch "feature"]\n\tremote = origin\n\tmerge = refs/heads/main\n\tpushRemote = origin\n\trebase = true\n';
  expect(before).toContain(section);
  expect(after).toBe(before.replace(section, '[branch "feature"]\n\tpushRemote = origin\n\trebase = true\n'));
  expect(gitOut(r.h, r.repo, ["config", "get", "--all", "branch.feature.pushRemote"])).toBe("origin\n");
  expect(gitOut(r.h, r.repo, ["config", "get", "--all", "branch.feature.rebase"])).toBe("true\n");
  expect(gitRun(r.h, r.repo, ["config", "get", "branch.feature.merge"], { allowExit: [1] }).exitCode).toBe(1);
}, TIMEOUT_MS);

caseTest(TASK, "P4: with push.followTags=true and other annotated tags on the history, the one-tag push sends only the named tag", NONE, () => {
  const r = build("t003-p4");
  for (const [name, rev] of [["v1", "HEAD~2"], ["v2", "HEAD~1"], ["v3", "HEAD"]]) gitRun(r.h, r.repo, ["tag", "-a", "-m", name!, name!, rev!]);
  gitRun(r.h, r.repo, ["config", "push.followTags", "true"]);
  gitRun(r.h, r.repo, ["config", "remote.origin.push", "refs/heads/*:refs/heads/*"]);
  gitRun(r.h, r.repo, ["commit", "-q", "--allow-empty", "-m", "D"]);
  const heads = gitOut(r.h, r.origin, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/"]);
  const out = gitRun(r.h, r.repo, ["push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", "origin", "refs/tags/v2:refs/tags/v2"]);
  expect(statusLines(out.stdout.toString("utf8"))).toEqual(["*\trefs/tags/v2:refs/tags/v2\t[new tag]"]);
  expect(tags(r, r.origin)).toBe(`refs/tags/v2 ${revParse(r.h, r.repo, "refs/tags/v2")}\n`);
  expect(gitOut(r.h, r.origin, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/"])).toBe(heads);
}, TIMEOUT_MS);

// Three commits on `side` that each change `f.txt`. The second one conflicts with `main`.
function pickFixture(name: string): Repo & { picks: string[] } {
  const r = build(name);
  r.h.write(`${r.repo}/f.txt`, "base\n");
  gitRun(r.h, r.repo, ["add", "f.txt"]);
  gitRun(r.h, r.repo, ["commit", "-q", "-m", "base"]);
  gitRun(r.h, r.repo, ["checkout", "-q", "-b", "side"]);
  const picks: string[] = [];
  for (const [file, text] of [["one.txt", "one\n"], ["f.txt", "side\n"], ["three.txt", "three\n"]]) {
    r.h.write(`${r.repo}/${file}`, text!);
    gitRun(r.h, r.repo, ["add", file!]);
    gitRun(r.h, r.repo, ["commit", "-q", "-m", `pick ${file}`]);
    picks.push(revParse(r.h, r.repo, "HEAD"));
  }
  gitRun(r.h, r.repo, ["checkout", "-q", "main"]);
  r.h.write(`${r.repo}/f.txt`, "main\n");
  gitRun(r.h, r.repo, ["commit", "-q", "-am", "main change"]);
  return { ...r, picks };
}

caseTest(TASK, "P5: a three-commit pick that conflicts on commit 2 stops with the sequencer; --skip applies commit 3; --abort returns HEAD to the old value", NONE, () => {
  for (const finish of ["skip", "abort"] as const) {
    const r = pickFixture(`t003-p5-${finish}`);
    const old = revParse(r.h, r.repo, "HEAD");
    gitRun(r.h, r.repo, ["cherry-pick", ...r.picks], { allowExit: [1] });
    expect(r.h.existing([`${r.repo}/.git/sequencer`, `${r.repo}/.git/CHERRY_PICK_HEAD`])).toEqual([`${r.repo}/.git/sequencer`, `${r.repo}/.git/CHERRY_PICK_HEAD`]);
    expect(revParse(r.h, r.repo, "CHERRY_PICK_HEAD")).toBe(r.picks[1]!);
    gitRun(r.h, r.repo, ["cherry-pick", `--${finish}`]);
    expect(r.h.existing([`${r.repo}/.git/sequencer`, `${r.repo}/.git/CHERRY_PICK_HEAD`])).toEqual([]);
    const subjects = gitOut(r.h, r.repo, ["log", "--format=%s", `${old}..HEAD`]);
    expect({ finish, subjects }).toEqual({ finish, subjects: finish === "skip" ? "pick three.txt\npick one.txt\n" : "" });
    if (finish === "abort") expect(revParse(r.h, r.repo, "HEAD")).toBe(old);
  }
}, TIMEOUT_MS);

caseTest(TASK, "P6: -x with a conflict stop and Continue keeps the cherry picked from line", NONE, () => {
  const r = pickFixture("t003-p6");
  gitRun(r.h, r.repo, ["cherry-pick", "-x", r.picks[1]!], { allowExit: [1] });
  r.h.write(`${r.repo}/f.txt`, "resolved\n");
  gitRun(r.h, r.repo, ["add", "f.txt"]);
  gitRun(r.h, r.repo, ["cherry-pick", "--continue"], { env: { GIT_EDITOR: ":" } });
  expect(gitOut(r.h, r.repo, ["log", "-1", "--format=%B"])).toContain(`(cherry picked from commit ${r.picks[1]})`);
}, TIMEOUT_MS);
