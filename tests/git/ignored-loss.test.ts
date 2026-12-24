// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 FR-014 and FR-038, feature 010 FR-043 and FR-044, feature 004 FR-011, FR-015, and FR-022, feature 003 FR-027: no ignored file and no submodule of the user goes with no word.
// Each case puts a local file where the target commit, or the stash entry, writes a file. The review counts it or refuses, or Git keeps it.
// Control: list the folders in `replacedAt` (in-the-way.ts) without `icase`. The rows `upper`, `repository`, and `ignored submodule` must fail.

import { expect } from "bun:test";
import { mkdirSync, readdirSync, renameSync, rmSync, utimesSync } from "node:fs";
import { fastForwardArgs, mergeArgs as pullMergeArgs } from "../../src/git-service/sync-commands";
import { createSwitchArgs, detachArgs, mergeArgs, switchArgs, trackArgs } from "../../src/git-service/workbench-commands";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { fc, gitOut, gitRun, importStream, nativeEnv, type GitHost } from "./remote-fixtures";
import { caseTest, deadlineAfterExit, endOf, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, native, refreshIndex, register, reviewSync, sendSync, TIMEOUT_MS, withSync } from "./sync-harness";

for (const module of ["in-the-way", "switch", "switch-check", "stash", "commit-actions", "branch-ops", "merge-rebase", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;

// `writes`: the file of the target. `local`: the file of the user, with `bytes`. `rule`: the line of `.git/info/exclude`. `drops`: index paths that the target does not hold.
// `moves`: the place of the submodule in `main`. `tracks`: a tracked file that `main` also holds. `folder`: an empty folder. `repository`: a nested repository.
type Kind = { writes: string; local: string; rule: string; drops?: string[]; bytes?: string; tracks?: string; moves?: string; folder?: string; repository?: string };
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
  "tracked umlaut": { writes: "Ä", local: "ä/mine.log", rule: "*.log", drops: ["Ä/x.txt"], tracks: "Ä/x.txt" },
  // Nothing of the user is in these folders, and Git cannot say so.
  "clean umlaut": { writes: "Übung", local: "mine.log", rule: "*.log", drops: ["Übung/x.txt"], tracks: "Übung/x.txt" },
  "empty umlaut": { writes: "ö", local: "mine.log", rule: "*.log", folder: "ö" },
  "repository umlaut": { writes: "Ä", local: "ä/inner/mine.txt", rule: "ä/", repository: "ä/inner" },
  "submodule umlaut": { writes: "Ä", local: "ä/sub/s.txt", rule: "", drops: ["ä/sub"], moves: "ä/sub" },
  // Nothing is at the path, so nothing warns.
  "accent alone": { writes: "p/É", local: "p/mine.txt", rule: "p/" },
  "same accent": { writes: "p/é", local: "p/é/mine.txt", rule: "p/" },
  // Only the rule for the file matches, so Git sees the folder as untracked and the file as replaceable.
  inner: { writes: "d", local: "d/mine.log", rule: "*.log" },
  // The bytes do not decide, because Git refuses this file with `--no-overwrite-ignore`.
  "same bytes": { writes: "a.log", local: "a.log", rule: "*.log", bytes: "k\n" },
  "in repository": { writes: "d/inner/mine.txt", local: "d/inner/mine.txt", rule: "d/", repository: "d/inner" },
  // HEAD names no commit, so the target writes each of its files.
  unborn: { writes: "a.log", local: "a.log", rule: "*.log", drops: ["f.txt", "keep.txt", ".gitmodules", "lib/sub"] },
  repository: { writes: "D", local: "d/inner/mine.txt", rule: "d/", repository: "d/inner" },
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
// A commit of its own makes a fast-forward impossible.
const diverged: Prepare = (git) => git("commit", "-q", "--allow-empty", "-m", "own");
// The remote branch has the target, and the last fetch saw `main`.
const behind: Prepare = (git) => {
  const url = `${git("rev-parse", "--show-toplevel")}/.git/up`;
  git("init", "-q", "--bare", "-b", "main", url);
  git("push", "-q", url, "target:refs/heads/main");
  for (const [key, value] of [["remote.origin.url", url], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]] as const) git("config", key, value);
  git("update-ref", "refs/remotes/origin/main", "main");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
};
const MERGING = (fields: object = {}) => () => ({ action: "merge", ref: "refs/heads/target", result: "merge", noFastForward: false, noCommit: false, message: null, ...fields });
const switchTo = (choice: string) => () => ({ action: "switch", target: { ref: "refs/heads/target" }, choice });
// `payload` of a pull is a `reviewSync` payload.
const ACTIONS: Record<string, { prepare: Prepare; payload: (oid: Oid) => object }> = {
  "create branch": { prepare: nothing, payload: (oid) => ({ action: "create-branch", name: "topic", start: oid("target"), switchTo: true }) },
  merge: { prepare: nothing, payload: MERGING() },
  "merge, no fast-forward": { prepare: nothing, payload: MERGING({ noFastForward: true }) },
  "merge, diverged": { prepare: diverged, payload: MERGING() },
  "merge, squash": { prepare: nothing, payload: MERGING({ result: "squash" }) },
  "merge, squash, diverged": { prepare: diverged, payload: MERGING({ result: "squash" }) },
  pull: { prepare: behind, payload: () => ({ action: "pull" }) },
  "pull, rebase without own commits": { prepare: behind, payload: () => ({ action: "pull", mode: "rebase" }) },
  "pull, diverged": { prepare: (git) => (behind(git), diverged(git)), payload: () => ({ action: "pull", mode: "merge" }) },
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

type Review = { plan?: { ignoredReplaced?: number; laterUnchecked?: true }; reason?: string; paths?: string[]; workbenchToken: string };
const words = (plan: Review["plan"]) => `${plan?.ignoredReplaced ? `, counts ${plan.ignoredReplaced}` : ""}${plan?.laterUnchecked ? ", unchecked" : ""}`;
// A pull stops after its fetch when Git would replace a file. Then the review of `integrate` asks or refuses.
async function pullAndIntegrate(service: Service, r: RegistrationResult, payload: { action: unknown }, between: () => void): Promise<string> {
  if (payload.action === "pull") {
    const pull = await service.response<{ integration?: { state: string } }>(sendSync(service, r, (await reviewSync(service, r, payload)).result!.syncReviewToken!));
    if (pull.result?.integration?.state !== "review-required") return pull.state;
  }
  const review = await reviewSync(service, r, payload.action === "pull" ? { ...payload, action: "integrate" } : payload);
  const result = review.result as unknown as Review & { syncReviewToken: string };
  if (review.state !== "succeeded") return `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
  between();
  const run = await service.response(sendSync(service, r, result.syncReviewToken));
  return `${run.state}${run.code === "STALE_REVIEW" ? " STALE_REVIEW" : ""}${words(result.plan)}`;
}

// The review of the action, then `between`, then the run.
async function reviewAndRun(repo: string, payload: object, between: () => void, prepare: (service: Service, r: RegistrationResult) => unknown = () => {}, environment: Record<string, string> = {}): Promise<string> {
  let said = "";
  await withSync(`ignored-loss-${copies}`, async (service: Service) => {
    const r: RegistrationResult = await register(service, repo);
    await prepare(service, r);
    if ("action" in payload && ["pull", "integrate", "continue", "skip"].includes(payload.action as string)) {
      said = await pullAndIntegrate(service, r, payload, between);
      return;
    }
    const review = await service.request<Review>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    const result = review.result as unknown as Review;
    if (review.state !== "succeeded") {
      said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
      return;
    }
    between();
    const run = await service.response(service.send("runWorkbench", { workbenchToken: result.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    said = `${run.state}${run.code === "STALE_REVIEW" ? " STALE_REVIEW" : ""}${words(result.plan)}`;
  }, { environment: { ...nativeEnv(), ...environment } });
  return said;
}

let copies = 0;
async function outcomeOf(h: GitHost, from: string, action: string, name: Name, config: Record<string, string> = {}): Promise<string> {
  const { writes, local, rule, drops = [], bytes = "mine\n", tracks, moves, folder, repository }: Kind = KINDS[name];
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  const staged = (...args: string[]) => gitOut(h, repo, ["-c", "core.ignoreCase=false", ...args], { env: { GIT_INDEX_FILE: ".git/target-index" } }).trim();
  if (tracks !== undefined) {
    h.write(`${repo}/${tracks}`, "x\n");
    git("add", tracks);
    git("commit", "-q", "-m", "umlaut");
  }
  if (moves !== undefined) {
    mkdirSync(native(`${repo}/${moves.slice(0, moves.lastIndexOf("/"))}`));
    git("mv", "lib/sub", moves);
    git("commit", "-q", "-m", "move");
  }
  if (name === "tracked umlaut") {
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
  if (repository !== undefined) gitRun(h, repo, ["init", "-q", repository]);
  if (folder !== undefined) mkdirSync(native(`${repo}/${folder}`));
  h.write(`${repo}/${local}`, bytes);
  const { prepare, payload } = ACTIONS[action]!;
  prepare(git);
  for (const [key, value] of Object.entries(config)) git("config", key, value);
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
// Git keeps every file at a folder that it cannot list, because the step runs with `--no-overwrite-ignore`.
const GUARDED = { ...MERGE, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST", accent: "failed, kept", umlaut: "failed, kept", "tracked umlaut": "failed, kept", "repository umlaut": "failed, kept", "clean umlaut": "succeeded, kept", "empty umlaut": "succeeded, kept", "submodule umlaut": "failed, kept" };
// The step has no such option, so the review asks. Git itself refuses a folder that a rule ignores.
const ASKED = { ...GUARDED, accent: "succeeded, unchecked, LOST", umlaut: "failed, unchecked, kept", "tracked umlaut": "succeeded, unchecked, LOST", "repository umlaut": "failed, unchecked, kept", "clean umlaut": "succeeded, unchecked, kept", "empty umlaut": "succeeded, unchecked, kept", "submodule umlaut": "failed, unchecked, kept" };
// Feature 003 data-model §8: the fetch of the pull changed a ref.
const FETCHED = "failed-with-effects, kept";
const PULLED = { untracked: FETCHED, "upper untracked": FETCHED };
const GUARDED_PULL = { ...GUARDED, ...PULLED, accent: FETCHED, umlaut: FETCHED, "tracked umlaut": FETCHED, "repository umlaut": FETCHED, "submodule umlaut": FETCHED };
const EXPECTED: Record<string, Partial<Record<Name, string>>> = {
  "create branch": GUARDED,
  merge: GUARDED,
  "merge, no fast-forward": ASKED,
  "merge, diverged": ASKED,
  "merge, squash": GUARDED,
  "merge, squash, diverged": ASKED,
  pull: GUARDED_PULL,
  "pull, rebase without own commits": GUARDED_PULL,
  "pull, diverged": { ...ASKED, ...PULLED },
  "switch, keep": { ...GUARDED, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST", "same bytes": "succeeded, counts 1, kept", unborn: "succeeded, counts 1, LOST" },
  reset: { ...STRICT, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST" },
  "switch, discard": STRICT,
  "switch, stash": FOLDERS,
  "stash push": STRICT,
  "stash apply": ASKED,
  "stash pop": ASKED,
  "stash branch": { ...ASKED, untracked: "failed-with-effects, kept", "upper untracked": "failed-with-effects, kept", umlaut: "failed-with-effects, unchecked, kept", "repository umlaut": "failed-with-effects, unchecked, kept", "submodule umlaut": "failed-with-effects, unchecked, kept" },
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

// Control: bind only the count in `ignoredOf` (in-the-way.ts). Each action must then replace `b.log`.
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

// `ours` is HEAD and `theirs` is the branch and the upstream. Both change `f.txt`, `ours` renames `old`, and `g` is a folder in `ours` and a file in `theirs`.
function conflicts(h: GitHost): string {
  const from = `${h.root}/conflicts`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", from]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, from, ["config", key, value]);
  const inside = (folder: string) => ({ [`${folder}/one.txt`]: "one\n1\n2\n3\n", [`${folder}/two.txt`]: "two\n1\n2\n3\n" });
  importStream(h, from, [
    fc({ mark: 1, message: "base\n", files: { "f.txt": "b\n", ...inside("old") } }),
    fc({ mark: 2, ref: "refs/heads/ours", message: "ours\n", files: { "f.txt": "ours\n", ...inside("new"), "g/a.txt": "a\n" } }),
    fc({ mark: 3, ref: "refs/heads/target", message: "theirs\n", files: { "f.txt": "theirs\n", ...inside("old"), "old/extra.log": "theirs\n", g: "theirs\n" } }),
  ]);
  for (const name of ["ours", "target"]) gitRun(h, from, ["update-ref", `refs/heads/${name}`, gitOut(h, from, ["commit-tree", `${name}^{tree}`, "-p", "main", "-m", name]).trim()]);
  return from;
}

// Control: pass the object ID to `writtenTree` in `mergeCheck` (in-the-way.ts). The count must then miss the file `g~<ref>`.
caseTest("T035", "a merge with conflicts counts each ignored file that Git replaces", SHELL, async () => {
  const h = hostFor("ignored-loss-conflicts");
  const from = conflicts(h);
  const got: Record<string, string> = {};
  for (const action of ["merge", "pull, diverged"]) {
    const repo = `${h.root}/copy-${++copies}`;
    h.copy(from, repo);
    const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
    if (action !== "merge") behind(git);
    git("update-ref", "refs/heads/main", "ours");
    git("reset", "-q", "--hard");
    h.write(`${repo}/.git/info/exclude`, "*.log\ng~*\n");
    const files = ["new/extra.log", "other.log", `g~refs_${action === "merge" ? "heads_target" : "remotes_origin_main"}`];
    for (const path of files) h.write(`${repo}/${path}`, "mine\n");
    const said = await reviewAndRun(repo, ACTIONS[action]!.payload((rev) => git("rev-parse", "--verify", rev)), () => {});
    got[action] = `${said}, ${files.map((path) => (h.read(`${repo}/${path}`)?.toString() === "mine\n" ? "kept" : "LOST")).join(" ")}`;
  }
  const said = "failed-with-effects, counts 2, LOST kept LOST";
  expect(got).toEqual({ merge: said, "pull, diverged": said });
}, TIMEOUT_MS);

// The actions whose review reads the result of a merge. HEAD is `ours`, and each step takes the change of `target`.
const COMPUTED = ["merge", "pull, diverged", "cherry-pick", "stash apply"] as const;
function computed(h: GitHost, from: string, action: (typeof COMPUTED)[number]): { repo: string; git: (...args: string[]) => string; payload: object } {
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  if (action === "pull, diverged") behind(git);
  if (action === "stash apply") {
    git("reset", "-q", "--hard", "main");
    git("read-tree", "-mu", "HEAD", "target");
    git("stash", "push", "-q");
  }
  git("update-ref", "refs/heads/main", "ours");
  git("reset", "-q", "--hard");
  h.write(`${repo}/.git/info/exclude`, "*.log\n");
  h.write(`${repo}/new/extra.log`, "mine\n");
  const oid = (rev: string) => git("rev-parse", "--verify", rev);
  return { repo, git, payload: action === "cherry-pick" ? { action, commits: [oid("target")], mainline: null, recordOrigin: false } : ACTIONS[action]!.payload(oid) };
}

// gitattributes(5) "Defining a custom merge driver". Controls: drop `neutral` in `stepAgainArgs` (sync-commands.ts), and each of the conditions of `writtenTree` (sync-review.ts).
caseTest("T035", "the review of a step runs no merge driver and no filter, and counts the same files", SHELL, async () => {
  const h = hostFor("ignored-loss-driver");
  const from = conflicts(h);
  const got: Record<string, string> = {};
  const expected: Record<string, string> = {};
  for (const action of COMPUTED) {
    const log = `${h.root}/runs-${copies}`;
    const run = `echo run >>'${log}'; exit 0`;
    const named = (name: string) => ({ [`merge.${name}.driver`]: run, "merge.default": name });
    const cases: [string, Record<string, string>, string, "counts 1" | "unchecked"][] = [
      ["no driver", {}, "", "counts 1"],
      ["attribute", { "merge.x.driver": run, "merge.x.recursive": "y", "merge.y.driver": run }, "* merge=x\n", "counts 1"],
      ["a.b c", named("a.b c"), "", "counts 1"],
      ["Übung", named("Übung"), "", "counts 1"],
      ["binary", named("binary"), "* merge=binary\n", "counts 1"],
      ["a=b", named("a=b"), "* merge=a=b\n", "unchecked"],
      ["textconv and filter", { "diff.d.textconv": run, "filter.f.smudge": "cat" }, "* diff=d filter=f\n", "counts 1"],
      ["renormalize", { "merge.renormalize": "true", "filter.f.clean": `echo run >>'${log}'; cat` }, "* filter=f\n", "unchecked"],
    ];
    for (const [name, config, attributes, said] of cases) {
      const { repo, git, payload } = computed(h, from, action);
      for (const [key, value] of Object.entries(config)) git("config", key, value);
      h.write(`${repo}/.git/info/attributes`, attributes);
      // `git status` runs the clean filter for each file that is as new as the index.
      for (const path of git("ls-files", "-z").split("\0").filter(Boolean)) utimesSync(native(`${repo}/${path}`), 1_000_000_000, 1_000_000_000);
      refreshIndex(h, repo);
      rmSync(native(log), { force: true });
      const files = () => readdirSync(native(repo)).sort().join(" ");
      const before = files();
      let review = "";
      const end = await reviewAndRun(repo, payload, () => (review = `${h.read(log) === null ? "no run" : "RUNS"}, ${files() === before ? "clean" : files()}`), (service, r) => service.approveTrust(r.repositoryId));
      got[`${action}, ${name}`] = `${end.split(", ").slice(1).join(", ")}, ${review}`;
      expected[`${action}, ${name}`] = `${said}, no run, clean`;
    }
  }
  expect(got).toEqual(expected);
}, TIMEOUT_MS);

// diffcore-delta.c `hash_chars`: the `diff` attribute decides whether the CR counts, so the moved file is no rename here.
// attr.c `read_attr`: a merge takes each `.gitattributes` file from the disk, then from the index. `git merge-tree` reads no index. gitattributes(5) and git-config(1) name the other sources.
// Controls: write `--attr-source=HEAD` and an empty tree in `stepAgainArgs` (sync-commands.ts), and drop each of the conditions of `plain`, `apart`, and `gone` in `writtenTree` (sync-review.ts).
caseTest("T035", "the review finds the same renames as Git, also with attributes that no commit holds", SHELL, async () => {
  const h = hostFor("ignored-loss-rename");
  const from = template(h);
  const got: Record<string, string> = {};
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join("");
  const windows = lines.replaceAll("\n", "\r\n");
  // After the move, `vendor` has no tracked file, and `git status` names only the folder.
  // `tracked`: the committed attributes file, and its rule. `then`: the state of the user before the merge.
  type Row = { path?: string; tracked?: [string, string]; then?: (write: (path: string) => void, git: (...args: string[]) => string, repo: string) => void; driver?: false; environment?: Record<string, string>; said?: string };
  const [rule, none] = ["*.log -diff\n", "# none\n"];
  const bit = (flag: string): Row => ({ tracked: [".gitattributes", none], then: (write, git) => (write(".gitattributes"), git("update-index", flag, ".gitattributes")) });
  const named = (value: string): Row => ({ then: (write, git) => (write("rules.txt"), git("config", "core.attributesFile", value)) });
  const deleted: Row = { tracked: [".gitattributes", rule], then: (_, __, repo) => rmSync(`${repo}/.gitattributes`), said: "unchecked, LOST" };
  const sparse: Row = {
    tracked: [".gitattributes", rule],
    then: (_, git, repo) => {
      git("config", "core.sparseCheckout", "true");
      h.write(`${repo}/.git/info/sparse-checkout`, "/*\n!/.gitattributes\n");
      git("read-tree", "-mu", "HEAD");
    },
  };
  const rows: Record<string, Row> = {
    committed: { tracked: [".gitattributes", rule] },
    "not committed": { then: (write) => write(".gitattributes") },
    "ignored folder": { path: "vendor/a.log", then: (write) => write("vendor/.gitattributes") },
    "skip-worktree": bit("--skip-worktree"),
    "assume-unchanged": bit("--assume-unchanged"),
    "name in another case": { tracked: [".GitAttributes", rule] },
    "file of the configuration": named("rules.txt"),
    "optional file of the configuration": named(":(optional)rules.txt"),
    "attr.tree": { tracked: ["rules/.gitattributes", rule], then: (_, git) => void git("config", "attr.tree", "main:rules") },
    GIT_ATTR_SOURCE: { tracked: ["rules/.gitattributes", rule], environment: { GIT_ATTR_SOURCE: "main:rules" } },
    deleted,
    "deleted, no driver": { ...deleted, driver: false },
    // Git reads a folder as an empty file.
    "folder at the path": { said: "kept", tracked: [".gitattributes", rule], then: (_, __, repo) => (rmSync(`${repo}/.gitattributes`), mkdirSync(`${repo}/.gitattributes`)) },
    sparse,
    "sparse, no driver": { ...sparse, driver: false },
  };
  for (const [key, { path = "a.log", tracked, then = () => {}, driver, environment }] of Object.entries(rows)) {
    const [before, after] = path === "a.log" ? [lines, windows] : [windows, lines];
    const { repo, git } = copyWith(h, from, "*.log\nvendor/", []);
    if (tracked !== undefined) h.write(`${repo}/${tracked[0]}`, tracked[1]);
    h.write(`${repo}/${path}`, before);
    git("add", "-f", ".", path);
    git("commit", "-q", "-m", "log");
    git("checkout", "-q", "-B", "target");
    h.write(`${repo}/${path}`, `${before}more\n`);
    git("commit", "-q", "-a", "-m", "theirs");
    git("checkout", "-q", "main");
    git("rm", "-q", path);
    h.write(`${repo}/new.log`, after);
    git("add", "-f", "new.log");
    git("commit", "-q", "-m", "ours");
    if (driver !== false) git("config", "merge.x.driver", "exit 0");
    then((at) => h.write(`${repo}/${at}`, rule), git, repo);
    h.write(`${repo}/${path}`, "mine\n");
    const said = await reviewAndRun(repo, MERGING()(), () => {}, (service, r) => service.approveTrust(r.repositoryId), environment);
    got[key] = `${said}, ${h.read(`${repo}/${path}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.entries(rows).map(([key, { said = "counts 1, LOST" }]) => [key, `failed-with-effects, ${said}`])));
}, TIMEOUT_MS);

// Several merge bases: Git merges them first, and the content of that merge decides the renames.
caseTest("T035", "a merge with a driver and two merge bases says that Arbareto could not check", SHELL, async () => {
  const h = hostFor("ignored-loss-bases");
  const got: Record<string, string> = {};
  for (const driver of [false, true]) {
    const { repo, git } = copyWith(h, template(h), "*.log", ["a.log"]);
    diverged(git);
    const [ours, theirs] = [git("rev-parse", "main"), git("rev-parse", "target")];
    git("update-ref", "refs/heads/target", git("commit-tree", "target^{tree}", "-p", theirs, "-p", ours, "-m", "cross"));
    git("update-ref", "refs/heads/main", git("commit-tree", "main^{tree}", "-p", ours, "-p", theirs, "-m", "cross"));
    h.write(`${repo}/a.log`, "mine\n");
    if (driver) git("config", "merge.x.driver", "exit 0");
    got[String(driver)] = (await reviewAndRun(repo, MERGING()(), () => {}, (service, r) => service.approveTrust(r.repositoryId))).split(", ").slice(1).join(", ");
  }
  expect(got).toEqual({ false: "", true: "unchecked" });
}, TIMEOUT_MS);

// merge-ort.c `unique_path`: Git writes the file `g` as `g~<label>` beside the folder `g`. sequencer.c `get_message` and builtin/stash.c `do_apply_stash` give the label.
// Controls: return the listing without names in `namedListing`, drop the `missing` check there, drop `clashes` in `replacedCheck` (in-the-way.ts) and in `writtenFiles` (stash.ts).
caseTest("T035", "a pick, a revert and a stash count an ignored file at the conflict name that Git writes", SHELL, async () => {
  const h = hostFor("ignored-loss-names");
  const from = template(h);
  const got: Record<string, string> = {};
  const pick = (commits: string[]) => ({ action: "cherry-pick", commits, mainline: null, recordOrigin: false });
  type Row = { subject?: string; name: (short: string) => string; config?: Record<string, string>; tracked?: true; payload: (git: (...args: string[]) => string, commit: string) => object };
  const stash = (action: string): Row => ({ name: () => "g~Stashed changes", payload: (git) => ({ action, stash: git("rev-parse", "refs/stash"), restoreIndex: false }) });
  const rows: Record<string, Row> = {
    pick: { subject: "topic/one  change\n more", name: (short) => `g~${short} (topic_one  change)`, payload: (_, commit) => pick([commit]) },
    "pick, core.abbrev": { subject: "Übung", config: { "core.abbrev": "13" }, name: (short) => `g~${short} (Übung)`, payload: (_, commit) => pick([commit]) },
    "pick, taken name": { subject: "one", tracked: true, name: (short) => `g~${short} (one)_0`, payload: (_, commit) => pick([commit]) },
    "pick, other encoding": { subject: "one", config: { "i18n.commitEncoding": "ISO-8859-1" }, name: (short) => `g~${short} (one)`, payload: (_, commit) => pick([commit]) },
    "pick, no name of Windows": { subject: "fix: one", name: () => "other.log", payload: (_, commit) => pick([commit]) },
    "pick, second commit": { subject: "one", name: (short) => `g~${short} (one)`, payload: (git, commit) => pick([git("rev-parse", "first"), commit]) },
    revert: { subject: "one", name: (short) => `g~parent of ${short} (one)`, payload: (_, commit) => ({ action: "revert-commit", commit, mainline: null }) },
    "stash apply": stash("stash-apply"),
    "stash pop": stash("stash-pop"),
  };
  for (const [key, { subject, name, config = {}, tracked, payload }] of Object.entries(rows)) {
    const { repo, git } = copyWith(h, from, "*~*\n*.log", []);
    for (const [k, value] of Object.entries(config)) git("config", k, value);
    const first = () => (h.write(`${repo}/first.txt`, "1\n"), git("add", "-A"), git("commit", "-q", "-m", "first"));
    let commit = "";
    if (subject === undefined) {
      h.write(`${repo}/g`, "g\n");
      git("add", "g");
      git("stash", "push", "-q");
    } else if (key === "revert") {
      h.write(`${repo}/g`, "g\n");
      git("add", "g");
      git("commit", "-q", "-m", "add");
      git("rm", "-q", "g");
      git("commit", "-q", "-m", subject);
      commit = git("rev-parse", "HEAD");
    } else {
      git("checkout", "-q", "-b", "topic");
      first();
      git("branch", "first");
      h.write(`${repo}/g`, "g\n");
      git("add", "g");
      git("commit", "-q", "-m", subject);
      commit = git("rev-parse", "HEAD");
      git("checkout", "-q", "main");
    }
    const at = name(commit === "" ? "" : git("rev-parse", "--short", commit));
    h.write(`${repo}/g/a.txt`, "a\n");
    if (tracked) h.write(`${repo}/${at.slice(0, -2)}`, "tracked\n");
    git("add", "-f", ".");
    git("commit", "-q", "-m", "ours");
    h.write(`${repo}/${at}`, "mine\n");
    const said = await reviewAndRun(repo, payload(git, commit), () => {});
    got[key] = `${said}, ${h.read(`${repo}/${at}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  const [counted, asked] = ["failed-with-effects, counts 1, LOST", "failed-with-effects, unchecked, LOST"];
  expect(got).toEqual({ pick: counted, "pick, core.abbrev": counted, "pick, taken name": asked, "pick, other encoding": asked, "pick, no name of Windows": "failed, unchecked, kept", "pick, second commit": asked, revert: counted, "stash apply": counted, "stash pop": counted });
}, TIMEOUT_MS);

// merge-ort.c `check_for_directory_rename`: Git moves a file that one side adds into the new folder when the other side renamed its folder. Then the file is not at the path of its commit.
// Controls: drop each `names.set` of `movesFiles` (in-the-way.ts), and each `count` there.
caseTest("T035", "a pick of several commits asks when a renamed folder can move a file of a later commit", SHELL, async () => {
  const h = hostFor("ignored-loss-later-folder");
  const from = template(h);
  const got: Record<string, string> = {};
  const body = (path: string) => `${path}\n${Array.from({ length: 20 }, (_, i) => `${i}\n`).join("")}`;
  type Write = (...paths: string[]) => void;
  type Git = (...args: string[]) => string;
  // `ours`: the change of HEAD. `first` and `second`: the picked commits. `apart`: `second` does not come from `first`. `at`: the ignored file.
  type Row = { ours?: (write: Write, git: Git) => void; first: (write: Write, git: Git) => void; second: (write: Write, git: Git) => void; third?: (write: Write) => void; apart?: true; at: (short: string) => string; said: string };
  const move = (_: Write, git: Git) => git("mv", "old", "new");
  const [other, extra] = [(write: Write) => write("other.txt"), (write: Write) => write("old/extra.log")];
  const [lost, quiet] = ["unchecked, LOST", "kept"];
  const rows: Record<string, Row> = {
    "HEAD renamed": { ours: move, first: other, second: extra, at: () => "new/extra.log", said: `failed-with-effects, ${lost}` },
    "HEAD renamed, counted file": { ours: move, first: (write) => write("first.log"), second: extra, at: () => "new/extra.log", said: `failed-with-effects, counts 1, ${lost}` },
    "HEAD renamed, conflict name": { ours: (write, git) => (move(write, git), write("new/n/a.txt")), first: other, second: (write) => write("old/n"), at: (short) => `new/n~${short} (second)`, said: `failed-with-effects, ${lost}` },
    "first commit renamed": { first: move, second: extra, apart: true, at: () => "new/extra.log", said: `failed-with-effects, ${lost}` },
    "second commit renamed": { ours: (write) => write("old/own.log"), first: other, second: move, at: () => "new/own.log", said: `failed-with-effects, ${lost}` },
    "folder of the first commit": { first: (write) => write("fresh/in/a.txt"), second: (write) => write("fresh/in/b.txt"), at: () => "mine.log", said: `succeeded, ${quiet}` },
    "folder of the second commit": { first: other, second: (write) => write("fresh/in/a.txt"), third: (write) => write("fresh/in/b.txt"), at: () => "mine.log", said: `succeeded, ${quiet}` },
    "folder that keeps a file": { ours: (write) => write("old/own.log"), first: other, second: (_, git) => git("mv", "old/one.txt", "moved.txt"), at: () => "mine.log", said: `succeeded, ${quiet}` },
    "the same folders": { first: extra, second: move, at: () => "mine.log", said: `succeeded, ${quiet}` },
  };
  for (const [key, { ours = () => {}, first, second, third, apart, at }] of Object.entries(rows)) {
    const { repo, git } = copyWith(h, from, "*.log\n*~*", []);
    const write: Write = (...paths) => {
      for (const path of paths) h.write(`${repo}/${path}`, body(path));
      git("add", "-f", "--", ...paths);
    };
    const commit = (change: Row["first"], message: string) => (change(write, git), git("commit", "-q", "--allow-empty", "-m", message), git("rev-parse", "HEAD"));
    commit(() => write("old/one.txt", "old/two.txt"), "base");
    git("checkout", "-q", "-b", "topic");
    const commits = [commit(first, "first")];
    if (apart) git("checkout", "-q", "-b", "apart", "main");
    commits.push(commit(second, "second"));
    if (third !== undefined) commits.push(commit(third, "third"));
    git("checkout", "-q", "main");
    commit(ours, "ours");
    const file = at(git("rev-parse", "--short", commits[1]!));
    for (const path of [file, "first.log"]) h.write(`${repo}/${path}`, "mine\n");
    const said = await reviewAndRun(repo, { action: "cherry-pick", commits, mainline: null, recordOrigin: false }, () => {});
    got[key] = `${said}, ${h.read(`${repo}/${file}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.entries(rows).map(([key, { said }]) => [key, said])));
}, TIMEOUT_MS);

// Skip resets to HEAD, so the unmerged file and the staged files of the stopped commit are not there for the next commit.
// Control: give `movesFiles` the paths of the index in `replacedCheck` (in-the-way.ts).
caseTest("T035", "Skip asks when a renamed folder of HEAD can move a file of a later commit", SHELL, async () => {
  const h = hostFor("ignored-loss-skip-folder");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const action of ["cherry-pick", "rebase"]) for (const renamed of [true, false]) {
    const { repo, git } = copyWith(h, from, "*.log", []);
    const write = (path: string, text = "") => (h.write(`${repo}/${path}`, `${path}\n${Array.from({ length: 20 }, (_, i) => `${i}\n`).join("")}${text}`), git("add", "-f", "--", path));
    const commit = (message: string) => (git("commit", "-q", "-m", message), git("rev-parse", "HEAD"));
    for (const name of ["one", "two", "three"]) write(`old/${name}.txt`);
    commit("base");
    git("checkout", "-q", "-b", "topic");
    write("old/three.txt", "changed\n");
    const first = commit("first");
    write(renamed ? "old/extra.log" : "old/four.txt");
    const second = commit("second");
    git("checkout", "-q", "main");
    if (renamed) {
      mkdirSync(`${repo}/new`);
      for (const name of ["one", "two"]) git("mv", `old/${name}.txt`, `new/${name}.txt`);
    }
    git("rm", "-q", "old/three.txt");
    commit("ours");
    if (action === "rebase") git("checkout", "-q", "topic");
    expect(h.run(repo, action === "rebase" ? ["rebase", "-q", "main"] : ["cherry-pick", first, second], { env: INTEGRATE_ENV }).exitCode).toBe(1);
    expect(git("ls-files", "-u")).toContain("old/three.txt");
    const file = renamed ? "new/extra.log" : "mine.log";
    h.write(`${repo}/${file}`, "mine\n");
    const said = await reviewAndRun(repo, { action: "skip" }, () => {});
    got[`${action}, ${renamed ? "renamed" : "the same"} folder`] = `${said}, ${h.read(`${repo}/${file}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  const [asked, quiet] = ["failed-with-effects, unchecked, LOST", "succeeded, kept"];
  expect(got).toEqual({ "cherry-pick, renamed folder": asked, "cherry-pick, the same folder": quiet, "rebase, renamed folder": asked, "rebase, the same folder": quiet });
}, TIMEOUT_MS);

// Git reads the ignore rules again for each commit, so a file that is only untracked at the review can be ignored, and lost, at a later commit.
// Control: drop `exposed` in `replacedCheck` (in-the-way.ts); the three rows with a rule must then give no question.
caseTest("T035", "a pick, Continue, and Skip ask when a later commit adds an ignore rule for an untracked file", SHELL, async () => {
  const h = hostFor("ignored-loss-rule");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const action of ["cherry-pick", "continue", "skip"]) for (const ruled of [true, false]) {
    const { repo, git } = copyWith(h, from, "*.log", []);
    const commit = (path: string, text: string | null) => {
      if (text === null) git("rm", "-q", "--", path);
      else (h.write(`${repo}/${path}`, text), git("add", "-f", "--", path));
      git("commit", "-q", "-m", path);
      return git("rev-parse", "HEAD");
    };
    git("checkout", "-q", "-b", "topic");
    const commits = [commit("f.txt", "theirs\n"), commit(ruled ? ".gitignore" : "rule.txt", "*.tmp\n"), commit("notes.tmp", "theirs\n"), commit("notes.tmp", null)];
    git("checkout", "-q", "main");
    commit("f.txt", "ours\n");
    if (action !== "cherry-pick") expect(h.run(repo, ["cherry-pick", ...commits], { env: INTEGRATE_ENV }).exitCode).toBe(1);
    if (action === "continue") (h.write(`${repo}/f.txt`, "both\n"), git("add", "--", "f.txt"));
    h.write(`${repo}/notes.tmp`, "mine\n");
    const said = await reviewAndRun(repo, action === "cherry-pick" ? { action, commits: commits.slice(1), mainline: null, recordOrigin: false } : { action }, () => {});
    got[`${action}, ${ruled ? "a rule" : "no rule"}`] = `${said}, ${h.read(`${repo}/notes.tmp`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  const [asked, quiet] = ["succeeded, unchecked, LOST", "failed-with-effects, kept"];
  expect(got).toEqual({ "cherry-pick, a rule": asked, "cherry-pick, no rule": quiet, "continue, a rule": asked, "continue, no rule": quiet, "skip, a rule": asked, "skip, no rule": quiet });
}, TIMEOUT_MS);

// The stash entry does not exist at the review, so the review knows only the paths of both sides, and it asks without a count.
// Controls: drop `reapplyMoves` in `observe` (switch.ts), and `moved` or `clash` in its result (stash.ts).
caseTest("T035", "Switch with stash asks before the switch when the reapply can write a path that the changes do not name", SHELL, async () => {
  const h = hostFor("ignored-loss-reapply");
  const from = template(h);
  const lines = Array.from({ length: 20 }, (_, i) => `${i}\n`).join("");
  const got: Record<string, string> = {};
  // `base` and `target`: the committed files. `local`: the changed file of the user, staged when it is new. For a staged clash, `git stash apply --index` stops before it writes a file. `at`: the file that Git does not track.
  type Row = { exclude: string; base?: string[]; target: (h: GitHost, repo: string, git: (...args: string[]) => string) => void; local: string; at: string; moves?: [string, string] };
  const file = (path: string): Row["target"] => (host, repo) => host.write(`${repo}/${path}`, "theirs\n");
  const rows: Record<string, Row> = {
    "file beside a folder": { exclude: "*~*", base: ["g"], target: (host, repo, git) => (git("rm", "-q", "g"), file("g/a.txt")(host, repo, git)), local: "g", at: "g~Stashed changes" },
    "folder beside a file": { exclude: "*~*", base: ["g/a.txt"], target: (host, repo, git) => (git("rm", "-q", "g/a.txt"), file("g")(host, repo, git)), local: "g/a.txt", at: "g~Updated upstream" },
    "renamed folder": { exclude: "*.log", base: ["d/one.txt", "d/two.txt"], target: (_, __, git) => git("mv", "d", "e"), local: "d/x.log", at: "e/x.log" },
    "folder that the user renamed": { exclude: "*.log", base: ["d/one.txt", "d/two.txt"], target: (host, repo, git) => (file("d/x.log")(host, repo, git), git("add", "-f", "d/x.log")), local: "keep.txt", at: "e/x.log", moves: ["d", "e"] },
    "file that Git does not ignore": { exclude: "", base: ["g"], target: (host, repo, git) => (git("rm", "-q", "g"), file("g/a.txt")(host, repo, git)), local: "g", at: "g~Stashed changes" },
    "folder that keeps a file": { exclude: "*.log", base: ["d/one.txt", "d/two.txt"], target: (host, repo, git) => (git("rm", "-q", "d/one.txt"), host.write(`${repo}/e/one.txt`, `d/one.txt\n${lines}`)), local: "d/x.log", at: "e/x.log" },
    "no conflict": { exclude: "*~*", target: file("other.txt"), local: "g", at: "g~Stashed changes" },
  };
  for (const [key, { exclude, base = [], target, local, at, moves }] of Object.entries(rows)) {
    const { repo, git } = copyWith(h, from, exclude, []);
    for (const path of base) h.write(`${repo}/${path}`, `${path}\n${lines}`);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-B", "target");
    target(h, repo, git);
    git("add", "-A");
    git("commit", "-q", "-m", "theirs");
    git("checkout", "-q", "main");
    h.write(`${repo}/${local}`, "local\n");
    if (moves !== undefined) git("mv", ...moves);
    else if (!base.includes(local)) git("add", "-f", local);
    h.write(`${repo}/${at}`, "mine\n");
    const state = () => `${h.read(`${repo}/${at}`)?.toString() === "mine\n" ? "kept" : "LOST"}, ${git("rev-list", "--walk-reflogs", "--count", "--ignore-missing", "refs/stash") || "0"} entries`;
    let reviewed = "";
    const said = await reviewAndRun(repo, switchTo("stash")(), () => (reviewed = `${state()}, ${git("symbolic-ref", "--short", "HEAD")}`));
    got[key] = `${said}: ${reviewed}: ${state()}`;
  }
  const before = "kept, 0 entries, main";
  expect(got).toEqual({
    "file beside a folder": `failed-with-effects, unchecked: ${before}: LOST, 1 entries`,
    // The check of the checkout refuses a folder at the path of a file.
    "folder beside a file": "refused g: : kept, 0 entries",
    "renamed folder": `failed-with-effects, unchecked: ${before}: LOST, 1 entries`,
    "folder that the user renamed": `failed-with-effects, unchecked: ${before}: LOST, 1 entries`,
    "file that Git does not ignore": `failed-with-effects, unchecked: ${before}: kept, 1 entries`,
    "folder that keeps a file": `succeeded: ${before}: kept, 0 entries`,
    "no conflict": `succeeded: ${before}: kept, 0 entries`,
  });
}, TIMEOUT_MS);

// 004 FR-011: the guard of the checkout. The question about the reapply names no file of the checkout. Without the option, an undecided folder that the user confirmed goes too.
// Controls: merge the answer of `reapplyMoves` into the bound `ignoredReplaced` (switch.ts), and pass the option always.
caseTest("T035", "a question about the reapply alone keeps the guard of the checkout", SHELL, async () => {
  const h = hostFor("ignored-loss-reapply-guard");
  const from = template(h);
  const { repo, git } = copyWith(h, from, "*.log", []);
  for (const path of ["d/one.txt", "d/two.txt"]) h.write(`${repo}/${path}`, `${path}\n1\n2\n3\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-B", "target");
  git("mv", "d", "e");
  h.write(`${repo}/late.log`, "theirs\n");
  git("add", "-f", "late.log");
  git("commit", "-q", "-m", "theirs");
  git("checkout", "-q", "main");
  h.write(`${repo}/d/x.log`, "local\n");
  git("add", "-f", "d/x.log");
  await withSync("ignored-loss-reapply-guard", async (service) => {
    const r = await register(service, repo);
    const review = await service.request<Review>("reviewWorkbench", switchTo("stash")(), { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    const { plan, workbenchToken } = review.result as unknown as Review;
    // The file comes after the last read of the run and before the checkout.
    const release = service.runner.holdExit((call) => {
      if (call.arguments.includes("stash") && call.arguments.includes("push")) h.write(`${repo}/late.log`, "mine\n");
      return false;
    });
    const run = await service.response<{ head: object; stash: object; remedy?: { command: string } }>(service.send("runWorkbench", { workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    release();
    const stash = git("rev-parse", "refs/stash");
    expect({ asks: words(plan), state: run.state, head: run.result?.head, stash: run.result?.stash, remedy: run.result?.remedy?.command.endsWith(`stash apply '${stash}'`), late: h.read(`${repo}/late.log`)?.toString(), entry: git("show", "refs/stash:d/x.log") }).toEqual({
      asks: ", unchecked",
      state: "failed-with-effects",
      head: { state: "branch", target: "refs/heads/main", oid: git("rev-parse", "main") },
      stash: { oid: stash, state: "kept-failed-checkout" },
      remedy: true,
      late: "mine\n",
      entry: "local",
    });
  });
  const other = copyWith(h, from, "p/\n*.log", ["p/É", "a.log"]);
  for (const path of ["p/é/mine.txt", "a.log"]) h.write(`${other.repo}/${path}`, "mine\n");
  expect(`${await reviewAndRun(other.repo, switchTo("keep")(), () => {})}, ${["p/é/mine.txt", "a.log"].map((path) => (h.read(`${other.repo}/${path}`)?.toString() === "mine\n" ? "kept" : "LOST")).join(" ")}`).toBe("succeeded, counts 1, unchecked, LOST LOST");
}, TIMEOUT_MS);

// Controls: drop `conflictCheck` in `pickWay` (commit-actions.ts), the sparse rule of `replacedCheck` (in-the-way.ts), and the one of `writtenFiles` (stash.ts). The rows with a file must then lose it.
caseTest("T035", "a file at a skip-worktree path of a conflict refuses a pick and a stash", SHELL, async () => {
  const h = hostFor("ignored-loss-sparse-pick");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const action of ["pick", "pick, second commit", "stash apply"]) for (const there of [true, false]) {
    const { repo, git } = copyWith(h, from, "", []);
    const body = (text: string) => `${text}${Array.from({ length: 20 }, (_, i) => `${i}\n`).join("")}`;
    const path = action === "stash apply" ? "moved.txt" : "f.txt";
    h.write(`${repo}/f.txt`, body(""));
    git("commit", "-q", "-a", "-m", "base");
    if (action === "stash apply") {
      h.write(`${repo}/f.txt`, body("theirs\n"));
      git("stash", "push", "-q");
      git("mv", "f.txt", path);
    } else {
      git("checkout", "-q", "-b", "topic");
      h.write(`${repo}/first.txt`, "1\n");
      git("add", "-A");
      git("commit", "-q", "-m", "first");
      h.write(`${repo}/f.txt`, body("theirs\n"));
      git("commit", "-q", "-a", "-m", "second");
      git("checkout", "-q", "main");
    }
    h.write(`${repo}/${path}`, body("ours\n"));
    git("commit", "-q", "-a", "-m", "ours");
    git("config", "core.sparseCheckout", "true");
    git("config", "sparse.expectFilesOutsideOfPatterns", "true");
    h.write(`${repo}/.git/info/sparse-checkout`, `/*\n!/${path}\n`);
    git("read-tree", "-mu", "HEAD");
    if (there) h.write(`${repo}/${path}`, "mine\n");
    const oid = (rev: string) => git("rev-parse", rev);
    const payload = action === "stash apply" ? { action: "stash-apply", stash: oid("refs/stash"), restoreIndex: false } : { action: "cherry-pick", commits: action === "pick" ? [oid("topic")] : [oid("topic~1"), oid("topic")], mainline: null, recordOrigin: false };
    const said = await reviewAndRun(repo, payload, () => {});
    got[`${action}, ${there ? "file" : "no file"}`] = `${said}, ${h.read(`${repo}/${path}`)?.toString() === "mine\n" ? "kept" : "of Git"}`;
  }
  expect(got).toEqual({
    "pick, file": "refused f.txt, kept",
    "pick, no file": "failed-with-effects, of Git",
    "pick, second commit, file": "failed-with-effects, unchecked, of Git",
    "pick, second commit, no file": "failed-with-effects, of Git",
    "stash apply, file": "refused moved.txt, kept",
    "stash apply, no file": "failed-with-effects, of Git",
  });
}, TIMEOUT_MS);

// The real timers: read-scheduler.ts ends a review after READ_DEADLINE_MS, and MERGE_CHECK_DEADLINE_MS ends `git merge-tree` before that. A fast PC can end the merge in time, and then the pull merges at once.
// Control: use GIT_PROCESS_DEADLINE_MS for the step in `writtenTree` (sync-review.ts).
caseTest("T035", "a merge and a pull with a driver for 1000 changed files work, and leave no file in the working folder", SHELL, async () => {
  const h = hostFor("ignored-loss-many");
  const from = `${h.root}/many`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", from]);
  gitRun(h, from, ["config", "core.autocrlf", "false"]);
  const files = (text: string) => ({ ".gitattributes": "* merge=x\n", ...Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`f${i}.txt`, `${text}\n${i}\n`])) });
  importStream(h, from, [fc({ mark: 1, message: "base\n", files: files("b") }), fc({ mark: 2, ref: "refs/heads/ours", message: "ours\n", files: files("o") }), fc({ mark: 3, ref: "refs/heads/target", message: "theirs\n", files: files("t") })]);
  for (const name of ["ours", "target"]) gitRun(h, from, ["update-ref", `refs/heads/${name}`, gitOut(h, from, ["commit-tree", `${name}^{tree}`, "-p", "main", "-m", name]).trim()]);
  const got: Record<string, unknown> = {};
  for (const action of ["merge", "pull"]) {
    const repo = `${h.root}/copy-${++copies}`;
    h.copy(from, repo);
    const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
    if (action === "pull") behind(git);
    git("update-ref", "refs/heads/main", "ours");
    git("reset", "-q", "--hard");
    git("config", "merge.x.driver", "exit 0");
    await withSync(`ignored-loss-${copies}`, async (service) => {
      const r = await register(service, repo);
      await service.approveTrust(r.repositoryId);
      const at = performance.now();
      let review: { state: string; result?: unknown };
      if (action === "pull") {
        const pull = await service.response<{ integration?: { state: string } }>(sendSync(service, r, (await reviewSync(service, r, { action, mode: "merge" })).result!.syncReviewToken!));
        review = pull.result?.integration?.state !== "review-required" ? pull : await reviewSync(service, r, { action: "integrate", mode: "merge" });
      } else review = await service.request<Review>("reviewWorkbench", MERGING()(), { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
      const slow = service.runner.calls.some((call) => call.arguments.includes("merge-tree") && endOf(call) === "deadline");
      console.log(`1000 files, ${action}: ${Math.round(performance.now() - at)} ms, deadline ${slow}`);
      const token = (review.result as unknown as Record<string, string>)[action === "pull" ? "syncReviewToken" : "workbenchToken"];
      const run = token === undefined ? null : await service.response(action === "pull" ? sendSync(service, r, token) : service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId }));
      console.log(`1000 files, ${action} run: ${Math.round(performance.now() - at)} ms`);
      got[action] = { state: review.state, run: (run ?? review).state, asks: words((review.result as Review).plan) === (slow ? ", unchecked" : ""), files: git("status", "--porcelain") };
    });
  }
  const reviewed = { state: "succeeded", run: "succeeded", asks: true, files: "" };
  expect(got).toEqual({ merge: reviewed, pull: reviewed });
}, TIMEOUT_MS);

// 001 contract §5 "Deadline outcomes". Controls: return the deadline of the last read in `computedTree` (sync-review.ts), and drop `noTree` in the run (workbench-review.ts and sync.ts).
// The pull has no ignored file in the way, so only the deadline stops it after its fetch.
caseTest("T035", "a review whose merge meets its deadline asks, and the step can run", SHELL, async () => {
  const h = hostFor("ignored-loss-deadline");
  const from = conflicts(h);
  const got: Record<string, string> = {};
  for (const action of [...COMPUTED, "integrate"] as const) for (const changed of [false, true]) {
    const { repo, git, payload } = computed(h, from, action === "integrate" ? "pull, diverged" : action);
    if (action === "pull, diverged") rmSync(`${repo}/new/extra.log`);
    if (action === "integrate") git("update-ref", "refs/remotes/origin/main", "target");
    let asked = false;
    let release = () => {};
    // The run meets no deadline. Without a change, it keeps the answer of the review.
    const between = () => {
      asked = true;
      if (!changed) return;
      if (action === "stash apply") git("stash", "drop", "-q");
      else git("update-ref", action === "merge" ? "refs/heads/target" : action === "cherry-pick" ? "refs/heads/main" : "refs/remotes/origin/main", git("commit-tree", "target^{tree}", "-p", action === "cherry-pick" ? "main" : "target", "-m", "next"));
    };
    const said = await reviewAndRun(repo, action === "integrate" ? { ...payload, action } : payload, between, (service) => (release = deadlineAfterExit(service, (call) => call.arguments.includes("merge-tree"), (call) => call.arguments.includes("--regexp"))));
    release();
    got[`${action}${changed ? ", changed" : ""}`] = `${asked ? "review" : "no review"}, ${said}, ${h.read(`${repo}/new/extra.log`)?.toString().trim() ?? "none"}`;
  }
  expect(got).toEqual({
    merge: "review, failed-with-effects, unchecked, theirs",
    "pull, diverged": "review, failed-with-effects, theirs",
    "cherry-pick": "review, failed-with-effects, unchecked, theirs",
    "stash apply": "review, failed-with-effects, unchecked, theirs",
    integrate: "review, failed-with-effects, unchecked, theirs",
    ...Object.fromEntries(["merge", "cherry-pick", "stash apply", "integrate"].map((action) => [`${action}, changed`, "review, failed STALE_REVIEW, unchecked, mine"])),
    // The pull met the deadline after its fetch, and its second review did not.
    "pull, diverged, changed": "review, failed STALE_REVIEW, none",
  });
}, TIMEOUT_MS);

// Control: ask for all paths at once in `replacedAt` (in-the-way.ts).
caseTest("T035", "a merge that adds a new folder reads no file fact below it", SHELL, async () => {
  const h = hostFor("ignored-loss-new-folder");
  const { repo } = copyWith(h, template(h), "*.log", [...Array.from({ length: 200 }, (_, i) => `new folder/in/${i}.txt`), "a.log"]);
  h.write(`${repo}/a.log`, "mine\n");
  let calls: Service["runner"]["fileFactCalls"] = [];
  expect(await reviewAndRun(repo, MERGING()(), () => {}, (service) => (calls = service.runner.fileFactCalls))).toBe("succeeded, counts 1");
  const asked = new Set(calls.flatMap((call) => call.files.map((file) => file.path.join("/"))));
  expect([...asked].filter((path) => path.startsWith("new folder") || path === "a.log").sort()).toEqual(["a.log", "new folder", "new folder/in"]);
}, TIMEOUT_MS);

// Controls: drop the `outsideCheck` of `mergeCheck` (in-the-way.ts), and the `changed` read there. The rows with a file must then lose it.
caseTest("T035", "a file at a skip-worktree path of a conflict refuses a merge and a pull", SHELL, async () => {
  const h = hostFor("ignored-loss-sparse-merge");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const action of ["merge", "pull, diverged"]) for (const there of [true, false]) for (const driver of [false, true]) {
    const { repo, git } = copyWith(h, from, "", ["f.txt"]);
    // The driver of the user leaves the conflict to Git. The review runs no driver, so it knows no conflict and says less.
    if (driver) for (const [key, value] of [["merge.x.driver", "cat %B >>%A; exit 1"], ["merge.default", "x"]] as const) git("config", key, value);
    if (action !== "merge") behind(git);
    h.write(`${repo}/f.txt`, "ours\n");
    git("commit", "-q", "-a", "-m", "ours");
    git("config", "core.sparseCheckout", "true");
    git("config", "sparse.expectFilesOutsideOfPatterns", "true");
    h.write(`${repo}/.git/info/sparse-checkout`, "/*\n!/f.txt\n");
    git("read-tree", "-mu", "HEAD");
    if (there) h.write(`${repo}/f.txt`, "mine\n");
    const said = await reviewAndRun(repo, ACTIONS[action]!.payload((rev) => git("rev-parse", "--verify", rev)), () => {}, (service, r) => driver && service.approveTrust(r.repositoryId));
    got[`${action}, ${there ? "file" : "no file"}, ${driver}`] = `${said}, ${h.read(`${repo}/f.txt`)?.toString() === "mine\n" ? "kept" : "of Git"}`;
  }
  expect(got).toEqual(
    Object.fromEntries(
      ["merge", "pull, diverged"].flatMap((action) => [
        [`${action}, file, false`, "refused f.txt, kept"],
        [`${action}, file, true`, "failed-with-effects, unchecked, of Git"],
        ...[false, true].map((driver) => [`${action}, no file, ${driver}`, "failed-with-effects, of Git"]),
      ]),
    ),
  );
}, TIMEOUT_MS);

// builtin/merge.c: these values turn a fast-forward into a real merge, which does not honor `--no-overwrite-ignore`. Git cannot list the folder `p/é`.
// Controls: drop `own` in `pullCheck` (sync-review.ts), and return true in `mergesWithOrt` (sync-parsers.ts).
caseTest("T035", "a configuration that asks for a real merge turns the guard off", SHELL, async () => {
  const h = hostFor("ignored-loss-config");
  const from = template(h);
  const got: Record<string, string> = {};
  const [asked, kept] = ["succeeded, unchecked, LOST", "failed, kept"];
  // The review expects a fast-forward, and `subtree` adds a merge commit.
  const added = "completed-with-effects, unchecked, LOST";
  const cases: [string, Record<string, string>, string][] = [
    ["merge", { "merge.ff": "false" }, asked],
    ["merge", { "pull.twohead": "subtree" }, added],
    ["merge", { "pull.twohead": "ort" }, kept],
    ["pull", { "merge.ff": "false" }, asked],
    ["pull", { "pull.ff": "false" }, asked],
    ["pull", { "branch.main.mergeoptions": "--no-ff" }, asked],
    ["pull", { "branch.main.mergeoptions": "--no-edit" }, FETCHED],
    ["pull", { "branch.main.mergeoptions": " --stat\t--no-commit  --signoff" }, FETCHED],
    ["pull", { "branch.main.mergeoptions": "--no-edit --no-ff" }, asked],
    // Git takes the quotes away. The service does not parse them.
    ["pull", { "branch.main.mergeoptions": "'--no-edit'" }, "succeeded, unchecked, LOST"],
    ["pull", { "pull.ff": "true", "branch.main.mergeoptions": "--no-ff" }, FETCHED],
    ["pull", { "pull.ff": "only", "branch.main.mergeoptions": "-s subtree" }, added],
  ];
  const key = (action: string, config: Record<string, string>) => `${action} ${JSON.stringify(config)}`;
  for (const [action, config] of cases) got[key(action, config)] = await outcomeOf(h, from, action, "accent", config);
  expect(got).toEqual(Object.fromEntries(cases.map(([action, config, said]) => [key(action, config), said])));
}, TIMEOUT_MS);

// `git merge-tree` gives no tree, so the review cannot count. Control: return `NONE_IGNORED` for a null tree in `mergeCheck` (in-the-way.ts).
caseTest("T035", "a merge of an unrelated history says that Arbareto could not check, and Git refuses it", SHELL, async () => {
  const h = hostFor("ignored-loss-unrelated");
  const { repo, git } = copyWith(h, template(h), "*.log", ["a.log"]);
  h.write(`${repo}/a.log`, "mine\n");
  git("update-ref", "refs/heads/target", git("commit-tree", "target^{tree}", "-m", "root"));
  expect(`${await reviewAndRun(repo, MERGING()(), () => {})}, ${h.read(`${repo}/a.log`)}`).toBe("failed, unchecked, mine\n");
}, TIMEOUT_MS);

caseTest("T035", "an upstream that moves after the question makes the pull stale", SHELL, async () => {
  const h = hostFor("ignored-loss-moved");
  const { repo, git } = copyWith(h, template(h), "*.log", ["a.log"]);
  h.write(`${repo}/a.log`, "mine\n");
  behind(git);
  const said = await reviewAndRun(repo, { action: "pull" }, () => void git("update-ref", "refs/remotes/origin/main", git("commit-tree", "target^{tree}", "-p", "target", "-m", "next")));
  expect(`${said}, ${h.read(`${repo}/a.log`)}`).toBe("failed STALE_REVIEW, counts 1, mine\n");
}, TIMEOUT_MS);

// The guard of the step for an ignored file that comes after the review: git-checkout(1) and git-merge(1) `--no-overwrite-ignore`.
caseTest("T035", "the guarded checkout refuses an ignored file in the way", SHELL, async () => {
  const h = hostFor("ignored-loss-guard");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const name of ["file", "lower", "upper", "inner"] as const) for (const guard of [true, false]) for (const form of ["branch", "track", "detach", "create", "merge", "squash", "pull", "pull --ff-only"] as const) {
    const { writes, local, rule } = KINDS[name];
    const { repo, git } = copyWith(h, from, rule, [writes]);
    h.write(`${repo}/${local}`, "mine\n");
    git("config", "remote.origin.url", "x");
    git("config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*");
    git("update-ref", "refs/remotes/origin/topic", "target");
    const [oid, ref] = [git("rev-parse", "target"), "refs/remotes/origin/topic"];
    const args = {
      branch: switchArgs("target", guard),
      track: trackArgs("topic", ref, guard),
      detach: detachArgs(oid, "sha1", guard),
      create: createSwitchArgs("topic", oid, "sha1", false, guard),
      merge: mergeArgs(ref, { result: "merge", noFastForward: false, noCommit: false, message: "m" }, guard),
      squash: mergeArgs(ref, { result: "squash" }, guard),
      pull: pullMergeArgs(ref, null, null, guard),
      "pull --ff-only": fastForwardArgs(ref, guard),
    }[form];
    const { exitCode } = h.run(repo, args, { env: INTEGRATE_ENV });
    got[`${name}, ${form}, ${guard}`] = `${exitCode}, ${h.read(`${repo}/${local}`) === null ? "LOST" : h.read(`${repo}/${local}`)!.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.keys(got).map((key) => [key, key.endsWith("true") ? "1, kept" : "0, LOST"])));
}, TIMEOUT_MS);

// The daily case: tracked folders with letters that are not ASCII, or with `~`, and nothing of the user in the way. Each action runs with no question and no refusal.
const DAILY = ["Документи", "Übung", "mein~1 Ordner", "NOTES~1"];
const daily = (folder: string, at: "main" | "target"): Record<string, string> => ({
  [`${folder}/changed.txt`]: at,
  [`${folder}/same.txt`]: "s",
  [`${folder}/вкладена/ä~1.txt`]: at,
  [`${folder}/${at === "main" ? "deleted" : "added"}.txt`]: "x",
  [`only ${at} ${folder}/sub/file.txt`]: "x",
  [`${folder}.txt`]: at,
});
caseTest("T035", "tracked folders with other letters or `~` need no question and no refusal", SHELL, async () => {
  const h = hostFor("ignored-loss-daily");
  const from = `${h.root}/daily`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", from]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, from, ["config", key, value]);
  const files = (at: "main" | "target") => Object.assign({}, ...DAILY.map((folder) => daily(folder, at))) as Record<string, string>;
  importStream(h, from, [fc({ mark: 1, message: "main\n", files: files("main") }), fc({ mark: 2, ref: "refs/heads/target", message: "target\n", files: files("target") })]);
  gitRun(h, from, ["update-ref", "refs/heads/target", gitOut(h, from, ["commit-tree", "target^{tree}", "-p", "main", "-m", "target"]).trim()]);
  gitRun(h, from, ["reset", "-q", "--hard", "main"]);
  h.write(`${from}/.git/info/exclude`, "*.log\n");
  // Files of the user in the same folders, at no path of the target. An ignored file stays from the last visit of the folder that only the target holds.
  for (const folder of DAILY) for (const path of [`${folder}/mine.log`, `${folder}/mine.txt`, `only main ${folder}/mine.log`, `only target ${folder}/mine.log`]) h.write(`${from}/${path}`, "mine\n");
  const got: Record<string, string> = {};
  for (const [action, { prepare, payload }] of Object.entries(ACTIONS)) {
    const repo = `${h.root}/copy-${++copies}`;
    h.copy(from, repo);
    refreshIndex(h, repo);
    const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
    prepare(git);
    const said = await reviewAndRun(repo, payload((rev) => git("rev-parse", "--verify", rev)), () => {});
    const kept = DAILY.every((folder) => [`${folder}/mine.log`, `${folder}/mine.txt`, `only main ${folder}/mine.log`, `only target ${folder}/mine.log`].every((path) => h.read(`${repo}/${path}`)?.toString() === "mine\n"));
    const target = files("target");
    const right = Object.entries(target).every(([path, text]) => h.read(`${repo}/${path}`)?.toString() === text) && Object.keys(files("main")).every((path) => path in target || h.read(`${repo}/${path}`) === null);
    got[action] = `${said}, ${kept ? "kept" : "LOST"}, ${right ? "files of the target" : "other files"}`;
  }
  expect(got).toEqual(Object.fromEntries(Object.keys(ACTIONS).map((action) => [action, "succeeded, kept, files of the target"])));
}, TIMEOUT_MS);

// Feature 015 FR-038. git-config(1) `merge.directoryRenames`: when one side renamed a folder, Git writes the files that the other side added in the new folder.
// `plain` is a `git stash apply` with no service: the files of the user that it replaces. The review counts these files.
// Control: let `writtenFiles` (stash.ts) return L1 always. The rows with `renamed` must then lose the file with no count.
caseTest("T035", "Apply and Pop count an ignored file in a folder that HEAD or the entry renamed", SHELL, async () => {
  const h = hostFor("ignored-loss-renamed");
  const from = `${h.root}/renamed`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", from]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, from, ["config", key, value]);
  const inside = (folder: string) => ({ [`${folder}/one.txt`]: "one\n1\n2\n3\n", [`${folder}/two.txt`]: "two\n1\n2\n3\n", [`${folder}/sub/three.txt`]: "three\n1\n2\n3\n" });
  const files = { "f.txt": "b\n" };
  const commit = (mark: number, name: string, all: Record<string, string>) => fc({ mark, ref: `refs/heads/${name}`, message: `${name}\n`, files: { ...files, ...all } });
  importStream(h, from, [
    commit(1, "main", inside("old")),
    commit(2, "added", { ...inside("old"), "old/extra.log": "entry\n" }),
    commit(3, "renamed", inside("new")),
    commit(4, "edited", { ...inside("old"), "old/one.txt": "changed\n1\n2\n3\n", "extra.log": "entry\n" }),
  ]);
  gitRun(h, from, ["reset", "-q", "--hard", "main"]);
  const got: Record<string, string> = {};
  const want: Record<string, string> = {};
  // The entry holds the tree `entry` on `main`, and HEAD holds the tree `head`.
  const cases = [["added", "renamed"], ["renamed", "added"], ["edited", "renamed"]] as const;
  for (const [entry, head] of cases) for (const config of ["", "true", "conflict", "false"]) for (const staged of config === "" ? [false, true] : [false]) for (const action of ["stash apply", "stash pop"]) {
    const git = (repo: string) => (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
    const make = () => {
      const repo = `${h.root}/copy-${++copies}`;
      h.copy(from, repo);
      refreshIndex(h, repo);
      const g = git(repo);
      if (config !== "") g("config", "merge.directoryRenames", config);
      const oid = (...parents: string[]) => g("commit-tree", `${entry}^{tree}`, ...parents.flatMap((p) => ["-p", p]), "-m", "stash");
      g("stash", "store", "-m", "stash", oid("main", g("commit-tree", "main^{tree}", "-p", "main", "-m", "index")));
      g("update-ref", "refs/heads/main", g("commit-tree", `${head}^{tree}`, "-p", "main", "-m", "head"));
      g("reset", "-q", "--hard");
      h.write(`${repo}/.git/info/exclude`, "*.log\n");
      h.write(`${repo}/new/extra.log`, "mine\n");
      h.write(`${repo}/other.log`, "mine\n");
      if (staged) {
        h.write(`${repo}/f.txt`, "staged\n");
        g("add", "f.txt");
      }
      return repo;
    };
    const kept = (repo: string) => (h.read(`${repo}/new/extra.log`)?.toString() === "mine\n" && h.read(`${repo}/other.log`)?.toString() === "mine\n" ? "kept" : "LOST");
    const key = `${entry} on ${head}, ${config === "" ? "unset" : config}${staged ? ", staged" : ""}, ${action}`;
    const alone = make();
    h.run(alone, ["stash", action === "stash apply" ? "apply" : "pop"], { env: INTEGRATE_ENV });
    const plain = kept(alone);
    const repo = make();
    const said = await reviewAndRun(repo, { ...ACTIONS[action]!.payload((rev) => git(repo)("rev-parse", "--verify", rev)), restoreIndex: false }, () => {});
    got[key] = `${said}, ${kept(repo)}`;
    // With the default and `conflict`, the move is a conflict, so the action stops.
    const stopped = config === "true" ? "succeeded" : "failed-with-effects";
    want[key] = staged && entry !== "edited" ? "refused dirty-tree, kept" : plain === "LOST" ? `${stopped}, counts 1, LOST` : "succeeded, kept";
    if (entry !== "edited" && config !== "false") expect({ key, plain }).toEqual({ key, plain: "LOST" });
  }
  expect(got).toEqual(want);
}, TIMEOUT_MS);

// Feature 010 FR-043 and FR-044 for a pick. Control: drop `undecided` in `pickWay` (commit-actions.ts). The row `later` must then lose the file with no word.
caseTest("T035", "a pick of two commits refuses or warns at a folder that Git cannot list, and other names of that kind give no question", SHELL, async () => {
  const h = hostFor("ignored-loss-pick");
  const from = template(h);
  const got: Record<string, string> = {};
  for (const [name, writes] of Object.entries({ first: ["Ä", "z.txt"], later: ["z.txt", "Ä"], daily: ["Документи/new.txt", "a~1/ö/new.txt"] })) {
    const repo = `${h.root}/copy-${++copies}`;
    h.copy(from, repo);
    refreshIndex(h, repo);
    const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
    for (const folder of ["Документи", "a~1/ö"]) for (const file of ["changed", "deleted"]) h.write(`${repo}/${folder}/${file}.txt`, "main\n");
    git("add", "-A");
    git("commit", "-q", "-m", "folders");
    git("checkout", "-q", "-b", "topic");
    for (const path of writes) {
      h.write(`${repo}/${path}`, "pick\n");
      if (name === "daily") {
        h.write(`${repo}/${path.replace("new", "changed")}`, "pick\n");
        rmSync(`${repo}/${path.replace("new", "deleted")}`);
      }
      git("add", "-A");
      git("commit", "-q", "-m", path);
    }
    git("checkout", "-q", "main");
    h.write(`${repo}/.git/info/exclude`, "*.log\n");
    const mine = name === "daily" ? "Документи/mine.log" : "ä/mine.log";
    h.write(`${repo}/${mine}`, "mine\n");
    const said = await reviewAndRun(repo, { action: "cherry-pick", commits: [git("rev-parse", "topic~1"), git("rev-parse", "topic")], mainline: null, recordOrigin: false }, () => {});
    got[name] = `${said}, ${h.read(`${repo}/${mine}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  }
  expect(got).toEqual({ first: "refused Ä, kept", later: "succeeded, unchecked, LOST", daily: "succeeded, kept" });
}, TIMEOUT_MS);
