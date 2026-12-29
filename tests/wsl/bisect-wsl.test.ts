// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 T080 (spec User Story 5, FR-040, SC-008): start, marks, result, and both Stop choices through the distro Git. `Local: WSL`, alone.
// The oracle is the distro Git's own `git bisect` with the same marks on a `cp -a` copy.
// Control: run `bisect reset HEAD` for "Return to the start"; its Stop case must fail.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { type BisectRun, bisectShape, bisectSteps, type Fixture, headOid, L, linear } from "../git/bisect-harness";
import { outcome, SUCCEEDED } from "../git/hunk-harness";
import { gitOut, gitRun, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service, ServiceResponse } from "../git/service-harness";
import { ANY_EXIT } from "../git/sync-harness";
import { hostOf, open, reviewRun, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";

for (const module of ["bisect", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./bisect-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const COMMITS = 16;
const FIRST = 9;

function copyOf(h: GitHost, f: Fixture): string {
  const to = `${f.repo}-oracle`;
  h.copy(f.repo, to);
  gitRun(h, to, ["update-index", "-q", "--refresh"], { allowExit: ANY_EXIT });
  return to;
}
const act = async (s: Service, r: RegistrationResult, payload: object) => (await reviewRun(s, r, payload)) as unknown as ServiceResponse<BisectRun>;

describe("024 T080 in the distro: each step equals git bisect of the distro on a copy", () => {
  W("start, marks, and result", async (w) => {
    const h = hostOf(w);
    const f = linear(h, "t080-result", COMMITS, FIRST);
    const copy = copyOf(h, f);
    const step = async (s: Service, r: RegistrationResult, payload: object, own: string[][]) => {
      const done = await act(s, r, payload);
      expect(outcome(done)).toEqual(SUCCEEDED);
      // git-bisect(1) defines no exit code for a mark, so the shapes decide.
      for (const args of own) gitRun(h, copy, ["bisect", ...args], { allowExit: ANY_EXIT });
      expect({ payload, shape: bisectShape(h, f.repo) }).toEqual({ payload, shape: bisectShape(h, copy) });
      expect(done.result!.bisect.head).toBe(headOid(h, f.repo));
      return done.result!.bisect;
    };
    await withWsl(w, "t080-result", async (s) => {
      const r = await open(s, w, f.repo);
      let b = await step(s, r, { action: "bisect-start", commit: f.tip, mark: "bad" }, [["start"], ["bad", f.tip]]);
      expect(b.state).toBe("waiting-good");
      b = await step(s, r, { action: "bisect-mark", commit: f.root, mark: "good" }, [["good", f.root]]);
      for (let i = 0; i < COMMITS && b.state === "testing"; i++) {
        const mark = f.isBad(h, b.head!) ? "bad" : "good";
        b = await step(s, r, { action: "bisect-mark", commit: b.head!, mark }, [[mark, b.head!]]);
      }
      expect({ state: b.state, bad: b.bad }).toEqual({ state: "result", bad: f.firstBad });
    });
    // The oracle's own answer: git-bisect(1) keeps the first bad commit in `refs/bisect/bad`.
    expect(gitOut(h, copy, ["rev-parse", "refs/bisect/bad"]).trim()).toBe(f.firstBad);
  });

  for (const [name, stay] of [["Return to the start", false], ["Stay at the current commit", true]] as const)
    W(`Stop: ${name}`, async (w) => {
      const h = hostOf(w);
      const f = linear(h, `t080-stop-${stay}`, COMMITS, FIRST);
      gitRun(h, f.repo, ["bisect", "start", f.tip, f.root], { allowExit: ANY_EXIT });
      // The two choices differ only when HEAD left the start.
      expect(headOid(h, f.repo)).not.toBe(f.tip);
      const copy = copyOf(h, f);
      const own = ["bisect", "reset", ...(stay ? ["HEAD"] : [])];
      await withWsl(w, `t080-stop-${stay}`, async (s) => {
        const r = await open(s, w, f.repo);
        const from = s.runner.calls.length;
        const done = await act(s, r, { action: "bisect-stop", stay });
        expect({ ...outcome(done), bisect: done.result!.bisect.state }).toEqual({ ...SUCCEEDED, bisect: "none" });
        expect(bisectSteps(s, from)).toEqual([[L, ...own]]);
      });
      gitRun(h, copy, own);
      const shape = bisectShape(h, f.repo);
      expect(shape).toEqual(bisectShape(h, copy));
      expect({ refs: shape.refs, files: shape.bisectFiles, symbolic: shape.symbolic }).toEqual({ refs: {}, files: [], symbolic: stay ? "" : "refs/heads/main" });
    });
});
