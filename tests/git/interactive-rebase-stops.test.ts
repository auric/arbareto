// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T025 and T026: the plan.md D8 stop kinds of an own rebase, and the plan.md D9 Continue, Skip, and Abort rules.

import { describe, expect } from "bun:test";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitText, readOk, withService } from "./hunk-harness";
import { startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { reviewed, reviewSync, sendSync } from "./sync-harness";

for (const module of ["interactive-rebase", "rebase-state", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T025";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const THREE = ["a", "b", "c"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
const unavailable = (reason: string) => ({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });

async function target(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await service.register(repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
}
const refusal = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

describe("interactive-rebase stops (plan.md D8, D9)", () => {
  caseTest(TASK, "an Edit stop gives kind edit with the step and its plan; unstaged changes refuse Continue; Continue ends the rebase and removes the plan", SHELL, () =>
    withService({ name: "f023-edit" }, async (service) => {
      const t = twin("edit", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }];
      const started = await startRebase(service, t.app, t.base, rows);
      const { outputTail: _tail, ...stop } = started.run?.result as { outputTail?: string };
      expect({ state: started.run?.state, code: started.run?.code, result: stop }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "interactive-rebase", outcome: "stopped", rebase: { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true } } });
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
      writeFileSync(join(t.app, "a.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.app), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));
      writeFileSync(join(t.app, "a.txt"), "a\n");
      const r = await target(service, t.app);
      const done = await service.response(sendSync(service, r, (await reviewed(service, r, { action: "continue" })).syncReviewToken));
      expect(done.state).toBe("succeeded");
      expect(existsSync(join(t.app, ".git", "rebase-merge"))).toBe(false);
      expect(gitText(t.app, ["log", "--format=%s", "-3"]).trim().split("\n")).toEqual(["c", "b", "a"]);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a conflict at a moved row gives kind conflict; a missing plan refuses Continue and Skip with rebase-plan-missing, and Abort stays", SHELL, () =>
    withService({ name: "f023-conflict" }, async (service) => {
      const t = twin("conflict", [
        { file: "f.txt", text: "one\n", message: "one\n" },
        { file: "f.txt", text: "two\n", message: "two\n" },
      ]);
      const [one, two] = t.ids as [string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: two, action: "pick" }, { oid: one, action: "pick" }]);
      const result = started.run?.result as { outcome: string; rebase: { kind: string; own: boolean; planPresent: boolean } };
      expect({ outcome: result.outcome, kind: result.rebase.kind, own: result.rebase.own, planPresent: result.rebase.planPresent }).toEqual({ outcome: "stopped", kind: "conflict", own: true, planPresent: true });
      for (const name of readdirSync(service.runner.rebasePlans)) rmSync(join(service.runner.rebasePlans, name), { recursive: true });
      gitText(t.app, ["checkout", "--theirs", "--", "f.txt"]);
      gitText(t.app, ["add", "--", "f.txt"]);
      for (const action of ["continue", "skip"]) expect({ action, ...refusal(await reviewSync(service, await target(service, t.app), { action })) }).toEqual({ action, ...unavailable("rebase-plan-missing") });
      expect((await reviewSync(service, await target(service, t.app), { action: "abort" })).state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );
});
