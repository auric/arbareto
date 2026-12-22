// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 010 FR-043 and FR-044, feature 004 FR-011, feature 017 contract Δ4: no action deletes a file of the user with no word.
// Each case puts local files where the action, or a commit that Git applies later, writes a file. The review refuses or counts them, or Git keeps them.
// Control: give `folders: []` from `sortFacts`; the refusal cases must fail.

import { expect } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { fc, gitOut, gitRun, importStream, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, native, refreshIndex, register, reviewSync, sendSync, TIMEOUT_MS, withSync } from "./sync-harness";

for (const module of ["switch", "switch-check", "stash", "commit-actions", "sync-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
// `case`: a folder in another case replaces a tracked file. `excluded`: the ignore rule names the folder and not its files. `repository`: the same, with a nested repository.
type Kind = "untracked" | "ignored" | "excluded" | "repository" | "submodule" | "case";
const FILES: Record<Kind, string> = { untracked: "d/mine.txt", ignored: "d/mine.log", excluded: "d/mine.txt", repository: "d/inner/mine.txt", submodule: "d/sub/s.txt", case: "KEEP.txt/mine.txt" };

// `target` writes the file `D`, or the file `d` in place of the folder of the submodule. `late` does so after a commit that conflicts, `two` after a clean commit.
// `gone` undoes `target` in a commit that conflicts with `top`.
function template(h: GitHost, submodule: boolean): string {
  const sub = `${h.root}/sub`;
  const repo = `${h.root}/repo-${submodule}`;
  const init = (path: string) => {
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", path]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, path, ["config", key, value]);
  };
  // git-fast-import(1): file commands before the blank line that ends the commit.
  const plus = (commit: Buffer, ...lines: string[]) => Buffer.concat([commit.subarray(0, -1), Buffer.from(lines.map((line) => `${line}\n`).join("")), Buffer.from("\n")]);
  let link = "";
  if (submodule) {
    init(sub);
    importStream(h, sub, [fc({ mark: 1, message: "sub\n", files: { "s.txt": "s\n" } })]);
    link = `M 160000 ${gitOut(h, sub, ["rev-parse", "main"]).trim()} d/sub`;
  }
  init(repo);
  const write = (commit: Parameters<typeof fc>[0]) => (submodule ? plus(fc(commit), "D d", "M 100644 inline d", "data 5", "file") : fc({ ...commit, files: { ...commit.files, D: "file\n" } }));
  const undo = (commit: Parameters<typeof fc>[0]) => (submodule ? plus(fc(commit), "D d", link) : plus(fc(commit), "D D"));
  const base = fc({ mark: 1, message: "base\n", files: { "f.txt": "b\n", "keep.txt": "k\n", ...(submodule ? { ".gitmodules": `[submodule "sub"]\n\tpath = d/sub\n\turl = ${sub}\n` } : {}) } });
  importStream(h, repo, [
    submodule ? plus(base, link) : base,
    fc({ mark: 2, message: "main\n", from: 1, files: { "f.txt": "m\n" } }),
    write({ mark: 3, ref: "refs/heads/target", message: "target\n", from: 2 }),
    fc({ mark: 4, ref: "refs/heads/late", message: "conflict\n", from: 1, files: { "f.txt": "s\n" } }),
    write({ mark: 5, ref: "refs/heads/late", message: "late\n", from: 4 }),
    fc({ mark: 6, ref: "refs/heads/top", message: "top\n", from: 3, files: { "f.txt": "t\n" } }),
    undo({ mark: 7, ref: "refs/heads/gone", message: "undo\n", from: 3, files: { "f.txt": "s\n" } }),
    fc({ mark: 8, ref: "refs/heads/gone", message: "z\n", from: 7, files: { "z.txt": "z\n" } }),
    fc({ mark: 9, ref: "refs/heads/two", message: "y\n", from: 2, files: { "y.txt": "y\n" } }),
    write({ mark: 10, ref: "refs/heads/two", message: "two\n", from: 9 }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  if (submodule) gitRun(h, repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"]);
  return repo;
}

type Sync = "skip" | "continue" | "abort";
interface Action {
  prepare(git: (...args: string[]) => void, oid: (rev: string) => string): void;
  payload: ((oid: (rev: string) => string) => object) | Sync;
}
const stop = (from: string, args: string[]) => (git: (...a: string[]) => void) => (git("checkout", "-q", "-f", from), git(...args));
const nothing = () => {};
// `git stash push` rolls the working files back to HEAD, so HEAD is `target`, and the index and the files are those of `main`.
const headOnly = (git: (...a: string[]) => void) => git("symbolic-ref", "HEAD", "refs/heads/target");
const stashed = (git: (...a: string[]) => void, oid: (rev: string) => string) => {
  const commit = (...parents: string[]) => oid(`:commit ${["commit-tree", "target^{tree}", ...parents.flatMap((p) => ["-p", p]), "-m", "stash"].join(" ")}`);
  git("stash", "store", "-m", "stash", commit(oid("main"), commit(oid("main"))));
};
const PICK = (...commits: string[]) => (oid: (rev: string) => string) => ({ action: "cherry-pick", commits: commits.map(oid), mainline: null, recordOrigin: false });
const ACTIONS: Record<string, Action> = {
  reset: { prepare: nothing, payload: (oid) => ({ action: "reset", target: oid("target"), mode: "hard" }) },
  switch: { prepare: nothing, payload: () => ({ action: "switch", target: { ref: "refs/heads/target" }, choice: "discard" }) },
  checkout: { prepare: nothing, payload: (oid) => ({ action: "switch", target: { detach: oid("target") }, choice: "discard" }) },
  "stash push": { prepare: headOnly, payload: () => ({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false }) },
  "stash apply": { prepare: stashed, payload: (oid) => ({ action: "stash-apply", stash: oid("refs/stash"), restoreIndex: false }) },
  "stash pop": { prepare: stashed, payload: (oid) => ({ action: "stash-pop", stash: oid("refs/stash"), restoreIndex: false }) },
  pick: { prepare: nothing, payload: PICK("target") },
  "pick, first of two": { prepare: nothing, payload: PICK("target", "top") },
  "pick, second of two": { prepare: nothing, payload: PICK("two~1", "two") },
  revert: { prepare: (git) => git("checkout", "-q", "-B", "undo", "gone~1"), payload: (oid) => ({ action: "revert-commit", commit: oid("gone~1"), mainline: null }) },
  "pick, Skip": { prepare: stop("top", ["cherry-pick", "target..gone"]), payload: "skip" },
  "pick, Abort": { prepare: stop("top", ["cherry-pick", "target..gone"]), payload: "abort" },
  "pick, Skip before the commit": { prepare: stop("main", ["cherry-pick", "main..late"]), payload: "skip" },
  "pick, Continue before the commit": { prepare: stop("main", ["cherry-pick", "main..late"]), payload: "continue" },
  "rebase, Skip": { prepare: stop("gone", ["rebase", "top"]), payload: "skip" },
  "rebase, Abort": { prepare: stop("late", ["rebase", "main"]), payload: "abort" },
  "rebase, Skip before the commit": { prepare: stop("late", ["rebase", "main"]), payload: "skip" },
  "rebase, Continue before the commit": { prepare: stop("late", ["rebase", "main"]), payload: "continue" },
};

let copies = 0;
async function outcomeOf(h: GitHost, from: string, name: string, kind: Kind): Promise<string> {
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => void gitRun(h, repo, args, { allowExit: [0, 1], env: INTEGRATE_ENV });
  const oid = (rev: string) => gitOut(h, repo, rev.startsWith(":commit ") ? rev.slice(8).split(" ") : ["rev-parse", "--verify", rev]).trim();
  const { prepare, payload } = ACTIONS[name]!;
  prepare(git, oid);
  if (kind === "submodule") gitRun(h, repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"], { allowExit: [0, 1] });
  if (kind === "ignored" || kind === "excluded" || kind === "repository") h.write(`${repo}/.git/info/exclude`, kind === "ignored" ? "*.log\n" : "d/\n");
  if (kind === "case") rmSync(native(`${repo}/keep.txt`));
  mkdirSync(native(`${repo}/${FILES[kind].slice(0, FILES[kind].lastIndexOf("/"))}`), { recursive: true });
  if (kind === "repository") gitRun(h, repo, ["init", "-q", "d/inner"]);
  h.write(`${repo}/${FILES[kind]}`, "mine\n");
  if (payload === "continue") {
    h.write(`${repo}/f.txt`, "resolved\n");
    git("add", "--", "f.txt");
  }
  let said = "";
  await withSync(`loss-${copies}`, async (service: Service) => {
    const r: RegistrationResult = await register(service, repo);
    const context = { repositoryId: r.repositoryId, repositoryGeneration: r.generation };
    type Review = { plan?: { ignoredReplaced?: number; laterUnchecked?: true }; reason?: string; paths?: string[]; workbenchToken: string; syncReviewToken: string };
    const review = typeof payload === "string" ? await reviewSync(service, r, { action: payload }) : await service.request<Review>("reviewWorkbench", payload(oid), context);
    const result = review.result as unknown as Review;
    if (review.state !== "succeeded") {
      said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
      return;
    }
    const { ignoredReplaced, laterUnchecked } = result.plan ?? {};
    const id = typeof payload === "string" ? sendSync(service, r, result.syncReviewToken) : service.send("runWorkbench", { workbenchToken: result.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    const run = await service.response(id);
    said = `${run.state}${ignoredReplaced ? `, counts ${ignoredReplaced}` : ""}${laterUnchecked ? ", unchecked" : ""}`;
  });
  return `${said}, ${h.read(`${repo}/${FILES[kind]}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
}

const REFUSED = { untracked: "refused D, kept", ignored: "refused D, kept", submodule: "refused d, kept", case: "refused keep.txt, kept" };
// The review finds the repository, and it counts a file that only the rule for the folder ignores.
const STEP = { ...REFUSED, excluded: "succeeded, counts 1, LOST", repository: "refused d/inner, kept" };
// Git stops at the commit and keeps the untracked file.
const LATER = { ...STEP, untracked: "failed-with-effects, kept", ignored: "succeeded, counts 1, LOST", submodule: "refused d/sub, kept" };
// `reset --merge` keeps a changed file that the index holds as HEAD does.
const KEPT = { case: "succeeded, kept" };
const DIRTY = { case: "refused dirty-tree, kept" };
// The shared check does not see the row `excluded` of Reset, Switch, and Stash changes. Git replaces an ignored file, and a submodule, at an Apply or a Pop. These known limits have no row.
const GROUPS: Record<string, Record<string, Partial<Record<Kind, string>>>> = {
  "Hard reset, Switch, and Stash refuse a folder in the way": {
    reset: REFUSED,
    switch: REFUSED,
    checkout: REFUSED,
    "stash push": REFUSED,
    "stash apply": { untracked: "failed, kept", case: "succeeded, kept" },
    "stash pop": { untracked: "failed, kept", case: "succeeded, kept" },
  },
  "a pick and a revert": {
    pick: { ...STEP, ...DIRTY },
    "pick, first of two": { ...STEP, ...DIRTY },
    "pick, second of two": { ...LATER, ...DIRTY },
    revert: { ...STEP, ...DIRTY },
  },
  "Skip, Continue, and Abort of a pick": {
    "pick, Skip": { ...STEP, ...KEPT },
    "pick, Abort": { ...STEP, ...KEPT },
    "pick, Skip before the commit": { ...LATER, ...KEPT },
    "pick, Continue before the commit": { ...LATER, ...KEPT },
  },
  "Skip, Continue, and Abort of a rebase": {
    "rebase, Skip": STEP,
    "rebase, Abort": STEP,
    "rebase, Skip before the commit": LATER,
    "rebase, Continue before the commit": { ...LATER, case: "refused unstaged-changes, kept" },
  },
};

for (const [group, actions] of Object.entries(GROUPS)) {
  caseTest("T035", `no file of the user goes with no word: ${group}`, SHELL, async () => {
    const h = hostFor("loss");
    const [folder, sub] = [template(h, false), template(h, true)];
    const got: typeof actions = {};
    for (const [name, kinds] of Object.entries(actions)) {
      got[name] = {};
      for (const kind of Object.keys(kinds) as Kind[]) got[name][kind] = await outcomeOf(h, kind === "submodule" ? sub : folder, name, kind);
    }
    expect(got).toEqual(actions);
  }, TIMEOUT_MS);
}
