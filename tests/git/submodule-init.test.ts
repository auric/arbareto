// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T034: the `submodule-init` action (spec FR-050, FR-051, plan.md D6, research.md R6).
// An inactive row is a row that Git reads as not active: `active=false`, or outside a set `submodule.active`, or no settings URL (spec FR-050).

import { describe, expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, CORE, expectSafeSteps, g, localConfig, outcome, refusalOf, refused, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T034";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const INIT = { action: "submodule-init", path: CORE };
const inactive = (name: string, explicitFalse: boolean, pathspec = true) => {
  const w = world(name, { checkout: false });
  if (pathspec) g(w, w.sup.dir, ["config", "--local", "submodule.active", "nomatch"]);
  if (explicitFalse) g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.active`, "false"]);
  return w;
};

describe("T034 Initialize an inactive row", () => {
  const cases: [string, string, boolean, boolean][] = [
    ["active=false", "false", true, true],
    ["outside the submodule.active pathspec", "pathspec", false, true],
    // US4 case: Git reads the explicit `false` first. Without `submodule.active`, the 004 review marks no row inactive.
    ["active=false without submodule.active", "false-only", true, false],
  ];
  for (const [label, key, explicitFalse, pathspec] of cases) {
    caseTest(TASK, `${label}: the row becomes active with its URL, and no clone happens`, SHELL, async () => {
      const w = inactive(`f025-init-${key}`, explicitFalse, pathspec);
      await withWorld(w, `f025-init-${key}`, async (service, r) => {
        const rv = await reviewed(service, r, INIT);
        expect(rv.plan).toEqual({
          row: expect.objectContaining({ path: CORE, name: CORE, active: false, checkedOut: false, storedRepository: null, urlModules: "../solo.git", urlSettings: null }),
          values: { url: "../solo.git", update: null },
        });
        const from = service.runner.calls.length;
        const response = await run<{ values: { active: string | null; url: string | null; update: string | null } }>(service, r, rv.workbenchToken);
        expect(outcome(response)).toEqual(SUCCEEDED);
        expect(response.result!.values).toEqual({ active: "true", url: w.solo.url, update: null });
        const steps = stepsOf(service, from);
        expect(steps.map((a) => a.slice(-4))).toEqual([["submodule", "init", "--", `:(literal)${CORE}`]]);
        expectSafeSteps(steps);
      });
      const config = localConfig(w, w.sup.dir);
      expect([config[`submodule.${CORE}.active`]?.at(-1), config[`submodule.${CORE}.url`]?.at(-1)]).toEqual(["true", w.solo.url]);
      expect(existsSync(join(w.sup.dir, ".git", "modules"))).toBe(false);
      expect(existsSync(join(subDir(w), "solo.txt"))).toBe(false);
    }, TIMEOUT_MS);
  }
});

describe("T034 refusals", () => {
  caseTest(TASK, "an active row refuses active", SHELL, async () => {
    const w = world("f025-init-active", { checkout: false });
    g(w, w.sup.dir, ["submodule", "init", "-q", "--", CORE]);
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-init-active", async (service, r) => {
      expect(refusalOf(await review(service, r, INIT))).toEqual(refused("active"));
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  // Git `submodule.c` `is_submodule_active` reads the key with `repo_config_get_bool`, which dies on a value that is no boolean.
  caseTest(TASK, "a submodule.<name>.active value that is no boolean refuses active-value", SHELL, async () => {
    const w = inactive("f025-init-active-value", false, false);
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.active`, "maybe"]);
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-init-active-value", async (service, r) => {
      expect(refusalOf(await review(service, r, INIT))).toEqual(refused("active-value"));
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "an update mode !command in .gitmodules refuses update-mode", SHELL, async () => {
    const w = inactive("f025-init-mode", true);
    const path = join(w.sup.dir, ".gitmodules");
    writeFileSync(path, `${readFileSync(path, "utf8")}\tupdate = !true\n`);
    g(w, w.sup.dir, ["commit", "-q", "-a", "-m", "mode"]);
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-init-mode", async (service, r) => {
      expect(refusalOf(await review(service, r, INIT))).toEqual(refused("update-mode"));
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "a .gitmodules URL change after the review refuses STALE_SELECTION with no step", SHELL, async () => {
    const w = inactive("f025-init-stale", true);
    await withWorld(w, "f025-init-stale", async (service, r) => {
      const rv = await reviewed(service, r, INIT);
      const path = join(w.sup.dir, ".gitmodules");
      writeFileSync(path, readFileSync(path, "utf8").replace("../solo.git", "../other.git"));
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(stepsOf(service, from)).toEqual([]);
    });
  }, TIMEOUT_MS);

  // Trust gates only a repository-controlled program. T005 probe: `submodule init` runs the parent `core.fsmonitor`.
  caseTest(TASK, "missing parent trust refuses TRUST_REQUIRED for a parent core.fsmonitor and starts no program", SHELL, async () => {
    const w = inactive("f025-init-trust", true);
    g(w, w.sup.dir, ["config", "--local", "core.fsmonitor", `printf x >> '${join(w.root, "fsmonitor.marker").replaceAll("\\", "/")}'`]);
    const before = bytesBelow(w.root);
    await withWorld(
      w,
      "f025-init-trust",
      async (service, r) => {
        const response = await review(service, r, INIT);
        expect<unknown>({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
      },
      {},
      false,
    );
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);
});
