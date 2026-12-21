// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T099: the symbolic ref `refs/remotes/origin/HEAD` of a normal clone and the effect check of push, fetch, and pull (contract Δ3 `sync` steps 4 and 7).
// git-for-each-ref(1) `symref`: "the ref which the given symbolic ref refers to". A symref changes only when its target changes.
// Control mutation: compare the object IDs of a symref in `changes`, and the push case turns red.

import { expect } from "bun:test";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { fc, fiReset, gitOut, gitRun, importStream, type GitHost, type Marks } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, register, reviewed, run, sendSync, subcommandOf, TIMEOUT_MS, withSync, type SyncResult } from "./sync-harness";

useFixtureRoot();

const TASK = "T099";
const SHELL = ["shell-double"] as const;
const HEAD_REF = "refs/remotes/origin/HEAD";
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const SUCCEEDED = { state: "succeeded", code: undefined };
const isPush = (call: { arguments: readonly string[] }) => subcommandOf(call.arguments) === "push";

// A clone of a local bare remote. `main` and `topic` hold the same commit, and `origin/HEAD` names `origin/main`.
function cloneOf(name: string): { h: GitHost; bare: string; clone: string; marks: Marks } {
  const h = hostFor(name);
  const bare = `${h.root}/origin.git`;
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", "--", bare]);
  const marks = importStream(h, bare, [fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n" } }), fiReset("refs/heads/topic", 1)]);
  const clone = `${h.root}/clone`;
  gitRun(h, h.root, ["clone", "-q", "--", bare, clone]);
  expect(gitOut(h, clone, ["symbolic-ref", HEAD_REF]).trim()).toBe("refs/remotes/origin/main");
  return { h, bare, clone, marks };
}

const moveRemoteMain = (f: { h: GitHost; bare: string; marks: Marks }) =>
  importStream(f.h, f.bare, [fc({ mark: 2, ref: "refs/heads/main", message: "next\n", from: 1, files: { "b.txt": "b\n" } })], { marksIn: f.marks });

describeGit("origin/HEAD symref in the sync effect check (T099)", () => {
  caseTest(TASK, "a push of the branch that origin/HEAD names succeeds", SHELL, async () => {
    const f = cloneOf("t099-push");
    gitRun(f.h, f.clone, ["commit", "-q", "--allow-empty", "-m", "local\n"]);
    await withSync("t099-push", async (service) => {
      const response = await run(service, await register(service, f.clone), { action: "push" });
      expect({ ...outcome(response), status: response.result?.push?.status }).toEqual({ ...SUCCEEDED, status: "pushed" });
    });
    expect(gitOut(f.h, f.clone, ["symbolic-ref", HEAD_REF]).trim()).toBe("refs/remotes/origin/main");
  }, TIMEOUT_MS);

  caseTest(TASK, "a fetch that moves the branch that origin/HEAD names succeeds and observes no other ref", SHELL, async () => {
    const f = cloneOf("t099-fetch");
    moveRemoteMain(f);
    await withSync("t099-fetch", async (service) => {
      const response = await run(service, await register(service, f.clone), { action: "fetch" });
      expect({ ...outcome(response), observed: response.result?.fetch?.observed }).toEqual({ ...SUCCEEDED, observed: [] });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a fast-forward pull of the branch that origin/HEAD names succeeds", SHELL, async () => {
    const f = cloneOf("t099-pull-ff");
    const marks = moveRemoteMain(f);
    await withSync("t099-pull-ff", async (service) => {
      const response = await run(service, await register(service, f.clone), { action: "pull" });
      expect({ ...outcome(response), integration: response.result?.integration?.state, observed: response.result?.fetch?.observed }).toEqual({ ...SUCCEEDED, integration: "done", observed: [] });
    });
    expect(gitOut(f.h, f.clone, ["rev-parse", "HEAD"]).trim()).toBe(marks.get(2)!);
  }, TIMEOUT_MS);

  caseTest(TASK, "a pull of a diverged branch that origin/HEAD names, with no pull mode, succeeds with mode-required", SHELL, async () => {
    const f = cloneOf("t099-pull-diverged");
    gitRun(f.h, f.clone, ["commit", "-q", "--allow-empty", "-m", "local\n"]);
    moveRemoteMain(f);
    await withSync("t099-pull-diverged", async (service) => {
      const response = await run(service, await register(service, f.clone), { action: "pull" });
      expect({ ...outcome(response), integration: response.result?.integration?.state }).toEqual({ ...SUCCEEDED, integration: "mode-required" });
    });
  }, TIMEOUT_MS);

  // Control: git-config(1) `remote.<name>.followRemoteHEAD` "create": the fetch creates the missing symref, and no porcelain line names it.
  caseTest(TASK, "a fetch that creates origin/HEAD: completed-with-effects with origin/HEAD observed", SHELL, async () => {
    const f = cloneOf("t099-create");
    gitRun(f.h, f.clone, ["remote", "set-head", "origin", "-d"]);
    moveRemoteMain(f);
    await withSync("t099-create", async (service) => {
      const response = await run(service, await register(service, f.clone), { action: "fetch" });
      expect({ ...outcome(response), observed: response.result?.fetch?.observed.map((o) => o.ref) }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", observed: [HEAD_REF] });
    });
    expect(gitOut(f.h, f.clone, ["symbolic-ref", HEAD_REF]).trim()).toBe("refs/remotes/origin/main");
  }, TIMEOUT_MS);

  // Control: `origin/topic` holds the object ID of `origin/main` before the push, so only the target compare sees the change.
  caseTest(TASK, "another process retargets origin/HEAD during a push: completed-with-effects", SHELL, async () => {
    const f = cloneOf("t099-retarget");
    gitRun(f.h, f.clone, ["commit", "-q", "--allow-empty", "-m", "local\n"]);
    await withSync("t099-retarget", async (service) => {
      const r = await register(service, f.clone);
      const review = await reviewed(service, r, { action: "push" });
      const release = service.runner.holdStart(isPush);
      const requestId = sendSync(service, r, review.syncReviewToken);
      const end = performance.now() + 10_000;
      while (!service.runner.calls.some(isPush) && performance.now() < end) await Bun.sleep(20);
      expect(service.runner.calls.some(isPush)).toBe(true);
      gitRun(f.h, f.clone, ["symbolic-ref", HEAD_REF, "refs/remotes/origin/topic"]);
      release();
      const response = await service.response<SyncResult>(requestId);
      expect({ ...outcome(response), status: response.result?.push?.status }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", status: "pushed" });
    });
  }, TIMEOUT_MS);
});
