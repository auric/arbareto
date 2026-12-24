// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T016: an Add clone that ends early, and an external change before the run (spec FR-005, FR-018, plan.md D3).
// The result lists exactly the parts that a fresh read finds. It claims no rollback.

import { describe, expect } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { until, valuesOf } from "./hunk-harness";
import { caseTest, type Capability, type Service } from "./service-harness";
import { bytesBelow, g, outcome, reviewed, run, stepsOf, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T016";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const NEW = "libs/new";
type AddRun = { added: boolean; parts: Record<string, boolean> };
const isAdd = (args: readonly string[]) => args[1] === "submodule" && args[2] === "add";

// The five parts of data-model §4, read by the test with Git and the file system.
function partsOf(w: ReturnType<typeof world>): Record<string, boolean> {
  const folder = join(w.sup.dir, "libs", "new");
  return {
    storedRepository: existsSync(join(w.sup.dir, ".git", "modules", "libs", "new")),
    folder: existsSync(folder) && readdirSync(folder).length > 0,
    modulesSection: readFileSync(join(w.sup.dir, ".gitmodules"), "utf8").includes(`[submodule "${NEW}"]`),
    indexEntry: g(w, w.sup.dir, ["ls-files", "-s", "--", NEW]).startsWith("160000 "),
    settingsSection: g(w, w.sup.dir, ["config", "--local", "--get-regexp", `^submodule\\.${NEW.replace("/", "/")}\\.`], [0, 1]) !== "",
  };
}

// The outcome and the whole result are exact, so an extra claim turns a case red. `ends` are the fields of the step end.
async function addEnded(name: string, url: (w: ReturnType<typeof world>) => string, arm: (service: Service) => () => void, want: { state: string; code: string }, ends: object) {
  const w = world(name);
  let ended: { outcome: unknown; result: Record<string, unknown> } | null = null;
  await withWorld(w, name, async (service, r) => {
    const rv = await reviewed(service, r, { action: "submodule-add", url: url(w), path: NEW, branch: null });
    const release = arm(service);
    try {
      const response = await run<AddRun>(service, r, rv.workbenchToken);
      ended = { outcome: outcome(response), result: { ...response.result!, outputTail: undefined } };
    } finally {
      release();
    }
  });
  const parts = partsOf(w);
  // Git removed its own clone folders in each case. `addWithPart` holds the cases with a part.
  expect(Object.values(parts).some(Boolean)).toBe(false);
  expect(ended!).toEqual({ outcome: want, result: { action: "submodule-add", added: false, parts, nested: false, ...ends } });
}

describe("T016 the clone ends early", () => {
  caseTest(TASK, "a non-zero exit (a missing remote): the parts come from a fresh read", SHELL, async () => {
    await addEnded("f025-add-missing", (w) => `${w.root.replaceAll("\\", "/")}/missing.git`, () => () => {}, { state: "failed", code: "GIT_FAILED" }, { exitCode: 128 });
  }, TIMEOUT_MS);

  // The clone runs under the policy `network`, so its time limit is the ceiling, not the deadline (contract §6 "Process fields").
  caseTest(TASK, "a time limit ends the clone: the parts come from a fresh read", SHELL, async () => {
    await addEnded("f025-add-deadline", (w) => w.solo.url, (service) => {
      service.runner.inject.limits = { ceilingMs: 1 };
      return () => void (service.runner.inject.limits = {});
    }, { state: "failed", code: "DEADLINE" }, { exitCode: null });
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel during the clone: the parts come from a fresh read", SHELL, async () => {
    await addEnded("f025-add-cancel", (w) => w.solo.url, (service) =>
      service.runner.holdStart((call) => {
        if (isAdd(call.arguments)) void service.cancel(call.operationId);
        return false;
      }), { state: "canceled", code: "CANCELED" }, { canceled: true });
  }, TIMEOUT_MS);
});

// Feature 025 contract Δ5 `canceled`: only the cancel flag of the operation sets it (plan.md "Texts" `addCancelled`).
// The test writes a stored repository folder while the clone step waits, so the fresh read finds a part in both cases.
describe("T016 the cancel marker of an add with effects", () => {
  async function addWithPart(name: string, cancel: boolean) {
    const w = world(name);
    let result: (AddRun & { canceled?: unknown }) | null = null;
    let state: unknown = null;
    await withWorld(w, name, async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      const match = (c: { arguments: readonly string[] }) => isAdd(c.arguments);
      const release = service.runner.holdStart(match);
      let requestId: string | null = null;
      try {
        requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
        await until(() => service.runner.calls.some(match), "clone step", TIMEOUT_MS);
        const stored = join(w.sup.dir, ".git", "modules", "libs", "new");
        mkdirSync(stored, { recursive: true });
        writeFileSync(join(stored, "part.txt"), "x\n");
        if (cancel) await service.cancel(await service.operationId(requestId));
      } finally {
        release();
      }
      const response = await service.response<AddRun & { canceled?: unknown }>(requestId!);
      state = outcome(response).state;
      result = response.result!;
    });
    const r = result!;
    expect({ state, added: r.added, stored: r.parts.storedRepository }).toEqual({ state: "failed-with-effects", added: false, stored: true });
    expect(r.parts).toEqual(partsOf(w));
    return r;
  }

  caseTest(TASK, "Cancel with a part left: the result carries canceled true", SHELL, async () => {
    expect((await addWithPart("f025-add-cancel-marker", true)).canceled).toBe(true);
  }, TIMEOUT_MS);

  caseTest(TASK, "a failed add with a part left and no Cancel carries no cancel marker", SHELL, async () => {
    expect("canceled" in (await addWithPart("f025-add-no-cancel-marker", false))).toBe(false);
  }, TIMEOUT_MS);
});

describe("T016 an external change before the run refuses STALE_SELECTION with no step", () => {
  for (const [label, change] of [
    ["a file appears in the folder", (w: ReturnType<typeof world>) => (mkdirSync(join(w.sup.dir, "libs", "new"), { recursive: true }), writeFileSync(join(w.sup.dir, "libs", "new", "user.txt"), "x\n"))],
    ["a .gitmodules change", (w: ReturnType<typeof world>) => writeFileSync(join(w.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" })],
  ] as const) {
    caseTest(TASK, label, SHELL, async () => {
      const w = world(`f025-add-stale-${label.length}`);
      await withWorld(w, `f025-add-stale-${label.length}`, async (service, r) => {
        const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
        change(w);
        const before = bytesBelow(w.root);
        const from = service.runner.calls.length;
        expect(outcome(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_SELECTION" });
        expect(stepsOf(service, from)).toEqual([]);
        // The run repeats the review reads with Git. Every process of the refused run is such a read.
        expect(service.runner.calls.slice(from).filter((c) => c.environmentPolicy !== "read")).toEqual([]);
        expect(bytesBelow(w.root)).toEqual(before);
      });
      expect(existsSync(join(w.sup.dir, ".git", "modules", "libs", "new"))).toBe(false);
    }, TIMEOUT_MS);
  }
});

describe("T016 the stall notice of the clone step", () => {
  // The clone step arguments hold the URL, so the notice gives the text and no copyable command (contract §6 "Activity and stall notice").
  caseTest(TASK, "a stalled clone step: the stall remedy has the text and no command", SHELL, async () => {
    const w = world("f025-add-stall");
    await withWorld(w, "f025-add-stall", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      const match = (c: { arguments: readonly string[] }) => isAdd(c.arguments);
      const release = service.runner.holdStart(match);
      let requestId: string | null = null;
      try {
        requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
        await until(() => service.runner.calls.some(match), "clone step", TIMEOUT_MS);
        const operationId = await service.operationId(requestId);
        expect(service.runner.activity(match, "stalled")).toBe(1);
        const id = requestId;
        await until(() => (service.progress as { requestId?: string; stalled?: unknown }[]).some((p) => p.requestId === id && p.stalled === true), "stalled progress event");
        expect(valuesOf((await service.getOperation(operationId)).result, "stallRemedy")).toEqual([{ text: expect.any(String) }]);
      } finally {
        release();
      }
      expect(outcome(await service.response(requestId!))).toEqual({ state: "succeeded", code: undefined });
    });
  }, TIMEOUT_MS);
});
