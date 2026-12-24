// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T043: the actions of stories 1 to 6 through the distro Git (spec User Story 7). `Local: WSL`, alone.
// The oracle is the distro Git's own command on a `cp -a` copy of the work clone and its bare remote. The Windows files hold the refusals.
// Controls: send one commit in `cherryPickArgs`, another ref in each other step, and `--quit` for Abort. The hook rows need an open trust gate (trust.ts).

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { outcome, readOk, SUCCEEDED } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, refMap, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service } from "../git/service-harness";
import { ANY_EXIT, sendSync } from "../git/sync-harness";
import { hostOf, open, request, RESPONSE_MS, review, reviewRun, shapeState, useWorkbenchWsl, W, WITH_EFFECTS, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["tag-ops", "tag-sync", "merged-branches", "upstream", "commit-actions", "sync", "sync-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./tags-branches-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

interface World {
  w: WslHost;
  h: GitHost;
  root: string;
}
const workOf = (root: string) => `${root}/work`;
const remoteOf = (root: string) => `${root}/origin.git`;
const git = (x: World, args: string[]) => gitOut(x.h, workOf(x.root), args).trim();

let builds = 0;
// `main` holds `base` and `own`. `origin/feature` holds `base`, `f1`, `f2`, and `f3`. `f1` conflicts with `own`.
// The clone holds the merged branches `m1` (with an upstream) and `m2`, the annotated tag `vA`, and the tag `v1`, which the remote also holds.
function world(w: WslHost): World {
  const h = hostOf(w);
  const x = { w, h, root: `${h.root}/t043-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", "--", remoteOf(x.root)]);
  importStream(h, remoteOf(x.root), [
    fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n" } }),
    fc({ mark: 2, message: "own\n", from: 1, files: { "a.txt": "own\n" } }),
    fc({ mark: 3, ref: "refs/heads/feature", message: "f1\n", from: 1, files: { "a.txt": "f1\n" } }),
    fc({ mark: 4, ref: "refs/heads/feature", message: "f2\n", from: 3, files: { "f.txt": "f2\n" } }),
    fc({ mark: 5, ref: "refs/heads/feature", message: "f3\n", from: 4, files: { "f.txt": "f3\n" } }),
  ]);
  gitRun(h, h.root, ["clone", "-q", "--", remoteOf(x.root), workOf(x.root)]);
  for (const args of [["branch", "--track", "m1", "origin/main"], ["branch", "--no-track", "m2", "main~1"], ["tag", "-a", "-m", "annotated", "vA", "origin/feature"], ["tag", "v1", "main"], ["push", "-q", "origin", "refs/tags/v1"]]) git(x, args);
  return x;
}
function copyOf(x: World): World {
  const o = { ...x, root: `${x.root}-oracle` };
  x.h.copy(x.root, o.root);
  gitRun(x.h, workOf(o.root), ["update-index", "-q", "--refresh"], { allowExit: ANY_EXIT });
  return o;
}
const stateOf = (x: World) => ({ work: shapeState({ w: x.w, h: x.h, dir: workOf(x.root) }), remote: refMap(x.h, remoteOf(x.root)) });

async function reviewSync(s: Service, r: RegistrationResult, payload: object) {
  const generation = (await readOk(s, r.repositoryId)).generation;
  return { generation, reviewed: await request<{ syncReviewToken?: string }>(s, "reviewSync", payload, { repositoryId: r.repositoryId, repositoryGeneration: generation }) };
}
async function sync(s: Service, r: RegistrationResult, payload: object) {
  const { generation, reviewed } = await reviewSync(s, r, payload);
  expect(outcome(reviewed)).toEqual(SUCCEEDED);
  return s.response(sendSync(s, { ...r, generation }, reviewed.result!.syncReviewToken!), RESPONSE_MS);
}

// A `sync` payload goes to `reviewSync`. `own`: the command of the user in the copy.
const ACTIONS: Record<string, { sync?: true; payload: (x: World) => object; own: (o: World) => string[] }> = {
  "US1 delete a tag": { payload: () => ({ action: "delete-tag", ref: "refs/tags/vA" }), own: () => ["tag", "-d", "vA"] },
  "US2 push one tag": { sync: true, payload: () => ({ action: "push-tag", ref: "refs/tags/vA", remote: "origin" }), own: (o) => ["push", "-q", remoteOf(o.root), "refs/tags/vA"] },
  "US3 delete a remote tag": { sync: true, payload: () => ({ action: "delete-remote-tag", ref: "refs/tags/v1", remote: "origin" }), own: (o) => ["push", "-q", remoteOf(o.root), ":refs/tags/v1"] },
  "US4 delete merged branches": { payload: () => ({ action: "delete-merged-branches", target: "refs/heads/main", branches: ["refs/heads/m1", "refs/heads/m2"] }), own: () => ["branch", "-d", "m1", "m2"] },
  "US5 set an upstream": { payload: () => ({ action: "set-upstream", branch: "refs/heads/m2", upstream: "refs/remotes/origin/feature" }), own: () => ["branch", "--set-upstream-to=origin/feature", "m2"] },
  "US5 remove an upstream": { payload: () => ({ action: "unset-upstream", branch: "refs/heads/m1" }), own: () => ["branch", "--unset-upstream", "m1"] },
  "US6 cherry-pick two commits": {
    payload: (x) => ({ action: "cherry-pick", commits: [git(x, ["rev-parse", "origin/feature~1"]), git(x, ["rev-parse", "origin/feature"])], mainline: null, recordOrigin: true }),
    own: () => ["cherry-pick", "-x", "origin/feature~1", "origin/feature"],
  },
};

describe("017 T043 in the distro: each result equals the distro Git's own command on a copy", () => {
  for (const [name, action] of Object.entries(ACTIONS)) {
    W(name, async (w) => {
      const x = world(w);
      const o = copyOf(x);
      const before = stateOf(x);
      await withWsl(w, `t043-${builds}`, async (s) => {
        const r = await open(s, w, workOf(x.root));
        const done = action.sync ? await sync(s, r, action.payload(x)) : await reviewRun(s, r, action.payload(x));
        expect(outcome(done)).toEqual(SUCCEEDED);
      });
      git(o, action.own(o));
      expect(stateOf(x)).toEqual(stateOf(o));
      expect(stateOf(x)).not.toEqual(before);
    });
  }

  for (const finish of ["skip", "continue", "abort"] as const) {
    W(`US6 ${finish} of a stopped cherry-pick of two commits`, async (w) => {
      const x = world(w);
      const o = copyOf(x);
      const commits = ["origin/feature~2", "origin/feature"].map((rev) => git(x, ["rev-parse", rev]));
      const resolve = (y: World) => {
        y.h.write(`${workOf(y.root)}/a.txt`, "resolved\n");
        git(y, ["add", "--", "a.txt"]);
      };
      // `f3` changes `f.txt`, which `main` does not hold, so each pick stops.
      await withWsl(w, `t043-${builds}`, async (s) => {
        const r = await open(s, w, workOf(x.root));
        expect(outcome(await reviewRun(s, r, { action: "cherry-pick", commits, mainline: null, recordOrigin: false }))).toEqual(WITH_EFFECTS);
        if (finish === "continue") resolve(x);
        expect(outcome(await sync(s, r, { action: finish }))).toEqual(finish === "abort" ? SUCCEEDED : WITH_EFFECTS);
      });
      gitRun(x.h, workOf(o.root), ["cherry-pick", ...commits], { allowExit: [1] });
      if (finish === "continue") resolve(o);
      gitRun(x.h, workOf(o.root), ["-c", "core.editor=true", "cherry-pick", `--${finish}`], { allowExit: [0, 1] });
      expect(stateOf(x)).toEqual(stateOf(o));
      expect(stateOf(x).work.markers.length > 0).toBe(finish !== "abort");
    });
  }

  for (const [name, hook, payload, own] of [
    ["the reference-transaction hook of a tag delete", "reference-transaction", { action: "delete-tag", ref: "refs/tags/vA" }, (x: World) => ["update-ref", "--no-deref", "-d", "refs/tags/vA", git(x, ["rev-parse", "refs/tags/vA"])]],
    ["the pre-push hook of a tag push", "pre-push", { action: "push-tag", ref: "refs/tags/vA", remote: "origin" }, (x: World) => ["push", "-q", remoteOf(x.root), `${git(x, ["rev-parse", "refs/tags/vA"])}^{object}:refs/tags/vA`]],
  ] as const) {
    W(`${name} runs in the distro only after the approval, with the lines of Git's own command`, async (w) => {
      const x = world(w);
      const o = copyOf(x);
      const logOf = (y: World) => `${y.root}/hook.log`;
      for (const y of [x, o]) y.h.write(`${workOf(y.root)}/.git/hooks/${hook}`, `#!/bin/sh\n{ [ ${hook} = pre-push ] || echo "$1"; cat; } >> ${logOf(y)}\n`);
      await withWsl(w, `t043-${builds}`, async (s) => {
        const r = await open(s, w, workOf(x.root));
        const asked = hook === "pre-push" ? (await reviewSync(s, r, payload)).reviewed : await review(s, r, payload);
        expect(outcome(asked)).toEqual({ state: "failed", code: "TRUST_REQUIRED" });
        expect(x.h.read(logOf(x))).toBe(null);
        expect(outcome(await s.approveTrust(r.repositoryId))).toEqual(SUCCEEDED);
        expect(outcome(hook === "pre-push" ? await sync(s, r, payload) : await reviewRun(s, r, payload))).toEqual(SUCCEEDED);
      });
      git(o, own(o));
      const log = x.h.read(logOf(x))!.toString();
      expect(log).toContain("refs/tags/vA");
      expect(log).toBe(x.h.read(logOf(o))!.toString());
    });
  }
});
