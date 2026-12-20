// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// This import stays first. A module that registers an action at load time and that `workbench-review.ts` reaches throws a ReferenceError here.
// The check needs a fresh module cache: `--isolate` or `--parallel`, as `test:contracts` and `tests/run.ts` use.
import { createWorkbench, type WorkbenchOptions } from "../../src/git-service/workbench-review";
import "../../src/git-service/session";
import { expect, test } from "bun:test";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/workbench-review.ts", import.meta.dir);

test("workbench-review loads first, and the session registers merge and rebase", () => {
  const workbench = createWorkbench({} as WorkbenchOptions);
  expect(workbench.handles("merge")).toBe(true);
  expect(workbench.handles("rebase")).toBe(true);
});
