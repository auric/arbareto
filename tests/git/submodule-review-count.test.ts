// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 FR-114, T156: each submodule counts once, with 256 cloned flat rows (contract Δ12 "Submodule count").

import { describe, expect } from "bun:test";
import { join } from "node:path";
import type { SubmodulePlanRow } from "../../src/contracts/submodules";
import { printOrigin } from "../origin";
import { removeTree, serviceEnv, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { countPath, flatName, flatWorld } from "./submodule-count-fixture";
import { outcome, readOk, SUCCEEDED, valuesOf, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";
import { objectsWith, resultsOf, refusalsOf, sendUpdate, TEXTS, treeGit, underTestSubmodule, updateSubmodules, type SubmoduleReview, type TreeWorld } from "./submodule-harness";
import { SHELL, review, reviewedTree, withTree, addUncloned } from "./submodule-review-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("submodule count (004 FR-114, contract Δ12 \"Submodule count\", \"Kept-directory walk\")", () => {
  const MINUTE_MS = 60_000;
  const countCase = (name: string, fn: () => Promise<void>, minutes = 10) => caseTest("T156", name, SHELL, fn, minutes * MINUTE_MS);
  // Contract §5 "Ordinary read deadline": `updateSubmodules` has no total read deadline. This wait is a test budget.
  const UPDATE_WAIT_MS = 15 * MINUTE_MS;
  let flatShared: TreeWorld | null = null;
  const flat = () => (flatShared ??= flatWorld("t156-flat", 256));
  const modulesOf = (w: TreeWorld) => join(w.sup, ".git", "modules");
  const leafUrl = (w: TreeWorld) => join(w.root, "leaf.git").replaceAll("\\", "/");
  // git-submodule(1) `status`: a leading space means that the checked-out commit equals the recorded commit.
  const statusLines = (w: TreeWorld) => treeGit(w, w.sup, ["submodule", "status", "--recursive"]).split("\n").filter((line) => line !== "");
  const limitTexts = (r: SubmoduleReview) => r.refusals.filter((x) => x.reason === "limit").map((x) => x.text);
  async function scopedReview(service: Service, repositoryId: string, path: string): Promise<SubmoduleReview> {
    const read = await readOk(service, repositoryId);
    const response = await service.request("reviewSubmodules", { snapshotId: read.snapshotId, scope: { path } }, { repositoryId, repositoryGeneration: read.generation });
    return {
      read,
      response,
      token: valuesOf(response.result, "submoduleReviewToken")[0] as string | undefined,
      rows: objectsWith<SubmodulePlanRow>(response.result, ["rowId", "action"]),
      programs: [],
      refusals: refusalsOf(response.result),
    };
  }

  countCase(
    "case 1: 256 cloned rows with flat names give no refusal and a token, and the update leaves every row unchanged",
    async () => {
      const w = flat();
      const before = statusLines(w);
      await withService({ name: "t156-flat-update", environment: serviceEnv(w.env) }, async (service) => {
        const { repositoryId, r } = await reviewedTree(service, w);
        expect({ outcome: outcome(r.response), rows: r.rows.length, refusals: r.refusals.map((x) => [x.reason, x.path]), token: typeof r.token, actions: [...new Set(r.rows.map((row) => row.action))] }).toEqual({
          outcome: SUCCEEDED,
          rows: 256,
          refusals: [],
          token: "string",
          actions: ["none"],
        });
        await underTestSubmodule("submodule-update");
        const updated = await service.response(sendUpdate(service, repositoryId, r), UPDATE_WAIT_MS);
        const states = resultsOf(updated).map((row) => row.state);
        expect({ outcome: outcome(updated), rows: states.length, changed: states.filter((s) => s !== "unchanged") }).toEqual({ outcome: SUCCEEDED, rows: 256, changed: [] });
      });
      const after = statusLines(w);
      expect({ rows: before.length, moved: before.filter((line) => !line.startsWith(" ")), after }).toEqual({ rows: 256, moved: [], after: before });
    },
    25,
  );

  // C2: a prefix match takes `modules/s0001` for the Git directory of row `s000`. The 256 cloned rows keep their Git directories for it.
  // T160 (FR-115): the 768 rows without a clone fill the bound of 1,024.
  for (const rowless of ["old", "s0001"]) {
    countCase(`case 2a: 256 cloned flat rows, 768 rows without a clone, and the kept Git directory modules/${rowless} without a row give limit`, async () => {
      const w = flat();
      const kept = join(modulesOf(w), rowless);
      if (rowless === "s0001") expect(flatName(0)).toBe("s000");
      treeGit(w, w.root, ["clone", "-q", "--bare", leafUrl(w), kept]);
      const remove = addUncloned(w, 256, 1_024);
      try {
        await withTree(w, `t156-rowless-${rowless}`, async (service) => {
          const { r } = await reviewedTree(service, w);
          expect({ outcome: outcome(r.response), rows: r.rows.length, limit: limitTexts(r) }).toEqual({ outcome: SUCCEEDED, rows: 1_024, limit: [TEXTS.limit] });
        });
      } finally {
        remove();
        removeTree(kept);
      }
    });
  }

  countCase("case 2b: 256 cloned flat rows and 769 rows without a clone give limit", async () => {
    const w = flat();
    const remove = addUncloned(w, 256, 1_025);
    try {
      await withTree(w, "t156-flat-1025", async (service) => {
        const { r } = await reviewedTree(service, w);
        expect({ outcome: outcome(r.response), rows: r.rows.length, limit: limitTexts(r) }).toEqual({ outcome: SUCCEEDED, rows: 1_025, limit: [TEXTS.limit] });
      });
    } finally {
      remove();
    }
  });

  countCase("case 5: a scoped review of one row of 256 cloned flat rows gives that row without a refusal, and its update leaves it unchanged", async () => {
    const w = flat();
    const path = countPath(100);
    await withTree(w, "t156-scoped", async (service) => {
      await review();
      const { repositoryId } = await service.register(w.sup);
      const r = await scopedReview(service, repositoryId, path);
      expect({ outcome: outcome(r.response), rows: r.rows.map((row) => [row.path, row.action]), refusals: r.refusals.map((x) => x.reason), token: typeof r.token }).toEqual({
        outcome: SUCCEEDED,
        rows: [[path, "none"]],
        refusals: [],
        token: "string",
      });
      await underTestSubmodule("submodule-update");
      const updated = await updateSubmodules(service, repositoryId, r);
      expect({ outcome: outcome(updated), rows: resultsOf(updated).map((row) => [row.path, row.state]) }).toEqual({ outcome: SUCCEEDED, rows: [[path, "unchanged"]] });
    });
  });
});
