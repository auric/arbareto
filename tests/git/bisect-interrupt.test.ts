// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T041: failed steps, Cancel, and external changes (feature 024 spec FR-002, FR-004, FR-007, US4, SC-004).
// Control: put the reviewed bisect state into the run result instead of the fresh read; the half-step case must fail.

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { fc, gitOut, gitRun, importStream, refMap, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, TIMEOUT_MS, until, withSync } from "./sync-harness";
import { approved, bisectSteps, headOid, L, linear, outcome, review, reviewed, run, sendRun, SHELL, state, type BisectRun } from "./bisect-harness";

for (const module of ["bisect", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T041";

// u1 to u8 on main. u6 adds the tracked file `t.txt`, so an untracked `t.txt` stops the checkout of u6 and later commits.
function untrackedWay(h: GitHost, name: string) {
  const repo = `${h.root}/${name}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  const marks = importStream(h, repo, Array.from({ length: 8 }, (_, i) => fc({ mark: i + 1, message: `u${i + 1}\n`, ...(i === 0 ? {} : { from: i }), files: { "a.txt": `${i + 1}\n`, ...(i + 1 === 6 ? { "t.txt": "t\n" } : {}) } })));
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  return { repo, u: (n: number) => marks.get(n)! };
}

describeGit("bisect interruption (T041)", () => {
  caseTest(TASK, "US4: a mark whose checkout fails writes the ref and keeps HEAD; the outcome shows the tail and the fresh marks; Check out next commit continues", SHELL, async () => {
    const h = hostFor("t041-half");
    const f = untrackedWay(h, "u8");
    await withSync("t041-half", async (service) => {
      const r = await approved(service, f.repo);
      await run(service, r, { action: "bisect-start", commit: f.u(8), mark: "bad" });
      const second = await run(service, r, { action: "bisect-mark", commit: f.u(1), mark: "good" });
      // Git tests u4 or u5 first. Each commit after a good mark on either one tracks t.txt.
      const tested = second.result!.head.oid!;
      expect([f.u(4), f.u(5)]).toContain(tested);
      h.write(`${f.repo}/t.txt`, "in the way\n");
      const half = await run(service, r, { action: "bisect-mark", commit: tested, mark: "good" });
      const fresh = await state(service, r);
      // FR-002: the ref exists, so the intended effect happened. The failed checkout only adds the tail.
      expect({ ...outcome(half), tail: typeof half.result!.outputTail, head: headOid(h, f.repo) }).toEqual({ state: "succeeded", code: undefined, tail: "string", head: tested });
      expect(half.result!.bisect).toEqual(fresh);
      expect({ s: fresh.state, headMarked: fresh.headMarked, good: fresh.good }).toEqual({ s: "testing", headMarked: true, good: [f.u(1), tested].toSorted() });
      expect(refMap(h, f.repo, ["refs/bisect/"])[`refs/bisect/good-${tested}`]).toBe(tested);
      expect(h.read(`${f.repo}/t.txt`)!.toString()).toBe("in the way\n");
      rmSync(`${f.repo}/t.txt`);
      const next = await run(service, r, { action: "bisect-next" });
      expect({ ...outcome(next), moved: next.result!.head.oid !== tested }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", moved: true });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-007 and SC-004: Cancel during a mark reports the fresh marks and HEAD that Git left, and no rollback", SHELL, async () => {
    const h = hostFor("t041-cancel");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    const hooks = gitOut(h, f.repo, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).trim();
    h.write(`${hooks}/post-checkout`, "#!/bin/sh\nsleep 20\n");
    await withSync("t041-cancel", async (service) => {
      const r = await approved(service, f.repo);
      const head = headOid(h, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-mark", commit: head, mark: f.isBad(h, head) ? "bad" : "good" });
      const from = service.runner.calls.length;
      const request = sendRun(service, r, rv.workbenchToken);
      await until(() => service.runner.calls.slice(from).some((c) => c.arguments[1] === "bisect"), "the bisect step");
      // Git writes the ref and checks out before the hook runs, so the step stops inside the hook.
      await until(() => headOid(h, f.repo) !== head, "the checkout", 60_000);
      const operationId = service.runner.calls.slice(from).find((c) => c.arguments[1] === "bisect")!.operationId;
      expect((await service.cancel(operationId)).state).toBe("succeeded");
      const response = await service.response<BisectRun>(request);
      rmSync(`${hooks}/post-checkout`);
      const after = await state(service, r);
      expect(response.result!.bisect).toEqual(after);
      expect({ head: after.head, refs: refMap(h, f.repo, ["refs/bisect/"])[`refs/bisect/${f.isBad(h, head) ? "bad" : `good-${head}`}`] }).toEqual({ head: headOid(h, f.repo), refs: head });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "plan.md D4: a Cancel between the two start steps leaves a session without a mark, and the fresh read shows waiting-both", SHELL, async () => {
    const h = hostFor("t041-between");
    const f = linear(h, "l8", 8, 5);
    await withSync("t041-between", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-start", commit: f.tip, mark: "bad" });
      const isMark = (c: { arguments: readonly string[] }) => c.arguments[1] === "bisect" && c.arguments[2] === "bad";
      const release = service.runner.holdStart(isMark);
      const from = service.runner.calls.length;
      const request = sendRun(service, r, rv.workbenchToken);
      try {
        await until(() => service.runner.calls.slice(from).some((c) => c.arguments[1] === "bisect" && c.arguments[2] === "start" && c.exit !== undefined), "the start step");
        // The fresh read between the steps runs before the held mark step.
        await until(() => service.runner.calls.slice(from).some((c) => c.arguments.includes("for-each-ref") && c.arguments.includes("refs/bisect/")), "the read between the steps");
        const operationId = service.runner.calls.slice(from).find((c) => c.arguments[1] === "bisect")!.operationId;
        expect((await service.cancel(operationId)).state).toBe("succeeded");
      } finally {
        release();
      }
      const response = await service.response<BisectRun>(request);
      expect(response.result!.bisect.state).toBe("waiting-both");
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual({});
      expect((await service.readWorkspace(r.repositoryId)).result).toMatchObject({ bisect: "active" });
      // The bar offers Stop for this state.
      const stop = await run(service, r, { action: "bisect-stop", stay: true });
      expect({ ...outcome(stop), s: stop.result!.bisect.state }).toEqual({ state: "succeeded", code: undefined, s: "none" });
    });
  }, TIMEOUT_MS);

  // T095 control: drop the `expectHead` compare in `bisect-mark`; this case must fail.
  caseTest("T095", "FR-008: a bar mark whose expected HEAD differs from HEAD gives STALE_REVIEW bisect-changed and writes no mark; the current HEAD marks", SHELL, async () => {
    const h = hostFor("t095-head");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t095-head", async (service) => {
      const r = await approved(service, f.repo);
      const old = headOid(h, f.repo);
      const moved = old === f.c.c3 ? f.c.c4! : f.c.c3!;
      gitRun(h, f.repo, ["checkout", "-q", "--detach", moved]);
      const refs = refMap(h, f.repo, ["refs/bisect/"]);
      const stale = await review(service, r, { action: "bisect-mark", commit: old, mark: "bad", expectHead: old });
      expect({ ...outcome(stale), result: stale.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "bisect-changed" } as never });
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual(refs);
      const done = await run(service, r, { action: "bisect-mark", commit: moved, mark: "good", expectHead: moved });
      expect(outcome(done)).toEqual({ state: "succeeded", code: undefined });
      expect(refMap(h, f.repo, ["refs/bisect/"])[`refs/bisect/good-${moved}`]).toBe(moved);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-004: an external mark after the review gives STALE_REVIEW bisect-changed, and the run starts no bisect step", SHELL, async () => {
    const h = hostFor("t041-stale");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t041-stale", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-mark", commit: f.c.c2, mark: "good" });
      gitRun(h, f.repo, ["bisect", "skip", f.c.c3!], { allowExit: [0, 1, 2, 3, 4] });
      const from = service.runner.calls.length;
      const response = await service.response(sendRun(service, r, rv.workbenchToken));
      expect({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "bisect-mark", reason: "bisect-changed" } as never });
      expect(bisectSteps(service, from)).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-002: the outcome takes no exit as a decision; the last skip that leaves only skipped commits keeps its tail and reports only-skipped", SHELL, async () => {
    const h = hostFor("t041-skip");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    for (let i = 0; i < 5; i++) gitRun(h, f.repo, ["bisect", "skip"], { allowExit: [0, 1, 2, 3, 4] });
    await withSync("t041-skip", async (service) => {
      const r = await approved(service, f.repo);
      const head = headOid(h, f.repo);
      const from = service.runner.calls.length;
      const response = await run(service, r, { action: "bisect-mark", commit: head, mark: "skip" });
      expect(bisectSteps(service, from)).toEqual([[L, "bisect", "skip", head]]);
      expect({ ...outcome(response), s: response.result!.bisect.state, tail: response.result!.outputTail !== undefined }).toEqual({ state: "succeeded", code: undefined, s: "only-skipped", tail: true });
    });
  }, TIMEOUT_MS);
});
