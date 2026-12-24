// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T041: failed steps, Cancel, and external changes (feature 024 spec FR-002, FR-004, FR-007, US4, SC-004).
// Control: put the reviewed bisect state into the run result instead of the fresh read; the half-step case must fail.
// Control of the failed-step cases: drop the fresh `waiting-both` read between the two start steps; the case of the failed start step must fail.
// Control of the Cancel cases: read the result state before the steps; each hook case must fail. For Cancel before the start step, pass `canceled: false` to `conclude`.

import { expect } from "bun:test";
import { rmSync, statSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { fc, gitOut, gitRun, importStream, refMap, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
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
      // 001 data-model.md, operation states: an interrupted execution that left effects gives `failed-with-effects`, not `canceled`.
      // The Cancel stops the read between the steps, or the mark step before its start. Only the second case gives a tail, and it is empty.
      expect({ ...outcome(response), s: response.result!.bisect.state, tail: response.result!.outputTail ?? "" }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", s: "waiting-both", tail: "" });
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

  // The step waits at its start until `change` ran. So the change comes after the review and the start checks of the run.
  async function changeBefore(service: Service, isStep: (args: readonly string[]) => boolean, request: () => string, change: () => void | Promise<void>): Promise<ServiceResponse<BisectRun>> {
    const from = service.runner.calls.length;
    const release = service.runner.holdStart((c) => isStep(c.arguments));
    let id: string;
    try {
      id = request();
      await until(() => service.runner.calls.slice(from).some((c) => isStep(c.arguments)), "the held bisect step");
      await change();
    } finally {
      release();
    }
    return service.response<BisectRun>(id);
  }
  const step = (kind: string) => (args: readonly string[]) => args[1] === "bisect" && args[2] === kind;

  caseTest(TASK, "US4: a tracked change that arrives after the review stops the checkout; the ref exists, HEAD and the changed bytes stay, and the outcome holds the fresh marks", SHELL, async () => {
    const h = hostFor("t041-tracked");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t041-tracked", async (service) => {
      const r = await approved(service, f.repo);
      const head = headOid(h, f.repo);
      const mark = f.isBad(h, head) ? "bad" : "good";
      const rv = await reviewed(service, r, { action: "bisect-mark", commit: head, mark });
      const half = await changeBefore(service, step(mark), () => sendRun(service, r, rv.workbenchToken), () => h.write(`${f.repo}/f.txt`, "changed\n"));
      const fresh = await state(service, r);
      expect({ ...outcome(half), tail: typeof half.result!.outputTail }).toEqual({ state: "succeeded", code: undefined, tail: "string" });
      expect(half.result!.bisect).toEqual(fresh);
      expect({ s: fresh.state, headMarked: fresh.headMarked, head: headOid(h, f.repo) }).toEqual({ s: "testing", headMarked: true, head });
      expect(refMap(h, f.repo, ["refs/bisect/"])[`refs/bisect/${mark === "bad" ? "bad" : `good-${head}`}`]).toBe(head);
      expect(h.read(`${f.repo}/f.txt`)!.toString()).toBe("changed\n");
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "plan.md D4: a start step that fails runs no mark step; the outcome is failed with the fresh state, and no ref or HEAD changes (Windows: a folder has the size 0)", SHELL, async () => {
    // POSIX <sys/stat.h>: `st_size` of a folder is unspecified. With another size, the bisect state is `unknown`, and so is the outcome.
    if (process.platform !== "win32") return void console.log("SKIP T041 failed start step: the size 0 of a folder is a Windows fact");
    const h = hostFor("t041-start-fails");
    const f = linear(h, "l8", 8, 5);
    await withSync("t041-start-fails", async (service) => {
      const r = await approved(service, f.repo);
      const before = { head: headOid(h, f.repo), refs: refMap(h, f.repo) };
      const rv = await reviewed(service, r, { action: "bisect-start", commit: f.tip, mark: "bad" });
      const from = service.runner.calls.length;
      // `git bisect start` cannot write its state file over a folder.
      const response = await changeBefore(service, step("start"), () => sendRun(service, r, rv.workbenchToken), () => h.write(`${f.repo}/.git/BISECT_START/x`, ""));
      expect(statSync(`${f.repo}/.git/BISECT_START`).size).toBe(0);
      expect(bisectSteps(service, from)).toEqual([[L, "bisect", "start"]]);
      expect({ ...outcome(response), tail: typeof response.result!.outputTail }).toEqual({ state: "failed", code: "GIT_FAILED", tail: "string" });
      expect(response.result!.bisect).toEqual(await state(service, r));
      expect({ head: headOid(h, f.repo), refs: refMap(h, f.repo) }).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "plan.md D4 and SC-004: a mark step of the start that fails leaves the new session without a mark; the outcome is failed-with-effects with waiting-both and the tail, and claims no rollback", SHELL, async () => {
    const h = hostFor("t041-mark-fails");
    const f = linear(h, "l8", 8, 5);
    await withSync("t041-mark-fails", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-start", commit: f.tip, mark: "bad" });
      const from = service.runner.calls.length;
      // git(1) lockfile rule: an existing `<ref>.lock` file stops the ref write.
      const response = await changeBefore(service, step("bad"), () => sendRun(service, r, rv.workbenchToken), () => h.write(`${f.repo}/.git/refs/bisect/bad.lock`, ""));
      expect(bisectSteps(service, from)).toEqual([[L, "bisect", "start"], [L, "bisect", "bad", f.tip]]);
      // 001 data-model.md, operation states: a failed execution that left effects gives `failed-with-effects`.
      expect({ ...outcome(response), s: response.result!.bisect.state, tail: typeof response.result!.outputTail }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", s: "waiting-both", tail: "string" });
      expect(response.result!.bisect).toEqual(await state(service, r));
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual({});
      expect((await service.readWorkspace(r.repositoryId)).result).toMatchObject({ bisect: "active" });
    });
  }, TIMEOUT_MS);

  // Control: count every failed run as a change; this case must fail.
  caseTest(TASK, "SC-004: a mark that fails and leaves the bisect state as it was gives failed, not failed-with-effects", SHELL, async () => {
    const h = hostFor("t041-mark-no-effect");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start"]);
    await withSync("t041-mark-no-effect", async (service) => {
      const r = await approved(service, f.repo);
      const before = await state(service, r);
      const rv = await reviewed(service, r, { action: "bisect-mark", commit: f.tip, mark: "bad" });
      const response = await changeBefore(service, step("bad"), () => sendRun(service, r, rv.workbenchToken), () => h.write(`${f.repo}/.git/refs/bisect/bad.lock`, ""));
      expect({ ...outcome(response), tail: typeof response.result!.outputTail }).toEqual({ state: "failed", code: "GIT_FAILED", tail: "string" });
      expect(response.result!.bisect).toEqual(before);
      expect(await state(service, r)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // 001 data-model.md, operation states: a state that the reads cannot determine gives `unknown`.
  // Control: remove the `r.unknown` line for the unknown bisect state; this case must fail.
  caseTest(TASK, "SC-004: a mark that fails while the bisect state becomes unreadable gives unknown, and never claims that nothing changed", SHELL, async () => {
    const h = hostFor("t041-mark-unknown");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start"]);
    await withSync("t041-mark-unknown", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-mark", commit: f.tip, mark: "bad" });
      const change = () => (h.write(`${f.repo}/.git/refs/bisect/bad.lock`, ""), rmSync(`${f.repo}/.git/BISECT_NAMES`));
      const response = await changeBefore(service, step("bad"), () => sendRun(service, r, rv.workbenchToken), change);
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual({});
      expect({ state: response.state, s: response.result!.bisect.state, tail: typeof response.result!.outputTail }).toEqual({ state: "unknown", s: "unknown", tail: "string" });
      expect(response.result!.bisect).toEqual(await state(service, r));
    });
  }, TIMEOUT_MS);

  // Research.md R6: another name under `refs/bisect/` makes the state `unknown`. FR-031: Stop stays available.
  // Control: remove the `before.state` check from the `r.unknown` line; both cases must fail.
  caseTest(TASK, "FR-031: a Stop from an unreadable state that is canceled before the reset step gives canceled, not unknown", SHELL, async () => {
    const h = hostFor("t041-stop-unknown-cancel");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    gitRun(h, f.repo, ["update-ref", "refs/bisect/other", f.tip]);
    await withSync("t041-stop-unknown-cancel", async (service) => {
      const r = await approved(service, f.repo);
      const before = { head: headOid(h, f.repo), refs: refMap(h, f.repo) };
      const rv = await reviewed(service, r, { action: "bisect-stop", stay: true });
      const from = service.runner.calls.length;
      const response = await changeBefore(service, step("reset"), () => sendRun(service, r, rv.workbenchToken), async () => {
        const { operationId } = service.runner.calls.slice(from).find((c) => step("reset")(c.arguments))!;
        expect((await service.cancel(operationId)).state).toBe("succeeded");
      });
      expect({ state: response.state, s: response.result!.bisect.state }).toEqual({ state: "canceled", s: "unknown" });
      expect({ head: headOid(h, f.repo), refs: refMap(h, f.repo) }).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-031: a Stop from an unreadable state that an untracked file blocks gives failed with the tail, not unknown", SHELL, async () => {
    const h = hostFor("t041-stop-unknown-blocked");
    const f = untrackedWay(h, "u8");
    gitRun(h, f.repo, ["bisect", "start", f.u(8), f.u(1)]);
    gitRun(h, f.repo, ["update-ref", "refs/bisect/other", f.u(8)]);
    h.write(`${f.repo}/t.txt`, "in the way\n");
    await withSync("t041-stop-unknown-blocked", async (service) => {
      const r = await approved(service, f.repo);
      const before = { head: headOid(h, f.repo), refs: refMap(h, f.repo) };
      const response = await run(service, r, { action: "bisect-stop", stay: false });
      expect({ ...outcome(response), s: response.result!.bisect.state, tail: typeof response.result!.outputTail }).toEqual({ state: "failed", code: "GIT_FAILED", s: "unknown", tail: "string" });
      expect({ head: headOid(h, f.repo), refs: refMap(h, f.repo) }).toEqual(before);
      expect(h.read(`${f.repo}/t.txt`)!.toString()).toBe("in the way\n");
    });
  }, TIMEOUT_MS);

  // The hook exists before the trust approval. The approval binds the hook list.
  function holdHook(h: GitHost, repo: string, name: string, body: string): string {
    const file = `${gitOut(h, repo, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).trim()}/${name}`;
    h.write(file, body);
    return file;
  }
  // Cancels a run while the hook `file` holds its bisect step, after `arrived` shows the Git effect. Gives the response and the fresh state.
  async function cancelInHook(service: Service, r: RegistrationResult, payload: object, file: string, arrived: () => boolean) {
    const rv = await reviewed(service, r, payload);
    const from = service.runner.calls.length;
    const request = sendRun(service, r, rv.workbenchToken);
    await until(() => service.runner.calls.slice(from).some((c) => c.arguments[1] === "bisect"), "the bisect step");
    await until(arrived, "the effect of the step", 60_000);
    const operationId = service.runner.calls.slice(from).find((c) => c.arguments[1] === "bisect")!.operationId;
    expect((await service.cancel(operationId)).state).toBe("succeeded");
    const response = await service.response<BisectRun>(request);
    rmSync(file);
    return { response, after: await state(service, r) };
  }
  const SLEEP = "#!/bin/sh\nsleep 20\n";

  caseTest(TASK, "FR-007 and SC-004: Cancel before the start step runs leaves no session and starts no mark step", SHELL, async () => {
    const h = hostFor("t041-cancel-start");
    const f = linear(h, "l8", 8, 5);
    await withSync("t041-cancel-start", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-start", commit: f.tip, mark: "bad" });
      const from = service.runner.calls.length;
      const release = service.runner.holdStart((c) => step("start")(c.arguments));
      const request = sendRun(service, r, rv.workbenchToken);
      try {
        await until(() => service.runner.calls.slice(from).some((c) => step("start")(c.arguments)), "the held start step");
        const operationId = service.runner.calls.slice(from).find((c) => step("start")(c.arguments))!.operationId;
        expect((await service.cancel(operationId)).state).toBe("succeeded");
      } finally {
        release();
      }
      const response = await service.response<BisectRun>(request);
      expect({ state: response.state, s: response.result!.bisect.state }).toEqual({ state: "canceled", s: "none" });
      expect(bisectSteps(service, from)).toEqual([[L, "bisect", "start"]]);
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual({});
      expect(response.result!.bisect).toEqual(await state(service, r));
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-007 and SC-004: Cancel during the mark step of the start reports the mark that Git wrote", SHELL, async () => {
    const h = hostFor("t041-cancel-first-mark");
    const f = linear(h, "l8", 8, 5);
    // githooks(5) reference-transaction: the state `committed` comes after the ref write.
    const hook = holdHook(h, f.repo, "reference-transaction", '#!/bin/sh\n[ "$1" = committed ] && grep -q refs/bisect/bad && sleep 20\nexit 0\n');
    await withSync("t041-cancel-first-mark", async (service) => {
      const r = await approved(service, f.repo);
      const bad = () => refMap(h, f.repo, ["refs/bisect/"])["refs/bisect/bad"];
      const { response, after } = await cancelInHook(service, r, { action: "bisect-start", commit: f.tip, mark: "bad" }, hook, () => bad() !== undefined);
      expect(outcome(response)).toEqual({ state: "succeeded", code: undefined });
      expect(response.result!.bisect).toEqual(after);
      expect({ s: after.state, bad: after.bad, ref: bad() }).toEqual({ s: "waiting-good", bad: f.tip, ref: f.tip });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-007 and SC-004: Cancel during Check out next commit reports the HEAD that Git left and keeps the marks", SHELL, async () => {
    const h = hostFor("t041-cancel-next");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    gitRun(h, f.repo, ["checkout", "-q", "--detach", f.c.c2!]);
    const marks = refMap(h, f.repo, ["refs/bisect/"]);
    const hook = holdHook(h, f.repo, "post-checkout", SLEEP);
    await withSync("t041-cancel-next", async (service) => {
      const r = await approved(service, f.repo);
      const { response, after } = await cancelInHook(service, r, { action: "bisect-next" }, hook, () => headOid(h, f.repo) !== f.c.c2);
      expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
      expect(response.result!.bisect).toEqual(after);
      expect({ moved: headOid(h, f.repo) !== f.c.c2, head: after.head, result: response.result!.head.oid }).toEqual({ moved: true, head: headOid(h, f.repo), result: headOid(h, f.repo) });
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual(marks);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-007 and SC-004: Cancel during Stop, after the checkout and before the cleanup, reports the session that stays; a second Stop ends it", SHELL, async () => {
    const h = hostFor("t041-cancel-stop");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    const marks = refMap(h, f.repo, ["refs/bisect/"]);
    const hook = holdHook(h, f.repo, "post-checkout", SLEEP);
    await withSync("t041-cancel-stop", async (service) => {
      const r = await approved(service, f.repo);
      const { response, after } = await cancelInHook(service, r, { action: "bisect-stop", stay: false }, hook, () => headOid(h, f.repo) === f.tip);
      // The checkout happened and the session stays, so the intended effect is not complete.
      expect(outcome(response)).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" });
      expect(response.result!.bisect).toEqual(after);
      expect({ s: after.state, head: after.head, refs: refMap(h, f.repo, ["refs/bisect/"]) }).toEqual({ s: "testing", head: f.tip, refs: marks });
      const again = await run(service, r, { action: "bisect-stop", stay: false });
      expect({ ...outcome(again), s: again.result!.bisect.state }).toEqual({ state: "succeeded", code: undefined, s: "none" });
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual({});
    });
  }, TIMEOUT_MS);
});
