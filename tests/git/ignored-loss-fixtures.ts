// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov
// The repositories, the actions, and the outcomes of the `ignored-loss*.test.ts` files.
// Each case puts a local file where the target commit, or the stash entry, writes a file. The review counts it or refuses, or Git keeps it.
// Control: list the folders in `replacedAt` (in-the-way.ts) without `icase`. The rows `upper`, `repository`, and `ignored submodule` must fail.

import { expect } from "bun:test";
import { mkdirSync, renameSync } from "node:fs";
import { fc, gitOut, gitRun, importStream, nativeEnv, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, native, refreshIndex, register, reviewSync, sendSync, TIMEOUT_MS, withSync } from "./sync-harness";

export const SHELL = ["shell-double"] as const;

// `writes`: the file of the target. `local`: the file of the user, with `bytes`. `rule`: the line of `.git/info/exclude`. `drops`: index paths that the target does not hold.
// `moves`: the place of the submodule in `main`. `tracks`: a tracked file that `main` also holds. `folder`: an empty folder. `repository`: a nested repository.
type Kind = { writes: string; local: string; rule: string; drops?: string[]; bytes?: string; tracks?: string; moves?: string; folder?: string; repository?: string };
export const KINDS = {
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

export function template(h: GitHost): string {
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
export const nothing: Prepare = () => {};
const stashed: Prepare = (git) => {
  const commit = (...parents: string[]) => git("commit-tree", "target^{tree}", ...parents.flatMap((p) => ["-p", p]), "-m", "stash");
  git("stash", "store", "-m", "stash", commit("main", git("commit-tree", "main^{tree}", "-p", "main", "-m", "index")));
};
// A commit of its own makes a fast-forward impossible.
export const diverged: Prepare = (git) => git("commit", "-q", "--allow-empty", "-m", "own");
// The remote branch has the target, and the last fetch saw `main`.
export const behind: Prepare = (git) => {
  const url = `${git("rev-parse", "--show-toplevel")}/.git/up`;
  git("init", "-q", "--bare", "-b", "main", url);
  git("push", "-q", url, "target:refs/heads/main");
  for (const [key, value] of [["remote.origin.url", url], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]] as const) git("config", key, value);
  git("update-ref", "refs/remotes/origin/main", "main");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
};
export const MERGING = (fields: object = {}) => () => ({ action: "merge", ref: "refs/heads/target", result: "merge", noFastForward: false, noCommit: false, message: null, ...fields });
export const switchTo = (choice: string) => () => ({ action: "switch", target: { ref: "refs/heads/target" }, choice });
// `payload` of a pull is a `reviewSync` payload.
export const ACTIONS: Record<string, { prepare: Prepare; payload: (oid: Oid) => object }> = {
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

export type Review = { plan?: { ignoredReplaced?: number; laterUnchecked?: true }; reason?: string; paths?: string[]; workbenchToken: string };
export const words = (plan: Review["plan"]) => `${plan?.ignoredReplaced ? `, counts ${plan.ignoredReplaced}` : ""}${plan?.laterUnchecked ? ", unchecked" : ""}`;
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
export async function reviewAndRun(repo: string, payload: object, between: () => void, prepare: (service: Service, r: RegistrationResult) => unknown = () => {}, environment: Record<string, string> = {}): Promise<string> {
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

export let copies = 0;
export const copyPath = (h: GitHost): string => `${h.root}/copy-${++copies}`;
// The repository of a kind before the action, built once for each template.
const kinds = new Map<string, string>();
function kindOf(h: GitHost, from: string, name: Name): string {
  const built = kinds.get(`${from} ${name}`);
  if (built !== undefined) return built;
  const { writes, local, rule, drops = [], bytes = "mine\n", tracks, moves, folder, repository }: Kind = KINDS[name];
  const repo = copyPath(h);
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
  kinds.set(`${from} ${name}`, repo);
  return repo;
}

export async function outcomeOf(h: GitHost, from: string, action: string, name: Name, config: Record<string, string> = {}): Promise<string> {
  const { local, bytes = "mine\n" }: Kind = KINDS[name];
  const repo = copyPath(h);
  h.copy(kindOf(h, from, name), repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  const { prepare, payload } = ACTIONS[action]!;
  prepare(git);
  for (const [key, value] of Object.entries(config)) git("config", key, value);
  const said = await reviewAndRun(repo, payload((rev) => git("rev-parse", "--verify", rev)), () => {});
  return `${said}, ${h.read(`${repo}/${local}`)?.toString() === bytes ? "kept" : "LOST"}`;
}

// Git replaces the file, so the review counts it. It refuses a repository, and a folder that Git cannot list.
export const FOLDERS = {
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
export const STRICT = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "refused d, kept", submodule: "refused lib, kept", "at submodule": "refused lib/sub, kept", untracked: "refused d, kept", "upper untracked": "refused D, kept" };
// Git refuses an untracked file itself, so the review only counts the ignored files and refuses the repositories.
const MERGE = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "succeeded, counts 1, LOST", submodule: "refused lib/sub, kept", "at submodule": "refused lib/sub, kept", untracked: "failed, kept", "upper untracked": "failed, kept", twin: "succeeded, kept" };
// Git keeps every file at a folder that it cannot list, because the step runs with `--no-overwrite-ignore`.
export const GUARDED = { ...MERGE, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST", accent: "failed, kept", umlaut: "failed, kept", "tracked umlaut": "failed, kept", "repository umlaut": "failed, kept", "clean umlaut": "succeeded, kept", "empty umlaut": "succeeded, kept", "submodule umlaut": "failed, kept" };
// The step has no such option, so the review asks. Git itself refuses a folder that a rule ignores.
export const ASKED = { ...GUARDED, accent: "succeeded, unchecked, LOST", umlaut: "failed, unchecked, kept", "tracked umlaut": "succeeded, unchecked, LOST", "repository umlaut": "failed, unchecked, kept", "clean umlaut": "succeeded, unchecked, kept", "empty umlaut": "succeeded, unchecked, kept", "submodule umlaut": "failed, unchecked, kept" };
// Feature 003 data-model §8: the fetch of the pull changed a ref.
export const FETCHED = "failed-with-effects, kept";
export const PULLED = { untracked: FETCHED, "upper untracked": FETCHED };
export const GUARDED_PULL = { ...GUARDED, ...PULLED, accent: FETCHED, umlaut: FETCHED, "tracked umlaut": FETCHED, "repository umlaut": FETCHED, "submodule umlaut": FETCHED };

// A template that several cases of a file share. The first case builds it.
export const hostWith = (name: string, build: (h: GitHost) => string) => {
  let built: { h: GitHost; from: string } | null = null;
  return () => {
    if (built !== null) return built;
    const h = hostFor(name);
    return (built = { h, from: build(h) });
  };
};

// One case for each action and kind. The cases of a file share the repositories of the kinds.
export function outcomeCases(table: Record<string, Partial<Record<Name, string>>>): void {
  const shared = hostWith("ignored-loss", template);
  for (const [action, expected] of Object.entries(table)) for (const [name, said] of Object.entries(expected) as [Name, string][]) {
    caseTest("T035", `no ignored file and no submodule goes with no word: ${action}: ${name}`, SHELL, async () => {
      const { h, from } = shared();
      expect(await outcomeOf(h, from, action, name)).toBe(said);
    }, TIMEOUT_MS);
  }
}

// A copy of the template at `main` with the branch `target`, which also holds `paths`.
export function copyWith(h: GitHost, from: string, rule: string, paths: readonly string[]): { repo: string; git: (...args: string[]) => string } {
  const repo = copyPath(h);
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
