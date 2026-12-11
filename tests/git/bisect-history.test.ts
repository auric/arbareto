// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T050: bisect labels in the history view and the `bisect` scope (feature 024 contract Δ6, spec FR-016, FR-017, research.md O-1).
// Control: add the bisect refs to the start points; the "no extra rows" case must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun } from "./remote-fixtures";
import { allRows, load, opened } from "./history-view-harness";
import { caseTest } from "./service-harness";
import { hostFor, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { linear, merges, SHELL } from "./bisect-harness";

for (const module of ["history-view", "refs-parser", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T050";
const KIND: Record<string, string> = { bad: "bisect-bad", good: "bisect-good", skip: "bisect-skip" };

describeGit("bisect labels and scope (T050)", () => {
  caseTest(TASK, "FR-016: each bisect ref labels its commit as for-each-ref gives it; the rows stay the rows of the all-branches view without bisect refs", SHELL, async () => {
    const h = hostFor("t050-labels");
    const f = merges(h, "mg");
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.c.G0!]);
    gitRun(h, f.repo, ["bisect", "skip", f.c.d1!], { allowExit: [0, 1, 2, 3, 4] });
    // Only refs/bisect/skip-<orphan> reaches this commit.
    const tree = gitOut(h, f.repo, ["rev-parse", `${f.root}^{tree}`]).trim();
    const orphan = gitOut(h, f.repo, ["commit-tree", "-m", "orphan", tree]).trim();
    gitRun(h, f.repo, ["bisect", "skip", orphan], { allowExit: [0, 1, 2, 3, 4] });
    expect(gitOut(h, f.repo, ["for-each-ref", "--format=%(objectname)", `refs/bisect/skip-${orphan}`]).trim()).toBe(orphan);
    const expected = gitOut(h, f.repo, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/bisect/"])
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => {
        const [oid, name] = l.split(" ") as [string, string];
        const leaf = name.slice("refs/bisect/".length);
        return `${oid} ${KIND[leaf.split("-")[0]!]}`;
      });
    const startRows = gitOut(h, f.repo, ["rev-list", "--branches", "--tags", "--remotes", "HEAD"]).split("\n").filter((l) => l !== "").toSorted();
    await withSync("t050-labels", async (service) => {
      const r = await register(service, f.repo);
      const view = await opened(service, r.repositoryId, r.generation, "all");
      const loaded = await load(service, r.repositoryId, view.viewId, { end: true });
      expect(loaded.state).toBe("succeeded");
      const rows = await allRows(service, r.repositoryId, view.viewId, loaded.result!.rows);
      const labels = rows.flatMap((row) => row.labels.filter((l) => l.kind.startsWith("bisect-")).map((l) => `${row.oid} ${l.kind}`));
      // A label shows only on a row. The orphan has no row, so its skip ref gives no label.
      expect(labels.toSorted()).toEqual(expected.filter((l) => startRows.includes(l.split(" ")[0]!)).toSorted());
      expect(expected.some((l) => l.startsWith(orphan))).toBe(true);
      expect(rows.map((row) => row.oid).toSorted()).toEqual(startRows);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md O-1: openHistory with scope bisect refuses with UNSUPPORTED_BISECT range-unavailable", SHELL, async () => {
    const h = hostFor("t050-scope");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t050-scope", async (service) => {
      const r = await register(service, f.repo);
      const response = await service.request("openHistory", { scope: "bisect" }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
      expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code: "UNSUPPORTED_BISECT", result: { reason: "range-unavailable" } as never });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a symbolic ref under refs/bisect/ gives no label and does not stop the history capture", SHELL, async () => {
    const h = hostFor("t050-symref");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    gitRun(h, f.repo, ["symbolic-ref", "refs/bisect/sym", "refs/heads/main"]);
    expect(gitOut(h, f.repo, ["for-each-ref", "--format=%(symref)", "refs/bisect/sym"]).trim()).toBe("refs/heads/main");
    await withSync("t050-symref", async (service) => {
      const r = await register(service, f.repo);
      const view = await opened(service, r.repositoryId, r.generation, "all");
      const loaded = await load(service, r.repositoryId, view.viewId, { end: true });
      expect(loaded.state).toBe("succeeded");
      const rows = await allRows(service, r.repositoryId, view.viewId, loaded.result!.rows);
      const labels = rows.flatMap((row) => row.labels.filter((l) => l.kind.startsWith("bisect-")).map((l) => `${row.oid} ${l.kind}`));
      expect(labels.toSorted()).toEqual([`${f.tip} bisect-bad`, `${f.root} bisect-good`].toSorted());
    });
  }, TIMEOUT_MS);
});
