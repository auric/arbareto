// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T017: stale reviews, the test seam between the run's observe and Git's start (research.md P6), and plan removal (plan.md D5).

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, until, withService } from "./hunk-harness";
import { startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

for (const module of ["interactive-rebase", "rebase-state", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T017";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const THREE = ["a", "b", "c"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));

describe("interactive-rebase stale facts", () => {
  caseTest(TASK, "a digest of an older range gives STALE_REVIEW range-changed", SHELL, () =>
    withService({ name: "f023-stale" }, async (service) => {
      const t = twin("stale", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: b, action: "pick" }, { oid: a, action: "pick" }, { oid: c, action: "pick" }];
      const { review } = await startRebase(service, t.app, t.base, rows, [], { digest: "0".repeat(64) });
      expect({ state: review.state, code: review.code, result: review.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "range-changed" } });
    }),
    TIMEOUT_MS,
  );

  let seamRepo = "";
  caseTest(TASK, "a HEAD change at the seam gives the program `stale` result, range-changed, and no change by Git", SHELL, () =>
    withService({ name: "f023-seam", rebaseCheckpoint: () => void git(seamRepo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "outside"]) }, async (service) => {
      const t = twin("seam", THREE);
      seamRepo = t.app;
      const [a, b, c] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }, { oid: c, action: "pick" }]);
      expect(started.run).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "interactive-rebase", reason: "range-changed" } });
      expect(gitText(t.app, ["log", "--format=%s", "-2"]).trim().split("\n")).toEqual(["outside", "c"]);
      expect(existsSync(join(t.app, ".git", "rebase-merge"))).toBe(false);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  const name = "f023-sweep";
  const leftover = crypto.randomUUID();
  caseTest(TASK, "service start removes a plan without its marker and keeps other names", SHELL, async () => {
    const plans = join(fixtureDir(name), "launch", "rebase-plans");
    mkdirSync(join(plans, leftover), { recursive: true });
    mkdirSync(join(plans, "keep-me"), { recursive: true });
    writeFileSync(join(plans, leftover, "meta.json"), JSON.stringify({ planId: leftover, gitDirectory: join(fixtureDir(name), "absent", ".git") }));
    await withService({ name }, async (service) => {
      await until(() => !existsSync(join(service.runner.rebasePlans, leftover)), "plan sweep");
      expect(readdirSync(service.runner.rebasePlans)).toEqual(["keep-me"]);
    });
  }, TIMEOUT_MS);
});
