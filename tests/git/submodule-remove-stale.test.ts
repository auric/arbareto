// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T025: an external change between the confirmation and a Remove step (spec FR-027, SC-003, plan.md D4).
// The `submoduleManageCheckpoint` seam runs before the fresh check of each step.

import { describe, expect } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { CORE, g, localConfig, outcome, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world, WITH_EFFECTS } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T025";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const REMOVE = { action: "submodule-remove", path: CORE };
const STALE = { state: "failed", code: "STALE_SELECTION" };
type Result = { steps: { step: number; state: string; command?: string }[]; stale?: true };

async function removeWith(w: ReturnType<typeof world>, name: string, at: number, change: () => void) {
  let ran = false;
  let out: { response: Awaited<ReturnType<typeof run<Result>>>; steps: string[][] } | null = null;
  await withWorld(
    w,
    name,
    async (service, r) => {
      const token = (await reviewed(service, r, REMOVE)).workbenchToken;
      const from = service.runner.calls.length;
      const response = await run<Result>(service, r, token);
      out = { response, steps: stepsOf(service, from).map((a) => a.slice(1, 3)) };
    },
    {
      submoduleManageCheckpoint: (step) => {
        if (step !== at || ran) return;
        ran = true;
        change();
      },
    },
  );
  return out!;
}
const states = (r: { result?: Result }) => r.result!.steps.map((s) => [s.step, s.state]);

describe("T025 a change before step 1 refuses STALE_SELECTION and runs no step", () => {
  const cases: [string, (w: ReturnType<typeof world>) => void][] = [
    ["an untracked file in the submodule", (w) => writeFileSync(join(subDir(w), "new.txt"), "user work\n")],
    ["a commit in the submodule", (w) => g(w, subDir(w), ["commit", "-q", "--allow-empty", "-m", "local"])],
    ["a moved submodule HEAD", (w) => g(w, subDir(w), ["checkout", "-q", "--detach", w.solo.first])],
    ["a .gitmodules edit", (w) => writeFileSync(join(w.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" })],
    ["a staged gitlink", (w) => (g(w, subDir(w), ["checkout", "-q", "--detach", w.solo.first]), g(w, w.sup.dir, ["add", "--", CORE]))],
    ["an ignored file", (w) => (writeFileSync(join(w.sup.dir, ".git", "modules", "libs", "core", "info", "exclude"), "*.log\n"), writeFileSync(join(subDir(w), "keep.log"), "x\n"))],
  ];
  for (const [label, change] of cases) {
    caseTest(TASK, label, SHELL, async () => {
      const w = world(`f025-stale1-${label.replaceAll(" ", "-").replaceAll(".", "")}`);
      const { response, steps } = await removeWith(w, `f025-stale1-${cases.findIndex((c) => c[0] === label)}`, 1, () => change(w));
      expect(outcome(response)).toEqual(STALE);
      expect(steps).toEqual([]);
      expect(states(response)).toEqual([[1, "not-done"], [2, "not-done"], [3, "not-done"]]);
      expect(response.result!.stale).toBe(true);
      expect(existsSync(join(subDir(w), "solo.txt"))).toBe(true);
    }, TIMEOUT_MS);
  }
});

describe("T025 a change before step 2 stops the run after step 1", () => {
  caseTest(TASK, "a file in the emptied folder stays, and the result names step 1 as done", SHELL, async () => {
    const w = world("f025-stale2-file");
    const { response, steps } = await removeWith(w, "f025-stale2-file", 2, () => writeFileSync(join(subDir(w), "late.txt"), "user work\n"));
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    expect(steps).toEqual([["submodule", "deinit"]]);
    // Deinit removes the settings section, so step 3 has nothing left to do.
    expect(states(response)).toEqual([[1, "not-done"], [2, "not-done"], [3, "done"]]);
    expect(response.result!.stale).toBe(true);
    expect(existsSync(join(subDir(w), "late.txt"))).toBe(true);
  }, TIMEOUT_MS);

  caseTest(TASK, "a .gitmodules edit after step 1 stops before git rm", SHELL, async () => {
    const w = world("f025-stale2-gitmodules");
    const { response, steps } = await removeWith(w, "f025-stale2-gitmodules", 2, () => writeFileSync(join(w.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" }));
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    expect(steps).toEqual([["submodule", "deinit"]]);
    expect(states(response)).toEqual([[1, "done"], [2, "not-done"], [3, "done"]]);
  }, TIMEOUT_MS);

  caseTest(TASK, "a staged gitlink after step 1 stops before git rm", SHELL, async () => {
    const w = world("f025-stale2-gitlink");
    const { response, steps } = await removeWith(w, "f025-stale2-gitlink", 2, () => g(w, w.sup.dir, ["update-index", "--cacheinfo", `160000,${w.solo.first},${CORE}`]));
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    expect(steps).toEqual([["submodule", "deinit"]]);
    expect(response.result!.stale).toBe(true);
    expect(g(w, w.sup.dir, ["ls-files", "--stage", "--", CORE])).toContain(w.solo.first);
  }, TIMEOUT_MS);
});

describe("T025 a settings section before step 3 (FR-005)", () => {
  const key = `submodule.${CORE}.note`;
  const own = (w: ReturnType<typeof world>) => Object.keys(localConfig(w, w.sup.dir)).filter((k) => k.startsWith("submodule."));
  const write = (w: ReturnType<typeof world>) => () => g(w, w.sup.dir, ["config", "--local", key, "user"]);

  caseTest(TASK, "a section that the confirmation did not name stays, and the result names step 2 as done", SHELL, async () => {
    const w = world("f025-stale3-new", { checkout: false });
    const { response, steps } = await removeWith(w, "f025-stale3-new", 3, write(w));
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    expect(steps).toEqual([["rm", "-q"]]);
    expect(states(response)).toEqual([[2, "done"], [3, "not-done"]]);
    // The command of step 3 would delete the section of the user.
    expect(response.result!.steps.map((s) => s.command)).toEqual([undefined, undefined]);
    expect(response.result!.stale).toBe(true);
    expect(own(w)).toEqual([key]);
  }, TIMEOUT_MS);

  caseTest(TASK, "a section that the confirmation named goes as it is at step 3", SHELL, async () => {
    const w = world("f025-stale3-named", { checkout: false });
    g(w, w.sup.dir, ["submodule", "init", "-q", "--", CORE]);
    const { response, steps } = await removeWith(w, "f025-stale3-named", 3, write(w));
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(steps).toEqual([["rm", "-q"], ["config", "--local"]]);
    expect(own(w)).toEqual([]);
  }, TIMEOUT_MS);
});
