// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T024: a Remove step that ends early, and Cancel between steps (spec FR-028, FR-029, plan.md D4).
// The runner double ends a step call without a process, as a closed Job does. Fresh reads give each step state.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { CORE, g, outcome, reviewed, run, stepsOf, withWorld, world, WITH_EFFECTS } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T024";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const REMOVE = { action: "submodule-remove", path: CORE };
type Step = { step: number; state: string; exitCode?: number | null; command?: string | null };
const view = (steps: Step[]) => steps.map((s) => [s.step, s.state, s.exitCode === undefined ? "-" : s.exitCode, s.state === "done" ? s.command === undefined : typeof s.command]);
// The step call of each word (research.md R4 step argv).
const isStep = (args: readonly string[], word: string) => (word === "config" ? args.includes("--remove-section") : word === "deinit" ? args[2] === "deinit" : args[1] === "rm");

describe("T024 a step that ends without its exit", () => {
  for (const [label, word, checkout, expected] of [
    ["step 1 (deinit)", "deinit", true, { outcome: { state: "failed", code: "GIT_FAILED" }, steps: [[1, "not-done", null, "string"], [2, "not-done", "-", "string"], [3, "not-done", "-", "string"]] }],
    ["step 2 (rm)", "rm", true, { outcome: WITH_EFFECTS, steps: [[1, "done", "-", true], [2, "not-done", null, "string"], [3, "done", "-", true]] }],
    ["step 3 (config)", "config", false, { outcome: WITH_EFFECTS, steps: [[2, "done", "-", true], [3, "not-done", null, "string"]] }],
  ] as const) {
    caseTest(TASK, `${label}: the result lists the step states and the commands of the open steps`, SHELL, async () => {
      const w = world(`f025-kill-${word}`, { checkout });
      if (!checkout) g(w, w.sup.dir, ["submodule", "init", "-q", "--", CORE]);
      await withWorld(w, `f025-kill-${word}`, async (service, r) => {
        const token = (await reviewed(service, r, REMOVE)).workbenchToken;
        service.runner.inject.exit = (call) => (isStep(call.arguments, word) ? null : undefined);
        const response = await run<{ steps: Step[] }>(service, r, token);
        service.runner.inject.exit = undefined;
        expect({ outcome: outcome(response), steps: view(response.result!.steps) }).toEqual(expected as never);
      });
    }, TIMEOUT_MS);
  }
});

describe("T024 mutations after an unknown outcome", () => {
  caseTest(TASK, "001 FR-023: a failed reconciliation read gives unknown, the next mutation refuses STATE_UNKNOWN, and a refresh opens the repository again", SHELL, async () => {
    const w = world("f025-remove-blocked");
    await withWorld(w, "f025-remove-blocked", async (service, r) => {
      const [first, second] = [await reviewed(service, r, REMOVE), await reviewed(service, r, { action: "submodule-sync", path: null })];
      const from = service.runner.calls.length;
      service.runner.inject.exit = (call) => (stepsOf(service, from).some((a) => a[1] === "rm") && !isStep(call.arguments, "rm") ? 128 : undefined);
      const response = await run<{ steps: Step[] }>(service, r, first.workbenchToken);
      service.runner.inject.exit = undefined;
      expect({ outcome: outcome(response), steps: view(response.result!.steps) }).toEqual({ outcome: { state: "unknown", code: "STATE_UNKNOWN" }, steps: [[1, "unknown", "-", "string"], [2, "unknown", "-", "string"], [3, "unknown", "-", "string"]] });
      const steps = stepsOf(service, from).length;
      expect(outcome(await service.request("runWorkbench", { workbenchToken: second.workbenchToken, start: true }, { repositoryId: r.repositoryId }))).toEqual({ state: "rejected", code: "STATE_UNKNOWN" });
      expect(stepsOf(service, from).length).toBe(steps);
      const refreshed = await service.readWorkspace(r.repositoryId, { refresh: true, check: "full" });
      expect({ ...outcome(refreshed), recoveryState: refreshed.result?.recoveryState }).toEqual({ state: "succeeded", code: undefined, recoveryState: "ready" });
      const next = { ...r, generation: refreshed.result!.generation };
      expect(outcome(await run(service, next, (await reviewed(service, next, { action: "submodule-sync", path: null })).workbenchToken))).toEqual({ state: "succeeded", code: undefined });
    });
  }, TIMEOUT_MS);
});

describe("T024 Cancel between steps", () => {
  caseTest(TASK, "Cancel at the check before step 2 stops the run; step 1 stays done", SHELL, async () => {
    const w = world("f025-cancel-between");
    let cancel: (() => Promise<unknown>) | null = null;
    await withWorld(
      w,
      "f025-cancel-between",
      async (service, r) => {
        const token = (await reviewed(service, r, REMOVE)).workbenchToken;
        cancel = () => service.cancel(service.runner.calls.at(-1)!.operationId);
        const from = service.runner.calls.length;
        const response = await run<{ steps: Step[] }>(service, r, token);
        expect(stepsOf(service, from).map((a) => a.slice(1, 3))).toEqual([["submodule", "deinit"]]);
        expect({ outcome: outcome(response), steps: view(response.result!.steps) }).toEqual({ outcome: WITH_EFFECTS, steps: [[1, "done", "-", true], [2, "not-done", "-", "string"], [3, "done", "-", true]] });
      },
      {
        submoduleManageCheckpoint: async (step) => {
          if (step === 2) await cancel!();
        },
      },
    );
  }, TIMEOUT_MS);
});
