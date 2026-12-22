// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 FR-014 and FR-038, feature 010 FR-043 and FR-044, feature 004 FR-011: no ignored file and no submodule of the user goes with no word.
// Each case puts a local file where the target commit, or the stash entry, writes a file. The review counts it or refuses, or Git keeps it.
// Control: list the folders in `replacedAt` (switch.ts) without `icase`. The rows `upper`, `repository`, and `ignored submodule` must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { fc, gitOut, gitRun, importStream, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, refreshIndex, register, TIMEOUT_MS, withSync } from "./sync-harness";

for (const module of ["switch", "switch-check", "stash", "commit-actions"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;

// `writes`: the file of the target. `local`: the file of the user. `rule`: the line of `.git/info/exclude`. `drops`: index paths that the target does not hold.
type Kind = { writes: string; local: string; rule: string; drops?: string[] };
const KINDS = {
  file: { writes: "a.log", local: "a.log", rule: "*.log" },
  lower: { writes: "d", local: "d/mine.txt", rule: "d/" },
  // Without case in the file system, the folder `d` is in the way of the file `D`.
  upper: { writes: "D", local: "d/mine.txt", rule: "d/" },
  deep: { writes: "P/D", local: "p/d/mine.txt", rule: "p/" },
  // Git folds only ASCII letters, and Windows folds each letter.
  accent: { writes: "p/É", local: "p/é/mine.txt", rule: "p/" },
  umlaut: { writes: "Ä", local: "ä/mine.txt", rule: "ä/" },
  // Nothing is at the path, so nothing warns.
  "accent alone": { writes: "p/É", local: "p/mine.txt", rule: "p/" },
  "same accent": { writes: "p/é", local: "p/é/mine.txt", rule: "p/" },
  // Only the rule for the file matches, so Git sees the folder as untracked and the file as replaceable.
  inner: { writes: "d", local: "d/mine.log", rule: "*.log" },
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
  "switch, discard": { prepare: nothing, payload: switchTo("discard") },
  "switch, stash": { prepare: nothing, payload: switchTo("stash") },
  // `git stash push` rolls the working files back to HEAD, so HEAD is `target`, and the index and the files are those of `main`.
  "stash push": { prepare: (git) => git("symbolic-ref", "HEAD", "refs/heads/target"), payload: () => ({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false }) },
  "stash apply": { prepare: stashed, payload: (oid) => ({ action: "stash-apply", stash: oid("refs/stash"), restoreIndex: false }) },
  "stash pop": { prepare: stashed, payload: (oid) => ({ action: "stash-pop", stash: oid("refs/stash"), restoreIndex: true }) },
  "stash branch": { prepare: stashed, payload: (oid) => ({ action: "stash-branch", stash: oid("refs/stash"), name: "topic" }) },
};

let copies = 0;
async function outcomeOf(h: GitHost, from: string, action: string, name: Name): Promise<string> {
  const { writes, local, rule, drops = [] }: Kind = KINDS[name];
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => gitOut(h, repo, args, { env: INTEGRATE_ENV }).trim();
  const staged = (...args: string[]) => gitOut(h, repo, ["-c", "core.ignoreCase=false", ...args], { env: { GIT_INDEX_FILE: ".git/target-index" } }).trim();
  staged("read-tree", "main");
  for (const path of drops) staged("update-index", "--force-remove", "--", path);
  staged("update-index", "--add", "--cacheinfo", `100644,${git("rev-parse", "main:keep.txt")},${writes}`);
  git("branch", "target", staged("commit-tree", staged("write-tree"), "-p", "main", "-m", "target"));
  if (name === "untrackedByUser") {
    git("rm", "-q", "--cached", "f.txt");
    git("commit", "-q", "-m", "untrack");
  }
  h.write(`${repo}/.git/info/exclude`, `${rule}\n`);
  if (name === "repository") gitRun(h, repo, ["init", "-q", "d/inner"]);
  h.write(`${repo}/${local}`, "mine\n");
  const { prepare, payload } = ACTIONS[action]!;
  prepare(git);
  let said = "";
  await withSync(`ignored-loss-${copies}`, async (service: Service) => {
    const r: RegistrationResult = await register(service, repo);
    type Review = { plan?: { ignoredReplaced?: number }; reason?: string; paths?: string[]; workbenchToken: string };
    const review = await service.request<Review>("reviewWorkbench", payload((rev) => git("rev-parse", "--verify", rev)), { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    const result = review.result as unknown as Review;
    if (review.state !== "succeeded") {
      said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
      return;
    }
    const run = await service.response(service.send("runWorkbench", { workbenchToken: result.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    said = `${run.state}${result.plan?.ignoredReplaced ? `, counts ${result.plan.ignoredReplaced}` : ""}`;
  });
  return `${said}, ${h.read(`${repo}/${local}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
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
} satisfies Partial<Record<Name, string>>;
// The strict check refuses each folder and each file that no rule names.
const STRICT = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "refused d, kept", submodule: "refused lib, kept", "at submodule": "refused lib/sub, kept", untracked: "refused d, kept", "upper untracked": "refused D, kept" };
// Git refuses an untracked file itself, so the review only counts the ignored files and refuses the repositories.
const MERGE = { ...FOLDERS, file: "succeeded, counts 1, LOST", inner: "succeeded, counts 1, LOST", submodule: "refused lib/sub, kept", "at submodule": "refused lib/sub, kept", untracked: "failed, kept", "upper untracked": "failed, kept", twin: "succeeded, kept" };
const EXPECTED: Record<string, Partial<Record<Name, string>>> = {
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
