// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T012: the row facts of data-model §1 through the Remove and Initialize plans, in a main and in a linked worktree.

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { CORE, g, reviewed, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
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
