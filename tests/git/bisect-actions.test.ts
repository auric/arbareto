// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T040: `bisect-start`, `bisect-mark`, and `bisect-next` (feature 024 contract Δ3, data-model §4, spec FR-003 to FR-015, SC-001, SC-003).
// The oracle is Git's own `git bisect` with the same marks on a copy. Refusals assert the code and the reason only (SC-006).
// Control: drop the `already-marked` check; the already-marked case must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, refreshIndex, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { approved, bisectShape, bisectSteps, bisectTo, headOid, L, linear, merges, outcome, repoState, review, reviewed, run, SHELL, state, unavailable } from "./bisect-harness";

for (const module of ["bisect", "workbench-review", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T040";
let copies = 0;
const copyOf = (h: GitHost, repo: string) => {
  const to = `${h.root}/copy-${++copies}`;
  h.copy(repo, to);
  return refreshIndex(h, to);
};

describeGit("bisect start, marks, and next (T040)", () => {
  caseTest(TASK, "SC-001: L64 and MG from the commit menu give each HEAD and the result of Git's own bisect on a copy", SHELL, async () => {
    const h = hostFor("t040-oracle");
    for (const [name, f] of [["l64", linear(h, "l64")], ["mg", merges(h, "mg")]] as const) {
      const copy = copyOf(h, f.repo);
      await withSync(`t040-oracle-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        const end = await bisectTo(h, service, r, f, copy, { bad: f.tip, good: f.root });
        expect({ name, state: end.state, firstBad: end.firstBad }).toEqual({ name, state: "result", firstBad: f.firstBad });
        // FR-008 and FR-009: full object IDs, no hook bypass, and no configuration write.
        const steps = bisectSteps(service, from);
        expect(steps.slice(0, 3)).toEqual([[L, "bisect", "start"], [L, "bisect", "bad", f.tip], [L, "bisect", "good", f.root]]);
        expect(steps.every((s) => s.length <= 4 && !s.includes("--no-verify") && !s.includes("config"))).toBe(true);
      });
      expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "US1 scenarios 1 and 6: start with good, then a good commit that is no ancestor of the bad commit on MG; Git tests the merge base first", SHELL, async () => {
    const h = hostFor("t040-mergebase");
    const f = merges(h, "mg");
    const copy = copyOf(h, f.repo);
    await withSync("t040-mergebase", async (service) => {
      const r = await approved(service, f.repo);
      const started = await run(service, r, { action: "bisect-start", commit: f.c.a2, mark: "good" });
      expect({ ...outcome(started), state2: started.result!.bisect.state, head: started.result!.head.oid }).toEqual({ state: "succeeded", code: undefined, state2: "waiting-bad", head: f.tip });
      const marked = await run(service, r, { action: "bisect-mark", commit: f.c.b2, mark: "bad" });
      expect({ ...outcome(marked), s: marked.result!.bisect.state, mergeBase: marked.result!.bisect.mergeBase, head: marked.result!.head.oid }).toEqual({ state: "succeeded", code: undefined, s: "testing", mergeBase: f.c.G0, head: f.c.G0 });
      const next = await run(service, r, { action: "bisect-mark", commit: f.c.G0, mark: "good" });
      expect({ ...outcome(next), ancestorsOk: next.result!.bisect.ancestorsOk }).toEqual({ state: "succeeded", code: undefined, ancestorsOk: true });
    });
    gitRun(h, copy, ["bisect", "start"]);
    gitRun(h, copy, ["bisect", "good", f.c.a2!]);
    gitRun(h, copy, ["bisect", "bad", f.c.b2!], { allowExit: [0, 1, 2, 3, 4] });
    gitRun(h, copy, ["bisect", "good", f.c.G0!], { allowExit: [0, 1, 2, 3, 4] });
    expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-014: Check out next commit runs git bisect next and checks out the commit of Git's own next on a copy", SHELL, async () => {
    const h = hostFor("t040-next");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    gitRun(h, f.repo, ["checkout", "-q", "--detach", f.c.c3!]);
    const copy = copyOf(h, f.repo);
    await withSync("t040-next", async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      const response = await run(service, r, { action: "bisect-next" });
      expect(bisectSteps(service, from)).toEqual([[L, "bisect", "next"]]);
      // Research.md G6: Git names the next commit in no documented fact, so a HEAD change is an effect that Arbareto does not confirm.
      expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
    });
    gitRun(h, copy, ["bisect", "next"]);
    expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013 and SC-003: already-marked, needs-both-marks, not-markable, bisect-active, no-bisect, and not-testing refuse and change nothing", SHELL, async () => {
    const h = hostFor("t040-refusals");
    const f = linear(h, "l8", 8, 5);
    const g = linear(h, "l8-none", 8, 5);
    gitRun(h, f.repo, ["bisect", "start"]);
    gitRun(h, f.repo, ["bisect", "bad", f.tip]);
    await withSync("t040-refusals", async (service) => {
      const r = await approved(service, f.repo);
      const cases: [string, object, string][] = [
        ["already-marked", { action: "bisect-mark", commit: f.tip, mark: "good" }, "already-marked"],
        ["needs-both-marks", { action: "bisect-mark", commit: f.c.c3, mark: "skip" }, "needs-both-marks"],
        ["bisect-active", { action: "bisect-start", commit: f.c.c3, mark: "bad" }, "bisect-active"],
        ["not-testing", { action: "bisect-next" }, "not-testing"],
      ];
      for (const [name, payload, reason] of cases) {
        const before = repoState(h, f.repo);
        const response = await review(service, r, payload);
        expect<unknown>({ name, ...outcome(response), result: response.result }).toEqual({ name, ...unavailable(reason) });
        expect({ name, state: repoState(h, f.repo) }).toEqual({ name, state: before });
      }
      // The result state takes no mark (FR-013).
      gitRun(h, f.repo, ["bisect", "good", f.root], { allowExit: [0, 1, 2, 3, 4] });
      for (let i = 0; i < 8 && (await state(service, r)).state === "testing"; i++) {
        const head = headOid(h, f.repo);
        gitRun(h, f.repo, ["bisect", f.isBad(h, head) ? "bad" : "good", head], { allowExit: [0, 1, 2, 3, 4] });
      }
      expect((await state(service, r)).state).toBe("result");
      const before = repoState(h, f.repo);
      const response = await review(service, r, { action: "bisect-mark", commit: f.c.c2, mark: "bad" });
      expect<unknown>({ ...outcome(response), result: response.result }).toEqual(unavailable("not-markable"));
      expect(repoState(h, f.repo)).toEqual(before);
      const none = await approved(service, g.repo);
      for (const payload of [{ action: "bisect-mark", commit: g.tip, mark: "bad" }, { action: "bisect-stop", stay: true }]) {
        const response = await review(service, none, payload);
        expect<unknown>({ ...outcome(response), result: response.result }).toEqual(unavailable("no-bisect"));
      }
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-005, FR-006, FR-015, and SC-003: dirty-tree, OPERATION_IN_PROGRESS, CONFLICTED, unborn, and an unknown commit refuse and change nothing", SHELL, async () => {
    const h = hostFor("t040-state");
    const f = linear(h, "l8", 8, 5);
    const START = { action: "bisect-start", commit: f.tip, mark: "bad" };
    const gitPath = (name: string) => gitOut(h, f.repo, ["rev-parse", "--path-format=absolute", "--git-path", name]).trim();
    await withSync("t040-state", async (service) => {
      const r = await approved(service, f.repo);
      const check = async (name: string, payload: object, expected: object) => {
        const before = repoState(h, f.repo);
        const response = await review(service, r, payload);
        expect<unknown>({ name, ...outcome(response), ...("result" in expected ? { result: response.result } : {}) }).toEqual({ name, ...expected });
        expect({ name, state: repoState(h, f.repo) }).toEqual({ name, state: before });
      };
      h.write(`${f.repo}/f.txt`, "changed\n");
      await check("dirty-tree", START, unavailable("dirty-tree"));
      gitRun(h, f.repo, ["checkout", "-q", "--", "f.txt"]);
      // An untracked file does not refuse (research.md R7).
      h.write(`${f.repo}/untracked.txt`, "u\n");
      await check("untracked", START, { state: "succeeded", code: undefined });
      h.write(gitPath("MERGE_HEAD"), `${f.tip}\n`);
      await check("merging", START, { state: "failed", code: "OPERATION_IN_PROGRESS" });
      gitRun(h, f.repo, ["update-ref", "-d", "MERGE_HEAD"], { allowExit: [0, 1] });
      const { rmSync, existsSync } = await import("node:fs");
      if (existsSync(gitPath("MERGE_HEAD"))) rmSync(gitPath("MERGE_HEAD"));
      const blob = gitOut(h, f.repo, ["rev-parse", `${f.tip}:f.txt`]).trim();
      gitRun(h, f.repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\tf.txt\n100644 ${blob} 1\tf.txt\n100644 ${blob} 2\tf.txt\n100644 ${blob} 3\tf.txt\n`) });
      await check("conflicted", START, { state: "failed", code: "CONFLICTED" });
      gitRun(h, f.repo, ["reset", "-q", "--hard"]);
      await check("unknown commit", { ...START, commit: "f".repeat(40) }, { state: "failed", code: "UNKNOWN_TARGET" });
      gitRun(h, f.repo, ["symbolic-ref", "HEAD", "refs/heads/unborn"]);
      await check("unborn", START, unavailable("unborn"));
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "contract Δ1 and Δ3: the review plan holds the payload commit, and the started run holds one session with one mark", SHELL, async () => {
    const h = hostFor("t040-plan");
    const f = linear(h, "l8", 8, 5);
    await withSync("t040-plan", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, { action: "bisect-start", commit: f.c.c4, mark: "good" });
      expect(rv.plan).toEqual({ commit: f.c.c4, mark: "good" });
      const response = await service.response<{ bisect: { state: string; good: string[] } }>(service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect({ s: response.result!.bisect.state, good: response.result!.bisect.good }).toEqual({ s: "waiting-bad", good: [f.c.c4!] });
      const ws = await service.readWorkspace((await register(service, f.repo)).repositoryId);
      expect(ws.result!.bisect).toBe("active");
      expect(headOid(h, f.repo)).toBe(f.tip);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "SC-001: a skip mark on L64 and on MG gives the marks and the next commit of Git's own skip on a copy", SHELL, async () => {
    const h = hostFor("t040-skip");
    for (const [name, f] of [["l64", linear(h, "l64")], ["mg", merges(h, "mg")]] as const) {
      gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
      const copy = copyOf(h, f.repo);
      await withSync(`t040-skip-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        for (let i = 0; i < 2; i++) {
          const head = headOid(h, f.repo);
          const from = service.runner.calls.length;
          const response = await run(service, r, { action: "bisect-mark", commit: head, mark: "skip" });
          expect({ name, i, ...outcome(response), skipped: response.result!.bisect.skip.includes(head) }).toEqual({ name, i, state: "succeeded", code: undefined, skipped: true });
          expect(bisectSteps(service, from)).toEqual([[L, "bisect", "skip", head]]);
          gitRun(h, copy, ["bisect", "skip", head]);
          expect({ name, i, shape: bisectShape(h, f.repo) }).toEqual({ name, i, shape: bisectShape(h, copy) });
        }
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-014: Check out next commit on L64 and on MG checks out the commit of Git's own next on a copy", SHELL, async () => {
    const h = hostFor("t040-next-both");
    for (const [name, f, other] of [["l64", linear(h, "l64"), "c3"], ["mg", merges(h, "mg"), "a1"]] as const) {
      gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
      gitRun(h, f.repo, ["checkout", "-q", "--detach", f.c[other]!]);
      const copy = copyOf(h, f.repo);
      await withSync(`t040-next-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        const response = await run(service, r, { action: "bisect-next" });
        expect(bisectSteps(service, from)).toEqual([[L, "bisect", "next"]]);
        expect({ name, ...outcome(response) }).toEqual({ name, state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
      });
      gitRun(h, copy, ["bisect", "next"]);
      expect({ name, moved: headOid(h, f.repo) !== f.c[other] }).toEqual({ name, moved: true });
      expect({ name, shape: bisectShape(h, f.repo) }).toEqual({ name, shape: bisectShape(h, copy) });
    }
  }, TIMEOUT_MS);
});
