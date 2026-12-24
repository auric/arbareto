// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T042: `bisect-stop` (feature 024 contract Δ3, spec FR-005, FR-030, FR-031, SC-005).
// The oracle is `git bisect reset` and `git bisect reset HEAD` on a copy.
// Control: pass `HEAD` for both choices; the "Return to the start" case must fail.

import { expect } from "bun:test";
import { existsSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitPaths, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, native, refreshIndex, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { logHooks } from "./workbench-fixtures";
import { approved, bisectShape, bisectSteps, L, linear, outcome, repoState, review, run, SHELL, state, unavailable } from "./bisect-harness";

for (const module of ["bisect", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T042";
let copies = 0;
const copyOf = (h: GitHost, repo: string) => {
  const to = `${h.root}/copy-${++copies}`;
  h.copy(repo, to);
  return refreshIndex(h, to);
};

describeGit("bisect stop (T042)", () => {
  caseTest(TASK, "SC-005: each choice equals git bisect reset and git bisect reset HEAD on a copy; no bisect ref or file stays", SHELL, async () => {
    const h = hostFor("t042-choices");
    for (const stay of [false, true]) {
      const f = linear(h, `l16-${stay}`, 16, 9);
      gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
      gitRun(h, f.repo, ["bisect", "good"], { allowExit: [0, 1, 2, 3, 4] });
      const copy = copyOf(h, f.repo);
      await withSync(`t042-choices-${stay}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        const response = await run(service, r, { action: "bisect-stop", stay });
        expect(bisectSteps(service, from)).toEqual([[L, "bisect", "reset", ...(stay ? ["HEAD"] : [])]]);
        expect({ stay, ...outcome(response), s: response.result!.bisect.state }).toEqual({ stay, state: "succeeded", code: undefined, s: "none" });
        const ws = await service.readWorkspace(r.repositoryId);
        expect(ws.result!.bisect).toBe("none");
      });
      gitRun(h, copy, ["bisect", "reset", ...(stay ? ["HEAD"] : [])]);
      const shape = bisectShape(h, f.repo);
      expect({ stay, shape }).toEqual({ stay, shape: bisectShape(h, copy) });
      expect({ refs: shape.refs, files: shape.bisectFiles, symbolic: shape.symbolic }).toEqual({ refs: {}, files: [], symbolic: stay ? "" : "refs/heads/main" });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-005: tracked changes refuse Return to the start with dirty-tree and change nothing; Stay at the current commit stays available", SHELL, async () => {
    const h = hostFor("t042-dirty");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    h.write(`${f.repo}/f.txt`, "changed\n");
    await withSync("t042-dirty", async (service) => {
      const r = await approved(service, f.repo);
      const before = repoState(h, f.repo);
      const back = await review(service, r, { action: "bisect-stop", stay: false });
      expect<unknown>({ ...outcome(back), result: back.result }).toEqual(unavailable("dirty-tree"));
      expect(repoState(h, f.repo)).toEqual(before);
      expect(outcome(await review(service, r, { action: "bisect-stop", stay: true }))).toEqual({ state: "succeeded", code: undefined });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a Stop that names another bisect gives STALE_REVIEW bisect-changed and keeps the marks; the current one stops", SHELL, async () => {
    const h = hostFor("t042-other");
    const f = linear(h, "l16", 16, 9);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t042-other", async (service) => {
      const r = await approved(service, f.repo);
      const shown = await state(service, r);
      gitRun(h, f.repo, ["bisect", "reset"]);
      gitRun(h, f.repo, ["bisect", "start", f.c.c9!, f.root]);
      const now = await state(service, r);
      const before = repoState(h, f.repo);
      for (const expected of [{ head: shown.head, bad: shown.bad }, { head: now.head, bad: shown.bad }, { head: shown.head, bad: now.bad }]) {
        const stale = await review(service, r, { action: "bisect-stop", stay: false, expect: expected });
        expect<unknown>({ ...outcome(stale), result: stale.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "bisect-changed" } });
      }
      expect(repoState(h, f.repo)).toEqual(before);
      const done = await run(service, r, { action: "bisect-stop", stay: false, expect: { head: now.head, bad: now.bad } });
      expect({ ...outcome(done), s: done.result!.bisect.state }).toEqual({ state: "succeeded", code: undefined, s: "none" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R7: Stop with a lone BISECT_LOG equals git bisect reset on a copy, and the fresh state is none", SHELL, async () => {
    const h = hostFor("t042-log-only");
    const f = linear(h, "log-only", 8, 5);
    h.write(gitOut(h, f.repo, ["rev-parse", "--path-format=absolute", "--git-path", "BISECT_LOG"]).trim(), "");
    const copy = copyOf(h, f.repo);
    await withSync("t042-log-only", async (service) => {
      const r = await approved(service, f.repo);
      expect((await state(service, r)).state).toBe("unknown");
      const response = await run(service, r, { action: "bisect-stop", stay: true });
      expect({ ...outcome(response), s: response.result!.bisect.state }).toEqual({ state: "succeeded", code: undefined, s: "none" });
    });
    gitRun(h, copy, ["bisect", "reset", "HEAD"]);
    expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
    expect(bisectShape(h, f.repo).bisectFiles).toEqual([]);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-026 and FR-025: Stop clears the unknown state and the unsupported state", SHELL, async () => {
    const h = hostFor("t042-other");
    // A fourth ref name gives the state unknown (data-model §3 rule 2). `git bisect reset` without BISECT_START cleans nothing, so the case keeps BISECT_START.
    const unknown = linear(h, "unknown", 8, 5);
    gitRun(h, unknown.repo, ["bisect", "start", unknown.tip, unknown.root]);
    gitRun(h, unknown.repo, ["update-ref", "refs/bisect/other", unknown.root]);
    const shaped = linear(h, "shaped", 8, 5);
    gitRun(h, shaped.repo, ["bisect", "start", "--first-parent", shaped.tip, shaped.root]);
    await withSync("t042-other", async (service) => {
      for (const [name, f] of [["unknown", unknown], ["unsupported", shaped]] as const) {
        expect({ name, before: (await state(service, await approved(service, f.repo))).state }).toEqual({ name, before: name });
        const r = await approved(service, f.repo);
        const response = await run(service, r, { action: "bisect-stop", stay: true });
        expect({ name, ...outcome(response), s: response.result!.bisect.state }).toEqual({ name, state: "succeeded", code: undefined, s: "none" });
        expect(bisectShape(h, f.repo).bisectFiles).toEqual([]);
      }
    });
  }, TIMEOUT_MS);

  // `git bisect reset` runs the repository hooks, so the review needs the workbench approval (001 FR-025).
  caseTest(TASK, "FR-041: without the workbench approval each Stop choice refuses with TRUST_REQUIRED, runs no step and no hook, and changes nothing", SHELL, async () => {
    const h = hostFor("t042-trust");
    const f = linear(h, "trust", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    const log = `${h.root}/hooks.log`;
    logHooks(gitPaths(h, f.repo, ["hooks"])[0]!, log);
    const before = repoState(h, f.repo);
    await withSync("t042-trust", async (service) => {
      const r = await register(service, f.repo);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
      for (const stay of [false, true]) {
        const response = await review(service, r, { action: "bisect-stop", stay });
        expect<unknown>({ stay, ...outcome(response), result: response.result }).toEqual({ stay, state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
      }
      expect({ steps: bisectSteps(service), log: existsSync(native(log)) }).toEqual({ steps: [], log: false });
    });
    expect(repoState(h, f.repo)).toEqual(before);
  }, TIMEOUT_MS);
});
