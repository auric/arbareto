// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T012: the row facts of data-model §1 through the Remove and Initialize plans, in a main and in a linked worktree.

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { reviewSubmodules, rowOf } from "./submodule-harness";
import { CORE, g, reviewed, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
printOrigin("../../src/git-service/submodule-review.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T012";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const gitPathOf = (w: ReturnType<typeof world>, dir: string) => g(w, dir, ["rev-parse", "--path-format=absolute", "--git-path", `modules/${CORE}`]).trim();

describe("T012 SubmoduleRowFacts", () => {
  caseTest(TASK, "a checked-out row in the main worktree", SHELL, async () => {
    const w = world("f025-rows-main");
    const row = { path: CORE, name: CORE, gitlink: w.solo.second, active: true, checkedOut: true, storedRepository: gitPathOf(w, w.sup.dir), urlModules: "../solo.git", urlSettings: w.solo.url };
    await withWorld(w, "f025-rows-main", async (service, r) => {
      expect(((await reviewed(service, r, { action: "submodule-remove", path: CORE })).plan as { row: unknown }).row).toEqual(row);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a checked-out row in a linked worktree names the stored repository below the linked Git folder", SHELL, async () => {
    const w = world("f025-rows-linked", { checkout: false });
    const linked = join(w.root, "linked");
    g(w, w.sup.dir, ["worktree", "add", "-q", "--detach", linked]);
    g(w, linked, ["submodule", "update", "--init", "-q"]);
    const stored = gitPathOf(w, linked);
    expect(stored).toContain("/worktrees/linked/modules/");
    await withWorld({ ...w, sup: { ...w.sup, dir: linked } }, "f025-rows-linked", async (service, r) => {
      const row = ((await reviewed(service, r, { action: "submodule-remove", path: CORE })).plan as { row: { storedRepository: string; checkedOut: boolean } }).row;
      expect({ stored: row.storedRepository, checkedOut: row.checkedOut }).toEqual({ stored, checkedOut: true });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a row that is not checked out has a null stored repository and no settings URL", SHELL, async () => {
    const w = world("f025-rows-absent", { checkout: false });
    g(w, w.sup.dir, ["config", "--local", "submodule.active", "nomatch"]);
    await withWorld(w, "f025-rows-absent", async (service, r) => {
      const plan = (await reviewed(service, r, { action: "submodule-init", path: CORE })).plan as { row: unknown };
      expect(plan.row).toEqual({ path: CORE, name: CORE, gitlink: w.solo.second, active: false, checkedOut: false, storedRepository: null, urlModules: "../solo.git", urlSettings: null });
    });
  }, TIMEOUT_MS);
});

// Feature 025 contract Δ7: the list review row carries Git's `is_submodule_active` fact. The action `skip` has other causes.
// Each case pairs the fact with the action, so a fact derived from `skip` fails at least one case.
describe("T012 the active fact of the list review row", () => {
  // `setup`: "checkout" runs `submodule update --init`; "init" runs `submodule init`, which writes `active=true` and the URL; "none" runs neither.
  const cases: [string, "checkout" | "init" | "none", string[] | null, { active: boolean; action: string }][] = [
    ["a checked-out row", "checkout", null, { active: true, action: "none" }],
    // Without `submodule.active`, the 004 update registers the row. Git reads no settings URL, so the row is not active.
    ["a row without a settings URL", "none", null, { active: false, action: "clone" }],
    // The explicit value wins. The 004 update still acts on the row, because `submodule.active` is unset.
    ["active=false without submodule.active", "init", [`submodule.${CORE}.active`, "false"], { active: false, action: "clone" }],
    ["a row outside the submodule.active pathspec", "none", ["submodule.active", "nomatch"], { active: false, action: "skip" }],
    // The update mode `none` skips an active row.
    ["an active row with the update mode none", "init", [`submodule.${CORE}.update`, "none"], { active: true, action: "skip" }],
  ];
  for (const [label, setup, setting, expected] of cases) {
    caseTest(TASK, label, SHELL, async () => {
      const name = `f025-rows-active-${label.length}`;
      const w = world(name, { checkout: setup === "checkout" });
      if (setup === "init") g(w, w.sup.dir, ["submodule", "init", "-q"]);
      if (setting !== null) g(w, w.sup.dir, ["config", "--local", ...setting]);
      await withWorld(w, name, async (service, r) => {
        const row = rowOf(await reviewSubmodules(service, r.repositoryId), CORE);
        expect<unknown>({ active: row.active, action: row.action }).toEqual(expected);
      });
    }, TIMEOUT_MS);
  }
});
