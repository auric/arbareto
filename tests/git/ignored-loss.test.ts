// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 FR-014 and FR-038, feature 010 FR-043 and FR-044, feature 004 FR-011: no ignored file and no submodule of the user goes with no word.
// Each case puts a local file where the target commit, or the stash entry, writes a file. The review counts it or refuses, or Git keeps it.
// Control: list the folders in `replacedAt` (switch.ts) without `icase`. The rows `upper`, `repository`, and `ignored submodule` must fail.

import { expect } from "bun:test";
import { renameSync, rmSync } from "node:fs";
import { detachArgs, switchArgs, trackArgs } from "../../src/git-service/workbench-commands";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { fc, gitOut, gitRun, importStream, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, refreshIndex, register, TIMEOUT_MS, withSync } from "./sync-harness";

for (const module of ["switch", "switch-check", "stash", "commit-actions"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;

// `writes`: the file of the target. `local`: the file of the user, with `bytes`. `rule`: the line of `.git/info/exclude`. `drops`: index paths that the target does not hold.
type Kind = { writes: string; local: string; rule: string; drops?: string[]; bytes?: string };
const KINDS = {
  file: { writes: "a.log", local: "a.log", rule: "*.log" },
  lower: { writes: "d", local: "d/mine.txt", rule: "d/" },
  // Without case in the file system, the folder `d` is in the way of the file `D`.
  upper: { writes: "D", local: "d/mine.txt", rule: "d/" },
  deep: { writes: "P/D", local: "p/d/mine.txt", rule: "p/" },
  // Git folds only ASCII letters, and Windows folds each letter.
  accent: { writes: "p/É", local: "p/é/mine.txt", rule: "p/" },
  umlaut: { writes: "Ä", local: "ä/mine.txt", rule: "ä/" },
  // Git tracks `Ä/x.txt`, and the folder on the disk is `ä`.
  "tracked umlaut": { writes: "Ä", local: "ä/mine.log", rule: "*.log", drops: ["Ä/x.txt"] },
  // Nothing is at the path, so nothing warns.
  "accent alone": { writes: "p/É", local: "p/mine.txt", rule: "p/" },
  "same accent": { writes: "p/é", local: "p/é/mine.txt", rule: "p/" },
  // Only the rule for the file matches, so Git sees the folder as untracked and the file as replaceable.
  inner: { writes: "d", local: "d/mine.log", rule: "*.log" },
  // The bytes do not decide, because Git refuses this file with `--no-overwrite-ignore`.
  "same bytes": { writes: "a.log", local: "a.log", rule: "*.log", bytes: "k\n" },
  "in repository": { writes: "d/inner/mine.txt", local: "d/inner/mine.txt", rule: "d/" },
  // HEAD names no commit, so the target writes each of its files.
  unborn: { writes: "a.log", local: "a.log", rule: "*.log", drops: ["f.txt", "keep.txt", ".gitmodules", "lib/sub"] },
  repository: { writes: "D", local: "d/inner/mine.txt", rule: "d/" },
  submodule: { writes: "lib", local: "lib/sub/s.txt", rule: "", drops: ["lib/sub"] },
  "ignored submodule": { writes: "LIB", local: "lib/sub/s.txt", rule: "lib/", drops: ["lib/sub"] },
  "at submodule": { writes: "lib/sub", local: "lib/sub/s.txt", rule: "", drops: ["lib/sub"] },
  untracked: { writes: "d", local: "d/mine.txt", rule: "" },
  "upper untracked": { writes: "D", local: "d/mine.txt", rule: "" },
  // The target gives a tracked file another case. Nothing of the user is in the way.
  twin: { writes: "KEEP.txt", local: "mine.txt", rule: "", drops: ["keep.txt"] },
  // The target deletes a file that the user ignores and no longer tracks. Git keeps it.
  untrackedByUser: { writes: "z.txt", local: "f.txt", rule: "f.txt", drops: ["f.txt"] },
} satisfies Record<string, Kind>;
type Name = keyof typeof KINDS;

function template(h: GitHost): string {
  const [sub, repo] = [`${h.root}/sub`, `${h.root}/repo`];
  const init = (path: string) => {
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", path]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, path, ["config", key, value]);
  };
  init(sub);
  importStream(h, sub, [fc({ mark: 1, message: "sub\n", files: { "s.txt": "s\n" } })]);
  init(repo);
  // git-fast-import(1): file commands before the blank line that ends the commit.
  const base = fc({ mark: 1, message: "base\n", files: { "f.txt": "b\n", "keep.txt": "k\n", ".gitmodules": `[submodule "sub"]\n\tpath = lib/sub\n\turl = ${sub}\n` } });
  importStream(h, repo, [Buffer.concat([base.subarray(0, -1), Buffer.from(`M 160000 ${gitOut(h, sub, ["rev-parse", "main"]).trim()} lib/sub\n\n`)])]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  gitRun(h, repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"]);
  return repo;
}

type Oid = (rev: string) => string;
type Prepare = (git: (...args: string[]) => string) => void;
const nothing: Prepare = () => {};
const stashed: Prepare = (git) => {
  const commit = (...parents: string[]) => git("commit-tree", "target^{tree}", ...parents.flatMap((p) => ["-p", p]), "-m", "stash");
  git("stash", "store", "-m", "stash", commit("main", git("commit-tree", "main^{tree}", "-p", "main", "-m", "index")));
};
const switchTo = (choice: string) => () => ({ action: "switch", target: { ref: "refs/heads/target" }, choice });
const ACTIONS: Record<string, { prepare: Prepare; payload: (oid: Oid) => object }> = {
  reset: { prepare: nothing, payload: (oid) => ({ action: "reset", target: oid("target"), mode: "hard" }) },
  "switch, keep": { prepare: nothing, payload: switchTo("keep") },
  "switch, discard": { prepare: nothing, payload: switchTo("discard") },
  "switch, stash": { prepare: nothing, payload: switchTo("stash") },
  // `git stash push` rolls the working files back to HEAD, so HEAD is `target`, and the index and the files are those of `main`.
  "stash push": { prepare: (git) => git("symbolic-ref", "HEAD", "refs/heads/target"), payload: () => ({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false }) },
  "stash apply": { prepare: stashed, payload: (oid) => ({ action: "stash-apply", stash: oid("refs/stash"), restoreIndex: false }) },
  "stash pop": { prepare: stashed, payload: (oid) => ({ action: "stash-pop", stash: oid("refs/stash"), restoreIndex: true }) },
  "stash branch": { prepare: stashed, payload: (oid) => ({ action: "stash-branch", stash: oid("refs/stash"), name: "topic" }) },
};

type Review = { plan?: { ignoredReplaced?: number }; reason?: string; paths?: string[]; workbenchToken: string };
// The review of the action, then `between`, then the run.
async function reviewAndRun(repo: string, payload: object, between: () => void): Promise<string> {
  let said = "";
  await withSync(`ignored-loss-${copies}`, async (service: Service) => {
    const r: RegistrationResult = await register(service, repo);
    const review = await service.request<Review>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    const result = review.result as unknown as Review;
    if (review.state !== "succeeded") {
      said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
      return;
    }
    between();
    const run = await service.response(service.send("runWorkbench", { workbenchToken: result.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    said = `${run.state}${run.code === "STALE_REVIEW" ? " STALE_REVIEW" : ""}${result.plan?.ignoredReplaced ? `, counts ${result.plan.ignoredReplaced}` : ""}`;
  });
  return said;
}

let copies = 0;
async function outcomeOf(h: GitHost, from: string, action: string, name: Name): Promise<string> {
  const { writes, local, rule, drops = [], bytes = "mine\n" }: Kind = KINDS[name];
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  const staged = (...args: string[]) => gitOut(h, repo, ["-c", "core.ignoreCase=false", ...args], { env: { GIT_INDEX_FILE: ".git/target-index" } }).trim();
  if (name === "tracked umlaut") {
    h.write(`${repo}/Ä/x.txt`, "x\n");
    git("add", "Ä/x.txt");
    git("commit", "-q", "-m", "umlaut");
    renameSync(`${repo}/Ä`, `${repo}/other`);
    renameSync(`${repo}/other`, `${repo}/ä`);
  }
  staged("read-tree", "main");
  for (const path of drops) staged("update-index", "--force-remove", "--", path);
  staged("update-index", "--add", "--cacheinfo", `100644,${git("rev-parse", "main:keep.txt")},${writes}`);
  git("branch", "target", staged("commit-tree", staged("write-tree"), "-p", "main", "-m", "target"));
  if (name === "untrackedByUser") {
    git("rm", "-q", "--cached", "f.txt");
    git("commit", "-q", "-m", "untrack");
  }
  if (name === "unborn") {
    git("symbolic-ref", "HEAD", "refs/heads/none");
    git("read-tree", "--empty");
  }
  h.write(`${repo}/.git/info/exclude`, `${rule}\n`);
  if (name === "repository" || name === "in repository") gitRun(h, repo, ["init", "-q", "d/inner"]);
  h.write(`${repo}/${local}`, bytes);
  const { prepare, payload } = ACTIONS[action]!;
  prepare(git);
  const said = await reviewAndRun(repo, payload((rev) => git("rev-parse", "--verify", rev)), () => {});
  return `${said}, ${h.read(`${repo}/${local}`)?.toString() === bytes ? "kept" : "LOST"}`;
}

// Git replaces the file, so the review counts it. It refuses a repository, and a folder that Git cannot list.
const FOLDERS = {
  lower: "succeeded, counts 1, LOST",
  upper: "succeeded, counts 1, LOST",
  repository: "refused d/inner, kept",
  "ignored submodule": "refused lib/sub, kept",
  accent: "refused p/É, kept",
  umlaut: "refused Ä, kept",
  "accent alone": "succeeded, kept",
  untrackedByUser: "succeeded, kept",
  // Git replaces only this file of the nested repository.
  "in repository": "succeeded, counts 1, LOST",
  "tracked umlaut": "refused Ä, kept",
} satisfies Partial<Record<Name, string>>;
// The strict check refuses each folder and each file that no rule names.
const STRICT = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "refused d, kept", submodule: "refused lib, kept", "at submodule": "refused lib/sub, kept", untracked: "refused d, kept", "upper untracked": "refused D, kept" };
// Git refuses an untracked file itself, so the review only counts the ignored files and refuses the repositories.
const MERGE = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "succeeded, counts 1, LOST", submodule: "refused lib/sub, kept", "at submodule": "refused lib/sub, kept", untracked: "failed, kept", "upper untracked": "failed, kept", twin: "succeeded, kept" };
const EXPECTED: Record<string, Partial<Record<Name, string>>> = {
  "switch, keep": { ...MERGE, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST", "same bytes": "succeeded, counts 1, kept", unborn: "succeeded, counts 1, LOST" },
  reset: { ...STRICT, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST" },
  "switch, discard": STRICT,
  "switch, stash": FOLDERS,
  "stash push": STRICT,
  "stash apply": { ...MERGE, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST" },
  "stash pop": MERGE,
  "stash branch": { ...MERGE, untracked: "failed-with-effects, kept", "upper untracked": "failed-with-effects, kept" },
};

for (const [action, expected] of Object.entries(EXPECTED)) {
  caseTest("T035", `no ignored file and no submodule goes with no word: ${action}`, SHELL, async () => {
    const h = hostFor("ignored-loss");
    const from = template(h);
    const got: typeof expected = {};
    for (const name of Object.keys(expected) as Name[]) got[name] = await outcomeOf(h, from, action, name);
    expect(got).toEqual(expected);
  }, TIMEOUT_MS);
}

// A copy of the template at `main` with the branch `target`, which also holds `paths`.
function copyWith(h: GitHost, from: string, rule: string, paths: readonly string[]): { repo: string; git: (...args: string[]) => string } {
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  const staged = (...args: string[]) => gitOut(h, repo, ["-c", "core.ignoreCase=false", ...args], { env: { GIT_INDEX_FILE: ".git/target-index" } }).trim();
  staged("read-tree", "main");
  for (const path of paths) staged("update-index", "--add", "--cacheinfo", `100644,${git("rev-parse", "main:keep.txt")},${path}`);
  git("branch", "target", staged("commit-tree", staged("write-tree"), "-p", "main", "-m", "target"));
  h.write(`${repo}/.git/info/exclude`, `${rule}\n`);
  return { repo, git };
}

// Control: bind only the count in `ignoredOf` (switch.ts). Each action must then replace `b.log`.
caseTest("T035", "another ignored file after the review makes the run stale, also with the same count", SHELL, async () => {
  const h = hostFor("ignored-loss-swap");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const [action, { prepare, payload }] of Object.entries(ACTIONS)) {
    const { repo, git } = copyWith(h, from, "*.log", ["a.log", "b.log"]);
    h.write(`${repo}/a.log`, "mine\n");
    prepare(git);
    const said = await reviewAndRun(repo, payload((rev) => git("rev-parse", "--verify", rev)), () => {
      rmSync(`${repo}/a.log`);
      h.write(`${repo}/b.log`, "mine\n");
    });
    got[action] = `${said}, ${h.read(`${repo}/b.log`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.keys(ACTIONS).map((action) => [action, "failed STALE_REVIEW, counts 1, kept"])));
}, TIMEOUT_MS);

// Feature 015 FR-038. Control: drop the `sparse` check of `replacedCount` (stash.ts). The rows with a file must then lose it.
caseTest("T035", "a file at a skip-worktree path refuses Apply, Pop, and Create branch", SHELL, async () => {
  const h = hostFor("ignored-loss-sparse");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const action of ["stash apply", "stash pop", "stash branch"]) for (const there of [true, false]) {
    const { repo, git } = copyWith(h, from, "", ["keep.txt"]);
    // The entry changes `f.txt`.
    h.write(`${repo}/f.txt`, "entry\n");
    git("stash", "push", "-q");
    git("config", "core.sparseCheckout", "true");
    git("config", "sparse.expectFilesOutsideOfPatterns", "true");
    h.write(`${repo}/.git/info/sparse-checkout`, "/*\n!/f.txt\n");
    git("read-tree", "-mu", "HEAD");
    if (there) h.write(`${repo}/f.txt`, "mine\n");
    const said = await reviewAndRun(repo, ACTIONS[action]!.payload((rev) => git("rev-parse", "--verify", rev)), () => {});
    got[`${action}, ${there ? "file" : "no file"}`] = `${said}, ${h.read(`${repo}/f.txt`)?.toString().trim()}`;
  }
  expect(got).toEqual(Object.fromEntries(["stash apply", "stash pop", "stash branch"].flatMap((action) => [[`${action}, file`, "refused f.txt, mine"], [`${action}, no file`, "succeeded, entry"]])));
}, TIMEOUT_MS);

// The guard of the checkout step for an ignored file that comes after the review: git-checkout(1) `--no-overwrite-ignore`.
caseTest("T035", "the guarded checkout refuses an ignored file in the way", SHELL, async () => {
  const h = hostFor("ignored-loss-guard");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const name of ["file", "lower", "upper", "inner"] as const) for (const guard of [true, false]) for (const form of ["branch", "track", "detach"] as const) {
    const { writes, local, rule } = KINDS[name];
    const { repo, git } = copyWith(h, from, rule, [writes]);
    h.write(`${repo}/${local}`, "mine\n");
    git("config", "remote.origin.url", "x");
    git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git("update-ref", "refs/remotes/origin/topic", "target");
    const args = form === "branch" ? switchArgs("target", guard) : form === "track" ? trackArgs("topic", "refs/remotes/origin/topic", guard) : detachArgs(git("rev-parse", "target"), "sha1", guard);
    const { exitCode } = h.run(repo, args, { env: INTEGRATE_ENV });
    got[`${name}, ${form}, ${guard}`] = `${exitCode}, ${h.read(`${repo}/${local}`) === null ? "LOST" : h.read(`${repo}/${local}`)!.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.keys(got).map((key) => [key, key.endsWith("true") ? "1, kept" : "0, LOST"])));
}, TIMEOUT_MS);
