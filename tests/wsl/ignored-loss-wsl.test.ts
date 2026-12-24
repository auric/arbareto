// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 FR-011 and FR-022, feature 003 FR-027, feature 010 FR-044, feature 015 FR-038: the ignored files that Git replaces, in a WSL repository. `Local: WSL`, alone.
// `tests/git/ignored-loss.test.ts` holds the full matrix. The oracle is the distro Git's own command on a `cp -a` copy.
// Controls in in-the-way.ts: always return `NONE_IGNORED` from `ignoredOf`, and each loss row must fail. Give `NONE_IGNORED` a count of 1, and each quiet row must fail.
// Control of the last case: use the `NATIVE` rules in `computedTree` (sync-review.ts).

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { outcome, readOk, SUCCEEDED } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service } from "../git/service-harness";
import { ANY_EXIT, sendSync } from "../git/sync-harness";
import { hostOf, open, request, RESPONSE_MS, runToken, shapeState, switchTo, token, useWorkbenchWsl, W, WITH_EFFECTS, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["in-the-way", "switch", "stash", "commit-actions", "merge-rebase", "sync-review", "sync-integrate", "sync-parsers"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./ignored-loss-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const MINE = "mine\n";
type Git = (...args: string[]) => string;
const MERGE = { action: "merge", ref: "refs/heads/target", result: "merge", noFastForward: false, noCommit: false, message: null };

let builds = 0;
// `target` is one commit after `main`, and it adds `a.log`. Each `*.log` file is ignored.
function build(w: WslHost): { h: GitHost; repo: string; git: Git } {
  const h = hostOf(w);
  const repo = `${h.root}/ignored-${++builds}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "f.txt": "b\n", "keep.txt": "k\n" } }),
    fc({ mark: 2, ref: "refs/heads/target", message: "target\n", from: 1, files: { "a.log": "k\n" } }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  h.write(`${repo}/.git/info/exclude`, "*.log\n");
  return { h, repo, git: (...args) => gitOut(h, repo, args).trim() };
}
function copyOf(h: GitHost, repo: string): string {
  const to = `${repo}-oracle`;
  h.copy(repo, to);
  gitRun(h, to, ["update-index", "-q", "--refresh"], { allowExit: ANY_EXIT });
  return to;
}

async function sync(s: Service, r: RegistrationResult, action: string) {
  const generation = (await readOk(s, r.repositoryId)).generation;
  const reviewed = await request<{ syncReviewToken?: string; plan?: { ignoredReplaced?: number } }>(s, "reviewSync", { action }, { repositoryId: r.repositoryId, repositoryGeneration: generation });
  expect({ action, ...outcome(reviewed) }).toEqual({ action, ...SUCCEEDED });
  const done = await s.response<{ integration?: { state: string } }>(sendSync(s, { ...r, generation }, reviewed.result!.syncReviewToken!), RESPONSE_MS);
  return { ...outcome(done), integration: done.result?.integration?.state, counts: reviewed.result!.plan?.ignoredReplaced ?? 0 };
}
// The count of the review that asks, and the end of the run.
async function reviewAndRun(s: Service, r: RegistrationResult, payload: { action: string }) {
  if (payload.action === "pull") {
    // A pull stops after its fetch when Git would replace a file. Then the review of `integrate` asks.
    let { integration, ...end } = await sync(s, r, "pull");
    if (integration === "review-required") ({ integration, ...end } = await sync(s, r, "integrate"));
    return end;
  }
  const rv = await token(s, r, payload);
  return { ...outcome(await runToken(s, r, rv.workbenchToken)), counts: (rv.plan as { ignoredReplaced?: number }).ignoredReplaced ?? 0 };
}

// `own`: the commands of the user in the distro.
const ACTIONS: Record<string, { prepare?: (git: Git, h: GitHost, repo: string) => void; payload: (git: Git) => { action: string }; own: string[][] }> = {
  Pull: {
    // The remote branch has the target, and the last fetch saw `main`.
    prepare: (git, _, repo) => {
      const url = `${repo}/.git/up`;
      git("init", "-q", "--bare", "-b", "main", url);
      git("push", "-q", url, "target:refs/heads/main");
      for (const [key, value] of [["remote.origin.url", url], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]] as const) git("config", key, value);
      git("update-ref", "refs/remotes/origin/main", "main");
      git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    },
    payload: () => ({ action: "pull" }),
    own: [["pull", "-q", "--ff-only"]],
  },
  Merge: { payload: () => MERGE, own: [["merge", "-q", "target"]] },
  Switch: { payload: () => switchTo("keep"), own: [["checkout", "-q", "target", "--"]] },
  "Switch with stash": {
    prepare: (_, h, repo) => h.write(`${repo}/f.txt`, "changed\n"),
    payload: () => switchTo("stash"),
    own: [["stash", "push", "-q"], ["checkout", "-q", "target", "--"], ["stash", "pop", "-q"]],
  },
  "Cherry-pick": { payload: (git) => ({ action: "cherry-pick", commits: [git("rev-parse", "target")], mainline: null, recordOrigin: false }), own: [["cherry-pick", "target"]] },
  Revert: {
    prepare: (git) => {
      git("merge", "-q", "--ff-only", "target");
      git("rm", "-q", "a.log");
      git("commit", "-q", "-m", "no log");
    },
    payload: (git) => ({ action: "revert-commit", commit: git("rev-parse", "HEAD"), mainline: null }),
    own: [["revert", "--no-edit", "HEAD"]],
  },
  "Stash apply": {
    prepare: (git) => {
      const index = git("commit-tree", "main^{tree}", "-p", "main", "-m", "index");
      git("stash", "store", "-m", "stash", git("commit-tree", "target^{tree}", "-p", "main", "-p", index, "-m", "stash"));
    },
    payload: (git) => ({ action: "stash-apply", stash: git("rev-parse", "refs/stash"), restoreIndex: false }),
    own: [["stash", "apply", "-q"]],
  },
};

describe("an ignored file of a WSL repository", () => {
  for (const [action, { prepare, payload, own }] of Object.entries(ACTIONS)) {
    // The distro file system keeps `A.log` and `a.log` apart, so Git does not replace `A.log`.
    for (const [row, local, counts, after] of [["Git replaces it, so the review counts it", "a.log", 1, "k\n"], ["Git keeps it, so the review is quiet", "A.log", 0, MINE]] as const) {
      W(`${action}: ${row}`, async (w) => {
        const { h, repo, git } = build(w);
        prepare?.(git, h, repo);
        h.write(`${repo}/${local}`, MINE);
        const oracle = copyOf(h, repo);
        await withWsl(w, `ignored-loss-${builds}`, async (s) => {
          const r = await open(s, w, repo);
          expect(await reviewAndRun(s, r, payload(git))).toEqual({ ...SUCCEEDED, counts });
        });
        for (const args of own) gitRun(h, oracle, args);
        expect(h.read(`${oracle}/${local}`)!.toString()).toBe(after);
        expect(shapeState({ w, h, dir: repo })).toEqual(shapeState({ w, h, dir: oracle }));
      });
    }
  }

  // git-config(1) `core.attributesFile`: a relative path starts at the worktree top. The `-diff` rule makes the moved file a rename for Git.
  W("core.attributesFile = C:/x is a relative path in the distro, so the review of a merge reads its rules", async (w) => {
    const { h, repo, git } = build(w);
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join("");
    h.write(`${repo}/a.log`, lines);
    git("add", "-f", "a.log");
    git("commit", "-q", "-m", "log");
    git("checkout", "-q", "-B", "target");
    h.write(`${repo}/a.log`, `${lines}more\n`);
    git("commit", "-q", "-a", "-m", "theirs");
    git("checkout", "-q", "main");
    git("rm", "-q", "a.log");
    h.write(`${repo}/new.log`, lines.replaceAll("\n", "\r\n"));
    git("add", "-f", "new.log");
    git("commit", "-q", "-m", "ours");
    git("config", "merge.x.driver", "exit 0");
    git("config", "core.attributesFile", "C:/x");
    h.write(`${repo}/C:/x`, "*.log -diff\n");
    h.write(`${repo}/a.log`, MINE);
    const oracle = copyOf(h, repo);
    await withWsl(w, "ignored-loss-attributes", async (s) => {
      const r = await open(s, w, repo);
      expect((await request(s, "approveTrust", { action: "merge" }, { repositoryId: r.repositoryId })).state).toBe("succeeded");
      expect(await reviewAndRun(s, r, MERGE)).toEqual({ ...WITH_EFFECTS, counts: 1 });
    });
    gitRun(h, oracle, ["merge", "-q", "--no-edit", "target"], { allowExit: [1] });
    for (const dir of [repo, oracle]) expect(h.read(`${dir}/a.log`)?.toString()).not.toBe(MINE);
  });
});
